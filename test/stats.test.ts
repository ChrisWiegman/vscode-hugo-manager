import * as assert from "assert";
import { pageStats, statsText } from "../src/stats";

describe("pageStats", () => {
	it("counts what people read", () => {
		const body = [
			"# Two words",
			"",
			"I wrote [a post](/2026/01/a-long-address/) about **it** — see [this][ref].",
			"",
			"![Alt text](/desk.jpg)",
			"",
			"{{< figure src=\"/x.jpg\" >}}",
			"",
			"```bash",
			"# not a heading",
			"npm run nothing",
			"```",
			"",
			"<!-- hidden words -->",
			"",
			"[ref]: https://example.com/",
		].join("\n");

		assert.deepStrictEqual(pageStats(body), { words: 10, minutes: 1, headings: 1, links: 2, images: 2 });
		assert.deepStrictEqual(pageStats(""), { words: 0, minutes: 0, headings: 0, links: 0, images: 0 });
	});

	it("uses the count of another extension", () => {
		assert.deepStrictEqual(pageStats("One two", 300), { words: 300, minutes: 2, headings: 0, links: 0, images: 0 });
	});

	it("leaves out what is zero", () => {
		const stats = { words: 1300, minutes: 7, headings: 0, links: 1, images: 0 };

		assert.strictEqual(statsText(stats, 1000, true), "1,300 words · +300 words since you opened it · 7 min read · 1 link");
		assert.strictEqual(statsText(stats, 1301, false), "−1 word since you opened it · 7 min read · 1 link");
		assert.strictEqual(statsText(stats, undefined, false), "7 min read · 1 link");
	});
});
