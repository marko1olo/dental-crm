import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { AuthHub } from "../../../components/auth/AuthHub";
import { PreLoginTopologyStep } from "../onboarding/PreLoginTopologyStep";
import { BranchOfflineLeaseAndStandbyCard } from "../sections/data/BranchOfflineLeaseAndStandbyCard";
import type {
	ActiveBranchLeasesPayload,
	WarmStandbyClusterStatusDto,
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

describe("HYB-01 & HYB-03 UI 6G Render Inquisition", () => {
	it("1. PreLoginTopologyStep renders all 4 plain-Russian mode cards with zero dev jargon", () => {
		const html = renderToStaticMarkup(
			<PreLoginTopologyStep initialMode="solo_local" onComplete={() => {}} />,
		);

		expect(html).toContain("Один компьютер (Соло)");
		expect(html).toContain("Сервер клиники в локальной сети");
		expect(html).toContain("Подключиться к компьютеру клиники (Кабинет)");
		expect(html).toContain("Облако DENTE + локальный резерв");
		expect(html).toContain('data-testid="prelogin-topology-continue-btn"');
		expect(html).not.toContain("PostgreSQL");
		expect(html).not.toContain("mDNS");
		expect(html).not.toContain("IndexedDB");
		expect(html).not.toContain(":4100");
	});

	it("2. PreLoginTopologyStep in lan_client mode embeds LanClientJoinWizard with HTTPS dente.local:4443 and 6-digit PIN", () => {
		const html = renderToStaticMarkup(
			<PreLoginTopologyStep initialMode="lan_client" onComplete={() => {}} />,
		);

		expect(html).toContain('data-testid="prelogin-topology-lan-join-box"');
		expect(html).toContain("https://dente.local:4443");
		expect(html).toContain("6-значный PIN с главного ПК");
		expect(html).not.toContain("http://192.168.1.100:4100");
	});

	it("3. AuthHub exposes Pre-Login topology selector button before sign-in", () => {
		const html = renderToStaticMarkup(<AuthHub onSuccess={() => {}} />);
		expect(html).toContain('data-testid="auth-open-topology-step0-btn"');
		expect(html).toContain("Режим:");
	});

	it("4. BranchOfflineLeaseAndStandbyCard renders strictly 0px (empty) in solo_doctor mode (Mandate 8n)", () => {
		const soloHtml = renderToStaticMarkup(
			<BranchOfflineLeaseAndStandbyCard
				visibility={SOLO_VISIBILITY}
				initialLeasesData={SAMPLE_LEASES}
				initialStandbyStatus={SAMPLE_STANDBY}
			/>,
		);
		expect(soloHtml).toBe("");
	});

	it("5. BranchOfflineLeaseAndStandbyCard renders 0334 escrow limits in DenteMoney and Warm Standby failover controls for multi-branch clinics", () => {
		const html = renderToStaticMarkup(
			<BranchOfflineLeaseAndStandbyCard
				visibility={NETWORK_VISIBILITY}
				clinicId="01950000-0000-7000-8000-000000000011"
				clinicName="Филиал Север"
				initialLeasesData={SAMPLE_LEASES}
				initialStandbyStatus={SAMPLE_STANDBY}
			/>,
		);

		expect(html).toContain("Автономный резерв филиала");
		expect(html).toContain("Допуск активен");
		expect(html).toContain("15");
		expect(html).toContain("12");
		expect(html).toContain("Продлить резерв");
		expect(html).toContain("Отозвать допуск");
		expect(html).toContain("Резервный компьютер в локальной сети");
		expect(html).toContain("Главный ПК не отвечает");
		expect(html).toContain("Резервный ПК Кабинет 2");
		expect(html).toContain("Перевести на резервный ПК");
		// Zero dev jargon check (Mandate 8zg)
		expect(html).not.toContain("Ed25519");
		expect(html).not.toContain("lease_epoch");
		expect(html).not.toContain("split-brain");
		expect(html).not.toContain("0334");
	});
});
