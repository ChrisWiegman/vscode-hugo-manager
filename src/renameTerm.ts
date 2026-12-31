import * as fs from "fs";
import * as vscode from "vscode";
import { readFrontMatter, smallestChange } from "./frontMatter";
import { SiteStore } from "./siteStore";
import { renameTerm } from "./terms";
import { termsInUse } from "./types";

/** Renames a tag or category on every page. VS Code shows all the changes first, and each can be left out. */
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
		const count = store.pages.filter((page) => page.terms[taxonomy].includes(term)).length;

		return { label: term, description: `${count} page${count === 1 ? "" : "s"}` };
	}), { placeHolder: `Which of the ${taxonomy} do you want to rename?` });

	if (!from) return;

	const to = (await vscode.window.showInputBox({ title: `Rename ${from.label}`, prompt: "Its list on the site gets a new address, and the old one stops working", value: from.label }))?.trim();

	if (!to || to === from.label) return;

	const edit = await termEdit(store, taxonomy, from.label, to);

	if (edit.size > 0) await vscode.workspace.applyEdit(edit);
}

/** Every page is read again, as an open one can hold changes that aren't saved. */
export async function termEdit(store: SiteStore, taxonomy: string, from: string, to: string): Promise<vscode.WorkspaceEdit> {
	const edit = new vscode.WorkspaceEdit();

	for (const page of store.pages.filter((item) => item.terms[taxonomy]?.includes(from))) {
		const uri = vscode.Uri.file(page.file);
		const open = vscode.workspace.textDocuments.find((document) => document.uri.fsPath === page.file);
		const text = open?.getText() ?? await fs.promises.readFile(page.file, "utf8");
		let updated: string | undefined;

		try {
			updated = renameTerm(text, readFrontMatter(text)?.data ?? {}, taxonomy, from, to);
		} catch (err) {
			throw new Error(`${page.source}: ${err instanceof Error ? err.message : String(err)}`);
		}
		const change = updated === undefined ? undefined : smallestChange(text, updated);

		if (!change) continue;

		const document = open ?? await vscode.workspace.openTextDocument(uri);

		edit.replace(uri, new vscode.Range(document.positionAt(change.start), document.positionAt(change.end)), change.text, { label: `Rename ${from} to ${to}`, needsConfirmation: true });
	}

	return edit;
}
