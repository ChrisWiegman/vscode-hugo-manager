import { blocksOf, keyOf } from "./blocks";

/** Hugo or the theme can turn these into something else, so they can't be looked for. */
const CHANGES = /\{\{|\[\^|<[a-z/!]|:[a-z0-9_+-]+:|&#?\w+;|\]\s*:/i;

function letters(html: string): string {
	const text = html
		.replace(/<!--[\s\S]*?-->|<(script|style|svg|head)\b[\s\S]*?<\/\1>/gi, "")
		.replace(/<(?:"[^"]*"|'[^']*'|[^>"'])*>/g, "")
		.replace(/&#(\d+);/g, (whole, code: string) => Number(code) <= 0x10ffff ? String.fromCodePoint(Number(code)) : whole)
		.replace(/&#x([\da-f]+);/gi, (whole, code: string) => parseInt(code, 16) <= 0x10ffff ? String.fromCodePoint(parseInt(code, 16)) : whole)
		.replace(/&\w+;/g, "");

	return keyOf(text, Infinity);
}

/** The first text that a built page doesn't have, or undefined when it has everything that can be compared. */
export function missingText(html: string, title: string, body: string): string | undefined {
	const page = letters(html);
	const lines = body.split(/\r?\n/);
	const blocks = blocksOf(body, Infinity);

	if (!page.includes(keyOf(title, Infinity))) return title;

	for (const [i, block] of blocks.entries()) {
		const source = lines.slice(block.line, blocks[i + 1]?.line).join("\n");

		if (!CHANGES.test(source) && !page.includes(block.key)) return lines[block.line].trim();
	}

	return undefined;
}

/** What is known about 1 part of putting a page online. */
export interface LiveRow {
	label: string;
	text: string;
	state: "ok" | "busy" | "failed" | "unknown";
	url?: string;
}

export interface LiveQuestion {
	permalink: string;
	title: string;
	/** The text as it was sent. */
	body: string;
	/** Moment from which a build can include the page. */
	publishDate?: Date;
	/** Set for a site on GitHub with workflows that build it. */
	github?: {
		repo: string;
		branch: string;
		workflows: string[];
		token?: string;
		/** Whether a revision has the page as it was sent. */
		includes: (revision: string) => Promise<boolean>;
	};
}

interface Run {
	id: number;
	status: string;
	conclusion: string | null;
	html_url: string;
	head_sha: string;
	created_at: string;
}

type Fetch = (url: string, init: { headers: Record<string, string>; cache: "no-store"; signal: AbortSignal }) => Promise<Pick<Response, "ok" | "status" | "text" | "json">>;

interface Job {
	id: number;
	name: string;
	conclusion: string | null;
}

interface Annotation {
	annotation_level: string;
	title: string | null;
	message: string;
}

const TIMEOUT_MS = 15_000;
const MAX_WARNINGS = 5;

/** A page answers with its old text until the new one is there, so what it says is what counts. */
async function pageRow(question: LiveQuestion, fetch: Fetch): Promise<LiveRow> {
	const row = { label: "Page", url: question.permalink };

	try {
		const answer = await fetch(question.permalink, { headers: {}, cache: "no-store", signal: AbortSignal.timeout(TIMEOUT_MS) });

		if (answer.status === 404 || answer.status === 410) return { ...row, state: "busy", text: "Not on the site yet" };

		if (!answer.ok) return { ...row, state: "unknown", text: `Unknown, as the site answered with ${answer.status}` };

		const missing = missingText(await answer.text(), question.title, question.body);

		return missing === undefined
			? { ...row, state: "ok", text: "Live, with the text you sent" }
			: { ...row, state: "busy", text: `Live, but without “${missing.length > 60 ? `${missing.slice(0, 60)}…` : missing}”` };
	} catch {
		return { ...row, state: "unknown", text: "Unknown, as the site can't be reached" };
	}
}

async function buildRows({ github, publishDate }: LiveQuestion, fetch: Fetch): Promise<LiveRow[]> {
	if (!github || github.workflows.length === 0) return [];

	const read = async (path: string): Promise<unknown> => {
		const answer = await fetch(`https://api.github.com/repos/${github.repo}/${path}`, {
			headers: { accept: "application/vnd.github+json", ...github.token ? { authorization: `Bearer ${github.token}` } : {} },
			cache: "no-store",
			signal: AbortSignal.timeout(TIMEOUT_MS),
		});

		if (!answer.ok) throw new Error(String(answer.status));

		return answer.json();
	};

	try {
		const lists = await Promise.all(github.workflows.map((file) => read(`actions/workflows/${encodeURIComponent(file)}/runs?branch=${encodeURIComponent(github.branch)}&per_page=10`)));
		const runs = lists.flatMap((list) => (list as { workflow_runs: Run[] }).workflow_runs).sort((a, b) => b.created_at.localeCompare(a.created_at));
		let run: Run | undefined;

		for (const item of runs) {
			// A build before the date of the page left it out
			if ((!publishDate || new Date(item.created_at) >= publishDate) && await github.includes(item.head_sha)) {
				run = item;
				break;
			}
		}

		if (!run) return [{ label: "Build", state: "busy", text: "Not started yet" }];

		const row = { label: "Build", url: run.html_url };

		if (run.status === "in_progress") return [{ ...row, state: "busy", text: "Running" }];

		if (run.status !== "completed") return [{ ...row, state: "busy", text: "Waiting to start" }];

		const { jobs } = await read(`actions/runs/${run.id}/jobs`) as { jobs: Job[] };
		const warnings = await namedWarnings(jobs, run.html_url, read);

		if (run.conclusion === "success") return [{ ...row, state: "ok", text: "Finished" }, ...warnings];

		const failed = jobs.filter((job) => job.conclusion === "failure" || job.conclusion === "timed_out").map((job) => job.name);

		// The site can be online while a job after that, such as telling search engines, failed
		return [{ ...row, state: "failed", text: failed.length > 0 ? `Failed: ${failed.join(", ")}` : run.conclusion === "cancelled" ? "Canceled" : "Failed" }, ...warnings];
	} catch {
		return [{ label: "Build", state: "unknown", text: "Unknown, as GitHub didn't answer or needs you to sign in", url: `https://github.com/${github.repo}/actions` }];
	}
}

/**
 * What a workflow says went wrong without stopping, such as telling a search engine. Only warnings it gave
 * a title are meant for people, as GitHub adds others about the workflow itself.
 */
async function namedWarnings(jobs: Job[], url: string, read: (path: string) => Promise<unknown>): Promise<LiveRow[]> {
	const lists = await Promise.all(jobs
		.filter((job) => job.conclusion !== "skipped")
		// Not being able to read these says nothing about the build
		.map((job) => read(`check-runs/${job.id}/annotations`).catch(() => []) as Promise<Annotation[]>));
	const found = new Map(lists.flat().filter((item) => item.annotation_level === "warning" && item.title).map((item) => [item.title!, item.message]));

	return [...found].slice(0, MAX_WARNINGS).map(([label, text]) => ({ label, text, state: "failed", url }));
}

/** Looks at the public page and the build apart from each other, as either can fail alone. */
export async function checkLive(question: LiveQuestion, fetch: Fetch = globalThis.fetch): Promise<LiveRow[]> {
	const [page, build] = await Promise.all([pageRow(question, fetch), buildRows(question, fetch)]);

	return [page, ...build];
}
