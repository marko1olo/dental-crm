/**
 * batch500MedSecrecyTzSharedMoney6G.test.ts
 *
 * Live PG18 + Fastify + direct shared/web-lib 6G test suite for Batch500:
 * 1. `medicalSecrecyWarden.evaluateClinicalAccess` & HTTP `preSerialization` fail-closed on
 *    `isMedicalWorker: false` even for clinical roles (`doctor`, `assistant`, `head_doctor`, `owner`).
 * 2. `TelegramReferralLoyaltyService.bookAppointmentFromWebApp` converts wall-clock time via
 *    `localWallTimeToUtc` in `clinicTimezone` (`Asia/Vladivostok`, UTC+10) instead of host TZ,
 *    and rejects invalid calendar dates / `24:00`.
 * 3. `resolveDefaultDoctorForCreate`, `ensureTrainingSandboxInTx` (`userId: null`), and
 *    `fetchActiveDoctorProfiles` use `BOOKABLE_CLINICAL_ROLES` + `isMedicalWorker` / `isBookableClinician`.
 * 4. `renderEstimatePrintableHtml` and `commerceMl209` (`formatKopToRubLocale`,
 *    `generateAccountantExecutiveSummary`) route through SSOT `formatMinorMoney` and respect
 *    `KWD` (3 decimals), `EUR` (`de-DE`), `RUB`, and legacy `currencySymbol`.
 * 5. `extractStaffTokenClaims` & `canAccessClinicalTemplatesFromToken` handle real clinical and
 *    non-clinical demo hints accurately and fail-closed on explicit `isMedicalWorker: false`.
 */

import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { and, eq } from "drizzle-orm";
import Fastify from "fastify";
import {
	appointments,
	chairs,
	clinics,
	doctorCommissions,
	organizations,
	patients,
	users,
} from "../../db/schema.js";
import { resolveDefaultDoctorForCreate } from "../../routes/appointments/queries/appointmentDefaults.js";
import {
	ensureTrainingSandboxInTx,
	purgeTrainingSandboxInTx,
} from "../../routes/onboarding/trainingSandboxService.js";
import { fetchActiveDoctorProfiles } from "../../routes/payrollModules/payrollTypesAndQueries.js";
import { authTokenSecret, resetAuthSecretCacheForTests } from "../../security/authSecret.js";
import {
	evaluateClinicalAccess,
	registerMedicalSecrecyPayloadStripping,
} from "../../security/medicalSecrecyWarden.js";
import { TelegramReferralLoyaltyService } from "../../services/telegram/TelegramReferralLoyaltyService.js";
import { signToken } from "../../utils/cryptoHelper.js";
import {
	fixtureUuid,
	purgeFixtureOrganizations,
	withFixtureTenant,
} from "../support/fixtureOrganizations.js";
import { generateAccountantExecutiveSummary } from "../../../../../packages/shared/src/finance/commerceMl209/catalogBuilder.js";
import type { OneCCommerceMlPackage } from "../../../../../packages/shared/src/finance/commerceMl209/types.js";
import { formatKopToRubLocale } from "../../../../../packages/shared/src/finance/commerceMl209/xmlUtils.js";
import { renderEstimatePrintableHtml } from "../../../../../packages/shared/src/finance/estimateHtmlRenderer.js";
import { extractStaffTokenClaims } from "../../../../web/src/lib/denteRequestHeaders.js";
import { canAccessClinicalTemplatesFromToken } from "../../../../web/src/services/storage/statutoryCatalogCache.js";

const NS = "batch500MedSecrecyTzSharedMoney";
const TEST_SECRET = "batch500-test-secret-key-padded-to-52-bytes-".padEnd(52, "z");

const ORG_SOLO_VLAD = fixtureUuid(NS, 1);
const CLINIC_SOLO_VLAD = fixtureUuid(NS, 2);
const CHAIR_SOLO_VLAD = fixtureUuid(NS, 3);
const SOLO_OWNER_ID = fixtureUuid(NS, 4);
const SOLO_PATIENT_ID = fixtureUuid(NS, 5);

const ORG_MULTI_EMPTY = fixtureUuid(NS, 11);
const CLINIC_MULTI_EMPTY = fixtureUuid(NS, 12);
const MULTI_INVESTOR_OWNER_ID = fixtureUuid(NS, 13);
const MULTI_NONMED_DOCTOR_ID = fixtureUuid(NS, 14);
const MULTI_ACCOUNTANT_MED_ID = fixtureUuid(NS, 15);

const ORG_HEAD_PAYROLL = fixtureUuid(NS, 21);
const CLINIC_HEAD_PAYROLL = fixtureUuid(NS, 22);
const HEAD_DOCTOR_ID = fixtureUuid(NS, 23);
const INVESTOR_PAYROLL_OWNER_ID = fixtureUuid(NS, 24);
const NONMED_PAYROLL_DOCTOR_ID = fixtureUuid(NS, 25);
const ACTIVE_NONMED_WITH_CLAW_APPT_ID = fixtureUuid(NS, 26);
const PAYROLL_PATIENT_ID = fixtureUuid(NS, 27);

function makeUnsignedToken(payload: Record<string, unknown>): string {
	return `${Buffer.from(JSON.stringify(payload), "utf8").toString("base64url")}.sig`;
}

function makeSample1CPackage(): OneCCommerceMlPackage {
	return {
		packageId: "b500-pkg-1",
		generatedAtIso: "2026-11-25T10:00:00.000Z",
		exportPeriodStartIso: "2026-11-01",
		exportPeriodEndIso: "2026-11-30",
		clinic: {
			id: "clinic-b500",
			name: "Стоматология Тест",
			fullName: "ООО «Стоматология Тест»",
			inn: "7707083893",
			kpp: "770701001",
			ogrn: null,
			address: "г. Владивосток",
			phone: "+74230000000",
			email: null,
			bankAccount: null,
			bankBik: null,
			bankName: null,
			bankCorrAccount: null,
			chiefDoctorName: null,
			chiefAccountantName: null,
			defaultWarehouseName: "Основной склад",
			defaultCashRegisterName: "Касса №1",
			prefix1C: "ST",
		},
		chartOfAccounts: {
			accountSalesRevenue: "90.01.1",
			accountSalesCost: "90.02.1",
			accountMaterials: "10.01",
			accountConsumables: "10.06",
			accountProductionCost: "20.01",
			accountGeneralExpense: "26",
			accountCashDesk: "50.01",
			accountBankCurrent: "51",
			accountAcquiringTransit: "57.03",
			accountBuyersSettlement: "62.01",
			accountAdvancesReceived: "62.02",
			accountRetailBuyers: "62.Р",
			accountPayroll: "70",
			accountNdfl: "68.01",
			accountSocialTaxes: "69.01",
		},
		retailSalesDocument: {
			id: "rs-b500",
			documentNumber: "РП-500",
			documentDateIso: "2026-11-25",
			documentTime: "18:00:00",
			periodLabelRu: "Ноябрь 2026",
			cashRegisterName: "Касса №1",
			warehouseName: "Основной склад",
			items: [],
			payments: [
				{
					id: "pay-1",
					tenderType: "cash",
					tenderTitleRu: "Наличные",
					amountKopecks: 12345,
					accountCode: "50.01",
				},
			],
			totalRevenueKopecks: 12345,
			totalDiscountKopecks: 0,
			totalVatKopecks: 0,
		},
		medicalActs: [],
		materialWriteoffDocument: {
			id: "mw-b500",
			documentNumber: "ТН-500",
			documentDateIso: "2026-11-25",
			documentTime: "19:00:00",
			periodLabelRu: "Ноябрь 2026",
			senderWarehouseName: "Основной склад",
			recipientDepartmentName: "Отделение",
			items: [],
			totalCostKopecks: 5000,
			reasonRu: "Списание по техкарте",
		},
		payrollDocument: null,
	};
}

describe(
	"Batch500 6G: medicalSecrecyWarden, Vladivostok TZ, BOOKABLE_CLINICAL_ROLES, shared money & web token claims",
	{ concurrency: 1 },
	() => {
		const prevAuthSecret = process.env.AUTH_TOKEN_SECRET;
		const prevDenteAuthSecret = process.env.DENTE_AUTH_TOKEN_SECRET;

		before(async () => {
			process.env.AUTH_TOKEN_SECRET = TEST_SECRET;
			process.env.DENTE_AUTH_TOKEN_SECRET = TEST_SECRET;
			resetAuthSecretCacheForTests();

			await purgeFixtureOrganizations([
				ORG_SOLO_VLAD,
				ORG_MULTI_EMPTY,
				ORG_HEAD_PAYROLL,
			]);

			await withFixtureTenant(ORG_SOLO_VLAD, async (tx) => {
				await tx.insert(organizations).values({
					id: ORG_SOLO_VLAD,
					name: "ИП Соло Владивосток Б500",
					clinicMode: "solo_doctor",
				});
				await tx.insert(clinics).values({
					id: CLINIC_SOLO_VLAD,
					organizationId: ORG_SOLO_VLAD,
					name: "Кабинет Владивосток",
					timezone: "Asia/Vladivostok",
				});
				await tx.insert(chairs).values({
					id: CHAIR_SOLO_VLAD,
					organizationId: ORG_SOLO_VLAD,
					clinicId: CLINIC_SOLO_VLAD,
					name: "Кресло ВЛД-1",
					isActive: true,
				});
				await tx.insert(users).values({
					id: SOLO_OWNER_ID,
					organizationId: ORG_SOLO_VLAD,
					fullName: "Владелец Соло Владивосток",
					email: "solo-vld@b500.test",
					role: "owner",
					specialties: null,
					isMedicalWorker: true,
					isActive: true,
				});
				await tx.insert(patients).values({
					id: SOLO_PATIENT_ID,
					organizationId: ORG_SOLO_VLAD,
					fullName: "Пациент Владивосток",
					phone: "+79005550001",
				});
			});

			await withFixtureTenant(ORG_MULTI_EMPTY, async (tx) => {
				await tx.insert(organizations).values({
					id: ORG_MULTI_EMPTY,
					name: "Клиника Без Практикующих Б500",
					clinicMode: "small_clinic",
				});
				await tx.insert(clinics).values({
					id: CLINIC_MULTI_EMPTY,
					organizationId: ORG_MULTI_EMPTY,
					name: "Филиал Пустой",
					timezone: "Europe/Moscow",
				});
				await tx.insert(users).values([
					{
						id: MULTI_INVESTOR_OWNER_ID,
						organizationId: ORG_MULTI_EMPTY,
						fullName: "Инвестор Владелец",
						email: "inv@b500.test",
						role: "owner",
						specialties: [],
						isMedicalWorker: true,
						isActive: true,
					},
					{
						id: MULTI_NONMED_DOCTOR_ID,
						organizationId: ORG_MULTI_EMPTY,
						fullName: "Немед Врач",
						email: "nonmed-doc@b500.test",
						role: "doctor",
						specialties: ["therapy"],
						isMedicalWorker: false,
						isActive: true,
					},
					{
						id: MULTI_ACCOUNTANT_MED_ID,
						organizationId: ORG_MULTI_EMPTY,
						fullName: "Бухгалтер Медфлаг",
						email: "acc-med@b500.test",
						role: "accountant",
						specialties: ["therapy"],
						isMedicalWorker: true,
						isActive: true,
					},
				]);
			});

			await withFixtureTenant(ORG_HEAD_PAYROLL, async (tx) => {
				await tx.insert(organizations).values({
					id: ORG_HEAD_PAYROLL,
					name: "Клиника Главврач ЗП Б500",
					clinicMode: "small_clinic",
				});
				await tx.insert(clinics).values({
					id: CLINIC_HEAD_PAYROLL,
					organizationId: ORG_HEAD_PAYROLL,
					name: "Филиал ЗП",
					timezone: "Europe/Moscow",
				});
				await tx.insert(patients).values({
					id: PAYROLL_PATIENT_ID,
					organizationId: ORG_HEAD_PAYROLL,
					fullName: "Пациент ЗП",
					phone: "+79005550009",
				});
				await tx.insert(users).values([
					{
						id: HEAD_DOCTOR_ID,
						organizationId: ORG_HEAD_PAYROLL,
						fullName: "Главврач Принимающий",
						email: "head@b500.test",
						role: "head_doctor",
						specialties: ["orthopedics"],
						isMedicalWorker: true,
						isActive: true,
					},
					{
						id: INVESTOR_PAYROLL_OWNER_ID,
						organizationId: ORG_HEAD_PAYROLL,
						fullName: "Владелец Инвестор Немедик",
						email: "inv-pay@b500.test",
						role: "owner",
						specialties: [],
						isMedicalWorker: false,
						isActive: true,
					},
					{
						id: NONMED_PAYROLL_DOCTOR_ID,
						organizationId: ORG_HEAD_PAYROLL,
						fullName: "Доктор С Активностью Немедик",
						email: "nonmed-pay@b500.test",
						role: "doctor",
						specialties: ["therapy"],
						isMedicalWorker: false,
						isActive: true,
					},
				]);
				await tx.insert(doctorCommissions).values({
					organizationId: ORG_HEAD_PAYROLL,
					userId: HEAD_DOCTOR_ID,
					doctorId: HEAD_DOCTOR_ID,
					commissionPercent: "25.00",
					commissionPct: "25.00",
					isActive: true,
				});
				await tx.insert(appointments).values({
					id: ACTIVE_NONMED_WITH_CLAW_APPT_ID,
					organizationId: ORG_HEAD_PAYROLL,
					patientId: PAYROLL_PATIENT_ID,
					doctorUserId: NONMED_PAYROLL_DOCTOR_ID,
					startsAt: new Date("2026-11-10T09:00:00.000Z"),
					endsAt: new Date("2026-11-10T09:30:00.000Z"),
					status: "completed",
				});
			});
		});

		after(async () => {
			await purgeFixtureOrganizations([
				ORG_SOLO_VLAD,
				ORG_MULTI_EMPTY,
				ORG_HEAD_PAYROLL,
			]);
			if (prevAuthSecret === undefined) delete process.env.AUTH_TOKEN_SECRET;
			else process.env.AUTH_TOKEN_SECRET = prevAuthSecret;
			if (prevDenteAuthSecret === undefined) delete process.env.DENTE_AUTH_TOKEN_SECRET;
			else process.env.DENTE_AUTH_TOKEN_SECRET = prevDenteAuthSecret;
			resetAuthSecretCacheForTests();
		});

		it("1. medicalSecrecyWarden blocks isMedicalWorker: false even for clinical roles & strips HTTP payload", async () => {
			for (const clinicalRole of ["doctor", "assistant", "head_doctor", "nurse", "surgeon"]) {
				const denied = evaluateClinicalAccess(clinicalRole, { isMedicalWorker: false });
				assert.equal(
					denied.hasClinicalAccess,
					false,
					`Role "${clinicalRole}" with isMedicalWorker=false must be denied`,
				);
				assert.equal(denied.normalizedRole, clinicalRole);

				const allowedExplicit = evaluateClinicalAccess(clinicalRole, { isMedicalWorker: true });
				assert.equal(allowedExplicit.hasClinicalAccess, true);

				const allowedLegacy = evaluateClinicalAccess(clinicalRole);
				assert.equal(allowedLegacy.hasClinicalAccess, true);
			}

			const nonMedOwner = evaluateClinicalAccess("owner", { isMedicalWorker: false });
			assert.equal(nonMedOwner.hasClinicalAccess, false);
			assert.equal(nonMedOwner.normalizedRole, "owner_non_medical");
			assert.equal(evaluateClinicalAccess("owner").hasClinicalAccess, true);

			// Live Fastify preSerialization hook check
			const app = Fastify({ logger: false });
			registerMedicalSecrecyPayloadStripping(app);
			app.get("/api/b500-clinical-check", async (_req, reply) =>
				reply.send({
					id: "p-1",
					fullName: "Иван Тестов",
					diagnosis: "K02.1 Кариес",
					mkb10: "K02.1",
				}),
			);
			await app.ready();
			try {
				const nonMedDocToken = signToken(
					{
						organizationId: ORG_SOLO_VLAD,
						userId: MULTI_NONMED_DOCTOR_ID,
						role: "doctor",
						isMedicalWorker: false,
					},
					authTokenSecret(),
				);
				const strippedRes = await app.inject({
					method: "GET",
					url: "/api/b500-clinical-check",
					headers: { "x-dente-staff-token": nonMedDocToken },
				});
				assert.equal(strippedRes.statusCode, 200);
				const strippedBody = strippedRes.json<Record<string, unknown>>();
				assert.equal("diagnosis" in strippedBody, false);
				assert.equal("mkb10" in strippedBody, false);
				assert.equal(strippedBody.fullName, "Иван Тестов");

				const realDocToken = signToken(
					{
						organizationId: ORG_SOLO_VLAD,
						userId: SOLO_OWNER_ID,
						role: "doctor",
						isMedicalWorker: true,
					},
					authTokenSecret(),
				);
				const fullRes = await app.inject({
					method: "GET",
					url: "/api/b500-clinical-check",
					headers: { "x-dente-staff-token": realDocToken },
				});
				assert.equal(fullRes.statusCode, 200);
				const fullBody = fullRes.json<Record<string, unknown>>();
				assert.equal(fullBody.diagnosis, "K02.1 Кариес");
			} finally {
				await app.close();
			}
		});

		it("2. Telegram bookAppointmentFromWebApp converts Asia/Vladivostok wall-clock time to exact UTC instant", async () => {
			const res = await TelegramReferralLoyaltyService.bookAppointmentFromWebApp(
				ORG_SOLO_VLAD,
				SOLO_PATIENT_ID,
				{
					doctorId: SOLO_OWNER_ID,
					date: "2026-11-25",
					time: "09:00",
					serviceName: "Осмотр ВЛД",
				},
			);
			assert.equal(res.success, true, res.message);
			assert.ok(res.appointmentId);

			await withFixtureTenant(ORG_SOLO_VLAD, async (tx) => {
				const [appt] = await tx
					.select({ startsAt: appointments.startsAt, endsAt: appointments.endsAt })
					.from(appointments)
					.where(
						and(
							eq(appointments.organizationId, ORG_SOLO_VLAD),
							eq(appointments.id, res.appointmentId),
						),
					)
					.limit(1);
				assert.ok(appt);
				// Asia/Vladivostok is UTC+10: 2026-11-25 09:00 local === 2026-11-24T23:00:00.000Z
				assert.equal(appt.startsAt.toISOString(), "2026-11-24T23:00:00.000Z");
				assert.equal(appt.endsAt.toISOString(), "2026-11-24T23:45:00.000Z");
			});

			const badDate = await TelegramReferralLoyaltyService.bookAppointmentFromWebApp(
				ORG_SOLO_VLAD,
				SOLO_PATIENT_ID,
				{ doctorId: SOLO_OWNER_ID, date: "2026-02-30", time: "09:00" },
			);
			assert.equal(badDate.success, false);
			assert.equal(badDate.errorCode, "APPOINTMENT_DATE_INVALID");

			const badTime = await TelegramReferralLoyaltyService.bookAppointmentFromWebApp(
				ORG_SOLO_VLAD,
				SOLO_PATIENT_ID,
				{ doctorId: SOLO_OWNER_ID, date: "2026-11-25", time: "24:00" },
			);
			assert.equal(badTime.success, false);
			assert.equal(badTime.errorCode, "APPOINTMENT_TIME_INVALID");
		});

		it("3. appointmentDefaults, trainingSandboxService & payrollTypesAndQueries honor BOOKABLE_CLINICAL_ROLES + isMedicalWorker", async () => {
			// appointmentDefaults
			const soloDefault = await withFixtureTenant(ORG_SOLO_VLAD, (tx) =>
				resolveDefaultDoctorForCreate(tx, ORG_SOLO_VLAD),
			);
			assert.equal(soloDefault, SOLO_OWNER_ID);

			const emptyDefault = await withFixtureTenant(ORG_MULTI_EMPTY, (tx) =>
				resolveDefaultDoctorForCreate(tx, ORG_MULTI_EMPTY),
			);
			assert.equal(emptyDefault, undefined);

			const headDefault = await withFixtureTenant(ORG_HEAD_PAYROLL, (tx) =>
				resolveDefaultDoctorForCreate(tx, ORG_HEAD_PAYROLL),
			);
			assert.equal(headDefault, HEAD_DOCTOR_ID);

			// trainingSandboxService (userId: null)
			const soloSnap = await withFixtureTenant(ORG_SOLO_VLAD, async (tx) => {
				const snap = await ensureTrainingSandboxInTx(tx, ORG_SOLO_VLAD, null);
				assert.ok(snap.appointmentId);
				const [appt] = await tx
					.select({ doctorUserId: appointments.doctorUserId })
					.from(appointments)
					.where(eq(appointments.id, snap.appointmentId))
					.limit(1);
				assert.equal(appt?.doctorUserId, SOLO_OWNER_ID);
				await purgeTrainingSandboxInTx(tx, ORG_SOLO_VLAD, null);
				return snap;
			});
			assert.equal(soloSnap.active, true);

			await withFixtureTenant(ORG_MULTI_EMPTY, async (tx) => {
				const snap = await ensureTrainingSandboxInTx(tx, ORG_MULTI_EMPTY, null);
				assert.ok(snap.appointmentId);
				const [appt] = await tx
					.select({ doctorUserId: appointments.doctorUserId })
					.from(appointments)
					.where(eq(appointments.id, snap.appointmentId))
					.limit(1);
				assert.equal(appt?.doctorUserId, null);
				await purgeTrainingSandboxInTx(tx, ORG_MULTI_EMPTY, null);
			});

			// fetchActiveDoctorProfiles
			const activeOnly = await fetchActiveDoctorProfiles(ORG_HEAD_PAYROLL);
			assert.deepEqual(
				activeOnly.map((d) => d.id),
				[HEAD_DOCTOR_ID],
				"Active-only payroll doctor list must include head_doctor and exclude non-medical owner/doctor",
			);
			assert.equal(activeOnly[0]?.commissionPercent, 25);

			const withActivity = await fetchActiveDoctorProfiles(ORG_HEAD_PAYROLL, undefined, {
				includeInactiveWithActivity: true,
				fromDate: new Date("2026-11-01T00:00:00.000Z"),
				toDate: new Date("2026-11-30T23:59:59.999Z"),
				periodMonth: "2026-11",
			});
			const withActivityIds = new Set(withActivity.map((d) => d.id));
			assert.equal(withActivityIds.has(HEAD_DOCTOR_ID), true);
			assert.equal(withActivityIds.has(NONMED_PAYROLL_DOCTOR_ID), true);
			assert.equal(withActivityIds.has(INVESTOR_PAYROLL_OWNER_ID), false);
		});

		it("4. estimateHtmlRenderer & commerceMl209 respect KWD (3dp), EUR (de-DE), RUB & legacy currencySymbol via formatMinorMoney", () => {
			const baseEstimate = {
				estimateNumber: "EST-500",
				date: "2026-11-25",
				clinic: { name: "Test Clinic" },
				patient: { fullName: "Patient One" },
				stages: [
					{
						stageNumber: 1,
						name: "Stage 1",
						totalKopecks: 12345,
						items: [
							{
								id: "it-1",
								name: "Consultation",
								quantity: 1,
								priceKopecks: 12345,
								totalKopecks: 12345,
							},
						],
					},
				],
				subtotalKopecks: 12345,
				discountKopecks: 200,
				totalPayableKopecks: 12145,
			};

			const kwdHtml = renderEstimatePrintableHtml({
				...baseEstimate,
				currencyCode: "KWD",
			});
			assert.equal(kwdHtml.includes("12.345"), true, kwdHtml);
			assert.equal(kwdHtml.includes("12.145"), true, kwdHtml);
			assert.equal(kwdHtml.includes("0.200"), true, kwdHtml);
			assert.equal(kwdHtml.includes("KWD"), true, kwdHtml);
			assert.equal(kwdHtml.includes("₽"), false);
			assert.equal(kwdHtml.includes("Сумма прописью"), false);
			assert.equal(kwdHtml.includes("ст. 149 НК РФ"), false);

			const eurHtml = renderEstimatePrintableHtml({
				...baseEstimate,
				currencyCode: "EUR",
				locale: "de-DE",
			});
			const eurNorm = eurHtml.replace(/\u00a0/g, " ");
			assert.equal(eurNorm.includes("123,45 €"), true, eurNorm);
			assert.equal(eurNorm.includes("121,45 €"), true, eurNorm);
			assert.equal(eurNorm.includes("₽"), false);
			assert.equal(eurNorm.includes("Сумма прописью"), false);

			const rubHtml = renderEstimatePrintableHtml(baseEstimate);
			const rubNorm = rubHtml.replace(/\u00a0/g, " ");
			assert.equal(rubNorm.includes("123,45 ₽"), true, rubNorm);
			assert.equal(rubNorm.includes("121,45 ₽"), true, rubNorm);
			assert.equal(rubNorm.includes("Сумма прописью:"), true);
			assert.equal(rubNorm.includes("ст. 149 НК РФ"), true);

			const symbolHtml = renderEstimatePrintableHtml({
				...baseEstimate,
				currencySymbol: "₸",
			});
			assert.equal(symbolHtml.includes("₸"), true);
			assert.equal(symbolHtml.includes("₽"), false);
			assert.equal(symbolHtml.includes("Сумма прописью"), false);

			// commerceMl209
			assert.equal(formatKopToRubLocale(12345, { currencyCode: "KWD" }).includes("12.345"), true);
			assert.equal(
				formatKopToRubLocale(12345, { currencyCode: "EUR", locale: "de-DE" }).replace(/\u00a0/g, " "),
				"123,45 €",
			);
			assert.equal(
				formatKopToRubLocale(12345).replace(/\u00a0/g, " "),
				"123,45 ₽",
			);

			const pkg = makeSample1CPackage();
			const summaryKwd = generateAccountantExecutiveSummary(pkg, { currencyCode: "KWD" });
			assert.equal(summaryKwd.includes("12.345"), true, summaryKwd);
			assert.equal(summaryKwd.includes("0.000"), true, summaryKwd);
			assert.equal(summaryKwd.includes("₽"), false);

			const summaryEur = generateAccountantExecutiveSummary({
				...pkg,
				currencyCode: "EUR",
				locale: "de-DE",
			});
			assert.equal(summaryEur.replace(/\u00a0/g, " ").includes("123,45 €"), true, summaryEur);
			assert.equal(summaryEur.includes("₽"), false);
		});

		it("5. denteRequestHeaders demo role mapping & statutoryCatalogCache fail-closed isMedicalWorker=false", () => {
			for (const roleHint of ["assistant", "nurse", "senior_nurse", "dental_technician"]) {
				const claims = extractStaffTokenClaims(`demo-showcase-staff-token-${roleHint}`);
				assert.equal(claims.role, roleHint);
				assert.equal(claims.isMedicalWorker, true, `${roleHint} must be isMedicalWorker=true`);
				assert.equal(claims.canSignMedicalRecords, false, `${roleHint} must not sign medical records`);
			}

			const headClaims = extractStaffTokenClaims("demo-showcase-staff-token-head_doctor");
			assert.equal(headClaims.role, "head_doctor");
			assert.equal(headClaims.isMedicalWorker, true);
			assert.equal(headClaims.canSignMedicalRecords, true);

			for (const nonMedHint of ["accountant", "curator", "marketer", "administrator", "receptionist", "call_center"]) {
				const claims = extractStaffTokenClaims(`demo-showcase-staff-token-${nonMedHint}`);
				assert.equal(claims.role, nonMedHint);
				assert.equal(claims.isMedicalWorker, false, `${nonMedHint} must be isMedicalWorker=false`);
				assert.equal(claims.canSignMedicalRecords, false);
				assert.equal(canAccessClinicalTemplatesFromToken(`demo-showcase-staff-token-${nonMedHint}`), false);
			}

			// Fail-closed for explicit isMedicalWorker: false even on clinical roles
			assert.equal(
				canAccessClinicalTemplatesFromToken(makeUnsignedToken({ role: "doctor", isMedicalWorker: false })),
				false,
			);
			assert.equal(
				canAccessClinicalTemplatesFromToken(makeUnsignedToken({ role: "assistant", isMedicalWorker: false })),
				false,
			);
			assert.equal(
				canAccessClinicalTemplatesFromToken(makeUnsignedToken({ role: "owner", isMedicalWorker: false })),
				false,
			);

			// Preserved compatibility for demo clinical roles & legacy owner JWT without claim
			assert.equal(canAccessClinicalTemplatesFromToken("demo-showcase-staff-token-assistant"), true);
			assert.equal(canAccessClinicalTemplatesFromToken("demo-showcase-staff-token-senior_nurse"), true);
			assert.equal(canAccessClinicalTemplatesFromToken("demo-showcase-staff-token-head_doctor"), true);
			assert.equal(canAccessClinicalTemplatesFromToken("demo-showcase-staff-token-dental_technician"), false);
			assert.equal(canAccessClinicalTemplatesFromToken(makeUnsignedToken({ role: "owner" })), true);
		});
	},
);
