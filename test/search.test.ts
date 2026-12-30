import * as assert from "assert";
import { pathFromUrl, sameUrl, parseQuery, SearchIndex } from "../src/search";
import { makePage, post } from "./helpers";

const pages = [
	post("content/posts/apple-2022.md", "Still with Apple", "2022-03-01", ["tags: [macOS]"]),
	post("content/posts/apple-2026.md", "I'm Still with Apple in 2026", "2026-08-17"),
	post("content/posts/desk.md", "My Desk", "2025-01-01", [], "First line\n\nA standing desk made of walnut and apple wood."),
	makePage("content/uses.md", "---\ntitle: What I Use, by Apple\n---\n"),
	makePage("content/books/a.md", "---\ntitle: The Apple Book\n---\n"),
	makePage("content/drafts/1.md", "---\ntitle: \"\"\ndraft: true\n---\nCafé notes"),
];
const index = new SearchIndex(pages, "posts", "https://example.com");
const find = (query: string) => index.find(query).map((match) => match.title);

describe("SearchIndex", () => {
	it("matches words in any order across title, tags, year and type", () => {
		assert.deepStrictEqual(find("apple 2022"), ["Still with Apple"]);
		assert.deepStrictEqual(find("2022 app"), ["Still with Apple"]);
		assert.deepStrictEqual(find("macos"), ["Still with Apple"]);
	});

	it("ranks posts, then pages, then other sections, then matches in the text", () => {
		assert.deepStrictEqual(find("apple"), ["I'm Still with Apple in 2026", "Still with Apple", "What I Use, by Apple", "The Apple Book", "My Desk"]);
	});

	it("shows the line that matched", () => {
		assert.strictEqual(index.find("walnut")[0].line, "A standing desk made of walnut and apple wood.");
		assert.strictEqual(index.find("my desk")[0].line, undefined);
	});

	it("ignores accents and curly quotes", () => {
		assert.deepStrictEqual(find("cafe"), ["Café notes"]);
		assert.deepStrictEqual(find("i’m still"), ["I'm Still with Apple in 2026"]);
	});

	it("finds the page behind a URL", () => {
		assert.deepStrictEqual(find("https://www.example.com/desk/?a=1#top"), ["My Desk"]);
		assert.deepStrictEqual(find("/desk"), ["My Desk"]);
		assert.deepStrictEqual(find("https://other.com/desk/"), []);
	});

	it("starts with recently edited posts and pages", () => {
		assert.ok(!find("").includes("The Apple Book"));
		assert.strictEqual(find("").length, 5);
	});

	it("can leave pages out", () => {
		assert.deepStrictEqual(index.find("cafe", (page) => !page.draft), []);
	});
});

describe("URLs", () => {
	it("compares them without caring about slashes", () => {
		assert.ok(sameUrl("/a", "/a/"));
		assert.ok(!sameUrl("/a", "/b"));
		assert.strictEqual(pathFromUrl("http://localhost:1313/a/", "https://example.com"), "/a/");
		assert.strictEqual(pathFromUrl("a b", "https://example.com"), undefined);
	});
});

describe("searching 1 section", () => {
	const pages = [
		post("content/posts/a.md", "Reading List", "2026-01-01"),
		post("content/books/b.md", "Reading in the Dark", "2026-01-01"),
		makePage("content/about.md", "---\ntitle: Reading Me\n---\n"),
	];
	const index = new SearchIndex(pages, "posts", "https://example.com/");
	const find = (query: string) => index.find(query).map((match) => match.title);

	it("filters by the start of its name", () => {
		assert.deepStrictEqual(find("reading in:books"), ["Reading in the Dark"]);
		assert.deepStrictEqual(find("in:bo"), ["Reading in the Dark"]);
		assert.deepStrictEqual(find("in:pages reading"), ["Reading Me"]);
		assert.deepStrictEqual(find("in:posts in:books reading").sort(), ["Reading List", "Reading in the Dark"].sort());
		assert.strictEqual(find("reading in:").length, 3);
		assert.deepStrictEqual(parseQuery("login:x in:a b"), { query: "login:x  b", sections: ["a"] });
	});
});
