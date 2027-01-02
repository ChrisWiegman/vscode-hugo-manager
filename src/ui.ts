import * as crypto from "crypto";
import * as path from "path";
import * as vscode from "vscode";
import { smallestChange } from "./frontMatter";
import { Status } from "./site";
import { Backup } from "./siteStore";
import { Applied } from "./transaction";

const ICONS: Record<Status, [string, string]> = {
	published: ["check", "charts.green"],
	draft: ["edit", "charts.yellow"],
	scheduled: ["clock", "charts.blue"],
	expired: ["circle-slash", "disabledForeground"],
};

export function statusIcon(status: Status): vscode.ThemeIcon {
	const [icon, color] = ICONS[status];

	return new vscode.ThemeIcon(icon, new vscode.ThemeColor(color));
}

/** Says where the latest version of a page is, or nothing for a page that isn't a draft and was sent. */
export function backupText(backup: Backup | undefined, isDraft: boolean): string | undefined {
	switch (backup) {
		case "local": return isDraft ? "Only on this computer" : "Not sent yet";
		case "changed": return isDraft ? "Changed since it was saved online" : "Changes not sent yet";
		case "saved": return isDraft ? "Saved online" : undefined;
		default: return undefined;
	}
}

export function statusLabel(status: Status): string {
	return status[0].toUpperCase() + status.slice(1);
}

const MAX_ATTEMPTS = 5;
const RETRY_MS = 50;

/**
 * Changes a document with the smallest edit, so undo works and the cursor stays where it is. VS Code refuses
 * an edit when someone typed in the meantime, so it's worked out again from the text there is then. Returns
 * the text before and after, or undefined when there was nothing to change.
 */
export async function applyText(document: vscode.TextDocument, change: (text: string) => string): Promise<Applied | undefined> {
	for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
		const before = document.getText();
		const after = change(before);
		const smallest = smallestChange(before, after);

		if (!smallest) return undefined;

		const edit = new vscode.WorkspaceEdit();

		edit.replace(document.uri, new vscode.Range(document.positionAt(smallest.start), document.positionAt(smallest.end)), smallest.text);

		if (await vscode.workspace.applyEdit(edit)) return { before, after };

		await new Promise((resolve) => setTimeout(resolve, RETRY_MS));
	}

	throw new Error("VS Code didn't accept the change. Try it again.");
}

export function errorText(err: unknown): string {
	return err instanceof Error ? err.message : String(err);
}

/** Where a file is after files or the folders around it were moved. */
export function movedTo(file: string, { files }: Pick<vscode.FileRenameEvent, "files">): string {
	const move = files.find(({ oldUri }) => file === oldUri.fsPath || file.startsWith(oldUri.fsPath + path.sep));

	return move ? move.newUri.fsPath + file.slice(move.oldUri.fsPath.length) : file;
}

/** The page of a webview, which can only run the extension's own script. */
export function webviewHtml(webview: vscode.Webview, extensionUri: vscode.Uri, name: string, frames = "'none'"): string {
	const uri = (file: string): string => webview.asWebviewUri(vscode.Uri.joinPath(extensionUri, "dist", "webview", file)).toString();
	const nonce = crypto.randomBytes(16).toString("base64url");
	const policy = [
		"default-src 'none'",
		`img-src ${webview.cspSource}${frames === "'none'" ? "" : ` ${frames}`}`,
		`style-src ${webview.cspSource}`,
		`script-src 'nonce-${nonce}'`,
		`frame-src ${frames}`,
	].join("; ");

	return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8">
<meta http-equiv="Content-Security-Policy" content="${policy}">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<link rel="stylesheet" href="${uri(`${name}.css`)}">
</head>
<body>
<div id="app"></div>
<script nonce="${nonce}" src="${uri(`${name}.js`)}"></script>
</body>
</html>`;
}
