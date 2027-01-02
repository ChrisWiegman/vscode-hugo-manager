import * as assert from "assert";
import * as fs from "fs";
import { SitePage } from "../src/site";
import { detectTypes, emptyFields, draftFolderOf, hasDrafts, labelOf, nameInPath, singularOf, termsInUse, typeOfSource } from "../src/types";
import { makeConfig, makePage, post, tempDir, write } from "./helpers";

function detect(pages: SitePage[], section = "posts", root = "/nowhere") {
	return detectTypes(root, makeConfig(root), pages).find((type) => type.section === section)!;
}

describe("hasDrafts", () => {
	const page = (text: string, kind: string): SitePage => makePage("content/books/a.md", text, { kind });

	it("knows that Hugo never publishes what is in a headless bundle", () => {
		assert.strictEqual(hasDrafts({ pages: [page("---\ntitle: A\n---\n", "resource")] }), false);
		assert.strictEqual(hasDrafts({ pages: [page("---\ntitle: A\n---\n", "page")] }), true);
		assert.strictEqual(hasDrafts({ pages: [] }), true);
		// The theme may look at it
		assert.strictEqual(hasDrafts({ pages: [page("---\ndraft: false\n---\n", "resource")] }), true);
	});
});

describe("detecting how files are named", () => {
	const template = (...sources: string[]) => detect(sources.map((source, i) => post(`content/posts/${source}`, "T", `2026-08-${14 - i}`))).pattern;

	it("recognizes dates in folders and names", () => {
		assert.strictEqual(template("2026/08-14-a.md", "2026/08-13-b.md").template, ":year/:month-:day-:name");
		assert.strictEqual(template("2026-08-14-a.md").template, ":year-:month-:day-:name");
		assert.strictEqual(template("2026/08/a.md").template, ":year/:month/:name");
		assert.strictEqual(template("a.md").template, ":name");
	});

	it("recognizes page bundles and other file types", () => {
		assert.deepStrictEqual(template("2026-08-14-a/index.md"), { template: ":year-:month-:day-:name", bundle: true, extension: ".md", folders: [] });
		assert.deepStrictEqual(template("a/index.ja.md", "a/index.md", "b/index.zh-hant-tw.md"), { template: ":name", bundle: true, extension: ".md", folders: [] });
		assert.strictEqual(template("a.markdown").extension, ".markdown");
	});

	it("collects folders that have nothing to do with the date", () => {
		assert.deepStrictEqual(template("guides/a.md", "tips/b.md").folders, ["guides", "tips"]);
		assert.strictEqual(template("guides/a.md").template, ":folder/:name");
	});

	it("goes with what most pages do, and the newest when it's a tie", () => {
		assert.strictEqual(template("a.md", "2026-08-13-b.md", "2026-08-12-c.md").template, ":year-:month-:day-:name");
		assert.strictEqual(template("a.md", "2026-08-13-b.md").template, ":name");
	});

	it("finds the name without its date", () => {
		assert.strictEqual(nameInPath("2026/08-14-i-miss-teaching.md", "2026-08-14"), "i-miss-teaching");
		assert.strictEqual(nameInPath("guides/a/index.md", undefined), "a");
	});
});

describe("detecting fields", () => {
	const fields = (pages: SitePage[]) => Object.fromEntries(detect(pages).fields.map((field) => [field.path.join("."), field]));

	it("works out what each one holds", () => {
		const found = fields([post("content/posts/a.md", "A", "2026-08-14", [
			"description: Short",
			"tags: [X]",
			"images: [a.png]",
			"cover: { image: b.png, alt: Hi }",
			"featured_photo: c.jpg",
			"rating: 4",
			"pinned: false",
			"links: [one]",
			"reviewed: 2026-01-01",
			"people: [{ name: A }]",
			"draft: false",
		])]);

		assert.deepStrictEqual(Object.fromEntries(Object.entries(found).map(([name, field]) => [name, field.kind])), {
			title: "text",
			description: "longText",
			"cover.alt": "text",
			tags: "taxonomy",
			images: "image",
			"cover.image": "image",
			featured_photo: "image",
			date: "date",
			rating: "number",
			pinned: "boolean",
			links: "list",
			reviewed: "date",
			people: "readonly",
		});
		assert.strictEqual(found.images.multiple, true);
		assert.strictEqual(found["cover.image"].multiple, false);
		assert.strictEqual(found["cover.image"].label, "Cover image");
	});

	it("knows which are usually filled in and which are rare", () => {
		const pages = Array.from({ length: 10 }, (_, i) => post(`content/posts/${i}.md`, "T", `2026-08-${10 + i}`, [
			i < 9 ? "description: Yes" : "description: \"\"",
			"tags:",
			"  -",
			...i === 0 ? ["mood: odd"] : [],
		]));
		const found = fields(pages);

		assert.strictEqual(found.description.usual, true);
		assert.strictEqual(found.tags.usual, false);
		assert.strictEqual(found.mood.more, true);
		assert.strictEqual(found.description.more, false);
	});

	it("reads names from the archetype when there are few pages", () => {
		const root = tempDir();

		write(root, { "archetypes/posts.md": "---\ntitle: \"{{ .Name }}\"\n{{ $x := 1 }}\nsummary: \"\"\ntags:\n  -\n---\n" });

		const type = detectTypes(root, makeConfig(root), []).find((item) => item.isMain)!;

		assert.deepStrictEqual(type.fields.map((field) => field.path[0]), ["title", "summary", "tags"]);
		fs.rmSync(root, { recursive: true });
	});
});

describe("detecting drafts and publishing habits", () => {
	it("keeps drafts in place unless the site has a folder for them", () => {
		const root = tempDir();
		const pages = [post("content/posts/a.md", "A", "2026-08-14"), post("content/notes/b.md", "B", "2026-08-14")];

		assert.deepStrictEqual(detect(pages, "posts", root).draftMode, { kind: "inPlace" });

		write(root, { "content/notes/drafts/x.md": "", "content/drafts/y.md": "" });

		assert.deepStrictEqual(detect(pages, "posts", root).draftMode, { kind: "folder", folder: "content/drafts" });
		assert.deepStrictEqual(detect(pages, "notes", root).draftMode, { kind: "folder", folder: "content/notes/drafts" });

		const types = detectTypes(root, makeConfig(root), pages);

		assert.strictEqual(typeOfSource("content/drafts/y.md", types, makeConfig(root)).section, "posts");
		assert.strictEqual(draftFolderOf("content/notes/drafts/x.md", types)?.section, "notes");
		assert.strictEqual(draftFolderOf("content/notes/b.md", types), undefined);
		fs.rmSync(root, { recursive: true });
	});

	it("notices whether published pages keep the draft field", () => {
		assert.strictEqual(detect([post("content/posts/a.md", "A", "2026-08-14", ["draft: false"])]).writesDraftFalse, true);
		assert.strictEqual(detect([post("content/posts/a.md", "A", "2026-08-14")]).writesDraftFalse, false);
	});

	it("finds the main section when Hugo doesn't name one that exists", () => {
		const pages = [post("content/blog/a.md", "A", "2026-08-14"), post("content/blog/b.md", "B", "2026-08-13"), makePage("content/docs/c.md", "---\ntitle: C\n---\n")];
		const types = detectTypes("/nowhere", makeConfig("/nowhere", { mainsections: null }), pages);

		assert.strictEqual(types.find((type) => type.isMain)?.section, "blog");
	});
});

describe("names", () => {
	it("makes labels from sections", () => {
		assert.strictEqual(labelOf("case-studies"), "Case studies");
		assert.deepStrictEqual(["Posts", "Stories", "News", "Recipes", "Boxes", "Blog"].map(singularOf), ["Post", "Story", "News", "Recipe", "Box", "Post"]);
	});

	it("lists the most used terms first", () => {
		const pages = [["B", "A"], ["B"]].map((tags, i) => makePage(`content/posts/${i}.md`, `---\ntags: [${tags.join()}]\n---\n`));

		assert.deepStrictEqual(termsInUse(pages, "tags"), ["B", "A"]);
	});
});

describe("emptyFields", () => {
	const usual = Array.from({ length: 4 }, (_, i) => post(`content/posts/${i}.md`, `T${i}`, `2026-01-0${i + 1}`, ["tags: [A]"]));
	const type = detectTypes("/nowhere", makeConfig(), usual).find((item) => item.isMain)!;
	const names = (data: Record<string, unknown>, required: string[] = [], recommended: string[] = []) => emptyFields(type, data, { required, recommended }).map((field) => `${field.label}${field.required ? "!" : ""}`);

	it("mentions what most pages have and what this one leaves blank", () => {
		assert.deepStrictEqual(names({ title: "", description: "", tags: ["A"], images: [null], date: "" }), ["Description", "Images"]);
		assert.deepStrictEqual(names({ title: "A" }), ["Tags"]);
		assert.deepStrictEqual(names({ title: "A", tags: ["A"], toc: false, weight: 0 }), []);
	});

	it("puts required fields first and never repeats one", () => {
		assert.deepStrictEqual(names({ title: "A" }, ["categories", "tags"], ["description", "tags"]), ["Categories!", "Tags!", "Description"]);
		assert.deepStrictEqual(names({ title: "A", Tags: ["A"] }, ["tags"], ["cover.image"]), ["Cover image"]);
	});

	it("looks inside a group for something filled in", () => {
		assert.deepStrictEqual(names({ title: "A", tags: ["A"], cover: { image: "/a.jpg", alt: "" } }, ["cover"]), []);
		assert.deepStrictEqual(names({ title: "A", tags: ["A"], cover: { image: "", alt: null } }, ["cover"]), ["Cover!"]);
	});
});
