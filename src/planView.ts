import * as vscode from "vscode";
import { addDays, dateIn, Day, dayIn, namedDay, shortDay } from "./dates";
import { DateText, EditError, readFrontMatter, setField } from "./frontMatter";
import { newPost } from "./newPage";
import { isDouble, isOpen, makePlan, pencilledDay, Plan, Slot } from "./planner";
import { checkPage, dateLike, defaultTime } from "./publish";
import { displayTitle, postDay, SitePage } from "./site";
import { SiteManager, SiteStore } from "./siteStore";
import { applyText, statusIcon } from "./ui";

type Node =
	| { kind: "week"; id: string; label: string; children: Node[] }
	| { kind: "slot"; id: string; slot: Slot; parent: Node }
	| { kind: "page"; id: string; page: SitePage; day?: Day; double: boolean; parent: Node };

const MIME = "application/vnd.code.tree.hugomanager.plan";
const SKIPPED_KEY = "skippedDays";

export interface PlanActions {
	/** Opens the confirmation with a day filled in. */
	schedule(file: string, day: Day): Promise<void>;
	/** Opens a new page to write in. */
	open(file: string): Promise<void>;
}

/** The coming weeks for people who post on regular days. Planning only writes a date in a draft, which stays a draft. */
export class PlanView implements vscode.TreeDataProvider<Node>, vscode.TreeDragAndDropController<Node>, vscode.Disposable {
	readonly dragMimeTypes = [MIME];
	readonly dropMimeTypes = [MIME];
	private readonly changed = new vscode.EventEmitter<void>();
	readonly onDidChangeTreeData = this.changed.event;
	private readonly view: vscode.TreeView<Node>;
	private readonly disposables: vscode.Disposable[] = [this.changed];
	private roots: Node[] = [];

	constructor(private readonly sites: SiteManager, private readonly state: vscode.Memento, private readonly actions: PlanActions) {
		this.view = vscode.window.createTreeView("hugoManager.plan", { treeDataProvider: this, dragAndDropController: this });
		this.disposables.push(this.view, sites.onDidChange((store) => this.update(store)));
	}

	dispose(): void {
		vscode.Disposable.from(...this.disposables).dispose();
	}

	planOf(store: SiteStore): Plan | undefined {
		const type = store.mainType;

		return type && makePlan({
			pages: type.pages,
			drafts: store.pages.filter((page) => page.status === "draft" && page.kind === "page" && store.typeFor(page.file) === type),
			rhythm: store.rhythmOf(type),
			skipped: this.skipped(store),
			now: new Date(),
			zone: store.zone,
		});
	}

	private skipped(store: SiteStore): Set<Day> {
		return new Set(this.state.get<Day[]>(`${SKIPPED_KEY}:${store.root}`) ?? []);
	}

	private update(store: SiteStore): void {
		const plan = this.planOf(store);
		// Someone who posts now and then, without scheduling, never needs to see this
		const isUseful = plan !== undefined && (store.rhythmOf(store.mainType) !== undefined || plan.ahead > 0 || plan.weeks.some((week) => week.slots.some((slot) => slot.pencilled.length > 0)));

		void vscode.commands.executeCommand("setContext", "hugoManager.hasPlan", isUseful);
		this.roots = plan && isUseful ? this.build(store, plan) : [];
		this.view.message = plan?.coveredUntil ? `Planned until ${namedDay(plan.coveredUntil)}.` : plan?.nextOpen ? `Next open day: ${namedDay(plan.nextOpen)}.` : undefined;
		this.changed.fire();
	}

	private build(store: SiteStore, plan: Plan): Node[] {
		const today = dayIn(new Date(), store.zone);
		const roots: Node[] = [];

		plan.weeks.forEach((week, i) => {
			const root: Node = { kind: "week", id: `week:${week.start}`, label: i === 0 ? "This week" : i === 1 ? "Next week" : `Week of ${shortDay(week.start)}`, children: [] };

			for (const slot of week.slots) {
				const double = isDouble(slot);
				const pages = [...slot.live, ...slot.scheduled, ...slot.pencilled];

				if (pages.length === 0) {
					if (slot.day >= today) root.children.push({ kind: "slot", id: `slot:${slot.day}`, slot, parent: root });
				} else {
					root.children.push(...pages.map((page): Node => ({ kind: "page", id: `plan:${slot.day}:${page.source}`, page, day: slot.day, double, parent: root })));
				}
			}

			if (root.children.length > 0) roots.push(root);
		});

		if (plan.unplanned.length > 0) {
			const root: Node = { kind: "week", id: "unplanned", label: "Drafts without a day", children: [] };

			root.children = plan.unplanned.map((page): Node => ({ kind: "page", id: `plan::${page.source}`, page, double: false, parent: root }));
			roots.push(root);
		}

		return roots;
	}

	getChildren(node?: Node): Node[] {
		if (!node) return this.roots;

		return node.kind === "week" ? node.children : [];
	}

	getParent(node: Node): Node | undefined {
		return node.kind === "week" ? undefined : node.parent;
	}

	getTreeItem(node: Node): vscode.TreeItem {
		if (node.kind === "week") {
			const item = new vscode.TreeItem(node.label, vscode.TreeItemCollapsibleState.Expanded);

			item.id = node.id;

			return item;
		}

		if (node.kind === "slot") {
			const { slot } = node;
			const item = new vscode.TreeItem(slot.skipped ? "Skipped" : "Open");

			item.id = node.id;
			item.description = namedDay(slot.day);
			item.iconPath = new vscode.ThemeIcon(slot.skipped ? "circle-slash" : "circle-large-outline", new vscode.ThemeColor("disabledForeground"));
			item.contextValue = slot.skipped ? "skipped" : "open";
			item.command = { command: "hugoManager.fillDay", title: "Fill This Day", arguments: [node] };
			item.accessibilityInformation = { label: `${namedDay(slot.day)}, ${slot.skipped ? "skipped" : "open"}` };

			return item;
		}

		const { page, day, double } = node;
		const pencilled = page.status === "draft" && day !== undefined;
		const count = page.status === "published" ? 0 : this.checksFor(page);
		const notes = [double ? "2 posts on 1 day" : "", count > 0 ? `${count} to check` : ""].filter(Boolean);
		const item = new vscode.TreeItem(displayTitle(page));

		item.id = node.id;
		item.description = [day ? namedDay(day) : "", pencilled ? "pencilled in" : "", ...notes].filter(Boolean).join(" · ");
		item.iconPath = double ? new vscode.ThemeIcon("warning", new vscode.ThemeColor("list.warningForeground")) : statusIcon(page.status);
		item.contextValue = `plan.${pencilled ? "pencilled" : page.status}`;
		item.command = { command: "vscode.open", title: "Open", arguments: [vscode.Uri.file(page.file)] };
		item.tooltip = pencilled ? `${displayTitle(page)}\nStill a draft. It isn't published on this day unless you schedule it.` : displayTitle(page);
		item.accessibilityInformation = { label: [displayTitle(page), item.description].filter(Boolean).join(", ") };

		return item;
	}

	private checksFor(page: SitePage): number {
		const store = this.sites.current;
		const type = store?.typeFor(page.file);

		if (!store?.config || !type) return 0;

		return checkPage({ file: page.file, data: page.data, body: page.body, bodyStart: 0, type, pages: store.pages, root: store.root, config: store.config, date: new Date(page.publishDate ?? page.date ?? Date.now()), rules: store.rulesFor(type), links: store.links }).length;
	}

	// --- Changing the plan ---

	/** Asks what to do with a day nothing is on. */
	async fillDay(target?: unknown): Promise<void> {
		const store = this.sites.current;

		if (!store) return;

		const day = dayOf(target) ?? this.planOf(store)?.nextOpen;

		if (!day) return;

		const drafts = this.planOf(store)?.unplanned ?? [];
		const isSkipped = this.skipped(store).has(day);
		const picked = await vscode.window.showQuickPick(
			[
				{ label: "$(new-file) Start a new draft", id: "new" },
				{ label: isSkipped ? "$(circle-large-outline) Don't skip this day" : "$(circle-slash) Skip this day", id: "skip" },
				...drafts.length > 0 ? [{ label: "Drafts without a day", kind: vscode.QuickPickItemKind.Separator, id: "" }] : [],
				...drafts.map((page) => ({ label: displayTitle(page), id: "draft", page })),
			] as (vscode.QuickPickItem & { id: string; page?: SitePage })[],
			{ placeHolder: `What goes on ${namedDay(day)}?` },
		);

		if (!picked) return;

		if (picked.id === "skip") {
			await this.skip(day, !isSkipped);
		} else if (picked.page) {
			await this.pencil(store, picked.page.file, day);
		} else {
			const file = await newPost(store);

			if (!file) return;

			await this.pencil(store, file, day);
			await this.actions.open(file);
		}
	}

	async skip(target: unknown, value: boolean): Promise<void> {
		const store = this.sites.current;
		const day = dayOf(target);

		if (!store || !day) return;

		const today = dayIn(new Date(), store.zone);
		// Days that have passed don't matter anymore
		const days = [...this.skipped(store)].filter((item) => item >= today && item !== day);

		await this.state.update(`${SKIPPED_KEY}:${store.root}`, value ? [...days, day] : days);
		this.update(store);
	}

	/** Lets someone pick a day for a page from the list of open ones. */
	async planPage(target?: unknown): Promise<void> {
		const store = this.sites.current;
		const file = fileOf(target) ?? vscode.window.activeTextEditor?.document.uri.fsPath;
		const page = file && store?.pageFor(file);

		if (!store || !page) return;

		if (page.status === "scheduled") {
			await this.actions.schedule(page.file, postDay(page, page.publishDate!, store.zone));

			return;
		}

		if (page.status !== "draft") return;

		const today = dayIn(new Date(), store.zone);
		const slots = this.planOf(store)?.weeks.flatMap((week) => week.slots).filter((slot) => isOpen(slot, today)) ?? [];
		const days = slots.length > 0 ? slots.map((slot) => slot.day) : Array.from({ length: 14 }, (_, i) => addDays(today, i + 1));
		const picked = await vscode.window.showQuickPick(days.map((day) => ({ label: namedDay(day), day })), { placeHolder: `When do you want to post “${displayTitle(page)}”? It stays a draft` });

		if (picked) await this.pencil(store, page.file, picked.day);
	}

	/** Takes the day off a draft. */
	async release(target?: unknown): Promise<void> {
		const store = this.sites.current;
		const file = fileOf(target);
		const page = file && store?.pageFor(file);

		if (store && page && pencilledDay(page, store.zone, dayIn(new Date(), store.zone))) await this.pencil(store, page.file, undefined);
	}

	private async pencil(store: SiteStore, file: string, day: Day | undefined): Promise<void> {
		const type = store.typeFor(file);
		const document = await vscode.workspace.openTextDocument(file);
		const matter = readFrontMatter(document.getText());

		if (!type || !store.config || matter?.error) throw new EditError("The front matter needs fixing first.");

		const time = defaultTime(store.setting("schedule.defaultTime"), store.rhythmOf(type));
		const value = day && new DateText(dateLike(type, dateIn(day, time, store.zone), store.config, store.zone));
		const wasDirty = document.isDirty;

		await applyText(document, setField(document.getText(), [type.dateField], value));

		// Someone who is typing decides when to save
		if (!wasDirty && !await document.save()) throw new Error("The page couldn't be saved.");

		await store.refresh();
	}

	handleDrag(nodes: readonly Node[], data: vscode.DataTransfer): void {
		const files = nodes.filter((node) => node.kind === "page" && node.page.status !== "published").map((node) => (node as { page: SitePage }).page.file);

		if (files.length === 1) data.set(MIME, new vscode.DataTransferItem(files[0]));
	}

	async handleDrop(target: Node | undefined, data: vscode.DataTransfer): Promise<void> {
		const file = data.get(MIME)?.value as unknown;

		if (typeof file === "string") await this.move(file, target);
	}

	/** Puts a page on the day of another row. A scheduled page goes through the confirmation, as its file and links change too. */
	async move(file: string, target: unknown): Promise<void> {
		const store = this.sites.current;
		const page = store?.pageFor(file);
		const day = dayOf(target);

		if (!store || !page) return;

		if (page.status === "scheduled") {
			if (day && day !== postDay(page, page.publishDate!, store.zone)) await this.actions.schedule(file, day);
		} else if (page.status === "draft") {
			if (day && day < dayIn(new Date(), store.zone)) return;

			await this.pencil(store, file, day);
		}
	}
}

function dayOf(target: unknown): Day | undefined {
	if (typeof target === "string") return target;

	const node = target as Node | undefined;

	return node?.kind === "slot" ? node.slot.day : node?.kind === "page" ? node.day : undefined;
}

function fileOf(target: unknown): string | undefined {
	return target instanceof vscode.Uri ? target.fsPath : (target as { page?: SitePage } | undefined)?.page?.file;
}
