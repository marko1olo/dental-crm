/**
 * Batch342 6G PG18 + FORCE RLS Regression Suite:
 * 1. warrantyCycleService.completeWarrantyCheckupCycleInTx: uses addCalendarMonthsInClinicTz
 *    (eliminates the last setUTCMonth in prod apps/api/src):
 *    - 2026-01-31 + 1m -> 2026-02-28 (not 2026-03-03), ±14d checkup window
 *    - 2024-02-29 + 12m -> 2025-02-28 (not 2025-03-01)
 *    - Midnight split 2025-08-30T14:30:00Z + 6m: Asia/Vladivostok -> 2026-02-27T14:30:00Z
 *      vs Europe/Moscow -> 2026-02-28T14:30:00Z
 *    - Does not create nextCycle when nextDue >= cert.expiresAt
 * 2. POST /api/clinical/implants/installations (installationRoute.ts):
 *    - nextRecallDate uses addCalendarMonthsInClinicTz(installedAt, 6, clinicTz), not +180d
 * 3. buildWarrantyPassportSnapshotInTx (warrantyPassportHandler.ts):
 *    - nextRecallDateObj uses addCalendarMonthsYmd(fixationDateIso, 6), not +180d
 * 4. POST /api/warranty/certificates (createCertificateRoute.ts):
 *    - nextRecallDate uses addCalendarMonthsInClinicTz(issuedAtDate, 6, clinicTz)
 *    - handles 2025-08-31, 2023-08-31 leap year, MSK vs VLAT midnight, and explicit override
 * 5. GET /api/public/warranty/:certificateNumber (readCertificateRoutes.ts):
 *    - implant fallback: expiresAt (+120m) and nextRecallDate (+6m) via addCalendarMonthsInClinicTz
 *      (eliminates setUTCFullYear + 10 and +180d!)
 *    - labOrder fallback: expiresAt (+24m) and nextRecallDate (+6m) via addCalendarMonthsInClinicTz
 *      (eliminates setUTCFullYear + 2 and +180d!)
 * 6. createAcquiringPaymentLinkService (acquiringGatewayService.ts direct service calls):
 *    - rejects javascript:/file:/data:/credentialed/scheme-relative failUrl & notificationUrl
 *      with 400 ACQUIRING_FISCAL_INVARIANT_ERROR before touching DB or bank adapter
 *    - rejects spoofed originHeader when unconfigured with 500 ACQUIRING_NOT_CONFIGURED
 *    - passes through normalized https:// URLs and treats undefined/whitespace as undefined
 * 7. FORCE RLS tenant isolation check across ORG_MSK and ORG_VLAT
 */

import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { after, before, describe, it } from "node:test";
import { generateUuidV7 } from "@dental/shared";
import { addCalendarMonthsInClinicTz } from "@dental/shared/time/clinicTime";
import { and, eq } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import { endPool } from "../../db/client.js";
import {
	clinicSettingsV2,
	clinics,
	inventoryItems,
	labOrders,
	organizations,
	patientImplantInstallations,
	patients,
	users,
	visits,
	warrantyCertificates,
	warrantyCheckupCycles,
} from "../../db/schema.js";
import { registerClinicalImplantRoutes } from "../../routes/clinicalImplants/index.js";
import { buildWarrantyPassportSnapshotInTx } from "../../routes/lab/pipelineModules/warrantyPassportHandler.js";
import { registerWarrantyRoutes } from "../../routes/warranty/index.js";
import {
	authTokenSecret,
	resetAuthSecretCacheForTests,
} from "../../security/authSecret.js";
import {
	CLINIC_TOKEN_HEADER,
	invalidateStaffSessionCache,
	STAFF_TOKEN_HEADER,
} from "../../security/identity.js";
import { issueStaffSession } from "../../security/staffSessionService.js";
import {
	AcquiringGatewayError,
	type AcquiringProviderAdapter,
	type AcquiringTxRunner,
	createAcquiringPaymentLinkService,
} from "../../services/acquiring/index.js";
import {
	completeWarrantyCheckupCycleInTx,
	ensureInitialWarrantyCheckupCycleInTx,
} from "../../services/medlegal/warrantyCycleService.js";
import { signToken } from "../../utils/cryptoHelper.js";
import {
	fixtureUuid,
	purgeFixtureOrganizations,
	withFixtureTenant,
} from "../support/fixtureOrganizations.js";
import { withTxLocalRlsTesterRole } from "../support/rlsTesterRole.js";
import { createIdempotentTenantTestApp } from "../support/tenantTestApp.js";

const NS = `batch342_${randomBytes(4).toString("hex")}`;
const ORG_MSK = fixtureUuid(NS, 1);
const ORG_VLAT = fixtureUuid(NS, 2);
const CLINIC_MSK = fixtureUuid(NS, 10);
const CLINIC_VLAT = fixtureUuid(NS, 11);
const DOCTOR_MSK = fixtureUuid(NS, 20);
const DOCTOR_VLAT = fixtureUuid(NS, 21);
const PATIENT_MSK = fixtureUuid(NS, 30);
const PATIENT_VLAT = fixtureUuid(NS, 31);
const VISIT_MSK = fixtureUuid(NS, 40);
const IMPLANT_INV_MSK = fixtureUuid(NS, 45);

const CERT_CYCLE_JAN31 = fixtureUuid(NS, 50);
const CERT_CYCLE_LEAP = fixtureUuid(NS, 51);
const CERT_CYCLE_MSK_MID = fixtureUuid(NS, 52);
const CERT_CYCLE_VLAT_MID = fixtureUuid(NS, 53);
const CERT_CYCLE_EXP_CAP = fixtureUuid(NS, 54);
const CERT_CYCLE_AUG2024 = fixtureUuid(NS, 55);
const CERT_CYCLE_JAN2025 = fixtureUuid(NS, 56);
const CERT_CYCLE_DEC_MSK_2330 = fixtureUuid(NS, 57);

const LAB_ORDER_PASSPORT_2025 = fixtureUuid(NS, 60);
const LAB_ORDER_PASSPORT_2023 = fixtureUuid(NS, 61);
const LAB_ORDER_PASSPORT_MSK_MID = fixtureUuid(NS, 62);
const LAB_ORDER_PUBLIC_FALLBACK = fixtureUuid(NS, 63);

const IMPLANT_PUBLIC_LEAP = fixtureUuid(NS, 70);
const IMPLANT_PUBLIC_VLAT_MID = fixtureUuid(NS, 71);

const TEST_SECRET = "batch342-auth-secret-32chars-min!!".padEnd(48, "x");
const DAY_MS = 24 * 3_600_000;

const ENV_KEYS = [
	"NODE_ENV",
	"AUTH_TOKEN_SECRET",
	"DENTE_DEV_ALLOW_HEADER_ORG",
	"DENTE_CLINICAL_ALLOW_UNGUARDED_MUTATIONS",
	"DENTE_CLINICAL_ALLOW_UNGUARDED_READS",
	"DENTE_PUBLIC_ORIGIN",
	"PUBLIC_APP_ORIGIN",
	"PUBLIC_APP_URL",
	"APP_URL",
	"PUBLIC_WEB_URL",
	"FRONTEND_URL",
	"DENTE_ALLOWED_PUBLIC_ORIGINS",
	"WEB_ORIGIN",
] as const;

type SavedEnv = Partial<Record<(typeof ENV_KEYS)[number], string | undefined>>;

function snapshotEnv(): SavedEnv {
	const out: SavedEnv = {};
	for (const k of ENV_KEYS) out[k] = process.env[k];
	return out;
}

function restoreEnv(snap: SavedEnv): void {
	for (const k of ENV_KEYS) {
		const v = snap[k];
		if (v === undefined) Reflect.deleteProperty(process.env, k);
		else process.env[k] = v;
	}
}

function clearOriginEnv(): void {
	for (const k of [
		"DENTE_PUBLIC_ORIGIN",
		"PUBLIC_APP_ORIGIN",
		"PUBLIC_APP_URL",
		"APP_URL",
		"PUBLIC_WEB_URL",
		"FRONTEND_URL",
		"DENTE_ALLOWED_PUBLIC_ORIGINS",
		"WEB_ORIGIN",
	] as const) {
		Reflect.deleteProperty(process.env, k);
	}
}

describe(
	"Batch342: Warranty Calendar SSOT & Acquiring Service URL Validation (PG18 + FORCE RLS)",
	{ concurrency: 1 },
	() => {
		let savedEnv: SavedEnv;
		let app: FastifyInstance;
		let mskHeaders: Record<string, string> = {};
		let vlatHeaders: Record<string, string> = {};

		before(async () => {
			savedEnv = snapshotEnv();
			process.env.NODE_ENV = "test";
			process.env.AUTH_TOKEN_SECRET = TEST_SECRET;
			process.env.DENTE_DEV_ALLOW_HEADER_ORG = "0";
			process.env.DENTE_CLINICAL_ALLOW_UNGUARDED_MUTATIONS = "0";
			process.env.DENTE_CLINICAL_ALLOW_UNGUARDED_READS = "0";
			resetAuthSecretCacheForTests();
			invalidateStaffSessionCache(DOCTOR_MSK, ORG_MSK);
			invalidateStaffSessionCache(DOCTOR_VLAT, ORG_VLAT);

			await purgeFixtureOrganizations([ORG_MSK, ORG_VLAT]);

			await withFixtureTenant(ORG_MSK, async (tx) => {
				await tx.insert(organizations).values({
					id: ORG_MSK,
					name: "Клиника Б342 Москва",
					clinicMode: "small_clinic",
				});
				await tx.insert(clinics).values({
					id: CLINIC_MSK,
					organizationId: ORG_MSK,
					name: "Филиал Б342 МСК",
					address: "г. Москва, ул. Тестовая, 342",
					timezone: "Europe/Moscow",
				});
				await tx.insert(users).values({
					id: DOCTOR_MSK,
					organizationId: ORG_MSK,
					fullName: "Врач Тестовый МСК Б342",
					role: "doctor",
					isMedicalWorker: true,
					canSignMedicalRecords: true,
					isActive: true,
				});
				await tx.insert(patients).values({
					id: PATIENT_MSK,
					organizationId: ORG_MSK,
					fullName: "Пациентов Тест МСК Б342",
					birthDate: "1990-05-15",
				});
				await tx.insert(visits).values({
					id: VISIT_MSK,
					organizationId: ORG_MSK,
					patientId: PATIENT_MSK,
					status: "draft",
				});
				await tx.insert(inventoryItems).values({
					id: IMPLANT_INV_MSK,
					organizationId: ORG_MSK,
					name: "Имплантат ТестБренд Ø4.0x10.0мм",
					category: "Имплантология",
					unit: "шт.",
					stockQuantity: "10",
					currentQty: "10",
					criticalThreshold: null,
					unitCostKopecks: 500_000n,
					pricePerUnitKopecks: 500_000n,
				});
				await tx.insert(clinicSettingsV2).values({
					organizationId: ORG_MSK,
					scopeType: "org",
					scopeId: ORG_MSK,
					settingKey: "implantology.warranty",
					valueJson: { warrantyMonths: 24, serviceLifeMonths: 120 },
				});
				await tx.insert(warrantyCertificates).values([
					{
						id: CERT_CYCLE_JAN31,
						organizationId: ORG_MSK,
						patientId: PATIENT_MSK,
						certificateNumber: "B342-CYC-JAN31",
						status: "active",
						checkupIntervalMonths: 1,
						itemsJson: [{ name: "Реставрация 16" }],
						warrantyMonths: 24,
						serviceLifeMonths: 60,
						issuedAt: new Date("2026-01-31T10:00:00.000Z"),
						expiresAt: new Date("2028-01-31T10:00:00.000Z"),
						integritySha256: "1".repeat(64),
					},
					{
						id: CERT_CYCLE_LEAP,
						organizationId: ORG_MSK,
						patientId: PATIENT_MSK,
						certificateNumber: "B342-CYC-LEAP",
						status: "active",
						checkupIntervalMonths: 12,
						itemsJson: [{ name: "Коронка 26" }],
						warrantyMonths: 36,
						serviceLifeMonths: 84,
						issuedAt: new Date("2024-02-29T10:00:00.000Z"),
						expiresAt: new Date("2027-02-28T10:00:00.000Z"),
						integritySha256: "2".repeat(64),
					},
					{
						id: CERT_CYCLE_MSK_MID,
						organizationId: ORG_MSK,
						patientId: PATIENT_MSK,
						certificateNumber: "B342-CYC-MSKMID",
						status: "active",
						checkupIntervalMonths: 6,
						itemsJson: [{ name: "Коронка 36" }],
						warrantyMonths: 24,
						serviceLifeMonths: 60,
						issuedAt: new Date("2025-08-30T14:30:00.000Z"),
						expiresAt: new Date("2027-08-30T14:30:00.000Z"),
						integritySha256: "3".repeat(64),
					},
					{
						id: CERT_CYCLE_EXP_CAP,
						organizationId: ORG_MSK,
						patientId: PATIENT_MSK,
						certificateNumber: "B342-CYC-CAP",
						status: "active",
						checkupIntervalMonths: 1,
						itemsJson: [{ name: "Реставрация 46" }],
						warrantyMonths: 1,
						serviceLifeMonths: 12,
						issuedAt: new Date("2026-01-31T10:00:00.000Z"),
						expiresAt: new Date("2026-02-28T10:00:00.000Z"),
						integritySha256: "4".repeat(64),
					},
					{
						id: CERT_CYCLE_AUG2024,
						organizationId: ORG_MSK,
						patientId: PATIENT_MSK,
						certificateNumber: "B342-CYC-AUG24",
						status: "active",
						checkupIntervalMonths: 6,
						itemsJson: [{ name: "Коронка 45" }],
						warrantyMonths: 24,
						serviceLifeMonths: 60,
						issuedAt: new Date("2024-08-31T10:00:00.000Z"),
						expiresAt: new Date("2026-08-31T10:00:00.000Z"),
						integritySha256: "6".repeat(64),
					},
					{
						id: CERT_CYCLE_JAN2025,
						organizationId: ORG_MSK,
						patientId: PATIENT_MSK,
						certificateNumber: "B342-CYC-JAN25",
						status: "active",
						checkupIntervalMonths: 1,
						itemsJson: [{ name: "Коронка 44" }],
						warrantyMonths: 12,
						serviceLifeMonths: 36,
						issuedAt: new Date("2025-01-31T10:00:00.000Z"),
						expiresAt: new Date("2026-01-31T10:00:00.000Z"),
						integritySha256: "7".repeat(64),
					},
					{
						id: CERT_CYCLE_DEC_MSK_2330,
						organizationId: ORG_MSK,
						patientId: PATIENT_MSK,
						certificateNumber: "B342-CYC-MSK2330",
						status: "active",
						checkupIntervalMonths: 6,
						itemsJson: [{ name: "Коронка 43" }],
						warrantyMonths: 24,
						serviceLifeMonths: 60,
						issuedAt: new Date("2025-08-30T23:30:00.000Z"),
						expiresAt: new Date("2027-08-30T23:30:00.000Z"),
						integritySha256: "8".repeat(64),
					},
				]);
				await tx.insert(labOrders).values([
					{
						id: LAB_ORDER_PASSPORT_2025,
						organizationId: ORG_MSK,
						patientId: PATIENT_MSK,
						doctorId: DOCTOR_MSK,
						orderNumber: "ЛО-2025-B342P1",
						secureToken: `tok-${LAB_ORDER_PASSPORT_2025}`,
						toothFdi: "15",
						material: "PMMA",
						colorVita: "A2",
						status: "completed",
						completedAt: new Date("2025-08-31T12:00:00.000Z"),
					},
					{
						id: LAB_ORDER_PASSPORT_2023,
						organizationId: ORG_MSK,
						patientId: PATIENT_MSK,
						doctorId: DOCTOR_MSK,
						orderNumber: "ЛО-2023-B342P2",
						secureToken: `tok-${LAB_ORDER_PASSPORT_2023}`,
						toothFdi: "14",
						material: "PMMA",
						colorVita: "A2",
						status: "completed",
						completedAt: new Date("2023-08-31T12:00:00.000Z"),
					},
					{
						id: LAB_ORDER_PASSPORT_MSK_MID,
						organizationId: ORG_MSK,
						patientId: PATIENT_MSK,
						doctorId: DOCTOR_MSK,
						orderNumber: "ЛО-2023-B342TZ",
						secureToken: `tok-${LAB_ORDER_PASSPORT_MSK_MID}`,
						toothFdi: "27",
						material: "PMMA",
						colorVita: "A2",
						status: "completed",
						completedAt: new Date("2023-08-30T22:30:00.000Z"),
					},
					{
						id: LAB_ORDER_PUBLIC_FALLBACK,
						organizationId: ORG_MSK,
						patientId: PATIENT_MSK,
						doctorId: DOCTOR_MSK,
						orderNumber: "ЛО-2024-B342PUB",
						secureToken: `tok-${LAB_ORDER_PUBLIC_FALLBACK}`,
						toothFdi: "21",
						material: "Диоксид циркония",
						colorVita: "A1",
						status: "completed",
						completedAt: new Date("2024-02-29T10:00:00.000Z"),
					},
				]);
				await tx.insert(patientImplantInstallations).values({
					id: IMPLANT_PUBLIC_LEAP,
					organizationId: ORG_MSK,
					patientId: PATIENT_MSK,
					surgeonDoctorId: DOCTOR_MSK,
					toothNumberFdi: 16,
					installedAt: new Date("2024-02-29T10:00:00.000Z"),
					implantBrand: "testbrand",
					implantDiameterMm: "4.00",
					implantLengthMm: "10.00",
					finalInsertionTorqueNcm: "40.00",
					initialProtocol: "delayed_loading",
					serialNumber: "SN-B342-MSK-LEAP",
				});
			});

			await withFixtureTenant(ORG_VLAT, async (tx) => {
				await tx.insert(organizations).values({
					id: ORG_VLAT,
					name: "Клиника Б342 Владивосток",
					clinicMode: "small_clinic",
				});
				await tx.insert(clinics).values({
					id: CLINIC_VLAT,
					organizationId: ORG_VLAT,
					name: "Филиал Б342 ВЛАД",
					address: "г. Владивосток, ул. Тестовая, 342",
					timezone: "Asia/Vladivostok",
				});
				await tx.insert(users).values({
					id: DOCTOR_VLAT,
					organizationId: ORG_VLAT,
					fullName: "Врач Тестовый ВЛАД Б342",
					role: "doctor",
					isMedicalWorker: true,
					canSignMedicalRecords: true,
					isActive: true,
				});
				await tx.insert(patients).values({
					id: PATIENT_VLAT,
					organizationId: ORG_VLAT,
					fullName: "Пациентов Тест ВЛАД Б342",
					birthDate: "1991-06-20",
				});
				await tx.insert(warrantyCertificates).values({
					id: CERT_CYCLE_VLAT_MID,
					organizationId: ORG_VLAT,
					patientId: PATIENT_VLAT,
					certificateNumber: "B342-CYC-VLATMID",
					status: "active",
					checkupIntervalMonths: 6,
					itemsJson: [{ name: "Коронка 11" }],
					warrantyMonths: 24,
					serviceLifeMonths: 60,
					issuedAt: new Date("2025-08-30T14:30:00.000Z"),
					expiresAt: new Date("2027-08-30T14:30:00.000Z"),
					integritySha256: "5".repeat(64),
				});
				await tx.insert(patientImplantInstallations).values({
					id: IMPLANT_PUBLIC_VLAT_MID,
					organizationId: ORG_VLAT,
					patientId: PATIENT_VLAT,
					surgeonDoctorId: DOCTOR_VLAT,
					toothNumberFdi: 26,
					installedAt: new Date("2025-08-30T14:30:00.000Z"),
					implantBrand: "testbrand",
					implantDiameterMm: "4.00",
					implantLengthMm: "10.00",
					finalInsertionTorqueNcm: "40.00",
					initialProtocol: "delayed_loading",
					serialNumber: "SN-B342-VLAT-MID",
				});
			});

			const secret = authTokenSecret();
			const mskClinicToken = signToken(
				{ organizationId: ORG_MSK, clinicId: CLINIC_MSK, type: "clinic" },
				secret,
				3600,
			);
			const mskStaffToken = (
				await issueStaffSession({
					organizationId: ORG_MSK,
					user: {
						id: DOCTOR_MSK,
						fullName: "Врач Тестовый МСК Б342",
						role: "doctor",
						isMedicalWorker: true,
						canSignMedicalRecords: true,
					},
					ttlSeconds: 3600,
				})
			).staffToken;
			mskHeaders = {
				[CLINIC_TOKEN_HEADER]: mskClinicToken,
				[STAFF_TOKEN_HEADER]: mskStaffToken,
			};

			const vlatClinicToken = signToken(
				{ organizationId: ORG_VLAT, clinicId: CLINIC_VLAT, type: "clinic" },
				secret,
				3600,
			);
			const vlatStaffToken = (
				await issueStaffSession({
					organizationId: ORG_VLAT,
					user: {
						id: DOCTOR_VLAT,
						fullName: "Врач Тестовый ВЛАД Б342",
						role: "doctor",
						isMedicalWorker: true,
						canSignMedicalRecords: true,
					},
					ttlSeconds: 3600,
				})
			).staffToken;
			vlatHeaders = {
				[CLINIC_TOKEN_HEADER]: vlatClinicToken,
				[STAFF_TOKEN_HEADER]: vlatStaffToken,
			};

			app = await createIdempotentTenantTestApp();
			await app.register(registerWarrantyRoutes);
			await app.register(registerClinicalImplantRoutes);
			await app.ready();
		});

		after(async () => {
			invalidateStaffSessionCache(DOCTOR_MSK, ORG_MSK);
			invalidateStaffSessionCache(DOCTOR_VLAT, ORG_VLAT);
			await app?.close();
			await purgeFixtureOrganizations([ORG_MSK, ORG_VLAT]);
			restoreEnv(savedEnv);
			resetAuthSecretCacheForTests();
			await endPool();
		});

		it("1. completeWarrantyCheckupCycleInTx clamps month ends, leap days, and respects MSK vs VLAT midnight", async () => {
			const cases = [
				{
					orgId: ORG_MSK,
					certId: CERT_CYCLE_JAN31,
					patientId: PATIENT_MSK,
					completedNow: new Date("2026-01-31T10:00:00.000Z"),
					expectedNextDueIso: "2026-02-28T10:00:00.000Z",
				},
				{
					orgId: ORG_MSK,
					certId: CERT_CYCLE_LEAP,
					patientId: PATIENT_MSK,
					completedNow: new Date("2024-02-29T10:00:00.000Z"),
					expectedNextDueIso: "2025-02-28T10:00:00.000Z",
				},
				{
					orgId: ORG_MSK,
					certId: CERT_CYCLE_MSK_MID,
					patientId: PATIENT_MSK,
					completedNow: new Date("2025-08-30T14:30:00.000Z"),
					expectedNextDueIso: "2026-02-28T14:30:00.000Z",
				},
				{
					orgId: ORG_VLAT,
					certId: CERT_CYCLE_VLAT_MID,
					patientId: PATIENT_VLAT,
					completedNow: new Date("2025-08-30T14:30:00.000Z"),
					expectedNextDueIso: "2026-02-27T14:30:00.000Z",
				},
				{
					orgId: ORG_MSK,
					certId: CERT_CYCLE_AUG2024,
					patientId: PATIENT_MSK,
					completedNow: new Date("2024-08-31T10:00:00.000Z"),
					expectedNextDueIso: "2025-02-28T10:00:00.000Z",
				},
				{
					orgId: ORG_MSK,
					certId: CERT_CYCLE_JAN2025,
					patientId: PATIENT_MSK,
					completedNow: new Date("2025-01-31T10:00:00.000Z"),
					expectedNextDueIso: "2025-02-28T10:00:00.000Z",
				},
				{
					orgId: ORG_MSK,
					certId: CERT_CYCLE_DEC_MSK_2330,
					patientId: PATIENT_MSK,
					completedNow: new Date("2025-08-30T23:30:00.000Z"),
					expectedNextDueIso: "2026-02-27T23:30:00.000Z",
				},
			] as const;

			for (const c of cases) {
				await withFixtureTenant(c.orgId, async (tx) => {
					const initial = await ensureInitialWarrantyCheckupCycleInTx(tx, {
						organizationId: c.orgId,
						certificateId: c.certId,
						patientId: c.patientId,
						nextRecallDate: c.completedNow,
						cycleNumber: 1,
					});
					const res = await completeWarrantyCheckupCycleInTx(tx, {
						organizationId: c.orgId,
						cycleId: initial.id,
						body: { notes: "Профосмотр пройден" },
						now: c.completedNow,
					});
					assert.ok(res.nextCycle, `expected nextCycle for ${c.certId}`);
					const expectedMs = Date.parse(c.expectedNextDueIso);
					assert.equal(
						res.nextCycle.windowStartDate.toISOString(),
						new Date(expectedMs - 14 * DAY_MS).toISOString(),
					);
					assert.equal(
						res.nextCycle.windowEndDate.toISOString(),
						new Date(expectedMs + 14 * DAY_MS).toISOString(),
					);
				});
			}

			// Negative: nextDue == cert.expiresAt (2026-02-28T10:00Z) must NOT spawn a next cycle
			await withFixtureTenant(ORG_MSK, async (tx) => {
				const initial = await ensureInitialWarrantyCheckupCycleInTx(tx, {
					organizationId: ORG_MSK,
					certificateId: CERT_CYCLE_EXP_CAP,
					patientId: PATIENT_MSK,
					nextRecallDate: new Date("2026-01-31T10:00:00.000Z"),
					cycleNumber: 1,
				});
				const res = await completeWarrantyCheckupCycleInTx(tx, {
					organizationId: ORG_MSK,
					cycleId: initial.id,
					body: { notes: "Финальный осмотр" },
					now: new Date("2026-01-31T10:00:00.000Z"),
				});
				assert.equal(res.nextCycle, null);
				const rows = await tx
					.select({ id: warrantyCheckupCycles.id })
					.from(warrantyCheckupCycles)
					.where(
						and(
							eq(warrantyCheckupCycles.organizationId, ORG_MSK),
							eq(warrantyCheckupCycles.warrantyCertificateId, CERT_CYCLE_EXP_CAP),
						),
					);
				assert.equal(rows.length, 1);
			});
		});

		it("2. POST /api/clinical/implants/installations sets nextRecallDate via addCalendarMonthsInClinicTz (not +180d)", async () => {
			const res = await app.inject({
				method: "POST",
				url: "/api/clinical/implants/installations",
				headers: {
					...mskHeaders,
					"content-type": "application/json",
					"idempotency-key": generateUuidV7(),
				},
				payload: {
					patientId: PATIENT_MSK,
					visitId: VISIT_MSK,
					toothNumberFdi: 36,
					implantBrand: "testbrand",
					implantDiameterMm: 4.0,
					implantLengthMm: 10.0,
					inventoryItemId: IMPLANT_INV_MSK,
					finalInsertionTorqueNcm: 40,
					baselineIsqMesiodistal: 74,
					baselineIsqBuccolingual: 76,
					boneDensityClass: "D2",
					operationPriceKopecks: 2_500_000,
				},
			});
			assert.equal(res.statusCode, 201, res.body);
			const installationId = res.json<{ installation?: { id?: string } }>().installation?.id;
			assert.ok(installationId);

			await withFixtureTenant(ORG_MSK, async (tx) => {
				const [inst] = await tx
					.select()
					.from(patientImplantInstallations)
					.where(eq(patientImplantInstallations.id, installationId))
					.limit(1);
				assert.ok(inst);
				const passportNumber = `IMP-PASSPORT-${inst.toothNumberFdi}-${inst.id.slice(0, 8).toUpperCase()}`;
				const [cert] = await tx
					.select()
					.from(warrantyCertificates)
					.where(
						and(
							eq(warrantyCertificates.organizationId, ORG_MSK),
							eq(warrantyCertificates.certificateNumber, passportNumber),
						),
					)
					.limit(1);
				assert.ok(cert);
				assert.ok(cert.nextRecallDate);
				const expectedRecall = addCalendarMonthsInClinicTz(
					inst.installedAt,
					6,
					"Europe/Moscow",
				);
				assert.equal(cert.nextRecallDate.toISOString(), expectedRecall.toISOString());
				const naive180d = new Date(inst.installedAt.getTime() + 180 * DAY_MS);
				assert.notEqual(cert.nextRecallDate.toISOString(), naive180d.toISOString());
			});
		});

		it("3. buildWarrantyPassportSnapshotInTx computes nextRecallDateObj via addCalendarMonthsYmd (not +180d)", async () => {
			await withFixtureTenant(ORG_MSK, async (tx) => {
				const snap2025 = await buildWarrantyPassportSnapshotInTx(
					tx,
					ORG_MSK,
					LAB_ORDER_PASSPORT_2025,
				);
				assert.equal(snap2025.kind, "ok");
				assert.equal(snap2025.nextRecallDateObj.toISOString(), "2026-02-28T00:00:00.000Z");

				const snap2023 = await buildWarrantyPassportSnapshotInTx(
					tx,
					ORG_MSK,
					LAB_ORDER_PASSPORT_2023,
				);
				assert.equal(snap2023.kind, "ok");
				assert.equal(snap2023.nextRecallDateObj.toISOString(), "2024-02-29T00:00:00.000Z");

				const snapMskMid = await buildWarrantyPassportSnapshotInTx(
					tx,
					ORG_MSK,
					LAB_ORDER_PASSPORT_MSK_MID,
				);
				assert.equal(snapMskMid.kind, "ok");
				assert.equal(snapMskMid.passport.fixationDate, "2023-08-31");
				assert.equal(snapMskMid.nextRecallDateObj.toISOString(), "2024-02-29T00:00:00.000Z");
			});
		});

		it("4. POST /api/warranty/certificates computes nextRecallDate via addCalendarMonthsInClinicTz and preserves explicit override", async () => {
			const cases = [
				{
					headers: mskHeaders,
					patientId: PATIENT_MSK,
					certificateNumber: "B342-CRT-2025EOM",
					issuedAt: "2025-08-31T10:00:00.000Z",
					expectedRecall: "2026-02-28T10:00:00.000Z",
				},
				{
					headers: mskHeaders,
					patientId: PATIENT_MSK,
					certificateNumber: "B342-CRT-2023LEAP",
					issuedAt: "2023-08-31T10:00:00.000Z",
					expectedRecall: "2024-02-29T10:00:00.000Z",
				},
				{
					headers: mskHeaders,
					patientId: PATIENT_MSK,
					certificateNumber: "B342-CRT-MSKMID",
					issuedAt: "2025-08-30T14:30:00.000Z",
					expectedRecall: "2026-02-28T14:30:00.000Z",
				},
				{
					headers: vlatHeaders,
					patientId: PATIENT_VLAT,
					certificateNumber: "B342-CRT-VLATMID",
					issuedAt: "2025-08-30T14:30:00.000Z",
					expectedRecall: "2026-02-27T14:30:00.000Z",
				},
			] as const;

			for (const c of cases) {
				const res = await app.inject({
					method: "POST",
					url: "/api/warranty/certificates",
					headers: {
						...c.headers,
						"content-type": "application/json",
						"idempotency-key": generateUuidV7(),
					},
					payload: {
						patientId: c.patientId,
						certificateNumber: c.certificateNumber,
						status: "active",
						items: [{ toothNumber: "16", clinicalWorkTitle: "Коронка" }],
						warrantyMonths: 24,
						serviceLifeMonths: 60,
						issuedAt: c.issuedAt,
						integritySha256: "a".repeat(64),
					},
				});
				assert.equal(res.statusCode, 201, `${c.certificateNumber}: ${res.body}`);
				const body = res.json<{ certificate: { nextRecallDate: string } }>();
				assert.equal(
					body.certificate.nextRecallDate,
					c.expectedRecall,
					c.certificateNumber,
				);
			}

			// Explicit nextRecallDate stays untouched verbatim
			const explicitRes = await app.inject({
				method: "POST",
				url: "/api/warranty/certificates",
				headers: {
					...mskHeaders,
					"content-type": "application/json",
					"idempotency-key": generateUuidV7(),
				},
				payload: {
					patientId: PATIENT_MSK,
					certificateNumber: "B342-CRT-EXPLICIT",
					status: "active",
					items: [{ toothNumber: "16", clinicalWorkTitle: "Коронка" }],
					warrantyMonths: 24,
					serviceLifeMonths: 60,
					issuedAt: "2025-08-31T10:00:00.000Z",
					nextRecallDate: "2026-05-10T09:00:00.000Z",
					integritySha256: "b".repeat(64),
				},
			});
			assert.equal(explicitRes.statusCode, 201, explicitRes.body);
			assert.equal(
				explicitRes.json<{ certificate: { nextRecallDate: string } }>().certificate
					.nextRecallDate,
				"2026-05-10T09:00:00.000Z",
			);
		});

		it("5. GET /api/public/warranty/:cert fallbacks (implants & labOrders) use addCalendarMonthsInClinicTz (no setUTCFullYear / +180d)", async (t) => {
			// Implant fallback: 2024-02-29 + 120m -> 2034-02-28 (not 2034-03-01), + 6m -> 2024-08-29 (not 2024-08-27)
			const impMskRes = await app.inject({
				method: "GET",
				url: `/api/public/warranty/${IMPLANT_PUBLIC_LEAP}`,
			});
			assert.equal(impMskRes.statusCode, 200, impMskRes.body);
			const impMskCert = impMskRes.json<{
				certificate: { expiresAt: string; nextRecallDate: string; clinicTimezone: string };
			}>().certificate;
			assert.equal(impMskCert.clinicTimezone, "Europe/Moscow");
			assert.equal(impMskCert.expiresAt, "2034-02-28T10:00:00.000Z");
			assert.equal(impMskCert.nextRecallDate, "2024-08-29T10:00:00.000Z");

			// Implant fallback in Asia/Vladivostok: 2025-08-30T14:30Z -> +6m = 2026-02-27T14:30Z
			const impVlatRes = await app.inject({
				method: "GET",
				url: `/api/public/warranty/${IMPLANT_PUBLIC_VLAT_MID}`,
			});
			assert.equal(impVlatRes.statusCode, 200, impVlatRes.body);
			const impVlatCert = impVlatRes.json<{
				certificate: { expiresAt: string; nextRecallDate: string; clinicTimezone: string };
			}>().certificate;
			assert.equal(impVlatCert.clinicTimezone, "Asia/Vladivostok");
			assert.equal(impVlatCert.nextRecallDate, "2026-02-27T14:30:00.000Z");

			// Lab order fallback: 2024-02-29 + 24m -> 2026-02-28 (not 2026-03-01), + 6m -> 2024-08-29
			t.mock.timers.enable({
				apis: ["Date"],
				now: new Date("2024-02-29T10:00:00.000Z"),
			});
			try {
				const labLeapRes = await app.inject({
					method: "GET",
					url: `/api/public/warranty/${LAB_ORDER_PUBLIC_FALLBACK}`,
				});
				assert.equal(labLeapRes.statusCode, 200, labLeapRes.body);
				const labLeapCert = labLeapRes.json<{
					certificate: { expiresAt: string; nextRecallDate: string };
				}>().certificate;
				assert.equal(labLeapCert.expiresAt, "2026-02-28T10:00:00.000Z");
				assert.equal(labLeapCert.nextRecallDate, "2024-08-29T10:00:00.000Z");
			} finally {
				t.mock.timers.reset();
			}

			// Lab order fallback: 2025-08-31 + 6m -> 2026-02-28 (not 2026-02-27 from +180d!)
			t.mock.timers.enable({
				apis: ["Date"],
				now: new Date("2025-08-31T10:00:00.000Z"),
			});
			try {
				const labEomRes = await app.inject({
					method: "GET",
					url: `/api/public/warranty/${LAB_ORDER_PUBLIC_FALLBACK}`,
				});
				assert.equal(labEomRes.statusCode, 200, labEomRes.body);
				const labEomCert = labEomRes.json<{
					certificate: { nextRecallDate: string };
				}>().certificate;
				assert.equal(labEomCert.nextRecallDate, "2026-02-28T10:00:00.000Z");
			} finally {
				t.mock.timers.reset();
			}
		});

		it("6. createAcquiringPaymentLinkService blocks unsafe failUrl/notificationUrl & spoofed originHeader before DB/bank", async () => {
			clearOriginEnv();
			process.env.NODE_ENV = "production";
			let txCalled = false;
			let adapterCalled = false;

			const neverTxRunner: AcquiringTxRunner = {
				runReadTx: async () => {
					txCalled = true;
					throw new Error("DB must not be touched on invalid URL");
				},
				runWriteTx: async () => {
					txCalled = true;
					throw new Error("DB must not be touched on invalid URL");
				},
			};

			const badUrls = [
				"javascript:alert(1)",
				"file:///etc/passwd",
				"data:text/html,<script>1</script>",
				"https://user:pass@evil.example/cb",
				"https://clinic.example@evil.example/cb",
				"//evil.example/cb",
				"https://clinic.example\r\nX-Injected: 1",
				"https://clinic.example/cb\r\nLocation: https://evil.example",
			] as const;

			for (const field of ["failUrl", "notificationUrl"] as const) {
				for (const badUrl of badUrls) {
					await assert.rejects(
						() =>
							createAcquiringPaymentLinkService(
								neverTxRunner,
								{
									organizationId: ORG_MSK,
									provider: "sberbank",
									patientId: PATIENT_MSK,
									amountKopecks: 100_000n,
									idempotencyKeyUuidV7: generateUuidV7(),
									returnUrl: "https://clinic.example/ok",
									[field]: badUrl,
								},
								{
									createAdapter: () => {
										adapterCalled = true;
										throw new Error("Adapter must not be called on invalid URL");
									},
								},
							),
						(err: unknown) =>
							err instanceof AcquiringGatewayError &&
							err.statusCode === 400 &&
							err.code === "ACQUIRING_FISCAL_INVARIANT_ERROR",
						`${field}=${badUrl}`,
					);
				}
			}

			// Note: explicit returnUrl/failUrl/notificationUrl validate HTTP(S) syntax & no userinfo
			// (no Host-header parsing inside acquiringGatewayService). Spoofed originHeader values
			// (including evil hosts and CRLF) fail closed when no configured origin is set.
			for (const spoofedOrigin of [
				"https://evil.example",
				"https://clinic.example\r\nX-Injected: 1",
				"https://clinic.example:9999/evil",
			] as const) {
				await assert.rejects(
					() =>
						createAcquiringPaymentLinkService(
							neverTxRunner,
							{
								organizationId: ORG_MSK,
								provider: "sberbank",
								patientId: PATIENT_MSK,
								amountKopecks: 100_000n,
								idempotencyKeyUuidV7: generateUuidV7(),
								originHeader: spoofedOrigin,
							},
							{
								createAdapter: () => {
									adapterCalled = true;
									throw new Error("Adapter must not be called on spoofed origin");
								},
							},
						),
					(err: unknown) =>
						err instanceof AcquiringGatewayError &&
						err.statusCode === 500 &&
						err.code === "ACQUIRING_NOT_CONFIGURED",
					`originHeader=${spoofedOrigin}`,
				);
			}

			assert.equal(txCalled, false);
			assert.equal(adapterCalled, false);

			// Valid https:// callback URLs pass through normalized, undefined/whitespace stay undefined
			const capturedCallbacks: Array<{
				failUrl: string | undefined;
				notificationUrl: string | undefined;
			}> = [];
			const fakeAdapter: AcquiringProviderAdapter = {
				providerCode: "sberbank",
				async createPaymentLink(input) {
					capturedCallbacks.push({
						failUrl: input.failUrl,
						notificationUrl: input.notificationUrl,
					});
					return {
						providerCode: "sberbank",
						providerPaymentId: `b342-pay-${capturedCallbacks.length}`,
						orderNumber: input.orderNumber,
						confirmationUrl: "https://ecomtest.sberbank.ru/pay/b342",
						fiscalReceiptTransmittedToProvider: false,
						rawProviderStatus: "0",
					};
				},
				async checkPaymentStatus(input) {
					return {
						providerCode: "sberbank",
						providerPaymentId: input.providerPaymentId,
						status: "pending",
						paidKopecks: 0n,
						rawStatus: "0",
					};
				},
				async refundPayment(input) {
					return {
						providerCode: "sberbank",
						providerRefundId: "b342-ref-1",
						status: "succeeded",
						refundKopecks: input.refundKopecks,
						fiscalReceiptTransmittedToProvider: false,
						message: "ok",
					};
				},
				async verifyAndParseWebhook() {
					throw new Error("unused");
				},
				async healthProbe() {
					return { ok: true, latencyMs: 1, humanMessageRu: "ok" };
				},
			};

			const realTxRunner: AcquiringTxRunner = {
				runReadTx: (fn) => withFixtureTenant(ORG_MSK, fn),
				runWriteTx: (fn) => withFixtureTenant(ORG_MSK, fn),
			};
			const serviceDeps = {
				resolveClinicContext: async () => ({
					providerCode: "sberbank" as const,
					fiscalizationOwner: "local_kkt" as const,
					providerConfig: {
						providerCode: "sberbank" as const,
						token: "synthetic-b342-token",
						webhookSecret: "synthetic-b342-secret",
					},
				}),
				createAdapter: () => fakeAdapter,
			};

			await createAcquiringPaymentLinkService(
				realTxRunner,
				{
					organizationId: ORG_MSK,
					provider: "sberbank",
					patientId: PATIENT_MSK,
					amountKopecks: 150_000n,
					idempotencyKeyUuidV7: generateUuidV7(),
					returnUrl: "https://clinic.example/ok",
					failUrl: "  https://clinic.example/fail?step=2  ",
					notificationUrl: "https://clinic.example/webhook/sber?v=1",
				},
				serviceDeps,
			);
			await createAcquiringPaymentLinkService(
				realTxRunner,
				{
					organizationId: ORG_MSK,
					provider: "sberbank",
					patientId: PATIENT_MSK,
					amountKopecks: 150_000n,
					idempotencyKeyUuidV7: generateUuidV7(),
					returnUrl: "https://clinic.example/ok",
					failUrl: "   ",
					notificationUrl: undefined,
				},
				serviceDeps,
			);

			assert.deepEqual(capturedCallbacks, [
				{
					failUrl: "https://clinic.example/fail?step=2",
					notificationUrl: "https://clinic.example/webhook/sber?v=1",
				},
				{
					failUrl: undefined,
					notificationUrl: undefined,
				},
			]);
		});

		it("7. FORCE RLS isolates ORG_MSK warranty cycles & implants from ORG_VLAT", async () => {
			await withTxLocalRlsTesterRole(
				{
					tenantId: ORG_VLAT,
					selectTables: [
						"warranty_certificates",
						"warranty_checkup_cycles",
						"patient_implant_installations",
					],
				},
				async (tx) => {
					const certs = await tx
						.select({ id: warrantyCertificates.id })
						.from(warrantyCertificates)
						.where(eq(warrantyCertificates.organizationId, ORG_MSK));
					assert.equal(certs.length, 0);

					const cycles = await tx
						.select({ id: warrantyCheckupCycles.id })
						.from(warrantyCheckupCycles)
						.where(eq(warrantyCheckupCycles.organizationId, ORG_MSK));
					assert.equal(cycles.length, 0);

					const implants = await tx
						.select({ id: patientImplantInstallations.id })
						.from(patientImplantInstallations)
						.where(eq(patientImplantInstallations.organizationId, ORG_MSK));
					assert.equal(implants.length, 0);
				},
			);
		});
	},
);
