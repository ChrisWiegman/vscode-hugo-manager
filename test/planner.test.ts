import * as assert from "assert";
import { isDouble, isOpen, makePlan, pencilledDay, PlanInput } from "../src/planner";
import { makePage, post } from "./helpers";

describe("the publishing week in the plan", () => {
	const zone = "America/Chicago";
	// 10:00 in Chicago on Wednesday, 30 Dec, 2026
	const now = new Date("2026-12-30T16:00:00Z");
	const at = (day: string) => `${day}T08:00:00-06:00`;
	const pages = [
		post("content/posts/2026/12-30-looking-back.md", "Looking Back on 2026", at("2026-12-30")),
		post("content/posts/2027/01-01-do-it.md", "2027 Is the Year of 'Do It'", at("2027-01-01")),
		post("content/posts/2027/01-04-how-i-work.md", "How I Work in 2027", at("2027-01-04")),
	];
	const draft = (name: string, date?: string) => makePage(`content/drafts/${name}.md`, `---\ntitle: ${name}\ndraft: true\n${date ? `date: ${date}\n` : ""}---\n`);
	const plan = (input: Partial<PlanInput> = {}) => makePlan({ pages, drafts: [], rhythm: { days: [1, 3, 5] }, skipped: new Set(), now, zone, ...input });
	const days = (result = plan()) => result.weeks.slice(0, 2).map((week) => week.slots.map((slot) => `${slot.day.slice(5)} ${[...slot.live, ...slot.scheduled, ...slot.pencilled].map((page) => page.title).join("+") || (slot.skipped ? "skipped" : "open")}`));

	it("shows what is planned and what is open", () => {
		assert.deepStrictEqual(days(), [
			["12-28 open", "12-30 Looking Back on 2026", "01-01 2027 Is the Year of 'Do It'"],
			["01-04 How I Work in 2027", "01-06 open", "01-08 open"],
		]);

		const { ahead, coveredUntil, nextOpen, weeks } = plan();

		assert.deepStrictEqual([ahead, coveredUntil, nextOpen], [2, "2027-01-04", "2027-01-06"]);
		// Monday has passed
		assert.strictEqual(isOpen(weeks[0].slots[0], "2026-12-30"), false);
		assert.strictEqual(isOpen(weeks[1].slots[1], "2026-12-30"), true);
	});

	it("puts a page without a time on the day that is written", () => {
		const extra = { date: "2027-01-06T00:00:00Z", publishDate: "2027-01-06T00:00:00Z" };
		const dayOnly = makePage("content/posts/day.md", "---\ntitle: Day\ndate: 2027-01-06\n---\n", extra);
		const idea = makePage("content/drafts/idea.md", "---\ntitle: Idea\ndraft: true\ndate: 2027-01-06\n---\n", extra);

		assert.strictEqual(days(plan({ pages: [...pages, dayOnly] }))[1][1], "01-06 Day");
		assert.strictEqual(days(plan({ drafts: [idea] }))[1][1], "01-06 Idea");
	});

	it("keeps a pencilled draft apart from a scheduled page", () => {
		const { weeks, unplanned, ahead, nextOpen } = plan({ drafts: [draft("Idea", at("2027-01-06")), draft("Loose"), draft("Old", at("2026-12-01"))] });

		assert.deepStrictEqual(weeks[1].slots[1].pencilled.map((page) => page.title), ["Idea"]);
		assert.deepStrictEqual(weeks[1].slots[1].scheduled, []);
		assert.deepStrictEqual(unplanned.map((page) => page.title).sort(), ["Loose", "Old"]);
		assert.deepStrictEqual([ahead, nextOpen], [2, "2027-01-08"]);
	});

	it("doesn't take the moment a draft was made for a plan", () => {
		const day = (date: string, extra = {}) => pencilledDay({ ...draft("New", date), ...extra }, zone, now, "08:00");

		assert.strictEqual(day("2026-12-30T09:59:12-06:00"), undefined);
		assert.strictEqual(day("2026-12-30", { date: "2026-12-30T00:00:00Z" }), undefined);
		// Later today, or at the usual time even when that has passed
		assert.strictEqual(day("2026-12-30T17:00:00-06:00"), "2026-12-30");
		assert.strictEqual(day(at("2026-12-30")), "2026-12-30");
		assert.strictEqual(day("2026-12-31T00:10:12-06:00"), "2026-12-31");
	});

	it("skips days and notices 2 posts on 1", () => {
		const result = plan({ skipped: new Set(["2027-01-06"]), drafts: [draft("Second", at("2027-01-04"))] });

		assert.strictEqual(result.nextOpen, "2027-01-08");
		assert.strictEqual(isDouble(result.weeks[1].slots[0]), true);
		assert.strictEqual(isDouble(result.weeks[0].slots[1]), false);
	});

	it("has no open days without a rhythm", () => {
		const result = plan({ rhythm: undefined });

		assert.deepStrictEqual([result.nextOpen, result.coveredUntil], [undefined, undefined]);
		assert.deepStrictEqual(days(result), [["12-30 Looking Back on 2026", "01-01 2027 Is the Year of 'Do It'"], ["01-04 How I Work in 2027"]]);
	});
});
