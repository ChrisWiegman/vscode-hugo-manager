import * as assert from "assert";
import { changePage, PublishHost, Step } from "../src/transaction";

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

	async apply(text: string): Promise<void> {
		this.step();
		this.text = text;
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

	it("says so when something can't be put back", async () => {
		const failing: Step = { run: () => Promise.reject(new Error("no access.")), undo: () => Promise.reject(new Error("still no access.")) };

		await assert.rejects(changePage(new FakeHost(), "drafts/a.md", "drafts/a.md", upper, [failing]), /no access\. Not everything could be put back: still no access\./);
	});
});
