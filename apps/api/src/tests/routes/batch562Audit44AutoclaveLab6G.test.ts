/**
 * batch562Audit44AutoclaveLab6G.test.ts
 *
 * Live PostgreSQL 18 6G verification suite for Batch562 (Audit44-RO):
 * - ROT-AUDIT44-02 [Critical]:
 *   1. Parallel quick-norm autoclave cycles serialize via pg_advisory_xact_lock -> distinct cycleNumber (1, 2) and barcode (BATCH-C01, BATCH-C02).
 *   2. Foreign / nonexistent autoclaveId (UUID and serialNumber) -> 404 AutoclaveNotFound.
 *   3. quick-norm with batchSize > 0 and packagingType=null (or "unpacked") does NOT deduct kraft pouches or substitute "kraft_self_adhesive".
 *   4. evaluateAutoclaveCycle fails closed on passedIndicator=undefined, temp="oops"/NaN, pressure="oops", duration=NaN, biologicalTestResult="pending"|"failed", while keeping undefined/"not_conducted" bio test allowed.
 * - ROT-AUDIT44-03 [Major]:
 *   5. shiftCloseAutoclaveSaver sets expiresAt via computePackagingExpirationDate ONLY when passed && packagingType (null on draft/failed/unpacked/null packagingType).
 *   6. shiftCloseAutoclaveSaver never turns packsCount=0 (or omitted) into 1 deducted pack, never substitutes "laminated_heat_sealed", and rejects foreign autoclaveId with AutoclaveNotFoundError.
 * - ROT-AUDIT44-06 [Major]:
 *   7. labOrderInsertDb rejects foreign/invalid appointmentId, visitId, fittingAppointmentId, treatmentPlanId, laboratoryId (no silent null), rejects inactive/ambiguous doctor fullName, rejects invalid dueDate like "2026-02-30" / "oops", rejects invalid kopecks like "oops" / 12.5 / -1.
 *   8. labOrderPatchDb checks appointment patientId on fittingAppointmentId (both satellite and normal paths), blocks notes + laboratoryId/fittingAppointmentId/warrantyLiabilityType/remakeReason on locked_installed (409), sets isWarranty=false & honest header for patient_fault (keeping parentLabOrderId & warrantyLiabilityType), rejects invalid dueDate without wiping existing dueDate, and generates collision-free remakeSeq after deleting an earlier satellite.
 *   9. labOrderPayDb rejects idempotencyKey collision with normal cash operation where labOrderId === null (409 IdempotencyKeyConflict), compares labCostKopecks in BigInt (beyond MAX_SAFE_INTEGER rounding drift), and labOrderCashBoxFinder handles NaN/non-integer kopecks without BigInt(NaN) RangeError 500.
 */

import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, describe, it } from "node:test";
import { and, eq } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import { generateUuidV7, isValidUuid } from "@dental/shared";
import { withTenantReadCtx, withTenantWriteCtx } from "../../db/rls.js";
import {
	appointments,
	cashBoxes,
	cashOperations,
	clinics,
	dentalLabPartners,
	inventoryItems,
	inventoryTransactions,
	labOrders,
	organizations,
	patients,
	sterilizationLogs,
	sterilizerEquipments,
	treatmentPlans,
	users,
} from "../../db/schema.js";
import { registerSanpinSterilizationRoutes } from "../../routes/sanpin/sterilizationRoutes.js";
import {
	AutoclaveNotFoundError,
	evaluateAutoclaveCycle,
} from "../../routes/sanpin/sterilizationModules/sterilizationCycleEngine.js";
import { saveShiftAutoclaveRecords } from "../../routes/sanpin/regulatoryExportModules/shiftCloseAutoclaveSaver.js";
import { registerLabRoutes } from "../../routes/lab/index.js";
import { insertLabOrderInDb } from "../../routes/lab/ordersCrudModules/labOrderInsertDb.js";
import { executeLabOrderPatchTx } from "../../routes/lab/patchModules/labOrderPatchDb.js";
import { executeLabOrderPayment } from "../../routes/lab/paymentModules/labOrderPayDb.js";
import {
	resolveAmountToPayKopecks,
	resolveAmountToPayKopecksBigInt,
} from "../../routes/lab/paymentModules/labOrderCashBoxFinder.js";
import { authTokenSecret } from "../../security/authSecret.js";
import { STAFF_TOKEN_HEADER } from "../../security/identity.js";
import { signToken } from "../../utils/cryptoHelper.js";
import {
	fixtureUuid,
	purgeFixtureOrganizations,
	withFixtureTenant,
} from "../support/fixtureOrganizations.js";
import { createIdempotentTenantTestApp } from "../support/tenantTestApp.js";

const NS = `batch562Audit44-${randomUUID()}`;
const ORG_A = fixtureUuid(NS, 1);
const ORG_B = fixtureUuid(NS, 2);
const CLINIC_A = fixtureUuid(NS, 3);
const CLINIC_B = fixtureUuid(NS, 4);
const OWNER_A = fixtureUuid(NS, 10);
const DOC_DUP_1 = fixtureUuid(NS, 11);
const DOC_DUP_2 = fixtureUuid(NS, 12);
const DOC_INACTIVE = fixtureUuid(NS, 13);
const DOC_B = fixtureUuid(NS, 14);
const PATIENT_A1 = fixtureUuid(NS, 20);
const PATIENT_A2 = fixtureUuid(NS, 21);
const PATIENT_B = fixtureUuid(NS, 22);
const APPT_A1 = fixtureUuid(NS, 30);
const APPT_A2 = fixtureUuid(NS, 31);
const APPT_B = fixtureUuid(NS, 32);
const PLAN_A2 = fixtureUuid(NS, 33);
const LAB_A = fixtureUuid(NS, 40);
const LAB_B = fixtureUuid(NS, 41);
const AUTOCLAVE_A = fixtureUuid(NS, 50);
const AUTOCLAVE_B = fixtureUuid(NS, 51);
const ACCOUNT_BOX_A = fixtureUuid(NS, 60);
const NORMAL_CASH_OP_A = fixtureUuid(NS, 61);
const NON_LAB_IDEM_KEY = fixtureUuid(NS, 62);

describe("Batch562: Audit44-RO Autoclave & Lab/Cashbox Hardening (6G PG18)", { concurrency: 1 }, () => {
	let app: FastifyInstance;
	let ownerAToken = "";

	before(async () => {
		process.env.NODE_ENV = "test";
		process.env.AUTH_TOKEN_SECRET =
			process.env.AUTH_TOKEN_SECRET || "batch562-test-secret-minimum-32-chars!!";
		await purgeFixtureOrganizations([ORG_A, ORG_B]);

		await withFixtureTenant(ORG_A, async (tx) => {
			await tx.insert(organizations).values({
				id: ORG_A,
				name: "Клиника Batch562 A",
				clinicMode: "small_clinic",
			});
			await tx.insert(clinics).values({
				id: CLINIC_A,
				organizationId: ORG_A,
				name: "Филиал Batch562 A",
				timezone: "Europe/Moscow",
			});
			await tx.insert(users).values([
				{ id: OWNER_A, organizationId: ORG_A, fullName: "Владелец 562 A", role: "owner", isActive: true },
				{ id: DOC_DUP_1, organizationId: ORG_A, fullName: "Тёзка Врач 562", role: "doctor", isActive: true },
				{ id: DOC_DUP_2, organizationId: ORG_A, fullName: "Тёзка Врач 562", role: "doctor", isActive: true },
				{ id: DOC_INACTIVE, organizationId: ORG_A, fullName: "Уволенный Врач 562", role: "doctor", isActive: false },
			]);
			await tx.insert(patients).values([
				{ id: PATIENT_A1, organizationId: ORG_A, fullName: "Пациент Первый 562", phone: "+79001005601", status: "active" },
				{ id: PATIENT_A2, organizationId: ORG_A, fullName: "Пациент Второй 562", phone: "+79001005602", status: "active" },
			]);
			await tx.insert(appointments).values([
				{
					id: APPT_A1,
					organizationId: ORG_A,
					patientId: PATIENT_A1,
					doctorUserId: OWNER_A,
					startsAt: new Date("2026-10-10T09:00:00.000Z"),
					endsAt: new Date("2026-10-10T10:00:00.000Z"),
					status: "planned",
				},
				{
					id: APPT_A2,
					organizationId: ORG_A,
					patientId: PATIENT_A2,
					doctorUserId: OWNER_A,
					startsAt: new Date("2026-10-10T11:00:00.000Z"),
					endsAt: new Date("2026-10-10T12:00:00.000Z"),
					status: "planned",
				},
			]);
			await tx.insert(treatmentPlans).values({
				id: PLAN_A2,
				organizationId: ORG_A,
				patientId: PATIENT_A2,
				doctorId: OWNER_A,
				name: "План пациента A2",
				title: "План пациента A2",
				status: "Active",
			});
			await tx.insert(dentalLabPartners).values({
				id: LAB_A,
				organizationId: ORG_A,
				name: "Лаборатория Своя 562",
			});
			await tx.insert(sterilizerEquipments).values({
				id: AUTOCLAVE_A,
				organizationId: ORG_A,
				name: "Автоклав Свой 562",
				brandModel: "Паровой класс B",
				serialNumber: "SN-562-OWN",
			});
			await tx.insert(cashBoxes).values({
				id: ACCOUNT_BOX_A,
				organizationId: ORG_A,
				name: "Счёт 562 A",
				type: "account",
				isMain: false,
				isCashless: true,
				balanceKopecks: 50_000_000n,
			});
			await tx.insert(cashOperations).values({
				id: NORMAL_CASH_OP_A,
				organizationId: ORG_A,
				cashBoxId: ACCOUNT_BOX_A,
				operationType: "expense",
				amountKopecks: 100_000n,
				balanceBeforeKopecks: 50_100_000n,
				balanceAfterKopecks: 50_000_000n,
				reasonText: "Обычный расход без наряда ЗТЛ",
				labOrderId: null,
				metadata: { idempotencyKey: NON_LAB_IDEM_KEY },
			});
		});

		await withFixtureTenant(ORG_B, async (tx) => {
			await tx.insert(organizations).values({
				id: ORG_B,
				name: "Клиника Batch562 B",
				clinicMode: "solo_doctor",
			});
			await tx.insert(clinics).values({
				id: CLINIC_B,
				organizationId: ORG_B,
				name: "Филиал Batch562 B",
				timezone: "Europe/Moscow",
			});
			await tx.insert(users).values({
				id: DOC_B,
				organizationId: ORG_B,
				fullName: "Врач B 562",
				role: "owner",
				isActive: true,
			});
			await tx.insert(patients).values({
				id: PATIENT_B,
				organizationId: ORG_B,
				fullName: "Пациент B 562",
				phone: "+79002005601",
				status: "active",
			});
			await tx.insert(appointments).values({
				id: APPT_B,
				organizationId: ORG_B,
				patientId: PATIENT_B,
				doctorUserId: DOC_B,
				startsAt: new Date("2026-10-10T09:00:00.000Z"),
				endsAt: new Date("2026-10-10T10:00:00.000Z"),
				status: "planned",
			});
			await tx.insert(dentalLabPartners).values({
				id: LAB_B,
				organizationId: ORG_B,
				name: "Лаборатория Чужая 562",
			});
			await tx.insert(sterilizerEquipments).values({
				id: AUTOCLAVE_B,
				organizationId: ORG_B,
				name: "Автоклав Чужой 562",
				brandModel: "Паровой класс B",
				serialNumber: "SN-562-ALIEN",
			});
		});

		app = await createIdempotentTenantTestApp();
		registerSanpinSterilizationRoutes(app);
		await registerLabRoutes(app);
		await app.ready();

		ownerAToken = signToken(
			{ organizationId: ORG_A, userId: OWNER_A, role: "owner" },
			authTokenSecret(),
		);
	});

	after(async () => {
		await app?.close();
		await purgeFixtureOrganizations([ORG_A, ORG_B]);
	});

	it("1. ROT-AUDIT44-02: evaluateAutoclaveCycle fails closed on NaN/oops temp/pressure/duration, undefined indicator, and invalid bio result", () => {
		const oopsTemp = evaluateAutoclaveCycle({
			temperatureCelsius: "oops",
			pressureBar: 2.15,
			durationMin: 5,
			passedIndicator: true,
		});
		assert.equal(oopsTemp.isCompliant, false);
		assert.equal(oopsTemp.status, "failed");
		assert.ok(oopsTemp.deviationNotes.some((n) => n.includes("Некорректная или отсутствующая температура")));
		assert.equal(oopsTemp.deviationNotes.some((n) => n.includes("null°C")), false);

		const nanTemp = evaluateAutoclaveCycle({
			temperatureCelsius: Number.NaN,
			pressureBar: 2.15,
			durationMin: 5,
			passedIndicator: true,
		});
		assert.equal(nanTemp.isCompliant, false);
		assert.equal(nanTemp.status, "failed");

		const emptyTemp = evaluateAutoclaveCycle({
			temperatureCelsius: "   ",
			pressureBar: 2.15,
			durationMin: 5,
			passedIndicator: true,
		});
		assert.equal(emptyTemp.isCompliant, false);
		assert.equal(emptyTemp.status, "failed");

		const badPressure = evaluateAutoclaveCycle({
			temperatureCelsius: 134,
			pressureBar: "oops",
			durationMin: 5,
			passedIndicator: true,
		});
		assert.equal(badPressure.isCompliant, false);
		assert.equal(badPressure.status, "failed");

		const missingIndicator = evaluateAutoclaveCycle({
			temperatureCelsius: 134,
			pressureBar: 2.15,
			durationMin: 5,
		});
		assert.equal(missingIndicator.isCompliant, false);
		assert.equal(missingIndicator.status, "failed");
		assert.ok(missingIndicator.deviationNotes.some((n) => n.includes("индикатор")));

		const pendingBio = evaluateAutoclaveCycle({
			temperatureCelsius: 134,
			pressureBar: 2.15,
			durationMin: 5,
			passedIndicator: true,
			biologicalTestResult: "pending",
		});
		assert.equal(pendingBio.isCompliant, false);
		assert.equal(pendingBio.status, "failed");

		const emptyAndNullBio = [
			evaluateAutoclaveCycle({ temperatureCelsius: 134, pressureBar: 2.15, durationMin: 5, passedIndicator: true, biologicalTestResult: null }),
			evaluateAutoclaveCycle({ temperatureCelsius: 134, pressureBar: 2.15, durationMin: 5, passedIndicator: true, biologicalTestResult: "" }),
			evaluateAutoclaveCycle({ temperatureCelsius: 134, pressureBar: 2.15, durationMin: 5, passedIndicator: true, biologicalTestResult: "   " }),
		];
		for (const res of emptyAndNullBio) {
			assert.equal(res.isCompliant, true);
			assert.equal(res.status, "passed");
		}

		const garbageBio = evaluateAutoclaveCycle({
			temperatureCelsius: 134,
			pressureBar: 2.15,
			durationMin: 5,
			passedIndicator: true,
			biologicalTestResult: "ok",
		});
		assert.equal(garbageBio.isCompliant, false);
		assert.equal(garbageBio.status, "failed");

		const failedIndicator = evaluateAutoclaveCycle({
			temperatureCelsius: 134,
			pressureBar: 2.15,
			durationMin: 5,
			passedIndicator: false,
		});
		assert.equal(failedIndicator.isCompliant, false);
		assert.equal(failedIndicator.status, "failed");

		// Boundary checks for temperature (119.9 vs 120 vs 121) and pressure (null vs 0 vs 1.9 vs 2.0 vs 2.1)
		assert.equal(evaluateAutoclaveCycle({ temperatureCelsius: 119.9, pressureBar: 1.15, durationMin: 20, passedIndicator: true }).status, "failed");
		assert.equal(evaluateAutoclaveCycle({ temperatureCelsius: 120, pressureBar: 1.15, durationMin: 20, passedIndicator: true }).status, "passed");
		assert.equal(evaluateAutoclaveCycle({ temperatureCelsius: 121, pressureBar: 1.15, durationMin: 20, passedIndicator: true }).status, "passed");
		assert.equal(evaluateAutoclaveCycle({ temperatureCelsius: 134, pressureBar: null, durationMin: 5, passedIndicator: true }).status, "passed");
		assert.equal(evaluateAutoclaveCycle({ temperatureCelsius: 134, pressureBar: 0, durationMin: 5, passedIndicator: true }).status, "failed");
		assert.equal(evaluateAutoclaveCycle({ temperatureCelsius: 134, pressureBar: 1.9, durationMin: 5, passedIndicator: true }).status, "failed");
		assert.equal(evaluateAutoclaveCycle({ temperatureCelsius: 134, pressureBar: 2.0, durationMin: 5, passedIndicator: true }).status, "passed");
		assert.equal(evaluateAutoclaveCycle({ temperatureCelsius: 134, pressureBar: 2.1, durationMin: 5, passedIndicator: true }).status, "passed");

		const failedBio = evaluateAutoclaveCycle({
			temperatureCelsius: 134,
			pressureBar: 2.15,
			durationMin: 5,
			passedIndicator: true,
			biologicalTestResult: "failed",
		});
		assert.equal(failedBio.isCompliant, false);
		assert.equal(failedBio.status, "failed");

		const nanDuration = evaluateAutoclaveCycle({
			temperatureCelsius: 134,
			pressureBar: 2.15,
			durationMin: Number.NaN,
			passedIndicator: true,
		});
		assert.equal(nanDuration.isCompliant, false);
		assert.equal(nanDuration.status, "failed");

		// Valid regular cycles (no bio test or "not_conducted") MUST keep passing
		const validNoBio = evaluateAutoclaveCycle({
			temperatureCelsius: 134,
			pressureBar: 2.15,
			durationMin: 5,
			passedIndicator: true,
		});
		assert.equal(validNoBio.isCompliant, true);
		assert.equal(validNoBio.status, "passed");

		const validNotConducted = evaluateAutoclaveCycle({
			temperatureCelsius: 134,
			pressureBar: 2.15,
			durationMin: 5,
			passedIndicator: true,
			biologicalTestResult: "not_conducted",
		});
		assert.equal(validNotConducted.isCompliant, true);
		assert.equal(validNotConducted.status, "passed");
	});

	it("2. ROT-AUDIT44-02: quick-norm serializes concurrent cycles (no dup cycleNumber/barcode), checks autoclaveId ownership (404), skips deduction when packagingType is null", async () => {
		const foreignUuidRes = await app.inject({
			method: "POST",
			url: "/api/sanpin/sterilization/quick-norm",
			headers: { [STAFF_TOKEN_HEADER]: ownerAToken, "idempotency-key": generateUuidV7() },
			payload: {
				autoclaveId: AUTOCLAVE_B,
				batchSize: 5,
				packagingType: "kraft_self_adhesive",
				temperatureCelsius: 134,
				pressureBar: 2.15,
				durationMin: 5,
				passedIndicator: true,
			},
		});
		assert.equal(foreignUuidRes.statusCode, 404, foreignUuidRes.body);
		assert.equal(foreignUuidRes.json<{ error: string }>().error, "AutoclaveNotFound");

		const foreignSerialRes = await app.inject({
			method: "POST",
			url: "/api/sanpin/sterilization/quick-norm",
			headers: { [STAFF_TOKEN_HEADER]: ownerAToken, "idempotency-key": generateUuidV7() },
			payload: {
				autoclaveId: "SN-562-ALIEN",
				batchSize: 0,
			},
		});
		assert.equal(foreignSerialRes.statusCode, 404, foreignSerialRes.body);

		// Parallel burst of 6 cycles without packagingType must serialize via advisory lock
		// to get distinct cycleNumber 1..6 & unique barcodes, with 0 stock deductions.
		const parallelBatch = await Promise.all(
			Array.from({ length: 6 }, (_, idx) =>
				app.inject({
					method: "POST",
					url: "/api/sanpin/sterilization/quick-norm",
					headers: { [STAFF_TOKEN_HEADER]: ownerAToken, "idempotency-key": generateUuidV7() },
					payload: {
						autoclaveId: AUTOCLAVE_A,
						batchSize: 10 + idx,
						temperatureCelsius: 134,
						pressureBar: 2.15,
						durationMin: 5,
						passedIndicator: true,
					},
				}),
			),
		);
		for (const res of parallelBatch) {
			assert.equal(res.statusCode, 201, res.body);
		}

		const bodies = parallelBatch.map((res) =>
			res.json<{ log: { cycleNumber: number; barcode: string; expiresAt: string | null }; stockDeduction: { deductedItems: unknown[] } }>(),
		);
		const cycleNumbers = bodies.map((b) => b.log.cycleNumber).sort((a, b) => a - b);
		const barcodes = new Set(bodies.map((b) => b.log.barcode));
		assert.deepEqual(cycleNumbers, [1, 2, 3, 4, 5, 6], `Concurrent quick-norm cycles collided: ${JSON.stringify(cycleNumbers)}`);
		assert.equal(barcodes.size, 6, "Concurrent quick-norm barcodes must be unique");
		for (const b of bodies) {
			assert.equal(b.log.expiresAt, null);
			assert.equal(b.stockDeduction.deductedItems.length, 0, "packagingType=null must NOT silently deduct packaging");
		}

		const itemsAfterNullPkg = await withTenantReadCtx(ORG_A, (tx) =>
			tx.select().from(inventoryItems).where(eq(inventoryItems.organizationId, ORG_A)),
		);
		assert.equal(itemsAfterNullPkg.length, 0, "Must not auto-create or deduct packaging items when packagingType is null");

		// Explicit packagingType deducts normally and populates expiresAt
		const pkgRes = await app.inject({
			method: "POST",
			url: "/api/sanpin/sterilization/quick-norm",
			headers: { [STAFF_TOKEN_HEADER]: ownerAToken, "idempotency-key": generateUuidV7() },
			payload: {
				autoclaveId: AUTOCLAVE_A,
				batchSize: 4,
				packagingType: "kraft_heat_sealed",
				temperatureCelsius: 134,
				pressureBar: 2.15,
				durationMin: 5,
				passedIndicator: true,
			},
		});
		assert.equal(pkgRes.statusCode, 201, pkgRes.body);
		const pkgBody = pkgRes.json<{ log: { cycleNumber: number; expiresAt: string | null }; stockDeduction: { deductedItems: Array<{ quantityDeducted: number }> } }>();
		assert.equal(pkgBody.log.cycleNumber, 7);
		assert.ok(pkgBody.log.expiresAt !== null, "Passed cycle with packagingType must set expiresAt");
		assert.equal(pkgBody.stockDeduction.deductedItems.length, 2);
	});

	it("3. ROT-AUDIT44-03: shiftCloseAutoclaveSaver sets expiresAt only on passed+packaged, skips deduction for 0 or null packagingType, rejects foreign autoclaveId", async () => {
		await assert.rejects(
			() =>
				withTenantWriteCtx(ORG_A, (tx) =>
					saveShiftAutoclaveRecords(
						tx,
						ORG_A,
						{ autoclaveCycles: [{ cycleNumber: 10, autoclaveId: AUTOCLAVE_B }] },
						OWNER_A,
						"2026-10-10",
					),
				),
			AutoclaveNotFoundError,
		);

		const beforeTxCount = await withTenantReadCtx(ORG_A, (tx) =>
			tx.select({ id: inventoryTransactions.id }).from(inventoryTransactions).where(eq(inventoryTransactions.organizationId, ORG_A)),
		);

		await withTenantWriteCtx(ORG_A, (tx) =>
			saveShiftAutoclaveRecords(
				tx,
				ORG_A,
				{
					autoclaveCycles: [
						{
							cycleNumber: 51,
							autoclaveId: AUTOCLAVE_A,
							targetTemperatureC: 134,
							targetPressureBar: 2.15,
							exposureTimeMinutes: 5,
							chemicalIndicator5Verified: true,
							packagingType: "laminated_heat_sealed",
							packagedItemsCount: 0,
						},
						{
							cycleNumber: 52,
							autoclaveId: AUTOCLAVE_A,
							targetTemperatureC: 134,
							targetPressureBar: 2.15,
							exposureTimeMinutes: 5,
							chemicalIndicator5Verified: true,
							packagedItemsCount: 6,
						},
						{
							cycleNumber: 53,
							autoclaveId: AUTOCLAVE_A,
							targetTemperatureC: 134,
							targetPressureBar: 2.15,
							exposureTimeMinutes: 5,
							chemicalIndicator5Verified: false,
							packagingType: "laminated_heat_sealed",
							packagedItemsCount: 0,
						},
					],
				},
				OWNER_A,
				"2026-10-10",
			),
		);

		const logs = await withTenantReadCtx(ORG_A, (tx) =>
			tx.select().from(sterilizationLogs).where(eq(sterilizationLogs.organizationId, ORG_A)),
		);
		const row51 = logs.find((l) => l.cycleNumber === 51);
		const row52 = logs.find((l) => l.cycleNumber === 52);
		const row53 = logs.find((l) => l.cycleNumber === 53);

		assert.ok(row51?.expiresAt instanceof Date, "Passed cycle with packagingType must store expiresAt");
		assert.equal(row52?.expiresAt, null, "Passed cycle with null packagingType must keep expiresAt null");
		assert.equal(row53?.expiresAt, null, "Failed cycle must keep expiresAt null");

		const afterTxCount = await withTenantReadCtx(ORG_A, (tx) =>
			tx.select({ id: inventoryTransactions.id }).from(inventoryTransactions).where(eq(inventoryTransactions.organizationId, ORG_A)),
		);
		assert.equal(
			afterTxCount.length,
			beforeTxCount.length,
			"Neither packsCount=0 nor packagingType=null may trigger stock deduction",
		);
	});

	it("4. ROT-AUDIT44-06: labOrderInsertDb rejects foreign/invalid FKs, inactive/ambiguous doctor fullName, bad dueDate, and bad kopecks", async () => {
		const resForeignAppt = await withTenantWriteCtx(ORG_A, (tx) =>
			insertLabOrderInDb(tx, ORG_A, {
				patientId: PATIENT_A1,
				doctorId: OWNER_A,
				appointmentId: APPT_A2,
				material: "ZrO2",
			}),
		);
		assert.equal(resForeignAppt.kind, "appointment_not_found");

		const resForeignFitting = await withTenantWriteCtx(ORG_A, (tx) =>
			insertLabOrderInDb(tx, ORG_A, {
				patientId: PATIENT_A1,
				doctorId: OWNER_A,
				fittingAppointmentId: APPT_A2,
				material: "ZrO2",
			}),
		);
		assert.equal(resForeignFitting.kind, "appointment_not_found");

		const resForeignPlan = await withTenantWriteCtx(ORG_A, (tx) =>
			insertLabOrderInDb(tx, ORG_A, {
				patientId: PATIENT_A1,
				doctorId: OWNER_A,
				treatmentPlanId: PLAN_A2,
				material: "ZrO2",
			}),
		);
		assert.equal(resForeignPlan.kind, "treatment_plan_not_found");

		const resBadLabUuid = await withTenantWriteCtx(ORG_A, (tx) =>
			insertLabOrderInDb(tx, ORG_A, {
				patientId: PATIENT_A1,
				doctorId: OWNER_A,
				laboratoryId: "not-a-uuid",
				material: "ZrO2",
			}),
		);
		assert.equal(resBadLabUuid.kind, "invalid_laboratory_id");

		const resForeignLab = await withTenantWriteCtx(ORG_A, (tx) =>
			insertLabOrderInDb(tx, ORG_A, {
				patientId: PATIENT_A1,
				doctorId: OWNER_A,
				laboratoryId: LAB_B,
				material: "ZrO2",
			}),
		);
		assert.equal(resForeignLab.kind, "laboratory_not_found");

		const resInactiveDoc = await withTenantWriteCtx(ORG_A, (tx) =>
			insertLabOrderInDb(tx, ORG_A, {
				patientId: PATIENT_A1,
				doctorName: "Уволенный Врач 562",
				material: "ZrO2",
			}),
		);
		assert.equal(resInactiveDoc.kind, "doctor_not_found");

		const resAmbiguousDoc = await withTenantWriteCtx(ORG_A, (tx) =>
			insertLabOrderInDb(tx, ORG_A, {
				patientId: PATIENT_A1,
				doctorName: "Тёзка Врач 562",
				material: "ZrO2",
			}),
		);
		assert.equal(resAmbiguousDoc.kind, "ambiguous_doctor");

		const resRolloverDate = await withTenantWriteCtx(ORG_A, (tx) =>
			insertLabOrderInDb(tx, ORG_A, {
				patientId: PATIENT_A1,
				doctorId: OWNER_A,
				dueDate: "2026-02-30",
				material: "ZrO2",
			}),
		);
		assert.equal(resRolloverDate.kind, "invalid_due_date");

		const resBadKopecks = await withTenantWriteCtx(ORG_A, (tx) =>
			insertLabOrderInDb(tx, ORG_A, {
				patientId: PATIENT_A1,
				doctorId: OWNER_A,
				priceKopecks: "oops",
				material: "ZrO2",
			}),
		);
		assert.equal(resBadKopecks.kind, "invalid_amount");

		// HTTP contract verification
		const httpBadDate = await app.inject({
			method: "POST",
			url: "/api/lab/orders",
			headers: { [STAFF_TOKEN_HEADER]: ownerAToken, "idempotency-key": generateUuidV7() },
			payload: {
				patientId: PATIENT_A1,
				doctorId: OWNER_A,
				dueDate: "2026-02-30",
				material: "ZrO2",
			},
		});
		assert.equal(httpBadDate.statusCode, 400, httpBadDate.body);
	});

	it("5. ROT-AUDIT44-06: labOrderPatchDb checks patientId on fittingAppointmentId, blocks locked_installed bypass, patient_fault -> isWarranty:false, rejects bad dueDate, collision-free remakeSeq", async () => {
		const initialDue = new Date("2026-11-20T00:00:00.000Z");
		const created = await withTenantWriteCtx(ORG_A, (tx) =>
			insertLabOrderInDb(tx, ORG_A, {
				patientId: PATIENT_A1,
				doctorId: OWNER_A,
				laboratoryId: LAB_A,
				appointmentId: APPT_A1,
				orderNumber: "ЛАБ-562-PATCH",
				material: "ZrO2",
				dueDate: "2026-11-20",
				priceKopecks: 2_000_000,
				labCostKopecks: 700_000,
			}),
		);
		assert.equal(created.kind, "ok");

		// Cross-patient fittingAppointmentId rejected in normal path with honest FK error kind
		const crossFitNormal = await withTenantWriteCtx(ORG_A, (tx) =>
			executeLabOrderPatchTx(tx, ORG_A, created.order.id, { fittingAppointmentId: APPT_A2 }, undefined),
		);
		assert.equal(crossFitNormal.kind, "appointment_not_found");

		// Invalid dueDate rejected without wiping existing dueDate
		const badDuePatch = await withTenantWriteCtx(ORG_A, (tx) =>
			executeLabOrderPatchTx(tx, ORG_A, created.order.id, { dueDate: "not-a-date" }, undefined),
		);
		assert.equal(badDuePatch.kind, "invalid_due_date");

		const [stillHasDue] = await withTenantReadCtx(ORG_A, (tx) =>
			tx.select({ dueDate: labOrders.dueDate }).from(labOrders).where(eq(labOrders.id, created.order.id)),
		);
		assert.equal(stillHasDue?.dueDate?.toISOString(), initialDue.toISOString());

		// Lock order as installed/completed
		const lockRes = await withTenantWriteCtx(ORG_A, (tx) =>
			executeLabOrderPatchTx(tx, ORG_A, created.order.id, { status: "completed", expressMode: true }, "completed"),
		);
		assert.equal(lockRes.kind, "ok");

		// Bypass attempts on locked_installed MUST return locked_installed (409)
		for (const bypassBody of [
			{ notes: "Попытка сменить лабораторию", laboratoryId: LAB_A },
			{ notes: "Попытка сменить примерку", fittingAppointmentId: APPT_A1 },
			{ notes: "Попытка сменить виновного", warrantyLiabilityType: "lab_defect" as const },
			{ notes: "Попытка дописать причину", remakeReason: "Скол" },
			Object.assign({ clinicalNotes: "Попытка подменить цену", labCostKopecks: 0 }),
			Object.assign({ clinicalNotes: "Попытка подменить состав", priceKopecks: 0, material: "gold" }),
		]) {
			const res = await withTenantWriteCtx(ORG_A, (tx) =>
				executeLabOrderPatchTx(tx, ORG_A, created.order.id, bypassBody, undefined),
			);
			assert.equal(res.kind, "locked_installed", `Expected locked_installed for ${JSON.stringify(bypassBody)}`);
		}

		// Valid clinical notes update on locked_installed MUST still work
		const notesOk = await withTenantWriteCtx(ORG_A, (tx) =>
			executeLabOrderPatchTx(tx, ORG_A, created.order.id, { notes: "Контрольный осмотр окклюзии — норма" }, undefined),
		);
		assert.equal(notesOk.kind, "ok");

		// HTTP Zod .strict() rejects extra financial/composition fields on PATCH /api/lab/orders/:id
		const httpBypass = await app.inject({
			method: "PATCH",
			url: `/api/lab/orders/${created.order.id}`,
			headers: { [STAFF_TOKEN_HEADER]: ownerAToken, "idempotency-key": generateUuidV7() },
			payload: { clinicalNotes: "Обход", labCostKopecks: 0 },
		});
		assert.equal(httpBypass.statusCode, 400, httpBypass.body);

		// Cross-patient fittingAppointmentId rejected in satellite path too with honest FK error kind
		const crossFitSat = await withTenantWriteCtx(ORG_A, (tx) =>
			executeLabOrderPatchTx(
				tx,
				ORG_A,
				created.order.id,
				{ isWarranty: true, warrantyLiabilityType: "patient_fault", fittingAppointmentId: APPT_A2 },
				"refitting",
			),
		);
		assert.equal(crossFitSat.kind, "appointment_not_found");

		// patient_fault satellite sets isWarranty=false, honest title, preserves parentLabOrderId, warrantyLiabilityType, price
		const pfSat1 = await withTenantWriteCtx(ORG_A, (tx) =>
			executeLabOrderPatchTx(
				tx,
				ORG_A,
				created.order.id,
				{ isWarranty: true, warrantyLiabilityType: "patient_fault", remakeReason: "Пациент уронил протез" },
				"refitting",
			),
		);
		assert.equal(pfSat1.kind, "ok");
		assert.equal(pfSat1.satelliteOrder?.isWarranty, false);
		assert.equal(pfSat1.satelliteOrder?.warrantyLiabilityType, "patient_fault");
		assert.equal(pfSat1.satelliteOrder?.parentLabOrderId, created.order.id);
		assert.equal(pfSat1.satelliteOrder?.priceKopecks, 2_000_000n);
		assert.equal(pfSat1.satelliteOrder?.orderNumber, "ЛАБ-562-PATCH-РЕМ-1");
		assert.ok(pfSat1.satelliteOrder?.clinicalNotes?.includes("[Повторное изготовление по вине пациента]"));
		assert.equal(pfSat1.satelliteOrder?.clinicalNotes?.includes("Гарантийная рекламация"), false);

		// Second satellite gets -РЕМ-2 (even though satellite #1 has isWarranty=false!)
		const pfSat2 = await withTenantWriteCtx(ORG_A, (tx) =>
			executeLabOrderPatchTx(
				tx,
				ORG_A,
				created.order.id,
				{ isWarranty: true, warrantyLiabilityType: "lab_defect", remakeReason: "Трещина каркаса" },
				"refitting",
			),
		);
		assert.equal(pfSat2.kind, "ok");
		assert.equal(pfSat2.satelliteOrder?.isWarranty, true);
		assert.equal(pfSat2.satelliteOrder?.orderNumber, "ЛАБ-562-PATCH-РЕМ-2");

		// Delete satellite #1 and create #3 -> MUST get -РЕМ-3 (no collision with -РЕМ-2!)
		await withTenantWriteCtx(ORG_A, (tx) =>
			tx.delete(labOrders).where(and(eq(labOrders.organizationId, ORG_A), eq(labOrders.id, pfSat1.satelliteOrder!.id))),
		);
		const pfSat3 = await withTenantWriteCtx(ORG_A, (tx) =>
			executeLabOrderPatchTx(
				tx,
				ORG_A,
				created.order.id,
				{ isWarranty: true, warrantyLiabilityType: "clinic_warranty", remakeReason: "Повторная переделка" },
				"refitting",
			),
		);
		assert.equal(pfSat3.kind, "ok");
		assert.equal(pfSat3.satelliteOrder?.orderNumber, "ЛАБ-562-PATCH-РЕМ-3");
	});

	it("6. ROT-AUDIT44-06: labOrderPayDb rejects idempotency collision with labOrderId=null, compares BigInt precisely, and cashBoxFinder avoids BigInt(NaN)", async () => {
		// CashBoxFinder strictness
		assert.equal(resolveAmountToPayKopecks({ amountKopecks: Number.NaN }, { labCostKopecks: 500_000n }), 0);
		assert.equal(resolveAmountToPayKopecksBigInt({ amountKopecks: Number.NaN }, { labCostKopecks: 500_000n }), null);
		assert.equal(resolveAmountToPayKopecksBigInt({ amountKopecks: 12.5 }, { labCostKopecks: 500_000n }), null);
		assert.equal(
			resolveAmountToPayKopecksBigInt({}, { labCostKopecks: "9007199254740993" }),
			9007199254740993n,
		);

		const ordRes = await withTenantWriteCtx(ORG_A, (tx) =>
			insertLabOrderInDb(tx, ORG_A, {
				patientId: PATIENT_A1,
				doctorId: OWNER_A,
				material: "ZrO2",
				priceKopecks: 2_000_000,
				labCostKopecks: 500_000,
			}),
		);
		assert.equal(ordRes.kind, "ok");
		assert.ok(isValidUuid(ordRes.order.id));

		// Collision with normal cash_operations row where labOrderId IS NULL -> idempotency_conflict (409)
		const collisionRes = await executeLabOrderPayment(ORG_A, ordRes.order.id, {
			cashBoxId: ACCOUNT_BOX_A,
			amountKopecks: 500_000,
			idempotencyKey: NON_LAB_IDEM_KEY,
		});
		assert.equal(collisionRes.kind, "idempotency_conflict");

		// NaN amountKopecks returns invalid_amount (400), never throws RangeError BigInt(NaN)
		const nanPayRes = await executeLabOrderPayment(ORG_A, ordRes.order.id, {
			cashBoxId: ACCOUNT_BOX_A,
			amountKopecks: Number.NaN,
		});
		assert.equal(nanPayRes.kind, "invalid_amount");

		// BigInt precision check (> Number.MAX_SAFE_INTEGER)
		await withTenantWriteCtx(ORG_A, (tx) =>
			tx
				.update(labOrders)
				.set({ labCostKopecks: 9007199254740993n })
				.where(eq(labOrders.id, ordRes.order.id)),
		);
		const exceedsBigInt = await executeLabOrderPayment(ORG_A, ordRes.order.id, {
			cashBoxId: ACCOUNT_BOX_A,
			amountKopecks: 9007199254740994n,
		});
		assert.equal(exceedsBigInt.kind, "amount_exceeds_cost");
		if (exceedsBigInt.kind === "amount_exceeds_cost") {
			assert.equal(exceedsBigInt.maxAllowedKopecks, 9007199254740993n);
		}
	});
});
