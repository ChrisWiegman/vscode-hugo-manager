/** What other sites read from a page when someone shares a link to it. */
export interface SharedPage {
	title: string;
	description: string;
	/** Full address of the image, or empty when there is none. */
	image: string;
	alt: string;
	hasOpenGraph: boolean;
	/** Whether the page is also published as a Standard.site document. */
	isDocument: boolean;
}

/** An image as it was found, or undefined when it's on another site and wasn't looked at. */
export interface SharedImage {
	found: boolean;
	size: number;
	type: string;
}

/** Bluesky doesn't store larger images. */
const MAX_DOCUMENT_COVER = 1_000_000;
const ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: "\"", apos: "'", nbsp: " " };

function decode(text: string): string {
	return text.replace(/&(?:#(\d+)|#x([\da-f]+)|(\w+));/gi, (whole, decimal?: string, hex?: string, name?: string) => {
		if (name) return ENTITIES[name.toLowerCase()] ?? whole;

		const code = decimal ? parseInt(decimal, 10) : parseInt(hex!, 16);

		return code <= 0x10ffff ? String.fromCodePoint(code) : whole;
	}).replace(/\s+/g, " ").trim();
}

function attributes(tag: string): Record<string, string> {
	return Object.fromEntries([...tag.matchAll(/([\w:-]+)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+))/g)]
		.map(([, name, double, single, bare]) => [name.toLowerCase(), decode(double ?? single ?? bare)]));
}

/** Reads the tags of a built page. The first of each kind counts, as it does for the sites that read them. */
export function readShared(html: string, url: string): SharedPage {
	const head = html.replace(/<!--[\s\S]*?-->|<(script|style|svg)\b[\s\S]*?<\/\1>/gi, "");
	const metas = new Map<string, string>();
	let isDocument = false;

	for (const [tag] of head.matchAll(/<(?:meta|link)\b(?:"[^"]*"|'[^']*'|[^>"'])*>/gi)) {
		const { property, name, content, rel } = attributes(tag);
		const key = (property ?? name)?.toLowerCase();

		if (key && content && !metas.has(key)) metas.set(key, content);

		if (rel === "site.standard.document") isDocument = true;
	}

	const first = (...names: string[]): string => names.map((name) => metas.get(name)).find(Boolean) ?? "";
	const image = first("og:image", "og:image:url", "og:image:secure_url", "twitter:image");

	return {
		title: first("og:title", "twitter:title") || decode(/<title[^>]*>([\s\S]*?)<\/title>/i.exec(head)?.[1] ?? ""),
		description: first("og:description", "twitter:description", "description"),
		image: image && URL.canParse(image, url) ? new URL(image, url).href : "",
		alt: first("og:image:alt", "twitter:image:alt"),
		hasOpenGraph: [...metas.keys()].some((name) => name.startsWith("og:")),
		isDocument,
	};
}

/** What someone would want to know before sharing the page. */
export function shareNotes(page: SharedPage, image: SharedImage | undefined, own: { description: string }): string[] {
	const size = image && `${(image.size / 1_000_000).toFixed(1)} MB`;

	return [
		page.hasOpenGraph ? "" : "Your theme doesn't add Open Graph tags to this page, so most sites only show its title and address.",
		page.description ? "" : "There is no description.",
		page.description && !own.description ? "The description field is empty, so your theme chose this text." : "",
		page.hasOpenGraph && !page.image ? "There is no image." : "",
		image && !image.found ? "The image can't be found, so the card will be without one." : "",
		image?.found && image.type.startsWith("image/svg") ? "Most sites can't show an SVG image." : "",
		page.isDocument && image?.found && image.size > MAX_DOCUMENT_COVER ? `The image is ${size}. Standard.site covers are limited to 1 MB, so it could be left out there, unless your site makes a smaller one.` : "",
	].filter(Boolean);
}
