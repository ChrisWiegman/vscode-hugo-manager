import * as assert from "assert";
import { spawn, spawnSync } from "child_process";
import * as fs from "fs";
import * as path from "path";
import { cleanUp, Overlay, predictPage } from "../src/overlay";
import { parseConfig, runHugo } from "../src/site";
import { makeConfig, tempDir, write } from "./helpers";

const hasHugo = spawnSync("hugo", ["version"]).status === 0;

describe("Overlay", () => {
	let root: string;

	beforeEach(() => {
		root = tempDir();
	});

	afterEach(() => fs.rmSync(root, { recursive: true, force: true }));

	it("keeps the mounts of the site and removes itself", () => {
		write(root, { "hugo.toml": "" });

		const mounts = [{ source: "content", target: "content" }, { source: "node_modules/x", target: "static/x", files: ["! **.ts"] }];
		const overlay = new Overlay(root, makeConfig(root, { module: { mounts } }));
		const written = JSON.parse(fs.readFileSync(overlay.configFile, "utf8"));

		assert.deepStrictEqual(written.module.mounts.slice(1), mounts);
		assert.strictEqual(overlay.configArgument, `hugo.toml,${overlay.configFile}`);
		overlay.write("content/posts/a.md", "x");
		assert.ok(fs.existsSync(overlay.pathFor("content/posts/a.md")));
		overlay.dispose();
		assert.ok(!fs.existsSync(overlay.dir));
	});

	it("goes with the folder of the language that is used, and stays away once it's removed", () => {
		const mounts = [{ source: "content/en", target: "content", lang: "en" }, { source: "content/de", target: "content", lang: "de" }];
		const overlay = new Overlay(root, makeConfig(root, { contentdir: "content/de", module: { mounts } }));
		const written = JSON.parse(fs.readFileSync(overlay.configFile, "utf8"));

		assert.strictEqual(written.module.mounts[0].lang, "de");
		overlay.dispose();
		// Text that was on its way when the preview closed
		overlay.write("content/de/a.md", "x");
		assert.ok(!fs.existsSync(overlay.dir));
	});

	it("doesn't mind when a new file is gone before it's written again", async () => {
		const overlay = new Overlay(root, makeConfig(root));

		overlay.write("content/posts/a.md", "x");
		overlay.write("content/notes/b.md", "x");
		fs.rmSync(overlay.pathFor("content/posts/a.md"));
		await new Promise((resolve) => setTimeout(resolve, 700));

		assert.ok(!fs.existsSync(overlay.pathFor("content/posts/a.md")));
		assert.strictEqual(fs.readFileSync(overlay.pathFor("content/notes/b.md"), "utf8"), "x");
		overlay.dispose();
	});

	(hasHugo ? it : it.skip)("comes before the content of a site that sets its mounts in the config folder", async function() {
		this.timeout(20_000);
		write(root, {
			"config/_default/hugo.toml": "baseURL = \"https://example.com/\"\n",
			"config/_default/module.toml": "[[mounts]]\nsource = \"content\"\ntarget = \"content\"\n",
			"content/posts/a.md": "---\ntitle: A\ndate: 2026-01-01\n---\n",
		});

		const config = parseConfig(await runHugo("hugo", ["config", "--format", "json"], root), root);
		const page = await predictPage("hugo", root, config, "content/posts/b.md", "---\ntitle: B\ndate: 2025-01-01\n---\n");

		assert.strictEqual(page?.url, "/posts/b/");
	});

	(hasHugo ? it : it.skip)("asks Hugo for the URL of text that isn't saved", async function() {
		this.timeout(20_000);
		write(root, {
			"hugo.toml": "baseURL = \"https://example.com/\"\n[permalinks]\nposts = \"/:year/:slug/\"\n",
			"content/posts/a.md": "---\ntitle: Old Title\ndate: 2026-01-01\n---\n",
		});

		const config = parseConfig(await runHugo("hugo", ["config", "--format", "json"], root), root);
		const page = await predictPage("hugo", root, config, "content/posts/a.md", "---\ntitle: New Title\ndate: 2025-01-01\ndraft: true\n---\n");

		assert.strictEqual(page?.url, "/2025/new-title/");
		assert.strictEqual(page.draft, true);
		assert.ok(fs.readFileSync(path.join(root, "content/posts/a.md"), "utf8").includes("Old Title"));
	});

	(process.platform === "win32" ? it.skip : it)("cleans up after a window that crashed, and only then", async () => {
		const make = (name: string, owner: object) => write(root, { [`${name}/owner.json`]: JSON.stringify(owner) });
		const crashed = path.join(root, "kana-cms-crashed");
		const server = spawn(process.execPath, ["-e", "setInterval(() => {}, 1000)", crashed]);
		const unrelated = spawn(process.execPath, ["-e", "setInterval(() => {}, 1000)", "something else"]);
		const exited = new Promise((resolve) => server.on("exit", resolve));

		await new Promise((resolve) => setTimeout(resolve, 100));
		make("kana-cms-crashed", { pid: 99999999, server: server.pid });
		make("kana-cms-reused", { pid: 99999999, server: unrelated.pid });
		make("kana-cms-open", { pid: process.pid });
		make("kana-cms-unknown", {});
		fs.rmSync(path.join(root, "kana-cms-unknown", "owner.json"));

		assert.strictEqual(cleanUp(root), 2);
		await exited;
		assert.strictEqual(unrelated.exitCode, null);
		unrelated.kill();
		assert.deepStrictEqual(fs.readdirSync(root).sort(), ["kana-cms-open", "kana-cms-unknown"]);
	});
});
