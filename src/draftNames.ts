import * as vscode from "vscode";
import { DetailsView } from "./detailsView";
import { Publisher } from "./publisher";
import { SiteManager } from "./siteStore";
import { errorText } from "./ui";

/** Auto save can catch a title that is only half typed. */
const AUTO_SAVE_WAIT_MS = 2000;

/** Names drafts in a drafts folder after their title when they are saved, so tabs say what they are. */
export class DraftNames implements vscode.Disposable {
	private readonly timers = new Map<string, NodeJS.Timeout>();
	private readonly automatic = new Set<string>();
	private readonly disposables: vscode.Disposable[];

	constructor(
		private readonly sites: SiteManager,
		private readonly publisher: Publisher,
		private readonly details: DetailsView,
		private readonly log: vscode.LogOutputChannel,
	) {
		this.disposables = [
			vscode.workspace.onWillSaveTextDocument(({ document, reason }) => {
				if (reason === vscode.TextDocumentSaveReason.AfterDelay) {
					this.automatic.add(document.uri.fsPath);
				} else {
					this.automatic.delete(document.uri.fsPath);
				}
			}),
			vscode.workspace.onDidSaveTextDocument((document) => this.saved(document)),
		];
	}

	dispose(): void {
		for (const timer of this.timers.values()) clearTimeout(timer);

		vscode.Disposable.from(...this.disposables).dispose();
	}

	private saved(document: vscode.TextDocument): void {
		const store = this.sites.contentStore(document.uri);
		const file = document.uri.fsPath;

		if (!store) return;

		this.publisher.noteTitle(store, file);
		clearTimeout(this.timers.get(file));
		this.timers.set(file, setTimeout(() => {
			this.timers.delete(file);
			// Edits from the panel wait for this, so none is made to a file that is moving
			this.details.queue(() => this.publisher.nameDraft(store, file)).catch((err: unknown) => this.log.error(`The draft keeps its name. ${errorText(err)}`));
		}, this.automatic.delete(file) ? AUTO_SAVE_WAIT_MS : 0));
	}
}
