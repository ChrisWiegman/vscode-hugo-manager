import * as assert from "assert";
import * as fs from "fs";
import * as path from "path";
import { displayTitle, findSiteRoot, hugoEnv, hugoMessage, isSiteRoot, nextStatusChange, parseConfig, parseCsv, parseList, readPages, runHugo } from "../src/site";
import { makeConfig, NOW, tempDir, write } from "./helpers";

const HEADER = "path,slug,title,date,expiryDate,publishDate,draft,permalink,kind,section";
const NONE = "0001-01-01T00:00:00Z";

function row(options: { source?: string; title?: string; date?: string; expiry?: string; draft?: boolean; link?: string; section?: string } = {}): string {
	const { source = "content/a.md", title = "A", date = NONE, expiry = NONE, draft = false, link = "https://example.com/a/", section = "" } = options;

	return `${source},,${title},${date},${expiry},${date},${draft},${link},page,${section}`;
}

describe("parseCsv", () => {
	it("reads quoted fields with commas, quotes and newlines", () => {
		assert.deepStrictEqual(parseCsv("a,\"b, c\",\"say \"\"hi\"\"\"\n\"x\ny\",,z\n"), [["a", "b, c", "say \"hi\""], ["x\ny", "", "z"]]);
	});

	it("keeps an empty last field, with or without a final newline", () => {
		assert.deepStrictEqual(parseCsv("a,\nb,\n"), [["a", ""], ["b", ""]]);
		assert.deepStrictEqual(parseCsv("a,\r\nb,"), [["a", ""], ["b", ""]]);
	});
});

describe("parseList", () => {
	const parse = (...rows: string[]) => parseList(["WARN something", HEADER, ...rows, ""].join("\n"), NOW);

	it("works out the status of each page", () => {
		const pages = parse(
			row({ date: "2020-01-01T08:00:00Z" }),
			row({ date: "2027-01-04T08:00:00-06:00" }),
			row({ date: "2027-01-04T08:00:00-06:00", draft: true }),
			row({ expiry: "2026-01-01T00:00:00Z" }),
			row({ expiry: "2028-01-01T00:00:00Z" }),
		);

		assert.deepStrictEqual(pages.map((page) => page.status), ["published", "scheduled", "draft", "expired", "published"]);
	});

	it("uses the path of the permalink and encodes parentheses", () => {
		assert.strictEqual(parse(row({ link: "https://example.com/blog/a(b)/" }))[0].url, "/blog/a%28b%29/");
		assert.strictEqual(parse(row({ link: "" }))[0].url, "");
	});

	it("rejects other output", () => {
		assert.throws(() => parseList("nope"));
	});
});

describe("parseConfig", () => {
	it("puts the pages of the main menu first, by weight", () => {
		const config = makeConfig("/site", {
			menus: {
				footer: [{ pageref: "/uses", weight: 10 }],
				main: [{ pageref: "/blog", weight: 20 }, { pageref: "/about", weight: 10 }, { url: "mailto:a@example.com", weight: 30 }],
			},
		});

		assert.deepStrictEqual(config.menuPages, ["/about", "/blog", "mailto:a@example.com", "/uses"]);
	});

	it("finds folders from the mounts and themes", () => {
		const config = makeConfig("/site", { theme: ["kana"], module: { mounts: [{ source: "content", target: "content" }, { source: "files", target: "static" }] } });

		assert.deepStrictEqual(config.staticDirs, ["files"]);
		assert.deepStrictEqual(config.assetDirs, ["assets"]);
		assert.deepStrictEqual(config.archetypeDirs, [path.resolve("/site/archetypes"), path.resolve("/site/themes/kana/archetypes")]);
	});

	it("prefers the site's own content folder over others that come first", () => {
		const mounts = (...sources: string[]) => ({ mounts: sources.map((source) => ({ source, target: "content" })) });

		assert.strictEqual(makeConfig("/site", { contentdir: "content", module: mounts("extra", "content") }).contentDir, "content");
		// Hugo reports the folder of the default language
		assert.strictEqual(makeConfig("/site", { contentdir: "content/de", module: mounts("content/en", "content/de") }).contentDir, "content/de");
		assert.strictEqual(makeConfig("/site", { contentdir: "content", module: mounts("pages", "extra") }).contentDir, "pages");
	});

	it("copes with an almost empty config", () => {
		const config = parseConfig("{\"baseurl\": \"/\"}", "/site");

		assert.strictEqual(config.basePath, "/");
		assert.strictEqual(config.contentDir, "content");
		assert.deepStrictEqual(config.dateFields, ["date"]);
	});
});

describe("files of a site", () => {
	let root: string;

	beforeEach(() => {
		root = tempDir();
	});

	afterEach(() => fs.rmSync(root, { recursive: true, force: true }));

	it("finds the closest config, but never above the workspace folder", () => {
		write(root, { "hugo.toml": "", "site/config/_default/hugo.yaml": "" });

		assert.strictEqual(findSiteRoot(path.join(root, "site", "content", "a.md"), root), path.join(root, "site"));
		assert.strictEqual(findSiteRoot(path.join(root, "docs", "a.md"), path.join(root, "docs")), undefined);
	});

	it("only takes a config that other tools have too for Hugo's with another sign of Hugo", () => {
		const isSite = (name: string, files: Record<string, string>): boolean => {
			write(path.join(root, name), files);

			return isSiteRoot(path.join(root, name));
		};

		assert.strictEqual(isSite("old", { "config.toml": "", "content/a.md": "" }), true);
		assert.strictEqual(isSite("with-url", { "config.yaml": "baseURL: https://example.com/\n" }), true);
		assert.strictEqual(isSite("json", { "config.json": "{\"baseurl\":\"/\"}" }), true);
		assert.strictEqual(isSite("theme", { "config.yml": "theme: x\n", "themes/x/a": "" }), true);
		assert.strictEqual(isSite("folder", { "config/_default/config.toml": "" }), true);
		assert.strictEqual(isSite("named", { "hugo.toml": "" }), true);
		assert.strictEqual(isSite("node", { "config.json": "{\"port\":3000}", "package.json": "{}" }), false);
		assert.strictEqual(isSite("zola", { "config.toml": "base_url = \"https://example.com\"\n", "content/a.md": "" }), false);

		// A page deep in a project that isn't a site belongs to the site around it
		write(root, { "hugo.toml": "", "content/demo/config.json": "{\"port\":3000}", "content/demo/a.md": "" });
		assert.strictEqual(findSiteRoot(path.join(root, "content/demo/a.md"), root), root);
	});

	it("starts for every config file it knows", () => {
		const { activationEvents } = JSON.parse(fs.readFileSync(path.join(__dirname, "../../package.json"), "utf8")) as { activationEvents: string[] };
		const patterns = activationEvents.map((event) => event.replace("workspaceContains:", ""));

		// VS Code takes a pattern without * or ? as the name of a file, so braces never match there
		assert.deepStrictEqual(patterns.filter((pattern) => pattern.includes("{") && !/[*?]/.test(pattern)), []);

		for (const name of ["hugo", "config"]) {
			for (const extension of ["toml", "yaml", "yml", "json"]) assert.ok(patterns.includes(`${name}.${extension}`), `${name}.${extension}`);
		}
	});

	it("says that Hugo took too long instead of repeating its version", async () => {
		const hugo = path.join(root, "slow");

		fs.writeFileSync(hugo, "#!/bin/sh\necho hugo v0.174.0\nexec sleep 10\n", { mode: 0o755 });
		await assert.rejects(runHugo(hugo, [], root, {}, 500), /^Error: Hugo was stopped, as it wasn't done after 0\.5 seconds\.$/);
	});

	it("reads the files of pages, including those Hugo doesn't list", async () => {
		write(root, {
			"content/about/index.md": "---\ntitle: About\n---\n",
			"content/posts/a.md": "---\ntitle: A\ntags: [X]\n---\nHello",
			"content/posts/b.md": "---\ntitle: [\n---\n",
			"content/books/index.md": "---\ntitle: Books\nheadless: true\n---\n",
			"content/books/king/it.md": "---\ntitle: It\n---\n",
		});

		const listed = parseList([HEADER, row({ source: "content/about/index.md" }), row({ source: "content/posts/a.md" }), row({ source: "content/posts/b.md" }), ""].join("\n"));
		const cache = new Map();
		const pages = await readPages(root, makeConfig(root), listed, cache);
		const find = (source: string) => pages.find((page) => page.source === source);

		assert.deepStrictEqual(find("content/posts/a.md")?.terms.tags, ["X"]);
		assert.strictEqual(find("content/posts/a.md")?.body, "Hello");
		assert.strictEqual(find("content/posts/b.md")?.broken, true);
		assert.strictEqual(find("content/about/index.md")?.type, "", "a folder with 1 page is a page");
		assert.strictEqual(find("content/books/king/it.md")?.type, "books");
		assert.strictEqual(find("content/books/king/it.md")?.title, "It");
		assert.strictEqual(find("content/books/king/it.md")?.url, "");
		assert.strictEqual(cache.size, 5);
	});

	it("adds the site's own node tools to the PATH", () => {
		assert.ok(hugoEnv(root).PATH?.startsWith(path.join(root, "node_modules", ".bin") + path.delimiter));
	});
});

describe("displayTitle", () => {
	it("falls back to the first line of text", () => {
		const page = { title: "", kind: "page", source: "content/drafts/1.md" };

		assert.strictEqual(displayTitle({ ...page, body: "\n{{< x >}}\n## Hello there\n" }), "Hello there");
		assert.strictEqual(displayTitle({ ...page, body: "" }), "Untitled");
		assert.ok(displayTitle({ ...page, body: "word ".repeat(40) }).length <= 61);
	});
});

describe("hugoMessage", () => {
	it("finds the error among the other output", () => {
		assert.strictEqual(hugoMessage("Start building\n\u001B[31mERROR\u001B[0m error building site: bad thing\nmore"), "bad thing");
	});

	it("says which line is wrong without the long path", () => {
		const message = "ERROR assemble: failed to create page from pageMetaSource /posts/a: \"/tmp/x/content/posts/a.md:15:117\": failed to extract shortcode: template for shortcode \"nosuch\" not found";

		assert.strictEqual(hugoMessage(message), "a.md, line 15: failed to extract shortcode: template for shortcode \"nosuch\" not found");
	});
});

describe("nextStatusChange", () => {
	it("finds the next page to go live or expire", () => {
		const now = new Date("2026-12-30T16:00:00Z");
		const pages = [
			{ draft: false, publishDate: "2027-01-04T14:00:00Z" },
			{ draft: false, publishDate: "2026-12-01T14:00:00Z", expiryDate: "2027-01-01T14:00:00Z" },
			{ draft: true, publishDate: "2026-12-31T14:00:00Z" },
		];

		assert.strictEqual(nextStatusChange(pages, now)?.toISOString(), "2027-01-01T14:00:00.000Z");
		assert.strictEqual(nextStatusChange([{ draft: false }], now), undefined);
	});
});
