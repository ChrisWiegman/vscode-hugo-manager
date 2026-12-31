// Finds the same paragraph in the text and in the page made from it, without needing anything from the theme.
// Used by the extension and by the script in the preview.

const KEY_LENGTH = 40;
/** Addresses and titles can hold brackets of their own. */
const LINK_TARGET = /\]\((?:[^()"]|\([^()]*\)|"[^"]*")*\)|\]\[[^\]]*\]/g;
const IMAGE = /!\[[^\]]*\]\((?:[^()"]|\([^()]*\)|"[^"]*")*\)/g;

export interface Block {
	/** Start of the text, with only its letters and digits. */
	key: string;
	isHeading: boolean;
	/** How many blocks before this one start the same way. */
	nth: number;
}

export interface SourceBlock extends Block {
	/** Line in the text it was found in, counted from 0. */
	line: number;
}

/** Hugo changes quotes, dashes and spaces, so only letters and digits are compared. */
export function keyOf(text: string, length = KEY_LENGTH): string {
	return text.normalize("NFKD").replace(/[^\p{L}\p{N}]+/gu, "").toLowerCase().slice(0, length);
}

/** Text of 1 line without what Markdown and Hugo take away. */
function plain(line: string): string {
	return line
		.replace(/\{\{[<%].*?[>%]\}\}/g, "")
		.replace(IMAGE, "")
		.replace(LINK_TARGET, "]")
		.replace(/\[\^[^\]]+\]/g, "")
		.replace(/<\/?[a-z][^<>]*>/gi, "")
		.replace(/&#?\w+;/g, "");
}

export function blocksOf(body: string, length = KEY_LENGTH): SourceBlock[] {
	const blocks: SourceBlock[] = [];
	const seen = new Map<string, number>();
	let open: { line: number; text: string; isHeading: boolean } | undefined;
	let fence: string | undefined;

	const close = (): void => {
		const key = open && keyOf(open.text, length);

		if (open && key) {
			const same = `${open.isHeading}${key}`;
			const nth = seen.get(same) ?? 0;

			seen.set(same, nth + 1);
			blocks.push({ key, isHeading: open.isHeading, nth, line: open.line });
		}

		open = undefined;
	};
	const add = (line: number, text: string, isHeading = false): void => {
		open ??= { line, text: "", isHeading };

		// Only the start is needed
		if (open.text.length < length * 10) open.text += `${text} `;
	};

	for (const [i, line] of body.split(/\r?\n/).entries()) {
		if (fence) {
			if (new RegExp(`^[ \\t>]*${fence[0]}{${fence.length},}\\s*$`).test(line)) {
				fence = undefined;
				close();
			} else {
				add(i, line);
			}

			continue;
		}

		const start = /^[ \t>]*(`{3,}(?!.*`)|~{3,})/.exec(line);

		if (start) {
			close();
			fence = start[1];
		} else if (/^[ \t>]*$/.test(line) || /^ {0,3}\[[^\]]+\]:/.test(line) || /^\s*\|/.test(line)) {
			// Table rows and definitions of links don't look like this on the page
			close();
		} else if (/^ {0,3}#{1,6}\s/.test(line)) {
			close();
			add(i, plain(line.replace(/\s*\{#[^}]*\}\s*$/, "")), true);
			close();
		} else {
			const item = /^[ \t>]*(?:[-*+]|\d+[.)])\s+(?:\[[ xX]\]\s+)?/.exec(line);

			if (item) close();

			add(i, plain(item ? line.slice(item[0].length) : line));
		}
	}

	close();

	return blocks;
}

/** The block at the top of the editor and a few before it, as not every block can be found on the page. */
export function blocksAt(body: string, line: number): Block[] {
	const blocks = blocksOf(body);
	const next = blocks.findIndex((block) => block.line > line);

	return blocks.slice(0, next < 0 ? undefined : next).slice(-5).reverse().map(({ key, isHeading, nth }) => ({ key, isHeading, nth }));
}

/** Line of the first of these blocks that the text has. */
export function lineOf(body: string, wanted: Block[]): number | undefined {
	const blocks = blocksOf(body);

	for (const block of wanted) {
		const same = blocks.filter((item) => item.key === block.key && item.isHeading === block.isHeading);
		// Something in the header or footer of the page can start the same way
		const found = same[Math.min(block.nth, same.length - 1)];

		if (found) return found.line;
	}

	return undefined;
}
