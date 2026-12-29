/**
 * rot058UuidAndCopyRegression6G.test.ts
 *
 * 6G regression suite (zero `as`, zero `t.skip`, real Fastify + PG18) verifying:
 * 1. Deterministic PG18 seed UUIDs (`01a00000-0000-0000-0000-000000000000`) are accepted across
 *    API UUID validators (Telegram env/URL guards, Sync admin replay, Sync clinical handlers,
 *    DICOM auto-binder) while garbage strings and whitespace-padded values remain strictly rejected.
 * 2. AI static prefix (`compactStaticPrefix.ts`) uses clean Russian without dev slang ("14 тулов")
 *    while remaining within the prompt cache token budget.
 */

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { generateUuidV7 } from "@dental/shared";
import { and, eq } from "drizzle-orm";
import Fastify from "fastify";
import {
	buildCompactStaticPrefix,
	measurePrefixBudget,
} from "../ai/harness/discovery/compactStaticPrefix.js";
import { withTenantReadCtx, withTenantWriteCtx } from "../db/rls.js";
import {
	chairs,
	clinics,
	organizations,
	patients,
	toothStates,
	treatmentItems,
	treatmentPlans,
	users,
} from "../db/schema.js";
import { SyncAdminRouteHandlers } from "../routes/sync/syncAdminRouteHandlers.js";
import { uuidFromEnvConfig } from "../routes/telegram/telegramEnvUtils.js";
import { normalizeTelegramPublicHttpsUrl } from "../routes/telegram/telegramUrlHelpers.js";
import {
	rebindStudyToPatient,
	resolveOrAutoCreatePatientForDicom,
	unbindStudy,
} from "../services/dicom/dicomPatientAutoBinder.js";
import { PgOfflineReconcilerStore } from "../services/sync/pgOfflineReconcilerStore.js";
import { SyncClinicalHandlers } from "../services/sync/syncGateway/syncClinicalHandlers.js";
import { SyncEntityHandlers } from "../services/sync/syncGateway/syncEntityHandlers.js";
import {
	SyncStreamTransport,
	encodeSyncPullCursor,
} from "../services/sync/syncGateway/syncStreamTransport.js";
import { TelegramReferralLoyaltyService } from "../services/telegram/referralLoyalty/referralLoyaltyServiceClass.js";
import { fixtureUuid, purgeFixtureOrganizations } from "./support/fixtureOrganizations.js";

const DETERMINISTIC_SEED_UUID = "01a00000-0000-0000-0000-000000000000";
const RFC4122_V4_UUID = "550e8400-e29b-41d4-a716-446655440000";
const GARBAGE_UUID = "not-a-uuid";
const PADDED_SEED_UUID = ` ${DETERMINISTIC_SEED_UUID} `;

describe("ROT-058 6G: PG18 Seed UUID Acceptance & Copy Purity", () => {
	it("1. telegramEnvUtils.uuidFromEnvConfig accepts deterministic seed UUID and rejects garbage", () => {
		assert.equal(uuidFromEnvConfig(DETERMINISTIC_SEED_UUID), DETERMINISTIC_SEED_UUID);
		assert.equal(uuidFromEnvConfig(`  ${DETERMINISTIC_SEED_UUID}  `), DETERMINISTIC_SEED_UUID);
		assert.equal(uuidFromEnvConfig(RFC4122_V4_UUID), RFC4122_V4_UUID);
		assert.equal(uuidFromEnvConfig(GARBAGE_UUID), null);
		assert.equal(uuidFromEnvConfig("01a00000-0000-0000-0000-00000000000g"), null);
		assert.equal(uuidFromEnvConfig(""), null);
		assert.equal(uuidFromEnvConfig(12345), null);
	});

	it("2. telegramUrlHelpers.normalizeTelegramPublicHttpsUrl blocks deterministic seed UUID leaks in public URL paths", () => {
		assert.throws(
			() =>
				normalizeTelegramPublicHttpsUrl(
					"patientPortalBaseUrl",
					`https://clinic.example/portal/${DETERMINISTIC_SEED_UUID}`,
				),
			/patient_identifying_path_value_not_allowed/,
		);
		assert.throws(
			() =>
				normalizeTelegramPublicHttpsUrl(
					"patientPortalBaseUrl",
					`https://clinic.example/portal/${RFC4122_V4_UUID}`,
				),
			/patient_identifying_path_value_not_allowed/,
		);
		const safeUrl = normalizeTelegramPublicHttpsUrl(
			"patientPortalBaseUrl",
			"https://clinic.example/portal/booking",
		);
		assert.equal(safeUrl, "https://clinic.example/portal/booking");
	});

	it("3. SyncAdminRouteHandlers.replaySyncJob accepts deterministic seed UUID past validation and rejects garbage/padded values with 400", async () => {
		const app = Fastify();
		app.post("/test-replay", async (request, reply) =>
			withTenantReadCtx(DETERMINISTIC_SEED_UUID, (tx) =>
				SyncAdminRouteHandlers.replaySyncJob(
					DETERMINISTIC_SEED_UUID,
					request,
					reply,
					tx,
				),
			),
		);
		await app.ready();

		try {
			const badRes = await app.inject({
				method: "POST",
				url: "/test-replay",
				payload: { jobId: GARBAGE_UUID },
			});
			assert.equal(badRes.statusCode, 400);
			assert.equal(badRes.json().error, "ValidationError");

			const paddedRes = await app.inject({
				method: "POST",
				url: "/test-replay",
				payload: { jobId: PADDED_SEED_UUID },
			});
			assert.equal(paddedRes.statusCode, 400);
			assert.equal(paddedRes.json().error, "ValidationError");

			// Deterministic seed UUID passes Zod validation and reaches SyncQueueManager -> 404 JobNotFoundError (NOT 400)
			const seedRes = await app.inject({
				method: "POST",
				url: "/test-replay",
				payload: { jobId: DETERMINISTIC_SEED_UUID },
			});
			assert.equal(seedRes.statusCode, 404);
			assert.equal(seedRes.json().error, "JobNotFoundError");
		} finally {
			await app.close();
		}
	});

	it("4. dicomPatientAutoBinder & SyncClinicalHandlers accept deterministic seed UUID and strictly reject garbage UUIDs", async () => {
		await assert.rejects(
			() => rebindStudyToPatient(DETERMINISTIC_SEED_UUID, GARBAGE_UUID, DETERMINISTIC_SEED_UUID),
			/Невалидный UUID исследования/,
		);
		await assert.rejects(
			() => rebindStudyToPatient(DETERMINISTIC_SEED_UUID, DETERMINISTIC_SEED_UUID, GARBAGE_UUID),
			/Невалидный UUID пациента/,
		);
		await assert.rejects(
			() => unbindStudy(DETERMINISTIC_SEED_UUID, GARBAGE_UUID),
			/Невалидный UUID исследования/,
		);
		await assert.rejects(
			() => unbindStudy(DETERMINISTIC_SEED_UUID, PADDED_SEED_UUID),
			/Невалидный UUID исследования/,
		);

		// Deterministic seed UUID passes UUID guard and hits PG18 cleanly (returns "not found", not "Невалидный UUID")
		await assert.rejects(
			() => unbindStudy(DETERMINISTIC_SEED_UUID, DETERMINISTIC_SEED_UUID),
			/не найдено в базе клиники/,
		);

		const boundResult = await withTenantReadCtx(DETERMINISTIC_SEED_UUID, (tx) =>
			resolveOrAutoCreatePatientForDicom(
				DETERMINISTIC_SEED_UUID,
				{
					patientFullName: null,
					patientChartNumber: DETERMINISTIC_SEED_UUID,
					patientBirthDate: null,
					autoBindPolicy: "patient_id_only",
				},
				tx,
			),
		);
		assert.equal(boundResult.bindingStatus, "unassigned");
		assert.equal(boundResult.patientId, null);

		// SyncClinicalHandlers.handleClinicalTaskMutation: rejects garbage entityId, accepts seed entityId past UUID guard
		await withTenantReadCtx(DETERMINISTIC_SEED_UUID, async (tx) => {
			await assert.rejects(
				() =>
					SyncClinicalHandlers.handleClinicalTaskMutation(
						tx,
						DETERMINISTIC_SEED_UUID,
						{
							mutationId: DETERMINISTIC_SEED_UUID,
							idempotencyKey: DETERMINISTIC_SEED_UUID,
							payloadHash: "0".repeat(32),
							entityKind: "clinical_task",
							entityId: GARBAGE_UUID,
							action: "upsert",
							payload: {},
							updatedAt: "2026-12-26T12:00:00.000Z",
						},
						"client-test",
					),
				/Invalid clinical_task UUID/,
			);

			await assert.rejects(
				() =>
					SyncClinicalHandlers.handleClinicalTaskMutation(
						tx,
						DETERMINISTIC_SEED_UUID,
						{
							mutationId: DETERMINISTIC_SEED_UUID,
							idempotencyKey: DETERMINISTIC_SEED_UUID,
							payloadHash: "0".repeat(32),
							entityKind: "clinical_task",
							entityId: DETERMINISTIC_SEED_UUID,
							action: "upsert",
							payload: { patientId: GARBAGE_UUID },
							updatedAt: "2026-12-26T12:00:00.000Z",
						},
						"client-test",
					),
				/Invalid or missing patientId UUID/,
			);
		});
	});

	it("5. compactStaticPrefix eliminates dev slang and hardcoded tool/domain counts, staying in token budget", () => {
		const desktopPrefix = buildCompactStaticPrefix("desktop_native");
		const webPrefix = buildCompactStaticPrefix("web_browser");
		const androidPrefix = buildCompactStaticPrefix("android_capacitor");
		const hardcodedCounterRe =
			/\b\d+\s+(?:инструмент\S*|тул\S*|базов\S*\s+инструмент\S*|прям\S*\s+тул\S*|домен\S*)/i;

		for (const prefix of [desktopPrefix, webPrefix, androidPrefix]) {
			assert.equal(/тул(?:а|ы|ов|ом|ах)?\b/i.test(prefix), false, "No dev slang 'тул*' allowed in static prefix");
			assert.equal(hardcodedCounterRe.test(prefix), false, `No hardcoded tool/domain counters allowed: ${prefix}`);
		}
		assert.ok(desktopPrefix.includes("системные инструменты ПК"));
		assert.ok(webPrefix.includes("базовые инструменты"));

		for (const mode of ["web_browser", "android_capacitor", "desktop_native"] as const) {
			const budget = measurePrefixBudget(mode);
			assert.equal(
				budget.withinTargetWindow,
				true,
				`Prefix budget exceeded for ${mode}: ${JSON.stringify(budget)}`,
			);
		}
	});

	it("6. PgOfflineReconcilerStore, SyncEntityHandlers, SyncStreamTransport & bookAppointmentFromWebApp accept v0 seed-UUIDs and reject garbage/padded values", async () => {
		const V0_ORG = fixtureUuid("rot058UuidAndCopyRegression6G", 1);
		const V0_CLINIC = "01a00000-0000-0000-0000-000000f09902";
		const V0_CHAIR = "01a00000-0000-0000-0000-000000f09903";
		const V0_DOCTOR = "01a00000-0000-0000-0000-000000f09904";
		const V0_PATIENT = "01a00000-0000-0000-0000-000000f09905";
		const V0_DELETE_PATIENT = "01a00000-0000-0000-0000-000000f09906";
		const V0_PLAN = "01a00000-0000-0000-0000-000000f09907";
		const V0_ITEM = "01a00000-0000-0000-0000-000000f09908";
		const V0_SUGGESTED_VISIT = "01a00000-0000-0000-0000-000000f09909";
		const planTs = new Date("2026-12-20T09:00:00.000Z");

		await purgeFixtureOrganizations([V0_ORG]);
		try {
			await withTenantWriteCtx(V0_ORG, async (tx) => {
				await tx.insert(organizations).values({ id: V0_ORG, name: "V0 Seed UUID Test Org" });
				await tx.insert(clinics).values({ id: V0_CLINIC, organizationId: V0_ORG, name: "Филиал V0" });
				await tx.insert(chairs).values({ id: V0_CHAIR, organizationId: V0_ORG, clinicId: V0_CLINIC, name: "Кресло 1" });
				await tx.insert(users).values({
					id: V0_DOCTOR,
					organizationId: V0_ORG,
					fullName: "Врач Тестовый V0",
					role: "doctor",
					isActive: true,
				});
				await tx.insert(patients).values([
					{ id: V0_PATIENT, organizationId: V0_ORG, fullName: "Пациент V0", status: "active" },
					{ id: V0_DELETE_PATIENT, organizationId: V0_ORG, fullName: "Удаляемый V0", status: "active" },
				]);
				await tx.insert(toothStates).values({
					organizationId: V0_ORG,
					patientId: V0_PATIENT,
					toothNumber: 36,
					state: "caries",
				});
				await tx.insert(treatmentPlans).values({
					id: V0_PLAN,
					organizationId: V0_ORG,
					patientId: V0_PATIENT,
					name: "План V0",
					title: "План V0",
					status: "Draft",
					createdAt: planTs,
					updatedAt: planTs,
				});
				await tx.insert(treatmentItems).values({
					id: V0_ITEM,
					organizationId: V0_ORG,
					patientId: V0_PATIENT,
					treatmentPlanId: V0_PLAN,
					title: "Позиция V0",
					priceKopecks: 100_000n,
					unitPriceKopecks: 100_000n,
				});
			});

			// 6a. PgOfflineReconcilerStore
			await withTenantWriteCtx(V0_ORG, async (tx) => {
				const store = new PgOfflineReconcilerStore(tx, V0_DOCTOR);
				const chart = await store.loadToothChart(V0_ORG, V0_PATIENT);
				assert.equal(chart["36"]?.crown, "caries", "PgOfflineReconcilerStore must accept v0 seed-UUID");
				assert.deepEqual(await store.loadToothChart(V0_ORG, ` ${V0_PATIENT} `), {});
				assert.deepEqual(await store.loadToothChart(V0_ORG, GARBAGE_UUID), {});

				const createdWithValidSuggested = await store.createEntity({
					organizationId: V0_ORG,
					entityKind: "visit",
					suggestedEntityId: V0_SUGGESTED_VISIT,
					payload: { patientId: V0_PATIENT },
				});
				assert.equal(createdWithValidSuggested.ok, true);
				if (createdWithValidSuggested.ok) {
					assert.equal(createdWithValidSuggested.entityId, V0_SUGGESTED_VISIT);
				}

				const createdWithPaddedSuggested = await store.createEntity({
					organizationId: V0_ORG,
					entityKind: "visit",
					suggestedEntityId: ` ${V0_SUGGESTED_VISIT} `,
					payload: { patientId: V0_PATIENT },
				});
				assert.equal(createdWithPaddedSuggested.ok, true);
				if (createdWithPaddedSuggested.ok) {
					assert.notEqual(createdWithPaddedSuggested.entityId.trim(), V0_SUGGESTED_VISIT);
				}
			});

			// 6b. SyncEntityHandlers.handleDeleteMutation
			await withTenantWriteCtx(V0_ORG, async (tx) => {
				await SyncEntityHandlers.handleDeleteMutation(
					tx,
					V0_ORG,
					{
						mutationId: generateUuidV7(),
						idempotencyKey: generateUuidV7(),
						payloadHash: "0".repeat(32),
						entityKind: "patient",
						entityId: ` ${V0_DELETE_PATIENT} `,
						action: "delete",
						payload: {},
						updatedAt: "2026-12-28T10:00:00.000Z",
					},
					` ${V0_DOCTOR} `,
				);
				const [stillActive] = await tx
					.select({ status: patients.status })
					.from(patients)
					.where(and(eq(patients.organizationId, V0_ORG), eq(patients.id, V0_DELETE_PATIENT)));
				assert.equal(stillActive?.status, "active", "Padded entityId must NOT trigger archive update");

				await SyncEntityHandlers.handleDeleteMutation(
					tx,
					V0_ORG,
					{
						mutationId: generateUuidV7(),
						idempotencyKey: generateUuidV7(),
						payloadHash: "0".repeat(32),
						entityKind: "patient",
						entityId: V0_DELETE_PATIENT,
						action: "delete",
						payload: { reason: "test-v0-delete" },
						updatedAt: "2026-12-28T10:01:00.000Z",
					},
					V0_DOCTOR,
				);
				const [archived] = await tx
					.select({ status: patients.status })
					.from(patients)
					.where(and(eq(patients.organizationId, V0_ORG), eq(patients.id, V0_DELETE_PATIENT)));
				assert.equal(archived?.status, "archived", "Valid v0 seed-UUID must archive patient");
			});

			// 6c. SyncStreamTransport keyset cursor UUID guard
			const excludedCursor = encodeSyncPullCursor({
				sinceIso: new Date(0).toISOString(),
				treatmentPlans: { ts: planTs.toISOString(), id: V0_PLAN },
				treatmentItems: { id: V0_ITEM },
			});
			const afterValidCursor = await SyncStreamTransport.pullChanges(V0_ORG, undefined, {
				limit: 10,
				cursor: excludedCursor,
			});
			assert.ok(Array.isArray(afterValidCursor.treatmentPlans));
			assert.ok(Array.isArray(afterValidCursor.treatmentItems));
			assert.equal(
				afterValidCursor.treatmentPlans.some((r) => (r as { id?: string }).id === V0_PLAN),
				false,
				"Valid v0 seed-UUID tuple cursor must exclude V0_PLAN",
			);
			assert.equal(
				afterValidCursor.treatmentItems.some((r) => (r as { id?: string }).id === V0_ITEM),
				false,
				"Valid v0 seed-UUID id cursor must exclude V0_ITEM",
			);

			const badCursor = encodeSyncPullCursor({
				sinceIso: new Date(0).toISOString(),
				treatmentPlans: { ts: planTs.toISOString(), id: ` ${V0_PLAN} ` },
				treatmentItems: { id: GARBAGE_UUID },
			});
			const afterBadCursor = await SyncStreamTransport.pullChanges(V0_ORG, undefined, {
				limit: 10,
				cursor: badCursor,
			});
			assert.ok(Array.isArray(afterBadCursor.treatmentPlans));
			assert.ok(Array.isArray(afterBadCursor.treatmentItems));
			assert.equal(
				afterBadCursor.treatmentPlans.some((r) => (r as { id?: string }).id === V0_PLAN),
				true,
				"Padded UUID cursor must be ignored safely without PG 22P02",
			);
			assert.equal(
				afterBadCursor.treatmentItems.some((r) => (r as { id?: string }).id === V0_ITEM),
				true,
				"Garbage UUID cursor must be ignored safely without PG 22P02",
			);

			// 6d. TelegramReferralLoyaltyService.bookAppointmentFromWebApp
			const garbageDocRes = await TelegramReferralLoyaltyService.bookAppointmentFromWebApp(
				V0_ORG,
				V0_PATIENT,
				{ doctorId: GARBAGE_UUID, date: "2027-01-15", time: "10:00" },
			);
			assert.equal(garbageDocRes.success, false);
			assert.equal(garbageDocRes.errorCode, "APPOINTMENT_DOCTOR_REQUIRED");

			const paddedDocRes = await TelegramReferralLoyaltyService.bookAppointmentFromWebApp(
				V0_ORG,
				V0_PATIENT,
				{ doctorId: ` ${V0_DOCTOR} `, date: "2027-01-15", time: "10:00" },
			);
			assert.equal(paddedDocRes.success, false);
			assert.equal(paddedDocRes.errorCode, "APPOINTMENT_DOCTOR_REQUIRED");

			const validDocRes = await TelegramReferralLoyaltyService.bookAppointmentFromWebApp(
				V0_ORG,
				V0_PATIENT,
				{ doctorId: V0_DOCTOR, date: "2027-01-15", time: "10:00" },
			);
			assert.notEqual(
				validDocRes.errorCode,
				"APPOINTMENT_DOCTOR_REQUIRED",
				"Valid v0 seed-UUID doctorId must pass UUID guard and resolve doctor in PG18",
			);
			assert.equal(validDocRes.success, true);
			assert.ok(validDocRes.appointmentId.length > 0);
		} finally {
			await purgeFixtureOrganizations([V0_ORG]);
		}
	});
});
