import * as fs from "fs";
import * as path from "path";
import { Data, getField } from "./frontMatter";
import { FieldKind } from "./messages";
import { isBundleFile, SiteConfig, SitePage } from "./site";

export interface Field {
	path: string[];
	label: string;
	kind: FieldKind;
	/** Whether an image field holds a list of images. */
	multiple: boolean;
	/** Filled in on most of the newest pages. */
	usual: boolean;
	/** Shown under "More fields". */
	more: boolean;
}

export type DraftMode = { kind: "inPlace" } | { kind: "folder"; folder: string };

export interface PathPattern {
	/** Such as ":year/:month-:day-:name", relative to the folder of the type. */
	template: string;
	bundle: boolean;
	extension: string;
	/** Whether pages are sorted into folders that don't come from the date. */
	folders: string[];
}

export interface ContentType {
	section: string;
	/** Such as "Posts". */
	label: string;
	/** Such as "Post". */
	singular: string;
	isMain: boolean;
	/** Folder of the type, relative to the site root. */
	folder: string;
	/** Newest first, without drafts. */
	pages: SitePage[];
	pattern: PathPattern;
	fields: Field[];
	draftMode: DraftMode;
	/** Name of the field holding the date. */
	dateField: string;
	/** Newest date as it is written in a file, to copy its format. */
	dateExample?: string;
	/** Whether published pages say "draft: false", rather than leaving it out. */
	writesDraftFalse: boolean;
}

const SAMPLE = 20;
const IMAGE_NAMES = /^(?:images?|imgs?|cover|covers|cover_?image|thumbnail|thumbnails|thumb|banner|hero|hero_?image|featured_?images?|feature_?image|feature|featured|header_?ima?ge?|og_?image|social_?image|photo|picture)$/i;
const IMAGE_FILE = /\.(?:jpe?g|png|webp|gif|avif|svg)$/i;
const LONG_NAMES = /^(?:description|summary|excerpt|abstract|subtitle|lead)$/i;
const TECHNICAL = /^(?:aliases|slug|url|type|layout|weight|lastmod|modified|publishdate|expirydate|linktitle|markup|outputs|cascade|build|sitemap|menus?|toc|math|comments|resources)$/i;

export function labelOf(section: string): string {
	const words = section.replace(/[-_]+/g, " ").trim();

	return words ? words[0].toUpperCase() + words.slice(1) : "Pages";
}

export function singularOf(label: string): string {
	// Nobody writes "a blog" when they mean 1 post
	if (/^blogs?$/i.test(label)) return "Post";

	if (/(?:news|series|ss|us|is)$/i.test(label)) return label;

	return label.replace(/ies$/i, "y").replace(/(x|ch|sh)es$/i, "$1").replace(/s$/i, "");
}

export function fieldLabel(names: string[]): string {
	const words = names.join(" ").replace(/([a-z])([A-Z])/g, "$1 $2").replace(/[-_]+/g, " ").toLowerCase();

	return words[0].toUpperCase() + words.slice(1);
}

function dayOf(page: SitePage): string | undefined {
	return (page.date ?? page.publishDate)?.slice(0, 10);
}

export function newestFirst(pages: SitePage[]): SitePage[] {
	const time = (page: SitePage): number => Date.parse(page.date ?? page.publishDate ?? "") || 0;

	return [...pages].sort((a, b) => time(b) - time(a) || a.source.localeCompare(b.source));
}

// From the most to the least specific, as the first match wins
const FOLDERS = [":year/:month/:day/", ":year/:month/", ":year-:month/", ":year/", ""];
const NAMES = [":year-:month-:day-", ":year_:month_:day_", ":year:month:day-", ":year-:month-", ":month-:day-", ":day-", ""];

export function fillTemplate(template: string, day: string, name: string): string {
	return template
		.replaceAll(":year", day.slice(0, 4))
		.replaceAll(":month", day.slice(5, 7))
		.replaceAll(":day", day.slice(8, 10))
		.replaceAll(":name", name);
}

export function usesDate(template: string): boolean {
	return /:(?:year|month|day)/.test(template);
}

/** Splits a path such as "2026/08-14-title/index.md" into its name and the way its folders are built. */
function describePath(relative: string, day: string | undefined): { template: string; bundle: boolean; extension: string; folder?: string } {
	const extension = path.posix.extname(relative);
	const bundle = isBundleFile(relative);
	const bare = bundle ? path.posix.dirname(relative) : relative.slice(0, -extension.length);

	if (day) {
		for (const folder of FOLDERS) {
			for (const name of NAMES) {
				const prefix = fillTemplate(folder + name, day, "");

				if (prefix && bare.startsWith(prefix) && bare.length > prefix.length && !bare.slice(prefix.length).includes("/")) {
					return { template: `${folder}${name}:name`, bundle, extension };
				}
			}
		}
	}

	return bare.includes("/")
		? { template: ":folder/:name", bundle, extension, folder: path.posix.dirname(bare) }
		: { template: ":name", bundle, extension };
}

/** The part of a page's path that isn't built from its date. */
export function nameInPath(relative: string, day: string | undefined): string {
	const { template, bundle, extension } = describePath(relative, day);
	const bare = bundle ? path.posix.dirname(relative) : relative.slice(0, -extension.length);

	return template.startsWith(":folder") || !day ? path.posix.basename(bare) : bare.slice(fillTemplate(template, day, "").length);
}

function detectPattern(pages: SitePage[], folder: string): PathPattern {
	const counts = new Map<string, { count: number; first: ReturnType<typeof describePath> }>();
	const folders = new Set<string>();

	for (const page of pages) {
		const described = describePath(page.source.slice(folder.length + 1), dayOf(page));

		if (described.folder) folders.add(described.folder);

		const key = `${described.template}|${described.bundle}`;
		const entry = counts.get(key);

		if (entry) {
			entry.count++;
		} else {
			counts.set(key, { count: 1, first: described });
		}
	}

	// Entries are in the order they were found, so the newest page settles a tie
	const best = [...counts.values()].reduce<{ count: number; first: ReturnType<typeof describePath> } | undefined>(
		(result, entry) => !result || entry.count > result.count ? entry : result,
		undefined,
	);

	return {
		template: best?.first.template ?? ":name",
		bundle: best?.first.bundle ?? false,
		extension: best?.first.extension ?? ".md",
		folders: [...folders].sort(),
	};
}

function isFilled(value: unknown): boolean {
	if (Array.isArray(value)) return value.some((item) => item !== null && item !== "");

	return value !== null && value !== undefined && value !== "" && !(typeof value === "object" && Object.keys(value).length === 0);
}

function detectKind(name: string, values: unknown[], config: SiteConfig, isDate: boolean): { kind: FieldKind; multiple: boolean } {
	const filled = values.filter(isFilled);
	const lists = values.filter((value) => Array.isArray(value)) as unknown[][];
	const isList = lists.length > values.length / 2;
	const items = filled.flatMap((value) => value) as unknown[];

	if (items.some((item) => item !== null && typeof item === "object")) return { kind: "readonly", multiple: false };

	if (config.taxonomies.some((taxonomy) => taxonomy.toLowerCase() === name.toLowerCase())) return { kind: "taxonomy", multiple: true };

	if (IMAGE_NAMES.test(name) && !filled.some((value) => typeof value === "boolean" || typeof value === "number")) return { kind: "image", multiple: isList };

	if (items.length > 0 && items.every((item) => typeof item === "string" && IMAGE_FILE.test(item))) return { kind: "image", multiple: isList };

	if (isList) return { kind: "list", multiple: true };

	const every = (test: (value: unknown) => boolean): boolean => filled.length > 0 && filled.every(test);

	if (isDate || every((value) => typeof value === "string" && /^\d{4}-\d{2}-\d{2}(?:[T ]|$)/.test(value))) return { kind: "date", multiple: false };

	if (every((value) => typeof value === "boolean")) return { kind: "boolean", multiple: false };

	if (every((value) => typeof value === "number")) return { kind: "number", multiple: false };

	const isLong = LONG_NAMES.test(name) || filled.some((value) => typeof value === "string" && (value.length > 100 || value.includes("\n")));

	return { kind: isLong ? "longText" : "text", multiple: false };
}

const isGroup = (value: unknown): value is Data => Boolean(value) && typeof value === "object" && !Array.isArray(value);

function archetypeFields(dirs: string[], section: string): string[] {
	for (const name of section ? [section, "default"] : ["default"]) {
		for (const dir of dirs) {
			for (const file of [path.join(dir, `${name}.md`), path.join(dir, name, "index.md")]) {
				if (!fs.existsSync(file)) continue;

				// Archetypes are templates, so they often aren't valid front matter before Hugo runs them
				const block = /^(?:---|\+\+\+)[^\n]*\n([\s\S]*?)\n(?:---|\+\+\+)/.exec(fs.readFileSync(file, "utf8"))?.[1] ?? "";

				return [...block.matchAll(/^([A-Za-z][\w-]*)[ \t]*[:=]/gm)].map((match) => match[1]);
			}
		}
	}

	return [];
}

export function detectFields(pages: Pick<SitePage, "data">[], config: SiteConfig, fromArchetype: string[]): Field[] {
	const dates = [...config.dateFields, ...config.publishDateFields, ...config.expiryDateFields];
	const found = new Map<string, { path: string[]; values: unknown[] }>();
	const add = (names: string[], value: unknown): void => {
		const key = names.join(".").toLowerCase();
		const entry = found.get(key) ?? { path: names, values: [] };

		entry.values.push(value);
		found.set(key, entry);
	};

	for (const page of pages) {
		for (const [name, value] of Object.entries(page.data)) {
			if (isGroup(value)) {
				for (const [child, inner] of Object.entries(value)) add([name, child], inner);
			} else {
				add([name], value);
			}
		}
	}

	for (const name of fromArchetype) {
		if (![...found.values()].some((entry) => entry.path[0].toLowerCase() === name.toLowerCase())) found.set(name.toLowerCase(), { path: [name], values: [] });
	}

	if (!found.has("title")) found.set("title", { path: ["title"], values: [] });

	const fields = [...found.values()]
		.filter((entry) => entry.path.join(".").toLowerCase() !== "draft")
		.map((entry): Field => {
			const name = entry.path[entry.path.length - 1];
			const isDate = entry.path.length === 1 && dates.includes(name.toLowerCase());
			const filled = entry.values.filter(isFilled).length;
			const usual = pages.length > 0 && filled >= pages.length * 0.8;
			const rare = pages.length > 0 && entry.values.length < pages.length / 2;
			const { kind, multiple } = entry.values.some((value) => isGroup(value)) ? { kind: "readonly" as const, multiple: false } : detectKind(name, entry.values, config, isDate);

			return {
				path: entry.path,
				label: fieldLabel(entry.path),
				kind,
				multiple,
				usual,
				more: name.toLowerCase() !== "title" && (rare || kind === "readonly" || TECHNICAL.test(entry.path[0])),
			};
		});
	const order: FieldKind[] = ["text", "longText", "taxonomy", "image"];
	const rank = (field: Field): number => {
		if (field.path[0].toLowerCase() === "title") return -2;

		if (field.path[0].toLowerCase() === "description") return -1;

		return order.includes(field.kind) ? order.indexOf(field.kind) : order.length;
	};

	return fields.sort((a, b) => rank(a) - rank(b));
}

function detectDraftMode(root: string, folder: string, section: string, isMain: boolean, config: SiteConfig): DraftMode {
	const own = section && ["drafts", "_drafts"].find((name) => fs.existsSync(path.join(root, folder, name)));

	if (own) return { kind: "folder", folder: `${folder}/${own}` };

	const top = `${config.contentDir}/drafts`;
	const hasArchetype = config.archetypeDirs.some((dir) => fs.existsSync(path.join(dir, "drafts.md")) || fs.existsSync(path.join(dir, "drafts")));

	return isMain && (fs.existsSync(path.join(root, top)) || hasArchetype) ? { kind: "folder", folder: top } : { kind: "inPlace" };
}

/** Hugo's own choice, or the section with the most dated pages when the site doesn't say. */
function findMainSection(pages: SitePage[], config: SiteConfig): string {
	const dated = new Map<string, number>();

	for (const page of pages) {
		if (page.type && page.type !== "drafts" && page.date) dated.set(page.type, (dated.get(page.type) ?? 0) + 1);
	}

	const ranked = [...dated.entries()].sort((a, b) => b[1] - a[1]).map(([section]) => section);

	return ranked.find((section) => config.mainSections.includes(section)) ?? config.mainSections[0] ?? ranked[0] ?? "posts";
}

/** Whether a page is waiting in a drafts folder, where it doesn't have its final path yet. */
export function draftFolderOf(source: string, types: ContentType[]): ContentType | undefined {
	return types.find((type) => type.draftMode.kind === "folder" && source.startsWith(`${type.draftMode.folder}/`));
}

export function typeOfSource(source: string, types: ContentType[], config: SiteConfig): ContentType {
	const main = types.find((type) => type.isMain)!;
	const pages = types.find((type) => type.section === "")!;

	if (source.startsWith(`${config.contentDir}/drafts/`)) return main;

	const page = pages.pages.some((item) => item.source === source);

	return (page ? undefined : types.find((type) => type.section && source.startsWith(`${type.folder}/`))) ?? pages;
}

/** Works out how the site handles each kind of content, from Hugo's answers and the newest pages. */
export function detectTypes(root: string, config: SiteConfig, all: SitePage[]): ContentType[] {
	const main = findMainSection(all, config);
	const regular = all.filter((page) => page.kind === "page" || page.kind === "resource");
	const sections = [...new Set(["", main, ...regular.map((page) => page.type)])].filter((section) => section !== "drafts");

	return sections.map((section): ContentType => {
		const folder = section ? `${config.contentDir}/${section}` : config.contentDir;
		const draftMode = detectDraftMode(root, folder, section, section === main, config);
		const pages = newestFirst(regular.filter((page) => page.type === section && !page.draft));
		const newest = pages.slice(0, SAMPLE);
		const readable = newest.filter((page) => !page.broken);
		const dateField = config.dateFields.find((name) => readable.some((page) => getField(page.data, [name]) !== undefined)) ?? "date";
		const example = readable.map((page) => getField(page.data, [dateField])).find((value) => typeof value === "string");
		const label = labelOf(section);
		const withDraft = readable.filter((page) => getField(page.data, ["draft"]) !== undefined).length;

		return {
			section,
			label,
			singular: singularOf(label),
			isMain: section === main,
			folder,
			pages,
			pattern: detectPattern(newest, folder),
			fields: detectFields(readable, config, readable.length < 3 ? archetypeFields(config.archetypeDirs, section) : []),
			draftMode,
			dateField,
			dateExample: example as string | undefined,
			writesDraftFalse: withDraft > readable.length / 2,
		};
	});
}

/** Whether pages of a type can be drafts. Hugo never publishes those in a headless bundle, so they aren't. */
export function hasDrafts(type: Pick<ContentType, "pages">): boolean {
	return type.pages.length === 0 || type.pages.some((page) => page.kind !== "resource" || getField(page.data, ["draft"]) !== undefined);
}

/** Terms in use, with the most common first. */
export function termsInUse(pages: SitePage[], taxonomy: string): string[] {
	const counts = new Map<string, number>();

	for (const page of pages) {
		for (const term of page.terms[taxonomy] ?? []) counts.set(term, (counts.get(term) ?? 0) + 1);
	}

	return [...counts.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).map(([term]) => term);
}

/** Fields a site asks for, on top of what its pages usually have. */
export interface FieldRules {
	/** Stop a page from being published. */
	required: string[];
	/** Are only mentioned. */
	recommended: string[];
}

export const NO_RULES: FieldRules = { required: [], recommended: [] };

export interface EmptyField {
	path: string[];
	label: string;
	required: boolean;
}

/** Whether there is nothing in a value, or in anything it holds. */
function isBlank(value: unknown): boolean {
	return value !== null && typeof value === "object" ? Object.values(value).every(isBlank) : String(value ?? "").trim() === "";
}

/**
 * Fields worth filling in: the required ones, then the recommended ones, those most pages have and those
 * this page has but leaves empty. The title is checked by itself.
 */
export function emptyFields(type: ContentType, data: Data, rules = NO_RULES): EmptyField[] {
	const found = new Map<string, EmptyField>();
	const add = (path: string[], required: boolean): void => {
		const id = path.join(".").toLowerCase();

		if (id !== "title" && !found.has(id) && isBlank(getField(data, path))) found.set(id, { path, label: fieldLabel(path), required });
	};
	// Values such as a list of objects can't be judged
	const isPlain = (value: unknown): boolean => value === null || value === "" || (Array.isArray(value) && value.every((item) => item === null || item === ""));

	for (const name of rules.required) add(name.split("."), true);

	for (const name of rules.recommended) add(name.split("."), false);

	for (const field of type.fields) {
		if (field.usual && field.kind !== "date" && field.kind !== "readonly") add(field.path, false);
	}

	for (const [name, value] of Object.entries(data)) {
		if (name.toLowerCase() !== type.dateField.toLowerCase() && isPlain(value)) add([name], false);
	}

	return [...found.values()];
}
