import * as assert from "assert";
import * as path from "path";
import { readReport } from "../src/outsideLinks";

describe("readReport", () => {
	const root = path.resolve("/site");
	const page = path.join(root, "content/posts/a.md");
	const read = (report: object, baseUrl = "https://example.com/"): ReturnType<typeof readReport> => readReport(JSON.stringify(report), root, baseUrl);
	const link = (url: string, line: number, status: object = { text: "Rejected status code: 404 Not Found", code: 404 }): object => ({ url, status, span: { line, column: 3 } });

	it("lists links that failed or took too long, in the order of the text", () => {
		assert.deepStrictEqual(read({
			error_map: { "content/posts/a.md": [link("https://a.example/x", 9), link("http://b.example/", 5, { text: "Network error: long", details: "Connection refused" })] },
			timeout_map: { "content/posts/a.md": [link("https://slow.example/", 7, { text: "Timeout" })] },
			excluded_map: { "content/posts/a.md": [link("https://excluded.example/", 1)] },
		}), [
			{ file: page, line: 4, url: "http://b.example/", reason: "Connection refused" },
			{ file: page, line: 6, url: "https://slow.example/", reason: "Timeout" },
			{ file: page, line: 8, url: "https://a.example/x", reason: "the site answered with 404" },
		]);
	});

	it("leaves out links inside the site and what Lychee couldn't read as an address", () => {
		const links = ["error:", "file:///site/content/b.md", "mailto:me@example.com", "https://example.com", "https://EXAMPLE.COM/about/", "https://example.com#top", "https://example.com?ref=1"];

		assert.deepStrictEqual(read({ error_map: { "content/posts/a.md": links.map((url) => link(url, 1)) } }), []);
		assert.strictEqual(read({ error_map: { "content/posts/a.md": [link("https://example.community/", 1)] } }).length, 1);
	});

	it("keeps every link on a site without an address", () => {
		assert.strictEqual(read({ error_map: { "content/posts/a.md": [link("https://a.example/", 1)] } }, "").length, 1);
	});

	it("accepts an empty report", () => assert.deepStrictEqual(read({ error_map: {} }), []));
});
