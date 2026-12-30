import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { readFrontMatter, toList } from "../src/frontMatter";
import { parseConfig, SiteConfig, SitePage, statusOf } from "../src/site";

export const NOW = new Date("2026-12-30T15:00:00Z");

export function tempDir(): string {
	return fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "hm-test-")));
}

export function write(root: string, files: Record<string, string>): void {
	for (const [name, text] of Object.entries(files)) {
		const file = path.join(root, name);

		fs.mkdirSync(path.dirname(file), { recursive: true });
		fs.writeFileSync(file, text);
	}
}

export function makeConfig(root = "/site", config: object = {}): SiteConfig {
	return parseConfig(JSON.stringify({
		baseurl: "https://example.com/",
		mainsections: ["posts"],
		taxonomies: { tag: "tags", category: "categories" },
		frontmatter: { date: ["date"], publishdate: ["publishdate", "date"], expirydate: ["expirydate"] },
		...config,
	}), root);
}

/** A page as it would be read from disk, with "date" and "draft" taken from its front matter. */
export function makePage(source: string, text: string, extra: Partial<SitePage> = {}): SitePage {
	const matter = readFrontMatter(text);
	const data = matter?.data ?? {};
	const parts = source.split("/");
	const date = typeof data.date === "string" ? data.date : undefined;
	const page = {
		source,
		file: `/site/${source}`,
		title: String(data.title ?? ""),
		url: `/${path.basename(source, ".md")}/`,
		permalink: `https://example.com/${path.basename(source, ".md")}/`,
		date,
		publishDate: date,
		draft: data.draft === true,
		kind: "page",
		section: parts.length > 2 ? parts[1] : "",
		type: parts.length > 2 ? parts[1] : "",
		format: matter?.format,
		data,
		body: matter ? text.slice(matter.bodyStart) : text,
		terms: { tags: toList(data.tags), categories: toList(data.categories) },
		modified: 0,
		broken: false,
		...extra,
	};

	return { ...page, status: statusOf(page, NOW), ...extra };
}

export function post(source: string, title: string, date: string, lines: string[] = [], body = "Text"): SitePage {
	return makePage(source, ["---", `title: ${title}`, `date: ${date}`, ...lines, "---", "", body].join("\n"));
}
