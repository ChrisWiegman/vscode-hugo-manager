import * as fs from "fs";
import * as path from "path";
import { addDays, dateIn, Day, dayIn, formatLike, isTime, localZone, shortDay, timeIn, weekday } from "./dates";
import { Data, DateText, getField, setField, toList } from "./frontMatter";
import { imageReferences, isExternal, resolveImage, withoutCode } from "./images";
import { headingIds, LinkIndex } from "./links";
import { sameUrl } from "./search";
import { displayTitle, isBundleFile, isDayOnly, postDay, SiteConfig, SitePage } from "./site";
import { usualSpelling } from "./terms";
import { ContentType, draftFolderOf, emptyFields, FieldRules, fillTemplate, nameInPath, usesDate } from "./types";

/** A name for a file, made from a title. */
export function slugify(title: string): string {
	return title.trim().toLowerCase()
		.normalize("NFKD")
		// Latin letters lose their accents. Elsewhere a mark can make another letter, so only stray ones and those of emoji go
		.replace(/(?<=\p{Script=Latin})\p{M}+|(?<![\p{L}\p{M}])\p{M}+|[\p{Variation_Selector}\p{Me}]/gu, "")
		.replace(/[\s_/]+/g, "-")
		.replace(/[^\p{L}\p{N}\p{M}-]/gu, "")
		.replace(/-{2,}/g, "-")
		.replace(/^-+|-+$/g, "")
		.normalize("NFC") || "untitled";
}

/** Where a new page would go, relative to the site root. */
export function newPath(type: ContentType, name: string, day: Day, folder = ""): string {
	const { template, bundle, extension } = type.pattern;
	const filled = fillTemplate(template, day, name).replace(":folder/", folder ? `${folder}/` : "");

	return `${type.folder}/${filled}${bundle ? `/index${extension}` : extension}`;
}

/** Where a page belongs once it is published. It only moves out of a drafts folder or when its path holds the date. */
export function publishedPath(source: string, type: ContentType, types: ContentType[], title: string, day: Day, oldDay?: string): string {
	const suffix = isBundleFile(source) ? `/${path.posix.basename(source)}` : path.posix.extname(source);

	if (draftFolderOf(source, types)) {
		const template = type.pattern.template.replace(":folder/", "");

		return `${type.folder}/${fillTemplate(template, day, slugify(title))}${languageOf(source)}${suffix}`;
	}

	if (!usesDate(type.pattern.template) || !source.startsWith(`${type.folder}/`)) return source;

	return `${type.folder}/${fillTemplate(type.pattern.template, day, ownName(source, type, oldDay))}${suffix}`;
}

/** Names New Post and hugo-draft give a draft before it has a title. */
const PLACEHOLDER = /^\d{8}-\d{6}$/;
/** Leaves room for an extension in the 255 bytes a file name can have. */
const MAX_NAME_BYTES = 200;

/** The part of a page that has its name, which is the folder for a bundle. */
export function movedPath(source: string): string {
	return isBundleFile(source) ? path.posix.dirname(source) : source;
}

/**
 * Where a draft in a drafts folder goes to be named after its title, or where it is now when its name
 * should stay. A name follows the title until someone picks another one.
 *
 * @param before The title the draft had until now.
 * @param names Everything in the folder that holds the draft.
 */
export function titledDraftPath(source: string, types: ContentType[], title: string, before: string, names: string[]): string {
	const mode = draftFolderOf(source, types)?.draftMode;
	const current = movedPath(source);

	if (mode?.kind !== "folder" || !current.startsWith(`${mode.folder}/`)) return source;

	const isBundle = isBundleFile(source);
	const extension = isBundle ? "" : path.posix.extname(source);
	const file = path.posix.basename(current);
	const name = file.slice(0, file.length - extension.length);
	const slug = slugify(title);
	const old = slugify(before);
	const has = (wanted: string): boolean => names.some((item) => `${item.normalize("NFC").toLowerCase()}.`.startsWith(`${wanted}.`));

	// "index" would turn the whole folder into 1 page
	if (!title.trim() || slug === "untitled" || slug === "index" || Buffer.byteLength(slug) > MAX_NAME_BYTES) return source;

	// Translations belong together by name, and other pages in a bundle are found by theirs
	if (languageOf(source) || (!isBundle && names.some((item) => item !== file && (item.startsWith(`${name}.`) || /^index\./i.test(item))))) return source;

	if (!PLACEHOLDER.test(name)) {
		const isOwn = name !== old && !(name.startsWith(`${old}-`) && /^\d+$/.test(name.slice(old.length + 1)));

		if (isOwn || slug === old) return source;
	}

	let next = slug;

	for (let i = 2; next !== name && has(next); i++) next = `${slug}-${i}`;

	return `${path.posix.dirname(current)}/${next}${isBundle ? `/${path.posix.basename(source)}` : extension}`;
}

/** The name of a page without the date in its path, which can be older than the one in its front matter. */
export function ownName(source: string, type: ContentType, oldDay?: string): string {
	const relative = source.slice(type.folder.length + 1);

	const inPath = nameInPath(relative, dayInPath(relative, type.pattern.template));
	const inMatter = nameInPath(relative, oldDay);

	// A date that was changed can still share its year with the path, so the one that explains more of it counts
	return inPath.length < inMatter.length ? inPath : inMatter;
}

/** The ".de" of a translation such as post.de.md, which would be lost with a new name. */
function languageOf(source: string): string {
	return isBundleFile(source) ? "" : /\.[a-z]{2}(?:-[a-z]+)*(?=\.\w+$)/i.exec(source)?.[0] ?? "";
}

function dayInPath(relative: string, template: string): string | undefined {
	const pattern = template
		.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")
		.replace(":year", "(?<y>\\d{4})")
		.replace(":month", "(?<m>\\d{2})")
		.replace(":day", "(?<d>\\d{2})")
		.replace(/:year|:month|:day/g, "\\d+")
		.replace(":name", "[^/]+");
	const groups = new RegExp(`^${pattern}`).exec(relative)?.groups;

	return groups ? `${groups.y ?? "2000"}-${groups.m ?? "01"}-${groups.d ?? "01"}` : undefined;
}

// --- Posting days ---

export interface Rhythm {
	/** Days of the week, with 0 for Sunday. */
	days: number[];
	/** The usual time, when there is one. */
	time?: string;
}

const DEFAULT_TIME = "08:00";
const MIB = 1024 * 1024;
/** Largest file Cloudflare accepts. */
const HOST_LIMIT = 25 * MIB;
const WEEKDAYS = ["sun", "mon", "tue", "wed", "thu", "fri", "sat"];

/** The days and time someone usually posts, or undefined when there is no clear pattern. */
export function findRhythm(pages: SitePage[], zone = localZone()): Rhythm | undefined {
	const dated = pages.slice(0, 20).flatMap((page) => page.date ? [{ page, date: page.date }] : []);

	if (dated.length < 8) return undefined;

	const count = <T>(values: T[]): [T, number][] => [...values.reduce((map, value) => map.set(value, (map.get(value) ?? 0) + 1), new Map<T, number>())].sort((a, b) => b[1] - a[1]);
	const days: number[] = [];
	let covered = 0;

	for (const [day, times] of count(dated.map(({ page, date }) => weekday(postDay(page, date, zone))))) {
		if (days.length === 3 || covered >= dated.length * 0.9) break;

		// A day used once isn't a habit
		if (times < 2) break;

		days.push(day);
		covered += times;
	}

	if (covered < dated.length * 0.9) return undefined;

	const [time, uses] = count(dated.filter(({ page, date }) => !isDayOnly(page, date)).map(({ date }) => timeIn(new Date(date), zone)))[0] ?? [undefined, 0];

	return { days: days.sort(), time: uses >= dated.length / 2 ? time : undefined };
}

/** The days someone chose in the settings, as names such as "mon". The usual time stays the detected one. */
export function withDays(setting: unknown, detected?: Rhythm): Rhythm | undefined {
	const days = [...new Set(toList(setting).map((name) => WEEKDAYS.indexOf(name.slice(0, 3).toLowerCase())))].filter((day) => day !== -1).sort();

	return days.length > 0 ? { days, time: detected?.time } : detected;
}

/** The time to start with when scheduling: the one from the settings, then the usual one. */
export function defaultTime(setting: unknown, rhythm?: Rhythm): string {
	return isTime(setting) ? setting : rhythm?.time ?? DEFAULT_TIME;
}

/** The first usual posting day from tomorrow that has nothing planned. */
export function nextFreeDay(rhythm: Rhythm, taken: Set<Day>, today: Day): Day | undefined {
	for (let i = 1; i <= 120; i++) {
		const day = addDays(today, i);

		if (rhythm.days.includes(weekday(day)) && !taken.has(day)) return day;
	}

	return undefined;
}

/** Days that already have a post, with the titles. */
export function plannedDays(pages: SitePage[], zone = localZone()): Map<Day, string[]> {
	const days = new Map<Day, string[]>();

	for (const page of pages) {
		const date = page.publishDate ?? page.date;

		if (page.draft || !date) continue;

		const day = postDay(page, date, zone);

		days.set(day, [...days.get(day) ?? [], displayTitle(page)]);
	}

	return days;
}

// --- Text of a page ---

/** Name of the publish date field, when the file has 1 that Hugo would use instead of the date. */
function publishField(data: Data, type: ContentType, config: SiteConfig): string | undefined {
	return config.publishDateFields.find((name) => name.toLowerCase() !== type.dateField.toLowerCase() && !config.dateFields.slice(0, 1).includes(name) && getField(data, [name]) !== undefined && !/^(?:lastmod|modified)$/i.test(name));
}

export function publishText(text: string, data: Data, type: ContentType, config: SiteConfig, date: Date, forceDraftField = false, zone = localZone()): string {
	const own = getField(data, [type.dateField]);
	const value = new DateText(formatLike(typeof own === "string" && !type.dateExample ? own : type.dateExample, date, config.timeZone, zone));
	let result = setField(text, [type.dateField], value);
	const other = publishField(data, type, config);

	if (other) result = setField(result, [other], value);

	return setField(result, ["draft"], type.writesDraftFalse || forceDraftField ? false : undefined);
}

/** Writes a date the way other pages of the type do. */
export function dateLike(type: ContentType, date: Date, config: SiteConfig, zone: string): string {
	return formatLike(type.dateExample, date, config.timeZone, zone);
}

/**
 * The text of a draft for the preview. Without a date, Hugo would show it in the year 1 and give all such
 * drafts the same kind of address, so it gets the current one. Only where other pages have dates too.
 */
export function previewText(text: string, data: Data, type: ContentType, config: SiteConfig, now: Date, zone = localZone()): string {
	const hasDate = [type.dateField, ...config.dateFields].some((name) => toList(getField(data, [name])).length > 0);

	if (hasDate || !type.dateExample) return text;

	try {
		return setField(text, [type.dateField], new DateText(formatLike(type.dateExample, now, config.timeZone, zone)));
	} catch {
		// Front matter that can't be edited is shown as it is
		return text;
	}
}

/**
 * Sets the date of a page to today, or returns undefined when it has no date or already has this one.
 * A date at midnight stays at midnight, and never ends up in the future.
 */
export function todayText(text: string, data: Data, type: ContentType, config: SiteConfig, now: Date, zone = localZone()): string | undefined {
	const own = getField(data, [type.dateField]);

	if (typeof own !== "string") return undefined;

	const [, clock, offset] = /^\d{4}-\d{2}-\d{2}(?:[Tt ]+(\d{2}:\d{2}(?::\d{2}(?:\.0+)?)?)\s*(Z|[+-]\d{2}:?\d{2})?)?$/.exec(own) ?? [];
	const today = dayIn(now, zone);
	let value: string;

	if (/^\d{4}-\d{2}-\d{2}$/.test(own) || (clock && /^[0:.]+$/.test(clock))) {
		const there = offset && offset !== "Z" ? dayAtOffset(now, offset) : dayIn(now, offset ? "UTC" : config.timeZone ?? "UTC");

		value = (there < today ? there : today) + own.slice(10);
	} else {
		if (own.startsWith(today)) return undefined;

		value = formatLike(own, now, config.timeZone, zone);
	}

	return value === own ? undefined : setField(text, [type.dateField], new DateText(value));
}

/** The day somewhere with an offset such as -06:00. */
function dayAtOffset(date: Date, offset: string): Day {
	const minutes = Number(offset.slice(1, 3)) * 60 + Number(offset.slice(-2));

	return dayIn(new Date(date.getTime() + (offset.startsWith("-") ? -minutes : minutes) * 60_000), "UTC");
}

export function draftText(text: string, type: ContentType, removeDate: boolean): string {
	const result = setField(text, ["draft"], true);

	return removeDate ? setField(result, [type.dateField], undefined) : result;
}

// --- Checks ---

export interface Check {
	message: string;
	/** Offset in the file to show, or a field of the front matter. */
	offset?: number;
	field?: string[];
	blocks?: boolean;
	isEmptyField?: boolean;
}

export interface CheckInput {
	file: string;
	data: Data;
	body: string;
	bodyStart: number;
	type: ContentType;
	pages: SitePage[];
	root: string;
	config: SiteConfig;
	date: Date;
	rules?: FieldRules;
	/** Made when it's left out, which takes a while on a large site. */
	links?: LinkIndex;
	now?: Date;
}

/** Everything worth fixing before a page goes live. Only a missing title or required field stops it. */
export function checkPage(input: CheckInput): Check[] {
	const { data, body, bodyStart, type, pages, root, config, date, file, rules, links, now = new Date() } = input;
	const self = pages.find((page) => page.file === file) ?? { url: "", source: path.relative(root, file).split(path.sep).join("/") };
	const checks: Check[] = [];
	// Readers of an older page see it as it is now
	const live = new Date(Math.max(date.getTime(), now.getTime()));

	if (toList(getField(data, ["title"])).length === 0) checks.push({ message: "Add a title before publishing.", field: ["title"], blocks: true });

	for (const field of emptyFields(type, data, rules)) {
		checks.push(field.required
			? { message: `Fill in before publishing: ${field.label.toLowerCase()}`, field: field.path, blocks: true, isEmptyField: true }
			: { message: `Left empty: ${field.label.toLowerCase()}`, field: field.path, isEmptyField: true });
	}

	checks.push(...contentChecks(input));

	for (const link of (links ?? new LinkIndex(pages, config)).from(self, body)) {
		const { target, url, fragment } = link;
		const offset = bodyStart + link.offset;

		if (!target) {
			if (link.kind === "ref") {
				checks.push({ message: `No page found for ref “${link.destination}”, which stops Hugo`, offset });
			} else if (url !== undefined && !isOtherFile(url, root, config, pages)) {
				checks.push({ message: `No page found at ${url}`, offset });
			}
		} else if (target.file === file) {
			if (fragment && lacksHeading(body, fragment)) checks.push({ message: `No heading called #${fragment} on this page`, offset });
		} else if (target.status === "draft") {
			checks.push({ message: `Links to a draft: ${displayTitle(target)}`, offset });
		} else if (target.status === "expired") {
			checks.push({ message: `Links to an expired page: ${displayTitle(target)}`, offset });
		} else if (target.expiryDate && new Date(target.expiryDate) <= live) {
			checks.push({ message: `Links to a page that expires before this goes live: ${displayTitle(target)}`, offset });
		} else if (target.publishDate && new Date(target.publishDate) > live) {
			checks.push({ message: `Links to a page that isn't live until ${shortDay(target.publishDate.slice(0, 10))}: ${displayTitle(target)}`, offset });
		} else if (fragment && target.kind === "page" && lacksHeading(target.body, fragment)) {
			checks.push({ message: `No heading called #${fragment} in ${displayTitle(target)}`, offset });
		}
	}

	for (const image of imageReferences(body, data)) {
		const offset = image.offset === undefined ? undefined : bodyStart + image.offset;

		const found = isExternal(image.path) ? undefined : resolveImage(image.path, file, root, config);
		const size = found ? fs.statSync(found).size : 0;
		const field = offset === undefined ? type.fields.find((item) => item.kind === "image")?.path : undefined;

		// Themes often make smaller copies, so only a file no host takes is a problem by itself
		if (size > HOST_LIMIT) checks.push({ message: `${path.posix.basename(image.path)} is ${(size / MIB).toFixed(1)} MB, which is more than some hosts accept`, offset, field });

		if (!isExternal(image.path) && !found) {
			checks.push({ message: `Image not found: ${image.path}`, offset, field });
		} else if (image.checkAlt && !image.alt.trim()) {
			checks.push({ message: `Image without alt text: ${path.posix.basename(image.path)}`, offset });
		}
	}

	return checks;
}

/** Part of an address as people read it. One with a loose "%" stays as it is written. */
function decoded(text: string): string {
	try {
		return decodeURIComponent(text);
	} catch {
		return text;
	}
}

/** Shortcodes and scripts can add places to link to, so only a page without them is sure to lack one. */
function lacksHeading(body: string, fragment: string): boolean {
	if (body.includes("{{") || fragment.startsWith(":~:")) return false;

	const id = decoded(fragment);

	// Footnotes are numbered by Hugo
	return !/^fn(?:ref)?\d*:/.test(id) && !headingIds(body).has(id);
}

/** Signs in the page itself that it isn't finished. */
function contentChecks({ data, body, bodyStart, pages, file, config, type }: CheckInput): Check[] {
	const checks: Check[] = [];
	const title = toList(getField(data, ["title"]))[0]?.trim().toLowerCase();
	const twin = title && pages.find((page) => page.file !== file && page.type === type.section && page.kind === "page" && page.title.trim().toLowerCase() === title);

	if (!body.trim()) checks.push({ message: "There is no text yet", offset: bodyStart });

	for (const match of withoutCode(body).matchAll(/\b(?:TODO|FIXME)\b/g)) checks.push({ message: `Still has a ${match[0]}`, offset: bodyStart + match.index });

	if (twin) checks.push({ message: `Another ${type.singular.toLowerCase()} has the same title: ${twin.date ? shortDay(twin.date.slice(0, 10)) + ", " + twin.date.slice(0, 4) : twin.source}`, field: ["title"] });

	for (const name of config.taxonomies) {
		const terms = getField(data, [name]);

		for (const term of toList(terms)) {
			const usual = usualSpelling(pages.filter((page) => page.file !== file), name, term);

			if (usual) checks.push({ message: `“${term}” is written “${usual}” on other pages`, field: [name] });
		}

		if (Array.isArray(terms) && terms.length > 1 && terms.some((term) => term === null || String(term).trim() === "")) checks.push({ message: `Has an empty entry: ${name}`, field: [name] });
	}

	return checks;
}

/** Links can also go to feeds, files, and the lists Hugo builds, such as a tag. */
function isOtherFile(url: string, root: string, config: SiteConfig, pages: SitePage[]): boolean {
	const relative = config.basePath !== "/" && url.startsWith(config.basePath) ? url.slice(config.basePath.length - 1) : url;
	const [first, term] = relative.split("/").filter(Boolean);

	if (!first || /\.\w{1,8}$/.test(relative)) return true;

	if ([...config.staticDirs, ...config.assetDirs].some((dir) => fs.existsSync(path.join(path.resolve(root, dir), relative)))) return true;

	if (config.taxonomies.some((name) => name.toLowerCase() === first.toLowerCase())) {
		// The list of all terms and the page of each one can be turned off
		if (config.disabledKinds.includes(term ? "term" : "taxonomy")) return false;

		return !term || pages.some((page) => Object.values(page.terms).flat().some((name) => slugify(name) === slugify(decoded(term))));
	}

	// A section has a page of its own even without a file for it. Pagers and aliases can't be told from mistakes
	return !term && pages.some((page) => page.type === first)
		|| pages.some((page) => toList(getField(page.data, ["aliases"])).some((alias) => sameUrl(alias.startsWith("/") ? alias : `/${alias}`, relative)));
}

/** The moment for a day and time picked in the calendar. */
export function pickedDate(day: Day, time: string, zone: string): Date {
	return dateIn(day, time, zone);
}
