import { isPlainRecord } from "../../../lib/apiResponseHandler";
import { clientLogger } from "../../../services/logging/clientLogger";
import {
	CHANNELS,
	cellKey,
	type Channel,
	type ConsentMatrix,
	type ConsentRow,
	type ConsentState,
	type Scope,
} from "./types";

function toChannel(raw: unknown): Channel | null {
	if (typeof raw !== "string") return null;
	const found = CHANNELS.find((c) => c.value === raw);
	return found ? found.value : null;
}

function toScope(raw: unknown): Scope | null {
	if (raw === "service" || raw === "marketing") return raw;
	return null;
}

export function jsonObjectOrNull(raw: string): Record<string, unknown> | null {
	if (typeof raw !== "string" || !raw.trim()) return null;
	try {
		const p: unknown = JSON.parse(raw.trim());
		return isPlainRecord(p) ? p : null;
	} catch (err) {
		clientLogger.warn("[consentsApi] Failed to parse JSON:", err);
		return null;
	}
}

export function buildMatrix(consents: ConsentRow[], defaults: { service: ConsentState; marketing: ConsentState }): ConsentMatrix {
	const m: ConsentMatrix = {};
	for (const ch of CHANNELS) {
		m[cellKey(ch.value, "service")] = defaults.service;
		m[cellKey(ch.value, "marketing")] = defaults.marketing;
	}
	for (const row of consents) {
		if (!CHANNELS.some((c) => c.value === row.channel)) continue;
		if (row.scope !== "service" && row.scope !== "marketing") continue;
		if (row.state !== "granted" && row.state !== "revoked") continue;
		m[cellKey(row.channel, row.scope)] = row.state;
	}
	return m;
}

export function parseConsentRows(rawConsents: unknown): ConsentRow[] {
	if (!Array.isArray(rawConsents)) return [];
	const rows: ConsentRow[] = [];
	for (const r of rawConsents) {
		if (!isPlainRecord(r)) continue;
		const channel = toChannel(Reflect.get(r, "channel"));
		const scope = toScope(Reflect.get(r, "scope"));
		if (!channel || !scope) continue;
		const state: ConsentState = Reflect.get(r, "state") === "granted" ? "granted" : "revoked";
		const sourceRaw = Reflect.get(r, "source");
		const evidenceRaw = Reflect.get(r, "evidence");
		const decidedAtRaw = Reflect.get(r, "decidedAt");
		rows.push({
			channel,
			scope,
			state,
			source: typeof sourceRaw === "string" ? sourceRaw : undefined,
			evidence: typeof evidenceRaw === "string" ? evidenceRaw : null,
			decidedAt: typeof decidedAtRaw === "string" ? decidedAtRaw : null,
		});
	}
	return rows;
}
