import type { Button, CardState, CheckState, DetailsState, FieldInput, FieldState, FromDetails, PageRow, ToDetails } from "../messages";
import { fill, h } from "./dom";
import "./details.css";

declare function acquireVsCodeApi(): { postMessage(message: FromDetails): void };

const vscode = acquireVsCodeApi();
const TYPING_DELAY_MS = 250;
const MAX_SUGGESTIONS = 50;
const WEEKDAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];

/** Search engines and cards cut these off, so their length matters. */
const COUNTED = new Set(["title", "description"]);

const count = (number: number, name: string): string => `${number} ${name}${number === 1 ? "" : "s"}`;

let edits = 0;
let ids = 0;

/** 1 field with its label. It never replaces what is being typed with an older value. */
abstract class Field {
	readonly element: HTMLElement;
	protected readonly inputId = `field-${++ids}`;
	private timer?: number;
	private waiting?: FieldInput;
	private sent = 0;

	constructor(protected state: FieldState, private readonly file: string) {
		this.element = h("div", { class: "field" });
	}

	update(state: FieldState, edit: number): void {
		this.state = state;

		if (this.waiting === undefined && this.sent <= edit) this.show(state);
	}

	focus(): void {
		this.element.querySelector<HTMLElement>("input, textarea")?.focus();
	}

	/** Sends the value once typing pauses. */
	protected change(value: FieldInput, now = false): void {
		this.waiting = value;
		clearTimeout(this.timer);

		if (now) {
			this.flush();
		} else {
			this.timer = window.setTimeout(() => this.flush(), TYPING_DELAY_MS);
		}
	}

	flush(): void {
		clearTimeout(this.timer);

		if (this.waiting === undefined) return;

		this.sent = ++edits;
		vscode.postMessage({ type: "edit", file: this.file, id: this.state.id, value: this.waiting, edit: this.sent });
		this.waiting = undefined;
	}

	protected label(): HTMLElement {
		return h("label", { for: this.inputId }, this.state.label);
	}

	protected abstract show(state: FieldState): void;
}

class TextField extends Field {
	private readonly input: HTMLInputElement | HTMLTextAreaElement;
	private readonly length = h("span", { class: "hint length" });

	constructor(state: FieldState, file: string) {
		super(state, file);

		const isLong = state.kind === "longText";
		const props = {
			id: this.inputId,
			input: () => {
				this.grow();
				this.count();

				if (this.isComplete()) this.change(this.input.value);
			},
			blur: () => {
				this.flush();

				// What can't be used isn't in the file, so show what is
				if (!this.isComplete()) this.show(this.state);
			},
			keydown: (event: KeyboardEvent) => {
				if (state.id.toLowerCase() !== "title" || event.key !== "Enter" || event.isComposing) return;

				event.preventDefault();
				this.flush();
				vscode.postMessage({ type: "body" });
			},
		};

		this.input = isLong
			? h("textarea", { ...props, rows: 2 })
			: h("input", { ...props, type: state.kind === "date" ? state.withTime ? "datetime-local" : "date" : "text", inputmode: state.kind === "number" ? "decimal" : undefined });
		this.element.append(this.label(), this.input);

		if (COUNTED.has(state.id.toLowerCase())) this.element.append(this.length);

		this.show(state);
	}

	/** A number can still be half typed, such as "-". */
	private isComplete(): boolean {
		return this.state.kind !== "number" || !Number.isNaN(Number(this.input.value));
	}

	protected show(state: FieldState): void {
		// Setting the same value would move the cursor
		if (this.input.value !== state.value) this.input.value = String(state.value);

		this.count();
		requestAnimationFrame(() => this.grow());
	}

	private count(): void {
		const { length } = [...this.input.value];

		this.length.hidden = length === 0;
		this.length.textContent = count(length, "character");
	}

	private grow(): void {
		if (!(this.input instanceof HTMLTextAreaElement)) return;

		this.input.style.height = "auto";
		this.input.style.height = `${this.input.scrollHeight + 2}px`;
	}
}

class CheckField extends Field {
	private readonly input: HTMLInputElement;

	constructor(state: FieldState, file: string) {
		super(state, file);
		this.input = h("input", { id: this.inputId, type: "checkbox", change: () => this.change(this.input.checked, true) });
		this.element.classList.add("check");
		this.element.append(this.input, this.label());
		this.show(state);
	}

	protected show(state: FieldState): void {
		this.input.checked = state.value === true;
	}
}

class ReadOnlyField extends Field {
	private readonly text = h("span", { class: "raw" });

	constructor(state: FieldState, file: string) {
		super(state, file);
		this.element.append(
			h("span", { class: "label" }, state.label),
			h("div", { class: "row" }, this.text, h("button", { class: "link", click: () => vscode.postMessage({ type: "show", line: 0 }) }, "Edit in the file")),
		);
		this.show(state);
	}

	protected show(state: FieldState): void {
		this.text.textContent = String(state.value) || "Empty";
	}
}

/** A text box that offers values already in use. */
class SuggestBox {
	readonly element: HTMLElement;
	readonly input: HTMLInputElement;
	private readonly list: HTMLElement;
	private options: string[] = [];
	/** What was typed, offered last when nothing in use is called that. */
	private added?: string;
	private active = -1;

	constructor(id: string, private readonly suggest: () => string[], private readonly pick: (value: string) => void, placeholder: string, private readonly isFreeText = false) {
		const listId = `${id}-list`;

		this.list = h("ul", { id: listId, role: "listbox", hidden: true });
		this.input = h("input", {
			id,
			type: "text",
			role: "combobox",
			placeholder,
			autocomplete: "off",
			"aria-autocomplete": "list",
			"aria-controls": listId,
			"aria-expanded": "false",
			input: () => this.open(),
			focus: () => this.open(),
			click: () => this.open(),
			blur: () => this.close(),
			keydown: (event: KeyboardEvent) => this.onKey(event),
		});
		this.element = h("div", { class: "suggest" }, this.input, this.list);
	}

	private open(): void {
		const typed = this.input.value.trim();
		const query = typed.toLowerCase();
		const words = query.split(/\s+/);
		const all = this.suggest();
		// The value itself isn't a suggestion for a box that keeps its value
		const matches = all.filter((option) => words.every((word) => option.toLowerCase().includes(word)) && !(this.isFreeText && option === this.input.value));

		// The same one comes first, then those starting with the text, and the rest stay in order of use
		const rank = (option: string): number => option.toLowerCase() === query ? 0 : option.toLowerCase().startsWith(query) ? 1 : 2;

		this.options = (query ? [...matches].sort((a, b) => rank(a) - rank(b)) : matches).slice(0, MAX_SUGGESTIONS);
		this.added = query && !this.isFreeText && !matches.some((option) => rank(option) === 0) ? typed : undefined;

		if (this.added !== undefined) this.options.push(this.added);

		// Something that only has the text in the middle, such as "Smart" for "art", is rarely what was meant
		this.active = !query || this.isFreeText ? -1 : rank(this.options[0]) < 2 ? 0 : this.options.length - 1;
		this.render();
	}

	private render(): void {
		const isOpen = this.options.length > 0;

		this.list.hidden = !isOpen;
		this.input.setAttribute("aria-expanded", String(isOpen));
		this.list.replaceChildren(...this.options.map((option, i) => h("li", {
			id: `${this.list.id}-${i}`,
			role: "option",
			"aria-selected": String(i === this.active),
			// The click would come after the box lost the focus and closed
			mousedown: (event: MouseEvent) => {
				event.preventDefault();
				this.choose(option);
			},
		}, this.added !== undefined && i === this.options.length - 1 ? `Add “${option}”` : option)));

		if (this.active >= 0) {
			this.input.setAttribute("aria-activedescendant", `${this.list.id}-${this.active}`);
			this.list.children[this.active]?.scrollIntoView({ block: "nearest" });
		} else {
			this.input.removeAttribute("aria-activedescendant");
		}
	}

	private close(): void {
		this.options = [];
		this.active = -1;
		this.render();
	}

	private choose(value: string): void {
		if (!this.isFreeText) this.input.value = "";

		this.close();
		this.pick(value);
	}

	private onKey(event: KeyboardEvent): void {
		if (event.isComposing) return;

		if (event.key === "ArrowDown" || event.key === "ArrowUp") {
			event.preventDefault();

			if (this.options.length === 0) this.open();

			const last = this.options.length - 1;

			if (event.key === "ArrowDown") {
				this.active = this.active < last ? this.active + 1 : Math.min(0, last);
			} else {
				this.active = this.active > 0 ? this.active - 1 : last;
			}

			this.render();
		} else if (event.key === "Enter") {
			event.preventDefault();

			const typed = this.input.value.trim();
			const same = this.suggest().find((option) => option.toLowerCase() === typed.toLowerCase());
			const value = this.active >= 0 ? this.options[this.active] : same ?? typed;

			if (value) this.choose(value);
		} else if (event.key === "Escape" && !this.list.hidden) {
			event.stopPropagation();
			this.close();
		} else if (event.key === "Tab") {
			this.close();
		}
	}
}

function imageButtons(id: string): HTMLElement {
	return h(
		"div",
		{ class: "buttons" },
		h("button", { class: "secondary", click: () => vscode.postMessage({ type: "image", id, from: "site" }) }, "Reuse…"),
		h("button", { class: "secondary", click: () => vscode.postMessage({ type: "image", id, from: "computer" }) }, "From This Computer…"),
	);
}

class ListField extends Field {
	private items: string[] = [];
	private readonly chips = h("ul", { class: "chips" });
	private readonly fitting = h("div", { class: "fitting" });
	private readonly box: SuggestBox;

	constructor(state: FieldState, file: string) {
		super(state, file);
		this.box = new SuggestBox(
			this.inputId,
			() => (this.state.suggestions ?? []).filter((option) => !this.items.includes(option)),
			(value) => this.set(this.items.includes(value) ? this.items : [...this.items, value]),
			state.kind === "image" ? "Add an image" : "Add",
		);
		this.box.input.addEventListener("keydown", (event) => {
			if (event.key === "Backspace" && this.box.input.value === "" && this.items.length > 0) this.set(this.items.slice(0, -1));
		});
		this.element.append(this.label(), this.chips, this.box.element, this.fitting);

		if (state.kind === "image") this.element.append(imageButtons(state.id));

		this.show(state);
	}

	protected show(state: FieldState): void {
		this.items = [...state.value as string[]];
		this.render();
	}

	private set(items: string[]): void {
		this.items = items;
		this.render();
		this.change(items, true);
	}

	private render(): void {
		const fitting = (this.state.fitting ?? []).filter((term) => !this.items.includes(term));

		this.fitting.hidden = fitting.length === 0;
		fill(this.fitting, ...fitting.map((term) => h("button", { class: "link", "data-key": `fits-${term}`, "aria-label": `Add ${term}`, click: () => this.set([...this.items, term]) }, `+ ${term}`)));
		this.chips.hidden = this.items.length === 0;
		this.chips.replaceChildren(...this.items.map((item, i) => h("li", { title: item }, h("span", {}, item), h("button", {
			"aria-label": `Remove ${item}`,
			click: () => {
				this.set(this.items.filter((_, at) => at !== i));
				this.box.input.focus();
				this.box.input.dispatchEvent(new Event("blur"));
			},
		}, "×"))));
	}
}

class ImageField extends Field {
	private readonly box: SuggestBox;

	constructor(state: FieldState, file: string) {
		super(state, file);
		this.box = new SuggestBox(this.inputId, () => this.box.input.value ? this.state.suggestions ?? [] : [], (value) => {
			this.box.input.value = value;
			this.change(value, true);
		}, "Path of an image", true);
		this.box.input.addEventListener("input", () => this.change(this.box.input.value));
		this.box.input.addEventListener("blur", () => this.flush());
		this.element.append(this.label(), this.box.element, imageButtons(state.id));
		this.show(state);
	}

	protected show(state: FieldState): void {
		if (this.box.input.value !== state.value) this.box.input.value = String(state.value);
	}
}

function makeField(state: FieldState, file: string): Field {
	switch (state.kind) {
		case "taxonomy":
		case "list": return new ListField(state, file);
		case "image": return state.multiple ? new ListField(state, file) : new ImageField(state, file);
		case "boolean": return new CheckField(state, file);
		case "readonly": return new ReadOnlyField(state, file);
		default: return new TextField(state, file);
	}
}

// --- The confirmation before publishing ---

let shownMonth: string | undefined;
let cardFor: string | undefined;

const pad = (value: number): string => String(value).padStart(2, "0");

function calendar(card: CardState): HTMLElement {
	const { day, today, planned } = card.calendar!;
	const month = shownMonth ??= day.slice(0, 7);
	const [year, number] = month.split("-").map(Number);
	const first = new Date(Date.UTC(year, number - 1, 1));
	const days = new Date(Date.UTC(year, number, 0)).getUTCDate();
	// Moves the first day under its weekday. Inline styles aren't allowed here
	const blanks = Array.from({ length: (first.getUTCDay() + 6) % 7 }, () => h("span"));
	const move = (step: number): void => {
		const next = new Date(Date.UTC(year, number - 1 + step, 1));

		shownMonth = next.toISOString().slice(0, 7);
		render();
	};
	const pick = (value: string): void => {
		shownMonth = value.slice(0, 7);
		vscode.postMessage({ type: "plan", day: value });
	};
	const cells = Array.from({ length: days }, (_, i) => {
		const value = `${month}-${pad(i + 1)}`;
		const titles = planned[value] ?? [];
		const name = new Intl.DateTimeFormat("en-GB", { weekday: "long", day: "numeric", month: "long", timeZone: "UTC" }).format(new Date(value));

		return h("button", {
			class: ["day", titles.length > 0 && "planned", value === today && "today", value < today && "past"].filter(Boolean).join(" "),
			"data-key": `day-${value}`,
			"aria-pressed": String(value === day),
			"aria-label": [name, ...titles].join(", "),
			title: titles.join("\n") || undefined,
			tabindex: value === day || (!day.startsWith(month) && i === 0) ? 0 : -1,
			click: () => pick(value),
			keydown: (event: KeyboardEvent) => {
				const step = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7 }[event.key];

				if (!step) return;

				event.preventDefault();

				const next = new Date(Date.parse(value) + step * 86_400_000).toISOString().slice(0, 10);

				if (!next.startsWith(month)) {
					shownMonth = next.slice(0, 7);
					render();
				}

				document.querySelector<HTMLElement>(`[data-key="day-${next}"]`)?.focus();
			},
		}, String(i + 1));
	});

	return h(
		"div",
		{ class: "calendar" },
		h(
			"div",
			{ class: "month" },
			h("button", { class: "icon", "data-key": "previous", "aria-label": "Previous month", click: () => move(-1) }, "‹"),
			h("span", { "aria-live": "polite" }, new Intl.DateTimeFormat("en-US", { month: "long", year: "numeric", timeZone: "UTC" }).format(first)),
			h("button", { class: "icon", "data-key": "next", "aria-label": "Next month", click: () => move(1) }, "›"),
		),
		h("div", { class: "days" }, ...WEEKDAYS.map((name) => h("span", { "aria-hidden": "true" }, name)), ...blanks, ...cells),
	);
}

function checkItem(check: CheckState): HTMLElement {
	const canShow = check.offset !== undefined || check.field !== undefined;

	return h("li", { class: check.blocks ? "blocks" : "" }, canShow
		? h("button", { class: "link", "data-key": `check-${check.message}`, click: () => vscode.postMessage({ type: "show", offset: check.offset, field: check.field }) }, check.message)
		: check.message);
}

function button(item: Button, click: () => void, disabled = false): HTMLElement {
	return h("button", { class: item.primary ? "" : "secondary", title: item.title, "data-key": `button-${item.id}`, disabled, click }, item.label);
}

/** Whether the list of files is open, as the card is drawn again after every change. */
let sendsOpen = false;

const cardStart = h("div", { class: "part" });
const cardEnd = h("div", { class: "part" });
const timeInput = h("input", {
	id: "time",
	type: "time",
	change: () => {
		if (timeInput.value) vscode.postMessage({ type: "plan", time: timeInput.value });
	},
	blur: () => {
		// An empty time isn't used, so show the one that is
		if (!timeInput.value) timeInput.value = state?.card?.calendar?.time ?? "";
	},
});
const timeHint = h("span", { class: "hint" }, "Your next free day");
const timeRow = h("div", { class: "row time" }, h("label", { for: "time" }, "Time"), timeInput, timeHint);
const cardBox = h("section", { class: "card", "aria-labelledby": "card-heading", hidden: true }, cardStart, timeRow, cardEnd);

/** The time stays in place while the rest is replaced, as every digit typed in it changes the card. */
function renderCard(card: CardState | undefined, isNew: boolean): void {
	cardBox.hidden = !card;
	timeRow.hidden = !card?.calendar;

	if (!card) {
		fill(cardStart);
		fill(cardEnd);

		return;
	}

	cardBox.setAttribute("aria-busy", String(card.busy));

	if (card.calendar) {
		const { time, suggested } = card.calendar;

		if (isNew || document.activeElement !== timeInput) timeInput.value = time;

		timeHint.hidden = !suggested;
	}

	fill(
		cardStart,
		h("h2", { id: "card-heading", tabindex: -1, "data-key": "card-heading" }, card.heading),
		card.calendar && calendar(card),
	);
	fill(
		cardEnd,
		card.when && h("p", { class: "when" }, card.when),
		card.address && h("p", { class: "address" }, card.address),
		card.path && h(
			"div",
			{ class: "field" },
			h("label", { for: "path" }, card.path.moves ? "Moves to" : "File"),
			h("input", {
				id: "path",
				type: "text",
				"data-key": "path",
				value: card.path.value,
				change: (event: Event) => vscode.postMessage({ type: "plan", path: (event.target as HTMLInputElement).value }),
			}),
		),
		card.checks.length > 0 && h("h3", {}, card.checks.some((check) => check.blocks) ? "Fix this first" : "Worth a look"),
		card.checks.length > 0 && h("ul", { class: "checks" }, ...card.checks.map(checkItem)),
		card.sends && h(
			"details",
			{ class: "sends", open: sendsOpen, toggle: (event: Event) => {
				sendsOpen = (event.target as HTMLDetailsElement).open;
			} },
			h("summary", { "data-key": "sends" }, `Sends ${count(card.sends.files.length, "file")}${card.sends.commits.length > 0 ? ` and ${count(card.sends.commits.length, "waiting commit")}` : ""} to ${card.sends.to}`),
			h("ul", {}, ...card.sends.files.map((file, index) => h(
				"li",
				{},
				h("button", { class: "link", "data-key": `file-${index}`, title: "Show what changes", click: () => vscode.postMessage({ type: "diff", index }) }, file.name),
				` ${file.change}`,
			))),
			card.sends.commits.length > 0 && h("p", {}, "Commits that were already waiting:"),
			card.sends.commits.length > 0 && h("ul", {}, ...card.sends.commits.map((subject) => h("li", {}, subject))),
		),
		...card.notes.map((note) => h("p", { class: "hint" }, note)),
		card.error && h("p", { class: "error", role: "alert" }, card.error),
		h(
			"div",
			{ class: "buttons" },
			...card.confirm.map((item) => button(item, () => vscode.postMessage({ type: "confirm", id: item.id }), card.busy)),
			button({ id: "cancel", label: "Cancel" }, () => vscode.postMessage({ type: "confirm", id: "cancel" })),
		),
	);
}

// --- The panel ---

const app = document.getElementById("app")!;
const top = h("div");
const main = h("div", { class: "fields" });
const more = h("details", {}, h("summary"));
const bottom = h("div", { class: "bottom" });
const related = h("details", { class: "pages" });
const linksTo = h("details", { class: "pages" });
const linkedFrom = h("details", { class: "pages" });
const nearby = h("div", {}, related, linksTo, linkedFrom);
let fields = new Map<string, Field>();
let shape = "";
let state: DetailsState | undefined;
let focusNext: string | undefined;

app.append(top, cardBox, main, more, bottom, nearby);

function render(): void {
	if (!state) return;

	const { page, card, notice, error } = state;
	const isNewCard = card && cardFor !== `${page?.file}|${card.mode}`;

	if (!card || isNewCard) {
		shownMonth = undefined;
		sendsOpen = false;
	}

	cardFor = card && `${page?.file}|${card.mode}`;
	fill(
		top,
		state.empty && h("p", { class: "empty" }, state.empty),
		page && h(
			"header",
			{},
			h("span", { class: `dot ${page.status}`, "aria-hidden": "true" }),
			h("span", {}, [page.type, page.statusText].filter(Boolean).join(" · ")),
			page.backup && h("span", { class: page.backup.needed ? "unsent" : "hint", title: page.backup.title }, page.backup.text),
		),
		page?.address && page.addressIsLive && h("button", { class: "link address", "data-key": "address", title: "Open on the live site", click: () => vscode.postMessage({ type: "openAddress" }) }, page.address),
		error && h(
			"div",
			{ class: "notice warning", role: "alert" },
			h("p", {}, `The front matter can't be read: ${error.message}`),
			h("div", { class: "buttons" }, h("button", { click: () => vscode.postMessage({ type: "show", line: error.line }) }, "Show the Problem")),
		),
		state.readOnly && h("p", { class: "notice" }, state.readOnly),
		notice && h(
			"div",
			{ class: `notice ${notice.warning ? "warning" : ""}`, role: "status" },
			h("p", {}, notice.text),
			notice.old && h("p", { class: "address" }, notice.new ? `Now: ${notice.old}` : notice.old),
			notice.new && h("p", { class: "address" }, `New: ${notice.new}`),
			h("div", { class: "buttons" }, ...notice.buttons.map((item) => button(item, () => vscode.postMessage({ type: "action", id: item.id })))),
		),
	);
	renderCard(card, Boolean(isNewCard));

	const nextShape = JSON.stringify([page?.file, error !== undefined, state.fields.map((field) => [field.id, field.kind, field.multiple, field.more, field.withTime])]);

	if (nextShape !== shape) {
		// A different page or set of fields. What was being typed belongs to the old one, so send it first
		for (const field of fields.values()) field.flush();

		const focused = [...fields].find(([, field]) => field.element.contains(document.activeElement))?.[0];

		shape = nextShape;
		fields = new Map(state.fields.map((field) => [field.id, makeField(field, page?.file ?? "")]));

		const extra = state.fields.filter((field) => field.more);

		main.replaceChildren(...state.fields.filter((field) => !field.more).map((field) => fields.get(field.id)!.element));
		more.replaceChildren(h("summary", {}, `More fields (${extra.length})`), h("div", { class: "fields" }, ...extra.map((field) => fields.get(field.id)!.element)));
		more.hidden = extra.length === 0;

		if (focused) fields.get(focused)?.focus();
	} else {
		for (const field of state.fields) fields.get(field.id)?.update(field, state.edit);
	}

	app.toggleAttribute("inert", false);
	main.toggleAttribute("inert", Boolean(state.readOnly));
	more.querySelector(".fields")?.toggleAttribute("inert", Boolean(state.readOnly));
	fill(
		bottom,
		!card && state.checks.length > 0 && h("ul", { class: "checks", "aria-label": "Worth a look" }, ...state.checks.map(checkItem)),
		!card && state.stats && h("p", { class: "hint stats" }, state.stats),
		!card && state.live && liveBox(state.live),
		!card && state.actions.length > 0 && h("div", { class: "buttons" }, ...state.actions.map((item) => button(item, () => {
			for (const field of fields.values()) field.flush();

			vscode.postMessage({ type: "action", id: item.id });
		}))),
	);

	renderPages(related, "Related", state.related, true);
	renderPages(linksTo, "Links to", state.linksTo, false);
	renderPages(linkedFrom, "Links here", state.linkedFrom, false);

	if (isNewCard) {
		const heading = document.getElementById("card-heading");

		heading?.focus();
		heading?.scrollIntoView({ block: "nearest" });
	}

	if (focusNext) focusField(focusNext);
}

function liveBox({ checking, time, rows, canSignIn }: NonNullable<DetailsState["live"]>): HTMLElement {
	return h(
		"div",
		{ class: "live", role: "status" },
		...rows.map((row, index) => h(
			"p",
			{},
			h("span", { class: `state ${row.state}`, "aria-hidden": "true" }),
			`${row.label}: `,
			row.url ? h("button", { class: "link", "data-key": `live-${index}`, click: () => vscode.postMessage({ type: "openLive", index }) }, row.text) : row.text,
		)),
		h("p", {}, h("button", { class: "link", "data-key": "check-live", disabled: checking, click: () => vscode.postMessage({ type: "live", signIn: false }) }, checking ? "Checking…" : time ? "Check Again" : "Check the Live Page"), time && h("span", { class: "hint" }, ` Checked at ${time}`)),
		canSignIn && h("p", {}, h("button", { class: "link", "data-key": "sign-in", click: () => vscode.postMessage({ type: "live", signIn: true }) }, "Sign In to GitHub"), h("span", { class: "hint" }, " to see the builds of a private repository")),
	);
}

/** The list stays open while its content changes. */
function renderPages(target: HTMLDetailsElement, label: string, rows: PageRow[], canInsert: boolean): void {
	target.hidden = rows.length === 0;
	fill(
		target,
		h("summary", { "data-key": "summary" }, `${label} (${rows.length})`),
		h("ul", {}, ...rows.map((row) => h(
			"li",
			{},
			h("button", { class: "link", "data-key": `open-${row.file}`, title: "Open", click: () => vscode.postMessage({ type: "page", file: row.file, how: "open" }) }, row.title),
			h("span", { class: "hint" }, row.detail),
			h("button", { class: "link", "data-key": `preview-${row.file}`, "aria-label": `Preview ${row.title}`, click: () => vscode.postMessage({ type: "page", file: row.file, how: "preview" }) }, "Preview"),
			canInsert && h("button", { class: "link", "data-key": `insert-${row.file}`, "aria-label": `Insert a link to ${row.title}`, click: () => vscode.postMessage({ type: "page", file: row.file, how: "insert" }) }, "Insert Link"),
		))),
	);
}

function focusField(id: string): void {
	const field = [...fields].find(([key]) => key.toLowerCase() === id.toLowerCase())?.[1];

	if (!field) {
		focusNext = id;

		return;
	}

	focusNext = undefined;

	if (more.contains(field.element)) more.open = true;

	field.focus();
	field.element.scrollIntoView({ block: "nearest" });
}

window.addEventListener("message", ({ data }: MessageEvent<ToDetails>) => {
	if (data.type === "state") {
		({ state } = data);
		render();
	} else if (data.type === "focus") {
		focusField(data.field);
	}
});

document.addEventListener("keydown", (event) => {
	if (event.key === "Escape" && state?.card) vscode.postMessage({ type: "confirm", id: "cancel" });
});

window.addEventListener("blur", () => {
	for (const field of fields.values()) field.flush();
});

vscode.postMessage({ type: "ready" });
