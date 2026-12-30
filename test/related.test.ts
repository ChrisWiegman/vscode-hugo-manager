import * as assert from "assert";
import { LinkIndex } from "../src/links";
import { relatedPages } from "../src/related";
import { makeConfig, NOW, post } from "./helpers";

describe("relatedPages", () => {
	const filler = Array.from({ length: 10 }, (_, i) => post(`content/posts/f${i}.md`, `Filler ${i}`, "2026-01-01", ["tags: [Common]"]));
	const page = post("content/posts/new.md", "Looking Back on 2026", "2026-12-30", ["tags: [Common, Reflection]"], "[linked](/linked/)");
	const linked = post("content/posts/linked.md", "Linked", "2026-01-01", ["tags: [Reflection]"]);
	const older = post("content/posts/older.md", "Looking Back on 2024", "2024-12-30", ["tags: [Reflection]"]);
	const newer = post("content/posts/newer.md", "Looking Back on 2025", "2025-12-30", ["tags: [Reflection]"]);
	const draft = post("content/posts/draft.md", "Looking Back on 2027", "2025-12-30", ["tags: [Reflection]", "draft: true"]);
	const pages = [...filler, page, linked, older, newer, draft];

	it("puts pages with a rare tag and a similar title first", () => {
		const found = relatedPages(page, pages, new LinkIndex(pages, makeConfig()), NOW);

		assert.deepStrictEqual(found.map((item) => [item.page.title, item.shared]), [["Looking Back on 2025", ["Reflection"]], ["Looking Back on 2024", ["Reflection"]]]);
	});

	it("finds nothing for a page that says nothing", () => {
		assert.deepStrictEqual(relatedPages(post("content/posts/x.md", "Untitled", "2026-01-01", [], ""), pages, new LinkIndex(pages, makeConfig()), NOW), []);
	});
});
