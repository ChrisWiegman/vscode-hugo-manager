import * as fs from "fs";
import * as path from "path";
import * as vscode from "vscode";
import { readFrontMatter } from "./frontMatter";
import { findSame, freeName, imageFileName, ImportSettings, importTarget, MAX_IMAGE_SIZE, suggestName } from "./imageFiles";
import { IMAGE_FILE, markdownImage } from "./images";
import { SiteManager, SiteStore } from "./siteStore";

const IMPORTER_EXTENSION = "ChrisWiegman.vscode-hugo-image-importer";
const KIND = vscode.DocumentDropOrPasteEditKind.Empty.append("hugoManager", "image");
const TYPES: Record<string, string> = { "image/png": ".png", "image/jpeg": ".jpg", "image/webp": ".webp", "image/gif": ".gif", "image/avif": ".avif", "image/svg+xml": ".svg" };

function settingsFor(pageFile: string): ImportSettings {
	const settings = vscode.workspace.getConfiguration("hugoImageImporter", vscode.Uri.file(pageFile));

	return {
		usePageBundle: settings.get("usePageBundle", false),
		imagesDir: settings.get("imagesDir", "assets/images"),
		organizeByDate: settings.get("organizeByDate", true),
	};
}

const isTooLarge = (size: number): boolean => size > MAX_IMAGE_SIZE;
const sizeWarning = (name: string): string => `${name} is larger than 25 MB, which some hosts refuse. Make it smaller before you publish the page.`;

/** Lets someone pick an image from the computer, copies it into the site and returns the path to write in a page. */
export async function importImage(store: SiteStore, pageFile: string): Promise<string | undefined> {
	const target = importTarget(store.root, pageFile, store.zone, settingsFor(pageFile));
	const [picked] = await vscode.window.showOpenDialog({
		canSelectMany: false,
		openLabel: "Use Image",
		filters: { Images: ["jpg", "jpeg", "png", "webp", "gif", "avif", "svg"] },
	}) ?? [];

	if (!picked) return undefined;

	const contents = await fs.promises.readFile(picked.fsPath);
	const same = await findSame(store.root, store.config!, pageFile, contents);

	if (same) {
		void vscode.window.showInformationMessage(`This image is already on your site as ${same}, so that one is used.`);

		return same;
	}

	if (isTooLarge(contents.length) && await vscode.window.showWarningMessage(sizeWarning(path.basename(picked.fsPath)), { modal: true }, "Use It Anyway") === undefined) return undefined;

	const name = suggestName(path.basename(picked.fsPath), pageFile);
	const extension = path.extname(name);
	const typed = await vscode.window.showInputBox({
		title: "Name of the Image",
		prompt: "This name is part of its address on your site",
		value: name,
		valueSelection: [0, name.length - extension.length],
	});

	if (!typed?.trim()) return undefined;

	// The file stays what it is, whatever is typed after the dot
	const free = freeName(target.dir, imageFileName(typed.trim().replace(/\.(?:jpe?g|png|webp|gif|avif|svg)$/i, "") + extension));

	await fs.promises.mkdir(target.dir, { recursive: true });
	await fs.promises.copyFile(picked.fsPath, path.join(target.dir, free), fs.constants.COPYFILE_EXCL);

	return target.prefix + free;
}

/** Images as a snippet, with the cursor where the alt text goes. */
export function imageSnippet(paths: string[]): vscode.SnippetString {
	const snippet = new vscode.SnippetString();

	for (const [i, imagePath] of paths.entries()) {
		const [before, after] = markdownImage(imagePath, "|").split("|");

		snippet.appendText(`${i > 0 ? "\n\n" : ""}${before}`).appendTabstop().appendText(after);
	}

	return snippet;
}

interface NewImage {
	name: string;
	contents: Uint8Array;
}

async function imagesIn(data: vscode.DataTransfer): Promise<NewImage[]> {
	const found = new Map<string, NewImage>();

	for (const line of (await data.get("text/uri-list")?.asString())?.split(/\r?\n/) ?? []) {
		if (!line.trim() || line.startsWith("#")) continue;

		const uri = vscode.Uri.parse(line.trim());
		const contents = uri.scheme === "file" && IMAGE_FILE.test(uri.path) ? await fs.promises.readFile(uri.fsPath).catch(() => undefined) : undefined;

		if (contents) found.set(path.basename(uri.fsPath), { name: path.basename(uri.fsPath), contents });
	}

	if (found.size > 0) return [...found.values()];

	for (const [type, item] of data) {
		const file = item.asFile();
		const extension = file && (IMAGE_FILE.exec(file.name)?.[0] ?? TYPES[type]);

		if (extension) found.set(file.name || type, { name: IMAGE_FILE.test(file.name) ? file.name : `${file.name || "image"}${extension}`, contents: await file.data() });
	}

	return [...found.values()];
}

/** Puts pasted and dropped images in the site. The files are part of the edit, so undo takes them away again. */
export class ImagePaste implements vscode.DocumentPasteEditProvider, vscode.DocumentDropEditProvider {
	constructor(private readonly sites: SiteManager) {}

	register(): vscode.Disposable {
		const selector: vscode.DocumentSelector = { language: "markdown", scheme: "file" };

		return vscode.Disposable.from(
			vscode.languages.registerDocumentPasteEditProvider(selector, this, { providedPasteEditKinds: [KIND], pasteMimeTypes: ["image/*", "files", "text/uri-list"] }),
			vscode.languages.registerDocumentDropEditProvider(selector, this, { providedDropEditKinds: [KIND], dropMimeTypes: ["image/*", "files", "text/uri-list"] }),
		);
	}

	async provideDocumentPasteEdits(document: vscode.TextDocument, ranges: readonly vscode.Range[], data: vscode.DataTransfer, _: vscode.DocumentPasteEditContext, token: vscode.CancellationToken): Promise<vscode.DocumentPasteEdit[] | undefined> {
		// Spreadsheets and word processors add a picture of the text that was copied
		if (!data.get("text/uri-list") && (await data.get("text/plain")?.asString())?.trim()) return undefined;

		const made = await this.make(document, ranges[0].start, data, token);

		if (!made) return undefined;

		const edit = new vscode.DocumentPasteEdit(made.snippet, "Add Image to the Site", KIND);

		edit.additionalEdit = made.files;

		return [edit];
	}

	async provideDocumentDropEdits(document: vscode.TextDocument, position: vscode.Position, data: vscode.DataTransfer, token: vscode.CancellationToken): Promise<vscode.DocumentDropEdit | undefined> {
		// Hugo Image Importer does this too, and has more to choose from
		if (vscode.extensions.getExtension(IMPORTER_EXTENSION)) return undefined;

		const made = await this.make(document, position, data, token);

		if (!made) return undefined;

		const edit = new vscode.DocumentDropEdit(made.snippet, "Add Image to the Site", KIND);

		edit.additionalEdit = made.files;

		return edit;
	}

	private async make(document: vscode.TextDocument, position: vscode.Position, data: vscode.DataTransfer, token: vscode.CancellationToken): Promise<{ snippet: vscode.SnippetString; files: vscode.WorkspaceEdit } | undefined> {
		const store = this.sites.contentStore(document.uri);

		if (!store?.config || document.offsetAt(position) < (readFrontMatter(document.getText())?.bodyStart ?? 0)) return undefined;

		const images = await imagesIn(data);

		if (images.length === 0) return undefined;

		const file = document.uri.fsPath;
		const target = importTarget(store.root, file, store.zone, settingsFor(file));
		const files = new vscode.WorkspaceEdit();
		const taken = new Set<string>();
		const paths: string[] = [];

		for (const { name, contents } of images) {
			const same = await findSame(store.root, store.config, file, contents);

			if (same) {
				paths.push(same);
				continue;
			}

			const free = freeName(target.dir, suggestName(name, file), taken);

			files.createFile(vscode.Uri.file(path.join(target.dir, free)), { contents, overwrite: false });
			paths.push(target.prefix + free);

			if (isTooLarge(contents.length)) void vscode.window.showWarningMessage(sizeWarning(free));
		}

		return token.isCancellationRequested ? undefined : { snippet: imageSnippet(paths), files };
	}
}
