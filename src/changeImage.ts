import * as fs from "fs";
import * as path from "path";
import * as vscode from "vscode";
import { bundleDir, SiteImage } from "./images";
import { freeName, imageFileName, MAX_IMAGE_SIZE, mentionsOf, renameInText } from "./imageFiles";
import { displayTitle, SitePage } from "./site";
import { SiteStore } from "./siteStore";

const MAX_NAMED = 10;

const pages = (count: number): string => count === 1 ? "1 page" : `${count} pages`;

function listOf(names: string[]): string {
	return names.slice(0, MAX_NAMED).join("\n") + (names.length > MAX_NAMED ? `\nand ${names.length - MAX_NAMED} more` : "");
}

/** Gives an image another name, along with every page that has it. VS Code shows all the changes first. */
export async function renameImage(store: SiteStore, image: SiteImage): Promise<boolean> {
	const extension = path.extname(image.name);
	const typed = (await vscode.window.showInputBox({
		title: `Rename ${image.name}`,
		prompt: "Its address changes, so sites that link to the image itself lose it",
		value: image.name,
		valueSelection: [0, image.name.length - extension.length],
	}))?.trim();

	if (!typed) return false;

	const name = imageFileName(path.basename(typed, path.extname(typed).toLowerCase() === extension.toLowerCase() ? path.extname(typed) : "") + extension);

	if (name === image.name) return false;

	if (freeName(path.dirname(image.file), name) !== name) throw new Error(`There is already an image called ${name}.`);

	const { edit, changed } = await renameEdit(store, image, name);
	// Templates and data can build the path in a way that can't be changed safely
	const others = image.path.startsWith("/") ? await mentionsOf(store.root, image.path, new Set(changed.map((page) => page.file))) : [];

	if (others.length > 0 && await vscode.window.showWarningMessage(`${image.name} is also named in files that won't be changed.`, { modal: true, detail: listOf(others) }, "Rename Anyway") === undefined) return false;

	return vscode.workspace.applyEdit(edit, { isRefactoring: true });
}

/** Every page is read again, as an open one can hold changes that aren't saved. */
export async function renameEdit(store: SiteStore, image: SiteImage, name: string): Promise<{ edit: vscode.WorkspaceEdit; changed: SitePage[] }> {
	const edit = new vscode.WorkspaceEdit();
	const label = { label: `Rename ${image.name} to ${name}`, needsConfirmation: true };
	const changed: SitePage[] = [];
	// A path without a slash is only for the page the image belongs to
	const candidates = image.path.startsWith("/") ? store.pages : store.pages.filter((page) => bundleDir(page.file) && image.file.startsWith(bundleDir(page.file) + path.sep));

	edit.renameFile(vscode.Uri.file(image.file), vscode.Uri.file(path.join(path.dirname(image.file), name)), { overwrite: false }, label);

	for (const page of candidates) {
		const open = vscode.workspace.textDocuments.find((document) => document.uri.fsPath === page.file);
		const text = open?.getText() ?? await fs.promises.readFile(page.file, "utf8");
		const changes = renameInText(text, image.path, name, store.config!);

		if (changes.length === 0) continue;

		const document = open ?? await vscode.workspace.openTextDocument(page.file);

		changed.push(page);

		for (const { start, end } of changes) edit.replace(document.uri, new vscode.Range(document.positionAt(start), document.positionAt(end)), encodeURI(name), label);
	}

	return { edit, changed };
}

/** Puts another picture in the same file, so every page that has it shows the new one. */
export async function replaceImage(store: SiteStore, image: SiteImage): Promise<boolean> {
	const extension = path.extname(image.name).slice(1).toLowerCase();
	const [picked] = await vscode.window.showOpenDialog({
		canSelectMany: false,
		openLabel: "Replace Image",
		filters: { Images: /^jpe?g$/.test(extension) ? ["jpg", "jpeg"] : [extension] },
	}) ?? [];

	if (!picked) return false;

	const contents = await fs.promises.readFile(picked.fsPath);
	const titles = store.pages.filter((page) => image.uses.some((use) => use.source === page.source)).map(displayTitle);
	const others = image.path.startsWith("/") ? await mentionsOf(store.root, image.path, new Set(store.pages.map((page) => page.file))) : [];
	const detail = [
		titles.length > 0 ? `These will show the new image:\n${listOf(titles)}` : "",
		others.length > 0 ? `It's also named in:\n${listOf(others)}` : "",
		contents.length > MAX_IMAGE_SIZE ? "The new image is larger than 25 MB, which some hosts refuse." : "",
	].filter(Boolean).join("\n\n");
	const question = titles.length > 0 ? `Replace ${image.name} on ${pages(titles.length)}?` : `Replace ${image.name}?`;

	if (await vscode.window.showWarningMessage(question, { modal: true, detail }, "Replace") === undefined) return false;

	const edit = new vscode.WorkspaceEdit();

	edit.createFile(vscode.Uri.file(image.file), { overwrite: true, contents });

	return vscode.workspace.applyEdit(edit);
}
