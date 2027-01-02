import { execFileSync } from "child_process";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { configFiles, Page, parseList, runHugo, SiteConfig } from "./site";

const PREFIX = "kana-cms-";
const OWNER_FILE = "owner.json";
const WATCH_DELAY_MS = 600;

interface Owner {
	/** Process of the window that made the folder. */
	pid: number;
	/** Process of the Hugo server using it. */
	server?: number;
}

/**
 * A temporary folder Hugo reads ahead of the site's own content, so it can see text that isn't saved
 * without the site being touched.
 */
export class Overlay {
	readonly dir: string;
	readonly configFile: string;
	/**
	 * Goes with the --config argument. The folder config/_default comes after that one, so mounts set there
	 * would win. Hugo reads these last, but only for a setting that is already there, so it takes both.
	 */
	readonly env: NodeJS.ProcessEnv;
	private readonly content: string;
	/** Files to write again, by path. */
	private readonly repeats = new Map<string, NodeJS.Timeout>();
	private isDisposed = false;

	constructor(private readonly root: string, private readonly config: SiteConfig) {
		this.dir = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), PREFIX));
		this.content = path.join(this.dir, "content");
		this.configFile = path.join(this.dir, "overlay.json");
		fs.mkdirSync(this.content);
		this.writeOwner({ pid: process.pid });

		// Setting mounts replaces those of the site, so they have to be repeated here
		const mounts = config.mounts.length > 0 ? config.mounts : [{ source: config.contentDir, target: "content" }];
		// A site can have a folder for each language
		const own = mounts.find((mount) => mount.target === "content" && mount.source === config.contentDir) ?? {};

		const all = [{ ...own, source: this.content, target: "content" }, ...mounts];

		fs.writeFileSync(this.configFile, JSON.stringify({ module: { mounts: all } }));
		this.env = { HUGO_MODULE_MOUNTS: JSON.stringify(all) };
	}

	/** The --config argument that adds this folder to the site. */
	get configArgument(): string {
		const main = configFiles(this.root).filter((file) => path.dirname(file) === this.root).slice(0, 1).map((file) => path.basename(file));

		return [...main, this.configFile].join(",");
	}

	/** Where a page lives in this folder. */
	pathFor(source: string): string {
		return path.join(this.content, source.slice(this.config.contentDir.length + 1));
	}

	write(source: string, text: string): void {
		// This would bring the folder back
		if (this.isDisposed) return;

		const file = this.pathFor(source);
		const isNewFolder = fs.mkdirSync(path.dirname(file), { recursive: true }) !== undefined;

		// A running server starts watching a new folder too late to notice what is written right away
		if (isNewFolder) {
			this.repeats.set(file, setTimeout(() => this.repeat(file), WATCH_DELAY_MS));
		}

		this.replace(file, text);
	}

	private repeat(file: string): void {
		this.repeats.delete(file);

		try {
			this.replace(file, fs.readFileSync(file, "utf8"));
		} catch {
			// The file or the whole folder was removed in the meantime, so there is nothing to notice
		}
	}

	private replace(file: string, text: string): void {
		// Hugo fails when it reads a file that is half written, so move a finished one into place
		const temporary = path.join(this.dir, `${process.hrtime.bigint()}.tmp`);

		fs.writeFileSync(temporary, text);
		fs.renameSync(temporary, file);
	}

	remove(source: string): void {
		const file = this.pathFor(source);

		clearTimeout(this.repeats.get(file));
		this.repeats.delete(file);
		fs.rmSync(file, { force: true });
	}

	/** Takes all pages away. */
	clear(): void {
		this.stopRepeats();
		fs.rmSync(this.content, { recursive: true, force: true });
		fs.mkdirSync(this.content);
	}

	private stopRepeats(): void {
		for (const timer of this.repeats.values()) clearTimeout(timer);

		this.repeats.clear();
	}

	setServer(pid: number): void {
		this.writeOwner({ pid: process.pid, server: pid });
	}

	dispose(): void {
		this.isDisposed = true;
		this.stopRepeats();
		fs.rmSync(this.dir, { recursive: true, force: true, maxRetries: 3 });
	}

	private writeOwner(owner: Owner): void {
		fs.writeFileSync(path.join(this.dir, OWNER_FILE), JSON.stringify(owner));
	}

	/** Asks Hugo how it sees 1 page in this folder, or undefined when Hugo leaves it out. */
	async inspect(hugo: string, source: string): Promise<Page | undefined> {
		const output = await runHugo(hugo, ["list", "all", "--noBuildLock", "--config", this.configArgument], this.root, this.env);
		const file = this.pathFor(source).replaceAll("\\", "/");

		return parseList(output).find((page) => page.source === file);
	}
}

/** Asks Hugo what a page would be with this text at this path, such as its URL. */
export async function predictPage(hugo: string, root: string, config: SiteConfig, source: string, text: string): Promise<Page | undefined> {
	const overlay = new Overlay(root, config);

	try {
		overlay.write(source, text);

		return await overlay.inspect(hugo, source);
	} finally {
		overlay.dispose();
	}
}

function isRunning(pid: number): boolean {
	try {
		process.kill(pid, 0);

		return true;
	} catch (err) {
		return (err as NodeJS.ErrnoException).code === "EPERM";
	}
}

/** Whether the process is a server using this folder, as its number may belong to something else by now. */
function usesFolder(pid: number, dir: string): boolean {
	try {
		const command = process.platform === "win32"
			? execFileSync("powershell", ["-NoProfile", "-Command", `(Get-CimInstance Win32_Process -Filter "ProcessId=${pid}").CommandLine`], { encoding: "utf8" })
			: execFileSync("ps", ["-ww", "-o", "command=", "-p", String(pid)], { encoding: "utf8" });

		return command.includes(path.basename(dir));
	} catch {
		return false;
	}
}

/** Stops servers and removes folders left behind by a window that didn't close normally. */
export function cleanUp(base = os.tmpdir()): number {
	let removed = 0;

	for (const name of fs.readdirSync(base).filter((entry) => entry.startsWith(PREFIX))) {
		const dir = path.join(base, name);

		try {
			const owner = JSON.parse(fs.readFileSync(path.join(dir, OWNER_FILE), "utf8")) as Owner;

			if (isRunning(owner.pid)) continue;

			if (owner.server && isRunning(owner.server) && usesFolder(owner.server, dir)) process.kill(owner.server);

			fs.rmSync(dir, { recursive: true, force: true });
			removed++;
		} catch {
			// Not a folder of ours, or another window is cleaning it up
		}
	}

	return removed;
}
