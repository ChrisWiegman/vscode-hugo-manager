import * as fs from "fs";
import * as path from "path";

/** What a site says about itself in .hugo-tools.json, which the hugo-tools commands also follow. */
export interface Conventions {
	timeZone?: string;
	/** Section the rules for posts are meant for. */
	postsDir: string;
	/** Whether short drafts may be published as notes, which don't need a category or tag. */
	hasNotes: boolean;
	/** Something in the file that can't be used. */
	problem?: string;
}

export const CONVENTIONS_FILE = ".hugo-tools.json";

export function isZone(value: unknown): value is string {
	if (typeof value !== "string" || value === "") return false;

	try {
		new Intl.DateTimeFormat("en-US", { timeZone: value });

		return true;
	} catch {
		return false;
	}
}

/** Reads the file, or returns undefined for a site that doesn't have one. */
export function readConventions(root: string): Conventions | undefined {
	const defaults: Conventions = { postsDir: "content/posts", hasNotes: true };
	let data: unknown;

	try {
		data = JSON.parse(fs.readFileSync(path.join(root, CONVENTIONS_FILE), "utf8"));
	} catch (err) {
		if ((err as NodeJS.ErrnoException).code === "ENOENT") return undefined;

		return { ...defaults, problem: `${CONVENTIONS_FILE} can't be read: ${(err as Error).message}` };
	}

	if (!data || typeof data !== "object") return { ...defaults, problem: `${CONVENTIONS_FILE} doesn't hold any settings.` };

	const { timezone, postsDir, notesDir } = data as Record<string, unknown>;

	return {
		timeZone: isZone(timezone) ? timezone : undefined,
		postsDir: typeof postsDir === "string" ? path.posix.normalize(postsDir).replace(/\/$/, "") : defaults.postsDir,
		hasNotes: notesDir !== "",
		problem: timezone !== undefined && !isZone(timezone) ? `${CONVENTIONS_FILE} has a time zone that doesn't exist: ${String(timezone)}` : undefined,
	};
}

/** The first time zone that exists: from the settings, then the site, then this computer. */
export function pickZone(local: string, ...choices: unknown[]): string {
	return choices.find(isZone) ?? local;
}
