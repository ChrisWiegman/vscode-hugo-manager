import { execFileSync } from "child_process";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { runTests } from "@vscode/test-electron";
import { addDays } from "../src/dates";

function sanitizeLaunchEnv(): void {
	delete process.env.ELECTRON_RUN_AS_NODE;

	// Inside VS Code these point at the window that is open, which would stop the tests
	for (const name of Object.keys(process.env)) {
		if (name.startsWith("VSCODE_")) delete process.env[name];
	}
}

/** Creates a site with a repository to send it to. */
function createSite(dir: string, remote: string): void {
	const today = new Date().toISOString().slice(0, 10);
	const git = (...args: string[]): Buffer => execFileSync("git", args, { cwd: dir });
	const write = (name: string, text: string): void => {
		fs.mkdirSync(path.dirname(path.join(dir, name)), { recursive: true });
		fs.writeFileSync(path.join(dir, name), text);
	};

	fs.mkdirSync(dir, { recursive: true });
	// Other tools have a file with this name too, so this also tests that the extension starts
	write("config.toml", "baseURL = \"https://example.com/\"\n");
	write("README.md", "Readme\n");
	write("content/about.md", "---\ntitle: About\ndate: 2020-01-01\n---\nAbout me\n");
	write("content/drafts/.gitkeep", "");

	for (let i = 1; i <= 3; i++) {
		const day = addDays(today, -7 * i);

		write(`content/posts/${day.slice(0, 4)}/${day.slice(5)}-post-${i}.md`, `---\ntitle: Post ${i}\ntags:\n  - Tag ${i}\ndate: ${day}T08:00:00Z\n---\n\nText ${i}\n`);
	}

	execFileSync("git", ["init", "--quiet", "--bare", "--initial-branch=main", remote]);
	git("init", "--quiet", "--initial-branch=main");
	git("config", "user.name", "Test");
	git("config", "user.email", "test@example.com");
	git("config", "commit.gpgsign", "false");
	git("remote", "add", "origin", remote);
	git("add", "-A");
	git("commit", "--quiet", "-m", "Start");
	git("push", "--quiet", "-u", "origin", "main");
}

/** Other extensions to load too, given as folders in WITH_EXTENSIONS. They have to be compiled already. */
const others = (process.env.WITH_EXTENSIONS ?? "").split(path.delimiter).filter(Boolean).map((dir) => path.resolve(dir));

async function main(): Promise<void> {
	sanitizeLaunchEnv();

	const extensionDevelopmentPath = path.resolve(__dirname, "../../");
	const extensionTestsPath = path.resolve(__dirname, "./suite/index");

	const testDir = path.resolve(extensionDevelopmentPath, ".vscode-test");
	// Outside the project, or Source Control would show the repository of the site
	const siteDir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "kana-cms-")));
	const workspaceDir = path.join(siteDir, "workspace");
	const userDataDir = path.join(testDir, "user-data");
	const settingsDir = path.join(userDataDir, "User");
	const fakeHugo = path.join(siteDir, "fake-hugo.js");

	process.on("exit", () => fs.rmSync(siteDir, { recursive: true, force: true, maxRetries: 3 }));
	createSite(workspaceDir, path.join(siteDir, "remote.git"));
	fs.writeFileSync(fakeHugo, `#!/usr/bin/env node\nrequire(${JSON.stringify(path.join(__dirname, "fakeHugo.js"))});\n`, { mode: 0o755 });

	fs.mkdirSync(settingsDir, { recursive: true });
	fs.writeFileSync(
		path.join(settingsDir, "settings.json"),
		JSON.stringify({
			// VS Code's built-in AI chat extension emits a url.parse() deprecation warning
			// in the extension host; it is not needed for these tests, so turn it off.
			"chat.disableAIFeatures": true,
			"kanaCms.hugoPath": fakeHugo,
			"zenMode.fullScreen": false,
		}, null, "\t"),
	);

	await runTests({
		extensionDevelopmentPath: [extensionDevelopmentPath, ...others],
		extensionTestsPath,
		launchArgs: [workspaceDir, `--user-data-dir=${userDataDir}`],
	});
}

main().catch((err: unknown) => {
	console.error("Failed to run tests:", err);
	process.exit(1);
});
