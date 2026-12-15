/**
 * systemStatusApi.ts — Канонический HTTP-транспорт проверки состояния сервера клиники.
 */

import { resolveApiUrl } from "../lib/resolveApiUrl";

export interface HealthProbeResult {
	readonly ok: boolean;
	readonly status: number;
	readonly latencyMs: number;
}

export async function probeServerHealthApi(signal?: AbortSignal): Promise<HealthProbeResult> {
	const startedAt = typeof performance !== "undefined" ? performance.now() : Date.now();
	const res = await fetch(resolveApiUrl("/api/health"), {
		method: "GET",
		cache: "no-store",
		...(signal ? { signal } : {}),
	});
	const finishedAt = typeof performance !== "undefined" ? performance.now() : Date.now();
	return {
		ok: res.ok,
		status: res.status,
		latencyMs: Math.max(1, Math.round(finishedAt - startedAt)),
	};
}
