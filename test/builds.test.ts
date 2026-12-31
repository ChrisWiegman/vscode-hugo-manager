import * as assert from "assert";
import * as fs from "fs";
import { findBuilds, nextBuild, nextRun, startsBuild, waitsForBuild } from "../src/builds";
import { tempDir, write } from "./helpers";

const DEPLOY = `on:
  push:
    branches: [main]
    paths-ignore:
      - "content/drafts/**"
      - "README.md"
  schedule:
    - cron: "0 8 * * *"
      timezone: "America/Chicago"
jobs:
  a:
    steps:
      - name: Anything
        uses: ./.github/actions/setup
      - run: npx wrangler deploy
`;

describe("builds", () => {
	let root: string;

	beforeEach(() => {
		root = tempDir();
	});

	afterEach(() => fs.rmSync(root, { recursive: true, force: true }));

	it("finds the next run", () => {
		const next = (cron: string, after: string, zone = "UTC") => nextRun({ cron, zone }, new Date(after))?.toISOString().slice(0, 16);

		assert.strictEqual(next("0 14 * * *", "2027-01-04T14:00:00Z"), "2027-01-04T14:00");
		assert.strictEqual(next("0 14 * * *", "2027-01-04T14:01:00Z"), "2027-01-05T14:00");
		assert.strictEqual(next("*/15 * * * *", "2027-01-04T14:01:00Z"), "2027-01-04T14:15");
		assert.strictEqual(next("30 6 * * MON,fri", "2027-01-05T00:00:00Z"), "2027-01-08T06:30");
		assert.strictEqual(next("0 0 1 */2 *", "2027-01-05T00:00:00Z"), "2027-03-01T00:00");
		assert.strictEqual(next("nonsense", "2027-01-05T00:00:00Z"), undefined);
		assert.strictEqual(next("*/-1 * * * *", "2027-01-05T00:00:00Z"), "2027-01-05T00:00");
		assert.strictEqual(next("0 8 * * *", "2027-01-04T00:00:00Z", "America/Chicago"), "2027-01-04T14:00");
		assert.strictEqual(next("0 8 * * *", "2027-07-05T00:00:00Z", "America/Chicago"), "2027-07-05T13:00");
	});

	it("uses only workflows that put the site online, whatever their steps are called", () => {
		write(root, {
			".github/workflows/deploy.yml": DEPLOY,
			".github/actions/setup/action.yml": "runs:\n  using: composite\n  steps:\n    - run: hugo --gc\n",
			".github/workflows/tags.yml": "on:\n  schedule:\n    - cron: \"0 0 * * 6\"\njobs:\n  a:\n    steps:\n      - name: Before the hugo deploy\n        run: npx hugo-extract-tags\n",
			".github/workflows/off.yml": "# - cron: \"5 5 * * *\"\non: push\njobs:\n  a:\n    steps:\n      - run: hugo && ./deploy\n",
		});

		const builds = findBuilds(root);

		assert.deepStrictEqual(builds.flatMap((build) => build.schedules), [{ cron: "0 8 * * *", zone: "America/Chicago" }]);
		assert.strictEqual(nextBuild(builds, new Date("2027-01-04T14:00:00Z"))?.getUTCHours(), 14);
		assert.strictEqual(nextBuild([], new Date()), undefined);
	});

	it("knows which pushes start a build", () => {
		write(root, { ".github/workflows/deploy.yml": DEPLOY.replace("./.github/actions/setup", "x/hugo@v1") });

		const builds = findBuilds(root);

		assert.strictEqual(startsBuild(builds, "main", ["content/drafts/a.md"]), false);
		assert.strictEqual(startsBuild(builds, "main", ["content/drafts/a.md", "assets/a.png"]), true);
		assert.strictEqual(startsBuild(builds, "next", ["content/posts/a.md"]), false);
		assert.strictEqual(startsBuild([], "main", ["a"]), undefined);
	});

	it("copes with invalid time zones and bracketed paths in workflows", () => {
		write(root, {
			".github/workflows/deploy.yml": "on:\n  push:\n    branches: [main]\n    paths:\n      - \"content/[drafts/**\"\n  schedule:\n    - cron: \"0 8 * * *\"\n      timezone: \"Not/A_Zone\"\njobs:\n  a:\n    steps:\n      - run: hugo && ./deploy\n",
		});

		const builds = findBuilds(root);

		assert.deepStrictEqual(builds[0].schedules, [{ cron: "0 8 * * *", zone: "UTC" }]);
		assert.strictEqual(nextBuild(builds, new Date("2027-01-04T00:00:00Z"))?.toISOString().slice(0, 16), "2027-01-04T08:00");
		assert.strictEqual(startsBuild(builds, "main", ["content/[drafts/a.md"]), true);
		assert.strictEqual(startsBuild(builds, "main", ["content/posts/a.md"]), false);
	});

	it("knows that a build for tags doesn't start when a page is sent", () => {
		const startsWith = (push: string): boolean | undefined => {
			write(root, { ".github/workflows/deploy.yml": `on:\n  push:\n${push}jobs:\n  a:\n    steps:\n      - run: hugo && ./deploy\n` });

			return startsBuild(findBuilds(root), "main", ["content/posts/a.md"]);
		};

		assert.strictEqual(startsWith("    tags: [\"v*\"]\n"), false);
		assert.strictEqual(startsWith("    tags: [\"v*\"]\n    branches: [main]\n"), true);
	});

	it("knows when a page is due but can't be online yet", () => {
		const builds = [{ file: "deploy.yml", schedules: [{ cron: "0 14 * * *", zone: "UTC" }] }];
		const waits = (publish: string, sent: string, now: string, from = builds) => waitsForBuild(from, new Date(publish), new Date(sent), new Date(now));

		assert.deepStrictEqual(waits("2027-01-04T13:00:00Z", "2027-01-01T00:00:00Z", "2027-01-04T13:30:00Z"), { until: new Date("2027-01-04T14:00:00Z"), isLate: false });
		// GitHub can start it hours late, so a time that passed proves nothing
		assert.deepStrictEqual(waits("2027-01-04T13:00:00Z", "2027-01-01T00:00:00Z", "2027-01-04T23:30:00Z"), { until: new Date("2027-01-04T14:00:00Z"), isLate: true });
		assert.strictEqual(waits("2027-01-04T13:00:00Z", "2027-01-01T00:00:00Z", "2027-01-05T02:30:00Z"), undefined);
		assert.strictEqual(waits("2027-01-04T13:00:00Z", "2027-01-04T13:10:00Z", "2027-01-04T13:30:00Z"), undefined);
		assert.deepStrictEqual(waits("2027-01-04T13:00:00Z", "2027-01-01T00:00:00Z", "2027-02-04T13:30:00Z", []), { until: undefined, isLate: false });
		assert.strictEqual(waitsForBuild(builds, new Date(0), undefined, new Date()), undefined);
	});
});
