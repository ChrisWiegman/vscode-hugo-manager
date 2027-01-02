import * as assert from "assert";
import { execFileSync } from "child_process";
import * as fs from "fs";
import * as path from "path";
import { pickZone, readConventions } from "../src/conventions";
import { dateIn, dayIn } from "../src/dates";
import { getField, readFrontMatter, setField } from "../src/frontMatter";
import { predictPage } from "../src/overlay";
import { draftText, newPath, publishedPath, publishText, slugify } from "../src/publish";
import { findRemote, send } from "../src/send";
import { isBundleFile, parseConfig, parseList, readPages, runHugo, SiteConfig, SitePage } from "../src/site";
import { Applied, changePage, PublishHost } from "../src/transaction";
import { ContentType, detectTypes, draftFolderOf, nameInPath, usesDate } from "../src/types";
import { tempDir } from "./helpers";

// Tries the whole way to a published page on a copy of a real site: HUGO_SITE=~/Code/example.com npm test
// The copy gets a repository of its own as its remote, so nothing can reach the real one.
const site = process.env.HUGO_SITE && path.resolve(process.env.HUGO_SITE);
const LEFT_OUT = new Set([".git", "public", ".hugo_build.lock"]);
const TITLE = "A Page That Tests Publishing";
const DAY_MS = 86_400_000;

/** Works on files the way the extension works on open documents. */
class FileHost implements PublishHost {
	private text: string;

	constructor(private readonly root: string, private at: string) {
		this.text = fs.readFileSync(path.join(root, at), "utf8");
	}

	async exists(source: string): Promise<boolean> {
		return fs.existsSync(path.join(this.root, source));
	}

	async save(): Promise<void> {
		fs.writeFileSync(path.join(this.root, this.at), this.text);
	}

	async apply(change: (text: string) => string): Promise<Applied | undefined> {
		const before = this.text;

		this.text = change(before);

		return this.text === before ? undefined : { before, after: this.text };
	}

	async move(from: string, to: string): Promise<void> {
		const [source, target] = isBundleFile(from) ? [path.dirname(from), path.dirname(to)] : [from, to];

		fs.mkdirSync(path.dirname(path.join(this.root, target)), { recursive: true });
		fs.renameSync(path.join(this.root, source), path.join(this.root, target));
		this.at = to;
	}
}

(site ? describe : describe.skip)("publishing on a copy of a real site", function() {
	this.timeout(120_000);

	let dir: string;
	let root: string;
	let config: SiteConfig;
	let pages: SitePage[];
	let types: ContentType[];
	let main: ContentType;

	const git = (...args: string[]): string => execFileSync("git", args, { cwd: root, stdio: ["ignore", "pipe", "ignore"], encoding: "utf8", maxBuffer: 1 << 28 }).trim();
	const read = async (): Promise<SitePage[]> => readPages(root, config, parseList(await runHugo("hugo", ["list", "all", "--noBuildLock"], root)), new Map());

	before(async () => {
		dir = tempDir();
		root = path.join(dir, "site");
		fs.cpSync(site!, root, { recursive: true, mode: fs.constants.COPYFILE_FICLONE, filter: (file) => !LEFT_OUT.has(path.relative(site!, file)) && path.basename(file) !== ".git" });
		execFileSync("git", ["init", "--quiet", "--bare", "-b", "main", path.join(dir, "remote.git")]);
		git("init", "--quiet", "-b", "main");

		for (const [name, value] of [["user.name", "Test"], ["user.email", "test@example.com"], ["commit.gpgsign", "false"], ["core.hooksPath", "/dev/null"]]) git("config", name, value);

		git("remote", "add", "origin", path.join(dir, "remote.git"));
		git("add", "-A");
		git("commit", "--quiet", "-m", "Start");
		git("push", "--quiet", "-u", "origin", "main");
		config = parseConfig(await runHugo("hugo", ["config", "--format", "json"], root), root);
		pages = await read();
		types = detectTypes(root, config, pages);
		main = types.find((type) => type.isMain)!;
	});

	after(() => fs.rmSync(dir, { recursive: true, force: true, maxRetries: 3 }));

	it("shows what was found, to compare with the site", () => {
		const image = main.fields.filter((field) => field.kind === "image").map((field) => field.path.join("."));

		console.log(`      main: ${main.folder}, ${main.pages.length} pages, ${main.pattern.template}${main.pattern.bundle ? "/index" : ""}${main.pattern.extension}`);
		console.log(`      drafts: ${main.draftMode.kind === "folder" ? main.draftMode.folder : "in place"}, date: ${main.dateField} as ${main.dateExample}`);
		console.log(`      fields: ${main.fields.filter((field) => !field.more).map((field) => `${field.path.join(".")} (${field.kind})`).join(", ")}`);
		console.log(`      image: ${image.join(", ") || "none"}`);
		console.log(`      types: ${types.map((type) => `${type.section || "(pages)"} ${type.pages.length} ${type.pattern.template}`).join(", ")}`);
	});

	it("puts a new page where the newest ones are", () => {
		// Translations go beside the page they belong to
		const newest = main.pages.filter((page) => !/\.[a-z]{2}(?:-[a-z]+)*\.\w+$/i.test(page.source)).slice(0, 20);

		if (newest.length < 4) return;

		const misses = newest.filter((page) => {
			// As if this page didn't exist yet
			const type = detectTypes(root, config, pages.filter((item) => item !== page)).find((item) => item.section === main.section)!;
			const relative = page.source.slice(main.folder.length + 1);
			const day = (page.date ?? page.publishDate)?.slice(0, 10);
			const folder = type.pattern.template.startsWith(":folder") ? path.posix.dirname(isBundleFile(relative) ? path.posix.dirname(relative) : relative) : "";

			return newPath(type, nameInPath(relative, day), day ?? "2026-12-30", folder === "." ? "" : folder) !== page.source;
		});

		console.log(`      ${newest.length - misses.length} of ${newest.length}${misses.length > 0 ? `, but not ${misses.slice(0, 3).map((page) => page.source).join(", ")}` : ""}`);
	});

	/** Starts a draft like the newest page, publishes it and sends it. */
	async function publish(title: string, date: Date): Promise<{ page: SitePage; predicted: string }> {
		const zone = config.timeZone ?? "UTC";
		const model = main.pages.find((page) => page.kind === "page" && !page.broken && page.format !== "json" && page.source.endsWith(".md"))!;
		const folder = main.pattern.template.startsWith(":folder") ? main.pattern.folders[0] ?? "" : "";
		const from = main.draftMode.kind === "folder"
			? `${main.draftMode.folder}/20261230-100000${main.pattern.bundle ? "/index.md" : ".md"}`
			: newPath(main, slugify(title), dayIn(new Date(date.getTime() - 40 * DAY_MS), zone), folder);
		let text = fs.readFileSync(model.file, "utf8");

		text = text.slice(0, readFrontMatter(text)!.bodyStart) + "\nText\n";

		for (const name of ["slug", "url", "aliases", "publishDate", "expiryDate", "weight", "translationKey"]) text = setField(text, [name], undefined);

		text = draftText(setField(text, ["title"], title), main, main.draftMode.kind === "folder");

		if (main.draftMode.kind === "inPlace" && usesDate(main.pattern.template)) text = publishText(text, readFrontMatter(text)!.data, main, config, new Date(date.getTime() - 40 * DAY_MS), true, zone).replace(/^draft( ?[:=] ?)false/m, "draft$1true");

		fs.mkdirSync(path.dirname(path.join(root, from)), { recursive: true });
		fs.writeFileSync(path.join(root, from), text);
		assert.strictEqual((await read()).find((page) => page.source === from)?.status, "draft");

		const old = getField(readFrontMatter(text)!.data, [main.dateField]);
		const change = (current: string): string => publishText(current, readFrontMatter(current)!.data, main, config, date, true, zone);
		const day = String(getField(readFrontMatter(change(text))!.data, [main.dateField])).slice(0, 10);
		const to = publishedPath(from, main, types, title, day, typeof old === "string" ? old.slice(0, 10) : undefined);
		const predicted = await predictPage("hugo", root, config, to, change(text));

		assert.strictEqual(draftFolderOf(to, types), undefined);
		await changePage(new FileHost(root, from), from, to, change);

		const remote = await findRemote(root);

		await send(remote!, [path.join(root, to), ...from === to ? [] : [path.join(root, from)]], "Publish");
		assert.strictEqual(git("show", "--name-only", "--format=", "origin/main"), to);

		const page = (await read()).find((item) => item.source === to);

		assert.ok(page, `Hugo doesn't list ${to}`);
		console.log(`      ${from} -> ${to} at ${page.url}`);

		return { page, predicted: predicted?.url ?? "" };
	}

	it("publishes a page at the address it promised, and sends only that", async () => {
		const { page, predicted } = await publish(TITLE, new Date(Date.now() - 60_000));

		assert.strictEqual(page.status, "published");
		assert.strictEqual(page.url, predicted);
		assert.strictEqual(page.title, TITLE);
		assert.strictEqual(page.type, main.section);
	});

	it("schedules a page without it showing up early", async () => {
		const { page, predicted } = await publish(`${TITLE} Later`, new Date(Date.now() + 10 * DAY_MS));

		assert.strictEqual(page.status, "scheduled");
		assert.strictEqual(page.url, predicted);
	});

	it("agrees with hugo-publish, and goes live at the moment it was scheduled for", async function() {
		const cli = path.join(root, "node_modules/.bin/hugo-publish");

		if (!fs.existsSync(cli) || main.draftMode.kind !== "folder") return this.skip();

		const day = dayIn(new Date(Date.now() + 20 * DAY_MS), "UTC");
		const zone = pickZone("UTC", readConventions(root)?.timeZone, config.timeZone);
		const at = dateIn(day, "08:00", zone);
		const from = `${main.draftMode.folder}/20261230-110000.md`;
		const draft = "---\ntitle: \"Both: Ways / 'Quoted'\"\ndescription: \"\"\ndraft: true\nimages:\n  -\ncategories:\n  - Technology\ntags:\n  - Testing\n---\n\nText with [a link](/about/).\n";
		const text = publishText(draft, readFrontMatter(draft)!.data, main, config, at, false, zone);
		const to = publishedPath(from, main, types, "Both: Ways / 'Quoted'", day);

		fs.writeFileSync(path.join(root, from), draft);
		execFileSync(cli, [from, "later", day], { cwd: root, stdio: "ignore" });
		assert.ok(fs.existsSync(path.join(root, to)), `hugo-publish didn't write ${to}`);

		const theirs = fs.readFileSync(path.join(root, to), "utf8");
		const [a, b] = [text, theirs].map((item) => readFrontMatter(item)!);

		assert.deepStrictEqual(a.data, b.data);
		assert.strictEqual(text.slice(a.bodyStart).trim(), theirs.slice(b.bodyStart).trim());

		const [mine, other] = await Promise.all([text, theirs].map((item) => predictPage("hugo", root, config, to, item)));

		assert.strictEqual(mine?.url, other?.url);

		const builtAt = async (time: number): Promise<boolean> => {
			const output = path.join(dir, `public-${time}`);

			await runHugo("hugo", ["--destination", output, "--noBuildLock", "--clock", new Date(time).toISOString()], root);

			return fs.existsSync(path.join(output, decodeURIComponent(mine!.url), "index.html"));
		};

		assert.strictEqual(await builtAt(at.getTime() - 60_000), false);
		assert.strictEqual(await builtAt(at.getTime() + 60_000), true);
		console.log(`      ${to} at ${mine?.url}, live from ${at.toISOString()}`);
		fs.rmSync(path.join(root, to));
	});

	it("builds the page that is out and leaves out the one that isn't", async function() {
		const listed = (await read()).filter((page) => page.title.startsWith(TITLE));
		const output = path.join(dir, "public");

		try {
			await runHugo("hugo", ["--destination", output, "--noBuildLock"], root);
		} catch (err) {
			// Many old sites don't build with a new Hugo, which says nothing about the page
			console.log(`      Hugo can't build this site: ${err instanceof Error ? err.message : String(err)}`);
			this.skip();
		}

		assert.strictEqual(listed.length, 2);

		for (const page of listed) {
			const relative = page.url.slice(config.basePath.length);
			const file = path.join(output, decodeURIComponent(relative), page.url.endsWith("/") ? "index.html" : "");

			assert.strictEqual(fs.existsSync(file), page.status === "published", `${page.status}: ${relative}`);
		}
	});
});
