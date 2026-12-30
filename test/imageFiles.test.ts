import * as assert from "assert";
import * as fs from "fs";
import * as path from "path";
import { findSame, freeName, importTarget, suggestName } from "../src/imageFiles";
import { makeConfig, NOW, tempDir, write } from "./helpers";

describe("suggestName", () => {
	it("keeps a name that says something and otherwise uses that of the page", () => {
		assert.strictEqual(suggestName("My Désk (1).JPG", "/s/content/drafts/a.md"), "my-desk-1.jpg");
		assert.strictEqual(suggestName("image.png", "/s/content/posts/2026/12-30-looking-back.md"), "looking-back.png");
		assert.strictEqual(suggestName("image-2.png", "/s/content/posts/looking-back/index.md"), "looking-back.png");
		assert.strictEqual(suggestName("image.png", "/s/content/posts/2026-12-30-looking-back.md"), "looking-back.png");
		assert.strictEqual(suggestName("image of a desk.png", "/s/content/a.md"), "image-of-a-desk.png");
	});
});

describe("importTarget", () => {
	const settings = { usePageBundle: false, imagesDir: "assets/images", organizeByDate: true };

	it("follows the settings of Hugo Image Importer", () => {
		const page = "/s/content/posts/a.md";

		assert.deepStrictEqual(importTarget("/s", page, "UTC", settings, NOW), { dir: path.join("/s", "assets/images/2026/12"), prefix: "/images/2026/12/" });
		assert.deepStrictEqual(importTarget("/s", page, "UTC", { ...settings, imagesDir: "static", organizeByDate: false }, NOW), { dir: path.join("/s", "static"), prefix: "/" });
		// A page that isn't a bundle can't own files
		assert.strictEqual(importTarget("/s", page, "UTC", { ...settings, usePageBundle: true }, NOW).prefix, "/images/2026/12/");
		assert.deepStrictEqual(importTarget("/s", "/s/content/posts/a/index.md", "UTC", { ...settings, usePageBundle: true }, NOW), { dir: "/s/content/posts/a", prefix: "" });
	});

	it("uses the month of the site", () => {
		assert.strictEqual(importTarget("/s", "/s/content/a.md", "Asia/Tokyo", settings, new Date("2026-12-31T20:00:00Z")).prefix, "/images/2027/01/");
	});
});

describe("new image files", () => {
	it("don't replace or repeat others", async () => {
		const root = tempDir();

		write(root, { "assets/images/a.png": "one", "static/b.png": "two", "content/posts/x/index.md": "", "content/posts/x/own.png": "own" });

		const dir = path.join(root, "assets/images");
		const taken = new Set<string>();

		assert.strictEqual(freeName(dir, "a.png", taken), "a-1.png");
		assert.strictEqual(freeName(dir, "a.png", taken), "a-2.png");

		const same = (text: string, page = "content/posts/y.md"): Promise<string | undefined> => findSame(root, makeConfig(root), path.join(root, page), Buffer.from(text));

		assert.strictEqual(await same("one"), "/images/a.png");
		assert.strictEqual(await same("two"), "/b.png");
		assert.strictEqual(await same("new"), undefined);
		// Another page can't use what belongs to a bundle
		assert.strictEqual(await same("own"), undefined);
		assert.strictEqual(await same("own", "content/posts/x/index.md"), "own.png");
		fs.rmSync(root, { recursive: true });
	});
});
