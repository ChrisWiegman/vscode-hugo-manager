import type { FromPreview, ToPreview } from "../messages";
import { h } from "./dom";
import "./preview.css";

declare function acquireVsCodeApi(): { postMessage(message: FromPreview): void };

const vscode = acquireVsCodeApi();
const app = document.getElementById("app")!;
const error = h("div", { class: "error", role: "alert", hidden: true });
const message = h("div", { class: "message", role: "status", hidden: true });
let frame: HTMLIFrameElement | undefined;
let shown: string | undefined;

app.append(error, message);

window.addEventListener("message", ({ data, source }: MessageEvent<ToPreview | { hugoManagerLink?: unknown }>) => {
	if (frame && source === frame.contentWindow) {
		if ("hugoManagerLink" in data && typeof data.hugoManagerLink === "string") vscode.postMessage({ type: "link", url: data.hugoManagerLink });

		return;
	}

	if (!("type" in data)) return;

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
		app.append(next);
	}

	shown = data.url ?? shown;

	if (frame) frame.hidden = Boolean(data.message);

	if (data.message) shown = undefined;
});

vscode.postMessage({ type: "ready" });
