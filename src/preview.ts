import { ChildProcess, spawn } from "child_process";
import * as fs from "fs";
import * as vscode from "vscode";
import { Block, blocksAt, lineOf } from "./blocks";
import { readShared, SharedImage, shareNotes } from "./card";
import { dayIn } from "./dates";
import { getField, readFrontMatter } from "./frontMatter";
import { FromPreview, ToPreview } from "./messages";
import { Overlay } from "./overlay";
import { freePort, Proxy, startProxy } from "./proxy";
import { previewText, publishedPath } from "./publish";
import { hugoEnv, HugoError, hugoMessage, Page, withoutColor } from "./site";
import { activeFile, hugoPath, SiteManager, SiteStore } from "./siteStore";
import { draftFolderOf } from "./types";
import { errorText, movedTo, webviewHtml } from "./ui";

const TYPING_DELAY_MS = 250;
const SCROLL_DELAY_MS = 40;
const INSTALL_URL = "https://gohugo.io/installation/";

/** A Hugo server for 1 site that also reads the text that isn't saved yet. */
class PreviewServer {
	private process?: ChildProcess;
	private proxy?: Proxy;
	private hugoPort = 0;
	private stopped = false;
	/** Whether unsaved text can be shown. Without it, the preview changes on save. */
	live = true;

	constructor(readonly store: SiteStore, readonly overlay: Overlay, private readonly script: string, private readonly onProblem: (message: string | undefined) => void, private readonly log: vscode.LogOutputChannel) {}

	/** Whether it was stopped, which can also happen before it's ready. */
	get isStopped(): boolean {
		return this.stopped;
	}

	get origin(): string {
		return `http://localhost:${this.proxy?.port ?? 0}`;
	}

	async start(): Promise<void> {
		const script = await fs.promises.readFile(this.script, "utf8");

		this.proxy = await startProxy(() => this.hugoPort, script);

		if (this.stopped) this.proxy.close();

		const attempts = [
			() => this.run(true),
			// The unsaved text may be what is wrong. Added again later, only its error is shown
			() => {
				this.overlay.clear();

				return this.run(true);
			},
			() => {
				this.live = false;

				return this.run(false);
			},
		];

		for (const [i, attempt] of attempts.entries()) {
			try {
				await attempt();

				return;
			} catch (err) {
				if (this.stopped || i === attempts.length - 1 || (err instanceof HugoError && err.missing)) throw err;

				this.log.warn(`The preview couldn't start with unsaved text: ${errorText(err)}`);
			}
		}
	}

	private async run(withOverlay: boolean): Promise<void> {
		this.hugoPort = await freePort();

		// Nothing would stop a server that starts after this
		if (this.stopped) throw new Error("The preview was closed.");

		const { store, overlay } = this;
		const args = [
			"server",
			"--buildDrafts",
			"--buildFuture",
			"--buildExpired",
			"--renderToMemory",
			"--disableBrowserError",
			"--noHTTPCache",
			"--bind",
			"127.0.0.1",
			"--port",
			String(this.hugoPort),
			"--baseURL",
			`${this.origin}${store.config!.basePath}`,
			"--appendPort=false",
			"--liveReloadPort",
			String(this.proxy!.port),
			...withOverlay ? ["--config", overlay.configArgument] : [],
		];

		await new Promise<void>((resolve, reject) => {
			const child = spawn(hugoPath(), args, { cwd: store.root, env: { ...hugoEnv(store.root), ...withOverlay ? overlay.env : {} }, stdio: ["ignore", "pipe", "pipe"] });
			let output = "";
			let ready = false;

			this.process = child;

			if (child.pid) overlay.setServer(child.pid);

			const read = (chunk: Buffer): void => {
				const text = withoutColor(chunk.toString());

				this.log.debug(text.trimEnd());

				if (!ready) {
					output += text;

					if (output.includes("Web Server is available")) {
						ready = true;
						resolve();
					}

					return;
				}

				// Hugo keeps the last good page when a change can't be built
				if (/^ERROR/m.test(text)) {
					this.onProblem(hugoMessage(text));
				} else if (/^(?:Total in|Built in|Rebuilt in)/m.test(text)) {
					this.onProblem(undefined);
				}
			};

			child.stdout.on("data", read);
			child.stderr.on("data", read);
			child.on("error", (err: NodeJS.ErrnoException) => reject(new HugoError(errorText(err), err.code === "ENOENT")));
			child.on("exit", () => {
				if (!ready) {
					reject(new HugoError(hugoMessage(output), false));
				} else if (!this.stopped) {
					this.onProblem("Hugo stopped. Close the preview and open it again.");
				}
			});
		});
	}

	dispose(): void {
		this.stopped = true;
		this.process?.kill();
		this.proxy?.close();
		this.overlay.dispose();
	}
}

/** Address of the page as it is on disk. */
function savedUrl(server: PreviewServer, store: SiteStore, file: string): string | undefined {
	const url = store.pageFor(file)?.url;

	return url && server.origin + url;
}

function siteName(store: SiteStore): string {
	const { baseUrl } = store.config!;

	return URL.canParse(baseUrl) ? new URL(baseUrl).host : store.root;
}

/** Shows the page being edited as it will look on the site. */
export class Preview implements vscode.Disposable {
	private panel?: vscode.WebviewPanel;
	private server?: PreviewServer;
	/** The server while Hugo builds the site, so it can be stopped before it's ready. */
	private starting?: { server: PreviewServer; ready: Promise<PreviewServer | undefined> };
	private file?: string;
	/** Page in the editor while another one is shown for a moment. */
	private peekingFrom?: string;
	private shown?: { file: string; matter: string; url: string };
	private timer?: NodeJS.Timeout;
	private scrollTimer?: NodeJS.Timeout;
	private message: Extract<ToPreview, { type: "show" }> = { type: "show" };
	private readonly disposables: vscode.Disposable[] = [];
	/** Unsaved pages that are in the overlay now, with their place in it. */
	private readonly written = new Map<string, string>();

	constructor(private readonly extensionUri: vscode.Uri, private readonly sites: SiteManager, private readonly log: vscode.LogOutputChannel) {
		this.disposables.push(
			vscode.window.onDidChangeActiveTextEditor(() => this.follow()),
			vscode.window.tabGroups.onDidChangeTabs(() => this.follow()),
			vscode.window.onDidChangeTextEditorSelection(({ textEditor }) => {
				if (this.peekingFrom === textEditor.document.uri.fsPath) this.follow(true);
			}),
			vscode.window.onDidChangeTextEditorVisibleRanges(({ textEditor }) => {
				if (this.panel && textEditor.document.uri.fsPath === this.file) this.scroll(textEditor);
			}),
			vscode.workspace.onDidChangeTextDocument(({ document }) => {
				if (this.peekingFrom === document.uri.fsPath) this.follow(true);

				if (this.panel && document.uri.fsPath === this.file) this.update();
			}),
			vscode.workspace.onDidSaveTextDocument((document) => {
				if (this.panel && document.uri.fsPath === this.file) this.update(0);
			}),
			vscode.workspace.onDidCloseTextDocument((document) => this.forget(document.uri.fsPath)),
			vscode.workspace.onDidRenameFiles(({ files }) => {
				for (const { oldUri } of files) this.forget(oldUri.fsPath);

				const moved = this.file && movedTo(this.file, { files });

				// The active tab says nothing while the preview itself has the focus
				if (moved !== this.file) {
					this.file = moved;
					this.update(0);
				}
			}),
		);
	}

	dispose(): void {
		this.panel?.dispose();
		this.stop();
		vscode.Disposable.from(...this.disposables).dispose();
	}

	async open(uri?: vscode.Uri): Promise<void> {
		const target = uri ?? activeFile();
		const store = this.sites.contentStore(target);

		if (!target || !store) return;

		if (uri && activeFile()?.fsPath !== uri.fsPath) await vscode.commands.executeCommand("vscode.open", uri);

		this.peekingFrom = undefined;
		await this.showFile(target.fsPath);
	}

	/** Shows another page until someone goes on in the text, which stays where it is. */
	async peek(uri: vscode.Uri): Promise<void> {
		if (!this.sites.contentStore(uri)) return;

		this.peekingFrom = activeFile()?.fsPath;
		await this.showFile(uri.fsPath);
	}

	/** The page in the preview. */
	get current(): string | undefined {
		return this.panel && this.file;
	}

	private async showFile(file: string): Promise<void> {
		this.file = file;

		if (this.panel) {
			this.panel.reveal(undefined, true);
		} else {
			this.createPanel();
		}

		await this.show();
	}

	/** Opens the same page in the browser. */
	async openInBrowser(): Promise<void> {
		if (!this.shown || !this.server) await this.open();

		if (this.shown && this.server) await vscode.env.openExternal(vscode.Uri.parse(this.server.origin + this.shown.url));
	}

	private createPanel(): void {
		const panel = vscode.window.createWebviewPanel(
			"kanaCms.preview",
			"Hugo Preview",
			{ viewColumn: vscode.ViewColumn.Beside, preserveFocus: true },
			{ enableScripts: true, retainContextWhenHidden: true, localResourceRoots: [vscode.Uri.joinPath(this.extensionUri, "dist", "webview")] },
		);

		this.panel = panel;
		panel.iconPath = new vscode.ThemeIcon("eye");
		panel.webview.html = webviewHtml(panel.webview, this.extensionUri, "preview", "http://localhost:*");
		panel.webview.onDidReceiveMessage((message: FromPreview) => {
			if (message.type === "ready") {
				void panel.webview.postMessage(this.message);
			} else if (message.type === "link") {
				const uri = vscode.Uri.parse(message.url);

				if (/^(?:https?|mailto)$/.test(uri.scheme)) void vscode.env.openExternal(uri);
			} else if (message.type === "card") {
				void this.showCard().catch((err: unknown) => this.log.warn(`Could not read the card: ${errorText(err)}`));
			} else if (message.type === "source") {
				void this.showSource(message.blocks);
			} else if (message.id === "install") {
				void vscode.env.openExternal(vscode.Uri.parse(INSTALL_URL));
			} else {
				void vscode.commands.executeCommand("workbench.action.openSettings", "kanaCms.hugoPath");
			}
		});
		panel.onDidDispose(() => {
			this.panel = undefined;
			this.peekingFrom = undefined;
			this.stop();
		});
	}

	private stop(): void {
		clearTimeout(this.timer);
		clearTimeout(this.scrollTimer);
		this.starting?.server.dispose();
		this.server?.dispose();
		this.server = undefined;
		this.starting = undefined;
		this.shown = undefined;
		this.written.clear();
	}

	private post(message: Omit<Extract<ToPreview, { type: "show" }>, "type">): void {
		this.message = { type: "show", ...message };
		void this.panel?.webview.postMessage(this.message);
	}

	private follow(isBack = false): void {
		const active = activeFile();

		// Opening the preview changes the tabs too, which isn't going on in the text
		if (this.peekingFrom !== undefined && !isBack && (!active || active.fsPath === this.peekingFrom)) return;

		this.peekingFrom = undefined;

		if (!this.panel || !active || active.fsPath === this.file || !this.sites.contentStore(active)) return;

		this.file = active.fsPath;
		this.update(0);
	}

	/** Keeps the page at the paragraph that is at the top of the editor. */
	private scroll(editor: vscode.TextEditor): void {
		clearTimeout(this.scrollTimer);
		this.scrollTimer = setTimeout(() => {
			const text = editor.document.getText();
			const bodyStart = readFrontMatter(text)?.bodyStart ?? 0;
			const bodyLine = editor.document.positionAt(bodyStart).line;
			const top = editor.visibleRanges[0]?.start.line ?? 0;

			void this.panel?.webview.postMessage({ type: "scroll", blocks: top < bodyLine ? [] : blocksAt(text.slice(bodyStart), top - bodyLine) } satisfies ToPreview);
		}, SCROLL_DELAY_MS);
	}

	/** Reads what the built page says about itself, as only the theme knows what it shares. */
	private async showCard(): Promise<void> {
		const { shown, server } = this;

		if (!shown || !server) return;

		const url = server.origin + shown.url;
		const page = readShared(await (await fetch(url)).text(), url);
		let image: SharedImage | undefined;

		if (page.image.startsWith(`${server.origin}/`)) {
			const answer = await fetch(page.image);

			image = { found: answer.ok, size: (await answer.arrayBuffer()).byteLength, type: answer.headers.get("content-type") ?? "" };
		}

		const document = await vscode.workspace.openTextDocument(shown.file);
		const description = String(getField(readFrontMatter(document.getText())?.data ?? {}, ["description"]) ?? "").trim();

		if (this.shown?.url !== shown.url) return;

		void this.panel?.webview.postMessage({
			type: "card",
			card: {
				title: page.title,
				description: page.description,
				site: siteName(server.store),
				image: image?.found ? page.image : undefined,
				alt: page.alt,
				notes: [...shareNotes(page, image, { description }), ...page.image && !image ? [`The image is on another site and isn't shown here: ${page.image}`] : []],
			},
		} satisfies ToPreview);
	}

	/** Goes to the paragraph that was double-clicked on the page. */
	private async showSource(blocks: Block[]): Promise<void> {
		if (!this.file) return;

		const document = await vscode.workspace.openTextDocument(this.file);
		const text = document.getText();
		const bodyStart = readFrontMatter(text)?.bodyStart ?? 0;
		const line = lineOf(text.slice(bodyStart), blocks);

		if (line === undefined) return;

		const position = new vscode.Position(document.positionAt(bodyStart).line + line, 0);
		const column = vscode.window.visibleTextEditors.find((editor) => editor.document === document)?.viewColumn ?? vscode.ViewColumn.One;

		await vscode.window.showTextDocument(document, { viewColumn: column, selection: new vscode.Range(position, position) });
	}

	private update(delay = TYPING_DELAY_MS): void {
		clearTimeout(this.timer);
		this.timer = setTimeout(() => void this.show(), delay);
	}

	private forget(file: string): void {
		const source = this.written.get(file);

		if (source === undefined) return;

		this.server?.overlay.remove(source);
		this.written.delete(file);
	}

	private async show(): Promise<void> {
		const { file } = this;
		const store = file ? this.sites.contentStore(vscode.Uri.file(file)) : undefined;

		if (!file || !store || !this.panel) return;

		await store.ready();

		if (!this.panel || this.file !== file) return;

		const running = this.server ?? this.starting?.server;

		if (running && running.store !== store) this.stop();

		if (!store.config) {
			this.fail(store.error ?? new Error("Hugo couldn't read this site."));

			return;
		}

		if (!this.server) this.post({ message: "Hugo is building your site. The first time can take a minute." });

		let server: PreviewServer | undefined;

		try {
			if (!this.server && !this.starting) {
				const overlay = new Overlay(store.root, store.config);

				// Assign before any await so concurrent updates don't spawn a second server
				this.starting = this.startServer(store, overlay, file);
			}

			server = this.server ?? await this.starting?.ready;

			if (!server || !this.panel || this.file !== file) return;

			await this.navigate(server, store, file);
		} catch (err) {
			// Another one can have taken its place by now
			if (server?.isStopped) return;

			this.fail(err);
			this.stop();
		}
	}

	private startServer(store: SiteStore, overlay: Overlay, file: string): { server: PreviewServer; ready: Promise<PreviewServer | undefined> } {
		const server = new PreviewServer(store, overlay, vscode.Uri.joinPath(this.extensionUri, "dist", "webview", "frame.js").fsPath, (problem) => {
			if (this.shown) this.post({ url: this.message.url, error: problem });
		}, this.log);

		const start = async (): Promise<PreviewServer | undefined> => {
			try {
				// The first build should already include what isn't saved
				await this.write(store, overlay, file);
				await server.start();
			} catch (err) {
				if (server.isStopped) return undefined;

				server.dispose();
				throw err;
			}

			// The preview was closed or went to another site while Hugo was still building
			if (server.isStopped) return undefined;

			this.server = server;
			this.starting = undefined;

			return server;
		};

		return { server, ready: start() };
	}

	/** Puts unsaved text where Hugo sees it, or takes it away once it's saved. Returns the path in the overlay. */
	private async write(store: SiteStore, overlay: Overlay, file: string): Promise<string | undefined> {
		const document = await vscode.workspace.openTextDocument(file);
		const source = store.sourceOf(file);
		const type = store.typeFor(file);
		const inDrafts = type && draftFolderOf(source, store.types);

		const written = document.getText();
		const data = readFrontMatter(written)?.data ?? {};
		const isDraft = inDrafts !== undefined || getField(data, ["draft"]) === true;
		const text = type && store.config && isDraft ? previewText(written, data, type, store.config, new Date(), store.zone) : written;

		if (!document.isDirty && !inDrafts && text === written) {
			this.forget(file);

			return undefined;
		}

		const title = String(getField(data, ["title"]) ?? "").trim();
		// A draft in a folder of its own looks like the real thing only at the path it will be published at
		const target = inDrafts ? publishedPath(source, type, store.types, title || "untitled", dayIn(new Date(), store.zone)) : source;
		const previous = this.written.get(file);

		if (previous !== undefined && previous !== target) overlay.remove(previous);

		overlay.write(target, text);
		this.written.set(file, target);

		return target;
	}

	private async navigate(server: PreviewServer, store: SiteStore, file: string): Promise<void> {
		const document = await vscode.workspace.openTextDocument(file);
		const text = document.getText();
		const matter = readFrontMatter(text);

		if (matter?.error) {
			// Half-typed front matter would only give an error page, so the last good one stays
			this.post({ url: this.message.url, error: matter.error.message });

			return;
		}

		const header = matter ? text.slice(matter.start, matter.end) : "";
		const target = server.live ? await this.write(store, server.overlay, file) : undefined;
		let url = this.shown?.file === file && this.shown.matter === header ? this.shown.url : undefined;

		if (!url) {
			let page: Page | undefined;

			try {
				page = target === undefined ? undefined : await server.overlay.inspect(hugoPath(), target);
			} catch (err) {
				if (this.file !== file) return;

				// Something in the text is wrong, so the last good page stays until it's fixed
				this.post({ url: this.shown?.file === file ? this.message.url : savedUrl(server, store, file), error: errorText(err) });

				return;
			}

			if (target === undefined && !store.pageFor(file)) await store.refresh();

			url = page?.url ?? (target === undefined ? store.pageFor(file)?.url : undefined);
		}

		if (this.file !== file || !this.panel) return;

		if (!url) {
			this.shown = undefined;
			this.post({ message: "Hugo doesn't give this file a page of its own." });

			return;
		}

		this.shown = { file, matter: header, url };
		this.post({ url: server.origin + url });
	}

	private fail(err: unknown): void {
		this.log.error(errorText(err));

		if (err instanceof HugoError && err.missing) {
			this.post({ message: "The preview needs Hugo, which wasn't found on this computer.", button: { id: "install", label: "Install Hugo" } });
		} else {
			this.post({ error: errorText(err), message: "The preview couldn't start." });
		}
	}
}
