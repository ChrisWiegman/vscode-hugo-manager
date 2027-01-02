import * as vscode from "vscode";
import { Addresses } from "./addresses";
import { Exports, makeExports } from "./api";
import { ContentTree } from "./contentTree";
import { DetailsView } from "./detailsView";
import { DraftNames } from "./draftNames";
import { findPage, linkToPage } from "./findPage";
import { FrontMatterFold } from "./fold";
import { ImagePaste, imageSnippet, importImage } from "./importImage";
import { ImageBrowser, ImageRequest } from "./imageBrowser";
import { CardMode } from "./messages";
import { newOther, newPost } from "./newPage";
import { cleanUp } from "./overlay";
import { PlanView } from "./planView";
import { Preview } from "./preview";
import { Publisher } from "./publisher";
import { renameTermEverywhere } from "./renameTerm";
import { activeFile, SiteManager, SiteStore } from "./siteStore";
import { errorText } from "./ui";

/** What the tests need, as they can't press buttons in a panel. */
export interface TestApi {
	sites: SiteManager;
	publisher: Publisher;
	details: DetailsView;
	preview: Preview;
	plan: PlanView;
	tree: ContentTree;
	imagePaste: ImagePaste;
}

export async function activate(context: vscode.ExtensionContext): Promise<Exports & Partial<TestApi>> {
	const log = vscode.window.createOutputChannel("Kana CMS", { log: true });
	const sites = new SiteManager(log);
	const addresses = new Addresses();
	const fold = new FrontMatterFold(sites);
	const publisher = new Publisher(addresses, fold, context.workspaceState, log);

	sites.movedFrom = (store, source) => publisher.movedFrom(store, source);

	const tree = new ContentTree(sites, context.workspaceState);
	const details = new DetailsView(context.extensionUri, sites, addresses, publisher, fold, context.workspaceState, log);
	const plan = new PlanView(sites, context.workspaceState, {
		schedule: (file, day) => details.startCard("schedule", vscode.Uri.file(file), day),
		open: async (file) => {
			await vscode.window.showTextDocument(vscode.Uri.file(file), { preview: false });
			await details.show("title");
		},
	});
	const preview = new Preview(context.extensionUri, sites, log);
	const imagePaste = new ImagePaste(sites);
	const images = new ImageBrowser(context.extensionUri, sites);

	const register = <T extends unknown[]>(name: string, run: (...args: T) => unknown): vscode.Disposable =>
		vscode.commands.registerCommand(`kanaCms.${name}`, async (...args: T) => {
			try {
				return await run(...args);
			} catch (err) {
				log.error(errorText(err));
				void vscode.window.showErrorMessage(`Kana CMS: ${errorText(err)}`);

				return undefined;
			}
		});
	/** Runs with the site being worked on, or says there is none. */
	const withSite = async (run: (store: SiteStore) => unknown): Promise<unknown> => {
		if (!sites.current) await sites.find();

		if (sites.current) return run(sites.current);

		return vscode.window.showInformationMessage("Open a folder with a Hugo site first.");
	};
	const openNew = async (create: (store: SiteStore) => Promise<string | undefined>): Promise<void> => {
		await withSite(async (store) => {
			const file = await create(store);

			if (!file) return;

			await vscode.window.showTextDocument(vscode.Uri.file(file), { preview: false });
			await details.show("title");
		});
	};
	const card = (mode: CardMode) => (target?: unknown): Promise<void> => details.startCard(mode, uriOf(target));

	context.subscriptions.push(
		log,
		sites,
		fold,
		publisher,
		tree,
		details,
		plan,
		preview,
		images,
		new DraftNames(sites, publisher, details, log),
		imagePaste.register(),
		vscode.workspace.onDidRenameFiles(({ files }) => {
			for (const { oldUri, newUri } of files) {
				const store = sites.storeFor(newUri);

				if (store) publisher.noteRename(store, oldUri.fsPath, newUri.fsPath).catch((err: unknown) => log.error(errorText(err)));
			}
		}),
		register("find", () => withSite(findPage)),
		register("linkToPage", () => {
			const editor = vscode.window.activeTextEditor;
			const store = editor && sites.contentStore(editor.document.uri);

			return editor && store ? linkToPage(store, editor) : undefined;
		}),
		register("new", () => openNew(newPost)),
		register("newOther", () => openNew(newOther)),
		register("groupBy", (node?: Parameters<ContentTree["groupBy"]>[0]) => tree.groupBy(node)),
		register("fillDay", (target?: unknown) => plan.fillDay(target)),
		register("planPage", (target?: unknown) => plan.planPage(target)),
		register("skipDay", (target?: unknown) => plan.skip(target, true)),
		register("unskipDay", (target?: unknown) => plan.skip(target, false)),
		register("releaseDay", (target?: unknown) => plan.release(target)),
		register("renameTerm", () => withSite(renameTermEverywhere)),
		register("pin", (target?: Parameters<ContentTree["pin"]>[0]) => tree.pin(target, true)),
		register("unpin", (target?: Parameters<ContentTree["pin"]>[0]) => tree.pin(target, false)),
		register("showDetails", () => details.show()),
		register("toggleFrontMatter", () => fold.toggle()),
		// Zen Mode centers the text, hides the rest and puts everything back afterwards
		register("write", async () => {
			await fold.close();
			await vscode.commands.executeCommand("workbench.action.toggleZenMode");
		}),
		register("stopWriting", () => vscode.commands.executeCommand("workbench.action.exitZenMode")),
		register("publish", card("publish")),
		register("schedule", card("schedule")),
		register("update", card("update")),
		register("send", card("send")),
		register("revert", card("revert")),
		register("preview", (target?: unknown) => preview.open(uriOf(target))),
		// Only for the lists in the Details panel
		register("peek", (uri: vscode.Uri) => preview.peek(uri)),
		register("openInBrowser", () => preview.openInBrowser()),
		register("openLive", (target?: unknown) => {
			const uri = uriOf(target) ?? activeFile();
			const page = uri && sites.contentStore(uri)?.pageFor(uri.fsPath);

			return page?.permalink ? vscode.env.openExternal(vscode.Uri.parse(page.permalink)) : undefined;
		}),
		register("addImage", async () => {
			const editor = vscode.window.activeTextEditor;
			const store = editor && sites.contentStore(editor.document.uri);

			if (!editor || !store?.config) return;

			const added = await importImage(store, editor.document.uri.fsPath);

			if (added) await (await vscode.window.showTextDocument(editor.document, editor.viewColumn)).insertSnippet(imageSnippet([added]));
		}),
		register("browseImages", (request?: ImageRequest | vscode.Uri) => {
			if (request && "choose" in request) return images.open(request);

			const uri = activeFile();

			return uri && sites.contentStore(uri) ? images.open({ file: uri.fsPath }) : undefined;
		}),
	);

	// A window that crashed can leave a server and temporary files behind
	setTimeout(() => {
		try {
			cleanUp();
		} catch (err) {
			log.warn(errorText(err));
		}
	}, 0);

	await sites.find();
	await details.restore();
	await fold.opened(vscode.window.activeTextEditor);

	const shared = makeExports(sites, context.subscriptions);

	return context.extensionMode === vscode.ExtensionMode.Test ? { ...shared, sites, details, preview, publisher, plan, tree, imagePaste } : shared;
}

/** Commands get a file from the editor title and a row from the content list. */
function uriOf(target: unknown): vscode.Uri | undefined {
	if (target instanceof vscode.Uri) return target;

	const file = (target as { page?: { file?: unknown } } | undefined)?.page?.file;

	return typeof file === "string" ? vscode.Uri.file(file) : undefined;
}

export function deactivate(): void {
	// Everything is stopped through the subscriptions
}
