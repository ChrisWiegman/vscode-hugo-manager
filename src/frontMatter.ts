import { isDeepStrictEqual } from "util";
import { parse as parseToml, TomlDate } from "smol-toml";
import { isAlias, isMap, isScalar, isSeq, LineCounter, Pair, parseDocument, Scalar, YAMLMap, YAMLSeq } from "yaml";

export type Format = "yaml" | "toml" | "json";
export type Data = Record<string, unknown>;

/** A date, which is written without quotes unless the field already has them. */
export class DateText {
	constructor(readonly text: string) {}
}

export type FieldValue = string | number | boolean | string[] | DateText;

export interface FrontMatter {
	format: Format;
	/** Offsets of the text between the delimiters. For JSON this includes the braces. */
	start: number;
	end: number;
	/** Offset of the first character after the front matter, including blank lines. */
	bodyStart: number;
	/** Line of the closing delimiter. */
	endLine: number;
	data: Data;
	/** Set when the front matter can't be read. It must not be edited then. */
	error?: { message: string; line: number };
}

export class EditError extends Error {}

const DELIMITERS: Record<string, Format> = { "---": "yaml", "+++": "toml" };

function lineOf(text: string, offset: number): number {
	let line = 0;

	for (let i = text.indexOf("\n"); i !== -1 && i < offset; i = text.indexOf("\n", i + 1)) line++;

	return line;
}

/** Finds and reads the front matter, or returns undefined when the text has none. */
export function readFrontMatter(text: string): FrontMatter | undefined {
	// Hugo allows blank lines and spaces above it
	const open = /^\s*(---|\+\+\+)[ \t]*\r?\n/.exec(text);

	if (!open) return /^\s*\{(?!\{)/.test(text) ? readJson(text) : undefined;

	const format = DELIMITERS[open[1]];
	const start = open[0].length;
	const close = new RegExp(`^${open[1].replaceAll("+", "\\+")}[ \\t]*(?:\\r?\\n|$)`, "m");
	const match = close.exec(text.slice(start));

	if (!match) {
		return { format, start, end: start, bodyStart: start, endLine: 0, data: {}, error: { message: `The front matter has no closing ${open[1]}.`, line: 0 } };
	}

	const end = start + match.index;
	const result: FrontMatter = { format, start, end, bodyStart: end + match[0].length, endLine: lineOf(text, end), data: {} };

	try {
		result.data = parseData(text.slice(start, end), format);
	} catch (err) {
		result.error = describeError(err, lineOf(text, start));
	}

	return result;
}

function readJson(text: string): FrontMatter {
	const open = text.indexOf("{");
	let depth = 0;
	let inString = false;
	let close = -1;

	for (let i = open; i < text.length; i++) {
		const char = text[i];

		if (inString) {
			if (char === "\\") {
				i++;
			} else if (char === "\"") {
				inString = false;
			}
		} else if (char === "\"") {
			inString = true;
		} else if (char === "{") {
			depth++;
		} else if (char === "}" && --depth === 0) {
			close = i;
			break;
		}
	}

	const end = close !== -1 ? close + 1 : text.length;
	const tail = close !== -1 ? /^[ \t]*(?:\r?\n|$)/.exec(text.slice(end))?.[0].length ?? 0 : 0;
	const result: FrontMatter = {
		format: "json",
		start: open,
		end,
		bodyStart: end + tail,
		endLine: lineOf(text, close !== -1 ? close : end),
		data: {},
	};

	try {
		result.data = JSON.parse(text.slice(open, end)) as Data;
	} catch (err) {
		result.error = { message: err instanceof Error ? err.message : String(err), line: 0 };
	}

	return result;
}

class ParseError extends Error {
	constructor(message: string, readonly line: number) {
		super(message);
	}
}

function describeError(err: unknown, firstLine: number): { message: string; line: number } {
	const message = (err instanceof Error ? err.message : String(err)).split("\n")[0].replace(/ at line \d+, column \d+:?$/, "");
	const line = (err as { line?: unknown }).line;

	// Both parsers count from 1 and don't see the opening delimiter or what is above it
	return { message, line: typeof line === "number" ? firstLine + line - 1 : 0 };
}

function parseYaml(source: string): YAMLMap | undefined {
	const lineCounter = new LineCounter();
	const doc = parseDocument(source, { lineCounter, stringKeys: false });

	if (doc.errors.length > 0) {
		throw new ParseError(doc.errors[0].message, lineCounter.linePos(doc.errors[0].pos[0]).line);
	}

	if (doc.contents === null || (isScalar(doc.contents) && doc.contents.value === null)) return undefined;

	if (!isMap(doc.contents)) throw new ParseError("The front matter isn't a list of fields.", 1);

	return doc.contents as YAMLMap;
}

function plain(value: unknown): unknown {
	if (value instanceof TomlDate) return value.toISOString().replace(/\.000(?=Z|[-+]|$)/, "");

	if (Array.isArray(value)) return value.map(plain);

	if (value && typeof value === "object") {
		return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, plain(item)]));
	}

	return value;
}

function parseData(source: string, format: Format): Data {
	if (format === "toml") return plain(parseToml(source)) as Data;

	if (!parseYaml(source)) return {};

	return (parseDocument(source).toJS() ?? {}) as Data;
}

/** Reads a field, such as ["cover", "image"]. Hugo ignores the case of top-level names, and so does this. */
export function getField(data: Data, path: string[]): unknown {
	let value: unknown = data;

	for (const name of path) {
		if (!value || typeof value !== "object" || Array.isArray(value)) return undefined;

		const key = findKey(value as Data, name);

		value = key === undefined ? undefined : (value as Data)[key];
	}

	return value;
}

function findKey(data: Data, name: string): string | undefined {
	if (Object.hasOwn(data, name)) return name;

	return Object.keys(data).find((key) => key.toLowerCase() === name.toLowerCase());
}

/** The items of a list field, without the empty placeholders archetypes leave behind. */
export function toList(value: unknown): string[] {
	const items = Array.isArray(value) ? value : [value];

	return items
		.filter((item) => item !== null && item !== undefined && typeof item !== "object")
		.map(String)
		.filter((item) => item.trim() !== "");
}

/**
 * Changes 1 field and returns the new text. A value of undefined removes the field. The result is read
 * back before it is returned, so this either changes exactly the field asked for or throws.
 */
export function setField(text: string, path: string[], value: FieldValue | undefined): string {
	const before = readFrontMatter(text);
	const eol = text.includes("\r\n") ? "\r\n" : "\n";

	if (!before) {
		if (value === undefined) return text;

		return setField(`---${eol}---${eol}${text ? eol : ""}${text}`, path, value);
	}

	if (before.error) throw new EditError(before.error.message);

	if (before.format === "json") throw new EditError("JSON front matter can't be edited here.");

	const target = resolvePath(before.data, path);

	if (value === undefined && getField(before.data, target) === undefined) return text;

	const source = text.slice(before.start, before.end);
	const updated = before.format === "yaml" ? editYaml(source, target, value, eol) : editToml(source, target, value, eol);
	const result = text.slice(0, before.start) + updated + text.slice(before.end);

	verify(before.data, readFrontMatter(result), target, value);

	return result;
}

/** Uses the names as they are written in the file. */
function resolvePath(data: Data, path: string[]): string[] {
	const first = findKey(data, path[0]) ?? path[0];

	if (path.length === 1) return [first];

	const parent = data[first];
	const second = parent && typeof parent === "object" ? findKey(parent as Data, path[1]) ?? path[1] : path[1];

	return [first, second, ...path.slice(2)];
}

function verify(before: Data, after: FrontMatter | undefined, path: string[], value: FieldValue | undefined): void {
	const expected = structuredClone(before);
	let parent = expected;

	for (const name of path.slice(0, -1)) {
		if (!parent[name] || typeof parent[name] !== "object") parent[name] = {};

		parent = parent[name] as Data;
	}

	const last = path[path.length - 1];
	const actual = after && getField(after.data, path);

	if (value === undefined) {
		delete parent[last];
	} else {
		parent[last] = actual;
	}

	const matches = value === undefined || (value instanceof DateText
		? typeof actual === "string" && sameDate(actual, value.text)
		: Array.isArray(value)
			// A tag such as 2026 is a number in the file, and stays one
			? Array.isArray(actual) && isDeepStrictEqual(actual.map((item) => typeof item === "number" || typeof item === "boolean" ? String(item) : item as unknown), value)
			: isDeepStrictEqual(typeof actual === "string" && typeof value === "string" ? actual.trimEnd() : actual, typeof value === "string" ? value.trimEnd() : value));

	if (!after || after.error || !matches || !isDeepStrictEqual(after.data, expected)) {
		throw new EditError(`"${path.join(".")}" can't be changed safely here. Edit it in the file instead.`);
	}
}

function sameDate(a: string, b: string): boolean {
	return a === b || new Date(a).getTime() === new Date(b).getTime();
}

// --- Shared between formats ---

interface Span {
	start: number;
	end: number;
}

function splice(source: string, start: number, end: number, text: string): string {
	return source.slice(0, start) + text + source.slice(end);
}

function lineStart(source: string, offset: number): number {
	return source.lastIndexOf("\n", offset - 1) + 1;
}

/** Offset just after the line break that ends the line holding the offset. */
function nextLine(source: string, offset: number): number {
	const end = source.indexOf("\n", offset);

	return end === -1 ? source.length : end + 1;
}

/** Offset of the end of the line's text, before its line break. */
function textEnd(source: string, offset: number): number {
	const next = source.indexOf("\n", offset);

	if (next === -1) return source.length;

	return source[next - 1] === "\r" ? next - 1 : next;
}

function endWithEol(source: string, eol: string): string {
	return source === "" || source.endsWith("\n") ? source : source + eol;
}

/**
 * Matches the old items to the new ones when the change is only removing and adding at the end.
 * Returns which old items stay and what is added, or undefined for any other change.
 */
function matchItems(old: (string | undefined)[], items: string[]): { keep: boolean[]; added: string[] } | undefined {
	const keep = old.map(() => false);
	let next = 0;

	for (const [i, item] of old.entries()) {
		if (item !== undefined && item === items[next]) {
			keep[i] = true;
			next++;
		}
	}

	const added = items.slice(next);

	// An old item among the added ones means the order changed
	return next === 0 && old.some((item) => item !== undefined && items.includes(item)) ? undefined : { keep, added };
}

function doubleQuote(value: string): string {
	return JSON.stringify(value);
}

/** Position of the only item that is different, as when a tag is renamed, or undefined for any other change. */
function renamedItem(old: (string | undefined)[], items: string[]): number | undefined {
	const different = old.flatMap((item, i) => item === items[i] ? [] : [i]);

	return old.length === items.length && different.length === 1 && old[different[0]] !== undefined ? different[0] : undefined;
}

/** Rewrites the items between the brackets of a flow list, which YAML and TOML write the same way. */
function editFlowList(source: string, list: Span, spans: Span[], old: (string | undefined)[], items: string[], format: (item: string) => string): string {
	const renamed = renamedItem(old, items);

	if (renamed !== undefined) return splice(source, spans[renamed].start, spans[renamed].end, format(items[renamed]));

	const match = matchItems(old, items);

	if (!match || !match.keep.includes(true)) {
		return splice(source, list.start, list.end, `[${items.map(format).join(", ")}]`);
	}

	const last = match.keep.lastIndexOf(true);
	let result = source;

	// From the end, so the earlier offsets stay right
	if (last < spans.length - 1) {
		const { start, end } = trailingItems(source, spans, last);

		result = splice(result, start, end, "");
	}

	result = splice(result, spans[last].end, spans[last].end, match.added.map((item) => `, ${format(item)}`).join(""));

	for (let i = last - 1; i >= 0; i--) {
		if (match.keep[i]) continue;

		// Comments above the next item belong to that one
		const below = nextLine(source, spans[i].end);
		const next = below + (/^[ \t]*/.exec(source.slice(below))?.[0].length ?? 0);

		result = splice(result, spans[i].start, Math.min(next, spans[i + 1].start), "");
	}

	return result;
}

/** What to take out to remove every item after one that stays, without the comment of that one. */
function trailingItems(source: string, spans: Span[], last: number): Span {
	const { end } = spans[spans.length - 1];
	const kept = textEnd(source, spans[last].end);
	const lineEnd = textEnd(source, end);

	if (kept > spans[last + 1].start || !source.slice(kept, lineEnd).includes("#") && !source.slice(spans[last].end, kept).includes("#")) return { start: spans[last].end, end };

	// The bracket can be on the line of the last item, and has to stay out of the comment
	return /^\s*,?\s*(?:#.*)?$/.test(source.slice(end, lineEnd)) ? { start: kept, end: lineEnd } : { start: spans[last + 1].start, end };
}

// --- YAML ---

const WRAP_WIDTH = 80;

type YamlPair = Pair<Scalar, unknown>;

function rangeOf(node: unknown): [number, number, number] {
	const range = (node as { range?: [number, number, number] | null }).range;

	if (!range) throw new EditError("This field can't be edited here.");

	return range;
}

function findPair(map: YAMLMap | undefined, name: string): YamlPair | undefined {
	return map?.items.find((pair) => isScalar(pair.key) && String(pair.key.value) === name) as YamlPair | undefined;
}

export function isPlainSafe(value: string, inFlow = false): boolean {
	if (value === "" || value !== value.trim() || /[\r\n\t]/.test(value)) return false;

	// Words and numbers that YAML 1.1 or Hugo would read as something other than text
	if (/^(?:y|n|yes|no|on|off|true|false|null|~)$/i.test(value)) return false;

	if (/^[-+.\d][\d_:.,exob+-]*$/i.test(value) || /^\d{4}-\d{1,2}-\d{1,2}/.test(value)) return false;

	if (inFlow && /[,[\]{}]/.test(value)) return false;

	const doc = parseDocument(`k: ${value}`);

	if (doc.errors.length > 0 || doc.warnings.length > 0) return false;

	const node = doc.get("k", true);

	return isScalar(node) && node.type === "PLAIN" && node.value === value && !node.comment;
}

function yamlText(value: string, type: string | null | undefined, inFlow = false): string {
	if (type === "QUOTE_SINGLE" && !/[\r\n]/.test(value)) return `'${value.replaceAll("'", "''")}'`;

	if ((type === "PLAIN" || !type) && isPlainSafe(value, inFlow)) return value;

	return doubleQuote(value);
}

function yamlScalar(value: Exclude<FieldValue, string[]>, old: Scalar | undefined, inFlow = false): string {
	if (value instanceof DateText) {
		return old?.type?.startsWith("QUOTE") ? yamlText(value.text, old.type, inFlow) : value.text;
	}

	return typeof value === "string" ? yamlText(value, old?.type, inFlow) : String(value);
}

/** How the file writes its lists, so that new ones look the same. */
function yamlListStyle(map: YAMLMap | undefined, source: string): { flow: boolean; indent: string } {
	const lists = (map?.items ?? []).map((pair) => pair.value).filter((value): value is YAMLSeq => isSeq(value));
	const block = lists.find((list) => !list.flow);

	if (block) {
		const start = rangeOf(block)[0];

		return { flow: false, indent: source.slice(lineStart(source, start), start).replace(/\S.*$/, "") };
	}

	return { flow: lists.some((list) => list.items.length > 0), indent: "  " };
}

function yamlList(items: string[], style: { flow: boolean; indent: string }, eol: string): string {
	if (style.flow || items.length === 0) return ` [${items.map((item) => yamlText(item, undefined, true)).join(", ")}]`;

	return items.map((item) => `${eol}${style.indent}- ${yamlText(item, undefined)}`).join("");
}

function yamlEntry(name: string, value: FieldValue, style: { flow: boolean; indent: string }, eol: string): string {
	const key = isPlainSafe(name) ? name : doubleQuote(name);

	return `${key}:${Array.isArray(value) ? yamlList(value, style, eol) : ` ${yamlScalar(value, undefined)}`}`;
}

function editYaml(source: string, path: string[], value: FieldValue | undefined, eol: string): string {
	const root = parseYaml(source);
	const style = yamlListStyle(root, source);
	const pair = findPair(root, path[0]);

	if (root?.flow) throw new EditError("This front matter is written on 1 line. Edit it in the file instead.");

	if (path.length === 1) return editYamlPair(source, root, pair, path[0], value, "", style, eol);

	if (path.length > 2) throw new EditError("This field is nested too deeply to edit here.");

	if (!pair) {
		if (value === undefined) return source;

		const key = isPlainSafe(path[0]) ? path[0] : doubleQuote(path[0]);

		return `${endWithEol(source, eol)}${key}:${eol}  ${yamlEntry(path[1], value, nested(style, "  "), eol)}${eol}`;
	}

	const map = pair.value;

	if (isMap(map)) {
		const indent = map.flow ? "" : columnOf(source, rangeOf(map.items[0].key)[0]);

		return editYamlPair(source, map as YAMLMap, findPair(map as YAMLMap, path[1]), path[1], value, indent, nested(style, indent), eol);
	}

	if (value === undefined) return source;

	if (map === null || (isScalar(map) && map.value === null && rangeOf(map)[0] === rangeOf(map)[1])) {
		const end = textEnd(source, rangeOf(pair.key)[1]);

		return splice(source, end, end, `${eol}  ${yamlEntry(path[1], value, nested(style, "  "), eol)}`);
	}

	throw new EditError(`"${path[0]}" isn't a group of fields.`);
}

function nested(style: { flow: boolean; indent: string }, indent: string): { flow: boolean; indent: string } {
	return { flow: style.flow, indent: indent + style.indent };
}

function columnOf(source: string, offset: number): string {
	const indent = source.slice(lineStart(source, offset), offset);

	if (indent.trim() !== "") throw new EditError("This field can't be edited here.");

	return indent;
}

function editYamlPair(
	source: string,
	map: YAMLMap | undefined,
	pair: YamlPair | undefined,
	name: string,
	value: FieldValue | undefined,
	indent: string,
	style: { flow: boolean; indent: string },
	eol: string,
): string {
	if (!pair) {
		if (value === undefined) return source;

		if (map?.flow) throw new EditError("Fields can't be added to a group written on 1 line. Edit it in the file instead.");

		const entry = `${indent}${yamlEntry(name, value, style, eol)}${eol}`;

		if (!indent) return endWithEol(source, eol) + entry;

		const at = pairEnd(source, map!.items[map!.items.length - 1] as YamlPair);

		return splice(source, at, at, source[at - 1] === "\n" ? entry : eol + entry.trimEnd());
	}

	if (value === undefined) {
		if (map?.flow) throw new EditError("Fields can't be removed from a group written on 1 line. Edit it in the file instead.");

		return splice(source, lineStart(source, rangeOf(pair.key)[0]), pairEnd(source, pair), "");
	}

	const node = pair.value;

	if (isAlias(node) || (node as { anchor?: string } | null)?.anchor || (node as { tag?: string } | null)?.tag?.startsWith("!")) {
		throw new EditError("This field uses a YAML feature that can't be edited here. Edit it in the file instead.");
	}

	const isEmpty = node === null || node === undefined || (isScalar(node) && rangeOf(node)[0] >= rangeOf(node)[1]);

	if (isEmpty) return fillEmpty(source, pair, value, style, eol, Boolean(map?.flow));

	if (isSeq(node)) {
		if (!Array.isArray(value)) throw new EditError(`"${name}" is a list.`);

		return editYamlList(source, pair, node as YAMLSeq, value, style, eol);
	}

	if (!isScalar(node)) throw new EditError(`"${name}" is a group of fields.`);

	const [start, valueEnd] = rangeOf(node);

	if (Array.isArray(value)) {
		return splice(source, start, valueEnd, `[${value.map((item) => yamlText(item, undefined, true)).join(", ")}]`);
	}

	if (node.type === "BLOCK_LITERAL" || node.type === "BLOCK_FOLDED") return editBlockText(source, node, value, eol);

	return splice(source, start, valueEnd, yamlScalar(value, node as Scalar, Boolean(map?.flow)));
}

function fillEmpty(source: string, pair: YamlPair, value: FieldValue, style: { flow: boolean; indent: string }, eol: string, inFlow: boolean): string {
	const colon = source.indexOf(":", rangeOf(pair.key)[1]);

	if (colon === -1) throw new EditError("This field can't be edited here.");

	if (!Array.isArray(value)) return splice(source, colon + 1, colon + 1, ` ${yamlScalar(value, undefined, inFlow)}`);

	const list = yamlList(value, inFlow ? { ...style, flow: true } : style, eol);
	const at = list.startsWith(" ") ? colon + 1 : textEnd(source, colon);

	return splice(source, at, at, list);
}

/** Splits text at single spaces, which is where folded text can continue on the next line. */
function wrap(text: string, width: number): string[] {
	const lines: string[] = [];
	let line = "";

	for (const word of text.split(/(?<=\S) (?=\S)/)) {
		if (line && line.length + 1 + word.length > width) {
			lines.push(line);
			line = word;
		} else {
			line = line ? `${line} ${word}` : word;
		}
	}

	return [...lines, line];
}

function editBlockText(source: string, node: Scalar, value: string | number | boolean | DateText, eol: string): string {
	const [start, valueEnd] = rangeOf(node);
	let end = valueEnd;

	while (end > start && /[\r\n]/.test(source[end - 1])) end--;

	const text = value instanceof DateText ? value.text : String(value).trimEnd();
	const headerEnd = textEnd(source, start);
	const header = source.slice(start, headerEnd);
	const indent = /^[ \t]+/m.exec(source.slice(headerEnd, end).replace(/^\r?\n/, ""))?.[0] ?? "  ";

	if (text === "" || /^\s/.test(text) || /\d/.test(header.split("#")[0]) || (node.type === "BLOCK_FOLDED" && /(?:^|\n)[ \t]/.test(text))) return splice(source, start, end, doubleQuote(text));

	const old = source.slice(headerEnd, end).split(/\r?\n/).slice(1);
	const width = Math.max(20, Math.max(WRAP_WIDTH, ...old.map((line) => line.length)) - indent.length);
	const normalized = text.replaceAll("\r\n", "\n");
	const expanded = node.type === "BLOCK_FOLDED" ? normalized.replace(/\n+/g, (breaks) => `${breaks}\n`) : normalized;
	const lines = expanded.split("\n")
		.flatMap((line) => node.type === "BLOCK_FOLDED" ? wrap(line, width) : [line]);

	return splice(source, headerEnd, end, lines.map((line) => eol + (line ? indent + line : "")).join(""));
}

/** The lines of each item in a block list, along with any comments above it. */
function blockItems(source: string, list: YAMLSeq): Span[] {
	const start = lineStart(source, rangeOf(list)[0]);
	const indent = columnOf(source, rangeOf(list)[0]);
	const limit = rangeOf(list)[2];
	const starts: number[] = [];
	let end = start;
	let pending: number | undefined;

	for (let at = start; at < source.length && (at < limit || at === start); at = nextLine(source, at)) {
		const line = source.slice(at, textEnd(source, at));

		if (/^\s*(?:#|$)/.test(line)) {
			pending ??= at;
			continue;
		}

		if (line.startsWith(`${indent}-`) && /^-(?:\s|$)/.test(line.slice(indent.length))) {
			starts.push(starts.length > 0 ? pending ?? at : at);
		}

		pending = undefined;
		end = nextLine(source, at);

		if (end === at) break;
	}

	return starts.map((itemStart, i) => ({ start: itemStart, end: starts[i + 1] ?? end }));
}

function editYamlList(source: string, pair: YamlPair, list: YAMLSeq, items: string[], style: { flow: boolean; indent: string }, eol: string): string {
	const old = list.items.map((item) => {
		if (item === null || (isScalar(item) && item.value === null)) return undefined;

		if (!isScalar(item)) throw new EditError("This list holds more than text. Edit it in the file instead.");

		return String(item.value);
	});
	const like = list.items.find((item): item is Scalar => isScalar(item) && item.value !== null)?.type;

	if (list.flow) {
		if (list.items.length === 0 && items.length > 0 && !style.flow) {
			const colon = source.indexOf(":", rangeOf(pair.key)[1]);

			return splice(source, colon + 1, rangeOf(list)[1], yamlList(items, style, eol));
		}

		const spans = list.items.map((item) => ({ start: rangeOf(item)[0], end: rangeOf(item)[1] }));
		const [start, end] = rangeOf(list);

		return editFlowList(source, { start, end }, spans, old, items, (item) => yamlText(item, like, true));
	}

	const indent = columnOf(source, rangeOf(list)[0]);
	const spans = blockItems(source, list);

	if (spans.length !== old.length) throw new EditError("This list can't be edited here. Edit it in the file instead.");

	const first = spans[0].start;
	const last = spans[spans.length - 1].end;

	if (items.length === 0) {
		const colon = source.indexOf(":", rangeOf(pair.key)[1]);
		const rest = source.slice(colon + 1, textEnd(source, colon));

		return `${source.slice(0, colon + 1)} []${rest}${source.slice(textEnd(source, colon), first)}${source.slice(last)}`;
	}

	const renamed = renamedItem(old, items);

	if (renamed !== undefined && !(list.items[renamed] as Scalar).type?.startsWith("BLOCK")) {
		const [start, end] = rangeOf(list.items[renamed]);

		return splice(source, start, end, yamlText(items[renamed], like));
	}

	const match = matchItems(old, items) ?? { keep: old.map(() => false), added: items };
	const kept = spans.filter((_, i) => match.keep[i]).map((span) => endWithEol(source.slice(span.start, span.end), eol)).join("");
	const added = match.added.map((item) => `${indent}- ${yamlText(item, like)}${eol}`).join("");

	return source.slice(0, first) + kept + added + source.slice(last);
}

/** Offset just after the last line of a field's value. */
function pairEnd(source: string, pair: YamlPair): number {
	const node = pair.value;

	if (isSeq(node) && !node.flow && node.items.length > 0) {
		const spans = blockItems(source, node as YAMLSeq);

		return spans[spans.length - 1].end;
	}

	if (isMap(node) && !node.flow && node.items.length > 0) return pairEnd(source, node.items[node.items.length - 1] as YamlPair);

	let end = node ? Math.max(rangeOf(node)[1], rangeOf(pair.key)[1]) : rangeOf(pair.key)[1];

	// Block text already ends with its own line break
	while (end > rangeOf(pair.key)[1] && /[\r\n]/.test(source[end - 1])) end--;

	return nextLine(source, end);
}

// --- TOML ---

interface TomlField extends Span {
	path: string[];
	/** Offset of the name. */
	keyStart: number;
	/** Set for fields inside braces, which can't be added or removed. */
	inline: boolean;
	items?: Span[];
}

class TomlScanner {
	readonly fields: TomlField[] = [];
	/** Offset of the first table header, or the end when there is none. */
	firstTable: number;
	readonly tables: { name: string; bodyStart: number; end: number }[] = [];
	private at = 0;

	constructor(private readonly source: string) {
		this.firstTable = source.length;
		this.scan();
	}

	private scan(): void {
		let prefix: string[] | undefined = [];

		while (this.skipBlank(), this.at < this.source.length) {
			if (this.source[this.at] === "[") {
				const start = this.at;

				this.firstTable = Math.min(this.firstTable, lineStart(this.source, start));

				if (this.tables.length > 0) this.tables[this.tables.length - 1].end = lineStart(this.source, start);

				const isArray = this.source[this.at + 1] === "[";

				this.at += isArray ? 2 : 1;

				const name = this.key();

				// Fields in lists of tables are never edited
				prefix = isArray ? undefined : name;
				this.at = nextLine(this.source, this.at);
				this.tables.push({ name: isArray ? "" : name.join("."), bodyStart: this.at, end: this.source.length });
				continue;
			}

			this.field(prefix, false);
			this.at = nextLine(this.source, this.at);
		}
	}

	private field(prefix: string[] | undefined, inline: boolean): void {
		const keyStart = this.at;
		const name = this.key();

		this.skipSpace();
		this.at++;
		this.skipSpace();

		const start = this.at;
		const field: TomlField = { path: [...prefix ?? [], ...name], keyStart, start, end: start, inline };

		// Kept in order, with a group before the fields inside it
		if (prefix) this.fields.push(field);

		field.items = this.value(prefix && field.path);
		field.end = this.at;
	}

	private key(): string[] {
		const parts: string[] = [];

		for (;;) {
			this.skipSpace();

			const start = this.at;

			if (this.source[start] === "\"" || this.source[start] === "'") {
				this.string();
				parts.push(this.source[start] === "'" ? this.source.slice(start + 1, this.at - 1) : JSON.parse(this.source.slice(start, this.at)) as string);
			} else {
				while (/[\w-]/.test(this.source[this.at] ?? "")) this.at++;

				if (this.at === start) throw new EditError("This front matter can't be edited here.");

				parts.push(this.source.slice(start, this.at));
			}

			this.skipSpace();

			if (this.source[this.at] !== ".") return parts;

			this.at++;
		}
	}

	private value(path: string[] | undefined): Span[] | undefined {
		const char = this.source[this.at];

		if (char === "\"" || char === "'") {
			this.string();

			return undefined;
		}

		if (char === "[") {
			const items: Span[] = [];

			this.at++;

			while (this.skipBlank(), this.at < this.source.length && this.source[this.at] !== "]") {
				if (this.source[this.at] === ",") {
					this.at++;
					continue;
				}

				const start = this.at;

				this.value(undefined);
				items.push({ start, end: this.at });
			}

			this.at++;

			return items;
		}

		if (char === "{") {
			this.at++;

			while (this.skipBlank(), this.at < this.source.length && this.source[this.at] !== "}") {
				if (this.source[this.at] === ",") {
					this.at++;
				} else {
					this.field(path, true);
				}
			}

			this.at++;

			return undefined;
		}

		// Numbers, dates and true or false. A date may hold a space before its time
		const bare = /^\d{4}-\d{2}-\d{2} \d{2}:[^\s,\]}#]*|^[^\s,\]}#]+/.exec(this.source.slice(this.at, this.at + 100));

		if (!bare) throw new EditError("This front matter can't be edited here.");

		this.at += bare[0].length;

		return undefined;
	}

	private string(): void {
		const quote = this.source[this.at];
		const triple = quote.repeat(3);

		if (this.source.startsWith(triple, this.at)) {
			this.at += 3;

			while (this.at < this.source.length && !this.source.startsWith(triple, this.at)) this.at += quote === "\"" && this.source[this.at] === "\\" ? 2 : 1;

			this.at += 3;

			// Up to 2 more quotes can belong to the text
			while (this.at < this.source.length && this.source[this.at] === quote) this.at++;

			return;
		}

		this.at++;

		while (this.at < this.source.length && this.source[this.at] !== quote) this.at += quote === "\"" && this.source[this.at] === "\\" ? 2 : 1;

		this.at++;
	}

	private skipSpace(): void {
		while (this.source[this.at] === " " || this.source[this.at] === "\t") this.at++;
	}

	private skipBlank(): void {
		for (;;) {
			while (/\s/.test(this.source[this.at] ?? "")) this.at++;

			if (this.source[this.at] !== "#") return;

			this.at = nextLine(this.source, this.at);
		}
	}
}

const TOML_DATE = /^\d{4}-\d{2}-\d{2}(?:[Tt ]\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:[Zz]|[+-]\d{2}:\d{2})?)?$/;

function tomlText(value: string, like: string): string {
	if (like.startsWith("\"\"\"") && value.includes("\n")) {
		return `"""\n${value.replaceAll("\\", "\\\\").replaceAll("\"\"\"", "\"\"\\\"").replace(/"$/, "\\\"")}"""`;
	}

	// JSON leaves DEL alone, which TOML doesn't allow
	return like.startsWith("'") && !/['\p{Cc}]/u.test(value) ? `'${value}'` : doubleQuote(value).replaceAll("\u007F", "\\u007F");
}

function tomlValue(value: FieldValue, like = ""): string {
	if (Array.isArray(value)) return `[${value.map((item) => tomlText(item, "")).join(", ")}]`;

	// A date copied from a YAML page can be in a form that TOML only takes as text
	if (value instanceof DateText) return /^["']/.test(like) || !TOML_DATE.test(value.text) ? tomlText(value.text, like) : value.text;

	return typeof value === "string" ? tomlText(value, like) : String(value);
}

function tomlKey(name: string): string {
	return /^[\w-]+$/.test(name) ? name : doubleQuote(name);
}

function editToml(source: string, path: string[], value: FieldValue | undefined, eol: string): string {
	const scanner = new TomlScanner(source);
	const field = scanner.fields.find((item) => isDeepStrictEqual(item.path, path));

	if (path.length > 2) throw new EditError("This field is nested too deeply to edit here.");

	if (!field) return value === undefined ? source : addTomlField(source, scanner, path, value, eol);

	if (value === undefined) {
		if (field.inline) throw new EditError("Fields can't be removed from a group written on 1 line. Edit it in the file instead.");

		return splice(source, lineStart(source, field.keyStart), nextLine(source, field.end), "");
	}

	const like = source.slice(field.start, field.end);

	if (Array.isArray(value) && field.items) {
		const texts = field.items.map((span) => source.slice(span.start, span.end));

		if (texts.some((text) => !/^["']/.test(text))) throw new EditError("This list holds more than text. Edit it in the file instead.");

		const old = texts.map((text) => (parseToml(`v = ${text}`) as { v: string }).v);

		return editFlowList(source, field, field.items, old, value, (item) => tomlText(item, texts[0] ?? ""));
	}

	if (!Array.isArray(value) && field.items) throw new EditError(`"${path.join(".")}" is a list.`);

	return splice(source, field.start, field.end, tomlValue(value, like));
}

function addTomlField(source: string, scanner: TomlScanner, path: string[], value: FieldValue, eol: string): string {
	const entry = `${tomlKey(path[path.length - 1])} = ${tomlValue(value)}${eol}`;

	if (path.length === 1) {
		const before = source.slice(0, scanner.firstTable);
		const trimmed = before.trimEnd();
		const rest = before.slice(trimmed.length);

		// Fields must come before the first table, so any blank line above it stays there
		if (scanner.firstTable < source.length) {
			return trimmed + (trimmed ? eol : "") + entry + (trimmed ? rest.replace(/^\r?\n/, "") : rest) + source.slice(scanner.firstTable);
		}

		return endWithEol(source, eol) + entry;
	}

	const table = scanner.tables.find((item) => item.name === path[0]);

	if (table) {
		const text = source.slice(table.bodyStart, table.end);
		const at = table.bodyStart + text.trimEnd().length;

		if (text.trim() === "") {
			const prefix = table.bodyStart === source.length && !source.endsWith("\n") ? eol : "";

			return splice(source, table.bodyStart, table.bodyStart, prefix + entry);
		}

		return splice(source, at, at, eol + entry.trimEnd());
	}

	if (scanner.fields.some((field) => field.path[0] === path[0])) {
		throw new EditError(`Fields can't be added to "${path[0]}" here. Edit it in the file instead.`);
	}

	return `${endWithEol(source, eol)}${source.trim() ? eol : ""}[${tomlKey(path[0])}]${eol}${entry}`;
}

// --- Text edits ---

export interface TextChange extends Span {
	text: string;
}

/** The smallest single replacement that turns one text into another. */
export function smallestChange(before: string, after: string): TextChange | undefined {
	if (before === after) return undefined;

	const limit = Math.min(before.length, after.length);
	let start = 0;

	while (start < limit && before[start] === after[start]) start++;

	// Between the 2 halves of a CRLF isn't a valid position
	if (start > 0 && before[start - 1] === "\r") start--;

	// Neither is between the 2 halves of an emoji, as many start with the same one
	if (start > 0 && /[\uD800-\uDBFF]/.test(before[start - 1])) start--;

	let tail = 0;

	while (tail < limit - start && before[before.length - 1 - tail] === after[after.length - 1 - tail]) tail++;

	if (tail > 0 && before[before.length - tail] === "\n" && (before[before.length - tail - 1] === "\r" || after[after.length - tail - 1] === "\r")) tail--;

	if (tail > 0 && /[\uDC00-\uDFFF]/.test(before[before.length - tail])) tail--;

	return { start, end: before.length - tail, text: after.slice(start, after.length - tail) };
}
