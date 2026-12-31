import { spawn } from "child_process";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { hugoEnv } from "./site";

/** A link to another site that didn't work. Lines count from 0. */
export interface OutsideLink {
	file: string;
	line: number;
	url: string;
	reason: string;
}

interface Found {
	url: string;
	status?: { text?: string; details?: string; code?: number };
	span?: { line?: number };
}

export class LycheeError extends Error {
	constructor(message: string, readonly missing: boolean) {
		super(message);
	}
}

const MAX_ERROR_CHARS = 2000;

/** Reads a report of Lychee, without links inside the site, as those are checked before publishing. */
export function readReport(json: string, root: string, baseUrl: string): OutsideLink[] {
	const report = JSON.parse(json) as Record<string, Record<string, Found[]> | undefined>;
	const site = baseUrl.replace(/\/+$/, "").toLowerCase();
	const isInternal = (url: string): boolean => {
		const lower = url.toLowerCase();

		return site !== "" && (lower === site || lower.startsWith(`${site}/`) || lower.startsWith(`${site}?`) || lower.startsWith(`${site}#`));
	};

	return [report.error_map, report.timeout_map]
		.flatMap((files) => Object.entries(files ?? {}))
		.flatMap(([file, links]) => links
			.filter(({ url }) => /^https?:/i.test(url) && !isInternal(url))
			.map(({ url, status, span }) => ({
				file: path.resolve(root, file),
				line: Math.max(0, (span?.line ?? 1) - 1),
				url,
				reason: status?.code ? `the site answered with ${status.code}` : status?.details ?? status?.text ?? "no answer",
			})))
		.sort((a, b) => a.file.localeCompare(b.file) || a.line - b.line);
}

/**
 * Checks every link to another site with Lychee, which reads the site's own lychee.toml. Options here replace
 * those in that file, so only what's needed to read the result is set. Returns undefined when it was stopped.
 */
export async function checkOutsideLinks(root: string, contentDir: string, baseUrl: string, signal: AbortSignal): Promise<OutsideLink[] | undefined> {
	const folder = await fs.promises.mkdtemp(path.join(os.tmpdir(), "hugo-manager-links-"));
	const report = path.join(folder, "report.json");

	try {
		const { code, errors } = await runLychee(["--format", "json", "--output", report, "--no-progress", "--scheme", "http", "--scheme", "https", "--", contentDir], root, signal);

		if (signal.aborted) return undefined;

		// It ends with 2 when links are broken, and writes no report when something else is wrong
		if ((code !== 0 && code !== 2) || !fs.existsSync(report)) throw new LycheeError(errors.trim() || `Lychee stopped with code ${code}.`, false);

		return readReport(await fs.promises.readFile(report, "utf8"), root, baseUrl);
	} finally {
		await fs.promises.rm(folder, { recursive: true, force: true });
	}
}

function runLychee(args: string[], root: string, signal: AbortSignal): Promise<{ code: number | null; errors: string }> {
	return new Promise((resolve, reject) => {
		const child = spawn("lychee", args, { cwd: root, env: hugoEnv(root), stdio: ["ignore", "ignore", "pipe"] });
		const stop = (): void => void child.kill();
		let errors = "";

		signal.addEventListener("abort", stop, { once: true });

		if (signal.aborted) stop();

		child.stderr.setEncoding("utf8").on("data", (text: string) => {
			errors = (errors + text).slice(-MAX_ERROR_CHARS);
		});
		child.on("error", (err: NodeJS.ErrnoException) => {
			signal.removeEventListener("abort", stop);
			reject(new LycheeError(err.message, err.code === "ENOENT"));
		});
		child.on("close", (code) => {
			signal.removeEventListener("abort", stop);
			resolve({ code, errors });
		});
	});
}
