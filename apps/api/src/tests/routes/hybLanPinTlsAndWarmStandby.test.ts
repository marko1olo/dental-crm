import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import * as crypto from "node:crypto";
import Fastify from "fastify";
import { eq } from "drizzle-orm";
import {
	CANONICAL_LAN_HTTPS_PORT,
	CANONICAL_LAN_LOCAL_HOSTNAME,
	generateUuidV7,
} from "@dental/shared";
import { withSuperuserBypass, withTenantWriteCtx } from "../../db/rls.js";
import { organizations, syncChangeLog } from "../../db/schema/index.js";
import {
	clearAutoJoinRateLimitsForTest,
	clearPairingNoncesForTest,
	registerLanNetworkRoutes,
} from "../../routes/lanNetwork.js";
import { authTokenSecret } from "../../security/authSecret.js";
import { CLINIC_TOKEN_HEADER } from "../../security/identity.js";
import { resetLanMeshAutoJoinServiceForTest } from "../../services/lanMeshAutoJoinService.js";
import { signToken } from "../../utils/cryptoHelper.js";

describe("HYB-02 & HYB-04 API Integration: 6-Digit LAN PIN, HTTPS :4443 Origin & Warm LAN Standby Failover (PG18)", () => {
	const testOrgId = crypto.randomUUID();
	let app: ReturnType<typeof Fastify>;
	let clinicToken: string;

	before(async () => {
		clearPairingNoncesForTest();
		clearAutoJoinRateLimitsForTest();
		resetLanMeshAutoJoinServiceForTest();

		await withSuperuserBypass(async (tx) => {
			await tx
				.insert(organizations)
				.values({
					id: testOrgId,
					name: "HYB Warm Standby Test Clinic",
					email: `hyb-${testOrgId.slice(0, 8)}@test.local`,
					passwordHash: "synthetic-test-hash",
				})
				.onConflictDoNothing();
		});

		await withTenantWriteCtx(testOrgId, async (tx) => {
			await tx.insert(syncChangeLog).values({
				organizationId: testOrgId,
				entityKind: "patient",
				entityId: crypto.randomUUID(),
				op: "upsert",
			});
		});

		app = Fastify();
		await registerLanNetworkRoutes(app);
		await app.ready();

		clinicToken = signToken(
			{
				organizationId: testOrgId,
				role: "clinic",
				pairedDevice: "Main Reception Host",
			},
			authTokenSecret(),
			3600,
		);
	});

	after(async () => {
		await app.close();
		resetLanMeshAutoJoinServiceForTest();
		await withSuperuserBypass(async (tx) => {
			await tx.delete(organizations).where(eq(organizations.id, testOrgId));
		});
	});

	it("1. HYB-02: /lan-info and /pair/generate issue unified 6-digit PIN and canonical HTTPS :4443 origin", async () => {
		const infoRes = await app.inject({
			method: "GET",
			url: "/api/network/lan-info",
			headers: { [CLINIC_TOKEN_HEADER]: clinicToken },
		});
		assert.strictEqual(infoRes.statusCode, 200);
		const info = infoRes.json();
		assert.strictEqual(info.ok, true);
		assert.match(info.pairingPin, /^\d{6}$/, "lan-info pairingPin must be strictly 6 digits");
		assert.strictEqual(info.httpsPort, CANONICAL_LAN_HTTPS_PORT);
		assert.strictEqual(
			info.lanMdnsOrigin,
			`https://${CANONICAL_LAN_LOCAL_HOSTNAME}:${CANONICAL_LAN_HTTPS_PORT}`,
		);
		assert.ok(
			typeof info.pairingUrl === "string" && info.pairingUrl.startsWith("https://"),
			`Expected HTTPS pairingUrl, got: ${String(info.pairingUrl)}`,
		);
		assert.ok(!info.pairingUrl.includes(":4100"), "pairingUrl must not reference legacy :4100");

		const genRes = await app.inject({
			method: "POST",
			url: "/api/network/pair/generate",
			headers: { [CLINIC_TOKEN_HEADER]: clinicToken },
			payload: { role: "doctor" },
		});
		assert.strictEqual(genRes.statusCode, 200);
		const gen = genRes.json();
		assert.match(gen.pairingPin, /^\d{6}$/, "pair/generate must issue 6-digit PIN");
		assert.ok(gen.pairingUrl.startsWith("https://"));

		// Legacy 4-digit PIN is strictly rejected
		const bad4DigitRes = await app.inject({
			method: "POST",
			url: "/api/network/pair/verify",
			payload: { token: gen.pairingToken, pin: "1234" },
		});
		assert.strictEqual(bad4DigitRes.statusCode, 401);
		assert.strictEqual(bad4DigitRes.json().error, "InvalidPairingPin");

		// Valid 6-digit PIN succeeds
		const goodVerifyRes = await app.inject({
			method: "POST",
			url: "/api/network/pair/verify",
			payload: { token: gen.pairingToken, pin: gen.pairingPin, deviceName: "Cabinet 2 iPad" },
		});
		assert.strictEqual(goodVerifyRes.statusCode, 200);
		assert.strictEqual(goodVerifyRes.json().ok, true);
	});

	it("2. HYB-04: Warm LAN Standby enforces auth, tracks sync_change_log watermark, and prevents split-brain via fencingEpoch", async () => {
		// Unauthenticated request rejected with 401
		const unauthRes = await app.inject({
			method: "GET",
			url: "/api/network/lan-standby/status",
		});
		assert.strictEqual(unauthRes.statusCode, 401);

		// Initial status is unconfigured with live changeLog headSeq > 0
		const initRes = await app.inject({
			method: "GET",
			url: "/api/network/lan-standby/status",
			headers: { [CLINIC_TOKEN_HEADER]: clinicToken },
		});
		assert.strictEqual(initRes.statusCode, 200);
		const initJson = initRes.json();
		assert.strictEqual(initJson.ok, true);
		assert.strictEqual(initJson.status.healthStatus, "unconfigured");
		assert.strictEqual(initJson.status.fencingEpoch, 1);
		assert.ok(initJson.status.currentChangeLogHeadSeq >= 1);
		const headSeq: number = initJson.status.currentChangeLogHeadSeq;

		// Register primary and warm standby nodes
		const regPrimaryRes = await app.inject({
			method: "POST",
			url: "/api/network/lan-standby/register",
			headers: {
				[CLINIC_TOKEN_HEADER]: clinicToken,
				"Idempotency-Key": generateUuidV7(),
			},
			payload: {
				nodeId: "pc-main-reception",
				displayName: "Главный ПК регистратуры",
				lanOrigin: "https://dente.local:4443",
				role: "primary",
				lastSyncedSeqId: headSeq,
			},
		});
		assert.strictEqual(regPrimaryRes.statusCode, 200);

		const regStandbyRes = await app.inject({
			method: "POST",
			url: "/api/network/lan-standby/register",
			headers: {
				[CLINIC_TOKEN_HEADER]: clinicToken,
				"Idempotency-Key": generateUuidV7(),
			},
			payload: {
				nodeId: "pc-standby-cab2",
				displayName: "Резервный ПК Кабинет 2",
				lanOrigin: "192.168.1.52",
				role: "warm_standby",
				lastSyncedSeqId: headSeq,
			},
		});
		assert.strictEqual(regStandbyRes.statusCode, 200);
		const regStandbyJson = regStandbyRes.json();
		assert.strictEqual(regStandbyJson.status.healthStatus, "healthy");
		assert.strictEqual(regStandbyJson.node.lanOrigin, "https://192.168.1.52:4443");

		// Heartbeat updates watermark
		const hbRes = await app.inject({
			method: "POST",
			url: "/api/network/lan-standby/heartbeat",
			headers: {
				[CLINIC_TOKEN_HEADER]: clinicToken,
				"Idempotency-Key": generateUuidV7(),
			},
			payload: {
				nodeId: "pc-standby-cab2",
				fencingEpoch: 1,
				lastSyncedSeqId: headSeq,
				snapshotSizeBytes: 12582912,
			},
		});
		assert.strictEqual(hbRes.statusCode, 200);
		assert.strictEqual(hbRes.json().fencingEpoch, 1);

		// Promote while primary is healthy and forceEmergency=false -> 409 PRIMARY_STILL_HEALTHY
		const blockedPromoteRes = await app.inject({
			method: "POST",
			url: "/api/network/lan-standby/promote",
			headers: {
				[CLINIC_TOKEN_HEADER]: clinicToken,
				"Idempotency-Key": generateUuidV7(),
			},
			payload: {
				standbyNodeId: "pc-standby-cab2",
				expectedFencingEpoch: 1,
				reason: "Проверка защиты от случайного переключения",
				forceEmergency: false,
			},
		});
		assert.strictEqual(blockedPromoteRes.statusCode, 409);
		assert.strictEqual(blockedPromoteRes.json().error, "PRIMARY_STILL_HEALTHY");

		// Promote with stale expectedFencingEpoch -> 409 FENCING_EPOCH_MISMATCH
		const wrongEpochRes = await app.inject({
			method: "POST",
			url: "/api/network/lan-standby/promote",
			headers: {
				[CLINIC_TOKEN_HEADER]: clinicToken,
				"Idempotency-Key": generateUuidV7(),
			},
			payload: {
				standbyNodeId: "pc-standby-cab2",
				expectedFencingEpoch: 99,
				reason: "Тест неверной эпохи",
				forceEmergency: true,
			},
		});
		assert.strictEqual(wrongEpochRes.statusCode, 409);
		assert.strictEqual(wrongEpochRes.json().error, "FENCING_EPOCH_MISMATCH");

		// Emergency promote -> 200 OK, epoch increments to 2, old primary fenced
		const promoteRes = await app.inject({
			method: "POST",
			url: "/api/network/lan-standby/promote",
			headers: {
				[CLINIC_TOKEN_HEADER]: clinicToken,
				"Idempotency-Key": generateUuidV7(),
			},
			payload: {
				standbyNodeId: "pc-standby-cab2",
				expectedFencingEpoch: 1,
				reason: "Аварийный отказ питания главного ПК",
				forceEmergency: true,
			},
		});
		assert.strictEqual(promoteRes.statusCode, 200);
		const promoted = promoteRes.json();
		assert.strictEqual(promoted.newFencingEpoch, 2);
		assert.strictEqual(promoted.promotedNode.nodeId, "pc-standby-cab2");
		assert.strictEqual(promoted.promotedNode.role, "primary");
		assert.strictEqual(promoted.fencedPreviousPrimaryId, "pc-main-reception");

		// Split-brain guard: stale heartbeat from old primary with epoch 1 MUST fail with 409 FENCING_EPOCH_STALE
		const staleHeartbeatRes = await app.inject({
			method: "POST",
			url: "/api/network/lan-standby/heartbeat",
			headers: {
				[CLINIC_TOKEN_HEADER]: clinicToken,
				"Idempotency-Key": generateUuidV7(),
			},
			payload: {
				nodeId: "pc-main-reception",
				fencingEpoch: 1,
				lastSyncedSeqId: headSeq,
			},
		});
		assert.strictEqual(staleHeartbeatRes.statusCode, 409);
		assert.strictEqual(staleHeartbeatRes.json().error, "FENCING_EPOCH_STALE");
	});
});
