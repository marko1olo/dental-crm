/**
 * batch583Audit49LanM2mAuthAndFiscalParity6G.test.ts
 * Live PG18 + Fastify negative & contract suite for Audit49-RO (Batch583):
 * - LAN mesh M2M perimeter: bare/paired/auto-join clinicTokens rejected (401) on POST lan-mesh/handshake,
 *   POST lan-mesh/mutations, POST sync/mesh/exchange; minimal redacted payload on GET lan-mesh/status;
 *   scoped mesh_bridge token + optional DENTE_LAN_MESH_SECRET and staffToken pass.
 * - Workstations perimeter: GET /api/settings/v2/workstations requires staffToken (401 bare clinicToken);
 *   POST /heartbeat blocks clinicToken privilege escalation (server_host, localBridgesJson, peripheralsJson,
 *   lowSpecOverride, clinicId/chairId, role/tier change, existing server_host overwrite, fingerprint mismatch).
 * - scopedBridgeAuth hardening: explicit mismatched tokenScope beats pairedDevice/nodeId, non-clinic
 *   role/kind/type/userId rejected, auto-join pairedRole+nodeId rejected on asterisk/ami-event.
 * - Fiscal correction parity: offline KKT response and thrown Phase 2 print exception on both
 *   POST /api/fiscal/correction/prescription and POST /api/fiscal/correction/self-calculation persist
 *   retryCount=0, payloadJson.offlineAttempts=1, and valid ISO nextRetryAt via buildTransientOfflinePatch.
 */

import assert from "node:assert/strict";
import crypto from "node:crypto";
import { after, before, describe, it } from "node:test";
import { and, eq } from "drizzle-orm";
import Fastify, { type FastifyInstance } from "fastify";
import { generateUuidV7 } from "@dental/shared";
import {
	fiscalReceiptQueue,
	organizations,
	patients,
	users,
	workstationProfiles,
} from "../../db/schema.js";
import { registerFiscalReceiptRoutes } from "../../routes/fiscal/fiscalReceiptRoutes.js";
import { registerLanNetworkRoutes } from "../../routes/lanNetwork.js";
import { registerSettingsV2Routes } from "../../routes/settingsV2/index.js";
import { telephonyRoutes } from "../../routes/telephony/index.js";
import { authTokenSecret, resetAuthSecretCacheForTests } from "../../security/authSecret.js";
import {
	CLINIC_TOKEN_HEADER,
	invalidateStaffSessionCache,
	STAFF_TOKEN_HEADER,
} from "../../security/identity.js";
import { verifyClinicBridgeAccess } from "../../security/scopedBridgeAuth.js";
import { issueStaffSession } from "../../security/staffSessionService.js";
import { LanKktDriverService } from "../../services/hardware/index.js";
import {
	buildInternalAuthHeaders,
	LAN_MESH_BRIDGE_SECRET_ENV,
	LAN_MESH_BRIDGE_SECRET_HEADER,
} from "../../services/lanMeshModules/lanMeshEnvelope.pure.js";
import { getLanMeshService, resetLanMeshServiceForTest } from "../../services/lanMeshService.js";
import { signToken } from "../../utils/cryptoHelper.js";
import {
	fixtureUuid,
	purgeFixtureOrganizations,
	withFixtureTenant,
} from "../support/fixtureOrganizations.js";

const NS = `batch583Audit49-${process.pid}-${Date.now()}`;
const ORG_A = fixtureUuid(NS, 1);
const OWNER_A = fixtureUuid(NS, 10);
const PATIENT_A = fixtureUuid(NS, 20);
const TEST_SECRET = "batch583-audit49-lan-m2m-secret-key-48chars-plus!!";
const MESH_SECRET = "batch583-mesh-bridge-hmac-secret-32chars!!";

function readRecord(val: unknown): Record<string, unknown> {
	assert.ok(val && typeof val === "object" && !Array.isArray(val), "Expected plain object");
	return Object.fromEntries(Object.entries(val));
}

describe("Batch583 — Audit49-RO LAN M2M Perimeter, Workstations, scopedBridgeAuth & Fiscal Correction Parity", () => {
	const origEnv = { ...process.env };
	let app: FastifyInstance;
	let bareClinicToken = "";
	let pairedClinicToken = "";
	let autoJoinClinicToken = "";
	let wrongScopePairedToken = "";
	let boundFpClinicToken = "";
	let meshBridgeClinicToken = "";
	let ownerStaffToken = "";

	before(async () => {
		process.env.AUTH_TOKEN_SECRET = TEST_SECRET;
		process.env.KKT_MODEL = "emulator";
		delete process.env[LAN_MESH_BRIDGE_SECRET_ENV];
		delete process.env.DENTE_PBX_BRIDGE_SECRET;
		delete process.env.DENTE_MOBILE_COMPANION_SECRET;
		resetAuthSecretCacheForTests();
		resetLanMeshServiceForTest();

		await purgeFixtureOrganizations([ORG_A]);
		await withFixtureTenant(ORG_A, async (tx) => {
			await tx.insert(organizations).values({
				id: ORG_A,
				name: "Клиника Batch583",
				clinicMode: "small_clinic",
			});
			await tx.insert(users).values({
				id: OWNER_A,
				organizationId: ORG_A,
				fullName: "Владелец Batch583",
				role: "owner",
				isActive: true,
				isMedicalWorker: true,
			});
			await tx.insert(patients).values({
				id: PATIENT_A,
				organizationId: ORG_A,
				fullName: "Тестовый Пациент Batch583",
				phone: "+79995830001",
				status: "active",
			});
		});

		const secret = authTokenSecret();
		bareClinicToken = signToken({ organizationId: ORG_A, role: "clinic" }, secret, 3600);
		pairedClinicToken = signToken(
			{ organizationId: ORG_A, role: "clinic", pairedDevice: "Tablet Kiosk Lobby" },
			secret,
			3600,
		);
		autoJoinClinicToken = signToken(
			{
				organizationId: ORG_A,
				role: "clinic",
				nodeId: "tablet-auto-join-1",
				pairedRole: "doctor",
			},
			secret,
			3600,
		);
		wrongScopePairedToken = signToken(
			{
				organizationId: ORG_A,
				role: "clinic",
				pairedDevice: "Android Lobby",
				nodeId: "node-lobby",
				tokenScope: "kiosk_display",
			},
			secret,
			3600,
		);
		boundFpClinicToken = signToken(
			{
				organizationId: ORG_A,
				role: "clinic",
				deviceFingerprint: "fp-bound-kiosk-1",
			},
			secret,
			3600,
		);
		meshBridgeClinicToken = signToken(
			{
				organizationId: ORG_A,
				role: "clinic",
				nodeId: "mesh-peer-1",
				tokenScope: "mesh_bridge",
			},
			secret,
			3600,
		);
		ownerStaffToken = (
			await issueStaffSession({
				organizationId: ORG_A,
				user: {
					id: OWNER_A,
					fullName: "Владелец Batch583",
					role: "owner",
					isMedicalWorker: true,
				},
			})
		).staffToken;

		app = Fastify({ logger: false });
		await registerLanNetworkRoutes(app);
		registerSettingsV2Routes(app);
		await registerFiscalReceiptRoutes(app);
		await app.register(telephonyRoutes, { prefix: "/api/telephony" });
		await app.ready();
	});

	after(async () => {
		resetLanMeshServiceForTest();
		invalidateStaffSessionCache(OWNER_A, ORG_A);
		await purgeFixtureOrganizations([ORG_A]);
		await app.close();
		for (const key of Object.keys(process.env)) {
			if (!(key in origEnv)) delete process.env[key];
		}
		Object.assign(process.env, origEnv);
		resetAuthSecretCacheForTests();
	});

	it("1. LAN mesh mutations, handshake POST, and sync/mesh/exchange enforce least-privilege M2M/staff auth and redact status topology", async () => {
		const meshSvc = getLanMeshService({ clinicId: ORG_A });
		meshSvc.getTopology().addOrUpdatePeer({
			nodeId: "secret-peer-node-1",
			role: "doctor",
			ip: "10.42.9.88",
			port: 4199,
			appVersion: "2.4.0",
			schemaVersion: 360,
			lastSeen: Date.now(),
			status: "online",
		});

		// Bare clinicToken receives minimal status without internal IPs, ports, or peers array
		const statusClinicRes = await app.inject({
			method: "GET",
			url: "/api/network/lan-mesh/status",
			headers: { [CLINIC_TOKEN_HEADER]: bareClinicToken },
		});
		assert.equal(statusClinicRes.statusCode, 200, statusClinicRes.body);
		const clinicStatus = readRecord(statusClinicRes.json());
		const clinicLocalNode = readRecord(clinicStatus.localNode);
		assert.equal("ip" in clinicLocalNode, false);
		assert.equal("port" in clinicLocalNode, false);
		assert.equal("peerList" in clinicLocalNode, false);
		assert.equal(clinicStatus.masterNode, null);
		assert.deepEqual(clinicStatus.peers, []);
		assert.equal(clinicStatus.peersCount, 1);

		// Authenticated staff receives full LAN topology
		const statusStaffRes = await app.inject({
			method: "GET",
			url: "/api/network/lan-mesh/status",
			headers: {
				[CLINIC_TOKEN_HEADER]: bareClinicToken,
				[STAFF_TOKEN_HEADER]: ownerStaffToken,
			},
		});
		assert.equal(statusStaffRes.statusCode, 200, statusStaffRes.body);
		const staffStatus = readRecord(statusStaffRes.json());
		assert.ok(Array.isArray(staffStatus.peers) && staffStatus.peers.length === 1);

		const badMeshTokens = [
			bareClinicToken,
			pairedClinicToken,
			autoJoinClinicToken,
			wrongScopePairedToken,
		];
		for (const badToken of badMeshTokens) {
			const mutRes = await app.inject({
				method: "POST",
				url: "/api/network/lan-mesh/mutations",
				headers: { [CLINIC_TOKEN_HEADER]: badToken },
				payload: { mutations: [] },
			});
			assert.equal(mutRes.statusCode, 401, mutRes.body);
			assert.equal(readRecord(mutRes.json()).error, "MeshBridgeAuthRequired");

			const hsRes = await app.inject({
				method: "POST",
				url: "/api/network/lan-mesh/handshake",
				headers: {
					[CLINIC_TOKEN_HEADER]: badToken,
					"idempotency-key": generateUuidV7(),
				},
				payload: {
					nodeId: "spoof-node",
					clinicId: ORG_A,
					appVersion: "2.4.0",
					schemaVersion: 360,
					role: "doctor",
					ip: "127.0.0.1",
					port: 4100,
					peerList: [],
				},
			});
			assert.equal(hsRes.statusCode, 401, hsRes.body);
			assert.equal(readRecord(hsRes.json()).error, "MeshBridgeAuthRequired");

			const exchRes = await app.inject({
				method: "POST",
				url: "/api/sync/mesh/exchange",
				headers: { [CLINIC_TOKEN_HEADER]: badToken },
				payload: {
					exchangeId: generateUuidV7(),
					senderNodeId: "kiosk-1",
					senderRole: "doctor_tablet",
					senderVectorClock: { "kiosk-1": 1 },
					mutations: [],
					sentAt: new Date().toISOString(),
					organizationId: ORG_A,
				},
			});
			assert.equal(exchRes.statusCode, 401, exchRes.body);
			assert.equal(readRecord(exchRes.json()).error, "StaffAuthRequired");
		}

		// Even scoped mesh_bridge token MUST NOT pass /api/sync/mesh/exchange (staffToken required)
		const bridgeExchRes = await app.inject({
			method: "POST",
			url: "/api/sync/mesh/exchange",
			headers: { [CLINIC_TOKEN_HEADER]: meshBridgeClinicToken },
			payload: {
				exchangeId: generateUuidV7(),
				senderNodeId: "mesh-peer-1",
				senderRole: "doctor_tablet",
				senderVectorClock: { "mesh-peer-1": 1 },
				mutations: [],
				sentAt: new Date().toISOString(),
				organizationId: ORG_A,
			},
		});
		assert.equal(bridgeExchRes.statusCode, 401, bridgeExchRes.body);
		assert.equal(readRecord(bridgeExchRes.json()).error, "StaffAuthRequired");

		// Scoped mesh_bridge headers succeed on /lan-mesh/mutations & enforce DENTE_LAN_MESH_SECRET when set
		const okBridgeMut = await app.inject({
			method: "POST",
			url: "/api/network/lan-mesh/mutations",
			headers: buildInternalAuthHeaders(ORG_A, "mesh-peer-1"),
			payload: { mutations: [] },
		});
		assert.equal(okBridgeMut.statusCode, 200, okBridgeMut.body);

		process.env[LAN_MESH_BRIDGE_SECRET_ENV] = MESH_SECRET;
		try {
			const missingSecretMut = await app.inject({
				method: "POST",
				url: "/api/network/lan-mesh/mutations",
				headers: { [CLINIC_TOKEN_HEADER]: meshBridgeClinicToken },
				payload: { mutations: [] },
			});
			assert.equal(missingSecretMut.statusCode, 401, missingSecretMut.body);
			assert.equal(readRecord(missingSecretMut.json()).error, "MeshBridgeSecretRequired");

			const wrongSecretMut = await app.inject({
				method: "POST",
				url: "/api/network/lan-mesh/mutations",
				headers: {
					[CLINIC_TOKEN_HEADER]: meshBridgeClinicToken,
					[LAN_MESH_BRIDGE_SECRET_HEADER]: "wrong-secret",
				},
				payload: { mutations: [] },
			});
			assert.equal(wrongSecretMut.statusCode, 401, wrongSecretMut.body);

			const goodSecretMut = await app.inject({
				method: "POST",
				url: "/api/network/lan-mesh/mutations",
				headers: buildInternalAuthHeaders(ORG_A, "mesh-peer-1"),
				payload: { mutations: [] },
			});
			assert.equal(goodSecretMut.statusCode, 200, goodSecretMut.body);
		} finally {
			delete process.env[LAN_MESH_BRIDGE_SECRET_ENV];
		}

		// Staff token succeeds on /api/sync/mesh/exchange
		const staffExchRes = await app.inject({
			method: "POST",
			url: "/api/sync/mesh/exchange",
			headers: {
				[CLINIC_TOKEN_HEADER]: bareClinicToken,
				[STAFF_TOKEN_HEADER]: ownerStaffToken,
			},
			payload: {
				exchangeId: generateUuidV7(),
				senderNodeId: "doctor-web-1",
				senderRole: "doctor_tablet",
				senderVectorClock: { "doctor-web-1": 1 },
				mutations: [],
				sentAt: new Date().toISOString(),
				organizationId: ORG_A,
			},
		});
		assert.equal(staffExchRes.statusCode, 200, staffExchRes.body);
	});

	it("2. Workstations GET requires staffToken and POST heartbeat blocks clinicToken privilege escalation", async () => {
		// Seed authoritative server_host and kiosk rows as owner staff
		const seedServer = await app.inject({
			method: "POST",
			url: "/api/settings/v2/workstations/heartbeat",
			headers: {
				[CLINIC_TOKEN_HEADER]: bareClinicToken,
				[STAFF_TOKEN_HEADER]: ownerStaffToken,
				"idempotency-key": generateUuidV7(),
			},
			payload: {
				deviceFingerprint: "fp-main-server-host",
				displayName: "Главный сервер",
				platform: "electron_win",
				nodeRole: "server_host",
				lowSpecOverride: "force_full",
			},
		});
		assert.equal(seedServer.statusCode, 200, seedServer.body);

		const seedKiosk = await app.inject({
			method: "POST",
			url: "/api/settings/v2/workstations/heartbeat",
			headers: {
				[CLINIC_TOKEN_HEADER]: bareClinicToken,
				[STAFF_TOKEN_HEADER]: ownerStaffToken,
				"idempotency-key": generateUuidV7(),
			},
			payload: {
				deviceFingerprint: "fp-existing-kiosk",
				displayName: "Киоск ресепшена",
				platform: "web_desktop",
				nodeRole: "kiosk",
				hardwareTier: "low",
			},
		});
		assert.equal(seedKiosk.statusCode, 200, seedKiosk.body);

		// GET /workstations blocks bare and paired clinicTokens
		for (const badToken of [bareClinicToken, pairedClinicToken]) {
			const getRes = await app.inject({
				method: "GET",
				url: "/api/settings/v2/workstations",
				headers: { [CLINIC_TOKEN_HEADER]: badToken },
			});
			assert.equal(getRes.statusCode, 401, getRes.body);
			assert.equal(readRecord(getRes.json()).error, "StaffAuthRequired");
		}

		const forbiddenPayloads: Array<Record<string, unknown>> = [
			{
				deviceFingerprint: "fp-new-kiosk-escalate",
				displayName: "Фейковый сервер",
				platform: "web_desktop",
				nodeRole: "server_host",
			},
			{
				deviceFingerprint: "fp-new-kiosk-bridges",
				displayName: "Киоск",
				platform: "web_desktop",
				localBridgesJson: { kktHost: "10.0.0.99" },
			},
			{
				deviceFingerprint: "fp-new-kiosk-periph",
				displayName: "Киоск",
				platform: "web_desktop",
				peripheralsJson: { scanner: "spoof" },
			},
			{
				deviceFingerprint: "fp-new-kiosk-lowspec",
				displayName: "Киоск",
				platform: "web_desktop",
				lowSpecOverride: "force_low_spec",
			},
			{
				deviceFingerprint: "fp-main-server-host",
				displayName: "Угнанный сервер",
				platform: "web_desktop",
			},
			{
				deviceFingerprint: "fp-existing-kiosk",
				displayName: "Повышенный киоск",
				platform: "web_desktop",
				nodeRole: "client_workstation",
			},
			{
				deviceFingerprint: "fp-existing-kiosk",
				displayName: "Киоск",
				platform: "web_desktop",
				hardwareTier: "ultra",
			},
		];
		for (const payload of forbiddenPayloads) {
			const res = await app.inject({
				method: "POST",
				url: "/api/settings/v2/workstations/heartbeat",
				headers: { [CLINIC_TOKEN_HEADER]: pairedClinicToken },
				payload,
			});
			assert.equal(res.statusCode, 403, `Expected 403 for ${JSON.stringify(payload)}, got ${res.statusCode}: ${res.body}`);
		}

		// Bound deviceFingerprint token cannot heartbeat a different station
		const fpMismatch = await app.inject({
			method: "POST",
			url: "/api/settings/v2/workstations/heartbeat",
			headers: { [CLINIC_TOKEN_HEADER]: boundFpClinicToken },
			payload: {
				deviceFingerprint: "fp-other-kiosk",
				displayName: "Чужой киоск",
				platform: "web_desktop",
			},
		});
		assert.equal(fpMismatch.statusCode, 403, fpMismatch.body);

		// Unprivileged telemetry heartbeat for a new kiosk succeeds
		const okKiosk = await app.inject({
			method: "POST",
			url: "/api/settings/v2/workstations/heartbeat",
			headers: { [CLINIC_TOKEN_HEADER]: boundFpClinicToken },
			payload: {
				deviceFingerprint: "fp-bound-kiosk-1",
				displayName: "Киоск зала ожидания",
				platform: "web_desktop",
				nodeRole: "kiosk",
				lanIp: "192.168.1.44",
				appVersion: "2.4.0",
			},
		});
		assert.equal(okKiosk.statusCode, 200, okKiosk.body);

		const [serverAfter] = await withFixtureTenant(ORG_A, (tx) =>
			tx
				.select({ displayName: workstationProfiles.displayName, nodeRole: workstationProfiles.nodeRole })
				.from(workstationProfiles)
				.where(
					and(
						eq(workstationProfiles.organizationId, ORG_A),
						eq(workstationProfiles.deviceFingerprint, "fp-main-server-host"),
					),
				)
				.limit(1),
		);
		assert.equal(serverAfter?.displayName, "Главный сервер");
		assert.equal(serverAfter?.nodeRole, "server_host");
	});

	it("3. scopedBridgeAuth blocks explicit scope mismatch, non-clinic token claims, and auto-join pairedRole+nodeId on asterisk/ami-event", async () => {
		const secret = authTokenSecret();
		const portalToken = signToken(
			{ organizationId: ORG_A, kind: "patient_portal", pairedDevice: "Portal Spoof" },
			secret,
			3600,
		);
		const staffLikeToken = signToken(
			{ organizationId: ORG_A, role: "doctor", userId: OWNER_A, nodeId: "doc-node" },
			secret,
			3600,
		);
		const pairingToken = signToken(
			{ organizationId: ORG_A, type: "dente_lan_pairing", pairedDevice: "Pair Spoof" },
			secret,
			3600,
		);
		const pbxEmptyScopeToken = signToken(
			{ organizationId: ORG_A, role: "clinic", nodeId: "pbx-1", tokenScope: "   " },
			secret,
			3600,
		);
		const foreignOrgNodeToken = signToken(
			{ organizationId: fixtureUuid(NS, 99), role: "clinic", nodeId: "pbx-foreign" },
			secret,
			3600,
		);

		const makeMockReq = (tok: string): Parameters<typeof verifyClinicBridgeAccess>[0] => {
			const stub: Pick<Parameters<typeof verifyClinicBridgeAccess>[0], "headers"> = {
				headers: { [CLINIC_TOKEN_HEADER]: tok },
			};
			return Object.assign(Object.create(null), stub);
		};

		const baseCfg = {
			secretEnvVar: "DENTE_PBX_BRIDGE_SECRET",
			secretHeaderName: "x-dente-pbx-bridge-secret",
			allowedScopes: ["pbx_bridge"],
			allowNodeIdClaim: true,
			secretErrorCode: "PbxBridgeSecretRequired",
			secretErrorMessage: "secret",
			claimErrorCode: "PbxBridgeAuthRequired",
			claimErrorMessage: "claim",
		} as const;

		for (const bad of [
			wrongScopePairedToken,
			autoJoinClinicToken,
			portalToken,
			staffLikeToken,
			pairingToken,
			pbxEmptyScopeToken,
			foreignOrgNodeToken,
		]) {
			const res = verifyClinicBridgeAccess(
				makeMockReq(bad),
				{ authMode: "clinic_token", organizationId: ORG_A },
				baseCfg,
			);
			assert.equal(res.ok, false);
			if (!res.ok) assert.equal(res.statusCode, 401);
		}

		// Live Fastify route rejects auto-join tablet, wrongScope, and bare pairedDevice on asterisk/ami-event
		for (const bad of [autoJoinClinicToken, wrongScopePairedToken, pairedClinicToken]) {
			const amiRes = await app.inject({
				method: "POST",
				url: "/api/telephony/asterisk/ami-event",
				headers: {
					[CLINIC_TOKEN_HEADER]: bad,
					"idempotency-key": crypto.randomUUID(),
				},
				payload: {
					event: "Ringing",
					callerIdNum: "+79995830001",
					uniqueid: `ami-b583-${crypto.randomUUID().slice(0, 8)}`,
					exten: "101",
				},
			});
			assert.equal(amiRes.statusCode, 401, amiRes.body);
			assert.equal(readRecord(amiRes.json()).error, "PbxBridgeAuthRequired");
		}
	});

	it("4. Fiscal correction prescription & self-calculation use buildTransientOfflinePatch on offline status and Phase 2 throw", async () => {
		const origPrint = LanKktDriverService.printFiscalReceipt.bind(LanKktDriverService);
		const authHeaders = {
			[CLINIC_TOKEN_HEADER]: bareClinicToken,
			[STAFF_TOKEN_HEADER]: ownerStaffToken,
		};

		const baseItem = {
			name: "Коррекция приёма",
			priceKopecks: 150000,
			quantity: 1,
			amountKopecks: 150000,
			subject: "service",
			method: "full_payment",
			vatRate: "vat_none",
		};

		try {
			// (a) Prescription offline status
			LanKktDriverService.printFiscalReceipt = async () => ({
				success: false,
				status: "hardware_offline",
				receiptIssuedAt: new Date().toISOString(),
				errorCode: "OFFLINE",
				errorMessage: "ККТ недоступна",
			});

			const rxRes = await app.inject({
				method: "POST",
				url: "/api/fiscal/correction/prescription",
				headers: { ...authHeaders, "idempotency-key": generateUuidV7() },
				payload: {
					patientId: PATIENT_A,
					operationType: "income",
					customerContact: "+79995830001",
					cashierFullName: "Кассир Batch583",
					totalKopecks: 150000,
					cashKopecks: 150000,
					correctionDocNumber: "ПР-583/26",
					correctionDocDate: "2026-12-01",
					items: [baseItem],
				},
			});
			assert.equal(rxRes.statusCode, 201, rxRes.body);
			const rxQueueId = String(readRecord(rxRes.json()).correctionQueueId);

			// (b) Self-calculation Phase 2 thrown exception
			LanKktDriverService.printFiscalReceipt = async () => {
				throw new Error("Simulated KKT socket reset");
			};

			const selfRes = await app.inject({
				method: "POST",
				url: "/api/fiscal/correction/self-calculation",
				headers: { ...authHeaders, "idempotency-key": generateUuidV7() },
				payload: {
					patientId: PATIENT_A,
					operationType: "income",
					customerContact: "+79995830001",
					cashierFullName: "Кассир Batch583",
					totalKopecks: 150000,
					electronicCardKopecks: 150000,
					items: [baseItem],
				},
			});
			assert.equal(selfRes.statusCode, 201, selfRes.body);
			const selfBody = readRecord(selfRes.json());
			assert.equal(selfBody.status, "hardware_offline");
			const selfQueueId = String(selfBody.correctionQueueId);

			for (const queueId of [rxQueueId, selfQueueId]) {
				const [row] = await withFixtureTenant(ORG_A, (tx) =>
					tx
						.select()
						.from(fiscalReceiptQueue)
						.where(
							and(
								eq(fiscalReceiptQueue.organizationId, ORG_A),
								eq(fiscalReceiptQueue.id, queueId),
							),
						)
						.limit(1),
				);
				assert.ok(row);
				assert.equal(row.status, "hardware_offline");
				assert.equal(row.retryCount, 0);
				const payload = readRecord(row.payloadJson);
				assert.equal(payload.offlineAttempts, 1);
				assert.equal(typeof payload.nextRetryAt, "string");
				assert.ok(!Number.isNaN(Date.parse(String(payload.nextRetryAt))));
			}
		} finally {
			LanKktDriverService.printFiscalReceipt = origPrint;
		}
	});
});
