import * as fs from "fs";
import * as path from "path";
import * as vscode from "vscode";
import { getField, readFrontMatter, setField, toList } from "./frontMatter";
import { predictPage } from "./overlay";
import { sameUrl } from "./search";
import { sentText } from "./send";
import { hugoPath, SiteStore } from "./siteStore";
import { draftFolderOf } from "./types";

export interface AddressChange {
	/** Address people can reach the page at now. */
	live: string;
	/** Address it would get. The same as the live one when a slug keeps it. */
	next: string;
	/** Set when a slug was added to keep the live address. */
	kept: boolean;
	/** Changes a text so it keeps the live address, or undefined when a slug can't do that. */
	keep?: (text: string) => string;
	/** Changes a text so it uses the new address and redirects the old one. */
	useNew: (text: string) => string;
}

/** What publishing would do to a page. */
export interface Publishing {
	to: string;
	change: (text: string) => string;
}

/** Notices when an edit would change the address of a page that is already live. */
export class Addresses {
	/** Live address by file and the text that was sent. */
	private readonly known = new Map<string, { text: string; url: string | undefined }>();

	/** The address a page has on the live site, or undefined when it isn't there. The site can still have it where it was before. */
	async live(store: SiteStore, file: string): Promise<{ url: string; text: string; file: string } | undefined> {
		const earlier = store.movedFrom(store.sourceOf(file)).map((source) => path.join(store.root, source)).filter((old) => !fs.existsSync(old));

		for (const place of [file, ...earlier]) {
			const live = await this.liveAt(store, place);

			if (live) return { ...live, file: place };
		}

		return undefined;
	}

	private async liveAt(store: SiteStore, file: string): Promise<{ url: string; text: string } | undefined> {
		const source = store.sourceOf(file);
		const cached = this.known.get(file);

		if (!store.remote) {
			// Without a remote, the page as it was when first seen is the best guess
			if (cached) return cached.url ? { url: cached.url, text: cached.text } : undefined;

			const page = store.pageFor(file);
			const text = await readSaved(file);

			this.known.set(file, { text, url: page?.status === "published" ? page.url : undefined });

			return this.liveAt(store, file);
		}

		const text = await sentText(store.remote, file);

		if (text === undefined || !store.config) return undefined;

		if (cached?.text !== text) {
			const page = await predictPage(hugoPath(), store.root, store.config, source, text);

			this.known.set(file, { text, url: page?.status === "published" && page.url ? page.url : undefined });
		}

		const { url } = this.known.get(file)!;

		return url ? { url, text } : undefined;
	}

	/** Forgets a page, for after its new address went live. */
	forget(file: string): void {
		this.known.delete(file);
	}

	/** Compares the live address with the one the page would get, either by sending it as it is or by publishing it. */
	async check(store: SiteStore, document: vscode.TextDocument, publishing?: Publishing): Promise<AddressChange | undefined> {
		if (!store.config) return undefined;

		const text = document.getText();
		const matter = readFrontMatter(text);

		if (!matter || matter.error || matter.format === "json") return undefined;

		const file = document.uri.fsPath;
		const live = await this.live(store, file);

		if (!live) return undefined;

		const source = store.sourceOf(file);
		const isMoved = live.file !== file;

		// A page that went back to the drafts only gets its address when it's published again
		if (!publishing && isMoved && (getField(matter.data, ["draft"]) === true || draftFolderOf(source, store.types))) return undefined;

		const before = readFrontMatter(live.text);

		// The address only depends on the front matter while the file stays where it is
		if (!publishing && !isMoved && before && live.text.slice(before.start, before.end) === text.slice(matter.start, matter.end)) return undefined;

		const predict = async (candidate: string): Promise<string | undefined> => (await predictPage(hugoPath(), store.root, store.config!, publishing?.to ?? source, publishing?.change(candidate) ?? candidate))?.url;
		const next = await predict(text);
		const base = store.config.basePath;
		const alias = base !== "/" && live.url.startsWith(base) ? live.url.slice(base.length - 1) : live.url;
		const isAlias = (item: string): boolean => sameUrl(item.startsWith("/") ? item : `/${item}`, alias);
		// Asking Hugo takes a while, so these change the text there is once someone has chosen
		const useNew = (current: string): string => {
			const aliases = toList(getField(readFrontMatter(current)?.data ?? {}, ["aliases"]));

			return aliases.some(isAlias) ? current : setField(current, ["aliases"], [...aliases, alias]);
		};

		if (!next) return undefined;

		const oldSlug = before && getField(before.data, ["slug"]);
		const slug = getField(matter.data, ["slug"]);

		if (sameUrl(next, live.url)) {
			if (typeof slug !== "string" || slug === oldSlug) return undefined;

			const without = (current: string): string => setField(current, ["slug"], typeof oldSlug === "string" ? oldSlug : undefined);
			const other = await predict(without(text));

			return other && !sameUrl(other, live.url)
				? { live: live.url, next: other, kept: true, useNew: (current) => useNew(without(current)) }
				: undefined;
		}

		// Someone already chose to redirect the old address
		if (toList(getField(matter.data, ["aliases"])).some(isAlias)) return undefined;

		const last = live.url.replace(/\/+$/, "").split("/").pop() ?? "";
		const keep = (current: string): string => setField(current, ["slug"], decoded(last));
		const canKeep = sameUrl(await predict(keep(text)) ?? "", live.url);

		return { live: live.url, next, kept: false, keep: canKeep ? keep : undefined, useNew };
	}
}

function decoded(value: string): string {
	try {
		return decodeURIComponent(value);
	} catch {
		return value;
	}
}

async function readSaved(file: string): Promise<string> {
	return new TextDecoder().decode(await vscode.workspace.fs.readFile(vscode.Uri.file(file)));
}
