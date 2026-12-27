/**
 * caldavClient.ts — SSRF-Safe CalDAV HTTP Client (RFC 4791 / RFC 6578, W52 / H-26).
 *
 * Implements:
 * - Strict SSRF protection via `validateExternalHttpUrl` (blocks 169.254.169.254, private CIDRs, loopback unless `allowTestLoopback`)
 * - `AbortController` timeout <= 10s + `redirect: "error"` + `OutboundCircuitBreaker`
 * - `PROPFIND` (CTag & sync-token discovery)
 * - `REPORT` (`sync-collection` delta pull or `calendar-query` time-range)
 * - `PUT` with `If-Match` / `If-None-Match` ETag concurrency control (`412 Precondition Failed`)
 * - `DELETE` with optional `If-Match` ETag
 */

import { escapeXml } from "@dental/shared/cda";
import { validateExternalHttpUrl } from "../../ai/c1c4/ssrfEgressGuard.js";
import { outboundCircuitBreakerRegistry } from "../../lib/outboundCircuitBreaker.js";
import { createApiLogger, safeLogError } from "../../observability/index.js";
import {
	isProviderAuthFailure,
	isTimeoutOrAbortError,
} from "../../routes/integrations/integrationAuthHealth.js";
import {
	parseInboundCaldavIcsEvents,
	type ParsedInboundCaldavEvent,
} from "./icalGenerator.js";

const logger = createApiLogger("caldavClient");
const DEFAULT_CALDAV_TIMEOUT_MS = 10_000;

export type CaldavAuthConfig =
	| {
			readonly kind: "basic";
			readonly username: string;
			readonly password: string;
	  }
	| {
			readonly kind: "bearer";
			readonly accessToken: string;
	  };

export interface CaldavTransportOptions {
	readonly fetchFn?: typeof fetch | undefined;
	readonly timeoutMs?: number | undefined;
	readonly allowTestLoopback?: boolean | undefined;
	readonly explicitAllowedHosts?: readonly string[] | undefined;
}

export class CaldavGatewayError extends Error {
	readonly code:
		| "CALDAV_SSRF_BLOCKED"
		| "CALDAV_ETAG_CONFLICT"
		| "CALDAV_AUTH_FAILED"
		| "CALDAV_TIMEOUT"
		| "CALDAV_HTTP_ERROR"
		| "CALDAV_INVALID_RESPONSE"
		| "CALDAV_SECRET_DECRYPT_FAILED";
	readonly statusCode: number;

	constructor(
		code: CaldavGatewayError["code"],
		message: string,
		statusCode = 502,
	) {
		super(message);
		this.name = "CaldavGatewayError";
		this.code = code;
		this.statusCode = statusCode;
	}
}

export interface CaldavCollectionMetadata {
	readonly ok: boolean;
	readonly status: number;
	readonly ctag?: string | undefined;
	readonly syncToken?: string | undefined;
	readonly displayName?: string | undefined;
}

export interface CaldavPutResult {
	readonly href: string;
	readonly etag?: string | undefined;
	readonly status: number;
}

export interface CaldavReportResult {
	readonly syncToken?: string | undefined;
	readonly events: readonly ParsedInboundCaldavEvent[];
	readonly deletedHrefs: readonly string[];
}

function buildAuthHeader(auth: CaldavAuthConfig): string {
	if (auth.kind === "bearer") {
		return `Bearer ${auth.accessToken.trim()}`;
	}
	const token = Buffer.from(
		`${auth.username.trim()}:${auth.password}`,
		"utf8",
	).toString("base64");
	return `Basic ${token}`;
}

function normalizeEtag(raw: string | null | undefined): string | undefined {
	if (!raw) return undefined;
	const cleaned = raw.trim();
	return cleaned.length > 0 ? cleaned : undefined;
}

function resolveEventResourceUrl(calendarUrl: string, uid: string): string {
	const base = calendarUrl.endsWith("/") ? calendarUrl : `${calendarUrl}/`;
	const safeSlug = encodeURIComponent(uid.replace(/[^a-zA-Z0-9@._-]/g, "_"));
	return `${base}${safeSlug}.ics`;
}

function decodeXmlEntities(raw: string): string {
	return raw
		.replace(/&lt;/g, "<")
		.replace(/&gt;/g, ">")
		.replace(/&amp;/g, "&")
		.replace(/&quot;/g, '"')
		.replace(/&apos;/g, "'")
		.replace(/&#13;/g, "\r")
		.replace(/&#10;/g, "\n");
}

function extractFirstTagText(xml: string, localTagName: string): string | undefined {
	const escaped = localTagName.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
	const re = new RegExp(
		`<(?:[a-zA-Z0-9_-]+:)?${escaped}(?:\\s[^>]*)?>([\\s\\S]*?)<\\/(?:[a-zA-Z0-9_-]+:)?${escaped}>`,
		"i",
	);
	const match = re.exec(xml);
	if (!match?.[1]) return undefined;
	const text = decodeXmlEntities(match[1]).trim();
	return text.length > 0 ? text : undefined;
}

function extractAllBlocks(xml: string, localTagName: string): string[] {
	const escaped = localTagName.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
	const re = new RegExp(
		`<(?:[a-zA-Z0-9_-]+:)?${escaped}(?:\\s[^>]*)?>([\\s\\S]*?)<\\/(?:[a-zA-Z0-9_-]+:)?${escaped}>`,
		"gi",
	);
	const out: string[] = [];
	let match = re.exec(xml);
	while (match !== null) {
		if (match[1]) out.push(match[1]);
		match = re.exec(xml);
	}
	return out;
}

export function parseCaldavMultistatusXml(
	xmlText: string,
	defaultTimezone: string,
): CaldavReportResult {
	const syncToken = extractFirstTagText(xmlText, "sync-token");
	const responses = extractAllBlocks(xmlText, "response");
	const events: ParsedInboundCaldavEvent[] = [];
	const deletedHrefs: string[] = [];

	for (const respBlock of responses) {
		const href = extractFirstTagText(respBlock, "href");
		const statusText = extractFirstTagText(respBlock, "status") ?? "";
		if (statusText.includes("404") && href) {
			deletedHrefs.push(href);
			continue;
		}

		const etag = normalizeEtag(extractFirstTagText(respBlock, "getetag"));
		const calData = extractFirstTagText(respBlock, "calendar-data");
		if (!calData) continue;

		const parsed = parseInboundCaldavIcsEvents(calData, defaultTimezone, {
			etag,
			href,
		});
		events.push(...parsed);
	}

	return {
		...(syncToken ? { syncToken } : {}),
		events,
		deletedHrefs,
	};
}

export async function ssrfSafeCaldavFetch(
	circuitKey: string,
	rawUrl: string,
	init: Omit<RequestInit, "signal" | "redirect">,
	transport: CaldavTransportOptions = {},
): Promise<{
	readonly ok: boolean;
	readonly status: number;
	readonly text: string;
	readonly etag?: string | undefined;
}> {
	const check = await validateExternalHttpUrl(rawUrl, {
		allowPrivateLan: transport.allowTestLoopback === true,
		explicitAllowedHosts: transport.explicitAllowedHosts,
	});
	if (!check.valid || !check.normalizedUrl) {
		throw new CaldavGatewayError(
			"CALDAV_SSRF_BLOCKED",
			check.error ?? "Адрес CalDAV-сервера заблокирован политикой SSRF.",
			403,
		);
	}

	const fetchImpl = transport.fetchFn ?? globalThis.fetch;
	const timeoutMs = Math.min(
		DEFAULT_CALDAV_TIMEOUT_MS,
		Math.max(500, transport.timeoutMs ?? DEFAULT_CALDAV_TIMEOUT_MS),
	);

	let response: Response;
	try {
		response = await outboundCircuitBreakerRegistry.execute<Response>(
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
					return await fetchImpl(check.normalizedUrl ?? rawUrl, {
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
				classifyResultFailure: (res) =>
					res.status >= 500 || res.status === 429
						? {
								failed: true,
								reason: `CalDAV HTTP ${res.status}`,
								statusCode: res.status,
							}
						: null,
			},
		);
	} catch (err: unknown) {
		if (err instanceof CaldavGatewayError) {
			throw err;
		}
		if (isTimeoutOrAbortError(err)) {
			throw new CaldavGatewayError(
				"CALDAV_TIMEOUT",
				"Сервер календаря не ответил вовремя. Проверьте подключение и повторите попытку.",
				504,
			);
		}
		throw new CaldavGatewayError(
			"CALDAV_HTTP_ERROR",
			"Не удалось связаться с сервером календаря. Проверьте сеть и повторите попытку.",
			502,
		);
	}

	const text = await response.text();
	const etag = normalizeEtag(response.headers.get("etag"));
	return {
		ok: response.ok,
		status: response.status,
		text,
		...(etag ? { etag } : {}),
	};
}

export class CaldavClient {
	private readonly authHeader: string;
	private readonly calendarUrl: string;
	private readonly circuitKey: string;
	private readonly transport: CaldavTransportOptions;

	constructor(params: {
		readonly organizationId: string;
		readonly calendarUrl: string;
		readonly auth: CaldavAuthConfig;
		readonly transport?: CaldavTransportOptions | undefined;
	}) {
		this.calendarUrl = params.calendarUrl.trim();
		this.authHeader = buildAuthHeader(params.auth);
		this.circuitKey = `caldav:${params.organizationId}`;
		this.transport = params.transport ?? {};
	}

	async propfindCollection(): Promise<CaldavCollectionMetadata> {
		const bodyXml = [
			'<?xml version="1.0" encoding="utf-8"?>',
			'<d:propfind xmlns:d="DAV:" xmlns:cs="http://calendarserver.org/ns/">',
			"  <d:prop>",
			"    <d:displayname/>",
			"    <d:sync-token/>",
			"    <cs:getctag/>",
			"  </d:prop>",
			"</d:propfind>",
		].join("\n");

		const res = await ssrfSafeCaldavFetch(
			this.circuitKey,
			this.calendarUrl,
			{
				method: "PROPFIND",
				headers: {
					Authorization: this.authHeader,
					Depth: "0",
					"Content-Type": "application/xml; charset=utf-8",
				},
				body: bodyXml,
			},
			this.transport,
		);

		if (isProviderAuthFailure(res.status, res.text)) {
			throw new CaldavGatewayError(
				"CALDAV_AUTH_FAILED",
				"Доступ к внешнему календарю истёк или был отозван. Подключите календарь заново.",
				res.status === 403 ? 403 : 401,
			);
		}
		if (!res.ok && res.status !== 207) {
			throw new CaldavGatewayError(
				"CALDAV_HTTP_ERROR",
				`CalDAV PROPFIND вернул HTTP ${res.status}.`,
				res.status >= 400 && res.status < 500 ? res.status : 502,
			);
		}

		return {
			ok: true,
			status: res.status,
			ctag: extractFirstTagText(res.text, "getctag"),
			syncToken: extractFirstTagText(res.text, "sync-token"),
			displayName: extractFirstTagText(res.text, "displayname"),
		};
	}

	async putEvent(params: {
		readonly uid: string;
		readonly icsBody: string;
		readonly ifMatchEtag?: string | undefined;
		readonly ifNoneMatchCreateOnly?: boolean | undefined;
	}): Promise<CaldavPutResult> {
		const eventUrl = resolveEventResourceUrl(this.calendarUrl, params.uid);
		const headers: Record<string, string> = {
			Authorization: this.authHeader,
			"Content-Type": "text/calendar; charset=utf-8",
		};
		if (params.ifMatchEtag) {
			headers["If-Match"] = params.ifMatchEtag;
		} else if (params.ifNoneMatchCreateOnly) {
			headers["If-None-Match"] = "*";
		}

		const res = await ssrfSafeCaldavFetch(
			this.circuitKey,
			eventUrl,
			{
				method: "PUT",
				headers,
				body: params.icsBody,
			},
			this.transport,
		);

		if (res.status === 412) {
			throw new CaldavGatewayError(
				"CALDAV_ETAG_CONFLICT",
				`Конфликт версий ETag при обновлении события ${params.uid} в CalDAV (412 Precondition Failed).`,
				412,
			);
		}
		if (isProviderAuthFailure(res.status, res.text)) {
			throw new CaldavGatewayError(
				"CALDAV_AUTH_FAILED",
				"Доступ к внешнему календарю истёк или был отозван. Подключите календарь заново.",
				res.status === 403 ? 403 : 401,
			);
		}
		if (!res.ok && res.status !== 201 && res.status !== 204) {
			throw new CaldavGatewayError(
				"CALDAV_HTTP_ERROR",
				`CalDAV PUT вернул HTTP ${res.status}.`,
				res.status >= 400 && res.status < 500 ? res.status : 502,
			);
		}

		return {
			href: eventUrl,
			etag: res.etag,
			status: res.status,
		};
	}

	async deleteEvent(params: {
		readonly uid: string;
		readonly ifMatchEtag?: string | undefined;
	}): Promise<{ readonly status: number }> {
		const eventUrl = resolveEventResourceUrl(this.calendarUrl, params.uid);
		const headers: Record<string, string> = {
			Authorization: this.authHeader,
		};
		if (params.ifMatchEtag) {
			headers["If-Match"] = params.ifMatchEtag;
		}

		const res = await ssrfSafeCaldavFetch(
			this.circuitKey,
			eventUrl,
			{
				method: "DELETE",
				headers,
			},
			this.transport,
		);

		if (res.status === 412) {
			throw new CaldavGatewayError(
				"CALDAV_ETAG_CONFLICT",
				`Конфликт ETag при удалении события ${params.uid} в CalDAV.`,
				412,
			);
		}
		if (isProviderAuthFailure(res.status, res.text)) {
			throw new CaldavGatewayError(
				"CALDAV_AUTH_FAILED",
				"Доступ к внешнему календарю истёк или был отозван. Подключите календарь заново.",
				res.status === 403 ? 403 : 401,
			);
		}
		if (!res.ok && res.status !== 404) {
			throw new CaldavGatewayError(
				"CALDAV_HTTP_ERROR",
				`CalDAV DELETE вернул HTTP ${res.status}.`,
				res.status >= 400 && res.status < 500 ? res.status : 502,
			);
		}
		return { status: res.status };
	}

	async reportEvents(params: {
		readonly defaultTimezone: string;
		readonly syncToken?: string | undefined;
		readonly fromIsoUtc?: string | undefined;
		readonly toIsoUtc?: string | undefined;
	}): Promise<CaldavReportResult> {
		const bodyXml = params.syncToken
			? [
					'<?xml version="1.0" encoding="utf-8"?>',
					'<d:sync-collection xmlns:d="DAV:" xmlns:c="urn:ietf:params:xml:ns:caldav">',
					`  <d:sync-token>${escapeXml(params.syncToken)}</d:sync-token>`,
					"  <d:sync-level>1</d:sync-level>",
					"  <d:prop>",
					"    <d:getetag/>",
					"    <c:calendar-data/>",
					"  </d:prop>",
					"</d:sync-collection>",
				].join("\n")
			: [
					'<?xml version="1.0" encoding="utf-8"?>',
					'<c:calendar-query xmlns:d="DAV:" xmlns:c="urn:ietf:params:xml:ns:caldav">',
					"  <d:prop>",
					"    <d:getetag/>",
					"    <c:calendar-data/>",
					"  </d:prop>",
					"  <c:filter>",
					'    <c:comp-filter name="VCALENDAR">',
					'      <c:comp-filter name="VEVENT">',
					...(params.fromIsoUtc && params.toIsoUtc
						? [
								`        <c:time-range start="${escapeXml(params.fromIsoUtc)}" end="${escapeXml(params.toIsoUtc)}"/>`,
							]
						: []),
					"      </c:comp-filter>",
					"    </c:comp-filter>",
					"  </c:filter>",
					"</c:calendar-query>",
				].join("\n");

		try {
			const res = await ssrfSafeCaldavFetch(
				this.circuitKey,
				this.calendarUrl,
				{
					method: "REPORT",
					headers: {
						Authorization: this.authHeader,
						Depth: params.syncToken ? "0" : "1",
						"Content-Type": "application/xml; charset=utf-8",
					},
					body: bodyXml,
				},
				this.transport,
			);

			if (isProviderAuthFailure(res.status, res.text)) {
				throw new CaldavGatewayError(
					"CALDAV_AUTH_FAILED",
					"Доступ к внешнему календарю истёк или был отозван. Подключите календарь заново.",
					res.status === 403 ? 403 : 401,
				);
			}
			if (!res.ok && res.status !== 207) {
				throw new CaldavGatewayError(
					"CALDAV_HTTP_ERROR",
					`CalDAV REPORT вернул HTTP ${res.status}.`,
					res.status >= 400 && res.status < 500 ? res.status : 502,
				);
			}

			return parseCaldavMultistatusXml(res.text, params.defaultTimezone);
		} catch (err: unknown) {
			if (err instanceof CaldavGatewayError) throw err;
			logger.warn(
				{ calendarUrl: this.calendarUrl, err: safeLogError(err) },
				"CalDAV REPORT request failed",
			);
			throw new CaldavGatewayError(
				"CALDAV_HTTP_ERROR",
				err instanceof Error ? err.message : "Ошибка CalDAV REPORT.",
				502,
			);
		}
	}
}
