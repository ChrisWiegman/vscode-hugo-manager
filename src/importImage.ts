import * as fs from "fs";
import * as path from "path";
import * as vscode from "vscode";
import { bundleDir } from "./images";

/** A file name that works in a URL, made the same way as Hugo Image Importer does. */
export function imageFileName(name: string): string {
	const extension = path.extname(name);
	const base = path.basename(name, extension)
		.normalize("NFKD")
		.toLowerCase()
		.replace(/\s+/g, "-")
		.replace(/[^a-z0-9._-]/g, "")
		.replace(/-+/g, "-")
		.replace(/^-|-$/g, "");

	return `${base || "image"}${extension.toLowerCase()}`;
}

/** Copies an image from the computer into the site and returns the path to write in a page. */
export async function importImage(root: string, pageFile: string): Promise<string | undefined> {
	const [picked] = await vscode.window.showOpenDialog({
		canSelectMany: false,
		openLabel: "Use Image",
		filters: { Images: ["jpg", "jpeg", "png", "webp", "gif", "avif", "svg"] },
	}) ?? [];

	if (!picked) return undefined;

	// Follow the settings of Hugo Image Importer, so both put images in the same place
	const settings = vscode.workspace.getConfiguration("hugoImageImporter", vscode.Uri.file(pageFile));
	const bundle = settings.get("usePageBundle", false) ? bundleDir(pageFile) : undefined;
	const imagesDir = settings.get("imagesDir", "assets/images").replace(/\\/g, "/").replace(/^\.?\/+|\/+$/g, "");
	const now = new Date();
	const month = settings.get("organizeByDate", true) ? `${now.getFullYear()}/${String(now.getMonth() + 1).padStart(2, "0")}` : "";
	const dir = bundle ?? path.join(root, imagesDir, month);
	const name = imageFileName(path.basename(picked.fsPath));
	const extension = path.extname(name);
	let free = name;

	for (let i = 1; fs.existsSync(path.join(dir, free)); i++) free = `${path.basename(name, extension)}-${i}${extension}`;

	await fs.promises.mkdir(dir, { recursive: true });
	await fs.promises.copyFile(picked.fsPath, path.join(dir, free), fs.constants.COPYFILE_EXCL);

	return bundle ? free : `/${path.posix.join(imagesDir.replace(/^(?:assets|static)(?:\/|$)/, ""), month, free)}`;
}
