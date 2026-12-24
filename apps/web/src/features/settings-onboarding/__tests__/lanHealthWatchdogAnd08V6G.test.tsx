import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it } from "vitest";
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
		expect(report.checks.length).toBe(8);
		expect(report.overallStatus).toBe("ok");
		expect(report.okCount).toBe(8);
		expect(report.criticalCount).toBe(0);
		expect(report.attentionCount).toBe(0);

		const gb = 1024 * 1024 * 1024;
		expect(classifyMemoryProfileTierLabel(4 * gb)).toBe("профиль 4 ГБ ОЗУ");
		expect(classifyMemoryProfileTierLabel(8 * gb)).toBe("профиль 8 ГБ ОЗУ");
		expect(classifyMemoryProfileTierLabel(16 * gb)).toBe("профиль 16+ ГБ ОЗУ");
		expect(classifyMemoryProfileTierLabel(null)).toBe("профиль памяти не определён");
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

		expect(degraded.overallStatus).toBe("critical");
		expect(degraded.okCount).toBeLessThan(8);
		const byId = new Map(degraded.checks.map((c) => [c.id, c]));
		expect(byId.get("server_reachability")?.status).toBe("critical");
		expect(byId.get("lan_certificate")?.status).toBe("warning");
		expect(byId.get("lan_certificate")?.badgeLabel).toBe("Новый адрес");
		expect(byId.get("offline_and_queues")?.status).toBe("critical");
		expect(byId.get("backup_freshness")?.status).toBe("warning");
		expect(byId.get("backup_freshness")?.badgeLabel).toBe("Копий нет");
		expect(byId.get("warm_standby")?.status).toBe("critical");
		expect(byId.get("disk_and_memory")?.status).toBe("critical");
		expect(byId.get("schema_and_fencing")?.status).toBe("critical");
		expect(byId.get("schema_and_fencing")?.badgeLabel).toBe("Старый сервер");
	});

	it("3. LanHealthWatchdogCard renders all 8 checks in plain clinic Russian without IT jargon on layer 1", () => {
		const report = evaluateLanHealthWatchdog(makeHealthyWatchdogInput());
		const queryClient = new QueryClient();
		const html = renderToStaticMarkup(
			<QueryClientProvider client={queryClient}>
				<LanHealthWatchdogCard initialReport={report} />
			</QueryClientProvider>,
		);

		expect(html).toContain('data-testid="lan-health-watchdog-card"');
		expect(html).toContain('data-testid="lan-health-check-server_reachability"');
		expect(html).toContain('data-testid="lan-health-check-lan_certificate"');
		expect(html).toContain('data-testid="lan-health-check-realtime_and_db"');
		expect(html).toContain('data-testid="lan-health-check-offline_and_queues"');
		expect(html).toContain('data-testid="lan-health-check-backup_freshness"');
		expect(html).toContain('data-testid="lan-health-check-warm_standby"');
		expect(html).toContain('data-testid="lan-health-check-disk_and_memory"');
		expect(html).toContain('data-testid="lan-health-check-schema_and_fencing"');
		expect(html).toContain("Технические детали");
		// Technical details panel is collapsed by default
		expect(html).not.toContain('data-testid="lan-health-tech-details-panel"');
		// Zero dev jargon on Layer 1
		expect(html).not.toContain("PostgreSQL");
		expect(html).not.toContain("mDNS");
		expect(html).not.toContain("UDP");
		expect(html).not.toContain("IndexedDB");
		expect(html).not.toContain("fencing_epoch");
		expect(html).not.toContain("UUID");
		expect(html).not.toContain("1 клик");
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
			expect(cloudFound).toEqual([]);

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
			expect(loopbackFound).toEqual([]);
		} finally {
			globalThis.fetch = prevFetch;
		}
	});

	it("5. AuthHub displays Cloud mode by default in browser instead of confusing 'Не выбран'", () => {
		const html = renderToStaticMarkup(<AuthHub onSuccess={() => {}} />);
		expect(html).toContain("Облако DENTE");
		expect(html).not.toContain("Не выбран");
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
		expect(passportHtml).toContain("Роль устарела");
		expect(passportHtml).not.toContain("Копия готова");
		expect(passportHtml).not.toContain('data-testid="workstation-warm-standby-promote-btn"');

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
		expect(branchHtml).toContain("Роль устарела");
		expect(branchHtml).not.toContain("Локальная копия готова");
		expect(branchHtml).not.toContain("Перевести на резервный ПК");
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
		expect(singleMultiNic.hasConflict).toBe(false);
		expect(singleMultiNic.distinctServers.length).toBe(1);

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
		expect(conflict.hasConflict).toBe(true);
		expect(conflict.distinctServers.length).toBe(2);

		const preLoginHtml = renderToStaticMarkup(
			<PreLoginTopologyStep
				initialMode="solo_local"
				initialDetectedLanServers={twoMasters}
				onComplete={() => {}}
			/>,
		);
		expect(preLoginHtml).toContain('data-testid="prelogin-dual-master-conflict-banner"');
		expect(preLoginHtml).toContain("два разных главных компьютера");

		const watchdogReport = evaluateLanHealthWatchdog(
			makeHealthyWatchdogInput({
				dualMasterServers: conflict.distinctServers.map((s) => s.label),
			}),
		);
		const schemaCheck = watchdogReport.checks.find((c) => c.id === "schema_and_fencing");
		expect(schemaCheck?.status).toBe("critical");
		expect(schemaCheck?.badgeLabel).toBe("Два главных ПК");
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
		expect(diskCheck?.status).toBe("critical");
		expect(diskCheck?.summary).toContain("Критически мало места на диске");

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
			expect(res.ok).toBe(true);
			expect(res.relocated).toBe(true);
			expect(res.activeOrigin).toBe("https://192.168.1.105:4443");
			expect(memStorage.get("dente_lan_server_url")).toBe("https://192.168.1.105:4443");
			expect(memStorage.get("dente_active_api_base_url")).toBe("https://192.168.1.105:4443/api");
			expect(memStorage.get("dente_clinic_token")).toBe("tok-existing-clinic-session");
		} finally {
			Object.defineProperty(globalThis, "window", { configurable: true, value: prevWindow });
			Object.defineProperty(globalThis, "localStorage", {
				configurable: true,
				value: prevLocalStorage,
			});
		}
	});
});
