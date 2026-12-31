import { addDays, Day, dayIn, timeIn, weekday } from "./dates";
import { Rhythm } from "./publish";
import { isDayOnly, postDay, SitePage } from "./site";

/** A day in the plan. A page that is only pencilled in is still a draft. */
export interface Slot {
	day: Day;
	/** A usual posting day, whether or not something is on it. */
	usual: boolean;
	skipped: boolean;
	live: SitePage[];
	scheduled: SitePage[];
	pencilled: SitePage[];
}

export interface Week {
	/** The Monday it starts on. */
	start: Day;
	slots: Slot[];
}

export interface Plan {
	weeks: Week[];
	/** Drafts without a day, last edited first. */
	unplanned: SitePage[];
	/** How many posts are scheduled. */
	ahead: number;
	/** The last usual day before the first gap, when at least the next one is filled. */
	coveredUntil?: Day;
	nextOpen?: Day;
}

export interface PlanInput {
	pages: SitePage[];
	drafts: SitePage[];
	rhythm?: Rhythm;
	skipped: Set<Day>;
	now: Date;
	zone: string;
	/** The usual time of a post. */
	time?: string;
	weeks?: number;
}

/**
 * The day a draft is pencilled in for, or undefined when it has none or the day has passed. Archetypes often
 * give a new draft the moment it was made. So today only counts at a time still to come or the usual one.
 */
export function pencilledDay(page: SitePage, zone: string, now: Date, time?: string): Day | undefined {
	if (!page.draft || !page.date) return undefined;

	const today = dayIn(now, zone);
	const day = postDay(page, page.date, zone);

	if (day !== today) return day > today ? day : undefined;

	const date = new Date(page.date);

	return !isDayOnly(page, page.date) && (date > now || timeIn(date, zone) === time) ? day : undefined;
}

export function isOpen(slot: Slot, today: Day): boolean {
	return slot.usual && !slot.skipped && slot.day >= today && slot.live.length + slot.scheduled.length + slot.pencilled.length === 0;
}

/** Whether more than 1 post is on a day. */
export function isDouble(slot: Slot): boolean {
	return slot.scheduled.length + slot.pencilled.length > 0 && slot.live.length + slot.scheduled.length + slot.pencilled.length > 1;
}

/** Arranges this week and the ones after it. Only usual days and days with something on them are listed. */
export function makePlan({ pages, drafts, rhythm, skipped, now, zone, time, weeks: count = 4 }: PlanInput): Plan {
	const today = dayIn(now, zone);
	const monday = addDays(today, -((weekday(today) + 6) % 7));
	const slots = new Map<Day, Slot>();
	const slotOn = (day: Day): Slot => {
		const slot = slots.get(day) ?? { day, usual: rhythm?.days.includes(weekday(day)) ?? false, skipped: skipped.has(day), live: [], scheduled: [], pencilled: [] };

		slots.set(day, slot);

		return slot;
	};
	const unplanned: SitePage[] = [];

	for (const page of pages) {
		if (page.kind !== "page" || !page.publishDate || (page.status !== "published" && page.status !== "scheduled")) continue;

		slotOn(postDay(page, page.publishDate, zone))[page.status === "scheduled" ? "scheduled" : "live"].push(page);
	}

	for (const page of drafts) {
		const day = pencilledDay(page, zone, now, time);

		if (day) {
			slotOn(day).pencilled.push(page);
		} else {
			unplanned.push(page);
		}
	}

	const weeks = Array.from({ length: count }, (_, week): Week => {
		const start = addDays(monday, week * 7);
		const days = Array.from({ length: 7 }, (_day, i) => slotOn(addDays(start, i)));

		return { start, slots: days.filter((slot) => slot.usual || slot.live.length + slot.scheduled.length + slot.pencilled.length > 0) };
	});
	let coveredUntil: Day | undefined;
	let nextOpen: Day | undefined;

	// A post on another day doesn't fill a usual one
	for (let i = 0; rhythm && i <= 366; i++) {
		const slot = slotOn(addDays(today, i));

		if (!slot.usual || slot.skipped) continue;

		if (slot.live.length + slot.scheduled.length + slot.pencilled.length === 0) {
			nextOpen = slot.day;
			break;
		}

		coveredUntil = slot.day;
	}

	return {
		weeks,
		unplanned: unplanned.sort((a, b) => b.modified - a.modified),
		ahead: pages.filter((page) => page.status === "scheduled").length,
		coveredUntil,
		nextOpen,
	};
}
