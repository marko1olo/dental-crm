/**
 * payrollBatchCloseParity.test.ts — фикс N+1 пакетного закрытия (пакет F6).
 *
 * Два обязательных доказательства:
 *  1. ПАРИТЕТ 1:1 — батч-выборка (fetchDoctorPayrollDatasetBatch + комиссии из общих
 *     строк) даёт бит-в-бит те же датасеты и контексты комиссий, что per-doctor путь
 *     (fetchDoctorPayrollDataset + resolveDoctorCommissionContext), на живой БД.
 *  2. СЧЁТ ЗАПРОСОВ — число SQL-запросов батч-пути не растёт с числом врачей
 *     (регрессионный потолок), в отличие от per-doctor пути.
 *
 * Деньги-контур не трогается: closeSettlementPeriodInDb в тесте не вызывается,
 * записи не выполняются.
 */

import { strict as assert } from "node:assert";
import { describe, it } from "node:test";
import pg from "pg";
import { generateUuidV7 } from "@dental/shared";
import {
	fetchDoctorPayrollDataset,
} from "../../routes/doctorPayrollDbQueries.js";
import {
	buildDoctorCommissionContextFromRows,
	fetchDoctorPayrollDatasetBatch,
} from "../../routes/payrollModules/payrollDatasetBatchQuery.js";
import {
	resolveDoctorCommissionContext,
	resolvePeriodDateBoundsInTimeZone,
} from "../../routes/payrollModules/payrollTypesAndQueries.js";
import type { TenantDb } from "../../db/rls.js";
import {
	appointments,
	clinics,
	doctorCommissions,
	doctorShiftRosters,
	labOrders,
	organizations,
	patients,
	payments,
	serviceCatalogItems,
	treatmentItems,
	visits,
	users,
} from "../../db/schema.js";
import {
	fixtureUuid,
	purgeFixtureOrganizations,
	withFixtureTenant,
} from "../support/fixtureOrganizations.js";

const TEST_NS = "payrollBatchCloseParity";

/**
 * Счётчик SQL-запросов через перехват pg.Client.prototype.query — под ним идут
 * и pool, и drizzle-транзакции (тот же драйвер, что и в бою).
 */
function installQueryCounter(): { count: () => number; reset: () => void; uninstall: () => void } {
	const original = pg.Client.prototype.query;
	let current = 0;
	const counted = function (this: pg.Client, ...args: unknown[]) {
		current += 1;
		return (original as (...a: unknown[]) => unknown).apply(this, args);
	} as unknown as typeof pg.Client.prototype.query;
	return {
		count: () => current,
		reset: () => {
			current = 0;
		},
		uninstall: () => {
			pg.Client.prototype.query = original;
		},
	};
}

interface SeededDoctor {
	doctorId: string;
	patientId: string;
	apptId: string;
	visitId: string;
	treatId: string;
	paymentId: string;
	shiftId: string;
}

/** Сеет клинику с N врачами, у каждого — приём + визит + услуга + платёж периода. */
async function seedPayrollClinic(params: {
	orgId: string;
	doctorCount: number;
	slotBase: number;
}): Promise<{ doctorIds: string[]; serviceId: string; seeded: SeededDoctor[] }> {
	const { orgId, doctorCount, slotBase } = params;
	const doctorIds: string[] = [];
	const seeded: SeededDoctor[] = [];

	const serviceId = fixtureUuid(TEST_NS, slotBase);

	await withFixtureTenant(orgId, async (tx: TenantDb) => {
		await tx.insert(organizations).values({ id: orgId, name: "Клиника N+1 Тест" });
		await tx.insert(clinics).values({
			id: fixtureUuid(TEST_NS, slotBase + 400),
			organizationId: orgId,
			name: "Клиника N+1 Тест",
			timezone: "Europe/Moscow",
		});

		await tx.insert(serviceCatalogItems).values({
			id: serviceId,
			organizationId: orgId,
			title: "Лечение кариеса",
			code: "B01.065.001",
			category: "therapy",
			basePriceKopecks: 400_000n,
			priceKopecks: 400_000n,
		});

		// Комиссия одному врачу (slotBase+1) — базовая ставка 30%; остальные — дефолт 25.
		for (let i = 0; i < doctorCount; i++) {
			const doctorId = fixtureUuid(TEST_NS, slotBase + 1 + i * 10);
			const patientId = fixtureUuid(TEST_NS, slotBase + 2 + i * 10);
			const apptId = fixtureUuid(TEST_NS, slotBase + 3 + i * 10);
			const visitId = fixtureUuid(TEST_NS, slotBase + 4 + i * 10);
			const shiftId = fixtureUuid(TEST_NS, slotBase + 5 + i * 10);
			doctorIds.push(doctorId);

			await tx.insert(users).values({
				id: doctorId,
				organizationId: orgId,
				email: `n1fix-${slotBase}-${i}-${Date.now()}@dente.test`,
				passwordHash: "hash",
				fullName: `Врач Тестовый ${i}`,
				role: "doctor",
				specialties: ["therapy"],
				isActive: true,
			});

			await tx.insert(patients).values({
				id: patientId,
				organizationId: orgId,
				fullName: `Пациент Тестовый ${i}`,
			});

			if (i === 0) {
				await tx.insert(doctorCommissions).values({
					organizationId: orgId,
					userId: doctorId,
					commissionPercent: "30",
					isActive: true,
				});
			}

			await tx.insert(appointments).values({
				id: apptId,
				organizationId: orgId,
				patientId,
				doctorUserId: doctorId,
				startsAt: new Date("2026-11-10T09:00:00.000Z"),
				endsAt: new Date("2026-11-10T10:00:00.000Z"),
				status: "completed",
			});

			await tx.insert(visits).values({
				id: visitId,
				organizationId: orgId,
				patientId,
				appointmentId: apptId,
				status: "signed",
				signedAt: new Date("2026-11-10T10:00:00.000Z"),
			});

			await tx.insert(treatmentItems).values({
				id: fixtureUuid(TEST_NS, slotBase + 6 + i * 10),
				organizationId: orgId,
				patientId,
				visitId,
				serviceId,
				title: "Лечение кариеса",
				quantity: "1",
				priceKopecks: 400_000n,
				unitPriceKopecks: 400_000n,
				status: "completed",
			});

			await tx.insert(payments).values({
				id: fixtureUuid(TEST_NS, slotBase + 7 + i * 10),
				organizationId: orgId,
				patientId,
				visitId,
				amountKopecks: 400_000n,
				method: "cash",
				status: "paid",
				paidAt: new Date("2026-11-10T10:30:00.000Z"),
				clientMutationId: generateUuidV7(),
			});

			await tx.insert(doctorShiftRosters).values({
				id: shiftId,
				organizationId: orgId,
				doctorId,
				doctorName: `Врач Тестовый ${i}`,
				startTime: "09:00",
				endTime: "18:00",
				dateIso: "2026-11-10",
			});

			// ЗТЛ первому врачу — проверка ветки элигibility в общем ассемблере.
			if (i === 0) {
				await tx.insert(labOrders).values({
					id: fixtureUuid(TEST_NS, slotBase + 8),
					organizationId: orgId,
					doctorId,
					patientId,
					labCostKopecks: 15_000n,
					secureToken: `parity-${slotBase}`,
					status: "completed",
					createdAt: new Date("2026-11-11T12:00:00.000Z"),
				});
			}

			seeded.push({ doctorId, patientId, apptId, visitId, treatId: "", paymentId: "", shiftId });
		}
	});

	return { doctorIds, serviceId, seeded };
}

describe("Payroll batch close N+1 fix (F6)", () => {
	it("1. Батч-датасеты и комиссии бит-в-бит равны per-doctor пути на живой БД", async () => {
		const orgId = fixtureUuid(TEST_NS, 901);
		await purgeFixtureOrganizations([orgId]);
		const { doctorIds } = await seedPayrollClinic({ orgId, doctorCount: 3, slotBase: 10 });

		const periodStart = "2026-11-01";
		const periodEnd = "2026-11-30";

		// PER-DOCTOR путь (эталон, семантика до фикса).
		const perDoctor = new Map<string, Awaited<ReturnType<typeof fetchDoctorPayrollDataset>>>();
		const perDoctorCtx = new Map<string, Awaited<ReturnType<typeof resolveDoctorCommissionContext>>>();
		for (const docId of doctorIds) {
			await withFixtureTenant(orgId, async (tx) => {
				perDoctor.set(docId, await fetchDoctorPayrollDataset({
					orgId,
					resolvedDocId: docId,
					fromStr: periodStart,
					toStr: periodEnd,
					...resolvePeriodDateBoundsInTimeZone(periodStart, periodEnd, "Europe/Moscow"),
					tx,
				}));
				perDoctorCtx.set(docId, await resolveDoctorCommissionContext(tx, orgId, docId));
			});
		}

		// БАТЧ-путь (после фикса).
		await withFixtureTenant(orgId, async (tx) => {
			const batch = await fetchDoctorPayrollDatasetBatch({
				orgId,
				doctorIds,
				fromStr: periodStart,
				toStr: periodEnd,
				...resolvePeriodDateBoundsInTimeZone(periodStart, periodEnd, "Europe/Moscow"),
				tx,
			});

			for (const docId of doctorIds) {
				const batchDataset = batch.byDoctor.get(docId);
				assert.ok(batchDataset, `батч-датасет врача ${docId} отсутствует`);
				assert.deepEqual(batchDataset, perDoctor.get(docId), `датасет врача ${docId} разошёлся с per-doctor`);

				const batchCtx = buildDoctorCommissionContextFromRows({
					commissionRows: batch.commissionRows,
					pricelistRows: batch.pricelistRules,
					resolvedDocId: docId,
				});
				const refCtx = perDoctorCtx.get(docId);
				assert.ok(refCtx);
				assert.equal(batchCtx.basePercent, refCtx.basePercent, `basePercent врача ${docId}`);
				assert.deepEqual(batchCtx.categoryRatesMap, refCtx.categoryRatesMap, `categoryRatesMap врача ${docId}`);
				// Резолвер процента — тот же ответ на тех же услугах.
				assert.equal(
					batchCtx.resolveServiceCommissionPercent("therapy", "Лечение кариеса", "B01.065.001"),
					refCtx.resolveServiceCommissionPercent("therapy", "Лечение кариеса", "B01.065.001"),
				);
			}
		});

		await purgeFixtureOrganizations([orgId]);
	});

	it("2. Число SQL-запросов батч-пути не растёт с N (потолок), per-doctor растёт линейно", async () => {
		const counter = installQueryCounter();
		try {
			const orgId = fixtureUuid(TEST_NS, 902);
			await purgeFixtureOrganizations([orgId]);
			const { doctorIds } = await seedPayrollClinic({ orgId, doctorCount: 5, slotBase: 100 });
			const periodStart = "2026-11-01";
			const periodEnd = "2026-11-30";
			const bounds = resolvePeriodDateBoundsInTimeZone(periodStart, periodEnd, "Europe/Moscow");

			// PER-DOCTOR замер: 13 датасет-запросов + 2 комиссии + таймзона на врача.
			counter.reset();
			for (const docId of doctorIds) {
				await withFixtureTenant(orgId, async (tx) => {
					await fetchDoctorPayrollDataset({
						orgId, resolvedDocId: docId, fromStr: periodStart, toStr: periodEnd, ...bounds, tx,
					});
					await resolveDoctorCommissionContext(tx, orgId, docId);
				});
			}
			const perDoctor5 = counter.count();

			// БАТЧ замер.
			counter.reset();
			await withFixtureTenant(orgId, async (tx) => {
				await fetchDoctorPayrollDatasetBatch({
					orgId, doctorIds, fromStr: periodStart, toStr: periodEnd, ...bounds, tx,
				});
			});
			const batch5 = counter.count();

			// Потолок: батч не зависит от N. 13 датасет-запросов + комиссии + прайс + таймзона + фикстурные чтения.
			assert.ok(batch5 <= 20, `батч-путь для 5 врачей выполнил ${batch5} запросов — потолок 20`);
			assert.ok(
				perDoctor5 > batch5 * 5,
				`per-doctor (${perDoctor5}) обязан кратно превосходить батч (${batch5}) на N=5`,
			);

			// N=50: батч-счётчик не должен вырасти.
			const orgId50 = fixtureUuid(TEST_NS, 903);
			await purgeFixtureOrganizations([orgId50]);
			const { doctorIds: ids50 } = await seedPayrollClinic({ orgId: orgId50, doctorCount: 50, slotBase: 200 });
			counter.reset();
			await withFixtureTenant(orgId50, async (tx) => {
				await fetchDoctorPayrollDatasetBatch({
					orgId: orgId50, doctorIds: ids50, fromStr: periodStart, toStr: periodEnd, ...bounds, tx,
				});
			});
			const batch50 = counter.count();
			assert.ok(batch50 <= 20, `батч-путь для 50 врачей выполнил ${batch50} запросов — потолок 20`);

			console.log(`[F6 замер] N=5: per-doctor=${perDoctor5}, batch=${batch5}; N=50: batch=${batch50}`);

			await purgeFixtureOrganizations([orgId, orgId50]);
		} finally {
			counter.uninstall();
		}
	});
});
