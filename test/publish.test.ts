import * as assert from "assert";
import * as fs from "fs";
import * as path from "path";
import { dateIn, formatLike, isDay } from "../src/dates";
import { getField, readFrontMatter, toList } from "../src/frontMatter";
import { checkPage, defaultTime, draftText, findRhythm, newPath, nextFreeDay, plannedDays, previewText, publishedPath, publishText, slugify, titledDraftPath, todayText } from "../src/publish";
import { replaceLinks } from "../src/links";
import { detectTypes } from "../src/types";
import { makeConfig, makePage, NOW, post, tempDir, write } from "./helpers";

const CHICAGO = "America/Chicago";

/** The same files are in hugo-tools, so both projects are held to the same answers. */
const shared = <T>(name: string): T => JSON.parse(fs.readFileSync(path.resolve(__dirname, "../../test/fixtures", name), "utf8")) as T;

describe("the same answers as hugo-tools", () => {
	const { morning, notDays, empty } = shared<{ morning: [string, string][]; notDays: string[]; empty: string[] }>("dates.json");
	const drafts = shared<{ about: string; day: string; draft: string; file: string; fields: Record<string, string | string[]>; body: string }[]>("drafts.json");

	it("schedules at 08:00 in Chicago all year", () => {
		for (const [day, written] of morning) assert.strictEqual(formatLike(undefined, dateIn(day, "08:00", CHICAGO), undefined, CHICAGO), written);
	});

	it("knows what isn't a day", () => {
		for (const day of notDays) assert.ok(!isDay(day), day);
	});

	it("reads placeholders as nothing", () => {
		for (const matter of empty) assert.deepStrictEqual(toList(getField(readFrontMatter(`---\n${matter}---\n`)!.data, ["tags"])), [], matter);
	});

	for (const { about, day, draft, file, fields, body } of drafts) {
		it(about, () => {
			const root = tempDir();

			write(root, { "content/drafts/x.md": "" });

			const config = makeConfig(root);
			const types = detectTypes(root, config, [post("content/posts/2026/08-14-a.md", "A", "2026-08-14T08:00:00-05:00", ["draft: false"])]);
			const type = types.find((item) => item.isMain)!;
			const text = publishText(draft, readFrontMatter(draft)!.data, type, config, dateIn(day, "08:00", CHICAGO), false, CHICAGO);
			const matter = readFrontMatter(text)!;

			assert.strictEqual(publishedPath("content/drafts/x.md", type, types, String(matter.data.title), day), `content/posts/${file}`);
			assert.strictEqual(matter.data.draft, false);

			for (const [name, value] of Object.entries(fields)) assert.deepStrictEqual(Array.isArray(value) ? toList(matter.data[name]) : matter.data[name], value, name);

			assert.strictEqual(text.slice(matter.bodyStart).trimStart(), body);
			fs.rmSync(root, { recursive: true });
		});
	}
});

describe("paths", () => {
	it("makes names from titles", () => {
		assert.strictEqual(slugify("I'm Still with Apple in 2026... and That's OK"), "im-still-with-apple-in-2026-and-thats-ok");
		assert.strictEqual(slugify("Café / Bar_1"), "cafe-bar-1");
		assert.strictEqual(slugify("日本語"), "日本語");
		assert.strictEqual(slugify("???"), "untitled");
	});

	it("makes the same names as hugo-publish", () => {
		for (const [title, name] of shared<[string, string][]>("names.json")) assert.strictEqual(slugify(title), name);
	});

	it("moves pages out of a drafts folder and renames dated ones", () => {
		const root = tempDir();

		write(root, { "content/drafts/x.md": "" });

		const pages = [post("content/posts/2026/08-14-a.md", "A", "2026-08-14"), post("content/notes/b.md", "B", "2026-08-14")];
		const types = detectTypes(root, makeConfig(root), pages);
		const [posts, notes] = ["posts", "notes"].map((section) => types.find((type) => type.section === section)!);
		const to = (source: string, type = posts, old?: string) => publishedPath(source, type, types, "My Title", "2027-01-04", old);

		assert.strictEqual(to("content/drafts/20261221-160444.md"), "content/posts/2027/01-04-my-title.md");
		assert.strictEqual(to("content/drafts/20261221-160444/index.md"), "content/posts/2027/01-04-my-title/index.md");
		assert.strictEqual(to("content/drafts/x.de.md"), "content/posts/2027/01-04-my-title.de.md");
		assert.strictEqual(to("content/drafts/x/index.de.md"), "content/posts/2027/01-04-my-title/index.de.md");
		assert.strictEqual(to("content/posts/2026/08-14-kept-name.md", posts, "2026-08-14"), "content/posts/2027/01-04-kept-name.md");
		assert.strictEqual(to("content/posts/2026/08-14-kept-name.md"), "content/posts/2027/01-04-kept-name.md");
		// The date was changed in the file, which leaves the old one in its name
		assert.strictEqual(to("content/posts/2026/08-14-kept-name.md", posts, "2026-12-30"), "content/posts/2027/01-04-kept-name.md");
		assert.strictEqual(to("content/notes/b.md", notes), "content/notes/b.md");
		assert.strictEqual(newPath(posts, "new", "2027-01-04"), "content/posts/2027/01-04-new.md");
		fs.rmSync(root, { recursive: true });
	});
});

describe("previewText", () => {
	const now = new Date("2026-12-30T16:00:00Z");
	const config = makeConfig();
	const typeOf = (text: string) => detectTypes("/site", config, [makePage("content/posts/a.md", text)]).find((type) => type.section === "posts")!;
	const preview = (text: string, type = typeOf("---\ntitle: A\ndate: 2026-08-14T08:00:00Z\n---\n")) => previewText(text, readFrontMatter(text)?.data ?? {}, type, config, now);

	it("gives a draft without a date the current one", () => {
		assert.strictEqual(readFrontMatter(preview("---\ntitle: B\n---\nText\n"))?.data.date, "2026-12-30T16:00:00Z");
		assert.strictEqual(readFrontMatter(preview("---\ntitle: B\ndate:\n---\nText\n"))?.data.date, "2026-12-30T16:00:00Z");
	});

	it("leaves everything else alone", () => {
		const dated = "---\ntitle: B\ndate: 2027-01-04\n---\n";
		const undated = "---\ntitle: B\n---\n";

		assert.strictEqual(preview(dated), dated);
		assert.strictEqual(preview(undated, typeOf(undated)), undated);
		assert.strictEqual(preview("{\"title\": \"B\"}\n"), "{\"title\": \"B\"}\n");
	});
});

describe("titledDraftPath", () => {
	const root = tempDir();

	write(root, { "content/drafts/.gitkeep": "" });

	const types = detectTypes(root, makeConfig(root), [post("content/posts/2026/08-14-a.md", "A", "2026-08-14")]);
	const stamp = "20261221-160444";
	const nameOf = (file: string, title: string, before = "", others: string[] = []) => titledDraftPath(`content/drafts/${file}`, types, title, before, [file.split("/")[0], ...others]).replace("content/drafts/", "");

	it("replaces a timestamp and follows the title from then on", () => {
		assert.strictEqual(nameOf(`${stamp}.md`, "Rethinking Personal Bookkeeping"), "rethinking-personal-bookkeeping.md");
		assert.strictEqual(nameOf("old.md", "New", "Old"), "new.md");
		assert.strictEqual(nameOf("old-2.md", "New", "Old"), "new.md");
		assert.strictEqual(nameOf(`${stamp}/index.md`, "New"), "new/index.md");
		assert.strictEqual(nameOf(`ideas/${stamp}.md`, "New"), "ideas/new.md");
	});

	it("keeps a name that someone picked, or that already fits", () => {
		assert.strictEqual(nameOf("mine.md", "New", "Old"), "mine.md");
		assert.strictEqual(nameOf("old-idea.md", "New", "Old"), "old-idea.md");
		assert.strictEqual(nameOf("old-2.md", "Old", "Old"), "old-2.md");
		assert.strictEqual(nameOf("new.md", "New", "Old"), "new.md");
	});

	it("never takes a name that is in use", () => {
		assert.strictEqual(nameOf(`${stamp}.md`, "New", "", ["New.md", "new-2"]), "new-3.md");
		assert.strictEqual(nameOf(`${stamp}.md`, "New", "", ["new.de.md", "newer.md"]), "new-2.md");
		// Its own name is the first free one
		assert.strictEqual(nameOf("top-2.md", "Top", "Top 2", ["top.md"]), "top-2.md");
	});

	it("leaves pages alone that a name means more for", () => {
		assert.strictEqual(nameOf(`${stamp}.md`, " "), `${stamp}.md`);
		assert.strictEqual(nameOf(`${stamp}.md`, "Index"), `${stamp}.md`);
		assert.strictEqual(nameOf(`${stamp}.md`, "🎉"), `${stamp}.md`);
		assert.strictEqual(nameOf(`${stamp}.md`, "long ".repeat(60)), `${stamp}.md`);
		assert.strictEqual(nameOf(`${stamp}.de.md`, "Neu"), `${stamp}.de.md`);
		assert.strictEqual(nameOf(`${stamp}.md`, "New", "", [`${stamp}.de.md`]), `${stamp}.md`);
		assert.strictEqual(nameOf("index.md", "New"), "index.md");
		assert.strictEqual(nameOf("notes.md", "New", "Notes", ["index.md"]), "notes.md");
		assert.strictEqual(titledDraftPath(`content/posts/${stamp}.md`, types, "New", "", []), `content/posts/${stamp}.md`);
	});
});

describe("posting days", () => {
	const on = (...days: string[]) => days.map((day, i) => post(`content/posts/${i}.md`, `T${i}`, `${day}T08:00:00-06:00`));
	const regular = on("2027-01-04", "2027-01-01", "2026-12-30", "2026-12-28", "2026-12-25", "2026-12-23", "2026-12-21", "2026-12-18", "2026-12-16");

	it("suggests the next free one", () => {
		const rhythm = findRhythm(regular, CHICAGO);

		assert.deepStrictEqual(rhythm, { days: [1, 3, 5], time: "08:00" });
		assert.strictEqual(nextFreeDay(rhythm!, new Set(plannedDays(regular, CHICAGO).keys()), "2026-12-30"), "2027-01-06");
	});

	it("keeps to the day that is written when there is no time", () => {
		// Hugo reports midnight UTC, which is still the evening before in Chicago
		const mondays = ["2027-01-11", "2027-01-04", "2026-12-28", "2026-12-21", "2026-12-14", "2026-12-07", "2026-11-30", "2026-11-23"]
			.map((day) => makePage(`content/posts/${day}.md`, `---\ntitle: T\ndate: ${day}\n---\n`, { date: `${day}T00:00:00Z`, publishDate: `${day}T00:00:00Z` }));
		const rhythm = findRhythm(mondays, CHICAGO);

		assert.deepStrictEqual(rhythm, { days: [1], time: undefined });
		assert.strictEqual(nextFreeDay(rhythm!, new Set(plannedDays(mondays, CHICAGO).keys()), "2026-12-30"), "2027-01-18");
	});

	it("counts the day where the person is when dates are in UTC", () => {
		// 19:00 on Mondays in Chicago
		const evenings = ["2027-01-12", "2027-01-05", "2026-12-29", "2026-12-22", "2026-12-15", "2026-12-08", "2026-12-01", "2026-11-24"].map((day, i) => post(`content/posts/${i}.md`, `T${i}`, `${day}T01:00:00Z`));

		assert.deepStrictEqual(findRhythm(evenings, CHICAGO), { days: [1], time: "19:00" });
	});

	it("starts at the time from the settings, then the usual one", () => {
		const usual = { days: [1], time: "17:30" };

		assert.strictEqual(defaultTime("06:15", usual), "06:15");
		assert.strictEqual(defaultTime("", usual), "17:30");
		assert.strictEqual(defaultTime("25:00", usual), "17:30");
		assert.strictEqual(defaultTime("", { days: [1] }), "08:00");
		assert.strictEqual(defaultTime(undefined), "08:00");
	});

	it("finds nothing without a clear pattern", () => {
		assert.strictEqual(findRhythm(on("2026-12-01", "2026-11-05", "2026-10-10", "2026-09-06", "2026-08-03", "2026-07-07", "2026-06-12", "2026-05-20"), CHICAGO), undefined);
		assert.strictEqual(findRhythm(regular.slice(0, 5), CHICAGO), undefined);
	});
});

describe("today's date", () => {
	const now = new Date("2026-12-31T03:30:00Z");
	const update = (date: string, zone = CHICAGO) => {
		const text = `---\ntitle: Now\n${date ? `date: ${date}\n` : ""}---\nText\n`;
		const root = "/site";
		const [type] = detectTypes(root, makeConfig(root), [makePage("content/now.md", text)]);
		const result = todayText(text, readFrontMatter(text)!.data, type, makeConfig(root), now, zone);

		return result && /^date: (.*)$/m.exec(result)?.[1];
	};

	it("keeps the way the date is written", () => {
		assert.strictEqual(update("2026-12-01T00:00:00+00:00"), "2026-12-30T00:00:00+00:00");
		assert.strictEqual(update("2026-12-01"), "2026-12-30");
		assert.strictEqual(update("2026-12-01T09:15:00-06:00"), "2026-12-30T21:30:00-06:00");
	});

	it("never picks a day that hasn't started where the date is", () => {
		assert.strictEqual(update("2026-12-01T00:00:00+00:00", "Asia/Tokyo"), "2026-12-31T00:00:00+00:00");
		assert.strictEqual(update("2026-12-01T00:00:00-06:00", "Asia/Tokyo"), "2026-12-30T00:00:00-06:00");
	});

	it("has nothing to do without a date or when it's from today", () => {
		assert.strictEqual(update(""), undefined);
		assert.strictEqual(update("2026-12-30T00:00:00+00:00"), undefined);
		assert.strictEqual(update("2026-12-30T08:00:00-06:00"), undefined);
	});
});

describe("text of a published page", () => {
	const config = makeConfig();
	const type = (lines: string[], date = "2026-08-14T08:00:00-05:00") => detectTypes("/nowhere", config, [post("content/posts/a.md", "A", date, lines)]).find((item) => item.isMain)!;
	const publish = (lines: string[], like: ReturnType<typeof type>) => {
		const text = ["---", ...lines, "---", "Body"].join("\n");

		return readFrontMatter(publishText(text, readFrontMatter(text)!.data, like, config, new Date("2027-01-04T14:00:00Z")))!.data;
	};

	it("turns off the draft flag the way the site does", () => {
		assert.strictEqual(publish(["title: A", "draft: true"], type(["draft: false"])).draft, false);
		assert.ok(!("draft" in publish(["title: A", "draft: true"], type([]))));
	});

	it("sets the date in the format of the site, and the publish date when there is one", () => {
		assert.strictEqual(publish(["title: A"], type([], "2026-08-14T08:00:00Z")).date, "2027-01-04T14:00:00Z");
		assert.strictEqual(publish(["title: A", "publishDate: 2020-01-01"], type([], "2026-08-14T08:00:00Z")).publishDate, "2027-01-04T14:00:00Z");
	});

	it("can be reversed", () => {
		assert.strictEqual(draftText("---\ntitle: A\ndate: 2026-01-01\ndraft: false\n---\n", type([]), true), "---\ntitle: A\ndraft: true\n---\n");
	});
});

describe("required fields", () => {
	it("stop a page from being published", () => {
		const page = makePage("content/posts/new.md", "---\ntitle: T\n---\nText");
		const type = detectTypes("/nowhere", makeConfig(), []).find((item) => item.isMain)!;
		const checks = checkPage({ file: page.file, data: page.data, body: "Text", bodyStart: 0, type, pages: [], root: "/nowhere", config: makeConfig(), date: new Date(), rules: { required: ["tags"], recommended: ["description"] } });

		assert.deepStrictEqual(checks.map((check) => [check.message, check.blocks ?? false]), [["Fill in before publishing: tags", true], ["Left empty: description", false]]);
	});
});

describe("checkPage", () => {
	const pages = [
		post("content/posts/live.md", "Live", "2026-01-01", ["description: D", "tags: [A]"]),
		post("content/posts/later.md", "Later", "2027-01-06T08:00:00Z", ["description: D", "tags: [A]"]),
		makePage("content/drafts/d.md", "---\ntitle: Draft\ndraft: true\n---\n"),
	];
	const config = makeConfig();
	const type = detectTypes("/nowhere", config, pages).find((item) => item.isMain)!;
	const check = (body: string, data = "title: T\ndescription: D\ntags: [A]", date = "2027-01-04T14:00:00Z") => {
		const page = makePage("content/posts/new.md", `---\n${data}\n---\n${body}`);

		return checkPage({ file: page.file, data: page.data, body, bodyStart: 0, type, pages, root: "/nowhere", config, date: new Date(date), now: NOW });
	};
	const messages = (...args: Parameters<typeof check>) => check(...args).map((item) => item.message);

	it("is happy with a finished page", () => {
		assert.deepStrictEqual(messages("[a](/live/) [b](https://example.org) [c](/feed.xml) [d](/tags/a/) [e](/posts/) [f](#x)"), []);
	});

	it("stops only for a missing title", () => {
		const checks = check("Text", "title: \"\"");

		assert.deepStrictEqual(checks.filter((item) => item.blocks).map((item) => item.message), ["Add a title before publishing."]);
		assert.deepStrictEqual(checks.filter((item) => !item.blocks).map((item) => item.field), [["description"], ["tags"]]);
	});

	it("finds links that won't work when the page goes live", () => {
		assert.deepStrictEqual(messages("[a](/nope/)\n[b](/later/)\n[c](/d/)"), [
			"No page found at /nope/",
			"Links to a page that isn't live until 06 Jan: Later",
			"Links to a draft: Draft",
		]);
		assert.deepStrictEqual(messages("[b](/later/)", undefined, "2027-01-08T14:00:00Z"), []);
	});

	it("copes with a loose % in a link", () => {
		assert.deepStrictEqual(messages("[a](/tags/100%/) [b](/live/#50%)"), ["No page found at /tags/100%/", "No heading called #50% in Live"]);
	});

	it("finds missing images and alt text, but not in code", () => {
		assert.deepStrictEqual(messages("![](https://example.org/a.png)\n![x](/no.png)\n```md\n![](/code.png) [a](/code/)\n```\n`![](/b.png)`"), [
			"Image without alt text: a.png",
			"Image not found: /no.png",
		]);
	});
});

describe("replaceLinks", () => {
	it("changes only links to that page", () => {
		assert.strictEqual(replaceLinks("[a](/old/) [/old/](/old#x) [b](/older/) `[c](/old/)` ![i](/old/)", "/old/", "/new/"), "[a](/new/) [/old/](/new/#x) [b](/older/) `[c](/old/)` ![i](/old/)");
		assert.strictEqual(replaceLinks("[b](/older/)", "/old/", "/new/"), undefined);
	});
});

describe("signs of an unfinished page", () => {
	const config = makeConfig("/site", { disablekinds: ["taxonomy"] });
	const old = post("content/posts/old.md", "Same Title", "2025-03-04", ["tags: [A]"]);
	const expiring = makePage("content/posts/gone.md", "---\ntitle: Gone\ndate: 2025-01-01\n---\n", { expiryDate: "2027-01-01T00:00:00Z" });
	const type = detectTypes("/nowhere", config, [old]).find((item) => item.isMain)!;
	const check = (body: string, data: string, root = "/nowhere", date = "2027-01-04T14:00:00Z") => {
		const page = makePage("content/posts/new.md", `---\n${data}\ntags: [A]\n---\n`);

		return checkPage({ file: page.file, data: page.data, body, bodyStart: 0, type, pages: [old, expiring], root, config, date: new Date(date), now: NOW }).map((item) => item.message);
	};

	it("finds leftovers in the text, but not in code", () => {
		assert.deepStrictEqual(check("Some text. TODO: more\n\n`FIXME`", "title: T"), ["Still has a TODO"]);
		assert.deepStrictEqual(check(" \n", "title: T"), ["There is no text yet"]);
	});

	it("finds a title that was used before", () => {
		assert.deepStrictEqual(check("Text", "title: same title"), ["Another post has the same title: 04 Mar, 2025"]);
	});

	it("knows what a link leads to on the planned day", () => {
		assert.deepStrictEqual(check("[a](/gone/) [b](/tags/) [c](/tags/a/)", "title: T"), ["Links to a page that expires before this goes live: Gone", "No page found at /tags/"]);
	});

	it("doesn't mind an old post that links to something newer", () => {
		const target = post("content/posts/now.md", "Now", "2026-12-01");
		const page = post("content/posts/new.md", "New", "2026-01-01");

		assert.deepStrictEqual(checkPage({ file: page.file, data: { title: "New", tags: ["A"] }, body: "[a](/now/)", bodyStart: 0, type, pages: [old, target], root: "/nowhere", config, date: new Date("2026-01-01"), now: NOW }), []);
	});

	it("mentions images that are too large to host", () => {
		const root = tempDir();

		write(root, { "assets/big.png": "", "assets/cover.png": "x".repeat(2 * 1024 * 1024) });
		fs.truncateSync(path.join(root, "assets/big.png"), 26 * 1024 * 1024);
		assert.deepStrictEqual(check("![A](/big.png)", "title: T\nimages: [/cover.png]", root), ["big.png is 26.0 MB, which is more than some hosts accept"]);
		fs.rmSync(root, { recursive: true });
	});
});
