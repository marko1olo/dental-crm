/**
 * batch570Audit46VisitsPlansPortal6G.test.ts
 *
 * Real PostgreSQL 18 + FORCE RLS 6G behavioral regression suite for Batch570 (Audit46-RO Critical):
 * 1. `buildEffectiveDraft` never fabricates clinical norm, absence of allergies, Z01.2, or sanitation on empty draft;
 *    preserves explicit doctor input without inventing missing fields.
 * 2. `calculateEffectivePlanDiscount` does NOT let PG18 default `planDiscountKopecks: 0n` mute `planDiscountPercent`
 *    (0%, 15%, 100%, and 3-item Hamilton-Hare rounding via `allocateGlobalDiscountCents`).
 * 3. `updateTreatmentPlanHandler` resetting `10% -> 0%` clears `planDiscountKopecks` to `0n` instead of resurrecting old fixed discount.
 * 4. `upsertPatientTreatmentPlanHandler` clearing `patientSignature` on an `Approved` plan rolls it back cleanly to `Active`
 *    and voids unpaid invoices; blocks rollback when paid invoice or completed/visit-linked item exists (409).
 * 5. `treatmentPlanStatusMachine`: blocks `Completed -> Draft/Approved`, `Rejected -> Approved`, enforces conditional status check,
 *    and handles concurrent approve/rollback cleanly (`FOR UPDATE` + `pg_advisory_xact_lock`).
 * 6. `planApprovedInvoiceService`: canonical `formatCanonicalInvoiceNumber(invoiceId, issuedYear)` matches between first call
 *    and idempotent replay; 3-item `100.00` plan with `10.00` discount distributes exact `333+333+334` kopecks (0 drift);
 *    empty `planItems` with `discountMode: "none"` does NOT inflate gross total.
 * 7. `portalDocumentsRoutes`: `POST /treatment-plans/:planId/approve` rejects `Draft` (`409`), blocks cross-patient (`404`),
 *    approves `Active` via shared TX (sets `approvedAt`, moves `treatment_items -> approved`, declines sibling tier, creates invoice),
 *    and `POST /consents/:consentId/sign` writes HTML snapshot strictly AFTER COMMIT (mocking ENOSPC still commits DB and returns `pending_retry`).
 * 8. `portalProfileMedicalRecords` & `portalProfileQueries`: hides `Draft`/`Rejected` plans, `draft`/`voided` invoices,
 *    unsigned `visitDiaries`, non-`available` `imagingStudies`; keeps `balanceKopecks = 0n` as `0` (no legacy `fg.balance` resurrection);
 *    computes `allowBooking` from explicit direct-edge `isLegalRepresentative` (not hardcoded `true`).
 */

import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { after, before, describe, test } from "node:test";
import { generateUuidV7 } from "@dental/shared";
import { eq } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import {
	clinics,
	familyGroups,
	generatedDocuments,
	imagingStudies,
	invoiceItems,
	organizations,
	patientInvoices,
	patientRelationships,
	patients,
	payments,
	treatmentItems,
	treatmentPlanItemsNew,
	treatmentPlans,
	users,
	visitDiaries,
	visits,
} from "../../db/schema.js";
import { issuePepSmsOtpInTx } from "../../routes/documents/pepOtpCore.js";
import { registerPortalDocumentsRoutes } from "../../routes/portal/portalDocumentsRoutes.js";
import { PORTAL_TOKEN_KIND } from "../../routes/portal/types.js";
import { fetchPatientMedicalRecords } from "../../routes/portal/profile/portalProfileMedicalRecords.js";
import { fetchPatientFamilyData } from "../../routes/portal/profile/portalProfileQueries.js";
import { createInvoiceForApprovedPlan } from "../../routes/treatmentPlan/handlers/mutations/planApprovedInvoiceService.js";
import { assertPlanStatusTransitionAllowed } from "../../routes/treatmentPlan/handlers/mutations/treatmentPlanStatusMachine.js";
import { calculateEffectivePlanDiscount } from "../../routes/treatmentPlan/handlers/treatmentPlanTotalsCalculator.js";
import { treatmentPlanRoutes } from "../../routes/treatmentPlanRoutes.js";
import { buildEffectiveDraft } from "../../routes/visits/buildEffectiveDraft.js";
import { resetAuthSecretCacheForTests } from "../../security/authSecret.js";
import {
	CLINIC_TOKEN_HEADER,
	invalidateStaffSessionCache,
	STAFF_TOKEN_HEADER,
} from "../../security/identity.js";
import { signToken } from "../../utils/cryptoHelper.js";
import {
	fixtureUuid,
	purgeFixtureOrganizations,
	withFixtureTenant,
} from "../support/fixtureOrganizations.js";
import { createIdempotentTenantTestApp } from "../support/tenantTestApp.js";

const NS = `batch570Audit46_${Date.now()}`;
const ORG_A = fixtureUuid(NS, 1);
const ORG_B = fixtureUuid(NS, 2);
const CLINIC_A = fixtureUuid(NS, 3);
const DOC_A = fixtureUuid(NS, 4);
const DOC_B = fixtureUuid(NS, 5);
const PAT_A = fixtureUuid(NS, 10);
const PAT_OTHER = fixtureUuid(NS, 11);
const PAT_REL_NO_REP = fixtureUuid(NS, 12);
const PAT_REL_REP = fixtureUuid(NS, 13);
const FAM_ZERO_ID = fixtureUuid(NS, 14);

const PLAN_PCT = fixtureUuid(NS, 20);
const PLAN_RESET = fixtureUuid(NS, 21);
const PLAN_COMPLETED = fixtureUuid(NS, 22);
const PLAN_REJECTED = fixtureUuid(NS, 23);
const PLAN_APPROVED_PAID = fixtureUuid(NS, 24);
const PLAN_APPROVED_VISITED = fixtureUuid(NS, 25);
const PLAN_APPROVED_UNPAID = fixtureUuid(NS, 26);
const PLAN_PORTAL_DRAFT = fixtureUuid(NS, 27);
const PLAN_PORTAL_ACTIVE = fixtureUuid(NS, 28);
const PLAN_PORTAL_SIBLING = fixtureUuid(NS, 29);
const PLAN_GROUP_PORTAL = fixtureUuid(NS, 30);
const PLAN_THREE_ITEMS = fixtureUuid(NS, 31);
const PLAN_EMPTY_NONE = fixtureUuid(NS, 32);
const PLAN_UPSERT_REV = fixtureUuid(NS, 33);
const PLAN_REPLAY = fixtureUuid(NS, 34);
const PLAN_RACE = fixtureUuid(NS, 35);
const PLAN_PORTAL_RECORD_DRAFT = fixtureUuid(NS, 36);
const PLAN_PORTAL_RECORD_REJECTED = fixtureUuid(NS, 37);
const PLAN_PORTAL_RECORD_ACTIVE = fixtureUuid(NS, 38);
const PLAN_PORTAL_RACE = fixtureUuid(NS, 39);
const PLAN_SPLIT_33 = fixtureUuid(NS, 44);
const PLAN_SPLIT_100 = fixtureUuid(NS, 45);

const VISIT_SIGNED = fixtureUuid(NS, 40);
const VISIT_DRAFT = fixtureUuid(NS, 41);
const DIARY_SIGNED = fixtureUuid(NS, 42);
const DIARY_DRAFT = fixtureUuid(NS, 43);
const INV_PAID = fixtureUuid(NS, 50);
const INV_UNPAID = fixtureUuid(NS, 51);
const INV_DRAFT_REC = fixtureUuid(NS, 52);
const INV_VOIDED_REC = fixtureUuid(NS, 53);
const INV_OPEN_REC = fixtureUuid(NS, 54);
const INV_UPSERT_UNPAID = fixtureUuid(NS, 55);
const ITEM_COMPLETED = fixtureUuid(NS, 60);
const ITEM_PORTAL_ACTIVE = fixtureUuid(NS, 61);
const ITEM_PORTAL_SIBLING = fixtureUuid(NS, 62);
const STUDY_AVAIL = fixtureUuid(NS, 70);
const STUDY_REVIEW = fixtureUuid(NS, 71);
const STUDY_FAILED = fixtureUuid(NS, 72);
const TEST_SECRET = "batch570-audit46-secret-minimum-32-chars-ok!";
const PAT_PHONE = "+7 913 570-00-01";

describe("Batch570 — Audit46 Critical: buildEffectiveDraft, % Discounts, Plan Status Machine, Portal Leaks & Balance 0n (6G PG18)", () => {
	let app: FastifyInstance;
	let portalApp: FastifyInstance;
	let clinicTokenA = "";
	let docTokenA = "";
	let docTokenB = "";
	let portalTokenA = "";
	let portalTokenOther = "";
	const originalEnv = { ...process.env };

	before(async () => {
		process.env.NODE_ENV = "test";
		process.env.AUTH_TOKEN_SECRET = TEST_SECRET;
		process.env.DENTE_AUTH_TOKEN_SECRET = TEST_SECRET;
		process.env.DENTE_DEV_ALLOW_HEADER_ORG = "0";
		resetAuthSecretCacheForTests();
		invalidateStaffSessionCache();

		const docSessionA = generateUuidV7();
		const docSessionB = generateUuidV7();

		await purgeFixtureOrganizations([ORG_A, ORG_B]);
		await withFixtureTenant(ORG_A, async (tx) => {
			await tx.insert(organizations).values({
				id: ORG_A,
				name: "Клиника Batch570 А",
				currencyCode: "RUB",
			});
			await tx.insert(clinics).values({
				id: CLINIC_A,
				organizationId: ORG_A,
				name: "Филиал Batch570",
				timezone: "Europe/Moscow",
			});
			await tx.insert(users).values([
				{
					id: DOC_A,
					organizationId: ORG_A,
					fullName: "Врач А Батч570",
					role: "doctor",
					isMedicalWorker: true,
					canSignMedicalRecords: true,
					isActive: true,
					currentSessionId: docSessionA,
				},
			]);
			await tx.insert(familyGroups).values({
				id: FAM_ZERO_ID,
				organizationId: ORG_A,
				name: "Семья с обнулённым кошельком",
				groupName: "Семья с обнулённым кошельком",
				headPatientId: PAT_A,
				primaryPatientId: PAT_A,
				// Симулируем устаревшее ненулевое legacy-поле balance при реальном нулевом balanceKopecks = 0n
				balance: "7500.00",
				balanceKopecks: 0n,
			});
			await tx.insert(patients).values([
				{
					id: PAT_A,
					organizationId: ORG_A,
					homeClinicId: CLINIC_A,
					familyGroupId: FAM_ZERO_ID,
					fullName: "Пациент А Батч570",
					phone: PAT_PHONE,
					status: "active",
				},
				{
					id: PAT_OTHER,
					organizationId: ORG_A,
					homeClinicId: CLINIC_A,
					fullName: "Пациент Другой Батч570",
					phone: "+7 913 570-00-02",
					status: "active",
				},
				{
					id: PAT_REL_NO_REP,
					organizationId: ORG_A,
					homeClinicId: CLINIC_A,
					fullName: "Родственник Без Представительства",
					status: "active",
				},
				{
					id: PAT_REL_REP,
					organizationId: ORG_A,
					homeClinicId: CLINIC_A,
					fullName: "Подопечный Ребёнок",
					status: "active",
				},
			]);
			await tx.insert(patientRelationships).values([
				{
					organizationId: ORG_A,
					patientId: PAT_A,
					relatedPatientId: PAT_REL_NO_REP,
					relationshipType: "spouse",
					isLegalRepresentative: false,
					canSpendFamilyWallet: false,
					canViewRecords: false,
					canViewMedicalRecord: false,
				},
				{
					organizationId: ORG_A,
					patientId: PAT_A,
					relatedPatientId: PAT_REL_REP,
					relationshipType: "child",
					isLegalRepresentative: true,
					canSpendFamilyWallet: true,
					canViewRecords: true,
					canViewMedicalRecord: true,
				},
			]);
			await tx.insert(visits).values([
				{ id: VISIT_SIGNED, organizationId: ORG_A, patientId: PAT_A, status: "signed" },
				{ id: VISIT_DRAFT, organizationId: ORG_A, patientId: PAT_A, status: "draft" },
			]);
			await tx.insert(visitDiaries).values([
				{
					id: DIARY_SIGNED,
					organizationId: ORG_A,
					patientId: PAT_A,
					visitId: VISIT_SIGNED,
					doctorId: DOC_A,
					complaint: "Подписанная жалоба",
					isLocked: true,
				},
				{
					id: DIARY_DRAFT,
					organizationId: ORG_A,
					patientId: PAT_A,
					visitId: VISIT_DRAFT,
					doctorId: DOC_A,
					complaint: "ЧЕРНОВИК НЕ ДЛЯ ПОРТАЛА",
					isLocked: false,
				},
			]);
			await tx.insert(imagingStudies).values([
				{
					id: STUDY_AVAIL,
					organizationId: ORG_A,
					patientId: PAT_A,
					kind: "periapical",
					title: "Готовый снимок",
					capturedAt: new Date("2026-12-01T10:00:00Z"),
					sourceKind: "manual_upload",
					sourceName: "RVG",
					status: "available",
				},
				{
					id: STUDY_REVIEW,
					organizationId: ORG_A,
					patientId: PAT_A,
					kind: "periapical",
					title: "Черновой на проверке",
					capturedAt: new Date("2026-12-02T10:00:00Z"),
					sourceKind: "manual_upload",
					sourceName: "RVG",
					status: "needs_review",
				},
				{
					id: STUDY_FAILED,
					organizationId: ORG_A,
					patientId: PAT_A,
					kind: "periapical",
					title: "Ошибка загрузки",
					capturedAt: new Date("2026-12-03T10:00:00Z"),
					sourceKind: "manual_upload",
					sourceName: "RVG",
					status: "failed",
				},
			]);
			await tx.insert(treatmentPlans).values([
				{
					id: PLAN_PCT,
					organizationId: ORG_A,
					patientId: PAT_A,
					name: "План со скидкой 15%",
					status: "Active",
					discountMode: "plan_fixed",
					planDiscountPercent: 15,
					planDiscountKopecks: 0n,
					totalPriceKopecks: 1_000_000n,
					totalPrice: "10000.00",
				},
				{
					id: PLAN_RESET,
					organizationId: ORG_A,
					patientId: PAT_A,
					name: "План для сброса 10% -> 0%",
					status: "Draft",
					discountMode: "plan_fixed",
					planDiscountPercent: 10,
					planDiscountKopecks: 100_000n,
					totalPriceKopecks: 900_000n,
					totalPrice: "9000.00",
				},
				{
					id: PLAN_COMPLETED,
					organizationId: ORG_A,
					patientId: PAT_A,
					name: "Завершённый план",
					status: "Completed",
					totalPriceKopecks: 500_000n,
					totalPrice: "5000.00",
				},
				{
					id: PLAN_REJECTED,
					organizationId: ORG_A,
					patientId: PAT_A,
					name: "Отклонённый план",
					status: "Rejected",
					totalPriceKopecks: 500_000n,
					totalPrice: "5000.00",
				},
				{
					id: PLAN_APPROVED_PAID,
					organizationId: ORG_A,
					patientId: PAT_A,
					name: "Утверждённый с оплатой",
					status: "Approved",
					approvedAt: new Date(),
					totalPriceKopecks: 400_000n,
					totalPrice: "4000.00",
				},
				{
					id: PLAN_APPROVED_VISITED,
					organizationId: ORG_A,
					patientId: PAT_A,
					name: "Утверждённый с выполненной позицией",
					status: "Approved",
					approvedAt: new Date(),
					totalPriceKopecks: 300_000n,
					totalPrice: "3000.00",
				},
				{
					id: PLAN_APPROVED_UNPAID,
					organizationId: ORG_A,
					patientId: PAT_A,
					name: "Утверждённый без оплаты",
					status: "Approved",
					approvedAt: new Date(),
					totalPriceKopecks: 600_000n,
					totalPrice: "6000.00",
				},
				{
					id: PLAN_UPSERT_REV,
					organizationId: ORG_A,
					patientId: PAT_A,
					name: "План для ревизии без подписи",
					status: "Approved",
					approvedAt: new Date(),
					patientSignature: "sig-old",
					totalPriceKopecks: 700_000n,
					totalPrice: "7000.00",
				},
				{
					id: PLAN_PORTAL_DRAFT,
					organizationId: ORG_A,
					patientId: PAT_A,
					name: "Черновик скрытый от портала",
					status: "Draft",
					totalPriceKopecks: 200_000n,
					totalPrice: "2000.00",
				},
				{
					id: PLAN_PORTAL_ACTIVE,
					organizationId: ORG_A,
					patientId: PAT_A,
					name: "Оптимум портал",
					status: "Active",
					planGroupId: PLAN_GROUP_PORTAL,
					isAlternative: true,
					alternativeTier: "standard",
					totalPriceKopecks: 900_000n,
					totalPrice: "9000.00",
				},
				{
					id: PLAN_PORTAL_SIBLING,
					organizationId: ORG_A,
					patientId: PAT_A,
					name: "Премиум альтернатива",
					status: "Active",
					planGroupId: PLAN_GROUP_PORTAL,
					isAlternative: true,
					alternativeTier: "premium",
					totalPriceKopecks: 1_500_000n,
					totalPrice: "15000.00",
				},
				{
					id: PLAN_THREE_ITEMS,
					organizationId: ORG_A,
					patientId: PAT_A,
					name: "Три позиции с копейкой",
					status: "Active",
					discountMode: "plan_fixed",
					planDiscountPercent: 10,
					planDiscountKopecks: 0n,
					totalPriceKopecks: 10_000n,
					totalPrice: "100.00",
				},
				{
					id: PLAN_EMPTY_NONE,
					organizationId: ORG_A,
					patientId: PAT_A,
					name: "Пустой план discountMode=none",
					status: "Approved",
					discountMode: "none",
					planDiscountPercent: 20,
					planDiscountKopecks: 50_000n,
					totalPriceKopecks: 200_000n,
					totalPrice: "2000.00",
				},
				{
					id: PLAN_REPLAY,
					organizationId: ORG_A,
					patientId: PAT_A,
					name: "План проверки номера при реплее",
					status: "Active",
					totalPriceKopecks: 250_000n,
					totalPrice: "2500.00",
				},
				{
					id: PLAN_RACE,
					organizationId: ORG_A,
					patientId: PAT_A,
					name: "План гонки статусов",
					status: "Active",
					totalPriceKopecks: 300_000n,
					totalPrice: "3000.00",
				},
				{
					id: PLAN_PORTAL_RECORD_DRAFT,
					organizationId: ORG_A,
					patientId: PAT_A,
					name: "Черновик ЛК",
					status: "Draft",
					totalPriceKopecks: 10_000n,
					totalPrice: "100.00",
				},
				{
					id: PLAN_PORTAL_RECORD_REJECTED,
					organizationId: ORG_A,
					patientId: PAT_A,
					name: "Отклонённый ЛК",
					status: "Rejected",
					totalPriceKopecks: 10_000n,
					totalPrice: "100.00",
				},
				{
					id: PLAN_PORTAL_RECORD_ACTIVE,
					organizationId: ORG_A,
					patientId: PAT_A,
					name: "Активный ЛК",
					status: "Active",
					totalPriceKopecks: 10_000n,
					totalPrice: "100.00",
				},
				{
					id: PLAN_PORTAL_RACE,
					organizationId: ORG_A,
					patientId: PAT_A,
					name: "Гонка двойного клика портал",
					status: "Active",
					totalPriceKopecks: 450_000n,
					totalPrice: "4500.00",
				},
				{
					id: PLAN_SPLIT_33,
					organizationId: ORG_A,
					patientId: PAT_A,
					name: "33% на 1000 коп.",
					status: "Active",
					discountMode: "plan_fixed",
					planDiscountPercent: 33,
					planDiscountKopecks: 0n,
					totalPriceKopecks: 1_000n,
					totalPrice: "10.00",
				},
				{
					id: PLAN_SPLIT_100,
					organizationId: ORG_A,
					patientId: PAT_A,
					name: "100% на 3 позиции",
					status: "Active",
					discountMode: "plan_fixed",
					planDiscountPercent: 100,
					planDiscountKopecks: 0n,
					totalPriceKopecks: 1_000n,
					totalPrice: "10.00",
				},
			]);
			await tx.insert(treatmentPlanItemsNew).values([
				{
					organizationId: ORG_A,
					planId: PLAN_PCT,
					toothNumber: 16,
					priceId: "SRV-PCT",
					name: "Услуга со скидкой 15%",
					quantity: 1,
					price: "10000.00",
					discount: "0.00",
					priceKopecks: 1_000_000n,
					discountKopecks: 0n,
					phase: 1,
				},
				{
					organizationId: ORG_A,
					planId: PLAN_THREE_ITEMS,
					toothNumber: 11,
					priceId: "SRV-1",
					name: "Позиция 1",
					quantity: 1,
					price: "33.33",
					discount: "0.00",
					priceKopecks: 3_333n,
					discountKopecks: 0n,
					phase: 1,
				},
				{
					organizationId: ORG_A,
					planId: PLAN_THREE_ITEMS,
					toothNumber: 12,
					priceId: "SRV-2",
					name: "Позиция 2",
					quantity: 1,
					price: "33.33",
					discount: "0.00",
					priceKopecks: 3_333n,
					discountKopecks: 0n,
					phase: 1,
				},
				{
					organizationId: ORG_A,
					planId: PLAN_THREE_ITEMS,
					toothNumber: 13,
					priceId: "SRV-3",
					name: "Позиция 3",
					quantity: 1,
					price: "33.34",
					discount: "0.00",
					priceKopecks: 3_334n,
					discountKopecks: 0n,
					phase: 1,
				},
				{
					organizationId: ORG_A,
					planId: PLAN_SPLIT_33,
					toothNumber: 21,
					priceId: "SRV-33A",
					name: "Позиция 33A",
					quantity: 1,
					price: "3.33",
					discount: "0.00",
					priceKopecks: 333n,
					discountKopecks: 0n,
					phase: 1,
				},
				{
					organizationId: ORG_A,
					planId: PLAN_SPLIT_33,
					toothNumber: 22,
					priceId: "SRV-33B",
					name: "Позиция 33B",
					quantity: 1,
					price: "3.33",
					discount: "0.00",
					priceKopecks: 333n,
					discountKopecks: 0n,
					phase: 1,
				},
				{
					organizationId: ORG_A,
					planId: PLAN_SPLIT_33,
					toothNumber: 23,
					priceId: "SRV-33C",
					name: "Позиция 33C",
					quantity: 1,
					price: "3.34",
					discount: "0.00",
					priceKopecks: 334n,
					discountKopecks: 0n,
					phase: 1,
				},
				{
					organizationId: ORG_A,
					planId: PLAN_SPLIT_100,
					toothNumber: 31,
					priceId: "SRV-100A",
					name: "Позиция 100A",
					quantity: 1,
					price: "3.33",
					discount: "0.00",
					priceKopecks: 333n,
					discountKopecks: 0n,
					phase: 1,
				},
				{
					organizationId: ORG_A,
					planId: PLAN_SPLIT_100,
					toothNumber: 32,
					priceId: "SRV-100B",
					name: "Позиция 100B",
					quantity: 1,
					price: "3.33",
					discount: "0.00",
					priceKopecks: 333n,
					discountKopecks: 0n,
					phase: 1,
				},
				{
					organizationId: ORG_A,
					planId: PLAN_SPLIT_100,
					toothNumber: 33,
					priceId: "SRV-100C",
					name: "Позиция 100C",
					quantity: 1,
					price: "3.34",
					discount: "0.00",
					priceKopecks: 334n,
					discountKopecks: 0n,
					phase: 1,
				},
			]);
			await tx.insert(treatmentItems).values([
				{
					id: ITEM_COMPLETED,
					organizationId: ORG_A,
					patientId: PAT_A,
					treatmentPlanId: PLAN_APPROVED_VISITED,
					visitId: VISIT_SIGNED,
					title: "Выполненная процедура",
					quantity: "1",
					priceKopecks: 300_000n,
					unitPriceKopecks: 300_000n,
					status: "completed",
				},
				{
					id: ITEM_PORTAL_ACTIVE,
					organizationId: ORG_A,
					patientId: PAT_A,
					treatmentPlanId: PLAN_PORTAL_ACTIVE,
					title: "Позиция активного тарифа",
					quantity: "1",
					priceKopecks: 900_000n,
					unitPriceKopecks: 900_000n,
					status: "proposed",
				},
				{
					id: ITEM_PORTAL_SIBLING,
					organizationId: ORG_A,
					patientId: PAT_A,
					treatmentPlanId: PLAN_PORTAL_SIBLING,
					title: "Позиция альтернативного тарифа",
					quantity: "1",
					priceKopecks: 1_500_000n,
					unitPriceKopecks: 1_500_000n,
					status: "proposed",
				},
			]);
			await tx.insert(patientInvoices).values([
				{
					id: INV_PAID,
					organizationId: ORG_A,
					patientId: PAT_A,
					treatmentPlanId: PLAN_APPROVED_PAID,
					totalPriceKopecks: 400_000n,
					status: "paid",
					paidAt: new Date(),
				},
				{
					id: INV_UNPAID,
					organizationId: ORG_A,
					patientId: PAT_A,
					treatmentPlanId: PLAN_APPROVED_UNPAID,
					totalPriceKopecks: 600_000n,
					status: "draft",
				},
				{
					id: INV_UPSERT_UNPAID,
					organizationId: ORG_A,
					patientId: PAT_A,
					treatmentPlanId: PLAN_UPSERT_REV,
					totalPriceKopecks: 700_000n,
					status: "draft",
				},
				{
					id: INV_DRAFT_REC,
					organizationId: ORG_A,
					patientId: PAT_A,
					totalPriceKopecks: 100_000n,
					status: "draft",
				},
				{
					id: INV_VOIDED_REC,
					organizationId: ORG_A,
					patientId: PAT_A,
					totalPriceKopecks: 200_000n,
					status: "voided",
				},
				{
					id: INV_OPEN_REC,
					organizationId: ORG_A,
					patientId: PAT_A,
					totalPriceKopecks: 300_000n,
					status: "issued",
				},
			]);
			await tx.insert(payments).values({
				organizationId: ORG_A,
				patientId: PAT_A,
				invoiceId: INV_PAID,
				amountKopecks: 400_000n,
				method: "cash",
				status: "paid",
				clientMutationId: "b570-paid-1",
			});
		});

		await withFixtureTenant(ORG_B, async (tx) => {
			await tx.insert(organizations).values({
				id: ORG_B,
				name: "Чужая клиника Batch570 Б",
			});
			await tx.insert(users).values({
				id: DOC_B,
				organizationId: ORG_B,
				fullName: "Врач Б Чужой",
				role: "doctor",
				isMedicalWorker: true,
				canSignMedicalRecords: true,
				isActive: true,
				currentSessionId: docSessionB,
			});
		});

		clinicTokenA = signToken({ organizationId: ORG_A, scope: "clinic" }, TEST_SECRET);
		docTokenA = signToken(
			{ organizationId: ORG_A, userId: DOC_A, role: "doctor", sessionId: docSessionA },
			TEST_SECRET,
		);
		docTokenB = signToken(
			{ organizationId: ORG_B, userId: DOC_B, role: "doctor", sessionId: docSessionB },
			TEST_SECRET,
		);
		portalTokenA = signToken(
			{ kind: PORTAL_TOKEN_KIND, sub: PAT_A, organizationId: ORG_A },
			TEST_SECRET,
		);
		portalTokenOther = signToken(
			{ kind: PORTAL_TOKEN_KIND, sub: PAT_OTHER, organizationId: ORG_A },
			TEST_SECRET,
		);

		app = await createIdempotentTenantTestApp();
		await app.register(treatmentPlanRoutes);
		await app.ready();

		portalApp = await createIdempotentTenantTestApp();
		await portalApp.register(registerPortalDocumentsRoutes, { prefix: "/api/portal" });
		await portalApp.ready();
	});

	after(async () => {
		if (app) await app.close();
		if (portalApp) await portalApp.close();
		await purgeFixtureOrganizations([ORG_A, ORG_B]);
		for (const key of Object.keys(process.env)) {
			if (!(key in originalEnv)) delete process.env[key];
		}
		Object.assign(process.env, originalEnv);
		resetAuthSecretCacheForTests();
	});

	const staffHeadersA = () => ({
		[CLINIC_TOKEN_HEADER]: clinicTokenA,
		[STAFF_TOKEN_HEADER]: docTokenA,
		"idempotency-key": generateUuidV7(),
	});

	test("1. buildEffectiveDraft never fabricates norm, allergy absence, Z01.2, or sanitation on empty draft", () => {
		const empty = buildEffectiveDraft({}, {});
		assert.equal(empty.complaint, null);
		assert.equal(empty.anamnesis, null);
		assert.equal(empty.objectiveStatus, null);
		assert.equal(empty.diagnosis, null);
		assert.equal(empty.treatmentPlan, null);
		assert.deepEqual(empty.warnings, []);

		const filled = buildEffectiveDraft(
			{ complaint: "  Боль на холодное  ", diagnosisIcd10: "K02.1", warnings: ["ok", 42] },
			{ anamnesis: "Аллергия на новокаин" },
		);
		assert.equal(filled.complaint, "Боль на холодное");
		assert.equal(filled.anamnesis, "Аллергия на новокаин");
		assert.equal(filled.diagnosis, "K02.1");
		assert.equal(filled.objectiveStatus, null);
		assert.equal(filled.treatmentPlan, null);
		assert.deepEqual(filled.warnings, ["ok"]);
	});

	test("2. calculateEffectivePlanDiscount: default 0n does NOT mute 15% or 100%, handles 0% and RangeError", () => {
		const pct15 = calculateEffectivePlanDiscount({
			baseTotalKopecks: 1_000_000,
			discountMode: "plan_fixed",
			planDiscountPercent: 15,
			planDiscountKopecks: 0n,
		});
		assert.equal(pct15.discountKopecks, 150_000);
		assert.equal(pct15.finalTotalKopecks, 850_000);

		const pct100 = calculateEffectivePlanDiscount({
			baseTotalKopecks: 100_000,
			discountMode: "plan_fixed",
			planDiscountPercent: 100,
			planDiscountKopecks: 0n,
		});
		assert.equal(pct100.discountKopecks, 100_000);
		assert.equal(pct100.finalTotalKopecks, 0);

		const pct0 = calculateEffectivePlanDiscount({
			baseTotalKopecks: 100_000,
			discountMode: "plan_fixed",
			planDiscountPercent: 0,
			planDiscountKopecks: 0n,
		});
		assert.equal(pct0.discountKopecks, 0);
		assert.equal(pct0.finalTotalKopecks, 100_000);

		const noneMode = calculateEffectivePlanDiscount({
			baseTotalKopecks: 100_000,
			discountMode: "none",
			planDiscountPercent: 50,
			planDiscountKopecks: 50_000n,
		});
		assert.equal(noneMode.discountKopecks, 0);
		assert.equal(noneMode.finalTotalKopecks, 100_000);

		assert.throws(
			() =>
				calculateEffectivePlanDiscount({
					baseTotalKopecks: 100_000,
					planDiscountKopecks: 9_007_199_254_740_993n,
				}),
			RangeError,
		);
	});

	test("3. PATCH updateTreatmentPlanHandler resets 10% -> 0% without resurrecting old planDiscountKopecks", async () => {
		const res = await app.inject({
			method: "PATCH",
			url: `/api/treatment-plans/${PLAN_RESET}`,
			headers: staffHeadersA(),
			payload: { planDiscountPercent: 0 },
		});
		assert.equal(res.statusCode, 200, res.body);

		const [saved] = await withFixtureTenant(ORG_A, (tx) =>
			tx.select().from(treatmentPlans).where(eq(treatmentPlans.id, PLAN_RESET)),
		);
		assert.equal(saved?.planDiscountPercent, 0);
		assert.equal(saved?.planDiscountKopecks, 0n);
		assert.equal(saved?.totalPriceKopecks, 1_000_000n);
	});

	test("4. Approving 15% plan with PG18 default 0n creates discounted invoice; replay preserves canonical invoiceNumber", async () => {
		const approveFirst = await app.inject({
			method: "POST",
			url: `/api/treatment-plans/${PLAN_PCT}/approve`,
			headers: staffHeadersA(),
			payload: {},
		});
		assert.equal(approveFirst.statusCode, 200, approveFirst.body);
		const inv1 = approveFirst.json<{ invoice: { id: string; invoiceNumber: string; totalAmountRub: number } }>().invoice;
		assert.equal(inv1.totalAmountRub, 8500);
		assert.match(inv1.invoiceNumber, /^СЧ-\d{4}-[0-9A-F]{6}$/);

		const approveReplay = await app.inject({
			method: "POST",
			url: `/api/treatment-plans/${PLAN_PCT}/approve`,
			headers: staffHeadersA(),
			payload: {},
		});
		assert.equal(approveReplay.statusCode, 200, approveReplay.body);
		const inv2 = approveReplay.json<{ invoice: { id: string; invoiceNumber: string; totalAmountRub: number } }>().invoice;
		assert.equal(inv2.id, inv1.id);
		assert.equal(inv2.invoiceNumber, inv1.invoiceNumber, "First call and replay MUST return the exact same invoiceNumber");
		assert.equal(inv2.totalAmountRub, 8500);
	});

	test("5. Hamilton-Hare 3-item discount allocation & empty discountMode=none safety", async () => {
		const invThree = await withFixtureTenant(ORG_A, (tx) =>
			createInvoiceForApprovedPlan(tx, {
				organizationId: ORG_A,
				patientId: PAT_A,
				planId: PLAN_THREE_ITEMS,
				planName: "Три позиции с копейкой",
				discountMode: "plan_fixed",
				planDiscountPercent: 10,
				planDiscountKopecks: 0n,
				totalPriceKopecks: 10_000n,
			}),
		);
		assert.equal(invThree.totalAmountRub, 90);
		const rows = await withFixtureTenant(ORG_A, (tx) =>
			tx.select().from(invoiceItems).where(eq(invoiceItems.invoiceId, invThree.id)),
		);
		assert.equal(rows.length, 3);
		const sumLines = rows.reduce((acc, row) => acc + (row.totalPriceKopecks ?? 0n), 0n);
		assert.equal(sumLines, 9_000n, "Allocated line totals must sum strictly to 9000 kopecks");
		const lineTotalsSorted = rows.map((r) => r.totalPriceKopecks ?? 0n).sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
		assert.deepEqual(lineTotalsSorted, [3_000n, 3_000n, 3_000n], "Hamilton-Hare 10% off [3333,3333,3334] must give exact [3000,3000,3000]");

		// Пустой план с discountMode="none" не должен прибавлять старый planDiscountKopecks к totalPriceKopecks
		const invEmptyNone = await withFixtureTenant(ORG_A, (tx) =>
			createInvoiceForApprovedPlan(tx, {
				organizationId: ORG_A,
				patientId: PAT_A,
				planId: PLAN_EMPTY_NONE,
				planName: "Пустой план discountMode=none",
				discountMode: "none",
				planDiscountPercent: 20,
				planDiscountKopecks: 50_000n,
				totalPriceKopecks: 200_000n,
			}),
		);
		assert.equal(invEmptyNone.totalAmountRub, 2000);

		// 33% на 1000 коп. (3 позиции: 333+333+334): сумма сплита строго 670 коп. (скидка ровно 330 коп.)
		const inv33 = await withFixtureTenant(ORG_A, (tx) =>
			createInvoiceForApprovedPlan(tx, {
				organizationId: ORG_A,
				patientId: PAT_A,
				planId: PLAN_SPLIT_33,
				planName: "33% на 1000 коп.",
				discountMode: "plan_fixed",
				planDiscountPercent: 33,
				planDiscountKopecks: 0n,
				totalPriceKopecks: 1_000n,
			}),
		);
		assert.equal(inv33.totalAmountRub, 6.7);
		const rows33 = await withFixtureTenant(ORG_A, (tx) =>
			tx.select().from(invoiceItems).where(eq(invoiceItems.invoiceId, inv33.id)),
		);
		assert.equal(rows33.reduce((acc, r) => acc + (r.totalPriceKopecks ?? 0n), 0n), 670n);

		// 100% на 3 позиции (333+333+334): все строки строго 0n, итог 0n
		const inv100 = await withFixtureTenant(ORG_A, (tx) =>
			createInvoiceForApprovedPlan(tx, {
				organizationId: ORG_A,
				patientId: PAT_A,
				planId: PLAN_SPLIT_100,
				planName: "100% на 3 позиции",
				discountMode: "plan_fixed",
				planDiscountPercent: 100,
				planDiscountKopecks: 0n,
				totalPriceKopecks: 1_000n,
			}),
		);
		assert.equal(inv100.totalAmountRub, 0);
		const rows100 = await withFixtureTenant(ORG_A, (tx) =>
			tx.select().from(invoiceItems).where(eq(invoiceItems.invoiceId, inv100.id)),
		);
		assert.deepEqual(
			rows100.map((r) => r.totalPriceKopecks),
			[0n, 0n, 0n],
		);
	});

	test("6. Unified status machine blocks Completed/Rejected/archived/paid/visited rollbacks and voids unpaid on clean rollback", async () => {
		assert.throws(() => assertPlanStatusTransitionAllowed("archived", "Draft"));

		// Completed -> Draft (via /status, PATCH, and POST upsert) -> 409
		for (const req of [
			{ method: "PATCH" as const, url: `/api/treatment-plans/${PLAN_COMPLETED}/status`, payload: { status: "Draft" } },
			{ method: "PATCH" as const, url: `/api/treatment-plans/${PLAN_COMPLETED}`, payload: { name: "Попытка правки" } },
			{ method: "POST" as const, url: `/api/treatment-plans/${PLAN_COMPLETED}/approve`, payload: {} },
			{
				method: "POST" as const,
				url: `/api/patients/${PAT_A}/treatment-plans`,
				payload: { id: PLAN_COMPLETED, name: "Перезапись", items: [] },
			},
		]) {
			const res = await app.inject({ method: req.method, url: req.url, headers: staffHeadersA(), payload: req.payload });
			assert.equal(res.statusCode, 409, `${req.url}: ${res.body}`);
		}

		// Rejected -> Approved -> 409
		const rejApprove = await app.inject({
			method: "POST",
			url: `/api/treatment-plans/${PLAN_REJECTED}/approve`,
			headers: staffHeadersA(),
			payload: {},
		});
		assert.equal(rejApprove.statusCode, 409, rejApprove.body);
		assert.equal(rejApprove.json<{ error: string }>().error, "PlanRejectedCannotApprove");

		// Approved with paid invoice -> Draft -> 409 PlanHasPaidInvoice
		const paidRollback = await app.inject({
			method: "PATCH",
			url: `/api/treatment-plans/${PLAN_APPROVED_PAID}/status`,
			headers: staffHeadersA(),
			payload: { status: "Draft" },
		});
		assert.equal(paidRollback.statusCode, 409, paidRollback.body);
		assert.equal(paidRollback.json<{ error: string }>().error, "PlanHasPaidInvoice");

		// Approved with completed/visited item -> Draft -> 409 PlanHasCompletedItems
		const visitedRollback = await app.inject({
			method: "PATCH",
			url: `/api/treatment-plans/${PLAN_APPROVED_VISITED}/status`,
			headers: staffHeadersA(),
			payload: { status: "Draft" },
		});
		assert.equal(visitedRollback.statusCode, 409, visitedRollback.body);
		assert.equal(visitedRollback.json<{ error: string }>().error, "PlanHasCompletedItems");

		// Clean Approved -> Draft voids unpaid invoice
		const cleanRollback = await app.inject({
			method: "PATCH",
			url: `/api/treatment-plans/${PLAN_APPROVED_UNPAID}/status`,
			headers: staffHeadersA(),
			payload: { status: "Draft" },
		});
		assert.equal(cleanRollback.statusCode, 200, cleanRollback.body);
		const [voidedInv] = await withFixtureTenant(ORG_A, (tx) =>
			tx.select().from(patientInvoices).where(eq(patientInvoices.id, INV_UNPAID)),
		);
		assert.equal(voidedInv?.status, "voided");

		// Upsert revision clearing patientSignature rolls Approved -> Active & voids unpaid invoice
		const upsertRev = await app.inject({
			method: "POST",
			url: `/api/patients/${PAT_A}/treatment-plans`,
			headers: staffHeadersA(),
			payload: {
				id: PLAN_UPSERT_REV,
				name: "Обновлённый план без подписи",
				items: [{ priceId: "SRV-NEW", name: "Новая услуга", price: 8000, quantity: 1, discount: 0 }],
			},
		});
		assert.equal(upsertRev.statusCode, 200, upsertRev.body);
		const [revPlan] = await withFixtureTenant(ORG_A, (tx) =>
			tx.select().from(treatmentPlans).where(eq(treatmentPlans.id, PLAN_UPSERT_REV)),
		);
		assert.equal(revPlan?.status, "Active");
		assert.equal(revPlan?.patientSignature, null);
		const [revInv] = await withFixtureTenant(ORG_A, (tx) =>
			tx.select().from(patientInvoices).where(eq(patientInvoices.id, INV_UPSERT_UNPAID)),
		);
		assert.equal(revInv?.status, "voided");

		// Concurrent approve vs rollback on PLAN_RACE stays consistent (no orphan active invoice on Draft)
		const [raceApprove, raceStatus] = await Promise.all([
			app.inject({
				method: "POST",
				url: `/api/treatment-plans/${PLAN_RACE}/approve`,
				headers: staffHeadersA(),
				payload: {},
			}),
			app.inject({
				method: "PATCH",
				url: `/api/treatment-plans/${PLAN_RACE}/status`,
				headers: staffHeadersA(),
				payload: { status: "Approved" },
			}),
		]);
		assert.equal(raceApprove.statusCode, 200, `raceApprove=${raceApprove.statusCode} ${raceApprove.body}`);
		assert.equal(raceStatus.statusCode, 200, `raceStatus=${raceStatus.statusCode} ${raceStatus.body}`);
		const raceInvoices = await withFixtureTenant(ORG_A, (tx) =>
			tx.select().from(patientInvoices).where(eq(patientInvoices.treatmentPlanId, PLAN_RACE)),
		);
		assert.equal(raceInvoices.length, 1, "Concurrent approve calls must yield strictly 1 invoice");

		// Cross-tenant BOLA -> 404
		const crossOrgRes = await app.inject({
			method: "POST",
			url: `/api/treatment-plans/${PLAN_REPLAY}/approve`,
			headers: {
				[CLINIC_TOKEN_HEADER]: signToken({ organizationId: ORG_B, scope: "clinic" }, TEST_SECRET),
				[STAFF_TOKEN_HEADER]: docTokenB,
				"idempotency-key": generateUuidV7(),
			},
			payload: {},
		});
		assert.equal(crossOrgRes.statusCode, 404);
	});

	test("7. Portal /approve uses shared TX (rejects Draft, blocks BOLA, creates invoice, declines sibling) & consent snapshot writes post-commit", async () => {
		const issueOtp = async (scopeId: string) => {
			const res = await withFixtureTenant(ORG_A, (tx) =>
				issuePepSmsOtpInTx({
					tx,
					organizationId: ORG_A,
					patientId: PAT_A,
					phone: PAT_PHONE,
					dedupeScopeKey: scopeId,
					targetEntityType: scopeId === "ids_treatment" ? undefined : "treatment_plan",
					targetEntityId: scopeId === "ids_treatment" ? undefined : scopeId,
					purpose: scopeId === "ids_treatment" ? undefined : "pep_sign_treatment_plan",
					enforceCooldown: false,
					smsBody: (code) => `Код: ${code}`,
				}),
			);
			assert.equal(res.status, "sent");
			if (res.status !== "sent") throw new Error("OTP not sent");
			return res.otpCode;
		};

		// Cross-patient BOLA with PAT_A's OTP -> 404 PlanNotFound BEFORE OTP check (does not burn OTP attempts)
		const bolaOtp = await issueOtp(PLAN_PORTAL_ACTIVE);
		const bolaRes = await portalApp.inject({
			method: "POST",
			url: `/api/portal/treatment-plans/${PLAN_PORTAL_ACTIVE}/approve`,
			headers: {
				authorization: `Bearer ${portalTokenOther}`,
				"idempotency-key": generateUuidV7(),
			},
			payload: { pepCode: bolaOtp },
		});
		assert.equal(bolaRes.statusCode, 404, bolaRes.body);
		assert.equal(bolaRes.json<{ error: string }>().error, "PlanNotFound");

		// Cross-patient BOLA with PAT_OTHER's own OTP -> 404 PlanNotFound (no state mutation)
		const otherOtpRes = await withFixtureTenant(ORG_A, (tx) =>
			issuePepSmsOtpInTx({
				tx,
				organizationId: ORG_A,
				patientId: PAT_OTHER,
				phone: "+7 913 570-00-02",
				dedupeScopeKey: PLAN_PORTAL_ACTIVE,
				targetEntityType: "treatment_plan",
				targetEntityId: PLAN_PORTAL_ACTIVE,
				purpose: "pep_sign_treatment_plan",
				enforceCooldown: false,
				smsBody: (code) => `Код: ${code}`,
			}),
		);
		assert.equal(otherOtpRes.status, "sent");
		if (otherOtpRes.status !== "sent") throw new Error("Other OTP not sent");
		const bolaOwnOtpRes = await portalApp.inject({
			method: "POST",
			url: `/api/portal/treatment-plans/${PLAN_PORTAL_ACTIVE}/approve`,
			headers: {
				authorization: `Bearer ${portalTokenOther}`,
				"idempotency-key": generateUuidV7(),
			},
			payload: { pepCode: otherOtpRes.otpCode },
		});
		assert.equal(bolaOwnOtpRes.statusCode, 404, bolaOwnOtpRes.body);
		const [stillActive] = await withFixtureTenant(ORG_A, (tx) =>
			tx.select({ status: treatmentPlans.status }).from(treatmentPlans).where(eq(treatmentPlans.id, PLAN_PORTAL_ACTIVE)),
		);
		assert.equal(stillActive?.status, "Active");

		// Draft plan rejected on portal -> 409 PlanNotPublished
		const draftOtp = await issueOtp(PLAN_PORTAL_DRAFT);
		const draftRes = await portalApp.inject({
			method: "POST",
			url: `/api/portal/treatment-plans/${PLAN_PORTAL_DRAFT}/approve`,
			headers: {
				authorization: `Bearer ${portalTokenA}`,
				"idempotency-key": generateUuidV7(),
			},
			payload: { pepCode: draftOtp },
		});
		assert.equal(draftRes.statusCode, 409, draftRes.body);
		assert.equal(draftRes.json<{ error: string }>().error, "PlanNotPublished");

		// Active plan approved via portal -> approvedAt, treatment_items approved, sibling Rejected, invoice created
		const activeRes = await portalApp.inject({
			method: "POST",
			url: `/api/portal/treatment-plans/${PLAN_PORTAL_ACTIVE}/approve`,
			headers: {
				authorization: `Bearer ${portalTokenA}`,
				"idempotency-key": generateUuidV7(),
			},
			payload: { pepCode: bolaOtp, selectedTier: "standard" },
		});
		assert.equal(activeRes.statusCode, 200, activeRes.body);
		const portalInv = activeRes.json<{ invoice: { id: string; totalAmountRub: number } }>().invoice;
		assert.ok(portalInv);
		assert.equal(portalInv.totalAmountRub, 9000);

		await withFixtureTenant(ORG_A, async (tx) => {
			const [approvedPlan] = await tx
				.select()
				.from(treatmentPlans)
				.where(eq(treatmentPlans.id, PLAN_PORTAL_ACTIVE));
			assert.equal(approvedPlan?.status, "Approved");
			assert.ok(approvedPlan?.approvedAt);

			const [siblingPlan] = await tx
				.select()
				.from(treatmentPlans)
				.where(eq(treatmentPlans.id, PLAN_PORTAL_SIBLING));
			assert.equal(siblingPlan?.status, "Rejected");

			const [activeItem] = await tx
				.select()
				.from(treatmentItems)
				.where(eq(treatmentItems.id, ITEM_PORTAL_ACTIVE));
			assert.equal(activeItem?.status, "approved");

			const [siblingItem] = await tx
				.select()
				.from(treatmentItems)
				.where(eq(treatmentItems.id, ITEM_PORTAL_SIBLING));
			assert.equal(siblingItem?.status, "cancelled");
		});

		// Двойной одновременный клик пациента на POST /api/portal/treatment-plans/:planId/approve -> ровно 1 счёт
		const portalRaceOtp = await issueOtp(PLAN_PORTAL_RACE);
		const [pRace1, pRace2] = await Promise.all([
			portalApp.inject({
				method: "POST",
				url: `/api/portal/treatment-plans/${PLAN_PORTAL_RACE}/approve`,
				headers: {
					authorization: `Bearer ${portalTokenA}`,
					"idempotency-key": generateUuidV7(),
				},
				payload: { pepCode: portalRaceOtp },
			}),
			portalApp.inject({
				method: "POST",
				url: `/api/portal/treatment-plans/${PLAN_PORTAL_RACE}/approve`,
				headers: {
					authorization: `Bearer ${portalTokenA}`,
					"idempotency-key": generateUuidV7(),
				},
				payload: { pepCode: portalRaceOtp },
			}),
		]);
		const portalStatuses = [pRace1.statusCode, pRace2.statusCode].sort((a, b) => a - b);
		assert.equal(portalStatuses[0], 200, `statuses=${portalStatuses.join(",")} body1=${pRace1.body} body2=${pRace2.body}`);
		assert.equal(
			portalStatuses[1] === 200 || portalStatuses[1] === 400 || portalStatuses[1] === 409,
			true,
			`Unexpected second status: ${String(portalStatuses[1])} body1=${pRace1.body} body2=${pRace2.body}`,
		);
		const portalRaceInvoices = await withFixtureTenant(ORG_A, (tx) =>
			tx.select().from(patientInvoices).where(eq(patientInvoices.treatmentPlanId, PLAN_PORTAL_RACE)),
		);
		assert.equal(portalRaceInvoices.length, 1, "Double-click portal approve must create strictly 1 invoice");

		// Post-commit snapshot failure (real filesystem error via blocking file at .dente-data) returns 200 pending_retry
		const consentOtp = await issueOtp("ids_treatment");
		const prevCwd = process.cwd();
		const tmpRoot = await fs.mkdtemp(path.join(os.tmpdir(), "dente-b570-enospc-"));
		await fs.writeFile(path.join(tmpRoot, ".dente-data"), "blocking-file", "utf8");
		process.chdir(tmpRoot);
		try {
			const signRes = await portalApp.inject({
				method: "POST",
				url: "/api/portal/consents/ids_treatment/sign",
				headers: {
					authorization: `Bearer ${portalTokenA}`,
					"idempotency-key": generateUuidV7(),
				},
				payload: { signatureMethod: "sms_otp", pepCode: consentOtp },
			});
			assert.equal(signRes.statusCode, 200, signRes.body);
			const body = signRes.json<{ documentId: string; snapshotStatus: string; snapshotWarning?: string }>();
			assert.equal(body.snapshotStatus, "pending_retry");
			assert.ok(body.snapshotWarning);
			const [docRow] = await withFixtureTenant(ORG_A, (tx) =>
				tx.select().from(generatedDocuments).where(eq(generatedDocuments.id, body.documentId)),
			);
			assert.equal(docRow?.status, "issued");
		} finally {
			process.chdir(prevCwd);
			await fs.rm(tmpRoot, { recursive: true, force: true });
		}
	});

	test("8. Portal records hide Draft/Rejected/voided/unsigned/non-available; balanceKopecks=0n does NOT resurrect legacy fg.balance; allowBooking respects isLegalRepresentative", async () => {
		const records = await withFixtureTenant(ORG_A, (tx) =>
			fetchPatientMedicalRecords(PAT_A, ORG_A, tx),
		);
		assert.equal(records.visits.some((v) => v.id === DIARY_SIGNED), true);
		assert.equal(records.visits.some((v) => v.id === DIARY_DRAFT), false);
		assert.equal(records.plans.some((p) => (p as { id?: string }).id === PLAN_PORTAL_RECORD_ACTIVE), true);
		assert.equal(records.plans.some((p) => (p as { id?: string }).id === PLAN_PORTAL_RECORD_DRAFT), false);
		assert.equal(records.plans.some((p) => (p as { id?: string }).id === PLAN_PORTAL_RECORD_REJECTED), false);
		assert.equal(records.invoices.some((i) => (i as { id?: string }).id === INV_OPEN_REC), true);
		assert.equal(records.invoices.some((i) => (i as { id?: string }).id === INV_DRAFT_REC), false);
		assert.equal(records.invoices.some((i) => (i as { id?: string }).id === INV_VOIDED_REC), false);
		assert.equal(records.scans.some((s) => s.id === STUDY_AVAIL), true);
		assert.equal(records.scans.some((s) => s.id === STUDY_REVIEW), false);
		assert.equal(records.scans.some((s) => s.id === STUDY_FAILED), false);

		const family = await withFixtureTenant(ORG_A, (tx) =>
			fetchPatientFamilyData(PAT_A, ORG_A, FAM_ZERO_ID, tx),
		);
		assert.equal(family.familyGroup?.balanceKopecks, 0);
		assert.equal(family.familyGroup?.balanceRub, 0, "balanceKopecks=0n must NEVER resurrect legacy fg.balance=7500");

		const noRep = family.familyMembers.find((m) => m.id === PAT_REL_NO_REP);
		const rep = family.familyMembers.find((m) => m.id === PAT_REL_REP);
		assert.equal(noRep?.allowBooking, false);
		assert.equal(rep?.allowBooking, true);

		const portalPlansRes = await portalApp.inject({
			method: "GET",
			url: "/api/portal/treatment-plans",
			headers: { authorization: `Bearer ${portalTokenA}` },
		});
		assert.equal(portalPlansRes.statusCode, 200, portalPlansRes.body);
		const portalPlans = portalPlansRes.json<{ plans: Array<{ id: string }> }>().plans;
		assert.equal(portalPlans.some((p) => p.id === PLAN_PORTAL_DRAFT), false);
		assert.equal(portalPlans.some((p) => p.id === PLAN_PORTAL_RECORD_DRAFT), false);
		assert.equal(portalPlans.some((p) => p.id === PLAN_PORTAL_ACTIVE), true);
	});
});
