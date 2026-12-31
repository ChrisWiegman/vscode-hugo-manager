import * as path from "path";
import { getField, toList } from "./frontMatter";
import { withoutCode } from "./images";
import { SiteConfig, SitePage } from "./site";

/** A link as it is written in a page. */
export interface PageLink {
	kind: "inline" | "reference" | "html" | "ref";
	/** Where the link starts. */
	offset: number;
	/** Where its destination is, without quotes or angle brackets. */
	start: number;
	end: number;
	destination: string;
}

export interface ResolvedLink extends PageLink {
	/** Root-relative address without a query or fragment, or undefined when it can't be known. */
	url?: string;
	/** Part after the "#". */
	fragment?: string;
	target?: SitePage;
}

type LinkConfig = Pick<SiteConfig, "baseUrl" | "basePath" | "contentDir">;

/** What follows the text of a link, up to the end of its destination. */
const DESTINATION = /\(\s*(?:<([^<>\n]*)>|((?:[^\s()<>]|\([^\s()]*\))+))/y;
const DEFINITION = /^ {0,3}\[(?!\^)(?:[^[\]\\]|\\.)+\]:[ \t]*\n?[ \t]*(?:<([^<>\n]*)>|(\S+))/gm;
const HTML = /<a\b[^>]*?\bhref\s*=\s*(?:"([^"]*)"|'([^']*)')/gi;
const REF = /\{\{[<%]\s*(?:rel)?ref\s+(?:"([^"]*)"|`([^`]*)`|([^\s"`>%]+))/g;

/**
 * Links written as [text](destination). Text can hold brackets, images and escapes, which a pattern can
 * only match by trying every combination, so this reads each character once.
 */
function inlineLinks(text: string): { offset: number; start: number; destination: string }[] {
	const links: { offset: number; start: number; destination: string }[] = [];
	let open: number[] = [];

	for (let i = 0; i < text.length; i++) {
		const char = text[i];

		if (char === "\\") {
			i++;
		} else if (char === "\n" && /^[ \t]*\r?\n/.test(text.slice(i + 1, i + 40))) {
			// A link can't go on in the next paragraph
			open = [];
		} else if (char === "[") {
			open.push(i);
		} else if (char === "]") {
			const offset = open.pop();

			if (offset === undefined || text[i + 1] !== "(") continue;

			DESTINATION.lastIndex = i + 1;

			const match = DESTINATION.exec(text);
			const destination = match?.[1] ?? match?.[2];

			if (!match || !destination) continue;

			if (text[offset - 1] !== "!") links.push({ offset, start: i + 1 + match[0].lastIndexOf(destination), destination });

			// Brackets inside the destination aren't the start of another link
			i += match[0].length;
		}
	}

	return links;
}

/** Every link in the text of a page. Images and code are left out. */
export function findLinks(body: string): PageLink[] {
	const text = withoutCode(body);
	const links: PageLink[] = [];
	const add = (kind: PageLink["kind"], match: RegExpExecArray, groups: (string | undefined)[]): void => {
		const destination = groups.find((group) => group !== undefined);

		if (!destination) return;

		// The destination is the last thing each pattern matches, apart from a quote or bracket
		const start = match.index + match[0].lastIndexOf(destination);

		links.push({ kind, offset: match.index, start, end: start + destination.length, destination });
	};

	for (const match of text.matchAll(REF)) add("ref", match, match.slice(1));

	const isInRef = (offset: number): boolean => links.some((link) => link.kind === "ref" && offset < link.end && offset >= link.offset - 3);

	for (const { offset, start, destination } of inlineLinks(text)) {
		// A link through ref or relref was found above
		if (!destination.includes("{{")) links.push({ kind: "inline", offset, start, end: start + destination.length, destination });
	}

	for (const match of text.matchAll(DEFINITION)) {
		if (!match[0].includes("{{")) add("reference", match, match.slice(1));
	}

	for (const match of text.matchAll(HTML)) {
		if (!isInRef(match.index) && !match[0].includes("{{")) add("html", match, match.slice(1));
	}

	return links.sort((a, b) => a.offset - b.offset);
}

const normal = (url: string): string => {
	let decoded = url;

	try {
		decoded = decodeURI(url);
	} catch {
		// Written with a loose "%", so it's compared as it is
	}

	return `${decoded.replace(/[?#].*$/, "").replace(/index\.html$/, "").replace(/\/+$/, "")}/`.toLowerCase();
};

const hostOf = (url: string): string | undefined => {
	try {
		return new URL(url).host.replace(/^www\./, "");
	} catch {
		return undefined;
	}
};

/** Splits off the query and fragment, which stay as they are when a link is repaired. */
function split(destination: string): { path: string; rest: string } {
	const at = destination.search(/[?#]/);

	return at === -1 ? { path: destination, rest: "" } : { path: destination.slice(0, at), rest: destination.slice(at) };
}

/** Root-relative address a link leads to, or undefined when it goes elsewhere or depends on a file. */
function urlOf(link: PageLink, from: Pick<SitePage, "url"> | undefined, config: LinkConfig): string | undefined {
	const { path: written } = split(link.destination);

	if (link.kind === "ref" || /\.(?:md|markdown)$/i.test(written)) return undefined;

	if (/^(?:https?:)?\/\//i.test(written)) {
		const absolute = written.startsWith("//") ? `https:${written}` : written;

		return hostOf(absolute) !== undefined && hostOf(absolute) === hostOf(config.baseUrl) ? new URL(absolute).pathname : undefined;
	}

	if (/^[a-z][a-z0-9+.-]*:/i.test(written)) return undefined;

	if (written.startsWith("/")) return written;

	if (!from?.url) return undefined;

	return written === "" ? from.url : path.posix.join(from.url.endsWith("/") ? from.url : path.posix.dirname(from.url), written);
}

/** Knows which page links to which, for checks, repairs and showing what is related. */
export class LinkIndex {
	private readonly byUrl = new Map<string, SitePage>();
	private readonly byAlias = new Map<string, SitePage>();
	private readonly bySource = new Map<string, SitePage>();
	private readonly byName = new Map<string, SitePage[]>();
	private readonly outgoing = new Map<string, ResolvedLink[]>();
	private incoming?: Map<string, { page: SitePage; link: ResolvedLink }[]>;

	constructor(private readonly pages: SitePage[], private readonly config: LinkConfig) {
		for (const page of pages) {
			if (page.url) this.byUrl.set(normal(page.url), page);

			for (const alias of toList(getField(page.data, ["aliases"]))) this.byAlias.set(normal(path.posix.join(config.basePath, alias.startsWith("/") ? alias : path.posix.join(path.posix.dirname(page.url), alias))), page);

			const name = this.plainSource(page.source);

			this.bySource.set(name, page);

			const base = path.posix.basename(name);

			this.byName.set(base, [...this.byName.get(base) ?? [], page]);
		}
	}

	/** Path in the content folder the way ref takes it, without an extension or the file of a bundle. */
	private plainSource(source: string): string {
		return source.slice(this.config.contentDir.length + 1).replace(/\.(?:md|markdown)$/i, "").replace(/(?:^|\/)_?index$/i, "").toLowerCase();
	}

	pageAt(url: string): SitePage | undefined {
		return this.byUrl.get(normal(url)) ?? this.byAlias.get(normal(url));
	}

	/** Finds a page the way ref does: beside this page, then from the content folder, then by a name only 1 page has. */
	private pageOfFile(written: string, from: Pick<SitePage, "source">): SitePage | undefined {
		const prefix = `${this.config.contentDir}/`;
		const beside = this.plainSource(path.posix.join(path.posix.dirname(from.source), written));
		const fromTop = this.plainSource(prefix + written.replace(/^\/+/, ""));
		const sameName = written.includes("/") ? [] : this.byName.get(fromTop) ?? [];

		return (written.startsWith("/") ? undefined : this.bySource.get(beside)) ?? this.bySource.get(fromTop) ?? (sameName.length === 1 ? sameName[0] : undefined);
	}

	resolve(link: PageLink, from: Pick<SitePage, "url" | "source">): ResolvedLink {
		const { path: written, rest } = split(link.destination);
		const fragment = /#(.+)$/.exec(rest)?.[1];
		const url = urlOf(link, from, this.config);

		if (url !== undefined) return { ...link, url, fragment, target: this.pageAt(url) };

		const isFile = link.kind === "ref" || (/\.(?:md|markdown)$/i.test(written) && !/^[a-z][a-z0-9+.-]*:/i.test(written));
		const target = isFile ? written === "" ? this.pages.find((page) => page.source === from.source) : this.pageOfFile(written, from) : undefined;

		return { ...link, url: target?.url, fragment, target };
	}

	/** Links of a page, or of text for it that isn't saved. */
	from(page: Pick<SitePage, "url" | "source">, body: string): ResolvedLink[] {
		return findLinks(body).map((link) => this.resolve(link, page));
	}

	private linksOf(page: SitePage): ResolvedLink[] {
		const links = this.outgoing.get(page.file) ?? this.from(page, page.body);

		this.outgoing.set(page.file, links);

		return links;
	}

	/** Pages this one links to, each once. */
	linkedFrom(page: SitePage): SitePage[] {
		return [...new Set(this.linksOf(page).map((link) => link.target).filter((target) => target !== undefined && target !== page))] as SitePage[];
	}

	/** Links from other pages to this one. */
	linksTo(page: SitePage): { page: SitePage; link: ResolvedLink }[] {
		if (!this.incoming) {
			this.incoming = new Map();

			for (const other of this.pages) {
				for (const link of this.linksOf(other)) {
					if (!link.target || link.target === other) continue;

					this.incoming.set(link.target.file, [...this.incoming.get(link.target.file) ?? [], { page: other, link }]);
				}
			}
		}

		return this.incoming.get(page.file) ?? [];
	}
}

/** Gives a link that names a file the new name of that file, or returns undefined when it names another one. */
function renamed(link: PageLink, from: string, to: string): string | undefined {
	const { path: written } = split(link.destination);

	if (link.kind !== "ref" && (!/\.(?:md|markdown)$/i.test(written) || /^(?:[a-z][a-z0-9+.-]*:|\/\/)/i.test(written))) return undefined;

	const withoutIndex = (source: string): string => source.replace(/\/index(?:\.[^/]*)?$/i, "");
	const withoutExtension = (name: string): string => name.replace(/\.(?:md|markdown)$/i, "");
	const target = withoutIndex(from);
	const end = withoutIndex(written);
	const start = end.lastIndexOf("/") + 1;
	const name = end.slice(start);
	const folder = end.slice(0, start).split("/").filter((part) => part && part !== "." && part !== "..").join("/").toLowerCase();

	if (withoutExtension(name).toLowerCase() !== withoutExtension(path.posix.basename(target)).toLowerCase()) return undefined;

	if (folder && !`/${path.posix.dirname(target).toLowerCase()}`.endsWith(`/${folder}`)) return undefined;

	return end.slice(0, start) + withoutExtension(path.posix.basename(withoutIndex(to))) + name.slice(withoutExtension(name).length) + written.slice(end.length);
}

/**
 * Points links to 1 address at another one. The way they are written, their text and their query and
 * fragment stay the same. Returns undefined when there are none. Links that name a file only change when
 * given the paths of a file that was renamed, from the root of the site and so without a slash in front.
 */
export function replaceLinks(body: string, from: string, to: string, page?: Pick<SitePage, "url">, config: LinkConfig = { baseUrl: "", basePath: "/", contentDir: "content" }): string | undefined {
	let result = body;
	let found = false;

	for (const link of findLinks(body).reverse()) {
		const { path: written, rest } = split(link.destination);

		if (!from.startsWith("/")) {
			const name = renamed(link, from, to);

			if (name === undefined) continue;

			found = true;
			result = result.slice(0, link.start) + name + rest + result.slice(link.end);
			continue;
		}

		const url = written === "" ? undefined : urlOf(link, page, config);

		if (url === undefined || normal(url) !== normal(from)) continue;

		const origin = /^(?:https?:)?\/\/[^/]+/i.exec(written)?.[0] ?? "";

		found = true;
		result = result.slice(0, link.start) + origin + to + rest + result.slice(link.end);
	}

	return found ? result : undefined;
}

/** The text of a heading as readers see it, without its code, which Hugo leaves as it is. */
function headingText(text: string): string {
	return text
		.replace(/!?\[([^\]]*)\]\([^)]*\)/g, "$1")
		.replace(/\[\^[^\]]+\]/g, "")
		.replace(/\[([^\]]+)\]\[[^\]]*\]/g, "$1")
		.split(/(`+[^`]+`+)/)
		.map((part, i) => i % 2 === 1 ? part : part
			.replace(/<[^>]*>|\bhttps?:\/\/[^\s<]+|&#?\w+;/g, "")
			// 2 or 3 hyphens become a dash, which isn't part of a name
			.replace(/-{2,3}/g, "")
			.replace(/(?<![\p{L}\p{N}_])(_+)(\S|\S.*?\S)\1(?![\p{L}\p{N}_])/gu, "$2"))
		.join("");
}

/** Names of the headings in a page the way Hugo makes them. */
export function headingIds(body: string): Set<string> {
	const ids = new Set<string>();
	const add = (id: string): void => {
		let name = id || "heading";

		for (let i = 1; ids.has(name); i++) name = `${id}-${i}`;

		ids.add(name);
	};

	for (const match of withoutCode(body).matchAll(/^ {0,3}#{1,6}[ \t]+(.+?)[ \t]*#*[ \t]*$|^(?! {0,3}(?:[#>*+-]|\d+[.)])[ \t])(\S[^\n]*)\n {0,3}(?:=+|-{2,})[ \t]*$/gm)) {
		const text = body.slice(match.index, match.index + match[0].length).replace(/^ {0,3}#{1,6}[ \t]+/, "").split("\n")[0].replace(/[ \t]+#+[ \t]*$/, "").trim();
		const own = /\{[^}]*#([^\s}]+)[^}]*\}$/.exec(text)?.[1];

		if (own) {
			ids.add(own);
			continue;
		}

		add(headingText(text)
			.toLowerCase()
			.replace(/[^\p{L}\p{N}\p{M}_\- ]/gu, "")
			.replace(/ /g, "-"));
	}

	for (const match of body.matchAll(/\bid\s*=\s*["']([^"']+)["']/g)) ids.add(match[1]);

	return ids;
}
