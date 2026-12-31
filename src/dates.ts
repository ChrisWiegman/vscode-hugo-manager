const DAY_MS = 86_400_000;
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const DAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

/** A calendar day as YYYY-MM-DD. */
export type Day = string;

export function localZone(): string {
	return Intl.DateTimeFormat().resolvedOptions().timeZone;
}

const pad = (value: number, length = 2): string => String(value).padStart(length, "0");

function partsIn(date: Date, zone: string): number[] {
	const parts = new Intl.DateTimeFormat("en-CA", {
		timeZone: zone,
		year: "numeric",
		month: "2-digit",
		day: "2-digit",
		hour: "2-digit",
		minute: "2-digit",
		second: "2-digit",
		hourCycle: "h23",
	}).formatToParts(date);

	return ["year", "month", "day", "hour", "minute", "second"].map((type) => Number(parts.find((part) => part.type === type)?.value));
}

/** Reads a date as it is written in a file. Hugo takes one without an offset to be in the time zone of the site. */
export function readDate(text: string, siteZone = "UTC"): Date | undefined {
	const [, day, time] = /^(\d{4}-\d{2}-\d{2})[Tt ]+(\d{2}:\d{2}(?::\d{2})?)(?:\.\d+)?$/.exec(text) ?? [];
	const date = day && time ? dateIn(day, time, siteZone) : new Date(text);

	return Number.isNaN(date.getTime()) ? undefined : date;
}

/** Minutes the zone is ahead of UTC at that moment. */
export function offsetAt(date: Date, zone: string): number {
	const [year, month, day, hour, minute, second] = partsIn(date, zone);

	return Math.round((Date.UTC(year, month - 1, day, hour, minute, second) - Math.floor(date.getTime() / 1000) * 1000) / 60_000);
}

/** The moment a clock in the zone shows this day and time. */
export function dateIn(day: Day, time: string, zone: string): Date {
	const utc = Date.parse(`${day}T${time.length === 5 ? `${time}:00` : time}Z`);
	const guess = utc - offsetAt(new Date(utc), zone) * 60_000;

	// The first guess can land on the other side of a clock change
	return new Date(utc - offsetAt(new Date(guess), zone) * 60_000);
}

/** Explains when a clock change makes a time not exist or happen twice, or returns undefined when all is well. */
export function clockProblem(day: Day, time: string, zone: string): string | undefined {
	const date = dateIn(day, time, zone);
	const shown = timeIn(date, zone);

	if (shown !== time) return `The clock skips ${time} on this day, so this becomes ${shown}.`;

	const again = [-60, -30, 30, 60].some((minutes) => {
		const other = new Date(date.getTime() + minutes * 60_000);

		return timeIn(other, zone) === time && dayIn(other, zone) === day;
	});

	return again ? `The clock shows ${time} twice on this day. This is ${zoneName(date, zone)}.` : undefined;
}

/** Short name of a time zone at that moment, such as CST. */
export function zoneName(date: Date, zone: string): string {
	return new Intl.DateTimeFormat("en-US", { timeZone: zone, timeZoneName: "short" }).formatToParts(date).find((part) => part.type === "timeZoneName")?.value ?? zone;
}

export function dayIn(date: Date, zone: string): Day {
	const [year, month, day] = partsIn(date, zone);

	return `${pad(year, 4)}-${pad(month)}-${pad(day)}`;
}

/** The time as HH:MM. */
export function timeIn(date: Date, zone: string): string {
	const [, , , hour, minute] = partsIn(date, zone);

	return `${pad(hour)}:${pad(minute)}`;
}

export function addDays(day: Day, count: number): Day {
	return new Date(Date.parse(day) + count * DAY_MS).toISOString().slice(0, 10);
}

/** 0 for Sunday. */
export function weekday(day: Day): number {
	return new Date(day).getUTCDay();
}

export function isDay(value: string): boolean {
	return /^\d{4}-\d{2}-\d{2}$/.test(value) && !Number.isNaN(Date.parse(value)) && new Date(value).toISOString().startsWith(value);
}

/** Whether it's a time as HH:MM. */
export function isTime(value: unknown): value is string {
	return typeof value === "string" && /^(?:[01]\d|2[0-3]):[0-5]\d$/.test(value);
}

/** 04 Jan */
export function shortDay(day: Day): string {
	return `${day.slice(8, 10)} ${MONTHS[Number(day.slice(5, 7)) - 1]}`;
}

/** Mon 04 Jan */
export function namedDay(day: Day): string {
	return `${DAYS[weekday(day)]} ${shortDay(day)}`;
}

/** 04 Jan, 2027 */
export function longDay(day: Day): string {
	return `${shortDay(day)}, ${day.slice(0, 4)}`;
}

export function monthName(month: string): string {
	return new Intl.DateTimeFormat("en-US", { month: "long", timeZone: "UTC" }).format(new Date(`2000-${month}-01`));
}

/**
 * Writes a date the way another one is written, such as with a time and an offset or as a day only.
 * Dates are local time, as the person writing sees them, unless the example uses UTC or has no offset.
 * Hugo reads the ones without an offset in the time zone of the site.
 */
export function formatLike(example: string | undefined, date: Date, siteZone = "UTC", zone = localZone()): string {
	const match = /^\d{4}-\d{2}-\d{2}(?:([Tt ]+)\d{1,2}:\d{2}(:\d{2})?(\.\d+)?\s*(Z|[+-]\d{2}:?\d{2})?)?/.exec(example ?? "2000-01-01T00:00:00+00:00");

	if (!match?.[1] && match) return dayIn(date, zone);

	const [, separator, seconds, , offset] = match ?? ["", "T", ":00", "", "+00:00"];
	const target = offset === "Z" ? "UTC" : offset || !match ? zone : siteZone;
	const [, , , hour, minute, second] = partsIn(date, target);
	const minutes = offsetAt(date, target);
	const sign = minutes < 0 ? "-" : "+";
	const hours = `${pad(Math.floor(Math.abs(minutes) / 60))}${offset?.includes(":") || !offset ? ":" : ""}${pad(Math.abs(minutes) % 60)}`;
	const suffix = !offset ? "" : offset === "Z" ? "Z" : `${/\d \+|\d -/.test(example ?? "") && separator === " " ? " " : ""}${sign}${hours}`;

	return `${dayIn(date, target)}${separator}${pad(hour)}:${pad(minute)}${seconds ? `:${pad(second)}` : ""}${suffix}`;
}
