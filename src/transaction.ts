/** What publishing needs from VS Code. */
export interface PublishHost {
	exists(source: string): Promise<boolean>;
	read(): string;
	save(): Promise<void>;
	/** Changes the text of the open page. */
	apply(text: string): Promise<void>;
	/** Moves the page, after which the other functions work on it in its new place. */
	move(from: string, to: string): Promise<void>;
}

export interface Step {
	run(): Promise<void>;
	undo(): Promise<void>;
}

export class PublishError extends Error {}

/**
 * Changes, saves and moves a page. When anything fails, the page goes back to how it was, including
 * the text that was typed but not saved yet.
 */
export async function changePage(host: PublishHost, from: string, to: string, change: (text: string) => string, extra: Step[] = []): Promise<void> {
	if (from !== to && await host.exists(to)) throw new PublishError(`There is already a file at ${to}.`);

	const undo: (() => Promise<void>)[] = [];

	try {
		await host.save();

		// Saving can change the text, such as by trimming spaces
		const original = host.read();
		const updated = change(original);

		if (updated !== original) {
			undo.push(async () => {
				await host.apply(original);
				await host.save();
			});
			await host.apply(updated);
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
