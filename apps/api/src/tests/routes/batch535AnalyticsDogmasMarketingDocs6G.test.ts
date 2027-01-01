/**
 * Batch535 — Audit37-RO PG18 6G Regression Suite (Zero SUT Mocks, FORCE RLS):
 * 1. Analytics `last_month` enforces honest upper bound `endDate` (excludes current month) across
 *    `/api/analytics/dashboard`, `/api/analytics/utilization`, and `/api/analytics/ai-diagnostics`.
 * 2. Analytics zero rigid clinic dogmas:
 *    - `cohortLtvCalculator` leaves immature `"Month 12"` undefined (no fake copy of Month 1/2).
 *    - `executiveKpiQuery` keeps `totalChairsCount = 0` when 0 chairs exist, returns `null` revenue plan
 *      without explicit schedule plan, and respects custom `clinic_schedule`.
 *    - `executiveDoctorsQuery` returns `null` department plans when unconfigured (no 6k..15k ₽/h or +15%).
 *    - `noShowHeatmapCalculator` builds hour axis from explicit schedule + actual data (not hardcoded 8..21).
 *    - `doctorProfitabilityCalculator` labels unassigned revenue `"Без указанного врача"` and sets
 *      `commissionRateConfigured: false` + `clinicMarginRub: null` when commission & payroll are absent.
 *    - `curatorRoutes` loads role overrides inside tenant read TX (`FORCE RLS`) and blocks `admin`/`administrator`.
 * 3. Marketing RBAC, honest attribution, and Day-1 empty clinic:
 *    - `GET /api/marketing/romi-channels` returns `[]` for real empty clinic (no 10 RF defaults / `Инстаграм`).
 *    - `POST /api/marketing/campaigns` saving 1 custom channel keeps strictly 1 channel (no silent 10 defaults).
 *    - `POST /api/marketing/romi-channels/reset` resets real clinic to `[]` (no `Инстаграм`).
 *    - `curator`/`registrar`/`administrator` get `403` on marketing write endpoints; `marketer`/`owner` succeed.
 *    - `GET /api/marketing/reports` excludes unattributed clinic payments from marketing revenue.
 * 4. Documents `issue.ts`, `signUkep.ts`, and `taxCertificateEngine.ts`:
 *    - `POST /api/documents/:id/issue` returns `taxXmlStatus: "unavailable"` + `taxXmlWarning` when XML cannot build.
 *    - `POST /api/documents/:id/sign-ukep` fails closed with `400 SignatureVerificationFailed` (`InvalidCmsMetadata`)
 *      when DER CMS metadata cannot be parsed, even if client body supplies forged `certificateSerialNumber`/`validTo`.
 *    - `taxXmlSourceSnapshotForIssue` honors explicit clinic timezone (e.g. `Asia/Vladivostok`) instead of `"Europe/Moscow"`.
 */
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, describe, test } from "node:test";
import {
	buildDeterministicGostCmsTestContainer,
	generateUuidV7,
	type GeneratedDocument,
	type Patient,
	type TaxPaymentSnapshot,
} from "@dental/shared";
import type { FastifyInstance } from "fastify";
import {
	appointments,
	chairs,
	clinics,
	crmLeads,
	generatedDocuments,
	organizations,
	patients,
	payments,
	radiologyAiReports,
	treatmentItems,
	treatmentPlans,
	users,
	visits,
} from "../../db/schema.js";
import { calculateCohortLtv } from "../../routes/analytics/cohortLtvCalculator.js";
import { registerCuratorRoutes } from "../../routes/analytics/curatorRoutes.js";
import { registerDashboardRoutes } from "../../routes/analytics/dashboardRoutes.js";
import {
	registerDiagnocatAnalyticsRoutes,
	resolveAiDiagnosticsRangeUtc,
} from "../../routes/analytics/diagnocatRoutes.js";
import { calculateDoctorProfitability } from "../../routes/analytics/doctorProfitabilityCalculator.js";
import { queryExecutiveDepartmentsAndDoctors } from "../../routes/analytics/executiveDoctorsQuery.js";
import {
	calculateWorkingMinutesInPeriod,
	queryExecutiveKpiAndFunnel,
	resolveClinicScheduleWorkHours,
	resolveExecutiveDateRange,
	resolveExecutiveRevenuePlanKopecks,
} from "../../routes/analytics/executiveKpiQuery.js";
import { calculateNoShowHeatmap } from "../../routes/analytics/noShowHeatmapCalculator.js";
import { registerUtilizationRoutes } from "../../routes/analytics/utilizationRoutes.js";
import { registerDocumentRoutes } from "../../routes/documents.js";
import { taxXmlSourceSnapshotForIssue } from "../../routes/documents/sharedDocUtils/taxCertificateEngine.js";
import { registerMarketingRoutes } from "../../routes/marketing.js";
import { buildSafeDefaultRomiChannels } from "../../routes/marketingModules/promos/marketingRomiChannelsService.js";
import { authTokenSecret, resetAuthSecretCacheForTests } from "../../security/authSecret.js";
import {
	CLINIC_TOKEN_HEADER,
	invalidateStaffSessionCache,
	STAFF_TOKEN_HEADER,
} from "../../security/identity.js";
import { issueStaffSession } from "../../security/staffSessionService.js";
import { currentMonthPeriod } from "../../services/reports/managerReports/periodBounds.js";
import { signToken } from "../../utils/cryptoHelper.js";
import {
	fixtureUuid,
	purgeFixtureOrganizations,
	withFixtureTenant,
} from "../support/fixtureOrganizations.js";
import { createIdempotentTenantTestApp } from "../support/tenantTestApp.js";

const NS = `batch535-audit37-${randomUUID()}`;
const ORG_ANALYTICS = fixtureUuid(NS, 1);
const ORG_EMPTY = fixtureUuid(NS, 2);
const ORG_DOCS = fixtureUuid(NS, 3);
const ORG_MKT = fixtureUuid(NS, 4);
const ALL_ORGS = [ORG_ANALYTICS, ORG_EMPTY, ORG_DOCS, ORG_MKT];

const CLINIC_ANL = fixtureUuid(NS, 10);
const CLINIC_EMPTY = fixtureUuid(NS, 11);
const CLINIC_DOCS = fixtureUuid(NS, 12);
const CLINIC_MKT = fixtureUuid(NS, 13);

const OWNER_ANL = fixtureUuid(NS, 20);
const DOC_ANL = fixtureUuid(NS, 21);
const ADMIN_ANL = fixtureUuid(NS, 22);
const ADMINISTRATOR_ANL = fixtureUuid(NS, 23);

const OWNER_EMPTY = fixtureUuid(NS, 24);
const OWNER_DOCS = fixtureUuid(NS, 25);
const PATIENT_DOCS = fixtureUuid(NS, 26);
const DOC_TAX_DRAFT = fixtureUuid(NS, 27);
const DOC_UKEP_BAD_DER = fixtureUuid(NS, 28);

const OWNER_MKT = fixtureUuid(NS, 29);
const MARKETER_MKT = fixtureUuid(NS, 30);
const CURATOR_MKT = fixtureUuid(NS, 31);
const REGISTRAR_MKT = fixtureUuid(NS, 32);
const ADMINISTRATOR_MKT = fixtureUuid(NS, 33);

const TEST_SECRET = "batch535-synthetic-secret-key-0123456789abcdef";
const SNAPSHOT_SHA = "e".repeat(64);

function buildNonVladivostokLastMonthAnchors(now: Date, tz: string) {
	const parts = new Map(
		new Intl.DateTimeFormat("en-CA", {
			timeZone: tz,
			year: "numeric",
			month: "2-digit",
		})
			.formatToParts(now)
			.map((p) => [p.type, p.value] as const),
	);
	const y = Number(parts.get("year") ?? now.getUTCFullYear());
	const m = Number(parts.get("month") ?? now.getUTCMonth() + 1);
	const prevAnchor = new Date(Date.UTC(y, m - 2, 15, 12, 0, 0));
	const prevBounds = currentMonthPeriod(prevAnchor, tz);
	const curBounds = currentMonthPeriod(now, tz);
	return {
		prevMid: new Date(prevBounds.from.getTime() + 10 * 86_400_000),
		curSafe: new Date(Math.min(now.getTime() - 60_000, curBounds.from.getTime() + 3600_000)),
		prevBounds,
		curBounds,
	};
}

describe("Batch535 Audit37-RO: Honest Analytics, Marketing RBAC/Empty Day-1, Docs XML & DER Fail-Closed (PG18 6G)", { concurrency: 1 }, () => {
	const savedEnv = {
		NODE_ENV: process.env.NODE_ENV,
		AUTH_TOKEN_SECRET: process.env.AUTH_TOKEN_SECRET,
		DENTE_DEV_ALLOW_HEADER_ORG: process.env.DENTE_DEV_ALLOW_HEADER_ORG,
		DENTE_FNS_TAX_OFFICE_CODE: process.env.DENTE_FNS_TAX_OFFICE_CODE,
		FNS_TAX_OFFICE_CODE: process.env.FNS_TAX_OFFICE_CODE,
	};

	let app: FastifyInstance;
	const tokens = {
		anlClinic: "",
		anlOwner: "",
		anlAdmin: "",
		anlAdministrator: "",
		emptyClinic: "",
		emptyOwner: "",
		docsClinic: "",
		docsOwner: "",
		mktClinic: "",
		mktOwner: "",
		mktMarketer: "",
		mktCurator: "",
		mktRegistrar: "",
		mktAdministrator: "",
	};
	const createdSessions: Array<{ userId: string; orgId: string }> = [];
	const NOW = new Date();
	const VLADIVOSTOK_TZ = "Asia/Vladivostok";
	const anchors = buildNonVladivostokLastMonthAnchors(NOW, VLADIVOSTOK_TZ);

	const authHeaders = (clinicToken: string, staffToken: string) => ({
		[CLINIC_TOKEN_HEADER]: clinicToken,
		[STAFF_TOKEN_HEADER]: staffToken,
		authorization: `Bearer ${staffToken}`,
	});

	before(async () => {
		process.env.NODE_ENV = "test";
		process.env.AUTH_TOKEN_SECRET = TEST_SECRET;
		process.env.DENTE_DEV_ALLOW_HEADER_ORG = "0";
		delete process.env.DENTE_FNS_TAX_OFFICE_CODE;
		delete process.env.FNS_TAX_OFFICE_CODE;
		resetAuthSecretCacheForTests();

		await purgeFixtureOrganizations(ALL_ORGS);

		// 1. Analytics org (Asia/Vladivostok, prev month + cur month revenue & refund, 1 chair, custom schedule)
		const chairId = fixtureUuid(NS, 40);
		const patPrev = fixtureUuid(NS, 41);
		const patCur = fixtureUuid(NS, 42);
		const patNoDoc = fixtureUuid(NS, 43);
		const apptPrev = fixtureUuid(NS, 44);
		const apptCur = fixtureUuid(NS, 45);
		const apptCancelledLate = fixtureUuid(NS, 46);
		const visitPrev = fixtureUuid(NS, 47);
		const visitCur = fixtureUuid(NS, 48);
		const planPrev = fixtureUuid(NS, 49);

		await withFixtureTenant(ORG_ANALYTICS, async (tx) => {
			await tx.insert(organizations).values({
				id: ORG_ANALYTICS,
				name: "Аналитика B535",
				clinicMode: "small_clinic",
				clinicSchedule: {
					workdayStart: "09:00",
					workdayEnd: "12:00",
					workingDays: [1, 2, 3, 4, 5, 6],
				},
			});
			await tx.insert(clinics).values({
				id: CLINIC_ANL,
				organizationId: ORG_ANALYTICS,
				name: "Филиал Владивосток",
				timezone: VLADIVOSTOK_TZ,
			});
			await tx.insert(chairs).values({
				id: chairId,
				organizationId: ORG_ANALYTICS,
				clinicId: CLINIC_ANL,
				name: "Кресло 1",
				isActive: true,
			});
			await tx.insert(users).values([
				{ id: OWNER_ANL, organizationId: ORG_ANALYTICS, fullName: "Владелец B535", role: "owner", isActive: true },
				{ id: DOC_ANL, organizationId: ORG_ANALYTICS, fullName: "Врач Без Ставки", role: "doctor", isMedicalWorker: true, canSignMedicalRecords: true, isActive: true },
				{ id: ADMIN_ANL, organizationId: ORG_ANALYTICS, fullName: "Админ Легаси", role: "admin", isActive: true },
				{ id: ADMINISTRATOR_ANL, organizationId: ORG_ANALYTICS, fullName: "Администратор Ресепшен", role: "administrator", isActive: true },
			]);
			await tx.insert(patients).values([
				{ id: patPrev, organizationId: ORG_ANALYTICS, fullName: "Пациент Прошлый Месяц", createdAt: anchors.prevMid },
				{ id: patCur, organizationId: ORG_ANALYTICS, fullName: "Пациент Текущий Месяц", createdAt: anchors.curSafe },
				{ id: patNoDoc, organizationId: ORG_ANALYTICS, fullName: "Пациент Без Врача", createdAt: anchors.prevMid },
			]);
			await tx.insert(appointments).values([
				{
					id: apptPrev,
					organizationId: ORG_ANALYTICS,
					patientId: patPrev,
					doctorUserId: DOC_ANL,
					chairId,
					startsAt: anchors.prevMid,
					endsAt: new Date(anchors.prevMid.getTime() + 60 * 60_000),
					status: "completed",
				},
				{
					id: apptCur,
					organizationId: ORG_ANALYTICS,
					patientId: patCur,
					doctorUserId: DOC_ANL,
					chairId,
					startsAt: anchors.curSafe,
					endsAt: new Date(anchors.curSafe.getTime() + 120 * 60_000),
					status: "completed",
				},
				// Late evening cancelled appointment at 22:00 local Vladivostok time in previous month
				{
					id: apptCancelledLate,
					organizationId: ORG_ANALYTICS,
					patientId: patPrev,
					doctorUserId: DOC_ANL,
					chairId,
					startsAt: new Date(Date.UTC(
						anchors.prevMid.getUTCFullYear(),
						anchors.prevMid.getUTCMonth(),
						12,
						12, // 22:00 Asia/Vladivostok (+10)
						0,
						0,
					)),
					endsAt: new Date(Date.UTC(
						anchors.prevMid.getUTCFullYear(),
						anchors.prevMid.getUTCMonth(),
						12,
						13,
						0,
						0,
					)),
					status: "cancelled",
				},
			]);
			await tx.insert(visits).values([
				{ id: visitPrev, organizationId: ORG_ANALYTICS, patientId: patPrev, appointmentId: apptPrev, status: "signed", createdAt: anchors.prevMid },
				{ id: visitCur, organizationId: ORG_ANALYTICS, patientId: patCur, appointmentId: apptCur, status: "signed", createdAt: anchors.curSafe },
			]);
			await tx.insert(treatmentPlans).values({
				id: planPrev,
				organizationId: ORG_ANALYTICS,
				patientId: patPrev,
				doctorId: DOC_ANL,
				name: "План прошлого месяца",
				status: "Approved",
				totalPriceKopecks: 200_000n,
				createdAt: anchors.prevMid,
			});
			await tx.insert(treatmentItems).values({
				id: fixtureUuid(NS, 50),
				organizationId: ORG_ANALYTICS,
				patientId: patPrev,
				visitId: visitPrev,
				treatmentPlanId: planPrev,
				plannedDoctorUserId: DOC_ANL,
				title: "Пломба",
				quantity: "1.00",
				unitPriceKopecks: 200_000n,
				priceKopecks: 200_000n,
				discountKopecks: 0n,
				status: "completed",
			});
			await tx.insert(payments).values([
				// Previous month doctor payment: 200 000 kop (2 000 ₽)
				{
					id: fixtureUuid(NS, 51),
					organizationId: ORG_ANALYTICS,
					clinicId: CLINIC_ANL,
					patientId: patPrev,
					visitId: visitPrev,
					amountKopecks: 200_000n,
					method: "card",
					status: "paid",
					paidAt: anchors.prevMid,
					createdAt: anchors.prevMid,
					clientMutationId: generateUuidV7(),
				},
				// Previous month unassigned payment: 100 000 kop (1 000 ₽)
				{
					id: fixtureUuid(NS, 52),
					organizationId: ORG_ANALYTICS,
					clinicId: CLINIC_ANL,
					patientId: patNoDoc,
					visitId: null,
					amountKopecks: 100_000n,
					method: "cash",
					status: "paid",
					paidAt: anchors.prevMid,
					createdAt: anchors.prevMid,
					clientMutationId: generateUuidV7(),
				},
				// Current month payment: 900 000 kop (9 000 ₽) — MUST be excluded from last_month!
				{
					id: fixtureUuid(NS, 53),
					organizationId: ORG_ANALYTICS,
					clinicId: CLINIC_ANL,
					patientId: patCur,
					visitId: visitCur,
					amountKopecks: 900_000n,
					method: "card",
					status: "paid",
					paidAt: anchors.curSafe,
					createdAt: anchors.curSafe,
					clientMutationId: generateUuidV7(),
				},
			]);
			await tx.insert(radiologyAiReports).values([
				{
					id: fixtureUuid(NS, 54),
					organizationId: ORG_ANALYTICS,
					patientId: patPrev,
					reportUrl: "https://example.test/reports/b535-prev",
					createdAt: anchors.prevMid,
				},
				{
					id: fixtureUuid(NS, 56),
					organizationId: ORG_ANALYTICS,
					patientId: patCur,
					reportUrl: "https://example.test/reports/b535-cur",
					createdAt: anchors.curSafe,
				},
			]);
		});

		// 2. Empty Day-1 org (0 chairs, no clinicSchedule, no plans, no channels)
		await withFixtureTenant(ORG_EMPTY, async (tx) => {
			await tx.insert(organizations).values({
				id: ORG_EMPTY,
				name: "Пустая Клиника День 1",
				clinicMode: "small_clinic",
			});
			await tx.insert(clinics).values({
				id: CLINIC_EMPTY,
				organizationId: ORG_EMPTY,
				name: "Основной",
				timezone: "Europe/Samara",
			});
			await tx.insert(users).values({
				id: OWNER_EMPTY,
				organizationId: ORG_EMPTY,
				fullName: "Владелец Пустой",
				role: "owner",
				isActive: true,
			});
		});

		// 3. Docs org (Vladivostok TZ, no tax office code / no clinic INN -> taxXmlWarning; bad DER -> 400)
		await withFixtureTenant(ORG_DOCS, async (tx) => {
			await tx.insert(organizations).values({
				id: ORG_DOCS,
				name: "Клиника Документов B535",
				inn: "2501012345",
				kpp: "250101001",
				ogrn: "1022500132195",
				legalAddress: "г. Владивосток, ул. Светланская, д. 10",
				medicalLicenseNumber: "Л041-01137-25/00999888",
				medicalLicenseIssuedAt: "2023-01-15",
				medicalLicenseIssuer: "Министерство здравоохранения Приморского края",
				signatoryName: "Директор Документов",
				signatoryTitle: "главный врач",
				clinicMode: "small_clinic",
			});
			await tx.insert(clinics).values({
				id: CLINIC_DOCS,
				organizationId: ORG_DOCS,
				name: "Филиал Восток",
				timezone: VLADIVOSTOK_TZ,
				address: "г. Владивосток, ул. Светланская, д. 10",
				phone: "+74232000111",
			});
			await tx.insert(users).values({
				id: OWNER_DOCS,
				organizationId: ORG_DOCS,
				fullName: "Директор Документов",
				role: "owner",
				isMedicalWorker: true,
				canSignMedicalRecords: true,
				isActive: true,
			});
			await tx.insert(patients).values({
				id: PATIENT_DOCS,
				organizationId: ORG_DOCS,
				fullName: "Пациентов Семён Игоревич",
				birthDate: "1990-05-12",
				phone: "+79007778899",
				homeClinicId: CLINIC_DOCS,
				administrativeProfile: {
					taxpayerInn: "770123456789",
				},
			});
			await tx.insert(payments).values({
				id: fixtureUuid(NS, 60),
				organizationId: ORG_DOCS,
				clinicId: CLINIC_DOCS,
				patientId: PATIENT_DOCS,
				amountKopecks: 150_000n,
				method: "card",
				status: "paid",
				paidAt: NOW,
				createdAt: NOW,
				payerFullName: "Пациентов Семён Игоревич",
				payerInn: "770123456789",
				payerBirthDate: "1990-05-12",
				payerIdentityDocument: "4508 654321",
				payerRelationship: "self",
				fiscalReceiptNumber: "ФД-2026-1001",
				fiscalReceiptIssuedAt: new Intl.DateTimeFormat("en-CA", {
					timeZone: VLADIVOSTOK_TZ,
				}).format(NOW),
				taxDeductionCode: "1",
				fiscalReceipt: { fiscalDocumentNumber: "1001", receiptDate: NOW.toISOString() },
				clientMutationId: generateUuidV7(),
			});
			await tx.insert(generatedDocuments).values([
				{
					id: DOC_UKEP_BAD_DER,
					organizationId: ORG_DOCS,
					patientId: PATIENT_DOCS,
					kind: "medical_intervention_refusal",
					status: "issued",
					title: "Отказ (битый DER)",
					issuedAt: NOW,
					issuedSnapshotSha256: SNAPSHOT_SHA,
					issuedSnapshotCreatedAt: NOW,
					issuedByUserId: OWNER_DOCS,
				},
			]);
		});

		// 4. Marketing org (attributed lead vs unattributed clinic payment; RBAC roles)
		const patAttr = fixtureUuid(NS, 70);
		const patUnattr = fixtureUuid(NS, 71);
		await withFixtureTenant(ORG_MKT, async (tx) => {
			await tx.insert(organizations).values({
				id: ORG_MKT,
				name: "Клиника Маркетинг B535",
				clinicMode: "small_clinic",
			});
			await tx.insert(clinics).values({
				id: CLINIC_MKT,
				organizationId: ORG_MKT,
				name: "Филиал Маркетинг",
				timezone: "Europe/Moscow",
			});
			await tx.insert(users).values([
				{ id: OWNER_MKT, organizationId: ORG_MKT, fullName: "Владелец Маркетинг", role: "owner", isActive: true },
				{ id: MARKETER_MKT, organizationId: ORG_MKT, fullName: "Маркетолог B535", role: "marketer", isActive: true },
				{ id: CURATOR_MKT, organizationId: ORG_MKT, fullName: "Куратор B535", role: "curator", isActive: true },
				{ id: REGISTRAR_MKT, organizationId: ORG_MKT, fullName: "Регистратор B535", role: "registrar", isActive: true },
				{ id: ADMINISTRATOR_MKT, organizationId: ORG_MKT, fullName: "Администратор B535", role: "administrator", isActive: true },
			]);
			await tx.insert(patients).values([
				{ id: patAttr, organizationId: ORG_MKT, fullName: "Атрибутированный Пациент", phone: "+79001112233" },
				{ id: patUnattr, organizationId: ORG_MKT, fullName: "Прохожий Пациент", phone: "+79009998877" },
			]);
			await tx.insert(crmLeads).values({
				id: fixtureUuid(NS, 72),
				organizationId: ORG_MKT,
				patientId: patAttr,
				patientName: "Атрибутированный Пациент",
				phone: "+79001112233",
				source: "2ГИС",
				status: "consult_booked",
			});
			await tx.insert(payments).values([
				// Attributed via crmLead -> 250 000 kop MUST count
				{
					id: fixtureUuid(NS, 73),
					organizationId: ORG_MKT,
					clinicId: CLINIC_MKT,
					patientId: patAttr,
					amountKopecks: 250_000n,
					method: "card",
					status: "paid",
					paidAt: anchors.curSafe,
					createdAt: anchors.curSafe,
					clientMutationId: generateUuidV7(),
				},
				// Unattributed walk-in payment -> 777 000 kop MUST NOT inflate marketing revenue
				{
					id: fixtureUuid(NS, 74),
					organizationId: ORG_MKT,
					clinicId: CLINIC_MKT,
					patientId: patUnattr,
					amountKopecks: 777_000n,
					method: "cash",
					status: "paid",
					paidAt: anchors.curSafe,
					createdAt: anchors.curSafe,
					clientMutationId: generateUuidV7(),
				},
			]);
		});

		const secret = authTokenSecret();
		const mkSession = async (orgId: string, userId: string, role: string, fullName: string, extra?: { isMedicalWorker?: boolean; canSignMedicalRecords?: boolean }) => {
			createdSessions.push({ userId, orgId });
			const res = await issueStaffSession({
				organizationId: orgId,
				user: { id: userId, role, fullName, ...extra },
			});
			return res.staffToken;
		};

		tokens.anlClinic = signToken({ organizationId: ORG_ANALYTICS, type: "clinic" }, secret, 3600);
		tokens.anlOwner = await mkSession(ORG_ANALYTICS, OWNER_ANL, "owner", "Владелец B535");
		tokens.anlAdmin = await mkSession(ORG_ANALYTICS, ADMIN_ANL, "admin", "Админ Легаси");
		tokens.anlAdministrator = await mkSession(ORG_ANALYTICS, ADMINISTRATOR_ANL, "administrator", "Администратор Ресепшен");

		tokens.emptyClinic = signToken({ organizationId: ORG_EMPTY, type: "clinic" }, secret, 3600);
		tokens.emptyOwner = await mkSession(ORG_EMPTY, OWNER_EMPTY, "owner", "Владелец Пустой");

		tokens.docsClinic = signToken({ organizationId: ORG_DOCS, type: "clinic" }, secret, 3600);
		tokens.docsOwner = await mkSession(ORG_DOCS, OWNER_DOCS, "owner", "Директор Документов", { isMedicalWorker: true, canSignMedicalRecords: true });

		tokens.mktClinic = signToken({ organizationId: ORG_MKT, type: "clinic" }, secret, 3600);
		tokens.mktOwner = await mkSession(ORG_MKT, OWNER_MKT, "owner", "Владелец Маркетинг");
		tokens.mktMarketer = await mkSession(ORG_MKT, MARKETER_MKT, "marketer", "Маркетолог B535");
		tokens.mktCurator = await mkSession(ORG_MKT, CURATOR_MKT, "curator", "Куратор B535");
		tokens.mktRegistrar = await mkSession(ORG_MKT, REGISTRAR_MKT, "registrar", "Регистратор B535");
		tokens.mktAdministrator = await mkSession(ORG_MKT, ADMINISTRATOR_MKT, "administrator", "Администратор B535");

		app = await createIdempotentTenantTestApp();
		await registerDashboardRoutes(app);
		await registerUtilizationRoutes(app);
		await registerDiagnocatAnalyticsRoutes(app);
		await registerCuratorRoutes(app);
		await registerMarketingRoutes(app);
		await registerDocumentRoutes(app);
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

	test("1. last_month excludes current month in dashboard, utilization, and ai-diagnostics (Asia/Vladivostok)", async () => {
		const dashRes = await app.inject({
			method: "GET",
			url: "/api/analytics/dashboard?range=last_month",
			headers: authHeaders(tokens.anlClinic, tokens.anlOwner),
		});
		assert.equal(dashRes.statusCode, 200, dashRes.body);
		const dash = dashRes.json().data;
		assert.equal(dash.kpis.totalRevenueKopecks, 300_000, `last_month must exclude current 900k payment: ${dashRes.body}`);
		assert.equal(dash.kpis.totalAppointments, 2, "last_month must only count previous month appointments");

		const utilRes = await app.inject({
			method: "GET",
			url: "/api/analytics/utilization?range=last_month",
			headers: authHeaders(tokens.anlClinic, tokens.anlOwner),
		});
		assert.equal(utilRes.statusCode, 200, utilRes.body);
		const util = utilRes.json().data;
		assert.equal(util.chairUtilizationJson[0]?.occupiedMinutes, 60, "last_month must exclude current month 120m appt");
		const docRow = util.doctorProfitabilityJson.find((d: { doctorId: string | null }) => d.doctorId === DOC_ANL);
		const unassignedRow = util.doctorProfitabilityJson.find((d: { doctorId: string | null }) => d.doctorId === null);
		assert.equal(docRow?.revenueKopecks, 200_000);
		assert.equal(docRow?.commissionRateConfigured, false);
		assert.equal(docRow?.clinicMarginRub, null, "unconfigured commission must yield null clinicMarginRub, not 100%");
		assert.equal(docRow?.margin, null);
		assert.equal(unassignedRow?.name, "Без указанного врача");
		assert.equal(unassignedRow?.revenueKopecks, 100_000);

		const aiRange = resolveAiDiagnosticsRangeUtc("last_month", VLADIVOSTOK_TZ, NOW);
		assert.ok(aiRange.startDate && aiRange.endDate);
		assert.ok(aiRange.endDate.getTime() < anchors.curBounds.from.getTime());

		const aiRes = await app.inject({
			method: "GET",
			url: "/api/analytics/ai-diagnostics?range=last_month",
			headers: authHeaders(tokens.anlClinic, tokens.anlOwner),
		});
		assert.equal(aiRes.statusCode, 200, aiRes.body);
		assert.equal(aiRes.json().data.reportsCount, 1, "last_month ai-diagnostics must exclude current month report");
	});

	test("2. Cohort LTV, zero chairs, unconfigured plans, schedule heatmap, and curator RBAC", async () => {
		const cohorts = await calculateCohortLtv(ORG_ANALYTICS, NOW);
		const curCohort = cohorts.cohortLtvJson.find((c) => c["Month 1"] === 9000);
		assert.ok(curCohort, `Expected current cohort: ${JSON.stringify(cohorts.cohortLtvJson)}`);
		assert.equal(curCohort["Month 12"], undefined, "Immature cohort must NOT fabricate Month 12");

		const emptySpec = resolveClinicScheduleWorkHours(null);
		assert.equal(emptySpec.workingDays.size, 0);
		assert.deepEqual(calculateWorkingMinutesInPeriod(anchors.prevBounds.from, anchors.prevBounds.to), {
			workingDays: 0,
			availableMinutesPerChair: 0,
		});
		assert.equal(
			resolveExecutiveRevenuePlanKopecks({
				clinicScheduleRaw: null,
				totalAvailableMinutes: 9600,
				daysCount: 30,
				execPeriod: "month",
			}),
			null,
		);

		const emptyRange = resolveExecutiveDateRange("month", undefined, undefined, "Europe/Samara");
		const emptyKpi = await queryExecutiveKpiAndFunnel(ORG_EMPTY, emptyRange, 0);
		assert.equal(emptyKpi.kpis.totalChairsCount, 0, "0 chairs must remain 0, not Math.max(1, 0)");
		assert.equal(emptyKpi.kpis.totalRevenuePlanKopecks, null);
		assert.equal(emptyKpi.kpis.overallPlanFulfillmentPercent, null);

		const depts = await queryExecutiveDepartmentsAndDoctors(ORG_ANALYTICS, anchors.prevBounds.from, anchors.prevBounds.to);
		for (const dept of depts.departments) {
			assert.equal(dept.planRevenueKopecks, null, `Department ${dept.departmentKey} must not invent hourly plan or +15%`);
			assert.equal(dept.planFulfillmentPercent, null);
		}

		// Heatmap uses schedule (09..12 -> hours 9..11) + actual late cancelled appointment (hour 22 -> maxHour 22)
		const hm = await calculateNoShowHeatmap(ORG_ANALYTICS, anchors.prevBounds.from, VLADIVOSTOK_TZ, undefined, anchors.prevBounds.to);
		const hoursSet = new Set(hm.cells.map((c) => c.hour));
		assert.equal(hoursSet.has(8), false, "Must NOT hardcode 8:00 when clinic opens at 09:00 and has no 8:00 loss");
		assert.equal(hoursSet.has(9), true);
		assert.equal(hoursSet.has(22), true, "Must include actual late cancellation hour 22");

		const emptyHm = await calculateNoShowHeatmap(ORG_EMPTY, emptyRange.startDate, "Europe/Samara", undefined, emptyRange.endDate);
		assert.equal(emptyHm.cells.length, 0, "Empty clinic without schedule must have 0 fabricated heatmap cells");

		const prof = await calculateDoctorProfitability(ORG_ANALYTICS, anchors.prevBounds.from, undefined, anchors.prevBounds.to);
		assert.ok(prof.some((p) => p.doctorId === null && p.name === "Без указанного врача"));
		assert.equal(prof.some((p) => p.name === "Общая касса"), false);

		// Curator routes block admin & administrator while allowing owner
		const adminCurator = await app.inject({ method: "GET", url: "/api/analytics/curators", headers: authHeaders(tokens.anlClinic, tokens.anlAdmin) });
		assert.equal(adminCurator.statusCode, 403, adminCurator.body);
		const administratorCurator = await app.inject({ method: "GET", url: "/api/analytics/curators", headers: authHeaders(tokens.anlClinic, tokens.anlAdministrator) });
		assert.equal(administratorCurator.statusCode, 403, administratorCurator.body);
		const ownerCurator = await app.inject({ method: "GET", url: "/api/analytics/curators", headers: authHeaders(tokens.anlClinic, tokens.anlOwner) });
		assert.equal(ownerCurator.statusCode, 200, ownerCurator.body);
	});

	test("3. Marketing: empty Day-1, no silent 10 RF defaults/Instagram, RBAC write denied for curator/registrar/administrator, honest attribution", async () => {
		assert.deepEqual(buildSafeDefaultRomiChannels(ORG_MKT), []);

		const emptyGet = await app.inject({
			method: "GET",
			url: "/api/marketing/romi-channels",
			headers: authHeaders(tokens.mktClinic, tokens.mktOwner),
		});
		assert.equal(emptyGet.statusCode, 200, emptyGet.body);
		assert.deepEqual(emptyGet.json().channels, []);

		// Saving 1 custom channel keeps strictly 1 channel (no silent 10 RF channels injected)
		const saveOneRes = await app.inject({
			method: "POST",
			url: "/api/marketing/campaigns",
			headers: { ...authHeaders(tokens.mktClinic, tokens.mktMarketer), "idempotency-key": randomUUID() },
			payload: {
				campaigns: [
					{
						id: "ch_only_one",
						channelKey: "gis2",
						nameRu: "2ГИС",
						categoryRu: "Гео-сервисы",
						spentKopecks: 150_000,
						leadsCount: 1,
						primaryPatientsCount: 1,
						revenueKopecks: 250_000,
					},
				],
			},
		});
		assert.equal(saveOneRes.statusCode, 200, saveOneRes.body);
		assert.equal(saveOneRes.json().channels.length, 1);

		// RBAC write denials for curator / registrar / administrator on budgets & promos
		for (const [label, tok] of [
			["curator", tokens.mktCurator],
			["registrar", tokens.mktRegistrar],
			["administrator", tokens.mktAdministrator],
		] as const) {
			const resCh = await app.inject({
				method: "POST",
				url: "/api/marketing/romi-channels",
				headers: { ...authHeaders(tokens.mktClinic, tok), "idempotency-key": randomUUID() },
				payload: { channels: [] },
			});
			assert.equal(resCh.statusCode, 403, `${label} must get 403 on POST /romi-channels`);

			const resReset = await app.inject({
				method: "POST",
				url: "/api/marketing/romi-channels/reset",
				headers: { ...authHeaders(tokens.mktClinic, tok), "idempotency-key": randomUUID() },
				payload: {},
			});
			assert.equal(resReset.statusCode, 403, `${label} must get 403 on POST /romi-channels/reset`);

			const resPromo = await app.inject({
				method: "POST",
				url: "/api/marketing/promos",
				headers: { ...authHeaders(tokens.mktClinic, tok), "idempotency-key": randomUUID() },
				payload: {
					id: `promo_${label}`,
					title: "Blocked",
					discountText: "5%",
					promoCode: "BLK5",
					templates: { sms: "a", whatsapp: "b", telegram: "c" },
				},
			});
			assert.equal(resPromo.statusCode, 403, `${label} must get 403 on POST /promos`);
		}

		// Reset requires explicit confirmReset: true (409 otherwise), then clears real clinic back to [] without Instagram
		const resetUnconfirmed = await app.inject({
			method: "POST",
			url: "/api/marketing/romi-channels/reset",
			headers: { ...authHeaders(tokens.mktClinic, tokens.mktOwner), "idempotency-key": randomUUID() },
			payload: {},
		});
		assert.equal(resetUnconfirmed.statusCode, 409, resetUnconfirmed.body);
		assert.equal(resetUnconfirmed.json().error, "ResetConfirmationRequired");

		const resetRes = await app.inject({
			method: "POST",
			url: "/api/marketing/romi-channels/reset",
			headers: { ...authHeaders(tokens.mktClinic, tokens.mktOwner), "idempotency-key": randomUUID() },
			payload: { confirmReset: true },
		});
		assert.equal(resetRes.statusCode, 200, resetRes.body);
		assert.deepEqual(resetRes.json().channels, []);

		// Honest attribution: 250k attributed lead payment counts, 777k unattributed walk-in payment excluded
		const repRes = await app.inject({
			method: "GET",
			url: "/api/marketing/reports",
			headers: authHeaders(tokens.mktClinic, tokens.mktMarketer),
		});
		assert.equal(repRes.statusCode, 200, repRes.body);
		const rep = repRes.json();
		assert.equal(rep.totalRevenueKopecks, 250_000, `Expected only attributed 250k revenue, got ${repRes.body}`);
		assert.equal(rep.totalPaidTransactions, 1);
	});

	test("4. Documents: issue emits taxXmlWarning on incomplete XML, signUkep fails closed on unparseable DER, snapshot keeps clinic TZ", async () => {
		const taxYear = Number(
			new Intl.DateTimeFormat("en-CA", { timeZone: VLADIVOSTOK_TZ, year: "numeric" }).format(NOW),
		);
		const docAttestation = {
			mode: "paper_signed" as const,
			signedAt: NOW.toISOString(),
			recipientFullName: "Пациентов Семён Игоревич",
			recipientRole: "пациент",
			staffFullName: "Директор Документов",
			staffRole: "owner",
			identityChecked: true as const,
			documentOpenedAndChecked: true as const,
			recipientSigned: true as const,
			clinicRepresentativeSigned: true as const,
		};

		const createAppRes = await app.inject({
			method: "POST",
			url: "/api/documents",
			headers: { ...authHeaders(tokens.docsClinic, tokens.docsOwner), "idempotency-key": generateUuidV7() },
			payload: {
				patientId: PATIENT_DOCS,
				taxYear,
				taxPayerInn: "770123456789",
				kind: "tax_deduction_application",
				title: `Заявление на справку за ${taxYear}`,
				payload: {
					taxDeductionApplication: {
						requestedTaxYear: taxYear,
						requestedForm: "knd_1151156",
						taxpayerFullName: "Пациентов Семён Игоревич",
						taxpayerInn: "770123456789",
						taxpayerBirthDate: "1990-05-12",
						taxpayerIdentityDocument: "4508 654321",
						relationshipToPatient: "self",
						selectedPaymentIds: [fixtureUuid(NS, 60)],
						deliveryChannel: "pdf",
						contactForReadyDocument: "+79007778899",
						requestedAt: NOW.toISOString().slice(0, 10),
						duplicateWarningAccepted: true,
					},
				},
			},
		});
		assert.equal(createAppRes.statusCode, 201, createAppRes.body);
		const taxAppId = createAppRes.json().id;

		const issueAppRes = await app.inject({
			method: "POST",
			url: `/api/documents/${taxAppId}/issue`,
			headers: { ...authHeaders(tokens.docsClinic, tokens.docsOwner), "idempotency-key": generateUuidV7() },
			payload: { signatureAttestation: docAttestation },
		});
		assert.equal(issueAppRes.statusCode, 200, issueAppRes.body);

		const createCertRes = await app.inject({
			method: "POST",
			url: "/api/documents",
			headers: { ...authHeaders(tokens.docsClinic, tokens.docsOwner), "idempotency-key": generateUuidV7() },
			payload: {
				patientId: PATIENT_DOCS,
				taxYear,
				taxPayerInn: "770123456789",
				kind: "tax_deduction_certificate",
				title: `Справка об оплате медуслуг за ${taxYear}`,
				payload: {
					taxPaymentSelection: {
						selectedPaymentIds: [fixtureUuid(NS, 60)],
					},
				},
			},
		});
		assert.equal(createCertRes.statusCode, 201, createCertRes.body);
		const createdCertId = createCertRes.json().id;

		const issueRes = await app.inject({
			method: "POST",
			url: `/api/documents/${createdCertId}/issue`,
			headers: { ...authHeaders(tokens.docsClinic, tokens.docsOwner), "idempotency-key": randomUUID() },
			payload: {
				signatureAttestation: docAttestation,
			},
		});
		assert.equal(issueRes.statusCode, 200, issueRes.body);
		const issued = issueRes.json();
		assert.equal(issued.taxXmlStatus, "unavailable");
		assert.ok(typeof issued.taxXmlWarning === "string" && issued.taxXmlWarning.length > 0);

		// Non-Moscow midnight boundary check (2026-04-30T14:30:00Z = 2026-05-01 00:30 Asia/Vladivostok)
		const vvoMidnight = new Date("2026-04-30T14:30:00.000Z");
		const vvoAiRange = resolveAiDiagnosticsRangeUtc("last_month", VLADIVOSTOK_TZ, vvoMidnight);
		assert.equal(vvoAiRange.startDate?.toISOString(), "2026-03-31T14:00:00.000Z");
		assert.equal(vvoAiRange.endDate?.toISOString(), "2026-04-30T13:59:59.999Z");
		const vvoWork = calculateWorkingMinutesInPeriod(
			new Date("2026-04-30T14:00:00.000Z"), // 2026-05-01 Fri 00:00 VVO
			new Date("2026-05-01T13:59:59.999Z"), // 2026-05-01 Fri 23:59 VVO
			resolveClinicScheduleWorkHours({ workdayStart: "09:00", workdayEnd: "12:00", workingDays: [5] }),
			VLADIVOSTOK_TZ,
		);
		assert.deepEqual(vvoWork, { workingDays: 1, availableMinutesPerChair: 180 });

		// Construct valid GOST signature container structure, then strip TBSCertificate serial & UTCTime so extractGostCmsMetadata returns undefined
		const strippedDer = Buffer.from(
			buildDeterministicGostCmsTestContainer({
				documentHashSha256Hex: SNAPSHOT_SHA,
				doctorFullName: "Директор Документов",
				certificateSerialNumber: "010203040509",
				validFromIso: "2026-01-01T00:00:00.000Z",
				validToIso: "2028-01-01T00:00:00.000Z",
			}),
		);
		const utcTag = Buffer.from([0x17, 0x0d]);
		let pos = 0;
		while (pos < strippedDer.length) {
			const idx = strippedDer.indexOf(utcTag, pos);
			if (idx === -1) break;
			strippedDer[idx] = 0x16;
			pos = idx + 2;
		}
		const badDerRes = await app.inject({
			method: "POST",
			url: `/api/documents/${DOC_UKEP_BAD_DER}/sign-ukep`,
			headers: { ...authHeaders(tokens.docsClinic, tokens.docsOwner), "idempotency-key": randomUUID() },
			payload: {
				pkcs7Signature: strippedDer.toString("base64"),
				certificateSerialNumber: "FORGED999999",
				certificateSubject: "Директор Документов",
				validFrom: "2025-01-01T00:00:00.000Z",
				validTo: "2030-01-01T00:00:00.000Z",
			},
		});
		assert.equal(badDerRes.statusCode, 400, badDerRes.body);
		assert.equal(badDerRes.json().error, "SignatureVerificationFailed");
		assert.equal(badDerRes.json().errorCode, "InvalidCmsMetadata");

		const fakeDoc: GeneratedDocument = {
			id: DOC_TAX_DRAFT,
			organizationId: ORG_DOCS,
			patientId: PATIENT_DOCS,
			visitId: null,
			kind: "tax_deduction_certificate",
			title: "Справка",
			status: "issued",
			issuedAt: NOW.toISOString(),
			taxYear: 2026,
			taxPayerInn: "770123456789",
		};
		const fakePatient: Patient = {
			id: PATIENT_DOCS,
			organizationId: ORG_DOCS,
			fullName: "Пациент",
		};
		const fakeSnapshot: TaxPaymentSnapshot = {
			taxYear: 2026,
			taxPayerInn: "770123456789",
			payments: [],
		};
		const nullSnap = taxXmlSourceSnapshotForIssue(
			fakeDoc,
			fakePatient,
			fakeSnapshot,
			NOW.toISOString(),
			null,
			VLADIVOSTOK_TZ,
		);
		assert.equal(nullSnap, null, "Must NOT fabricate ClinicProfile when clinicProfile is absent");
		const tzSnap = taxXmlSourceSnapshotForIssue(
			fakeDoc,
			fakePatient,
			fakeSnapshot,
			NOW.toISOString(),
			{
				organizationId: ORG_DOCS,
				clinicName: "Клиника Восток",
				legalName: null,
				inn: null,
				kpp: null,
				ogrn: null,
				address: null,
				phone: null,
				email: null,
				website: null,
				timezone: "",
				medicalLicenseNumber: null,
				medicalLicenseIssuedAt: null,
				mode: "small_clinic",
				defaultVisitMinutes: 30,
				scheduleDefaults: {
					workdayStart: "10:00",
					workdayEnd: "19:00",
					workingDays: [1, 2, 3, 4, 5],
					appointmentBufferMinutes: 10,
				},
				networkEnabled: false,
				egiszEnabled: false,
				updatedAt: NOW.toISOString(),
			},
			VLADIVOSTOK_TZ,
		);
		assert.equal(tzSnap?.clinicProfile.timezone, VLADIVOSTOK_TZ);
	});
});
