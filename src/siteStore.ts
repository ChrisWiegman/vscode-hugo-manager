import * as fs from "fs";
import * as path from "path";
import * as vscode from "vscode";
import { Build, findBuilds, Wait, waitsForBuild } from "./builds";
import { Conventions, CONVENTIONS_FILE, pickZone, readConventions } from "./conventions";
import { Day, localZone } from "./dates";
import { pencilledDay } from "./planner";
import { defaultTime, findRhythm, Rhythm, withDays } from "./publish";
import { toList } from "./frontMatter";
import { LinkIndex } from "./links";
import { SearchIndex } from "./search";
import { findRemote, lastSent, onlineFiles, Remote, unsentFiles } from "./send";
import { CachedFile, findSiteRoot, HugoError, isInside, isSiteRoot, nextStatusChange, parseConfig, parseList, readPages, runHugo, SiteConfig, SitePage } from "./site";
import { ContentType, detectTypes, FieldRules, typeOfSource } from "./types";

const CONTENT = "**/*.{md,markdown,html,adoc,org,rst}";
const RELOAD_DELAY_MS = 250;
const STALE_MS = 10 * 60_000;
const MAX_WAIT_MS = 24 * 24 * 60 * 60_000;

/** Only on this computer, changed since it was sent, or sent as it is. */
export type Backup = "local" | "changed" | "saved";

export function hugoPath(): string {
	return vscode.workspace.getConfiguration("kanaCms").get<string>("hugoPath") || "hugo";
}

/** What is known about 1 site. Hugo is asked again after a file changes. */
export class SiteStore implements vscode.Disposable {
	config?: SiteConfig;
	pages: SitePage[] = [];
	types: ContentType[] = [];
	index = new SearchIndex([], "", "");
	links = new LinkIndex([], { baseUrl: "", basePath: "/", contentDir: "content" });
	builds: Build[] = [];
	remote?: Remote;
	conventions?: Conventions;
	unsent = new Set<string>();
	/** Pages that were sent before, in this form or an older one. */
	online = new Set<string>();
	error?: HugoError;

	private readonly changed = new vscode.EventEmitter<void>();
	readonly onDidChange = this.changed.event;
	private readonly cache = new Map<string, CachedFile>();
	private readonly disposables: vscode.Disposable[] = [this.changed];
	private configStale = true;
	private loading?: Promise<void>;
	private again = false;
	private timer?: NodeJS.Timeout;
	private gitTimer?: NodeJS.Timeout;
	private loadedAt = 0;
	private sentAt?: Date;
	/** When something is published or expires next. */
	private nextChange?: Date;
	private changeTimer?: NodeJS.Timeout;
	private watchesGit = false;

	constructor(readonly root: string, private readonly log: vscode.LogOutputChannel, private readonly movedFrom: (source: string) => string[] = () => []) {
		this.watch(CONTENT, () => this.schedule());
		this.watchFolders();
		this.watch("{hugo,config}.{toml,yaml,yml,json}", () => this.schedule(true));
		this.watch(CONVENTIONS_FILE, () => this.schedule(true));
		this.watch("{config,archetypes,.github}/**", () => this.schedule(true));
		this.disposables.push(vscode.window.onDidChangeWindowState((state) => {
			if (!state.focused || !this.loadedAt) return;

			// Timers stand still while the computer sleeps, so scheduled pages can have gone live since
			if (Date.now() - this.loadedAt > STALE_MS || (this.nextChange && this.nextChange.getTime() <= Date.now())) this.schedule();
		}));
	}

	dispose(): void {
		clearTimeout(this.timer);
		clearTimeout(this.gitTimer);
		clearTimeout(this.changeTimer);
		vscode.Disposable.from(...this.disposables).dispose();
	}

	/** The time zone for dates people see and pick: from the settings, then the site, then this computer. */
	get zone(): string {
		return pickZone(localZone(), this.setting("schedule.timeZone"), this.conventions?.timeZone, this.config?.timeZone);
	}

	/** The days and time to suggest for a type of content. */
	rhythmOf(type: ContentType | undefined): Rhythm | undefined {
		return type && withDays(type.isMain ? this.setting("schedule.days") : undefined, findRhythm(type.pages, this.zone));
	}

	/** The time to start with when scheduling a type of content. */
	usualTime(type: ContentType | undefined): string {
		return defaultTime(this.setting("schedule.defaultTime"), this.rhythmOf(type));
	}

	/** The day a draft is pencilled in for. */
	pencilOf(page: SitePage): Day | undefined {
		return pencilledDay(page, this.zone, new Date(), this.usualTime(this.typeFor(page.file)));
	}

	/** Where the latest version of a page is, or undefined for a site that isn't sent anywhere. */
	backupOf(file: string, isDirty = false): Backup | undefined {
		if (!this.remote) return undefined;

		if (!this.online.has(file)) {
			// Something new can be in the old place by now
			const isMoved = this.movedFrom(this.sourceOf(file)).map((source) => path.join(this.root, source)).some((old) => this.online.has(old) && !fs.existsSync(old));

			return isMoved ? "changed" : "local";
		}

		return isDirty || this.unsent.has(file) ? "changed" : "saved";
	}

	/** Set when the date of a page has passed but nothing is known to have built the site since. */
	waitOf(page: SitePage | undefined): Wait | undefined {
		if (!this.remote || page?.status !== "published" || !page.publishDate || this.unsent.has(page.file)) return undefined;

		return waitsForBuild(this.builds, new Date(page.publishDate), this.sentAt, new Date());
	}

	/** What the settings and the site's own conventions ask of a type of content. */
	rulesFor(type: ContentType): FieldRules {
		const chosen = (name: string): string[] => toList((this.setting(`publish.${name}`) as Record<string, unknown> | undefined)?.[type.section || "pages"]);
		// Without short notes, hugo-publish refuses a post that lacks these
		const asPost = this.conventions && !this.conventions.hasNotes && type.folder === this.conventions.postsDir
			? ["categories", "tags"].filter((name) => this.config?.taxonomies.some((taxonomy) => taxonomy.toLowerCase() === name))
			: [];

		return { required: [...new Set([...asPost, ...chosen("requiredFields")])], recommended: chosen("recommendedFields") };
	}

	setting(name: string): unknown {
		return vscode.workspace.getConfiguration("kanaCms", vscode.Uri.file(this.root)).get(name);
	}

	/** Waits until the site has been read at least once. */
	async ready(): Promise<this> {
		if (!this.config) await this.refresh();

		await this.loading;

		return this;
	}

	/** Reads the site again and waits for it. */
	refresh(withConfig = false): Promise<void> {
		this.configStale ||= withConfig;
		clearTimeout(this.timer);

		if (this.loading) {
			// The running load may have missed the latest change
			this.again = true;
		} else {
			this.loading = this.load().finally(() => {
				this.loading = undefined;
			});
		}

		return this.loading;
	}

	pageFor(file: string): SitePage | undefined {
		return this.pages.find((page) => page.file === file);
	}

	sourceOf(file: string): string {
		return path.relative(this.root, file).split(path.sep).join("/");
	}

	typeFor(file: string): ContentType | undefined {
		return this.config && this.types.length > 0 ? typeOfSource(this.sourceOf(file), this.types, this.config) : undefined;
	}

	get mainType(): ContentType | undefined {
		return this.types.find((type) => type.isMain);
	}

	isContent(file: string): boolean {
		return isInside(path.join(this.root, this.config?.contentDir ?? "content"), file) && /\.(?:md|markdown)$/i.test(file);
	}

	private watch(pattern: string, onChange: () => void, base = this.root): void {
		const watcher = vscode.workspace.createFileSystemWatcher(new vscode.RelativePattern(vscode.Uri.file(base), pattern));
		const ignored = [path.join(this.root, "node_modules"), path.join(this.root, "public"), path.join(this.root, "themes")];
		const handle = (uri: vscode.Uri): void => {
			if (!ignored.some((dir) => isInside(dir, uri.fsPath))) onChange();
		};

		this.disposables.push(watcher, watcher.onDidCreate(handle), watcher.onDidChange(handle), watcher.onDidDelete(handle));
	}

	/** Notices folders of pages. VS Code can report only the folder when it's moved or deleted, and on Linux also when it's new. */
	private watchFolders(): void {
		const watcher = vscode.workspace.createFileSystemWatcher(new vscode.RelativePattern(vscode.Uri.file(this.root), "**"), false, true, false);

		this.disposables.push(
			watcher,
			watcher.onDidCreate(({ fsPath }) => {
				if (isInside(path.join(this.root, this.config?.contentDir ?? "content"), fsPath) && fs.statSync(fsPath, { throwIfNoEntry: false })?.isDirectory()) this.schedule();
			}),
			watcher.onDidDelete(({ fsPath }) => {
				if (this.pages.some((page) => isInside(fsPath, page.file))) this.schedule();
			}),
		);
	}

	private schedule(withConfig = false): void {
		this.configStale ||= withConfig;
		clearTimeout(this.timer);
		this.timer = setTimeout(() => void this.refresh(), RELOAD_DELAY_MS);
	}

	private async load(): Promise<void> {
		do {
			this.again = false;
			await this.loadOnce();
		} while (this.again);
	}

	private async loadOnce(): Promise<void> {
		const hugo = hugoPath();
		const withConfig = this.configStale || !this.config;

		this.configStale = false;

		try {
			const [config, list] = await Promise.all([
				withConfig ? runHugo(hugo, ["config", "--format", "json"], this.root).then((json) => parseConfig(json, this.root)) : this.config!,
				runHugo(hugo, ["list", "all", "--noBuildLock"], this.root),
			]);
			const pages = await readPages(this.root, config, parseList(list), this.cache);

			this.config = config;
			this.pages = pages;
			this.types = detectTypes(this.root, config, pages);
			this.index = new SearchIndex(pages, this.mainType?.section ?? "", config.baseUrl);
			this.links = new LinkIndex(pages, config);
			this.error = undefined;
			this.loadedAt = Date.now();
			this.waitForChange();

			if (withConfig) {
				this.builds = findBuilds(this.root);
				this.conventions = readConventions(this.root);

				if (this.conventions?.problem) this.log.warn(this.conventions.problem);

				this.remote = await findRemote(this.root);
				this.watchGit();
			}

			await this.readUnsent();
		} catch (err) {
			// The last list stays, as Hugo also fails while front matter is half written
			this.configStale ||= withConfig;
			this.error = err instanceof HugoError ? err : new HugoError(err instanceof Error ? err.message : String(err), false);
			this.log.error(this.error.message);
		}

		this.changed.fire();
	}

	private waitForChange(): void {
		clearTimeout(this.changeTimer);
		this.nextChange = nextStatusChange(this.pages, new Date());

		if (!this.nextChange) return;

		// A timer can't wait longer than 24 days
		const wait = this.nextChange.getTime() - Date.now();

		if (wait < MAX_WAIT_MS) this.changeTimer = setTimeout(() => this.schedule(), wait + 1000);
	}

	private async readUnsent(): Promise<void> {
		if (!this.remote || !this.config) {
			this.unsent = new Set();
			this.online = new Set();

			return;
		}

		try {
			const dir = path.join(this.root, this.config.contentDir);

			[this.unsent, this.online, this.sentAt] = await Promise.all([unsentFiles(this.remote, dir), onlineFiles(this.remote, dir), lastSent(this.remote)]);
		} catch (err) {
			this.log.warn(`Could not compare with the remote: ${err instanceof Error ? err.message : String(err)}`);
		}
	}

	/** Notices commits and pushes made in other ways. */
	private watchGit(): void {
		if (this.watchesGit || !this.remote) return;

		this.watchesGit = true;
		this.watch(".git/{HEAD,config}", () => this.schedule(true), this.remote.top);
		this.watch(".git/{index,packed-refs,refs/remotes/**}", () => {
			clearTimeout(this.gitTimer);
			this.gitTimer = setTimeout(() => {
				void this.readUnsent().then(() => this.changed.fire());
			}, RELOAD_DELAY_MS);
		}, this.remote.top);
	}
}

/** Finds the sites in the workspace and keeps track of the 1 being worked on. */
export class SiteManager implements vscode.Disposable {
	private readonly stores = new Map<string, SiteStore>();
	private readonly changed = new vscode.EventEmitter<SiteStore>();
	/** Fires when the current site changes or is read again. */
	readonly onDidChange = this.changed.event;
	private readonly disposables: vscode.Disposable[] = [this.changed];
	private active?: SiteStore;
	/** Where a page was before it moved, for as long as the site doesn't know about the move. */
	movedFrom: (store: SiteStore, source: string) => string[] = () => [];

	constructor(private readonly log: vscode.LogOutputChannel) {
		this.disposables.push(
			vscode.window.onDidChangeActiveTextEditor((editor) => editor && this.follow(editor.document.uri)),
			vscode.window.tabGroups.onDidChangeTabs(() => {
				const uri = activeFile();

				if (uri) this.follow(uri);
			}),
			vscode.workspace.onDidChangeWorkspaceFolders(() => void this.find()),
			vscode.workspace.onDidChangeConfiguration((event) => {
				if (event.affectsConfiguration("kanaCms.hugoPath")) {
					void this.active?.refresh(true);
				} else if (event.affectsConfiguration("kanaCms") && this.active) {
					this.changed.fire(this.active);
				}
			}),
		);
	}

	get current(): SiteStore | undefined {
		return this.active;
	}

	dispose(): void {
		vscode.Disposable.from(...this.disposables, ...this.stores.values()).dispose();
	}

	async find(): Promise<void> {
		const folders = (vscode.workspace.workspaceFolders ?? []).filter((folder) => folder.uri.scheme === "file").map((folder) => folder.uri.fsPath);

		for (const [root, store] of [...this.stores]) {
			if (folders.some((folder) => isInside(folder, root))) continue;

			if (this.active === store) this.active = undefined;

			store.dispose();
			this.stores.delete(root);
		}

		const open = activeFile();

		if (open && this.storeFor(open)) this.follow(open);

		if (!this.active) {
			const root = await firstSite();

			if (root) this.activate(this.store(root));
		}

		await vscode.commands.executeCommand("setContext", "kanaCms.hasSite", this.active !== undefined);
	}

	/** The site a file belongs to. */
	storeFor(uri: vscode.Uri): SiteStore | undefined {
		if (uri.scheme !== "file") return undefined;

		const folder = vscode.workspace.getWorkspaceFolder(uri);
		const root = folder && findSiteRoot(uri.fsPath, folder.uri.fsPath);

		return root ? this.store(root) : undefined;
	}

	/** The site of a file, when the file is content of that site. */
	contentStore(uri: vscode.Uri | undefined): SiteStore | undefined {
		const store = uri && this.storeFor(uri);

		return store?.isContent(uri!.fsPath) ? store : undefined;
	}

	private follow(uri: vscode.Uri): void {
		const store = this.storeFor(uri);

		if (store) this.activate(store);
	}

	private activate(store: SiteStore): void {
		if (store === this.active) return;

		this.active = store;
		void vscode.commands.executeCommand("setContext", "kanaCms.hasSite", true);
		this.changed.fire(store);
		void store.ready();
	}

	private store(root: string): SiteStore {
		let store = this.stores.get(root);

		if (!store) {
			const added: SiteStore = new SiteStore(root, this.log, (source) => this.movedFrom(added, source));

			store = added;
			this.stores.set(root, store);

			this.disposables.push(store.onDidChange(() => {
				if (added === this.active) this.changed.fire(added);
			}));
		}

		return store;
	}
}

/** The file in the active tab, also when a custom editor such as the Markdown Editor shows it. */
export function activeFile(): vscode.Uri | undefined {
	const input = vscode.window.tabGroups.activeTabGroup.activeTab?.input;

	return input instanceof vscode.TabInputText || input instanceof vscode.TabInputCustom ? input.uri : undefined;
}

async function firstSite(): Promise<string | undefined> {
	const folders = vscode.workspace.workspaceFolders ?? [];

	for (const folder of folders) {
		if (folder.uri.scheme === "file" && isSiteRoot(folder.uri.fsPath)) return folder.uri.fsPath;
	}

	// Only names that belong to Hugo, as many other tools also use a config.toml
	const found = await vscode.workspace.findFiles("**/hugo.{toml,yaml,yml,json}", "**/{node_modules,themes,exampleSite,public}/**", 20);
	const file = found.filter((uri) => uri.scheme === "file").map((uri) => uri.fsPath).sort((a, b) => a.length - b.length)[0];

	if (!file) return undefined;

	const dir = path.dirname(file);

	return dir.endsWith(path.join("config", "_default")) ? path.dirname(path.dirname(dir)) : dir;
}
