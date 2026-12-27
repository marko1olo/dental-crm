import { validateExternalHttpUrl } from "../../../ai/c1c4/ssrfEgressGuard.js";
import { outboundCircuitBreakerRegistry } from "../../../lib/outboundCircuitBreaker.js";
import { createApiLogger, safeLogError } from "../../../observability/index.js";
import {
	assertSafeOutboundWebhookUrl,
	WebhookSsrfError,
} from "../../openPlatform/ssrfGuard.js";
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
	const declaredLengthHeader = response.headers.get("content-length");
	if (declaredLengthHeader) {
		const declaredLength = Number.parseInt(declaredLengthHeader, 10);
		if (Number.isFinite(declaredLength) && declaredLength > maxBytes) {
			throw new EdoDocumentError(
				"EDO_RESPONSE_TOO_LARGE",
				`Ответ ЭДО-шлюза превышает допустимый лимит ${maxBytes} байт.`,
				413,
			);
		}
	}

	if (!response.body) {
		const fallback = new Uint8Array(await response.arrayBuffer());
		if (fallback.byteLength > maxBytes) {
			throw new EdoDocumentError(
				"EDO_RESPONSE_TOO_LARGE",
				`Ответ ЭДО-шлюза превышает допустимый лимит ${maxBytes} байт.`,
				413,
			);
		}
		return fallback;
	}

	const reader = response.body.getReader();
	const chunks: Uint8Array[] = [];
	let totalBytes = 0;
	try {
		while (true) {
			const { done, value } = await reader.read();
			if (done) break;
			if (!value || value.byteLength === 0) continue;
			totalBytes += value.byteLength;
			if (totalBytes > maxBytes) {
				await reader.cancel("EDO response size limit exceeded");
				throw new EdoDocumentError(
					"EDO_RESPONSE_TOO_LARGE",
					`Ответ ЭДО-шлюза превышает допустимый лимит ${maxBytes} байт.`,
					413,
				);
			}
			chunks.push(value);
		}
	} finally {
		reader.releaseLock();
	}

	const merged = new Uint8Array(totalBytes);
	let offset = 0;
	for (const chunk of chunks) {
		merged.set(chunk, offset);
		offset += chunk.byteLength;
	}
	return merged;
}

async function executeSsrfSafeEdoRequest(
	circuitKey: string,
	rawUrl: string,
	init: Omit<RequestInit, "signal" | "redirect">,
	transport: EdoHttpTransportOptions = {},
): Promise<Response> {
	let targetHostname = "";
	try {
		targetHostname = new URL(rawUrl.trim()).hostname.trim().toLowerCase().replace(/^\[|\]$/g, "");
	} catch (err: unknown) {
		logger.debug({ err: safeLogError(err) }, "Rejected malformed EDO URL");
		throw new EdoDocumentError("EDO_SSRF_BLOCKED", "Некорректный формат URL ЭДО-шлюза.", 403);
	}
	const isExplicitAllowedHost = Boolean(
		transport.explicitAllowedHosts?.some((h) => h.trim().toLowerCase() === targetHostname),
	);
	let normalizedUrl: string;
	if (transport.allowTestLoopback === true || isExplicitAllowedHost) {
		const urlCheck = await validateExternalHttpUrl(rawUrl, {
			allowPrivateLan: transport.allowTestLoopback === true,
			explicitAllowedHosts: transport.explicitAllowedHosts,
		});
		if (!urlCheck.valid || !urlCheck.normalizedUrl) {
			throw new EdoDocumentError(
				"EDO_SSRF_BLOCKED",
				urlCheck.error ?? "Адрес ЭДО-шлюза заблокирован политикой SSRF.",
				403,
			);
		}
		normalizedUrl = urlCheck.normalizedUrl;
	} else {
		try {
			const checked = await assertSafeOutboundWebhookUrl(rawUrl, {
				requireHttps: true,
				resolveDns: transport.resolveDns,
			});
			normalizedUrl = checked.url.toString();
		} catch (err: unknown) {
			if (err instanceof WebhookSsrfError) {
				throw new EdoDocumentError("EDO_SSRF_BLOCKED", err.message, 403);
			}
			throw err;
		}
	}
	const fetchImpl = transport.fetchFn ?? globalThis.fetch;
	const timeoutMs = Math.max(500, transport.timeoutMs ?? DEFAULT_EDO_TIMEOUT_MS);

	return outboundCircuitBreakerRegistry.execute<Response>(
		circuitKey,
		async (breakerSignal) => {
			const timeoutController = new AbortController();
			const timer = setTimeout(() => timeoutController.abort(), timeoutMs);
			timer.unref?.();
			const combinedSignal =
				typeof AbortSignal.any === "function"
					? AbortSignal.any([breakerSignal, timeoutController.signal])
					: timeoutController.signal;
			try {
				return await fetchImpl(normalizedUrl, {
					...init,
					redirect: "error",
					signal: combinedSignal,
				});
			} finally {
				clearTimeout(timer);
			}
		},
		{
			requestTimeoutMs: timeoutMs,
			...transport.circuitBreakerOptions,
			classifyResultFailure: (res) =>
				res.status >= 500 || res.status === 429
					? {
							failed: true,
							reason: `EDO HTTP ${res.status}`,
							statusCode: res.status,
						}
					: null,
		},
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
	const response = await executeSsrfSafeEdoRequest(circuitKey, rawUrl, init, transport);
	const maxBytes = Math.max(1024, transport.maxResponseBytes ?? DEFAULT_EDO_MAX_RESPONSE_BYTES);
	const bytes = await readResponseBytesBounded(response, maxBytes);
	return {
		ok: response.ok,
		status: response.status,
		contentType: response.headers.get("content-type"),
		bytes,
	};
}

export async function ssrfSafeEdoFetch(
	providerCode: EdoProviderCode,
	circuitKey: string,
	rawUrl: string,
	init: Omit<RequestInit, "signal" | "redirect">,
	transport: EdoHttpTransportOptions = {},
): Promise<{ ok: boolean; status: number; data: Record<string, unknown>; rawText: string }> {
	const response = await executeSsrfSafeEdoRequest(circuitKey, rawUrl, init, transport);
	const maxBytes = Math.max(1024, transport.maxResponseBytes ?? DEFAULT_EDO_MAX_RESPONSE_BYTES);
	const bytes = await readResponseBytesBounded(response, maxBytes);
	const rawText = new TextDecoder("utf-8", { fatal: false }).decode(bytes);
	let data: Record<string, unknown> = {};
	if (rawText.trim().startsWith("{")) {
		try {
			const parsed: unknown = JSON.parse(rawText);
			if (isPlainRecord(parsed)) {
				data = parsed;
			}
		} catch (err: unknown) {
			logger.warn(
				{ providerCode, status: response.status, err: safeLogError(err) },
				"Non-JSON response from EDO gateway",
			);
		}
	}

	return {
		ok: response.ok,
		status: response.status,
		data,
		rawText,
	};
}
