import * as fs from "fs";
import * as path from "path";
import * as vscode from "vscode";
import { dayIn, formatLike, timeIn } from "./dates";
import { DateText, getField, readFrontMatter, setField } from "./frontMatter";
import { newPath, slugify } from "./publish";
import { isBundleFile, isInside, runHugo } from "./site";
import { hugoPath, SiteStore } from "./siteStore";
import { ContentType, hasDrafts, usesDate } from "./types";
import { errorText } from "./ui";

/** Creates a post without asking anything when the site has a place for drafts. */
export async function newPost(store: SiteStore): Promise<string | undefined> {
	await store.ready();

	const type = store.mainType;

	if (!type) {
		void vscode.window.showErrorMessage(store.error?.message ?? "This site couldn't be read.");

		return undefined;
	}

	return create(store, type);
}

/** Asks for the type of content first. */
export async function newOther(store: SiteStore): Promise<string | undefined> {
	await store.ready();

	const types = [...store.types].sort((a, b) => Number(b.isMain) - Number(a.isMain) || Number(b.section === "") - Number(a.section === "") || a.label.localeCompare(b.label));
	const picked = await vscode.window.showQuickPick(
		types.map((type) => ({ label: type.singular, description: type.section ? type.folder : undefined, type })),
		{ placeHolder: "What do you want to create?" },
	);

	return picked && create(store, picked.type);
}

function timestamp(now: Date, zone: string): string {
	return `${dayIn(now, zone)}-${timeIn(now, zone)}${String(now.getUTCSeconds()).padStart(2, "0")}`.replace(/(\d{4})-(\d{2})-(\d{2})-(\d{2}):/, "$1$2$3-$4");
}

async function create(store: SiteStore, type: ContentType): Promise<string | undefined> {
	const { bundle, extension } = type.pattern;
	let source: string;
	let title: string | undefined;

	if (type.draftMode.kind === "folder") {
		// The real name comes from the title when it's published
		const { folder } = type.draftMode;
		const now = new Date();
		const taken = (name: string): boolean => fs.existsSync(path.join(store.root, folder, name)) || fs.existsSync(path.join(store.root, folder, name + extension));

		// Another draft can have been started in the same second
		while (taken(timestamp(now, store.zone))) now.setSeconds(now.getSeconds() + 1);

		source = `${folder}/${timestamp(now, store.zone)}${bundle ? `/index${extension}` : extension}`;
	} else {
		title = (await vscode.window.showInputBox({ title: `New ${type.singular}`, prompt: "Title", ignoreFocusOut: true }))?.trim();

		if (!title) return undefined;

		let folder = "";

		if (type.pattern.template.startsWith(":folder") && type.pattern.folders.length > 0) {
			const picked = await vscode.window.showQuickPick([...type.pattern.folders, "Not in a folder"], { title: `New ${type.singular}`, placeHolder: "Which folder does it belong in?", ignoreFocusOut: true });

			if (picked === undefined) return undefined;

			folder = type.pattern.folders.includes(picked) ? picked : "";
		}

		const suggested = newPath(type, slugify(title), dayIn(new Date(), store.zone), folder);
		const typed = await vscode.window.showInputBox({
			title: `New ${type.singular}`,
			prompt: usesDate(type.pattern.template) ? "File. The date in it follows the day you publish" : "File",
			value: suggested,
			valueSelection: [suggested.length, suggested.length],
			ignoreFocusOut: true,
			validateInput: (value) => problemWith(store, value.trim()),
		});

		if (!typed) return undefined;

		source = typed.trim().replaceAll("\\", "/");
	}

	const file = path.join(store.root, source);

	// It can have appeared after the path was typed
	if (fs.existsSync(file)) throw new Error(`There is already a file at ${source}.`);

	try {
		await runArchetype(store, type, source);
	} catch (err) {
		const choice = await vscode.window.showWarningMessage(`Hugo couldn't create the page from its archetype. ${errorText(err)}`, "Create a Basic Page");

		if (!choice) return undefined;

		await fs.promises.mkdir(path.dirname(file), { recursive: true });
		await fs.promises.writeFile(file, basicPage(type), { flag: "wx" }).catch((failure: NodeJS.ErrnoException) => {
			throw failure.code === "EEXIST" ? new Error(`There is already a file at ${source}.`) : failure;
		});
	}

	await finish(store, type, file, title);
	await store.refresh();

	return file;
}

function problemWith(store: SiteStore, source: string): string | undefined {
	const normalized = source.replaceAll("\\", "/");
	const file = path.join(store.root, normalized);

	if (!isInside(path.join(store.root, store.config!.contentDir), file) || !/\.\w+$/.test(normalized)) return `Use a file inside ${store.config!.contentDir}/`;

	return fs.existsSync(file) ? "This file already exists" : undefined;
}

/** Lets Hugo pick and fill in the archetype. */
async function runArchetype(store: SiteStore, type: ContentType, source: string): Promise<void> {
	const inContent = source.slice(store.config!.contentDir.length + 1);
	// Hugo chooses by the first folder, which only fits a drafts folder that has an archetype of its own
	const inTopDrafts = inContent.startsWith("drafts/");
	const has = (name: string): boolean => store.config!.archetypeDirs.some((dir) => fs.existsSync(path.join(dir, `${name}.md`)) || fs.existsSync(path.join(dir, name)));
	const kind = inTopDrafts ? has("drafts") ? "drafts" : type.section : type.section;
	const isFolder = kind !== "" && store.config!.archetypeDirs.some((dir) => fs.existsSync(path.join(dir, kind, "index.md")));
	// Without the folder in front, Hugo uses the first one, such as that of another language
	const written = store.config!.mounts.filter((mount) => mount.target === "content").length > 1 ? source : inContent;
	const target = isFolder && isBundleFile(written) ? path.posix.dirname(written) : written;

	await runHugo(hugoPath(), ["new", "content", ...kind ? ["--kind", kind] : [], target], store.root);

	if (!fs.existsSync(path.join(store.root, source))) throw new Error(`Hugo didn't create ${source}.`);
}

function basicPage(type: ContentType): string {
	const usual = type.fields.filter((field) => field.usual && field.path.length === 1 && !["date", "readonly", "boolean", "number"].includes(field.kind));
	const names = usual.map((field) => `${field.path[0]}:${field.multiple || field.kind === "taxonomy" || field.kind === "list" ? "\n  -" : " \"\""}`);

	return ["---", ...names.some((name) => /^title:/i.test(name)) ? [] : ["title: \"\""], ...names, "draft: true", "---", "", ""].join("\n");
}

/** Makes sure the page is a draft, where there are any, with the right title, as archetypes often leave that out or guess it from the file. */
async function finish(store: SiteStore, type: ContentType, file: string, title: string | undefined): Promise<void> {
	const text = await fs.promises.readFile(file, "utf8");
	const matter = readFrontMatter(text);

	if (matter?.error || matter?.format === "json") return;

	const data = matter?.data ?? {};
	let result = text;

	if (!hasDrafts(type)) {
		// Hugo's own archetype adds it to everything
		result = setField(result, ["draft"], undefined);
	} else if (getField(data, ["draft"]) !== true) result = setField(result, ["draft"], true);

	if (title !== undefined) {
		if (getField(data, ["title"]) !== title) result = setField(result, ["title"], title);

		if (usesDate(type.pattern.template) && getField(data, [type.dateField]) === undefined) {
			result = setField(result, [type.dateField], new DateText(formatLike(type.dateExample, new Date(), store.config!.timeZone, store.zone)));
		}
	} else if (/^\d{8} \d{6}$/.test(String(getField(data, ["title"]) ?? "").replace("-", " "))) {
		// A title made from the timestamp isn't a title
		result = setField(result, ["title"], "");
	}

	// Leave room to write
	const end = readFrontMatter(result);

	if (end && result.slice(end.bodyStart).trim() === "") result = `${result.trimEnd()}\n\n`;

	if (result !== text) await fs.promises.writeFile(file, result);
}
