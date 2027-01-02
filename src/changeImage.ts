import * as fs from "fs";
import * as path from "path";
import * as vscode from "vscode";
import { bundleDir, decode, isExternal, resolveImage, SiteImage } from "./images";
import { freeName, imageFileName, MAX_IMAGE_SIZE, mentionsOf, renameInText } from "./imageFiles";
import { displayTitle, SitePage } from "./site";
import { SiteStore } from "./siteStore";
import { applyToPages, countPages, listOf } from "./ui";

/** Gives an image another name, along with every page that has it. Leaving some out would break them, so it's all or nothing. */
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

	const { changed } = await renameEdit(store, image, name);
	// Templates and data can build the path in a way that can't be changed safely
	const others = image.path.startsWith("/") ? await mentionsOf(store.root, image.path, new Set(changed.map((page) => page.file))) : [];

	const detail = [
		listOf(changed.map(displayTitle)),
		others.length > 0 ? `It's also named in files that won't be changed:\n${listOf(others)}` : "",
	].filter(Boolean).join("\n\n");
	const question = `Rename ${image.name} to ${name}${changed.length > 0 ? ` on ${countPages(changed.length)}` : ""}?`;

	if (await vscode.window.showWarningMessage(question, { modal: true, detail }, others.length > 0 ? "Rename Anyway" : "Rename") === undefined) return false;

	// Worked out again, as pages can change while the question is open
	if (await applyToPages((await renameEdit(store, image, name)).edit) === undefined) throw new Error("VS Code didn't accept the change.");

	return true;
}

/** Every page is read again, as an open one can hold changes that aren't saved. */
export async function renameEdit(store: SiteStore, image: SiteImage, name: string): Promise<{ edit: vscode.WorkspaceEdit; changed: SitePage[] }> {
	const edit = new vscode.WorkspaceEdit();
	const label = { label: `Rename ${image.name} to ${name}`, needsConfirmation: false };
	const changed: SitePage[] = [];
	// A path without a slash is only for the page the image belongs to
	const candidates = image.path.startsWith("/") ? store.pages : store.pages.filter((page) => bundleDir(page.file) && image.file.startsWith(bundleDir(page.file) + path.sep));

	edit.renameFile(vscode.Uri.file(image.file), vscode.Uri.file(path.join(path.dirname(image.file), name)), { overwrite: false }, label);

	for (const page of candidates) {
		const open = vscode.workspace.textDocuments.find((document) => document.uri.fsPath === page.file);

		// Opening every page of a large site takes a while, and most don't have the image
		if (!open && renameInText(await fs.promises.readFile(page.file, "utf8"), image.path, name, store.config!).length === 0) continue;

		// Places in the text only fit the one VS Code has, which leaves out a byte order mark and has 1 kind of line ending
		const document = open ?? await vscode.workspace.openTextDocument(page.file);
		const changes = renameInText(document.getText(), image.path, name, store.config!).filter(({ written }) => {
			const found = isExternal(written) ? undefined : resolveImage(decode(written), page.file, store.root, store.config!);

			// A bundle can have an image of its own with that name
			return found === undefined || found === image.file;
		});

		if (changes.length === 0) continue;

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
	const question = titles.length > 0 ? `Replace ${image.name} on ${countPages(titles.length)}?` : `Replace ${image.name}?`;

	if (await vscode.window.showWarningMessage(question, { modal: true, detail }, "Replace") === undefined) return false;

	const edit = new vscode.WorkspaceEdit();

	edit.createFile(vscode.Uri.file(image.file), { overwrite: true, contents });

	return vscode.workspace.applyEdit(edit);
}
