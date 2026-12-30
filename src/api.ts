import * as vscode from "vscode";
import { SitePage } from "./site";
import { SiteManager } from "./siteStore";

/** A page other extensions can link to. */
export interface IndexedPage {
	title: string;
	/** Root-relative address from Hugo, ready to use as a link. */
	url: string;
	/** Path of the source file, relative to the site. */
	source: string;
	/** Publish date as YYYY-MM-DD. */
	date?: string;
	status: "published" | "scheduled" | "draft" | "expired";
	/** Whether it's a post or a page of its own, rather than something like a book. */
	isMain: boolean;
	description?: string;
}

/**
 * What other extensions get from `extension.exports.getApi(1)`. It can only be read. Fields can be added to
 * this version, and anything else that changes gets a new one.
 */
export interface HugoManagerApi {
	readonly version: 1;
	/** Pages of the site a file belongs to, newest first, or undefined when it isn't part of one. */
	getPages(file: vscode.Uri): Promise<readonly IndexedPage[] | undefined>;
	/** Fires after a site was read again. */
	readonly onDidChange: vscode.Event<void>;
}

export interface Exports {
	getApi(version: 1): HugoManagerApi;
	getApi(version: number): HugoManagerApi | undefined;
}

export function makeExports(sites: SiteManager, disposables: vscode.Disposable[]): Exports {
	const changed = new vscode.EventEmitter<void>();
	let read: { from: readonly SitePage[]; pages: readonly IndexedPage[] } | undefined;

	disposables.push(changed, sites.onDidChange(() => changed.fire()));

	const api: HugoManagerApi = Object.freeze({
		version: 1 as const,
		onDidChange: changed.event,
		async getPages(file: vscode.Uri) {
			const store = await sites.storeFor(file)?.ready();

			if (!store?.config) return undefined;

			if (read?.from !== store.pages) {
				const main = store.mainType?.section;
				const pages = store.pages
					.filter((page) => page.url)
					.sort((a, b) => (b.publishDate ?? "").localeCompare(a.publishDate ?? ""))
					.map((page): IndexedPage => Object.freeze({
						title: page.title || page.url,
						url: page.url,
						source: page.source,
						date: page.publishDate?.slice(0, 10),
						status: page.status,
						isMain: page.type === main || page.type === "" || page.type === "page",
						description: typeof page.data.description === "string" && page.data.description ? page.data.description : undefined,
					}));

				read = { from: store.pages, pages: Object.freeze(pages) };
			}

			return read.pages;
		},
	});

	return { getApi: ((version: number) => version === 1 ? api : undefined) as Exports["getApi"] };
}
