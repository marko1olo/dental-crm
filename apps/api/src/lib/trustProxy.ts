/**
 * Unified reverse-proxy trust resolution (SSOT for Fastify, implant passport QR,
 * and whitelabel origin builders).
 *
 * Precedence:
 *   1. `TRUST_PROXY` (explicit canonical variable)
 *   2. `DENTE_TRUST_PROXY` (legacy fallback when `TRUST_PROXY` is unset or blank)
 *
 * Fail-closed invariants:
 *   - Unrecognized non-empty values log a warning and return `false` without
 *     silently falling through to a permissive legacy flag.
 *   - Conflicting valid values log a warning and honor `TRUST_PROXY`.
 */

export interface TrustProxyLogger {
	warn: (obj: Record<string, unknown>, msg: string) => void;
}

type ParsedTrustProxyValue =
	| { readonly kind: "unset" }
	| { readonly kind: "valid"; readonly enabled: boolean }
	| { readonly kind: "invalid"; readonly raw: string };

function parseTrustProxyValue(raw: string | undefined): ParsedTrustProxyValue {
	if (raw === undefined) {
		return { kind: "unset" };
	}
	const trimmed = raw.trim();
	if (trimmed === "") {
		return { kind: "unset" };
	}
	const normalized = trimmed.toLowerCase();
	if (normalized === "1" || normalized === "true") {
		return { kind: "valid", enabled: true };
	}
	if (normalized === "0" || normalized === "false") {
		return { kind: "valid", enabled: false };
	}
	return { kind: "invalid", raw: trimmed };
}

export function isTrustProxyEnabled(
	env: NodeJS.ProcessEnv = process.env,
	logger?: TrustProxyLogger,
): boolean {
	const primary = parseTrustProxyValue(env.TRUST_PROXY);
	const legacy = parseTrustProxyValue(env.DENTE_TRUST_PROXY);

	if (primary.kind === "invalid") {
		logger?.warn(
			{ trustProxy: primary.raw, effective: false },
			"[trustProxy] Invalid TRUST_PROXY value; failing closed (expected 1/true/0/false)",
		);
		return false;
	}

	if (primary.kind === "valid") {
		if (legacy.kind === "valid" && legacy.enabled !== primary.enabled) {
			logger?.warn(
				{
					trustProxy: env.TRUST_PROXY,
					denteTrustProxy: env.DENTE_TRUST_PROXY,
					effective: primary.enabled,
				},
				"[trustProxy] Conflicting TRUST_PROXY and DENTE_TRUST_PROXY values; using TRUST_PROXY",
			);
		}
		return primary.enabled;
	}

	if (legacy.kind === "invalid") {
		logger?.warn(
			{ denteTrustProxy: legacy.raw, effective: false },
			"[trustProxy] Invalid DENTE_TRUST_PROXY value; failing closed (expected 1/true/0/false)",
		);
		return false;
	}

	if (legacy.kind === "valid") {
		return legacy.enabled;
	}

	return false;
}
