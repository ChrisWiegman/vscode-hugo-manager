import * as assert from "assert";
import { DateText, EditError, FieldValue, getField, isPlainSafe, readFrontMatter, setField, smallestChange, toList } from "../src/frontMatter";

const yaml = (...lines: string[]) => ["---", ...lines, "---", "", "Body: text", ""].join("\n");
const toml = (...lines: string[]) => ["+++", ...lines, "+++", "", "Body = text", ""].join("\n");

/** Checks the front matter lines left after changing 1 field. */
function changes(make: typeof yaml, before: string[], path: string, value: FieldValue | undefined, after: string[]): void {
	assert.strictEqual(setField(make(...before), path.split("."), value), make(...after));
}

describe("readFrontMatter", () => {
	it("finds YAML, TOML and JSON", () => {
		assert.deepStrictEqual(readFrontMatter(yaml("title: A"))?.data, { title: "A" });
		assert.deepStrictEqual(readFrontMatter(toml("title = \"A\""))?.data, { title: "A" });
		assert.deepStrictEqual(readFrontMatter("{\n\"title\": \"A\"\n}\nBody")?.data, { title: "A" });
		assert.deepStrictEqual(readFrontMatter("{\"title\": \"A } B\"}\nBody")?.data, { title: "A } B" });
		assert.strictEqual(readFrontMatter("{\"title\": \"A\"}\nBody")?.bodyStart, 15);
		assert.strictEqual(readFrontMatter("# Heading"), undefined);
		assert.strictEqual(readFrontMatter("{{< shortcode >}}"), undefined);
	});

	it("reports where the body starts and the closing line", () => {
		const text = "---\r\ntitle: A\r\n---\r\n\r\nBody";
		const result = readFrontMatter(text);

		assert.strictEqual(result?.endLine, 2);
		assert.strictEqual(text.slice(result.bodyStart), "\r\nBody");
	});

	it("finds it under blank lines, as Hugo does", () => {
		const text = "\n \n---\ntitle: A\n---\nBody";

		assert.deepStrictEqual(readFrontMatter(text)?.data, { title: "A" });
		assert.strictEqual(readFrontMatter(text)?.endLine, 4);
		assert.strictEqual(setField(text, ["title"], "B"), "\n \n---\ntitle: B\n---\nBody");
		assert.deepStrictEqual(readFrontMatter("\n{\n\"title\": \"A\"\n}\nBody")?.data, { title: "A" });
		assert.strictEqual(readFrontMatter("\n\n---\ntitle: A\ntags: \"a\n---\n")?.error?.line, readFrontMatter("---\ntitle: A\ntags: \"a\n---\n")!.error!.line + 2);
		assert.strictEqual(readFrontMatter("Text\n\n---\ntitle: A\n---\n"), undefined);
	});

	it("reads empty front matter", () => {
		assert.deepStrictEqual(readFrontMatter("---\n---\nBody")?.data, {});
		assert.deepStrictEqual(readFrontMatter("---\n# only a comment\n---\n")?.data, {});
	});

	it("keeps dates as they are written", () => {
		assert.strictEqual(readFrontMatter(yaml("date: 2026-01-04"))?.data.date, "2026-01-04");
		assert.strictEqual(readFrontMatter(toml("date = 2026-01-04T08:00:00-06:00"))?.data.date, "2026-01-04T08:00:00-06:00");
	});

	it("reports an error and its line", () => {
		assert.strictEqual(readFrontMatter(yaml("title: A", "tags: [a"))?.error?.line !== undefined, true);
		assert.strictEqual(readFrontMatter(yaml("title: A", "title: B"))?.error?.line, 2);
		assert.strictEqual(readFrontMatter(toml("title = \"A\"", "oops"))?.error?.line, 2);
		assert.ok(readFrontMatter("---\ntitle: A\n")?.error);
	});
});

describe("setField in YAML", () => {
	it("keeps the quoting of the old value", () => {
		changes(yaml, ["title: \"A\" # note"], "title", "B \"c\"", ["title: \"B \\\"c\\\"\" # note"]);
		changes(yaml, ["title: 'A'"], "title", "It's", ["title: 'It''s'"]);
		changes(yaml, ["title: A"], "title", "B", ["title: B"]);
	});

	it("adds quotes only when plain text would be misread", () => {
		changes(yaml, ["title: A"], "title", "A: b", ["title: \"A: b\""]);
		changes(yaml, ["title: A"], "title", "2026", ["title: \"2026\""]);
		changes(yaml, ["title: A"], "title", "Yes", ["title: \"Yes\""]);
		assert.ok(isPlainSafe("I'm Still with Apple"));
		assert.ok(!isPlainSafe("a #b"));
		assert.ok(!isPlainSafe("12:30"));
	});

	it("fills in empty values", () => {
		changes(yaml, ["title:", "draft: true"], "title", "A", ["title: A", "draft: true"]);
		changes(yaml, ["title: # todo"], "title", "A", ["title: A # todo"]);
		changes(yaml, ["title: \"\""], "title", "A", ["title: \"A\""]);
		changes(yaml, ["tags:", "x: 1"], "tags", ["A"], ["tags:", "  - A", "x: 1"]);
	});

	it("edits block lists, including the placeholder of an archetype", () => {
		changes(yaml, ["tags:", "  -", "x: 1"], "tags", ["A"], ["tags:", "  - A", "x: 1"]);
		changes(yaml, ["tags:", "  - A # why", "  # about b", "  - \"B\"", "x: 1"], "tags", ["A", "B", "C"], ["tags:", "  - A # why", "  # about b", "  - \"B\"", "  - C", "x: 1"]);
		changes(yaml, ["tags:", "  - A", "  - B", "  - C"], "tags", ["A", "C"], ["tags:", "  - A", "  - C"]);
		changes(yaml, ["tags:", "- A", "- B", "x: 1"], "tags", ["B"], ["tags:", "- B", "x: 1"]);
	});

	it("returns to the same style after a list was emptied", () => {
		changes(yaml, ["tags:", "  - A", "x:", "  - B"], "tags", [], ["tags: []", "x:", "  - B"]);
		changes(yaml, ["tags: []", "x:", "  - B"], "tags", ["A"], ["tags:", "  - A", "x:", "  - B"]);
	});

	it("edits flow lists", () => {
		changes(yaml, ["tags: [\"A\", B] # x"], "tags", ["A", "B", "C, d"], ["tags: [\"A\", B, \"C, d\"] # x"]);
		changes(yaml, ["tags: [A, B, C]"], "tags", ["A", "C"], ["tags: [A, C]"]);
		changes(yaml, ["tags: [A, B, C]"], "tags", ["A", "B"], ["tags: [A, B]"]);
		changes(yaml, ["tags: [A, B, C]"], "tags", ["A", "D"], ["tags: [A, D]"]);
		changes(yaml, ["tags: [A, B, C]"], "tags", ["A", "much-longer-tag"], ["tags: [A, much-longer-tag]"]);
		changes(yaml, ["tags: [A, B]"], "tags", ["B"], ["tags: [B]"]);
		changes(yaml, ["tags: [A]"], "tags", [], ["tags: []"]);
	});

	it("turns a single value into a list", () => {
		changes(yaml, ["tags: A"], "tags", ["A", "B"], ["tags: [A, B]"]);
	});

	it("adds and removes fields", () => {
		changes(yaml, ["title: A"], "slug", "a", ["title: A", "slug: a"]);
		changes(yaml, ["images:", "    - a.png"], "tags", ["A"], ["images:", "    - a.png", "tags:", "    - A"]);
		changes(yaml, ["title: A", "# note", "tags:", "  - A", "  - B", "", "x: 1"], "tags", undefined, ["title: A", "# note", "", "x: 1"]);
		changes(yaml, ["title: A"], "slug", undefined, ["title: A"]);
	});

	it("edits fields 1 level down", () => {
		changes(yaml, ["cover:", "  image: a.png # big", "  alt: \"\"", "x: 1"], "cover.image", "b.png", ["cover:", "  image: b.png # big", "  alt: \"\"", "x: 1"]);
		changes(yaml, ["cover:", "    alt: x", "y: 1"], "cover.image", "b.png", ["cover:", "    alt: x", "    image: b.png", "y: 1"]);
		changes(yaml, ["title: A"], "cover.image", "b.png", ["title: A", "cover:", "  image: b.png"]);
		changes(yaml, ["cover:", "x: 1"], "cover.image", "b.png", ["cover:", "  image: b.png", "x: 1"]);
		changes(yaml, ["cover: {image: a.png, alt: x}"], "cover.image", "b.png", ["cover: {image: b.png, alt: x}"]);
	});

	it("edits text over several lines", () => {
		changes(yaml, ["d: |", "  One", "  two", "x: 1"], "d", "One\nthree", ["d: |", "  One", "  three", "x: 1"]);
		changes(yaml, ["d: >-", "  One", "  two", "x: 1"], "d", "One two three", ["d: >-", "  One two three", "x: 1"]);
		changes(yaml, ["d: >", `  ${"word ".repeat(15).trim()}`, "  end", "x: 1"], "d", `${"word ".repeat(16)}ends`, ["d: >", `  ${"word ".repeat(15).trim()}`, "  word ends", "x: 1"]);
		changes(yaml, ["d: >", "  One", "  two", "x: 1"], "d", "One\n\nTwo", ["d: >", "  One", "", "", "  Two", "x: 1"]);
		changes(yaml, ["d: >", "  One", "x: 1"], "d", "One\n  two", ["d: \"One\\n  two\"", "x: 1"]);
		changes(yaml, ["d: One", "  two", "x: 1"], "d", "Three", ["d: Three", "x: 1"]);
	});

	it("writes dates without quotes unless they had them", () => {
		changes(yaml, ["date: 2026-01-01"], "date", new DateText("2026-01-04"), ["date: 2026-01-04"]);
		changes(yaml, ["date: '2026-01-01'"], "date", new DateText("2026-01-04"), ["date: '2026-01-04'"]);
		changes(yaml, ["title: A"], "date", new DateText("2026-01-04T08:00:00-06:00"), ["title: A", "date: 2026-01-04T08:00:00-06:00"]);
	});

	it("uses the name in the file, whatever its case", () => {
		changes(yaml, ["Title: A"], "title", "B", ["Title: B"]);
		assert.strictEqual(getField({ Title: "A" }, ["title"]), "A");
	});

	it("keeps Windows line endings", () => {
		const text = yaml("title: A", "tags:", "  - A").replaceAll("\n", "\r\n");
		const result = setField(setField(text, ["tags"], ["A", "B"]), ["slug"], "a");

		assert.strictEqual(result, yaml("title: A", "tags:", "  - A", "  - B", "slug: a").replaceAll("\n", "\r\n"));
	});

	it("creates front matter when there is none", () => {
		assert.strictEqual(setField("Hello", ["title"], "A"), "---\ntitle: A\n---\n\nHello");
	});

	it("refuses what it can't change safely", () => {
		for (const [lines, path] of [
			[["title: A", "title: B"], "title"],
			[["a: &x B", "title: *x"], "title"],
			[["a: &x B", "title: *x"], "a"],
			[["links:", "  - name: A"], "links"],
			[["cover: {alt: x}"], "cover.image"],
		] as const) {
			assert.throws(() => setField(yaml(...lines), path.split("."), ["B"]), EditError, lines.join());
		}

		assert.throws(() => setField("{\n\"title\": \"A\"\n}\n", ["title"], "B"), EditError);
	});
});

describe("setField in TOML", () => {
	it("edits values in place", () => {
		changes(toml, ["title = \"A\" # note", "draft = true"], "title", "B \"c\"", ["title = \"B \\\"c\\\"\" # note", "draft = true"]);
		changes(toml, ["title = 'A'"], "title", "B", ["title = 'B'"]);
		changes(toml, ["title = 'A'"], "title", "It's", ["title = \"It's\""]);
		changes(toml, ["draft = true"], "draft", false, ["draft = false"]);
		changes(toml, ["date = 2026-01-01T00:00:00Z"], "date", new DateText("2026-01-04T00:00:00Z"), ["date = 2026-01-04T00:00:00Z"]);
		changes(toml, ["date = \"2026-01-01\""], "date", new DateText("2026-01-04"), ["date = \"2026-01-04\""]);
		changes(toml, ["date = 2026-01-01 08:00:00Z", "x = 1"], "x", 2, ["date = 2026-01-01 08:00:00Z", "x = 2"]);
	});

	it("edits lists, including those over several lines", () => {
		changes(toml, ["tags = [\"A\", \"B\"]"], "tags", ["B", "C"], ["tags = [\"B\", \"C\"]"]);
		changes(toml, ["tags = [\"A\", \"B\", \"C\"]"], "tags", ["A", "much-longer-tag"], ["tags = [\"A\", \"much-longer-tag\"]"]);
		changes(toml, ["tags = [", "  \"A\", # first", "  \"B\",", "]"], "tags", ["A", "B", "C"], ["tags = [", "  \"A\", # first", "  \"B\", \"C\",", "]"]);
		changes(toml, ["tags = []"], "tags", ["A"], ["tags = [\"A\"]"]);
	});

	it("adds fields before the first table", () => {
		changes(toml, ["title = \"A\"", "", "[cover]", "image = \"a.png\""], "slug", "a", ["title = \"A\"", "slug = \"a\"", "", "[cover]", "image = \"a.png\""]);
		changes(toml, ["[cover]", "image = \"a.png\""], "slug", "a", ["slug = \"a\"", "[cover]", "image = \"a.png\""]);
		changes(toml, ["title = \"A\""], "tags", ["A"], ["title = \"A\"", "tags = [\"A\"]"]);
	});

	it("edits, adds and removes fields 1 level down", () => {
		changes(toml, ["[cover]", "image = \"a.png\"", "", "[other]", "x = 1"], "cover.image", "b.png", ["[cover]", "image = \"b.png\"", "", "[other]", "x = 1"]);
		changes(toml, ["[cover]", "alt = \"\"", "", "[other]", "x = 1"], "cover.image", "b.png", ["[cover]", "alt = \"\"", "image = \"b.png\"", "", "[other]", "x = 1"]);
		changes(toml, ["cover.image = \"a.png\""], "cover.image", "b.png", ["cover.image = \"b.png\""]);
		changes(toml, ["cover = { image = \"a.png\", alt = \"\" }"], "cover.image", "b.png", ["cover = { image = \"b.png\", alt = \"\" }"]);
		changes(toml, ["title = \"A\""], "cover.image", "b.png", ["title = \"A\"", "", "[cover]", "image = \"b.png\""]);
		changes(toml, ["title = \"A\"", "slug = \"a\""], "slug", undefined, ["title = \"A\""]);
		assert.strictEqual(setField("+++\n[cover]\n+++\n", ["cover", "image"], "b.png"), "+++\n[cover]\nimage = \"b.png\"\n+++\n");
	});

	it("isn't confused by brackets, quotes and lists of tables", () => {
		changes(
			toml,
			["a = \"\"\"", "[not] = a \\\" table", "\"\"\"", "title = \"[x] # y\"", "[[r]]", "title = \"no\"", "[[r]]", "title = \"no\""],
			"title",
			"B",
			["a = \"\"\"", "[not] = a \\\" table", "\"\"\"", "title = \"B\"", "[[r]]", "title = \"no\"", "[[r]]", "title = \"no\""],
		);
	});
});

describe("toList", () => {
	it("drops placeholders and accepts a single value", () => {
		assert.deepStrictEqual(toList([null, "A", "", 2]), ["A", "2"]);
		assert.deepStrictEqual(toList("A"), ["A"]);
		assert.deepStrictEqual(toList(undefined), []);
	});
});

describe("values other pages write in another way", () => {
	it("keeps tags that are numbers when another one is added", () => {
		assert.strictEqual(setField("---\ntags:\n  - 2026\n  - Review\n---\n", ["tags"], ["2026", "Review", "New"]), "---\ntags:\n  - 2026\n  - Review\n  - New\n---\n");
		assert.strictEqual(setField("---\ntags: [2026, Review]\n---\n", ["tags"], ["2026"]), "---\ntags: [2026]\n---\n");
	});

	it("keeps text that Hugo reads as a binary number", () => {
		assert.strictEqual(isPlainSafe("0b11"), false);
		changes(yaml, ["title: old"], "title", "0b11", ["title: \"0b11\""]);
	});

	it("writes a date TOML doesn't know as text", () => {
		assert.strictEqual(setField("+++\ntitle = \"A\"\n+++\n", ["date"], new DateText("2027-01-04 08:00:00 -0600")), "+++\ntitle = \"A\"\ndate = \"2027-01-04 08:00:00 -0600\"\n+++\n");
		assert.strictEqual(setField("+++\ntitle = \"A\"\n+++\n", ["date"], new DateText("2027-01-04T08:00:00-06:00")), "+++\ntitle = \"A\"\ndate = 2027-01-04T08:00:00-06:00\n+++\n");
	});
});

describe("comments in a list", () => {
	it("stay with the items that stay", () => {
		const list = ["tags: [", "  a, # first", "  b, # second", "  # about c", "  c, # third", "]"];

		changes(yaml, list, "tags", ["a"], ["tags: [", "  a, # first", "]"]);
		changes(yaml, list, "tags", ["a", "c"], ["tags: [", "  a, # first", "  # about c", "  c, # third", "]"]);
		changes(yaml, list, "tags", ["b", "c"], ["tags: [", ...list.slice(2)]);
		changes(yaml, list, "tags", ["a", "b", "c", "d"], [...list.slice(0, 4), "  c, d, # third", "]"]);
		changes(yaml, ["tags: [", "  a, # first", "  b]"], "tags", ["a"], ["tags: [", "  a, # first", "  ]"]);
		changes(toml, ["tags = [", "  \"a\", # first", "  \"b\"", "]"], "tags", ["a"], ["tags = [", "  \"a\", # first", "]"]);
		changes(yaml, ["tags: [a, 'C#', b]"], "tags", ["a"], ["tags: [a]"]);
	});

	it("stay when an item is renamed", () => {
		changes(yaml, ["tags: [", "  a, # first", "  b, # second", "  c", "]"], "tags", ["a", "x", "c"], ["tags: [", "  a, # first", "  x, # second", "  c", "]"]);
		changes(yaml, ["tags:", "  - a # first", "  # above b", "  - b # second", "  - c"], "tags", ["a", "x", "c"], ["tags:", "  - a # first", "  # above b", "  - x # second", "  - c"]);
	});
});

describe("smallestChange", () => {
	it("replaces only what differs and never splits a line break", () => {
		assert.deepStrictEqual(smallestChange("abcd", "abXd"), { start: 2, end: 3, text: "X" });
		assert.strictEqual(smallestChange("a", "a"), undefined);

		for (const [before, after] of [["a\r\nb\r\n", "a\r\nx\r\nb\r\n"], ["a\r\n", "a\r\n\r\n"], ["aa", "a"], ["", "a\r\n"]]) {
			const change = smallestChange(before, after)!;

			assert.strictEqual(before.slice(0, change.start) + change.text + before.slice(change.end), after);
			assert.ok(!(before[change.start - 1] === "\r" && before[change.start] === "\n"));
			assert.ok(!(before[change.end - 1] === "\r" && before[change.end] === "\n"));
		}
	});

	it("never splits an emoji", () => {
		// The first 2 share their first half, and the last 2 their second
		assert.deepStrictEqual(smallestChange("a 😀 b", "a 😁 b"), { start: 2, end: 4, text: "😁" });
		assert.deepStrictEqual(smallestChange("a \u{1F600} b", "a \u{1FA00} b"), { start: 2, end: 4, text: "\u{1FA00}" });
		assert.deepStrictEqual(smallestChange("😀", "😀😀"), { start: 2, end: 2, text: "😀" });
	});
});
