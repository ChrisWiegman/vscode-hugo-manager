import * as assert from "assert";
import * as fs from "fs";
import * as path from "path";
import * as vscode from "vscode";
import type { TestApi } from "../../src/extension";
import { pageStats } from "../../src/stats";

const NAMES = {
	manager: "chriswiegman.vscode-hugo-manager",
	linker: "chriswiegman.vscode-hugo-linker",
	importer: "chriswiegman.vscode-hugo-image-importer",
	counter: "chriswiegman.cw-markdown-word-count",
};

/** Runs only with the other extensions of the pack loaded, through WITH_EXTENSIONS. */
suite("All 4 extensions together", () => {
	let api: TestApi;
	let root: string;
	let uri: vscode.Uri;
	let original: string;
	let source: string;

	async function until(check: () => boolean | Promise<boolean>, what: string): Promise<void> {
		for (let i = 0; i < 100; i++) {
			if (await check()) return;

			await new Promise((resolve) => setTimeout(resolve, 50));
		}

		assert.fail(`Timed out: ${what}`);
	}

	suiteSetup(async function() {
		if (Object.values(NAMES).some((name) => !vscode.extensions.getExtension(name))) this.skip();

		await Promise.all(Object.values(NAMES).map((name) => vscode.extensions.getExtension(name)!.activate()));
		api = vscode.extensions.getExtension<TestApi>(NAMES.manager)!.exports;
		root = fs.realpathSync(vscode.workspace.workspaceFolders![0].uri.fsPath);
		await api.sites.current!.ready();
		uri = vscode.Uri.file(api.sites.current!.pages.find((page) => page.title === "Post 1")!.file);
		original = fs.readFileSync(uri.fsPath, "utf8");
		source = path.join(path.dirname(root), "Dropped.png");
		fs.writeFileSync(source, "not really an image");
	});

	setup(async () => {
		await vscode.window.showTextDocument(uri);
	});

	teardown(async () => {
		await vscode.commands.executeCommand("workbench.action.files.revert");
		fs.writeFileSync(uri.fsPath, original);
		fs.rmSync(path.join(root, "assets"), { recursive: true, force: true });
	});

	const data = (): vscode.DataTransfer => {
		const transfer = new vscode.DataTransfer();

		transfer.set("text/uri-list", new vscode.DataTransferItem(vscode.Uri.file(source).toString()));

		return transfer;
	};

	test("leaves dropped images to the importer and handles pasted ones", async () => {
		const { document } = vscode.window.activeTextEditor!;
		const end = document.lineAt(document.lineCount - 1).range.end;
		const { token } = new vscode.CancellationTokenSource();
		const context = {} as vscode.DocumentPasteEditContext;

		assert.strictEqual(await api.imagePaste.provideDocumentDropEdits(document, end, data(), token), undefined);
		assert.strictEqual((await api.imagePaste.provideDocumentPasteEdits(document, [new vscode.Range(end, end)], data(), context, token))?.length, 1);
	});

	test("shows an image from the importer in Details and keeps the front matter folded", async () => {
		const editor = vscode.window.activeTextEditor!;
		const edit = new vscode.WorkspaceEdit();
		const folded = (): boolean => editor.visibleRanges[0].end.line === 0;

		edit.insert(uri, new vscode.Position(2, 0), "images:\n  -\n");
		await vscode.workspace.applyEdit(edit);

		if (!folded()) await vscode.commands.executeCommand("hugoManager.toggleFrontMatter");

		await until(folded, "fold");

		const paths = await vscode.commands.executeCommand<string[]>("hugoImageImporter.import", uri, [vscode.Uri.file(source)], 0);

		assert.match(paths[0], /^\/images\/\d{4}\/\d{2}\/dropped\.png$/);
		assert.ok(fs.existsSync(path.join(root, "assets", paths[0])));
		assert.ok(editor.document.getText().includes(`images:\n  - ${paths[0]}\n`), editor.document.getText());
		await new Promise((resolve) => setTimeout(resolve, 600));
		await until(folded, "still folded");

		const { fields } = await api.details.describe();

		assert.ok(JSON.stringify(fields).includes(paths[0]));
	});

	test("suggests each page once while typing a link", async () => {
		const editor = vscode.window.activeTextEditor!;
		const line = editor.document.lineCount - 1;

		await editor.edit((edit) => edit.insert(editor.document.lineAt(line).range.end, "[About](/ab"));

		const at = editor.document.lineAt(editor.document.lineCount - 1).range.end;
		const about = async (): Promise<vscode.CompletionItem[]> => {
			const list = await vscode.commands.executeCommand<vscode.CompletionList>("vscode.executeCompletionItemProvider", uri, at, "/");

			return list.items.filter((item) => JSON.stringify([item.label, item.insertText, item.detail]).includes("/about/"));
		};

		await until(async () => (await about()).length > 0, "suggestions");
		assert.strictEqual((await about()).length, 1);
	});

	test("counts words like the status bar", async () => {
		const editor = vscode.window.activeTextEditor!;
		const counter = vscode.extensions.getExtension<{ countWords: (text: string) => number; statusBarItem: vscode.StatusBarItem }>(NAMES.counter)!.exports;

		// The 2 count these differently by themselves
		await editor.edit((edit) => edit.insert(editor.document.lineAt(editor.document.lineCount - 1).range.end, "\n日本語 text\n"));

		const words = counter.countWords(editor.document.getText());

		assert.notStrictEqual(pageStats("日本語 text").words, counter.countWords("日本語 text"));
		await until(() => counter.statusBarItem.text.includes(` ${words} `), "status bar");
		assert.match((await api.details.describe()).stats ?? "", /\+4 words since you opened it/);
	});
});
