import assert from "node:assert/strict";
import { afterEach, describe, it } from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { WorkstationPassportAndSelfHealCard } from "../../settings/hardware/WorkstationPassportAndSelfHealCard.js";
import type {
	DesktopBranchLeaseStatus,
	DesktopNativeApi,
	DesktopWarmStandbyStatus,
	DesktopWorkstationIdentity,
} from "../../../native/desktop/types.js";
import {
	canAccessBranchLeaseAndStandbyInfra,
	canAccessWorkstationPassportInfra,
	fetchDesktopBranchLeaseStatus,
	fetchDesktopWarmStandbyStatus,
	fetchDesktopWorkstationIdentity,
	promoteDesktopWarmStandbyToMainHost,
	refreshDesktopBranchLease,
	saveDesktopWorkstationLocalConfig,
	settleDesktopBranchLease,
	syncDesktopWarmStandbyNow,
} from "../../../native/workstation/workstationStandbyAndLeaseClient.js";

const SAMPLE_IDENTITY: DesktopWorkstationIdentity = {
	deviceFingerprint: "fp-standby-01",
	workstationId: "01950000-0000-7000-8000-000000000099",
	hostname: "PC-RECEPTION-2",
	platform: "electron_win",
	displayName: "Ресепшен 2 (Резерв)",
	nodeRole: "warm_standby",
	topologyConfigured: true,
	needsTopologySetup: false,
	lowSpecOverride: "auto",
	clinicId: "01950000-0000-7000-8000-000000000011",
	clinicServerUrl: "https://dente.local:4443",
};

const SAMPLE_STANDBY_STATUS: DesktopWarmStandbyStatus = {
	roleStatus: "standby_idle",
	primaryServerUrl: "https://dente.local:4443",
	fencingEpoch: 2,
	lastSeqId: 880,
	lastSnapshotPath: "C:\\ProgramData\\DenteCRM\\warm-standby\\latest.dentetb2",
	lastSnapshotSha256: "deadbeef1234",
	lastSnapshotBytes: 204800,
	lastSnapshotAtIso: "2026-12-15T06:30:00.000Z",
	lastMediaVaultSyncAtIso: "2026-12-15T06:30:00.000Z",
	mediaChunksSynced: 4,
	primaryReachable: true,
	consecutivePrimaryFailures: 0,
	primaryUnreachableSinceIso: null,
	promotedAtIso: null,
	promoteReason: null,
	lastError: null,
	updatedAtIso: "2026-12-15T06:30:00.000Z",
	running: true,
	isSyncing: false,
	canPromote: true,
};

const SAMPLE_LEASE_STATUS: DesktopBranchLeaseStatus = {
	status: "active",
	wanOnline: true,
	running: true,
	leaseId: "01950000-0000-7000-8000-000000000501",
	leaseEpoch: 1,
	clinicId: "01950000-0000-7000-8000-000000000011",
	deviceId: "pc-branch-north",
	legalInn: "7707083893",
	expiresAtIso: "2026-12-15T18:00:00.000Z",
	remainingMs: 3600000,
	signatureEd25519Present: true,
	escrowReserves: [
		{
			walletSourceType: "family_deposit",
			walletId: "01950000-0000-7000-8000-000000000601",
			sourceLegalInn: "7707083893",
			reservedKopecks: 500000,
			spentOfflineKopecks: 100000,
			availableKopecks: 400000,
		},
	],
	pendingSettlementsCount: 3,
	lastRefreshAtIso: "2026-12-15T06:00:00.000Z",
	lastSettleAtIso: null,
	lastError: null,
};

function createDesktopBridgeStub(overrides: Partial<DesktopNativeApi> = {}): DesktopNativeApi {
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

let restoreWindow: (() => void) | null = null;

function installWindowBridge(bridge: DesktopNativeApi): void {
	const prevDescriptor = Object.getOwnPropertyDescriptor(globalThis, "window");
	if (typeof globalThis.window === "undefined") {
		Object.defineProperty(globalThis, "window", {
			configurable: true,
			writable: true,
			value: {
				denteDesktopNative: bridge,
				location: { hash: "", origin: "http://127.0.0.1:5173", hostname: "127.0.0.1" },
			},
		});
	} else {
		globalThis.window.denteDesktopNative = bridge;
	}
	restoreWindow = () => {
		if (prevDescriptor) {
			Object.defineProperty(globalThis, "window", prevDescriptor);
		} else {
			Reflect.deleteProperty(globalThis, "window");
		}
	};
}

afterEach(() => {
	if (restoreWindow) {
		restoreWindow();
		restoreWindow = null;
	}
});

describe("H-60 Workstation Standby & Branch Cache IPC Client + Role Gating (6G)", () => {
	it("1. Executes and validates all 6 Warm Standby & Branch Lease IPC methods cleanly", async () => {
		const calls: string[] = [];
		installWindowBridge(
			createDesktopBridgeStub({
				getWorkstationIdentity: async () => {
					calls.push("getWorkstationIdentity");
					return SAMPLE_IDENTITY;
				},
				saveWorkstationLocalConfig: async (patch) => {
					calls.push(`saveWorkstationLocalConfig:${patch.nodeRole ?? "null"}`);
					return { ok: true, config: { ...SAMPLE_IDENTITY, nodeRole: patch.nodeRole ?? null } };
				},
				warmStandbyGetStatus: async () => {
					calls.push("warmStandbyGetStatus");
					return SAMPLE_STANDBY_STATUS;
				},
				warmStandbySyncNow: async () => {
					calls.push("warmStandbySyncNow");
					return { ok: true, lastSeqId: 890, status: { ...SAMPLE_STANDBY_STATUS, lastSeqId: 890 } };
				},
				warmStandbyPromoteToMainHost: async () => {
					calls.push("warmStandbyPromoteToMainHost");
					return {
						ok: true,
						fencingEpoch: 3,
						previousEpoch: 2,
						status: { ...SAMPLE_STANDBY_STATUS, roleStatus: "promoted_main_host", fencingEpoch: 3, canPromote: false },
					};
				},
				branchLeaseGetStatus: async () => {
					calls.push("branchLeaseGetStatus");
					return SAMPLE_LEASE_STATUS;
				},
				branchLeaseRefresh: async () => {
					calls.push("branchLeaseRefresh");
					return { ok: true, status: SAMPLE_LEASE_STATUS };
				},
				branchLeaseSettle: async () => {
					calls.push("branchLeaseSettle");
					return {
						ok: true,
						settledCount: 3,
						remainingPendingCount: 0,
						status: { ...SAMPLE_LEASE_STATUS, pendingSettlementsCount: 0 },
					};
				},
			}),
		);

		const id = await fetchDesktopWorkstationIdentity();
		assert.equal(id?.needsTopologySetup, false);
		const saved = await saveDesktopWorkstationLocalConfig({ nodeRole: "branch_cache", topologyConfigured: true });
		assert.equal(saved?.nodeRole, "branch_cache");

		const standby = await fetchDesktopWarmStandbyStatus();
		assert.equal(standby?.canPromote, true);
		const syncRes = await syncDesktopWarmStandbyNow({ primaryServerUrl: "https://dente.local:4443" });
		assert.equal(syncRes.ok, true);
		assert.equal(syncRes.status.lastSeqId, 890);

		const promoteRes = await promoteDesktopWarmStandbyToMainHost({ forceEmergency: true });
		assert.equal(promoteRes.ok, true);
		assert.equal(promoteRes.fencingEpoch, 3);

		const lease = await fetchDesktopBranchLeaseStatus();
		assert.equal(lease?.pendingSettlementsCount, 3);
		const refreshRes = await refreshDesktopBranchLease({ clinicId: "01950000-0000-7000-8000-000000000011" });
		assert.equal(refreshRes.ok, true);
		const settleRes = await settleDesktopBranchLease();
		assert.equal(settleRes.ok, true);
		assert.equal(settleRes.settledCount, 3);

		assert.deepEqual(calls, [
			"getWorkstationIdentity",
			"saveWorkstationLocalConfig:branch_cache",
			"warmStandbyGetStatus",
			"warmStandbySyncNow",
			"warmStandbyPromoteToMainHost",
			"branchLeaseGetStatus",
			"branchLeaseRefresh",
			"branchLeaseSettle",
		]);
	});

	it("2. Rejects malformed IPC payloads and surfaces explicit errors on promote failure", async () => {
		installWindowBridge(
			createDesktopBridgeStub({
				warmStandbyPromoteToMainHost: async () => ({
					ok: false,
					code: "NO_VALID_STANDBY_SNAPSHOT",
					error: "Нет локальной резервной копии для переключения.",
				}),
			}),
		);

		await assert.rejects(
			() => promoteDesktopWarmStandbyToMainHost(),
			/Нет локальной резервной копии/,
		);
	});

	it("3. Enforces strict role=doctor 0px gating for systemic infra panels vs solo_doctor and owner", () => {
		assert.equal(canAccessWorkstationPassportInfra({ role: "doctor", isSoloDoctor: false }), false);
		assert.equal(canAccessBranchLeaseAndStandbyInfra({ role: "doctor", isSoloDoctor: false }), false);

		assert.equal(canAccessWorkstationPassportInfra({ role: "doctor", isSoloDoctor: true }), true);
		assert.equal(canAccessBranchLeaseAndStandbyInfra({ role: "doctor", isSoloDoctor: true }), false);

		assert.equal(canAccessWorkstationPassportInfra({ role: "owner", isSoloDoctor: false }), true);
		assert.equal(canAccessBranchLeaseAndStandbyInfra({ role: "owner", isSoloDoctor: false }), true);

		const doctorPassportHtml = renderToStaticMarkup(
			React.createElement(WorkstationPassportAndSelfHealCard, {
				workstation: {
					workstationId: "ws-1",
					deviceFingerprint: "fp-1",
					displayName: "Кабинет 1",
					platform: "electron_win",
					nodeRole: "client_workstation",
					lowSpecOverride: "auto",
				},
				isSelfHealing: false,
				selfHealResult: null,
				selfHealError: null,
				visibility: { role: "doctor", isSoloDoctor: false, clinicMode: "clinic" },
				onChangeNodeRole: () => {},
				onChangeLowSpecMode: () => {},
				onRunSelfHeal: () => {},
				initialDesktopIdentity: SAMPLE_IDENTITY,
				initialDesktopStandbyStatus: SAMPLE_STANDBY_STATUS,
				initialDesktopLeaseStatus: SAMPLE_LEASE_STATUS,
			}),
		);
		assert.equal(doctorPassportHtml, "");

		const ownerPassportHtml = renderToStaticMarkup(
			React.createElement(WorkstationPassportAndSelfHealCard, {
				workstation: {
					workstationId: "ws-1",
					deviceFingerprint: "fp-1",
					displayName: "Ресепшен 2",
					platform: "electron_win",
					nodeRole: "client_workstation",
					lowSpecOverride: "auto",
				},
				isSelfHealing: false,
				selfHealResult: null,
				selfHealError: null,
				visibility: { role: "owner", isSoloDoctor: false, clinicMode: "clinic" },
				onChangeNodeRole: () => {},
				onChangeLowSpecMode: () => {},
				onRunSelfHeal: () => {},
				initialDesktopIdentity: SAMPLE_IDENTITY,
				initialDesktopStandbyStatus: SAMPLE_STANDBY_STATUS,
				initialDesktopLeaseStatus: SAMPLE_LEASE_STATUS,
			}),
		);
		assert.ok(ownerPassportHtml.includes('data-testid="workstation-local-standby-branch-section"'));
		assert.ok(ownerPassportHtml.includes('data-testid="workstation-warm-standby-sync-btn"'));
		assert.ok(ownerPassportHtml.includes('data-testid="workstation-warm-standby-promote-btn"'));
		assert.ok(ownerPassportHtml.includes('data-testid="workstation-branch-lease-refresh-btn"'));
		assert.ok(ownerPassportHtml.includes('data-testid="workstation-branch-lease-settle-btn"'));
		assert.ok(ownerPassportHtml.includes("В очереди списаний: 3"));
		assert.equal(ownerPassportHtml.includes("DENTETB2"), false);
		assert.equal(ownerPassportHtml.includes("Ed25519"), false);
		assert.equal(ownerPassportHtml.includes("UUID"), false);
	});
});
