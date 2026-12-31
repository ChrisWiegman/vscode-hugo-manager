import type { Block } from "./blocks";
import type { LiveRow } from "./live";

export type FieldKind = "text" | "longText" | "number" | "boolean" | "date" | "list" | "taxonomy" | "image" | "readonly";

export type FieldInput = string | boolean | string[];

export interface FieldState {
	/** Path of the field in the front matter, joined with dots. */
	id: string;
	label: string;
	kind: FieldKind;
	multiple: boolean;
	more: boolean;
	value: FieldInput;
	/** How to show a date field: with a time or as a day only. */
	withTime?: boolean;
	suggestions?: string[];
	/** The few that fit this page, shown without typing. */
	fitting?: string[];
}

export interface Button {
	id: string;
	label: string;
	primary?: boolean;
	title?: string;
}

export interface CheckState {
	message: string;
	blocks: boolean;
	offset?: number;
	field?: string;
}

export type CardMode = "publish" | "schedule" | "update" | "send" | "save" | "revert";

/** The confirmation shown before anything is published. */
export interface CardState {
	mode: CardMode;
	heading: string;
	busy: boolean;
	/** Set when a date can be picked. */
	calendar?: {
		day: string;
		time: string;
		today: string;
		suggested: boolean;
		planned: Record<string, string[]>;
	};
	when?: string;
	address?: string;
	path?: { value: string; editable: boolean; moves: boolean };
	/** What is sent, when the site has somewhere to send it. */
	sends?: { to: string; files: { name: string; change: string }[]; commits: string[] };
	notes: string[];
	checks: CheckState[];
	error?: string;
	confirm: Button[];
}

export interface PageState {
	/** Stays the same when the file gets another name, so the form can too. */
	key: string;
	file: string;
	type: string;
	status: "draft" | "scheduled" | "published" | "expired" | "none";
	statusText: string;
	/** Says that the latest version is only on this computer, or where a draft is kept. */
	backup?: { text: string; title: string; needed: boolean };
	address?: string;
	addressIsLive: boolean;
}

export interface PageRow {
	file: string;
	title: string;
	detail: string;
}

export interface DetailsState {
	page?: PageState;
	/** Shown instead of a page. */
	empty?: string;
	error?: { message: string; line: number };
	readOnly?: string;
	fields: FieldState[];
	/** What is worth fixing in a page that isn't live yet, or only the empty fields of one that is. */
	checks: CheckState[];
	notice?: { text: string; old?: string; new?: string; warning: boolean; buttons: Button[] };
	/** Set for a page that should be online. The rows are there once someone has asked for them. */
	live?: { checking: boolean; time?: string; rows: LiveRow[]; canSignIn: boolean };
	/** Pages this one links to, those that link here, and others about the same things. */
	linksTo: PageRow[];
	linkedFrom: PageRow[];
	related: PageRow[];
	/** A line about the length of the text. */
	stats?: string;
	actions: Button[];
	card?: CardState;
	/** Highest edit already in this state, so older values don't replace newer typing. */
	edit: number;
}

export type ToDetails =
	| { type: "state"; state: DetailsState }
	| { type: "focus"; field: string };

export type FromDetails =
	| { type: "ready" }
	| { type: "edit"; /** Key of the page, or its path. */ file: string; id: string; value: FieldInput; edit: number }
	| { type: "action"; id: string }
	| { type: "body" }
	| { type: "show"; offset?: number; field?: string; line?: number }
	| { type: "openAddress" }
	| { type: "live"; signIn: boolean }
	| { type: "openLive"; index: number }
	| { type: "page"; file: string; how: "open" | "insert" | "preview" }
	| { type: "plan"; day?: string; time?: string; path?: string }
	| { type: "confirm"; id: string }
	| { type: "diff"; index: number }
	| { type: "image"; id: string; from: "site" | "computer" };

export interface ImageState {
	uri: string;
	path: string;
	name: string;
	size: string;
	month: string;
	text: string;
	alt: string;
	usedHere: boolean;
	uses: { source: string; title: string }[];
}

export type ToImages = { type: "images"; images: ImageState[]; purpose: string; query?: string };

export type FromImages =
	| { type: "ready" }
	| { type: "choose"; path: string; alt: string }
	| { type: "openPage"; source: string }
	| { type: "change"; path: string; how: "rename" | "replace" };

export type ToPreview =
	| { type: "show"; url?: string; message?: string; error?: string; button?: Button }
	| { type: "scroll"; blocks: Block[] }
	| { type: "card"; card: ShareCard };

/** What a link to the page looks like on other sites. */
export interface ShareCard {
	title: string;
	description: string;
	site: string;
	/** Only set when the image can be shown. */
	image?: string;
	alt: string;
	notes: string[];
}

export type FromPreview = { type: "ready" } | { type: "card" } | { type: "link"; url: string } | { type: "button"; id: string } | { type: "source"; blocks: Block[] };

/** Between the preview and the script that runs inside the site. */
export type ToFrame = { kanaCms: "scroll"; blocks: Block[] } | { kanaCms: "theme"; theme: string };

export type FromFrame = { kanaCms: "ready"; hasThemes: boolean } | { kanaCms: "link"; url: string } | { kanaCms: "source"; blocks: Block[] };
