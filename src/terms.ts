import { getField, setField, toList } from "./frontMatter";
import { withoutCode } from "./images";
import { fold } from "./search";
import { SitePage } from "./site";
import { termsInUse } from "./types";

const MAX_SUGGESTED = 5;

/** The same for terms that only differ in case, accents or punctuation, which Hugo often gives the same address. */
const plain = (term: string): string => fold(term).replace(/[^\p{L}\p{N}]+/gu, " ").trim();

/** Terms in use that the text mentions or that usually go with the ones already chosen, best first. */
export function suggestTerms(pages: SitePage[], taxonomy: string, chosen: string[], text: string): string[] {
	const taken = new Set(chosen.map(plain));
	const words = ` ${plain(withoutCode(text))} `;
	const inUse = termsInUse(pages, taxonomy);
	const scores = new Map<string, number>();
	const seen = new Set<string>();
	const together = new Map<string, number>();
	let withChosen = 0;

	for (const page of pages) {
		const terms = page.terms[taxonomy] ?? [];

		if (!terms.some((term) => taken.has(plain(term)))) continue;

		withChosen++;

		for (const term of terms) together.set(term, (together.get(term) ?? 0) + 1);
	}

	for (const term of inUse) {
		const key = plain(term);

		// The most common spelling comes first
		if (!key || taken.has(key) || seen.has(key)) continue;

		seen.add(key);

		const mentions = words.split(` ${key} `).length - 1;
		const pairs = (together.get(term) ?? 0) / Math.max(1, withChosen);
		const score = Math.min(mentions, 3) + (pairs >= 0.25 && (together.get(term) ?? 0) > 1 ? pairs : 0);

		if (score > 0) scores.set(term, score);
	}

	// Sorting keeps the order of use for the same score
	return [...scores.entries()].sort((a, b) => b[1] - a[1]).slice(0, MAX_SUGGESTED).map(([term]) => term);
}

/** The usual spelling of a term, when other pages write it differently. */
export function usualSpelling(pages: SitePage[], taxonomy: string, term: string): string | undefined {
	const usual = termsInUse(pages, taxonomy).find((other) => plain(other) === plain(term));

	return usual === undefined || usual === term ? undefined : usual;
}

/** The text of a page with a term renamed, or undefined when it doesn't have it. */
export function renameTerm(text: string, data: SitePage["data"], taxonomy: string, from: string, to: string): string | undefined {
	const value = getField(data, [taxonomy]);
	const terms = toList(value);

	if (!terms.includes(from)) return undefined;

	const renamed = [...new Set(terms.map((term) => term === from ? to : term))];

	return setField(text, [taxonomy], Array.isArray(value) ? renamed : to);
}
