import * as fs from "fs";
import * as http from "http";
import * as path from "path";
import { getField, readFrontMatter } from "../src/frontMatter";
import { slugify } from "../src/publish";

// Stands in for Hugo in the extension tests, so they don't need it installed. Posts get URLs with a
// year and month, and a temporary folder from --config comes before the content of the site.

const NONE = "0001-01-01T00:00:00Z";
const args = process.argv.slice(2);

function filesIn(dir: string): string[] {
	return fs.existsSync(dir) ? fs.readdirSync(dir, { recursive: true, encoding: "utf8" }).filter((file) => file.endsWith(".md")).sort() : [];
}

/** Hugo doesn't list what is in a headless bundle. */
function isHeadless(dir: string, file: string): boolean {
	for (let folder = path.dirname(file); folder !== "."; folder = path.dirname(folder)) {
		const index = path.join(dir, folder, "index.md");

		if (fs.existsSync(index) && readFrontMatter(fs.readFileSync(index, "utf8"))?.data.headless === true) return true;
	}

	return false;
}

function row(file: string, shown: string, relative: string): string {
	const data = readFrontMatter(fs.readFileSync(file, "utf8"))?.data ?? {};
	const text = (name: string): string => String(getField(data, [name]) ?? "");
	const section = relative.includes("/") ? relative.split("/")[0] : "";
	const date = text("date") ? new Date(text("date")).toISOString() : NONE;
	const slug = text("slug") || slugify(text("title") || path.basename(relative, ".md"));
	const url = section === "posts" ? `/${text("date").slice(0, 4)}/${text("date").slice(5, 7)}/${slug}/` : `/${slug}/`;

	return [shown, text("slug"), `"${text("title").replaceAll("\"", "\"\"")}"`, date, NONE, date, String(data.draft === true), `https://example.com${url}`, "page", section].join(",");
}

if (args[0] === "config") {
	console.log(JSON.stringify({
		baseurl: "https://example.com/",
		mainsections: ["posts"],
		taxonomies: { tag: "tags" },
		frontmatter: { date: ["date"], publishdate: ["publishdate", "date"], expirydate: ["expirydate"] },
	}));
} else if (args[0] === "list") {
	const overlay = args[args.indexOf("--config") + 1]?.split(",").find((file) => file.endsWith("overlay.json"));
	const extra = overlay ? path.join(path.dirname(overlay), "content") : undefined;
	const hidden = new Set(extra ? filesIn(extra) : []);

	console.log("path,slug,title,date,expiryDate,publishDate,draft,permalink,kind,section");

	for (const file of hidden) console.log(row(path.join(extra!, file), path.join(extra!, file), file));

	for (const file of filesIn("content")) {
		if (!hidden.has(file) && !isHeadless("content", file)) console.log(row(path.join("content", file), `content/${file}`, file));
	}
} else if (args[0] === "new") {
	const file = path.join("content", args[args.length - 1]);

	fs.mkdirSync(path.dirname(file), { recursive: true });
	fs.writeFileSync(file, `---\ntitle: "${path.basename(file, ".md").replace("-", " ")}"\ntags:\n  -\n---\n`, { flag: "wx" });
} else if (args[0] === "server") {
	const port = Number(args[args.indexOf("--port") + 1]);

	// The tests look whether any of these is left behind
	fs.appendFileSync(path.join(path.dirname(process.argv[1]), "servers.txt"), `${process.pid}\n`);
	// A real site takes a while to build
	setTimeout(() => http.createServer((request, response) => response.end(`${process.cwd()} ${request.url}`)).listen(port, "127.0.0.1", () => console.log("Web Server is available")), 700);
} else {
	console.error(`Error: unknown command ${args[0]}`);
	process.exit(1);
}
