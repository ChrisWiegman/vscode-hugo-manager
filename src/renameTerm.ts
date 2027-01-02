import * as vscode from "vscode";
import { readFrontMatter, smallestChange } from "./frontMatter";
import { displayTitle } from "./site";
import { SiteStore } from "./siteStore";
import { renameTerm } from "./terms";
import { termsInUse } from "./types";
import { applyToPages, countPages, listOf } from "./ui";

/** Renames a tag or category on every page, after showing which ones. The preview of VS Code is there to leave some out. */
export async function renameTermEverywhere(store: SiteStore): Promise<void> {
	await store.ready();

	const taxonomies = (store.config?.taxonomies ?? []).filter((name) => store.pages.some((page) => page.terms[name]?.length > 0));

	if (taxonomies.length === 0) {
		void vscode.window.showInformationMessage("There are no tags or categories on this site yet.");

		return;
	}

	const taxonomy = taxonomies.length < 2 ? taxonomies[0] : await vscode.window.showQuickPick(taxonomies, { placeHolder: "What do you want to rename?" });

	if (!taxonomy) return;

	const from = await vscode.window.showQuickPick(termsInUse(store.pages, taxonomy).map((term) => {
		return { label: term, description: countPages(store.pages.filter((page) => page.terms[taxonomy].includes(term)).length) };
	}), { placeHolder: `Which of the ${taxonomy} do you want to rename?` });

	if (!from) return;

	const to = (await vscode.window.showInputBox({ title: `Rename ${from.label}`, prompt: "Its list on the site gets a new address, and the old one stops working", value: from.label }))?.trim();

	if (!to || to === from.label) return;

	const edit = await termEdit(store, taxonomy, from.label, to);

	const titles = edit.entries().map(([uri]) => displayTitle(store.pageFor(uri.fsPath)!));

	if (titles.length === 0) return;

	const all = "Rename";
	const choice = await vscode.window.showWarningMessage(`Rename “${from.label}” to “${to}” on ${countPages(titles.length)}?`, { modal: true, detail: listOf(titles) }, all, "Choose Pages…");

	if (!choice) return;

	if (choice !== all) void vscode.window.showInformationMessage("Tick the pages to change in the Refactor Preview, then press Apply.");

	// Worked out again, as pages can change while the question is open
	const changed = await applyToPages(await termEdit(store, taxonomy, from.label, to, choice !== all));

	if (changed === undefined && choice === all) throw new Error("VS Code didn't accept the change.");

	// VS Code gives the same answer when nothing is ticked and when the preview is closed
	void vscode.window.showInformationMessage(!changed ? "Nothing was renamed. Only pages you tick are changed." : `Renamed on ${changed < titles.length ? `${changed} of ` : ""}${countPages(titles.length)}.`);
}

/** Every page is read again, as an open one can hold changes that aren't saved. With a choice, VS Code shows the changes and starts with none of them ticked. */
export async function termEdit(store: SiteStore, taxonomy: string, from: string, to: string, choose = false): Promise<vscode.WorkspaceEdit> {
	const edit = new vscode.WorkspaceEdit();

	for (const page of store.pages.filter((item) => item.terms[taxonomy]?.includes(from))) {
		// Places in the text only fit the one VS Code has, which leaves out a byte order mark and has 1 kind of line ending
		const document = await vscode.workspace.openTextDocument(page.file);
		const text = document.getText();
		let updated: string | undefined;

		try {
			updated = renameTerm(text, readFrontMatter(text)?.data ?? {}, taxonomy, from, to);
		} catch (err) {
			throw new Error(`${page.source}: ${err instanceof Error ? err.message : String(err)}`);
		}
		const change = updated === undefined ? undefined : smallestChange(text, updated);

		if (!change) continue;

		edit.replace(document.uri, new vscode.Range(document.positionAt(change.start), document.positionAt(change.end)), change.text, { label: `Rename ${from} to ${to}`, needsConfirmation: choose });
	}

	return edit;
}
