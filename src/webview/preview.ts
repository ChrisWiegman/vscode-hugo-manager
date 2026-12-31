import type { FromFrame, FromPreview, ShareCard, ToFrame, ToPreview } from "../messages";
import { h } from "./dom";
import "./preview.css";

interface Choices {
	size: string;
	theme: string;
	card?: boolean;
}

declare function acquireVsCodeApi(): { postMessage(message: FromPreview): void; getState(): Choices | undefined; setState(state: Choices): void };

/** Width of the page in pixels. */
const SIZES: Record<string, number> = { phone: 390, tablet: 768, desktop: 1280 };

const vscode = acquireVsCodeApi();
const app = document.getElementById("app")!;
const choices: Choices = vscode.getState() ?? { size: "", theme: "" };
const error = h("div", { class: "error", role: "alert", hidden: true });
const message = h("div", { class: "message", role: "status", hidden: true });
const stage = h("div", { class: "stage", hidden: true });
let frame: HTMLIFrameElement | undefined;
let shown: string | undefined;
let place: Extract<ToFrame, { hugoManager: "scroll" }> | undefined;

function choice(label: string, key: "size" | "theme", options: [string, string][], changed: () => void): HTMLSelectElement {
	const select = h("select", { "aria-label": label, title: label, change: () => {
		choices[key] = select.value;
		vscode.setState(choices);
		changed();
	} }, ...options.map(([value, name]) => h("option", { value }, name)));

	select.value = choices[key];

	return select;
}

const size = choice("Size of the page", "size", [["", "Fit"], ["phone", "Phone"], ["tablet", "Tablet"], ["desktop", "Desktop"]], () => resize());
const theme = choice("Colors of the page", "theme", [["", "Automatic"], ["light", "Light"], ["dark", "Dark"]], () => toFrame({ hugoManager: "theme", theme: choices.theme }));
const cardButton = h("button", { class: "secondary", title: "Show how a link to this page looks on other sites", click: () => {
	choices.card = !choices.card;
	vscode.setState(choices);
	showCard();
} }, "Card");
const bar = h("div", { class: "bar", hidden: true }, size, theme, cardButton);
const card = h("section", { class: "share", "aria-label": "How a link looks on other sites", hidden: true });

/** Asks for the card when it's open. It arrives a moment later. */
function showCard(): void {
	cardButton.setAttribute("aria-pressed", String(Boolean(choices.card)));

	if (choices.card) {
		vscode.postMessage({ type: "card" });
	} else {
		card.hidden = true;
	}
}

function renderCard({ title, description, site, image, alt, notes }: ShareCard): void {
	card.hidden = !choices.card;
	card.replaceChildren(
		h("div", { class: "link-card" }, ...[
			image && h("img", { src: image, alt }),
			h("div", { class: "text" }, h("span", { class: "hint" }, site), h("strong", {}, title), h("span", { class: "description" }, description)),
		].filter((item) => item instanceof HTMLElement)),
		...notes.map((note) => h("p", { class: "hint" }, note)),
	);
}

theme.hidden = true;
app.append(bar, error, message, card, stage);

function toFrame(data: ToFrame): void {
	frame?.contentWindow?.postMessage(data, "*");
}

/** Shows the page at the chosen width, made smaller when the panel is narrower. */
function resize(): void {
	if (!frame || !stage.clientWidth) return;

	const width = SIZES[choices.size];
	const scale = width ? Math.min(1, stage.clientWidth / width) : 1;

	stage.classList.toggle("sized", Boolean(width));
	frame.style.width = width ? `${width}px` : "";
	frame.style.height = `${100 / scale}%`;
	frame.style.transform = scale < 1 ? `scale(${scale})` : "";
	frame.style.marginLeft = width && scale === 1 ? `${Math.floor((stage.clientWidth - width) / 2)}px` : "";
}

new ResizeObserver(resize).observe(stage);

function fromFrame(data: Partial<FromFrame> | undefined): void {
	switch (data?.hugoManager) {
		case "link":
			if (typeof data.url === "string") vscode.postMessage({ type: "link", url: data.url });

			break;
		case "source":
			if (Array.isArray(data.blocks)) vscode.postMessage({ type: "source", blocks: data.blocks });

			break;
		case "ready":
			theme.hidden = !data.hasThemes;

			if (choices.theme && data.hasThemes) toFrame({ hugoManager: "theme", theme: choices.theme });

			// Hugo's reload keeps its own place, so only a new page needs one
			if (place) toFrame(place);

			place = undefined;
			showCard();
			break;
	}
}

window.addEventListener("message", ({ data, source }: MessageEvent<ToPreview | FromFrame>) => {
	if (frame && source === frame.contentWindow) {
		fromFrame(data as FromFrame);

		return;
	}

	if (!("type" in data)) return;

	if (data.type === "scroll") {
		place = { hugoManager: "scroll", blocks: data.blocks };
		toFrame(place);

		return;
	}

	if (data.type === "card") {
		renderCard(data.card);

		return;
	}

	error.hidden = !data.error;
	error.textContent = data.error ?? "";
	message.hidden = !data.message;
	message.replaceChildren(h("p", {}, data.message ?? ""));

	if (data.button) {
		const { button } = data;

		message.append(
			h("button", { click: () => vscode.postMessage({ type: "button", id: button.id }) }, button.label),
			h("button", { class: "secondary", click: () => vscode.postMessage({ type: "button", id: "path" }) }, "Set Its Path"),
		);
	}

	// Hugo reloads the page by itself, so the frame only changes for another address
	if (data.url && data.url !== shown) {
		const next = h("iframe", { src: data.url, title: "Preview of the page" });

		frame?.remove();
		frame = next;
		stage.append(next);
	}

	shown = data.url ?? shown;
	stage.hidden = bar.hidden = !frame || Boolean(data.message);

	if (data.message) {
		shown = undefined;
		card.hidden = true;
	}

	resize();
});

vscode.postMessage({ type: "ready" });
