/**
 * crptMarkingService.ts — Chestny Znak Permissive Mode Validation (PP RF 1944, Tag 1260) (H3)
 *
 * Strictly executes CDN / Local Module HTTP calls OUTSIDE PG transactions,
 * falls back to local CRPT module on >=1500ms CDN timeout, and records audit trail in `fiscal_marking_checks`.
 */

import crypto from "node:crypto";
import type {
	CrptCheckMode,
	CrptMarkingValidationRequest,
	CrptMarkingValidationResponse,
	CrptSingleCodeValidationResult,
} from "@dental/shared";
import { eq } from "drizzle-orm";
import { withTenantReadCtx, withTenantWriteCtx } from "../../db/rls.js";
import * as schema from "../../db/schema.js";
import { BoundedTtlMap } from "../../lib/boundedTtlMap.js";
import { createApiLogger } from "../../observability/index.js";

const logger = createApiLogger("crptMarkingService");

// Official CRPT True API CDN discovery (PP RF 1944, markirovka.ru / cdn.crpt.ru)
const DEFAULT_CRPT_CDN_INFO_URL = "https://cdn.crpt.ru/api/v4/true-api/cdn/info";
const CRPT_CODES_CHECK_PATH = "/api/v4/true-api/codes/check";
const CRPT_CDN_CACHE_TTL_MS = 6 * 60 * 60 * 1000;
const ALLOWED_CRPT_HOST_SUFFIXES = [".crpt.ru", ".crptech.ru"] as const;

const crptCdnHostsCache = new BoundedTtlMap<string, readonly string[]>({
	maxEntries: 16,
	ttlMs: CRPT_CDN_CACHE_TTL_MS,
});

export function clearCrptCdnCacheForTests(): void {
	crptCdnHostsCache.clear();
}

export interface CrptValidationServiceOptions {
	readonly cdnBaseUrl?: string | undefined;
	readonly cdnInfoUrl?: string | undefined;
	readonly localModuleUrl?: string | undefined;
	readonly cdnToken?: string | undefined;
	readonly timeoutMs?: number | undefined;
	readonly fetchFn?: typeof fetch | undefined;
	readonly countryCode?: string | undefined;
}

function sha256Hex(val: string): string {
	return crypto.createHash("sha256").update(val, "utf8").digest("hex");
}

function isPlainRecord(val: unknown): val is Record<string, unknown> {
	return Boolean(val) && typeof val === "object" && !Array.isArray(val);
}

interface RawCrptCodeCheckItem {
	readonly cis: string;
	readonly valid: boolean;
	readonly verified: boolean;
	readonly found: boolean;
	readonly realizable: boolean;
	readonly utilized: boolean;
	readonly isBlocked: boolean;
	readonly isExpired: boolean;
	readonly errorMessage?: string | undefined;
}

function isAllowedCrptCdnHostUrl(rawHost: string): string | null {
	const trimmed = rawHost.trim();
	if (!URL.canParse(trimmed)) {
		return null;
	}
	const parsed = new URL(trimmed);
	if (parsed.protocol !== "https:") return null;
	if (parsed.username || parsed.password) return null;
	if (parsed.port && parsed.port !== "443") return null;
	const hostname = parsed.hostname.toLowerCase();
	const allowed =
		hostname === "cdn.crpt.ru" ||
		ALLOWED_CRPT_HOST_SUFFIXES.some((suffix) => hostname.endsWith(suffix));
	if (!allowed) return null;
	return `https://${hostname}`;
}

async function discoverCrptCdnCheckUrls(params: {
	readonly cdnInfoUrl: string;
	readonly token?: string | undefined;
	readonly timeoutMs: number;
	readonly fetchFn: typeof fetch;
}): Promise<readonly string[]> {
	const cacheKey = `${params.cdnInfoUrl}|${params.token ? sha256Hex(params.token).slice(0, 12) : "anon"}`;
	const cached = crptCdnHostsCache.get(cacheKey);
	if (cached && cached.length > 0) {
		return cached;
	}

	const controller = new AbortController();
	const timer = setTimeout(() => controller.abort(), params.timeoutMs);
	timer.unref?.();
	try {
		const headers: Record<string, string> = {
			"Content-Type": "application/json",
			Accept: "application/json",
		};
		if (params.token) {
			headers["X-API-KEY"] = params.token;
		}
		const resp = await params.fetchFn(params.cdnInfoUrl, {
			method: "GET",
			headers,
			redirect: "error",
			signal: controller.signal,
		});
		if (!resp.ok) {
			throw new Error(`CRPT cdn/info HTTP ${resp.status}`);
		}
		const jsonRaw: unknown = await resp.json();
		if (!isPlainRecord(jsonRaw) || !Array.isArray(jsonRaw.hosts)) {
			throw new Error("Invalid JSON envelope from CRPT cdn/info");
		}
		const discovered: string[] = [];
		for (const entry of jsonRaw.hosts) {
			if (!isPlainRecord(entry) || typeof entry.host !== "string") continue;
			const safeOrigin = isAllowedCrptCdnHostUrl(entry.host);
			if (!safeOrigin) {
				logger.warn(
					{ rejectedHost: entry.host },
					"CRPT cdn/info returned disallowed host; skipped by SSRF allowlist",
				);
				continue;
			}
			const url = `${safeOrigin}${CRPT_CODES_CHECK_PATH}`;
			if (!discovered.includes(url)) {
				discovered.push(url);
			}
		}
		if (discovered.length === 0) {
			throw new Error("CRPT cdn/info returned no valid CDN hosts");
		}
		crptCdnHostsCache.set(cacheKey, discovered);
		return discovered;
	} finally {
		clearTimeout(timer);
	}
}

function parseCrptCodeItem(raw: unknown, fallbackCode: string): RawCrptCodeCheckItem {
	if (!isPlainRecord(raw)) {
		return {
			cis: fallbackCode,
			valid: false,
			verified: false,
			found: false,
			realizable: false,
			utilized: false,
			isBlocked: true,
			isExpired: false,
			errorMessage: "Некорректный ответ проверки кода маркировки",
		};
	}
	const cis = typeof raw.cis === "string" && raw.cis ? raw.cis : fallbackCode;
	// Fail-closed per PP RF 1944: missing/non-boolean flags MUST NOT pass as valid.
	const valid = raw.valid === true;
	const verified = raw.verified === true;
	const found = raw.found === true;
	const realizable = raw.realizable === true;
	// Official True API /codes/check JSON uses `utilised` (UK spelling); accept `utilized` too,
	// while failing closed if missing or either spelling explicitly reports false.
	const utilized =
		raw.utilized !== false &&
		raw.utilised !== false &&
		(raw.utilized === true || raw.utilised === true);
	const isBlocked =
		raw.isBlocked === true ||
		raw.sold === true ||
		!realizable ||
		!utilized;
	const expireDateRaw = typeof raw.expireDate === "string" ? raw.expireDate : undefined;
	let isExpired = raw.isExpired === true;
	if (!isExpired && expireDateRaw) {
		const expTs = Date.parse(expireDateRaw);
		if (!Number.isNaN(expTs) && expTs < Date.now()) {
			isExpired = true;
		}
	}
	const errorMessage =
		typeof raw.errorMessage === "string" && raw.errorMessage
			? raw.errorMessage
			: undefined;
	return {
		cis,
		valid,
		verified,
		found,
		realizable,
		utilized,
		isBlocked,
		isExpired,
		errorMessage,
	};
}

async function callCrptEndpoint(params: {
	readonly url: string;
	readonly codes: readonly string[];
	readonly token?: string | undefined;
	readonly timeoutMs: number;
	readonly fetchFn: typeof fetch;
}): Promise<{
	readonly reqId: string;
	readonly reqTimestamp: number;
	readonly inst?: string | undefined;
	readonly ver?: string | undefined;
	readonly items: RawCrptCodeCheckItem[];
}> {
	const controller = new AbortController();
	const timer = setTimeout(() => controller.abort(), params.timeoutMs);
	timer.unref?.();
	try {
		const headers: Record<string, string> = {
			"Content-Type": "application/json",
			Accept: "application/json",
		};
		if (params.token) {
			headers["X-API-KEY"] = params.token;
		}
		const resp = await params.fetchFn(params.url, {
			method: "POST",
			headers,
			redirect: "error",
			body: JSON.stringify({ codes: params.codes }),
			signal: controller.signal,
		});
		if (!resp.ok) {
			throw new Error(`CRPT HTTP ${resp.status}`);
		}
		const jsonRaw: unknown = await resp.json();
		if (!isPlainRecord(jsonRaw)) {
			throw new Error("Invalid JSON envelope from CRPT endpoint");
		}
		const reqId =
			typeof jsonRaw.reqId === "string" && jsonRaw.reqId
				? jsonRaw.reqId
				: crypto.randomUUID();
		const reqTimestamp =
			typeof jsonRaw.reqTimestamp === "number"
				? jsonRaw.reqTimestamp
				: Date.now();
		const inst = typeof jsonRaw.inst === "string" ? jsonRaw.inst : undefined;
		const ver = typeof jsonRaw.ver === "string" ? jsonRaw.ver : undefined;
		const rawCodes = Array.isArray(jsonRaw.codes) ? jsonRaw.codes : [];
		// Match True API results strictly by `raw.cis === c`, never by array index!
		const byCis = new Map<string, unknown>();
		for (const entry of rawCodes) {
			if (isPlainRecord(entry) && typeof entry.cis === "string" && entry.cis.length > 0) {
				byCis.set(entry.cis, entry);
			}
		}
		const items = params.codes.map((c) => {
			const matchedRaw = byCis.get(c);
			if (matchedRaw === undefined) {
				return {
					cis: c,
					valid: false,
					verified: false,
					found: false,
					realizable: false,
					utilized: false,
					isBlocked: true,
					isExpired: false,
					errorMessage: "Код маркировки отсутствует в ответе системы маркировки",
				};
			}
			return parseCrptCodeItem(matchedRaw, c);
		});
		return { reqId, reqTimestamp, inst, ver, items };
	} finally {
		clearTimeout(timer);
	}
}

export async function validateCrptMarkingCodes(
	organizationId: string,
	input: CrptMarkingValidationRequest,
	options: CrptValidationServiceOptions = {},
): Promise<CrptMarkingValidationResponse> {
	const resolvedCountry = options.countryCode?.trim()
		? options.countryCode.trim().toUpperCase()
		: await withTenantReadCtx(organizationId, async (tx) => {
				const [org] = await tx
					.select({ countryCode: schema.organizations.countryCode })
					.from(schema.organizations)
					.where(eq(schema.organizations.id, organizationId))
					.limit(1);
				return (org?.countryCode ?? "RU").trim().toUpperCase();
			});
	if (resolvedCountry !== "RU") {
		const err = new Error(
			`Проверка маркировки Честный ЗНАК доступна только для юрисдикции RU (текущая: ${resolvedCountry}).`,
		);
		Object.assign(err, { statusCode: 400, code: "CRPT_UNSUPPORTED_JURISDICTION" });
		throw err;
	}
	const timeoutMs = Math.min(1500, Math.max(200, input.timeoutMs ?? options.timeoutMs ?? 1500));
	const explicitCdnUrl =
		options.cdnBaseUrl?.trim() || process.env.DENTE_CRPT_CDN_URL?.trim() || "";
	const cdnInfoUrl =
		options.cdnInfoUrl?.trim() ||
		process.env.DENTE_CRPT_CDN_INFO_URL?.trim() ||
		DEFAULT_CRPT_CDN_INFO_URL;
	const localUrl =
		options.localModuleUrl ||
		process.env.DENTE_CRPT_LOCAL_MODULE_URL ||
		"";
	const cdnToken = options.cdnToken || process.env.DENTE_CRPT_CDN_TOKEN || undefined;
	const fetchFn = options.fetchFn ?? globalThis.fetch;

	let checkMode: CrptCheckMode = "online_cdn";
	let apiPayload: Awaited<ReturnType<typeof callCrptEndpoint>> | null = null;
	// Shared deadline prevents N * 1.5s sequential stalling across CDN mirrors + local module.
	const deadlineAt = Date.now() + timeoutMs;
	const remainingBudgetMs = (): number => deadlineAt - Date.now();

	try {
		const candidateUrls = explicitCdnUrl
			? [explicitCdnUrl]
			: await discoverCrptCdnCheckUrls({
					cdnInfoUrl,
					token: cdnToken,
					timeoutMs: Math.max(100, remainingBudgetMs()),
					fetchFn,
				});
		let lastCdnErr: unknown = null;
		for (const url of candidateUrls) {
			const budget = remainingBudgetMs();
			if (budget <= 0) {
				lastCdnErr = new Error("CRPT validation deadline exceeded before next CDN mirror");
				break;
			}
			try {
				apiPayload = await callCrptEndpoint({
					url,
					codes: input.codes,
					token: cdnToken,
					timeoutMs: budget,
					fetchFn,
				});
				lastCdnErr = null;
				break;
			} catch (err) {
				logger.warn(
					{
						organizationId,
						url,
						error: err instanceof Error ? err.message : String(err),
					},
					"CRPT CDN candidate failed, trying next mirror",
				);
				lastCdnErr = err;
			}
		}
		if (lastCdnErr !== null) {
			throw lastCdnErr;
		}
	} catch (cdnErr) {
		logger.warn(
			{
				organizationId,
				error: cdnErr instanceof Error ? cdnErr.message : String(cdnErr),
			},
			"CRPT CDN validation failed or timed out, checking local module",
		);
		if (localUrl) {
			checkMode = "local_module";
			try {
				apiPayload = await callCrptEndpoint({
					url: localUrl,
					codes: input.codes,
					token: cdnToken,
					timeoutMs: Math.max(200, Math.min(timeoutMs, remainingBudgetMs() + 300)),
					fetchFn,
				});
			} catch (localErr) {
				logger.warn(
					{
						organizationId,
						error: localErr instanceof Error ? localErr.message : String(localErr),
					},
					"CRPT local module also unavailable",
				);
			}
		}
	}

	const results: CrptSingleCodeValidationResult[] = input.codes.map((code) => {
		const reqId = apiPayload?.reqId ?? crypto.randomUUID();
		const reqTimestamp = apiPayload?.reqTimestamp ?? Date.now();
		const matched = apiPayload?.items.find((item) => item.cis === code);
		let isAllowed = false;
		let blockReason: string | null = null;

		if (!apiPayload || !matched) {
			// Emergency offline bypass only if explicitly allowed; by default report unverified
			isAllowed = false;
			blockReason = "Сервер проверки маркировки и локальный модуль временно недоступны";
		} else if (!matched.found) {
			isAllowed = false;
			blockReason = matched.errorMessage || "Код маркировки не найден в системе маркировки";
		} else if (!matched.valid || !matched.verified) {
			isAllowed = false;
			blockReason = matched.errorMessage || "Код маркировки не прошёл криптопроверку";
		} else if (matched.isExpired) {
			isAllowed = false;
			blockReason = "Срок годности маркированного товара истёк";
		} else if (!matched.realizable) {
			isAllowed = false;
			blockReason = matched.errorMessage || "Товар не введён в оборот в системе маркировки";
		} else if (!matched.utilized) {
			isAllowed = false;
			blockReason = matched.errorMessage || "По коду маркировки не передан отчёт о нанесении";
		} else if (matched.isBlocked) {
			isAllowed = false;
			blockReason = matched.errorMessage || "Продажа товара с этим кодом заблокирована или код уже выбыт";
		} else {
			isAllowed = true;
			blockReason = null;
		}

		const industryParts = [`UUID=${reqId}`, `Time=${reqTimestamp}`];
		if (apiPayload?.inst) industryParts.push(`Inst=${apiPayload.inst}`);
		if (apiPayload?.ver) industryParts.push(`Ver=${apiPayload.ver}`);

		return {
			code,
			kizSha256: sha256Hex(code),
			reqId,
			reqTimestamp,
			checkMode,
			isAllowed,
			blockReason,
			...(apiPayload?.inst ? { inst: apiPayload.inst } : {}),
			...(apiPayload?.ver ? { ver: apiPayload.ver } : {}),
			tag1260: {
				fois: "030",
				date: "2023-11-21",
				number: "1944",
				industryAttribute: industryParts.join("&"),
			},
		};
	});

	await withTenantWriteCtx(organizationId, async (tx) => {
		await tx.insert(schema.fiscalMarkingChecks).values(
			results.map((item) => ({
				organizationId,
				fiscalQueueId: input.fiscalQueueId ?? null,
				kizSha256: item.kizSha256,
				reqId: item.reqId,
				reqTimestamp: BigInt(Math.trunc(item.reqTimestamp)),
				checkMode: item.checkMode,
				isAllowed: item.isAllowed,
				blockReason: item.blockReason,
				tag1260Json: { ...item.tag1260 },
			})),
		);
	});

	return {
		allAllowed: results.every((r) => r.isAllowed),
		results,
	};
}
