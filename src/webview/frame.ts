// Runs inside the site in the preview. Nothing in it may depend on the theme.
import { Block, keyOf } from "../blocks";
import type { FromFrame, ToFrame } from "../messages";

const BLOCKS = "p,h1,h2,h3,h4,h5,h6,li,pre,blockquote,dt,dd,figcaption,td,th";
const CONTAINERS = `${BLOCKS},ul,ol,div,table,figure,section,dl`;
const SCHEME = /\(\s*prefers-color-scheme\s*:\s*(light|dark)\s*\)/gi;

const send = (message: FromFrame): void => parent.postMessage(message, "*");

/** Text of an element without that of the blocks inside it. */
function ownText(element: Element): string {
	let text = "";

	for (const node of element.childNodes) {
		if (node.nodeType === Node.TEXT_NODE) {
			text += node.textContent ?? "";
		} else if (node instanceof Element && !node.matches(CONTAINERS)) {
			text += ownText(node);
		}
	}

	return text;
}

function pageBlocks(): (Block & { element: Element })[] {
	const seen = new Map<string, number>();

	return [...document.querySelectorAll(BLOCKS)].flatMap((element) => {
		const key = keyOf(ownText(element));
		const isHeading = /^H\d$/.test(element.tagName);
		const same = `${isHeading}${key}`;
		const nth = seen.get(same) ?? 0;

		if (!key) return [];

		seen.set(same, nth + 1);

		return [{ key, isHeading, nth, element }];
	});
}

/** Height of a header that stays at the top while the page scrolls under it. */
function headerHeight(): number {
	for (let element = document.elementFromPoint(innerWidth / 2, 1); element; element = element.parentElement) {
		const { bottom, height } = element.getBoundingClientRect();

		if (/^(?:fixed|sticky)$/.test(getComputedStyle(element).position)) return height < innerHeight / 2 ? bottom : 0;
	}

	return 0;
}

function scrollToBlock(wanted: Block[]): void {
	if (wanted.length === 0) {
		scrollTo({ top: 0, behavior: "instant" });

		return;
	}

	const blocks = pageBlocks();

	for (const block of wanted) {
		const same = blocks.filter((item) => item.key === block.key && item.isHeading === block.isHeading);
		const found = same[Math.min(block.nth, same.length - 1)];

		if (found) {
			const top = found.element.getBoundingClientRect().top + scrollY - 16;

			// Some headers only stick once the page has scrolled
			scrollTo({ top, behavior: "instant" });
			scrollTo({ top: top - headerHeight(), behavior: "instant" });

			return;
		}
	}
}

// --- Light and dark ---

const original = new Map<MediaList, string>();

function mediaLists(): MediaList[] {
	const found: MediaList[] = [];
	const read = (rules: CSSRuleList): void => {
		for (const rule of rules) {
			if (rule instanceof CSSMediaRule) found.push(rule.media);

			if (rule instanceof CSSImportRule) {
				found.push(rule.media);

				if (rule.styleSheet) readSheet(rule.styleSheet);
			} else if ("cssRules" in rule) {
				read(rule.cssRules as CSSRuleList);
			}
		}
	};
	const readSheet = (sheet: CSSStyleSheet): void => {
		found.push(sheet.media);

		try {
			read(sheet.cssRules);
		} catch {
			// The styles of other sites can't be read
		}
	};

	for (const sheet of document.styleSheets) readSheet(sheet);

	return found.filter((media) => original.has(media) || media.mediaText.search(SCHEME) >= 0);
}

function hasThemes(): boolean {
	const scheme = getComputedStyle(document.documentElement).colorScheme;

	return mediaLists().length > 0 || (scheme.includes("light") && scheme.includes("dark"));
}

function setTheme(theme: string): void {
	for (const media of mediaLists()) {
		const text = original.get(media) ?? media.mediaText;

		original.set(media, text);
		media.mediaText = theme ? text.replace(SCHEME, (_, name: string) => name.toLowerCase() === theme ? "(min-width: 0px)" : "(max-width: 0px)") : text;
	}

	document.documentElement.style.colorScheme = theme;
}

// --- Messages ---

// Links to other pages open in the browser, as the preview is only about the page being edited
addEventListener("click", (event) => {
	const link = (event.target as Element | null)?.closest?.("a[href]");

	if (!(link instanceof HTMLAnchorElement) || event.defaultPrevented) return;

	const url = new URL(link.href, location.href);

	if (link.getAttribute("href")?.startsWith("#") || (url.hash && url.origin === location.origin && url.pathname === location.pathname)) return;

	event.preventDefault();
	send({ hugoManager: "link", url: url.href });
});

addEventListener("dblclick", (event) => {
	const blocks = pageBlocks();
	const target = event.target as Element | null;
	const inside = blocks.findLastIndex(({ element }) => element.contains(target));
	const before = blocks.findLastIndex(({ element }) => target && (element.compareDocumentPosition(target) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0);
	const at = inside < 0 ? before : inside;

	// Those before it are for text that isn't written in the page itself
	send({ hugoManager: "source", blocks: blocks.slice(Math.max(0, at - 4), at + 1).reverse().map(({ key, isHeading, nth }) => ({ key, isHeading, nth })) });
});

addEventListener("message", ({ data, source }: MessageEvent<ToFrame>) => {
	if (source !== parent) return;

	if (data.hugoManager === "scroll") scrollToBlock(data.blocks);

	if (data.hugoManager === "theme") setTheme(data.theme);
});

const ready = (): void => send({ hugoManager: "ready", hasThemes: hasThemes() });

if (document.readyState === "complete") {
	ready();
} else {
	addEventListener("load", ready);
}
