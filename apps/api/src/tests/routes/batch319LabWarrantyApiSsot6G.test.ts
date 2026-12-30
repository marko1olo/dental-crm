/**
 * Batch319 6G PG18 Suite:
 * 1. labOrderMarkInstalledDb: uses SSOT calculateWarrantyTerms(material, workType) and
 *    addCalendarMonthsInClinicTz (no hardcoded 24/60 months, no Date.UTC leap-day rollover).
 *    - ZrO2 -> 60/120 months
 *    - e.max -> 36/84 months
 *    - PMMA -> 6/12 months
 *    - 2024-02-29 + 24 months -> 2026-02-28 (not 2026-03-01)
 *    - 2024-02-29 + 6 months -> 2024-08-29, nextRecallDate -> 2024-08-29
 *    - Multi-item order stores per-item warrantyTerms in itemsJson
 *    - Unknown/missing material falls back cleanly to 24/60 months
 * 2. warrantyPassportHandler (buildWarrantyPassportSnapshotInTx): uses addCalendarMonthsYmd
 *    instead of Date.setUTCMonth overflow.
 *    - 2024-01-31 + 1 month (custom check / end-of-month via 2027-08-31 + 6 months = 2028-02-29,
 *      and 2023-08-31 + 6 months = 2024-02-29, and 2025-08-31 + 6 months = 2026-02-28)
 *    - 2024-02-29 + 36 months (e.max) -> 2027-02-28 (not 2027-03-01)
 *    - 2024-02-29 + 60 months (ZrO2) -> 2029-02-28 (not 2029-03-01)
 *    - integritySha256 matches expiresAt = addCalendarMonthsYmd(fixationDateIso, warrantyMonths)
 *    - FORCE RLS isolates ORG_A rows from ORG_B
 */

import assert from "node:assert/strict";
import { randomBytes, createHash } from "node:crypto";
import { after, before, describe, it } from "node:test";
import { eq } from "drizzle-orm";
import {
	clinics,
	labItems,
	labOrders,
	organizations,
	patients,
	users,
	warrantyCertificates,
} from "../../db/schema.js";
import { executeLabOrderMarkInstalled } from "../../routes/lab/paymentModules/labOrderMarkInstalledDb.js";
import { buildWarrantyPassportSnapshotInTx } from "../../routes/lab/pipelineModules/warrantyPassportHandler.js";
import {
	fixtureUuid,
	purgeFixtureOrganizations,
	withFixtureTenant,
} from "../support/fixtureOrganizations.js";
import { withTxLocalRlsTesterRole } from "../support/rlsTesterRole.js";

const NS = `batch319_${randomBytes(4).toString("hex")}`;
const ORG_A = fixtureUuid(NS, 1);
const ORG_B = fixtureUuid(NS, 2);
const CLINIC_A = fixtureUuid(NS, 10);
const CLINIC_B = fixtureUuid(NS, 11);
const DOCTOR_A = fixtureUuid(NS, 20);
const PATIENT_A = fixtureUuid(NS, 30);

const ORDER_ZRO2_LEAP = fixtureUuid(NS, 40);
const ORDER_EMAX_LEAP = fixtureUuid(NS, 41);
const ORDER_PMMA_LEAP = fixtureUuid(NS, 42);
const ORDER_MULTI_MIX = fixtureUuid(NS, 43);
const ORDER_UNKNOWN_MAT = fixtureUuid(NS, 44);
const ORDER_PASSPORT_PMMA_EOM_LEAP = fixtureUuid(NS, 45);
const ORDER_PASSPORT_PMMA_EOM_COMMON = fixtureUuid(NS, 46);
const ORDER_PASSPORT_EMAX_LEAP = fixtureUuid(NS, 47);
const ORDER_PASSPORT_ZRO2_LEAP = fixtureUuid(NS, 48);
const ORDER_PASSPORT_TZ_MIDNIGHT = fixtureUuid(NS, 49);

const LEAP_INSTANT = new Date("2024-02-29T10:30:00.000Z");

describe("Batch319 Lab Warranty SSOT & End-of-Month Calendar Math (PG18 + FORCE RLS)", () => {
	const savedEnv = {
		NODE_ENV: process.env.NODE_ENV,
		DENTE_DEV_ALLOW_HEADER_ORG: process.env.DENTE_DEV_ALLOW_HEADER_ORG,
		DENTE_CLINICAL_ALLOW_UNGUARDED_MUTATIONS:
			process.env.DENTE_CLINICAL_ALLOW_UNGUARDED_MUTATIONS,
		DENTE_CLINICAL_ALLOW_UNGUARDED_READS:
			process.env.DENTE_CLINICAL_ALLOW_UNGUARDED_READS,
	};

	before(async () => {
		process.env.NODE_ENV = "test";
		process.env.DENTE_DEV_ALLOW_HEADER_ORG = "0";
		process.env.DENTE_CLINICAL_ALLOW_UNGUARDED_MUTATIONS = "0";
		process.env.DENTE_CLINICAL_ALLOW_UNGUARDED_READS = "0";

		await purgeFixtureOrganizations([ORG_A, ORG_B]);

		await withFixtureTenant(ORG_A, async (tx) => {
			await tx.insert(organizations).values({
				id: ORG_A,
				name: "Клиника Б319 Гарантии",
				clinicMode: "small_clinic",
			});
			await tx.insert(clinics).values({
				id: CLINIC_A,
				organizationId: ORG_A,
				name: "Филиал Б319 МСК",
				address: "г. Москва, ул. Тестовая, 319",
				timezone: "Europe/Moscow",
			});
			await tx.insert(users).values({
				id: DOCTOR_A,
				organizationId: ORG_A,
				fullName: "Врач Ортопед Б319",
				role: "doctor",
				isMedicalWorker: true,
				canSignMedicalRecords: true,
				isActive: true,
			});
			await tx.insert(patients).values({
				id: PATIENT_A,
				organizationId: ORG_A,
				fullName: "Пациентов Тест Б319",
				birthDate: "1990-05-15",
			});

			await tx.insert(labOrders).values([
				{
					id: ORDER_ZRO2_LEAP,
					organizationId: ORG_A,
					patientId: PATIENT_A,
					doctorId: DOCTOR_A,
					orderNumber: "ЛО-2024-B319ZR",
					secureToken: `tok-${ORDER_ZRO2_LEAP}`,
					toothFdi: "16",
					material: "Диоксид циркония ZrO2",
					colorVita: "A2",
					status: "ready_in_clinic",
				},
				{
					id: ORDER_EMAX_LEAP,
					organizationId: ORG_A,
					patientId: PATIENT_A,
					doctorId: DOCTOR_A,
					orderNumber: "ЛО-2024-B319EM",
					secureToken: `tok-${ORDER_EMAX_LEAP}`,
					toothFdi: "11",
					material: "e.max Press",
					colorVita: "A1",
					status: "ready_in_clinic",
				},
				{
					id: ORDER_PMMA_LEAP,
					organizationId: ORG_A,
					patientId: PATIENT_A,
					doctorId: DOCTOR_A,
					orderNumber: "ЛО-2024-B319PM",
					secureToken: `tok-${ORDER_PMMA_LEAP}`,
					toothFdi: "24",
					material: "PMMA временная коронка",
					colorVita: "A2",
					status: "ready_in_clinic",
				},
				{
					id: ORDER_MULTI_MIX,
					organizationId: ORG_A,
					patientId: PATIENT_A,
					doctorId: DOCTOR_A,
					orderNumber: "ЛО-2024-B319MX",
					secureToken: `tok-${ORDER_MULTI_MIX}`,
					toothFdi: "16, 21",
					material: "ZrO2",
					colorVita: "A2",
					status: "ready_in_clinic",
				},
				{
					id: ORDER_UNKNOWN_MAT,
					organizationId: ORG_A,
					patientId: PATIENT_A,
					doctorId: DOCTOR_A,
					orderNumber: "ЛО-2024-B319UK",
					secureToken: `tok-${ORDER_UNKNOWN_MAT}`,
					toothFdi: "36",
					material: null,
					colorVita: null,
					status: "ready_in_clinic",
				},
				// 2023-08-31 + 6 months (PMMA) -> MUST clamp to 2024-02-29 (JS setUTCMonth overflows to 2024-03-02!)
				{
					id: ORDER_PASSPORT_PMMA_EOM_LEAP,
					organizationId: ORG_A,
					patientId: PATIENT_A,
					doctorId: DOCTOR_A,
					orderNumber: "ЛО-2023-B319P1",
					secureToken: `tok-${ORDER_PASSPORT_PMMA_EOM_LEAP}`,
					toothFdi: "14",
					material: "PMMA",
					colorVita: "A2",
					status: "completed",
					completedAt: new Date("2023-08-31T12:00:00.000Z"),
				},
				// 2025-08-31 + 6 months (PMMA) -> MUST clamp to 2026-02-28 (JS setUTCMonth overflows to 2026-03-03!)
				{
					id: ORDER_PASSPORT_PMMA_EOM_COMMON,
					organizationId: ORG_A,
					patientId: PATIENT_A,
					doctorId: DOCTOR_A,
					orderNumber: "ЛО-2025-B319P2",
					secureToken: `tok-${ORDER_PASSPORT_PMMA_EOM_COMMON}`,
					toothFdi: "15",
					material: "PMMA",
					colorVita: "A2",
					status: "completed",
					completedAt: new Date("2025-08-31T12:00:00.000Z"),
				},
				// 2024-02-29 + 36 months (e.max) -> 2027-02-28 (JS setUTCMonth overflows to 2027-03-01!)
				{
					id: ORDER_PASSPORT_EMAX_LEAP,
					organizationId: ORG_A,
					patientId: PATIENT_A,
					doctorId: DOCTOR_A,
					orderNumber: "ЛО-2024-B319P3",
					secureToken: `tok-${ORDER_PASSPORT_EMAX_LEAP}`,
					toothFdi: "12",
					material: "e.max",
					colorVita: "B1",
					status: "completed",
					completedAt: new Date("2024-02-29T12:00:00.000Z"),
				},
				// 2024-02-29 + 60 months (ZrO2) -> 2029-02-28 (JS setUTCMonth overflows to 2029-03-01!)
				{
					id: ORDER_PASSPORT_ZRO2_LEAP,
					organizationId: ORG_A,
					patientId: PATIENT_A,
					doctorId: DOCTOR_A,
					orderNumber: "ЛО-2024-B319P4",
					secureToken: `tok-${ORDER_PASSPORT_ZRO2_LEAP}`,
					toothFdi: "26",
					material: "ZrO2",
					colorVita: "A3",
					status: "completed",
					completedAt: new Date("2024-02-29T12:00:00.000Z"),
				},
				// Midnight Moscow rollover: 2023-08-30T22:30:00Z = 2023-08-31 01:30 Europe/Moscow -> +6m = 2024-02-29
				{
					id: ORDER_PASSPORT_TZ_MIDNIGHT,
					organizationId: ORG_A,
					patientId: PATIENT_A,
					doctorId: DOCTOR_A,
					orderNumber: "ЛО-2023-B319TZ",
					secureToken: `tok-${ORDER_PASSPORT_TZ_MIDNIGHT}`,
					toothFdi: "27",
					material: "PMMA",
					colorVita: "A2",
					status: "completed",
					completedAt: new Date("2023-08-30T22:30:00.000Z"),
				},
			]);

			await tx.insert(labItems).values([
				{
					organizationId: ORG_A,
					labOrderId: ORDER_MULTI_MIX,
					toothFdi: 16,
					restorationType: "crown_monolithic",
					material: "Диоксид циркония ZrO2",
					shadeFinal: "A2",
				},
				{
					organizationId: ORG_A,
					labOrderId: ORDER_MULTI_MIX,
					toothFdi: 21,
					restorationType: "veneer",
					material: "e.max Press",
					shadeFinal: "A1",
				},
			]);
		});

		await withFixtureTenant(ORG_B, async (tx) => {
			await tx.insert(organizations).values({
				id: ORG_B,
				name: "Чужая Клиника Б319",
				clinicMode: "small_clinic",
			});
			await tx.insert(clinics).values({
				id: CLINIC_B,
				organizationId: ORG_B,
				name: "Чужой Филиал Б319",
				timezone: "Europe/Moscow",
			});
		});
	});

	after(async () => {
		await purgeFixtureOrganizations([ORG_A, ORG_B]);
		for (const [k, v] of Object.entries(savedEnv)) {
			if (v === undefined) Reflect.deleteProperty(process.env, k);
			else process.env[k] = v;
		}
	});

	it("1. executeLabOrderMarkInstalled computes SSOT warranty terms and clamps leap-day expiration", async () => {
		const cases = [
			{
				orderId: ORDER_ZRO2_LEAP,
				orderNum: "ЛО-2024-B319ZR",
				expectedWarranty: 60,
				expectedServiceLife: 120,
				expectedExpiresYmd: "2029-02-28",
			},
			{
				orderId: ORDER_EMAX_LEAP,
				orderNum: "ЛО-2024-B319EM",
				expectedWarranty: 36,
				expectedServiceLife: 84,
				expectedExpiresYmd: "2027-02-28",
			},
			{
				orderId: ORDER_PMMA_LEAP,
				orderNum: "ЛО-2024-B319PM",
				expectedWarranty: 6,
				expectedServiceLife: 12,
				expectedExpiresYmd: "2024-08-29",
			},
			{
				orderId: ORDER_UNKNOWN_MAT,
				orderNum: "ЛО-2024-B319UK",
				expectedWarranty: 24,
				expectedServiceLife: 60,
				expectedExpiresYmd: "2026-02-28",
			},
		];

		const orgHash = ORG_A.replace(/-/g, "").slice(0, 6).toUpperCase();
		for (const c of cases) {
			const res = await executeLabOrderMarkInstalled(ORG_A, c.orderId, {
				doctorId: DOCTOR_A,
				actorId: DOCTOR_A,
				actorName: "Врач Ортопед Б319",
				referenceDate: LEAP_INSTANT,
			});
			assert.equal(res.kind, "ok", `${c.orderNum} failed`);

			await withFixtureTenant(ORG_A, async (tx) => {
				const [cert] = await tx
					.select()
					.from(warrantyCertificates)
					.where(eq(warrantyCertificates.certificateNumber, `WP-${orgHash}-${c.orderNum}`));
				assert.ok(cert, `${c.orderNum}: certificate must exist`);
				assert.equal(cert.warrantyMonths, c.expectedWarranty, `${c.orderNum}: warrantyMonths`);
				assert.equal(cert.serviceLifeMonths, c.expectedServiceLife, `${c.orderNum}: serviceLifeMonths`);

				const mskDate = new Intl.DateTimeFormat("en-CA", {
					timeZone: "Europe/Moscow",
					year: "numeric",
					month: "2-digit",
					day: "2-digit",
				}).format(cert.expiresAt);
				assert.equal(mskDate, c.expectedExpiresYmd, `${c.orderNum}: expiresAt must clamp cleanly`);

				const recallMskDate = new Intl.DateTimeFormat("en-CA", {
					timeZone: "Europe/Moscow",
					year: "numeric",
					month: "2-digit",
					day: "2-digit",
				}).format(cert.nextRecallDate);
				assert.equal(recallMskDate, "2024-08-29", `${c.orderNum}: nextRecallDate must add 6 calendar months`);

				assert.ok(Array.isArray(cert.itemsJson));
				assert.equal(Reflect.get(cert.itemsJson[0] ?? {}, "warrantyMonths"), c.expectedWarranty);
				assert.equal(Reflect.get(cert.itemsJson[0] ?? {}, "serviceLifeMonths"), c.expectedServiceLife);
			});
		}

		// Multi-item order computes per-item warranty terms (ZrO2 = 60/120, e.max = 36/84)
		const mixRes = await executeLabOrderMarkInstalled(ORG_A, ORDER_MULTI_MIX, {
			doctorId: DOCTOR_A,
			actorId: DOCTOR_A,
			actorName: "Врач Ортопед Б319",
			referenceDate: LEAP_INSTANT,
		});
		assert.equal(mixRes.kind, "ok");

		await withFixtureTenant(ORG_A, async (tx) => {
			const [cert] = await tx
				.select()
				.from(warrantyCertificates)
				.where(eq(warrantyCertificates.certificateNumber, `WP-${orgHash}-ЛО-2024-B319MX`));
			assert.ok(cert);
			assert.ok(Array.isArray(cert.itemsJson));
			const zrItem = cert.itemsJson.find((it) => Reflect.get(it, "tooth") === "16");
			const emaxItem = cert.itemsJson.find((it) => Reflect.get(it, "tooth") === "21");
			assert.equal(Reflect.get(zrItem ?? {}, "warrantyMonths"), 60);
			assert.equal(Reflect.get(zrItem ?? {}, "serviceLifeMonths"), 120);
			assert.equal(Reflect.get(emaxItem ?? {}, "warrantyMonths"), 36);
			assert.equal(Reflect.get(emaxItem ?? {}, "serviceLifeMonths"), 84);
		});
	});

	it("2. buildWarrantyPassportSnapshotInTx uses addCalendarMonthsYmd with zero setUTCMonth overflow", async () => {
		const cases = [
			{
				orderId: ORDER_PASSPORT_PMMA_EOM_LEAP,
				expectedFixation: "2023-08-31",
				expectedExpiration: "2024-02-29",
				expectedMonths: 6,
			},
			{
				orderId: ORDER_PASSPORT_PMMA_EOM_COMMON,
				expectedFixation: "2025-08-31",
				expectedExpiration: "2026-02-28",
				expectedMonths: 6,
			},
			{
				orderId: ORDER_PASSPORT_EMAX_LEAP,
				expectedFixation: "2024-02-29",
				expectedExpiration: "2027-02-28",
				expectedMonths: 36,
			},
			{
				orderId: ORDER_PASSPORT_ZRO2_LEAP,
				expectedFixation: "2024-02-29",
				expectedExpiration: "2029-02-28",
				expectedMonths: 60,
			},
			{
				orderId: ORDER_PASSPORT_TZ_MIDNIGHT,
				expectedFixation: "2023-08-31",
				expectedExpiration: "2024-02-29",
				expectedMonths: 6,
			},
		];

		await withFixtureTenant(ORG_A, async (tx) => {
			for (const c of cases) {
				const snap = await buildWarrantyPassportSnapshotInTx(tx, ORG_A, c.orderId);
				assert.equal(snap.kind, "ok");
				assert.equal(snap.generalTerms.warrantyMonths, c.expectedMonths);
				assert.equal(snap.passport.fixationDate, c.expectedFixation);
				assert.equal(snap.passport.expirationDate, c.expectedExpiration);
				assert.equal(snap.expirationDateObj.toISOString(), `${c.expectedExpiration}T00:00:00.000Z`);

				const expectedHash = createHash("sha256")
					.update(
						JSON.stringify({
							organizationId: ORG_A,
							patientId: PATIENT_A,
							certificateNumber: snap.certificateNumber,
							items: snap.itemsPayload,
							issuedAt: c.expectedFixation,
							expiresAt: c.expectedExpiration,
							batchCode: snap.passport.batchCode,
						}),
					)
					.digest("hex");
				assert.equal(snap.integritySha256, expectedHash);
			}
		});

		// Verify SSOT addCalendarMonthsYmd directly on the classic JS setUTCMonth overflow traps
		const { addCalendarMonthsYmd } = await import("@dental/shared/time/clinicTime");
		assert.equal(addCalendarMonthsYmd("2026-01-31", 1), "2026-02-28");
		assert.equal(addCalendarMonthsYmd("2024-02-29", 12), "2025-02-28");
		assert.equal(addCalendarMonthsYmd("2025-08-31", 6), "2026-02-28");
		assert.equal(addCalendarMonthsYmd("2024-01-31", 1), "2024-02-29");
	});

	it("3. FORCE RLS isolates ORG_A warranty_certificates from ORG_B", async () => {
		await withTxLocalRlsTesterRole(
			{
				tenantId: ORG_B,
				selectTables: ["warranty_certificates", "lab_orders"],
			},
			async (tx) => {
				const certs = await tx
					.select({ id: warrantyCertificates.id })
					.from(warrantyCertificates)
					.where(eq(warrantyCertificates.organizationId, ORG_A));
				assert.equal(certs.length, 0);
				const orders = await tx
					.select({ id: labOrders.id })
					.from(labOrders)
					.where(eq(labOrders.organizationId, ORG_A));
				assert.equal(orders.length, 0);
			},
		);
	});
});
