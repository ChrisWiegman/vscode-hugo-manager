import * as assert from "assert";
import { readFrontMatter } from "../src/frontMatter";
import { renameTerm, suggestTerms, usualSpelling } from "../src/terms";
import { post } from "./helpers";

const page = (i: number, tags: string) => post(`content/posts/${i}.md`, `T${i}`, "2026-01-01", [`tags: [${tags}]`]);
const pages = [page(1, "Tools, Workflow, Apple"), page(2, "Tools, Workflow"), page(3, "Tools, Go"), page(4, "Open Source"), page(5, "open-source"), page(6, "Open Source, C++")];

describe("terms", () => {
	it("suggests what the text mentions, then what usually goes along", () => {
		assert.deepStrictEqual(suggestTerms(pages, "tags", ["Tools"], "My open source work on Apple hardware. Apple again. `go`"), ["Apple", "Open Source", "Workflow"]);
		assert.deepStrictEqual(suggestTerms(pages, "tags", [], "Nothing in particular, going on"), []);
		assert.deepStrictEqual(suggestTerms(pages, "tags", ["workflow"], ""), ["Tools"]);
	});

	it("knows the usual spelling", () => {
		assert.strictEqual(usualSpelling(pages, "tags", "open-source"), "Open Source");
		assert.strictEqual(usualSpelling(pages, "tags", "workflow"), "Workflow");
		assert.strictEqual(usualSpelling(pages, "tags", "Workflow"), undefined);
		assert.strictEqual(usualSpelling(pages, "tags", "New"), undefined);
	});

	it("renames without repeating a term", () => {
		const rename = (text: string, from: string, to: string) => {
			const updated = renameTerm(text, readFrontMatter(text)!.data, "tags", from, to);

			return updated === undefined ? undefined : readFrontMatter(updated)!.data.tags;
		};

		assert.deepStrictEqual(rename("---\ntags:\n  - A\n  - B\n---\n", "A", "C"), ["C", "B"]);
		assert.deepStrictEqual(rename("---\ntags: [A, B]\n---\n", "A", "B"), ["B"]);
		assert.strictEqual(rename("---\ntags: A\n---\n", "A", "B"), "B");
		assert.strictEqual(rename("---\ntags: [a]\n---\n", "A", "B"), undefined);
	});
});
