import * as assert from "assert";
import { execFileSync } from "child_process";
import * as fs from "fs";
import * as path from "path";
import * as vscode from "vscode";
import type { Exports } from "../../src/api";
import { renameEdit, renameImage } from "../../src/changeImage";
import { addDays, dateIn, dayIn, localZone, weekday } from "../../src/dates";
import type { TestApi } from "../../src/extension";
import { listImages } from "../../src/images";
import type { FromDetails } from "../../src/messages";
import { SiteStore } from "../../src/siteStore";

const EXTENSION_ID = "chriswiegman.vscode-kana-cms";

suite("Extension", () => {
	let api: TestApi & Exports;
	let root: string;

	const git = (...args: string[]): string => execFileSync("git", args, { cwd: root, encoding: "utf8" }).trim();
	const run = (name: string, ...args: unknown[]): Thenable<unknown> => vscode.commands.executeCommand(`kanaCms.${name}`, ...args);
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
		const ext = vscode.extensions.getExtension<TestApi & Exports>(EXTENSION_ID);

		assert.ok(ext, `Extension ${EXTENSION_ID} not found`);
		// Calling activate would hide that nothing in the workspace starts it
		await until(() => ext.isActive, "starts by itself");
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

	test("keeps front matter folded when another extension changes it", async () => {
		const page = api.sites.current!.pages.find((item) => item.title === "Post 1")!;
		const uri = vscode.Uri.file(page.file);
		const edit = new vscode.WorkspaceEdit();

		await vscode.window.showTextDocument(uri);
		await run("toggleFrontMatter");

		if (active().visibleRanges[0].end.line > 0) await run("toggleFrontMatter");

		await until(() => active().visibleRanges[0].end.line === 0, "fold");
		edit.insert(uri, new vscode.Position(2, 0), "images:\n  - /images/a.png\n");
		await vscode.workspace.applyEdit(edit);
		await new Promise((resolve) => setTimeout(resolve, 600));
		await until(() => active().visibleRanges[0].end.line === 0, "still folded");
		await vscode.commands.executeCommand("workbench.action.files.revert");
	});

	test("starts a post in the drafts folder without a question", async () => {
		await run("new");

		assert.match(relative(), /^content\/drafts\/\d{8}-\d{6}\.md$/);

		const text = active().document.getText();

		assert.match(text, /^draft: true$/m);
		assert.match(text, /^title: ""$/m);
		assert.strictEqual(api.sites.current!.backupOf(active().document.uri.fsPath), "local");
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

		const settings = vscode.workspace.getConfiguration("kanaCms");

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
		assert.deepStrictEqual(card.sends, { to: "origin/main", files: [{ name: target, change: "new" }], commits: [] });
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
		assert.strictEqual(api.sites.current!.backupOf(file), "saved");
		assert.strictEqual(api.sites.current!.backupOf(file, true), "changed");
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

	const write = (name: string, text: string): void => {
		fs.mkdirSync(path.dirname(path.join(root, name)), { recursive: true });
		fs.writeFileSync(path.join(root, name), text);
	};
	const read = (name: string): string => fs.readFileSync(path.join(root, name), "utf8");
	const today = dayIn(new Date(), localZone());
	const placeOf = (day: string): string => `content/posts/${day.slice(0, 4)}/${day.slice(5)}-planned.md`;
	const linkTo = (day: string): string => `[Planned](/${day.slice(0, 4)}/${day.slice(5, 7)}/planned/)`;
	const [first, second, third] = [40, 80, 120].map((days) => addDays(today, days));
	const links = "content/links.md";
	const message = (): string => api.publisher.cardFor(active().document.uri.fsPath)!.checks.map((check) => check.message).join(" ");

	test("sends updated links along when a moved post is sent later", async () => {
		write(placeOf(first), `---\ntitle: Planned\ntags:\n  - A\ndate: ${first}T14:00:00Z\n---\n\nText\n`);
		write(links, `---\ntitle: Links\n---\n\n${linkTo(first)}\n`);
		git("add", "content");
		git("commit", "--quiet", "-m", "Plan");
		git("push", "--quiet");
		await api.sites.current!.refresh();

		await vscode.window.showTextDocument(vscode.Uri.file(path.join(root, placeOf(first))));
		await run("schedule");
		await api.publisher.adjust({ day: second });
		await api.publisher.confirm("local");
		await until(() => relative() === placeOf(second), "moved");
		assert.ok(read(links).includes(linkTo(second)));

		await run("send");
		assert.deepStrictEqual(api.publisher.cardFor(active().document.uri.fsPath)?.sends?.files, [{ name: placeOf(second), change: "moved" }, { name: links, change: "changed" }]);

		const page = active().document.uri;

		await api.publisher.showDiff(1);
		await until(() => vscode.window.tabGroups.activeTabGroup.activeTab?.input instanceof vscode.TabInputTextDiff, "diff");

		const { original, modified } = vscode.window.tabGroups.activeTabGroup.activeTab!.input as vscode.TabInputTextDiff;
		const textOf = async (uri: vscode.Uri): Promise<string> => (await vscode.workspace.openTextDocument(uri)).getText();

		assert.ok((await textOf(original)).includes(linkTo(first)));
		assert.ok((await textOf(modified)).includes(linkTo(second)));
		await vscode.commands.executeCommand("workbench.action.closeActiveEditor");
		await vscode.window.showTextDocument(page);
		await api.publisher.confirm("send");
		assert.deepStrictEqual(lastSent(), [`A\t${placeOf(second)}`, `D\t${placeOf(first)}`, `M\t${links}`].sort());
	});

	test("never sends other work in a page that links to a moved post", async () => {
		const sent = read(links);

		write(links, `${sent}Not finished\n`);
		await api.sites.current!.refresh();
		await run("schedule");
		await api.publisher.adjust({ day: third });
		assert.match(message(), /“Links” links to this page and has other changes/);
		assert.deepStrictEqual(api.publisher.cardFor(active().document.uri.fsPath)?.confirm, []);
		await api.publisher.confirm("send");
		assert.strictEqual(relative(), placeOf(second));

		// Done with the other work, but edited again after the link was updated
		write(links, sent);
		await api.sites.current!.refresh();
		await run("schedule");
		await api.publisher.adjust({ day: third });
		await api.publisher.confirm("local");
		await until(() => relative() === placeOf(third), "moved");

		const updated = read(links);

		write(links, `${updated}Not finished\n`);
		await run("send");
		assert.match(message(), /“Links” links to this page and has other changes/);
		write(links, updated);
	});

	test("asks again when more changes than was shown, and leaves an unsent draft here", async () => {
		await run("schedule");
		await api.publisher.adjust({ day: first });

		const draft = "content/drafts/unsent.md";

		write(draft, `---\ntitle: Unsent\ndraft: true\n---\n\n${linkTo(third)}\n`);
		await api.sites.current!.refresh();
		await api.publisher.confirm("send");
		assert.strictEqual(relative(), placeOf(third));
		assert.match(api.publisher.cardFor(active().document.uri.fsPath)!.notes[0], /Check it once more/);

		await api.publisher.confirm("send");
		await until(() => relative() === placeOf(first), "moved");
		assert.ok(read(draft).includes(linkTo(first)));
		assert.deepStrictEqual(lastSent(), [`A\t${placeOf(first)}`, `D\t${placeOf(second)}`, `M\t${links}`].sort());
	});

	test("leaves a changed image that other pages use", async () => {
		const image = "assets/shared.png";
		const other = "content/about.md";

		write(image, "1");
		write(other, `${read(other)}\n![Desk](/shared.png)\n`);
		git("add", image, other);
		git("commit", "--quiet", "-m", "Image");
		git("push", "--quiet");
		write(image, "2");
		write("assets/new.png", "1");
		write(placeOf(first), `${read(placeOf(first))}\n![Desk](/shared.png)\n![New](/new.png)\n`);
		await until(() => active().document.getText().includes("new.png"), "reload");
		await api.sites.current!.refresh();
		await run("update");
		assert.match(api.publisher.cardFor(active().document.uri.fsPath)!.notes.join(" "), /shared\.png was changed/);
		await api.publisher.confirm("send");
		assert.deepStrictEqual(lastSent(), ["A\tassets/new.png", `M\t${placeOf(first)}`]);
	});

	test("notices imported books and never sends them along", async () => {
		const site = api.sites.current!;
		const page = placeOf(first);

		await vscode.window.showTextDocument(vscode.Uri.file(path.join(root, page)));
		write("content/books/someone/a-book.md", "---\ntitle: A Book\nrating: 4\ncover: /images/books/a-book.jpg\n---\n");
		write("assets/images/books/a-book.jpg", "cover");
		await until(() => site.pages.some((item) => item.title === "A Book"), "the book shows up");
		assert.ok((await listImages(root, site.config!, site.pages)).some((image) => image.name === "a-book.jpg"));

		await active().edit((edit) => edit.insert(active().document.lineAt(active().document.lineCount - 1).range.end, "\nMore\n"));
		await run("update");
		await api.publisher.confirm("send");
		assert.deepStrictEqual(lastSent(), [`M\t${page}`]);
		assert.match(git("status", "--porcelain", "--untracked-files=all"), /content\/books\/someone\/a-book\.md/);
		fs.rmSync(path.join(root, "content/books"), { recursive: true });
		fs.rmSync(path.join(root, "assets/images/books"), { recursive: true });
		await site.refresh();
	});

	test("notices a folder of pages that is moved in or deleted", async () => {
		const site = api.sites.current!;
		const outside = path.join(path.dirname(root), "moved-in");
		const inside = path.join(root, "content/moved-in");
		const isListed = (): boolean => site.pages.some((item) => item.title === "Moved In");

		// Only the folder is reported, not the pages in it
		fs.mkdirSync(outside);
		fs.writeFileSync(path.join(outside, "page.md"), "---\ntitle: Moved In\n---\n");
		fs.renameSync(outside, inside);
		await until(isListed, "the page shows up");
		fs.rmSync(inside, { recursive: true });
		await until(() => !isListed(), "the page is gone");
	});

	test("sends exactly the files it lists when a bundle moves", async () => {
		const folder = (day: string): string => `content/posts/${day.slice(0, 4)}/${day.slice(5)}-bundle`;

		write(`${folder(first)}/index.md`, `---\ntitle: Bundle\ntags:\n  - A\ndate: ${first}T14:00:00Z\n---\n\n![Old](old.png)\n`);
		write(`${folder(first)}/old.png`, "1");
		git("add", "content");
		git("commit", "--quiet", "-m", "Bundle");
		git("push", "--quiet");
		write(`${folder(first)}/new.png`, "1");
		await api.sites.current!.refresh();
		await vscode.window.showTextDocument(vscode.Uri.file(path.join(root, folder(first), "index.md")));
		await run("schedule");
		await api.publisher.adjust({ day: second });

		const files = api.publisher.cardFor(active().document.uri.fsPath)!.sends!.files;

		assert.deepStrictEqual([...files].sort((a, b) => a.name.localeCompare(b.name)), [
			{ name: `${folder(second)}/index.md`, change: "moved" },
			{ name: `${folder(second)}/new.png`, change: "new" },
			{ name: `${folder(second)}/old.png`, change: "moved" },
		]);
		await api.publisher.confirm("send");
		assert.deepStrictEqual(lastSent().filter((line) => !line.startsWith("D")).map((line) => line.slice(2)).sort(), files.map((file) => file.name).sort());
	});

	test("starts 2 drafts in the same second as 2 files", async () => {
		await run("new");

		const one = active().document.uri.fsPath;

		await run("new");
		assert.notStrictEqual(active().document.uri.fsPath, one);
		assert.ok(fs.existsSync(one));
	});

	test("pencils a draft in without publishing it, and schedules a page that is dragged", async () => {
		const { plan, sites } = api;
		const file = path.join(root, "content/drafts/plan-me.md");
		const site = sites.current!;

		write("content/drafts/plan-me.md", "---\ntitle: Plan Me\ndraft: true\n---\n\nText\n");
		await site.refresh();
		await plan.move(file, third);
		assert.match(fs.readFileSync(file, "utf8"), new RegExp(`^date: ${third}T`, "m"));
		assert.match(fs.readFileSync(file, "utf8"), /^draft: true$/m);
		assert.strictEqual(site.pageFor(file)?.status, "draft");

		// Nothing but the file remembers the day, so it's there after a restart
		const log = vscode.window.createOutputChannel("Restart", { log: true });
		const restarted = new SiteStore(root, log);

		try {
			const page = (await restarted.ready()).pageFor(file)!;

			assert.strictEqual(restarted.pencilOf(page), third);
			assert.strictEqual(page.status, "draft");
		} finally {
			restarted.dispose();
			log.dispose();
		}

		// Its own day is what scheduling starts with
		await vscode.window.showTextDocument(vscode.Uri.file(file));
		await run("schedule");
		assert.strictEqual(api.publisher.cardFor(file)?.calendar?.day, third);
		api.publisher.cancel();
		await plan.release({ page: site.pageFor(file) });
		assert.doesNotMatch(fs.readFileSync(file, "utf8"), /^date:/m);

		const planned = path.join(root, placeOf(first));

		await plan.move(planned, second);
		assert.strictEqual(api.publisher.cardFor(planned)?.calendar?.day, second);
		assert.ok(fs.existsSync(planned));
		api.publisher.cancel();
	});

	test("folds front matter in writing mode and keeps the page open afterwards", async () => {
		const { file } = api.sites.current!.pages.find((item) => item.title === "Post 1")!;

		await vscode.window.showTextDocument(vscode.Uri.file(file));
		await until(() => active().document.uri.fsPath === file && active().visibleRanges.length > 0, "open");

		if (active().visibleRanges[0].end.line === 0) await run("toggleFrontMatter");

		await until(() => active().visibleRanges[0].end.line > 0, "unfold");
		await run("write");
		await until(() => active().visibleRanges[0].end.line === 0, "fold in writing mode");
		await run("stopWriting");
		await until(() => active()?.document.uri.fsPath === file, "back in the page");
	});

	test("adds a pasted image to the site once", async () => {
		const { file } = api.sites.current!.pages.find((item) => item.title === "Post 1")!;
		const editor = await vscode.window.showTextDocument(vscode.Uri.file(file));
		const before = editor.document.getText();
		const paste = async (contents: string, text?: string): Promise<vscode.DocumentPasteEdit[] | undefined> => {
			const data = new vscode.DataTransfer();
			const from = path.join(root, "..", "My Desk.png");

			fs.writeFileSync(from, contents);

			if (text === undefined) {
				data.set("text/uri-list", new vscode.DataTransferItem(vscode.Uri.file(from).toString()));
			} else {
				data.set("text/plain", new vscode.DataTransferItem(text));
				data.set("image/png", Object.assign(new vscode.DataTransferItem(""), { asFile: () => ({ name: "image.png", data: () => Promise.resolve(Buffer.from(contents)) }) }));
			}

			const end = editor.document.positionAt(editor.document.getText().length);

			return api.imagePaste.provideDocumentPasteEdits(editor.document, [new vscode.Range(end, end)], data, {} as vscode.DocumentPasteEditContext, new vscode.CancellationTokenSource().token);
		};
		const [edit] = (await paste("picture"))!;
		const { value } = edit.insertText as vscode.SnippetString;
		const added = path.join(root, "assets", /\(\/(.*)\)/.exec(value)![1]);

		assert.match(value, /^!\[\$1\]\(\/images\/\d{4}\/\d{2}\/my-desk\.png\)$/);
		assert.ok(!fs.existsSync(added), "Nothing is written until VS Code applies the edit");
		await vscode.workspace.applyEdit(edit.additionalEdit!);
		assert.strictEqual(fs.readFileSync(added, "utf8"), "picture");

		// The same image again isn't added a second time
		const [again] = (await paste("picture"))!;

		assert.strictEqual((again.insertText as vscode.SnippetString).value, value);
		assert.strictEqual(again.additionalEdit!.size, 0);
		// A spreadsheet copies its cells as text and as a picture
		assert.strictEqual(await paste("x", "Copied text"), undefined);
		// A picture without a name gets that of the page
		assert.match(((await paste("x", ""))![0].insertText as vscode.SnippetString).value, /\/post-1\.png\)$/);
		assert.strictEqual(editor.document.getText(), before);
		fs.rmSync(path.join(root, "assets"), { recursive: true });
	});

	test("renames an image along with the pages that have it", async () => {
		const site = api.sites.current!;

		write("assets/images/desk.jpg", "picture");
		write("content/with-image.md", "---\ntitle: With Image\ndate: 2020-01-01\nimages: [/images/desk.jpg]\n---\n\n![Desk](/images/desk.jpg)\n");
		await site.refresh();

		const [image] = (await listImages(root, site.config!, site.pages)).filter((item) => item.name === "desk.jpg");
		const { edit, changed } = await renameEdit(site, image, "standing-desk.jpg");

		assert.deepStrictEqual(changed.map((page) => page.title), ["With Image"]);

		// VS Code would wait for someone to confirm the preview, so only what it holds is looked at
		const [, edits] = edit.entries().find(([uri]) => uri.fsPath.endsWith("with-image.md"))!;

		assert.deepStrictEqual(edits.map(({ newText, range }) => [newText, range.start.line]), [["standing-desk.jpg", 3], ["standing-desk.jpg", 6]]);
		fs.rmSync(path.join(root, "assets"), { recursive: true });
		fs.rmSync(path.join(root, "content/with-image.md"));
		await site.refresh();
	});

	test("shares its pages with other extensions, which can only read them", async () => {
		const shared = api.getApi(1);
		const file = vscode.Uri.file(path.join(root, "content/about.md"));
		const pages = (await shared.getPages(file))!;

		assert.ok(pages.some((page) => page.title === "About" && page.isMain && page.source === "content/about.md"));
		assert.ok(pages.every((page, i) => i === 0 || (page.date ?? "") <= (pages[i - 1].date ?? "")));
		assert.throws(() => (pages as unknown[]).push({}));
		assert.strictEqual(await shared.getPages(file), pages, "Nothing is worked out twice");
		assert.strictEqual(await shared.getPages(vscode.Uri.file("/elsewhere/a.md")), undefined);
		assert.strictEqual(api.getApi(2), undefined);

		let changes = 0;
		const listener = shared.onDidChange(() => changes++);

		await api.sites.current!.refresh();
		listener.dispose();
		assert.ok(changes > 0);
	});

	test("previews another page until someone goes on in the text", async () => {
		const site = api.sites.current!;
		const { file } = site.pages.find((item) => item.title === "Post 1")!;
		const other = site.pageFor(path.join(root, "content/about.md"))!;
		const editor = await vscode.window.showTextDocument(vscode.Uri.file(file), { preview: false });

		await run("peek", vscode.Uri.file(other.file));
		assert.strictEqual(api.preview.current, other.file);
		// The tab of the preview opened by now, which must not take it back
		await new Promise((resolve) => setTimeout(resolve, 300));
		assert.strictEqual(api.preview.current, other.file);
		assert.strictEqual(vscode.window.visibleTextEditors.some((item) => item.document.uri.fsPath === other.file), false);

		const last = editor.document.lineAt(editor.document.lineCount - 1).range.end;

		editor.selection = new vscode.Selection(last, last);
		await until(() => api.preview.current === file, "back to the page");
		await vscode.commands.executeCommand("workbench.action.closeEditorsInOtherGroups");
	});

	test("publishes for 2 weeks across a new year without touching other work", async function() {
		this.timeout(60_000);

		const site = api.sites.current!;
		const remote = git("remote", "get-url", "origin");
		const other = path.join(root, "..", "other");
		const elsewhere = (name: string, text: string): void => {
			const there = (...args: string[]): Buffer => execFileSync("git", ["-c", "user.name=Bot", "-c", "user.email=bot@example.com", "-c", "commit.gpgsign=false", ...args], { cwd: other });

			there("pull", "--quiet");
			fs.writeFileSync(path.join(other, name), text);
			there("add", "-A");
			there("commit", "--quiet", "-m", "Update tags");
			there("push", "--quiet");
		};
		const inRemote = (name: string): string => git("show", `origin/main:${name}`);
		// The first Monday that puts the second week in January, or close to it
		let monday = `${Number(today.slice(0, 4)) + 1}-12-22`;

		while (weekday(monday) !== 1) monday = addDays(monday, 1);

		const days = [0, 2, 4, 7, 9, 11].map((offset) => addDays(monday, offset));
		const place = (day: string, i: number): string => `content/posts/${day.slice(0, 4)}/${day.slice(5)}-week-${i}.md`;
		const address = (day: string, i: number): string => `/${day.slice(0, 4)}/${day.slice(5, 7)}/week-${i}/`;
		const open = async (name: string): Promise<void> => {
			await vscode.window.showTextDocument(vscode.Uri.file(path.join(root, name)), { preview: false });
		};
		const plan = async (day: string): Promise<void> => {
			await run("schedule");
			await api.publisher.adjust({ day, time: "08:00" });
		};

		execFileSync("git", ["clone", "--quiet", remote, other]);
		await vscode.commands.executeCommand("workbench.action.closeAllEditors");

		// Work that has nothing to do with the posts, partly staged
		write("notes.txt", "staged\n");
		git("add", "notes.txt");
		write("notes.txt", "staged\nnot staged\n");
		write("README.md", "Being rewritten\n");
		write("content/drafts/not-ready.md", "---\ntitle: Not Ready\ndraft: true\n---\n\nText\n");

		const work = (): string[] => [git("diff", "--cached"), git("diff"), git("status", "--porcelain")];
		const before = work();

		for (const [i, day] of days.entries()) {
			const draft = `content/drafts/week-${i}.md`;

			write(draft, `---\ntitle: Week ${i}\ntags:\n  - A\ndraft: true\n---\n\nText ${i}\n${i === 4 ? `\n[Before](${address(days[2], 2)})\n` : ""}`);
			await site.refresh();
			await open(draft);
			await plan(day);

			// The weekly job of the site commits while the page is being sent
			if (i === 1) elsewhere("tags.json", "{}\n");

			const hook = i === 2 ? path.join(remote, "hooks", "pre-receive") : i === 3 ? path.join(root, ".git", "hooks", "pre-push") : undefined;

			if (hook) {
				fs.mkdirSync(path.dirname(hook), { recursive: true });

				// The server refuses, or someone else is first in the middle of a push
				fs.writeFileSync(hook, i === 2 ? "#!/bin/sh\nexit 1\n" : `#!/bin/sh\nrm -- "$0"\nunset $(git rev-parse --local-env-vars)\ncd '${other}' && git pull -q && echo '{"a":1}' > tags.json && git -c user.name=Bot -c user.email=bot@example.com -c commit.gpgsign=false commit -qam Tags && git push -q\n`, { mode: 0o755 });
			}

			await api.publisher.confirm("send");
			await until(() => relative() === place(day, i), `week ${i} moved`);

			if (i === 2) {
				assert.throws(() => inRemote(place(day, i)));
				assert.ok(site.unsent.has(path.join(root, place(day, i))));
				fs.rmSync(hook!);
				await run("send");
				await api.publisher.confirm("send");
			}

			assert.deepStrictEqual(lastSent(), [`A\t${place(day, i)}`], `week ${i}`);
			assert.deepStrictEqual(work(), before, `other work after week ${i}`);
		}

		assert.strictEqual(inRemote("tags.json"), "{\"a\":1}");

		// Week 2 moves from December to January, while the page that links to it has typing that isn't saved
		const moved = addDays(days[5], 3);
		const linking = place(days[4], 4);

		await open(linking);
		await active().edit((edit) => edit.insert(active().document.lineAt(active().document.lineCount - 1).range.end, "Typing\n"));
		await open(place(days[2], 2));
		await plan(moved);
		assert.match(message(), /“Week 4” links to this page and has other changes/);
		await api.publisher.confirm("send");
		assert.ok(fs.existsSync(path.join(root, place(days[2], 2))), "nothing moved");
		assert.ok(vscode.workspace.textDocuments.find((document) => document.fileName.endsWith("week-4.md"))!.isDirty);

		await open(linking);
		await run("send");
		await api.publisher.confirm("send");
		assert.match(inRemote(linking), /Typing/);
		await open(place(days[2], 2));
		await plan(moved);
		await api.publisher.confirm("send");
		await until(() => relative() === place(moved, 2), "moved to January");
		assert.deepStrictEqual(lastSent(), [`A\t${place(moved, 2)}`, `D\t${place(days[2], 2)}`, `M\t${linking}`].sort());
		assert.ok(inRemote(linking).includes(`[Before](${address(moved, 2)})`));
		assert.deepStrictEqual(work(), before);
		assert.strictEqual(git("rev-parse", "HEAD"), git("rev-parse", "origin/main"));

		fs.rmSync(path.join(root, "content/drafts/not-ready.md"));
		git("reset", "--quiet", "--", "notes.txt");
		fs.rmSync(path.join(root, "notes.txt"));
		await site.refresh();
	});

	test("keeps pinned pages at the top", async () => {
		const page = api.sites.current!.pageFor(path.join(root, "content/about.md"))!;
		const labels = (): string[] => api.tree.getChildren().map((node) => api.tree.getTreeItem(node).label as string);

		await run("pin", { page });
		assert.strictEqual(labels()[0], "Pinned");
		await run("unpin", { page });
		assert.ok(!labels().includes("Pinned"));
	});

	test("keeps a draft pinned when it's published", async () => {
		write("content/drafts/pinned.md", "---\ntitle: Pinned Draft\ntags:\n  - A\ndraft: true\n---\n\nText\n");
		await api.sites.current!.refresh();
		await vscode.window.showTextDocument(vscode.Uri.file(path.join(root, "content/drafts/pinned.md")));
		await run("pin");
		await run("publish");
		await api.publisher.confirm("local");
		await until(() => relative().startsWith("content/posts/"), "published here");

		const pins = (): unknown[] => {
			const group = api.tree.getChildren().find((node) => api.tree.getTreeItem(node).label === "Pinned");

			return group ? api.tree.getChildren(group).map((node) => api.tree.getTreeItem(node).label) : [];
		};

		await until(() => pins().includes("Pinned Draft"), "still pinned");
		await run("unpin");
		assert.deepStrictEqual(pins(), []);
		fs.rmSync(active().document.uri.fsPath);
		await api.sites.current!.refresh();
	});

	const panel = (): { receive(message: FromDetails): Promise<void> } => api.details as unknown as { receive(message: FromDetails): Promise<void> };

	test("goes on taking edits after one for a page that is gone", async () => {
		write("content/drafts/edits.md", "---\ntitle: Before\ndraft: true\n---\n\nText\n");
		await api.sites.current!.refresh();

		const { document } = await vscode.window.showTextDocument(vscode.Uri.file(path.join(root, "content/drafts/edits.md")));

		// What was typed last can arrive after the page moved
		await panel().receive({ type: "edit", file: path.join(root, "content/drafts/gone.md"), id: "title", value: "Lost", edit: 1 }).catch(() => undefined);
		await panel().receive({ type: "edit", file: document.uri.fsPath, id: "title", value: "After", edit: 2 });
		assert.match(document.getText(), /^title: After$/m);
		await vscode.commands.executeCommand("workbench.action.files.revert");
		fs.rmSync(document.uri.fsPath);
	});

	test("makes a page a bundle when that path is typed, and never leaves files of a bundle behind", async () => {
		const single = "content/drafts/typed.md";
		const bundle = "content/posts/typed/index.md";

		write(single, "---\ntitle: Typed\ntags:\n  - A\ndraft: true\n---\n\nText\n");
		await api.sites.current!.refresh();
		await vscode.window.showTextDocument(vscode.Uri.file(path.join(root, single)));
		await run("publish");
		await api.publisher.adjust({ path: bundle });
		await api.publisher.confirm("local");
		assert.strictEqual(api.publisher.cardFor(path.join(root, single))?.error, undefined);
		assert.match(read(bundle), /^title: Typed$/m);
		assert.ok(!fs.existsSync(path.join(root, single)));

		write("content/posts/typed/photo.png", "1");
		write(bundle, read(bundle).replace("draft: false", "draft: true").replace(/^(title.*)$/m, "$1\ndraft: true"));
		await api.sites.current!.refresh();
		await vscode.window.showTextDocument(vscode.Uri.file(path.join(root, bundle)));
		await run("publish");
		await api.publisher.adjust({ path: "content/posts/typed-again.md" });
		assert.match(message(), /other files/);
		assert.deepStrictEqual(api.publisher.cardFor(path.join(root, bundle))!.confirm, []);
		api.publisher.cancel();
		assert.ok(fs.statSync(path.join(root, bundle)).isFile());
		fs.rmSync(path.join(root, "content/posts/typed"), { recursive: true });
		await api.sites.current!.refresh();
	});

	test("suggests the images in a bundle only on its own page", async () => {
		const suggested = async (name: string): Promise<string[]> => {
			await vscode.window.showTextDocument(vscode.Uri.file(path.join(root, name)));
			await until(() => api.details.current === path.join(root, name), "details");

			return (await api.details.describe()).fields.find((field) => field.kind === "image")?.suggestions ?? [];
		};

		for (const name of ["one", "two"]) {
			write(`content/posts/${name}/index.md`, `---\ntitle: ${name}\ncover: ${name}.png\ndraft: true\n---\n\nText\n`);
			write(`content/posts/${name}/${name}.png`, name);
		}

		await api.sites.current!.refresh();
		assert.deepStrictEqual((await suggested("content/posts/one/index.md")).filter((image) => !image.startsWith("/")), ["one.png"]);
		assert.deepStrictEqual((await suggested("content/posts/two/index.md")).filter((image) => !image.startsWith("/")), ["two.png"]);

		for (const name of ["one", "two"]) fs.rmSync(path.join(root, "content/posts", name), { recursive: true });

		await api.sites.current!.refresh();
	});

	test("keeps the day of a post without a time, and warns when it won't appear", async () => {
		const page = path.join(root, "content/notes/day.md");

		write("content/notes/day.md", `---\ntitle: Day\ndate: ${first}\n---\n\nText\n`);
		await api.sites.current!.refresh();
		await vscode.window.showTextDocument(vscode.Uri.file(page));
		await run("schedule");
		assert.strictEqual(api.publisher.cardFor(page)?.calendar?.day, first);
		assert.match(api.publisher.cardFor(page)!.notes.join(" "), /Dates on this site have no time/);
		await api.publisher.adjust({ path: "content/notes/day.txt" });
		assert.match(message(), /Hugo doesn't see a page/);
		api.publisher.cancel();
		fs.rmSync(page);
		await api.sites.current!.refresh();
	});

	test("imports 2 dropped images with the same file name from different folders", async () => {
		const { file } = api.sites.current!.pages.find((item) => item.title === "Post 1")!;
		const editor = await vscode.window.showTextDocument(vscode.Uri.file(file));
		const dirOne = path.join(root, "..", "drop-one");
		const dirTwo = path.join(root, "..", "drop-two");

		fs.mkdirSync(dirOne, { recursive: true });
		fs.mkdirSync(dirTwo, { recursive: true });
		fs.writeFileSync(path.join(dirOne, "photo.png"), "first");
		fs.writeFileSync(path.join(dirTwo, "photo.png"), "second");

		try {
			const data = new vscode.DataTransfer();
			const uris = [vscode.Uri.file(path.join(dirOne, "photo.png")).toString(), vscode.Uri.file(path.join(dirTwo, "photo.png")).toString()].join("\n");

			data.set("text/uri-list", new vscode.DataTransferItem(uris));

			const end = editor.document.positionAt(editor.document.getText().length);
			const [edit] = (await api.imagePaste.provideDocumentPasteEdits(editor.document, [new vscode.Range(end, end)], data, {} as vscode.DocumentPasteEditContext, new vscode.CancellationTokenSource().token))!;
			const { value } = edit.insertText as vscode.SnippetString;

			assert.match(value, /photo\.png\)\n\n!\[\$2\]\(\/.*photo-1\.png\)$/);
		} finally {
			fs.rmSync(dirOne, { recursive: true, force: true });
			fs.rmSync(dirTwo, { recursive: true, force: true });
		}
	});

	test("ignores revert on a draft and publish on a published page", async () => {
		const published = api.sites.current!.pages.find((item) => item.title === "Post 1")!.file;

		await vscode.window.showTextDocument(vscode.Uri.file(published));
		await run("publish");
		assert.strictEqual(api.publisher.cardFor(published), undefined);

		const draft = path.join(root, "content/drafts/already-draft.md");

		write("content/drafts/already-draft.md", "---\ntitle: Already Draft\ndraft: true\n---\n\nText\n");
		await api.sites.current!.refresh();
		await vscode.window.showTextDocument(vscode.Uri.file(draft));
		await run("revert");
		assert.strictEqual(api.publisher.cardFor(draft), undefined);
		fs.rmSync(draft);
		await api.sites.current!.refresh();
	});

	test("applies an edit flushed after leaving content for another file", async () => {
		const page = path.join(root, "content/drafts/flushed.md");

		write("content/drafts/flushed.md", "---\ntitle: Before\ndraft: true\n---\n\nText\n");
		await api.sites.current!.refresh();

		const { document } = await vscode.window.showTextDocument(vscode.Uri.file(page));

		await vscode.window.showTextDocument(vscode.Uri.file(path.join(root, "README.md")));
		await until(() => api.details.current === undefined, "left content");
		await panel().receive({ type: "edit", file: page, id: "title", value: "Kept", edit: 1 });
		assert.match(document.getText(), /^title: Kept$/m);
		await vscode.window.showTextDocument(document);
		await vscode.commands.executeCommand("workbench.action.files.revert");
		fs.rmSync(page);
		await api.sites.current!.refresh();
	});

	test("writes only complete values from the Details panel", async () => {
		const page = path.join(root, "content/drafts/values.md");

		write("content/drafts/values.md", "---\ntitle: \"😀 Smile\"\ndraft: true\nweight: 3\nupdated: 2026-01-05T08:00:00\n---\n\nText\n");
		await api.sites.current!.refresh();

		const { document } = await vscode.window.showTextDocument(vscode.Uri.file(page));

		await until(() => api.details.current === page, "Details follows");

		// Both emoji start with the same half
		await panel().receive({ type: "edit", file: page, id: "title", value: "😁 Smile", edit: 1 });
		assert.match(document.getText(), /^title: "😁 Smile"$/m);

		// A minus is the start of a number
		await panel().receive({ type: "edit", file: page, id: "weight", value: "-", edit: 2 });
		assert.match(document.getText(), /^weight: 3$/m);
		await panel().receive({ type: "edit", file: page, id: "weight", value: "-5", edit: 3 });
		assert.match(document.getText(), /^weight: -5$/m);

		// Hugo reads a date without an offset in the time zone of the site, which is UTC here
		const shown = (await api.details.describe()).fields.find((field) => field.id === "updated")!.value as string;

		assert.strictEqual(dateIn(shown.slice(0, 10), shown.slice(11), api.sites.current!.zone).toISOString(), "2026-01-05T08:00:00.000Z");
		await panel().receive({ type: "edit", file: page, id: "updated", value: shown, edit: 4 });
		assert.match(document.getText(), /^updated: 2026-01-05T08:00:00$/m);

		await vscode.commands.executeCommand("workbench.action.files.revert");
		fs.rmSync(page);
		await api.sites.current!.refresh();
	});

	test("tells the Details panel its edits arrived after another page was open for a moment", async () => {
		const details = api.details as unknown as { view?: unknown; setFile(file: string | undefined): void };
		const { view } = details;
		const states: { edit: number }[] = [];
		const page = path.join(root, "content/drafts/moment.md");

		write("content/drafts/moment.md", "---\ntitle: Before\ndraft: true\n---\n\nText\n");
		await api.sites.current!.refresh();
		await vscode.window.showTextDocument(vscode.Uri.file(page));
		await until(() => api.details.current === page, "Details follows");
		details.view = { visible: true, webview: { postMessage: (message: { state?: { edit: number } }) => message.state && states.push(message.state) } };

		try {
			await panel().receive({ type: "ready" } as FromDetails);
			await panel().receive({ type: "edit", file: page, id: "title", value: "After", edit: 7 });
			// Closing a tab can leave the panel without a page for less time than it takes to draw
			details.setFile(undefined);
			details.setFile(page);
			states.length = 0;
			await until(() => states.length > 0, "new state");
			// With a lower number, the panel keeps showing its old value
			assert.strictEqual(states[states.length - 1].edit, 7);
		} finally {
			details.view = view;
		}

		await vscode.commands.executeCommand("workbench.action.files.revert");
		fs.rmSync(page);
		await api.sites.current!.refresh();
	});

	/** Answers the questions VS Code would ask, in order, and returns the ones that were asked. */
	async function answering(answers: unknown[], run: () => Thenable<unknown>): Promise<{ message: string; detail?: string; buttons: string[] }[]> {
		const window = vscode.window as unknown as Record<string, unknown>;
		const names = ["showWarningMessage", "showInformationMessage", "showQuickPick", "showInputBox"];
		const before = names.map((name) => window[name]);
		const asked: { message: string; detail?: string; buttons: string[] }[] = [];

		window.showQuickPick = async (items: unknown) => {
			const wanted = answers.shift();

			return (await (items as Thenable<unknown[]>)).find((item) => item === wanted || (item as { label?: string }).label === wanted);
		};
		window.showInputBox = (options: { value?: string }) => Promise.resolve(answers.shift() ?? options.value);
		window.showInformationMessage = (message: string) => {
			asked.push({ message, buttons: [] });

			return Promise.resolve(undefined);
		};
		window.showWarningMessage = (message: string, options?: { detail?: string }, ...buttons: string[]) => {
			asked.push({ message, detail: options?.detail, buttons });

			return Promise.resolve(answers.shift());
		};

		try {
			await run();
		} finally {
			for (const [i, name] of names.entries()) window[name] = before[i];
		}

		return asked;
	}

	const commit = (): void => {
		git("add", "content");
		git("commit", "--quiet", "-m", "Before");
		git("push", "--quiet");
	};
	const openPage = async (name: string): Promise<vscode.TextDocument> => (await vscode.window.showTextDocument(vscode.Uri.file(path.join(root, name)), { preview: false })).document;
	const cardOf = (name: string): NonNullable<ReturnType<TestApi["publisher"]["cardFor"]>> => api.publisher.cardFor(path.join(root, name))!;
	const online = (name: string): string[] => git("ls-tree", "-r", "--name-only", "origin/main").split("\n").filter((file) => file.includes(name));
	const cleanUp = async (): Promise<void> => {
		api.publisher.cancel();
		await vscode.commands.executeCommand("workbench.action.files.revert");
		await vscode.commands.executeCommand("workbench.action.closeAllEditors");
		git("reset", "--quiet", "--hard", "origin/main");
		git("clean", "-ffdq");
		await api.sites.current!.refresh(true);
	};

	suite("Edits while someone is typing", () => {
		const page = "content/drafts/busy.md";

		setup(async () => {
			await cleanUp();
			write(page, "---\ntitle: Before\ntags:\n  - A\ndraft: true\n---\n\nText\n");
			await api.sites.current!.refresh();
		});
		suiteTeardown(cleanUp);

		/** Types in the page right before each of the first edits, which VS Code then refuses. Returns how many it did. */
		const whileTyping = async (times: number, run: () => Promise<unknown>): Promise<number> => {
			const workspace = vscode.workspace as unknown as Record<string, unknown>;
			const { applyEdit } = vscode.workspace;
			let refused = 0;

			workspace.applyEdit = async (edit: vscode.WorkspaceEdit) => {
				const [uri] = edit.entries().find(([, edits]) => edits.length > 0) ?? [];

				if (!uri || refused === times) return applyEdit.call(vscode.workspace, edit);

				const document = await vscode.workspace.openTextDocument(uri);
				const typed = new vscode.WorkspaceEdit();

				typed.insert(uri, new vscode.Position(document.lineCount, 0), `typed ${++refused}\n`);
				await applyEdit.call(vscode.workspace, typed);

				return false;
			};

			try {
				await run();
			} finally {
				workspace.applyEdit = applyEdit;
			}

			return refused;
		};
		const edit = (id: string, value: string): Promise<void> => panel().receive({ type: "edit", file: path.join(root, page), id, value, edit: 1 });

		test("keeps both the title from the panel and the text", async () => {
			const document = await openPage(page);

			assert.strictEqual(await whileTyping(2, () => edit("title", "After")), 2);
			assert.strictEqual(document.getText(), "---\ntitle: After\ntags:\n  - A\ndraft: true\n---\n\nText\ntyped 1\ntyped 2\n");
		});

		test("says so when the page never stops changing", async () => {
			const document = await openPage(page);
			let refused = 0;
			const asked = await answering([], async () => {
				refused = await whileTyping(Infinity, () => edit("title", "After"));
			});

			assert.deepStrictEqual(asked.map((item) => item.message), ["VS Code didn't accept the change. Try it again."]);
			assert.ok(refused > 1 && refused < 10, String(refused));
			assert.match(document.getText(), /^title: Before$/m);
			assert.match(document.getText(), new RegExp(`typed ${refused}\n$`));
		});

		test("pencils in a draft and leaves the text to whoever is typing", async () => {
			const document = await openPage(page);

			await whileTyping(1, () => api.plan.move(document.uri.fsPath, third));
			assert.match(document.getText(), new RegExp(`^date: ${third}T`, "m"));
			assert.match(document.getText(), /^typed 1$/m);
			assert.ok(document.isDirty);
			assert.match(read(page), /^title: Before$/m);
			assert.doesNotMatch(read(page), /^date:/m);
		});

		test("redirects a live address and keeps the text", async () => {
			const live = "content/posts/2020/05-07-held-post.md";

			// Other tests start from what is committed
			fs.rmSync(path.join(root, page));
			write(live, "---\ntitle: Held Post\ntags:\n  - A\ndate: 2020-05-07T08:00:00Z\n---\n\nText\n");
			commit();
			await api.sites.current!.refresh();

			const document = await openPage(live);

			await active().edit((change) => change.replace(document.lineAt(1).range, "title: New Post"));
			await until(() => api.details.current === document.uri.fsPath, "the panel follows");
			await whileTyping(1, () => panel().receive({ type: "action", id: "newAddress" }));
			assert.match(document.getText(), /^ {2}- \/2020\/05\/held-post\/$|^aliases: \[\/2020\/05\/held-post\/\]$/m);
			assert.match(document.getText(), /^title: New Post$/m);
			assert.match(document.getText(), /^typed 1$/m);
		});

		test("publishes a page with its new text, or puts it back with all of it", async () => {
			await openPage(page);
			await run("publish");
			await whileTyping(Infinity, () => api.publisher.confirm("local"));
			assert.strictEqual(relative(), page);
			assert.match(active().document.getText(), /^draft: true$/m);
			assert.match(active().document.getText(), /^typed 1\ntyped 2$/m);

			await run("publish");
			await whileTyping(1, () => api.publisher.confirm("local"));
			await until(() => vscode.window.activeTextEditor !== undefined && relative().startsWith("content/posts/"), "published");
			assert.doesNotMatch(read(relative()), /^draft: true$/m);
			assert.match(read(relative()), /^Text\ntyped 1\ntyped 2$/m);
			assert.ok(!fs.existsSync(path.join(root, page)));
		});
	});

	suite("Pages that move in other ways", () => {
		setup(cleanUp);
		suiteTeardown(cleanUp);

		const rename = async (from: string, to: string): Promise<void> => {
			const edit = new vscode.WorkspaceEdit();

			edit.renameFile(vscode.Uri.file(path.join(root, from)), vscode.Uri.file(path.join(root, to)));
			await vscode.workspace.applyEdit(edit);
			await api.sites.current!.refresh();
		};
		const dated = (title: string, more = ""): string => `---\ntitle: ${title}\ntags:\n  - A\ndate: 2020-05-07T08:00:00Z\n${more}---\n\nText\n`;

		test("publishes a page again after undoing that it moved, and leaves 1 copy online", async () => {
			const draft = "content/drafts/undo-me.md";

			write(draft, "---\ntitle: Undo Me\ntags:\n  - A\ndraft: true\n---\n\nText\n");
			await api.sites.current!.refresh();
			await openPage(draft);
			await run("publish");
			await api.publisher.confirm("send");
			await until(() => relative().startsWith("content/posts/"), "published");

			const published = relative();

			await vscode.commands.executeCommand("workbench.action.focusActiveEditorGroup");
			await vscode.commands.executeCommand("undo");
			await until(() => fs.existsSync(path.join(root, draft)), "undone");
			await until(() => vscode.window.activeTextEditor !== undefined && relative() === draft && api.details.current === path.join(root, draft), "the panel follows");
			await api.sites.current!.refresh();
			assert.doesNotMatch(read(draft), /^draft: true$/m);

			const state = await api.details.describe();

			assert.deepStrictEqual(state.actions.map((action) => action.id), ["publish", "schedule", "revert"]);
			assert.match(state.page!.statusText, /still in the drafts folder/);

			for (const mode of ["send", "update"]) {
				await run(mode);
				assert.match(message(), /still in the drafts folder. Use Publish/);
				assert.deepStrictEqual(cardOf(draft).confirm, []);
			}

			await run("publish");
			assert.deepStrictEqual(cardOf(draft).sends?.files, [{ name: published, change: "changed" }]);
			assert.deepStrictEqual(cardOf(draft).checks.filter((check) => check.blocks), []);
			await api.publisher.confirm("send");
			await until(() => relative() === published, "published again");
			assert.deepStrictEqual(online("undo-me"), [published]);
			assert.strictEqual(git("status", "--porcelain", "content"), "");
		});

		test("removes the old file of a page that was renamed in the Explorer, and nothing once it's back", async () => {
			const [from, to] = ["content/posts/2020/05-07-before.md", "content/posts/2020/05-07-after.md"];

			write(from, dated("Before"));
			commit();
			await api.sites.current!.refresh();
			await rename(from, to);
			assert.strictEqual(api.sites.current!.backupOf(path.join(root, to)), "changed");
			await rename(to, from);
			assert.strictEqual(api.sites.current!.backupOf(path.join(root, from)), "saved");
			assert.strictEqual(git("status", "--porcelain", "content"), "");

			await rename(from, to);
			await openPage(to);
			await run("update");
			assert.deepStrictEqual(cardOf(to).sends?.files, [{ name: to, change: "moved" }]);
			await api.publisher.confirm("send");
			assert.deepStrictEqual(lastSent(), [`A\t${to}`, `D\t${from}`]);
			assert.strictEqual(git("status", "--porcelain", "content"), "");
		});

		test("follows the pages in a folder that is renamed, and sends only 1 of them", async () => {
			write("content/trips/one.md", dated("One"));
			write("content/trips/two/index.md", dated("Two"));
			write("content/trips/two/photo.png", "1");
			commit();
			await api.sites.current!.refresh();
			await rename("content/trips", "content/travel");
			await openPage("content/travel/two/index.md");
			await run("update");
			assert.deepStrictEqual(cardOf("content/travel/two/index.md").sends?.files, [{ name: "content/travel/two/index.md", change: "moved" }, { name: "content/travel/two/photo.png", change: "moved" }]);
			await api.publisher.confirm("send");
			assert.deepStrictEqual(lastSent(), ["A\tcontent/travel/two/index.md", "A\tcontent/travel/two/photo.png", "D\tcontent/trips/two/index.md", "D\tcontent/trips/two/photo.png"]);
			assert.strictEqual(api.sites.current!.backupOf(path.join(root, "content/travel/one.md")), "changed");
		});
	});

	suite("What is sent and where it ends up", () => {
		setup(cleanUp);
		suiteTeardown(cleanUp);

		const old = "content/posts/2020/05-07-old-post";
		/** Files are named after the date as it's written, which is in UTC on this site. */
		const today = (): string => dayIn(new Date(), "UTC");
		const publishedAt = (slug: string): string => `content/posts/${today().slice(0, 4)}/${today().slice(5)}-${slug}`;
		const names = (file: string): string[] => cardOf(file).sends!.files.map((item) => item.name).sort();
		const sentNames = (): string[] => lastSent().map((line) => line.slice(2));

		test("sends every file of a new bundle, except what Git ignores", async () => {
			const draft = "content/drafts/fresh/index.md";

			write(draft, "---\ntitle: Fresh\ntags:\n  - A\ndraft: true\n---\n\n[Slides](slides.pdf)\n");
			write("content/drafts/fresh/slides.pdf", "pdf");
			write("content/drafts/fresh/debug.log", "log");
			write(".git/info/exclude", "*.log\n");

			try {
				await api.sites.current!.refresh();
				await openPage(draft);
				await run("publish");

				const listed = names(draft);

				assert.deepStrictEqual(listed, [`${publishedAt("fresh")}/index.md`, `${publishedAt("fresh")}/slides.pdf`]);
				await api.publisher.confirm("send");
				assert.deepStrictEqual(sentNames(), listed);
			} finally {
				write(".git/info/exclude", "");
			}
		});

		test("never sends other files of a bundle that went to the drafts and back", async () => {
			const day = publishedAt("trip");

			write(`${day}/index.md`, `---\ntitle: Trip\ntags:\n  - A\ndate: ${today()}T00:00:00Z\n---\n\nText\n`);
			write(`${day}/data.csv`, "1");
			commit();
			await api.sites.current!.refresh();
			await openPage(`${day}/index.md`);
			await run("revert");
			await api.publisher.confirm("local");
			await until(() => relative() === "content/drafts/trip/index.md", "draft");
			await run("publish");
			// What didn't change isn't sent, so it isn't listed
			assert.deepStrictEqual(names("content/drafts/trip/index.md"), [`${day}/index.md`]);
			await api.publisher.confirm("local");
			await until(() => relative() === `${day}/index.md`, "back");
			write(`${day}/data.csv`, "private");
			write(`${day}/notes-to-self.txt`, "secret");
			await api.sites.current!.refresh();
			await run("update");
			assert.deepStrictEqual(names(`${day}/index.md`), [`${day}/index.md`]);
			await api.publisher.confirm("send");
			assert.deepStrictEqual(sentNames(), [`${day}/index.md`]);
		});

		test("lists a file that is gone from a bundle that moved", async () => {
			const day = publishedAt("gone");

			write(`${day}/index.md`, `---\ntitle: Gone\ntags:\n  - A\ndate: ${today()}T00:00:00Z\n---\n\nText\n`);
			write(`${day}/extra.csv`, "1");
			commit();
			fs.rmSync(path.join(root, day, "extra.csv"));
			await api.sites.current!.refresh();
			await openPage(`${day}/index.md`);
			await run("revert");
			assert.deepStrictEqual(cardOf(`${day}/index.md`).sends?.files, [{ name: "content/drafts/gone/index.md", change: "moved" }, { name: `${day}/extra.csv`, change: "removed" }]);
			await api.publisher.confirm("send");
			assert.deepStrictEqual(lastSent(), ["A\tcontent/drafts/gone/index.md", `D\t${day}/extra.csv`, `D\t${day}/index.md`]);
		});

		test("refuses to send a page in a repository of its own before anything changes", async () => {
			const draft = "---\ntitle: Inside\ndraft: true\n---\n\nText\n";

			write("content/notes/inside.md", draft);
			execFileSync("git", ["init", "--quiet"], { cwd: path.join(root, "content/notes") });
			await api.sites.current!.refresh();
			await openPage("content/notes/inside.md");
			await run("send");
			assert.match(message(), /isn't in the Git repository of the site/);
			assert.deepStrictEqual(cardOf("content/notes/inside.md").confirm, []);

			// It can still be published here
			await run("publish");
			assert.match(message(), /isn't in the Git repository of the site/);
			assert.deepStrictEqual(cardOf("content/notes/inside.md").confirm.map((button) => button.id), ["local"]);
			assert.strictEqual(cardOf("content/notes/inside.md").sends, undefined);
			await api.publisher.confirm("send");
			assert.strictEqual(read("content/notes/inside.md"), draft);
		});

		test("asks what to do with a live address when a page is published again", async () => {
			write(`${old}.md`, "---\ntitle: Old Post\ntags:\n  - A\ndate: 2020-05-07T08:00:00Z\n---\n\nText\n");
			commit();
			await api.sites.current!.refresh();
			await openPage(`${old}.md`);
			await run("revert");
			assert.match(cardOf(`${old}.md`).notes.join(" "), /Links to this page stop working/);
			await api.publisher.confirm("local");

			const draft = "content/drafts/old-post.md";

			await until(() => relative() === draft, "draft");
			await until(() => api.details.current === path.join(root, draft), "the panel follows");

			for (const mode of ["schedule", "publish"]) {
				await run(mode);
				assert.match(message(), /\/2020\/05\/old-post\/ on the site now/);
				assert.deepStrictEqual(cardOf(draft).confirm, []);
			}

			const { notice } = await api.details.describe();

			assert.strictEqual(notice?.old, "/2020/05/old-post/");
			// A slug can't bring the month back
			assert.deepStrictEqual(notice.buttons.map((button) => button.id), ["newAddress"]);
			await panel().receive({ type: "action", id: "newAddress" });
			assert.deepStrictEqual(cardOf(draft).checks.filter((check) => check.blocks), []);
			await api.publisher.confirm("send");
			assert.match(git("show", `origin/main:${publishedAt("old-post")}.md`), /^aliases:\s+- \/2020\/05\/old-post\/$|^aliases: \[\/2020\/05\/old-post\/\]$/m);
			assert.deepStrictEqual(online("old-post"), [`${publishedAt("old-post")}.md`]);
		});

		test("can keep a live address when a page is published again with another title", async () => {
			write(`${publishedAt("first-title")}.md`, `---\ntitle: First Title\ntags:\n  - A\ndate: ${today()}T00:00:00Z\n---\n\nText\n`);
			commit();
			await api.sites.current!.refresh();
			await openPage(`${publishedAt("first-title")}.md`);
			await run("revert");
			await api.publisher.confirm("local");
			await until(() => relative() === "content/drafts/first-title.md", "draft");

			const { document } = active();

			await active().edit((edit) => edit.replace(new vscode.Range(0, 0, document.lineCount, 0), document.getText().replace("First Title", "Second Title")));
			await until(() => api.details.current === document.uri.fsPath, "the panel follows");
			await run("publish");
			assert.match(message(), /first-title\/ on the site now/);
			await panel().receive({ type: "action", id: "keepAddress" });
			assert.match(active().document.getText(), /^slug: first-title$/m);
			assert.deepStrictEqual(cardOf("content/drafts/first-title.md").checks.filter((check) => check.blocks), []);
			assert.match(cardOf("content/drafts/first-title.md").address!, /\/first-title\/$/);
		});

		test("only says that links stop working for a page that is live", async () => {
			write(placeOf(first), `---\ntitle: Planned\ntags:\n  - A\ndate: ${first}T14:00:00Z\n---\n\nText\n`);
			commit();
			await api.sites.current!.refresh();
			await openPage(placeOf(first));
			await run("revert");
			assert.doesNotMatch(cardOf(placeOf(first)).notes.join(" "), /stop working/);
		});

		test("keeps the address of a page that was left right after its title changed", async () => {
			const page = "content/posts/2020/05-07-left.md";

			write(page, "---\ntitle: Left\ntags:\n  - A\ndate: 2020-05-07T08:00:00Z\n---\n\nText\n");
			commit();
			await api.sites.current!.refresh();

			const document = await openPage(page);

			await until(() => api.details.current === document.uri.fsPath, "the panel follows");
			await panel().receive({ type: "edit", file: document.uri.fsPath, id: "title", value: "Left Behind", edit: 1 });
			await openPage("content/about.md");
			await until(() => /^slug: left$/m.test(document.getText()), "slug");
			assert.doesNotMatch(active().document.getText(), /^slug:/m);
			await openPage(page);
		});

		test("keeps line breaks in a field where other pages have 1 line", async () => {
			const page = (name: string, place: string): void => write(`content/places/${name}.md`, `---\ntitle: ${name}\nplace: ${place}\n---\n\nText\n`);

			for (let i = 0; i < 20; i++) page(`a${i}`, "Here");

			// Older ones come later by name, and only the newest 20 say what a field is like
			page("multi", "|\n  Street 1\n  City");
			page("folded", ">\n  Only 1 line");
			await api.sites.current!.refresh();

			for (const [name, kind] of [["multi", "longText"], ["folded", "text"]]) {
				await openPage(`content/places/${name}.md`);
				await until(() => api.details.current === path.join(root, `content/places/${name}.md`), "the panel follows");
				assert.strictEqual((await api.details.describe()).fields.find((field) => field.id === "place")?.kind, kind);
			}
		});

		test("doesn't make a draft of something that Hugo never publishes", async () => {
			write("content/shelf/index.md", "---\ntitle: Shelf\nheadless: true\n---\n");
			write("content/shelf/it.md", "---\ntitle: It\nrating: 5\n---\n");
			await api.sites.current!.refresh();
			await answering(["Shelf", "The Stand", undefined], () => run("newOther"));
			await until(() => vscode.window.activeTextEditor !== undefined && relative() === "content/shelf/the-stand.md", "the new page");
			assert.match(active().document.getText(), /^title: "?The Stand"?$/m);
			assert.doesNotMatch(active().document.getText(), /^draft:/m);
		});
	});

	suite("Changes on many pages", () => {
		setup(cleanUp);
		suiteTeardown(cleanUp);

		test("renames a tag after 1 question, and saves what was saved before", async () => {
			write("content/plain.md", "---\ntitle: Plain\ntags: [Old, Other]\n---\n\nText\n");
			write("content/marked.md", "\uFEFF---\ntitle: Marked\ntags: [Old, Other]\n---\n\nText\n");
			write("content/typing.md", "---\ntitle: Typing\ntags: [Old]\n---\n\nText\n");
			await api.sites.current!.refresh();

			const document = await openPage("content/typing.md");

			await active().edit((edit) => edit.insert(document.lineAt(document.lineCount - 1).range.end, "More"));
			assert.match((await answering(["Old", "New", undefined], () => run("renameTerm")))[0].message, /^Rename “Old” to “New” on 3 pages\?$/);
			assert.match(read("content/plain.md"), /^tags: \[Old, Other\]$/m, "nothing changes without an answer");

			const [question, done] = await answering(["Old", "New", "Rename"], () => run("renameTerm"));

			assert.deepStrictEqual(question.detail?.split("\n").sort(), ["Marked", "Plain", "Typing"]);
			assert.deepStrictEqual(question.buttons, ["Rename", "Choose Pages…"]);
			assert.strictEqual(done.message, "Renamed on 3 pages.");
			assert.strictEqual(read("content/plain.md"), "---\ntitle: Plain\ntags: [New, Other]\n---\n\nText\n");
			assert.strictEqual(read("content/marked.md"), "\uFEFF---\ntitle: Marked\ntags: [New, Other]\n---\n\nText\n");
			// Someone is still working on this one
			assert.match(read("content/typing.md"), /^tags: \[Old\]$/m);
			assert.match(document.getText(), /^tags: \[New\]$/m);
			assert.ok(document.isDirty);
		});

		test("says so when no pages were ticked", async () => {
			write("content/unticked.md", "---\ntitle: Plain\ntags: [Old, Other]\n---\n\nText\n");
			await api.sites.current!.refresh();

			const workspace = vscode.workspace as unknown as Record<string, unknown>;
			const { applyEdit } = vscode.workspace;

			workspace.applyEdit = () => Promise.resolve(false);

			try {
				const asked = await answering(["Old", "New", "Choose Pages…"], () => run("renameTerm"));

				assert.strictEqual(asked.at(-1)!.message, "Nothing was renamed. Only pages you tick are changed.");
			} finally {
				workspace.applyEdit = applyEdit;
			}
		});

		test("renames an image on every page that has it, and no image of a bundle", async () => {
			const site = api.sites.current!;

			write("static/cover.jpg", "site");
			write("content/mixed.md", "---\ntitle: Mixed\n---\n\nOne\r\nTwo\r\nThree\n\n![Cover](/cover.jpg)\n");
			write("content/marked-image.md", "\uFEFF---\ntitle: Marked\n---\n\n![Cover](/cover.jpg)\n");
			write("content/own/index.md", "---\ntitle: Own\ncover: cover.jpg\n---\n\n![Cover](cover.jpg) ![Site](/cover.jpg)\n");
			write("content/own/cover.jpg", "own");
			await site.refresh();

			const image = (await listImages(root, site.config!, site.pages)).find((item) => item.path === "/cover.jpg")!;
			let renamed = false;
			const [question] = await answering(["banner", "Rename"], async () => {
				renamed = await renameImage(site, image);
			});

			assert.strictEqual(question.message, "Rename cover.jpg to banner.jpg on 3 pages?");
			// Without some of the pages, those would lose the image
			assert.deepStrictEqual(question.buttons, ["Rename"]);
			assert.ok(renamed && fs.existsSync(path.join(root, "static/banner.jpg")) && !fs.existsSync(path.join(root, "static/cover.jpg")));
			assert.match(read("content/mixed.md"), /^!\[Cover\]\(\/banner\.jpg\)$/m);
			assert.match(read("content/marked-image.md"), /^!\[Cover\]\(\/banner\.jpg\)$/m);
			assert.strictEqual(read("content/own/index.md"), "---\ntitle: Own\ncover: cover.jpg\n---\n\n![Cover](cover.jpg) ![Site](/banner.jpg)\n");
		});
	});

	suite("Preview servers", () => {
		const preview = (): { message: { url?: string }; panel?: unknown; server?: unknown } => api.preview as unknown as { message: { url?: string }; panel?: unknown; server?: unknown };
		const started = (): number[] => {
			const log = path.join(path.dirname(vscode.workspace.getConfiguration("kanaCms").get<string>("hugoPath")!), "servers.txt");

			return fs.existsSync(log) ? fs.readFileSync(log, "utf8").split("\n").filter(Boolean).map(Number) : [];
		};
		const running = (): number[] => started().filter((pid) => {
			try {
				return process.kill(pid, 0);
			} catch {
				return false;
			}
		});
		const tabs = (): vscode.Tab[] => vscode.window.tabGroups.all.flatMap((group) => group.tabs).filter((tab) => tab.input instanceof vscode.TabInputWebview);
		/** VS Code can list the tab of a new panel late, and tell the panel late that its tab was closed. */
		const close = async (): Promise<void> => {
			if (preview().panel) await until(() => tabs().length > 0, "the tab of the preview");

			await vscode.window.tabGroups.close(tabs());
			await until(() => preview().panel === undefined, "the preview closes");
		};

		setup(async () => {
			await close();
			await until(() => running().length === 0, "no servers from before");
		});
		suiteTeardown(async () => {
			await close();
			await cleanUp();
		});

		test("stops a server that is still starting when the preview closes", async () => {
			const count = started().length;

			await openPage("content/about.md");
			void run("preview");
			await until(() => started().length === count + 1, "the first server");
			await close();
			await openPage("content/about.md");
			void run("preview");
			await until(() => preview().server !== undefined, "the second server");
			assert.strictEqual(started().length, count + 2);
			assert.strictEqual(running().length, 1);
			await close();
			await until(() => running().length === 0, "none left");
		});

		test("shows the right site after switching while Hugo starts", async () => {
			const count = started().length;
			const main = api.sites.current!;

			write("other-site/hugo.toml", "");
			write("other-site/content/elsewhere.md", "---\ntitle: Elsewhere\n---\n\nText\n");

			try {
				await openPage("content/about.md");
				void run("preview");
				await until(() => started().length === count + 1, "the first server");
				await openPage("other-site/content/elsewhere.md");
				await until(() => preview().server !== undefined && preview().message.url !== undefined, "the page");
				assert.strictEqual(await (await fetch(preview().message.url!)).text(), `${path.join(root, "other-site")} /elsewhere/`);
				assert.strictEqual(running().length, 1);
			} finally {
				await openPage("content/about.md");
				await until(() => api.sites.current === main, "back");
			}
		});
	});

	suite("Names of drafts", () => {
		const draft = (title: string, body = "Text"): string => `---\ntitle: ${title}\ndraft: true\n---\n\n${body}\n`;
		/** VS Code has no active editor for a moment while a tab gets another file. */
		const isAt = (name: string): boolean => vscode.window.activeTextEditor !== undefined && relative() === name;
		const setTitle = async (from: string, to: string): Promise<void> => {
			const { document } = active();
			const start = document.getText().indexOf(`title: ${from}`) + "title: ".length;

			await active().edit((edit) => edit.replace(new vscode.Range(document.positionAt(start), document.positionAt(start + from.length)), to));
		};
		const open = async (name: string, text: string): Promise<void> => {
			write(name, text);
			await api.sites.current!.refresh();
			await vscode.window.showTextDocument(vscode.Uri.file(path.join(root, name)), { preview: false });
		};
		/** Long enough for a rename that shouldn't happen. */
		const pause = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 700));

		test("updates links when a title changes again while the site is still being read", async () => {
			const site = api.sites.current!;

			write("content/reading.md", "---\ntitle: Reading\n---\n\n{{< ref \"20260101-080005.md\" >}} [url](/20260101-080005/)\n");
			await open("content/drafts/20260101-080005.md", draft("\"\""));

			// The draft has its new name by then, but the links to it are still the old ones
			const early = vscode.workspace.onWillSaveTextDocument((event) => {
				if (event.document.uri.fsPath === path.join(root, "content/reading.md")) event.waitUntil(site.refresh());
			});

			try {
				await setTitle("\"\"", "Early Name");
				await active().document.save();
				await until(() => isAt("content/drafts/early-name.md") && read("content/reading.md").includes("(/early-name/)"), "named after the title");
				await setTitle("Early Name", "Later Name");
				await active().document.save();
				await until(() => isAt("content/drafts/later-name.md"), "followed the title");
				await until(() => read("content/reading.md").includes("ref \"later-name.md\"") && read("content/reading.md").includes("(/later-name/)"), "links");
			} finally {
				early.dispose();
				await vscode.commands.executeCommand("workbench.action.closeActiveEditor");
				fs.rmSync(path.join(root, "content/drafts/later-name.md"), { force: true });
				fs.rmSync(path.join(root, "content/reading.md"));
				await site.refresh();
			}
		});

		test("follows the title when a draft is saved, along with its links and what is online", async () => {
			const site = api.sites.current!;

			write("content/linking.md", "---\ntitle: Linking\n---\n\n{{< ref \"20260101-080000.md\" >}} [url](/20260101-080000/)\n");
			await open("content/drafts/20260101-080000.md", draft("\"\""));
			git("add", "content/drafts/20260101-080000.md", "content/linking.md");
			git("commit", "--quiet", "-m", "Draft");
			git("push", "--quiet");
			await site.refresh();

			await setTitle("\"\"", "First Name");
			await active().document.save();
			await until(() => isAt("content/drafts/first-name.md"), "named after the title");
			assert.ok(!fs.existsSync(path.join(root, "content/drafts/20260101-080000.md")));
			await until(() => read("content/linking.md").includes("ref \"first-name.md\"") && read("content/linking.md").includes("(/first-name/)"), "links");
			assert.strictEqual(site.backupOf(active().document.uri.fsPath), "changed");

			// Right away, before the site was read again
			await setTitle("First Name", "Second Name");
			await active().document.save();
			await until(() => isAt("content/drafts/second-name.md"), "followed the title");
			await until(() => read("content/linking.md").includes("ref \"second-name.md\"") && read("content/linking.md").includes("(/second-name/)"), "links");
			await site.refresh();

			await run("send");
			assert.deepStrictEqual(api.publisher.cardFor(active().document.uri.fsPath)?.checks, []);
			await api.publisher.confirm("send");
			assert.deepStrictEqual(lastSent(), ["A\tcontent/drafts/second-name.md", "D\tcontent/drafts/20260101-080000.md", "M\tcontent/linking.md"]);
			assert.strictEqual(site.backupOf(active().document.uri.fsPath), "saved");
		});

		test("names a draft that is saved online before it was saved here", async () => {
			await setTitle("Second Name", "Third Name");
			await run("send");
			await api.publisher.confirm("send");
			assert.strictEqual(relative(), "content/drafts/third-name.md");
			assert.deepStrictEqual(lastSent(), ["A\tcontent/drafts/third-name.md", "D\tcontent/drafts/second-name.md", "M\tcontent/linking.md"]);
		});

		test("keeps the name while a page that links to it has other changes", async () => {
			write("content/linking.md", `${read("content/linking.md")}Not finished\n`);
			await api.sites.current!.refresh();
			await setTitle("Third Name", "Fourth Name");
			await active().document.save();
			await pause();
			assert.strictEqual(relative(), "content/drafts/third-name.md");
			fs.rmSync(path.join(root, "content/linking.md"));
		});

		test("keeps names that were picked, and those of pages that aren't drafts in the folder", async () => {
			for (const [name, text] of [
				["content/drafts/picked.md", draft("Something")],
				["content/posts/20260101-080000.md", draft("Something")],
				["content/drafts/20260101-080001.md", "---\ntitle: Something\n---\n\nText\n"],
			]) {
				await open(name, text);
				await setTitle("Something", "Something Else");
				await active().document.save();
				await pause();
				assert.strictEqual(relative(), name);
				await vscode.commands.executeCommand("workbench.action.closeActiveEditor");
				fs.rmSync(path.join(root, name));
			}
		});

		test("never replaces another draft, and moves a bundle as a whole", async () => {
			write("content/drafts/taken.md", draft("Taken"));
			write("content/drafts/20260101-080002/photo.png", "1");
			await open("content/drafts/20260101-080002/index.md", draft("\"\""));
			await setTitle("\"\"", "Taken");
			await active().document.save();
			await until(() => isAt("content/drafts/taken-2/index.md"), "moved the folder");
			assert.ok(fs.existsSync(path.join(root, "content/drafts/taken-2/photo.png")));
			assert.strictEqual(read("content/drafts/taken.md"), draft("Taken"));
		});

		test("waits for the rest of a title when VS Code saves by itself", async () => {
			const settings = vscode.workspace.getConfiguration("files");

			await open("content/drafts/20260101-080004.md", draft("\"\""));
			await settings.update("autoSave", "afterDelay", vscode.ConfigurationTarget.Global);

			try {
				await setTitle("\"\"", "Half");
				await until(() => read("content/drafts/20260101-080004.md").includes("title: Half"), "saved by itself");
				await pause();
				assert.strictEqual(relative(), "content/drafts/20260101-080004.md");
				await setTitle("Half", "Half and Half");
				await until(() => isAt("content/drafts/half-and-half.md"), "named after the title");
				assert.ok(!fs.existsSync(path.join(root, "content/drafts/half.md")));
			} finally {
				await settings.update("autoSave", undefined, vscode.ConfigurationTarget.Global);
			}
		});

		test("takes edits from the panel that were on their way, and leaves front matter open", async () => {
			await open("content/drafts/20260101-080003.md", draft("\"\""));
			await until(() => active().visibleRanges[0].end.line === 0, "fold");
			await run("toggleFrontMatter");
			await until(() => active().visibleRanges[0].end.line > 0, "unfold");

			const file = active().document.uri.fsPath;

			await until(() => api.details.current === file, "Details follows");

			const { key } = (await api.details.describe()).page!;

			await setTitle("\"\"", "Typing");
			await active().document.save();
			await until(() => isAt("content/drafts/typing.md"), "named after the title");
			await until(() => api.details.current === path.join(root, "content/drafts/typing.md"), "Details follows");
			assert.strictEqual((await api.details.describe()).page!.key, key);
			await panel().receive({ type: "edit", file: key, id: "title", value: "Typing On", edit: 1 });
			assert.match(active().document.getText(), /^title: Typing On$/m);
			await pause();
			assert.ok(active().visibleRanges[0].end.line > 0);
			await active().document.save();
			await until(() => isAt("content/drafts/typing-on.md"), "followed the title");
		});
	});
});
