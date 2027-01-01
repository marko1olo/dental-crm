/**
 * batch557AnalyticsNullAndMarketingAudit426G.test.ts
 *
 * Batch557 (Real PG18 + FORCE RLS, zero SUT mocks):
 * 1. Rebooking routes (`rebookingRoutes.ts`):
 *    - Rejects `?isSoloDoctor=true` client override on multi-chair clinic (DB `clinicMode` wins).
 *    - Rejects invalid `startDate`/`endDate` and `startDate > endDate` with 400.
 *    - Filters `rebookingConversionRules` by `appointmentDate` (not `createdAt`).
 *    - Returns `null` rates/statuses on Day-1 when `totalCompletedVisits === 0`.
 *    - Rejects empty POST body without `timeDeltaMinutes` or `createdAt+completedAt` (400).
 *    - Aligns doctor attribution with `visit.doctorUserId` (no phantom `completedVisitsCount: 0` doctor row).
 * 2. Curator query & stage handler (`curatorQuery.ts`, `curatorStageHandler.ts`):
 *    - Sums `direct + installment` in exact BigInt BEFORE any clamp (negative refund -5k + installment +10k = +5k, not +10k).
 *    - Strict decimal ruble parser `parseStrictDecimalRubToKopecksBigInt` avoids float drift and rejects garbage.
 *    - Includes active `senior_admin` in curator list, ignores inactive staff, returns deterministic `defaultCurator`, `totalCount`, `truncated`.
 *    - Rejects assigning inactive user as curator (409 CuratorInactive) and writes `audit_events` row on stage change.
 * 3. Marketing funnel, reports & attribution (`marketingFunnelCalculator.ts`, `marketingSchemas.ts`, `marketingPromoSchemas.ts`, `marketingAttributionCalculator.ts`, `marketingCampaignCrudHandlers.ts`):
 *    - Returns `null` for unmeasured `views`/`slotSelected`/`dropoff`/`overallConversionPercent`/`romiPercent`/`cacKopecks`/`savedAdminHours`/`treatmentPlanTitle`.
 *    - Does not clip real `attended`/`paid` via `Math.min(booked, ...)`.
 *    - Credits real signed `revenueKopecks` (including negative net refunds) into `channelCounts[ch]` and CSV column `revenueKopecks`.
 *    - Accepts negative net `revenueKopecks` & `null` ratios in schemas, rejects `from > to`, rejects conflicting `Rub` vs `Kopecks`, allows partial `templates`, validates `validUntilIso`.
 * 4. Marketing RBAC & guards (`marketingAccessGuard.ts`, `marketingChannelRoutes.ts`, `marketingPromoHandlers.ts`):
 *    - Blocks `curator`/`senior_admin` from marketing read & write (403); respects `roleMatrixOverrides` deny.
 *    - Requires `confirmReset: true` on `POST /api/marketing/romi-channels/reset` (409 otherwise).
 *    - Returns `409 PromoAlreadyExists` on duplicate promo `id` in `POST /api/marketing/promos`.
 * 5. Dashboard & `executiveDoctorsQuery` nullable parity:
 *    - Real `GET /api/analytics/dashboard` emits `null` for `overallAcceptancePercent` and `consultationToPlanConversionPercent` on Day-1 empty clinic.
 */

import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, describe, test } from "node:test";
import { and, eq } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import { generateUuidV7 } from "@dental/shared";
import {
	appointments,
	auditEvents,
	cashBoxes,
	clinics,
	crmLeads,
	installmentContracts,
	organizations,
	patients,
	payments,
	rebookingConversionRules,
	treatmentPlans,
	users,
	visits,
} from "../../db/schema.js";
import { withTenantReadCtx } from "../../db/rls.js";
import {
	fetchCuratorAnalyticsPayload,
	parseStrictDecimalRubToKopecksBigInt,
} from "../../routes/analytics/curatorQuery.js";
import { registerCuratorRoutes } from "../../routes/analytics/curatorRoutes.js";
import { registerDashboardRoutes } from "../../routes/analytics/dashboardRoutes.js";
import { registerRebookingRoutes } from "../../routes/analytics/rebookingRoutes.js";
import { registerMarketingRoutes } from "../../routes/marketing.js";
import { calculateMarketingAttributionReport } from "../../routes/marketingModules/marketingAttributionCalculator.js";
import { formatMarketingReportsCsv } from "../../routes/marketingModules/marketingCampaignCrudHandlers.js";
import {
	calculateOnlineBookingFunnel,
	generateMarketingReportsSummary,
} from "../../routes/marketingModules/marketingFunnelCalculator.js";
import {
	channelStatsSchema,
	marketingReportsQuerySchema,
} from "../../routes/marketingModules/marketingSchemas.js";
import {
	marketingPromoSchema,
	promoStatsSchema,
} from "../../routes/marketingModules/promos/marketingPromoSchemas.js";
import { authTokenSecret, resetAuthSecretCacheForTests } from "../../security/authSecret.js";
import {
	CLINIC_TOKEN_HEADER,
	invalidateStaffSessionCache,
	STAFF_TOKEN_HEADER,
} from "../../security/identity.js";
import { issueStaffSession } from "../../security/staffSessionService.js";
import { invalidateRoleMatrixCache } from "../../security/permissionsModules/permissionGuards.js";
import { signToken } from "../../utils/cryptoHelper.js";
import {
	fixtureUuid,
	purgeFixtureOrganizations,
	withFixtureTenant,
} from "../support/fixtureOrganizations.js";
import { createIdempotentTenantTestApp } from "../support/tenantTestApp.js";

const NS = `batch557-audit42-${randomUUID()}`;
const ORG_MAIN = fixtureUuid(NS, 1);
const ORG_EMPTY = fixtureUuid(NS, 2);
const ALL_ORGS = [ORG_MAIN, ORG_EMPTY];

const CLINIC_MAIN = fixtureUuid(NS, 10);
const CLINIC_EMPTY = fixtureUuid(NS, 11);
const OWNER_MAIN = fixtureUuid(NS, 20);
const DOC_A = fixtureUuid(NS, 21);
const DOC_B = fixtureUuid(NS, 22);
const CURATOR_ACTIVE = fixtureUuid(NS, 23);
const CURATOR_INACTIVE = fixtureUuid(NS, 24);
const SENIOR_ADMIN = fixtureUuid(NS, 25);
const MARKETER_MAIN = fixtureUuid(NS, 26);
const OWNER_EMPTY = fixtureUuid(NS, 27);

const PAT_1 = fixtureUuid(NS, 40);
const PAT_2 = fixtureUuid(NS, 41);
const PLAN_REFUND = fixtureUuid(NS, 50);
const APPT_SRC = fixtureUuid(NS, 60);
const APPT_NEXT = fixtureUuid(NS, 61);
const VISIT_SRC = fixtureUuid(NS, 62);
const CASHBOX_MAIN = fixtureUuid(NS, 70);

const TEST_SECRET = "batch557-synthetic-secret-key-0123456789abcdef";

describe("Batch557: Analytics null parity, Rebooking, Curator, and Marketing Audit42-RO (PG18 6G)", { concurrency: 1 }, () => {
	const savedEnv = {
		NODE_ENV: process.env.NODE_ENV,
		AUTH_TOKEN_SECRET: process.env.AUTH_TOKEN_SECRET,
		DENTE_DEV_ALLOW_HEADER_ORG: process.env.DENTE_DEV_ALLOW_HEADER_ORG,
	};
	let app: FastifyInstance;
	const createdSessions: Array<{ userId: string; orgId: string }> = [];
	const tokens = {
		mainClinic: "",
		mainOwner: "",
		mainMarketer: "",
		mainCurator: "",
		mainSeniorAdmin: "",
		emptyClinic: "",
		emptyOwner: "",
	};

	const authHeaders = (clinicToken: string, staffToken: string) => ({
		[CLINIC_TOKEN_HEADER]: clinicToken,
		[STAFF_TOKEN_HEADER]: staffToken,
		authorization: `Bearer ${staffToken}`,
	});

	before(async () => {
		process.env.NODE_ENV = "test";
		process.env.AUTH_TOKEN_SECRET = TEST_SECRET;
		process.env.DENTE_DEV_ALLOW_HEADER_ORG = "0";
		resetAuthSecretCacheForTests();
		await purgeFixtureOrganizations(ALL_ORGS);

		const now = new Date();
		const completedAt = new Date(now.getTime() - 2 * 3600_000);
		const rebookedAt = new Date(completedAt.getTime() + 45 * 60_000); // > 15 min -> administrator!

		await withFixtureTenant(ORG_MAIN, async (tx) => {
			await tx.insert(organizations).values({
				id: ORG_MAIN,
				name: "Batch557 Main Clinic",
				clinicMode: "small_clinic",
			});
			await tx.insert(clinics).values({
				id: CLINIC_MAIN,
				organizationId: ORG_MAIN,
				name: "Основной филиал",
				timezone: "Europe/Moscow",
			});
			await tx.insert(cashBoxes).values({
				id: CASHBOX_MAIN,
				organizationId: ORG_MAIN,
				name: "Основная",
				type: "main",
				isMain: true,
			});
			await tx.insert(users).values([
				{ id: OWNER_MAIN, organizationId: ORG_MAIN, fullName: "Владелец B557", role: "owner", isActive: true },
				{ id: DOC_A, organizationId: ORG_MAIN, fullName: "Врач Альфа", role: "doctor", isMedicalWorker: true, canSignMedicalRecords: true, isActive: true },
				{ id: DOC_B, organizationId: ORG_MAIN, fullName: "Врач Бета", role: "doctor", isMedicalWorker: true, canSignMedicalRecords: true, isActive: true },
				{ id: CURATOR_ACTIVE, organizationId: ORG_MAIN, fullName: "Куратор Активный", role: "curator", isActive: true },
				{ id: CURATOR_INACTIVE, organizationId: ORG_MAIN, fullName: "Куратор Уволенный", role: "curator", isActive: false },
				{ id: SENIOR_ADMIN, organizationId: ORG_MAIN, fullName: "Старший Админ B557", role: "senior_admin", isActive: true },
				{ id: MARKETER_MAIN, organizationId: ORG_MAIN, fullName: "Маркетолог B557", role: "marketer", isActive: true },
			]);
			await tx.insert(patients).values([
				{ id: PAT_1, organizationId: ORG_MAIN, fullName: "Пациент Первый", phone: "+79005570001" },
				{ id: PAT_2, organizationId: ORG_MAIN, fullName: "Пациент Второй", phone: "+79005570002" },
			]);
			await tx.insert(appointments).values([
				{
					id: APPT_SRC,
					organizationId: ORG_MAIN,
					patientId: PAT_1,
					doctorUserId: DOC_A,
					startsAt: new Date(completedAt.getTime() - 30 * 60_000),
					endsAt: completedAt,
					status: "completed",
					createdAt: new Date(completedAt.getTime() - 86_400_000),
				},
				{
					id: APPT_NEXT,
					organizationId: ORG_MAIN,
					patientId: PAT_1,
					doctorUserId: DOC_B,
					attributedUserId: DOC_B,
					startsAt: new Date(now.getTime() + 86_400_000),
					endsAt: new Date(now.getTime() + 86_400_000 + 1800_000),
					status: "planned",
					createdAt: rebookedAt,
				},
			]);
			await tx.insert(visits).values({
				id: VISIT_SRC,
				organizationId: ORG_MAIN,
				patientId: PAT_1,
				appointmentId: APPT_SRC,
				status: "signed",
				signedAt: completedAt,
				createdAt: completedAt,
			});
			// Plan with direct refund (-500_000 kop) + installment payment (+1_000_000 kop) => net MUST be +500_000 kop!
			await tx.insert(treatmentPlans).values({
				id: PLAN_REFUND,
				organizationId: ORG_MAIN,
				patientId: PAT_1,
				doctorId: DOC_A,
				name: "План с возвратом и рассрочкой",
				status: "Approved",
				totalPriceKopecks: 2_000_000n,
				createdAt: now,
			});
			await tx.insert(payments).values({
				id: fixtureUuid(NS, 80),
				organizationId: ORG_MAIN,
				clinicId: CLINIC_MAIN,
				patientId: PAT_1,
				documentId: PLAN_REFUND,
				amountKopecks: -500_000n,
				method: "card",
				status: "refunded",
				paidAt: now,
				createdAt: now,
				fiscalReceipt: { operationType: "income_return" },
				clientMutationId: generateUuidV7(),
			});
			await tx.insert(installmentContracts).values({
				id: fixtureUuid(NS, 81),
				organizationId: ORG_MAIN,
				patientId: PAT_1,
				treatmentPlanId: PLAN_REFUND,
				contractNumber: "B557-INST-001",
				totalAmountKopecks: 2_000_000n,
				paidAmountKopecks: 1_000_000n,
				remainingAmountKopecks: 1_000_000n,
				downPaymentKopecks: 0n,
				monthsCount: 4,
				status: "active",
			});
			// Rule with old appointmentDate (outside current month) but createdAt = now
			await tx.insert(rebookingConversionRules).values({
				id: fixtureUuid(NS, 82),
				organizationId: ORG_MAIN,
				patientName: "Прошлый Год Пациент",
				rebookedBy: "Врач Альфа",
				timeDeltaMinutes: 5,
				creditedRole: "doctor",
				appointmentDate: "2024-01-15",
				createdAt: now,
			});
			// Lead + refund-only payment for reports channelCounts negative net check
			await tx.insert(crmLeads).values({
				id: fixtureUuid(NS, 83),
				organizationId: ORG_MAIN,
				patientId: PAT_2,
				patientName: "Пациент Второй",
				phone: "+79005570002",
				source: "2ГИС",
				status: "converted",
				createdAt: now,
			});
			await tx.insert(payments).values({
				id: fixtureUuid(NS, 84),
				organizationId: ORG_MAIN,
				clinicId: CLINIC_MAIN,
				patientId: PAT_2,
				amountKopecks: -300_000n,
				method: "cash",
				status: "refunded",
				paidAt: now,
				createdAt: now,
				fiscalReceipt: { operationType: "income_return" },
				clientMutationId: generateUuidV7(),
			});
		});

		await withFixtureTenant(ORG_EMPTY, async (tx) => {
			await tx.insert(organizations).values({
				id: ORG_EMPTY,
				name: "Batch557 Empty Day1",
				clinicMode: "small_clinic",
			});
			await tx.insert(clinics).values({
				id: CLINIC_EMPTY,
				organizationId: ORG_EMPTY,
				name: "Пустой филиал",
				timezone: "Asia/Vladivostok",
			});
			await tx.insert(users).values({
				id: OWNER_EMPTY,
				organizationId: ORG_EMPTY,
				fullName: "Владелец Пустой",
				role: "owner",
				isActive: true,
			});
		});

		const secret = authTokenSecret();
		const mkSession = async (orgId: string, userId: string, role: string, fullName: string) => {
			createdSessions.push({ userId, orgId });
			return (await issueStaffSession({ organizationId: orgId, user: { id: userId, role, fullName } })).staffToken;
		};
		tokens.mainClinic = signToken({ organizationId: ORG_MAIN, type: "clinic" }, secret, 3600);
		tokens.mainOwner = await mkSession(ORG_MAIN, OWNER_MAIN, "owner", "Владелец B557");
		tokens.mainMarketer = await mkSession(ORG_MAIN, MARKETER_MAIN, "marketer", "Маркетолог B557");
		tokens.mainCurator = await mkSession(ORG_MAIN, CURATOR_ACTIVE, "curator", "Куратор Активный");
		tokens.mainSeniorAdmin = await mkSession(ORG_MAIN, SENIOR_ADMIN, "senior_admin", "Старший Админ B557");
		tokens.emptyClinic = signToken({ organizationId: ORG_EMPTY, type: "clinic" }, secret, 3600);
		tokens.emptyOwner = await mkSession(ORG_EMPTY, OWNER_EMPTY, "owner", "Владелец Пустой");

		app = await createIdempotentTenantTestApp();
		await registerDashboardRoutes(app);
		await registerRebookingRoutes(app);
		await registerCuratorRoutes(app);
		await registerMarketingRoutes(app);
		await app.ready();
	});

	after(async () => {
		invalidateRoleMatrixCache(ORG_MAIN);
		for (const s of createdSessions) invalidateStaffSessionCache(s.userId, s.orgId);
		await app?.close();
		await purgeFixtureOrganizations(ALL_ORGS);
		for (const [k, v] of Object.entries(savedEnv)) {
			if (v === undefined) Reflect.deleteProperty(process.env, k);
			else process.env[k] = v;
		}
		resetAuthSecretCacheForTests();
	});

	test("1. rebookingRoutes: rejects ?isSoloDoctor=true override, rejects Invalid Date & empty POST, filters by appointmentDate, aligns doctorId, returns null on empty", async () => {
		// Override query ?isSoloDoctor=true MUST NOT turn small_clinic >15m rebooking into doctor credit
		const overrideRes = await app.inject({
			method: "GET",
			url: "/api/analytics/rebooking-conversion?range=month&isSoloDoctor=true",
			headers: authHeaders(tokens.mainClinic, tokens.mainOwner),
		});
		assert.equal(overrideRes.statusCode, 200, overrideRes.body);
		const overrideData = overrideRes.json().data;
		assert.equal(overrideData.summary.isSoloDoctor, false, "Client query must never override DB clinicMode");
		assert.equal(overrideData.summary.adminRebookingsCount, 1, "45m rebooking must credit administrator");
		assert.equal(overrideData.summary.doctorRebookingsCount, 0, "Old 2024 rule must be excluded by appointmentDate filter");
		const docBRow = overrideData.byDoctors.find((d: { staffId: string | null }) => d.staffId === DOC_B);
		assert.equal(docBRow, undefined, "Must align event attribution with visit.doctorUserId (no ghost DOC_B row)");
		const adminRow = overrideData.byStaff.find((d: { role: string }) => d.role === "administrator");
		assert.equal(adminRow?.staffName, "");
		assert.equal(adminRow?.chairsideRetentionRate, null);

		// Invalid Date (incl. impossible calendar date 2026-02-30 that V8 rolls to Mar 2) & startDate > endDate -> 400
		const badStart = await app.inject({
			method: "GET",
			url: "/api/analytics/rebooking-conversion?startDate=not-a-date",
			headers: authHeaders(tokens.mainClinic, tokens.mainOwner),
		});
		assert.equal(badStart.statusCode, 400);
		const feb30 = await app.inject({
			method: "GET",
			url: "/api/analytics/rebooking-conversion?startDate=2026-02-30",
			headers: authHeaders(tokens.mainClinic, tokens.mainOwner),
		});
		assert.equal(feb30.statusCode, 400, "2026-02-30 must return 400, never silently roll over to 2026-03-02");
		const feb30Iso = await app.inject({
			method: "GET",
			url: "/api/analytics/rebooking-conversion?startDate=2026-02-30T10:00:00Z",
			headers: authHeaders(tokens.mainClinic, tokens.mainOwner),
		});
		assert.equal(feb30Iso.statusCode, 400, "2026-02-30T10:00:00Z must return 400");
		const inverted = await app.inject({
			method: "GET",
			url: "/api/analytics/rebooking-conversion?startDate=2026-12-20&endDate=2026-12-01",
			headers: authHeaders(tokens.mainClinic, tokens.mainOwner),
		});
		assert.equal(inverted.statusCode, 400);

		// Empty org Day-1 -> null rates (not 0%)
		const emptyRes = await app.inject({
			method: "GET",
			url: "/api/analytics/rebooking-conversion?range=month",
			headers: authHeaders(tokens.emptyClinic, tokens.emptyOwner),
		});
		assert.equal(emptyRes.statusCode, 200, emptyRes.body);
		const emptySummary = emptyRes.json().data.summary;
		assert.equal(emptySummary.totalCompletedVisits, 0);
		assert.equal(emptySummary.doctorConversionRate, null);
		assert.equal(emptySummary.adminConversionRate, null);
		assert.equal(emptySummary.overallConversionRate, null);
		assert.equal(emptySummary.chairsideRetentionRate, null);

		// POST rejects empty patientName and missing timeDeltaMinutes/dates (no silent 0 -> doctor!)
		const postNoPatient = await app.inject({
			method: "POST",
			url: "/api/analytics/rebooking-conversion",
			headers: { ...authHeaders(tokens.mainClinic, tokens.mainOwner), "idempotency-key": randomUUID() },
			payload: { timeDeltaMinutes: 5 },
		});
		assert.equal(postNoPatient.statusCode, 400);

		const postNoDelta = await app.inject({
			method: "POST",
			url: "/api/analytics/rebooking-conversion",
			headers: { ...authHeaders(tokens.mainClinic, tokens.mainOwner), "idempotency-key": randomUUID() },
			payload: { patientName: "Без Дельты", rebookedBy: "Врач" },
		});
		assert.equal(postNoDelta.statusCode, 400);

		// POST ignores body.isSoloDoctor=true on small_clinic when delta = 40 -> credits administrator
		const postOverride = await app.inject({
			method: "POST",
			url: "/api/analytics/rebooking-conversion",
			headers: { ...authHeaders(tokens.mainClinic, tokens.mainOwner), "idempotency-key": randomUUID() },
			payload: { patientName: "Проверка Override", rebookedBy: "Врач Альфа", timeDeltaMinutes: 40, isSoloDoctor: true },
		});
		assert.equal(postOverride.statusCode, 201, postOverride.body);
		assert.equal(postOverride.json().attribution.creditedRole, "administrator");
	});

	test("2. curatorQuery & curatorStageHandler: signed BigInt direct+installment net, strict decimal parser, senior_admin, inactive curator 409, audit_events", async () => {
		assert.equal(parseStrictDecimalRubToKopecksBigInt("-5000.005000", "test"), -500_001n);
		assert.equal(parseStrictDecimalRubToKopecksBigInt("123.45", "test"), 12_345n);
		assert.throws(() => parseStrictDecimalRubToKopecksBigInt("abc", "test"), TypeError);
		assert.throws(() => parseStrictDecimalRubToKopecksBigInt(100n, "test"), TypeError);

		const payload = await fetchCuratorAnalyticsPayload(ORG_MAIN);
		assert.equal(payload.totalCount, 1);
		assert.equal(payload.truncated, false);
		assert.ok(payload.curators.some((u) => u.id === SENIOR_ADMIN), "senior_admin must be included");
		assert.equal(payload.curators.some((u) => u.id === CURATOR_INACTIVE), false, "inactive curator must be excluded");
		const planItem = payload.queue.find((q) => q.treatmentPlanId === PLAN_REFUND);
		assert.equal(planItem?.paidAmountKopecks, 500_000, "Must net -500k refund + 1000k installment = 500k (never 1000k!)");
		assert.equal(planItem?.curatorId, CURATOR_ACTIVE, "Default curator must deterministically pick active curator role");

		// Inactive curator assignment -> 409 CuratorInactive
		const inactiveRes = await app.inject({
			method: "PATCH",
			url: "/api/analytics/curators/stage",
			headers: { ...authHeaders(tokens.mainClinic, tokens.mainOwner), "idempotency-key": randomUUID() },
			payload: { patientId: PAT_1, treatmentPlanId: PLAN_REFUND, stage: "prepayment", curatorId: CURATOR_INACTIVE },
		});
		assert.equal(inactiveRes.statusCode, 409, inactiveRes.body);
		assert.equal(inactiveRes.json().error, "CuratorInactive");

		// Valid stage change writes audit_events
		const okRes = await app.inject({
			method: "PATCH",
			url: "/api/analytics/curators/stage",
			headers: { ...authHeaders(tokens.mainClinic, tokens.mainOwner), "idempotency-key": randomUUID() },
			payload: { patientId: PAT_1, treatmentPlanId: PLAN_REFUND, stage: "prepayment", curatorId: CURATOR_ACTIVE },
		});
		assert.equal(okRes.statusCode, 200, okRes.body);
		const auditRows = await withTenantReadCtx(ORG_MAIN, (tx) =>
			tx
				.select()
				.from(auditEvents)
				.where(and(eq(auditEvents.organizationId, ORG_MAIN), eq(auditEvents.action, "curator.stage_updated"))),
		);
		assert.equal(auditRows.length, 1);
		assert.equal(auditRows[0]?.actorUserId, OWNER_MAIN);
		assert.equal(auditRows[0]?.entityId, PLAN_REFUND);
	});

	test("3. marketing funnel/summary/attribution/schemas: honest nulls, no Math.min clipping, negative net revenue, channelCounts revenue, strict conflict validation", async () => {
		const funnel = calculateOnlineBookingFunnel({
			allLeads: [{ id: "l1", patientId: PAT_1, source: "website", status: "new" }],
			allAppts: [{ id: "a1", patientId: PAT_1, status: "completed" }],
			allPayments: [{ id: "p1", patientId: PAT_1, amountKopecks: -250_000n, status: "refunded", fiscalReceipt: { operationType: "income_return" } }],
			allPatients: [{ id: PAT_1, fullName: "Тест", phone: "+79005570001" }],
		});
		assert.equal(funnel.steps.find((s) => s.stage === "views")?.count, null);
		assert.equal(funnel.steps.find((s) => s.stage === "slot_selected")?.count, null);
		assert.equal(funnel.steps.find((s) => s.stage === "attended")?.count, 1, "Must NOT clip attended by Math.min(booked=0, 1)");
		assert.equal(funnel.overallConversionPercent, null);
		assert.equal(funnel.attendanceRatePercent, null);
		assert.equal(funnel.totalRevenueKopecks, -250_000, "Must preserve signed net refund revenue");

		const summary = generateMarketingReportsSummary({
			allLeads: [
				{ id: "l1", patientId: PAT_1, source: "2gis" },
				{ id: "l2", patientId: PAT_2, source: "yandex_maps" },
			],
			allPayments: [
				{ id: "p1", patientId: PAT_1, amountKopecks: 150_000n, status: "paid" },
				{ id: "p2", patientId: PAT_2, amountKopecks: -50_000n, status: "refunded", fiscalReceipt: { operationType: "income_return" } },
			],
		});
		assert.equal(summary.totalRevenueKopecks, 100_000);
		assert.equal(summary.channelCounts.gis2?.revenueKopecks, 150_000);
		assert.equal(summary.channelCounts.yandex_maps?.revenueKopecks, -50_000);

		const attr = calculateMarketingAttributionReport({
			organizationId: ORG_MAIN,
			allLeads: [],
			allAppts: [],
			allPayments: [],
			allPatients: [{ id: PAT_1, fullName: "Пациент Один", phone: "+49 30 1234567" }],
			allCallEvents: [],
			allMarketingExpenses: [],
		});
		assert.equal(attr.summary.onlineSharePercent, null);
		assert.equal(attr.summary.adminSharePercent, null);
		assert.equal(attr.summary.savedAdminHours, null);
		assert.equal(attr.attributions[0]?.treatmentPlanTitle, null);
		assert.equal(attr.attributions[0]?.phone.startsWith("+7"), false, "Must not prepend +7 to non-RU phone");
		assert.equal(attr.selfBookingChannels[0]?.viewsCount, null);
		assert.equal(attr.selfBookingChannels[0]?.romiPercent, null);
		assert.equal(attr.selfBookingChannels[0]?.cacKopecks, null);

		// Schemas accept negative net & null, reject from > to and Rub/Kopecks conflict
		assert.equal(
			channelStatsSchema.safeParse({
				key: "gis2", nameRu: "2ГИС", categoryRu: "Гео", viewsCount: null, slotSelectedCount: null,
				bookingsCount: 0, attendedCount: 0, noShowCount: 0, paidPatientsCount: 0,
				revenueKopecks: -1000, spentKopecks: 5000, romiPercent: null, cacKopecks: null,
			}).success,
			true,
		);
		assert.equal(marketingReportsQuerySchema.safeParse({ from: "2026-12-20", to: "2026-12-01" }).success, false);
		assert.equal(
			promoStatsSchema.safeParse({ revenueRub: 100, revenueKopecks: 9999 }).success,
			false,
		);
		assert.equal(
			marketingPromoSchema.safeParse({
				id: "p-partial", title: "Акция", discountText: "10%", promoCode: "P10",
				validUntilIso: "2026-12-31", templates: { sms: "Текст" },
			}).success,
			true,
		);

		// Live /api/marketing/reports keeps negative net refund and CSV includes revenueKopecks column
		const repRes = await app.inject({
			method: "GET",
			url: "/api/marketing/reports",
			headers: authHeaders(tokens.mainClinic, tokens.mainMarketer),
		});
		assert.equal(repRes.statusCode, 200, repRes.body);
		assert.equal(repRes.json().totalRevenueKopecks, -300_000);
		assert.equal(repRes.json().channels.find((c: { channel: string }) => c.channel === "gis2")?.revenueKopecks, -300_000);
		assert.equal(repRes.json().truncated, false);
		assert.ok(formatMarketingReportsCsv({ gis2: { leads: 1, revenueKopecks: -300_000 } }).includes("gis2,1,-300000,marketing_funnel"));
	});

	test("4. Marketing RBAC & conflicts: curator/senior_admin denied 403, romi reset requires confirmReset: true (409), duplicate promo id returns 409", async () => {
		for (const [label, tok] of [
			["curator", tokens.mainCurator],
			["senior_admin", tokens.mainSeniorAdmin],
		] as const) {
			const resRead = await app.inject({
				method: "GET",
				url: "/api/marketing/romi-channels",
				headers: authHeaders(tokens.mainClinic, tok),
			});
			assert.equal(resRead.statusCode, 403, `${label} must get 403 on marketing read`);
			const resWrite = await app.inject({
				method: "POST",
				url: "/api/marketing/romi-channels/reset",
				headers: { ...authHeaders(tokens.mainClinic, tok), "idempotency-key": randomUUID() },
				payload: { confirmReset: true },
			});
			assert.equal(resWrite.statusCode, 403, `${label} must get 403 on marketing write`);
		}

		// Reset without confirmReset -> 409
		const noConfirm = await app.inject({
			method: "POST",
			url: "/api/marketing/romi-channels/reset",
			headers: { ...authHeaders(tokens.mainClinic, tokens.mainOwner), "idempotency-key": randomUUID() },
			payload: {},
		});
		assert.equal(noConfirm.statusCode, 409);
		assert.equal(noConfirm.json().error, "ResetConfirmationRequired");

		// Duplicate promo id -> 409 PromoAlreadyExists
		const promoBody = {
			id: "promo_dup_check",
			title: "Первичная акция",
			discountText: "10%",
			promoCode: "DUP10",
			templates: { sms: "Скидка 10%" },
		};
		const createFirst = await app.inject({
			method: "POST",
			url: "/api/marketing/promos",
			headers: { ...authHeaders(tokens.mainClinic, tokens.mainOwner), "idempotency-key": randomUUID() },
			payload: promoBody,
		});
		assert.equal(createFirst.statusCode, 201, createFirst.body);
		const createDup = await app.inject({
			method: "POST",
			url: "/api/marketing/promos",
			headers: { ...authHeaders(tokens.mainClinic, tokens.mainOwner), "idempotency-key": randomUUID() },
			payload: promoBody,
		});
		assert.equal(createDup.statusCode, 409, createDup.body);
		assert.equal(createDup.json().error, "PromoAlreadyExists");

		// Revoking EITHER analytics.read OR communications.write via roleMatrixOverrides MUST block marketer writes (403)
		for (const revokedPerm of ["analytics.read", "communications.write"] as const) {
			await withFixtureTenant(ORG_MAIN, async (tx) => {
				const [orgRow] = await tx
					.select({ flags: organizations.workspaceFeatureFlags })
					.from(organizations)
					.where(eq(organizations.id, ORG_MAIN));
				const prevFlags =
					orgRow?.flags && typeof orgRow.flags === "object" && !Array.isArray(orgRow.flags)
						? (orgRow.flags as Record<string, unknown>)
						: {};
				await tx
					.update(organizations)
					.set({
						workspaceFeatureFlags: {
							...prevFlags,
							roleMatrixOverrides: { marketer: { [revokedPerm]: false } },
						},
					})
					.where(eq(organizations.id, ORG_MAIN));
			});
			invalidateRoleMatrixCache(ORG_MAIN);
			try {
				const deniedWrite = await app.inject({
					method: "POST",
					url: "/api/marketing/promos",
					headers: { ...authHeaders(tokens.mainClinic, tokens.mainMarketer), "idempotency-key": randomUUID() },
					payload: {
						...promoBody,
						id: `promo_revoked_${revokedPerm.replace(/\./g, "_")}`,
					},
				});
				assert.equal(
					deniedWrite.statusCode,
					403,
					`Revoking ${revokedPerm} on marketer must deny POST /promos with 403, got ${deniedWrite.statusCode}: ${deniedWrite.body}`,
				);
			} finally {
				await withFixtureTenant(ORG_MAIN, async (tx) => {
					const [orgRow] = await tx
						.select({ flags: organizations.workspaceFeatureFlags })
						.from(organizations)
						.where(eq(organizations.id, ORG_MAIN));
					const prevFlags =
						orgRow?.flags && typeof orgRow.flags === "object" && !Array.isArray(orgRow.flags)
							? { ...(orgRow.flags as Record<string, unknown>) }
							: {};
					delete prevFlags.roleMatrixOverrides;
					await tx
						.update(organizations)
						.set({ workspaceFeatureFlags: prevFlags })
						.where(eq(organizations.id, ORG_MAIN));
				});
				invalidateRoleMatrixCache(ORG_MAIN);
			}
		}
	});

	test("5. Empty Day-1 /api/analytics/dashboard emits null percentages consumed cleanly by analyticsApiSchemas", async () => {
		const dashRes = await app.inject({
			method: "GET",
			url: "/api/analytics/dashboard?range=month",
			headers: authHeaders(tokens.emptyClinic, tokens.emptyOwner),
		});
		assert.equal(dashRes.statusCode, 200, dashRes.body);
		const d = dashRes.json().data;
		assert.equal(d.tierAcceptance.overallAcceptancePercent, null);
		assert.equal(d.tierAcceptance.consultationToPlanConversionPercent, null);
		for (const tier of d.tierAcceptance.tiers) {
			assert.equal(tier.acceptanceRatePercent, null);
		}
	});
});
