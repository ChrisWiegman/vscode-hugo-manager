import { createHash } from "crypto";
import * as fs from "fs";
import * as path from "path";
import * as vscode from "vscode";
import { AddressChange, Addresses } from "./addresses";
import { nextBuild, startsBuild } from "./builds";
import { addDays, clockProblem, dayIn, isDay, isTime, longDay, namedDay, shortDay, timeIn, zoneName } from "./dates";
import { FrontMatterFold } from "./fold";
import { Data, EditError, getField, readFrontMatter } from "./frontMatter";
import { bundleDir, imageReferences, isExternal, resolveImage } from "./images";
import { replaceLinks } from "./links";
import { CardMode, CardState, CheckState } from "./messages";
import { predictPage } from "./overlay";
import { Check, checkPage, draftText, movedPath, nextFreeDay, ownName, pickedDate, plannedDays, publishedPath, publishText, slugify, titledDraftPath, todayText } from "./publish";
import { sameUrl } from "./search";
import { changedFiles, checkBranch, committedText, fileElsewhere, ignoredFiles, isSent, Remote, send, SendError, sentText, trackedFiles, waitingCommits } from "./send";
import { displayTitle, isBundleFile, isDayOnly, isInside, Page, postDay, SiteConfig, SitePage, toPosix } from "./site";
import { hugoPath, SiteStore } from "./siteStore";
import { Applied, changePage, followMoves, Moves, PublishHost, Step, takeBack } from "./transaction";
import { ContentType, draftFolderOf } from "./types";
import { applyText, errorText } from "./ui";

interface Plan {
	store: SiteStore;
	file: string;
	mode: CardMode;
	day: string;
	time: string;
	suggested: boolean;
	/** A path that was typed instead of the suggested one. */
	customPath?: string;
	/** What came out of the last calculation. */
	result?: Result;
	busy: boolean;
	error?: string;
	/** Why the confirmation is shown again instead of being carried out. */
	notice?: string;
}

interface LinkChange {
	page: SitePage;
	/** An address, or the path of a file for links that name it. */
	from: string;
	to: string;
	/** Whether the page goes along. One the site doesn't link from yet only changes here. */
	sends: boolean;
}

/** A page whose link was updated for another page, for as long as the site doesn't know. */
interface PendingLink {
	source: string;
	/** Address or file the link leads to on the site. */
	from: string;
	/** Of the text after the link was updated, to notice other edits. */
	hash: string;
}

/** A file that would be sent, with what is needed to show the difference. */
interface FileChange {
	/** Path from the root of the site. */
	name: string;
	change: "new" | "changed" | "moved" | "removed";
	/** Where the site has it now. */
	from?: string;
	/** What it will hold, or undefined to show the file as it is. */
	text?: string;
}

interface Result {
	remote?: Remote;
	source: string;
	to: string;
	date: Date;
	change: (text: string) => string;
	/** Also sets the date to today. Only for pages where that makes sense. */
	changeWithToday?: (text: string) => string;
	address?: Page;
	links: LinkChange[];
	/** Links that were updated earlier and still have to be sent along. */
	pending: PendingLink[];
	/** Changed images that other pages use too, which stay here. */
	heldImages: Set<string>;
	/** Everything that is sent, along with what is in "gone". */
	files: FileChange[];
	/** Files that aren't where Git has them anymore, from the root of the site. */
	gone: string[];
	/** What publishing would do to the address the page has on the site now. */
	addressChange?: AddressChange;
	/** Subjects of commits that are waiting and go along. */
	commits: string[];
	checks: Check[];
	notes: string[];
	title: string;
}

const NO_BUILD_KEY = "toldAboutBuilds";
const MOVED_KEY = "movedFrom";
const DIFF_SCHEME = "kana-cms-diff";
const LINKS_KEY = "linksUpdatedFor";

/** What the button for keeping a draft online says. */
export function saveLabel(host: string | undefined): string {
	return host ? `Save Draft to ${host}` : "Save Draft Online";
}

/** Publishes, schedules and sends pages. Nothing happens before the confirmation in the Details panel. */
export class Publisher implements vscode.Disposable {
	private readonly changed = new vscode.EventEmitter<void>();
	readonly onDidChange = this.changed.event;
	private plan?: Plan;
	private calculations = 0;
	private diffs = 0;
	/** Titles that drafts are named after and the address that came with it, by file. The site only knows what was saved last. */
	private readonly draftTitles = new Map<string, { title: string; url?: string }>();
	/** Both sides of the differences that are open, by address. */
	private readonly diffTexts = new Map<string, string>();
	private readonly disposables: vscode.Disposable[];

	constructor(
		private readonly addresses: Addresses,
		private readonly fold: FrontMatterFold,
		private readonly state: vscode.Memento,
		private readonly log: vscode.LogOutputChannel,
	) {
		this.disposables = [
			vscode.workspace.registerTextDocumentContentProvider(DIFF_SCHEME, { provideTextDocumentContent: (uri) => this.diffTexts.get(uri.toString()) }),
			vscode.workspace.onDidCloseTextDocument((document) => this.diffTexts.delete(document.uri.toString())),
		];
	}

	dispose(): void {
		vscode.Disposable.from(...this.disposables).dispose();
		this.changed.dispose();
	}

	/** Remembers the title a draft had, for when it's saved with another one. Call this before the site is read again. */
	noteTitle(store: SiteStore, file: string): void {
		const page = store.pageFor(file);
		const known = this.draftTitles.get(file);

		if (page && (!known || known.title === page.title)) this.draftTitles.set(file, { title: page.title, url: page.url });
	}

	/** The next save can come before the site is read again. */
	private followTitle(store: SiteStore, file: string, to: string, title: string, url?: string): void {
		this.draftTitles.delete(file);
		this.draftTitles.set(path.join(store.root, to), { title, url });
	}

	/** Names a saved draft after its title. Pages outside a drafts folder and names that someone picked stay as they are. */
	async nameDraft(store: SiteStore, file: string): Promise<void> {
		// An open confirmation shows the path, and saving a draft online names it too
		if (this.plan?.file === file || !store.config || !fs.existsSync(file) || !draftFolderOf(store.sourceOf(file), store.types)) return;

		// The links to a page are only known once the site was read with it, and can be old ones right after another rename
		await store.ready();

		if (!store.pageFor(file)) await store.refresh();

		const document = await vscode.workspace.openTextDocument(file);

		// Saving comes back here
		if (document.isDirty) return;

		const source = store.sourceOf(file);
		const pending = await this.pendingLinks(store, source);
		const { to, links, url } = await this.nameFor(store, file, document.getText(), pending);

		// It can have been changed, or a confirmation opened, in the meantime
		if (to === source || document.isDirty || this.cardFor(file)) return;

		const title = String(getField(readFrontMatter(document.getText())?.data ?? {}, ["title"]) ?? "");
		const updated: LinkChange[] = [];
		const steps: Step[] = links.map((link) => linkStep(link, store.config!, () => updated.push(link)));

		await changePage(this.hostFor(store, file), source, to, (text) => text, steps);
		this.followTitle(store, file, to, title, url);

		if (store.remote) {
			await this.rememberLinks(store, { source, to, pending }, updated.filter((link) => link.sends));
		}

		void store.refresh();
	}

	/** The path that fits the title of a draft, and the links that have to change with it. */
	private async nameFor(store: SiteStore, file: string, text: string, pending: PendingLink[]): Promise<{ to: string; links: LinkChange[]; url?: string }> {
		const source = store.sourceOf(file);
		const page = store.pageFor(file);
		const matter = readFrontMatter(text);
		const data = matter?.data ?? {};
		const stay = { to: source, links: [] };

		if (matter?.error || (getField(data, ["draft"]) ?? page?.status === "draft") !== true) return stay;

		this.noteTitle(store, file);

		const title = String(getField(data, ["title"]) ?? "");
		const names = await fs.promises.readdir(path.join(store.root, path.posix.dirname(movedPath(source))));
		const before = this.draftTitles.get(file);
		const to = titledDraftPath(source, store.types, title, before?.title ?? "", names);

		if (to === source) {
			// From here on the name follows this title
			if (path.posix.basename(movedPath(source), path.posix.extname(source)) === slugify(title)) this.draftTitles.set(file, { title, url: before?.url });

			return stay;
		}

		const linking = new Set(page && store.links.linksTo(page).map((item) => item.page));
		const links: LinkChange[] = [...linking]
			.filter((other) => replaceLinks(other.body, source, to, other, store.config) !== undefined)
			.map((other) => ({ page: other, from: source, to, sends: true }));
		const old = before?.url;
		const oldName = old?.split("/").filter(Boolean).pop()?.toLowerCase();
		// Hugo can have read the new title already, so links to the old address may not lead anywhere now
		const byAddress = !old || !oldName ? [] : store.pages.filter((other) => other.file !== file
			&& (oldName.includes("%") || other.body.includes("%") || other.body.toLowerCase().includes(oldName))
			&& replaceLinks(other.body, old, old, other, store.config) !== undefined);
		let url: string | undefined;

		if (old && byAddress.length > 0) {
			url = (await predictPage(hugoPath(), store.root, store.config!, to, text))?.url;

			if (url && !sameUrl(old, url)) {
				for (const other of byAddress) links.push({ page: other, from: old, to: url, sends: true });
			}
		}

		// The new name can wait until other work in a page that has to go along is sent
		return (await this.unfinishedLinks(store, links, pending)).size > 0 ? stay : { to, links, url };
	}

	private hostFor(store: SiteStore, file: string): EditorHost {
		return new EditorHost(store, file, (from, to) => this.rememberMoves(store, [[from, to]]));
	}

	/** What publishing would do to the live address, when the confirmation for that is open. */
	addressChange(file: string): AddressChange | undefined {
		return this.plan?.file === file ? this.plan.result?.addressChange : undefined;
	}

	/** Looks at the address again, as the page would be after what the confirmation is for. */
	checkAddress(store: SiteStore, document: vscode.TextDocument): Promise<AddressChange | undefined> {
		const result = this.plan?.file === document.uri.fsPath ? this.plan.result : undefined;

		return this.addresses.check(store, document, result?.addressChange && result);
	}

	cardFor(file: string): CardState | undefined {
		return this.plan?.file === file ? describe(this.plan) : undefined;
	}

	/** Opens the confirmation for a page. */
	async start(store: SiteStore, file: string, mode: CardMode, day?: string): Promise<void> {
		await store.ready();

		const { zone } = store;
		const today = dayIn(new Date(), zone);
		const page = store.pageFor(file);

		// A draft doesn't have to be ready for the site
		if ((mode === "send" || mode === "update") && page?.status === "draft") mode = "save";

		if (mode === "revert" && page?.status === "draft") {
			void vscode.window.showInformationMessage("This page is already a draft.");

			return;
		}

		// One that is still in the drafts folder, such as after undoing that it moved, has no place on the site yet
		if (mode === "publish" && page?.status === "published" && !draftFolderOf(page.source, store.types)) {
			void vscode.window.showInformationMessage("This page is already published.");

			return;
		}

		const plan: Plan = { store, file, mode, day: today, time: timeIn(new Date(), zone), suggested: false, busy: true };

		if (mode === "schedule") {
			const type = store.typeFor(file);
			// A draft can be pencilled in for a day
			const date = page?.status === "scheduled" ? page.publishDate : page && store.pencilOf(page) ? page.date : undefined;
			const own = page && date && postDay(page, date, zone) >= today ? date : undefined;
			const rhythm = store.rhythmOf(type);
			const free = rhythm && nextFreeDay(rhythm, new Set(plannedDays(type?.pages ?? [], zone).keys()), today);

			plan.suggested = !day && !own && free !== undefined;
			plan.day = day ?? (page && own ? postDay(page, own, zone) : free ?? addDays(today, 1));
			plan.time = page && own && !isDayOnly(page, own) ? timeIn(new Date(own), zone) : store.usualTime(type);
		}

		this.plan = plan;
		this.changed.fire();
		await this.calculate(plan);
	}

	cancel(): void {
		if (this.plan?.busy && this.plan.result) return;

		this.plan = undefined;
		this.changed.fire();
	}

	/** Uses another date or path. */
	async adjust(change: { day?: string; time?: string; path?: string }): Promise<void> {
		const { plan } = this;

		if (!plan) return;

		if (change.day && isDay(change.day)) {
			plan.suggested = plan.suggested && change.day === plan.day;
			plan.day = change.day;
		}

		if (isTime(change.time)) plan.time = change.time;

		if (change.path !== undefined) {
			const written = change.path.trim().replace(/^\/+/, "");
			const typed = written && path.posix.normalize(written);

			plan.customPath = typed && typed !== plan.result?.to ? typed : plan.customPath;
		}

		await this.calculate(plan);
	}

	/** Works everything out again after the page was edited. */
	async refresh(file: string): Promise<void> {
		if (this.plan?.file === file && !this.plan.busy) await this.calculate(this.plan);
	}

	private async calculate(plan: Plan): Promise<void> {
		const calculation = ++this.calculations;

		plan.busy = true;
		plan.error = undefined;
		plan.notice = undefined;
		this.changed.fire();

		try {
			const result = await this.workOut(plan);

			// The date or time was changed again in the meantime
			if (calculation !== this.calculations) return;

			plan.result = result;
		} catch (err) {
			if (calculation !== this.calculations) return;

			plan.result = undefined;
			plan.error = err instanceof EditError ? `The front matter needs fixing first. ${err.message}` : errorText(err);
			this.log.error(errorText(err));
		}

		plan.busy = false;

		if (this.plan === plan) this.changed.fire();
	}

	private async workOut(plan: Plan): Promise<Result> {
		const { store, file, mode } = plan;
		const { config } = store;
		const type = store.typeFor(file);

		if (!config || !type) throw store.error ?? new Error("Hugo hasn't read this site yet.");

		const document = await vscode.workspace.openTextDocument(file);
		const text = document.getText();
		const matter = readFrontMatter(text);

		if (matter?.error) throw new EditError(matter.error.message);

		const data = matter?.data ?? {};
		const source = store.sourceOf(file);
		const page = store.pageFor(file);
		const { zone } = store;
		const title = String(getField(data, ["title"]) ?? "").trim();
		const date = mode === "schedule" ? pickedDate(plan.day, plan.time, zone) : mode === "publish" ? new Date() : new Date(page?.publishDate ?? Date.now());
		const inFolder = draftFolderOf(source, store.types) !== undefined;
		let force = false;
		let change = (current: string): string => {
			if (mode === "publish" || mode === "schedule") return publishText(current, readFrontMatter(current)?.data ?? {}, type, config, date, force, zone);

			return mode === "revert" ? draftText(current, type, type.draftMode.kind === "folder") : current;
		};
		const written = getField(readFrontMatter(change(text))?.data ?? {}, [type.dateField]);
		const day = typeof written === "string" ? written.slice(0, 10) : dayIn(date, zone);
		let to = source;

		if (mode === "publish" || mode === "schedule") to = publishedPath(source, type, store.types, title || "untitled", day, page?.date?.slice(0, 10));

		if (mode === "revert") to = draftPath(source, type, page?.date?.slice(0, 10));

		if (plan.customPath && (mode === "publish" || mode === "schedule" || mode === "revert")) to = plan.customPath;

		if (!isInside(path.join(store.root, config.contentDir), path.join(store.root, to)) || !/\.\w+$/.test(to)) {
			throw new Error(`The path has to be a file inside ${config.contentDir}/.`);
		}

		let address = await predictPage(hugoPath(), store.root, config, to, change(text));

		if ((mode === "publish" || mode === "schedule") && address?.draft) {
			// A parent page marks the whole section as drafts, so this page has to say it isn't
			force = true;
			change = (current) => publishText(current, readFrontMatter(current)?.data ?? {}, type, config, date, true, zone);
			address = await predictPage(hugoPath(), store.root, config, to, change(text));
		}

		// Fixing a typo in an old page shouldn't have to wait for a field it never had
		const rules = store.rulesFor(type);
		const checks: Check[] = mode === "revert" || mode === "save"
			? []
			: checkPage({ file, data, body: matter ? text.slice(matter.bodyStart) : text, bodyStart: matter?.bodyStart ?? 0, type, pages: store.pages, root: store.root, config, date, links: store.links, rules: mode === "publish" || mode === "schedule" ? rules : { required: [], recommended: [...rules.required, ...rules.recommended] } });
		const notes: string[] = [];

		if (to !== source && fs.existsSync(path.join(store.root, movedPath(to)))) checks.unshift({ message: `There is already a file at ${to}. Change the path.`, blocks: true });

		if (to !== source && isBundleFile(source) && !isBundleFile(to) && (await fs.promises.readdir(path.dirname(file))).length > 1) {
			checks.unshift({ message: `This page has other files in its folder, which would stay behind. End the path with /${path.posix.basename(source)}.`, blocks: true });
		}

		if ((mode === "publish" || mode === "schedule") && !address) checks.unshift({ message: `Hugo doesn't see a page at ${to}, so it won't appear. Check the path.` });

		const twin = address?.url && mode !== "revert" && mode !== "save" && store.pages.find((item) => item.url && item.file !== file && item.status !== "draft" && sameUrl(item.url, address.url));

		if (twin) checks.unshift({ message: `Another page already has this address: ${displayTitle(twin)}`, blocks: true });

		// A date without a time starts at midnight UTC, which can still be hours away
		if (mode === "publish" && address?.status === "scheduled") checks.push({ message: "Hugo still sees this date as the future, so the page appears once the site is built later today." });

		if (mode === "save" && address && address.status !== "draft") checks.push({ message: "This page isn't a draft anymore. Publish it instead.", blocks: true });

		if (mode !== "save" && address?.status === "expired") checks.push({ message: "The expiry date has passed, so this page won't appear." });

		if (mode === "schedule" && address?.status === "scheduled" && address.expiryDate && new Date(address.expiryDate) <= date) checks.push({ message: "The expiry date comes before this one, so this page won't appear." });

		if ((mode === "update" || mode === "send") && inFolder) checks.unshift({ message: "This page is still in the drafts folder. Use Publish, which moves it to where it belongs.", blocks: true });

		const isPublishing = mode === "publish" || mode === "schedule";
		const found = isPublishing || (mode === "update" && !inFolder) ? await this.addresses.check(store, document, isPublishing ? { to, change } : undefined) : undefined;
		const addressChange = found && !found.kept ? found : undefined;

		if (addressChange) checks.unshift({ message: `This changes the page's address, which is ${addressChange.live} on the site now. Choose what to do with the old one first.`, blocks: true });

		let changeWithToday: Result["changeWithToday"];

		if (mode === "update" && type.section === "" && page?.kind === "page") {
			const withToday = (current: string): string => todayText(current, readFrontMatter(current)?.data ?? {}, type, config, new Date(), zone) ?? current;
			const dated = withToday(text);

			// The date can be part of the address, which has to stay the same
			if (dated !== text && sameUrl((await predictPage(hugoPath(), store.root, config, source, dated))?.url ?? "", address?.url ?? "")) changeWithToday = withToday;
		}

		const links: LinkChange[] = [];
		const pending = await this.pendingLinks(store, source);

		if (mode === "save") {
			const named = await this.nameFor(store, file, text, pending);

			({ to } = named);
			links.push(...named.links);
		}

		if ((mode === "schedule" || mode === "publish") && page?.status === "scheduled" && page.url && address?.url && !sameUrl(page.url, address.url)) {
			for (const other of store.pages) {
				if (other.file !== file && replaceLinks(other.body, page.url, address.url, other, config) !== undefined) links.push({ page: other, from: page.url, to: address.url, sends: true });
			}

			const named = to === source ? [] : store.links.linksTo(page).filter(({ link }) => link.kind === "ref" || /\.(?:md|markdown)(?:[?#]|$)/i.test(link.destination)).map((item) => displayTitle(item.page));

			// These name the file, so a new address alone doesn't break them
			if (named.length > 0) checks.push({ message: `Links to this page by its file name, which changes. Check them after this: ${[...new Set(named)].join(", ")}` });

			if (links.length > 0) notes.push(`Links to it are updated in ${links.map((link) => displayTitle(link.page)).join(", ")}.`);
		}

		for (const other of await this.unfinishedLinks(store, links, pending)) {
			checks.unshift({ message: `“${other}” links to this page and has other changes that weren't sent. Send or undo those first, so they don't go along.`, blocks: true });
		}

		const heldImages = await this.sharedImages(store, file, text);

		for (const image of heldImages) notes.push(`${path.basename(image)} was changed and other pages use it too, so it isn't sent. Use Source Control to send it.`);

		if (mode === "revert" && await this.addresses.live(store, file)) notes.push("Links to this page stop working once the site is next built.");

		if (mode === "save" && await this.isOnline(store, source)) notes.push("The site has a version of this page that isn't a draft. Saving this one takes it off the site.");

		if (mode === "schedule") {
			const problem = clockProblem(plan.day, plan.time, zone);

			if (problem) notes.push(problem);

			// Without a time in its date, Hugo decides when the day starts
			const live = address?.publishDate ? new Date(address.publishDate) : date;

			if (Math.abs(live.getTime() - date.getTime()) >= 60_000) notes.push(`Dates on this site have no time, so Hugo includes this page from ${namedDay(dayIn(live, zone))} at ${timeIn(live, zone)}.`);

			notes.push(...this.buildNotes(plan, live));
		}

		if (inFolder && !title && mode !== "revert") to = source;

		const isElsewhere = store.remote && await fileElsewhere(store.remote, [file, path.join(store.root, to)]).catch(() => file) !== undefined;
		const remote = isElsewhere ? undefined : store.remote;

		if (isElsewhere) checks.unshift({ message: "This page isn't in the Git repository of the site but in one of its own, so it can't be sent from here. Use Source Control to send it.", blocks: mode === "update" || mode === "send" || mode === "save" });

		const commits = remote ? await waitingCommits(remote) : [];
		const { files, gone } = await this.filesToSend(store, remote, { source, to, text: change(text), links, pending, heldImages });
		const buildNote = remote && this.buildNote(store, mode, files);

		if (buildNote) notes.push(buildNote);

		return { remote, source, to, date, change, changeWithToday, address, addressChange: isPublishing ? addressChange : undefined, links, pending, heldImages, files, gone, commits, checks, notes, title };
	}

	/** Whether a version that isn't a draft was sent before, here or where the page used to be. */
	private async isOnline(store: SiteStore, source: string): Promise<boolean> {
		if (!store.remote) return false;

		for (const old of [source, ...this.movedFrom(store, source)]) {
			const text = await sentText(store.remote, path.join(store.root, old));

			if (text !== undefined && getField(readFrontMatter(text)?.data ?? {}, ["draft"]) !== true) return true;
		}

		return false;
	}

	/** Where a page was before it moved, for as long as the site doesn't know about the move. */
	movedFrom(store: SiteStore, source: string): string[] {
		return this.moves(store)[source] ?? [];
	}

	private moves(store: SiteStore): Moves {
		return this.state.get<Moves>(`${MOVED_KEY}:${store.root}`) ?? {};
	}

	private async rememberMoves(store: SiteStore, renames: [from: string, to: string][]): Promise<void> {
		if (!store.remote || renames.length === 0) return;

		const links = { ...this.allLinks(store) };

		// Pages that go along with this one still do after someone else moved it
		for (const [from, to] of renames) {
			if (!links[from]) continue;

			links[to] = links[from];
			delete links[from];
		}

		await Promise.all([
			this.state.update(`${MOVED_KEY}:${store.root}`, followMoves(this.moves(store), renames)),
			this.state.update(`${LINKS_KEY}:${store.root}`, links),
		]);
	}

	/** Remembers a file or folder that VS Code moved, as people also rename pages in the Explorer and undo what this extension did. */
	async noteRename(store: SiteStore, from: string, to: string): Promise<void> {
		if (!isInside(store.root, from)) return;

		const inFolder = fs.statSync(to, { throwIfNoEntry: false })?.isDirectory() ? fs.readdirSync(to, { recursive: true, encoding: "utf8" }) : [""];
		const renames = inFolder
			.map((name): [string, string] => [store.sourceOf(path.join(from, name)), store.sourceOf(path.join(to, name))])
			.filter(([, source]) => /\.(?:md|markdown)$/i.test(source));

		// Without waiting, or a page that is sent right now would be remembered after that
		if (!store.config) await store.ready();

		await this.rememberMoves(store, renames);
	}

	private async forgetMoves(store: SiteStore, sent: string[]): Promise<void> {
		const others = Object.entries(this.moves(store)).filter(([name]) => !sent.includes(name));

		await this.state.update(`${MOVED_KEY}:${store.root}`, Object.fromEntries(others));
	}

	/** Everything Git has in the old places of a page, which goes from the site when the page is sent. */
	private async leftBehind(store: SiteStore, remote: Remote, source: string, to: string): Promise<string[]> {
		const exists = (name: string): boolean => fs.existsSync(path.join(store.root, name));
		const old: string[] = [];

		for (const place of [source, ...this.movedFrom(store, source)]) {
			// Something new can be in the old place by now, which isn't part of this page
			if (place === to || (place !== source && exists(place))) continue;

			old.push(place);

			// The other files of a bundle move along with it, unless someone only moved the page
			if (isBundleFile(place) && (place === source ? isBundleFile(to) : !exists(movedPath(place)))) old.push(movedPath(place));
		}

		return (await trackedFiles(remote, store.root, old.map((name) => path.join(store.root, name)))).map((file) => store.sourceOf(file));
	}

	/** Every file that goes along, in the order that matters to people. Nothing else may be sent. */
	private async filesToSend(store: SiteStore, remote: Remote | undefined, plan: Pick<Result, "source" | "to" | "links" | "pending" | "heldImages"> & { text: string }): Promise<Pick<Result, "files" | "gone">> {
		if (!remote) return { files: [], gone: [] };

		const { source, to, text } = plan;
		const isOnlineAt = (name: string): boolean => store.online.has(path.join(store.root, name.normalize("NFC"))) || store.online.has(path.join(store.root, name));
		const earlier = [source, ...this.movedFrom(store, source)];
		const from = isOnlineAt(to) ? to : earlier.find(isOnlineAt);
		const files: FileChange[] = [{ name: to, change: !from ? "new" : from === to ? "changed" : "moved", from, text }];
		const add = (file: FileChange): void => {
			if (!files.some((item) => item.name === file.name)) files.push(file);
		};

		if (isBundleFile(source) && (from !== to || to !== source)) {
			// A bundle moves as a whole folder
			const dir = path.posix.dirname(source);
			const names = (await fs.promises.readdir(path.join(store.root, dir), { recursive: true }).catch(() => [])).map(toPosix)
				.filter((name) => path.posix.join(dir, name) !== source && fs.statSync(path.join(store.root, dir, name)).isFile());
			const targetOf = (name: string): string => path.posix.join(path.posix.dirname(to), name);
			const ignored = await ignoredFiles(remote, names.map((name) => path.join(store.root, targetOf(name))));

			for (const name of names) {
				const target = targetOf(name);
				const old = [to, ...earlier].map((item) => path.posix.join(path.posix.dirname(item), name)).find(isOnlineAt);

				if (!old && ignored.has(path.join(store.root, target))) continue;

				// It can be back where it was without any changes
				if (old === target && await isSent(remote, path.join(store.root, dir, name), path.join(store.root, target))) continue;

				add({ name: target, change: !old ? "new" : old === target ? "changed" : "moved", from: old });
			}
		}

		const matter = readFrontMatter(text);
		const images = imagesOf(store, path.join(store.root, source), matter ? text.slice(matter.bodyStart) : text, matter?.data ?? {})
			.filter((image) => !plan.heldImages.has(image) && !(isBundleFile(source) && isInside(path.dirname(path.join(store.root, source)), image) && to !== source));

		for (const [image, { isNew }] of await changedFiles(remote, images)) {
			const name = store.sourceOf(image);

			add({ name, change: isNew ? "new" : "changed", from: isNew ? undefined : name });
		}

		for (const link of plan.links) {
			if (!link.sends) continue;

			const current = (await vscode.workspace.openTextDocument(link.page.file)).getText();
			const start = readFrontMatter(current)?.bodyStart ?? 0;

			add({ name: link.page.source, change: "changed", from: link.page.source, text: current.slice(0, start) + (replaceLinks(current.slice(start), link.from, link.to, link.page, store.config) ?? current.slice(start)) });
		}

		for (const link of plan.pending) add({ name: link.source, change: "changed", from: link.source });

		const gone = (await this.leftBehind(store, remote, source, to)).filter((name) => !files.some((item) => item.name === name));

		for (const name of gone) {
			if (isOnlineAt(name) && !files.some((item) => item.from === name)) add({ name, change: "removed", from: name });
		}

		return { files, gone };
	}

	/** Says when sending does something else than people may expect. */
	private buildNote(store: SiteStore, mode: CardMode, files: FileChange[]): string | undefined {
		if (!store.remote) return undefined;

		const prefix = toPosix(path.relative(store.remote.top, fs.realpathSync(store.root)));
		const builds = startsBuild(store.builds, store.remote.branch, files.flatMap((file) => [file.name, file.from ?? file.name]).map((name) => path.posix.join(prefix, name)));

		if (builds === undefined) return undefined;

		if (mode === "save") return builds ? "This also builds the site, but the draft stays off it." : "This doesn't build the site.";

		return builds || mode === "schedule" ? undefined : `Sending to ${store.remote.branch} doesn't build the site, so this appears after the next build.`;
	}

	/** Shows what sending changes in a file. */
	async showDiff(index: number): Promise<void> {
		const { plan } = this;
		const file = plan?.result?.files[index];

		if (!plan || !file) return;

		const { store } = plan;
		// Images and other files in the folder still are where they were
		const current = [file.name, file.from ?? file.name].map((name) => path.join(store.root, name)).find((name) => fs.existsSync(name));

		if (file.text === undefined && !/\.(?:md|markdown|html?|txt|json|ya?ml|toml|csv|svg)$/i.test(file.name)) {
			if (current) await vscode.commands.executeCommand("vscode.open", vscode.Uri.file(current), { preview: false });

			return;
		}

		const before = file.from && store.remote ? await sentText(store.remote, path.join(store.root, file.from)) : undefined;
		const after = file.text ?? (current ? await fs.promises.readFile(current, "utf8") : "");
		const uriFor = (side: string, name: string, text: string): vscode.Uri => {
			const uri = vscode.Uri.from({ scheme: DIFF_SCHEME, path: `/${name}`, query: `${side}-${++this.diffs}` });

			this.diffTexts.set(uri.toString(), text);

			return uri;
		};

		// A preview tab could take the place of the page, and the panel follows the page
		await vscode.commands.executeCommand("vscode.diff", uriFor("before", file.from ?? file.name, before ?? ""), uriFor("after", file.name, after), `${path.posix.basename(file.name)}: what is sent`, { preview: false });
	}

	private allLinks(store: SiteStore): Record<string, PendingLink[]> {
		return this.state.get<Record<string, PendingLink[]>>(`${LINKS_KEY}:${store.root}`) ?? {};
	}

	private allLinksExcept(store: SiteStore, source: string): Record<string, PendingLink[]> {
		return Object.fromEntries(Object.entries(this.allLinks(store)).filter(([name]) => name !== source));
	}

	/** Pages whose link to this one was updated, for as long as the last commit still has the old link. */
	private async pendingLinks(store: SiteStore, source: string): Promise<PendingLink[]> {
		const { remote } = store;

		if (!remote) return [];

		const links = await Promise.all((this.allLinks(store)[source] ?? []).map(async (link) => {
			const file = path.join(store.root, link.source);

			return fs.existsSync(file) && linksTo(await committedText(remote, file), link.from, store, file) ? link : undefined;
		}));

		return links.filter((link) => link !== undefined);
	}

	/** Remembers which pages have to be sent along, as that can happen much later or fail the first time. */
	private async rememberLinks(store: SiteStore, result: Pick<Result, "source" | "to" | "pending">, updated: LinkChange[]): Promise<void> {
		const others = this.allLinksExcept(store, result.source);
		const links = new Map(result.pending.map((link) => [link.source, link]));

		for (const { page, from } of updated) {
			links.set(page.source, { source: page.source, from: links.get(page.source)?.from ?? from, hash: await hashOf(page.file) });
		}

		if (links.size > 0) others[result.to] = [...links.values()];

		await this.state.update(`${LINKS_KEY}:${store.root}`, others);
	}

	private async forgetLinks(store: SiteStore, source: string): Promise<void> {
		await this.state.update(`${LINKS_KEY}:${store.root}`, this.allLinksExcept(store, source));
	}

	/**
	 * Titles of pages that have to go along but hold other work that would go with them. Pages the site
	 * doesn't link from yet are marked to stay here instead.
	 */
	private async unfinishedLinks(store: SiteStore, links: LinkChange[], pending: PendingLink[]): Promise<Set<string>> {
		const { remote } = store;
		const found = new Set<string>();

		if (!remote) return found;

		const changed = await changedFiles(remote, [...links.map((link) => link.page.file), ...pending.map((link) => path.join(store.root, link.source))]);
		const titleOf = (file: string): string => {
			const page = store.pageFor(file);

			return page ? displayTitle(page) : path.basename(file);
		};

		for (const link of pending) {
			const file = path.join(store.root, link.source);

			if (changed.has(file) && await hashOf(file) !== link.hash) found.add(titleOf(file));
		}

		for (const link of links) {
			const { file, source } = link.page;
			const isDirty = vscode.workspace.textDocuments.some((document) => document.uri.fsPath === file && document.isDirty);
			const own = pending.some((item) => item.source === source);

			if (!isDirty && (own || !changed.has(file))) continue;

			if (own || linksTo(await committedText(remote, file), link.from, store, file)) {
				found.add(titleOf(file));
			} else {
				link.sends = false;
			}
		}

		return found;
	}

	/** Images of this page with changes that would also show up on other pages. */
	private async sharedImages(store: SiteStore, file: string, text: string): Promise<Set<string>> {
		if (!store.remote) return new Set();

		const matter = readFrontMatter(text);
		const own = bundleDir(file);
		const images = imagesOf(store, file, matter ? text.slice(matter.bodyStart) : text, matter?.data ?? {}).filter((image) => !own || !isInside(own, image));
		const changed = [...await changedFiles(store.remote, images)].filter(([, { isNew }]) => !isNew).map(([image]) => image);

		if (changed.length === 0) return new Set();

		const others = new Set(store.pages.filter((page) => page.file !== file && page.status !== "draft").flatMap((page) => imagesOf(store, page.file, page.body, page.data)));

		return new Set(changed.filter((image) => others.has(image)));
	}

	private buildNotes(plan: Plan, date: Date): string[] {
		if (date <= new Date()) return ["This date has passed, so the page goes live right away."];

		const build = nextBuild(plan.store.builds, date);

		if (build) {
			const { zone } = plan.store;

			return [`This appears with the build planned for ${namedDay(dayIn(build, zone))} at ${timeIn(build, zone)}. GitHub can start it hours late.`];
		}

		// Once is enough, as it's the same every time
		if (this.state.get(`${NO_BUILD_KEY}:${plan.store.root}`)) return [];

		return ["No scheduled build was found for this site. A scheduled page only appears when the site is next built after its date."];
	}

	/** Does what the confirmation describes. */
	async confirm(id: string): Promise<void> {
		const { plan } = this;

		if (!plan || plan.busy) return;

		const shown = scopeOf(plan.result);

		// The time and the page may have moved on since the card was shown
		await this.calculate(plan);

		const { result } = plan;

		if (plan.busy || !result || result.checks.some((check) => check.blocks)) return;

		if (scopeOf(result) !== shown) {
			plan.notice = "Something changed since this was shown. Check it once more.";
			this.changed.fire();

			return;
		}

		plan.busy = true;
		this.changed.fire();

		const { store, file, mode } = plan;
		const target = path.join(store.root, result.to);

		try {
			if (id !== "local" && result.remote) await checkBranch(result.remote);

			// The confirmation never offers this for a page that can't be sent
			if (id !== "local" && store.remote && !result.remote) throw new Error("This page can't be sent from here.");

			const updated: LinkChange[] = [];
			const change = id === "sendToday" ? result.changeWithToday ?? result.change : result.change;

			if (mode === "send") {
				// What was shown includes text that isn't saved yet
				await this.hostFor(store, file).save();
			} else {
				const steps = result.links.map((link) => linkStep(link, store.config!, () => updated.push(link)));

				// The confirmation belongs to the new path from here on
				await this.fold.keep(vscode.Uri.file(file), () => changePage(this.hostFor(store, file), result.source, result.to, change, steps));
			}

			if (result.to !== result.source) this.followTitle(store, file, result.to, result.title, result.address?.url);

			if (store.remote) await this.rememberLinks(store, result, updated.filter((link) => link.sends));

			if (mode === "schedule") await this.state.update(`${NO_BUILD_KEY}:${store.root}`, true);

			this.plan = undefined;
			this.changed.fire();

			const sent = id !== "local" && await this.send(store, target, result, mode);

			this.addresses.forget(file);
			await store.refresh();
			this.changed.fire();

			if (sent || id === "local") void this.report(store, mode, result, sent);
		} catch (err) {
			plan.busy = false;
			plan.error = errorText(err);
			this.log.error(plan.error);
			await store.refresh();
			this.changed.fire();
		}
	}

	private async send(store: SiteStore, target: string, result: Result, mode: CardMode): Promise<boolean> {
		const { remote } = result;

		if (!remote) return false;

		// Exactly what the confirmation listed
		const names = [...result.files.map((item) => item.name), ...result.gone];

		try {
			await vscode.window.withProgress(
				{ location: vscode.ProgressLocation.Notification, title: mode === "save" ? "Saving the draft…" : `Sending “${result.title || "page"}” to the site…` },
				() => send(remote, names.map((name) => path.join(store.root, name)), messageFor(mode, result, store.typeFor(target), store.zone)),
			);
			await this.forgetMoves(store, names);
			await this.forgetLinks(store, result.to);

			return true;
		} catch (err) {
			this.log.error(errorText(err));

			const conflict = err instanceof SendError && err.conflict;

			void vscode.window.showErrorMessage(
				`The page is ready on this computer, but it wasn't sent. ${errorText(err).split("\n")[0]}`,
				...conflict ? ["Open Source Control"] : ["Try Again"],
			).then((choice) => {
				if (choice === "Open Source Control") void vscode.commands.executeCommand("workbench.view.scm");

				if (choice === "Try Again") void this.start(store, target, "send").then(() => this.confirm("send"));
			});

			return false;
		}
	}

	private async report(store: SiteStore, mode: CardMode, result: Result, sent: boolean): Promise<void> {
		const { zone } = store;
		const when = `${namedDay(dayIn(result.date, zone))} at ${timeIn(result.date, zone)}`;
		const done = {
			// A push doesn't mean the site was built
			publish: sent ? "Sent. It appears once the site is built" : "Published",
			schedule: `Scheduled for ${when}`,
			update: "Updated",
			send: "Sent",
			save: "Draft saved",
			revert: "Changed back to a draft",
		}[mode];
		const isLive = sent && mode !== "revert" && mode !== "save" && mode !== "schedule" && result.address?.status === "published" && result.address.permalink;
		const suffix = sent || !store.remote ? "." : ", only on this computer for now.";
		const choice = await vscode.window.showInformationMessage(`“${result.title || "Page"}”: ${done}${mode === "send" ? "." : suffix}`, ...isLive ? ["Open on the Live Site"] : []);

		if (choice && isLive) void vscode.env.openExternal(vscode.Uri.parse(isLive));
	}
}

/** What the confirmation promises. When it differs, it has to be shown again. */
function scopeOf(result: Result | undefined): string | undefined {
	return result && JSON.stringify([result.remote, result.to, result.address?.permalink, result.links.map((link) => [link.page.source, link.sends]), result.files.map((file) => [file.name, file.change]), result.commits, result.notes, result.checks.map((check) => check.message)]);
}

function imagesOf(store: SiteStore, file: string, body: string, data: Data): string[] {
	return imageReferences(body, data)
		.filter((image) => !isExternal(image.path))
		.map((image) => resolveImage(image.path, file, store.root, store.config!))
		.filter((image) => image !== undefined);
}

function linksTo(text: string | undefined, url: string, store: SiteStore, file: string): boolean {
	return text !== undefined && replaceLinks(text.slice(readFrontMatter(text)?.bodyStart ?? 0), url, url, store.pageFor(file), store.config) !== undefined;
}

async function hashOf(file: string): Promise<string> {
	return createHash("sha256").update(await fs.promises.readFile(file)).digest("hex");
}

function draftPath(source: string, type: ContentType, oldDay?: string): string {
	if (type.draftMode.kind === "inPlace" || source.startsWith(`${type.draftMode.folder}/`) || !source.startsWith(`${type.folder}/`)) return source;

	return `${type.draftMode.folder}/${ownName(source, type, oldDay)}${isBundleFile(source) ? `/${path.posix.basename(source)}` : path.posix.extname(source)}`;
}

function messageFor(mode: CardMode, result: Result, type: ContentType | undefined, zone: string): string {
	const kind = type?.singular.toLowerCase() ?? "page";
	const name = type?.section === "" ? `"${result.title}"` : `${shortDay(dayIn(result.date, zone))} ${kind}`;

	switch (mode) {
		case "schedule": return `Schedule ${name}${type?.section === "" ? " page" : ""}`;
		case "publish": return `Publish ${name}${type?.section === "" ? " page" : ""}`;
		case "revert": return `Change "${result.title}" back to a draft`;
		case "save": return result.title ? `Save draft "${result.title}"` : "Save a draft";
		case "send": return `Send "${result.title}"`;
		default: return `Edit the ${name}${type?.section === "" ? " page" : ""}`;
	}
}

/** Updates links in another page, leaving edits that aren't saved there unsaved. */
function linkStep(link: Result["links"][number], config: SiteConfig, onSaved: () => void): Step {
	let applied: Applied | undefined;
	let saved = false;

	return {
		async run() {
			const document = await vscode.workspace.openTextDocument(link.page.file);

			applied = await applyText(document, (text) => {
				const start = readFrontMatter(text)?.bodyStart ?? 0;
				const updated = replaceLinks(text.slice(start), link.from, link.to, link.page, config);

				saved = !document.isDirty;

				return updated === undefined ? text : text.slice(0, start) + updated;
			});

			if (!applied || !saved) return;

			if (!await document.save()) throw new Error(`The link in “${displayTitle(link.page)}” couldn't be saved.`);

			onSaved();
		},
		async undo() {
			const change = applied;

			if (!change) return;

			const document = await vscode.workspace.openTextDocument(link.page.file);

			await applyText(document, (text) => takeBack(text, change));

			if (saved && document.isDirty && !await document.save()) throw new Error(`“${displayTitle(link.page)}” couldn't be saved.`);
		},
	};
}

class EditorHost implements PublishHost {
	private document?: vscode.TextDocument;

	/** Calls onMoved right after a move, so the page never looks like it isn't online. */
	constructor(private readonly store: SiteStore, private file: string, private readonly onMoved: (from: string, to: string) => Promise<void>) {}

	exists(source: string): Promise<boolean> {
		return Promise.resolve(fs.existsSync(path.join(this.store.root, movedPath(source))));
	}

	async save(): Promise<void> {
		this.document = await vscode.workspace.openTextDocument(this.file);

		if (this.document.isDirty && !await this.document.save()) throw new Error("The page couldn't be saved.");
	}

	async apply(change: (text: string) => string): Promise<Applied | undefined> {
		this.document = await vscode.workspace.openTextDocument(this.file);

		return applyText(this.document, change);
	}

	async move(from: string, to: string): Promise<void> {
		// Moving through VS Code makes open tabs follow
		const edit = new vscode.WorkspaceEdit();
		// Only a bundle that stays one moves as a whole folder
		const asFolder = isBundleFile(from) && isBundleFile(to);
		const uri = (source: string): vscode.Uri => vscode.Uri.file(path.join(this.store.root, asFolder ? movedPath(source) : source));

		await vscode.workspace.fs.createDirectory(vscode.Uri.joinPath(uri(to), ".."));
		edit.renameFile(uri(from), uri(to), { overwrite: false });

		if (!await vscode.workspace.applyEdit(edit) || !fs.existsSync(uri(to).fsPath)) throw new Error("The page couldn't be moved.");

		// This only removes a folder that is empty now
		if (isBundleFile(from) && !asFolder) await fs.promises.rmdir(path.dirname(uri(from).fsPath)).catch(() => undefined);

		await this.onMoved(from, to);
		this.file = path.join(this.store.root, to);
		this.document = await vscode.workspace.openTextDocument(this.file);
	}
}

export function checkState(check: Check): CheckState {
	return { message: check.message, blocks: check.blocks ?? false, offset: check.offset, field: check.field?.join(".") };
}

function describe(plan: Plan): CardState {
	const { mode, result, store } = plan;
	const { zone } = store;
	const canSend = result?.remote !== undefined;
	const blocked = !result || result.checks.some((check) => check.blocks);
	const verb = { publish: "Publish", schedule: "Schedule", update: "Update", send: "Send", save: saveLabel(store.remote?.host), revert: "Back to Draft" }[mode];
	const isMove = store.pageFor(plan.file)?.status === "scheduled" && mode === "schedule";
	const label = isMove ? "Change Date" : verb;
	const checks = (result?.checks ?? []).map(checkState);
	const day = result && dayIn(result.date, zone);

	return {
		mode,
		heading: { publish: "Publish now?", schedule: isMove ? "Pick a new date" : "Pick a date", update: "Update the live page?", send: "Send to the site?", save: `Save this draft ${store.remote?.host ? `to ${store.remote.host}` : "online"}?`, revert: "Change back to a draft?" }[mode],
		busy: plan.busy,
		calendar: mode === "schedule"
			? { day: plan.day, time: plan.time, today: dayIn(new Date(), zone), suggested: plan.suggested, planned: Object.fromEntries(plannedDays(store.typeFor(plan.file)?.pages ?? [], zone)) }
			: undefined,
		when: result && day && mode !== "revert" && mode !== "save" ? `${namedDay(day).slice(0, 3)} ${longDay(day)} at ${timeIn(result.date, zone)} ${zoneName(result.date, zone)}` : undefined,
		address: mode === "revert" || mode === "save" ? undefined : result?.address?.permalink,
		path: result && mode !== "update" && mode !== "send" && mode !== "save" && (result.to !== result.source || plan.customPath)
			? { value: result.to, editable: true, moves: result.to !== result.source }
			: undefined,
		sends: result?.remote ? { to: `${result.remote.upstream}${result.remote.host ? ` on ${result.remote.host}` : ""}`, files: result.files.map(({ name, change }) => ({ name, change })), commits: result.commits } : undefined,
		notes: [...plan.notice ? [plan.notice] : [], ...result?.notes ?? []],
		checks,
		error: plan.error,
		confirm: blocked
			? []
			: mode === "update" || mode === "send" || mode === "save"
				? [
					{ id: "send", label: verb, primary: true },
					...result.changeWithToday ? [{ id: "sendToday", label: "Update with Today's Date", title: "Also sets the date of the page to today" }] : [],
				]
				: canSend
					? [{ id: "send", label: `${label} and Send`, primary: true }, { id: "local", label: "Only on This Computer" }]
					: [{ id: "local", label, primary: true }],
	};
}
