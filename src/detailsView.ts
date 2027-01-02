import * as fs from "fs";
import * as vscode from "vscode";
import { AddressChange, Addresses } from "./addresses";
import { dateIn, dayIn, formatLike, longDay, namedDay, readDate, timeIn } from "./dates";
import { insertLink } from "./findPage";
import { FrontMatterFold } from "./fold";
import { Data, DateText, FieldValue, FrontMatter, getField, readFrontMatter, setField, toList } from "./frontMatter";
import { bundleDir, listImages } from "./images";
import { importImage } from "./importImage";
import { Button, CardMode, DetailsState, FieldInput, FieldState, FromDetails, PageRow, PageState, ToDetails } from "./messages";
import { checkLive } from "./live";
import { checkPage } from "./publish";
import { checkState, Publisher, saveLabel } from "./publisher";
import { relatedPages } from "./related";
import { displayTitle, SitePage } from "./site";
import { activeFile, Backup, SiteManager, SiteStore } from "./siteStore";
import { pageStats, statsText } from "./stats";
import { hasCommit, sentCommit, sentText } from "./send";
import { suggestTerms } from "./terms";
import { ContentType, detectFields, draftFolderOf, Field, termsInUse } from "./types";
import { applyText, backupText, errorText, movedTo, statusLabel, webviewHtml } from "./ui";

const REFRESH_DELAY_MS = 60;
const ADDRESS_DELAY_MS = 500;
/** Shows the number of words in the status bar, so it isn't repeated here. */
const WORD_COUNT_EXTENSION = "chriswiegman.cw-markdown-word-count";
const OPEN_KEY = "detailsOpen";

/** The panel with the details of the open page. The file is the only place anything is kept. */
export class DetailsView implements vscode.WebviewViewProvider, vscode.Disposable {
	private view?: vscode.WebviewView;
	private file?: string;
	/** Page the panel was about before this one. */
	private lastFile?: string;
	private readonly disposables: vscode.Disposable[] = [];
	private refreshTimer?: NodeJS.Timeout;
	private addressTimer?: NodeJS.Timeout;
	private change?: { file: string; found?: AddressChange };
	private edits: Promise<void> = Promise.resolve();
	private lastEdit = 0;
	private pendingFocus?: string;
	private nearby?: { page: SitePage; links: unknown; rows: Pick<DetailsState, "linksTo" | "linkedFrom" | "related"> };
	private live?: { file: string; checking: boolean; time?: Date; rows: Awaited<ReturnType<typeof checkLive>> };
	/** Words each page had when it was opened. */
	private readonly wordsBefore = new Map<string, number>();
	/** Where pages that got another name are now, by the key the panel has for them. */
	private readonly moved = new Map<string, string>();
	/** Counts like the status bar does, when Markdown Word Count is there to ask. */
	private countWords?: (markdown: string) => number;
	private imagePaths?: { store: SiteStore; pages: unknown; bundle?: string; paths: Promise<string[]> };

	constructor(
		private readonly extensionUri: vscode.Uri,
		private readonly sites: SiteManager,
		private readonly addresses: Addresses,
		private readonly publisher: Publisher,
		private readonly fold: FrontMatterFold,
		private readonly state: vscode.Memento,
		private readonly log: vscode.LogOutputChannel,
	) {
		this.disposables.push(
			vscode.window.registerWebviewViewProvider("kanaCms.details", this),
			vscode.window.onDidChangeActiveTextEditor(() => this.follow()),
			vscode.window.tabGroups.onDidChangeTabs(() => this.follow()),
			vscode.window.tabGroups.onDidChangeTabGroups(() => this.follow()),
			vscode.workspace.onDidChangeTextDocument(({ document, contentChanges }) => {
				if (document.uri.fsPath !== this.file || contentChanges.length === 0) return;

				this.refresh();
				this.checkAddress();
			}),
			vscode.workspace.onDidSaveTextDocument((document) => {
				if (document.uri.fsPath === this.file) this.refresh();
			}),
			vscode.workspace.onDidCloseTextDocument((document) => this.wordsBefore.delete(document.uri.fsPath)),
			vscode.workspace.onWillRenameFiles((event) => {
				for (const [file, words] of [...this.wordsBefore]) this.wordsBefore.set(movedTo(file, event), words);
			}),
			vscode.workspace.onDidRenameFiles((event) => {
				this.followMove(event);

				// The old tab can be gone before the move is announced
				const last = this.file ?? this.lastFile;
				const moved = last && movedTo(last, event);

				if (moved !== last) this.setFile(moved);
			}),
			sites.onDidChange(() => {
				this.follow();
				this.refresh();
				this.checkAddress();
			}),
			publisher.onDidChange(() => this.refresh()),
		);
		this.follow();
		void this.findCounter();
	}

	dispose(): void {
		clearTimeout(this.refreshTimer);
		clearTimeout(this.addressTimer);
		vscode.Disposable.from(...this.disposables).dispose();
	}

	private async findCounter(): Promise<void> {
		try {
			const counter = await vscode.extensions.getExtension<{ version?: number; countWords?: (markdown: string) => number }>(WORD_COUNT_EXTENSION)?.activate();

			if (typeof counter?.countWords !== "function") return;

			this.countWords = counter.countWords;
			// Numbers from 2 ways of counting can't be compared
			this.wordsBefore.clear();
			this.refresh();
		} catch (err) {
			this.log.warn(errorText(err));
		}
	}

	/** Someone can be typing in the panel while the file gets another name. */
	private followMove(event: vscode.FileRenameEvent): void {
		for (const [key, file] of this.moved) this.moved.set(key, movedTo(file, event));

		for (const { oldUri, newUri } of event.files) {
			if (!this.moved.has(oldUri.fsPath)) this.moved.set(oldUri.fsPath, newUri.fsPath);
		}

		// A bundle moves as a folder, but the panel is about the page in it
		const last = this.file ?? this.lastFile;

		if (last && movedTo(last, event) !== last && !this.moved.has(last)) this.moved.set(last, movedTo(last, event));
	}

	private keyOf(file: string): string {
		const known = [...this.moved].find(([, now]) => now === file)?.[0];

		if (known !== undefined) return known;

		if (!this.moved.has(file)) return file;

		// Another page had this path before, and edits to it can still be on their way
		const key = `${file}#${this.moved.size}`;

		this.moved.set(key, file);

		return key;
	}

	private fileOf(key: string): string {
		return this.moved.get(key) ?? key;
	}

	/** The page the panel is about. */
	get current(): string | undefined {
		return this.file;
	}

	resolveWebviewView(view: vscode.WebviewView): void {
		this.view = view;
		view.webview.options = { enableScripts: true, localResourceRoots: [vscode.Uri.joinPath(this.extensionUri, "dist", "webview")] };
		view.webview.html = webviewHtml(view.webview, this.extensionUri, "details");
		view.webview.onDidReceiveMessage((message: FromDetails) => {
			void this.receive(message).catch((err: unknown) => {
				this.log.error(errorText(err));
				void vscode.window.showErrorMessage(errorText(err));
			});
		});
		view.onDidChangeVisibility(() => {
			void this.state.update(OPEN_KEY, view.visible);
			setContext("kanaCms.detailsOpen", view.visible);

			if (view.visible) this.refresh();
		});
		void this.state.update(OPEN_KEY, true);
		setContext("kanaCms.detailsOpen", true);
		view.onDidDispose(() => {
			this.view = undefined;
			setContext("kanaCms.detailsOpen", false);
		});
	}

	/** VS Code restores its panels before it knows there is a Hugo site, so this one is left out. */
	async restore(): Promise<void> {
		if (!this.view && this.state.get(OPEN_KEY)) await vscode.commands.executeCommand("kanaCms.details.open", { preserveFocus: true });
	}

	async show(focus?: string): Promise<void> {
		this.pendingFocus = focus;
		this.follow();
		await vscode.commands.executeCommand("kanaCms.details.focus");
		await this.push();
	}

	/** Opens the confirmation for the page. */
	async startCard(mode: CardMode, uri?: vscode.Uri, day?: string): Promise<void> {
		const target = uri ?? activeFile() ?? (this.file ? vscode.Uri.file(this.file) : undefined);
		const store = this.sites.contentStore(target);

		if (!target || !store) {
			void vscode.window.showInformationMessage("Open a page of your site first.");

			return;
		}

		// The panel follows the active tab, so the page has to be open
		if (activeFile()?.fsPath !== target.fsPath) await vscode.commands.executeCommand("vscode.open", target);

		await this.edits;
		await this.show();
		// Saving can have given the draft another name in the meantime
		await this.publisher.start(store, fs.existsSync(target.fsPath) ? target.fsPath : this.fileOf(target.fsPath), mode, day);
	}

	private follow(): void {
		const active = activeFile();
		const tab = vscode.window.tabGroups.activeTabGroup.activeTab;
		let file: string | undefined;

		if (active) {
			file = this.sites.contentStore(active) ? active.fsPath : undefined;
		} else if (tab && this.file && isOpen(this.file)) {
			// A preview or the image browser is still about the page beside it
			({ file } = this);
		}

		if (file !== this.file) this.setFile(file);
	}

	private setFile(file: string | undefined): void {
		this.lastFile = this.file;
		this.file = file;
		this.change = undefined;
		this.live = undefined;
		setContext("kanaCms.isContent", file !== undefined);
		// VS Code hides the buttons of its own Markdown previews for this
		setContext("hasCustomMarkdownPreview", file !== undefined);
		this.refresh();
		this.checkAddress();
	}

	private refresh(): void {
		clearTimeout(this.refreshTimer);
		this.refreshTimer = setTimeout(() => {
			// The file can move while it's read, which brings another refresh
			this.push().catch((err: unknown) => this.log.debug(errorText(err)));
		}, REFRESH_DELAY_MS);
	}

	private post(message: ToDetails): void {
		void this.view?.webview.postMessage(message);
	}

	private async push(): Promise<void> {
		if (!this.view?.visible) return;

		const edit = this.lastEdit;
		const state = await this.describe();

		this.post({ type: "state", state: { ...state, edit } });

		if (this.pendingFocus && state.page) {
			this.post({ type: "focus", field: this.pendingFocus });
			this.pendingFocus = undefined;
		}
	}

	private async receive(message: FromDetails): Promise<void> {
		const { file } = this;
		const store = file ? this.sites.contentStore(vscode.Uri.file(file)) : undefined;

		if (message.type === "ready") {
			// A new panel counts its edits from the start
			this.lastEdit = 0;
			await this.push();

			return;
		}

		if (message.type === "edit") {
			// Edits meant for the page that was open before still go to that page, even after leaving content
			await this.queue(() => this.edit(this.fileOf(message.file), message.id, message.value));

			this.lastEdit = Math.max(this.lastEdit, message.edit);

			this.refresh();

			return;
		}

		if (!file || !store) return;

		switch (message.type) {
			case "action":
				await this.edits;
				await this.act(store, this.file ?? file, message.id);
				break;
			case "body": {
				await this.edits;

				const now = this.file ?? file;
				const editor = await vscode.window.showTextDocument(vscode.Uri.file(now), { viewColumn: columnOf(now) });

				this.fold.moveToBody(editor);
				break;
			}
			case "show":
				await this.reveal(file, message);
				break;
			case "openAddress": {
				const page = store.pageFor(file);

				if (page?.permalink) await vscode.env.openExternal(vscode.Uri.parse(page.permalink));

				break;
			}
			case "live":
				await this.askLive(store, file, message.signIn);
				break;
			case "openLive": {
				const url = this.live?.rows[message.index]?.url;

				if (url) await vscode.env.openExternal(vscode.Uri.parse(url));

				break;
			}
			case "page": {
				const page = store.pageFor(message.file);

				if (!page) break;

				if (message.how === "preview") {
					await vscode.commands.executeCommand("kanaCms.peek", vscode.Uri.file(page.file));
				} else if (message.how === "insert") {
					await insertLink(await vscode.window.showTextDocument(vscode.Uri.file(file), { viewColumn: columnOf(file) }), page);
				} else {
					await vscode.commands.executeCommand("vscode.open", vscode.Uri.file(page.file));
				}

				break;
			}
			case "plan":
				await this.publisher.adjust(message);
				break;
			case "confirm":
				if (message.id === "cancel") {
					this.publisher.cancel();
				} else {
					await this.edits;
					await this.publisher.confirm(message.id);
				}

				break;
			case "diff":
				await this.publisher.showDiff(message.index);
				break;
			case "image":
				await this.pickImage(store, file, message.id, message.from);
				break;
		}
	}

	/** Runs edits one after the other. One that fails must not stop those after it. */
	queue(edit: () => Promise<void>): Promise<void> {
		const done = this.edits.then(edit);

		this.edits = done.catch(() => undefined);

		return done;
	}

	private async act(store: SiteStore, file: string, id: string): Promise<void> {
		if (id === "keepAddress" || id === "newAddress") {
			const document = await vscode.workspace.openTextDocument(file);
			const found = await this.publisher.checkAddress(store, document);
			const change = id === "keepAddress" ? found?.keep : found?.useNew;

			if (change) await this.fold.keep(document.uri, () => applyText(document, change));

			await this.publisher.refresh(file);
			this.checkAddress(true);

			return;
		}

		await this.publisher.start(store, file, id as CardMode);
	}

	/** Changes a field to a value, or to one made from what it holds then. */
	private async edit(file: string, id: string, value: FieldInput | ((current: unknown) => FieldInput)): Promise<void> {
		const uri = vscode.Uri.file(file);
		const store = this.sites.contentStore(uri);

		if (!store) return;

		try {
			const document = await vscode.workspace.openTextDocument(uri);

			await this.fold.keep(uri, () => applyText(document, (text) => this.withValue(store, uri.fsPath, text, id, value)));
		} catch (err) {
			void vscode.window.showWarningMessage(errorText(err));
		}

		if (id.toLowerCase() === "title") {
			this.keepAddress.add(file);
			this.checkAddress();
		}

		void this.publisher.refresh(file);
	}

	private withValue(store: SiteStore, file: string, text: string, id: string, input: FieldInput | ((current: unknown) => FieldInput)): string {
		const data = readFrontMatter(text)?.data ?? {};
		const field = fieldsFor(store, store.typeFor(file), data).find((item) => item.path.join(".") === id);

		if (!field) return text;

		const current = getField(data, field.path);
		const value = typeof input === "function" ? input(current) : input;
		const isEmpty = value === "" || (Array.isArray(value) && value.length === 0);

		if (isEmpty && current === undefined) return text;

		let result: FieldValue | undefined;

		if (Array.isArray(value) || typeof value === "boolean") {
			result = value;
		} else if (field.kind === "number") {
			// Something like "-" is a number that isn't finished
			if (Number.isNaN(Number(value))) return text;

			result = value.trim() === "" ? undefined : Number(value);
		} else if (field.kind === "date") {
			result = value ? dateText(store, file, current, value) : undefined;
		} else {
			result = value;
		}

		return setField(text, field.path, result);
	}

	/** Looks at the address after typing stops. */
	private checkAddress(now = false): void {
		clearTimeout(this.addressTimer);
		this.addressTimer = setTimeout(() => void this.runAddressChecks(), now ? 0 : ADDRESS_DELAY_MS);
	}

	/** Pages whose title was edited here, which keep their live address unless someone chose otherwise. Another page can be open by now. */
	private readonly keepAddress = new Set<string>();

	private async runAddressChecks(): Promise<void> {
		const edited = [...this.keepAddress];

		this.keepAddress.clear();

		for (const file of edited) await this.runAddressCheck(this.fileOf(file), true);

		if (this.file && !edited.includes(this.file)) await this.runAddressCheck(this.file, false);
	}

	private async runAddressCheck(file: string, keep: boolean): Promise<void> {
		const store = this.sites.contentStore(vscode.Uri.file(file));

		if (!store?.config) return;

		try {
			const document = await vscode.workspace.openTextDocument(file);
			const { version } = document;
			let found = await this.addresses.check(store, document);

			if (document.version !== version) {
				// Typing went on in the meantime
				if (keep) this.keepAddress.add(file);

				this.checkAddress();

				return;
			}

			if (keep && found?.keep !== undefined && !found.kept) {
				const { keep: change } = found;

				await this.fold.keep(document.uri, () => applyText(document, change));
				found = await this.addresses.check(store, document);
			}

			if (this.file !== file) return;

			this.change = { file, found };
			this.refresh();
		} catch (err) {
			this.log.warn(`Could not check the address: ${errorText(err)}`);
		}
	}

	private async reveal(file: string, target: { offset?: number; field?: string; line?: number }): Promise<void> {
		if (target.field) {
			this.post({ type: "focus", field: target.field });

			return;
		}

		const editor = await vscode.window.showTextDocument(vscode.Uri.file(file), { viewColumn: columnOf(file) });
		const position = target.offset !== undefined ? editor.document.positionAt(target.offset) : new vscode.Position(target.line ?? 0, 0);

		editor.selection = new vscode.Selection(position, position);
		editor.revealRange(new vscode.Range(position, position), vscode.TextEditorRevealType.InCenterIfOutsideViewport);
	}

	private async pickImage(store: SiteStore, file: string, id: string, from: "site" | "computer"): Promise<void> {
		const add = async (imagePath: string): Promise<void> => {
			const document = await vscode.workspace.openTextDocument(file);
			const data = readFrontMatter(document.getText())?.data ?? {};
			const field = fieldsFor(store, store.typeFor(file), data).find((item) => item.path.join(".") === id);
			const written = field && likeOthers(store, file, field, imagePath);

			if (field && written) await this.edit(file, id, field.multiple ? (current) => [...toList(current), written] : written);
		};

		if (from === "site") {
			await vscode.commands.executeCommand("kanaCms.browseImages", { file, choose: add });

			return;
		}

		const imported = await importImage(store, file);

		if (imported) await add(imported);
	}

	private suggestedImages(store: SiteStore, file: string): Promise<string[]> {
		// Images in a bundle are only for the page they are with
		const bundle = bundleDir(file);

		if (this.imagePaths?.store !== store || this.imagePaths.pages !== store.pages || this.imagePaths.bundle !== bundle) {
			this.imagePaths = { store, pages: store.pages, bundle, paths: listImages(store.root, store.config!, store.pages, file).then((images) => images.map((image) => image.path)) };
		}

		return this.imagePaths.paths;
	}

	async describe(): Promise<Omit<DetailsState, "edit">> {
		const { file } = this;
		const nothing = { fields: [], checks: [], linksTo: [], linkedFrom: [], related: [], actions: [] };

		if (!file) return { ...nothing, empty: "Open a page to see its details." };

		const store = this.sites.contentStore(vscode.Uri.file(file));

		if (!store) return { ...nothing, empty: "Open a page to see its details." };

		if (!store.config) return { ...nothing, empty: store.error?.message ?? "Reading your site…" };

		const document = await vscode.workspace.openTextDocument(file);
		const matter = readFrontMatter(document.getText());
		const data = matter?.data ?? {};
		const type = store.typeFor(file);
		const page = store.pageFor(file);
		const backup = store.backupOf(file, document.isDirty);
		const waits = backup === "local" || backup === "changed";
		const isDraft = page ? page.status === "draft" : getField(data, ["draft"]) === true;
		const status = !page && !isDraft ? "none" : page?.kind === "resource" ? "none" : isDraft ? "draft" : page!.status;
		// Undoing that a page was published can leave it here
		const isStuck = page?.kind === "page" && !isDraft && draftFolderOf(page.source, store.types) !== undefined;
		// Seeing the page online says more than any schedule
		const isSeen = this.live?.file === file && this.live.rows.some((row) => row.label === "Page" && row.state === "ok");
		const state: Omit<DetailsState, "edit"> = {
			page: {
				key: this.keyOf(file),
				file,
				type: page?.kind === "home" ? "Home page" : page?.kind === "section" ? "Section" : type?.singular ?? "Page",
				status,
				statusText: isStuck ? "Not a draft, but still in the drafts folder" : (isSeen ? undefined : waitText(store, page)) ?? pencilText(store, page) ?? statusText(status, page?.publishDate ?? page?.date, store.zone),
				backup: describeBackup(backup, isDraft, store.remote?.host),
				address: page?.url,
				addressIsLive: !isStuck && page?.status === "published" && (isSeen || !store.waitOf(page)),
			},
			fields: [],
			checks: [],
			linksTo: [],
			linkedFrom: [],
			related: [],
			actions: isStuck ? [...draftActions(false, undefined), BACK_TO_DRAFT] : page?.kind === "page" || isDraft ? isDraft ? draftActions(waits, store.remote?.host) : actionsFor(status, backup) : [],
			card: this.publisher.cardFor(file),
		};

		if (matter?.error) return { ...state, error: matter.error, actions: [] };

		if (matter?.format === "json") state.readOnly = "JSON front matter can only be edited in the file.";

		state.fields = await this.fieldStates(store, file, type, matter, status, `${toList(getField(data, ["title"])).join(" ")}\n${document.getText().slice(matter?.bodyStart ?? 0)}`);

		if (type && page?.kind === "page") {
			const text = document.getText();
			const date = page.publishDate && new Date(page.publishDate) > new Date() ? new Date(page.publishDate) : new Date();
			const checks = checkPage({ file, data, body: matter ? text.slice(matter.bodyStart) : text, bodyStart: matter?.bodyStart ?? 0, type, pages: store.pages, root: store.root, config: store.config, date, rules: store.rulesFor(type), links: store.links });

			// Links and images in the archive are for a link checker, not for someone fixing a typo
			state.checks = checks.filter((check) => status === "draft" || status === "scheduled" || check.isEmptyField).map(checkState);
		}

		const stats = pageStats(document.getText().slice(matter?.bodyStart ?? 0), this.countWords?.(document.getText()));

		if (!this.wordsBefore.has(file)) this.wordsBefore.set(file, stats.words);

		state.stats = statsText(stats, this.wordsBefore.get(file), !vscode.extensions.getExtension(WORD_COUNT_EXTENSION));

		state.live = this.liveState(store, page, file);

		if (page) Object.assign(state, this.neighbours(store, page));

		const publishing = this.publisher.addressChange(file);

		if (publishing) {
			state.notice = noticeFor(publishing, true);
		} else if (this.change?.file === file && this.change.found) {
			state.notice = noticeFor(this.change.found);
		}

		return state;
	}

	/** Looks online whether the page is there. This only happens when someone asks for it. */
	private async askLive(store: SiteStore, file: string, signIn: boolean): Promise<void> {
		const page = store.pageFor(file);
		const { remote } = store;

		if (!page || !remote || this.live?.checking) return;

		this.live = { file, checking: true, rows: [] };
		this.refresh();

		try {
			const session = remote.repo && store.builds.length > 0 ? await vscode.authentication.getSession("github", ["repo"], signIn ? { createIfNone: true } : { silent: true }) : undefined;
			const [text, commit] = await Promise.all([sentText(remote, file), sentCommit(remote, file)]);
			const matter = readFrontMatter(text ?? "");
			const rows = await checkLive({
				permalink: page.permalink,
				title: String(getField(matter?.data ?? {}, ["title"]) ?? page.title),
				body: (text ?? "").slice(matter?.bodyStart ?? 0),
				publishDate: page.publishDate ? new Date(page.publishDate) : undefined,
				github: remote.repo && commit
					? { repo: remote.repo, branch: remote.branch, workflows: store.builds.map((build) => build.file), token: session?.accessToken, includes: (revision) => hasCommit(remote, revision, commit) }
					: undefined,
			});

			if (this.file === file) this.live = { file, checking: false, time: new Date(), rows };
		} catch (err) {
			if (this.file === file) this.live = undefined;

			throw err;
		} finally {
			this.refresh();
		}
	}

	private liveState(store: SiteStore, page: SitePage | undefined, file: string): DetailsState["live"] {
		if (page?.kind !== "page" || page.status !== "published" || !store.remote || !store.online.has(file) || !/^https?:\/\/(?!localhost|example\.(?:org|com)\b)/.test(page.permalink)) return undefined;

		if (this.live?.file !== file) return { checking: false, rows: [], canSignIn: false };

		const { checking, time, rows } = this.live;

		return { checking, time: time && timeIn(time, store.zone), rows, canSignIn: rows.some((row) => row.label === "Build" && row.state === "unknown") };
	}

	/** Based on what is saved, so it doesn't have to be worked out while someone types. */
	private neighbours(store: SiteStore, page: SitePage): Pick<DetailsState, "linksTo" | "linkedFrom" | "related"> {
		if (this.nearby?.page !== page || this.nearby.links !== store.links) {
			const row = (item: SitePage, detail: string): PageRow => ({ file: item.file, title: displayTitle(item), detail });
			const day = (item: SitePage): string => item.date ? longDay(item.date.slice(0, 10)) : "";
			// Books and the like would crowd out the posts
			const candidates = store.pages.filter((item) => item.type === store.mainType?.section || item.type === "");

			this.nearby = {
				page,
				links: store.links,
				rows: {
					// A link to a page that isn't live doesn't work yet
					linksTo: store.links.linkedFrom(page).map((item) => row(item, [day(item), item.status === "published" ? "" : statusLabel(item.status)].filter(Boolean).join(" · "))),
					linkedFrom: [...new Set(store.links.linksTo(page).map((item) => item.page))].map((item) => row(item, day(item))),
					related: page.kind === "page" ? relatedPages(page, candidates, store.links).map((item) => row(item.page, [day(item.page), item.shared.join(", ")].filter(Boolean).join(" · "))) : [],
				},
			};
		}

		return this.nearby.rows;
	}

	private async fieldStates(store: SiteStore, file: string, type: ContentType | undefined, matter: FrontMatter | undefined, status: string, text: string): Promise<FieldState[]> {
		const data = matter?.data ?? {};
		const waiting = status === "draft" || status === "scheduled";
		const fields = fieldsFor(store, type, data)
			// The date of a page that isn't live is set by publishing, as the file may have to move along
			.filter((field) => !(waiting && field.path.length === 1 && field.path[0].toLowerCase() === type?.dateField.toLowerCase()));
		const images = fields.some((field) => field.kind === "image") ? await this.suggestedImages(store, file) : [];

		return fields.map((field): FieldState => {
			const value = getField(data, field.path);
			const id = field.path.join(".");
			const base = { id, label: field.label, kind: field.kind, multiple: field.multiple, more: field.more };

			switch (field.kind) {
				case "taxonomy": return { ...base, value: toList(value), suggestions: termsInUse(store.pages, taxonomyName(store, id)), fitting: suggestTerms(store.pages.filter((page) => page.file !== file), taxonomyName(store, id), toList(value), text) };
				case "list": return { ...base, value: toList(value) };
				case "image": return { ...base, value: field.multiple ? toList(value) : toList(value)[0] ?? "", suggestions: images };
				case "boolean": return { ...base, value: value === true };
				case "date": return { ...base, ...dateInput(value, store.zone, store.config?.timeZone) };
				case "readonly": return { ...base, value: value === undefined ? "" : JSON.stringify(value) };
				default: return { ...base, value: value === null || value === undefined ? "" : String(value) };
			}
		});
	}
}

function setContext(name: string, value: boolean): void {
	void vscode.commands.executeCommand("setContext", name, value);
}

function isOpen(file: string): boolean {
	return vscode.window.tabGroups.all.some((group) => group.tabs.some((tab) => (tab.input instanceof vscode.TabInputText || tab.input instanceof vscode.TabInputCustom) && tab.input.uri.fsPath === file));
}

/** The editor column a file is open in, so it doesn't open a second time. */
function columnOf(file: string): vscode.ViewColumn | undefined {
	return vscode.window.tabGroups.all.find((group) => group.tabs.some((tab) => tab.input instanceof vscode.TabInputText && tab.input.uri.fsPath === file))?.viewColumn;
}

function taxonomyName(store: SiteStore, id: string): string {
	return store.config!.taxonomies.find((name) => name.toLowerCase() === id.toLowerCase()) ?? id;
}

/** The usual fields of the type, along with any others this page has. */
function fieldsFor(store: SiteStore, type: ContentType | undefined, data: Data): Field[] {
	const usual = type?.fields ?? [];
	const known = new Set(usual.map((field) => field.path.join(".").toLowerCase()));
	const own = detectFields([{ data }], store.config!, []).filter((field) => !known.has(field.path.join(".").toLowerCase()));

	// A value that doesn't fit the usual kind, such as a list where others have text, is shown as it is
	const fields = usual.map((field) => {
		const value = getField(data, field.path);

		// A field with 1 line would join these
		if (field.kind === "text" && typeof value === "string" && value.trimEnd().includes("\n")) return { ...field, kind: "longText" as const };

		const expectsList = field.multiple || field.kind === "taxonomy" || field.kind === "list";

		if (value !== null && typeof value === "object" && (!Array.isArray(value) || value.some((item) => item !== null && typeof item === "object"))) return { ...field, kind: "readonly" as const };

		return Array.isArray(value) && !expectsList && field.kind !== "readonly" ? { ...field, kind: field.kind === "image" ? "image" as const : "list" as const, multiple: true } : field;
	});

	return [...fields, ...own.map((field) => ({ ...field, more: true }))];
}

/** Image paths start with a slash on some sites and not on others. */
function likeOthers(store: SiteStore, file: string, field: Field, imagePath: string): string {
	const type = store.typeFor(file);
	const pages = type && type.pages.length > 0 ? type.pages : store.mainType?.pages ?? [];
	const others = pages.slice(0, 20)
		.flatMap((page) => toList(getField(page.data, field.path)))
		.filter((value) => !/^[a-z]+:/i.test(value));
	const withSlash = others.filter((value) => value.startsWith("/")).length;

	return imagePath.startsWith("/") && others.length > 0 && withSlash < others.length / 2 ? imagePath.slice(1) : imagePath;
}

function dateInput(value: unknown, zone: string, siteZone?: string): { value: string; withTime: boolean } {
	const text = typeof value === "string" ? value : "";

	if (/^\d{4}-\d{2}-\d{2}$/.test(text)) return { value: text, withTime: false };

	const date = text ? readDate(text, siteZone) : undefined;

	if (!date) return { value: "", withTime: true };

	return { value: `${dayIn(date, zone)}T${timeIn(date, zone)}`, withTime: true };
}

function dateText(store: SiteStore, file: string, current: unknown, input: string): DateText {
	const [day, time] = input.split("T");

	if (!time) return new DateText(day);

	const example = typeof current === "string" && current ? current : store.typeFor(file)?.dateExample;

	return new DateText(formatLike(example, dateIn(day, time, store.zone), store.config?.timeZone, store.zone));
}

/** A date that has passed doesn't mean the site was built since. */
function waitText(store: SiteStore, page: SitePage | undefined): string | undefined {
	const wait = store.waitOf(page);

	if (!wait) return undefined;

	if (!wait.until) return "Due, waiting for the site to be built";

	return wait.isLate ? `Due, but the build planned for ${timeIn(wait.until, store.zone)} can be hours late` : `Due, waiting for the build around ${timeIn(wait.until, store.zone)}`;
}

function pencilText(store: SiteStore, page: SitePage | undefined): string | undefined {
	const day = page && store.pencilOf(page);

	return day && `Draft, pencilled in for ${namedDay(day)}`;
}

function statusText(status: string, date: string | undefined, zone: string): string {
	if (status === "none") return "";

	const label = statusLabel(status as "draft");

	if (status === "draft" || !date) return label;

	const time = new Date(date);

	return status === "scheduled" ? `${label} for ${longDay(dayIn(time, zone))} at ${timeIn(time, zone)}` : `${label} ${longDay(date.slice(0, 10))}`;
}

function describeBackup(backup: Backup | undefined, isDraft: boolean, host: string | undefined): PageState["backup"] {
	const text = backupText(backup, isDraft);

	if (!text) return undefined;

	const needed = backup !== "saved";

	return {
		text: `${needed ? "↑ " : ""}${text}`,
		title: needed ? "The latest version is only on this computer" : `The latest version is also on ${host ?? "your Git remote"}. It isn't published`,
		needed,
	};
}

const BACK_TO_DRAFT: Button = { id: "revert", label: "Back to Draft" };

function draftActions(canSave: boolean, host: string | undefined): Button[] {
	return [
		{ id: "publish", label: "Publish", primary: true },
		{ id: "schedule", label: "Schedule…" },
		...canSave ? [{ id: "save", label: saveLabel(host), title: "Keeps a copy online without publishing it" }] : [],
	];
}

function actionsFor(status: string, backup: Backup | undefined): Button[] {
	const waits = backup === "local" || backup === "changed";

	switch (status) {
		case "scheduled": return [
			...waits ? [{ id: "send", label: "Send", primary: true }] : [],
			{ id: "schedule", label: "Change Date…" },
			{ id: "publish", label: "Publish Now" },
			BACK_TO_DRAFT,
		];
		case "published":
		case "expired": return [
			...waits ? [backup === "changed" ? { id: "update", label: "Update", primary: true } : { id: "send", label: "Send", primary: true }] : [],
			BACK_TO_DRAFT,
		];
		default: return [];
	}
}

function noticeFor(found: AddressChange, isPublishing = false): DetailsState["notice"] {
	if (found.kept) {
		return {
			text: "The address stays the same, so links to this page keep working.",
			old: found.live,
			warning: false,
			buttons: [{ id: "newAddress", label: "Use the New Address", title: `${found.next}. The old address will redirect to it.` }],
		};
	}

	const reason = isPublishing
		? "This page is still on the site, and publishing it gives it another address. The date or file name is part of it, so redirect the old one."
		: "This changes the page's address. The date or file name is part of it, so either redirect the old address or undo the change.";

	return {
		text: found.keep === undefined ? reason : "This changes the page's address, which breaks links to it.",
		old: found.live,
		new: found.next,
		warning: true,
		buttons: [
			...found.keep === undefined ? [] : [{ id: "keepAddress", label: "Keep the Current Address", primary: true }],
			{ id: "newAddress", label: "Redirect to the New Address", primary: found.keep === undefined },
		],
	};
}
