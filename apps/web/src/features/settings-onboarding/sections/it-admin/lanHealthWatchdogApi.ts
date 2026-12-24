import { useQuery } from "@tanstack/react-query";
import { z } from "zod";
import {
	detectDualLanMasterConflict,
	discoverLanServerOptions,
	fetchClinicLanInfoResponse,
	reconnectToRelocatedLanServer,
} from "../../../../components/network/lanQrModal/lanConnectionHelpers";
import { unwrapApiEnvelope } from "../../../../lib/apiResponseHandler";
import { denteClinicalReadHeaders } from "../../../../lib/denteRequestHeaders";
import { resolveActiveClinicQueryOrgId } from "../../../../lib/query/clinicQueryKeys";
import { resolveApiUrl } from "../../../../lib/resolveApiUrl";
import {
	fetchDesktopWarmStandbyStatus,
	fetchDesktopWorkstationIdentity,
	hasDesktopStandbyBridge,
} from "../../../../native/workstation/workstationStandbyAndLeaseClient";
import { clientLogger } from "../../../../services/logging/clientLogger";
import { getOfflineQueueMetrics } from "../../../../services/offline";
import { fetchBackupListApi } from "../../../../services/settingsApi";
import { probeServerHealthApi } from "../../../../services/systemStatusApi";
import { fetchWarmStandbyClusterStatus } from "../data/branchLeasesAndStandbyApi";
import {
	evaluateLanHealthWatchdog,
	type LanHealthWatchdogInput,
	type LanHealthWatchdogReport,
} from "./lanHealthWatchdogEvaluator";

const healthReadySchema = z
	.object({
		ok: z.boolean().default(false),
		dbReady: z.boolean().default(false),
		migrationsOk: z.boolean().default(false),
		appliedMigrationsCount: z.number().default(0),
		latestMigration: z.string().nullable().default(null),
		rlsGuardActive: z.boolean().default(false),
		error: z.string().nullable().optional(),
	})
	.passthrough();

const lanInfoHealthSchema = z
	.object({
		ok: z.boolean().optional(),
		deploymentMode: z.string().nullable().optional(),
		primaryIp: z.string().nullable().optional(),
		httpsPort: z.number().nullable().optional(),
		lanHttpsOrigin: z.string().nullable().optional(),
		lanMdnsOrigin: z.string().nullable().optional(),
		caConfigured: z.boolean().optional(),
		caFingerprintSha256: z.string().nullable().optional(),
		caDaysRemaining: z.number().nullable().optional(),
		caIsExpired: z.boolean().optional(),
		leafConfigured: z.boolean().optional(),
		leafDaysRemaining: z.number().nullable().optional(),
		leafIsExpired: z.boolean().optional(),
		leafCoversPrimaryIp: z.boolean().nullable().optional(),
	})
	.passthrough();

const healthStatusEnumSchema = z.enum(["healthy", "warning", "critical"]);

const detailedSystemHealthSchema = z
	.object({
		database: z
			.object({
				isResponsive: z.boolean().default(false),
				status: healthStatusEnumSchema.default("warning"),
				responseTimeMs: z.number().nullable().optional(),
				activeCount: z.number().default(0),
				maxConnections: z.number().default(10),
			})
			.passthrough(),
		queues: z
			.object({
				pending: z.number().default(0),
				deadLetter: z.number().default(0),
				failed: z.number().default(0),
			})
			.passthrough(),
		memory: z
			.object({
				totalSystemMemory: z.number().nullable().optional(),
				freeSystemMemory: z.number().nullable().optional(),
				status: healthStatusEnumSchema.default("healthy"),
			})
			.passthrough(),
		disk: z
			.object({
				availableBytes: z.number().nullable().optional(),
				status: healthStatusEnumSchema.default("healthy"),
			})
			.passthrough()
			.optional(),
	})
	.passthrough();

interface JsonProbeResult {
	readonly ok: boolean;
	readonly status: number;
	readonly rttMs: number;
	readonly data: unknown;
}

async function runWithAbortTimeout<T>(
	timeoutMs: number,
	executor: (signal: AbortSignal) => Promise<T>,
): Promise<T> {
	const controller = new AbortController();
	const timer = setTimeout(() => controller.abort(), timeoutMs);
	try {
		return await executor(controller.signal);
	} finally {
		clearTimeout(timer);
	}
}

async function readProbeResponse(
	res: Response,
	startedAt: number,
	label: string,
): Promise<JsonProbeResult> {
	const elapsed = Math.max(
		1,
		Math.round((typeof performance !== "undefined" ? performance.now() : Date.now()) - startedAt),
	);
	let raw: unknown = null;
	try {
		raw = await res.json();
	} catch (parseErr: unknown) {
		clientLogger.debug("[lanHealthWatchdogApi] Non-JSON health probe body", {
			label,
			status: res.status,
			parseErr,
		});
	}
	return {
		ok: res.ok,
		status: res.status,
		rttMs: elapsed,
		data: unwrapApiEnvelope(raw),
	};
}

async function probeLivenessViaSsot(timeoutMs = 3500) {
	return await runWithAbortTimeout(timeoutMs, (signal) =>
		probeServerHealthApi({ signal }),
	);
}

async function probeHealthReadyEndpoint(timeoutMs = 4000): Promise<JsonProbeResult> {
	return await runWithAbortTimeout(timeoutMs, async (signal) => {
		const startedAt = typeof performance !== "undefined" ? performance.now() : Date.now();
		const res = await fetch(resolveApiUrl("/api/health/ready"), {
			method: "GET",
			cache: "no-store",
			headers: { Accept: "application/json" },
			signal,
		});
		return await readProbeResponse(res, startedAt, "health-ready");
	});
}

async function probeLanInfoViaSsot(timeoutMs = 4000): Promise<JsonProbeResult> {
	return await runWithAbortTimeout(timeoutMs, async (signal) => {
		const startedAt = typeof performance !== "undefined" ? performance.now() : Date.now();
		const res = await fetchClinicLanInfoResponse({ signal });
		return await readProbeResponse(res, startedAt, "lan-info");
	});
}

async function probeDetailedSystemHealthEndpoint(timeoutMs = 4500): Promise<JsonProbeResult> {
	return await runWithAbortTimeout(timeoutMs, async (signal) => {
		const startedAt = typeof performance !== "undefined" ? performance.now() : Date.now();
		const res = await fetch(resolveApiUrl("/api/system/health/detailed"), {
			method: "GET",
			cache: "no-store",
			headers: denteClinicalReadHeaders(),
			signal,
		});
		return await readProbeResponse(res, startedAt, "system-health-detailed");
	});
}

async function probeBackupListViaSsot(timeoutMs = 4500) {
	return await runWithAbortTimeout(timeoutMs, (signal) =>
		fetchBackupListApi({ signal }),
	);
}

async function fetchLanHealthWatchdogSnapshot(): Promise<LanHealthWatchdogReport> {
	let [
		healthRes,
		readyRes,
		lanInfoRes,
		detailedRes,
		backupRes,
		standbyRes,
		offlineRes,
		desktopIdRes,
		desktopStandbyRes,
		lanDiscoveryRes,
	] = await Promise.allSettled([
		probeLivenessViaSsot(3500),
		probeHealthReadyEndpoint(4000),
		probeLanInfoViaSsot(4000),
		probeDetailedSystemHealthEndpoint(4500),
		probeBackupListViaSsot(4500),
		fetchWarmStandbyClusterStatus(),
		getOfflineQueueMetrics(),
		fetchDesktopWorkstationIdentity(),
		hasDesktopStandbyBridge() ? fetchDesktopWarmStandbyStatus() : Promise.resolve(null),
		discoverLanServerOptions({ timeoutMs: 1200, excludeLoopback: true }),
	]);

	// Self-heal DHCP IP shift (.102 -> .105) for paired client_workstation before flagging Main PC unreachable
	if (
		(healthRes.status !== "fulfilled" || !healthRes.value.ok) &&
		desktopIdRes.status === "fulfilled" &&
		desktopIdRes.value?.nodeRole === "client_workstation"
	) {
		const relocated = await reconnectToRelocatedLanServer({
			currentOrigin: desktopIdRes.value.clinicServerUrl ?? null,
			expectedClinicHexId: desktopIdRes.value.clinicHexId ?? null,
			timeoutMs: 1500,
		});
		if (relocated.ok && relocated.relocated) {
			const retried = await Promise.allSettled([
				probeLivenessViaSsot(3500),
				probeHealthReadyEndpoint(4000),
				probeLanInfoViaSsot(4000),
				probeDetailedSystemHealthEndpoint(4500),
			]);
			healthRes = retried[0];
			readyRes = retried[1];
			lanInfoRes = retried[2];
			detailedRes = retried[3];
		}
	}

	const dualConflict =
		lanDiscoveryRes.status === "fulfilled"
			? detectDualLanMasterConflict(lanDiscoveryRes.value)
			: { hasConflict: false, distinctServers: [] };

	const parsedLanInfo =
		lanInfoRes.status === "fulfilled" && lanInfoRes.value.ok
			? lanInfoHealthSchema.safeParse(lanInfoRes.value.data)
			: null;
	const inferredDeploymentMode =
		(parsedLanInfo?.success ? (parsedLanInfo.data.deploymentMode ?? null) : null) ??
		(parsedLanInfo?.success && parsedLanInfo.data.primaryIp === "cloud" ? "cloud_saas" : null) ??
		(desktopIdRes.status === "fulfilled" ? (desktopIdRes.value?.nodeRole ?? null) : null);

	const input: LanHealthWatchdogInput = {
		health: (() => {
			if (healthRes.status !== "fulfilled" || !healthRes.value.ok) {
				return {
					reachable: false,
					rttMs: null,
					deploymentMode: inferredDeploymentMode,
					pgBouncerMode: null,
					wsPubSubMode: null,
					error:
						healthRes.status === "rejected"
							? healthRes.reason instanceof Error
								? healthRes.reason.message
								: "Сервер недоступен"
							: `HTTP ${healthRes.value.status}`,
				};
			}
			return {
				reachable: true,
				rttMs: healthRes.value.latencyMs,
				deploymentMode: inferredDeploymentMode,
				pgBouncerMode: null,
				wsPubSubMode: null,
			};
		})(),
		ready: (() => {
			if (readyRes.status !== "fulfilled") {
				return {
					loaded: false,
					ok: false,
					dbReady: false,
					migrationsOk: false,
					appliedMigrationsCount: 0,
					latestMigration: null,
					rlsGuardActive: false,
					error: readyRes.reason instanceof Error ? readyRes.reason.message : "Нет ответа",
				};
			}
			const parsed = healthReadySchema.safeParse(readyRes.value.data);
			if (!parsed.success) {
				return {
					loaded: false,
					ok: false,
					dbReady: false,
					migrationsOk: false,
					appliedMigrationsCount: 0,
					latestMigration: null,
					rlsGuardActive: false,
					error: `HTTP ${readyRes.value.status}`,
				};
			}
			return {
				loaded: true,
				ok: parsed.data.ok,
				dbReady: parsed.data.dbReady,
				migrationsOk: parsed.data.migrationsOk,
				appliedMigrationsCount: parsed.data.appliedMigrationsCount,
				latestMigration: parsed.data.latestMigration,
				rlsGuardActive: parsed.data.rlsGuardActive,
				error: parsed.data.error ?? null,
			};
		})(),
		lanInfo: (() => {
			if (lanInfoRes.status !== "fulfilled" || !lanInfoRes.value.ok) {
				return {
					loaded: false,
					primaryIp: null,
					httpsPort: null,
					lanHttpsOrigin: null,
					lanMdnsOrigin: null,
					caConfigured: false,
					caFingerprintSha256: null,
					caDaysRemaining: null,
					caIsExpired: false,
					leafConfigured: false,
					leafDaysRemaining: null,
					leafIsExpired: false,
					leafCoversPrimaryIp: null,
					error:
						lanInfoRes.status === "rejected"
							? lanInfoRes.reason instanceof Error
								? lanInfoRes.reason.message
								: "Нет ответа"
							: `HTTP ${lanInfoRes.value.status}`,
				};
			}
			if (!parsedLanInfo || !parsedLanInfo.success) {
				return {
					loaded: false,
					primaryIp: null,
					httpsPort: null,
					lanHttpsOrigin: null,
					lanMdnsOrigin: null,
					caConfigured: false,
					caFingerprintSha256: null,
					caDaysRemaining: null,
					caIsExpired: false,
					leafConfigured: false,
					leafDaysRemaining: null,
					leafIsExpired: false,
					leafCoversPrimaryIp: null,
					error: "Некорректный формат сетевой диагностики",
				};
			}
			return {
				loaded: true,
				primaryIp: parsedLanInfo.data.primaryIp ?? null,
				httpsPort: parsedLanInfo.data.httpsPort ?? null,
				lanHttpsOrigin: parsedLanInfo.data.lanHttpsOrigin ?? null,
				lanMdnsOrigin: parsedLanInfo.data.lanMdnsOrigin ?? null,
				caConfigured: Boolean(parsedLanInfo.data.caConfigured),
				caFingerprintSha256: parsedLanInfo.data.caFingerprintSha256 ?? null,
				caDaysRemaining: parsedLanInfo.data.caDaysRemaining ?? null,
				caIsExpired: Boolean(parsedLanInfo.data.caIsExpired),
				leafConfigured: Boolean(parsedLanInfo.data.leafConfigured),
				leafDaysRemaining: parsedLanInfo.data.leafDaysRemaining ?? null,
				leafIsExpired: Boolean(parsedLanInfo.data.leafIsExpired),
				leafCoversPrimaryIp: parsedLanInfo.data.leafCoversPrimaryIp ?? null,
			};
		})(),
		detailed: (() => {
			if (detailedRes.status !== "fulfilled" || !detailedRes.value.ok) {
				return {
					loaded: false,
					databaseResponsive: false,
					databaseStatus: "warning",
					databaseResponseTimeMs: null,
					databaseActiveConnections: 0,
					databaseMaxConnections: 10,
					queuesPending: 0,
					queuesDeadLetter: 0,
					queuesFailed: 0,
					diskAvailableBytes: null,
					diskStatus: "warning",
					totalSystemMemoryBytes: null,
					freeSystemMemoryBytes: null,
					memoryStatus: "warning",
					error:
						detailedRes.status === "rejected"
							? detailedRes.reason instanceof Error
								? detailedRes.reason.message
								: "Нет ответа"
							: `HTTP ${detailedRes.value.status}`,
				};
			}
			const parsed = detailedSystemHealthSchema.safeParse(detailedRes.value.data);
			if (!parsed.success) {
				return {
					loaded: false,
					databaseResponsive: false,
					databaseStatus: "warning",
					databaseResponseTimeMs: null,
					databaseActiveConnections: 0,
					databaseMaxConnections: 10,
					queuesPending: 0,
					queuesDeadLetter: 0,
					queuesFailed: 0,
					diskAvailableBytes: null,
					diskStatus: "warning",
					totalSystemMemoryBytes: null,
					freeSystemMemoryBytes: null,
					memoryStatus: "warning",
					error: "Некорректный формат системных метрик",
				};
			}
			return {
				loaded: true,
				databaseResponsive: parsed.data.database.isResponsive,
				databaseStatus: parsed.data.database.status,
				databaseResponseTimeMs: parsed.data.database.responseTimeMs ?? null,
				databaseActiveConnections: parsed.data.database.activeCount,
				databaseMaxConnections: parsed.data.database.maxConnections,
				queuesPending: parsed.data.queues.pending,
				queuesDeadLetter: parsed.data.queues.deadLetter,
				queuesFailed: parsed.data.queues.failed,
				diskAvailableBytes: parsed.data.disk?.availableBytes ?? null,
				diskStatus: parsed.data.disk?.status ?? "healthy",
				totalSystemMemoryBytes: parsed.data.memory.totalSystemMemory ?? null,
				freeSystemMemoryBytes: parsed.data.memory.freeSystemMemory ?? null,
				memoryStatus: parsed.data.memory.status,
			};
		})(),
		offline:
			offlineRes.status === "fulfilled"
				? {
						loaded: true,
						pendingCount: offlineRes.value.pendingCount,
						failedCount: offlineRes.value.failedCount,
					}
				: { loaded: false, pendingCount: 0, failedCount: 0 },
		backup: (() => {
			if (backupRes.status !== "fulfilled") {
				return {
					loaded: false,
					backupsCount: 0,
					latestBackupAt: null,
					latestBackupSizeBytes: null,
					error:
						backupRes.reason instanceof Error
							? backupRes.reason.message
							: "Нет ответа",
				};
			}
			const list = backupRes.value;
			const latest = list[0];
			return {
				loaded: true,
				backupsCount: list.length,
				latestBackupAt: latest?.createdAt ?? null,
				latestBackupSizeBytes: latest?.sizeBytes ?? null,
			};
		})(),
		standby: (() => {
			if (standbyRes.status !== "fulfilled") {
				return {
					loaded: false,
					healthStatus: null,
					fencingEpoch: null,
					standbyNodesCount: 0,
					fencedNodesCount: 0,
					maxReplicationLagSeq: null,
					error:
						standbyRes.reason instanceof Error
							? standbyRes.reason.message
							: "Нет ответа",
				};
			}
			const st = standbyRes.value;
			const maxLag = st.standbyNodes.reduce(
				(acc, node) => Math.max(acc, node.replicationLagSeq),
				0,
			);
			return {
				loaded: true,
				healthStatus: st.healthStatus,
				fencingEpoch: st.fencingEpoch,
				standbyNodesCount: st.standbyNodes.length,
				fencedNodesCount: st.fencedNodes.length,
				maxReplicationLagSeq: st.standbyNodes.length > 0 ? maxLag : null,
			};
		})(),
		desktop:
			desktopIdRes.status === "fulfilled" || desktopStandbyRes.status === "fulfilled"
				? {
						nodeRole:
							desktopIdRes.status === "fulfilled"
								? (desktopIdRes.value?.nodeRole ?? null)
								: null,
						fencingEpoch:
							desktopIdRes.status === "fulfilled"
								? (desktopIdRes.value?.fencingEpoch ?? null)
								: null,
						standbyRoleStatus:
							desktopStandbyRes.status === "fulfilled"
								? (desktopStandbyRes.value?.roleStatus ?? null)
								: null,
						standbyCanPromote:
							desktopStandbyRes.status === "fulfilled"
								? Boolean(desktopStandbyRes.value?.canPromote)
								: false,
						standbyLastSnapshotAt:
							desktopStandbyRes.status === "fulfilled"
								? (desktopStandbyRes.value?.lastSnapshotAtIso ?? null)
								: null,
					}
				: null,
		dualMasterServers: dualConflict.hasConflict
			? dualConflict.distinctServers.map((s) => s.label)
			: undefined,
	};

	return evaluateLanHealthWatchdog(input);
}

export function useLanHealthWatchdogQuery(options?: { readonly enabled?: boolean | undefined }) {
	const orgId = resolveActiveClinicQueryOrgId();
	return useQuery({
		queryKey: ["clinic", orgId, "it-admin", "lan-health-watchdog"],
		queryFn: fetchLanHealthWatchdogSnapshot,
		staleTime: 15_000,
		retry: false,
		...(options?.enabled !== undefined ? { enabled: options.enabled } : {}),
	});
}
