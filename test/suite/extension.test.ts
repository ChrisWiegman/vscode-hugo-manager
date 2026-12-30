import * as assert from "assert";
import { execFileSync } from "child_process";
import * as fs from "fs";
import * as path from "path";
import * as vscode from "vscode";
import { addDays, dateIn, dayIn, localZone } from "../../src/dates";
import type { TestApi } from "../../src/extension";

const EXTENSION_ID = "chriswiegman.vscode-hugo-manager";

suite("Extension", () => {
	let api: TestApi;
	let root: string;

	const git = (...args: string[]): string => execFileSync("git", args, { cwd: root, encoding: "utf8" }).trim();
	const run = (name: string, ...args: unknown[]): Thenable<unknown> => vscode.commands.executeCommand(`hugoManager.${name}`, ...args);
	const active = (): vscode.TextEditor => vscode.window.activeTextEditor!;
	const relative = (): string => path.relative(root, active().document.uri.fsPath).replaceAll("\\", "/");

	/** Waits for something the extension does by itself. */
	async function until(check: () => boolean, what: string): Promise<void> {
		for (let i = 0; i < 100; i++) {
			if (check()) return;

			await new Promise((resolve) => setTimeout(resolve, 50));
		}

		assert.fail(`Timed out: ${what}`);
	}

	suiteSetup(async () => {
		const ext = vscode.extensions.getExtension<TestApi>(EXTENSION_ID);

		assert.ok(ext, `Extension ${EXTENSION_ID} not found`);
		api = await ext.activate();
		root = fs.realpathSync(vscode.workspace.workspaceFolders![0].uri.fsPath);
		await api.sites.current!.ready();
	});

	suiteTeardown(async () => {
		await vscode.commands.executeCommand("workbench.action.closeAllEditors");
	});

	test("reads the site without any settings", () => {
		const site = api.sites.current!;

		assert.deepStrictEqual(site.pages.filter((page) => page.type === "posts").map((page) => page.status), ["published", "published", "published"]);
		assert.strictEqual(site.mainType?.pattern.template, ":year/:month-:day-:name");
		assert.deepStrictEqual(site.mainType?.draftMode, { kind: "folder", folder: "content/drafts" });
	});

	test("folds front matter when a page opens and puts the cursor in the text", async () => {
		const page = api.sites.current!.pages.find((item) => item.title === "Post 1")!;

		await vscode.window.showTextDocument(vscode.Uri.file(page.file));
		await until(() => active().visibleRanges[0].end.line === 0, "fold");
		await until(() => active().selection.active.line > 5, "cursor in the text");
		await run("toggleFrontMatter");
		await until(() => active().visibleRanges[0].end.line > 0, "unfold");
	});

	test("folds front matter when other folding arrives late", async () => {
		const page = api.sites.current!.pages.find((item) => item.title === "Post 2")!;
		const slow: vscode.FoldingRangeProvider = {
			provideFoldingRanges: () => new Promise((resolve) => setTimeout(() => resolve([]), 1000)),
		};
		const providers: vscode.Disposable[] = [vscode.languages.registerFoldingRangeProvider("markdown", slow)];

		// VS Code drops the ranges it was waiting for when another provider appears
		providers.push(vscode.window.onDidChangeActiveTextEditor((editor) => {
			if (editor) setTimeout(() => providers.push(vscode.languages.registerFoldingRangeProvider("markdown", slow)), 500);
		}));

		try {
			await vscode.window.showTextDocument(vscode.Uri.file(page.file));
			await until(() => active().visibleRanges[0].end.line === 0, "fold");
			await until(() => active().selection.active.line > 5, "cursor in the text");
		} finally {
			vscode.Disposable.from(...providers).dispose();
		}
	});

	test("folds front matter after leaving the page and coming back", async () => {
		const page = api.sites.current!.pages.find((item) => item.title === "Post 3")!;
		const slow = vscode.languages.registerFoldingRangeProvider("markdown", {
			provideFoldingRanges: () => new Promise((resolve) => setTimeout(() => resolve([]), 500)),
		});

		try {
			// The first editor is gone before VS Code knows what to fold
			await vscode.window.showTextDocument(vscode.Uri.file(page.file));
			await vscode.window.showTextDocument(vscode.Uri.file(path.join(root, "README.md")));
			await vscode.window.showTextDocument(vscode.Uri.file(page.file));
			await until(() => active().visibleRanges[0].end.line === 0, "fold");
			await until(() => active().selection.active.line > 5, "cursor in the text");
		} finally {
			slow.dispose();
		}
	});

	test("starts a post in the drafts folder without a question", async () => {
		await run("new");

		assert.match(relative(), /^content\/drafts\/\d{8}-\d{6}\.md$/);

		const text = active().document.getText();

		assert.match(text, /^draft: true$/m);
		assert.match(text, /^title: ""$/m);
	});

	test("schedules a post, moves it and sends nothing else", async () => {
		const { document } = active();
		const day = addDays(dayIn(new Date(), localZone()), 10);
		const text = document.getText().replace("title: \"\"", "title: My New Post");

		await active().edit((edit) => {
			edit.replace(new vscode.Range(0, 0, document.lineCount, 0), `${text}Hello\n`);
		});
		fs.writeFileSync(path.join(root, "README.md"), "Changed\n");

		const file = document.uri.fsPath;

		const settings = vscode.workspace.getConfiguration("hugoManager");

		await run("schedule");
		assert.strictEqual(api.publisher.cardFor(file)?.calendar?.time, "08:00");
		await settings.update("schedule.defaultTime", "06:45", vscode.ConfigurationTarget.Global);

		try {
			await run("schedule");
			assert.strictEqual(api.publisher.cardFor(file)?.calendar?.time, "06:45");
		} finally {
			await settings.update("schedule.defaultTime", undefined, vscode.ConfigurationTarget.Global);
		}

		// Typing a time sends 1 change for each digit, and only the last one counts
		await Promise.all([api.publisher.adjust({ day, time: "01:30" }), api.publisher.adjust({ time: "08:30" })]);

		const card = api.publisher.cardFor(file);

		assert.strictEqual(card?.busy, false);
		const target = `content/posts/${day.slice(0, 4)}/${day.slice(5)}-my-new-post.md`;

		assert.strictEqual(card?.address, `https://example.com/${day.slice(0, 4)}/${day.slice(5, 7)}/my-new-post/`);
		assert.strictEqual(card.path?.value, target);
		await api.publisher.confirm("send");

		assert.ok(!fs.existsSync(file));
		await until(() => relative() === target, "the tab follows");

		// The other posts write their dates in UTC, so this one has to as well
		const written = /^date: (\S+Z)$/m.exec(fs.readFileSync(path.join(root, target), "utf8"))?.[1];

		assert.strictEqual(new Date(written!).getTime(), dateIn(day, "08:30", localZone()).getTime());
		assert.strictEqual(git("show", "--name-only", "--format=", "origin/main"), target);
		assert.strictEqual(git("status", "--porcelain"), "M README.md");
		assert.strictEqual(api.sites.current!.pageFor(active().document.uri.fsPath)?.status, "scheduled");
	});

	test("moves a post back to the drafts", async () => {
		await run("revert");
		await api.publisher.confirm("local");
		await until(() => relative() === "content/drafts/my-new-post.md", "back in drafts");
		assert.match(active().document.getText(), /^draft: true$/m);
	});

	const lastSent = (): string[] => git("show", "--name-status", "--no-renames", "--format=", "origin/main").split("\n").sort();

	test("saves a draft online, and takes away the page it was", async () => {
		const file = active().document.uri.fsPath;
		const old = git("ls-files", "content/posts").split("\n").find((name) => name.endsWith("-my-new-post.md"));

		await run("send");

		const card = api.publisher.cardFor(file);

		assert.strictEqual(card?.mode, "save");
		assert.deepStrictEqual(card.checks, []);
		assert.match(card.notes.join(" "), /takes it off the site/);
		await api.publisher.confirm("send");
		assert.deepStrictEqual(lastSent(), ["A\tcontent/drafts/my-new-post.md", `D\t${old}`]);
	});

	test("removes the draft when a post is sent later", async () => {
		await run("publish");
		await api.publisher.confirm("local");
		await until(() => relative().startsWith("content/posts/"), "published here");
		await run("send");
		assert.strictEqual(api.publisher.cardFor(active().document.uri.fsPath)?.mode, "send");
		await api.publisher.confirm("send");
		assert.deepStrictEqual(lastSent(), [`A\t${relative()}`, "D\tcontent/drafts/my-new-post.md"]);
	});

	test("updates a page with today's date", async () => {
		await vscode.window.showTextDocument(vscode.Uri.file(path.join(root, "content/about.md")));

		const { document } = active();

		await active().edit((edit) => edit.insert(document.lineAt(document.lineCount - 1).range.end, "More\n"));
		await run("update");
		assert.deepStrictEqual(api.publisher.cardFor(document.uri.fsPath)?.confirm.map((button) => button.id), ["send", "sendToday"]);
		await api.publisher.confirm("sendToday");
		assert.deepStrictEqual(lastSent(), ["M\tcontent/about.md"]);

		// A date without a time is a day in the time zone of the site
		const today = [dayIn(new Date(), localZone()), dayIn(new Date(), "UTC")].sort()[0];

		assert.strictEqual(/^date: (.*)$/m.exec(git("show", "origin/main:content/about.md"))?.[1], today);
	});

	test("links to a page", async () => {
		await vscode.window.showTextDocument(vscode.Uri.file(path.join(root, "content/about.md")));

		const end = active().document.lineAt(active().document.lineCount - 1).range.end;

		active().selection = new vscode.Selection(end, end);

		const done = run("linkToPage");

		await new Promise((resolve) => setTimeout(resolve, 500));
		await vscode.commands.executeCommand("workbench.action.acceptSelectedQuickOpenItem");
		await done;
		assert.match(active().document.getText(), /\[My New Post\]\(\/\d{4}\/\d{2}\/my-new-post\/\)$/);
		await vscode.commands.executeCommand("workbench.action.files.revert");
	});

	test("starts 2 drafts in the same second as 2 files", async () => {
		await run("new");

		const one = active().document.uri.fsPath;

		await run("new");
		assert.notStrictEqual(active().document.uri.fsPath, one);
		assert.ok(fs.existsSync(one));
	});
});
