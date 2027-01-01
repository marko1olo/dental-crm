/**
 * @file hwAgentClient.ts
 * @description Типизированный loopback HTTP-клиент к локальному Electron dente-hw-agent (`DENTE_HW_AGENT_URL`).
 */

import { combineAbortSignals } from "../../../lib/outboundCircuitBreaker.js";
import { isPlainRecord } from "../../../lib/safeHttpJson.js";
import { aiLogger } from "../../aiLogger.js";

const DEFAULT_HW_AGENT_TIMEOUT_MS = 20_000;
const LOOPBACK_HOSTS = new Set(["127.0.0.1", "localhost", "::1", "[::1]"]);

export interface HwAgentConfig {
	readonly baseUrl: string;
	readonly token: string;
	readonly osControlToken?: string | undefined;
}

export type HwAgentResult<T = Record<string, unknown>> =
	| {
			readonly ok: true;
			readonly status: number;
			readonly data: T;
	  }
	| {
			readonly ok: false;
			readonly status: number;
			readonly code:
				| "DESKTOP_AGENT_UNREACHABLE"
				| "DESKTOP_AGENT_UNAUTHORIZED"
				| "DESKTOP_AGENT_INVALID_URL"
				| "DESKTOP_AGENT_ERROR";
			readonly error: string;
	  };

export function resolveHwAgentConfig(): HwAgentConfig | null {
	const rawUrl = process.env.DENTE_HW_AGENT_URL?.trim();
	const token = process.env.DENTE_HW_AGENT_TOKEN?.trim() || "";
	const osControlToken = process.env.DENTE_OS_CONTROL_TOKEN?.trim() || undefined;
	if (!rawUrl || (!token && !osControlToken)) return null;
	return {
		baseUrl: rawUrl.replace(/\/+$/, ""),
		token,
		...(osControlToken ? { osControlToken } : {}),
	};
}

function isOsControlRoute(routePath: string): boolean {
	try {
		const parsed = new URL(routePath.startsWith("/") ? routePath : `/${routePath}`, "http://127.0.0.1");
		const pathname = parsed.pathname.replace(/\/+/g, "/");
		return pathname === "/api/os" || pathname.startsWith("/api/os/");
	} catch {
		const normalized = routePath.startsWith("/") ? routePath : `/${routePath}`;
		return normalized === "/api/os" || normalized.startsWith("/api/os/");
	}
}

export function isHwAgentConfigured(): boolean {
	return resolveHwAgentConfig() !== null;
}

function validateLoopbackBaseUrl(baseUrl: string): URL | null {
	try {
		const parsed = new URL(baseUrl);
		if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return null;
		if (!LOOPBACK_HOSTS.has(parsed.hostname.toLowerCase())) return null;
		return parsed;
	} catch (err: unknown) {
		aiLogger.warn("HwAgentClient", "Invalid hw-agent base URL", err, { baseUrl });
		return null;
	}
}

export async function requestHwAgent(
	method: "GET" | "POST",
	routePath: string,
	body?: Record<string, unknown>,
	options?: {
		readonly timeoutMs?: number | undefined;
		readonly signal?: AbortSignal | undefined;
		readonly configOverride?: HwAgentConfig | null | undefined;
	},
): Promise<HwAgentResult<Record<string, unknown>>>;
export async function requestHwAgent<T extends Record<string, unknown>>(
	method: "GET" | "POST",
	routePath: string,
	body: Record<string, unknown> | undefined,
	options: {
		readonly timeoutMs?: number | undefined;
		readonly signal?: AbortSignal | undefined;
		readonly configOverride?: HwAgentConfig | null | undefined;
		readonly parse: (raw: Record<string, unknown>) => T | null;
	},
): Promise<HwAgentResult<T>>;
export async function requestHwAgent<T extends Record<string, unknown> = Record<string, unknown>>(
	method: "GET" | "POST",
	routePath: string,
	body?: Record<string, unknown>,
	options?: {
		readonly timeoutMs?: number | undefined;
		readonly signal?: AbortSignal | undefined;
		readonly configOverride?: HwAgentConfig | null | undefined;
		readonly parse?: ((raw: Record<string, unknown>) => T | null) | undefined;
	},
): Promise<HwAgentResult<T | Record<string, unknown>>> {
	const cfg = options?.configOverride !== undefined ? options.configOverride : resolveHwAgentConfig();
	if (!cfg) {
		return {
			ok: false,
			status: 0,
			code: "DESKTOP_AGENT_UNREACHABLE",
			error: "Локальный агент оборудования и управления ПК (DENTE Desktop) не подключён.",
		};
	}

	const parsedBase = validateLoopbackBaseUrl(cfg.baseUrl);
	if (!parsedBase) {
		return {
			ok: false,
			status: 0,
			code: "DESKTOP_AGENT_INVALID_URL",
			error: "Адрес локального агента должен указывать только на localhost/127.0.0.1.",
		};
	}

	const requiresOsToken = isOsControlRoute(routePath);
	const selectedToken = requiresOsToken ? (cfg.osControlToken?.trim() || "") : cfg.token.trim();
	if (!selectedToken) {
		return {
			ok: false,
			status: 403,
			code: "DESKTOP_AGENT_UNAUTHORIZED",
			error: requiresOsToken
				? "Управление операционной системой отключено на этом рабочем месте."
				: "Не задан ключ доступа локального агента оборудования.",
		};
	}

	const targetUrl = new URL(routePath.startsWith("/") ? routePath : `/${routePath}`, parsedBase);
	const timeoutMs = Math.max(500, Math.min(30_000, options?.timeoutMs ?? DEFAULT_HW_AGENT_TIMEOUT_MS));
	const { signal: effectiveSignal, cleanup: cleanupAbort } = combineAbortSignals(
		timeoutMs,
		options?.signal,
	);

	try {
		const headers: Record<string, string> = {
			...(requiresOsToken
				? { "X-Dente-Os-Token": selectedToken }
				: { "X-Dente-Agent-Token": selectedToken }),
			Accept: "application/json",
		};
		if (method === "POST") {
			headers["Content-Type"] = "application/json";
		}

		const res = await fetch(targetUrl.toString(), {
			method,
			headers,
			...(method === "POST" ? { body: JSON.stringify(body ?? {}) } : {}),
			signal: effectiveSignal,
		});

		let parsed: unknown = null;
		const rawText = await res.text();
		if (rawText.trim().length > 0) {
			try {
				parsed = JSON.parse(rawText);
			} catch (parseErr: unknown) {
				aiLogger.warn("HwAgentClient", "Malformed JSON from local hw-agent", parseErr, { routePath });
				parsed = null;
			}
		}

		if (res.status === 401 || res.status === 403) {
			return {
				ok: false,
				status: res.status,
				code: "DESKTOP_AGENT_UNAUTHORIZED",
				error: "Локальный агент отклонил запрос: проверьте пару авторизации приложения.",
			};
		}

		if (!res.ok) {
			const msg =
				isPlainRecord(parsed) && typeof parsed.error === "string"
					? parsed.error
					: isPlainRecord(parsed) && typeof parsed.message === "string"
						? parsed.message
						: `Локальный агент вернул ошибку (код ${res.status}).`;
			return {
				ok: false,
				status: res.status,
				code: "DESKTOP_AGENT_ERROR",
				error: msg,
			};
		}

		if (!isPlainRecord(parsed)) {
			return {
				ok: false,
				status: res.status,
				code: "DESKTOP_AGENT_ERROR",
				error: "Локальный агент вернул некорректный формат ответа.",
			};
		}

		if (!options?.parse) {
			return {
				ok: true,
				status: res.status,
				data: { ...parsed },
			};
		}

		const validated = options.parse(parsed);
		if (validated === null) {
			return {
				ok: false,
				status: res.status,
				code: "DESKTOP_AGENT_ERROR",
				error: "Локальный агент вернул ответ, не прошедший проверку структуры.",
			};
		}
		return {
			ok: true,
			status: res.status,
			data: validated,
		};
	} catch (err: unknown) {
		aiLogger.warn("HwAgentClient", `Request to local hw-agent failed (${method} ${routePath})`, err);
		const msg = err instanceof Error ? err.message : String(err);
		return {
			ok: false,
			status: 0,
			code: "DESKTOP_AGENT_UNREACHABLE",
			error: `Не удалось связаться с локальным агентом DENTE Desktop: ${msg}`,
		};
	} finally {
		cleanupAbort();
	}
}
