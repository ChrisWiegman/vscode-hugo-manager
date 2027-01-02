import * as vscode from "vscode";
import { readFrontMatter } from "./frontMatter";
import { SiteManager } from "./siteStore";
import { movedTo } from "./ui";

/** Folds front matter when a page opens and dims the line that stays visible. */
export class FrontMatterFold implements vscode.FoldingRangeProvider, vscode.Disposable {
	private readonly dimmed = vscode.window.createTextEditorDecorationType({ opacity: "0.35" });
	/** Pages that were folded once since they were opened. */
	private readonly done = new Set<string>();
	private readonly folded = new Set<string>();
	private opening?: vscode.TextEditor;
	private readonly disposables: vscode.Disposable[] = [this.dimmed];

	constructor(private readonly sites: SiteManager) {
		this.disposables.push(
			vscode.languages.registerFoldingRangeProvider({ language: "markdown", scheme: "file" }, this),
			vscode.window.onDidChangeActiveTextEditor((editor) => void this.opened(editor)),
			vscode.workspace.onDidCloseTextDocument((document) => {
				this.done.delete(document.uri.toString());
				this.folded.delete(document.uri.toString());
			}),
			vscode.workspace.onWillRenameFiles((event) => this.carryOver(event)),
			vscode.window.onDidChangeTextEditorVisibleRanges(({ textEditor }) => this.track(textEditor)),
			vscode.workspace.onDidSaveTextDocument((document) => void this.showErrors(document)),
		);
	}

	dispose(): void {
		vscode.Disposable.from(...this.disposables).dispose();
	}

	provideFoldingRanges(document: vscode.TextDocument): vscode.FoldingRange[] {
		if (!this.sites.contentStore(document.uri)) return [];

		const matter = readFrontMatter(document.getText());

		return matter && matter.endLine > 0 ? [new vscode.FoldingRange(0, matter.endLine, vscode.FoldingRangeKind.Region)] : [];
	}

	async opened(editor: vscode.TextEditor | undefined): Promise<void> {
		if (!editor || !this.applies(editor)) return;

		const key = editor.document.uri.toString();
		const matter = readFrontMatter(editor.document.getText());

		if (!matter) return;

		editor.setDecorations(this.dimmed, [editor.document.lineAt(0).range]);

		if (this.done.has(key) || !vscode.workspace.getConfiguration("kanaCms").get("frontMatter.fold", true)) return;

		// The error is easier to fix when it can be seen
		if (matter.error || matter.endLine === 0) {
			this.done.add(key);

			return;
		}

		if (this.opening === editor) return;

		this.opening = editor;

		await this.fold(editor);

		if (this.opening === editor) this.opening = undefined;

		// VS Code can replace the editor while it folds. The new one still has to be folded, so the page isn't done.
		if (vscode.window.activeTextEditor !== editor) return;

		this.done.add(key);

		// A new editor starts on the first line, where typing would break the front matter
		if (editor.selection.isEmpty && editor.selection.active.isEqual(new vscode.Position(0, 0))) this.moveToBody(editor);
	}

	async toggle(): Promise<void> {
		const editor = vscode.window.activeTextEditor;

		if (!editor || !this.applies(editor)) return;

		if (this.isFolded(editor)) {
			this.folded.delete(editor.document.uri.toString());
			await vscode.commands.executeCommand("editor.unfold", { selectionLines: [0], levels: 1 });
			editor.revealRange(new vscode.Range(0, 0, 0, 0));
		} else {
			await this.fold(editor);
		}
	}

	/** Folds the front matter unless it already is. */
	async close(): Promise<void> {
		const editor = vscode.window.activeTextEditor;

		if (editor && this.applies(editor) && !this.isFolded(editor) && !readFrontMatter(editor.document.getText())?.error) await this.fold(editor);
	}

	async unfold(editor: vscode.TextEditor): Promise<void> {
		if (this.isFolded(editor)) await vscode.commands.executeCommand("editor.unfold", { selectionLines: [0], levels: 1 });
	}

	/** Runs an edit made from outside the editor and folds again if that opened the fold. */
	async keep(uri: vscode.Uri, edit: () => Promise<unknown>): Promise<void> {
		const key = uri.toString();
		const wasFolded = this.folded.has(key);

		await edit();

		const editor = vscode.window.activeTextEditor;

		if (wasFolded && editor?.document.uri.toString() === key && !this.isFolded(editor) && editor.visibleRanges[0]?.start.line === 0) await this.fold(editor);
	}

	/** Puts the cursor in the text of the page. */
	moveToBody(editor: vscode.TextEditor): void {
		const matter = readFrontMatter(editor.document.getText());

		if (!matter) return;

		let position = editor.document.positionAt(matter.bodyStart);

		// Skip the blank line under the front matter, but don't go looking further
		if (editor.document.lineAt(position.line).isEmptyOrWhitespace && position.line + 1 < editor.document.lineCount) position = position.translate(1);

		editor.selection = new vscode.Selection(position, position);
	}

	/** Leaves front matter open in a page that gets another name, as someone may be editing it. */
	private carryOver(event: vscode.FileWillRenameEvent): void {
		for (const key of [...this.done]) {
			const file = vscode.Uri.parse(key).fsPath;
			const moved = movedTo(file, event);

			if (moved !== file && !this.folded.has(key)) this.done.add(vscode.Uri.file(moved).toString());
		}
	}

	private applies(editor: vscode.TextEditor): boolean {
		const input = vscode.window.tabGroups.activeTabGroup.activeTab?.input;

		return editor.document.languageId === "markdown"
			&& !(input instanceof vscode.TabInputTextDiff)
			&& this.sites.contentStore(editor.document.uri) !== undefined;
	}

	/** Hidden lines are left out of the visible ranges. */
	private isFolded(editor: vscode.TextEditor): boolean {
		return editor.visibleRanges.length > 0 && !editor.visibleRanges.some((range) => range.contains(new vscode.Position(1, 0)))
			&& (editor.visibleRanges[0].start.line === 0 ? editor.visibleRanges[0].end.line === 0 : this.folded.has(editor.document.uri.toString()));
	}

	private track(editor: vscode.TextEditor): void {
		const key = editor.document.uri.toString();

		if (editor.visibleRanges.some((range) => range.contains(new vscode.Position(1, 0)))) this.folded.delete(key);
	}

	/** Folds again until it worked. VS Code does nothing when its folding ranges change at the same moment. */
	private async fold(editor: vscode.TextEditor): Promise<void> {
		const { selection } = editor;

		// Typing moves the cursor. Someone who started to write or left the page shouldn't have it folded under them
		const untouched = (): boolean => vscode.window.activeTextEditor === editor && editor.selection.isEqual(selection);

		for (let attempt = 0; attempt < 10 && untouched(); attempt++) {
			await vscode.commands.executeCommand("editor.fold", { selectionLines: [0], levels: 1 });

			// The visible ranges follow a moment later
			for (let wait = 0; wait < 10 && untouched(); wait++) {
				if (editor.visibleRanges[0]?.start.line !== 0 || editor.visibleRanges[0].end.line === 0) {
					this.folded.add(editor.document.uri.toString());

					return;
				}

				await new Promise((resolve) => setTimeout(resolve, 30));
			}
		}
	}

	private async showErrors(document: vscode.TextDocument): Promise<void> {
		const editor = vscode.window.activeTextEditor;

		if (editor?.document === document && this.applies(editor) && readFrontMatter(document.getText())?.error) await this.unfold(editor);
	}
}
