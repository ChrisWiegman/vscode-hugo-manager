import * as fs from "fs";
import * as vscode from "vscode";
import { checkOutsideLinks, LycheeError, OutsideLink } from "./outsideLinks";
import { SiteStore } from "./siteStore";
import { movedTo } from "./ui";

const INSTALL_URL = "https://lychee.cli.rs/guides/getting-started/";

interface Problem extends OutsideLink {
	/** The link as it's written, or the whole line when it was written in another way. */
	text: string;
	column: number;
}

/** Checks links to other sites when asked, and lists the broken ones in the Problems view. */
export class LinkCheck implements vscode.Disposable {
	private readonly list = vscode.languages.createDiagnosticCollection("hugoManager.links");
	private problems: Problem[] = [];
	private readonly disposables: vscode.Disposable[] = [
		this.list,
		vscode.workspace.onDidChangeTextDocument(({ document, contentChanges }) => {
			if (contentChanges.length > 0) this.follow(document);
		}),
		vscode.workspace.onDidRenameFiles((event) => {
			if (this.problems.length === 0) return;

			this.problems = this.problems.map((problem) => ({ ...problem, file: movedTo(problem.file, event) }));
			this.show();
		}),
	];
	private running = false;

	dispose(): void {
		vscode.Disposable.from(...this.disposables).dispose();
	}

	async check(store: SiteStore): Promise<void> {
		await store.ready();

		const { config, root } = store;

		if (!config || this.running) return;

		this.running = true;

		try {
			const links = await vscode.window.withProgress(
				{ location: vscode.ProgressLocation.Notification, title: "Checking links to other sites. This can take a few minutes…", cancellable: true },
				async (_, token) => {
					const abort = new AbortController();

					token.onCancellationRequested(() => abort.abort());

					return checkOutsideLinks(root, config.contentDir, config.baseUrl, abort.signal);
				},
			);

			if (!links) return;

			this.problems = await Promise.all(links.map(withText));
			this.show();

			if (links.length > 0) {
				await vscode.commands.executeCommand("workbench.actions.view.problems");
			} else {
				void vscode.window.showInformationMessage("Every link to another site works.");
			}
		} catch (err) {
			if (!(err instanceof LycheeError) || !err.missing) throw err;

			// Not awaited, as a message can stay open for as long as someone likes
			void vscode.window.showInformationMessage("Lychee checks these links, and it isn't installed yet.", "How to Install It").then((choice) =>
				choice && vscode.env.openExternal(vscode.Uri.parse(INSTALL_URL)));
		} finally {
			this.running = false;
		}
	}

	private show(): void {
		const files = new Map<string, vscode.Diagnostic[]>();

		for (const problem of this.problems) files.set(problem.file, [...files.get(problem.file) ?? [], diagnostic(problem)]);

		this.list.clear();
		this.list.set([...files].map(([file, found]) => [vscode.Uri.file(file), found]));
	}

	/** Moves problems along with their link while someone types, and drops them once the link is gone. */
	private follow(document: vscode.TextDocument): void {
		const file = document.uri.fsPath;

		if (!this.problems.some((problem) => problem.file === file)) return;

		const lines = document.getText().split(/\r?\n/);

		this.problems = this.problems.flatMap((problem) => {
			if (problem.file !== file) return [problem];

			const found = lines.flatMap((text, line) => text.includes(problem.text) ? [{ line, column: text.indexOf(problem.text) }] : []);
			const [closest] = found.sort((a, b) => Math.abs(a.line - problem.line) - Math.abs(b.line - problem.line));

			return closest ? [{ ...problem, ...closest }] : [];
		});
		this.show();
	}
}

/** Lychee tidies addresses, such as by adding a slash at the end, so the text can differ a little. */
async function withText(link: OutsideLink): Promise<Problem> {
	const line = (await fs.promises.readFile(link.file, "utf8")).split(/\r?\n/)[link.line] ?? "";
	const text = [link.url, link.url.replace(/\/$/, "")].find((url) => line.includes(url)) ?? line;

	return { ...link, text, column: line.indexOf(text) };
}

function diagnostic({ line, column, text, url, reason }: Problem): vscode.Diagnostic {
	const item = new vscode.Diagnostic(new vscode.Range(line, column, line, column + text.length), `This link may be broken: ${reason}`, vscode.DiagnosticSeverity.Warning);

	item.source = "Hugo Manager";
	item.code = url;

	return item;
}
