import * as assert from "assert";
import * as fs from "fs";
import * as path from "path";
import { stringify } from "smol-toml";
import { DateText, readFrontMatter, setField, toList } from "../src/frontMatter";

// Runs against a real site when 1 is given: HUGO_SITE=~/Code/example.com npm test
const site = process.env.HUGO_SITE;

/** Changes and restores each kind of field, which must give back the exact same file. */
function checkPage(file: string, text: string): number {
	const { data } = readFrontMatter(text)!;
	let edits = 0;

	for (const [name, value] of Object.entries(data)) {
		let changed: string | undefined;
		let restored: string | undefined;

		if (typeof value === "boolean") {
			changed = setField(text, [name], !value);
			restored = setField(changed, [name], value);
		} else if (typeof value === "string" && /^\d{4}-\d{2}-\d{2}/.test(value)) {
			changed = setField(text, [name], new DateText("2031-01-01"));
			restored = setField(changed, [name], new DateText(value));
		} else if (typeof value === "string" && value !== "") {
			changed = setField(text, [name], "Something else");
			restored = setField(changed, [name], value);
		} else if (Array.isArray(value) && value.length > 0 && value.every((item) => typeof item === "string")) {
			changed = setField(text, [name], [...toList(value), "Something else"]);
			restored = setField(changed, [name], toList(value));
		}

		if (changed === undefined) continue;

		assert.notStrictEqual(changed, text, `${file}: ${name}`);

		// Folded text can be wrapped in other places than it was, which doesn't change the value
		if (new RegExp(`^${name}: *>`, "m").test(text)) {
			assert.deepStrictEqual(readFrontMatter(restored!)!.data, data, `${file}: ${name}`);
		} else {
			// "True" is written as "true"
			assert.strictEqual(typeof value === "boolean" ? restored!.toLowerCase() : restored, typeof value === "boolean" ? text.toLowerCase() : text, `${file}: ${name}`);
		}

		assert.ok(changed.endsWith(text.slice(readFrontMatter(text)!.bodyStart)), `${file}: body`);
		edits++;
	}

	const added = setField(text, ["addedByTest"], "x");

	assert.strictEqual(setField(added, ["addedByTest"], undefined), text, `${file}: adding a field`);

	return edits;
}

(site ? describe : describe.skip)("every page of a real site", function() {
	this.timeout(120_000);

	const files = site
		? fs.readdirSync(path.join(site, "content"), { recursive: true, encoding: "utf8" })
			.filter((file) => file.endsWith(".md"))
			.map((file) => ({ file, text: fs.readFileSync(path.join(site, "content", file), "utf8") }))
			.filter(({ text }) => readFrontMatter(text) && !readFrontMatter(text)!.error)
		: [];

	it("changes only the field being edited", () => {
		let edits = 0;

		for (const { file, text } of files) {
			if (readFrontMatter(text)!.format !== "json") edits += checkPage(file, text);
		}

		console.log(`      ${files.length} pages, ${edits} edits`);
	});

	it("does the same in TOML", () => {
		for (const { file, text } of files) {
			const { data, bodyStart, format } = readFrontMatter(text)!;

			if (format !== "yaml") continue;

			const clean = Object.fromEntries(Object.entries(data)
				.filter(([, value]) => value !== null)
				.map(([name, value]) => [name, Array.isArray(value) ? toList(value) : value]));

			checkPage(file, `+++\n${stringify(clean).trimEnd()}\n+++\n${text.slice(bodyStart)}`);
		}
	});
});
