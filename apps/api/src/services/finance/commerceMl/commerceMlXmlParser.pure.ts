import { createHash } from "node:crypto";
import { createRequire } from "node:module";
import { createCommerceMlBlockAccumulator } from "./commerceMlXmlBlockReducer.pure.js";
import { oneCSyncPayloadSchema, type OneCSyncPayload } from "./types.js";

interface SaxOpenTag {
	readonly name: string;
	readonly attributes: Record<string, string>;
	readonly isSelfClosing: boolean;
}

interface SaxParserInstance {
	onerror: ((err: Error) => void) | null;
	onopentag: ((node: SaxOpenTag) => void) | null;
	onclosetag: ((tagName: string) => void) | null;
	ontext: ((text: string) => void) | null;
	oncdata: ((cdata: string) => void) | null;
	ondoctype: ((doctype: string) => void) | null;
	onsgmldeclaration: ((decl: string) => void) | null;
	write: (chunk: string) => SaxParserInstance;
	close: () => SaxParserInstance;
}

interface SaxModuleShape {
	parser: (
		strict?: boolean,
		opt?: {
			readonly trim?: boolean;
			readonly normalize?: boolean;
			readonly lowercase?: boolean;
			readonly xmlns?: boolean;
			readonly position?: boolean;
		},
	) => SaxParserInstance;
}

const requireNode = createRequire(import.meta.url);

function isSaxModuleShape(value: unknown): value is SaxModuleShape {
	return (
		typeof value === "object" &&
		value !== null &&
		"parser" in value &&
		typeof value.parser === "function"
	);
}

function loadSaxModule(): SaxModuleShape {
	const loaded: unknown = requireNode("sax");
	if (isSaxModuleShape(loaded)) {
		return loaded;
	}
	throw new Error("SAX XML parser dependency ('sax') is unavailable");
}

const SAX_XML_CHUNK_SIZE = 64 * 1024;
const MAX_XML_DEPTH = 64;
const MAX_TAG_TEXT_CHARS = 1024 * 1024;
export const DEFAULT_MAX_COMMERCEML_XML_BYTES = 64 * 1024 * 1024;
const FORBIDDEN_XXE_PATTERN = /<!(?:DOCTYPE|ENTITY|ELEMENT|ATTLIST|NOTATION)\b/i;

export interface CommerceMlXmlParseOptions {
	readonly maxBytes?: number | undefined;
}

export type CommerceMlXmlParseResult =
	| { ok: true; payload: OneCSyncPayload }
	| { ok: false; message: string };

export function localXmlTagName(rawName: string): string {
	const idx = rawName.indexOf(":");
	return idx >= 0 ? rawName.slice(idx + 1) : rawName;
}

export function detectXmlBufferEncoding(
	headChunk: Buffer,
): "utf-8" | "windows-1251" {
	const asciiHead = headChunk.subarray(0, 512).toString("latin1");
	const encMatch = asciiHead.match(/encoding\s*=\s*["']([^"']+)["']/i);
	const encoding = encMatch?.[1]?.toLowerCase() ?? "utf-8";
	if (
		encoding === "windows-1251" ||
		encoding === "cp1251" ||
		encoding === "cp-1251"
	) {
		const sample = headChunk.subarray(0, 2048);
		const cp1251Sample = new TextDecoder("windows-1251").decode(sample);
		if (cp1251Sample.includes("<КоммерческаяИнформация")) {
			return "windows-1251";
		}
		const utf8Sample = new TextDecoder("utf-8").decode(sample);
		if (utf8Sample.includes("<КоммерческаяИнформация")) {
			return "utf-8";
		}
		return "windows-1251";
	}
	return "utf-8";
}

export function createCommerceMlSaxAggregator(
	organizationId: string,
	options?: CommerceMlXmlParseOptions,
) {
	const maxBytes = options?.maxBytes ?? DEFAULT_MAX_COMMERCEML_XML_BYTES;
	const saxMod = loadSaxModule();
	const saxParser = saxMod.parser(true, {
		trim: false,
		normalize: false,
		lowercase: false,
		xmlns: false,
		position: true,
	});

	const tagStack: string[] = [];
	const blocks = createCommerceMlBlockAccumulator();
	let rootChecked = false;
	let rootValid = false;
	let failureMessage: string | null = null;
	let totalBytesFed = 0;
	let boundaryTail = "";

	let activeTagDepth = 0;
	let activeTagName = "";
	let activeText = "";
	const normalizedHasher = createHash("sha256");

	const fail = (message: string): void => {
		if (!failureMessage) {
			failureMessage = message;
		}
	};

	const appendText = (chunk: string): void => {
		if (failureMessage) return;
		if (activeText.length + chunk.length > MAX_TAG_TEXT_CHARS) {
			fail(
				"Превышен допустимый размер текстового значения XML-тега CommerceML.",
			);
			return;
		}
		activeText += chunk;
	};

	saxParser.ondoctype = () => {
		fail(
			"Запрещена декларация DOCTYPE/ENTITY в XML CommerceML (защита от XXE).",
		);
	};

	saxParser.onsgmldeclaration = () => {
		fail(
			"Запрещена SGML/ENTITY декларация в XML CommerceML (защита от XXE).",
		);
	};

	saxParser.onerror = (err: Error) => {
		fail(`Некорректный синтаксис XML CommerceML 2.09: ${err.message}`);
	};

	saxParser.onopentag = (node: SaxOpenTag) => {
		if (failureMessage) return;
		const name = localXmlTagName(node.name);
		tagStack.push(name);
		if (tagStack.length > MAX_XML_DEPTH) {
			fail("Превышена максимальная глубина вложенности XML CommerceML.");
			return;
		}

		if (!rootChecked) {
			rootChecked = true;
			rootValid = name === "КоммерческаяИнформация";
			if (!rootValid) {
				fail(
					"Некорректный XML CommerceML 2.09: отсутствует корневой элемент <КоммерческаяИнформация>.",
				);
				return;
			}
		}

		const depth = tagStack.length;
		activeTagDepth = depth;
		activeTagName = name;
		activeText = "";
		blocks.onOpenTag(name, depth, node.attributes);
	};

	saxParser.ontext = appendText;
	saxParser.oncdata = appendText;

	saxParser.onclosetag = (rawName: string) => {
		if (failureMessage) {
			tagStack.pop();
			return;
		}
		const name = localXmlTagName(rawName);
		const depth = tagStack.length;
		const trimmedText =
			activeTagDepth === depth && activeTagName === name
				? activeText.trim()
				: "";

		blocks.onCloseTag(name, depth, trimmedText, tagStack);
		activeText = "";
		activeTagDepth = 0;
		activeTagName = "";
		tagStack.pop();
	};

	let seenFirstChunk = false;
	let prevEndedWithCr = false;

	return {
		feedTextChunk(rawChunk: string): void {
			if (failureMessage) return;
			totalBytesFed += Buffer.byteLength(rawChunk, "utf8");
			if (totalBytesFed > maxBytes) {
				fail(
					`Превышен максимально допустимый размер XML-пакета CommerceML (${maxBytes} байт).`,
				);
				return;
			}
			let text = rawChunk;
			if (!seenFirstChunk) {
				seenFirstChunk = true;
				text = text.replace(/^\uFEFF/, "");
				if (text.trimStart().length > 0 && !text.trimStart().startsWith("<")) {
					fail(
						"Некорректный XML CommerceML 2.09: отсутствует корневой элемент <КоммерческаяИнформация>.",
					);
					return;
				}
			}
			if (FORBIDDEN_XXE_PATTERN.test(`${boundaryTail}${text}`)) {
				fail(
					"Запрещена декларация DOCTYPE/ENTITY в XML CommerceML (защита от XXE).",
				);
				return;
			}
			boundaryTail = text.slice(-32);

			let normalizedChunk = text.replace(/\r\n/g, "\n");
			if (prevEndedWithCr && normalizedChunk.startsWith("\n")) {
				normalizedChunk = normalizedChunk.slice(1);
			}
			prevEndedWithCr = text.endsWith("\r");
			if (normalizedChunk.endsWith("\r")) {
				normalizedChunk = `${normalizedChunk.slice(0, -1)}\n`;
			}
			normalizedHasher.update(normalizedChunk, "utf8");
			saxParser.write(text);
		},
		finalize(): CommerceMlXmlParseResult {
			if (!failureMessage) {
				saxParser.close();
			}
			if (failureMessage) {
				return { ok: false, message: failureMessage };
			}
			if (!rootValid) {
				return {
					ok: false,
					message:
						"Некорректный XML CommerceML 2.09: отсутствует корневой элемент <КоммерческаяИнформация>.",
				};
			}
			const snap = blocks.snapshot();
			if (
				snap.postedDocumentConfirmations.length === 0 &&
				snap.inventoryStockUpdates.length === 0 &&
				snap.reconciledPayments.length === 0
			) {
				return {
					ok: false,
					message:
						"XML CommerceML 2.09 не содержит распознаваемых элементов синхронизации (<Документ>, <Предложение> или <Оплата>).",
				};
			}
			const candidate: OneCSyncPayload = {
				organizationId,
				syncTransactionId:
					snap.explicitSyncId ||
					`1c-xml-${normalizedHasher.digest("hex").slice(0, 24)}`,
				syncTimestamp: new Date().toISOString(),
				postedDocumentConfirmations: snap.postedDocumentConfirmations,
				inventoryStockUpdates: snap.inventoryStockUpdates,
				reconciledPayments: snap.reconciledPayments,
			};
			const validated = oneCSyncPayloadSchema.safeParse(candidate);
			if (!validated.success) {
				return {
					ok: false,
					message:
						validated.error.issues[0]?.message ??
						"Ошибка валидации распарсенного XML-пакета 1С.",
				};
			}
			return { ok: true, payload: validated.data };
		},
	};
}

export function parseInboundCommerceMlSyncXml(
	xmlInput: string | Buffer,
	organizationId: string,
	options?: CommerceMlXmlParseOptions,
): CommerceMlXmlParseResult {
	const maxBytes = options?.maxBytes ?? DEFAULT_MAX_COMMERCEML_XML_BYTES;
	const inputByteLength =
		typeof xmlInput === "string"
			? Buffer.byteLength(xmlInput, "utf8")
			: xmlInput.byteLength;
	if (inputByteLength > maxBytes) {
		return {
			ok: false,
			message: `Превышен максимально допустимый размер XML-пакета CommerceML (${maxBytes} байт).`,
		};
	}

	const aggregator = createCommerceMlSaxAggregator(organizationId, options);
	if (typeof xmlInput === "string") {
		for (let offset = 0; offset < xmlInput.length; offset += SAX_XML_CHUNK_SIZE) {
			aggregator.feedTextChunk(
				xmlInput.slice(offset, offset + SAX_XML_CHUNK_SIZE),
			);
		}
		return aggregator.finalize();
	}

	const encoding = detectXmlBufferEncoding(xmlInput);
	const decoder = new TextDecoder(encoding);
	for (
		let offset = 0;
		offset < xmlInput.byteLength;
		offset += SAX_XML_CHUNK_SIZE
	) {
		const slice = xmlInput.subarray(
			offset,
			Math.min(offset + SAX_XML_CHUNK_SIZE, xmlInput.byteLength),
		);
		const isLast = offset + SAX_XML_CHUNK_SIZE >= xmlInput.byteLength;
		const textChunk = decoder.decode(slice, { stream: !isLast });
		if (textChunk.length > 0) {
			aggregator.feedTextChunk(textChunk);
		}
	}
	const tail = decoder.decode();
	if (tail.length > 0) {
		aggregator.feedTextChunk(tail);
	}
	return aggregator.finalize();
}

export async function parseInboundCommerceMlSyncXmlStream(
	xmlStream: AsyncIterable<Buffer | string>,
	organizationId: string,
	options?: CommerceMlXmlParseOptions,
): Promise<CommerceMlXmlParseResult> {
	const aggregator = createCommerceMlSaxAggregator(organizationId, options);
	let decoder: TextDecoder | null = null;
	for await (const rawChunk of xmlStream) {
		if (typeof rawChunk === "string") {
			for (
				let offset = 0;
				offset < rawChunk.length;
				offset += SAX_XML_CHUNK_SIZE
			) {
				aggregator.feedTextChunk(
					rawChunk.slice(offset, offset + SAX_XML_CHUNK_SIZE),
				);
			}
			continue;
		}
		if (!decoder) {
			decoder = new TextDecoder(detectXmlBufferEncoding(rawChunk));
		}
		for (
			let offset = 0;
			offset < rawChunk.byteLength;
			offset += SAX_XML_CHUNK_SIZE
		) {
			const slice = rawChunk.subarray(
				offset,
				Math.min(offset + SAX_XML_CHUNK_SIZE, rawChunk.byteLength),
			);
			const textChunk = decoder.decode(slice, { stream: true });
			if (textChunk.length > 0) {
				aggregator.feedTextChunk(textChunk);
			}
		}
	}
	if (decoder) {
		const tail = decoder.decode();
		if (tail.length > 0) {
			aggregator.feedTextChunk(tail);
		}
	}
	return aggregator.finalize();
}
