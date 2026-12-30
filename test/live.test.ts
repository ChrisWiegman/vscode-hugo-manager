import * as assert from "assert";
import { checkLive, LiveQuestion, missingText } from "../src/live";

const BODY = "First “quoted” paragraph with [a link](/x/).\n\n## Heading\n\n{{< figure src=\"/x.jpg\" >}}\n\nCafé & bar, 1/2 price\n\n```go\nif a < b {}\n```";
const HTML = `<head><title>x</title></head><h1>My Title</h1><p>First &ldquo;quoted&rdquo; paragraph with <a href="/x/">a link</a>.</p><h2>Heading</h2><p>Café &amp; bar, 1/2 price</p>
	<pre><code><span>if</span> a &lt; b {}</code></pre>`;

describe("missingText", () => {
	it("compares what people read", () => {
		assert.strictEqual(missingText(HTML, "My Title", BODY), undefined);
		assert.strictEqual(missingText(HTML, "My Title", BODY.replace("bar", "restaurant")), "Café & restaurant, 1/2 price");
		assert.strictEqual(missingText("<p>My Title</p><p>A <a>b</a> c <a>d</a></p>", "My Title", "A [b](https://x.com/a_(b) \"T (t)\") c [d](/e/)"), undefined);
		assert.strictEqual(missingText(HTML, "Another Title", BODY), "Another Title");
	});
});

describe("checkLive", () => {
	const run = { id: 7, status: "completed", conclusion: "success", html_url: "https://github.com/a/b/actions/runs/7", head_sha: "new", created_at: "2026-12-30T14:00:05Z" };
	const question: LiveQuestion = {
		permalink: "https://example.com/a/",
		title: "My Title",
		body: BODY,
		github: { repo: "a/b", branch: "main", workflows: ["deploy.yml"], includes: (revision) => Promise.resolve(revision === "new") },
	};
	const check = async (site: { status?: number; html?: string }, runs?: object[], jobs: object[] = [], extra: Partial<LiveQuestion> = {}, warnings?: object[]): Promise<string[]> => {
		const rows = await checkLive({ ...question, ...extra }, (url) => {
			const answer = (status: number, body: unknown) => Promise.resolve({ ok: status < 400, status, text: () => Promise.resolve(String(body)), json: () => Promise.resolve(body) });

			if (url.startsWith("https://example.com")) return site.status === 0 ? Promise.reject(new Error("offline")) : answer(site.status ?? 200, site.html ?? HTML);

			if (url.includes("/check-runs/")) return warnings ? answer(200, warnings) : answer(403, {});

			return runs ? answer(200, url.includes("/jobs") ? { jobs } : { workflow_runs: runs }) : answer(404, {});
		});

		return rows.map((row) => `${row.label} ${row.state}: ${row.text}`);
	};

	it("keeps a waiting, running, failed and finished build apart from the page", async () => {
		assert.deepStrictEqual(await check({ status: 404 }, [{ ...run, status: "queued", conclusion: null }]), ["Page busy: Not on the site yet", "Build busy: Waiting to start"]);
		assert.deepStrictEqual(await check({ html: HTML.replace("bar", "old") }, [{ ...run, status: "in_progress", conclusion: null }]), ["Page busy: Live, but without “Café & bar, 1/2 price”", "Build busy: Running"]);
		assert.deepStrictEqual(await check({ status: 404 }, [{ ...run, conclusion: "failure" }], [{ name: "deploy", conclusion: "failure" }, { name: "ping", conclusion: "skipped" }]), ["Page busy: Not on the site yet", "Build failed: Failed: deploy"]);
		assert.deepStrictEqual(await check({}, [run]), ["Page ok: Live, with the text you sent", "Build ok: Finished"]);
	});

	it("still says a page is live when something after the deployment failed", async () => {
		assert.deepStrictEqual(await check({}, [{ ...run, conclusion: "failure" }], [{ name: "deploy", conclusion: "success" }, { name: "ping / ping", conclusion: "failure" }]), ["Page ok: Live, with the text you sent", "Build failed: Failed: ping / ping"]);
	});

	it("names each service the workflow warns about, apart from a finished build", async () => {
		const jobs = [{ id: 1, name: "deploy", conclusion: "success" }];
		const warning = { annotation_level: "warning", title: "Standard.site", message: "The records weren't updated." };

		assert.deepStrictEqual(await check({}, [run], jobs, {}, [
			warning,
			{ ...warning, title: "IndexNow", message: "HTTP 503" },
			{ ...warning, title: "", message: "Node.js 20 is deprecated" },
			{ ...warning, annotation_level: "notice", title: "Tip" },
		]), ["Page ok: Live, with the text you sent", "Build ok: Finished", "Standard.site failed: The records weren't updated.", "IndexNow failed: HTTP 503"]);
	});

	it("doesn't count builds without the page", async () => {
		assert.deepStrictEqual((await check({ status: 404 }, [{ ...run, head_sha: "old" }]))[1], "Build busy: Not started yet");
		assert.deepStrictEqual((await check({ status: 404 }, [run], [], { publishDate: new Date("2026-12-30T15:00:00Z") }))[1], "Build busy: Not started yet");
	});

	it("says what it doesn't know", async () => {
		assert.deepStrictEqual(await check({ status: 0 }), ["Page unknown: Unknown, as the site can't be reached", "Build unknown: Unknown, as GitHub didn't answer or needs you to sign in"]);
		assert.deepStrictEqual(await check({ status: 503 }, undefined, [], { github: undefined }), ["Page unknown: Unknown, as the site answered with 503"]);
	});
});
