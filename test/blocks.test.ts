import * as assert from "assert";
import { blocksAt, blocksOf, keyOf, lineOf } from "../src/blocks";

const BODY = [
	"",
	"First paragraph with [a link](/somewhere/) and “quotes”",
	"that goes on.",
	"",
	"## A Heading {#custom}",
	"",
	"- One",
	"- Two **bold**",
	"",
	"```bash",
	"npm test",
	"```",
	"",
	"| a | b |",
	"| - | - |",
	"",
	"One",
	"",
	"![Only an image](/x.jpg)",
	"",
	"One",
].join("\n");

describe("blocksOf", () => {
	it("splits text the way the page does", () => {
		assert.deepStrictEqual(blocksOf(BODY).map(({ key, line, nth, isHeading }) => [key, line, nth, isHeading]), [
			["firstparagraphwithalinkandquotesthatgoeson".slice(0, 40), 1, 0, false],
			["aheading", 4, 0, true],
			["one", 6, 0, false],
			["twobold", 7, 0, false],
			["npmtest", 10, 0, false],
			["one", 16, 1, false],
			["one", 20, 2, false],
		]);
	});

	it("finds what the page shows for the top of the editor", () => {
		assert.deepStrictEqual(blocksAt(BODY, 5).map((block) => block.key.slice(0, 5)), ["ahead", "first"]);
		assert.deepStrictEqual(blocksAt(BODY, 0), []);
	});

	it("goes back to the line of a paragraph", () => {
		assert.strictEqual(lineOf(BODY, [{ key: keyOf("One"), isHeading: false, nth: 1 }]), 16);
		assert.strictEqual(lineOf(BODY, [{ key: "notthere", isHeading: false, nth: 0 }, { key: keyOf("A Heading"), isHeading: true, nth: 3 }]), 4);
		assert.strictEqual(lineOf(BODY, [{ key: "notthere", isHeading: false, nth: 0 }]), undefined);
	});
});

describe("code at the start of a line", () => {
	it("isn't a block of code", () => {
		assert.deepStrictEqual(blocksOf("```npm i``` installs it\n\nNext\n").map((block) => [block.key, block.line]), [["npmiinstallsit", 0], ["next", 2]]);
	});
});
