import * as fs from "fs";
import * as path from "path";
import { Data } from "./frontMatter";
import { fold } from "./search";
import { displayTitle, isBundleFile, isInside, SiteConfig, SitePage, toPosix } from "./site";

export const IMAGE_FILE = /\.(?:jpe?g|png|webp|gif|avif|svg)$/i;
const DAY_MS = 24 * 60 * 60 * 1000;

export interface ImageUse {
	source: string;
	title: string;
	alt: string;
	inFrontMatter: boolean;
}

export interface SiteImage {
	file: string;
	/** Path to write in a page, such as /images/2026/08/desk.jpg. */
	path: string;
	name: string;
	size: number;
	/** Year and month as YYYY-MM, or empty when unknown. */
	month: string;
	time: number;
	uses: ImageUse[];
	/** Alt text from the last page to use the image. */
	alt: string;
	/** Text to search in. */
	text: string;
}

export interface ImageReference {
	path: string;
	alt: string;
	/** Offset in the body, or undefined for front matter. */
	offset?: number;
	/** Whether the alt text can be missing by mistake, as shortcodes write it in their own way. */
	checkAlt: boolean;
}

export function decode(value: string): string {
	const clean = value.replace(/[?#].*$/, "");

	try {
		return decodeURIComponent(clean) + value.slice(clean.length);
	} catch {
		return value;
	}
}

/** Text with code replaced by spaces, so examples aren't mistaken for the real thing. */
export function withoutCode(body: string): string {
	const blank = (text: string): string => text.replace(/[^\n]/g, " ");

	return body
		// Backticks later on the same line make it code inside the text
		.replace(/^([ \t]*)(`{3,}(?=[^`\n]*$)|~{3,})[^\n]*\n[\s\S]*?(?:^[ \t]*\2[`~]*[ \t]*$|(?![\s\S]))/gm, blank)
		.replace(/(`+)(?!`)[^\n]*?[^`]\1(?!`)/g, blank);
}

/** Every image a page uses, in its text and its front matter. */
export function imageReferences(body: string, data: Data): ImageReference[] {
	const text = withoutCode(body);
	const found: ImageReference[] = [];

	for (const match of text.matchAll(/!\[((?:[^[\]\\]|\\.|\[[^\]]*\])*)\]\(\s*(?:<([^>]*)>|((?:[^\s()]|\([^\s()]*\))*))/g)) {
		found.push({ path: decode(match[2] ?? match[3]), alt: match[1], offset: match.index, checkAlt: true });
	}

	for (const match of text.matchAll(/<img\b[^>]*>/gi)) {
		const src = /\bsrc\s*=\s*["']([^"']+)["']/i.exec(match[0])?.[1];
		const alt = /\balt\s*=\s*["']([^"']*)["']/i.exec(match[0])?.[1];

		// An empty alt in HTML is how decorative images are marked
		if (src) found.push({ path: decode(src), alt: alt ?? "", offset: match.index, checkAlt: alt === undefined });
	}

	// Shortcodes name their parameters freely, so take anything that looks like an image file
	for (const match of text.matchAll(/\{\{[<%][\s\S]*?[%>]\}\}/g)) {
		for (const [, quoted] of match[0].matchAll(/["'`]([^"'`]+)["'`]/g)) {
			if (IMAGE_FILE.test(quoted)) found.push({ path: quoted, alt: /\balt\s*=\s*["`]([^"`]*)/.exec(match[0])?.[1] ?? "", offset: match.index, checkAlt: false });
		}
	}

	const visit = (value: unknown): void => {
		if (typeof value === "string") {
			if (IMAGE_FILE.test(value)) found.push({ path: value, alt: "", checkAlt: false });
		} else if (value && typeof value === "object") {
			Object.values(value).forEach(visit);
		}
	};

	visit(data);

	return found;
}

export function isExternal(target: string): boolean {
	return /^(?:[a-z][a-z0-9+.-]*:|\/\/)/i.test(target);
}

/** Folder of the page's own files, when it is a bundle. */
export function bundleDir(file: string): string | undefined {
	return isBundleFile(file) || /^_index\./.test(path.basename(file)) ? path.dirname(file) : undefined;
}

/** Finds the file behind an image path in the places Hugo looks. */
export function resolveImage(reference: string, pageFile: string, root: string, config: SiteConfig): string | undefined {
	const clean = reference.replace(/[?#].*$/, "");
	const bundle = bundleDir(pageFile);
	// A "#" or "?" can also be part of the name of the file
	const candidates = [...new Set([reference, clean])].flatMap((written) => {
		const site = config.basePath !== "/" && written.startsWith(config.basePath) ? written.slice(config.basePath.length) : written;

		return [
			...bundle && !written.startsWith("/") ? [path.join(bundle, written)] : [],
			...[...config.assetDirs, ...config.staticDirs].flatMap((dir) => [...new Set([written, site])].map((name) => path.join(path.resolve(root, dir), name))),
		];
	});

	for (const file of candidates) {
		const found = isInside(root, file) && fs.existsSync(file) && fs.statSync(file).isFile() ? nameOnDisk(file, root) : undefined;

		if (found) return found;
	}

	return undefined;
}

/**
 * The path of a file the way it is on disk, or undefined when only the case of a letter differs. A Mac and
 * Windows find it then, but the server that builds the site usually doesn't.
 */
function nameOnDisk(file: string, root: string): string | undefined {
	const name = path.relative(root, file);
	const real = path.relative(fs.realpathSync.native(root), fs.realpathSync.native(file));
	const plain = (text: string): string => text.normalize("NFC");

	if (plain(name) === plain(real)) return path.join(root, real);

	// Anything else is a link to another place
	return plain(name).toLowerCase() === plain(real).toLowerCase() ? undefined : file;
}

/** The folder for new images from the settings of Hugo Image Importer, which has to be part of the site. */
export function importFolder(root: string, setting: string): string {
	const folder = path.posix.normalize(setting.replace(/\\/g, "/").replace(/^\.?\/+/, "")).replace(/\/+$/, "");

	if (!isInside(root, path.join(root, folder))) throw new Error(`The image folder in the settings is outside the site: ${setting}`);

	return folder === "." ? "" : folder;
}

async function filesIn(dir: string): Promise<string[]> {
	const files = await fs.promises.readdir(dir, { recursive: true }).catch(() => []);

	return files.filter((file) => IMAGE_FILE.test(file)).map((file) => path.join(dir, file));
}

function monthOf(relative: string, uses: SitePage[], time: number): string {
	const inPath = /(?:^|\/)((?:19|20)\d{2})[/-](0[1-9]|1[0-2])(?:[/-]|$)/.exec(relative);

	if (inPath) return `${inPath[1]}-${inPath[2]}`;

	const dates = uses.map((page) => page.date ?? "").filter(Boolean).sort();

	if (dates.length > 0) return dates[0].slice(0, 7);

	// Git doesn't keep file dates, so only trust one for an image that was just added
	return Date.now() - time < DAY_MS ? new Date(time).toISOString().slice(0, 7) : "";
}

/** Folders with images a page can use, and what comes before their names in a page. */
export function imagePlaces(root: string, config: SiteConfig, page?: string): { dir: string; prefix: string }[] {
	const bundle = page && bundleDir(page);

	return [
		...bundle ? [{ dir: bundle, prefix: "" }] : [],
		...[...config.assetDirs, ...config.staticDirs].map((dir) => ({ dir: path.resolve(root, dir), prefix: "/" })),
	];
}

/** Every image a page can use, newest first, along with where each is used. */
export async function listImages(root: string, config: SiteConfig, pages: SitePage[], current?: string): Promise<SiteImage[]> {
	const uses = new Map<string, { page: SitePage; use: ImageUse }[]>();
	const resolved = new Map<string, string | undefined>();

	for (const page of pages) {
		for (const reference of imageReferences(page.body, page.data)) {
			if (isExternal(reference.path)) continue;

			const key = `${bundleDir(page.file) ?? ""}|${reference.path}`;

			if (!resolved.has(key)) resolved.set(key, resolveImage(reference.path, page.file, root, config));

			const file = resolved.get(key);

			if (!file) continue;

			const entry = uses.get(file) ?? [];

			entry.push({ page, use: { source: page.source, title: displayTitle(page), alt: reference.alt, inFrontMatter: reference.offset === undefined } });
			uses.set(file, entry);
		}
	}

	const images = new Map<string, SiteImage>();

	for (const { dir, prefix } of imagePlaces(root, config, current)) {
		for (const file of await filesIn(dir)) {
			if (images.has(file)) continue;

			const stat = await fs.promises.stat(file).catch(() => undefined);

			if (!stat) continue;

			const relative = toPosix(path.relative(dir, file));
			const used = (uses.get(file) ?? []).sort((a, b) => (b.page.date ?? "").localeCompare(a.page.date ?? ""));
			const month = monthOf(relative, used.map(({ page }) => page), stat.mtimeMs);
			const distinct = used.filter(({ use }, i) => used.findIndex((other) => other.use.source === use.source) === i);

			images.set(file, {
				file,
				path: prefix + relative,
				name: path.basename(file),
				size: stat.size,
				month,
				time: stat.mtimeMs,
				uses: distinct.map(({ use }) => use),
				alt: used.find(({ use }) => use.alt)?.use.alt ?? "",
				text: fold([
					relative,
					relative.replace(/[-_/.]+/g, " "),
					month,
					...used.flatMap(({ page, use }) => [use.title, use.alt, ...Object.values(page.terms).flat()]),
				].join(" ")),
			});
		}
	}

	return [...images.values()].sort((a, b) => b.month.localeCompare(a.month) || b.time - a.time || a.path.localeCompare(b.path));
}

/** Markdown for an image, with the characters that would end the path early encoded. */
export function markdownImage(imagePath: string, alt: string): string {
	const target = encodeURI(imagePath).replace(/[()?#]/g, (char) => `%${char.charCodeAt(0).toString(16)}`);

	return `![${alt.replace(/([[\]\\])/g, "\\$1")}](${target})`;
}
