import * as assert from "assert";
import { addDays, clockProblem, dateIn, dayIn, formatLike, isDay, longDay, namedDay, offsetAt, readDate, timeIn } from "../src/dates";

const CHICAGO = "America/Chicago";

describe("dates in a time zone", () => {
	it("follows clock changes", () => {
		assert.strictEqual(dateIn("2027-01-04", "08:00", CHICAGO).toISOString(), "2027-01-04T14:00:00.000Z");
		assert.strictEqual(dateIn("2027-07-05", "08:00", CHICAGO).toISOString(), "2027-07-05T13:00:00.000Z");
		assert.strictEqual(dateIn("2027-03-14", "08:00", CHICAGO).toISOString(), "2027-03-14T13:00:00.000Z");
		assert.strictEqual(dateIn("2027-03-14", "01:00", CHICAGO).toISOString(), "2027-03-14T07:00:00.000Z");
		assert.strictEqual(offsetAt(new Date("2027-01-04T00:00:00Z"), "Asia/Kolkata"), 330);
	});

	it("gives the day and time people see", () => {
		const date = new Date("2027-01-04T03:30:00Z");

		assert.strictEqual(dayIn(date, CHICAGO), "2027-01-03");
		assert.strictEqual(timeIn(date, CHICAGO), "21:30");
		assert.strictEqual(timeIn(new Date("2027-01-04T06:00:00Z"), CHICAGO), "00:00");
	});
});

describe("formatLike", () => {
	const date = new Date("2027-01-04T14:00:00Z");
	const format = (example?: string, siteZone?: string) => formatLike(example, date, siteZone, CHICAGO);

	it("copies how the site writes dates", () => {
		assert.strictEqual(format("2026-08-14T08:00:00-05:00"), "2027-01-04T08:00:00-06:00");
		assert.strictEqual(format("2026-08-14"), "2027-01-04");
		assert.strictEqual(format("2026-08-14T13:00:00Z"), "2027-01-04T14:00:00Z");
		assert.strictEqual(format("2026-08-14T13:00:00.123Z"), "2027-01-04T14:00:00Z");
		assert.strictEqual(format("2026-08-14 08:00:00 -0500"), "2027-01-04 08:00:00 -0600");
		assert.strictEqual(format("2026-08-14T08:00-05:00"), "2027-01-04T08:00-06:00");
		assert.strictEqual(format(undefined), "2027-01-04T08:00:00-06:00");
	});

	it("keeps the time when the site writes hours with 1 digit", () => {
		assert.strictEqual(format("2024-12-22 9:00:00 +0200"), "2027-01-04 08:00:00 -0600");
	});

	it("uses the zone Hugo assumes when there is no offset", () => {
		assert.strictEqual(format("2026-08-14T08:00:00"), "2027-01-04T14:00:00");
		assert.strictEqual(format("2026-08-14 08:00:00", CHICAGO), "2027-01-04 08:00:00");
	});
});

describe("days", () => {
	it("adds, checks and names them", () => {
		assert.strictEqual(addDays("2026-12-30", 5), "2027-01-04");
		assert.strictEqual(namedDay("2027-01-04"), "Mon 04 Jan");
		assert.strictEqual(longDay("2027-01-04"), "04 Jan, 2027");
		assert.ok(isDay("2028-02-29"));
		assert.ok(!isDay("2027-02-29"));
		assert.ok(!isDay("soon"));
	});

	it("reads a date without an offset in the time zone of the site", () => {
		assert.strictEqual(readDate("2026-01-05T08:00:00")?.toISOString(), "2026-01-05T08:00:00.000Z");
		assert.strictEqual(readDate("2026-01-05 08:00", CHICAGO)?.toISOString(), "2026-01-05T14:00:00.000Z");
		assert.strictEqual(readDate("2026-01-05T08:00:00-05:00", CHICAGO)?.toISOString(), "2026-01-05T13:00:00.000Z");
		assert.strictEqual(readDate("soon"), undefined);
	});

	it("notices times a clock change skips or repeats", () => {
		assert.match(clockProblem("2027-03-14", "02:30", CHICAGO)!, /skips 02:30/);
		assert.match(clockProblem("2026-11-01", "01:30", CHICAGO)!, /shows 01:30 twice/);
		assert.match(clockProblem("2026-04-05", "01:45", "Australia/Lord_Howe")!, /twice/);
		assert.strictEqual(clockProblem("2027-03-14", "08:00", CHICAGO), undefined);
		assert.strictEqual(clockProblem("2026-11-01", "08:00", CHICAGO), undefined);
	});
});
