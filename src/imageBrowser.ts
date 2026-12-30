import * as path from "path";
import * as vscode from "vscode";
import { renameImage, replaceImage } from "./changeImage";
import { listImages, markdownImage } from "./images";
import { FromImages, ToImages } from "./messages";
import { SiteManager, SiteStore } from "./siteStore";
import { errorText, movedTo, webviewHtml } from "./ui";

export interface ImageRequest {
	/** Page the image is for. */
	file: string;
	/** What to do with the chosen path. Without it, the image goes in the text. */
	choose?: (imagePath: string) => Promise<void>;
}

function sizeText(bytes: number): string {
	return bytes < 1024 * 1024 ? `${Math.max(1, Math.round(bytes / 1024))} KB` : `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

/** A grid of the images the site already has. */
export class ImageBrowser implements vscode.Disposable {
	private panel?: vscode.WebviewPanel;
	private request?: ImageRequest;
	private store?: SiteStore;
	private readonly renames: vscode.Disposable;

	constructor(private readonly extensionUri: vscode.Uri, private readonly sites: SiteManager) {
		this.renames = vscode.workspace.onDidRenameFiles((event) => {
			if (this.request) this.request.file = movedTo(this.request.file, event);
		});
	}

	dispose(): void {
		this.renames.dispose();
		this.panel?.dispose();
	}

	async open(request: ImageRequest): Promise<void> {
		const store = this.sites.contentStore(vscode.Uri.file(request.file));

		if (!store) return;

		await store.ready();

		if (!store.config) return;

		this.request = request;
		this.store = store;

		// Which folders can be shown is fixed when a panel is made, so start over for each page
		this.panel?.dispose();

		const folders = [...store.config.assetDirs, ...store.config.staticDirs].map((dir) => vscode.Uri.file(path.resolve(store.root, dir)));
		const panel = vscode.window.createWebviewPanel("hugoManager.images", "Images", vscode.ViewColumn.Active, {
			enableScripts: true,
			localResourceRoots: [vscode.Uri.joinPath(this.extensionUri, "dist", "webview"), vscode.Uri.file(path.dirname(request.file)), ...folders],
		});

		this.panel = panel;
		panel.iconPath = new vscode.ThemeIcon("file-media");
		panel.webview.html = webviewHtml(panel.webview, this.extensionUri, "images");
		panel.onDidDispose(() => {
			if (this.panel === panel) this.panel = undefined;
		});
		panel.webview.onDidReceiveMessage((message: FromImages) => {
			void this.receive(panel, message).catch((err: unknown) => vscode.window.showErrorMessage(errorText(err)));
		});
	}

	private async receive(panel: vscode.WebviewPanel, message: FromImages): Promise<void> {
		const { request, store } = this;

		if (!request || !store?.config) return;

		if (message.type === "openPage") {
			await vscode.commands.executeCommand("vscode.open", vscode.Uri.file(path.join(store.root, message.source)));

			return;
		}

		if (message.type === "choose") {
			panel.dispose();
			await this.use(request, message.path, message.alt);

			return;
		}

		if (message.type === "change") {
			const image = (await listImages(store.root, store.config, store.pages, request.file)).find((item) => item.path === message.path);

			if (!image || !await (message.how === "rename" ? renameImage : replaceImage)(store, image)) return;

			await store.refresh();

			// Another page can be open by now
			if (this.panel !== panel) return;
		}

		const source = store.sourceOf(request.file);
		const images = await listImages(store.root, store.config, store.pages, request.file);
		const state: ToImages = {
			type: "images",
			purpose: request.choose ? "Choose an image for the page's details" : "Choose an image to add to the text",
			images: images.map((image) => ({
				uri: panel.webview.asWebviewUri(vscode.Uri.file(image.file)).with({ query: String(image.time) }).toString(),
				path: image.path,
				name: image.name,
				size: sizeText(image.size),
				month: image.month,
				text: image.text,
				alt: image.alt,
				usedHere: image.uses.some((use) => use.source === source),
				uses: image.uses.map(({ source: used, title }) => ({ source: used, title })),
			})),
		};

		await panel.webview.postMessage(state);
	}

	private async use(request: ImageRequest, imagePath: string, alt: string): Promise<void> {
		if (request.choose) {
			await request.choose(imagePath);

			return;
		}

		const editor = await vscode.window.showTextDocument(vscode.Uri.file(request.file));
		const offset = editor.document.offsetAt(editor.selection.start);
		const image = markdownImage(imagePath, alt);

		await editor.edit((edit) => edit.replace(editor.selection, image));

		// Select the alt text, as it usually needs to say something new
		editor.selection = new vscode.Selection(editor.document.positionAt(offset + 2), editor.document.positionAt(offset + image.lastIndexOf("](")));
	}
}
