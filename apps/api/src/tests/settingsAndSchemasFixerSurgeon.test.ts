import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { and, eq, inArray, sql } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import {
	batchUpdateLeadStageSchema,
	patchLeadStageSchema,
	leadStageHistoryEntrySchema,
	photoVideoConsentPayloadSchema,
	xrayCbctReferralPayloadSchema,
	medicalDocumentReleaseReceiptPayloadSchema,
	medicalRecordExtractPayloadSchema,
	structuredAnamnesisSchema,
	dentalMedicalCard043uOrganizationSchema,
	dentalMedicalCard043uPatientSchema,
	dentalMedicalCard043uDoctorSchema,
	dentalMedicalCard043uPayloadSchema,
	medicalRecordCopyRequestPayloadSchema,
	postVisitRecommendationsPayloadSchema,
	treatmentPlanPayloadSchema,
	treatmentPlanAcceptancePayloadSchema,
	updateClinicProfileSchema,
	createStaffMemberSchema,
	updateStaffWorkingHoursSchema,
	updateStaffAuthorityGrantsSchema,
	updateChairWorkingHoursSchema,
	createChairSchema,
	installmentPaymentSchedulePayloadSchema,
	minorLegalRepresentativeConsentPayloadSchema,
	warrantyServiceMemoPayloadSchema,
	anesthesiaDoseRowSchema,
	anesthesiaConsentPayloadSchema,
	clinicalToothRowSchema,
	prescriptionMedicationPayloadSchema,
	labWorkOrderPayloadSchema,
	informedConsentPayloadSchema,
	procedureSpecificConsentPayloadSchema,
	personalDataProcessingConsentPayloadSchema,
	medicalInterventionRefusalPayloadSchema,
	consumableLinkCreateSchema,
	consumableLinkUpdateSchema,
	visitStockDeductionRequestSchema,
	toothTreatmentStockDeductionRequestSchema,
} from "@dental/shared";
import { db } from "../db/client.js";
import {
	organizations,
	clinics,
	users,
	patients,
	visits,
	periodontogramSnapshots,
	periodontogramTeeth,
	periodontogramSites,
	toothStates,
	toothStateHistory,
	auditEvents,
	serviceCatalogItems,
} from "../db/schema.js";
import { idempotencyKeys } from "../db/schema/idempotency.js";
import {
	psrSextantEntrySchema,
	patchTeethPayloadSchema,
	patchSitesPayloadSchema,
} from "../services/periodontogramService.js";
import { registerClinicProfileRoutes } from "../routes/settings/clinicProfileRoutes.js";
import { registerStaffSettingsRoutes } from "../routes/settings/staffSettingsRoutes.js";
import { registerServiceCatalogRoutes } from "../routes/settings/serviceCatalogRoutes.js";
import { workspaceProfileRoutes } from "../routes/workspaceProfileRoutes/index.js";
import { registerPricelistRoutes } from "../routes/pricelist/routeHandlers.js";
import { registerExpressImportRoutes, expressImportBodySchema } from "../routes/migrationRoutes/expressImportRoutes.js";
import {
	updateStaffMemberProfileSchema,
	updateStaffCredentialsSchema,
	updateDoctorCommissionSchema,
	createServiceCatalogItemSchema,
	updateServiceCatalogItemSchema,
} from "../routes/settings/types.js";
import { workspaceProfileBodySchema } from "../routes/workspaceProfileRoutes/types.js";
import { priceListIngestionRequestSchema } from "../services/ai/pricelistIngest/types.js";
import { registerVisitPerioRoutes } from "../routes/visits/visitPerioRoutes.js";
import { authTokenSecret } from "../security/authSecret.js";
import { signToken } from "../utils/cryptoHelper.js";
import {
	fixtureUuid,
	isDatabaseUnavailable,
	withFixtureTenant,
} from "./support/fixtureOrganizations.js";
import {
	createIdempotentTenantTestApp,
	createTenantTestApp,
} from "./support/tenantTestApp.js";

const FIXTURE = "settingsFixer";
const ORG_ID = fixtureUuid(FIXTURE, 1);
const ADMIN_ID = fixtureUuid(FIXTURE, 10);
const DOCTOR_ID = fixtureUuid(FIXTURE, 11);
const PATIENT_ID = fixtureUuid(FIXTURE, 20);
const VISIT_ID = fixtureUuid(FIXTURE, 30);
const CLINIC_ID = fixtureUuid(FIXTURE, 40);

describe("Settings & Schemas Fixer Surgeon Suite (Zod Strict Deficit & Idempotency Seals)", () => {
	let app: FastifyInstance;
	let tokenAdmin: string;
	let tokenDoctor: string;
	let dbAvailable = true;

	before(async () => {
		try {
			await withFixtureTenant(ORG_ID, async (tx) => {
				await tx.execute(sql`SELECT 1`);
			});
		} catch (err) {
			if (isDatabaseUnavailable(err)) {
				dbAvailable = false;
				console.warn("[SETTINGS_FIXER_TEST] Database unavailable, will run pure schema checks");
				return;
			}
			throw err;
		}

		await withFixtureTenant(ORG_ID, async (tx) => {
			await tx.delete(serviceCatalogItems).where(eq(serviceCatalogItems.organizationId, ORG_ID));
			await tx.delete(idempotencyKeys).where(eq(idempotencyKeys.clinicId, ORG_ID));
			const orgSnapRows = await tx
				.select({ id: periodontogramSnapshots.id })
				.from(periodontogramSnapshots)
				.where(eq(periodontogramSnapshots.organizationId, ORG_ID));
			const orgSnapIds = orgSnapRows.map((row) => row.id);
			if (orgSnapIds.length > 0) {
				await tx.delete(periodontogramSites).where(inArray(periodontogramSites.snapshotId, orgSnapIds));
				await tx.delete(periodontogramTeeth).where(inArray(periodontogramTeeth.snapshotId, orgSnapIds));
			}
			await tx.delete(periodontogramSnapshots).where(eq(periodontogramSnapshots.organizationId, ORG_ID));
			await tx.delete(toothStateHistory).where(eq(toothStateHistory.organizationId, ORG_ID));
			await tx.delete(toothStates).where(eq(toothStates.organizationId, ORG_ID));
			await tx.delete(visits).where(eq(visits.organizationId, ORG_ID));
			await tx.delete(patients).where(eq(patients.organizationId, ORG_ID));

			await tx.insert(organizations).values({
				id: ORG_ID,
				name: "Клиника DENTE Хирургический Профиль",
				email: "fixer-surgeon@test.local",
			}).onConflictDoNothing();

			await tx.insert(clinics).values({
				id: CLINIC_ID,
				organizationId: ORG_ID,
				name: "Главный филиал Хирург",
				timezone: "Europe/Samara",
			}).onConflictDoNothing();

			await tx.insert(users).values({
				id: ADMIN_ID,
				organizationId: ORG_ID,
				email: "admin.fixer@test.local",
				fullName: "Администратор Хирург",
				role: "admin",
				isActive: true,
			}).onConflictDoNothing();

			await tx.insert(users).values({
				id: DOCTOR_ID,
				organizationId: ORG_ID,
				email: "doctor.fixer@test.local",
				fullName: "Врач Хирург Пародонтолог",
				role: "doctor",
				isActive: true,
			}).onConflictDoNothing();

			await tx.insert(patients).values({
				id: PATIENT_ID,
				organizationId: ORG_ID,
				fullName: "Пародонтологический Пациент",
				birthDate: "1990-01-01",
				phone: "+7 (999) 777-66-55",
			}).onConflictDoNothing();

			await tx.insert(visits).values({
				id: VISIT_ID,
				organizationId: ORG_ID,
				patientId: PATIENT_ID,
				status: "draft",
			}).onConflictDoNothing();
		});

		app = await createTenantTestApp();
		registerClinicProfileRoutes(app);
		registerVisitPerioRoutes(app);
		registerStaffSettingsRoutes(app);
		registerServiceCatalogRoutes(app);
		await workspaceProfileRoutes(app);
		await registerPricelistRoutes(app);
		await registerExpressImportRoutes(app);

		const secret = authTokenSecret();
		tokenAdmin = signToken(
			{
				userId: ADMIN_ID,
				organizationId: ORG_ID,
				role: "admin",
			},
			secret,
			3600,
		);
		tokenDoctor = signToken(
			{
				userId: DOCTOR_ID,
				organizationId: ORG_ID,
				role: "doctor",
			},
			secret,
			3600,
		);
	});

	after(async () => {
		if (app) {
			await app.close();
		}
		if (dbAvailable) {
			try {
				await withFixtureTenant(ORG_ID, async (tx) => {
					await tx.delete(serviceCatalogItems).where(eq(serviceCatalogItems.organizationId, ORG_ID));
					await tx.delete(idempotencyKeys).where(eq(idempotencyKeys.clinicId, ORG_ID));
					const orgSnapRows = await tx
				.select({ id: periodontogramSnapshots.id })
				.from(periodontogramSnapshots)
				.where(eq(periodontogramSnapshots.organizationId, ORG_ID));
			const orgSnapIds = orgSnapRows.map((row) => row.id);
			if (orgSnapIds.length > 0) {
				await tx.delete(periodontogramSites).where(inArray(periodontogramSites.snapshotId, orgSnapIds));
				await tx.delete(periodontogramTeeth).where(inArray(periodontogramTeeth.snapshotId, orgSnapIds));
			}
			await tx.delete(periodontogramSnapshots).where(eq(periodontogramSnapshots.organizationId, ORG_ID));
					await tx.delete(toothStateHistory).where(eq(toothStateHistory.organizationId, ORG_ID));
					await tx.delete(toothStates).where(eq(toothStates.organizationId, ORG_ID));
					await tx.delete(visits).where(eq(visits.organizationId, ORG_ID));
					await tx.delete(patients).where(eq(patients.organizationId, ORG_ID));
				});
			} catch {
				// ignore after cleanup errors
			}
		}
	});

	// ─── 1. ZOD SCHEMAS .strict() SEALING ──────────────────────────────────────────
	it("1. Sealed Zod schemas reject unrecognized extraneous keys (.strict() gate)", () => {
		// 1a. Lead schemas
		const leadBatchRes = batchUpdateLeadStageSchema.safeParse({
			leadIds: [fixtureUuid("lead", 1)],
			toStage: "contacted",
			__extraneousLeak: true,
		});
		assert.equal(leadBatchRes.success, false, "batchUpdateLeadStageSchema must reject extra fields");

		const leadPatchRes = patchLeadStageSchema.safeParse({
			toStage: "consult_booked",
			__extraneousLeak: 123,
		});
		assert.equal(leadPatchRes.success, false, "patchLeadStageSchema must reject extra fields");

		const leadHistoryRes = leadStageHistoryEntrySchema.safeParse({
			id: fixtureUuid("hist", 1),
			organizationId: ORG_ID,
			leadId: fixtureUuid("lead", 1),
			toStage: "new",
			createdAt: new Date().toISOString(),
			__extraneousLeak: "junk",
		});
		assert.equal(leadHistoryRes.success, false, "leadStageHistoryEntrySchema must reject extra fields");

		// 1b. Post-visit recommendations & Treatment plans
		const postVisitRes = postVisitRecommendationsPayloadSchema.safeParse({
			careTopic: "hygiene",
			procedureName: "Профгигиена",
			toothOrArea: "Все зубы",
			performedAt: "2026-11-24",
			doctorFullName: "Врач",
			allowedAfter: ["Пить воду"],
			temporaryRestrictions: ["Без кофе"],
			medicationAndRinsePlan: ["Хлоргексидин"],
			hygieneInstructions: ["Мягкая щетка"],
			nutritionInstructions: ["Теплая пища"],
			urgentWarningSigns: ["Кровотечение"],
			clinicContactInstruction: "Звоните",
			telegramSummary: "Все ок",
			patientReceivedPrintedCopy: true,
			patientUnderstandsUrgentSigns: true,
			safeForTelegramSending: true,
			__extraneousLeak: "fail",
		});
		assert.equal(postVisitRes.success, false, "postVisitRecommendationsPayloadSchema must reject extra fields");

		// Treatment plan with extraneous key at root
		const planRootRes = treatmentPlanPayloadSchema.safeParse({
			clinicalReason: "Кариес",
			diagnosisSummary: "К02.1",
			teethOrArea: "16",
			clinicalToothRows: [
				{
					toothOrArea: "16",
					surfaces: ["occlusal"],
					status: "caries",
					visualRegionNote: "Кариес эмали",
					indication: "Пломбирование",
					plannedAction: "Пломба",
				},
			],
			treatmentGoals: ["Восстановление"],
			plannedStages: [
				{
					stageName: "Этап 1",
					plannedServices: "Анестезия, пломба",
					plannedTiming: "1 визит",
				},
			],
			estimatedTotalRub: "5000.00",
			alternatives: ["Вкладка"],
			risksAndLimitations: ["Скол"],
			plannedAt: "2026-11-24",
			patientQuestionsAnswered: true,
			planRequiresSeparateConsent: true,
			planRequiresNewApprovalOnChange: true,
			__extraneousLeak: "fail",
		});
		assert.equal(planRootRes.success, false, "treatmentPlanPayloadSchema must reject extra root fields");

		// Treatment plan with extraneous key in plannedStages
		const planStageRes = treatmentPlanPayloadSchema.safeParse({
			clinicalReason: "Кариес",
			diagnosisSummary: "К02.1",
			teethOrArea: "16",
			clinicalToothRows: [
				{
					toothOrArea: "16",
					surfaces: ["occlusal"],
					status: "caries",
					visualRegionNote: "Кариес эмали",
					indication: "Пломбирование",
					plannedAction: "Пломба",
				},
			],
			treatmentGoals: ["Восстановление"],
			plannedStages: [
				{
					stageName: "Этап 1",
					plannedServices: "Анестезия, пломба",
					plannedTiming: "1 визит",
					__stageGarbage: "leak",
				},
			],
			estimatedTotalRub: "5000.00",
			alternatives: ["Вкладка"],
			risksAndLimitations: ["Скол"],
			plannedAt: "2026-11-24",
			patientQuestionsAnswered: true,
			planRequiresSeparateConsent: true,
			planRequiresNewApprovalOnChange: true,
		});
		assert.equal(planStageRes.success, false, "treatmentPlanPayloadSchema must reject extra stage fields in plannedStages");

		// 1c. Clinic Scale & Profile schemas
		const updateProfileExtraRes = updateClinicProfileSchema.safeParse({
			clinicName: "Клиника",
			__badField: true,
		});
		assert.equal(updateProfileExtraRes.success, false, "updateClinicProfileSchema must reject extra fields");

		const updateProfileValidWithBranch = updateClinicProfileSchema.safeParse({
			clinicName: "Клиника Новая",
			branchId: CLINIC_ID,
			clinicId: null,
		});
		assert.equal(updateProfileValidWithBranch.success, true, "updateClinicProfileSchema accepts branchId and clinicId");

		const staffMemberExtraRes = createStaffMemberSchema.safeParse({
			fullName: "Тестовый Доктор",
			role: "doctor",
			__extraneous: 1,
		});
		assert.equal(staffMemberExtraRes.success, false, "createStaffMemberSchema must reject extra fields");

		const chairExtraRes = createChairSchema.safeParse({
			name: "Кресло 1",
			__garbage: "no",
		});
		assert.equal(chairExtraRes.success, false, "createChairSchema must reject extra fields");

		// 1d. Periodontogram schemas
		const psrExtraRes = psrSextantEntrySchema.safeParse({
			code: 2,
			__extra: "leak",
		});
		assert.equal(psrExtraRes.success, false, "psrSextantEntrySchema must reject extra fields");

		const patchTeethExtraRes = patchTeethPayloadSchema.safeParse({
			teeth: [
				{
					toothNumber: 16,
					isPresent: true,
				},
			],
			__leak: 1,
		});
		assert.equal(patchTeethExtraRes.success, false, "patchTeethPayloadSchema must reject extra envelope fields");

		const patchSitesExtraRes = patchSitesPayloadSchema.safeParse({
			sites: [
				{
					toothNumber: 16,
					siteCode: "V",
					probingDepthMm: 3,
				},
			],
			__leak: 1,
		});
		assert.equal(patchSitesExtraRes.success, false, "patchSitesPayloadSchema must reject extra envelope fields");

		// 1e. Consumables & BOM schemas .strict()
		const consumableLinkRes = consumableLinkCreateSchema.safeParse({
			serviceId: fixtureUuid("srv", 1),
			inventoryItemId: fixtureUuid("inv", 1),
			quantity: 1,
			__extraneousJunk: true,
		});
		assert.equal(consumableLinkRes.success, false, "consumableLinkCreateSchema must reject extra fields");

		const consumableUpdateRes = consumableLinkUpdateSchema.safeParse({
			quantity: 2,
			__extraneousJunk: true,
		});
		assert.equal(consumableUpdateRes.success, false, "consumableLinkUpdateSchema must reject extra fields");

		const visitDeductionRes = visitStockDeductionRequestSchema.safeParse({
			visitId: fixtureUuid("vis", 1),
			services: [
				{
					serviceId: fixtureUuid("srv", 1),
					quantity: 1,
					__extraServiceField: 1,
				},
			],
			__extraneousJunk: true,
		});
		assert.equal(visitDeductionRes.success, false, "visitStockDeductionRequestSchema must reject extra fields");

		const toothDeductionRes = toothTreatmentStockDeductionRequestSchema.safeParse({
			treatmentItemId: fixtureUuid("item", 1),
			serviceId: fixtureUuid("srv", 1),
			__extraneousJunk: true,
		});
		assert.equal(toothDeductionRes.success, false, "toothTreatmentStockDeductionRequestSchema must reject extra fields");

		// 1f. Settings, Staff & Catalog schemas .strict()
		const staffProfileRes = updateStaffMemberProfileSchema.safeParse({
			fullName: "Тестовый Доктор",
			__extraneousJunk: 123,
		});
		assert.equal(staffProfileRes.success, false, "updateStaffMemberProfileSchema must reject extra fields");

		const staffCredsRes = updateStaffCredentialsSchema.safeParse({
			email: "doc@test.local",
			__extraneousJunk: 123,
		});
		assert.equal(staffCredsRes.success, false, "updateStaffCredentialsSchema must reject extra fields");

		const doctorCommRes = updateDoctorCommissionSchema.safeParse({
			commissionPct: 35,
			__extraneousJunk: 123,
		});
		assert.equal(doctorCommRes.success, false, "updateDoctorCommissionSchema must reject extra fields");

		const catalogCreateRes = createServiceCatalogItemSchema.safeParse({
			title: "Консультация",
			category: "therapy",
			specialty: "universal",
			basePriceRub: 2000,
			durationMinutes: 30,
			__extraneousJunk: 123,
		});
		assert.equal(catalogCreateRes.success, false, "createServiceCatalogItemSchema must reject extra fields");

		const catalogUpdateRes = updateServiceCatalogItemSchema.safeParse({
			title: "Новая цена",
			__extraneousJunk: 123,
		});
		assert.equal(catalogUpdateRes.success, false, "updateServiceCatalogItemSchema must reject extra fields");

		const workspaceProfileRes = workspaceProfileBodySchema.safeParse({
			hasAssistants: true,
			__nonExistentFeatureFlag: true,
		});
		assert.equal(workspaceProfileRes.success, false, "workspaceProfileBodySchema must reject extra fields");

		const pricelistIngestRes = priceListIngestionRequestSchema.safeParse({
			rawContent: "А16.07.002 Лечение кариеса 3500",
			__extraneousJunk: true,
		});
		assert.equal(pricelistIngestRes.success, false, "priceListIngestionRequestSchema must reject extra fields");

		const expressImportRes = expressImportBodySchema.safeParse({
			phase: "preview",
			__extraneousJunk: true,
		});
		assert.equal(expressImportRes.success, false, "expressImportBodySchema must reject extra fields");
	});

	// ─── 2. CLINIC PROFILE ROUTES IDEMPOTENCY & BRANCH VALIDATION (DEF-SETT-01, DEF-SETT-02) ─
	it("2. clinicProfileRoutes requires valid UUID Idempotency-Key and returns header (DEF-SETT-01)", async (t) => {
		if (!dbAvailable) return t.skip();

		// 2a. Невалидный UUID в заголовке Idempotency-Key -> 400
		const resInvalidIdem = await app.inject({
			method: "PATCH",
			url: "/api/settings/clinic/profile",
			headers: {
				"x-dente-staff-token": tokenAdmin,
				"idempotency-key": "not-a-valid-uuid",
			},
			payload: {
				clinicName: "Новое Имя Клиники",
			},
		});
		assert.equal(resInvalidIdem.statusCode, 400);
		const errBody = JSON.parse(resInvalidIdem.body);
		assert.equal(errBody.error, "InvalidIdempotencyKey");

		// 2b. Валидный UUIDv7 в Idempotency-Key -> 200 и возврат заголовка Idempotency-Key
		const validIdempotencyKey = fixtureUuid("idem", 101);
		const resValidIdem = await app.inject({
			method: "PATCH",
			url: "/api/settings/clinic/profile",
			headers: {
				"x-dente-staff-token": tokenAdmin,
				"idempotency-key": validIdempotencyKey,
			},
			payload: {
				clinicName: "DENTE Профиль Обновлен",
				branchId: CLINIC_ID,
			},
		});
		assert.equal(resValidIdem.statusCode, 200);
		assert.equal(resValidIdem.headers["idempotency-key"], validIdempotencyKey);
		const bodySuccess = JSON.parse(resValidIdem.body);
		assert.ok(bodySuccess.profile);

		// 2c. Попытка передать неизвестное поле отвергается валидацией Zod .strict()
		const resStrictProfile = await app.inject({
			method: "PATCH",
			url: "/api/settings/clinic/profile",
			headers: {
				"x-dente-staff-token": tokenAdmin,
			},
			payload: {
				clinicName: "Тест",
				__extraneousLeak: 123,
			},
		});
		assert.equal(resStrictProfile.statusCode, 400);
	});

	// ─── 3. VISIT PERIO ROUTES IDEMPOTENCY REPLAY & CLEAN NORMALIZATION (DEF-PERIO-01, DEF-PERIO-02) ─
	it("3. visitPerioRoutes enforces Idempotency-Key, handles replay, and purges restBody leaks (DEF-PERIO-01, DEF-PERIO-02)", async (t) => {
		if (!dbAvailable) return t.skip();

		const perioApp = await createIdempotentTenantTestApp();
		registerVisitPerioRoutes(perioApp);
		try {
			// 3a. Невалидный UUID в Idempotency-Key -> 400
			const resInvalidIdem = await perioApp.inject({
				method: "POST",
				url: `/api/visits/${VISIT_ID}/perio`,
				headers: {
					"x-dente-staff-token": tokenDoctor,
					"idempotency-key": "invalid-perio-key",
				},
				payload: {
					teeth: [{ toothNumber: 11, isPresent: true }],
				},
			});
			assert.equal(resInvalidIdem.statusCode, 400);
			const errJson = JSON.parse(resInvalidIdem.body);
			assert.equal(errJson.error, "InvalidIdempotencyKey");

			// 3b. Валидное первичное сохранение с teethData и psr (проверка нормализации DEF-PERIO-02)
			const perioPayload = {
				teethData: [{ toothNumber: 11, isPresent: true, mobility: 1 }],
				psr: {
					"1": { code: 2, asterisk: false },
				},
				// Постороннее поле не должно со спредом ...restBody завалить строгую схему
				__arbitraryJunkThatUsedToLeak: "garbage",
			};
			const perioIdempotencyKey = fixtureUuid("perioIdem", 201);
			const resFirst = await perioApp.inject({
				method: "POST",
				url: `/api/visits/${VISIT_ID}/perio`,
				headers: {
					"x-dente-staff-token": tokenDoctor,
					"idempotency-key": perioIdempotencyKey,
				},
				payload: perioPayload,
			});

			assert.equal(resFirst.statusCode, 200);
			assert.equal(
				resFirst.headers["idempotency-key"] || resFirst.headers["x-idempotency-key"],
				perioIdempotencyKey,
			);
			const firstJson = JSON.parse(resFirst.body);
			assert.equal(firstJson.success, true);
			assert.equal(firstJson.visitId, VISIT_ID);

			// 3c. Повторный вызов с тем же Idempotency-Key -> idempotency-replayed: true (DEF-PERIO-01)
			const resReplay = await perioApp.inject({
				method: "POST",
				url: `/api/visits/${VISIT_ID}/perio`,
				headers: {
					"x-dente-staff-token": tokenDoctor,
					"idempotency-key": perioIdempotencyKey,
				},
				payload: perioPayload,
			});

			assert.equal(resReplay.statusCode, 200);
			const replayedHeader = resReplay.headers["idempotency-replayed"] || resReplay.headers["x-idempotency-replayed"];
			assert.equal(replayedHeader, "true", "Повторный запрос должен вернуть заголовок idempotency-replayed: true");
			const replayJson = JSON.parse(resReplay.body);
			assert.equal(replayJson.success, true);
			assert.deepEqual(replayJson.visitId, firstJson.visitId);

			// 3d. Повторный вызов с тем же Idempotency-Key и ДРУГИМ payload -> 409 Conflict collision
			const resCollision = await perioApp.inject({
				method: "POST",
				url: `/api/visits/${VISIT_ID}/perio`,
				headers: {
					"x-dente-staff-token": tokenDoctor,
					"idempotency-key": perioIdempotencyKey,
				},
				payload: {
					teethData: [{ toothNumber: 12, isPresent: true }],
				},
			});
			assert.equal(resCollision.statusCode, 409);
		} finally {
			await perioApp.close();
		}
	});

	// ─── 4. STAFF SETTINGS ROUTES IDEMPOTENCY & STRICT VALIDATION ────────────────
	it("4. staffSettingsRoutes requires valid UUID Idempotency-Key and seals mutations", async (t) => {
		if (!dbAvailable) return t.skip();

		// 4a. Невалидный UUID в Idempotency-Key -> 400
		const resInvalidIdem = await app.inject({
			method: "PUT",
			url: `/api/settings/staff/${DOCTOR_ID}`,
			headers: {
				"x-dente-staff-token": tokenAdmin,
				"idempotency-key": "bad-uuid",
			},
			payload: {
				fullName: "Доктор Обновленный",
			},
		});
		assert.equal(resInvalidIdem.statusCode, 400);

		// 4b. Посторонние поля отвергаются схемой .strict() -> 400
		const resStrict = await app.inject({
			method: "PUT",
			url: `/api/settings/staff/${DOCTOR_ID}`,
			headers: {
				"x-dente-staff-token": tokenAdmin,
			},
			payload: {
				fullName: "Доктор Обновленный",
				__extraneousLeak: true,
			},
		});
		assert.equal(resStrict.statusCode, 400);

		// 4c. Валидный вызов с Idempotency-Key -> 200 и возврат заголовка
		const validKey = fixtureUuid("staffIdem", 401);
		const resValid = await app.inject({
			method: "PUT",
			url: `/api/settings/staff/${DOCTOR_ID}`,
			headers: {
				"x-dente-staff-token": tokenAdmin,
				"idempotency-key": validKey,
			},
			payload: {
				fullName: "Врач Хирург Валидный",
			},
		});
		assert.equal(resValid.statusCode, 200);
		assert.equal(resValid.headers["idempotency-key"], validKey);
	});

	// ─── 5. SERVICE CATALOG BASELINE SEEDING IDEMPOTENCY & STRICT VALIDATION ─────
	it("5. canonical seed-standard-catalog requires valid UUID Idempotency-Key and seals body", async (t) => {
		if (!dbAvailable) return t.skip();

		// 5a. Невалидный UUID в Idempotency-Key -> 400
		const resInvalidIdem = await app.inject({
			method: "POST",
			url: "/api/pricelist/seed-standard-catalog",
			headers: {
				"x-dente-staff-token": tokenAdmin,
				"idempotency-key": "not-valid",
			},
			payload: {
				replace: false,
			},
		});
		assert.equal(resInvalidIdem.statusCode, 400);

		// 5b. Посторонние поля в теле отвергаются .strict()
		const resStrict = await app.inject({
			method: "POST",
			url: "/api/pricelist/seed-standard-catalog",
			headers: {
				"x-dente-staff-token": tokenAdmin,
			},
			payload: {
				replace: false,
				__extraneousJunk: 123,
			},
		});
		assert.equal(resStrict.statusCode, 400);

		// 5c. Валидный вызов с Idempotency-Key
		const validKey = fixtureUuid("seedIdem", 501);
		const resValid = await app.inject({
			method: "POST",
			url: "/api/pricelist/seed-standard-catalog",
			headers: {
				"x-dente-staff-token": tokenAdmin,
				"idempotency-key": validKey,
			},
			payload: {
				replace: false,
			},
		});
		assert.equal(resValid.statusCode, 200);
		assert.equal(resValid.headers["idempotency-key"], validKey);
		const json = JSON.parse(resValid.body);
		assert.equal(json.success, true);
	});

	// ─── 6. WORKSPACE PROFILE ROUTES IDEMPOTENCY & STRICT VALIDATION ─────────────
	it("6. workspace profile POST requires valid UUID Idempotency-Key and seals feature flags", async (t) => {
		if (!dbAvailable) return t.skip();

		// 6a. Невалидный UUID в Idempotency-Key -> 400
		const resInvalidIdem = await app.inject({
			method: "POST",
			url: "/api/workspace/profile",
			headers: {
				"x-dente-staff-token": tokenAdmin,
				"idempotency-key": "invalid-uuid",
			},
			payload: {
				hasDentalLab: true,
			},
		});
		assert.equal(resInvalidIdem.statusCode, 400);

		// 6b. Неизвестные флаги отвергаются .strict()
		const resStrict = await app.inject({
			method: "POST",
			url: "/api/workspace/profile",
			headers: {
				"x-dente-staff-token": tokenAdmin,
			},
			payload: {
				hasDentalLab: true,
				__fakeFeatureFlag: true,
			},
		});
		assert.equal(resStrict.statusCode, 400);

		// 6c. Валидный POST с Idempotency-Key
		const validKey = fixtureUuid("wsIdem", 601);
		const resValid = await app.inject({
			method: "POST",
			url: "/api/workspace/profile",
			headers: {
				"x-dente-staff-token": tokenAdmin,
				"idempotency-key": validKey,
			},
			payload: {
				hasDentalLab: true,
			},
		});
		assert.equal(resValid.statusCode, 200);
		assert.equal(resValid.headers["idempotency-key"], validKey);
		const json = JSON.parse(resValid.body);
		assert.equal(json.ok, true);
		assert.equal(json.hasDentalLab, true);
	});

	// ─── 7. PRICELIST INGEST IDEMPOTENCY REPLAY ──────────────────────────────────
	it("7. pricelist ingest enforces Idempotency-Key, handles replay, and seals body", async (t) => {
		if (!dbAvailable) return t.skip();

		const pricelistApp = await createIdempotentTenantTestApp();
		await registerPricelistRoutes(pricelistApp);
		try {
			// 7a. Невалидный UUID в Idempotency-Key -> 400
			const resInvalidIdem = await pricelistApp.inject({
				method: "POST",
				url: "/api/pricelist/ingest",
				headers: {
					"x-dente-staff-token": tokenDoctor,
					"idempotency-key": "invalid-key",
				},
				payload: {
					rawContent: "A16.07.002 Восстановление зуба пломбой 4500",
				},
			});
			assert.equal(resInvalidIdem.statusCode, 400);

			// 7b. Посторонние поля отвергаются .strict()
			const resStrict = await pricelistApp.inject({
				method: "POST",
				url: "/api/pricelist/ingest",
				headers: {
					"x-dente-staff-token": tokenDoctor,
					"idempotency-key": fixtureUuid("ingestIdem", 700),
				},
				payload: {
					rawContent: "A16.07.002 Восстановление зуба пломбой 4500",
					__extraneousLeak: 123,
				},
			});
			assert.equal(resStrict.statusCode, 400);

			// 7c. Первичное выполнение с валидным ключом
			const ingestKey = fixtureUuid("ingestIdem", 701);
			const resFirst = await pricelistApp.inject({
				method: "POST",
				url: "/api/pricelist/ingest",
				headers: {
					"x-dente-staff-token": tokenDoctor,
					"idempotency-key": ingestKey,
				},
				payload: {
					rawContent: "A16.07.002 Восстановление зуба пломбой 4500",
				},
			});
			assert.equal(resFirst.statusCode, 200);
			assert.equal(
				resFirst.headers["idempotency-key"] || resFirst.headers["x-idempotency-key"],
				ingestKey,
			);
			const firstJson = JSON.parse(resFirst.body);
			assert.equal(firstJson.success, true);

			// 7d. Повторный вызов с тем же Idempotency-Key возвращает replay без дублирования
			const resReplay = await pricelistApp.inject({
				method: "POST",
				url: "/api/pricelist/ingest",
				headers: {
					"x-dente-staff-token": tokenDoctor,
					"idempotency-key": ingestKey,
				},
				payload: {
					rawContent: "A16.07.002 Восстановление зуба пломбой 4500",
				},
			});
			assert.equal(resReplay.statusCode, 200);
			const replayedHeader =
				resReplay.headers["idempotency-replayed"] || resReplay.headers["x-idempotency-replayed"];
			assert.equal(replayedHeader, "true");
		} finally {
			await pricelistApp.close();
		}
	});

	// ─── 8. MIGRATION EXPRESS IMPORT IDEMPOTENCY & COMMIT GUARD ─────────────────
	it("8. migration express import enforces Idempotency-Key on commit and seals body", async (t) => {
		if (!dbAvailable) return t.skip();

		// 8a. Preview phase без ключа допустима
		const resPreview = await app.inject({
			method: "POST",
			url: "/api/migration/import",
			headers: {
				"x-dente-staff-token": tokenAdmin,
			},
			payload: {
				phase: "preview",
				rawText: "ФИО,Телефон\nИванов Иван, +79991112233",
			},
		});
		assert.equal(resPreview.statusCode, 200);
		const prevJson = JSON.parse(resPreview.body);
		assert.equal(prevJson.phase, "preview");

		// 8b. Commit phase без Idempotency-Key отвергается -> 400
		const resCommitNoKey = await app.inject({
			method: "POST",
			url: "/api/migration/import",
			headers: {
				"x-dente-staff-token": tokenAdmin,
			},
			payload: {
				phase: "commit",
				confirm: true,
				rawText: "ФИО,Телефон\nИванов Иван, +79991112233",
			},
		});
		assert.equal(resCommitNoKey.statusCode, 400);

		// 8c. Неизвестные поля в теле отвергаются .strict()
		const resStrict = await app.inject({
			method: "POST",
			url: "/api/migration/import",
			headers: {
				"x-dente-staff-token": tokenAdmin,
			},
			payload: {
				phase: "preview",
				rawText: "ФИО,Телефон\nИванов Иван, +79991112233",
				__extraneousLeak: 1,
			},
		});
		assert.equal(resStrict.statusCode, 400);

		// 8d. Commit phase с валидным Idempotency-Key -> 200
		const validKey = fixtureUuid("migrIdem", 801);
		const resCommit = await app.inject({
			method: "POST",
			url: "/api/migration/import",
			headers: {
				"x-dente-staff-token": tokenAdmin,
				"idempotency-key": validKey,
			},
			payload: {
				phase: "commit",
				confirm: true,
				rawText: "ФИО,Телефон\nПетров Петр, +79992223344",
			},
		});
		assert.equal(resCommit.statusCode, 200);
		assert.equal(resCommit.headers["idempotency-key"], validKey);
		const commitJson = JSON.parse(resCommit.body);
		assert.equal(commitJson.phase, "commit");
		assert.equal(commitJson.importedRows, 1);

		// 8e. RFC 4180 CSV с кавычками и пропуском дублей при фиксации
		const rfcKey = fixtureUuid("migrIdem", 802);
		const resRfcCommit = await app.inject({
			method: "POST",
			url: "/api/migration/import",
			headers: {
				"x-dente-staff-token": tokenAdmin,
				"idempotency-key": rfcKey,
			},
			payload: {
				phase: "commit",
				confirm: true,
				rawText:
					'ФИО,Телефон\n"Сидоров, Алексей",+79993334455\n"Сидоров, Алексей",+79993334455\nПетров Петр,+79992223344',
			},
		});
		assert.equal(resRfcCommit.statusCode, 200);
		const rfcJson = JSON.parse(resRfcCommit.body);
		assert.equal(rfcJson.importedRows, 1);
		assert.equal(rfcJson.skippedDuplicatesCount, 2);
	});
});
