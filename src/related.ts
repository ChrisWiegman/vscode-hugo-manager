import { withoutCode } from "./images";
import { LinkIndex } from "./links";
import { fold } from "./search";
import { SitePage } from "./site";

const MAX_RELATED = 6;
const COMMON_WORDS = new Set("a about after all an and are as at be been but by can do for from had has have how i if im in into is it its ive just me more my new no not now of on one or our out so some than that the their them then there this time to up us use using was we what when why will with without you your".split(" "));

const wordsOf = (text: string): Set<string> => new Set(fold(text).replace(/'/g, "").split(/[^\p{L}\p{N}]+/u).filter((word) => word.length > 2 && !COMMON_WORDS.has(word)));

export interface Related {
	page: SitePage;
	/** Terms both pages have. */
	shared: string[];
}

/**
 * Pages about the same things, best first. Sharing a rare tag says more than sharing one that half of the
 * site has. Pages that are already linked are left out, as are drafts.
 */
export function relatedPages(page: SitePage, candidates: SitePage[], links: LinkIndex, now = new Date()): Related[] {
	const uses = new Map<string, number>();
	const termsOf = (item: SitePage): string[] => Object.entries(item.terms).flatMap(([taxonomy, terms]) => terms.map((term) => `${taxonomy}:${fold(term)}`));

	for (const item of candidates) for (const term of termsOf(item)) uses.set(term, (uses.get(term) ?? 0) + 1);

	const own = new Set(termsOf(page));
	const title = wordsOf(page.title);
	const text = wordsOf(withoutCode(page.body));
	const linked = new Set(links.linkedFrom(page));
	const neighbours = new Set([...linked].flatMap((target) => [...links.linkedFrom(target), ...links.linksTo(target).map((item) => item.page)]));
	const names = new Map(Object.values(page.terms).flat().map((term) => [fold(term), term]));

	return candidates
		.filter((item) => item !== page && item.file !== page.file && item.url && item.kind === "page" && item.status !== "draft" && item.status !== "expired" && !linked.has(item))
		.map((item) => {
			const shared = [...new Set(termsOf(item))].filter((term) => own.has(term));
			const words = [...wordsOf(item.title)];
			const byTerms = shared.reduce((sum, term) => sum + Math.log((candidates.length + 1) / (uses.get(term) ?? 1)), 0);
			const byTitle = words.filter((word) => title.has(word)).length * 2 + words.filter((word) => text.has(word)).length / Math.max(3, words.length) * 2;
			const years = Math.abs(now.getTime() - Date.parse(item.date ?? "")) / (365 * 86_400_000) || 0;

			// An older post counts a little less, so the newer of 2 equal ones comes first
			return { page: item, score: byTerms + byTitle + (neighbours.has(item) ? 1.5 : 0) - Math.min(years, 10) * 0.1, shared: shared.map((term) => names.get(term.slice(term.indexOf(":") + 1))!) };
		})
		.filter((item) => item.score > 2)
		.sort((a, b) => b.score - a.score)
		.slice(0, MAX_RELATED)
		.map(({ page: item, shared }) => ({ page: item, shared }));
}
