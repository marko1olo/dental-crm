import { isPlainRecord, unwrapApiEnvelope } from "../../lib/apiResponseHandler";
import { createCombinedAbortSignal } from "../../lib/query/combinedAbortSignal";
import { logger } from "../../utils/logger";
import { probeServerHealthApi } from "../systemStatusApi";
import { DEFAULT_LAN_PROBE_TIMEOUT_MS, type DiscoveredLanServer, type LanDiscoveryOptions } from "./types";
import { cachedDiscoveredServer, persistDiscoveredServer } from "./lanStorageState";
import { getLanDiscoveryCandidates, getPriorityLanDiscoveryCandidates } from "./lanCandidates";
import { createFallbackProbeServer, parseDiscoveredServerData } from "./lanProbeResponse";

export async function probeCandidateServer(
	baseUrl: string,
	timeoutMs = DEFAULT_LAN_PROBE_TIMEOUT_MS,
): Promise<DiscoveredLanServer | null> {
	if (typeof window === "undefined" || typeof fetch !== "function") return null;
	const startTime = typeof performance !== "undefined" ? performance.now() : Date.now();
	const cleanBase = baseUrl.replace(/\/+$/, "");
	const { signal, cleanup } = createCombinedAbortSignal(undefined, timeoutMs);

	try {
		const res = await fetch(`${cleanBase}/api/health/discovery`, {
			method: "GET", cache: "no-store", headers: { "x-dente-client": "lan-discovery" }, signal,
		});
		if (!res.ok) {
			logger.debug(`[LanDiscovery] Discovery returned non-OK (${res.status}) for ${baseUrl}`);
			if (signal.aborted) return null;
			const healthRes = await probeServerHealthApi({ baseUrl: cleanBase, signal });
			if (!healthRes.ok) return null;
			const latencyMs = Math.max(1, Math.round((typeof performance !== "undefined" ? performance.now() : Date.now()) - startTime));
			return createFallbackProbeServer(cleanBase, latencyMs);
		}
		const rawData: unknown = unwrapApiEnvelope(await res.json());
		if (!isPlainRecord(rawData)) {
			logger.debug(`[LanDiscovery] Invalid discovery payload for ${baseUrl}`);
			return null;
		}
		const latencyMs = Math.max(1, Math.round((typeof performance !== "undefined" ? performance.now() : Date.now()) - startTime));
		return parseDiscoveredServerData(rawData, cleanBase, latencyMs);
	} catch (err) {
		logger.debug(`[LanDiscovery] Probe failed for ${baseUrl}:`, err);
		return null;
	} finally {
		cleanup();
	}
}

export async function discoverLocalClinicServer(options: LanDiscoveryOptions = {}): Promise<DiscoveredLanServer | null> {
	if (cachedDiscoveredServer && !options.forceRefresh) return cachedDiscoveredServer;
	const timeoutMs = options.timeoutMs || DEFAULT_LAN_PROBE_TIMEOUT_MS;
	const priority = getPriorityLanDiscoveryCandidates(options.additionalCandidates);
	const priorityResults = await Promise.allSettled(priority.map((c) => probeCandidateServer(c, timeoutMs)));

	let bestServer: DiscoveredLanServer | null = null;
	for (const res of priorityResults) {
		if (res.status === "fulfilled" && res.value) {
			if (!bestServer || res.value.latencyMs < bestServer.latencyMs) bestServer = res.value;
		}
	}
	if (bestServer) { persistDiscoveredServer(bestServer); return bestServer; }

	const all = getLanDiscoveryCandidates(options.additionalCandidates);
	const remaining = all.filter((c) => !priority.includes(c));
	for (let i = 0; i < remaining.length; i += 16) {
		const batch = remaining.slice(i, i + 16);
		const results = await Promise.allSettled(batch.map((c) => probeCandidateServer(c, timeoutMs)));
		for (const res of results) {
			if (res.status === "fulfilled" && res.value) {
				if (!bestServer || res.value.latencyMs < bestServer.latencyMs) bestServer = res.value;
			}
		}
		if (bestServer) break;
	}
	if (bestServer) persistDiscoveredServer(bestServer);
	return bestServer;
}
