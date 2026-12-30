import * as assert from "assert";
import * as fs from "fs";
import { pickZone, readConventions } from "../src/conventions";
import { withDays } from "../src/publish";
import { tempDir, write } from "./helpers";

describe("conventions", () => {
	let root: string;
	const read = (text: string) => {
		write(root, { ".hugo-tools.json": text });

		return readConventions(root);
	};

	beforeEach(() => {
		root = tempDir();
	});

	afterEach(() => fs.rmSync(root, { recursive: true, force: true }));

	it("reads what the site says, and copes without it", () => {
		assert.strictEqual(readConventions(root), undefined);
		assert.deepStrictEqual(read("{\"notesDir\": \"\"}"), { timeZone: undefined, postsDir: "content/posts", hasNotes: false, problem: undefined });
		assert.deepStrictEqual(read("{\"timezone\": \"Europe/Athens\", \"postsDir\": \"content/blog/\"}"), { timeZone: "Europe/Athens", postsDir: "content/blog", hasNotes: true, problem: undefined });
	});

	it("says what it can't use", () => {
		assert.match(read("{")!.problem!, /can't be read/);
		assert.match(read("{\"timezone\": \"Mars/Base\"}")!.problem!, /Mars\/Base/);
	});

	it("picks the first time zone that exists", () => {
		assert.strictEqual(pickZone("UTC", "", undefined, "America/Chicago"), "America/Chicago");
		assert.strictEqual(pickZone("UTC", "Mars/Base"), "UTC");
	});

	it("uses the chosen days with the usual time", () => {
		assert.deepStrictEqual(withDays(["fri", "mon"], { days: [2], time: "09:00" }), { days: [1, 5], time: "09:00" });
		assert.deepStrictEqual(withDays([], { days: [2] }), { days: [2] });
		assert.strictEqual(withDays(["never"]), undefined);
	});
});
