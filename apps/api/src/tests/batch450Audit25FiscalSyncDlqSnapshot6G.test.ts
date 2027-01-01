import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { generateUuidV7, HLC_MAX_DRIFT_MS } from "@dental/shared";
import { eq } from "drizzle-orm";
import {
	getClinicFiscalSettingsFromDb,
	updateClinicFiscalSettingsInDb,
} from "../db/settings/clinicFiscalQueries.js";
import {
	organizations,
	patients,
	syncChangeLog,
	syncIdempotencyRecords,
	users,
} from "../db/schema.js";
import { registerClinicProfileRoutes } from "../routes/settings/clinicProfileRoutes.js";
import { registerSyncRoutes } from "../routes/sync/index.js";
import {
	buildOdontogramVector,
	resolveOdontogramToothConflict,
} from "../services/sync/syncGateway/syncConflictResolver.js";
import { SyncStreamTransport } from "../services/sync/syncGateway/syncStreamTransport.js";
import { issueStaffSession } from "../security/staffSessionService.js";
import { authTokenSecret } from "../security/authSecret.js";
import { CLINIC_TOKEN_HEADER } from "../security/identity.js";
import { signToken } from "../utils/cryptoHelper.js";
import {
	fixtureUuid,
	purgeFixtureOrganizations,
	withFixtureTenant,
} from "./support/fixtureOrganizations.js";
import { createTenantTestApp } from "./support/tenantTestApp.js";

const NS = "batch450Audit25FiscalSyncDlqSnapshot6G";
const ORG_FISCAL = fixtureUuid(NS, 1);
const ORG_SYNC = fixtureUuid(NS, 2);
const ORG_EMPTY = fixtureUuid(NS, 3);
const OWNER_FISCAL = fixtureUuid(NS, 11);
const OWNER_SYNC = fixtureUuid(NS, 12);

describe("Batch450 Audit25: Fiscal agentSign Roundtrip, Sync DLQ Quarantined, FullSnapshot & ConflictResolver (PG18)", () => {
	let fiscalToken = "";
	let syncToken = "";

	before(async () => {
		await purgeFixtureOrganizations([ORG_FISCAL, ORG_SYNC, ORG_EMPTY]);
		for (const [orgId, name] of [
			[ORG_FISCAL, "Batch450 Fiscal Org"],
			[ORG_SYNC, "Batch450 Sync Org"],
			[ORG_EMPTY, "Batch450 Empty Log Org"],
		] as const) {
			await withFixtureTenant(orgId, async (tx) => {
				await tx.insert(organizations).values({ id: orgId, name }).onConflictDoNothing();
			});
		}

		await withFixtureTenant(ORG_FISCAL, async (tx) => {
			await tx
				.insert(users)
				.values({
					id: OWNER_FISCAL,
					organizationId: ORG_FISCAL,
					fullName: "Тест Владелец Фискал",
					role: "owner",
					login: `b450-f-${OWNER_FISCAL.slice(0, 8)}`,
					pinCodeHash: "synthetic-hash-b450",
					isActive: true,
				})
				.onConflictDoNothing();
		});
		await withFixtureTenant(ORG_SYNC, async (tx) => {
			await tx
				.insert(users)
				.values({
					id: OWNER_SYNC,
					organizationId: ORG_SYNC,
					fullName: "Тест Владелец Синк",
					role: "owner",
					login: `b450-s-${OWNER_SYNC.slice(0, 8)}`,
					pinCodeHash: "synthetic-hash-b450",
					isActive: true,
				})
				.onConflictDoNothing();
		});

		fiscalToken = (
			await issueStaffSession({
				organizationId: ORG_FISCAL,
				user: {
					id: OWNER_FISCAL,
					fullName: "Тест Владелец Фискал",
					role: "owner",
				},
			})
		).staffToken;
		syncToken = (
			await issueStaffSession({
				organizationId: ORG_SYNC,
				user: {
					id: OWNER_SYNC,
					fullName: "Тест Владелец Синк",
					role: "owner",
				},
			})
		).staffToken;
	});

	after(async () => {
		await purgeFixtureOrganizations([ORG_FISCAL, ORG_SYNC, ORG_EMPTY]);
	});

	it("1. PUT/GET /api/settings/clinic/fiscal roundtrips agentSign, clears to none, clears null kkmModel, rejects invalid agentSign", async () => {
		const app = createTenantTestApp();
		registerClinicProfileRoutes(app);
		await app.ready();
		try {
			const putRes = await app.inject({
				method: "PUT",
				url: "/api/settings/clinic/fiscal",
				headers: { authorization: `Bearer ${fiscalToken}` },
				payload: {
					taxationSystem: "usn_income",
					agentSign: "commission_agent",
					kkmModel: "АТОЛ-55Ф",
				},
			});
			assert.equal(putRes.statusCode, 200, putRes.body);
			assert.equal(putRes.json().agentSign, "commission_agent");
			assert.equal(putRes.json().kkmModel, "АТОЛ-55Ф");

			const getRes = await app.inject({
				method: "GET",
				url: "/api/settings/clinic/fiscal",
				headers: { authorization: `Bearer ${fiscalToken}` },
			});
			assert.equal(getRes.statusCode, 200);
			assert.equal(getRes.json().agentSign, "commission_agent");

			const clearRes = await app.inject({
				method: "PUT",
				url: "/api/settings/clinic/fiscal",
				headers: { authorization: `Bearer ${fiscalToken}` },
				payload: {
					agentSign: "none",
					kkmModel: null,
				},
			});
			assert.equal(clearRes.statusCode, 200);
			assert.equal(clearRes.json().agentSign, "none");
			assert.equal(clearRes.json().kkmModel, null);

			const badRes = await app.inject({
				method: "PUT",
				url: "/api/settings/clinic/fiscal",
				headers: { authorization: `Bearer ${fiscalToken}` },
				payload: { agentSign: "invalid_agent_code" },
			});
			assert.equal(badRes.statusCode, 400);
			assert.equal(badRes.json().error, "ClinicFiscalValidationFailed");
			assert.equal(badRes.json().message.includes("54-ФЗ"), false);
		} finally {
			await app.close();
		}
	});

	it("2. Direct DB fiscal persistence handles paying_agent and cleans workspaceFeatureFlags on none", async () => {
		const updated = await updateClinicFiscalSettingsInDb(ORG_FISCAL, {
			agentSign: "paying_agent",
		});
		assert.equal(updated.agentSign, "paying_agent");
		const reloaded = await getClinicFiscalSettingsFromDb(ORG_FISCAL);
		assert.equal(reloaded.agentSign, "paying_agent");

		const cleared = await updateClinicFiscalSettingsInDb(ORG_FISCAL, {
			agentSign: null,
		});
		assert.equal(cleared.agentSign, "none");
	});

	it("3. GET /api/sync/admin/dlq returns both rejected and quarantined records and supports ?action filter", async () => {
		const rejId = generateUuidV7();
		const quarId = generateUuidV7();
		await withFixtureTenant(ORG_SYNC, async (tx) => {
			await tx.insert(syncIdempotencyRecords).values([
				{
					id: rejId,
					organizationId: ORG_SYNC,
					idempotencyKey: `b450-rej-${rejId}`,
					mutationId: generateUuidV7(),
					entityKind: "payment",
					entityId: generateUuidV7(),
					action: "rejected",
					payloadHash: "a".repeat(64),
				},
				{
					id: quarId,
					organizationId: ORG_SYNC,
					idempotencyKey: `b450-quar-${quarId}`,
					mutationId: generateUuidV7(),
					entityKind: "payment",
					entityId: generateUuidV7(),
					action: "quarantined",
					payloadHash: "b".repeat(64),
				},
			]);
		});

		const app = createTenantTestApp();
		registerSyncRoutes(app);
		await app.ready();
		try {
			const allRes = await app.inject({
				method: "GET",
				url: "/api/sync/admin/dlq",
				headers: { authorization: `Bearer ${syncToken}` },
			});
			assert.equal(allRes.statusCode, 200, allRes.body);
			const allBody = allRes.json();
			const allIds = allBody.rejectedIdempotencyRecords.map((r: { id: string }) => r.id);
			assert.ok(allIds.includes(rejId), "rejected record must appear");
			assert.ok(allIds.includes(quarId), "quarantined record must appear");
			assert.equal(allBody.quarantinedCount, 1);
			assert.equal(allBody.quarantinedIdempotencyRecords[0].id, quarId);

			const quarOnly = await app.inject({
				method: "GET",
				url: "/api/sync/admin/dlq?action=quarantined",
				headers: { authorization: `Bearer ${syncToken}` },
			});
			assert.equal(quarOnly.statusCode, 200);
			assert.equal(quarOnly.json().rejectedIdempotencyRecords.length, 1);
			assert.equal(quarOnly.json().rejectedIdempotencyRecords[0].id, quarId);

			const rejOnly = await app.inject({
				method: "GET",
				url: "/api/sync/admin/dlq?action=rejected",
				headers: { authorization: `Bearer ${syncToken}` },
			});
			assert.equal(rejOnly.statusCode, 200);
			assert.equal(rejOnly.json().rejectedIdempotencyRecords.length, 1);
			assert.equal(rejOnly.json().rejectedIdempotencyRecords[0].id, rejId);
			assert.equal(rejOnly.json().quarantinedCount, 0);

			const badAction = await app.inject({
				method: "GET",
				url: "/api/sync/admin/dlq?action=unknown",
				headers: { authorization: `Bearer ${syncToken}` },
			});
			assert.equal(badAction.statusCode, 400);
		} finally {
			await app.close();
		}
	});

	it("4. syncStreamTransport signals requiresFullSnapshot when sinceSeq is truncated, beyond head, or org log is empty", async () => {
		const emptySnap = await SyncStreamTransport.pullChanges(ORG_EMPTY, undefined, {
			sinceSeq: 50,
		});
		assert.equal(emptySnap.requiresFullSnapshot, true);
		assert.equal(emptySnap.nextSeqId, 0);

		const patId = generateUuidV7();
		let minLogSeq = 0;
		let maxLogSeq = 0;
		await withFixtureTenant(ORG_SYNC, async (tx) => {
			await tx.insert(patients).values({
				id: patId,
				organizationId: ORG_SYNC,
				fullName: "Пациент Полного Снимка",
				phone: "+79000000001",
			});
			const rows = await tx
				.select({ seqId: syncChangeLog.seqId })
				.from(syncChangeLog)
				.where(eq(syncChangeLog.organizationId, ORG_SYNC));
			if (rows.length === 0) {
				const inserted = await tx
					.insert(syncChangeLog)
					.values([
						{
							organizationId: ORG_SYNC,
							entityKind: "patient",
							entityId: patId,
							op: "upsert",
							changedAt: new Date("2026-12-01T10:00:00.000Z"),
						},
						{
							organizationId: ORG_SYNC,
							entityKind: "patient",
							entityId: generateUuidV7(),
							op: "upsert",
							changedAt: new Date("2026-12-02T10:00:00.000Z"),
						},
					])
					.returning({ seqId: syncChangeLog.seqId });
				minLogSeq = Number(inserted[0]!.seqId);
				maxLogSeq = Number(inserted[inserted.length - 1]!.seqId);
			} else {
				const seqs = rows.map((r) => Number(r.seqId)).sort((a, b) => a - b);
				minLogSeq = seqs[0]!;
				maxLogSeq = seqs[seqs.length - 1]!;
			}
		});

		assert.ok(minLogSeq >= 2 || maxLogSeq > 0);
		if (minLogSeq > 2) {
			const truncatedRes = await SyncStreamTransport.pullChanges(ORG_SYNC, undefined, {
				sinceSeq: minLogSeq - 2,
			});
			assert.equal(truncatedRes.requiresFullSnapshot, true);
		}

		const resetRes = await SyncStreamTransport.pullChanges(ORG_SYNC, undefined, {
			sinceSeq: maxLogSeq + 10_000,
		});
		assert.equal(resetRes.requiresFullSnapshot, true);

		const validRes = await SyncStreamTransport.pullChanges(ORG_SYNC, undefined, {
			sinceSeq: maxLogSeq,
		});
		assert.notEqual(validRes.requiresFullSnapshot, true);

		const exactBeforeMinRes = await SyncStreamTransport.pullChanges(ORG_SYNC, undefined, {
			sinceSeq: Math.max(0, minLogSeq - 1),
		});
		assert.notEqual(exactBeforeMinRes.requiresFullSnapshot, true);
	});

	it("5. syncConflictResolver allows extracted -> implant when newer, blocks stale extraction over implant/crown, clamps +2h vector, and sets accurate clientWins on merge", () => {
		const serverOld = new Date("2026-12-01T10:00:00.000Z");
		const clientNew = new Date("2026-12-01T11:00:00.000Z");
		const clientOld = new Date("2026-12-01T09:00:00.000Z");

		// extracted -> implant when newer succeeds
		const implantOnExtracted = resolveOdontogramToothConflict({
			toothItem: { toothNumber: 36, state: "implant", surfaces: null, notes: "Имплантация" },
			serverTooth: { state: "extracted", surfaces: null, updatedAt: serverOld },
			incomingDate: clientNew,
		});
		assert.equal(implantOnExtracted.clientWins, true);
		assert.equal(implantOnExtracted.effectiveState, "implant");

		// extracted -> implant when OLDER still rejected
		const staleImplantOnExtracted = resolveOdontogramToothConflict({
			toothItem: { toothNumber: 36, state: "implant", surfaces: null, notes: null },
			serverTooth: { state: "extracted", surfaces: null, updatedAt: serverOld },
			incomingDate: clientOld,
		});
		assert.equal(staleImplantOnExtracted.clientWins, false);
		assert.equal(staleImplantOnExtracted.effectiveState, "extracted");

		// extracted -> caries still rejected
		const cariesOnExtracted = resolveOdontogramToothConflict({
			toothItem: { toothNumber: 36, state: "caries", surfaces: ["occlusal"], notes: null },
			serverTooth: { state: "extracted", surfaces: null, updatedAt: serverOld },
			incomingDate: clientNew,
		});
		assert.equal(cariesOnExtracted.clientWins, false);
		assert.equal(cariesOnExtracted.effectiveState, "extracted");

		// stale extraction MUST NOT overwrite newer implant or crown
		const staleExtractOnImplant = resolveOdontogramToothConflict({
			toothItem: { toothNumber: 46, state: "extracted", surfaces: null, notes: null },
			serverTooth: { state: "implant", surfaces: ["root"], updatedAt: serverOld },
			incomingDate: clientOld,
		});
		assert.equal(staleExtractOnImplant.clientWins, false);
		assert.equal(staleExtractOnImplant.effectiveState, "implant");
		assert.deepEqual(staleExtractOnImplant.effectiveSurfaces, ["root"]);

		const staleExtractOnCrown = resolveOdontogramToothConflict({
			toothItem: { toothNumber: 46, state: "missing", surfaces: null, notes: null },
			serverTooth: { state: "crown", surfaces: null, updatedAt: serverOld },
			incomingDate: clientOld,
		});
		assert.equal(staleExtractOnCrown.clientWins, false);
		assert.equal(staleExtractOnCrown.effectiveState, "crown");

		// newer extraction (explantation) IS allowed
		const newerExtractOnImplant = resolveOdontogramToothConflict({
			toothItem: { toothNumber: 46, state: "extracted", surfaces: null, notes: "Удаление" },
			serverTooth: { state: "implant", surfaces: null, updatedAt: serverOld },
			incomingDate: clientNew,
		});
		assert.equal(newerExtractOnImplant.clientWins, true);
		assert.equal(newerExtractOnImplant.effectiveState, "extracted");

		// Surface Union Merge: client filling on new surface while server has caries keeps caries and clientWins=false
		const unionMerge = resolveOdontogramToothConflict({
			toothItem: { toothNumber: 16, state: "filling", surfaces: ["distal"], notes: null },
			serverTooth: { state: "caries", surfaces: ["occlusal"], updatedAt: serverOld },
			incomingDate: clientNew,
		});
		assert.equal(unionMerge.isMerged, true);
		assert.equal(unionMerge.effectiveState, "caries");
		assert.equal(unionMerge.clientWins, false);
		assert.deepEqual(unionMerge.effectiveSurfaces, ["occlusal", "distal"]);

		// buildOdontogramVector clamps +2h client drift
		const nowMs = Date.parse("2026-12-31T12:00:00.000Z");
		const futureDriftDate = new Date(nowMs + 2 * 60 * 60 * 1000);
		const vec = buildOdontogramVector({
			serverVector: {},
			teethList: [{ toothNumber: 24, state: "caries", surfaces: null, notes: null }],
			incomingDate: futureDriftDate,
			clientId: "tablet-1",
			nowMs,
		});
		const tooth24 = vec.tooth_24;
		assert.ok(tooth24, "Expected tooth_24 entry in vector");
		const writtenMs = Date.parse(tooth24.updatedAt);
		assert.ok(writtenMs <= nowMs + HLC_MAX_DRIFT_MS, `Expected clamped ISO <= nowMs+drift, got ${tooth24.updatedAt}`);
		assert.equal(writtenMs, nowMs);
	});

	it("6. GET /api/settings/clinic/fiscal and /profile reject clinicToken-only with 401 StaffAuthRequired while GET /api/settings/clinic remains accessible for pre-PIN unlock", async () => {
		const app = createTenantTestApp();
		registerClinicProfileRoutes(app);
		await app.ready();
		const clinicOnlyToken = signToken({ organizationId: ORG_FISCAL }, authTokenSecret());
		const clinicHeaders = { [CLINIC_TOKEN_HEADER]: clinicOnlyToken };
		try {
			const fiscalRes = await app.inject({
				method: "GET",
				url: "/api/settings/clinic/fiscal",
				headers: clinicHeaders,
			});
			assert.equal(fiscalRes.statusCode, 401, fiscalRes.body);
			assert.equal(fiscalRes.body.includes("StaffAuthRequired"), true, fiscalRes.body);

			const profileRes = await app.inject({
				method: "GET",
				url: "/api/settings/clinic/profile",
				headers: clinicHeaders,
			});
			assert.equal(profileRes.statusCode, 401, profileRes.body);
			assert.equal(profileRes.body.includes("StaffAuthRequired"), true, profileRes.body);

			const directoryRes = await app.inject({
				method: "GET",
				url: "/api/settings/clinic",
				headers: clinicHeaders,
			});
			assert.equal(directoryRes.statusCode, 200, directoryRes.body);
		} finally {
			await app.close();
		}
	});
});
