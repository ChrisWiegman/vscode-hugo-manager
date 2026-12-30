import * as fs from "fs";
import * as path from "path";
import * as vscode from "vscode";
import { Addresses } from "./addresses";
import { addDays, dayIn, isDay, isTime, localZone, longDay, namedDay, shortDay, timeIn } from "./dates";
import { FrontMatterFold } from "./fold";
import { EditError, getField, readFrontMatter } from "./frontMatter";
import { imageReferences, isExternal, resolveImage } from "./images";
import { CardMode, CardState, CheckState } from "./messages";
import { predictPage } from "./overlay";
import { Check, checkPage, defaultTime, draftText, findRhythm, nextBuild, nextFreeDay, pickedDate, plannedDays, publishedPath, publishText, replaceLinks, todayText } from "./publish";
import { sameUrl } from "./search";
import { send, SendError, sentText, waitingCommits } from "./send";
import { displayTitle, isBundleFile, isInside, Page, SitePage } from "./site";
import { hugoPath, SiteStore } from "./siteStore";
import { changePage, PublishHost, Step } from "./transaction";
import { ContentType, draftFolderOf, nameInPath } from "./types";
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
}

interface Result {
	source: string;
	to: string;
	date: Date;
	change: (text: string) => string;
	/** Also sets the date to today. Only for pages where that makes sense. */
	changeWithToday?: (text: string) => string;
	address?: Page;
	links: { page: SitePage; from: string; to: string }[];
	checks: Check[];
	notes: string[];
	title: string;
}

const NO_BUILD_KEY = "toldAboutBuilds";
const MOVED_KEY = "movedFrom";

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

	constructor(
		private readonly addresses: Addresses,
		private readonly fold: FrontMatterFold,
		private readonly state: vscode.Memento,
		private readonly log: vscode.LogOutputChannel,
	) {}

	dispose(): void {
		this.changed.dispose();
	}

	cardFor(file: string): CardState | undefined {
		return this.plan?.file === file ? describe(this.plan) : undefined;
	}

	/** Opens the confirmation for a page. */
	async start(store: SiteStore, file: string, mode: CardMode): Promise<void> {
		await store.ready();

		const zone = localZone();
		const today = dayIn(new Date(), zone);
		const page = store.pageFor(file);

		// A draft doesn't have to be ready for the site
		if (mode === "send" && page?.status === "draft") mode = "save";

		const plan: Plan = { store, file, mode, day: today, time: timeIn(new Date(), zone), suggested: false, busy: true };

		if (mode === "schedule") {
			const type = store.typeFor(file);
			const own = page?.status === "scheduled" && page.publishDate ? new Date(page.publishDate) : undefined;
			const rhythm = type && findRhythm(type.pages, zone);
			const free = rhythm && nextFreeDay(rhythm, new Set(plannedDays(type.pages, zone).keys()), today);

			plan.suggested = !own && free !== undefined;
			plan.day = own ? dayIn(own, zone) : free ?? addDays(today, 1);
			plan.time = own ? timeIn(own, zone) : defaultTime(vscode.workspace.getConfiguration("hugoManager", vscode.Uri.file(file)).get("schedule.defaultTime"), rhythm);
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
			const typed = change.path.trim().replace(/^\/+/, "");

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
		const zone = localZone();
		const title = String(getField(data, ["title"]) ?? "").trim();
		const date = mode === "schedule" ? pickedDate(plan.day, plan.time, zone) : mode === "publish" ? new Date() : new Date(page?.publishDate ?? Date.now());
		const inFolder = draftFolderOf(source, store.types) !== undefined;
		let force = false;
		let change = (current: string): string => {
			if (mode === "publish" || mode === "schedule") return publishText(current, readFrontMatter(current)?.data ?? {}, type, config, date, force);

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
			change = (current) => publishText(current, readFrontMatter(current)?.data ?? {}, type, config, date, true);
			address = await predictPage(hugoPath(), store.root, config, to, change(text));
		}

		const checks: Check[] = mode === "revert" || mode === "save"
			? []
			: checkPage({ file, data, body: matter ? text.slice(matter.bodyStart) : text, bodyStart: matter?.bodyStart ?? 0, type, pages: store.pages, root: store.root, config, date });
		const notes: string[] = [];

		if (to !== source && fs.existsSync(path.join(store.root, movedPath(to)))) checks.unshift({ message: `There is already a file at ${to}. Change the path.`, blocks: true });

		const twin = address?.url && mode !== "revert" && mode !== "save" && store.pages.find((item) => item.url && item.file !== file && item.status !== "draft" && sameUrl(item.url, address.url));

		if (twin) checks.unshift({ message: `Another page already has this address: ${displayTitle(twin)}`, blocks: true });

		// A date without a time starts at midnight UTC, which can still be hours away
		if (mode === "publish" && address?.status === "scheduled") checks.push({ message: "Hugo still sees this date as the future, so the page appears once the site is built later today." });

		if (mode === "save" && address && address.status !== "draft") checks.push({ message: "This page isn't a draft anymore. Publish it instead.", blocks: true });

		if (mode !== "save" && address?.status === "expired") checks.push({ message: "The expiry date has passed, so this page won't appear." });

		if (mode === "update" && await this.addresses.check(store, document).then((found) => found && !found.kept)) {
			checks.unshift({ message: "This changes the page's address. Choose what to do with the old one first.", blocks: true });
		}

		let changeWithToday: Result["changeWithToday"];

		if (mode === "update" && type.section === "" && page?.kind === "page") {
			const withToday = (current: string): string => todayText(current, readFrontMatter(current)?.data ?? {}, type, config, new Date()) ?? current;
			const dated = withToday(text);

			// The date can be part of the address, which has to stay the same
			if (dated !== text && sameUrl((await predictPage(hugoPath(), store.root, config, source, dated))?.url ?? "", address?.url ?? "")) changeWithToday = withToday;
		}

		const links: Result["links"] = [];

		if (mode === "schedule" && page?.status === "scheduled" && page.url && address?.url && !sameUrl(page.url, address.url)) {
			for (const other of store.pages) {
				if (other.file !== file && replaceLinks(other.body, page.url, address.url) !== undefined) links.push({ page: other, from: page.url, to: address.url });
			}

			if (links.length > 0) notes.push(`Links to it are updated in ${links.map((link) => displayTitle(link.page)).join(", ")}.`);
		}

		if (mode === "revert") notes.push("Links to this page stop working once the site is next built.");

		if (mode === "save" && await this.isOnline(store, source)) notes.push("The site has a version of this page that isn't a draft. Saving this one takes it off the site.");

		if (mode === "schedule") notes.push(...this.buildNotes(plan, date));

		if (inFolder && !title && mode !== "revert") to = source;

		if (store.remote) {
			const waiting = await waitingCommits(store.remote);

			if (waiting.length > 0) {
				notes.push(`${waiting.length === 1 ? "1 other change is" : `${waiting.length} other changes are`} waiting and will be sent too: ${waiting.slice(0, 3).join(", ")}${waiting.length > 3 ? "…" : ""}`);
			}
		}

		return { source, to, date, change, changeWithToday, address, links, checks, notes, title };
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
	private movedFrom(store: SiteStore, source: string): string[] {
		return this.moves(store)[source] ?? [];
	}

	private moves(store: SiteStore): Record<string, string[]> {
		return this.state.get<Record<string, string[]>>(`${MOVED_KEY}:${store.root}`) ?? {};
	}

	private async rememberMove(store: SiteStore, from: string, to: string): Promise<void> {
		const { [from]: earlier = [], ...others } = this.moves(store);

		await this.state.update(`${MOVED_KEY}:${store.root}`, { ...others, [to]: [...new Set([...earlier, from])].filter((source) => source !== to) });
	}

	private async forgetMove(store: SiteStore, source: string): Promise<void> {
		const others = Object.entries(this.moves(store)).filter(([name]) => name !== source);

		await this.state.update(`${MOVED_KEY}:${store.root}`, Object.fromEntries(others));
	}

	private buildNotes(plan: Plan, date: Date): string[] {
		if (date <= new Date()) return ["This date has passed, so the page goes live right away."];

		const build = nextBuild(plan.store.schedules, date);

		if (build) {
			const zone = localZone();

			return [`The site is built on a schedule, so this should appear around ${namedDay(dayIn(build, zone))} at ${timeIn(build, zone)}.`];
		}

		// Once is enough, as it's the same every time
		if (this.state.get(`${NO_BUILD_KEY}:${plan.store.root}`)) return [];

		return ["No scheduled build was found for this site. A scheduled page only appears when the site is next built after its date."];
	}

	/** Does what the confirmation describes. */
	async confirm(id: string): Promise<void> {
		const { plan } = this;

		if (!plan || plan.busy) return;

		// The time and the page may have moved on since the card was shown
		await this.calculate(plan);

		const { result } = plan;

		if (plan.busy || !result || result.checks.some((check) => check.blocks)) return;

		plan.busy = true;
		this.changed.fire();

		const { store, file, mode } = plan;
		const target = path.join(store.root, result.to);

		try {
			const updated: string[] = [];
			const change = id === "sendToday" ? result.changeWithToday ?? result.change : result.change;

			if (mode !== "send") {
				const steps = result.links.map((link) => linkStep(link, (changed) => updated.push(changed)));

				// The confirmation belongs to the new path from here on
				await this.fold.keep(vscode.Uri.file(file), () => changePage(new EditorHost(store, file), result.source, result.to, change, steps));
			}

			// Sending can come much later, and the old file has to go from the site then too
			if (result.to !== result.source && store.remote) await this.rememberMove(store, result.source, result.to);

			if (mode === "schedule") await this.state.update(`${NO_BUILD_KEY}:${store.root}`, true);

			this.plan = undefined;
			this.changed.fire();

			const sent = id !== "local" && await this.send(store, target, result, mode, updated);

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

	private async send(store: SiteStore, target: string, result: Result, mode: CardMode, updated: string[]): Promise<boolean> {
		if (!store.remote) return false;

		const text = await fs.promises.readFile(target, "utf8");
		const matter = readFrontMatter(text);
		const images = imageReferences(matter ? text.slice(matter.bodyStart) : text, matter?.data ?? {})
			.filter((image) => !isExternal(image.path))
			.map((image) => resolveImage(image.path, target, store.root, store.config!))
			.filter((file) => file !== undefined);
		// Something new can be in the old place by now, which isn't part of this page
		const before = this.movedFrom(store, result.to)
			.map((source) => path.join(store.root, movedPath(source)))
			.filter((old) => !fs.existsSync(old));
		const files = [target, ...before, ...images, ...updated, ...before.length > 0 && isBundleFile(target) ? [path.dirname(target)] : []];

		try {
			await vscode.window.withProgress(
				{ location: vscode.ProgressLocation.Notification, title: mode === "save" ? "Saving the draft…" : `Sending “${result.title || "page"}” to the site…` },
				() => send(store.remote!, files, messageFor(mode, result, store.typeFor(target))),
			);
			await this.forgetMove(store, result.to);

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
		const zone = localZone();
		const when = `${namedDay(dayIn(result.date, zone))} at ${timeIn(result.date, zone)}`;
		const done = {
			publish: "Published",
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

/** The part of a page that moves, which is the whole folder for a bundle. */
function movedPath(source: string): string {
	return isBundleFile(source) ? path.posix.dirname(source) : source;
}

function draftPath(source: string, type: ContentType, oldDay?: string): string {
	if (type.draftMode.kind === "inPlace") return source;

	const name = nameInPath(source.slice(type.folder.length + 1), oldDay);

	return `${type.draftMode.folder}/${name}${isBundleFile(source) ? `/${path.posix.basename(source)}` : path.posix.extname(source)}`;
}

function messageFor(mode: CardMode, result: Result, type: ContentType | undefined): string {
	const kind = type?.singular.toLowerCase() ?? "page";
	const name = type?.section === "" ? `"${result.title}"` : `${shortDay(dayIn(result.date, localZone()))} ${kind}`;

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
function linkStep(link: Result["links"][number], onSaved: (file: string) => void): Step {
	let before: string | undefined;
	let saved = false;

	return {
		async run() {
			const document = await vscode.workspace.openTextDocument(link.page.file);
			const text = document.getText();
			const start = readFrontMatter(text)?.bodyStart ?? 0;
			const updated = replaceLinks(text.slice(start), link.from, link.to);

			if (updated === undefined) return;

			before = text;
			saved = !document.isDirty;
			await applyText(document, text.slice(0, start) + updated);

			if (!saved) return;

			await document.save();
			onSaved(link.page.file);
		},
		async undo() {
			if (before === undefined) return;

			const document = await vscode.workspace.openTextDocument(link.page.file);

			await applyText(document, before);

			if (saved) await document.save();
		},
	};
}

class EditorHost implements PublishHost {
	private document?: vscode.TextDocument;

	constructor(private readonly store: SiteStore, private file: string) {}

	exists(source: string): Promise<boolean> {
		return Promise.resolve(fs.existsSync(path.join(this.store.root, movedPath(source))));
	}

	read(): string {
		return this.document!.getText();
	}

	async save(): Promise<void> {
		this.document = await vscode.workspace.openTextDocument(this.file);

		if (this.document.isDirty && !await this.document.save()) throw new Error("The page couldn't be saved.");
	}

	async apply(text: string): Promise<void> {
		this.document = await vscode.workspace.openTextDocument(this.file);
		await applyText(this.document, text);
	}

	async move(from: string, to: string): Promise<void> {
		// Moving through VS Code makes open tabs follow
		const edit = new vscode.WorkspaceEdit();
		const uri = (source: string): vscode.Uri => vscode.Uri.file(path.join(this.store.root, movedPath(source)));

		await vscode.workspace.fs.createDirectory(vscode.Uri.joinPath(uri(to), ".."));
		edit.renameFile(uri(from), uri(to), { overwrite: false });

		if (!await vscode.workspace.applyEdit(edit) || !fs.existsSync(uri(to).fsPath)) throw new Error("The page couldn't be moved.");

		this.file = path.join(this.store.root, to);
		this.document = await vscode.workspace.openTextDocument(this.file);
	}
}

function describe(plan: Plan): CardState {
	const { mode, result, store } = plan;
	const zone = localZone();
	const canSend = store.remote !== undefined;
	const blocked = !result || result.checks.some((check) => check.blocks);
	const verb = { publish: "Publish", schedule: "Schedule", update: "Update", send: "Send", save: saveLabel(store.remote?.host), revert: "Back to Draft" }[mode];
	const isMove = store.pageFor(plan.file)?.status === "scheduled" && mode === "schedule";
	const label = isMove ? "Change Date" : verb;
	const checks = (result?.checks ?? []).map((check): CheckState => ({ message: check.message, blocks: check.blocks ?? false, offset: check.offset, field: check.field?.join(".") }));
	const day = result && dayIn(result.date, zone);

	return {
		mode,
		heading: { publish: "Publish now?", schedule: isMove ? "Pick a new date" : "Pick a date", update: "Update the live page?", send: "Send to the site?", save: `Save this draft ${store.remote?.host ? `to ${store.remote.host}` : "online"}?`, revert: "Change back to a draft?" }[mode],
		busy: plan.busy,
		calendar: mode === "schedule"
			? { day: plan.day, time: plan.time, today: dayIn(new Date(), zone), suggested: plan.suggested, planned: Object.fromEntries(plannedDays(store.typeFor(plan.file)?.pages ?? [], zone)) }
			: undefined,
		when: result && day && mode !== "revert" && mode !== "save" ? `${namedDay(day).slice(0, 3)} ${longDay(day)} at ${timeIn(result.date, zone)}` : undefined,
		address: mode === "revert" || mode === "save" ? undefined : result?.address?.permalink,
		path: result && mode !== "update" && mode !== "send" && mode !== "save" && (result.to !== result.source || plan.customPath)
			? { value: result.to, editable: true, moves: result.to !== result.source }
			: undefined,
		notes: result?.notes ?? [],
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
