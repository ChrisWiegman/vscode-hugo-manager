import * as assert from "assert";
import { Applied, changePage, followMoves, PublishHost, Step, takeBack } from "../src/transaction";

/** Keeps files in memory and fails on the nth operation. */
class FakeHost implements PublishHost {
	saved: Record<string, string> = { "drafts/a.md": "old" };
	private at = "drafts/a.md";
	private text = "old, not saved";
	calls = 0;

	constructor(private readonly failAt = 0) {}

	private step(): void {
		if (++this.calls === this.failAt) throw new Error("disk full");
	}

	exists(source: string): Promise<boolean> {
		return Promise.resolve(source in this.saved);
	}

	read(): string {
		return this.text;
	}

	async save(): Promise<void> {
		this.step();
		this.saved[this.at] = this.text;
	}

	async apply(change: (text: string) => string): Promise<Applied | undefined> {
		this.step();

		const before = this.text;

		this.text = change(before);

		return this.text === before ? undefined : { before, after: this.text };
	}

	type(text: string): void {
		this.text += text;
	}

	async move(from: string, to: string): Promise<void> {
		this.step();
		this.saved[to] = this.saved[from];
		delete this.saved[from];
		this.at = to;
	}
}

const upper = (text: string): string => text.toUpperCase();

describe("changePage", () => {
	it("changes, moves and runs the other steps", async () => {
		const host = new FakeHost();
		const done: string[] = [];

		await changePage(host, "drafts/a.md", "posts/a.md", upper, [{ run: async () => void done.push("link"), undo: async () => void done.push("undo") }]);

		assert.deepStrictEqual(host.saved, { "posts/a.md": "OLD, NOT SAVED" });
		assert.deepStrictEqual(done, ["link"]);
	});

	it("puts everything back whichever step fails", async () => {
		const steps = 5;

		for (let failAt = 1; failAt <= steps; failAt++) {
			const host = new FakeHost(failAt === steps ? 0 : failAt);
			let links = "before";
			const extra: Step = {
				run: async () => {
					links = "after";

					if (failAt === steps) throw new Error("disk full");
				},
				undo: async () => {
					links = "before";
				},
			};

			await assert.rejects(changePage(host, "drafts/a.md", "posts/a.md", upper, [extra]), /^Error: disk full$/);
			// The first step is saving what was typed, which isn't a change to undo
			assert.deepStrictEqual(host.saved, { "drafts/a.md": failAt === 1 ? "old" : "old, not saved" }, `step ${failAt}`);
			assert.strictEqual(host.read(), "old, not saved", `step ${failAt}`);
			assert.strictEqual(links, "before");
		}
	});

	it("never writes over another file", async () => {
		const host = new FakeHost();

		host.saved["posts/a.md"] = "someone else's";
		await assert.rejects(changePage(host, "drafts/a.md", "posts/a.md", upper), /already a file/);
		assert.strictEqual(host.calls, 0);
	});

	it("keeps what was typed in the meantime when it puts a page back", async () => {
		const host = new FakeHost();
		const failing: Step = {
			run: () => {
				host.type(", typed");

				return Promise.reject(new Error("disk full"));
			},
			undo: () => Promise.resolve(),
		};

		await assert.rejects(changePage(host, "drafts/a.md", "posts/a.md", (text) => text.replace("old", "new"), [failing]), /^Error: disk full$/);
		assert.deepStrictEqual(host.saved, { "drafts/a.md": "old, not saved, typed" });
	});

	it("says so when something can't be put back", async () => {
		const failing: Step = { run: () => Promise.reject(new Error("no access.")), undo: () => Promise.reject(new Error("still no access.")) };

		await assert.rejects(changePage(new FakeHost(), "drafts/a.md", "drafts/a.md", upper, [failing]), /no access\. Not everything could be put back: still no access\./);
	});
});

describe("takeBack", () => {
	const applied = { before: "draft: true\n\nText", after: "draft: false\n\nText" };

	it("keeps text on both sides of the change", () => {
		assert.strictEqual(takeBack(applied.after, applied), applied.before);
		assert.strictEqual(takeBack(`${applied.after} more`, applied), `${applied.before} more`);
		assert.strictEqual(takeBack(`title: A\n${applied.after}`, applied), `title: A\n${applied.before}`);
	});

	it("refuses when the same part was edited", () => {
		assert.throws(() => takeBack("draft: maybe\n\nText", applied), /edited in the meantime/);
	});
});

describe("followMoves", () => {
	it("remembers every place since the page was sent, and hears about a move only once", () => {
		const first = followMoves({}, [["posts/a.md", "drafts/a.md"]]);
		const twice = followMoves(first, [["posts/a.md", "drafts/a.md"]]);

		assert.deepStrictEqual(first, { "drafts/a.md": ["posts/a.md"] });
		assert.deepStrictEqual(twice, first);
		assert.deepStrictEqual(followMoves(twice, [["drafts/a.md", "drafts/b.md"]]), { "drafts/b.md": ["posts/a.md", "drafts/a.md"] });
	});

	it("never lists the place a page is back in, and leaves other pages alone", () => {
		const moves = { "drafts/a.md": ["posts/a.md"], "posts/c.md": ["posts/b.md"] };

		assert.deepStrictEqual(followMoves(moves, [["drafts/a.md", "posts/a.md"]]), { "posts/a.md": ["drafts/a.md"], "posts/c.md": ["posts/b.md"] });
		assert.deepStrictEqual(moves["drafts/a.md"], ["posts/a.md"]);
	});
});
