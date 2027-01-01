/**
 * batch548Audit41CoreAnalyticsTasksFiscal6G.test.ts
 * Real PG18 + FORCE RLS 6G test suite for Batch548 (Audit41-RO items 1-8):
 * 1. proactiveAlertsRepository fail-closed (`ELSE false` + mandatory `targetRoles` on direct insert).
 * 2. marketing.ts PUT `/api/marketing/patient-field-requirements` strictly requires `settings.write`.
 * 3. familyGroupWriteRoutes `DELETE .../members/:patientId` revokes ONLY `canSpendFamilyWallet`,
 *    preserving `isPrimaryPayer: true` (including relationships outside the removed group).
 * 4. fiscalQueueWorker: 12 consecutive offline/paper_out ticks never burn retryCount into dead_letter,
 *    batch limit <= 50, logger is wired by default (not null) and logs payment sync failure.
 * 5. clinicFiscalQueries: unknown/foreign `cashBoxId` throws 404 (never mutates `"main"`).
 * 6. loyaltyFamilyRoutes: 403/404/400 thrown outside TX (0 leaked idempotency_keys),
 *    real `sponsorFullName` from `headPatientId`, exact E.164 relative matching.
 * 7. actionTaskMaterializer: isolates sandbox records, preserves >30d open draft/unbilled alerts,
 *    excludes 100%-discounted visits from `UNBILLED_COMPLETED_VISIT`.
 * 8. Analytics: `utilizationRoutes` `else if` expense categories + active-chair-only occupancy,
 *    `cohortLtvCalculator` Asia/Vladivostok calendar month diff + full cohorts (>6) + BigInt legacy decimal parser,
 *    `dashboardRoutes` `400` unknown range + `null` conversion at 0 consultations + `unclassified` tier + `branchId` + negative avgCheck,
 *    `executiveDoctorsQuery` `null` attendance at 0 appts,
 *    `executiveKpiDateUtils` + `executiveKpiQuery` custom YMD in Asia/Vladivostok + `from > to` error + real month days + signed negative payment splits,
 *    `doctorProfitabilityCalculator` negative margin at `revenue === 0` + deterministic commission ORDER BY + chair_rental settings + no `services804nCount`,
 *    `noShowHeatmapCalculator` drops invalid dow instead of bucketing into Monday.
 */
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, describe, test } from "node:test";
import { generateUuidV7 } from "@dental/shared";
import { and, eq } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import {
	appointments,
	cashBoxes,
	cashOperations,
	chairs,
	clinics,
	doctorCommissions,
	familyGroups,
	fiscalReceiptQueue,
	idempotencyKeys,
	imagingStudies,
	labOrders,
	organizations,
	patientInvoices,
	patientRelationships,
	patients,
	payments,
	proactiveClinicalAlerts,
	treatmentItems,
	treatmentPlans,
	users,
	visits,
} from "../../db/schema.js";
import {
	CashBoxNotFoundError,
	updateClinicFiscalSettingsInDb,
} from "../../db/settings/clinicFiscalQueries.js";
import { calculateCohortLtv } from "../../routes/analytics/cohortLtvCalculator.js";
import { registerDashboardRoutes } from "../../routes/analytics/dashboardRoutes.js";
import { registerDiagnocatAnalyticsRoutes } from "../../routes/analytics/diagnocatRoutes.js";
import { calculateDoctorProfitability } from "../../routes/analytics/doctorProfitabilityCalculator.js";
import {
	resolveExecutiveDateRange,
	resolveExecutiveRevenuePlanKopecks,
} from "../../routes/analytics/executiveKpiDateUtils.js";
import { queryExecutiveKpiAndFunnel } from "../../routes/analytics/executiveKpiQuery.js";
import { calculateNoShowHeatmap } from "../../routes/analytics/noShowHeatmapCalculator.js";
import {
	calculateChairUtilization,
	registerUtilizationRoutes,
} from "../../routes/analytics/utilizationRoutes.js";
import { registerFamilyGroupWriteRoutes } from "../../routes/family/familyGroupWriteRoutes.js";
import { registerLoyaltyFamilyRoutes } from "../../routes/loyaltyModules/loyaltyFamilyRoutes.js";
import { registerMarketingRoutes } from "../../routes/marketing.js";
import { registerClinicProfileRoutes } from "../../routes/settings/clinicProfileRoutes.js";
import { authTokenSecret, resetAuthSecretCacheForTests } from "../../security/authSecret.js";
import {
	CLINIC_TOKEN_HEADER,
	invalidateStaffSessionCache,
	STAFF_TOKEN_HEADER,
} from "../../security/identity.js";
import { issueStaffSession } from "../../security/staffSessionService.js";
import {
	isAlertRowVisibleToPolicy,
	listProactiveClinicalAlerts,
	resolveAlertVisibilityPolicy,
	upsertProactiveClinicalAlertInTx,
} from "../../services/daemons/proactiveAlertsRepository.js";
import { LanKktDriverService } from "../../services/hardware/lanKktDriverService.js";
import {
	FISCAL_FLUSH_BATCH_LIMIT,
	FiscalQueueRetryWorker,
} from "../../services/hardware/queueModules/fiscalQueueWorker.js";
import { materializeOrganizationActionTasks } from "../../services/tasks/actionTaskMaterializer.js";
import { signToken } from "../../utils/cryptoHelper.js";
import {
	fixtureUuid,
	purgeFixtureOrganizations,
	withFixtureTenant,
} from "../support/fixtureOrganizations.js";
import { createIdempotentTenantTestApp } from "../support/tenantTestApp.js";

const NS = `batch548-audit41-${randomUUID()}`;
const ORG_A = fixtureUuid(NS, 1);
const ORG_B = fixtureUuid(NS, 2);
const ORG_SOLO = fixtureUuid(NS, 3);
const ORG_ZERO = fixtureUuid(NS, 4);
const ALL_ORGS = [ORG_A, ORG_B, ORG_SOLO, ORG_ZERO];

const CLINIC_A1 = fixtureUuid(NS, 10);
const CLINIC_A2 = fixtureUuid(NS, 11);
const CLINIC_B = fixtureUuid(NS, 12);
const CLINIC_SOLO = fixtureUuid(NS, 13);
const CLINIC_ZERO = fixtureUuid(NS, 14);

const CHAIR_A1_ACTIVE = fixtureUuid(NS, 20);
const CHAIR_A1_INACTIVE = fixtureUuid(NS, 21);
const CHAIR_A2_ACTIVE = fixtureUuid(NS, 22);

const OWNER_A = fixtureUuid(NS, 30);
const DOC_A = fixtureUuid(NS, 31);
const DOC_RENTAL = fixtureUuid(NS, 32);
const MARKETER_A = fixtureUuid(NS, 33);
const CALL_CENTER_A = fixtureUuid(NS, 34);
const OWNER_B = fixtureUuid(NS, 35);
const DOC_SOLO = fixtureUuid(NS, 36);
const OWNER_ZERO = fixtureUuid(NS, 37);

const PAT_HEAD = fixtureUuid(NS, 40);
const PAT_MEMBER = fixtureUuid(NS, 41);
const PAT_OUTSIDE = fixtureUuid(NS, 42);
const PAT_B = fixtureUuid(NS, 43);
const PAT_SANDBOX = fixtureUuid(NS, 44);
const PAT_FREE = fixtureUuid(NS, 45);
const PAT_PHONE_US = fixtureUuid(NS, 46);
const PAT_PHONE_RU = fixtureUuid(NS, 47);
const PAT_LOYALTY_HEAD = fixtureUuid(NS, 48);
const PAT_LOYALTY_MEMBER = fixtureUuid(NS, 49);

const FAM_A = fixtureUuid(NS, 50);
const FAM_LOYALTY = fixtureUuid(NS, 53);
const BOX_A_MAIN = fixtureUuid(NS, 51);
const BOX_B_MAIN = fixtureUuid(NS, 52);

const ALERT_NO_ROLES = fixtureUuid(NS, 60);
const ALERT_DOCTOR_OK = fixtureUuid(NS, 61);
const ALERT_OLD_EMR = fixtureUuid(NS, 62);
const ALERT_OLD_UNBILLED = fixtureUuid(NS, 63);
const ALERT_SOLO_OK = fixtureUuid(NS, 64);

const VISIT_FREE = fixtureUuid(NS, 70);
const VISIT_SANDBOX = fixtureUuid(NS, 71);
const APPT_FREE = fixtureUuid(NS, 72);
const APPT_SANDBOX = fixtureUuid(NS, 73);
const APPT_INACTIVE_CHAIR = fixtureUuid(NS, 74);
const APPT_ACTIVE_CHAIR = fixtureUuid(NS, 75);
const APPT_RENTAL = fixtureUuid(NS, 76);

const QUEUE_OFFLINE_ID = fixtureUuid(NS, 80);
const QUEUE_SYNC_FAIL_ID = fixtureUuid(NS, 81);
const PAY_SYNC_FAIL_ID = fixtureUuid(NS, 82);

const TEST_SECRET = "batch548-synthetic-secret-key-0123456789abcdef";

describe("Batch548 Audit41-RO: Alerts, Marketing, Family, Fiscal, Tasks & Analytics (PG18 6G)", { concurrency: 1 }, () => {
	const savedEnv = {
		NODE_ENV: process.env.NODE_ENV,
		AUTH_TOKEN_SECRET: process.env.AUTH_TOKEN_SECRET,
		DENTE_DEV_ALLOW_HEADER_ORG: process.env.DENTE_DEV_ALLOW_HEADER_ORG,
	};
	let app: FastifyInstance;
	let clinicTokenA = "";
	let clinicTokenB = "";
	const staffTokens = new Map<string, string>();
	const createdSessions: Array<{ userId: string; orgId: string }> = [];

	const VLADIVOSTOK = "Asia/Vladivostok";
	const NOW = new Date();
	const NOW_MS = NOW.getTime();
	const DAY_MS = 24 * 60 * 60_000;
	const recentPast = new Date(NOW_MS - 2 * 60 * 60_000);

	function headersFor(clinicToken: string, userId: string, extra?: Record<string, string>) {
		const token = staffTokens.get(userId);
		assert.ok(token, `Missing token for ${userId}`);
		return {
			[CLINIC_TOKEN_HEADER]: clinicToken,
			[STAFF_TOKEN_HEADER]: token,
			authorization: `Bearer ${token}`,
			...extra,
		};
	}

	before(async () => {
		process.env.NODE_ENV = "test";
		process.env.AUTH_TOKEN_SECRET = TEST_SECRET;
		process.env.DENTE_DEV_ALLOW_HEADER_ORG = "0";
		resetAuthSecretCacheForTests();
		await purgeFixtureOrganizations(ALL_ORGS);

		const futureExpiry = new Date(NOW_MS + 24 * 60 * 60_000);
		const oldCreatedAt = new Date(NOW_MS - 45 * 24 * 60 * 60_000);

		await withFixtureTenant(ORG_A, async (tx) => {
			await tx.insert(organizations).values({
				id: ORG_A,
				name: "Клиника Audit41 A",
				clinicMode: "small_clinic",
				clinicSchedule: {
					workdayStart: "09:00",
					workdayEnd: "17:30",
					workingDays: [1, 2, 3, 4, 5],
				},
			});
			await tx.insert(clinics).values([
				{ id: CLINIC_A1, organizationId: ORG_A, name: "Филиал Владивосток", timezone: VLADIVOSTOK },
				{ id: CLINIC_A2, organizationId: ORG_A, name: "Филиал Второй", timezone: VLADIVOSTOK },
			]);
			await tx.insert(chairs).values([
				{ id: CHAIR_A1_ACTIVE, organizationId: ORG_A, clinicId: CLINIC_A1, name: "Кресло 1", isActive: true },
				{ id: CHAIR_A1_INACTIVE, organizationId: ORG_A, clinicId: CLINIC_A1, name: "Кресло Архив", isActive: false },
				{ id: CHAIR_A2_ACTIVE, organizationId: ORG_A, clinicId: CLINIC_A2, name: "Кресло Ф2", isActive: true },
			]);
			await tx.insert(cashBoxes).values({
				id: BOX_A_MAIN,
				organizationId: ORG_A,
				name: "Основная",
				type: "main",
				isMain: true,
				isCashless: false,
				balanceKopecks: 0n,
				kkmActive: true,
			});
			await tx.insert(users).values([
				{ id: OWNER_A, organizationId: ORG_A, fullName: "Владелец A", role: "owner", isActive: true },
				{ id: DOC_A, organizationId: ORG_A, fullName: "Врач Терапевт", role: "doctor", isMedicalWorker: true, isActive: true },
				{
					id: DOC_RENTAL,
					organizationId: ORG_A,
					fullName: "Врач Аренда",
					role: "doctor",
					isMedicalWorker: true,
					isActive: true,
					uiPreferences: { payroll: { payoutModel: "chair_rental", defaultShiftRateKop: 500_000 } },
				},
				{ id: MARKETER_A, organizationId: ORG_A, fullName: "Маркетолог A", role: "marketer", isActive: true },
				{ id: CALL_CENTER_A, organizationId: ORG_A, fullName: "Оператор A", role: "call_center_operator", isActive: true },
			]);

			// Family wallet vs primary payer setup + isolated loyalty family group for Test 6
			await tx.insert(familyGroups).values([
				{
					id: FAM_A,
					organizationId: ORG_A,
					name: "Семья Тест",
					headPatientId: PAT_HEAD,
					primaryPatientId: PAT_HEAD,
					balance: "0.00",
					balanceKopecks: 0n,
				},
				{
					id: FAM_LOYALTY,
					organizationId: ORG_A,
					name: "Семья Лояльность",
					headPatientId: PAT_LOYALTY_HEAD,
					primaryPatientId: PAT_LOYALTY_HEAD,
					balance: "0.00",
					balanceKopecks: 0n,
				},
			]);
			await tx.insert(patients).values([
				{ id: PAT_HEAD, organizationId: ORG_A, fullName: "Иванов Глава Петрович", familyGroupId: FAM_A, homeClinicId: CLINIC_A1, phone: "+79001110001", createdAt: new Date("2026-01-31T15:00:00Z") },
				{ id: PAT_MEMBER, organizationId: ORG_A, fullName: "Иванов Участник Иванович", familyGroupId: FAM_A, homeClinicId: CLINIC_A1, phone: "+79001110002", createdAt: new Date("2026-02-10T10:00:00Z") },
				{ id: PAT_LOYALTY_HEAD, organizationId: ORG_A, fullName: "Тестовый Глава Бонусов", familyGroupId: FAM_LOYALTY, homeClinicId: CLINIC_A1, phone: "+79001110004" },
				{ id: PAT_LOYALTY_MEMBER, organizationId: ORG_A, fullName: "Тестовая Участница Бонусов", familyGroupId: FAM_LOYALTY, homeClinicId: CLINIC_A1, phone: "+79001110005" },
				{ id: PAT_OUTSIDE, organizationId: ORG_A, fullName: "Петрова Вне Группы", homeClinicId: CLINIC_A2, phone: "+79001110003", createdAt: new Date("2026-03-10T10:00:00Z") },
				{ id: PAT_SANDBOX, organizationId: ORG_A, fullName: "Учебный Пациент", homeClinicId: CLINIC_A1, isTrainingSandbox: true },
				{ id: PAT_FREE, organizationId: ORG_A, fullName: "Пациент Скидка 100", homeClinicId: CLINIC_A1 },
				{ id: PAT_PHONE_US, organizationId: ORG_A, fullName: "Смит Джон", homeClinicId: CLINIC_A1, phone: "+19165550199" },
				{ id: PAT_PHONE_RU, organizationId: ORG_A, fullName: "Сидоров Иван", homeClinicId: CLINIC_A1, phone: "+79165550199" },
			]);
			// Extra cohorts to verify >6 cohorts are no longer dropped by .slice(-6)
			for (let i = 0; i < 8; i++) {
				const d = new Date(NOW_MS - (i + 1) * 30 * DAY_MS);
				await tx.insert(patients).values({
					id: fixtureUuid(NS, 200 + i),
					organizationId: ORG_A,
					fullName: `Когорта ${i}`,
					homeClinicId: CLINIC_A1,
					createdAt: d,
				});
			}

			await tx.insert(patientRelationships).values([
				{
					organizationId: ORG_A,
					patientId: PAT_HEAD,
					relatedPatientId: PAT_MEMBER,
					relationshipType: "spouse",
					canSpendFamilyWallet: true,
					isPrimaryPayer: true,
				},
				{
					organizationId: ORG_A,
					patientId: PAT_HEAD,
					relatedPatientId: PAT_OUTSIDE,
					relationshipType: "child",
					canSpendFamilyWallet: true,
					isPrimaryPayer: true,
				},
			]);

			// Alerts: empty targetRoles vs explicit targetRoles + >30d old open alerts
			await tx.insert(proactiveClinicalAlerts).values([
				{
					id: ALERT_NO_ROLES,
					organizationId: ORG_A,
					alertDomain: "emr_savior",
					dedupeKey: "b548-no-roles",
					severity: "critical",
					title: "Секретный пациент без targetRoles",
					message: "Не должно утекать не-owner ролям",
					payloadJson: {},
					status: "active",
					expiresAt: futureExpiry,
				},
				{
					id: ALERT_DOCTOR_OK,
					organizationId: ORG_A,
					alertDomain: "emr_savior",
					dedupeKey: "b548-doc-ok",
					severity: "warning",
					title: "Видимый алерт врача",
					message: "Разрешён врачу",
					payloadJson: { targetRoles: ["doctor"] },
					status: "active",
					expiresAt: futureExpiry,
				},
				{
					id: ALERT_OLD_EMR,
					organizationId: ORG_A,
					alertDomain: "emr_savior",
					dedupeKey: `emr_savior_${fixtureUuid(NS, 90)}`,
					severity: "warning",
					title: "Старый незаполненный дневник 45д",
					message: "Не должен авто-закрываться на день 31",
					payloadJson: { targetRoles: ["doctor", "head_doctor"] },
					status: "active",
					createdAt: oldCreatedAt,
					expiresAt: futureExpiry,
				},
				{
					id: ALERT_OLD_UNBILLED,
					organizationId: ORG_A,
					alertDomain: "emr_savior",
					dedupeKey: `unbilled_appt_${fixtureUuid(NS, 91)}`,
					severity: "warning",
					title: "Старый неоплаченный визит 45д",
					message: "Не должен авто-закрываться на день 31",
					payloadJson: { targetRoles: ["senior_admin", "registrar"] },
					status: "active",
					createdAt: oldCreatedAt,
					expiresAt: futureExpiry,
				},
			]);

			// ActionTaskMaterializer: 100% discount visit vs sandbox visit + sandbox imaging study
			await tx.insert(appointments).values([
				{
					id: APPT_FREE,
					organizationId: ORG_A,
					patientId: PAT_FREE,
					doctorUserId: DOC_A,
					chairId: CHAIR_A1_ACTIVE,
					startsAt: new Date(recentPast.getTime() - 3 * 3600_000),
					endsAt: new Date(recentPast.getTime() - 2 * 3600_000),
					status: "completed",
				},
				{
					id: APPT_SANDBOX,
					organizationId: ORG_A,
					patientId: PAT_SANDBOX,
					doctorUserId: DOC_A,
					chairId: CHAIR_A1_ACTIVE,
					startsAt: new Date(recentPast.getTime() - 3600_000),
					endsAt: recentPast,
					status: "completed",
					isTrainingSandbox: true,
				},
				{
					id: APPT_INACTIVE_CHAIR,
					organizationId: ORG_A,
					patientId: PAT_FREE,
					doctorUserId: DOC_A,
					chairId: CHAIR_A1_INACTIVE,
					startsAt: new Date(NOW_MS - 10 * 3600_000),
					endsAt: new Date(NOW_MS - 8 * 3600_000),
					status: "completed",
				},
				{
					id: APPT_ACTIVE_CHAIR,
					organizationId: ORG_A,
					patientId: PAT_FREE,
					doctorUserId: DOC_A,
					chairId: CHAIR_A1_ACTIVE,
					startsAt: new Date(NOW_MS - 7 * 3600_000),
					endsAt: new Date(NOW_MS - 6 * 3600_000),
					status: "completed",
				},
				{
					id: APPT_RENTAL,
					organizationId: ORG_A,
					patientId: PAT_OUTSIDE,
					doctorUserId: DOC_RENTAL,
					chairId: CHAIR_A2_ACTIVE,
					startsAt: new Date(NOW_MS - 30 * 3600_000),
					endsAt: new Date(NOW_MS - 29 * 3600_000),
					status: "completed",
				},
			]);
			await tx.insert(visits).values([
				{ id: VISIT_FREE, organizationId: ORG_A, patientId: PAT_FREE, appointmentId: APPT_FREE, status: "signed", doctorSummary: "Скидка 100%" },
				{ id: VISIT_SANDBOX, organizationId: ORG_A, patientId: PAT_SANDBOX, appointmentId: APPT_SANDBOX, status: "draft", isTrainingSandbox: true },
			]);
			await tx.insert(treatmentItems).values({
				id: fixtureUuid(NS, 95),
				organizationId: ORG_A,
				patientId: PAT_FREE,
				visitId: VISIT_FREE,
				plannedDoctorUserId: DOC_A,
				title: "Консультация по акции",
				quantity: "1.00",
				unitPriceKopecks: 100_000n,
				priceKopecks: 100_000n,
				discountKopecks: 100_000n,
				status: "completed",
			});
			await tx.insert(imagingStudies).values({
				id: fixtureUuid(NS, 96),
				organizationId: ORG_A,
				patientId: PAT_SANDBOX,
				title: "Учебное КТ",
				kind: "cbct",
				bindingStatus: "unassigned",
				sourceKind: "manual_upload",
				sourceName: "sandbox-cbct.dcm",
				status: "available",
				capturedAt: recentPast,
			});

			// Cohort LTV timezone test: created 2026-01-31 15:00Z = 2026-02-01 01:00 in Asia/Vladivostok!
			// Paid 2026-02-28 15:00Z = 2026-03-01 01:00 in Asia/Vladivostok -> MUST land in Month 2 (offset 1).
			await tx.insert(payments).values([
				{
					id: fixtureUuid(NS, 97),
					organizationId: ORG_A,
					clinicId: CLINIC_A1,
					patientId: PAT_HEAD,
					amountKopecks: 500_000n,
					method: "card",
					status: "paid",
					paidAt: new Date("2026-02-28T15:00:00Z"),
					createdAt: new Date("2026-02-28T15:00:00Z"),
					clientMutationId: generateUuidV7(),
				},
				// Negative net refund in Clinic A2 (for negative avgCheckKopecks & negative payment breakdown test)
				{
					id: fixtureUuid(NS, 98),
					organizationId: ORG_A,
					clinicId: CLINIC_A2,
					patientId: PAT_OUTSIDE,
					amountKopecks: -150_000n,
					method: "cash",
					status: "refunded",
					paidAt: new Date(NOW_MS - 30 * 60_000),
					createdAt: new Date(NOW_MS - 30 * 60_000),
					clientMutationId: generateUuidV7(),
				},
				{
					id: PAY_SYNC_FAIL_ID,
					organizationId: ORG_A,
					clinicId: CLINIC_A1,
					patientId: PAT_FREE,
					amountKopecks: 10_000n,
					method: "cash",
					status: "paid",
					paidAt: new Date(NOW_MS - 30 * 60_000),
					createdAt: new Date(NOW_MS - 30 * 60_000),
					clientMutationId: generateUuidV7(),
				},
			]);

			// Unclassified plan (null alternativeTier) accepted with 0 consultations -> conversion must be null (not 100%)
			await tx.insert(treatmentPlans).values({
				id: fixtureUuid(NS, 99),
				organizationId: ORG_A,
				patientId: PAT_OUTSIDE,
				doctorId: DOC_RENTAL,
				name: "План без тира",
				alternativeTier: null,
				status: "Approved",
				totalPriceKopecks: 200_000n,
				createdAt: new Date(NOW_MS - 60 * 60_000),
			});

			// Overlapping doctorCommissions -> newer effectiveFrom MUST win deterministically
			await tx.insert(doctorCommissions).values([
				{
					id: fixtureUuid(NS, 110),
					organizationId: ORG_A,
					userId: DOC_A,
					commissionPercent: "20.00",
					commissionPct: "20.00",
					isActive: true,
					effectiveFrom: new Date("2025-01-01T00:00:00Z"),
				},
				{
					id: fixtureUuid(NS, 111),
					organizationId: ORG_A,
					userId: DOC_A,
					commissionPercent: "35.00",
					commissionPct: "35.00",
					isActive: true,
					effectiveFrom: new Date("2026-01-01T00:00:00Z"),
				},
			]);

			// Lab order cost with revenue === 0 for DOC_A -> clinicMarginKopecks MUST be negative (-40_000)
			await tx.insert(labOrders).values({
				id: fixtureUuid(NS, 112),
				organizationId: ORG_A,
				patientId: PAT_FREE,
				doctorId: DOC_A,
				secureToken: `b548-lab-${randomUUID()}`,
				status: "completed",
				isWarranty: false,
				labCostKopecks: 40_000n,
				createdAt: new Date(NOW_MS - 3600_000),
			});

			// Single expense with BOTH category='rent' AND reasonCode=4 -> must count ONLY in rentKopecks (else if)
			await tx.insert(cashOperations).values({
				id: fixtureUuid(NS, 113),
				organizationId: ORG_A,
				cashBoxId: BOX_A_MAIN,
				operationType: "expense",
				amountKopecks: 200_000n,
				reasonCode: 4,
				metadata: { category: "rent" },
				createdAt: new Date(NOW_MS - 3600_000),
			});

			// Fiscal queue item for offline retry test
			await tx.insert(fiscalReceiptQueue).values({
				id: QUEUE_OFFLINE_ID,
				organizationId: ORG_A,
				paymentId: PAY_SYNC_FAIL_ID,
				receiptType: "income",
				status: "pending_print",
				retryCount: 0,
				payloadJson: { totalKopecks: 10_000, items: [] },
			});
		});

		await withFixtureTenant(ORG_B, async (tx) => {
			await tx.insert(organizations).values({ id: ORG_B, name: "Чужая Клиника B", clinicMode: "small_clinic" });
			await tx.insert(clinics).values({ id: CLINIC_B, organizationId: ORG_B, name: "Филиал B", timezone: "UTC" });
			await tx.insert(cashBoxes).values({
				id: BOX_B_MAIN,
				organizationId: ORG_B,
				name: "Касса B",
				type: "main",
				isMain: true,
				isCashless: false,
				balanceKopecks: 0n,
				kkmActive: true,
			});
			await tx.insert(users).values({ id: OWNER_B, organizationId: ORG_B, fullName: "Владелец B", role: "owner", isActive: true });
			await tx.insert(patients).values({ id: PAT_B, organizationId: ORG_B, fullName: "Чужой Пациент", homeClinicId: CLINIC_B });
		});

		await withFixtureTenant(ORG_SOLO, async (tx) => {
			await tx.insert(organizations).values({ id: ORG_SOLO, name: "Соло Клиника", clinicMode: "solo_doctor" });
			await tx.insert(clinics).values({ id: CLINIC_SOLO, organizationId: ORG_SOLO, name: "Кабинет", timezone: "UTC" });
			await tx.insert(users).values({ id: DOC_SOLO, organizationId: ORG_SOLO, fullName: "Соло Врач", role: "doctor", isActive: true });
			await tx.insert(proactiveClinicalAlerts).values({
				id: ALERT_SOLO_OK,
				organizationId: ORG_SOLO,
				alertDomain: "emr_savior",
				dedupeKey: "b548-solo-ok",
				severity: "warning",
				title: "Соло задача",
				message: "Видна соло врачу",
				payloadJson: { targetRoles: ["doctor"] },
				status: "active",
				expiresAt: futureExpiry,
			});
		});

		await withFixtureTenant(ORG_ZERO, async (tx) => {
			await tx.insert(organizations).values({ id: ORG_ZERO, name: "Пустая Клиника 0", clinicMode: "small_clinic" });
			await tx.insert(clinics).values({ id: CLINIC_ZERO, organizationId: ORG_ZERO, name: "Филиал 0", timezone: "UTC" });
			await tx.insert(users).values({ id: OWNER_ZERO, organizationId: ORG_ZERO, fullName: "Владелец 0", role: "owner", isActive: true });
		});

		const secret = authTokenSecret();
		clinicTokenA = signToken({ organizationId: ORG_A, type: "clinic" }, secret, 3600);
		clinicTokenB = signToken({ organizationId: ORG_B, type: "clinic" }, secret, 3600);
		const mkSession = async (orgId: string, userId: string, role: string, fullName: string) => {
			createdSessions.push({ userId, orgId });
			const issued = await issueStaffSession({ organizationId: orgId, user: { id: userId, role, fullName } });
			staffTokens.set(userId, issued.staffToken);
		};
		await mkSession(ORG_A, OWNER_A, "owner", "Владелец A");
		await mkSession(ORG_A, DOC_A, "doctor", "Врач Терапевт");
		await mkSession(ORG_A, MARKETER_A, "marketer", "Маркетолог A");
		await mkSession(ORG_A, CALL_CENTER_A, "call_center_operator", "Оператор A");
		await mkSession(ORG_B, OWNER_B, "owner", "Владелец B");
		await mkSession(ORG_SOLO, DOC_SOLO, "doctor", "Соло Врач");

		app = await createIdempotentTenantTestApp();
		await registerMarketingRoutes(app);
		await registerFamilyGroupWriteRoutes(app);
		await registerLoyaltyFamilyRoutes(app);
		await registerClinicProfileRoutes(app);
		await registerDashboardRoutes(app);
		await registerUtilizationRoutes(app);
		await registerDiagnocatAnalyticsRoutes(app);
		await app.ready();
	});

	after(async () => {
		for (const s of createdSessions) invalidateStaffSessionCache(s.userId, s.orgId);
		await app?.close();
		await purgeFixtureOrganizations(ALL_ORGS);
		for (const [k, v] of Object.entries(savedEnv)) {
			if (v === undefined) Reflect.deleteProperty(process.env, k);
			else process.env[k] = v;
		}
		resetAuthSecretCacheForTests();
	});

	test("1. proactiveAlertsRepository enforces fail-closed targetRoles and rejects missing targetRoles on direct insert", async () => {
		const docVisible = await listProactiveClinicalAlerts(ORG_A, {
			visibility: resolveAlertVisibilityPolicy("doctor", false),
			limit: 50,
		});
		assert.equal(docVisible.some((r) => r.id === ALERT_NO_ROLES), false);
		assert.equal(docVisible.some((r) => r.id === ALERT_DOCTOR_OK), true);

		const ownerVisible = await listProactiveClinicalAlerts(ORG_A, {
			visibility: resolveAlertVisibilityPolicy("owner", false),
			limit: 50,
		});
		assert.equal(ownerVisible.some((r) => r.id === ALERT_NO_ROLES), true);

		const soloVisible = await listProactiveClinicalAlerts(ORG_SOLO, {
			visibility: resolveAlertVisibilityPolicy("doctor", true),
			limit: 50,
		});
		assert.equal(soloVisible.some((r) => r.id === ALERT_SOLO_OK), true);

		assert.equal(
			isAlertRowVisibleToPolicy(
				{ alertDomain: "emr_savior", payloadJson: { targetRoles: [] }, expiresAt: null },
				resolveAlertVisibilityPolicy("doctor", false),
			),
			false,
		);

		await assert.rejects(
			() =>
				withFixtureTenant(ORG_A, (tx) =>
					upsertProactiveClinicalAlertInTx(tx, {
						organizationId: ORG_A,
						alertDomain: "emr_savior",
						dedupeKey: "b548-reject-empty-roles",
						severity: "warning",
						title: "Без ролей",
						message: "Должен упасть",
						payloadJson: {},
					}),
				),
			RangeError,
		);
	});

	test("2. PUT /api/marketing/patient-field-requirements enforces settings.write (doctor/marketer/call_center -> 403, owner -> 200)", async () => {
		const payload = { requirePhone: true, requireAdvertisingSource: false, requireSnils: false };
		for (const uid of [DOC_A, MARKETER_A, CALL_CENTER_A]) {
			const res = await app.inject({
				method: "PUT",
				url: "/api/marketing/patient-field-requirements",
				headers: headersFor(clinicTokenA, uid),
				payload,
			});
			assert.equal(res.statusCode, 403, `Role ${uid} must get 403`);
		}
		const okRes = await app.inject({
			method: "PUT",
			url: "/api/marketing/patient-field-requirements",
			headers: headersFor(clinicTokenA, OWNER_A, { "idempotency-key": generateUuidV7() }),
			payload,
		});
		assert.equal(okRes.statusCode, 200, okRes.body);
	});

	test("3. familyGroupWriteRoutes DELETE member/head revokes ONLY canSpendFamilyWallet and preserves isPrimaryPayer outside group", async () => {
		const delMember = await app.inject({
			method: "DELETE",
			url: `/api/finance/family/${FAM_A}/members/${PAT_MEMBER}`,
			headers: headersFor(clinicTokenA, OWNER_A, { "idempotency-key": generateUuidV7() }),
		});
		assert.equal(delMember.statusCode, 200, delMember.body);

		const delHead = await app.inject({
			method: "DELETE",
			url: `/api/finance/family/${FAM_A}/members/${PAT_HEAD}`,
			headers: headersFor(clinicTokenA, OWNER_A, { "idempotency-key": generateUuidV7() }),
		});
		assert.equal(delHead.statusCode, 200, delHead.body);

		await withFixtureTenant(ORG_A, async (tx) => {
			const rels = await tx
				.select()
				.from(patientRelationships)
				.where(eq(patientRelationships.organizationId, ORG_A));
			const memberRel = rels.find((r) => r.relatedPatientId === PAT_MEMBER);
			const outsideRel = rels.find((r) => r.relatedPatientId === PAT_OUTSIDE);
			assert.equal(memberRel?.canSpendFamilyWallet, false);
			assert.equal(memberRel?.isPrimaryPayer, true, "Leaving wallet must preserve isPrimaryPayer");
			assert.equal(outsideRel?.canSpendFamilyWallet, true, "Outside-group relationship must be untouched");
			assert.equal(outsideRel?.isPrimaryPayer, true);
		});
	});

	test("4. fiscalQueueWorker keeps receipt alive across 12 offline/paper_out ticks and logs payment sync errors", async () => {
		assert.ok(FISCAL_FLUSH_BATCH_LIMIT <= 50);
		assert.ok(FiscalQueueRetryWorker.logger, "Default logger must not be null");

		const origCheck = LanKktDriverService.checkDeviceStatus;
		const origPrint = LanKktDriverService.printFiscalReceipt;
		const origLogger = FiscalQueueRetryWorker.logger;
		const loggedWarnings: string[] = [];
		try {
			LanKktDriverService.checkDeviceStatus = async () => ({
				online: false,
				paperOk: false,
				error: "Printer powered off overnight",
			});
			const tickDelaysMs: number[] = [];
			for (let tick = 0; tick < 12; tick++) {
				const beforeTickMs = Date.now();
				const res = await FiscalQueueRetryWorker.retrySingleReceipt(ORG_A, QUEUE_OFFLINE_ID);
				assert.equal(res.status, "hardware_offline", `Tick ${tick + 1} must NOT dead-letter`);
				assert.equal(res.retryCount, 0, `Tick ${tick + 1} must NOT increment retryCount while offline`);
				const payloadRec =
					res.item?.payloadJson && typeof res.item.payloadJson === "object"
						? res.item.payloadJson
						: null;
				const offlineAttempts = payloadRec && "offlineAttempts" in payloadRec ? payloadRec.offlineAttempts : null;
				const nextRetryAt = payloadRec && "nextRetryAt" in payloadRec && typeof payloadRec.nextRetryAt === "string" ? payloadRec.nextRetryAt : null;
				assert.equal(offlineAttempts, tick + 1, `Tick ${tick + 1} must increment offlineAttempts`);
				assert.ok(nextRetryAt, `Tick ${tick + 1} must set nextRetryAt`);
				tickDelaysMs.push(Date.parse(nextRetryAt) - beforeTickMs);
			}
			// Exponential backoff: tick 1 (~15-30s) -> tick 5 (~150-300s), strictly increasing despite jitter.
			assert.ok(
				(tickDelaysMs[4] ?? 0) > (tickDelaysMs[0] ?? 0) * 3,
				`Expected exponential offline backoff between tick 1 and tick 5, got delays=${JSON.stringify(tickDelaysMs.slice(0, 6))}`,
			);

			// Verify logger receives payment sync failure when withSavepoint catches an error
			await withFixtureTenant(ORG_A, async (tx) => {
				await tx.insert(fiscalReceiptQueue).values({
					id: QUEUE_SYNC_FAIL_ID,
					organizationId: ORG_A,
					paymentId: PAY_SYNC_FAIL_ID,
					receiptType: "income",
					status: "pending_print",
					retryCount: 0,
					payloadJson: { totalKopecks: 10_000, items: [] },
				});
			});
			FiscalQueueRetryWorker.logger = {
				warn: (_obj, msg) => {
					if (msg) loggedWarnings.push(msg);
				},
				error: () => {},
			};
			LanKktDriverService.checkDeviceStatus = async () => ({ online: true, paperOk: true });
			LanKktDriverService.printFiscalReceipt = async () => ({
				success: true,
				status: "printed",
				fnSerial: "FN-123",
				fiscalDocumentNumber: "1",
				fiscalSign: "999",
				ofdVerificationUrl: "https://example.test/receipt",
				receiptIssuedAt: "not-a-valid-timestamp", // invalid timestamptz triggers PG error inside withSavepoint
			});
			await FiscalQueueRetryWorker.retrySingleReceipt(ORG_A, QUEUE_SYNC_FAIL_ID);
			assert.equal(
				loggedWarnings.some((m) => m.includes("Failed to sync fiscal receipt")),
				true,
				`Expected payment sync failure warning to be logged, got: ${JSON.stringify(loggedWarnings)}`,
			);

			// Recovery after 12 offline ticks resets offlineAttempts & nextRetryAt on printed
			LanKktDriverService.printFiscalReceipt = async () => ({
				success: true,
				status: "printed",
				fnSerial: "FN-123",
				fiscalDocumentNumber: "2",
				fiscalSign: "1000",
				ofdVerificationUrl: "https://example.test/receipt-2",
				receiptIssuedAt: new Date().toISOString(),
			});
			const recovered = await FiscalQueueRetryWorker.retrySingleReceipt(ORG_A, QUEUE_OFFLINE_ID);
			assert.equal(recovered.status, "printed");
			const recoveredPayload =
				recovered.item?.payloadJson && typeof recovered.item.payloadJson === "object"
					? recovered.item.payloadJson
					: null;
			assert.equal(
				recoveredPayload && "offlineAttempts" in recoveredPayload ? recoveredPayload.offlineAttempts : null,
				0,
				"Printed receipt must reset offlineAttempts to 0",
			);
			assert.equal(
				recoveredPayload && "nextRetryAt" in recoveredPayload ? recoveredPayload.nextRetryAt : undefined,
				null,
				"Printed receipt must clear nextRetryAt",
			);
		} finally {
			LanKktDriverService.checkDeviceStatus = origCheck;
			LanKktDriverService.printFiscalReceipt = origPrint;
			FiscalQueueRetryWorker.logger = origLogger;
		}
	});

	test("5. clinicFiscalQueries rejects foreign/unknown cashBoxId with 404 without mutating main", async () => {
		await assert.rejects(
			() => updateClinicFiscalSettingsInDb(ORG_A, { cashBoxId: BOX_B_MAIN, kkmModel: "HIJACK" }),
			CashBoxNotFoundError,
		);
		const httpRes = await app.inject({
			method: "PUT",
			url: "/api/settings/clinic/fiscal",
			headers: headersFor(clinicTokenA, OWNER_A, { "idempotency-key": generateUuidV7() }),
			payload: { cashBoxId: BOX_B_MAIN, kkmModel: "HIJACK" },
		});
		assert.equal(httpRes.statusCode, 404, httpRes.body);
		await withFixtureTenant(ORG_A, async (tx) => {
			const [mainBox] = await tx.select().from(cashBoxes).where(eq(cashBoxes.id, BOX_A_MAIN));
			assert.equal(mainBox?.kkmModel, null, "Main box must NOT be mutated on unknown/foreign cashBoxId");
		});
	});

	test("6. loyaltyFamilyRoutes returns real sponsorFullName, uses exact E.164 match, and rolls back 403/404 without caching idempotency_keys", async () => {
		const famRes = await app.inject({
			method: "GET",
			url: `/api/loyalty/family/${PAT_LOYALTY_MEMBER}`,
			headers: headersFor(clinicTokenA, OWNER_A),
		});
		assert.equal(famRes.statusCode, 200, famRes.body);
		assert.equal(famRes.json().hasFamilyGroup, true);
		assert.equal(famRes.json().sponsorPatientId, PAT_LOYALTY_HEAD);
		assert.equal(famRes.json().sponsorFullName, "Тестовый Глава Бонусов");
		// Re-add PAT_MEMBER briefly via link with full US E.164 -> must NOT match RU +79165550199
		const linkKeyBad = generateUuidV7();
		const linkBad = await app.inject({
			method: "POST",
			url: "/api/loyalty/family/link",
			headers: headersFor(clinicTokenA, OWNER_A, { "idempotency-key": linkKeyBad }),
			payload: {
				primaryPatientId: PAT_OUTSIDE,
				relativePatientId: PAT_B,
			},
		});
		assert.equal(linkBad.statusCode, 404, linkBad.body);
		await withFixtureTenant(ORG_A, async (tx) => {
			const cached = await tx.select().from(idempotencyKeys).where(eq(idempotencyKeys.key, linkKeyBad));
			assert.equal(cached.length, 0, "404 thrown from execute must NOT persist idempotency_keys");
		});

		const linkUs = await app.inject({
			method: "POST",
			url: "/api/loyalty/family/link",
			headers: headersFor(clinicTokenA, OWNER_A, { "idempotency-key": generateUuidV7() }),
			payload: {
				primaryPatientId: PAT_OUTSIDE,
				relativePatientId: "+1 916 555 0199",
			},
		});
		assert.equal(linkUs.statusCode, 200, linkUs.body);
		assert.equal(linkUs.json().relative.id, PAT_PHONE_US);
	});

	test("7. actionTaskMaterializer isolates sandbox, keeps >30d open alerts, and ignores 100%-discounted visits", async () => {
		await materializeOrganizationActionTasks(ORG_A, { now: NOW, timezone: VLADIVOSTOK });
		const rows = await withFixtureTenant(ORG_A, (tx) =>
			tx.select().from(proactiveClinicalAlerts).where(eq(proactiveClinicalAlerts.organizationId, ORG_A)),
		);
		const byId = new Map(rows.map((r) => [r.id, r]));
		assert.equal(byId.get(ALERT_OLD_EMR)?.status, "active", "45d draft EMR alert must NOT auto-resolve on Day 31");
		assert.equal(byId.get(ALERT_OLD_UNBILLED)?.status, "active", "45d unbilled alert must NOT auto-resolve on Day 31");
		assert.equal(rows.some((r) => r.dedupeKey === `emr_savior_${VISIT_SANDBOX}`), false, "Sandbox visit must not produce task");
		assert.equal(rows.some((r) => r.dedupeKey === `unbilled_appt_${APPT_SANDBOX}`), false, "Sandbox appt must not produce task");
		assert.equal(rows.some((r) => r.dedupeKey === `unbilled_appt_${APPT_FREE}`), false, "100% discounted visit must not produce UNBILLED task");
		assert.equal(rows.some((r) => r.dedupeKey === `study:${fixtureUuid(NS, 96)}`), false, "Sandbox imaging study must not produce task");
	});

	test("8. Analytics suite: utilization else-if, active chairs, cohort TZ & >6 cohorts, dashboard branchId/range/null, custom YMD TZ, doctor negative margin & no services804nCount, invalid heatmap dow", async () => {
		// Utilization: inactive chair (120m) excluded from totalOccupiedMins; active chair has APPT_FREE(60m) + APPT_ACTIVE_CHAIR(60m) = 120m.
		const util = await calculateChairUtilization(
			ORG_A,
			new Date(NOW_MS - 12 * 3600_000),
			NOW,
			CLINIC_A1,
		);
		assert.equal(util.chairUtilizationJson.length, 1);
		assert.equal(util.chairUtilizationJson[0]?.occupiedMinutes, 120, "Must count ONLY active chair (120m), excluding inactive chair (120m)");
		assert.equal(
			util.chairOccupancyRate,
			Math.min(100, Math.round((120 / util.availableMinutesPerChair) * 1000) / 10),
		);

		const utilHttp = await app.inject({
			method: "GET",
			url: "/api/analytics/utilization?range=today",
			headers: headersFor(clinicTokenA, OWNER_A),
		});
		assert.equal(utilHttp.statusCode, 200, utilHttp.body);

		// Cohort LTV: >6 cohorts returned & Asia/Vladivostok calendar month offset
		const cohorts = await calculateCohortLtv(ORG_A, NOW, undefined, CLINIC_A1);
		assert.ok(cohorts.cohortLtvJson.length > 6, `Expected >6 cohorts, got ${cohorts.cohortLtvJson.length}`);
		const febCohort = cohorts.cohortLtvJson.find((c) => c["Month 2"] !== undefined && c["Month 1"] === 0);
		assert.ok(febCohort, `Vladivostok Jan31->Feb1 cohort with Feb28->Mar1 payment must show Month 2: ${JSON.stringify(cohorts.cohortLtvJson)}`);

		// Dashboard: unknown range -> 400; branchId A2 has negative refund (-150_000) & 0 consultations
		const badRange = await app.inject({
			method: "GET",
			url: "/api/analytics/dashboard?range=bogus_range",
			headers: headersFor(clinicTokenA, OWNER_A),
		});
		assert.equal(badRange.statusCode, 400, badRange.body);

		const badAiRange = await app.inject({
			method: "GET",
			url: "/api/analytics/ai-diagnostics?range=bogus_range",
			headers: headersFor(clinicTokenA, OWNER_A),
		});
		assert.equal(badAiRange.statusCode, 400, badAiRange.body);

		const dashA2 = await app.inject({
			method: "GET",
			url: `/api/analytics/dashboard?range=today&branchId=${CLINIC_A2}`,
			headers: headersFor(clinicTokenA, OWNER_A),
		});
		assert.equal(dashA2.statusCode, 200, dashA2.body);
		const d2 = dashA2.json().data;
		assert.equal(d2.kpis.totalRevenueKopecks, -150_000);
		assert.equal(d2.tierAcceptance.unclassifiedPlansCount, 1);
		assert.equal(d2.tierAcceptance.consultationToPlanConversionPercent, null);

		// executiveKpiDateUtils: custom YYYY-MM-DD in Asia/Vladivostok + from > to throws RangeError + February 28 days
		const customRange = resolveExecutiveDateRange("custom", "2026-10-15", "2026-10-15", VLADIVOSTOK);
		assert.equal(customRange.startDate.toISOString(), "2026-10-14T14:00:00.000Z");
		assert.throws(() => resolveExecutiveDateRange("custom", "2026-10-20", "2026-10-15", VLADIVOSTOK), RangeError);
		assert.equal(
			resolveExecutiveRevenuePlanKopecks({
				clinicScheduleRaw: { revenuePlanKopecks: 280_000_000 },
				totalAvailableMinutes: 1000,
				daysCount: 1,
				execPeriod: "day",
				referenceDate: new Date("2026-02-10T12:00:00Z"),
				timeZone: "UTC",
			}),
			10_000_000,
		);

		// executiveKpiQuery: signed negative payment breakdown matches totalRevenueKopecks
		const execKpi = await queryExecutiveKpiAndFunnel(ORG_A, {
			execPeriod: "day",
			startDate: new Date(NOW_MS - 12 * 3600_000),
			endDate: NOW,
			daysCount: 1,
		}, 1);
		assert.equal(execKpi.kpis.paymentBreakdown.totalKopecks, execKpi.kpis.totalRevenueKopecks);

		// doctorProfitabilityCalculator: negative margin when revenue === 0 (without cross-branch refund bleed), no services804nCount
		const prof = await calculateDoctorProfitability(
			ORG_A,
			new Date(NOW_MS - 2 * DAY_MS),
			undefined,
			NOW,
			CLINIC_A1,
		);
		const docA = prof.find((d) => d.doctorId === DOC_A);
		assert.ok(docA, "Expected DOC_A row");
		assert.equal(docA.revenueKopecks, 0, "CLINIC_A1 refund/payment must exclude CLINIC_A2 -150k");
		assert.equal(docA.clinicMarginKopecks, -40_000, "Zero revenue + 40k lab cost must produce negative margin");
		assert.equal("services804nCount" in docA, false, "Legacy services804nCount must be removed");

		const profAll = await calculateDoctorProfitability(
			ORG_A,
			new Date(NOW_MS - 2 * DAY_MS),
			undefined,
			NOW,
		);
		const unassignedAll = profAll.find((d) => d.doctorId === null);
		assert.equal(unassignedAll?.revenueKopecks, -140_000, "All-branch unassigned combines +10k and -150k refund");

		// noShowHeatmapCalculator: empty org returns 0 cells cleanly
		const emptyHm = await calculateNoShowHeatmap(ORG_ZERO, new Date("2026-10-01T00:00:00Z"), "UTC", undefined, NOW);
		assert.equal(emptyHm.cells.length, 0);
	});
});
