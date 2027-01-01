import assert from "node:assert/strict";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, it } from "node:test";
import { AuthHub } from "../../../components/auth/AuthHub";
import type {
	DesktopBranchLeaseStatus,
	DesktopNativeApi,
	DesktopWarmStandbyStatus,
	DesktopWorkstationIdentity,
	DesktopWorkstationLocalConfigPatch,
} from "../../../native/desktop/types";
import { PreLoginTopologyStep } from "../onboarding/PreLoginTopologyStep";
import {
	clearSavedTopologyProfile,
	readSavedDesktopTopologyRole,
	saveTopologyProfile,
	syncTopologyProfileFromDesktopIdentity,
} from "../onboarding/preLoginTopologyStorage";
import { submitAutoJoinPin } from "../../../components/network/lanQrModal/lanConnectionHelpers";
import { fetchDesktopWarmStandbyStatus } from "../../../native/workstation/workstationStandbyAndLeaseClient";
import { BranchOfflineLeaseAndStandbyCard } from "../sections/data/BranchOfflineLeaseAndStandbyCard";
import {
	warmStandbyClusterStatusDtoSchema,
	type ActiveBranchLeasesPayload,
	type WarmStandbyClusterStatusDto,
} from "../sections/data/branchLeasesAndStandbyApi";
import type { SettingsVisibilityContext } from "../shell/types";

const SOLO_VISIBILITY: SettingsVisibilityContext = {
	role: "doctor",
	isSoloDoctor: true,
	clinicMode: "solo_doctor",
	hasMultipleChairs: false,
	hasAssistants: false,
	hasDentalLab: false,
	hasPayrollModule: false,
	hasMarketingModule: false,
	hasAnalyticsModule: false,
	hasInventoryModule: true,
	canManageClinicSettings: true,
	canManageStaff: false,
	canManageBilling: true,
	canManageIntegrations: false,
};

const MULTI_CHAIR_DOCTOR_VISIBILITY: SettingsVisibilityContext = {
	...SOLO_VISIBILITY,
	role: "doctor",
	isSoloDoctor: false,
	clinicMode: "clinic",
	hasMultipleChairs: true,
	hasAssistants: true,
	canManageClinicSettings: false,
	canManageBilling: false,
};

const NETWORK_VISIBILITY: SettingsVisibilityContext = {
	...SOLO_VISIBILITY,
	role: "owner",
	isSoloDoctor: false,
	clinicMode: "network_clinic",
	hasMultipleChairs: true,
	hasAssistants: true,
	canManageStaff: true,
	canManageIntegrations: true,
};

const SAMPLE_LEASES: ActiveBranchLeasesPayload = {
	ok: true,
	leases: [
		{
			id: "01950000-0000-7000-8000-000000000101",
			organizationId: "01950000-0000-7000-8000-000000000001",
			clinicId: "01950000-0000-7000-8000-000000000011",
			deviceId: "reception-pc-north",
			legalInn: "7707083893",
			leaseEpoch: 3,
			status: "active",
			maxOfflineReceipts: 500,
			issuedAt: "2026-12-09T08:00:00.000Z",
			expiresAt: "2026-12-09T16:00:00.000Z",
		},
	],
	reserves: [
		{
			id: "01950000-0000-7000-8000-000000000201",
			organizationId: "01950000-0000-7000-8000-000000000001",
			leaseId: "01950000-0000-7000-8000-000000000101",
			clinicId: "01950000-0000-7000-8000-000000000011",
			walletSourceType: "family_group",
			walletId: "01950000-0000-7000-8000-000000000301",
			sourceLegalInn: "7707083893",
			offlineSpendReserveKopecks: 1500000,
			spentOfflineKopecks: 250000,
			status: "active",
		},
	],
};

const SAMPLE_STANDBY: WarmStandbyClusterStatusDto = {
	organizationId: "01950000-0000-7000-8000-000000000001",
	fencingEpoch: 2,
	heartbeatTimeoutSeconds: 30,
	currentChangeLogHeadSeq: 1024,
	primaryNode: {
		nodeId: "pc-main-1",
		displayName: "Главный ПК регистратуры",
		lanOrigin: "https://dente.local:4443",
		role: "primary",
		fencingEpoch: 2,
		lastHeartbeatAt: "2026-12-09T11:55:00.000Z",
		lastSyncedSeqId: 1024,
		registeredAt: "2026-12-09T08:00:00.000Z",
		secondsSinceHeartbeat: 120,
		isAlive: false,
		replicationLagSeq: 0,
	},
	standbyNodes: [
		{
			nodeId: "pc-standby-2",
			displayName: "Резервный ПК Кабинет 2",
			lanOrigin: "https://dente.local:4443",
			role: "warm_standby",
			fencingEpoch: 2,
			lastHeartbeatAt: "2026-12-09T11:59:55.000Z",
			lastSyncedSeqId: 1020,
			registeredAt: "2026-12-09T08:05:00.000Z",
			secondsSinceHeartbeat: 5,
			isAlive: true,
			replicationLagSeq: 4,
		},
	],
	fencedNodes: [],
	healthStatus: "primary_unreachable",
	canPromote: true,
	promoteBlockReason: null,
	lastFailover: null,
	evaluatedAt: "2026-12-09T12:00:00.000Z",
};

const SAMPLE_DESKTOP_STANDBY: DesktopWarmStandbyStatus = {
	roleStatus: "standby_idle",
	primaryServerUrl: "https://dente.local:4443",
	fencingEpoch: 2,
	lastSeqId: 1024,
	lastSnapshotPath: "C:\\ProgramData\\DenteCRM\\warm-standby\\latest.dentetb2",
	lastSnapshotSha256: "abcdef0123456789",
	lastSnapshotBytes: 1048576,
	lastSnapshotAtIso: "2026-12-09T11:58:00.000Z",
	lastMediaVaultSyncAtIso: "2026-12-09T11:58:00.000Z",
	mediaChunksSynced: 12,
	primaryReachable: true,
	consecutivePrimaryFailures: 0,
	primaryUnreachableSinceIso: null,
	promotedAtIso: null,
	promoteReason: null,
	lastError: null,
	updatedAtIso: "2026-12-09T11:58:00.000Z",
	running: true,
	isSyncing: false,
	canPromote: true,
};

const SAMPLE_DESKTOP_LEASE: DesktopBranchLeaseStatus = {
	status: "active",
	wanOnline: true,
	running: true,
	leaseId: "01950000-0000-7000-8000-000000000101",
	leaseEpoch: 3,
	clinicId: "01950000-0000-7000-8000-000000000011",
	deviceId: "reception-pc-north",
	legalInn: "7707083893",
	expiresAtIso: "2026-12-09T16:00:00.000Z",
	remainingMs: 14400000,
	signatureEd25519Present: true,
	escrowReserves: [],
	pendingSettlementsCount: 2,
	lastRefreshAtIso: "2026-12-09T12:00:00.000Z",
	lastSettleAtIso: null,
	lastError: null,
};

function createTestDesktopBridge(
	overrides: Partial<DesktopNativeApi> = {},
): DesktopNativeApi {
	return {
		isDesktop: true,
		platform: "win32",
		version: "0.1.0",
		listSerialPorts: async () => [],
		listTwainDevices: async () => [],
		acquireTwainImage: async () => ({ success: false }),
		printFiscalReceiptTcp: async () => ({ success: false }),
		watchLocalDicomFolder: async () => ({ success: true }),
		unwatchLocalDicomFolder: async () => ({ success: true }),
		...overrides,
	};
}

function setGlobalWindowBridge(bridge: DesktopNativeApi | undefined): () => void {
	const prevWindowDescriptor = Object.getOwnPropertyDescriptor(globalThis, "window");
	if (typeof globalThis.window === "undefined") {
		const fakeWindow: { denteDesktopNative?: DesktopNativeApi | undefined; location: { hash: string; origin: string; hostname: string } } = {
			denteDesktopNative: bridge,
			location: { hash: "", origin: "http://127.0.0.1:5173", hostname: "127.0.0.1" },
		};
		Object.defineProperty(globalThis, "window", {
			configurable: true,
			writable: true,
			value: fakeWindow,
		});
	} else {
		globalThis.window.denteDesktopNative = bridge;
	}

	return () => {
		if (prevWindowDescriptor) {
			Object.defineProperty(globalThis, "window", prevWindowDescriptor);
		} else {
			Reflect.deleteProperty(globalThis, "window");
		}
	};
}

afterEach(() => {
	clearSavedTopologyProfile();
});

describe("HYB-01 & HYB-03 & H-60 UI 6G Render Inquisition", () => {
	it("1. PreLoginTopologyStep renders all 4 plain-Russian mode cards with zero dev jargon", () => {
		const html = renderToStaticMarkup(
			<PreLoginTopologyStep initialMode="solo_local" onComplete={() => {}} />,
		);

		assert.ok(html.includes("Один компьютер (Соло)"));
		assert.ok(html.includes("Сервер клиники в локальной сети"));
		assert.ok(html.includes("Подключиться к компьютеру клиники (Кабинет)"));
		assert.ok(html.includes("Облако DENTE + локальный резерв"));
		assert.ok(html.includes("Настройка места"));
		assert.ok(html.includes('data-testid="prelogin-topology-continue-btn"'));
		assert.equal(html.includes("Шаг 0"), false);
		assert.equal(html.includes("PostgreSQL"), false);
		assert.equal(html.includes("SQLite"), false);
		assert.equal(html.includes("mDNS"), false);
		assert.equal(html.includes("IndexedDB"), false);
		assert.equal(html.includes(":4100"), false);
	});

	it("2. PreLoginTopologyStep in lan_client mode embeds LanClientJoinWizard and warm standby toggle", () => {
		const html = renderToStaticMarkup(
			<PreLoginTopologyStep initialMode="lan_client" onComplete={() => {}} />,
		);

		assert.ok(html.includes('data-testid="prelogin-topology-lan-join-box"'));
		assert.ok(html.includes('data-testid="prelogin-topology-standby-toggle"'));
		assert.ok(html.includes("https://dente.local:4443"));
		assert.ok(html.includes("6-значный PIN с главного ПК"));
		assert.equal(html.includes("http://192.168.1.100:4100"), false);
	});

	it("3. PreLoginTopologyStep in cloud_hybrid mode exposes cloud URL input and branch cache toggle without dev jargon", () => {
		const html = renderToStaticMarkup(
			<PreLoginTopologyStep initialMode="cloud_hybrid" onComplete={() => {}} />,
		);

		assert.ok(html.includes('data-testid="prelogin-topology-branch-cache-box"'));
		assert.ok(html.includes('data-testid="prelogin-cloud-server-url-input"'));
		assert.ok(html.includes("https://app.dentecrm.ru"));
		assert.ok(html.includes('data-testid="prelogin-topology-branch-cache-toggle"'));
		assert.ok(html.includes("Локальный резерв: включён"));
		assert.equal(html.includes("буфер"), false);
		assert.equal(html.includes("SQLite"), false);
		assert.equal(html.includes("0334"), false);
	});

	it("3b. 08V §1.1: PreLoginTopologyStep shows anti-duplicate-DB LAN banner when clinic server is detected", () => {
		const detected = [
			{
				label: "Главный компьютер клиники (192.168.1.50)",
				origin: "https://dente.local:4443",
				fallbackIpOrigin: "https://192.168.1.50:4443",
				address: "192.168.1.50",
			},
		];
		const soloHtml = renderToStaticMarkup(
			<PreLoginTopologyStep
				initialMode="solo_local"
				initialDetectedLanServers={detected}
				onComplete={() => {}}
			/>,
		);
		assert.ok(soloHtml.includes('data-testid="prelogin-topology-lan-detected-banner"'));
		assert.ok(soloHtml.includes("В сети клиники уже работает главный компьютер"));
		assert.ok(soloHtml.includes("Подключить этот кабинет"));

		// Banner disappears once user switches to lan_client
		const clientHtml = renderToStaticMarkup(
			<PreLoginTopologyStep
				initialMode="lan_client"
				initialDetectedLanServers={detected}
				onComplete={() => {}}
			/>,
		);
		assert.equal(clientHtml.includes('data-testid="prelogin-topology-lan-detected-banner"'), false);
	});

	it("4. AuthHub exposes Pre-Login topology selector button before sign-in", () => {
		const html = renderToStaticMarkup(<AuthHub onSuccess={() => {}} />);
		assert.ok(html.includes('data-testid="auth-open-topology-step0-btn"'));
		assert.ok(html.includes("Режим:"));
	});

	it("5. AuthHub opens PreLoginTopologyStep automatically on clean desktop launch without saved profile", () => {
		const restore = setGlobalWindowBridge(
			createTestDesktopBridge({
				getWorkstationIdentity: async () => ({
					deviceFingerprint: "fp-clean-boot-001",
					workstationId: null,
					hostname: "DESKTOP-CAB1",
					platform: "electron_win",
					displayName: "DESKTOP-CAB1",
					nodeRole: null,
					topologyConfigured: false,
					needsTopologySetup: true,
					lowSpecOverride: "auto",
				}),
			}),
		);
		try {
			const html = renderToStaticMarkup(<AuthHub onSuccess={() => {}} />);
			assert.ok(html.includes('data-testid="prelogin-topology-step"'));
			assert.ok(html.includes("Как будет работать этот компьютер?"));
		} finally {
			restore();
		}
	});

	it("6. saveTopologyProfile sends exact desktop nodeRole (solo_local, server_host, warm_standby, branch_cache, cloud_saas) and surfaces IPC errors", async () => {
		const recordedPatches: DesktopWorkstationLocalConfigPatch[] = [];
		const restore = setGlobalWindowBridge(
			createTestDesktopBridge({
				saveWorkstationLocalConfig: async (patch) => {
					recordedPatches.push(patch);
					return { ok: true };
				},
			}),
		);

		try {
			await saveTopologyProfile({ mode: "solo_local" });
			assert.equal(recordedPatches.at(-1)?.nodeRole, "solo_local");
			assert.equal(recordedPatches.at(-1)?.topologyConfigured, true);
			assert.equal(readSavedDesktopTopologyRole(), "solo_local");

			await saveTopologyProfile({ mode: "lan_server" });
			assert.equal(recordedPatches.at(-1)?.nodeRole, "server_host");

			await saveTopologyProfile({ mode: "lan_client", standbyEnabled: true });
			assert.equal(recordedPatches.at(-1)?.nodeRole, "warm_standby");

			await saveTopologyProfile({ mode: "cloud_hybrid", branchCacheEnabled: true });
			assert.equal(recordedPatches.at(-1)?.nodeRole, "branch_cache");

			await saveTopologyProfile({ mode: "cloud_hybrid", branchCacheEnabled: false });
			assert.equal(recordedPatches.at(-1)?.nodeRole, "cloud_saas");
		} finally {
			restore();
		}

		const restoreFail = setGlobalWindowBridge(
			createTestDesktopBridge({
				saveWorkstationLocalConfig: async () => ({
					ok: false,
					error: "Диск защищён от записи",
				}),
			}),
		);
		try {
			await assert.rejects(
				() => saveTopologyProfile({ mode: "lan_server" }),
				/Диск защищён от записи/,
			);
		} finally {
			restoreFail();
		}
	});

	it("7. syncTopologyProfileFromDesktopIdentity hydrates local topology from disk identity and ignores unconfigured nodes", () => {
		const unconfigured: DesktopWorkstationIdentity = {
			deviceFingerprint: "fp-unconf",
			workstationId: null,
			hostname: "PC-1",
			platform: "electron_win",
			displayName: "PC-1",
			nodeRole: null,
			topologyConfigured: false,
			needsTopologySetup: true,
			lowSpecOverride: "auto",
		};
		assert.equal(syncTopologyProfileFromDesktopIdentity(unconfigured), null);

		const standbyIdentity: DesktopWorkstationIdentity = {
			...unconfigured,
			nodeRole: "warm_standby",
			topologyConfigured: true,
			needsTopologySetup: false,
			clinicServerUrl: "https://dente.local:4443",
		};
		const synced = syncTopologyProfileFromDesktopIdentity(standbyIdentity);
		assert.equal(synced?.mode, "lan_client");
		assert.equal(synced?.standbyEnabled, true);
		assert.equal(readSavedDesktopTopologyRole(), "warm_standby");
	});

	it("8. BranchOfflineLeaseAndStandbyCard renders strictly 0px (empty) in solo_doctor AND for multi-chair role=doctor", () => {
		const soloHtml = renderToStaticMarkup(
			<BranchOfflineLeaseAndStandbyCard
				visibility={SOLO_VISIBILITY}
				initialLeasesData={SAMPLE_LEASES}
				initialStandbyStatus={SAMPLE_STANDBY}
			/>,
		);
		assert.equal(soloHtml, "");

		const doctorHtml = renderToStaticMarkup(
			<BranchOfflineLeaseAndStandbyCard
				visibility={MULTI_CHAIR_DOCTOR_VISIBILITY}
				initialLeasesData={SAMPLE_LEASES}
				initialStandbyStatus={SAMPLE_STANDBY}
			/>,
		);
		assert.equal(doctorHtml, "");
	});

	it("9. BranchOfflineLeaseAndStandbyCard renders 0334 escrow limits, desktop standby sync/promote and branch settle controls without dev jargon", () => {
		const html = renderToStaticMarkup(
			<BranchOfflineLeaseAndStandbyCard
				visibility={NETWORK_VISIBILITY}
				clinicId="01950000-0000-7000-8000-000000000011"
				clinicName="Филиал Север"
				initialLeasesData={SAMPLE_LEASES}
				initialStandbyStatus={SAMPLE_STANDBY}
				initialDesktopStandbyStatus={SAMPLE_DESKTOP_STANDBY}
				initialDesktopLeaseStatus={SAMPLE_DESKTOP_LEASE}
			/>,
		);

		assert.ok(html.includes("Автономный резерв филиала"));
		assert.ok(html.includes("Допуск активен"));
		assert.ok(html.includes("В очереди: 2"));
		assert.ok(html.includes("Продлить резерв"));
		assert.ok(html.includes("Отозвать допуск"));
		assert.ok(html.includes('data-testid="branch-lease-settle-btn"'));
		assert.ok(html.includes('data-testid="warm-standby-sync-now-btn"'));
		assert.ok(html.includes("Резервный компьютер в локальной сети"));
		assert.ok(html.includes("Главный ПК не отвечает"));
		assert.ok(html.includes("Резервный ПК Кабинет 2"));
		assert.ok(html.includes("Перевести на резервный ПК"));
		// Zero dev jargon check (Mandate 8zg)
		assert.equal(html.includes("Ed25519"), false);
		assert.equal(html.includes("lease_epoch"), false);
		assert.equal(html.includes("split-brain"), false);
		assert.equal(html.includes("0334"), false);
		assert.equal(html.includes("DENTETB2"), false);
		assert.equal(html.includes("SHA-256"), false);
		assert.equal(html.includes("fencingEpoch"), false);
		// snapshotSigningEnabled omitted -> no diagnostic line rendered
		assert.equal(html.includes('data-testid="warm-standby-signing-status"'), false);

		// snapshotSigningEnabled: true / false parsed cleanly and rendered without dev jargon
		const parsedOn = warmStandbyClusterStatusDtoSchema.safeParse({
			...SAMPLE_STANDBY,
			snapshotSigningEnabled: true,
		});
		assert.equal(parsedOn.success, true);
		const htmlSignedOn = renderToStaticMarkup(
			<BranchOfflineLeaseAndStandbyCard
				visibility={NETWORK_VISIBILITY}
				initialLeasesData={SAMPLE_LEASES}
				initialStandbyStatus={{ ...SAMPLE_STANDBY, snapshotSigningEnabled: true }}
			/>,
		);
		assert.ok(htmlSignedOn.includes("Подпись копий включена"));
		assert.equal(htmlSignedOn.includes("Ed25519"), false);
		assert.equal(htmlSignedOn.includes("HMAC"), false);

		const parsedOff = warmStandbyClusterStatusDtoSchema.safeParse({
			...SAMPLE_STANDBY,
			snapshotSigningEnabled: false,
		});
		assert.equal(parsedOff.success, true);
		const htmlSignedOff = renderToStaticMarkup(
			<BranchOfflineLeaseAndStandbyCard
				visibility={NETWORK_VISIBILITY}
				initialLeasesData={SAMPLE_LEASES}
				initialStandbyStatus={{ ...SAMPLE_STANDBY, snapshotSigningEnabled: false }}
			/>,
		);
		assert.ok(htmlSignedOff.includes("Подпись копий не настроена"));
		assert.equal(htmlSignedOff.includes("PEM"), false);
		assert.equal(htmlSignedOff.includes("503"), false);
	});

	it("10. submitAutoJoinPin falls back from dente.local to direct LAN IPv4 on Windows without Bonjour and pins Local Root CA", async () => {
		const calls: string[] = [];
		const trustedCalls: Array<{ caCertPem: string; expectedFingerprintSha256?: string | null | undefined }> = [];
		const prevFetch = globalThis.fetch;
		globalThis.fetch = (async (input: RequestInfo | URL) => {
			const url = String(input);
			calls.push(url);
			if (url.startsWith("https://dente.local:4443")) {
				throw new TypeError("getaddrinfo ENOTFOUND dente.local");
			}
			return new Response(
				JSON.stringify({
					ok: true,
					clinicToken: "tok-lan-joined-01",
					caCertPem: "-----BEGIN CERTIFICATE-----\nMIIB\n-----END CERTIFICATE-----\n",
					caFingerprintSha256: "b".repeat(64),
					join: { clinicToken: "tok-lan-joined-01", meshToken: "mesh-tok-01" },
				}),
				{ status: 200, headers: { "Content-Type": "application/json" } },
			);
		}) as typeof fetch;

		const restore = setGlobalWindowBridge(
			createTestDesktopBridge({
				trustLanCaCertificate: async (params) => {
					trustedCalls.push(params);
					return { ok: true, caFingerprintSha256: "b".repeat(64) };
				},
			}),
		);

		try {
			const res = await submitAutoJoinPin("https://dente.local:4443", "482910", "doctor", {
				fallbackOrigins: ["https://192.168.1.50:4443"],
			});
			assert.equal(res.ok, true);
			assert.equal(res.usedIpFallback, true);
			assert.equal(res.caTrusted, true);
			assert.equal(res.resolvedOrigin, "https://192.168.1.50:4443");
			assert.deepEqual(calls, [
				"https://dente.local:4443/api/network/mesh/auto-join/verify",
				"https://192.168.1.50:4443/api/network/mesh/auto-join/verify",
			]);
			assert.equal(trustedCalls.length, 1);
			assert.equal(trustedCalls[0]?.expectedFingerprintSha256, "b".repeat(64));
		} finally {
			globalThis.fetch = prevFetch;
			restore();
		}

		// Verify fenced_split_brain status from WarmLanStandbyDaemon is accepted by Zod schema
		const restoreStandby = setGlobalWindowBridge(
			createTestDesktopBridge({
				warmStandbyGetStatus: async () => ({
					...SAMPLE_DESKTOP_STANDBY,
					roleStatus: "fenced_split_brain",
				}),
			}),
		);
		try {
			const fencedStatus = await fetchDesktopWarmStandbyStatus();
			assert.equal(fencedStatus?.roleStatus, "fenced_split_brain");
		} finally {
			restoreStandby();
		}
	});
});
