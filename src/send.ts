import { execFile } from "child_process";
import * as fs from "fs";
import * as path from "path";
import { toPosix } from "./site";

const TIMEOUT_MS = 180_000;

export class SendError extends Error {
	/** Whether the person needs VS Code's own Git tools to go on. */
	constructor(message: string, readonly conflict = false) {
		super(message);
	}
}

export interface Remote {
	/** Folder of the repository, which can be above the site. */
	top: string;
	remote: string;
	branch: string;
	/** Such as origin/main. */
	upstream: string;
	/** Name of the service it's on, when it's a known one. */
	host?: string;
	/** Owner and name on GitHub. */
	repo?: string;
}

const HOSTS = { "github.com": "GitHub", "gitlab.com": "GitLab", "bitbucket.org": "Bitbucket", "codeberg.org": "Codeberg" };

export function git(cwd: string, args: string[], input?: string): Promise<string> {
	return new Promise((resolve, reject) => {
		const env = { ...process.env, GIT_TERMINAL_PROMPT: "0", GIT_EDITOR: "true", GIT_OPTIONAL_LOCKS: "0", LC_ALL: "C" };

		const child = execFile("git", args, { cwd, env, timeout: TIMEOUT_MS, maxBuffer: 32 * 1024 * 1024 }, (err, stdout, stderr) => {
			if (err) {
				reject(new SendError((stderr || stdout || err.message).trim()));
			} else {
				resolve(stdout);
			}
		});

		if (input !== undefined) {
			// Git can stop before reading everything, which its exit code already reports
			child.stdin?.on("error", () => undefined);
			child.stdin?.end(input);
		}
	});
}

/** Finds where the site is sent, or undefined without Git, a branch or a remote to send to. */
export async function findRemote(root: string): Promise<Remote | undefined> {
	try {
		const top = (await git(root, ["rev-parse", "--show-toplevel"])).trim();
		const branch = (await git(root, ["symbolic-ref", "--short", "HEAD"])).trim();
		const remote = (await git(root, ["config", `branch.${branch}.remote`])).trim();
		const upstream = (await git(root, ["rev-parse", "--abbrev-ref", `${branch}@{upstream}`])).trim();

		if (!remote || remote === ".") return undefined;

		const url = await git(root, ["remote", "get-url", remote]).catch(() => "");
		const host = Object.entries(HOSTS).find(([name]) => new RegExp(`(?:^|[@/.])${name.replace(".", "\\.")}[:/]`, "i").test(url))?.[1];

		const repo = host === "GitHub" ? /[:/]([^/:]+\/[^/]+?)(?:\.git)?\/?$/.exec(url.trim())?.[1] : undefined;

		// Git resolves links in the path, so compare against the real one
		return { top: fs.realpathSync(top), remote, branch, upstream, host, repo };
	} catch {
		return undefined;
	}
}

const split = (output: string): string[] => output.split("\0").filter(Boolean);

/** The folder of a file, or the closest one that is there, as the folder is gone too when it was moved as a whole. */
function folderOf(file: string): string {
	let dir = path.dirname(file);

	while (!fs.existsSync(dir) && dir !== path.dirname(dir)) dir = path.dirname(dir);

	return dir;
}

function relative(remote: Remote, file: string): string {
	const dir = folderOf(file);

	return toPosix(path.relative(remote.top, path.join(fs.realpathSync(dir), path.relative(dir, file))));
}

/** The first of these files that belongs to another repository than the site, as in a submodule. Git leaves those out without a word. */
export async function fileElsewhere(remote: Remote, files: string[]): Promise<string | undefined> {
	const dirs = [...new Set(files.map(folderOf))];
	const tops = await Promise.all(dirs.map(async (dir) => fs.realpathSync((await git(dir, ["rev-parse", "--show-toplevel"])).trim())));

	return files.find((file) => tops[dirs.indexOf(folderOf(file))] !== remote.top);
}

/** Git on a Mac writes accents as 1 character, where the disk can have them as 2. */
const plain = (name: string): string => name.normalize("NFC");

const literal = (names: string[]): string[] => names.map((name) => `:(literal)${name}`);

interface Change {
	/** Relative to the repository. */
	name: string;
	/** Whether it was never committed. */
	isNew: boolean;
}

/** Changed files that aren't committed. */
async function changes(remote: Remote, paths: string[] = []): Promise<Change[]> {
	const output = await git(remote.top, ["status", "--porcelain=v1", "-z", "--no-renames", "--untracked-files=all", "--ignore-submodules=all", "--", ...literal(paths)]);

	return split(output).map((line) => ({ name: line.slice(3), isNew: line.startsWith("??") || line.startsWith("A") }));
}

async function uncommitted(remote: Remote, paths: string[] = []): Promise<string[]> {
	return (await changes(remote, paths)).map((change) => change.name);
}

/** Which of these files have changes that aren't committed, and whether each was never committed at all. */
export async function changedFiles(remote: Remote, files: string[]): Promise<Map<string, Pick<Change, "isNew">>> {
	if (files.length === 0) return new Map();

	const names = new Map(files.map((file) => [plain(relative(remote, file)), file]));

	return new Map((await changes(remote, files.map((file) => relative(remote, file)))).filter(({ name }) => names.has(plain(name))).map(({ name, isNew }) => [names.get(plain(name))!, { isNew }]));
}

/** Everything Git has of these files and folders, also what isn't on disk anymore, as absolute paths in the folder of the site. */
export async function trackedFiles(remote: Remote, dir: string, files: string[]): Promise<string[]> {
	if (files.length === 0) return [];

	const names = files.map((file) => relative(remote, file));
	const [added, committed] = await Promise.all([
		git(remote.top, ["ls-files", "-z", "--", ...literal(names)]).then(split),
		git(remote.top, ["ls-tree", "-r", "-z", "--name-only", "HEAD", "--", ...names]).then(split),
	]);
	const folder = relative(remote, dir);

	return [...new Set([...added, ...committed])].map((file) => path.join(path.resolve(dir), path.posix.relative(folder, file)));
}

/** Which of these files Git is told to ignore. They don't have to exist yet. */
export async function ignoredFiles(remote: Remote, files: string[]): Promise<Set<string>> {
	if (files.length === 0) return new Set();

	const names = files.map((file) => relative(remote, file));
	// Git also fails when there are none
	const ignored = new Set(split(await git(remote.top, ["check-ignore", "-z", "--stdin"], names.map((name) => `${name}\0`).join("")).catch(() => "")).map(plain));

	return new Set(files.filter((_, i) => ignored.has(plain(names[i]))));
}

/** Whether a file is the same as the one that was sent under this name. */
export async function isSent(remote: Remote, file: string, sentAs: string): Promise<boolean> {
	const name = relative(remote, sentAs);

	try {
		const [now, sent] = await Promise.all([
			// Git can store a file in another form, such as with other line endings
			git(remote.top, ["hash-object", `--path=${name}`, "--", file]),
			git(remote.top, ["rev-parse", "--verify", "--quiet", `${remote.upstream}:${name}`]),
		]);

		return now === sent;
	} catch {
		return false;
	}
}

/** Files in the folder that only exist on this computer in their current form, as absolute paths. */
export async function unsentFiles(remote: Remote, dir: string): Promise<Set<string>> {
	const folder = relative(remote, dir);
	const scope = folder ? [folder] : [];
	const [changed, committed] = await Promise.all([
		uncommitted(remote, scope),
		git(remote.top, ["diff", "--name-only", "-z", "--no-renames", `${remote.upstream}...HEAD`, ...folder ? ["--", folder] : []]).then(split),
	]);
	const root = path.resolve(dir);

	return new Set([...changed, ...committed].map((file) => path.join(root, path.posix.relative(folder, file))));
}

/** Files in the folder that were sent in some form, as absolute paths. */
export async function onlineFiles(remote: Remote, dir: string): Promise<Set<string>> {
	const folder = relative(remote, dir);
	const names = split(await git(remote.top, ["ls-tree", "-r", "-z", "--name-only", "--full-tree", remote.upstream, ...folder ? ["--", `${folder}/`] : []]));
	const root = path.resolve(dir);

	return new Set(names.map((file) => path.join(root, path.posix.relative(folder, file))));
}

/** The text of a file as it was last sent, or undefined when it never was. */
export function sentText(remote: Remote, file: string): Promise<string | undefined> {
	return textAt(remote, file, remote.upstream);
}

/** The text of a file in the last commit, sent or not. */
export function committedText(remote: Remote, file: string): Promise<string | undefined> {
	return textAt(remote, file, "HEAD");
}

async function textAt(remote: Remote, file: string, revision: string): Promise<string | undefined> {
	try {
		return await git(remote.top, ["show", `${revision}:${relative(remote, file)}`]);
	} catch {
		return undefined;
	}
}

/** The commit that last changed a file, among those that were sent. */
export async function sentCommit(remote: Remote, file: string): Promise<string | undefined> {
	return (await git(remote.top, ["log", "-1", "--format=%H", remote.upstream, "--", `:(literal)${relative(remote, file)}`])).trim() || undefined;
}

/** Whether a revision has a commit. One this computer doesn't know yet has to be newer than what was sent. */
export async function hasCommit(remote: Remote, revision: string, commit: string): Promise<boolean> {
	if (!await git(remote.top, ["cat-file", "-e", `${revision}^{commit}`]).then(() => true, () => false)) return true;

	return git(remote.top, ["merge-base", "--is-ancestor", commit, revision]).then(() => true, () => false);
}

/** When the site was last changed, as far as this computer knows. */
export async function lastSent(remote: Remote): Promise<Date | undefined> {
	const text = (await git(remote.top, ["log", "-1", "--format=%cI", remote.upstream])).trim();

	return text ? new Date(text) : undefined;
}

/** Subjects of commits that are waiting and would go along. */
export async function waitingCommits(remote: Remote): Promise<string[]> {
	return (await git(remote.top, ["log", "--format=%s", `${remote.upstream}..HEAD`])).split("\n").filter(Boolean);
}

async function commit(remote: Remote, files: string[], message: string): Promise<void> {
	const paths = [...new Set(files.map((file) => relative(remote, file)))];
	// A move must never commit just the deletion because Git hid the new page.
	const ignored = split(await git(remote.top, ["ls-files", "--others", "--ignored", "--exclude-standard", "-z", "--", ...literal(paths)]));
	const hidden = ignored.find((name) => paths.some((wanted) => plain(wanted) === plain(name)));

	if (hidden) throw new SendError(`Git ignored ${hidden}. Check your ignore rules before sending.`);

	const ours = await uncommitted(remote, paths);

	if (ours.length === 0) return;

	const present = ours.filter((file) => fs.existsSync(path.join(remote.top, file)));

	const restore = await rememberStaged(remote, ours);

	try {
		if (present.length > 0) await git(remote.top, ["add", "--", ...literal(present)]);

		// A file that was added but never committed and is gone again isn't known to the commit
		const known = new Set(split(await git(remote.top, ["ls-files", "-z", "--", ...literal(ours)])));
		const tracked = new Set(split(await git(remote.top, ["ls-tree", "-r", "-z", "--name-only", "HEAD", "--", ...ours])));
		const names = ours.filter((file) => known.has(file) || tracked.has(file));

		// "only" leaves anything else that was staged out of the commit, and still staged after it
		if (names.length > 0) await git(remote.top, ["commit", "--quiet", "--only", "-m", message, "--", ...literal(names)]);
	} catch (err) {
		// A hook can refuse the commit, which shouldn't leave the page staged
		await restore().catch(() => undefined);

		throw err;
	}
}

/** Remembers how files are staged now. What comes back stages them that way again, without touching the files themselves. */
async function rememberStaged(remote: Remote, names: string[]): Promise<() => Promise<unknown>> {
	const entries = new Map(split(await git(remote.top, ["ls-files", "--stage", "-z"])).map((line) => [line.slice(line.indexOf("\t") + 1), line]));
	const none = "0".repeat((await git(remote.top, ["rev-parse", "HEAD"])).trim().length);
	const input = names.map((name) => `${entries.get(name) ?? `0 ${none}\t${name}`}\0`).join("");

	return () => git(remote.top, ["update-index", "-z", "--index-info"], input);
}

/** Runs something that unstages files, as a rebase with autostash does. Parts that weren't staged stay that way. */
async function keepStaged(remote: Remote, run: () => Promise<void>): Promise<void> {
	const staged = split(await git(remote.top, ["diff", "--cached", "--name-only", "-z", "--no-renames"]));

	if (staged.length === 0) return run();

	const restore = await rememberStaged(remote, staged);

	try {
		await run();
	} finally {
		await restore();
	}
}

async function combine(remote: Remote): Promise<void> {
	await git(remote.top, ["fetch", "--quiet", remote.remote]);

	const incoming = split(await git(remote.top, ["diff", "--name-only", "-z", "--no-renames", `HEAD...${remote.upstream}`]));

	if ((await git(remote.top, ["rev-list", "--count", `HEAD..${remote.upstream}`])).trim() === "0") return;

	const local = new Set(await uncommitted(remote));
	const overlap = incoming.filter((file) => local.has(file));

	if (overlap.length > 0) {
		throw new SendError(`The site has newer changes to files you have also changed: ${overlap.join(", ")}`, true);
	}

	await keepStaged(remote, async () => {
		try {
			await git(remote.top, ["rebase", "--quiet", "--autostash", remote.upstream]);
		} catch (err) {
			await git(remote.top, ["rebase", "--abort"]).catch(() => undefined);

			const reason = err instanceof Error ? err.message : "";

			// Git can also refuse to start, such as when it was told about a file that was never added
			throw new SendError(`${/CONFLICT|could not apply/i.test(reason) ? "The site has newer changes that conflict with yours." : "Git couldn't combine the newer changes on the site with yours."} ${reason.split("\n")[0]}`.trim(), true);
		}
	});
}

/** The confirmation may still be open when someone switches branches. */
export async function checkBranch(remote: Remote): Promise<void> {
	const current = await findRemote(remote.top);

	if (current?.branch !== remote.branch || current.remote !== remote.remote || current.upstream !== remote.upstream) {
		throw new SendError("The branch or its upstream changed. Check the destination before sending again.", true);
	}
}

/** Commits only these files and folders, brings in anything newer and pushes. */
export async function send(remote: Remote, files: string[], message: string): Promise<void> {
	if (files.length === 0) return;

	const busy = ["MERGE_HEAD", "rebase-merge", "rebase-apply", "CHERRY_PICK_HEAD"];
	const dir = path.resolve(remote.top, (await git(remote.top, ["rev-parse", "--git-dir"])).trim());

	if (busy.some((name) => fs.existsSync(path.join(dir, name)))) {
		throw new SendError("Git is in the middle of combining changes. Finish that first.", true);
	}

	await checkBranch(remote);

	const elsewhere = await fileElsewhere(remote, files);

	if (elsewhere) throw new SendError(`${path.basename(elsewhere)} is in a Git repository of its own, so it can't be sent along with the site. Use Source Control to send it.`, true);

	await commit(remote, files, message);

	const target = (await git(remote.top, ["config", `branch.${remote.branch}.merge`])).trim();

	for (let attempt = 1; ; attempt++) {
		await combine(remote);
		await checkBranch(remote);

		try {
			await git(remote.top, ["push", "--quiet", remote.remote, `HEAD:${target}`]);

			return;
		} catch (err) {
			// Something else was pushed in between, so combine once more
			if (attempt === 3 || !/rejected|fetch first|non-fast-forward/i.test(String(err))) throw err;
		}
	}
}
