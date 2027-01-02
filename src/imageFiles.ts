import * as fs from "fs";
import * as path from "path";
import { dayIn } from "./dates";
import { bundleDir, imagePlaces, importFolder, withoutCode } from "./images";
import { SiteConfig, toPosix } from "./site";

/** Cloudflare Pages and others refuse larger files. */
export const MAX_IMAGE_SIZE = 25 * 1024 * 1024;

/** Names a computer gives to an image, which say nothing about it. */
const NO_NAME = /^(?:image|untitled|pasted|clipboard|tmp|download)?[-_ ]?\d*$/i;

/** The settings of Hugo Image Importer, so both put images in the same place. */
export interface ImportSettings {
	usePageBundle: boolean;
	imagesDir: string;
	organizeByDate: boolean;
}

export interface ImportTarget {
	dir: string;
	/** What comes before the file name when a page uses the image. */
	prefix: string;
}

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

/** Name for a new image. One that has no name of its own gets that of the page. */
export function suggestName(name: string, pageFile: string): string {
	const extension = path.extname(name);
	const page = path.basename(bundleDir(pageFile) ?? pageFile, ".md").replace(/^(?:\d{4}-)?\d{2}-\d{2}-/, "");

	return imageFileName(NO_NAME.test(path.basename(name, extension)) ? page + extension : name);
}

export function importTarget(root: string, pageFile: string, zone: string, settings: ImportSettings, now = new Date()): ImportTarget {
	const bundle = settings.usePageBundle ? bundleDir(pageFile) : undefined;

	if (bundle) return { dir: bundle, prefix: "" };

	const folder = importFolder(root, settings.imagesDir);
	const month = settings.organizeByDate ? dayIn(now, zone).slice(0, 7).replace("-", "/") : "";

	return { dir: path.join(root, folder, month), prefix: path.posix.join("/", folder.replace(/^(?:assets|static)(?:\/|$)/, ""), month, "/") };
}

/** A name nothing has yet, neither on disk nor in this import. */
export function freeName(dir: string, name: string, taken = new Set<string>()): string {
	const extension = path.extname(name);
	const base = path.basename(name, extension);
	let free = name;

	for (let i = 1; taken.has(free) || fs.existsSync(path.join(dir, free)); i++) free = `${base}-${i}${extension}`;

	taken.add(free);

	return free;
}

/** Path of an image on the site with exactly the same content. */
export async function findSame(root: string, config: SiteConfig, pageFile: string, contents: Uint8Array): Promise<string | undefined> {
	for (const { dir, prefix } of imagePlaces(root, config, pageFile)) {
		for (const file of await fs.promises.readdir(dir, { recursive: true }).catch(() => [])) {
			const full = path.join(dir, file);
			const stat = path.extname(file) ? await fs.promises.stat(full).catch(() => undefined) : undefined;

			if (stat?.isFile() && stat.size === contents.length && (await fs.promises.readFile(full)).equals(contents)) return prefix + toPosix(file);
		}
	}

	return undefined;
}

const escape = (text: string): string => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** Where the name of an image is in a page, outside code, with its whole path as it's written. The folder before it stays the same. */
export function renameInText(text: string, imagePath: string, name: string, config: Pick<SiteConfig, "baseUrl" | "basePath">): { start: number; end: number; written: string }[] {
	const full = imagePath.replace(/^\//, "");
	const site = [config.baseUrl.replace(/\/$/, ""), config.basePath.replace(/\/$/, "")].filter(Boolean).map(escape);
	const start = imagePath.startsWith("/") ? `(?:${site.map((item) => `${item}/|`).join("")}/)?` : "(?:\\./)?";
	const encodeSpecial = (upper: boolean): string => encodeURI(full).replace(/[()?#]/g, (char) => `%${char.charCodeAt(0).toString(16)[upper ? "toUpperCase" : "toLowerCase"]()}`);
	const written = [...new Set([full, encodeURI(full), encodeSpecial(false), encodeSpecial(true), full.replaceAll(" ", "%20")])].map(escape).join("|");
	const pattern = new RegExp(`(?<![\\w./%-])${start}(?:${written})(?![\\w%-]|\\.\\w)`, "g");

	return [...withoutCode(text).matchAll(pattern)].map((match) => {
		const end = match.index + match[0].length;

		return { start: match.index + match[0].lastIndexOf("/") + 1, end, written: match[0] };
	}).filter(({ start: from, end }) => text.slice(from, end) !== name);
}

const SKIPPED = new Set(["node_modules", "public", "resources", "dist", "out"]);
const TEXT_FILE = /\.(?:html?|json|toml|ya?ml|js|mjs|ts|css|scss|sass|md|txt|xml|csv)$/i;

/** Files of the site that name an image, such as templates, slides and data. */
export async function mentionsOf(root: string, imagePath: string, except: Set<string>): Promise<string[]> {
	const wanted = imagePath.replace(/^\//, "");
	const found: string[] = [];
	const visit = async (dir: string): Promise<void> => {
		for (const entry of await fs.promises.readdir(dir, { withFileTypes: true }).catch(() => [])) {
			const file = path.join(dir, entry.name);

			if (entry.isDirectory()) {
				if (!entry.name.startsWith(".") && !SKIPPED.has(entry.name)) await visit(file);
			} else if (TEXT_FILE.test(entry.name) && !except.has(file)) {
				const text = await fs.promises.readFile(file, "utf8").catch(() => "");

				if (text.includes(wanted) || text.includes(encodeURI(wanted))) found.push(toPosix(path.relative(root, file)));
			}
		}
	};

	await visit(root);

	return found.sort();
}
