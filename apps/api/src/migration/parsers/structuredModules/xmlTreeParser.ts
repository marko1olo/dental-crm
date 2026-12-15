import { appendRecordMapColumns } from "./structuredTableUtils.js";
import {
	MAX_FLATTEN_DEPTH,
	MAX_XML_TREE_NODES,
	type StructuredParseResult,
} from "./structuredTypes.js";

export function decodeXmlEntities(value: string): string {
	return value
		.replace(/&lt;/g, "<")
		.replace(/&gt;/g, ">")
		.replace(/&quot;/g, '"')
		.replace(/&apos;/g, "'")
		.replace(/&#x([0-9a-fA-F]+);/g, (raw, hex: string) => {
			const cp = Number.parseInt(hex, 16);
			return Number.isFinite(cp) && cp >= 0 && cp <= 0x10ffff
				? String.fromCodePoint(cp)
				: raw;
		})
		.replace(/&#(\d+);/g, (raw, dec: string) => {
			const cp = Number(dec);
			return Number.isFinite(cp) && cp >= 0 && cp <= 0x10ffff
				? String.fromCodePoint(cp)
				: raw;
		})
		.replace(/&amp;/g, "&");
}

export interface XmlNode {
	name: string;
	attributes: Record<string, string>;
	children: XmlNode[];
	text: string;
}

/**
 * Разбор XML без внешних зависимостей.
 *
 * Намеренно НЕ обрабатываются внешние сущности (DOCTYPE/ENTITY): их поддержка —
 * это уязвимость XXE, а выгрузка данных клиники приходит из недоверенного
 * источника по определению. DOCTYPE пропускается целиком.
 */
export function parseXmlTree(xml: string): {
	root: XmlNode | null;
	warnings: string[];
} {
	const warnings: string[] = [];

	let working = xml
		.replace(/<\?xml[\s\S]*?\?>/g, "")
		.replace(/<!--[\s\S]*?-->/g, "");

	if (/<!DOCTYPE/i.test(working) || /<!ENTITY/i.test(working)) {
		warnings.push(
			"Объявление DOCTYPE пропущено: внешние сущности XML не обрабатываются из соображений безопасности.",
		);
		working = working
			.replace(/<!DOCTYPE[\s\S]*?(\[[\s\S]*?\])?\s*>/gi, "")
			.replace(/<!ENTITY[\s\S]*?>/gi, "");
	}

	working = working.replace(
		/<!\[CDATA\[([\s\S]*?)\]\]>/g,
		(_, content: string) =>
			content
				.replace(/&/g, "&amp;")
				.replace(/</g, "&lt;")
				.replace(/>/g, "&gt;"),
	);

	const stack: XmlNode[] = [];
	let root: XmlNode | null = null;
	let nodeCount = 0;
	const tagPattern =
		/<\/?([A-Za-z_][\w.:-]*)((?:\s+[\w.:-]+\s*=\s*(?:"[^"]*"|'[^']*'))*)\s*(\/?)>/g;
	let lastIndex = 0;
	let match: RegExpExecArray | null;

	while (true) {
		match = tagPattern.exec(working);
		if (match === null) break;
		const text = working.slice(lastIndex, match.index);
		const topNode = stack[stack.length - 1];
		if (text.trim() && topNode) {
			topNode.text += decodeXmlEntities(text);
		}
		lastIndex = tagPattern.lastIndex;

		const isClosing = match[0].startsWith("</");
		const name = match[1] ?? "";
		if (!name) continue;
		const selfClosing = match[3] === "/";

		if (isClosing) {
			const depth = stack.map((node) => node.name).lastIndexOf(name);
			if (depth >= 0) stack.length = depth;
			continue;
		}

		nodeCount += 1;
		if (nodeCount > MAX_XML_TREE_NODES) {
			throw new Error("XML превышает безопасное ограничение по числу узлов.");
		}

		const attributes: Record<string, string> = {};
		for (const attributeMatch of (match[2] ?? "").matchAll(
			/([\w.:-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g,
		)) {
			const attrName = attributeMatch[1];
			if (attrName) {
				attributes[attrName] = decodeXmlEntities(
					attributeMatch[2] ?? attributeMatch[3] ?? "",
				);
			}
		}

		const node: XmlNode = { name, attributes, children: [], text: "" };
		if (stack.length === 0) {
			if (!root) root = node;
			else root.children.push(node);
		} else {
			stack[stack.length - 1]?.children.push(node);
		}
		if (!selfClosing) stack.push(node);
	}

	return { root, warnings };
}

/** Узел XML в плоскую запись: атрибуты как @имя, вложенные элементы как путь. */
export function xmlNodeToRecord(
	node: XmlNode,
	prefix: string,
	target: Map<string, string>,
	depth = 0,
): void {
	for (const [key, value] of Object.entries(node.attributes)) {
		target.set(prefix ? `${prefix}.@${key}` : `@${key}`, value);
	}

	const text = node.text.replace(/\s+/g, " ").trim();
	if (text) {
		target.set(prefix || node.name, text);
	}

	if (depth >= MAX_FLATTEN_DEPTH) return;

	const nameCounts = new Map<string, number>();
	for (const child of node.children) {
		const seen = nameCounts.get(child.name) ?? 0;
		nameCounts.set(child.name, seen + 1);
		const suffix = seen === 0 ? child.name : `${child.name}[${seen}]`;
		xmlNodeToRecord(
			child,
			prefix ? `${prefix}.${suffix}` : suffix,
			target,
			depth + 1,
		);
	}
}

export function parseXmlSource(text: string): StructuredParseResult {
	const { root, warnings } = parseXmlTree(text);
	if (!root) {
		return {
			columns: [],
			rows: [],
			recordPath: "",
			warnings: [...warnings, "XML не содержит корневого элемента."],
		};
	}

	let best: { nodes: XmlNode[]; path: string } = { nodes: [], path: "" };

	const visit = (node: XmlNode, path: string, depth: number): void => {
		if (depth > MAX_FLATTEN_DEPTH) return;
		const groups = new Map<string, XmlNode[]>();
		for (const child of node.children) {
			const group = groups.get(child.name) ?? [];
			group.push(child);
			groups.set(child.name, group);
		}
		for (const [name, group] of groups) {
			if (group.length > best.nodes.length) {
				best = { nodes: group, path: path ? `${path}/${name}` : name };
			}
		}
		for (const child of node.children) {
			visit(child, path ? `${path}/${child.name}` : child.name, depth + 1);
		}
	};

	visit(root, root.name, 0);

	const recordNodes = best.nodes.length > 0 ? best.nodes : [root];
	if (best.nodes.length === 0) {
		warnings.push(
			"В XML не найдено повторяющихся элементов; файл обработан как одна запись.",
		);
	} else {
		warnings.push(
			`Записи найдены по пути «${best.path}» (${best.nodes.length} шт.).`,
		);
	}

	const columnOrder: string[] = [];
	const seenColumns = new Set<string>();
	const maps = recordNodes.map((node) => {
		const map = new Map<string, string>();
		xmlNodeToRecord(node, "", map);
		appendRecordMapColumns(map, seenColumns, columnOrder);
		return map;
	});

	return {
		columns: columnOrder,
		rows: maps.map((map) => columnOrder.map((column) => map.get(column) ?? "")),
		recordPath: best.path,
		warnings,
	};
}

/**
 * Определяет повторяющийся тег записи по первым 512 КБ XML без построения полного дерева всего файла.
 */
export function detectRepeatingXmlTag(headXml: string): {
	tagName: string | null;
	recordPath: string;
	hasDoctype: boolean;
} {
	const hasDoctype = /<!DOCTYPE/i.test(headXml) || /<!ENTITY/i.test(headXml);
	const cleaned = headXml
		.replace(/<\?xml[\s\S]*?\?>/g, "")
		.replace(/<!--[\s\S]*?-->/g, "")
		.replace(/<!DOCTYPE[\s\S]*?(\[[\s\S]*?\])?\s*>/gi, "")
		.replace(/<!ENTITY[\s\S]*?>/gi, "")
		.replace(/<!\[CDATA\[[\s\S]*?\]\]>/g, "");

	const stack: string[] = [];
	const counts = new Map<string, { count: number; tag: string; path: string }>();
	const tagPattern = /<\/?([A-Za-z_\p{L}][\w.:\-\p{L}]*)(?:\s[^>]*)?(\/?)>/gu;
	let match: RegExpExecArray | null;

	while ((match = tagPattern.exec(cleaned)) !== null) {
		const raw = match[0];
		const name = match[1] ?? "";
		if (!name) continue;
		const isClosing = raw.startsWith("</");
		const selfClosing = match[2] === "/";

		if (isClosing) {
			const idx = stack.lastIndexOf(name);
			if (idx >= 0) stack.length = idx;
			continue;
		}

		if (stack.length >= 1 && stack.length <= MAX_FLATTEN_DEPTH) {
			const path = `${stack.join("/")}/${name}`;
			const existing = counts.get(path);
			if (existing) {
				existing.count += 1;
			} else {
				counts.set(path, { count: 1, tag: name, path });
			}
		}

		if (!selfClosing) {
			stack.push(name);
		}
	}

	let best: { count: number; tag: string; path: string } | null = null;
	for (const candidate of counts.values()) {
		if (!best || candidate.count > best.count) {
			best = candidate;
		}
	}

	if (!best || best.count < 2) {
		return { tagName: null, recordPath: best?.path ?? "", hasDoctype };
	}
	return { tagName: best.tag, recordPath: best.path, hasDoctype };
}
