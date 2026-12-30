import { imageReferences, withoutCode } from "./images";
import { findLinks } from "./links";

/** The speed Hugo uses for its own reading time. */
const WORDS_PER_MINUTE = 213;

export interface PageStats {
	words: number;
	minutes: number;
	headings: number;
	links: number;
	images: number;
}

/** Text people read, without code, tags, shortcodes and addresses. */
function prose(body: string): string {
	return withoutCode(body)
		.replace(/<!--[\s\S]*?-->/g, " ")
		.replace(/\{\{[<%][\s\S]*?[>%]\}\}/g, " ")
		.replace(/^ {0,3}\[[^\]\n]+\]:.*$/gm, " ")
		.replace(/!\[[^\]\n]*\]\([^)\n]*\)/g, " ")
		.replace(/\]\([^)\n]*\)|\]\[[^\]\n]*\]/g, "]")
		.replace(/<\/?[a-z][^<>]*>/gi, " ")
		.replace(/https?:\/\/\S+/g, " ");
}

function countWords(body: string): number {
	return prose(body).split(/\s+/).filter((word) => /[\p{L}\p{N}]/u.test(word)).length;
}

/** Counts what is in a page. The words can come from an extension that counts them already. */
export function pageStats(body: string, words = countWords(body)): PageStats {
	return {
		words,
		minutes: Math.ceil(words / WORDS_PER_MINUTE),
		headings: (withoutCode(body).match(/^ {0,3}#{1,6}[ \t]+\S/gm) ?? []).length,
		links: findLinks(body).length,
		images: imageReferences(body, {}).length,
	};
}

/** One line about the text, without what is zero. The total is left out when the status bar already has it. */
export function statsText(stats: PageStats, before: number | undefined, withTotal: boolean): string {
	const count = (number: number, name: string): string => number === 0 ? "" : `${number.toLocaleString("en-US")} ${name}${number === 1 ? "" : "s"}`;
	const change = stats.words - (before ?? stats.words);

	return [
		withTotal ? count(stats.words, "word") : "",
		change === 0 ? "" : `${change > 0 ? "+" : "−"}${count(Math.abs(change), "word")} since you opened it`,
		stats.minutes === 0 ? "" : `${stats.minutes} min read`,
		count(stats.headings, "heading"),
		count(stats.links, "link"),
		count(stats.images, "image"),
	].filter(Boolean).join(" · ");
}
