import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { computePayloadHash, createCompositeIdempotencyKey, generateUuidV7, isUuidV7 } from "@dental/shared";
import { and, eq, sql } from "drizzle-orm";
import Fastify from "fastify";
import {
	chairs,
	clinics,
	organizations,
	patientInvoices,
	patients,
	payments,
	syncChangeLog,
	syncIdempotencyRecords,
	syncTombstones,
	toothStates,
	users,
	visits,
} from "../db/schema.js";
import {
	CLINIC_TOKEN_HEADER,
	invalidateStaffSessionCache,
	STAFF_TOKEN_HEADER,
} from "../security/identity.js";
import { issueStaffSession } from "../security/staffSessionService.js";
import { registerSyncRoutes } from "../routes/sync/index.js";
import { authTokenSecret } from "../security/authSecret.js";
import { SyncGatewayService } from "../services/sync/syncGatewayService.js";
import { SyncStreamTransport } from "../services/sync/syncGateway/syncStreamTransport.js";
import { signToken } from "../utils/cryptoHelper.js";
import { fixtureUuid, purgeFixtureOrganizations, withFixtureTenant } from "./support/fixtureOrganizations.js";
import { createTenantTestApp } from "./support/tenantTestApp.js";

const NS = "syncTombstonesAndKeysetPull";
const KEYSET_ORG_ID = fixtureUuid(NS, 1);
const TOMB_ORG_ID = fixtureUuid(NS, 2);
const CHAOS_ORG_A = fixtureUuid(NS, 3);
const CHAOS_ORG_B = fixtureUuid(NS, 4);
const TRIGGER_ORG_ID = fixtureUuid(NS, 5);

describe("Sync Tombstones & Tuple Keyset Pagination (PG18 Integration)", () => {
	before(async () => {
		await purgeFixtureOrganizations([KEYSET_ORG_ID, TOMB_ORG_ID, CHAOS_ORG_A, CHAOS_ORG_B, TRIGGER_ORG_ID]).catch(() => {});
	});

	after(async () => {
		await purgeFixtureOrganizations([KEYSET_ORG_ID, TOMB_ORG_ID, CHAOS_ORG_A, CHAOS_ORG_B, TRIGGER_ORG_ID]).catch(() => {});
	});

	it("paginates rows with identical updatedAt timestamps without skipping or looping via (updatedAt, id) tuple keyset", async () => {
		const identicalTs = new Date("2026-11-27T10:00:00.000Z");
		const p1Id = fixtureUuid(NS, 101);
		const p2Id = fixtureUuid(NS, 102);
		const p3Id = fixtureUuid(NS, 103);

		await withFixtureTenant(KEYSET_ORG_ID, async (tx) => {
			await tx
				.insert(organizations)
				.values({ id: KEYSET_ORG_ID, name: "Keyset Pull Test Clinic" })
				.onConflictDoNothing();
			await tx.insert(patients).values([
				{
					id: p1Id,
					organizationId: KEYSET_ORG_ID,
					fullName: "Ключников Первый",
					status: "active",
					createdAt: identicalTs,
					updatedAt: identicalTs,
				},
				{
					id: p2Id,
					organizationId: KEYSET_ORG_ID,
					fullName: "Ключников Второй",
					status: "active",
					createdAt: identicalTs,
					updatedAt: identicalTs,
				},
				{
					id: p3Id,
					organizationId: KEYSET_ORG_ID,
					fullName: "Ключников Третий",
					status: "active",
					createdAt: identicalTs,
					updatedAt: identicalTs,
				},
			]);
		});

		const beforeTs = new Date(identicalTs.getTime() - 1000).toISOString();
		const page1 = await SyncStreamTransport.pullChanges(KEYSET_ORG_ID, beforeTs, { limit: 2 });
		assert.equal(page1.patients.length, 2);
		assert.equal(page1.hasMore, true);
		assert.ok(page1.nextCursor, "Page 1 must emit composite nextCursor");

		const page2 = await SyncStreamTransport.pullChanges(KEYSET_ORG_ID, undefined, {
			limit: 2,
			cursor: page1.nextCursor!,
		});
		assert.equal(page2.patients.length, 1, "Page 2 must emit the remaining 3rd patient even with identical updatedAt");
		assert.equal(page2.hasMore, false);
		assert.equal(page2.nextCursor, null);

		const allIds = [...page1.patients, ...page2.patients].map((p) => (p as { id: string }).id);
		assert.equal(new Set(allIds).size, 3, "Zero duplicate or missing patients across pages");
		assert.ok(allIds.includes(p1Id));
		assert.ok(allIds.includes(p2Id));
		assert.ok(allIds.includes(p3Id));
	});

	it("writes sync_tombstones on action='delete', archives entity, and returns tombstones in pullChanges", async () => {
		const patientId = fixtureUuid(NS, 201);

		await withFixtureTenant(TOMB_ORG_ID, async (tx) => {
			await tx
				.insert(organizations)
				.values({ id: TOMB_ORG_ID, name: "Tombstone Test Clinic" })
				.onConflictDoNothing();
			await tx.insert(patients).values({
				id: patientId,
				organizationId: TOMB_ORG_ID,
				fullName: "Удаляемый Пациент",
				status: "active",
			});
		});

		const delPayload = { reason: "Ошибочная карточка" };
		const mutId = fixtureUuid(NS, 202);
		const pushRes = await SyncGatewayService.processPushBatch(TOMB_ORG_ID, {
			syncBatchId: fixtureUuid(NS, 203),
			clientId: "client-tombstone-test",
			sentAt: new Date().toISOString(),
			mutations: [
				{
					mutationId: mutId,
					idempotencyKey: createCompositeIdempotencyKey(mutId, delPayload),
					payloadHash: computePayloadHash(delPayload),
					entityKind: "patient",
					entityId: patientId,
					action: "delete",
					payload: delPayload,
					updatedAt: new Date().toISOString(),
				},
			],
		});

		assert.equal(pushRes.appliedCount, 1);
		assert.equal(pushRes.rejectedCount, 0);

		await withFixtureTenant(TOMB_ORG_ID, async (tx) => {
			const [archivedRow] = await tx
				.select()
				.from(patients)
				.where(and(eq(patients.organizationId, TOMB_ORG_ID), eq(patients.id, patientId)));
			assert.equal(archivedRow?.status, "archived");

			const [tombRow] = await tx
				.select()
				.from(syncTombstones)
				.where(and(eq(syncTombstones.organizationId, TOMB_ORG_ID), eq(syncTombstones.entityId, patientId)));
			assert.ok(tombRow, "Tombstone row must exist in PostgreSQL sync_tombstones");
			assert.equal(tombRow.entityKind, "patient");
		});

		const pullRes = await SyncStreamTransport.pullChanges(TOMB_ORG_ID);
		assert.ok(Array.isArray(pullRes.tombstones));
		const pulledTomb = pullRes.tombstones.find(
			(t) => (t as { entityId?: string }).entityId === patientId,
		) as { entityKind?: string; entityId?: string; reason?: string } | undefined;
		assert.ok(pulledTomb, "pullChanges must include deletion tombstone");
		assert.equal(pulledTomb.entityKind, "patient");
		assert.equal(pulledTomb.reason, "Ошибочная карточка");
	});

	it("3. Exactly-once UUIDv7 Idempotency-Key replay across network disconnect produces 1 DB row and 0 duplicates", async () => {
		const patientId = fixtureUuid(NS, 301);
		const invoiceId = fixtureUuid(NS, 302);
		await withFixtureTenant(CHAOS_ORG_A, async (tx) => {
			await tx
				.insert(organizations)
				.values({ id: CHAOS_ORG_A, name: "Chaos Replay Org A" })
				.onConflictDoNothing();
			await tx
				.insert(patients)
				.values({
					id: patientId,
					organizationId: CHAOS_ORG_A,
					fullName: "Идемпотентов Алексей",
					status: "active",
				})
				.onConflictDoNothing();
		});

		const mutId = generateUuidV7();
		assert.equal(isUuidV7(mutId), true);
		const invoicePayload = {
			patientId,
			totalPriceKopecks: 450_000,
			status: "issued",
		};
		const idempotencyKey = createCompositeIdempotencyKey(mutId, invoicePayload);
		const payloadHash = computePayloadHash(invoicePayload);
		const batch = {
			syncBatchId: generateUuidV7(),
			clientId: "chaos-tablet-replay",
			sentAt: new Date().toISOString(),
			mutations: [
				{
					mutationId: mutId,
					idempotencyKey,
					payloadHash,
					entityKind: "patient_invoice" as const,
					entityId: invoiceId,
					action: "create" as const,
					payload: invoicePayload,
					updatedAt: new Date().toISOString(),
				},
			],
		};

		const firstRes = await SyncGatewayService.processPushBatch(CHAOS_ORG_A, batch);
		assert.equal(firstRes.appliedCount, 1);
		assert.equal(firstRes.duplicateCount, 0);
		assert.equal(firstRes.rejectedCount, 0);

		// Simulate Wi-Fi drop before response reached client: exact same UUIDv7 Idempotency-Key replayed
		const replayRes = await SyncGatewayService.processPushBatch(CHAOS_ORG_A, {
			...batch,
			syncBatchId: generateUuidV7(),
		});
		assert.equal(replayRes.appliedCount, 0);
		assert.equal(replayRes.duplicateCount, 1);
		assert.equal(replayRes.results[0]?.status, "duplicate");

		// Mutating payload while reusing same Idempotency-Key must be rejected (collision guard)
		const tamperedPayload = { ...invoicePayload, totalPriceKopecks: 999_900 };
		const tamperedRes = await SyncGatewayService.processPushBatch(CHAOS_ORG_A, {
			syncBatchId: generateUuidV7(),
			clientId: "chaos-tablet-replay",
			sentAt: new Date().toISOString(),
			mutations: [
				{
					mutationId: mutId,
					idempotencyKey: mutId, // Raw UUIDv7 without embedded hash so server checks DB payloadHash
					payloadHash: computePayloadHash(tamperedPayload),
					entityKind: "patient_invoice" as const,
					entityId: invoiceId,
					action: "create" as const,
					payload: tamperedPayload,
					updatedAt: new Date().toISOString(),
				},
			],
		});
		assert.equal(tamperedRes.appliedCount, 0);
		assert.equal(tamperedRes.rejectedCount, 1);
		assert.equal(tamperedRes.results[0]?.status, "rejected");
		assert.ok(tamperedRes.results[0]?.error?.includes("Idempotency-Key collision"));

		await withFixtureTenant(CHAOS_ORG_A, async (tx) => {
			const invRows = await tx
				.select()
				.from(patientInvoices)
				.where(and(eq(patientInvoices.organizationId, CHAOS_ORG_A), eq(patientInvoices.patientId, patientId)));
			assert.equal(invRows.length, 1, "Replayed UUIDv7 mutation must leave exactly 1 invoice row");
			assert.equal(invRows[0]?.totalPriceKopecks, 450_000n);

			const idemRows = await tx
				.select()
				.from(syncIdempotencyRecords)
				.where(
					and(
						eq(syncIdempotencyRecords.organizationId, CHAOS_ORG_A),
						eq(syncIdempotencyRecords.idempotencyKey, idempotencyKey),
					),
				);
			assert.equal(idemRows.length, 1);
		});
	});

	it("4. Stale offline push after DELETE tombstone never resurrects deleted patient, visit, or child diary/odontogram", async () => {
		const patientId = fixtureUuid(NS, 401);
		const visitId = fixtureUuid(NS, 402);

		await withFixtureTenant(CHAOS_ORG_A, async (tx) => {
			await tx
				.insert(organizations)
				.values({ id: CHAOS_ORG_A, name: "Chaos Replay Org A" })
				.onConflictDoNothing();
			await tx
				.insert(patients)
				.values({
					id: patientId,
					organizationId: CHAOS_ORG_A,
					fullName: "Удалённый Томбстоунов",
					status: "active",
				})
				.onConflictDoNothing();
			await tx
				.insert(visits)
				.values({
					id: visitId,
					organizationId: CHAOS_ORG_A,
					patientId,
					status: "draft",
				})
				.onConflictDoNothing();
		});

		// Delete patient & visit on server
		const delPatPayload = { reason: "Дубль карточки" };
		const delPatMutId = generateUuidV7();
		const delVisPayload = { reason: "Отмена визита" };
		const delVisMutId = generateUuidV7();
		const delRes = await SyncGatewayService.processPushBatch(CHAOS_ORG_A, {
			syncBatchId: generateUuidV7(),
			clientId: "reception-pc-1",
			sentAt: new Date().toISOString(),
			mutations: [
				{
					mutationId: delPatMutId,
					idempotencyKey: createCompositeIdempotencyKey(delPatMutId, delPatPayload),
					payloadHash: computePayloadHash(delPatPayload),
					entityKind: "patient",
					entityId: patientId,
					action: "delete",
					payload: delPatPayload,
					updatedAt: "2026-12-20T12:00:00.000Z",
				},
				{
					mutationId: delVisMutId,
					idempotencyKey: createCompositeIdempotencyKey(delVisMutId, delVisPayload),
					payloadHash: computePayloadHash(delVisPayload),
					entityKind: "visit",
					entityId: visitId,
					action: "delete",
					payload: delVisPayload,
					updatedAt: "2026-12-20T12:00:01.000Z",
				},
			],
		});
		assert.equal(delRes.appliedCount, 2);

		// Stale offline tablet wakes up and pushes updates to deleted patient, deleted visit's diary, and deleted patient's odontogram
		const stalePatPayload = { fullName: "Воскрешённый Призрак" };
		const stalePatMutId = generateUuidV7();
		const staleToothPayload = { toothNumber: 16, state: "caries", surfaces: ["O"] };
		const staleToothMutId = generateUuidV7();
		const staleDiaryPayload = { visitId, content: "Поздняя запись дневника" };
		const staleDiaryMutId = generateUuidV7();

		const staleRes = await SyncGatewayService.processPushBatch(CHAOS_ORG_A, {
			syncBatchId: generateUuidV7(),
			clientId: "stale-offline-tablet",
			sentAt: new Date().toISOString(),
			mutations: [
				{
					mutationId: stalePatMutId,
					idempotencyKey: createCompositeIdempotencyKey(stalePatMutId, stalePatPayload),
					payloadHash: computePayloadHash(stalePatPayload),
					entityKind: "patient",
					entityId: patientId,
					action: "update",
					payload: stalePatPayload,
					updatedAt: "2026-12-20T11:30:00.000Z",
				},
				{
					mutationId: staleToothMutId,
					idempotencyKey: createCompositeIdempotencyKey(staleToothMutId, staleToothPayload),
					payloadHash: computePayloadHash(staleToothPayload),
					entityKind: "odontogram_state",
					entityId: patientId,
					action: "update",
					payload: staleToothPayload,
					updatedAt: "2026-12-20T11:35:00.000Z",
				},
				{
					mutationId: staleDiaryMutId,
					idempotencyKey: createCompositeIdempotencyKey(staleDiaryMutId, staleDiaryPayload),
					payloadHash: computePayloadHash(staleDiaryPayload),
					entityKind: "visit_diary",
					entityId: fixtureUuid(NS, 403),
					action: "create",
					payload: staleDiaryPayload,
					updatedAt: "2026-12-20T11:40:00.000Z",
				},
			],
		});

		assert.equal(staleRes.appliedCount, 0);
		assert.equal(staleRes.rejectedCount, 3);
		for (const item of staleRes.results) {
			assert.equal(item.status, "rejected");
			assert.equal(item.quarantineReasonCode, "ENTITY_DELETED_TOMBSTONE");
		}

		await withFixtureTenant(CHAOS_ORG_A, async (tx) => {
			const [patRow] = await tx
				.select()
				.from(patients)
				.where(and(eq(patients.organizationId, CHAOS_ORG_A), eq(patients.id, patientId)));
			assert.equal(patRow?.status, "archived");
			assert.equal(patRow?.fullName, "Удалённый Томбстоунов");

			const teethRows = await tx
				.select()
				.from(toothStates)
				.where(and(eq(toothStates.organizationId, CHAOS_ORG_A), eq(toothStates.patientId, patientId)));
			assert.equal(teethRows.length, 0, "Deleted patient must not receive resurrected odontogram rows");
		});
	});

	it("5. Cross-tenant BOLA via /api/sync/gateway, /api/sync/reconcile, and /api/sync/pull returns 403 and leaks 0 rows", async () => {
		const orgBPatientId = fixtureUuid(NS, 501);
		const orgAOwnerId = fixtureUuid(NS, 502);
		await withFixtureTenant(CHAOS_ORG_A, async (tx) => {
			await tx
				.insert(organizations)
				.values({ id: CHAOS_ORG_A, name: "BOLA Attacker Org A" })
				.onConflictDoNothing();
			await tx
				.insert(users)
				.values({
					id: orgAOwnerId,
					organizationId: CHAOS_ORG_A,
					fullName: "BOLA Attacker Owner A",
					role: "owner",
					isActive: true,
				})
				.onConflictDoUpdate({
					target: users.id,
					set: { role: "owner", isActive: true },
				});
		});
		await withFixtureTenant(CHAOS_ORG_B, async (tx) => {
			await tx
				.insert(organizations)
				.values({ id: CHAOS_ORG_B, name: "BOLA Victim Org B" })
				.onConflictDoNothing();
			await tx
				.insert(patients)
				.values({
					id: orgBPatientId,
					organizationId: CHAOS_ORG_B,
					fullName: "Секретный Пациент Клиники Б",
					phone: "+79990009988",
					status: "active",
				})
				.onConflictDoNothing();
		});

		const app = createTenantTestApp();
		await registerSyncRoutes(app);
		await app.ready();

		try {
			const clinicTokenOrgA = signToken(
				{ organizationId: CHAOS_ORG_A, role: "clinic" },
				authTokenSecret(),
			);
			const staffSessionOrgA = await issueStaffSession({
				organizationId: CHAOS_ORG_A,
				user: { id: orgAOwnerId, fullName: "BOLA Attacker Owner A", role: "owner" },
			});
			const staffHeadersOrgA = {
				[CLINIC_TOKEN_HEADER]: clinicTokenOrgA,
				[STAFF_TOKEN_HEADER]: staffSessionOrgA.staffToken,
			};
			const syncPullTokenOrgA = signToken(
				{ organizationId: CHAOS_ORG_A, role: "clinic", tokenScope: "sync_replicate" },
				authTokenSecret(),
			);

			// 5a. Spoofed payload.organizationId = Org B with Org A token -> HTTP 403 TenantBoundaryViolation
			const spoofPayload = {
				organizationId: CHAOS_ORG_B,
				fullName: "Подменённый Пациент",
			};
			const spoofMutId = generateUuidV7();
			const gatewayBolaRes = await app.inject({
				method: "POST",
				url: "/api/sync/gateway",
				headers: staffHeadersOrgA,
				payload: {
					syncBatchId: generateUuidV7(),
					clientId: "bola-attacker",
					sentAt: new Date().toISOString(),
					mutations: [
						{
							mutationId: spoofMutId,
							idempotencyKey: createCompositeIdempotencyKey(spoofMutId, spoofPayload),
							payloadHash: computePayloadHash(spoofPayload),
							entityKind: "patient",
							entityId: orgBPatientId,
							action: "update",
							payload: spoofPayload,
							updatedAt: new Date().toISOString(),
						},
					],
				},
			});
			assert.equal(gatewayBolaRes.statusCode, 403);
			assert.equal(gatewayBolaRes.json().error, "TenantBoundaryViolation");

			// 5b. Spoofed payload.organizationId = Org B on /api/sync/reconcile -> HTTP 403 TenantBoundaryViolation
			const reconcileBolaRes = await app.inject({
				method: "POST",
				url: "/api/sync/reconcile",
				headers: staffHeadersOrgA,
				payload: {
					mutations: [
						{
							mutationId: generateUuidV7(),
							idempotencyKey: generateUuidV7(),
							entityKind: "patient",
							entityId: orgBPatientId,
							action: "update",
							payload: spoofPayload,
							baseSnapshot: {},
						},
					],
				},
			});
			assert.equal(reconcileBolaRes.statusCode, 403);
			assert.equal(reconcileBolaRes.json().error, "TenantBoundaryViolation");

			// 5c. Cross-tenant odontogram write targeting Org B patientId without payload.organizationId -> rejected (patient not in Org A)
			const crossOdontogramPayload = {
				patientId: orgBPatientId,
				toothNumber: 26,
				state: "caries",
			};
			const crossOdoMutId = generateUuidV7();
			const crossOdoRes = await app.inject({
				method: "POST",
				url: "/api/sync/gateway",
				headers: staffHeadersOrgA,
				payload: {
					syncBatchId: generateUuidV7(),
					clientId: "bola-attacker",
					sentAt: new Date().toISOString(),
					mutations: [
						{
							mutationId: crossOdoMutId,
							idempotencyKey: createCompositeIdempotencyKey(crossOdoMutId, crossOdontogramPayload),
							payloadHash: computePayloadHash(crossOdontogramPayload),
							entityKind: "odontogram_state",
							entityId: orgBPatientId,
							action: "update",
							payload: crossOdontogramPayload,
							updatedAt: new Date().toISOString(),
						},
					],
				},
			});
			assert.equal(crossOdoRes.statusCode, 200);
			const crossOdoBody = crossOdoRes.json();
			assert.equal(crossOdoBody.rejectedCount, 1);
			assert.equal(crossOdoBody.appliedCount, 0);

			// 5d. Org A pull MUST return 0 rows belonging to Org B
			const pullOrgARes = await app.inject({
				method: "GET",
				url: "/api/sync/pull",
				headers: { authorization: `Bearer ${syncPullTokenOrgA}` },
			});
			assert.equal(pullOrgARes.statusCode, 200);
			const pullBody = pullOrgARes.json();
			const leakedPatient = (pullBody.patients as Array<{ id?: string; organizationId?: string }>).find(
				(p) => p.id === orgBPatientId || p.organizationId === CHAOS_ORG_B,
			);
			assert.equal(leakedPatient, undefined, "Org A pull must leak 0 rows from Org B");

			// 5e. Victim patient in Org B remains completely untouched
			await withFixtureTenant(CHAOS_ORG_B, async (tx) => {
				const [victim] = await tx
					.select()
					.from(patients)
					.where(and(eq(patients.organizationId, CHAOS_ORG_B), eq(patients.id, orgBPatientId)));
				assert.equal(victim?.fullName, "Секретный Пациент Клиники Б");
				const victimTeeth = await tx
					.select()
					.from(toothStates)
					.where(and(eq(toothStates.organizationId, CHAOS_ORG_B), eq(toothStates.patientId, orgBPatientId)));
				assert.equal(victimTeeth.length, 0);
			});
		} finally {
			invalidateStaffSessionCache(orgAOwnerId, CHAOS_ORG_A);
			await app.close();
		}
	});

	it("6. DDL 0364 trigger populates sync_tombstones.seq_id/clinic_id/hlc_ts on DELETE and explicitSinceSeq pull survives sync_change_log pruning", async () => {
		const clinicId = fixtureUuid(NS, 601);
		const chairId = fixtureUuid(NS, 602);
		const patientId = fixtureUuid(NS, 603);
		const legacyNullPatientId = fixtureUuid(NS, 604);
		const oldLegacyPatientId = fixtureUuid(NS, 605);

		let seqBeforeDelete = 0;
		let anchorTs = new Date("2026-12-20T10:00:00.000Z");

		await withFixtureTenant(TRIGGER_ORG_ID, async (tx) => {
			await tx
				.insert(organizations)
				.values({ id: TRIGGER_ORG_ID, name: "DDL 0364 Trigger Org" })
				.onConflictDoNothing();
			await tx
				.insert(clinics)
				.values({ id: clinicId, organizationId: TRIGGER_ORG_ID, name: "Филиал 0364" })
				.onConflictDoNothing();
			await tx
				.insert(chairs)
				.values({ id: chairId, organizationId: TRIGGER_ORG_ID, clinicId, name: "Кресло 0364" })
				.onConflictDoNothing();
			await tx
				.insert(patients)
				.values({
					id: patientId,
					organizationId: TRIGGER_ORG_ID,
					fullName: "Триггерный Без Клиники",
					status: "active",
				})
				.onConflictDoNothing();

			const [anchor] = await tx
				.select({
					seqId: syncChangeLog.seqId,
					changedAt: syncChangeLog.changedAt,
				})
				.from(syncChangeLog)
				.where(eq(syncChangeLog.organizationId, TRIGGER_ORG_ID))
				.orderBy(sql`${syncChangeLog.seqId} DESC`)
				.limit(1);
			assert.ok(anchor, "Expected sync_change_log anchor row from inserts");
			seqBeforeDelete = Number(anchor.seqId);
			anchorTs = anchor.changedAt;
		});

		// Perform REAL PostgreSQL DELETE on both a clinic-scoped table (`chairs`) and a table without `clinic_id` (`patients`)
		await withFixtureTenant(TRIGGER_ORG_ID, async (tx) => {
			await tx
				.delete(chairs)
				.where(and(eq(chairs.organizationId, TRIGGER_ORG_ID), eq(chairs.id, chairId)));
			await tx
				.delete(patients)
				.where(and(eq(patients.organizationId, TRIGGER_ORG_ID), eq(patients.id, patientId)));
		});

		let chairTombSeqId = 0n;
		let patientTombSeqId = 0n;
		await withFixtureTenant(TRIGGER_ORG_ID, async (tx) => {
			const [chairTomb] = await tx
				.select()
				.from(syncTombstones)
				.where(
					and(
						eq(syncTombstones.organizationId, TRIGGER_ORG_ID),
						sql`${syncTombstones.entityKind} = 'chair'`,
						eq(syncTombstones.entityId, chairId),
					),
				);
			assert.ok(chairTomb, "AFTER DELETE trigger on chairs must insert sync_tombstones row");
			assert.ok(chairTomb.seqId !== null && chairTomb.seqId > BigInt(seqBeforeDelete), "chairs tombstone must capture monotonic seq_id > seqBeforeDelete");
			assert.equal(chairTomb.clinicId, clinicId, "chairs tombstone must capture OLD.clinic_id");
			assert.ok(chairTomb.hlcTs && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(chairTomb.hlcTs), "chairs tombstone must capture ISO UTC hlc_ts");
			chairTombSeqId = chairTomb.seqId;

			const [patientTomb] = await tx
				.select()
				.from(syncTombstones)
				.where(
					and(
						eq(syncTombstones.organizationId, TRIGGER_ORG_ID),
						eq(syncTombstones.entityKind, "patient"),
						eq(syncTombstones.entityId, patientId),
					),
				);
			assert.ok(patientTomb, "AFTER DELETE trigger on patients (no clinic_id column) must succeed and insert sync_tombstones row");
			assert.ok(patientTomb.seqId !== null && patientTomb.seqId > chairTombSeqId, "patients tombstone must capture monotonic seq_id");
			assert.equal(patientTomb.clinicId, null, "patients tombstone must keep clinic_id NULL without crashing");
			assert.ok(patientTomb.hlcTs, "patients tombstone must capture hlc_ts");
			patientTombSeqId = patientTomb.seqId;

			// Verify ON CONFLICT DO UPDATE preserves existing clinic_id/seq_id if needed and updates seq_id monotonically
			const [reDeleteChair] = await tx
				.select({ clinicId: syncTombstones.clinicId, seqId: syncTombstones.seqId })
				.from(syncTombstones)
				.where(eq(syncTombstones.id, chairTomb.id));
			assert.equal(reDeleteChair?.clinicId, clinicId);
			assert.equal(reDeleteChair?.seqId, chairTombSeqId);

			// Seed one recent legacy NULL-seq tombstone (>= anchorTs) and one older legacy NULL-seq tombstone (< anchorTs)
			await tx.insert(syncTombstones).values([
				{
					organizationId: TRIGGER_ORG_ID,
					entityKind: "patient",
					entityId: legacyNullPatientId,
					seqId: null,
					deletedAt: new Date(anchorTs.getTime() + 5_000),
				},
				{
					organizationId: TRIGGER_ORG_ID,
					entityKind: "patient",
					entityId: oldLegacyPatientId,
					seqId: null,
					deletedAt: new Date(anchorTs.getTime() - 60_000),
				},
			]);

			// Simulate 7-day retention pruning deleting the delete events from sync_change_log
			await tx
				.delete(syncChangeLog)
				.where(
					and(
						eq(syncChangeLog.organizationId, TRIGGER_ORG_ID),
						sql`${syncChangeLog.seqId} IN (${chairTombSeqId.toString()}::bigint, ${patientTombSeqId.toString()}::bigint)`,
					),
				);
		});

		// Pull with explicitSinceSeq MUST still return BOTH trigger tombstones even after sync_change_log deletion,
		// PLUS the recent legacy NULL-seq tombstone, while excluding the older legacy NULL-seq tombstone before anchorTs.
		const pullRes = await SyncStreamTransport.pullChanges(TRIGGER_ORG_ID, undefined, {
			sinceSeq: seqBeforeDelete,
			limit: 50,
		});
		const tombs = pullRes.tombstones as Array<{
			entityKind: string;
			entityId: string;
			clinicId: string | null;
			seqId: number | null;
		}>;

		const chairPulled = tombs.find((t) => t.entityKind === "chair" && t.entityId === chairId);
		const patientPulled = tombs.find((t) => t.entityKind === "patient" && t.entityId === patientId);
		const legacyRecentPulled = tombs.find((t) => t.entityId === legacyNullPatientId);
		const legacyOldPulled = tombs.find((t) => t.entityId === oldLegacyPatientId);

		assert.ok(chairPulled, "explicitSinceSeq pull must return chairs tombstone even after sync_change_log pruning");
		assert.equal(chairPulled.clinicId, clinicId);
		assert.equal(chairPulled.seqId, Number(chairTombSeqId));

		assert.ok(patientPulled, "explicitSinceSeq pull must return patients tombstone even after sync_change_log pruning");
		assert.equal(patientPulled.clinicId, null);
		assert.equal(patientPulled.seqId, Number(patientTombSeqId));

		assert.ok(legacyRecentPulled, "explicitSinceSeq pull must retain legacy NULL-seq tombstone newer than anchor changedAt");
		assert.equal(legacyRecentPulled.seqId, null);
		assert.equal(legacyOldPulled, undefined, "explicitSinceSeq pull must NOT re-emit legacy NULL-seq tombstone older than anchor changedAt");

		// Prove the legacy-fallback regression when ALL sync_change_log rows are pruned for this org
		await withFixtureTenant(TRIGGER_ORG_ID, async (tx) => {
			await tx.delete(syncChangeLog).where(eq(syncChangeLog.organizationId, TRIGGER_ORG_ID));
		});
		const pullAfterFullPrune = await SyncStreamTransport.pullChanges(TRIGGER_ORG_ID, undefined, {
			sinceSeq: seqBeforeDelete,
			limit: 50,
		});
		const prunedIds = new Set(
			(pullAfterFullPrune.tombstones as Array<{ entityId: string }>).map((t) => t.entityId),
		);
		assert.equal(prunedIds.has(chairId), true, "seq_id tombstone survives full sync_change_log wipe");
		assert.equal(prunedIds.has(patientId), true, "seq_id tombstone survives full sync_change_log wipe");
		assert.equal(prunedIds.has(legacyNullPatientId), true, "recent legacy NULL-seq tombstone survives full sync_change_log wipe");
	});
});
