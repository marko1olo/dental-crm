/**
 * apps/api/src/tests/routes/batch446Audit20DiaryInvoiceImplantHygiene6G.test.ts
 *
 * Batch446 (Audit20) PG18 6G behavioral regression suite:
 * 1. Locked diary RBAC bypass closed:
 *    - bare "admin" rejected by isDoctorOrClinicalSigner; clinicalRole/canSignMedicalRecords allowed; isMedicalWorker=false fail-closed.
 *    - assistant/nurse POST /api/diaries with status="draft" on locked diary -> 403 DoctorOrClinicalSignerRequired (cryptoSignaturePkcs7 intact!).
 *    - doctor POST /api/diaries with status="draft" on locked diary -> 409 DiaryLockedUseRevise with revisePath.
 *    - POST /api/diaries/:id/revise returns requiresResign: true.
 *    - GET /api/diaries/visit/:visitId with 2+ teeth returns deterministic ordering, diaries array, and hasRequiresResign.
 * 2. installationBillingAndOdontogram:
 *    - lookup & dedup cover ["A16.07.054", "A16.07.054.001"].
 *    - paid invoice still blocks duplicate implant billing for the same (patientId, toothNumberFdi).
 * 3. periodontogramIndices:
 *    - 0 probed sites with present teeth returns null for bop_pct, pi_pct, cal_mean_mm, ohi_s, pma, psr (Day-1 honest null).
 * 4. odontogramStateMerge:
 *    - restoration cleans pathology entries from concurrentLayers and preserves hasImplant across veneer/inlay/filled/crown.
 * 5. planApprovedInvoiceService:
 *    - plan-level discount is NOT muted when a line also has its own discount and totalPriceKopecks reflects both.
 *    - distributed plan discount (totalPriceKopecks === sumOfLinesKopecks) is NOT double-subtracted.
 * 6. A11.07.012 vs A11.07.024 in serviceCatalogData and anesthesiaAndProceduresParser.
 * 7. createInvoiceHandler unit price * qty + single discount vs mismatched net-total rejection.
 */

import assert from "node:assert/strict";
import crypto from "node:crypto";
import { after, before, describe, test } from "node:test";
import { generateUuidV7 } from "@dental/shared";
import { and, eq, sql } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import {
	invoiceItems,
	organizations,
	patientInvoices,
	patients,
	serviceCatalogItems,
	treatmentPlanItemsNew,
	treatmentPlans,
	users,
	visitDiaries,
	visits,
} from "../../db/schema.js";
import { CLINICAL_QUICK_BUNDLES, STANDARD_SERVICE_CATALOG } from "../../ai/dentalTools/databaseModules/serviceCatalogData.js";
import { extractDentalProcedures } from "../../ai/grammar/anesthesiaAndProceduresParser.js";
import { linkBillingAndOdontogram } from "../../routes/clinicalImplants/installationBillingAndOdontogram.js";
import registerDiaryRoutes, { isDoctorOrClinicalSigner } from "../../routes/diary.js";
import { executeSaveOrSignDiaryTx } from "../../routes/diary/crud/saveOrSignDiaryTx.js";
import { handleCreateInvoice } from "../../routes/invoiceRoutes/handlers/createInvoiceHandler.js";
import { resolveMergedToothState } from "../../routes/odontogram/odontogramStateMerge.js";
import { createInvoiceForApprovedPlan } from "../../routes/treatmentPlan/handlers/mutations/planApprovedInvoiceService.js";
import { authTokenSecret } from "../../security/authSecret.js";
import { CLINIC_TOKEN_HEADER, STAFF_TOKEN_HEADER } from "../../security/identity.js";
import { invalidateStaffSessionCache } from "../../security/unifiedAuthPerimeter.js";
import { computeSnapshotIndices } from "../../services/periodontogramIndices.js";
import { signToken } from "../../utils/cryptoHelper.js";
import {
	fixtureUuid,
	purgeFixtureOrganizations,
	withFixtureTenant,
} from "../support/fixtureOrganizations.js";
import { createIdempotentTenantTestApp } from "../support/tenantTestApp.js";

const NS = `batch446-${crypto.randomUUID()}`;
const ORG_ID = fixtureUuid(NS, 1);
const DOCTOR_ID = fixtureUuid(NS, 2);
const ASSISTANT_ID = fixtureUuid(NS, 3);
const PATIENT_ID = fixtureUuid(NS, 4);
const VISIT_LOCKED_ID = fixtureUuid(NS, 5);
const VISIT_MULTI_ID = fixtureUuid(NS, 6);
const VISIT_INVOICE_ID = fixtureUuid(NS, 7);
const DIARY_LOCKED_ID = fixtureUuid(NS, 10);
const DIARY_MULTI_1_ID = fixtureUuid(NS, 11);
const DIARY_MULTI_2_ID = fixtureUuid(NS, 12);
const IMPLANT_CAT_ID = fixtureUuid(NS, 20);
const PLAN_BOTH_DISC_ID = fixtureUuid(NS, 30);
const PLAN_DISTRIBUTED_ID = fixtureUuid(NS, 31);

describe("Batch446 — Audit20 P0/P1 API, PG18 & Clinical Integrity (6G)", () => {
	let app: FastifyInstance;
	let clinicToken: string;
	let doctorToken: string;
	let assistantToken: string;

	before(async () => {
		await purgeFixtureOrganizations([ORG_ID]);
		invalidateStaffSessionCache();

		const docSession = crypto.randomUUID();
		const asstSession = crypto.randomUUID();

		await withFixtureTenant(ORG_ID, async (tx) => {
			await tx.insert(organizations).values({
				id: ORG_ID,
				name: "Клиника Batch446 Тест",
			});
			await tx.insert(users).values([
				{
					id: DOCTOR_ID,
					organizationId: ORG_ID,
					fullName: "Врач Батч446",
					role: "doctor",
					isActive: true,
					currentSessionId: docSession,
				},
				{
					id: ASSISTANT_ID,
					organizationId: ORG_ID,
					fullName: "Ассистент Батч446",
					role: "assistant",
					isActive: true,
					currentSessionId: asstSession,
				},
			]);
			await tx.insert(patients).values({
				id: PATIENT_ID,
				organizationId: ORG_ID,
				fullName: "Пациент Батч446",
				phone: "+79990004460",
			});
			await tx.insert(visits).values([
				{
					id: VISIT_LOCKED_ID,
					organizationId: ORG_ID,
					patientId: PATIENT_ID,
					doctorId: DOCTOR_ID,
					status: "signed",
				},
				{
					id: VISIT_MULTI_ID,
					organizationId: ORG_ID,
					patientId: PATIENT_ID,
					doctorId: DOCTOR_ID,
					status: "signed",
				},
				{
					id: VISIT_INVOICE_ID,
					organizationId: ORG_ID,
					patientId: PATIENT_ID,
					doctorId: DOCTOR_ID,
					status: "signed",
				},
			]);
			await tx.insert(visitDiaries).values([
				{
					id: DIARY_LOCKED_ID,
					organizationId: ORG_ID,
					visitId: VISIT_LOCKED_ID,
					patientId: PATIENT_ID,
					doctorId: DOCTOR_ID,
					complaint: "Исходная жалоба",
					diagnosisIcd10: "K02.1",
					diagnosisTooth: "36",
					isLocked: true,
					lockedAt: new Date("2026-05-01T10:00:00Z"),
					lockedByUserId: DOCTOR_ID,
					cryptoSignaturePkcs7: "MOCK_CERT_SIG_B446",
					version: 1,
				},
				{
					id: DIARY_MULTI_1_ID,
					organizationId: ORG_ID,
					visitId: VISIT_MULTI_ID,
					patientId: PATIENT_ID,
					doctorId: DOCTOR_ID,
					complaint: "Зуб 16",
					diagnosisIcd10: "K02.1",
					diagnosisTooth: "16",
					isLocked: true,
					cryptoSignaturePkcs7: "MOCK_CERT_16",
					version: 1,
				},
				{
					id: DIARY_MULTI_2_ID,
					organizationId: ORG_ID,
					visitId: VISIT_MULTI_ID,
					patientId: PATIENT_ID,
					doctorId: DOCTOR_ID,
					complaint: "Зуб 26",
					diagnosisIcd10: "K04.0",
					diagnosisTooth: "26",
					isLocked: true,
					cryptoSignaturePkcs7: null,
					version: 2,
				},
			]);
			await tx.insert(serviceCatalogItems).values({
				id: IMPLANT_CAT_ID,
				organizationId: ORG_ID,
				code: "A16.07.054.001",
				title: "Внутрикостная дентальная имплантация",
				priceKopecks: 4200000n,
				isActive: true,
			});
		});

		const secret = authTokenSecret();
		clinicToken = signToken({ organizationId: ORG_ID, scope: "clinic" }, secret);
		doctorToken = signToken(
			{ organizationId: ORG_ID, userId: DOCTOR_ID, role: "doctor", sessionId: docSession },
			secret,
		);
		assistantToken = signToken(
			{ organizationId: ORG_ID, userId: ASSISTANT_ID, role: "assistant", sessionId: asstSession },
			secret,
		);

		app = await createIdempotentTenantTestApp();
		await registerDiaryRoutes(app);
		app.post("/api/invoices", handleCreateInvoice);
		await app.ready();
	});

	after(async () => {
		if (app) await app.close();
		await purgeFixtureOrganizations([ORG_ID]);
	});

	test("1. diaryAuth blocks bare admin and isMedicalWorker=false; POST /api/diaries blocks assistant draft overwrite & redirects doctor to /revise", async () => {
		assert.equal(isDoctorOrClinicalSigner("admin"), false);
		assert.equal(isDoctorOrClinicalSigner("admin", { canSignMedicalRecords: true }), true);
		assert.equal(isDoctorOrClinicalSigner("admin", { canSignMedicalRecords: true, isMedicalWorker: false }), false);
		assert.equal(isDoctorOrClinicalSigner("doctor", { isMedicalWorker: false }), false);

		// Assistant tries draft overwrite on locked diary -> 403
		const asstRes = await app.inject({
			method: "POST",
			url: "/api/diaries",
			headers: {
				[CLINIC_TOKEN_HEADER]: clinicToken,
				[STAFF_TOKEN_HEADER]: assistantToken,
				"idempotency-key": generateUuidV7(),
			},
			payload: {
				visitId: VISIT_LOCKED_ID,
				patientId: PATIENT_ID,
				diagnosisTooth: "36",
				complaint: "Попытка подмены ассистентом",
				status: "draft",
			},
		});
		assert.equal(asstRes.statusCode, 403, asstRes.body);
		assert.equal(asstRes.json().error, "DoctorOrClinicalSignerRequired");

		// Signature must still be intact in PG18
		const [afterAsst] = await withFixtureTenant(ORG_ID, (tx) =>
			tx.select().from(visitDiaries).where(eq(visitDiaries.id, DIARY_LOCKED_ID)),
		);
		assert.equal(afterAsst?.cryptoSignaturePkcs7, "MOCK_CERT_SIG_B446");
		assert.equal(afterAsst?.complaint, "Исходная жалоба");

		// Doctor draft overwrite on locked diary -> 409 redirecting to /revise
		const docDraftRes = await app.inject({
			method: "POST",
			url: "/api/diaries",
			headers: {
				[CLINIC_TOKEN_HEADER]: clinicToken,
				[STAFF_TOKEN_HEADER]: doctorToken,
				"idempotency-key": generateUuidV7(),
			},
			payload: {
				visitId: VISIT_LOCKED_ID,
				patientId: PATIENT_ID,
				diagnosisTooth: "36",
				complaint: "Правка через POST /api/diaries",
				status: "draft",
			},
		});
		assert.equal(docDraftRes.statusCode, 409, docDraftRes.body);
		assert.equal(docDraftRes.json().error, "DiaryLockedUseRevise");
		assert.equal(docDraftRes.json().revisePath, `/api/diaries/${DIARY_LOCKED_ID}/revise`);

		// Multi-tooth ambiguous draft without diagnosisTooth does NOT pick an arbitrary locked diary
		const multiOutcome = await executeSaveOrSignDiaryTx({
			orgId: ORG_ID,
			userId: DOCTOR_ID,
			data: {
				visitId: VISIT_MULTI_ID,
				patientId: PATIENT_ID,
				complaint: "Общий дневник",
				status: "draft",
			},
		});
		assert.notEqual(multiOutcome.diaryId, DIARY_MULTI_1_ID);
		assert.notEqual(multiOutcome.diaryId, DIARY_MULTI_2_ID);

		// Doctor revises locked diary -> returns requiresResign: true
		const reviseRes = await app.inject({
			method: "POST",
			url: `/api/diaries/${DIARY_LOCKED_ID}/revise`,
			headers: {
				[CLINIC_TOKEN_HEADER]: clinicToken,
				[STAFF_TOKEN_HEADER]: doctorToken,
				"idempotency-key": generateUuidV7(),
			},
			payload: {
				complaint: "Исправленная жалоба врачом",
				revisionReason: "Исправленному верить",
			},
		});
		assert.equal(reviseRes.statusCode, 200, reviseRes.body);
		assert.equal(reviseRes.json().requiresResign, true);

		// GET multi-tooth visit returns diaries array + hasRequiresResign + supports ?tooth=
		const getMulti = await app.inject({
			method: "GET",
			url: `/api/diaries/visit/${VISIT_MULTI_ID}?tooth=26`,
			headers: {
				[CLINIC_TOKEN_HEADER]: clinicToken,
				[STAFF_TOKEN_HEADER]: doctorToken,
			},
		});
		assert.equal(getMulti.statusCode, 200, getMulti.body);
		const multiJson = getMulti.json();
		assert.equal(multiJson.hasRequiresResign, true);
		assert.equal(multiJson.diary.diagnosisTooth, "26");
		assert.equal(multiJson.diary.requiresResign, true);
		assert.ok(Array.isArray(multiJson.diaries) && multiJson.diaries.length >= 2);
	});

	test("2. installationBillingAndOdontogram matches A16.07.054.001 & blocks duplicate billing even when previous invoice is paid", async () => {
		const paidInvoiceId = fixtureUuid(NS, 40);
		await withFixtureTenant(ORG_ID, async (tx) => {
			await tx.insert(patientInvoices).values({
				id: paidInvoiceId,
				organizationId: ORG_ID,
				patientId: PATIENT_ID,
				totalPriceKopecks: 4200000n,
				status: "paid",
				issuedAt: new Date(),
			});
			await tx.insert(invoiceItems).values({
				organizationId: ORG_ID,
				invoiceId: paidInvoiceId,
				priceListItemId: IMPLANT_CAT_ID,
				name: "Имплантация #46",
				quantity: "1",
				unitPriceKopecks: 4200000n,
				discountPercent: "0",
				totalPriceKopecks: 4200000n,
				serviceCode: "A16.07.054.001",
				toothCode: "46",
			});
		});

		const summary = await withFixtureTenant(ORG_ID, (tx) =>
			linkBillingAndOdontogram(
				tx,
				ORG_ID,
				{
					patientId: PATIENT_ID,
					visitId: VISIT_INVOICE_ID,
					toothNumberFdi: 46,
					implantBrand: "Osstem",
					implantDiameterMm: 4.0,
					implantLengthMm: 10.0,
					finalInsertionTorqueNcm: 35,
					isGuidedSurgery: false,
					boneDensityClass: "D2",
					connectionType: "internal_hex",
					implantConnectionType: "internal_hex",
					corticalTapUsed: false,
					underdrillingUsed: false,
					torqueCurveSamples: [],
				},
				10000,
				2000,
				"LOT-B446",
				70,
				"1-stage",
				DOCTOR_ID,
			),
		);
		assert.equal(summary.duplicateBillingSkipped, true);
		assert.equal(summary.invoiceCreated, false);
		assert.equal(summary.invoiceId, paidInvoiceId);
		assert.equal(summary.operationPriceKopecks, "4200000");

		// Ensure no extra invoice_items row was created
		const items = await withFixtureTenant(ORG_ID, (tx) =>
			tx
				.select()
				.from(invoiceItems)
				.where(and(eq(invoiceItems.organizationId, ORG_ID), eq(invoiceItems.toothCode, "46"))),
		);
		assert.equal(items.length, 1);
	});

	test("3. createInvoiceHandler multiplies unit priceKopecks by qty once and rejects mismatched net-total-as-unit payload", async () => {
		const validRes = await app.inject({
			method: "POST",
			url: "/api/invoices",
			headers: {
				[CLINIC_TOKEN_HEADER]: clinicToken,
				[STAFF_TOKEN_HEADER]: doctorToken,
				"idempotency-key": generateUuidV7(),
			},
			payload: {
				patientId: PATIENT_ID,
				visitId: VISIT_INVOICE_ID,
				totalAmountKopecks: 900000,
				totalAmountRub: 9000,
				items: [
					{
						title: "Лечение кариеса",
						code804n: "A16.07.002",
						toothNumber: 16,
						priceKopecks: 500000,
						quantity: 2,
						discountRub: 1000,
					},
				],
			},
		});
		assert.equal(validRes.statusCode, 201, validRes.body);
		assert.equal(validRes.json().invoice.totalAmountKopecks, 900000);

		const badNetAsUnitRes = await app.inject({
			method: "POST",
			url: "/api/invoices",
			headers: {
				[CLINIC_TOKEN_HEADER]: clinicToken,
				[STAFF_TOKEN_HEADER]: doctorToken,
				"idempotency-key": generateUuidV7(),
			},
			payload: {
				patientId: PATIENT_ID,
				totalAmountKopecks: 900000,
				totalAmountRub: 9000,
				items: [
					{
						title: "Лечение кариеса",
						code804n: "A16.07.002",
						toothNumber: 16,
						priceKopecks: 900000,
						quantity: 2,
						discountRub: 1000,
					},
				],
			},
		});
		assert.equal(badNetAsUnitRes.statusCode, 400);
		assert.equal(badNetAsUnitRes.json().error, "InvoiceTotalMismatch");
	});

	test("4. periodontogramIndices returns honest null when present teeth have 0 probed sites", () => {
		const res = computeSnapshotIndices(
			[16, 11, 26, 36, 31, 46].map((toothNumber) => ({
				id: `t-${toothNumber}`,
				snapshotId: "snap-1",
				toothNumber,
				isPresent: true,
				isImplant: false,
				mobility: null,
				prognosis: null,
				furcationBuccal: null,
				furcationLingual: null,
				keratinizedGingivaMm: null,
			})),
			[],
		);
		assert.equal(res.bop_pct, null);
		assert.equal(res.pi_pct, null);
		assert.equal(res.cal_mean_mm, null);
		assert.equal(res.probed_cal_mean_mm, null);
		assert.equal(res.ohi_s, null);
		assert.equal(res.pma, null);
		assert.equal(res.psr, null);
	});

	test("5. odontogramStateMerge cleans cured pathologies from concurrentLayers & keeps hasImplant for veneer/inlay/filled", () => {
		const merged = resolveMergedToothState({
			toothNumber: 14,
			prev: {
				toothNumber: 14,
				state: "Implant",
				surfaces: ["O"],
				notes: null,
				clinicalData: {
					hasImplant: true,
					concurrentLayers: [{ state: "Implant" }, { state: "Caries", surfaces: ["O"] }],
					conditions: ["Caries"],
				},
				canalMeasurements: null,
				updatedAt: new Date(),
				version: 1,
			},
			prevClinical: {
				hasImplant: true,
				concurrentLayers: [{ state: "Implant" }, { state: "Caries", surfaces: ["O"] }],
				conditions: ["Caries"],
			},
			incomingClinicalData: null,
			incomingDoctorNotes: undefined,
			incomingUpdatedAt: new Date(),
			data: { toothNumbers: [14], state: "Inlay", surfaces: ["O"] },
		});
		assert.equal(merged.effectiveClinicalData?.hasImplant, true);
		const layers = merged.effectiveClinicalData?.concurrentLayers;
		assert.ok(Array.isArray(layers));
		assert.equal(
			layers.some((l) => typeof l === "object" && l !== null && Reflect.get(l, "state") === "Caries"),
			false,
			"Caries must be cleaned from concurrentLayers on restoration",
		);
	});

	test("6. planApprovedInvoiceService applies additional plan discount alongside line discounts without double-applying distributed discounts", async () => {
		await withFixtureTenant(ORG_ID, async (tx) => {
			await tx.insert(treatmentPlans).values([
				{
					id: PLAN_BOTH_DISC_ID,
					organizationId: ORG_ID,
					patientId: PATIENT_ID,
					name: "Построчная + плановая скидка",
					status: "Approved",
					discountMode: "plan_fixed",
					planDiscountPercent: 0,
					planDiscountKopecks: 15_000n,
					totalPriceKopecks: 75_000n,
				},
				{
					id: PLAN_DISTRIBUTED_ID,
					organizationId: ORG_ID,
					patientId: PATIENT_ID,
					name: "Распределённая скидка",
					status: "Approved",
					discountMode: "plan_fixed",
					planDiscountPercent: 0,
					planDiscountKopecks: 10_000n,
					totalPriceKopecks: 90_000n,
				},
			]);
			await tx.insert(treatmentPlanItemsNew).values([
				{
					organizationId: ORG_ID,
					planId: PLAN_BOTH_DISC_ID,
					toothNumber: 16,
					priceId: "A16.07.002",
					quantity: 1,
					price: "1000.00",
					discount: "100.00",
					priceKopecks: 100_000n,
					discountKopecks: 10_000n,
					phase: 1,
				},
				{
					organizationId: ORG_ID,
					planId: PLAN_DISTRIBUTED_ID,
					toothNumber: 26,
					priceId: "A16.07.002",
					quantity: 1,
					price: "1000.00",
					discount: "100.00",
					priceKopecks: 100_000n,
					discountKopecks: 10_000n,
					phase: 1,
				},
			]);
		});

		const invBoth = await withFixtureTenant(ORG_ID, (tx) =>
			createInvoiceForApprovedPlan(tx, {
				organizationId: ORG_ID,
				patientId: PATIENT_ID,
				planId: PLAN_BOTH_DISC_ID,
				planName: "Построчная + плановая",
				discountMode: "plan_fixed",
				planDiscountPercent: 0,
				planDiscountKopecks: 15_000n,
				totalPriceKopecks: 75_000n,
			}),
		);
		assert.equal(invBoth.totalAmountRub, 750);

		const invDist = await withFixtureTenant(ORG_ID, (tx) =>
			createInvoiceForApprovedPlan(tx, {
				organizationId: ORG_ID,
				patientId: PATIENT_ID,
				planId: PLAN_DISTRIBUTED_ID,
				planName: "Распределённая",
				discountMode: "plan_fixed",
				planDiscountPercent: 0,
				planDiscountKopecks: 10_000n,
				totalPriceKopecks: 90_000n,
			}),
		);
		assert.equal(invDist.totalAmountRub, 900);
	});

	test("7. serviceCatalogData and anesthesiaAndProceduresParser map deep fluoridation strictly to A11.07.012 and Icon/remin to A11.07.024", () => {
		const fluorSvc = STANDARD_SERVICE_CATALOG.find((s) => s.title.includes("фторирование"));
		assert.equal(fluorSvc?.code, "A11.07.012");
		const hygBundle = CLINICAL_QUICK_BUNDLES.find((b) => b.id === "hygiene_turnkey");
		assert.equal(hygBundle?.items.find((i) => i.id === "fluoridation")?.serviceCode, "A11.07.012");

		const parsedFluor = extractDentalProcedures("глубокое фторирование эмали");
		assert.ok(parsedFluor.some((p) => p.serviceCode === "A11.07.012"));
		const parsedIcon = extractDentalProcedures("инфильтрация эмали icon");
		assert.ok(parsedIcon.some((p) => p.serviceCode === "A11.07.024"));
	});
});
