import { validateExternalHttpUrl } from "../../../ai/c1c4/ssrfEgressGuard.js";
import { outboundCircuitBreakerRegistry } from "../../../lib/outboundCircuitBreaker.js";
import { createApiLogger, safeLogError } from "../../../observability/index.js";
import {
	EdoDocumentError,
	type EdoHttpTransportOptions,
	type EdoProviderCode,
} from "./edoTypes.js";

const logger = createApiLogger("edoHttpTransport");
const DEFAULT_EDO_TIMEOUT_MS = 10_000;

export function isPlainRecord(val: unknown): val is Record<string, unknown> {
	return Boolean(val) && typeof val === "object" && !Array.isArray(val);
}

export function readStr(rec: Record<string, unknown>, key: string): string | undefined {
	const v = rec[key];
	return typeof v === "string" && v.trim().length > 0 ? v.trim() : undefined;
}

export async function ssrfSafeEdoFetch(
	providerCode: EdoProviderCode,
	circuitKey: string,
	rawUrl: string,
	init: Omit<RequestInit, "signal" | "redirect">,
	transport: EdoHttpTransportOptions = {},
): Promise<{ ok: boolean; status: number; data: Record<string, unknown>; rawText: string }> {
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
	const fetchImpl = transport.fetchFn ?? globalThis.fetch;
	const timeoutMs = Math.max(500, transport.timeoutMs ?? DEFAULT_EDO_TIMEOUT_MS);

	const response = await outboundCircuitBreakerRegistry.execute<Response>(
		circuitKey,
		async (breakerSignal) => {
			const timeoutController = new AbortController();
			const timer = setTimeout(() => timeoutController.abort(), timeoutMs);
			const combinedSignal =
				typeof AbortSignal.any === "function"
					? AbortSignal.any([breakerSignal, timeoutController.signal])
					: timeoutController.signal;
			try {
				return await fetchImpl(urlCheck.normalizedUrl ?? rawUrl, {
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

	const rawText = await response.text();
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
