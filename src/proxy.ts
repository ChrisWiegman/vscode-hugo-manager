import * as http from "http";
import * as net from "net";

// Links to other pages open in the browser, as the preview is only about the page being edited
const SCRIPT = "<script>addEventListener(\"click\",function(e){var a=e.target.closest&&e.target.closest(\"a[href]\");if(!a||e.defaultPrevented)return;var u=new URL(a.href,location.href);if((a.getAttribute(\"href\")||\"\").charAt(0)===\"#\"||(u.hash&&u.origin===location.origin&&u.pathname===location.pathname))return;e.preventDefault();parent.postMessage({hugoManagerLink:u.href},\"*\")});</script>";

export interface Proxy {
	port: number;
	close(): void;
}

/** Finds a port nothing is using. */
export function freePort(): Promise<number> {
	return new Promise((resolve, reject) => {
		const server = net.createServer();

		server.once("error", reject);
		server.listen(0, "127.0.0.1", () => {
			const { port } = server.address() as net.AddressInfo;

			server.close(() => resolve(port));
		});
	});
}

/**
 * Passes requests on to the Hugo server. It lets a page show inside VS Code when the site sends headers
 * that forbid it, and notices clicks on links.
 */
export async function startProxy(target: () => number): Promise<Proxy> {
	const sockets = new Set<net.Socket>();
	const server = http.createServer((request, response) => {
		const headers = { ...request.headers };

		// The script can only be added to text that isn't compressed
		delete headers["accept-encoding"];

		const upstream = http.request({ host: "127.0.0.1", port: target(), method: request.method, path: request.url, headers }, (answer) => {
			const passed = { ...answer.headers };

			delete passed["x-frame-options"];
			delete passed["content-security-policy"];
			delete passed["cross-origin-opener-policy"];
			delete passed["cross-origin-embedder-policy"];
			delete passed["cross-origin-resource-policy"];

			if (!passed["content-type"]?.startsWith("text/html")) {
				response.writeHead(answer.statusCode ?? 502, passed);
				answer.pipe(response);

				return;
			}

			delete passed["content-length"];
			response.writeHead(answer.statusCode ?? 502, passed);
			answer.on("data", (chunk) => response.write(chunk));
			answer.on("end", () => response.end(SCRIPT));
		});

		upstream.on("error", () => {
			if (!response.headersSent) response.writeHead(502, { "content-type": "text/plain" });

			response.end("Hugo isn't ready yet.");
		});
		request.pipe(upstream);
	});

	// Live reload uses a web socket
	server.on("upgrade", (request, socket: net.Socket, head) => {
		const upstream = net.connect(target(), "127.0.0.1", () => {
			const headers = Object.entries(request.headers).flatMap(([name, value]) => [value ?? []].flat().map((item) => `${name}: ${item}`));

			upstream.write([`${request.method} ${request.url} HTTP/1.1`, ...headers, "", ""].join("\r\n"));
			upstream.write(head);
			upstream.pipe(socket).pipe(upstream);
		});

		upstream.on("error", () => socket.destroy());
		socket.on("error", () => upstream.destroy());
		socket.on("close", () => upstream.destroy());
	});
	server.on("connection", (socket) => {
		sockets.add(socket);
		socket.on("close", () => sockets.delete(socket));
	});

	await new Promise<void>((resolve, reject) => {
		server.once("error", reject);
		server.listen(0, "127.0.0.1", resolve);
	});

	return {
		port: (server.address() as net.AddressInfo).port,
		close: () => {
			server.close();

			for (const socket of sockets) socket.destroy();
		},
	};
}
