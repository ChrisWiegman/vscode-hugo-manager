import * as path from "path";
import * as vscode from "vscode";
import { longDay, monthName, namedDay, shortDay } from "./dates";
import { sameUrl } from "./search";
import { displayTitle, isBundleFile, postDay, SitePage } from "./site";
import { activeFile, SiteManager, SiteStore } from "./siteStore";
import { ContentType, newestFirst } from "./types";
import { backupText, movedTo, statusIcon, statusLabel } from "./ui";

interface Group {
	kind: "group";
	id: string;
	label: string;
	description?: string;
	open: boolean;
	type?: ContentType;
	children: Node[];
	parent?: Group;
}

interface Leaf {
	kind: "page";
	id: string;
	page: SitePage;
	/** Text beside the title. */
	date: string;
	isPinned?: boolean;
	parent?: Group;
}

type Node = Group | Leaf;

const LONG_LIST = 50;

/** The content of the site, arranged the way visitors see it. */
export class ContentTree implements vscode.TreeDataProvider<Node>, vscode.Disposable {
	private readonly changed = new vscode.EventEmitter<void>();
	readonly onDidChangeTreeData = this.changed.event;
	private readonly view: vscode.TreeView<Node>;
	private readonly disposables: vscode.Disposable[] = [this.changed];
	private roots: Node[] = [];
	private leaves = new Map<string, Leaf>();

	constructor(private readonly sites: SiteManager, private readonly state: vscode.Memento) {
		this.view = vscode.window.createTreeView("hugoManager.content", { treeDataProvider: this, showCollapseAll: true });
		this.disposables.push(
			this.view,
			sites.onDidChange((store) => this.update(store)),
			vscode.window.tabGroups.onDidChangeTabs(() => void this.highlight()),
			vscode.window.onDidChangeActiveTextEditor(() => void this.highlight()),
			this.view.onDidChangeVisibility(() => void this.highlight()),
			vscode.workspace.onDidRenameFiles((event) => void this.movePins(event)),
		);
	}

	dispose(): void {
		vscode.Disposable.from(...this.disposables).dispose();
	}

	getChildren(node?: Node): Node[] {
		if (!node) return this.roots;

		return node.kind === "group" ? node.children : [];
	}

	getParent(node: Node): Node | undefined {
		return node.parent;
	}

	getTreeItem(node: Node): vscode.TreeItem {
		if (node.kind === "group") {
			const item = new vscode.TreeItem(node.label, node.open ? vscode.TreeItemCollapsibleState.Expanded : vscode.TreeItemCollapsibleState.Collapsed);

			item.id = node.id;
			item.description = node.description;
			item.contextValue = node.type ? "type" : "group";

			return item;
		}

		const { page } = node;
		const title = displayTitle(page);
		const isDraft = page.status === "draft";
		const backup = this.sites.current?.unsent.has(page.file) || isDraft ? this.sites.current?.backupOf(page.file) : undefined;
		const where = backupText(backup, isDraft);
		const item = new vscode.TreeItem(title);
		// Files Hugo doesn't publish by themselves have no status to show
		const hasStatus = page.kind !== "resource";

		item.id = node.id;
		item.description = [node.date, backup && backup !== "saved" ? "↑" : ""].filter(Boolean).join(" ");
		item.iconPath = hasStatus ? statusIcon(page.status) : new vscode.ThemeIcon("file");
		item.contextValue = `page.${hasStatus ? page.status : "none"}${node.isPinned ? ".pinned" : ""}`;
		item.command = { command: "vscode.open", title: "Open", arguments: [vscode.Uri.file(page.file)] };
		item.tooltip = [title, hasStatus ? statusLabel(page.status) : "", page.url, page.source, where].filter(Boolean).join("\n");
		item.accessibilityInformation = { label: [title, node.date, hasStatus ? statusLabel(page.status) : "", where?.toLowerCase()].filter(Boolean).join(", ") };

		return item;
	}

	/** Lets someone pick how a type is grouped. */
	async groupBy(node?: Node): Promise<void> {
		const store = this.sites.current;

		if (!store?.config) return;

		const types = store.types.filter((type) => type.pages.length > 0);
		let type = node?.kind === "group" ? node.type : undefined;

		if (!type && types.length > 1) {
			type = (await vscode.window.showQuickPick(
				types.map((item) => ({ label: item.label, description: `${item.pages.length}`, type: item })),
				{ placeHolder: "Which list should be grouped differently?" },
			))?.type;
		}

		type ??= types.length === 1 ? types[0] : undefined;

		if (!type) return;

		const chosen = type;
		const current = this.grouping(store, chosen);
		const options = [
			{ label: "Like the site", value: "site" },
			...store.config.taxonomies
				.filter((name) => chosen.pages.some((page) => page.terms[name]?.length > 0))
				.map((name) => ({ label: name[0].toUpperCase() + name.slice(1), value: name })),
			{ label: "Plain list, newest first", value: "list" },
		];
		const picked = await vscode.window.showQuickPick(
			options.map((option) => ({ ...option, description: option.value === current ? "Current" : undefined })),
			{ placeHolder: `Group ${chosen.label.toLowerCase()} by` },
		);

		if (!picked) return;

		await this.state.update(this.groupingKey(store, chosen), picked.value);
		this.update(store);
	}

	private pinned(store: SiteStore): string[] {
		return this.state.get<string[]>(`pinned:${store.root}`) ?? [];
	}

	/** A page keeps its pin when publishing gives it another place. */
	private async movePins(event: vscode.FileRenameEvent): Promise<void> {
		const store = this.sites.current;

		if (!store) return;

		const pinned = this.pinned(store);
		const moved = pinned.map((source) => store.sourceOf(movedTo(path.join(store.root, source), event)));

		if (moved.some((source, i) => source !== pinned[i])) await this.state.update(`pinned:${store.root}`, moved);
	}

	/** Keeps a page at the top of the list, or stops doing that. */
	async pin(target: { page?: SitePage } | undefined, value: boolean): Promise<void> {
		const store = this.sites.current;
		const page = target?.page ?? store?.pageFor(activeFile()?.fsPath ?? "");

		if (!store || !page) return;

		const others = this.pinned(store).filter((source) => source !== page.source);

		await this.state.update(`pinned:${store.root}`, value ? [...others, page.source] : others);
		this.update(store);
	}

	private groupingKey(store: SiteStore, type: ContentType): string {
		return `groupBy:${store.root}:${type.section}`;
	}

	private grouping(store: SiteStore, type: ContentType): string {
		return this.state.get<string>(this.groupingKey(store, type), "site");
	}

	private update(store: SiteStore): void {
		this.view.message = store.error && store.pages.length === 0 ? store.error.message : undefined;
		void vscode.commands.executeCommand("setContext", "hugoManager.hugoMissing", store.error?.missing === true);
		this.leaves = new Map();
		this.roots = this.build(store);
		this.changed.fire();
		void this.highlight();
	}

	private build(store: SiteStore): Node[] {
		const roots: Group[] = [];
		const drafts = store.pages
			.filter((page) => page.status === "draft" && page.kind === "page")
			.sort((a, b) => b.modified - a.modified);
		const scheduled = store.pages
			.filter((page) => page.status === "scheduled" && page.kind === "page")
			.sort((a, b) => Date.parse(a.publishDate!) - Date.parse(b.publishDate!));

		const pinned = this.pinned(store).map((source) => store.pages.find((page) => page.source === source)).filter((page) => page !== undefined);

		if (pinned.length > 0) roots.push(this.group("pinned", "Pinned", true, (parent) => pinned.map((page) => ({ ...this.leaf(page, "", parent), isPinned: true }))));

		if (drafts.length > 0) {
			roots.push(this.group("drafts", "Drafts", true, (parent) => drafts.map((page) => this.leaf(page, store.typeFor(page.file)?.isMain ? "" : store.typeFor(page.file)?.singular ?? "", parent))));
		}

		if (scheduled.length > 0) {
			roots.push(this.group("scheduled", "Scheduled", true, (parent) => scheduled.map((page) => this.leaf(page, namedDay(dayOf(page, store.zone)), parent))));
		}

		const order = (type: ContentType): number => type.section === "" ? 0 : type.isMain ? 1 : 2;

		for (const type of [...store.types].sort((a, b) => order(a) - order(b) || a.label.localeCompare(b.label))) {
			const pages = type.pages.filter((page) => page.status !== "scheduled");

			if (pages.length === 0) continue;

			const group = this.group(`type:${type.section}`, type.label, order(type) < 2, (parent) => this.arrange(store, type, pages, parent));

			group.type = type;
			roots.push(group);
		}

		return roots;
	}

	private group(id: string, label: string, open: boolean, children: (parent: Group) => Node[], parent?: Group): Group {
		const group: Group = { kind: "group", id, label, open, children: [], parent };

		group.children = children(group);

		return group;
	}

	private leaf(page: SitePage, date: string, parent: Group): Leaf {
		const leaf: Leaf = { kind: "page", id: `${parent.id}/${page.source}`, page, date, parent };

		// A page can be under several terms, and the first is as good as any to highlight
		if (!this.leaves.has(page.file)) this.leaves.set(page.file, leaf);

		return leaf;
	}

	private arrange(store: SiteStore, type: ContentType, pages: SitePage[], parent: Group): Node[] {
		const grouping = this.grouping(store, type);
		const plain = (items: SitePage[], to: Group): Leaf[] => items.map((page) => this.leaf(page, page.date ? longDay(dayOf(page)) : "", to));

		if (grouping === "list") return plain(pages, parent);

		if (grouping !== "site" && store.config!.taxonomies.includes(grouping)) {
			const terms = new Map<string, SitePage[]>();

			for (const page of pages) {
				for (const term of page.terms[grouping]?.length ? page.terms[grouping] : [""]) terms.set(term, [...terms.get(term) ?? [], page]);
			}

			return [...terms.entries()]
				.sort(([a], [b]) => Number(a === "") - Number(b === "") || a.localeCompare(b))
				.map(([term, items]) => {
					const group = this.group(`${parent.id}/${grouping}:${term}`, term || "None", false, (to) => plain(items, to), parent);

					group.description = String(items.length);

					return group;
				});
		}

		if (type.section === "") return this.menuOrder(store, pages).map((page) => this.leaf(page, "", parent));

		return type.isMain ? this.byDate(pages, parent) : this.byFolder(type, pages, type.folder, parent);
	}

	/** Pages in the order of the site's menus, then the rest by title. */
	private menuOrder(store: SiteStore, pages: SitePage[]): SitePage[] {
		const menu = store.config!.menuPages;
		const rank = (page: SitePage): number => {
			const position = menu.findIndex((target) => target.startsWith("/") && (sameUrl(target, page.url) || sameUrl(target, page.source.slice(store.config!.contentDir.length).replace(/(?:\/index)?\.\w+$/, ""))));

			return position === -1 ? menu.length : position;
		};

		return [...pages].sort((a, b) => rank(a) - rank(b) || displayTitle(a).localeCompare(displayTitle(b)));
	}

	/** Follows the year and month in the URLs. A long list without them is still split by year. */
	private byDate(pages: SitePage[], parent: Group): Node[] {
		const sample = pages.filter((page) => page.url);
		const share = (pattern: RegExp): boolean => sample.length > 0 && sample.filter((page) => pattern.test(page.url)).length > sample.length / 2;
		const byMonth = share(/\/(?:19|20)\d{2}\/\d{2}\//);
		const byYear = byMonth || share(/\/(?:19|20)\d{2}\//) || pages.length > LONG_LIST;

		if (!byYear) return pages.map((page) => this.leaf(page, page.date ? longDay(dayOf(page)) : "", parent));

		const split = (items: SitePage[], key: (page: SitePage) => string): [string, SitePage[]][] => {
			const groups = new Map<string, SitePage[]>();

			for (const page of items) groups.set(key(page), [...groups.get(key(page)) ?? [], page]);

			return [...groups.entries()];
		};

		return split(newestFirst(pages), (page) => page.date ? dayOf(page).slice(0, 4) : "No date").map(([year, inYear], i) =>
			this.group(`${parent.id}/${year}`, year, i === 0, (yearGroup) => byMonth && year !== "No date"
				? split(inYear, (page) => dayOf(page).slice(5, 7)).map(([month, items]) =>
					this.group(`${yearGroup.id}/${month}`, monthName(month), false, (monthGroup) => items.map((page) => this.leaf(page, shortDay(dayOf(page)), monthGroup)), yearGroup))
				: inYear.map((page) => this.leaf(page, page.date ? shortDay(dayOf(page)) : "", yearGroup)), parent));
	}

	private byFolder(type: ContentType, pages: SitePage[], folder: string, parent: Group): Node[] {
		const folders = new Map<string, SitePage[]>();
		const here: SitePage[] = [];

		for (const page of pages) {
			const parts = page.source.slice(folder.length + 1).split("/");

			// The file of a bundle stands for its folder
			if (parts.length === 1 || (parts.length === 2 && isBundleFile(page.source))) {
				here.push(page);
			} else {
				folders.set(parts[0], [...folders.get(parts[0]) ?? [], page]);
			}
		}

		return [
			...[...folders.entries()]
				.sort(([a], [b]) => a.localeCompare(b))
				.map(([name, items]) => this.group(`${parent.id}/${name}`, name, false, (to) => this.byFolder(type, items, path.posix.join(folder, name), to), parent)),
			...here
				.sort((a, b) => Number(b.date !== undefined) - Number(a.date !== undefined) || (a.date && b.date ? Date.parse(b.date) - Date.parse(a.date) : displayTitle(a).localeCompare(displayTitle(b))))
				.map((page) => this.leaf(page, page.date ? longDay(dayOf(page)) : "", parent)),
		];
	}

	/** Selects the open page, so the ones around it are easy to reach. */
	private async highlight(): Promise<void> {
		const file = activeFile()?.fsPath;
		const leaf = file && this.leaves.get(file);

		if (!leaf || !this.view.visible) return;

		try {
			await this.view.reveal(leaf, { select: true, focus: false });
		} catch {
			// The list changed in the meantime and will highlight again
		}
	}
}

function dayOf(page: SitePage, zone = "UTC"): string {
	// Scheduled pages show the day people here see, and others the day in the file
	return page.status === "scheduled" ? postDay(page, page.publishDate!, zone) : page.date?.slice(0, 10) ?? "";
}
