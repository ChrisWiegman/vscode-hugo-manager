import * as fs from "fs";
import * as path from "path";
import { parse } from "yaml";
import { isZone } from "./conventions";
import { addDays, dateIn, dayIn, weekday } from "./dates";

/** A time a workflow runs by itself. */
export interface Schedule {
	cron: string;
	/** GitHub uses UTC unless the workflow says otherwise. */
	zone: string;
}

/** A workflow that builds the site and puts it online. */
export interface Build {
	/** Name of the workflow file. */
	file: string;
	schedules: Schedule[];
	/** Which pushes start it, or undefined when none do. */
	push?: { branches?: string[]; ignoredBranches?: string[]; paths?: string[]; ignoredPaths?: string[] };
}

function cronField(field: string, min: number, max: number): Set<number> {
	const names = ["sun", "mon", "tue", "wed", "thu", "fri", "sat"];
	const months = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
	const read = (text: string): number => {
		const lower = text.toLowerCase();

		if (names.includes(lower)) return names.indexOf(lower);

		return months.includes(lower) ? months.indexOf(lower) + 1 : Number(text);
	};
	const values = new Set<number>();

	for (const part of field.split(",")) {
		const [range, step] = part.split("/");
		const [from, to] = range === "*" ? [min, max] : range.split("-").map(read);
		const end = to ?? (step ? max : from);
		const increment = Math.max(1, Number(step ?? 1) || 1);

		if (Number.isNaN(from) || Number.isNaN(end)) continue;

		for (let i = from; i <= end; i += increment) values.add(i);
	}

	return values;
}

/** Scheduled workflows on GitHub have started more than 9 hours late. */
const MAX_DELAY_MS = 12 * 60 * 60_000;

export interface Wait {
	until?: Date;
	/** Whether the build should have started by now. */
	isLate: boolean;
}

/** The next time a schedule runs. */
export function nextRun({ cron, zone }: Schedule, after: Date): Date | undefined {
	const fields = cron.trim().split(/\s+/);

	if (fields.length !== 5) return undefined;

	const minutes = [...cronField(fields[0], 0, 59)].sort((a, b) => a - b);
	const hours = [...cronField(fields[1], 0, 23)].sort((a, b) => a - b);
	const days = cronField(fields[2], 1, 31);
	const months = cronField(fields[3], 1, 12);
	const weekdays = new Set([...cronField(fields[4], 0, 7)].map((day) => day % 7));
	const start = dayIn(after, zone);

	for (let i = 0; i < 400; i++) {
		const day = addDays(start, i);
		const inMonth = days.has(Number(day.slice(8, 10)));
		const inWeek = weekdays.has(weekday(day));
		// With both set, cron runs when either matches
		const matches = fields[2] !== "*" && fields[4] !== "*" ? inMonth || inWeek : inMonth && inWeek;

		if (!months.has(Number(day.slice(5, 7))) || !matches) continue;

		for (const hour of hours) {
			for (const minute of minutes) {
				const time = dateIn(day, `${String(hour).padStart(2, "0")}:${String(minute).padStart(2, "0")}`, zone);

				if (time >= after) return time;
			}
		}
	}

	return undefined;
}

export function nextBuild(builds: Build[], after: Date): Date | undefined {
	return builds
		.flatMap((build) => build.schedules)
		.map((schedule) => nextRun(schedule, after))
		.filter((date) => date !== undefined)
		.sort((a, b) => a.getTime() - b.getTime())[0];
}

const isMap = (value: unknown): value is Record<string, unknown> => Boolean(value) && typeof value === "object" && !Array.isArray(value);
const strings = (value: unknown): string[] | undefined => value === undefined || value === null ? undefined : [value].flat().map(String);

/** The text of a workflow along with the site's own actions it uses, without comments. */
function textOf(root: string, file: string, seen = new Set<string>()): string {
	if (seen.has(file) || !fs.existsSync(file)) return "";

	seen.add(file);

	const text = fs.readFileSync(file, "utf8").replace(/^\s*#.*$/gm, "");
	const actions = [...text.matchAll(/\buses:\s*["']?(\.\/[^\s"'#]+)/g)]
		.map((match) => path.join(root, match[1]))
		// A path to a file is a whole workflow, which is read by itself
		.filter((dir) => !/\.ya?ml$/.test(dir))
		.flatMap((dir) => ["action.yml", "action.yaml"].map((name) => path.join(dir, name)));

	return [text, ...actions.map((action) => textOf(root, action, seen))].join("\n");
}

/** Names are only for people, so what a workflow does is read from its commands and actions. */
const withoutNames = (text: string): string => text.replace(/^\s*(?:-\s+)?(?:name|description):.*$/gm, "");

/** The workflows that build or deploy the site. */
export function findBuilds(root: string): Build[] {
	const dir = path.join(root, ".github", "workflows");

	if (!fs.existsSync(dir)) return [];

	return fs.readdirSync(dir)
		.filter((file) => /\.ya?ml$/.test(file))
		.flatMap((file): Build[] => {
			const text = withoutNames(textOf(root, path.join(dir, file)));

			// Other scheduled jobs on the site, such as checking links, don't put anything online
			if (!/\bhugo\b(?!-)/i.test(text) || !/deploy|gh-pages|publish_dir|upload-pages|rsync|netlify|wrangler|s3 sync/i.test(text)) return [];

			try {
				const triggers = (parse(fs.readFileSync(path.join(dir, file), "utf8")) as { on?: unknown } | undefined)?.on;
				const on = isMap(triggers) ? triggers : Object.fromEntries((strings(triggers) ?? []).map((name) => [name, null]));
				const schedules = ([on.schedule ?? []].flat() as { cron?: unknown; timezone?: unknown }[])
					.filter((item) => typeof item?.cron === "string")
					.map((item) => ({ cron: item.cron as string, zone: isZone(item.timezone) ? item.timezone : "UTC" }));
				const push = isMap(on.push) ? on.push : {};
				const names = (...keys: string[]): boolean => keys.some((key) => key in push);
				// With only tags listed, sending a page to a branch doesn't start it
				const isForTags = names("tags", "tags-ignore") && !names("branches", "branches-ignore");

				return [{
					file,
					schedules,
					push: "push" in on && !isForTags
						? { branches: strings(push.branches), ignoredBranches: strings(push["branches-ignore"]), paths: strings(push.paths), ignoredPaths: strings(push["paths-ignore"]) }
						: undefined,
				}];
			} catch {
				// GitHub can't run it either
				return [];
			}
		});
}

/** Whether a path matches the last pattern that applies, as "!" takes earlier matches back. */
function matches(patterns: string[], name: string): boolean {
	return patterns.reduce((result, pattern) => {
		const isNegative = pattern.startsWith("!");
		const source = pattern.replace(/^!/, "")
			.replace(/[.+^${}()|[\]\\]/g, "\\$&")
			.replace(/\*\*\/|\*\*|\*|\?/g, (part) => ({ "**/": "(?:.*/)?", "**": ".*", "*": "[^/]*" })[part] ?? "[^/]");

		return new RegExp(`^${source}$`).test(name) ? !isNegative : result;
	}, false);
}

/** Whether pushing these files starts a build, or undefined when no workflow of the site is known. */
export function startsBuild(builds: Build[], branch: string, files: string[]): boolean | undefined {
	if (builds.length === 0) return undefined;

	return builds.some(({ push }) => push !== undefined
		&& (!push.branches || matches(push.branches, branch))
		&& (!push.ignoredBranches || !matches(push.ignoredBranches, branch))
		&& (!push.paths || files.some((file) => matches(push.paths!, file)))
		&& (!push.ignoredPaths || files.some((file) => !matches(push.ignoredPaths!, file))));
}

/**
 * Whether a page whose date has passed can still be waiting for a build. The site last changed when
 * something was sent, or at a scheduled build after that. GitHub starts those whenever it has room.
 */
export function waitsForBuild(builds: Build[], publishDate: Date, lastSent: Date | undefined, now: Date): Wait | undefined {
	if (!lastSent || publishDate > now || publishDate <= lastSent) return undefined;

	const until = nextBuild(builds, publishDate);

	if (!until || until > now) return { until, isLate: false };

	return now.getTime() - until.getTime() < MAX_DELAY_MS ? { until, isLate: true } : undefined;
}
