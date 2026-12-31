import * as assert from "assert";
import { findLinks, headingIds, LinkIndex, replaceLinks } from "../src/links";
import { makeConfig, makePage, post } from "./helpers";

const config = makeConfig();

describe("findLinks", () => {
	it("finds every way to write a link", () => {
		const body = [
			"[a](/a/ \"Title\") ![no](/no.png) [![x](/x.png)](/b/) [c]( <with space.md> )",
			"[d](https://example.com/d/?q=1#top) [p](/a_(b)/)",
			"[ref]: /e/ \"Title\"",
			"[^1]: not a link",
			"<a class=\"x\" href='/f/'>f</a>",
			"[g]({{< ref \"posts/g.md#part\" >}}) {{% relref \"h\" %}}",
			"`[no](/no/)`",
		].join("\n");
		const links = findLinks(body);

		assert.deepStrictEqual(links.map((link) => link.destination), ["/a/", "/b/", "with space.md", "https://example.com/d/?q=1#top", "/a_(b)/", "/e/", "/f/", "posts/g.md#part", "h"]);

		for (const link of links) assert.strictEqual(body.slice(link.start, link.end), link.destination);
	});
});

describe("findLinks on awkward text", () => {
	it("stays fast with brackets that never close", () => {
		const start = Date.now();

		assert.deepStrictEqual(findLinks(`[${"![a](b) ".repeat(2000)}\n\n${"[x (y) ".repeat(5000)}`), []);
		assert.ok(Date.now() - start < 1000);
	});

	it("copes with escapes and paragraphs", () => {
		assert.deepStrictEqual(findLinks("\\[a](/no/) [b\\]](/b/) [c\n\nd](/no/) [e\nf](/f/)").map((link) => link.destination), ["/b/", "/f/"]);
	});
});

describe("LinkIndex", () => {
	const target = post("content/posts/2026/08-14-target.md", "Target", "2026-08-14", ["aliases: [/old/]"], "## Part\n");
	const bundle = makePage("content/posts/bundle/index.md", "---\ntitle: Bundle\n---\n", { url: "/bundle/" });
	const other = post("content/posts/2026/other.md", "Other", "2026-08-14", [], "[a](/08-14-target/) [b](https://www.example.com/08-14-target/#part) [c](/old/) [d](https://elsewhere.com/08-14-target/)");
	const index = new LinkIndex([target, bundle, other], config);
	const resolve = (body: string) => index.from(other, body).map((link) => link.target?.title);

	it("knows which page a link leads to", () => {
		assert.deepStrictEqual(resolve("[a](../08-14-target/) [b](08-14-target.md) [c](/posts/bundle/index.md) [d](#own) [e](/nothing/)"), ["Target", "Target", "Bundle", "Other", undefined]);
		assert.deepStrictEqual(resolve("{{< ref \"08-14-target\" >}} {{< ref \"/posts/bundle\" >}} {{< relref \"#x\" >}} {{< ref \"none.md\" >}}"), ["Target", "Bundle", "Other", undefined]);
	});

	it("finds links in both directions", () => {
		assert.deepStrictEqual(index.linksTo(target).map(({ page, link }) => [page.title, link.destination]), [["Other", "/08-14-target/"], ["Other", "https://www.example.com/08-14-target/#part"], ["Other", "/old/"]]);
		assert.deepStrictEqual(index.linkedFrom(other).map((page) => page.title), ["Target"]);
		assert.deepStrictEqual(index.linksTo(other), []);
	});
});

describe("replaceLinks", () => {
	const replace = (body: string) => replaceLinks(body, "/2027/01/old/", "/2027/02/old/", { url: "/2027/01/me/" }, config);

	it("keeps how a link is written", () => {
		assert.strictEqual(
			replace("[/2027/01/old/](/2027/01/old/?a=b#c \"T\") [x](https://example.com/2027/01/old) [y](../old/) [z]( </2027/01/old/> )\n[r]: /2027/01/old/\n"),
			"[/2027/01/old/](/2027/02/old/?a=b#c \"T\") [x](https://example.com/2027/02/old/) [y](/2027/02/old/) [z]( </2027/02/old/> )\n[r]: /2027/02/old/\n",
		);
	});

	it("follows a file that was renamed", () => {
		const rename = (body: string, from: string, to: string) => replaceLinks(body, `content/drafts/${from}`, `content/drafts/${to}`);

		assert.strictEqual(
			rename("{{< ref \"old\" >}} {{< relref \"/drafts/old.md#a\" >}} [a](../drafts/old.md?b) [b](old.md)", "old.md", "new.md"),
			"{{< ref \"new\" >}} {{< relref \"/drafts/new.md#a\" >}} [a](../drafts/new.md?b) [b](new.md)",
		);
		assert.strictEqual(rename("{{< ref \"drafts/old\" >}} [a](/drafts/old/index.md)", "old/index.md", "new/index.md"), "{{< ref \"drafts/new\" >}} [a](/drafts/new/index.md)");
		assert.strictEqual(rename("{{< ref \"posts/old\" >}} [a](/drafts/old/) [b](https://other.com/old.md) [c](older.md) `[d](old.md)`", "old.md", "new.md"), undefined);
	});

	it("leaves everything else alone", () => {
		assert.strictEqual(replace("`[a](/2027/01/old/)` ![i](/2027/01/old/) [b](/2027/01/older/) [c](https://other.com/2027/01/old/) {{< ref \"old.md\" >}}"), undefined);
	});
});

describe("headingIds", () => {
	it("names headings the way Hugo does", () => {
		assert.deepStrictEqual([...headingIds("# What's *New* in 2.0?\n\n## Same\n\n## Same\n\nUnder\n---\n\n### Own {#mine}\n\n## [Link](/x/) ##\n\n<a id=\"html\"></a>\n\n```\n# code\n```\n")], ["whats-new-in-20", "same", "same-1", "under", "mine", "link", "html"]);
	});

	it("leaves out what isn't part of the text", () => {
		// The names Hugo 0.173 gives these
		const names = {
			"_Hello_ world": "hello-world",
			"snake_case_name": "snake_case_name",
			"Some `_foo_bar_` code": "some-_foo_bar_-code",
			"A [ref link][x] here": "a-ref-link-here",
			"Q&amp;A two": "qa-two",
			"a -- b": "a--b",
			"Link https://example.org/x here": "link--here",
			"Foot[^1] note": "foot-note",
		};

		for (const [heading, name] of Object.entries(names)) assert.deepStrictEqual([...headingIds(`## ${heading}\n`)], [name]);
	});
});
