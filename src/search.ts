import { displayTitle, SitePage } from "./site";

interface Entry {
	page: SitePage;
	title: string;
	titleText: string;
	/** Everything known about the page other than its text. */
	details: string;
	body: string;
	/** Lower comes first: posts, then pages, then everything else. */
	group: number;
	time: number;
}

export interface Match {
	page: SitePage;
	title: string;
	/** The line that matched, when only the text of the page did. */
	line?: string;
}

const LIMIT = 100;

/** Lowercase without accents or curly quotes, so typing "cafe" or "I'm" finds what people meant. */
export function fold(text: string): string {
	return text.normalize("NFKD").replace(/[\u0300-\u036f]/g, "").replace(/[‘’]/g, "'").replace(/[“”]/g, "\"").toLowerCase();
}

/** Root-relative path when the text is a URL of the site or looks like a path. */
export function pathFromUrl(text: string, baseUrl: string): string | undefined {
	const value = text.trim();

	if (/^\/[^\s]*$/.test(value)) return normalize(value);

	if (!/^https?:\/\/\S+$/i.test(value)) return undefined;

	try {
		const url = new URL(value);
		const isLocal = /^(?:localhost|127\.0\.0\.1)$/.test(url.hostname);
		const host = (name: string): string => name.replace(/^www\./, "");

		return isLocal || host(url.hostname) === host(new URL(baseUrl).hostname) ? normalize(url.pathname) : undefined;
	} catch {
		return undefined;
	}
}

function normalize(url: string): string {
	const path = url.replace(/[?#].*$/, "").replace(/index\.html$/, "");

	return `${path.replace(/\/+$/, "")}/`.toLowerCase();
}

export function sameUrl(a: string, b: string): boolean {
	return normalize(a) === normalize(b);
}

/** Takes parts such as "in:books" out of a search. */
export function parseQuery(text: string): { query: string; sections: string[] } {
	const sections: string[] = [];
	const query = text.replace(/(^|\s)in:(\S*)/gi, (_match, before: string, section: string) => {
		if (section) sections.push(fold(section));

		return before;
	});

	return { query, sections };
}

/** The start of a name is enough, so results appear while someone is still typing it. */
function isIn(page: SitePage, section: string): boolean {
	const name = page.type || "pages";

	return fold(name).startsWith(section) || (page.status === "draft" && "drafts".startsWith(section)) || (page.status === "scheduled" && "scheduled".startsWith(section));
}

export class SearchIndex {
	private readonly entries: Entry[];

	constructor(pages: SitePage[], mainSection: string, private readonly baseUrl: string) {
		this.entries = pages.map((page) => {
			const title = displayTitle(page);
			const date = page.date ?? page.publishDate ?? "";
			const isMain = page.type === mainSection || page.type === "drafts";

			return {
				page,
				title,
				titleText: fold(title),
				details: fold([title, ...Object.values(page.terms).flat(), date.slice(0, 10), page.url, page.type].join(" ")),
				body: fold(page.body),
				group: isMain ? 0 : page.type === "" ? 1 : 2,
				time: Date.parse(date) || (page.draft ? Number.MAX_SAFE_INTEGER : 0),
			};
		});
	}

	/** Pages matching every word, in any order. With no words, the ones edited last. */
	find(text: string, include: (page: SitePage) => boolean = () => true): Match[] {
		const { query, sections } = parseQuery(text);
		const entries = this.entries.filter((entry) => include(entry.page) && (sections.length === 0 || sections.some((section) => isIn(entry.page, section))));
		const url = pathFromUrl(query, this.baseUrl);

		if (url) {
			const exact = entries.filter((entry) => entry.page.url && normalize(entry.page.url) === url);

			if (exact.length > 0) return exact.map(({ page, title }) => ({ page, title }));
		}

		const words = fold(query).split(/\s+/).filter(Boolean);

		if (words.length === 0) {
			return entries
				.filter((entry) => entry.group < 2 || sections.length > 0)
				.sort((a, b) => b.page.modified - a.page.modified || b.time - a.time)
				.slice(0, LIMIT)
				.map(({ page, title }) => ({ page, title }));
		}

		const ranked: { entry: Entry; rank: number }[] = [];

		for (const entry of entries) {
			const rank = words.every((word) => entry.titleText.includes(word))
				? 0
				: words.every((word) => entry.details.includes(word))
					? 1
					// A single letter is in every text
					: query.trim().length > 2 && words.every((word) => entry.body.includes(word) || entry.details.includes(word)) ? 2 : undefined;

			if (rank !== undefined) ranked.push({ entry, rank });
		}

		// Matches in the text come last, whatever the type
		const group = ({ entry, rank }: { entry: Entry; rank: number }): number => (rank === 2 ? 10 : 0) + entry.group * 3 + (rank === 2 ? 0 : rank);
		const phrase = words.join(" ");
		const hasPhrase = ({ entry, rank }: { entry: Entry; rank: number }): number => Number(rank === 2 && entry.body.includes(phrase));

		return ranked
			.sort((a, b) => group(a) - group(b) || hasPhrase(b) - hasPhrase(a) || b.entry.time - a.entry.time)
			.slice(0, LIMIT)
			.map(({ entry, rank }) => ({ page: entry.page, title: entry.title, line: rank === 2 ? matchingLine(entry.page.body, words) : undefined }));
	}
}

function matchingLine(body: string, words: string[]): string | undefined {
	let best: { line: string; score: number } | undefined;

	for (const line of body.split(/\r?\n/)) {
		const text = fold(line);
		const score = words.filter((word) => text.includes(word)).length + Number(text.includes(words.join(" ")));

		if (score > (best?.score ?? 0)) best = { line, score };
	}

	if (!best) return undefined;

	const line = best.line.trim();
	const at = Math.max(0, fold(line).indexOf(words.find((word) => fold(line).includes(word)) ?? ""));
	const start = at > 60 ? line.indexOf(" ", at - 40) + 1 : 0;

	return `${start > 0 ? "…" : ""}${line.slice(start, start + 160)}${line.length > start + 160 ? "…" : ""}`;
}
