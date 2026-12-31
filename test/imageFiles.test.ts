import * as assert from "assert";
import * as fs from "fs";
import * as path from "path";
import { findSame, freeName, importTarget, mentionsOf, renameInText, suggestName } from "../src/imageFiles";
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

describe("renameInText", () => {
	const config = makeConfig("/site", { baseurl: "https://example.com/blog/" });
	const rename = (text: string, imagePath: string, name = "new.jpg"): string => renameInText(text, imagePath, name, config)
		.reverse()
		.reduce((result, { start, end }) => result.slice(0, start) + name + result.slice(end), text);

	it("changes every way an image is written, and nothing that only looks like it", () => {
		assert.strictEqual(
			rename("---\nimages: [/images/a.jpg, images/a.jpg]\n---\n![A](/images/a.jpg \"T\") <img src='/blog/images/a.jpg'> [b](https://example.com/blog/images/a.jpg)", "/images/a.jpg"),
			"---\nimages: [/images/new.jpg, images/new.jpg]\n---\n![A](/images/new.jpg \"T\") <img src='/blog/images/new.jpg'> [b](https://example.com/blog/images/new.jpg)",
		);

		for (const text of ["`/images/a.jpg`", "/other/images/a.jpg", "https://other.com/images/a.jpg", "/images/a.jpg.webp", "/images/a.jpgx", "/images/ba.jpg", "```\n/images/a.jpg\n```"]) assert.strictEqual(rename(text, "/images/a.jpg"), text);
	});

	it("knows encoded names and images that belong to 1 page", () => {
		assert.strictEqual(rename("![](/images/my%20desk.jpg) ![](</images/my desk.jpg>)", "/images/my desk.jpg"), "![](/images/new.jpg) ![](</images/new.jpg>)");
		assert.strictEqual(rename("![](/images/a%20%281%29.jpg)", "/images/a (1).jpg"), "![](/images/new.jpg)");
		assert.strictEqual(rename("![](own.jpg) ![](./own.jpg) ![](/images/own.jpg)", "own.jpg"), "![](new.jpg) ![](./new.jpg) ![](/images/own.jpg)");
	});
});

describe("mentionsOf", () => {
	it("finds templates and data, but not what Hugo made", async () => {
		const root = tempDir();

		write(root, { "layouts/home.html": "<img src=\"/images/a.jpg\">", "data/slides.yaml": "- images/a.jpg", "public/index.html": "/images/a.jpg", "content/a.md": "/images/a.jpg", "layouts/b.html": "/images/b.jpg" });
		assert.deepStrictEqual(await mentionsOf(root, "/images/a.jpg", new Set([path.join(root, "content/a.md")])), ["data/slides.yaml", "layouts/home.html"]);
		fs.rmSync(root, { recursive: true });
	});
});
