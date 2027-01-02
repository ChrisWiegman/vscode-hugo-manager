import * as assert from "assert";
import { execFileSync } from "child_process";
import * as fs from "fs";
import * as path from "path";
import { changedFiles, findRemote, ignoredFiles, isSent, onlineFiles, Remote, send, SendError, sentText, trackedFiles, unsentFiles, waitingCommits } from "../src/send";
import { tempDir, write } from "./helpers";

describe("sending", function() {
	this.timeout(30_000);

	let dir: string;
	let site: string;
	let other: string;
	let remote: Remote;

	const git = (cwd: string, ...args: string[]) => execFileSync("git", args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
	const file = (name: string) => path.join(site, name);
	const lastFiles = (cwd = path.join(dir, "remote.git")) => git(cwd, "show", "--name-status", "--no-renames", "--format=", "main").split("\n").sort();

	function identify(cwd: string): void {
		git(cwd, "config", "user.name", "Test");
		git(cwd, "config", "user.email", "test@example.com");
		git(cwd, "config", "commit.gpgsign", "false");
	}

	/** Commits from another computer, as the site's own workflows do. */
	function pushElsewhere(files: Record<string, string>): void {
		git(other, "pull", "--quiet");
		write(other, files);
		git(other, "add", "-A");
		git(other, "commit", "--quiet", "-m", "From elsewhere");
		git(other, "push", "--quiet");
	}

	beforeEach(async () => {
		dir = tempDir();
		site = path.join(dir, "site");
		other = path.join(dir, "other");
		git(dir, "init", "--quiet", "--bare", "-b", "main", "remote.git");
		git(dir, "clone", "--quiet", "remote.git", "site");
		identify(site);
		git(site, "checkout", "--quiet", "-B", "main");
		write(site, { "content/a.md": "a\n", "content/drafts/d.md": "draft\n", "notes.txt": "1\n", "staged.txt": "1\n" });
		git(site, "add", "-A");
		git(site, "commit", "--quiet", "-m", "Start");
		git(site, "push", "--quiet", "-u", "origin", "main");
		git(dir, "clone", "--quiet", "remote.git", "other");
		identify(other);
		remote = (await findRemote(site))!;
	});

	afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

	it("sends a moved draft and its image, and nothing else", async () => {
		write(site, { "content/posts/p.md": "post\n", "assets/new.png": "x", "notes.txt": "2\n", "staged.txt": "2\n", "stray.md": "x" });
		fs.rmSync(file("content/drafts/d.md"));
		git(site, "add", "staged.txt");

		await send(remote, [file("content/posts/p.md"), file("content/drafts/d.md"), file("assets/new.png")], "Publish");

		assert.deepStrictEqual(lastFiles(), ["A\tassets/new.png", "A\tcontent/posts/p.md", "D\tcontent/drafts/d.md"]);
		assert.deepStrictEqual(git(site, "status", "--porcelain").split("\n").map((line) => line.trim()), ["M notes.txt", "M  staged.txt", "?? stray.md"]);
	});

	it("never commits the whole site for an empty selection", async () => {
		write(site, { "notes.txt": "private\n" });
		await send(remote, [], "Send");

		assert.strictEqual(git(site, "log", "-1", "--format=%s"), "Start");
	});

	it("stops if the branch changed since confirmation", async () => {
		git(site, "checkout", "-q", "-b", "other");
		write(site, { "content/a.md": "other branch\n" });

		await assert.rejects(send(remote, [file("content/a.md")], "Update"), /branch/i);
		assert.strictEqual(git(site, "log", "-1", "--format=%s"), "Start");
		assert.strictEqual(git(dir, "--git-dir=remote.git", "show", "main:content/a.md"), "a");
	});

	it("stops before removing the old page when Git ignores its destination", async () => {
		write(site, { ".gitignore": "content/drafts/\n", "content/drafts/new.md": "draft\n" });
		fs.unlinkSync(file("content/a.md"));

		await assert.rejects(send(remote, [file("content/drafts/new.md"), file("content/a.md")], "Move"), /ignored/i);
		assert.strictEqual(git(site, "log", "-1", "--format=%s"), "Start");
		assert.strictEqual(git(site, "diff", "--cached", "--name-only"), "");
	});

	it("removes a folder that moved away", async () => {
		write(site, { "content/drafts/b/index.md": "draft\n", "content/drafts/b/i.png": "x" });
		await send(remote, [file("content/drafts/b")], "Save");
		fs.mkdirSync(file("content/posts"), { recursive: true });
		fs.renameSync(file("content/drafts/b"), file("content/posts/b"));

		await send(remote, [file("content/posts/b/index.md"), file("content/posts/b"), file("content/drafts/b")], "Publish");

		assert.deepStrictEqual(lastFiles(), ["A\tcontent/posts/b/i.png", "A\tcontent/posts/b/index.md", "D\tcontent/drafts/b/i.png", "D\tcontent/drafts/b/index.md"]);
	});

	it("knows the service the site is on", async () => {
		const host = async (url: string) => {
			git(site, "remote", "set-url", "origin", url);

			return (await findRemote(site))?.host;
		};

		assert.strictEqual(await host("git@github.com:me/site.git"), "GitHub");
		assert.strictEqual(await host("https://gitlab.com/me/site.git"), "GitLab");
		assert.strictEqual(await host("https://notgithub.com/me/site.git"), undefined);
		assert.strictEqual(remote.host, undefined);
	});

	it("handles a draft that was never committed, and names with special characters", async () => {
		write(site, { "content/posts/[é] a.md": "x" });
		await send(remote, [file("content/posts/[é] a.md"), file("content/drafts/never.md")], "Publish");

		assert.strictEqual(git(path.join(dir, "remote.git"), "show", "main:content/posts/[é] a.md"), "x");
	});

	it("brings in newer changes first and keeps other local ones", async () => {
		pushElsewhere({ "tags.json": "{}" });
		write(site, { "content/a.md": "edited\n", "notes.txt": "2\n" });

		await send(remote, [file("content/a.md")], "Update");

		assert.deepStrictEqual(lastFiles(), ["M\tcontent/a.md"]);
		assert.ok(fs.existsSync(file("tags.json")));
		assert.strictEqual(fs.readFileSync(file("notes.txt"), "utf8"), "2\n");
		assert.strictEqual((await unsentFiles(remote, path.join(site, "content"))).size, 0);
	});

	it("keeps what was staged exactly as it was when newer changes come in", async () => {
		write(site, { "partly.txt": "1\n", "gone.txt": "1\n" });
		git(site, "add", "-A");
		git(site, "commit", "--quiet", "-m", "More");
		git(site, "push", "--quiet");
		pushElsewhere({ "tags.json": "{}" });

		write(site, { "content/a.md": "edited\n", "notes.txt": "2\n", "partly.txt": "staged\n", "[new] é.txt": "x" });
		git(site, "add", "partly.txt", "[new] é.txt");
		git(site, "rm", "--quiet", "gone.txt");
		write(site, { "partly.txt": "staged\nnot staged\n" });

		const state = () => [git(site, "diff", "--cached"), git(site, "diff", "notes.txt", "partly.txt"), git(site, "status", "--porcelain", "--", ":!content")];
		const before = state();

		await send(remote, [file("content/a.md")], "Update");

		assert.ok(fs.existsSync(file("tags.json")));
		assert.deepStrictEqual(state(), before);
		assert.deepStrictEqual(lastFiles(), ["M\tcontent/a.md"]);
	});

	it("keeps what was staged when it stops at a conflict", async () => {
		pushElsewhere({ "content/a.md": "theirs\n" });
		write(site, { "content/a.md": "mine\n", "staged.txt": "2\n" });
		git(site, "add", "staged.txt");

		await assert.rejects(send(remote, [file("content/a.md")], "Update"), (err: SendError) => err.conflict);

		assert.strictEqual(git(site, "diff", "--cached", "--name-only"), "staged.txt");
	});

	it("tells changed files from new ones", async () => {
		write(site, { "content/a.md": "edited\n", "content/new.md": "x", "content/added.md": "x" });
		git(site, "add", "content/added.md");

		const found = await changedFiles(remote, ["content/a.md", "content/new.md", "content/added.md", "notes.txt"].map(file));

		assert.deepStrictEqual([...found].sort(), [[file("content/a.md"), { isNew: false }], [file("content/added.md"), { isNew: true }], [file("content/new.md"), { isNew: true }]]);
		assert.strictEqual((await changedFiles(remote, [])).size, 0);
	});

	it("stops at a conflict and leaves everything as it was", async () => {
		pushElsewhere({ "content/a.md": "theirs\n" });
		write(site, { "content/a.md": "mine\n", "notes.txt": "2\n" });

		await assert.rejects(send(remote, [file("content/a.md")], "Update"), (err: SendError) => err.conflict);

		assert.strictEqual(fs.readFileSync(file("content/a.md"), "utf8"), "mine\n");
		assert.strictEqual(fs.readFileSync(file("notes.txt"), "utf8"), "2\n");
		assert.strictEqual(git(path.join(dir, "remote.git"), "log", "-1", "--format=%s", "main"), "From elsewhere");
		assert.deepStrictEqual(await waitingCommits(remote), ["Update"]);
	});

	it("doesn't touch other changed files that are also newer on the remote", async () => {
		pushElsewhere({ "notes.txt": "theirs\n" });
		write(site, { "content/a.md": "edited\n", "notes.txt": "mine\n" });

		await assert.rejects(send(remote, [file("content/a.md")], "Update"), (err: SendError) => err.conflict);

		assert.strictEqual(fs.readFileSync(file("notes.txt"), "utf8"), "mine\n");
	});

	it("tries again after a failed push without a second commit", async () => {
		write(site, { "content/a.md": "edited\n" });
		git(site, "remote", "set-url", "origin", path.join(dir, "gone.git"));
		await assert.rejects(send(remote, [file("content/a.md")], "Update"));
		assert.deepStrictEqual([...await unsentFiles(remote, path.join(site, "content"))], [file("content/a.md")]);

		git(site, "remote", "set-url", "origin", path.join(dir, "remote.git"));
		await send(remote, [file("content/a.md")], "Update");

		assert.strictEqual(git(path.join(dir, "remote.git"), "rev-list", "--count", "main"), "2");
	});

	it("never says that a file in a submodule was sent", async () => {
		const sub = path.join(dir, "sub");

		write(sub, { "x.md": "x" });
		git(sub, "init", "--quiet");
		identify(sub);
		git(sub, "add", "-A");
		git(sub, "commit", "--quiet", "-m", "Sub");
		git(site, "-c", "protocol.file.allow=always", "submodule", "add", "--quiet", sub, "content/notes");
		git(site, "commit", "--quiet", "-m", "Add sub");
		git(site, "push", "--quiet");
		write(site, { "content/a.md": "edited\n", "content/notes/deep/b.md": "b" });

		await assert.rejects(send(remote, [file("content/a.md"), file("content/notes/deep/b.md")], "Send"), /b\.md is in a Git repository of its own/);
		assert.strictEqual(git(site, "log", "-1", "--format=%s"), "Add sub");
	});

	it("finds a changed file whose accents are written as 2 characters", async function() {
		// Elsewhere these are 2 different files
		if (process.platform !== "darwin") this.skip();

		const image = file(`content/${"é".normalize("NFD")}.png`);

		fs.writeFileSync(image, "1");
		await send(remote, [image], "Image");
		fs.writeFileSync(image, "2");
		assert.deepStrictEqual([...await changedFiles(remote, [image])], [[image, { isNew: false }]]);
	});

	it("leaves everything staged as it was when a hook refuses the commit", async () => {
		const hook = path.join(site, ".git/hooks/pre-commit");

		write(site, { "content/new.md": "x", "content/a.md": "staged\n" });
		git(site, "add", "content/a.md");
		write(site, { "content/a.md": "staged\nnot staged\n" });

		const before = git(site, "diff", "--cached") + git(site, "status", "--porcelain");

		fs.mkdirSync(path.dirname(hook), { recursive: true });
		fs.writeFileSync(hook, "#!/bin/sh\necho Nope >&2\nexit 1\n", { mode: 0o755 });
		await assert.rejects(send(remote, [file("content/new.md"), file("content/a.md")], "Send"), /Nope/);
		assert.strictEqual(git(site, "diff", "--cached") + git(site, "status", "--porcelain"), before);
	});

	it("only calls it a conflict when it is one", async () => {
		pushElsewhere({ "elsewhere.txt": "x" });
		write(site, { "content/a.md": "edited\n", "later.txt": "x" });
		git(site, "add", "--intent-to-add", "later.txt");

		await assert.rejects(send(remote, [file("content/a.md")], "Update"), /^Error: Git couldn't combine the newer changes/);

		git(site, "reset", "--quiet", "--", "later.txt");
		pushElsewhere({ "content/a.md": "theirs\n" });
		await assert.rejects(send(remote, [file("content/a.md")], "Update"), /^Error: The site has newer changes that conflict/);
	});

	it("knows what Git has of a folder that moved, what it ignores and what is the same", async () => {
		write(site, { ".gitignore": "*.log\n", "content/trip/index.md": "trip\n", "content/trip/data.csv": "1" });
		await send(remote, [file("content/trip")], "Trip");
		write(site, { "content/trip/never-added.txt": "x" });
		fs.renameSync(file("content/trip"), file("content/moved"));

		assert.deepStrictEqual((await trackedFiles(remote, site, [file("content/trip"), file("content/none.md")])).sort(), [file("content/trip/data.csv"), file("content/trip/index.md")]);
		assert.deepStrictEqual(await trackedFiles(remote, site, []), []);
		assert.deepStrictEqual([...await ignoredFiles(remote, [file("content/later/a.log"), file("content/later/a.txt")])], [file("content/later/a.log")]);
		assert.strictEqual((await ignoredFiles(remote, [file("content/a.md")])).size, 0);
		assert.strictEqual(await isSent(remote, file("content/moved/data.csv"), file("content/trip/data.csv")), true);
		write(site, { "content/moved/data.csv": "2" });
		assert.strictEqual(await isSent(remote, file("content/moved/data.csv"), file("content/trip/data.csv")), false);
		assert.strictEqual(await isSent(remote, file("content/moved/data.csv"), file("content/never.csv")), false);
	});

	it("knows what is only on this computer", async () => {
		write(site, { "content/a.md": "edited\n", "content/new.md": "x", "notes.txt": "2\n" });

		assert.deepStrictEqual([...await unsentFiles(remote, path.join(site, "content"))].sort(), [file("content/a.md"), file("content/new.md")]);
		assert.strictEqual(await sentText(remote, file("content/a.md")), "a\n");
		assert.strictEqual(await sentText(remote, file("content/new.md")), undefined);
	});

	it("knows which files were ever sent", async () => {
		write(site, { "content/a.md": "edited\n", "content/new.md": "x" });

		assert.deepStrictEqual([...await onlineFiles(remote, path.join(site, "content"))].sort(), [file("content/a.md"), file("content/drafts/d.md")]);
	});

	it("has nowhere to send to without a remote", async () => {
		const plain = path.join(dir, "plain");

		fs.mkdirSync(plain);
		assert.strictEqual(await findRemote(plain), undefined);
		git(plain, "init", "--quiet");
		assert.strictEqual(await findRemote(plain), undefined);
	});
});
