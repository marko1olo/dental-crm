import assert from "node:assert/strict";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, it } from "node:test";
import { AuthHub } from "../../../components/auth/AuthHub";
import {
	detectDualLanMasterConflict,
	discoverLanServerOptions,
	reconnectToRelocatedLanServer,
} from "../../../components/network/lanQrModal/lanConnectionHelpers";
import { WorkstationPassportAndSelfHealCard } from "../../../components/settings/hardware/WorkstationPassportAndSelfHealCard";
import type {
	DesktopWarmStandbyStatus,
	DesktopWorkstationIdentity,
} from "../../../native/desktop/types";
import { PreLoginTopologyStep } from "../onboarding/PreLoginTopologyStep";
import { clearSavedTopologyProfile } from "../onboarding/preLoginTopologyStorage";
import { BranchOfflineLeaseAndStandbyCard } from "../sections/data/BranchOfflineLeaseAndStandbyCard";
import { LanHealthWatchdogCard } from "../sections/it-admin/LanHealthWatchdogCard";
import {
	classifyMemoryProfileTierLabel,
	evaluateLanHealthWatchdog,
	type LanHealthWatchdogInput,
} from "../sections/it-admin/lanHealthWatchdogEvaluator";

function makeHealthyWatchdogInput(
	overrides: Partial<LanHealthWatchdogInput> = {},
): LanHealthWatchdogInput {
	const nowMs = Date.parse("2026-12-24T10:00:00.000Z");
	return {
		nowMs,
		health: {
			reachable: true,
			rttMs: 14,
			deploymentMode: "lan_server",
			pgBouncerMode: "disabled",
			wsPubSubMode: "pg_listen",
		},
		ready: {
			loaded: true,
			ok: true,
			dbReady: true,
			migrationsOk: true,
			appliedMigrationsCount: 120,
			latestMigration: "0341_clinical_ops.sql",
			rlsGuardActive: true,
		},
		lanInfo: {
			loaded: true,
			primaryIp: "192.168.1.50",
			httpsPort: 4443,
			lanHttpsOrigin: "https://192-168-1-50.abc123def456.lan.dentecrm.ru:4443",
			lanMdnsOrigin: "https://dente.local:4443",
			caConfigured: true,
			caFingerprintSha256: "a".repeat(64),
			caDaysRemaining: 3600,
			caIsExpired: false,
			leafConfigured: true,
			leafDaysRemaining: 365,
			leafIsExpired: false,
			leafCoversPrimaryIp: true,
		},
		detailed: {
			loaded: true,
			databaseResponsive: true,
			databaseStatus: "healthy",
			databaseResponseTimeMs: 4,
			databaseActiveConnections: 2,
			databaseMaxConnections: 10,
			queuesPending: 0,
			queuesDeadLetter: 0,
			queuesFailed: 0,
			diskAvailableBytes: 25 * 1024 * 1024 * 1024,
			diskStatus: "healthy",
			totalSystemMemoryBytes: 8 * 1024 * 1024 * 1024,
			freeSystemMemoryBytes: 3200 * 1024 * 1024,
			memoryStatus: "healthy",
		},
		offline: {
			loaded: true,
			pendingCount: 0,
			failedCount: 0,
		},
		backup: {
			loaded: true,
			backupsCount: 5,
			latestBackupAt: "2026-12-24T06:00:00.000Z",
			latestBackupSizeBytes: 84 * 1024 * 1024,
		},
		standby: {
			loaded: true,
			healthStatus: "healthy",
			fencingEpoch: 2,
			standbyNodesCount: 1,
			fencedNodesCount: 0,
			maxReplicationLagSeq: 0,
		},
		desktop: {
			nodeRole: "server_host",
			fencingEpoch: 2,
			standbyRoleStatus: null,
			standbyCanPromote: false,
			standbyLastSnapshotAt: null,
		},
		...overrides,
	};
}

afterEach(() => {
	clearSavedTopologyProfile();
});

describe("08V LAN Health Watchdog, Pre-Login Anti-False-Positive & Split-Brain UI (6G)", () => {
	it("1. Evaluates all 8 LAN Health Watchdog checks as healthy and classifies 4GB / 8GB / 16GB RAM profiles", () => {
		const report = evaluateLanHealthWatchdog(makeHealthyWatchdogInput());
		assert.equal(report.checks.length, 8);
		assert.equal(report.overallStatus, "ok");
		assert.equal(report.okCount, 8);
		assert.equal(report.criticalCount, 0);
		assert.equal(report.attentionCount, 0);

		const gb = 1024 * 1024 * 1024;
		assert.equal(classifyMemoryProfileTierLabel(4 * gb), "профиль 4 ГБ ОЗУ");
		assert.equal(classifyMemoryProfileTierLabel(8 * gb), "профиль 8 ГБ ОЗУ");
		assert.equal(classifyMemoryProfileTierLabel(16 * gb), "профиль 16+ ГБ ОЗУ");
		assert.equal(classifyMemoryProfileTierLabel(null), "профиль памяти не определён");
	});

	it("2. ZERO fake green lights: offline server, empty backups, IP SAN mismatch, low RAM <400MB & fenced split-brain trigger honest warnings/criticals", () => {
		const degraded = evaluateLanHealthWatchdog(
			makeHealthyWatchdogInput({
				health: {
					reachable: false,
					rttMs: null,
					deploymentMode: "lan_server",
					pgBouncerMode: null,
					wsPubSubMode: null,
					error: "Failed to fetch",
				},
				lanInfo: {
					loaded: true,
					primaryIp: "192.168.1.99",
					httpsPort: 4443,
					lanHttpsOrigin: "https://dente.local:4443",
					lanMdnsOrigin: "https://dente.local:4443",
					caConfigured: true,
					caFingerprintSha256: "b".repeat(64),
					caDaysRemaining: 3600,
					caIsExpired: false,
					leafConfigured: true,
					leafDaysRemaining: 200,
					leafIsExpired: false,
					leafCoversPrimaryIp: false,
				},
				backup: {
					loaded: true,
					backupsCount: 0,
					latestBackupAt: null,
					latestBackupSizeBytes: null,
				},
				detailed: {
					loaded: true,
					databaseResponsive: true,
					databaseStatus: "healthy",
					databaseResponseTimeMs: 10,
					databaseActiveConnections: 2,
					databaseMaxConnections: 10,
					queuesPending: 0,
					queuesDeadLetter: 3,
					queuesFailed: 1,
					diskAvailableBytes: 1.2 * 1024 * 1024 * 1024,
					diskStatus: "warning",
					totalSystemMemoryBytes: 4 * 1024 * 1024 * 1024,
					freeSystemMemoryBytes: 300 * 1024 * 1024,
					memoryStatus: "warning",
				},
				standby: {
					loaded: true,
					healthStatus: "promoted",
					fencingEpoch: 4,
					standbyNodesCount: 0,
					fencedNodesCount: 1,
					maxReplicationLagSeq: 0,
				},
				desktop: {
					nodeRole: "server_host",
					fencingEpoch: 2,
					standbyRoleStatus: "fenced_split_brain",
					standbyCanPromote: false,
					standbyLastSnapshotAt: null,
				},
			}),
		);

		assert.equal(degraded.overallStatus, "critical");
		assert.ok(degraded.okCount < 8);
		const byId = new Map(degraded.checks.map((c) => [c.id, c]));
		assert.equal(byId.get("server_reachability")?.status, "critical");
		assert.equal(byId.get("lan_certificate")?.status, "warning");
		assert.equal(byId.get("lan_certificate")?.badgeLabel, "Новый адрес");
		assert.equal(byId.get("offline_and_queues")?.status, "critical");
		assert.equal(byId.get("backup_freshness")?.status, "warning");
		assert.equal(byId.get("backup_freshness")?.badgeLabel, "Копий нет");
		assert.equal(byId.get("warm_standby")?.status, "critical");
		assert.equal(byId.get("disk_and_memory")?.status, "critical");
		assert.equal(byId.get("schema_and_fencing")?.status, "critical");
		assert.equal(byId.get("schema_and_fencing")?.badgeLabel, "Старый сервер");
	});

	it("3. LanHealthWatchdogCard renders all 8 checks in plain clinic Russian without IT jargon on layer 1", () => {
		const report = evaluateLanHealthWatchdog(makeHealthyWatchdogInput());
		const queryClient = new QueryClient();
		const html = renderToStaticMarkup(
			<QueryClientProvider client={queryClient}>
				<LanHealthWatchdogCard initialReport={report} />
			</QueryClientProvider>,
		);

		assert.ok(html.includes('data-testid="lan-health-watchdog-card"'));
		assert.ok(html.includes('data-testid="lan-health-check-server_reachability"'));
		assert.ok(html.includes('data-testid="lan-health-check-lan_certificate"'));
		assert.ok(html.includes('data-testid="lan-health-check-realtime_and_db"'));
		assert.ok(html.includes('data-testid="lan-health-check-offline_and_queues"'));
		assert.ok(html.includes('data-testid="lan-health-check-backup_freshness"'));
		assert.ok(html.includes('data-testid="lan-health-check-warm_standby"'));
		assert.ok(html.includes('data-testid="lan-health-check-disk_and_memory"'));
		assert.ok(html.includes('data-testid="lan-health-check-schema_and_fencing"'));
		assert.ok(html.includes("Технические детали"));
		// Technical details panel is collapsed by default
		assert.equal(html.includes('data-testid="lan-health-tech-details-panel"'), false);
		// Zero dev jargon on Layer 1
		assert.equal(html.includes("PostgreSQL"), false);
		assert.equal(html.includes("mDNS"), false);
		assert.equal(html.includes("UDP"), false);
		assert.equal(html.includes("IndexedDB"), false);
		assert.equal(html.includes("fencing_epoch"), false);
		assert.equal(html.includes("UUID"), false);
		assert.equal(html.includes("1 клик"), false);
	});

	it("4. discoverLanServerOptions ignores cloud_saas and self-loopback 127.0.0.1 when excludeLoopback is true", async () => {
		const prevFetch = globalThis.fetch;
		try {
			globalThis.fetch = (async (input: RequestInfo | URL) => {
				const url = String(input);
				if (url.includes("/api/network/lan-mesh/discover")) {
					return new Response(JSON.stringify({ ok: false }), { status: 401 });
				}
				return new Response(
					JSON.stringify({
						deploymentMode: "cloud_saas",
						primaryIp: "cloud",
						httpsPort: 4443,
						lanMdnsOrigin: "https://dente.local:4443",
						serverName: "DENTE Dental CRM Server",
					}),
					{ status: 200, headers: { "Content-Type": "application/json" } },
				);
			}) as typeof fetch;

			const cloudFound = await discoverLanServerOptions({ timeoutMs: 800, excludeLoopback: true });
			assert.deepEqual(cloudFound, []);

			globalThis.fetch = (async (input: RequestInfo | URL) => {
				const url = String(input);
				if (url.includes("/api/network/lan-mesh/discover")) {
					return new Response(JSON.stringify({ ok: false }), { status: 401 });
				}
				return new Response(
					JSON.stringify({
						deploymentMode: "solo_local",
						primaryIp: "127.0.0.1",
						httpsPort: 4443,
						lanMdnsOrigin: "https://dente.local:4443",
					}),
					{ status: 200, headers: { "Content-Type": "application/json" } },
				);
			}) as typeof fetch;

			const loopbackFound = await discoverLanServerOptions({ timeoutMs: 800, excludeLoopback: true });
			assert.deepEqual(loopbackFound, []);
		} finally {
			globalThis.fetch = prevFetch;
		}
	});

	it("5. AuthHub displays Cloud mode by default in browser instead of confusing 'Не выбран'", () => {
		const html = renderToStaticMarkup(<AuthHub onSuccess={() => {}} />);
		assert.ok(html.includes("Облако DENTE"));
		assert.equal(html.includes("Не выбран"), false);
	});

	it("6. Fenced split-brain standby renders danger badge and hides Promote CTA in both WorkstationPassport and BranchStandby cards", () => {
		const fencedStandby: DesktopWarmStandbyStatus = {
			roleStatus: "fenced_split_brain",
			primaryServerUrl: "https://dente.local:4443",
			fencingEpoch: 1,
			lastSeqId: 100,
			lastSnapshotPath: "C:\\ProgramData\\DenteCRM\\warm-standby\\latest.dentetb2",
			lastSnapshotSha256: "deadbeef",
			lastSnapshotBytes: 1024,
			lastSnapshotAtIso: "2026-12-24T05:00:00.000Z",
			lastMediaVaultSyncAtIso: null,
			mediaChunksSynced: 0,
			primaryReachable: false,
			consecutivePrimaryFailures: 3,
			primaryUnreachableSinceIso: "2026-12-24T06:00:00.000Z",
			promotedAtIso: null,
			promoteReason: null,
			lastError: "FENCING_EPOCH_STALE",
			updatedAtIso: "2026-12-24T06:05:00.000Z",
			running: false,
			isSyncing: false,
			canPromote: true,
		};
		const identity: DesktopWorkstationIdentity = {
			deviceFingerprint: "fp-fenced-1",
			workstationId: "ws-fenced",
			hostname: "PC-OLD-MAIN",
			platform: "electron_win",
			displayName: "Старый главный ПК",
			nodeRole: "warm_standby",
			topologyConfigured: true,
			needsTopologySetup: false,
			lowSpecOverride: "auto",
		};

		const passportHtml = renderToStaticMarkup(
			<WorkstationPassportAndSelfHealCard
				workstation={{
					workstationId: "ws-fenced",
					deviceFingerprint: "fp-fenced-1",
					displayName: "Старый главный ПК",
					platform: "electron_win",
					nodeRole: "client_workstation",
					lowSpecOverride: "auto",
				}}
				isSelfHealing={false}
				selfHealResult={null}
				selfHealError={null}
				visibility={{ role: "owner", isSoloDoctor: false, clinicMode: "clinic" }}
				onChangeNodeRole={() => {}}
				onChangeLowSpecMode={() => {}}
				onRunSelfHeal={() => {}}
				initialDesktopIdentity={identity}
				initialDesktopStandbyStatus={fencedStandby}
			/>,
		);
		assert.ok(passportHtml.includes("Роль устарела"));
		assert.equal(passportHtml.includes("Копия готова"), false);
		assert.equal(passportHtml.includes('data-testid="workstation-warm-standby-promote-btn"'), false);

		const branchHtml = renderToStaticMarkup(
			<BranchOfflineLeaseAndStandbyCard
				visibility={{
					role: "owner",
					isSoloDoctor: false,
					clinicMode: "network_clinic",
					hasMultipleChairs: true,
					hasAssistants: true,
					hasDentalLab: false,
					hasPayrollModule: false,
					hasMarketingModule: false,
					hasAnalyticsModule: false,
					hasInventoryModule: true,
					canManageClinicSettings: true,
					canManageStaff: true,
					canManageBilling: true,
					canManageIntegrations: true,
				}}
				initialDesktopStandbyStatus={fencedStandby}
			/>,
		);
		assert.ok(branchHtml.includes("Роль устарела"));
		assert.equal(branchHtml.includes("Локальная копия готова"), false);
		assert.equal(branchHtml.includes("Перевести на резервный ПК"), false);
	});

	it("7. 08V Split-Brain detection flags 2 distinct serverIds on Wi-Fi without false-alarming on 1 multi-NIC server", () => {
		// Same serverId on 2 NICs -> NOT a split-brain conflict
		const singleMultiNic = detectDualLanMasterConflict([
			{
				label: "Главный ПК (192.168.1.102)",
				origin: "https://192.168.1.102:4443",
				serverId: "srv-main-1",
			},
			{
				label: "Главный ПК (10.0.0.102)",
				origin: "https://10.0.0.102:4443",
				serverId: "srv-main-1",
			},
		]);
		assert.equal(singleMultiNic.hasConflict, false);
		assert.equal(singleMultiNic.distinctServers.length, 1);

		// Two different serverIds -> genuine split-brain alarm in PreLoginTopologyStep + Watchdog
		const twoMasters = [
			{
				label: "Регистратура (192.168.1.102)",
				origin: "https://192.168.1.102:4443",
				serverId: "srv-main-1",
			},
			{
				label: "Кабинет 2 (192.168.1.108)",
				origin: "https://192.168.1.108:4443",
				serverId: "srv-rogue-2",
			},
		];
		const conflict = detectDualLanMasterConflict(twoMasters);
		assert.equal(conflict.hasConflict, true);
		assert.equal(conflict.distinctServers.length, 2);

		const preLoginHtml = renderToStaticMarkup(
			<PreLoginTopologyStep
				initialMode="solo_local"
				initialDetectedLanServers={twoMasters}
				onComplete={() => {}}
			/>,
		);
		assert.ok(preLoginHtml.includes('data-testid="prelogin-dual-master-conflict-banner"'));
		assert.ok(preLoginHtml.includes("два разных главных компьютера"));

		const watchdogReport = evaluateLanHealthWatchdog(
			makeHealthyWatchdogInput({
				dualMasterServers: conflict.distinctServers.map((s) => s.label),
			}),
		);
		const schemaCheck = watchdogReport.checks.find((c) => c.id === "schema_and_fencing");
		assert.equal(schemaCheck?.status, "critical");
		assert.equal(schemaCheck?.badgeLabel, "Два главных ПК");
	});

	it("8. 08V Low disk (< 2 GB) always flags critical before PG18 fails, and DHCP reconnect preserves clinic token", async () => {
		const lowDiskReport = evaluateLanHealthWatchdog(
			makeHealthyWatchdogInput({
				detailed: {
					loaded: true,
					databaseResponsive: true,
					databaseStatus: "healthy",
					databaseResponseTimeMs: 5,
					databaseActiveConnections: 2,
					databaseMaxConnections: 10,
					queuesPending: 0,
					queuesDeadLetter: 0,
					queuesFailed: 0,
					diskAvailableBytes: 1.5 * 1024 * 1024 * 1024,
					diskStatus: "healthy",
					totalSystemMemoryBytes: 4 * 1024 * 1024 * 1024,
					freeSystemMemoryBytes: 1200 * 1024 * 1024,
					memoryStatus: "healthy",
				},
			}),
		);
		const diskCheck = lowDiskReport.checks.find((c) => c.id === "disk_and_memory");
		assert.equal(diskCheck?.status, "critical");
		assert.ok(diskCheck?.summary.includes("Критически мало места на диске"));

		// Simulate Electron DHCP relocation (.102 -> .105) preserving clinic token
		const memStorage = new Map<string, string>([
			["dente_clinic_token", "tok-existing-clinic-session"],
			["dente_lan_server_url", "https://192.168.1.102:4443"],
		]);
		const prevWindow = globalThis.window;
		const prevLocalStorage = globalThis.localStorage;
		try {
			Object.defineProperty(globalThis, "localStorage", {
				configurable: true,
				value: {
					getItem: (k: string) => memStorage.get(k) ?? null,
					setItem: (k: string, v: string) => {
						memStorage.set(k, v);
					},
					removeItem: (k: string) => {
						memStorage.delete(k);
					},
				},
			});
			Object.defineProperty(globalThis, "window", {
				configurable: true,
				value: {
					denteDesktopNative: {
						isDesktop: true,
						rediscoverRelocatedLanServer: async () => ({
							ok: true,
							relocated: true,
							activeBaseUrl: "https://192.168.1.105:4443",
							previousBaseUrl: "https://192.168.1.102:4443",
						}),
					},
				},
			});

			const res = await reconnectToRelocatedLanServer({ expectedClinicHexId: "clinic42" });
			assert.equal(res.ok, true);
			assert.equal(res.relocated, true);
			assert.equal(res.activeOrigin, "https://192.168.1.105:4443");
			assert.equal(memStorage.get("dente_lan_server_url"), "https://192.168.1.105:4443");
			assert.equal(memStorage.get("dente_active_api_base_url"), "https://192.168.1.105:4443/api");
			assert.equal(memStorage.get("dente_clinic_token"), "tok-existing-clinic-session");
		} finally {
			Object.defineProperty(globalThis, "window", { configurable: true, value: prevWindow });
			Object.defineProperty(globalThis, "localStorage", {
				configurable: true,
				value: prevLocalStorage,
			});
		}
	});
});
