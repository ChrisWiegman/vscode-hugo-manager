import { execFile } from "child_process";
import * as fs from "fs";
import * as path from "path";
import { Day, dayIn } from "./dates";
import { Data, Format, getField, readFrontMatter, toList } from "./frontMatter";

export type Status = "draft" | "scheduled" | "published" | "expired";

/** A page as Hugo reports it. Dates are exactly as Hugo writes them. */
export interface Page {
	/** Path of the source file, relative to the site root and with forward slashes. */
	source: string;
	title: string;
	/** Root-relative URL, or empty when Hugo doesn't render the page. */
	url: string;
	permalink: string;
	date?: string;
	publishDate?: string;
	expiryDate?: string;
	draft: boolean;
	kind: string;
	section: string;
	status: Status;
}

/** A page along with what is in its file. */
export interface SitePage extends Page {
	file: string;
	/** Section the page belongs to, or empty for a page at the root of the content folder. */
	type: string;
	format?: Format;
	data: Data;
	body: string;
	/** Terms by the name of their taxonomy, such as tags. */
	terms: Record<string, string[]>;
	modified: number;
	broken: boolean;
}

export interface Permalink {
	pattern: string;
	kind?: string;
	path?: string;
}

export interface SiteConfig {
	baseUrl: string;
	/** Path of the base URL, starting and ending with a slash. */
	basePath: string;
	contentDir: string;
	mainSections: string[];
	/** Front matter names of the taxonomies, such as tags. */
	taxonomies: string[];
	dateFields: string[];
	publishDateFields: string[];
	expiryDateFields: string[];
	permalinks: Permalink[];
	/** Pages in the site's menus, in order. */
	menuPages: string[];
	mounts: Data[];
	assetDirs: string[];
	staticDirs: string[];
	archetypeDirs: string[];
	timeZone?: string;
	/** Kinds of pages Hugo doesn't make, such as taxonomy. */
	disabledKinds: string[];
}

const CONFIG_NAMES = ["hugo", "config"].flatMap((name) => ["toml", "yaml", "yml", "json"].map((ext) => `${name}.${ext}`));
const TIMEOUT_MS = 60_000;
const MAX_OUTPUT_BYTES = 64 * 1024 * 1024;

export function isSiteRoot(dir: string): boolean {
	return configFiles(dir).some((file) => path.dirname(file) !== dir || /^hugo\./.test(path.basename(file)) || isHugoConfig(file));
}

/** Many other tools also have a config.json or config.toml, so one with that name needs another sign of Hugo. */
function isHugoConfig(file: string): boolean {
	const text = fs.readFileSync(file, "utf8");

	if (/\bbaseurl\b/i.test(text)) return true;

	// Zola has the same folders, and always sets this
	return !/^\s*base_url\s*=/m.test(text) && ["content", "layouts", "themes", "archetypes"].some((name) => fs.existsSync(path.join(path.dirname(file), name)));
}

/** The config files at the root or in the default config folder. */
export function configFiles(dir: string): string[] {
	return [dir, path.join(dir, "config", "_default")]
		.flatMap((folder) => CONFIG_NAMES.map((name) => path.join(folder, name)))
		.filter((file) => fs.existsSync(file));
}

/** Finds the closest folder holding a Hugo config, going up from the file but never above the limit. */
export function findSiteRoot(file: string, limit: string): string | undefined {
	let dir = path.dirname(file);

	while (isInside(limit, dir)) {
		if (isSiteRoot(dir)) return dir;

		const parent = path.dirname(dir);

		if (parent === dir) return undefined;

		dir = parent;
	}

	return undefined;
}

export function isInside(dir: string, target: string): boolean {
	const relative = path.relative(dir, target);

	return relative !== ".." && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative);
}

export function toPosix(file: string): string {
	return file.split(path.sep).join("/");
}

/** Sites often install tools Hugo needs, such as Dart Sass, with npm and only add them to the PATH in a script. */
export function hugoEnv(root: string): NodeJS.ProcessEnv {
	const bin = path.join(root, "node_modules", ".bin");
	const key = Object.keys(process.env).find((name) => name.toUpperCase() === "PATH") ?? "PATH";

	return { ...process.env, [key]: `${bin}${path.delimiter}${process.env[key] ?? ""}` };
}

export class HugoError extends Error {
	constructor(message: string, readonly missing: boolean) {
		super(message);
	}
}

export function runHugo(hugo: string, args: string[], root: string, extraEnv: NodeJS.ProcessEnv = {}, timeout = TIMEOUT_MS): Promise<string> {
	return new Promise((resolve, reject) => {
		execFile(hugo, args, { cwd: root, env: { ...hugoEnv(root), ...extraEnv }, timeout, maxBuffer: MAX_OUTPUT_BYTES }, (err, stdout, stderr) => {
			if (!err) {
				resolve(stdout);

				return;
			}

			const { code } = err as NodeJS.ErrnoException;
			const missing = code === "ENOENT";

			// It was stopped before it could say what is wrong, and has a code of its own for too much output
			if (err.killed && !code) {
				reject(new HugoError(`Hugo was stopped, as it wasn't done after ${timeout / 1000} seconds.`, false));

				return;
			}

			reject(new HugoError(missing ? `Could not run "${hugo}".` : hugoMessage(stderr || stdout || err.message), missing));
		});
	});
}

/** Whether a file is the page of a bundle, such as index.md or index.de.md. Its folder is what has the name. */
export function isBundleFile(file: string): boolean {
	return /[\\/]index(?:\.[a-z]{2,3}(?:-\w+)*)?\.\w+$/i.test(file);
}

/** Removes the escape sequences that color the output. */
export function withoutColor(output: string): string {
	// eslint-disable-next-line no-control-regex
	return output.replace(/\u001B\[[\d;]*m/g, "");
}

/** The useful part of Hugo's error output. */
export function hugoMessage(output: string): string {
	const lines = withoutColor(output).split(/\r?\n/).filter((line) => line.trim());
	const error = lines.find((line) => /^(?:ERROR|Error:|panic:)/.test(line)) ?? lines[lines.length - 1] ?? "Hugo failed.";

	const message = error.replace(/^(?:ERROR|Error:)\s*/, "").replace(/^error building site:\s*/, "").trim();
	const place = /^.*"([^"]+):(\d+):\d+":\s*(.+)$/.exec(message);

	// The full path can be that of a temporary copy
	return place ? `${path.basename(place[1])}, line ${place[2]}: ${place[3]}` : message;
}

export function parseCsv(text: string): string[][] {
	const rows: string[][] = [];
	let row: string[] = [];

	// Each match is one field, quoted or bare, along with the delimiter that ends it
	for (const match of text.matchAll(/(?:"((?:[^"]|"")*)"|([^",\r\n]*))(,|\r?\n|$)/g)) {
		if (match[0] === "" && row.length === 0) break;

		row.push(match[1] === undefined ? match[2] : match[1].replaceAll("\"\"", "\""));

		if (match[3] !== ",") {
			rows.push(row);
			row = [];
		}
	}

	return rows;
}

/** Hugo writes unset dates as year 1. */
function setDate(value: string | undefined): string | undefined {
	return !value || value.startsWith("0001-") || Number.isNaN(Date.parse(value)) ? undefined : value;
}

export function urlFromPermalink(permalink: string): string {
	if (!permalink) return "";

	return new URL(permalink, "http://localhost").pathname.replaceAll("(", "%28").replaceAll(")", "%29");
}

export function statusOf(page: Pick<Page, "draft" | "publishDate" | "expiryDate">, now = new Date()): Status {
	if (page.draft) return "draft";

	if (page.expiryDate && new Date(page.expiryDate) <= now) return "expired";

	return page.publishDate && new Date(page.publishDate) > now ? "scheduled" : "published";
}

/** Whether a page only gives a day for this date. Hugo then reports it as midnight, usually in UTC. */
export function isDayOnly(page: Pick<SitePage, "data">, date: string): boolean {
	return Object.values(page.data).includes(date.slice(0, 10));
}

/** The day a post is for. One that only gives a day is for that day, even where Hugo's midnight is still the day before. */
export function postDay(page: Pick<SitePage, "data">, date: string, zone: string): Day {
	return isDayOnly(page, date) ? date.slice(0, 10) : dayIn(new Date(date), zone);
}

/** When the status of a page changes next without anything being edited. */
export function nextStatusChange(pages: Pick<Page, "draft" | "publishDate" | "expiryDate">[], now: Date): Date | undefined {
	const times = pages
		.filter((page) => !page.draft)
		.flatMap((page) => [page.publishDate, page.expiryDate])
		.map((date) => date ? Date.parse(date) : NaN)
		.filter((time) => time > now.getTime());

	return times.length > 0 ? new Date(times.reduce((a, b) => Math.min(a, b))) : undefined;
}

/** Reads the output of `hugo list all`. */
export function parseList(csv: string, now = new Date()): Page[] {
	const start = csv.search(/^path,/m);

	if (start === -1) throw new Error("Unexpected output from hugo list all.");

	const [header, ...rows] = parseCsv(csv.slice(start));

	return rows.map((row) => {
		const get = (name: string): string => row[header.indexOf(name)] ?? "";
		const page = {
			source: get("path").replaceAll("\\", "/"),
			title: get("title"),
			url: urlFromPermalink(get("permalink")),
			permalink: get("permalink"),
			date: setDate(get("date")),
			publishDate: setDate(get("publishDate")),
			expiryDate: setDate(get("expiryDate")),
			draft: get("draft") === "true",
			kind: get("kind"),
			section: get("section"),
		};

		return { ...page, status: statusOf(page, now) };
	});
}

const list = (value: unknown): string[] => toList(value);

/** Reads the output of `hugo config --format json`, whose names are all lowercase. */
export function parseConfig(json: string, root: string): SiteConfig {
	const config = JSON.parse(json.slice(json.indexOf("{"))) as Data;
	const get = (...names: string[]): unknown => getField(config, names);
	const contentDir = String(get("contentdir") ?? "content");
	const mounts = (Array.isArray(get("module", "mounts")) ? get("module", "mounts") : []) as Data[];
	const mounted = (target: string, fallback: string[]): string[] => {
		const dirs = mounts
			.filter((mount) => mount.target === target && typeof mount.source === "string")
			.map((mount) => mount.source as string);

		return [...new Set([...dirs, ...dirs.length > 0 ? [] : fallback])];
	};
	const contentDirs = mounted("content", [contentDir]);
	const themes = list(get("theme")).map((theme) => path.posix.join(String(get("themesdir") ?? "themes"), theme));
	const archetypeDir = String(get("archetypedir") ?? "archetypes");
	const baseUrl = String(get("baseurl") ?? "");
	const menus = (get("menus") ?? {}) as Record<string, Data[]>;

	return {
		baseUrl,
		basePath: basePathOf(baseUrl),
		// Other folders can come first, such as that of another language
		contentDir: contentDirs.includes(contentDir) ? contentDir : contentDirs[0],
		mainSections: list(get("mainsections") ?? get("params", "mainsections")),
		taxonomies: Object.values((get("taxonomies") ?? {}) as Record<string, string>).map(String),
		dateFields: dateNames(get("frontmatter", "date"), "date"),
		publishDateFields: dateNames(get("frontmatter", "publishdate"), "publishdate"),
		expiryDateFields: dateNames(get("frontmatter", "expirydate"), "expirydate"),
		permalinks: parsePermalinks(get("permalinks")),
		menuPages: Object.entries(menus)
			// The main menu comes first, whatever the others are called
			.sort(([a], [b]) => Number(b === "main") - Number(a === "main"))
			.flatMap(([, items]) => [...items].sort((a, b) => Number(a.weight ?? 0) - Number(b.weight ?? 0)))
			.map((item) => String(item.pageref || item.url || ""))
			.filter(Boolean),
		mounts,
		assetDirs: mounted("assets", [String(get("assetdir") ?? "assets")]),
		staticDirs: mounted("static", list(get("staticdir") ?? "static")),
		archetypeDirs: [archetypeDir, ...themes.map((theme) => path.posix.join(theme, "archetypes"))].map((dir) => path.resolve(root, dir)),
		timeZone: get("timezone") ? String(get("timezone")) : undefined,
		disabledKinds: list(get("disablekinds")).map((kind) => kind.toLowerCase()),
	};
}

function dateNames(value: unknown, fallback: string): string[] {
	const names = list(value).filter((name) => !name.startsWith(":"));

	return names.length > 0 ? names : [fallback];
}

function basePathOf(baseUrl: string): string {
	try {
		return new URL(baseUrl, "http://localhost").pathname.replace(/\/?$/, "/");
	} catch {
		return "/";
	}
}

/** Newer versions of Hugo report a list of patterns and older ones a pattern for each section. */
function parsePermalinks(value: unknown): Permalink[] {
	if (Array.isArray(value)) {
		return (value as Data[]).map((item) => {
			const target = (item.target ?? {}) as Data;

			return { pattern: String(item.pattern), kind: target.kind as string | undefined, path: target.path as string | undefined };
		});
	}

	return Object.entries((value ?? {}) as Data).flatMap(([name, item]) => typeof item === "string"
		? [{ pattern: item, kind: "page", path: `/${name}/**` }]
		: Object.entries((item ?? {}) as Data).map(([section, pattern]) => ({ pattern: String(pattern), kind: name, path: `/${section}/**` })));
}

export interface CachedFile {
	modified: number;
	size: number;
	format?: Format;
	data: Data;
	body: string;
	broken: boolean;
}

async function readPage(file: string, cache: Map<string, CachedFile>): Promise<CachedFile | undefined> {
	try {
		const stat = await fs.promises.stat(file);
		const cached = cache.get(file);

		if (cached && cached.modified === stat.mtimeMs && cached.size === stat.size) return cached;

		const text = await fs.promises.readFile(file, "utf8");
		const matter = readFrontMatter(text);
		const entry: CachedFile = {
			modified: stat.mtimeMs,
			size: stat.size,
			format: matter?.format,
			data: matter?.data ?? {},
			body: matter ? text.slice(matter.bodyStart) : text,
			broken: matter?.error !== undefined,
		};

		cache.set(file, entry);

		return entry;
	} catch {
		return undefined;
	}
}

/** The section of a page, treating a folder that only holds 1 page as a page and not as a section. */
function typeOf(source: string, contentDir: string, sections: Map<string, Set<string>>): string {
	const parts = source.slice(contentDir.length + 1).split("/");

	if (parts.length === 1) return "";

	const isLoneBundle = parts.length === 2 && isBundleFile(source) && sections.get(parts[0])?.size === 1;

	return isLoneBundle ? "" : parts[0];
}

/** The first line of text, for a draft that has no title yet. */
export function firstLine(body: string): string {
	const line = body.split(/\r?\n/).map((text) => text.replace(/^[#>*\-\s]+/, "").trim()).find((text) => text && !text.startsWith("{{") && !text.startsWith("<"));

	return !line || line.length <= 60 ? line ?? "" : `${line.slice(0, 60).replace(/\s+\S*$/, "")}…`;
}

export function displayTitle(page: Pick<SitePage, "title" | "body" | "source" | "kind">): string {
	if (page.title.trim()) return page.title.trim();

	if (page.kind === "home") return "Home";

	return firstLine(page.body) || "Untitled";
}

/**
 * Markdown files Hugo doesn't count as pages, such as those inside a page bundle. A theme can still use
 * them as a small database, so people need to find and edit them.
 */
async function unlistedPages(root: string, config: SiteConfig, listed: Set<string>): Promise<Page[]> {
	const dir = path.join(root, config.contentDir);
	const files = await fs.promises.readdir(dir, { recursive: true }).catch(() => []);

	return files
		.filter((file) => /\.(?:md|markdown)$/i.test(file))
		.map((file) => `${config.contentDir}/${toPosix(file)}`)
		.filter((source) => !listed.has(source))
		.map((source) => ({ source, title: "", url: "", permalink: "", draft: false, kind: "resource", section: source.split("/")[1], status: "published" }));
}

/** Reads the file of every page Hugo listed. Files that didn't change come from the cache. */
export async function readPages(root: string, config: SiteConfig, pages: Page[], cache: Map<string, CachedFile>): Promise<SitePage[]> {
	const listed = pages.filter((page) => page.source.startsWith(`${config.contentDir}/`));
	const own = [...listed, ...await unlistedPages(root, config, new Set(listed.map((page) => page.source)))];
	const sections = new Map<string, Set<string>>();

	for (const { source } of own) {
		const section = source.slice(config.contentDir.length + 1).split("/")[0];

		// The translations of a bundle are 1 page
		sections.set(section, (sections.get(section) ?? new Set()).add(isBundleFile(source) ? path.posix.dirname(source) : source));
	}

	const result: SitePage[] = [];

	// In batches, so a large site doesn't run out of file handles or block typing
	for (let i = 0; i < own.length; i += 50) {
		const batch = await Promise.all(own.slice(i, i + 50).map(async (page) => {
			const file = path.join(root, page.source);
			const content = await readPage(file, cache);

			if (!content) return undefined;

			const terms = Object.fromEntries(config.taxonomies.map((name) => [name, list(getField(content.data, [name]))]));

			return {
				...page,
				title: page.kind === "resource" ? list(getField(content.data, ["title"]))[0] ?? "" : page.title,
				file,
				type: typeOf(page.source, config.contentDir, sections),
				format: content.format,
				data: content.data,
				body: content.body,
				terms,
				modified: content.modified,
				broken: content.broken,
			};
		}));

		result.push(...batch.filter((page) => page !== undefined));
	}

	const files = new Set(result.map((page) => page.file));

	for (const file of cache.keys()) {
		if (!files.has(file)) cache.delete(file);
	}

	return result;
}
