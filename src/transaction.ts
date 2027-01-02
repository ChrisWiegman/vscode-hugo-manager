import { smallestChange } from "./frontMatter";

/** The text of a page right before and after a change. */
export interface Applied {
	before: string;
	after: string;
}

/** What publishing needs from VS Code. */
export interface PublishHost {
	exists(source: string): Promise<boolean>;
	save(): Promise<void>;
	/** Changes the text of the open page as it is then. Returns undefined when there was nothing to change. */
	apply(change: (text: string) => string): Promise<Applied | undefined>;
	/** Moves the page, after which the other functions work on it in its new place. */
	move(from: string, to: string): Promise<void>;
}

export interface Step {
	run(): Promise<void>;
	undo(): Promise<void>;
}

/** Where pages were before they moved, by where they are now. */
export type Moves = Record<string, string[]>;

/** Adds files that got another place. Hearing about the same move twice changes nothing. */
export function followMoves(moves: Moves, renames: [from: string, to: string][]): Moves {
	const result = { ...moves };

	for (const [from, to] of renames) {
		if (from === to || (!result[from] && result[to]?.includes(from))) continue;

		const places = [...result[from] ?? [], from].filter((place) => place !== to);

		delete result[from];
		result[to] = [...new Set(places)];
	}

	return result;
}

export class PublishError extends Error {}

/** Takes a change back out of a text and keeps what was typed since. */
export function takeBack(text: string, { before, after }: Applied): string {
	const typed = smallestChange(after, text);
	const back = smallestChange(after, before);

	if (!typed) return before;

	if (!back) return text;

	// Nobody's words may be lost when it isn't clear which of both should win
	if (typed.end > back.start && typed.start < back.end) throw new PublishError("The same part of the text was edited in the meantime.");

	const start = back.start + (typed.end <= back.start ? typed.text.length - (typed.end - typed.start) : 0);

	return text.slice(0, start) + back.text + text.slice(start + back.end - back.start);
}

/**
 * Changes, saves and moves a page. When anything fails, the page goes back to how it was, including
 * the text that was typed but not saved yet. Anything typed while this runs stays.
 */
export async function changePage(host: PublishHost, from: string, to: string, change: (text: string) => string, extra: Step[] = []): Promise<void> {
	if (from !== to && await host.exists(to)) throw new PublishError(`There is already a file at ${to}.`);

	const undo: (() => Promise<void>)[] = [];

	try {
		await host.save();

		// Saving can change the text, such as by trimming spaces
		const applied = await host.apply(change);

		if (applied) {
			undo.push(async () => {
				await host.apply((text) => takeBack(text, applied));
				await host.save();
			});
			await host.save();
		}

		if (from !== to) {
			await host.move(from, to);
			undo.push(() => host.move(to, from));
		}

		for (const step of extra) {
			undo.push(() => step.undo());
			await step.run();
		}
	} catch (err) {
		const problems: string[] = [];

		for (const step of undo.reverse()) {
			try {
				await step();
			} catch (failure) {
				problems.push(failure instanceof Error ? failure.message : String(failure));
			}
		}

		const reason = err instanceof Error ? err.message : String(err);

		throw new PublishError(problems.length > 0 ? `${reason} Not everything could be put back: ${problems.join(" ")}` : reason);
	}
}
