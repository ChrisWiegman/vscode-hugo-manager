import type { FromImages, ImageState, ToImages } from "../messages";
import { fill, h } from "./dom";
import "./images.css";

declare function acquireVsCodeApi(): { postMessage(message: FromImages): void };

const vscode = acquireVsCodeApi();
const app = document.getElementById("app")!;
const FILTERS: [string, (image: ImageState) => boolean][] = [
	["All images", () => true],
	["Used on this page", (image) => image.usedHere],
	["Used elsewhere", (image) => !image.usedHere && image.uses.length > 0],
	["Not used in content", (image) => image.uses.length === 0],
];

let images: ImageState[] = [];
let shown: ImageState[] = [];
let tiles: HTMLElement[] = [];
let selected = -1;

const purpose = h("p", { class: "hint" });
const count = h("span", { class: "hint", role: "status" });
const search = h("input", { type: "search", placeholder: "Search by file name, alt text or the page it was used on", "aria-label": "Search images", input: () => render() });
const filter = h("select", { "aria-label": "Show", change: () => render() }, ...FILTERS.map(([name], i) => h("option", { value: i }, name)));
const grid = h("main");
const side = h("aside", { hidden: true, "aria-label": "Selected image" });

app.append(h("header", {}, purpose, h("div", { class: "bar" }, search, filter, count)), h("div", { class: "content" }, grid, side));

function monthTitle(month: string): string {
	if (!month) return "No Date";

	return new Intl.DateTimeFormat("en-US", { month: "long", year: "numeric", timeZone: "UTC" }).format(new Date(`${month}-01`));
}

function fold(text: string): string {
	return text.normalize("NFKD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
}

function render(): void {
	const words = fold(search.value).split(/\s+/).filter(Boolean);
	const [, matches] = FILTERS[Number(filter.value)];

	shown = images.filter((image) => matches(image) && words.every((word) => image.text.includes(word)));
	selected = -1;
	side.hidden = true;
	count.textContent = `${shown.length} ${shown.length === 1 ? "image" : "images"}`;
	tiles = shown.map((image, i) => h(
		"button",
		{
			class: "tile",
			title: image.path,
			"aria-label": [image.name, image.alt].filter(Boolean).join(", "),
			tabindex: i === 0 ? 0 : -1,
			click: () => select(i),
			focus: () => select(i, false),
			dblclick: () => choose(),
		},
		// Large files load only when they are about to be seen
		h("img", { src: image.uri, alt: "", loading: "lazy", decoding: "async" }),
		h("span", {}, image.name),
	));

	const sections: HTMLElement[] = [];

	for (const [i, image] of shown.entries()) {
		if (image.month !== shown[i - 1]?.month) sections.push(h("section", {}, h("h2", {}, monthTitle(image.month)), h("div", { class: "grid" })));

		sections[sections.length - 1].lastElementChild!.append(tiles[i]);
	}

	grid.replaceChildren(...sections.length > 0 ? sections : [h("p", { class: "hint" }, images.length > 0 ? "No images match." : "This site has no images yet.")]);
}

function select(i: number, focus = true): void {
	const image = shown[i];

	if (!image) return;

	if (focus) tiles[i].focus();

	if (i === selected) return;

	tiles[selected]?.removeAttribute("aria-current");

	for (const tile of tiles) tile.tabIndex = -1;

	selected = i;
	tiles[i].tabIndex = 0;
	tiles[i].setAttribute("aria-current", "true");
	side.hidden = false;

	const picture = h("img", { src: image.uri, alt: image.alt });
	const size = h("p", { class: "hint" }, image.size);

	picture.addEventListener("load", () => {
		size.textContent = `${picture.naturalWidth} × ${picture.naturalHeight}, ${image.size}`;
	});
	fill(
		side,
		picture,
		h("p", { class: "path" }, image.path),
		size,
		h("p", {}, image.alt || "No alt text yet"),
		h("button", { click: () => choose() }, "Use Image"),
		h(
			"div",
			{ class: "bar" },
			h("button", { class: "secondary", click: () => vscode.postMessage({ type: "change", path: image.path, how: "rename" }) }, "Rename…"),
			h("button", { class: "secondary", click: () => vscode.postMessage({ type: "change", path: image.path, how: "replace" }) }, "Replace…"),
		),
		h("h3", {}, image.uses.length > 0 ? "Used on" : "Not used in content"),
		h("ul", {}, ...image.uses.map((use) => h("li", {}, h("button", { class: "link", click: () => vscode.postMessage({ type: "openPage", source: use.source }) }, use.title)))),
		image.uses.length === 0 && h("p", { class: "hint" }, "A template or another file may still need it."),
	);
}

function choose(): void {
	const image = shown[selected];

	if (image) vscode.postMessage({ type: "choose", path: image.path, alt: image.alt });
}

/** The tile above or below, which depends on how many fit in a row and where a month ends. */
function vertical(from: number, step: 1 | -1): number {
	const start = tiles[from].getBoundingClientRect();
	let best = from;
	let row: number | undefined;

	for (let i = from + step; i >= 0 && i < tiles.length; i += step) {
		const box = tiles[i].getBoundingClientRect();

		if (Math.abs(box.top - start.top) < 5) continue;

		row ??= box.top;

		if (Math.abs(box.top - row) > 5) break;

		if (best === from || Math.abs(box.left - start.left) < Math.abs(tiles[best].getBoundingClientRect().left - start.left)) best = i;
	}

	return best;
}

grid.addEventListener("keydown", (event) => {
	if (selected < 0) return;

	const moves: Record<string, () => number> = {
		ArrowRight: () => selected + 1,
		ArrowLeft: () => selected - 1,
		ArrowDown: () => vertical(selected, 1),
		ArrowUp: () => vertical(selected, -1),
		Home: () => 0,
		End: () => tiles.length - 1,
	};
	const next = moves[event.key]?.();

	if (next !== undefined) {
		event.preventDefault();
		select(Math.max(0, Math.min(next, tiles.length - 1)));
	} else if (event.key === "Enter") {
		event.preventDefault();
		choose();
	}
});

search.addEventListener("keydown", (event) => {
	if (event.key === "Enter" && shown.length > 0) {
		select(0, false);
		choose();
	} else if (event.key === "ArrowDown" && shown.length > 0) {
		event.preventDefault();
		select(0);
	}
});

window.addEventListener("message", ({ data }: MessageEvent<ToImages>) => {
	({ images } = data);
	purpose.textContent = data.purpose;
	render();
	search.focus();
});

vscode.postMessage({ type: "ready" });
