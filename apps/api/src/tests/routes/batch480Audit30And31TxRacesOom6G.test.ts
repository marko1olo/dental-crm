/**
 * batch480Audit30And31TxRacesOom6G.test.ts
 *
 * 6G PG18 regression & mutation-proof suite for Batch480 (Audit30-RO + Audit31-RO):
 * 1. `getAppointmentByIdInDb(..., { forUpdate: true })` + concurrent PATCH serialization +
 *    Russian 409 messages (`appointmentStatusTransitionMessage`) without raw English enums/reason.
 * 2. `visitDeductionHandler.deductForVisit`: `withSavepoint` protects parent PG18 TX from `25P02`
 *    when `mdlpOutboxService.enqueueVisitOutbox` throws a real SQL error on `spTx`.
 * 3. `leadConversionRoutes`: `POST /api/leads/:id/convert` and `/create-patient` require
 *    `Idempotency-Key` (`required_header` -> 400 when missing, 200/201 + replay when present).
 * 4. `dayConfirmations/queryHandler`: filters `communication_outbox` strictly by `dayAppointmentIds`
 *    across both `reminder:<id>:*` and `reminder:appointment:<id>:*` formats, bounded by `LIMIT`,
 *    so >100 newer unrelated reminders do NOT evict the day's reminder and empty days return cleanly.
 * 5. `syncStreamTransport`: orders `directTombstones` strictly by `seq_id ASC, id ASC` (immune to
 *    clock skew on `deleted_at`) and honors `.limit(limit)` in the `deletedIds` branch.
 * 6. `pgRestorerSchemaAndDag.syncRestoredSequencesInTx`: never rolls back shared sequences
 *    (`sync_change_log_seq_id_seq`) when `last_value > MAX(col)` and never flips `is_called` false.
 * 7. `audit.recordAuditEvent`: resolves `organizationId` from ALS without `SELECT current_setting`
 *    and fails closed inside `withSuperuserBypass` when `organizationId` is omitted.
 * 8. `importDataHelpers.importPricelistRows`: `withSavepoint` protects batch + per-row fallback
 *    from `25P02` on a real PG18 `23505` duplicate key so sibling valid rows still persist.
 * 9. `reverseAbonementUsageOnVisitCancel`: repeated cancellation restores units exactly once.
 */

import assert from "node:assert/strict";
import { after, before, describe, test } from "node:test";
import { generateUuidV7 } from "@dental/shared";
import { and, eq, sql } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import pg from "pg";
import { z } from "zod";
import { importPricelistRows } from "../../ai/dentalTools/databaseModules/importDataHelpers.js";
import { recordAuditEvent } from "../../audit.js";
import { getAppointmentByIdInDb } from "../../db/appointmentsQueryModules/appointmentsFetchQuery.js";
import { requireDatabaseUrl } from "../../db/client.js";
import {
	withSuperuserBypass,
	withTenantWriteCtx,
} from "../../db/rls.js";
import {
	appointments,
	auditEvents,
	chairs,
	clinics,
	communicationOutbox,
	crmLeads,
	inventoryItems,
	organizations,
	patientAbonements,
	patientAbonementUsages,
	patients,
	serviceCatalogItems,
	syncChangeLog,
	syncTombstones,
	users,
	visits,
} from "../../db/schema.js";
import { registerAppointmentsRoutes } from "../../routes/appointments.js";
import { appointmentStatusTransitionMessage } from "../../routes/appointments/appointmentStatusTransitions.js";
import { registerDayConfirmationRoutes } from "../../routes/dayConfirmations.js";
import { registerLeadConversionRoutes } from "../../routes/leadsModules/leadConversionRoutes.js";
import { resetAuthSecretCacheForTests } from "../../security/authSecret.js";
import {
	CLINIC_TOKEN_HEADER,
	STAFF_TOKEN_HEADER,
	invalidateStaffSessionCache,
} from "../../security/identity.js";
import { issueStaffSession } from "../../security/staffSessionService.js";
import { syncRestoredSequencesInTx } from "../../services/backup/restorerModules/pgRestorerSchemaAndDag.js";
import { buildSchemaBackupDag } from "../../services/backup/schemaBackupRegistry.js";
import { reverseAbonementUsageOnVisitCancel } from "../../services/loyalty/abonementService.js";
import { mdlpOutboxService } from "../../services/mdlp/mdlpOutboxService.js";
import { SyncStreamTransport } from "../../services/sync/syncGateway/syncStreamTransport.js";
import { deductForVisit } from "../../services/treatmentConsumables/stockDeductionModules/visitDeductionHandler.js";
import { signToken } from "../../utils/cryptoHelper.js";
import {
	fixtureUuid,
	purgeFixtureOrganizations,
	withFixtureTenant,
} from "../support/fixtureOrganizations.js";
import { createTenantTestApp } from "../support/tenantTestApp.js";

const NS = "batch480Audit30And31";
const ORG_ID = fixtureUuid(NS, 1);
const CLINIC_ID = fixtureUuid(NS, 2);
const OWNER_ID = fixtureUuid(NS, 3);
const CHAIR_ID = fixtureUuid(NS, 4);
const PATIENT_ID = fixtureUuid(NS, 5);
const APPT_RACE_ID = fixtureUuid(NS, 10);
const APPT_STATUS_ID = fixtureUuid(NS, 11);
const APPT_ABON_ID = fixtureUuid(NS, 12);
const APPT_DAY_1 = fixtureUuid(NS, 20);
const APPT_DAY_2 = fixtureUuid(NS, 21);
const LEAD_CONV_ID = fixtureUuid(NS, 30);
const LEAD_PAT_ID = fixtureUuid(NS, 31);
const VISIT_MDLP_ID = fixtureUuid(NS, 40);
const INV_ITEM_ID = fixtureUuid(NS, 41);
const ABONEMENT_ID = fixtureUuid(NS, 50);
const ABON_USAGE_ID = fixtureUuid(NS, 51);
const ORG_SYNC_ID = fixtureUuid(NS, 60);
const TEST_SECRET = "batch480-audit30-audit31-test-secret-".padEnd(48, "b");

const dayConfirmationsSchema = z.object({
	isEmpty: z.boolean(),
	rows: z.array(
		z.object({
			appointmentId: z.string(),
			reminder: z.object({
				state: z.string(),
				detail: z.string().nullable(),
			}),
		}),
	),
});

describe("Batch480 (Audit30-RO + Audit31-RO) TX races, savepoints, OOM bounds & DR sequences (PG18)", { concurrency: 1 }, () => {
	const savedEnv: Record<string, string | undefined> = {
		NODE_ENV: process.env.NODE_ENV,
		AUTH_TOKEN_SECRET: process.env.AUTH_TOKEN_SECRET,
		DENTAL_STATE_PERSISTENCE: process.env.DENTAL_STATE_PERSISTENCE,
		DENTE_DEV_ALLOW_HEADER_ORG: process.env.DENTE_DEV_ALLOW_HEADER_ORG,
		DENTE_CLINICAL_ALLOW_UNGUARDED_READS: process.env.DENTE_CLINICAL_ALLOW_UNGUARDED_READS,
		DENTE_CLINICAL_ALLOW_UNGUARDED_MUTATIONS: process.env.DENTE_CLINICAL_ALLOW_UNGUARDED_MUTATIONS,
	};

	let app: FastifyInstance;
	let headers: Record<string, string> = {};

	before(async () => {
		process.env.NODE_ENV = "test";
		process.env.AUTH_TOKEN_SECRET = TEST_SECRET;
		delete process.env.DENTAL_STATE_PERSISTENCE;
		process.env.DENTE_DEV_ALLOW_HEADER_ORG = "0";
		process.env.DENTE_CLINICAL_ALLOW_UNGUARDED_READS = "0";
		process.env.DENTE_CLINICAL_ALLOW_UNGUARDED_MUTATIONS = "0";
		resetAuthSecretCacheForTests();

		await purgeFixtureOrganizations([ORG_ID, ORG_SYNC_ID]);
		invalidateStaffSessionCache(OWNER_ID, ORG_ID);

		await withFixtureTenant(ORG_ID, async (tx) => {
			await tx
				.insert(organizations)
				.values({
					id: ORG_ID,
					name: "Batch480 Клиника",
					clinicMode: "small_clinic",
				})
				.onConflictDoNothing();
			await tx.insert(clinics).values({
				id: CLINIC_ID,
				organizationId: ORG_ID,
				name: "Филиал B480",
				timezone: "Europe/Moscow",
			});
			await tx.insert(chairs).values({
				id: CHAIR_ID,
				organizationId: ORG_ID,
				clinicId: CLINIC_ID,
				name: "Кабинет 1",
			});
			await tx
				.insert(users)
				.values({
					id: OWNER_ID,
					organizationId: ORG_ID,
					fullName: "Владелец Клиники B480",
					role: "owner",
					isMedicalWorker: true,
					canSignMedicalRecords: true,
					isActive: true,
				})
				.onConflictDoNothing();
			await tx.insert(patients).values({
				id: PATIENT_ID,
				organizationId: ORG_ID,
				fullName: "Тестов Пациент B480",
				phone: "+79990004801",
				status: "active",
			});
			await tx.insert(appointments).values([
				{
					id: APPT_RACE_ID,
					organizationId: ORG_ID,
					patientId: PATIENT_ID,
					doctorUserId: OWNER_ID,
					chairId: CHAIR_ID,
					status: "confirmed",
					startsAt: new Date("2026-12-20T09:00:00.000Z"),
					endsAt: new Date("2026-12-20T09:30:00.000Z"),
					reason: "Осмотр B480 race",
				},
				{
					id: APPT_STATUS_ID,
					organizationId: ORG_ID,
					patientId: PATIENT_ID,
					doctorUserId: OWNER_ID,
					chairId: CHAIR_ID,
					status: "completed",
					startsAt: new Date("2026-12-20T10:00:00.000Z"),
					endsAt: new Date("2026-12-20T10:30:00.000Z"),
					reason: "Осмотр B480 status",
				},
				{
					id: APPT_ABON_ID,
					organizationId: ORG_ID,
					patientId: PATIENT_ID,
					doctorUserId: OWNER_ID,
					chairId: CHAIR_ID,
					status: "confirmed",
					startsAt: new Date("2026-12-20T11:00:00.000Z"),
					endsAt: new Date("2026-12-20T11:30:00.000Z"),
					reason: "Гигиена по абонементу",
				},
			]);
			await tx.insert(crmLeads).values([
				{
					id: LEAD_CONV_ID,
					organizationId: ORG_ID,
					name: "Лид Конверсия B480",
					phone: "+79990004802",
					source: "yandex",
					status: "new",
				},
				{
					id: LEAD_PAT_ID,
					organizationId: ORG_ID,
					name: "Лид Пациент B480",
					phone: "+79990004803",
					source: "yandex",
					status: "new",
				},
			]);
			await tx.insert(visits).values({
				id: VISIT_MDLP_ID,
				organizationId: ORG_ID,
				patientId: PATIENT_ID,
				doctorUserId: OWNER_ID,
				status: "draft",
			});
			await tx.insert(inventoryItems).values({
				id: INV_ITEM_ID,
				organizationId: ORG_ID,
				sku: "mat-anes-art-100k",
				name: "Анестетик карпула B480",
				category: "anesthesia",
				unit: "carpule",
				quantity: "10",
			});
			await tx.insert(patientAbonements).values({
				id: ABONEMENT_ID,
				organizationId: ORG_ID,
				sellingClinicId: CLINIC_ID,
				sellingLegalInn: "7700004801",
				patientId: PATIENT_ID,
				title: "Абонемент гигиена B480",
				totalUnits: 5,
				remainingUnits: 4,
				purchasePriceKopecks: 1000000n,
				unitAllocatedKopecks: 200000n,
				lastUnitAllocatedKopecks: 200000n,
				listPricePerUnitKopecks: 250000n,
				paymentMethod: "card",
				status: "active",
			});
			await tx.insert(patientAbonementUsages).values({
				id: ABON_USAGE_ID,
				organizationId: ORG_ID,
				abonementId: ABONEMENT_ID,
				patientId: PATIENT_ID,
				redeemingClinicId: CLINIC_ID,
				sellingLegalInn: "7700004801",
				redeemingLegalInn: "7700004801",
				appointmentId: APPT_ABON_ID,
				unitsDeducted: 1,
				allocatedRevenueKopecks: 200000n,
				listPriceSnapshotKopecks: 250000n,
				isReversed: false,
			});
		});

		await withFixtureTenant(ORG_SYNC_ID, async (tx) => {
			await tx
				.insert(organizations)
				.values({
					id: ORG_SYNC_ID,
					name: "Batch480 Sync Клиника",
				})
				.onConflictDoNothing();
		});

		const session = await issueStaffSession({
			organizationId: ORG_ID,
			user: {
				id: OWNER_ID,
				fullName: "Владелец Клиники B480",
				role: "owner",
				isMedicalWorker: true,
				canSignMedicalRecords: true,
			},
		});
		headers = {
			"content-type": "application/json",
			[CLINIC_TOKEN_HEADER]: signToken({ organizationId: ORG_ID }, TEST_SECRET, 3600),
			[STAFF_TOKEN_HEADER]: session.staffToken,
		};

		app = createTenantTestApp();
		await registerAppointmentsRoutes(app);
		await registerLeadConversionRoutes(app);
		await registerDayConfirmationRoutes(app);
		await app.ready();
	});

	after(async () => {
		await app?.close();
		invalidateStaffSessionCache(OWNER_ID, ORG_ID);
		await purgeFixtureOrganizations([ORG_ID, ORG_SYNC_ID]);
		for (const [k, v] of Object.entries(savedEnv)) {
			if (v === undefined) Reflect.deleteProperty(process.env, k);
			else process.env[k] = v;
		}
		resetAuthSecretCacheForTests();
	});

	test("1. appointmentStatusTransitionMessage uses Russian status labels without raw English enums or 'поле reason'", () => {
		const forbiddenMsg = appointmentStatusTransitionMessage("planned", "completed", "forbidden");
		assert.match(forbiddenMsg, /«Запланирован»/);
		assert.match(forbiddenMsg, /«Завершён»/);
		assert.match(forbiddenMsg, /Отменён/);
		assert.match(forbiddenMsg, /Неявка/);
		assert.doesNotMatch(forbiddenMsg, /\b(planned|confirmed|arrived|in_treatment|completed|cancelled|no_show)\b/);

		const backwardMsg = appointmentStatusTransitionMessage("completed", "planned", "backward");
		assert.match(backwardMsg, /«Завершён»/);
		assert.match(backwardMsg, /«Запланирован»/);
		assert.match(backwardMsg, /Укажите причину/);
		assert.doesNotMatch(backwardMsg, /reason/i);
		assert.doesNotMatch(backwardMsg, /\b(completed|planned)\b/);
	});

	test("2. getAppointmentByIdInDb({ forUpdate: true }) locks the row in PG18 and concurrent PATCHes serialize cleanly", async () => {
		// Verify Russian 409 message over real HTTP route
		const denied = await app.inject({
			method: "PATCH",
			url: `/api/appointments/${APPT_STATUS_ID}/status`,
			headers: { ...headers, "idempotency-key": generateUuidV7() },
			payload: { status: "planned" },
		});
		assert.equal(denied.statusCode, 409, denied.body);
		const deniedBody = z.object({ message: z.string() }).parse(JSON.parse(denied.body));
		assert.match(deniedBody.message, /«Завершён» → «Запланирован»/);
		assert.doesNotMatch(deniedBody.message, /поле reason/i);

		// Verify real FOR UPDATE blocking semantics between two PG18 connections
		const directClient = new pg.Client({ connectionString: requireDatabaseUrl() });
		await directClient.connect();
		try {
			await withTenantWriteCtx(ORG_ID, async (tx) => {
				const locked = await getAppointmentByIdInDb(ORG_ID, APPT_RACE_ID, tx, {
					forUpdate: true,
				});
				assert.ok(locked);
				assert.equal(locked.id, APPT_RACE_ID);

				await directClient.query("BEGIN");
				await directClient.query("SELECT set_config('app.current_tenant', $1, true)", [ORG_ID]);
				await assert.rejects(
					() =>
						directClient.query(
							"SELECT id FROM appointments WHERE organization_id = $1 AND id = $2 FOR UPDATE NOWAIT",
							[ORG_ID, APPT_RACE_ID],
						),
					(err: unknown) => {
						const code = typeof err === "object" && err !== null && "code" in err ? String(err.code) : "";
						return code === "55P03";
					},
					"getAppointmentByIdInDb({ forUpdate: true }) must acquire a real row-level lock (NOWAIT -> 55P03)",
				);
				await directClient.query("ROLLBACK");
			});
		} finally {
			await directClient.end();
		}

		// Two concurrent PATCH calls (confirmed -> arrived & confirmed -> cancelled) serialize cleanly
		const [res1, res2] = await Promise.all([
			app.inject({
				method: "PATCH",
				url: `/api/appointments/${APPT_RACE_ID}/status`,
				headers: { ...headers, "idempotency-key": generateUuidV7() },
				payload: { status: "arrived" },
			}),
			app.inject({
				method: "PATCH",
				url: `/api/appointments/${APPT_RACE_ID}/status`,
				headers: { ...headers, "idempotency-key": generateUuidV7() },
				payload: { status: "cancelled", reason: "Пациент отменил" },
			}),
		]);
		assert.equal(res1.statusCode, 200, res1.body);
		assert.equal(res2.statusCode, 200, res2.body);

		// Repeated reverseAbonementUsageOnVisitCancel restores unit strictly once
		const counts = await withFixtureTenant(ORG_ID, async (tx) => {
			const c1 = await reverseAbonementUsageOnVisitCancel(tx, ORG_ID, {
				appointmentId: APPT_ABON_ID,
				reason: "first_cancel",
			});
			const c2 = await reverseAbonementUsageOnVisitCancel(tx, ORG_ID, {
				appointmentId: APPT_ABON_ID,
				reason: "duplicate_cancel",
			});
			const [abon] = await tx
				.select({ remainingUnits: patientAbonements.remainingUnits })
				.from(patientAbonements)
				.where(eq(patientAbonements.id, ABONEMENT_ID));
			return { c1, c2, remainingUnits: abon?.remainingUnits };
		});
		assert.equal(counts.c1, 1);
		assert.equal(counts.c2, 0);
		assert.equal(counts.remainingUnits, 5);
	});

	test("3. visitDeductionHandler wraps enqueueVisitOutbox in withSavepoint so SQL error never poisons parent TX (25P02)", async () => {
		const origEnqueue = mdlpOutboxService.enqueueVisitOutbox.bind(mdlpOutboxService);
		mdlpOutboxService.enqueueVisitOutbox = async (tx) => {
			await tx.execute(sql`SELECT 1 / 0`);
			return { enqueued: false };
		};
		try {
			const outcome = await withTenantWriteCtx(ORG_ID, async (tx) => {
				const res = await deductForVisit(tx, {
					organizationId: ORG_ID,
					visitId: VISIT_MDLP_ID,
					patientId: PATIENT_ID,
					userId: OWNER_ID,
					carpulesCount: 1,
					allowOverdraft: true,
					clientMutationId: "b480-mdlp-savepoint-test",
				});
				const probe = await tx.execute<{ ok: number }>(sql`SELECT 1 AS ok`);
				return { res, probeOk: probe.rows[0]?.ok };
			});
			assert.equal(outcome.probeOk, 1, "Parent TX must remain usable (not 25P02 aborted)");
			assert.ok(outcome.res.deductions.length >= 1, "Stock deduction must succeed despite MDLP failure");
		} finally {
			mdlpOutboxService.enqueueVisitOutbox = origEnqueue;
		}
	});

	test("4. leadConversionRoutes enforce Idempotency-Key (required_header -> 400 missing, 200/201 + replay when present)", async () => {
		const missingConvert = await app.inject({
			method: "POST",
			url: `/api/leads/${LEAD_CONV_ID}/convert`,
			headers,
			payload: { consentMedical: true, consentMarketing: false },
		});
		assert.equal(missingConvert.statusCode, 400, missingConvert.body);
		assert.match(missingConvert.body, /idempotency/i);

		const missingCreatePatient = await app.inject({
			method: "POST",
			url: `/api/leads/${LEAD_PAT_ID}/create-patient`,
			headers,
			payload: {},
		});
		assert.equal(missingCreatePatient.statusCode, 400, missingCreatePatient.body);
		assert.match(missingCreatePatient.body, /idempotency/i);

		const convKey = generateUuidV7();
		const convOk = await app.inject({
			method: "POST",
			url: `/api/leads/${LEAD_CONV_ID}/convert`,
			headers: { ...headers, "idempotency-key": convKey },
			payload: { consentMedical: true, consentMarketing: false },
		});
		assert.equal(convOk.statusCode, 200, convOk.body);

		const convReplay = await app.inject({
			method: "POST",
			url: `/api/leads/${LEAD_CONV_ID}/convert`,
			headers: { ...headers, "idempotency-key": convKey },
			payload: { consentMedical: true, consentMarketing: false },
		});
		assert.equal(convReplay.statusCode, 200, convReplay.body);
		assert.equal(
			convReplay.headers["idempotency-replayed"] ?? convReplay.headers["x-idempotency-replayed"],
			"true",
		);

		const cpOk = await app.inject({
			method: "POST",
			url: `/api/leads/${LEAD_PAT_ID}/create-patient`,
			headers: { ...headers, "idempotency-key": generateUuidV7() },
			payload: {},
		});
		assert.equal(cpOk.statusCode, 201, cpOk.body);
	});

	test("5. dayConfirmations filters communication_outbox by dayAppointmentIds across both reminder formats despite >100 newer noise rows", async () => {
		const targetDate = "2026-12-28";
		const emptyDate = "2026-12-29";
		const oldTime = new Date("2026-12-20T05:00:00.000Z");

		await withFixtureTenant(ORG_ID, async (tx) => {
			await tx.insert(appointments).values([
				{
					id: APPT_DAY_1,
					organizationId: ORG_ID,
					patientId: PATIENT_ID,
					doctorUserId: OWNER_ID,
					chairId: CHAIR_ID,
					status: "planned",
					startsAt: new Date("2026-12-28T09:00:00.000Z"),
					endsAt: new Date("2026-12-28T09:30:00.000Z"),
					reason: "Проверка напоминания 1",
				},
				{
					id: APPT_DAY_2,
					organizationId: ORG_ID,
					patientId: PATIENT_ID,
					doctorUserId: OWNER_ID,
					chairId: CHAIR_ID,
					status: "planned",
					startsAt: new Date("2026-12-28T10:00:00.000Z"),
					endsAt: new Date("2026-12-28T10:30:00.000Z"),
					reason: "Проверка напоминания 2",
				},
			]);

			const outboxRows: Array<typeof communicationOutbox.$inferInsert> = [
				{
					organizationId: ORG_ID,
					patientId: PATIENT_ID,
					channel: "sms",
					intent: "appointment_confirmation",
					recipientAddress: "+79990004801",
					body: "Напоминание прямой формат",
					status: "delivered",
					sentAt: oldTime,
					deliveredAt: oldTime,
					receiptDetail: "direct-delivered",
					dedupeKey: `reminder:${APPT_DAY_1}:24:1`,
					createdAt: oldTime,
				},
				{
					organizationId: ORG_ID,
					patientId: PATIENT_ID,
					channel: "sms",
					intent: "appointment_confirmation",
					recipientAddress: "+79990004801",
					body: "Напоминание batch формат",
					status: "failed",
					lastErrorMessage: "batch-failed",
					dedupeKey: `reminder:appointment:${APPT_DAY_2}:batch:1`,
					createdAt: oldTime,
				},
			];

			// 120 newer unrelated reminder rows: without SQL filtering by dayAppointmentIds,
			// ORDER BY created_at DESC LIMIT 100 would drop both older reminders above!
			for (let i = 0; i < 120; i++) {
				const noiseId = fixtureUuid(`${NS}_noise`, i + 1);
				outboxRows.push({
					organizationId: ORG_ID,
					patientId: PATIENT_ID,
					channel: "sms",
					intent: "appointment_confirmation",
					recipientAddress: "+79990004801",
					body: `Noise ${i}`,
					status: "delivered",
					dedupeKey: `reminder:${noiseId}:24:99`,
					createdAt: new Date(oldTime.getTime() + (i + 1) * 60_000),
				});
			}
			await tx.insert(communicationOutbox).values(outboxRows);
		});

		const res = await app.inject({
			method: "GET",
			url: `/api/schedule/day-confirmations?date=${targetDate}`,
			headers,
		});
		assert.equal(res.statusCode, 200, res.body);
		const parsed = dayConfirmationsSchema.parse(JSON.parse(res.body));
		assert.equal(parsed.isEmpty, false);
		const row1 = parsed.rows.find((r) => r.appointmentId === APPT_DAY_1);
		const row2 = parsed.rows.find((r) => r.appointmentId === APPT_DAY_2);
		assert.equal(row1?.reminder.state, "delivered", "Direct reminder:<id> must not be evicted by newer unrelated rows");
		assert.equal(row1?.reminder.detail, "direct-delivered");
		assert.equal(row2?.reminder.state, "failed", "Batch reminder:appointment:<id> must not be evicted by newer unrelated rows");
		assert.equal(row2?.reminder.detail, "batch-failed");

		const emptyRes = await app.inject({
			method: "GET",
			url: `/api/schedule/day-confirmations?date=${emptyDate}`,
			headers,
		});
		assert.equal(emptyRes.statusCode, 200, emptyRes.body);
		const emptyParsed = dayConfirmationsSchema.parse(JSON.parse(emptyRes.body));
		assert.equal(emptyParsed.isEmpty, true);
		assert.equal(emptyParsed.rows.length, 0);
	});

	test("6. syncStreamTransport orders directTombstones by seq_id ASC (immune to deleted_at clock skew)", async () => {
		const baseMs = Date.parse("2026-12-21T08:00:00.000Z");
		let anchorSeq = 0;
		const e1 = fixtureUuid(`${NS}_tomb`, 1);
		const e2 = fixtureUuid(`${NS}_tomb`, 2);
		const e3 = fixtureUuid(`${NS}_tomb`, 3);

		await withFixtureTenant(ORG_SYNC_ID, async (tx) => {
			const [anchor] = await tx
				.insert(syncChangeLog)
				.values({
					organizationId: ORG_SYNC_ID,
					entityKind: "patient",
					entityId: fixtureUuid(`${NS}_tomb`, 99),
					op: "upsert",
					changedAt: new Date(baseMs),
				})
				.returning({ seqId: syncChangeLog.seqId });
			anchorSeq = Number(anchor?.seqId ?? 0);

			// Deliberately invert deletedAt vs seqId: e1 has NEWEST deletedAt, e2 middle, e3 oldest
			const entries = [
				{ id: e1, deletedAt: new Date(baseMs + 600_000) },
				{ id: e2, deletedAt: new Date(baseMs + 300_000) },
				{ id: e3, deletedAt: new Date(baseMs - 600_000) },
			];
			for (const entry of entries) {
				const [log] = await tx
					.insert(syncChangeLog)
					.values({
						organizationId: ORG_SYNC_ID,
						entityKind: "patient",
						entityId: entry.id,
						op: "delete",
						changedAt: new Date(baseMs + 1000),
					})
					.returning({ seqId: syncChangeLog.seqId });
				assert.ok(log);
				await tx.insert(syncTombstones).values({
					organizationId: ORG_SYNC_ID,
					entityKind: "patient",
					entityId: entry.id,
					seqId: log.seqId,
					deletedAt: entry.deletedAt,
					reason: "skew test",
				});
			}
		});

		const page1 = await SyncStreamTransport.pullChanges(ORG_SYNC_ID, undefined, {
			sinceSeq: anchorSeq,
			limit: 2,
		});
		const tombSchema = z.array(z.object({ entityId: z.string() }));
		const tombIds = tombSchema.parse(page1.tombstones).map((t) => t.entityId);
		assert.deepEqual(tombIds, [e1, e2], "Tombstones must be ordered strictly by seq_id ASC, not deleted_at ASC");
	});

	test("7. syncRestoredSequencesInTx never rolls back shared sequences when last_value > MAX(col)", async () => {
		const client = new pg.Client({ connectionString: requireDatabaseUrl() });
		await client.connect();
		try {
			// Advance shared sequence by +1 so last_value is strictly ahead of MAX(seq_id)
			const bumpRes = await client.query<{ val: string }>(
				"SELECT nextval('public.sync_change_log_seq_id_seq')::text AS val",
			);
			const bumpedVal = BigInt(bumpRes.rows[0]?.val ?? "0");
			const maxRes = await client.query<{ max_val: string | null }>(
				"SELECT MAX(seq_id)::text AS max_val FROM public.sync_change_log",
			);
			const maxVal = BigInt(maxRes.rows[0]?.max_val ?? "0");
			assert.ok(bumpedVal > maxVal, "Sequence must be ahead of table MAX(seq_id)");

			const dag = buildSchemaBackupDag();
			await client.query("BEGIN");
			await syncRestoredSequencesInTx(client, dag);
			await client.query("COMMIT");

			const afterRes = await client.query<{ last_value: string; is_called: boolean }>(
				"SELECT last_value::text, is_called FROM public.sync_change_log_seq_id_seq",
			);
			const afterVal = BigInt(afterRes.rows[0]?.last_value ?? "0");
			assert.ok(
				afterVal >= bumpedVal,
				`Sequence rolled back from ${bumpedVal.toString()} to ${afterVal.toString()}!`,
			);
			assert.equal(afterRes.rows[0]?.is_called, true);
		} finally {
			await client.end();
		}
	});

	test("8. recordAuditEvent reads orgId from ALS without SELECT current_setting and fails closed under superuser_bypass", async () => {
		const entityId = `b480-audit-${Date.now()}`;
		let executeCalled = false;
		await withFixtureTenant(ORG_ID, async (tx) => {
			const origExecute = tx.execute;
			const spyExecute: typeof tx.execute = (query) => {
				executeCalled = true;
				return origExecute.call(tx, query);
			};
			tx.execute = spyExecute;
			try {
				await recordAuditEvent({
					entityType: "Batch480Check",
					entityId,
					action: "VERIFY",
				});
			} finally {
				tx.execute = origExecute;
			}
			const rows = await tx
				.select()
				.from(auditEvents)
				.where(and(eq(auditEvents.organizationId, ORG_ID), eq(auditEvents.entityId, entityId)));
			assert.equal(rows.length, 1);
		});
		assert.equal(executeCalled, false, "recordAuditEvent must read ALS organizationId instead of SELECT current_setting");

		await withSuperuserBypass(async () => {
			await assert.rejects(
				() =>
					recordAuditEvent({
						entityType: "Batch480Bypass",
						entityId: "bypass-no-org",
						action: "VERIFY",
					}),
				/клиника не определена/,
			);
		});
	});

	test("9. importPricelistRows isolates batch and per-row failures with savepoints (no 25P02 parent TX abort)", async () => {
		const result = await withTenantWriteCtx(ORG_ID, async (tx) => {
			await tx.insert(serviceCatalogItems).values({
				organizationId: ORG_ID,
				code: "DUP-B480",
				title: "Существующая услуга",
				category: "therapy",
				specialty: "universal",
				basePriceKopecks: 100000n,
				priceKopecks: 100000n,
				durationMinutes: 30,
				isActive: true,
			});

			const imp = await importPricelistRows(
				tx,
				ORG_ID,
				[
					{ code: "DUP-B480", title: "Дублирующая услуга", price: "1000" },
					{ code: "NEW-B480", title: "Новая валидная услуга", price: "2500" },
				],
				false,
			);
			const probe = await tx.execute<{ ok: number }>(sql`SELECT 1 AS ok`);
			const saved = await tx
				.select({ code: serviceCatalogItems.code })
				.from(serviceCatalogItems)
				.where(
					and(
						eq(serviceCatalogItems.organizationId, ORG_ID),
						eq(serviceCatalogItems.code, "NEW-B480"),
					),
				);
			return { imp, probeOk: probe.rows[0]?.ok, savedCount: saved.length };
		});

		assert.equal(result.probeOk, 1, "Parent TX must not be aborted with 25P02");
		assert.equal(result.imp.importedCount, 1);
		assert.equal(result.imp.skippedCount, 1);
		assert.equal(result.savedCount, 1);
	});
});
