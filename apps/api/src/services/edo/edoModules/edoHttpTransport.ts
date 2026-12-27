import { createApiLogger, safeLogError } from "../../../observability/index.js";
import {
	readSsrfResponseBytesBounded,
	ssrfSafeFetchBytes,
} from "../../openPlatform/ssrfSafeFetch.js";
import {
	EdoDocumentError,
	type EdoHttpTransportOptions,
	type EdoProviderCode,
} from "./edoTypes.js";

const logger = createApiLogger("edoHttpTransport");
const DEFAULT_EDO_TIMEOUT_MS = 10_000;
const DEFAULT_EDO_MAX_RESPONSE_BYTES = 12 * 1024 * 1024;
const XML_PROLOG_ENCODING_RE = /<\?xml\b[^>]*\bencoding=["']([^"']+)["']/i;
const CONTENT_TYPE_CHARSET_RE = /\bcharset\s*=\s*["']?([^;"'\s]+)/i;

export function isPlainRecord(val: unknown): val is Record<string, unknown> {
	return Boolean(val) && typeof val === "object" && !Array.isArray(val);
}

export function readStr(rec: Record<string, unknown>, key: string): string | undefined {
	const v = rec[key];
	return typeof v === "string" && v.trim().length > 0 ? v.trim() : undefined;
}

function normalizeXmlEncodingLabel(rawLabel: string): "utf-8" | "windows-1251" | null {
	const normalized = rawLabel.trim().toLowerCase();
	if (normalized === "utf-8" || normalized === "utf8") return "utf-8";
	if (
		normalized === "windows-1251" ||
		normalized === "cp1251" ||
		normalized === "win-1251" ||
		normalized === "cp-1251" ||
		normalized === "x-cp1251"
	) {
		return "windows-1251";
	}
	return null;
}

/**
 * Decodes raw binary XML bytes strictly respecting Content-Type charset first,
 * then UTF-8 BOM, then the XML prolog encoding declaration (e.g. windows-1251 vs UTF-8).
 */
export function decodeXmlBytesWithDeclaredEncoding(
	bytes: Uint8Array,
	contentTypeHeader?: string | null,
): string {
	const charsetMatch = contentTypeHeader
		? CONTENT_TYPE_CHARSET_RE.exec(contentTypeHeader)
		: null;
	if (charsetMatch?.[1]) {
		const headerEncoding = normalizeXmlEncodingLabel(charsetMatch[1]);
		if (headerEncoding) {
			return new TextDecoder(headerEncoding, { fatal: true }).decode(bytes);
		}
		throw new EdoDocumentError(
			"UNSUPPORTED_XML_ENCODING",
			`Неподдерживаемая кодировка ответа ЭДО: ${charsetMatch[1]}`,
			415,
		);
	}

	if (bytes.byteLength >= 3 && bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) {
		return new TextDecoder("utf-8", { fatal: true }).decode(bytes.subarray(3));
	}

	// XML prolog is ASCII; inspect only the first 256 bytes.
	const headAscii = Buffer.from(bytes.subarray(0, Math.min(256, bytes.byteLength))).toString("latin1");
	const prologMatch = XML_PROLOG_ENCODING_RE.exec(headAscii);
	if (prologMatch?.[1]) {
		const declaredEncoding = normalizeXmlEncodingLabel(prologMatch[1]);
		if (declaredEncoding) {
			return new TextDecoder(declaredEncoding, { fatal: true }).decode(bytes);
		}
		throw new EdoDocumentError(
			"UNSUPPORTED_XML_ENCODING",
			`Неподдерживаемая кодировка XML-пролога: ${prologMatch[1]}`,
			415,
		);
	}

	return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
}

/**
 * Streams response body bytes with a hard ceiling (safe for 4 GB RAM hosts).
 */
export async function readResponseBytesBounded(
	response: Response,
	maxBytes: number,
): Promise<Uint8Array> {
	return readSsrfResponseBytesBounded(
		response,
		maxBytes,
		(limit) =>
			new EdoDocumentError(
				"EDO_RESPONSE_TOO_LARGE",
				`Ответ ЭДО-шлюза превышает допустимый лимит ${limit} байт.`,
				413,
			),
	);
}

/**
 * Fetches bounded raw bytes from an EDO gateway (e.g. Kontur.Diadoc V4/GetEntityContent).
 */
export async function ssrfSafeEdoFetchBytes(
	circuitKey: string,
	rawUrl: string,
	init: Omit<RequestInit, "signal" | "redirect">,
	transport: EdoHttpTransportOptions = {},
): Promise<{
	ok: boolean;
	status: number;
	contentType: string | null;
	bytes: Uint8Array;
}> {
	const result = await ssrfSafeFetchBytes({
		circuitKey,
		url: rawUrl,
		init,
		fetchFn: transport.fetchFn,
		timeoutMs: transport.timeoutMs ?? DEFAULT_EDO_TIMEOUT_MS,
		maxResponseBytes: transport.maxResponseBytes ?? DEFAULT_EDO_MAX_RESPONSE_BYTES,
		requireHttps: true,
		strictWebhookGuard: true,
		allowTestLoopback: transport.allowTestLoopback === true,
		explicitAllowedHosts: transport.explicitAllowedHosts,
		resolveDns: transport.resolveDns,
		circuitBreakerOptions: transport.circuitBreakerOptions,
		classifyFailureReason: (status) => `EDO HTTP ${status}`,
		defaultBlockedMessage: "Адрес ЭДО-шлюза заблокирован политикой SSRF.",
		onSsrfBlocked: (message) =>
			new EdoDocumentError("EDO_SSRF_BLOCKED", message, 403),
		onResponseTooLarge: (limit) =>
			new EdoDocumentError(
				"EDO_RESPONSE_TOO_LARGE",
				`Ответ ЭДО-шлюза превышает допустимый лимит ${limit} байт.`,
				413,
			),
	});
	return {
		ok: result.ok,
		status: result.status,
		contentType: result.contentType,
		bytes: result.bytes,
	};
}

export async function ssrfSafeEdoFetch(
	providerCode: EdoProviderCode,
	circuitKey: string,
	rawUrl: string,
	init: Omit<RequestInit, "signal" | "redirect">,
	transport: EdoHttpTransportOptions = {},
): Promise<{ ok: boolean; status: number; data: Record<string, unknown>; rawText: string }> {
	const fetched = await ssrfSafeEdoFetchBytes(circuitKey, rawUrl, init, transport);
	const rawText = new TextDecoder("utf-8", { fatal: false }).decode(fetched.bytes);
	let data: Record<string, unknown> = {};
	if (rawText.trim().startsWith("{")) {
		try {
			const parsed: unknown = JSON.parse(rawText);
			if (isPlainRecord(parsed)) {
				data = parsed;
			}
		} catch (err: unknown) {
			logger.warn(
				{ providerCode, status: fetched.status, err: safeLogError(err) },
				"Non-JSON response from EDO gateway",
			);
		}
	}

	return {
		ok: fetched.ok,
		status: fetched.status,
		data,
		rawText,
	};
}
