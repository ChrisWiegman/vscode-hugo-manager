import * as assert from "assert";
import * as fs from "fs";
import * as path from "path";
import { imageReferences, importFolder, listImages, markdownImage, resolveImage } from "../src/images";
import { makeConfig, makePage, tempDir, write } from "./helpers";

describe("imageReferences", () => {
	it("finds images in Markdown, HTML, shortcodes and front matter", () => {
		const found = imageReferences(
			"![A [b]](/a.png \"T\") ![](<b c.png>) ![x](/w%20s.png)\n<img src=\"c.png\" alt=\"\">\n{{< figure src=\"d.jpg\" alt=\"Dee\" >}}\n`![](/no.png)`",
			{ images: ["e.png"], cover: { image: "f.webp", alt: "x" } },
		);

		assert.deepStrictEqual(found.map((image) => image.path), ["/a.png", "b c.png", "/w s.png", "c.png", "d.jpg", "e.png", "f.webp"].filter((name) => name));
		assert.strictEqual(found.find((image) => image.path === "d.jpg")?.alt, "Dee");
		assert.strictEqual(found.find((image) => image.path === "c.png")?.checkAlt, false);
	});
});

describe("resolveImage", () => {
	const root = tempDir();
	const find = (name: string): string | undefined => resolveImage(name, path.join(root, "content/a.md"), root, makeConfig(root));

	after(() => fs.rmSync(root, { recursive: true }));

	it("doesn't find a name in another case, as the server that builds the site won't either", () => {
		write(root, { "assets/Images/desk.jpg": "x" });
		assert.strictEqual(find("/Images/desk.jpg"), path.join(root, "assets/Images/desk.jpg"));
		assert.strictEqual(find("/Images/Desk.jpg"), undefined);
		assert.strictEqual(find("/images/desk.jpg"), undefined);
	});

	it("finds a name whose accents are written in another way, and follows links", function() {
		const elsewhere = tempDir();

		write(elsewhere, { "photo.jpg": "x" });
		fs.symlinkSync(path.join(elsewhere, "photo.jpg"), path.join(root, "assets/linked.jpg"));
		assert.strictEqual(find("/linked.jpg"), path.join(root, "assets/linked.jpg"));
		fs.rmSync(elsewhere, { recursive: true });

		if (process.platform !== "darwin") this.skip();

		const name = `${"é".normalize("NFD")}.png`;

		write(root, { [`assets/${name}`]: "x" });
		assert.strictEqual(find("/é.png".normalize("NFC")), path.join(root, "assets", name));
	});
});

describe("importFolder", () => {
	it("follows the setting, but never out of the site", () => {
		assert.strictEqual(importFolder("/site", "assets/images"), "assets/images");
		assert.strictEqual(importFolder("/site", "./static\\img/"), "static/img");
		assert.strictEqual(importFolder("/site", "/assets/x/../images"), "assets/images");
		assert.strictEqual(importFolder("/site", ""), "");
		assert.throws(() => importFolder("/site", "../elsewhere"), /outside the site/);
		assert.throws(() => importFolder("/site", "assets/../../site-2"), /outside the site/);
	});
});

describe("listImages", () => {
	it("knows where images are used, whatever they are called", async () => {
		const root = tempDir();
		const page = (source: string, text: string) => makePage(source, text, { file: path.join(root, source) });

		write(root, {
			"assets/images/2025/08/IMG_1.jpeg": "x",
			"static/logo.png": "x",
			"content/posts/bundle/index.md": "",
			"content/posts/bundle/own.png": "x",
			"content/posts/other/other.png": "x",
		});

		const pages = [
			page("content/posts/old.md", "---\ntitle: Old\ndate: 2025-08-01\ntags: [Home]\n---\n![First alt](/images/2025/08/IMG_1.jpeg)"),
			page("content/posts/new.md", "---\ntitle: My Standing Desk\ndate: 2026-01-01\nimages: [images/2025/08/IMG_1.jpeg]\n---\n![New alt](/images/2025/08/IMG_1.jpeg)"),
		];
		const images = await listImages(root, makeConfig(root), pages, path.join(root, "content/posts/bundle/index.md"));
		const photo = images.find((image) => image.name === "IMG_1.jpeg")!;

		assert.deepStrictEqual(images.map((image) => image.path).sort(), ["/images/2025/08/IMG_1.jpeg", "/logo.png", "own.png"]);
		assert.strictEqual(photo.month, "2025-08");
		assert.deepStrictEqual(photo.uses.map((use) => use.title), ["My Standing Desk", "Old"]);
		assert.strictEqual(photo.alt, "New alt");
		assert.ok(photo.text.includes("desk") && photo.text.includes("home"));
		fs.rmSync(root, { recursive: true });
	});
});

describe("the month of an image", () => {
	it("ignores old file dates, which Git doesn't keep", async () => {
		const root = tempDir();

		write(root, { "static/just-added.png": "x", "static/old.png": "x" });
		fs.utimesSync(path.join(root, "static/old.png"), new Date("2026-01-05"), new Date("2026-01-05"));

		const images = await listImages(root, makeConfig(root), []);

		assert.deepStrictEqual(images.map((image) => [image.name, image.month !== ""]), [["just-added.png", true], ["old.png", false]]);
		fs.rmSync(root, { recursive: true });
	});
});

describe("code", () => {
	it("doesn't take code at the start of a line for a block of it", () => {
		assert.deepStrictEqual(imageReferences("```npm i``` installs it\n\n![A](/a.png)\n", {}).map((image) => image.path), ["/a.png"]);
		assert.deepStrictEqual(imageReferences("```js\n![A](/a.png)\n```\n~~~ `x`\n![B](/b.png)\n~~~\n![C](/c.png)\n", {}).map((image) => image.path), ["/c.png"]);
	});
});

describe("markdownImage", () => {
	it("encodes what would end the path early", () => {
		assert.strictEqual(markdownImage("/a (1).png", "A [b]"), "![A \\[b\\]](/a%20%281%29.png)");
		assert.strictEqual(imageReferences(markdownImage("/a#1?2.png", "Alt"), {})[0].path, "/a#1?2.png");
	});
});

describe("resolveImage", () => {
	it("finds names with a # and paths with something after them", () => {
		const root = tempDir();
		const find = (reference: string) => resolveImage(reference, path.join(root, "content/a.md"), root, makeConfig(root));

		write(root, { "static/c#1.png": "x", "static/a.png": "x" });
		assert.strictEqual(find(imageReferences(markdownImage("/c#1.png", "Alt"), {})[0].path), path.join(root, "static/c#1.png"));
		assert.strictEqual(find("/a.png?v=2#top"), path.join(root, "static/a.png"));
		assert.strictEqual(find("/b#1.png"), undefined);
		fs.rmSync(root, { recursive: true });
	});

	it("never resolves images outside the site root", () => {
		const outer = tempDir();
		const root = path.join(outer, "site");

		write(outer, { "secret.png": "x", "site/assets/ok.png": "x" });
		assert.strictEqual(resolveImage("../../secret.png", path.join(root, "content/a.md"), root, makeConfig(root)), undefined);
		assert.strictEqual(resolveImage("/ok.png", path.join(root, "content/a.md"), root, makeConfig(root)), path.join(root, "assets/ok.png"));
		fs.rmSync(outer, { recursive: true, force: true });
	});
});
