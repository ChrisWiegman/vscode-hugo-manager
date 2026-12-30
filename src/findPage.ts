import * as vscode from "vscode";
import { longDay } from "./dates";
import { Match } from "./search";
import { SitePage } from "./site";
import { SiteStore } from "./siteStore";
import { statusIcon, statusLabel } from "./ui";

interface PageItem extends vscode.QuickPickItem {
	page: SitePage;
}

const OPEN_LIVE: vscode.QuickInputButton = { iconPath: new vscode.ThemeIcon("link-external"), tooltip: "Open on the Live Site" };
const OPEN_PREVIEW: vscode.QuickInputButton = { iconPath: new vscode.ThemeIcon("eye"), tooltip: "Open Hugo Preview" };

function toItem(store: SiteStore, { page, title, line }: Match): PageItem {
	const type = store.typeFor(page.file)?.singular ?? "";
	const day = (page.status === "scheduled" ? page.publishDate : page.date)?.slice(0, 10);
	const isPage = page.kind !== "resource";

	return {
		page,
		label: title,
		description: [day ? longDay(day) : "", type, isPage && page.status !== "published" ? statusLabel(page.status) : ""].filter(Boolean).join(" · "),
		detail: line,
		iconPath: isPage ? statusIcon(page.status) : new vscode.ThemeIcon("file"),
		// Results are already matched and in order, so VS Code shouldn't filter them again
		alwaysShow: true,
		buttons: [...isPage ? [OPEN_PREVIEW] : [], ...page.status === "published" && page.permalink ? [OPEN_LIVE] : []],
	};
}

function pickPage(store: SiteStore, options: { placeholder: string; value?: string; include?: (page: SitePage) => boolean }): Promise<SitePage | undefined> {
	return new Promise((resolve) => {
		const picker = vscode.window.createQuickPick<PageItem>();
		const update = (): void => {
			picker.items = store.index.find(picker.value, options.include).map((match) => toItem(store, match));

			if (picker.items.length > 0) picker.activeItems = [picker.items[0]];
		};
		let chosen: SitePage | undefined;

		// Without this VS Code sorts by where the title matches. It works but isn't in the typings yet
		try {
			(picker as { sortByLabel?: boolean }).sortByLabel = false;
		} catch {
			// The order is a little worse without it
		}

		picker.placeholder = options.placeholder;
		picker.value = options.value ?? "";
		picker.busy = !store.config;
		picker.onDidChangeValue(update);
		picker.onDidTriggerItemButton(({ item, button }) => {
			if (button === OPEN_LIVE) {
				void vscode.env.openExternal(vscode.Uri.parse(item.page.permalink));
			} else {
				void vscode.commands.executeCommand("hugoManager.preview", vscode.Uri.file(item.page.file));
			}
		});
		picker.onDidAccept(() => {
			chosen = picker.activeItems[0]?.page;
			picker.hide();
		});
		picker.onDidHide(() => {
			picker.dispose();
			resolve(chosen);
		});
		picker.show();
		update();
		void store.ready().then(() => {
			picker.busy = false;
			update();

			if (store.error && store.pages.length === 0) picker.placeholder = store.error.message;
		});
	});
}

export async function findPage(store: SiteStore): Promise<void> {
	const page = await pickPage(store, { placeholder: "Find a page by title, tag, year, text or URL. Add in:posts to search 1 section" });

	if (page) await vscode.commands.executeCommand("vscode.open", vscode.Uri.file(page.file));
}

/** Turns the selected words into a link, or inserts 1 with the title of the page. */
export async function linkToPage(store: SiteStore, editor: vscode.TextEditor): Promise<void> {
	const { document, selection } = editor;
	const selected = document.getText(selection);
	const page = await pickPage(store, {
		placeholder: "Link to a page",
		value: selected.replace(/\s+/g, " ").trim(),
		include: (item) => item.url !== "" && item.status !== "draft" && item.status !== "expired" && item.file !== document.uri.fsPath,
	});

	if (page) await insertLink(editor, page);
}

/** Links the selected words to a page, or inserts a link with its title. */
export async function insertLink(editor: vscode.TextEditor, page: SitePage): Promise<void> {
	const { document, selection } = editor;
	const selected = document.getText(selection);
	// Spaces at the ends of a selection belong outside the link
	const [, before, words, after] = /^(\s*)([\s\S]*?)(\s*)$/.exec(selected)!;
	const text = words || page.title.replace(/([[\]\\])/g, "\\$1");
	const link = `${before}[${text}](${page.url})${after}`;

	await editor.edit((edit) => edit.replace(selection, link));

	const end = document.positionAt(document.offsetAt(selection.start) + link.length - after.length);

	editor.selection = new vscode.Selection(end, end);
	await vscode.window.showTextDocument(document, editor.viewColumn);
}
