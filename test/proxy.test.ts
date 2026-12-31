import * as assert from "assert";
import * as http from "http";
import { AddressInfo } from "net";
import { Proxy, startProxy } from "../src/proxy";

describe("startProxy", () => {
	let server: http.Server;
	let proxy: Proxy;
	let port: number;

	beforeEach(async () => {
		server = http.createServer((request, response) => {
			response.setHeader("x-frame-options", "DENY");
			response.setHeader("content-security-policy", "frame-ancestors 'none'");
			response.setHeader("content-type", request.url === "/a.css" ? "text/css" : "text/html; charset=utf-8");
			response.statusCode = request.url === "/missing" ? 404 : 200;
			response.end(request.url === "/a.css" ? "a{}" : "<p>Café</p>");
		});
		server.on("upgrade", (request, socket) => {
			socket.end(`HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n\r\n${request.url}`);
		});
		await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
		({ port } = server.address() as AddressInfo);
		proxy = await startProxy(() => port, "ours()");
	});

	afterEach(() => {
		proxy.close();
		server.close();
	});

	it("lets any page be shown in VS Code and adds our script", async () => {
		const answer = await fetch(`http://127.0.0.1:${proxy.port}/`);
		const text = await answer.text();

		assert.strictEqual(answer.headers.get("x-frame-options"), null);
		assert.strictEqual(answer.headers.get("content-security-policy"), null);
		assert.ok(text.startsWith("<p>Café</p><script>ours()</script>"));
	});

	it("leaves other files and errors as they are", async () => {
		assert.strictEqual(await (await fetch(`http://127.0.0.1:${proxy.port}/a.css`)).text(), "a{}");
		assert.strictEqual((await fetch(`http://127.0.0.1:${proxy.port}/missing`)).status, 404);
		assert.strictEqual(await (await fetch(`http://127.0.0.1:${proxy.port}/`, { method: "HEAD" })).text(), "");
	});

	it("passes live reload on", async () => {
		const body = await new Promise<string>((resolve, reject) => {
			const request = http.get({ host: "127.0.0.1", port: proxy.port, path: "/livereload", headers: { connection: "Upgrade", upgrade: "websocket" } });

			request.on("error", reject);
			request.on("upgrade", (_, socket, head) => {
				let text = head.toString();

				socket.on("data", (chunk) => (text += chunk));
				socket.on("end", () => resolve(text));
				socket.resume();
			});
		});

		assert.strictEqual(body, "/livereload");
	});

	it("answers while Hugo isn't there", async () => {
		await new Promise((resolve) => server.close(resolve));
		assert.strictEqual((await fetch(`http://127.0.0.1:${proxy.port}/`)).status, 502);
	});
});
