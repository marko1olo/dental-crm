/**
 * apps/api/src/tests/routes/doctorPayroll.test.ts
 *
 * Comprehensive Integration & Unit Tests for Doctor Payroll, Commissions & Worksheets (SSOT):
 * - Cash method vs appointment visit date period sampling (DEFECT 1).
 * - Multi-type inventory transactions inclusion (auto_deduct, usage, write_off, emergency_overdraft, shift_batch_deduction) (DEFECT 2).
 * - Exclusion of general clinic overhead items (inventoryItems.isOverhead = true).
 * - Exact integer kopeck calculations without float drift (Mandate 8wy).
 * - Specialty and clinical category normalization.
 */

import { strict as assert } from "node:assert";
import { describe, it } from "node:test";
import { eq } from "drizzle-orm";
import { calculateDoctorPeriodPayroll, resolveDoctorPreset } from "@dental/shared";
import {
	normalizeClinicalCategory,
	fetchDoctorPayrollDataset,
	fetchClosedPayrollStatements,
} from "../../routes/doctorPayrollDbQueries.js";
import {
	formatDateIsoInTimeZone,
	resolvePeriodDateBoundsInTimeZone,
} from "../../routes/payrollModules/payrollTypesAndQueries.js";
import {
	createServiceCatalogItemInDb,
	updateServiceCatalogItemInDb,
} from "../../db/pricelistQuery.js";
import { computeDoctorTodayEarningsInTx } from "../../routes/doctorPortal/todaySummaryQuery.js";
import { closeSettlementPeriodInDb } from "../../routes/payrollSettlementDbQueries.js";
import {
	appointments,
	cashBoxes,
	cashOperations,
	clinics,
	doctorCommissions,
	doctorPayrollStatements,
	inventoryItems,
	inventoryTransactions,
	labOrders,
	organizations,
	patientAbonements,
	patientAbonementUsages,
	patientInvoices,
	patients,
	payments,
	serviceCatalogItems,
	treatmentItems,
	treatmentPlans,
	users,
	visits,
} from "../../db/schema.js";
import {
	fixtureUuid,
	withFixtureTenant,
	purgeFixtureOrganizations,
} from "../support/fixtureOrganizations.js";

describe("Doctor Payroll SSOT & DbQueries Integration", () => {
	it("1. Normalizes clinical categories and specialty fallbacks accurately", () => {
		assert.equal(normalizeClinicalCategory("prosthetics"), "orthopedics");
		assert.equal(normalizeClinicalCategory("surgery"), "surgery");
		assert.equal(normalizeClinicalCategory("orthodontics"), "orthodontics");
		assert.equal(normalizeClinicalCategory("hygiene"), "hygiene");
		assert.equal(normalizeClinicalCategory("retail"), "retail_hygiene");
		assert.equal(normalizeClinicalCategory("pediatric"), "pediatric");
		assert.equal(normalizeClinicalCategory("therapy"), "therapy");
		assert.equal(normalizeClinicalCategory(null, "orthopedist"), "orthopedics");
		assert.equal(normalizeClinicalCategory(null, "implantologist"), "surgery");
		assert.equal(normalizeClinicalCategory(null, "hygienist"), "hygiene");
		assert.equal(normalizeClinicalCategory(null, "pediatric"), "pediatric");
		assert.equal(normalizeClinicalCategory(null, "orthodontist"), "orthodontics");
		assert.equal(normalizeClinicalCategory(null, "unknown_specialty"), "therapy");
	});

	it("2. Accurately samples appointments by cash method (payments.paidAt) and deductions (inArray)", async () => {
		const orgId = fixtureUuid("doctorPayrollTest", 1);
		const doctorId = fixtureUuid("doctorPayrollTest", 2);
		const patientId = fixtureUuid("doctorPayrollTest", 3);
		const apptJuneId = fixtureUuid("doctorPayrollTest", 4);
		const visitJuneId = fixtureUuid("doctorPayrollTest", 5);
		const treatJuneId = fixtureUuid("doctorPayrollTest", 6);
		const paymentJulyId = fixtureUuid("doctorPayrollTest", 7);
		const itemDirectId = fixtureUuid("doctorPayrollTest", 8);
		const itemOverheadId = fixtureUuid("doctorPayrollTest", 9);
		const txUsageId = fixtureUuid("doctorPayrollTest", 10);
		const txAutoId = fixtureUuid("doctorPayrollTest", 11);
		const txOverheadId = fixtureUuid("doctorPayrollTest", 12);

		await purgeFixtureOrganizations([orgId]);

		const juneDate = new Date("2026-06-15T10:00:00Z");
		const julyDate = new Date("2026-07-10T14:30:00Z");

		await withFixtureTenant(orgId, async (tx) => {
			await tx.insert(organizations).values({
				id: orgId,
				name: "Клиника Зарплат Тест",
			});

			await tx.insert(users).values({
				id: doctorId,
				organizationId: orgId,
				email: `doctor-${Date.now()}@dente.ru`,
				passwordHash: "hash",
				fullName: "Барабаш С.В.",
				role: "doctor",
				specialties: ["therapy"],
				isActive: true,
			});

			await tx.insert(patients).values({
				id: patientId,
				organizationId: orgId,
				fullName: "Смирнова Е.А.",
			});

			// Appointment in June
			await tx.insert(appointments).values({
				id: apptJuneId,
				organizationId: orgId,
				patientId,
				doctorUserId: doctorId,
				startsAt: juneDate,
				endsAt: new Date("2026-06-15T11:00:00Z"),
				status: "completed",
			});

			// Visit linked to June appointment
			await tx.insert(visits).values({
				id: visitJuneId,
				organizationId: orgId,
				appointmentId: apptJuneId,
				patientId,
				status: "signed",
			});

			// Treatment item on June visit: 10 000 руб
			await tx.insert(treatmentItems).values({
				id: treatJuneId,
				organizationId: orgId,
				patientId,
				visitId: visitJuneId,
				title: "Лечение кариеса зуба 36",
				priceKopecks: 1000000n,
				unitPriceKopecks: 1000000n,
				quantity: "1",
			});

			// Payment in July (Cash method)
			await tx.insert(payments).values({
				id: paymentJulyId,
				organizationId: orgId,
				patientId,
				visitId: visitJuneId,
				amountKopecks: 1000000n,
				status: "paid",
				paidAt: julyDate,
				fiscalReceiptNumber: "ЧЕК-54ФЗ-9988",
			});

			// Direct Material
			await tx.insert(inventoryItems).values({
				id: itemDirectId,
				organizationId: orgId,
				name: "Композит Filtek Ultimate",
				unit: "шприц",
				isOverhead: false,
			});

			// Overhead Item
			await tx.insert(inventoryItems).values({
				id: itemOverheadId,
				organizationId: orgId,
				name: "Перчатки латексные смотровые",
				unit: "пара",
				isOverhead: true,
			});

			// Transaction 1: Direct material with 'usage' type: 1 * 500 rub = 500 rub
			await tx.insert(inventoryTransactions).values({
				id: txUsageId,
				organizationId: orgId,
				visitId: visitJuneId,
				itemId: itemDirectId,
				inventoryItemId: itemDirectId,
				transactionType: "usage",
				quantityChanged: "-1",
				unitCostKopecks: 50000n,
			});

			// Transaction 2: Direct material with 'emergency_overdraft' type: 1 * 300 rub = 300 rub
			await tx.insert(inventoryTransactions).values({
				id: txAutoId,
				organizationId: orgId,
				visitId: visitJuneId,
				itemId: itemDirectId,
				inventoryItemId: itemDirectId,
				transactionType: "emergency_overdraft",
				quantityChanged: "-1",
				unitCostKopecks: 30000n,
			});

			// Transaction 3: Overhead item: 1 * 100 rub = 100 rub (must be excluded!)
			await tx.insert(inventoryTransactions).values({
				id: txOverheadId,
				organizationId: orgId,
				visitId: visitJuneId,
				itemId: itemOverheadId,
				inventoryItemId: itemOverheadId,
				transactionType: "auto_deduct",
				quantityChanged: "-1",
				unitCostKopecks: 10000n,
			});
		});

		try {
			// Query for JULY (2026-07-01 to 2026-07-31)
			const fromDate = new Date("2026-07-01T00:00:00Z");
			const toDate = new Date("2026-07-31T23:59:59Z");
			const result = await withFixtureTenant(orgId, async () => {
				return fetchDoctorPayrollDataset({
					orgId,
					resolvedDocId: doctorId,
					fromStr: "2026-07-01",
					toStr: "2026-07-31",
					fromDate,
					toDate,
				});
			});

			// 1. June appointment is included because it was PAID in July (Cash Method sync!)
			assert.equal(result.orders.length, 1, "Should find June appointment paid in July");
			const order = result.orders[0];
			assert.ok(order);
			assert.equal(order.grossKopecks, 1000000, "Gross should be 10,000 руб in kopecks (1,000,000 kop)");
			assert.equal(order.paidKopecks, 1000000, "Paid kopecks should be 1,000,000 kop");
			assert.equal(order.isPaid54Fz, true, "Must have isPaid54Fz = true");

			// 2. Multi-type material deductions included: 500 руб + 300 руб = 800 руб (80,000 kop). Overhead (100 rub) excluded!
			assert.equal(order.materialCostKopecks, 80000, "Material cost must sum 'usage' and 'emergency_overdraft' (800 rub) and exclude overhead");

			// 3. Completed service items match
			assert.equal(result.completedServices.length, 1);
			const service = result.completedServices[0];
			assert.ok(service);
			assert.equal(service.actuallyPaidGrossKop, 1000000);
			assert.equal(service.fiscalReceiptNumber, "ЧЕК-54ФЗ-9988");
			assert.equal(service.materialCostKop, 80000);
		} finally {
			await purgeFixtureOrganizations([orgId]);
		}
	});

	it("3. Correctly retrieves closed statements and maps kopecks to rubles", async () => {
		const orgId = fixtureUuid("doctorPayrollTest", 20);
		const doctorId = fixtureUuid("doctorPayrollTest", 21);
		const stmtId = fixtureUuid("doctorPayrollTest", 22);

		await purgeFixtureOrganizations([orgId]);

		await withFixtureTenant(orgId, async (tx) => {
			await tx.insert(organizations).values({
				id: orgId,
				name: "Клиника Ведомостей Тест",
			});

			await tx.insert(users).values({
				id: doctorId,
				organizationId: orgId,
				email: `doctor-stmt-${Date.now()}@dente.ru`,
				passwordHash: "hash",
				fullName: "Барабаш С.В.",
				role: "doctor",
				specialties: ["therapy"],
				isActive: true,
			});

			await tx.insert(doctorPayrollStatements).values({
				id: stmtId,
				organizationId: orgId,
				doctorId,
				period: "2026-06",
				grossRevenueKopecks: 50000000n,
				labCostKopecks: 5000000n,
				materialsCostKopecks: 2000000n,
				netBaseRevenueKopecks: 43000000n,
				netPayoutKopecks: 12900000n,
				categoryPercent: 30,
				paidAt: new Date("2026-07-01T12:00:00Z"),
			});
		});

		try {
			const { closedPeriods } = await withFixtureTenant(orgId, async () => {
				return fetchClosedPayrollStatements(orgId, doctorId, "Барабаш С.В.");
			});
			assert.equal(closedPeriods.length, 1);
			const p = closedPeriods[0];
			assert.ok(p);
			assert.equal(p.periodLabelRu, "2026-06");
			assert.equal(p.grossKopecks, 50000000);
			assert.equal(p.labCostKopecks, 5000000);
			assert.equal(p.materialCostKopecks, 2000000);
			assert.equal(p.payoutKopecks, 12900000);
			assert.equal(p.isPaidRko, true);
			assert.ok(p.rkoReceiptNumber.startsWith("РКО-"));
		} finally {
			await purgeFixtureOrganizations([orgId]);
		}
	});

	it("4. Correctly normalizes clinic specialty aliases to canonical presets (DEFECT 1)", () => {
		const therapy = resolveDoctorPreset("therapy");
		assert.equal(therapy.specialtyId, "therapist");
		assert.equal(therapy.defaultPercentage, 30);
		assert.equal(therapy.deductsMaterialCosts, true);
		assert.equal(therapy.deductsLabCosts, false);

		const orthopedics = resolveDoctorPreset("orthopedics");
		assert.equal(orthopedics.specialtyId, "orthopedist");
		assert.equal(orthopedics.defaultPercentage, 30);
		assert.equal(orthopedics.deductsLabCosts, true);
		assert.equal(orthopedics.deductsMaterialCosts, false);

		const surgery = resolveDoctorPreset("surgery");
		assert.equal(surgery.specialtyId, "surgeon_implantologist");
		assert.equal(surgery.defaultPercentage, 20);

		const hygiene = resolveDoctorPreset("hygiene");
		assert.equal(hygiene.specialtyId, "hygienist");
		assert.equal(hygiene.defaultPercentage, 30);

		const pediatric = resolveDoctorPreset("pediatric");
		assert.equal(pediatric.specialtyId, "pediatric_dentist");
		assert.equal(pediatric.defaultPercentage, 25);

		const soloDoctor = resolveDoctorPreset("solo-doctor");
		assert.equal(soloDoctor.specialtyId, "general_dentist");
		assert.equal(soloDoctor.defaultPercentage, 25);

		const soloRental = resolveDoctorPreset("solo_rental");
		assert.equal(soloRental.specialtyId, "solo_practitioner");
		assert.equal(soloRental.defaultPercentage, 100);
	});

	it("5. Deterministically distributes visit materials proportionally to service gross (DEFECT 3)", async () => {
		const orgId = fixtureUuid("doctorPayrollMatTest", 1);
		const doctorId = fixtureUuid("doctorPayrollMatTest", 2);
		const patientId = fixtureUuid("doctorPayrollMatTest", 3);
		const apptId = fixtureUuid("doctorPayrollMatTest", 4);
		const visitId = fixtureUuid("doctorPayrollMatTest", 5);
		const treat1Id = fixtureUuid("doctorPayrollMatTest", 6);
		const treat2Id = fixtureUuid("doctorPayrollMatTest", 7);
		const itemId = fixtureUuid("doctorPayrollMatTest", 8);
		const txId = fixtureUuid("doctorPayrollMatTest", 9);

		await purgeFixtureOrganizations([orgId]);

		const visitDate = new Date("2026-08-10T11:00:00Z");

		await withFixtureTenant(orgId, async (tx) => {
			await tx.insert(organizations).values({ id: orgId, name: "Клиника Тест Материалов" });
			await tx.insert(users).values({
				id: doctorId,
				organizationId: orgId,
				email: `doc-mat-${Date.now()}@dente.ru`,
				passwordHash: "hash",
				fullName: "Кузнецов А.И.",
				role: "doctor",
				specialties: ["therapy"],
				isActive: true,
			});
			await tx.insert(patients).values({ id: patientId, organizationId: orgId, fullName: "Павлов П.П." });
			await tx.insert(appointments).values({
				id: apptId,
				organizationId: orgId,
				patientId,
				doctorUserId: doctorId,
				startsAt: visitDate,
				endsAt: new Date("2026-08-10T12:00:00Z"),
				status: "completed",
			});
			await tx.insert(visits).values({ id: visitId, organizationId: orgId, appointmentId: apptId, patientId, status: "signed" });

			// Услуга 1: 6 000 руб (60%), Услуга 2: 4 000 руб (40%)
			await tx.insert(treatmentItems).values([
				{
					id: treat1Id,
					organizationId: orgId,
					patientId,
					visitId,
					title: "Эндодонтия канала 1",
					priceKopecks: 600000n,
					unitPriceKopecks: 600000n,
					quantity: "1",
				},
				{
					id: treat2Id,
					organizationId: orgId,
					patientId,
					visitId,
					title: "Пломбирование зуба",
					priceKopecks: 400000n,
					unitPriceKopecks: 400000n,
					quantity: "1",
				},
			]);

			// Оплата визита 10 000 руб
			await tx.insert(payments).values({
				id: fixtureUuid("doctorPayrollMatTest", 10),
				organizationId: orgId,
				patientId,
				visitId,
				amountKopecks: 1000000n,
				status: "paid",
				paidAt: visitDate,
				fiscalReceiptNumber: "ЧЕК-МАТ-01",
			});

			// Материалы на сумму 2 000 руб (200 000 коп)
			await tx.insert(inventoryItems).values({
				id: itemId,
				organizationId: orgId,
				name: "Пломбировочный материал Estelite",
				unit: "шприц",
				isOverhead: false,
			});

			await tx.insert(inventoryTransactions).values({
				id: txId,
				organizationId: orgId,
				visitId,
				itemId,
				inventoryItemId: itemId,
				transactionType: "usage",
				quantityChanged: "-1",
				unitCostKopecks: 200000n,
			});
		});

		try {
			const result = await withFixtureTenant(orgId, async () => {
				return fetchDoctorPayrollDataset({
					orgId,
					resolvedDocId: doctorId,
					fromStr: "2026-08-01",
					toStr: "2026-08-31",
					fromDate: new Date("2026-08-01T00:00:00Z"),
					toDate: new Date("2026-08-31T23:59:59Z"),
				});
			});

			assert.equal(result.completedServices.length, 2);
			const s1 = result.completedServices.find((s) => s.id === treat1Id);
			const s2 = result.completedServices.find((s) => s.id === treat2Id);
			assert.ok(s1);
			assert.ok(s2);

			// Пропорциональное детерминированное распределение:
			// s1 (6 000 руб из 10 000) получает 60% от 2 000 руб = 1 200 руб (120 000 коп)
			// s2 (4 000 руб из 10 000) получает 40% от 2 000 руб = 800 руб (80 000 коп)
			assert.equal(s1.materialCostKop, 120000, "Service 1 must receive exactly 60% of materials (120,000 kop)");
			assert.equal(s2.materialCostKop, 80000, "Service 2 must receive exactly 40% of materials (80,000 kop)");
			assert.equal(s1.materialCostKop + s2.materialCostKop, 200000, "Total materials must equal 200,000 kop");
		} finally {
			await purgeFixtureOrganizations([orgId]);
		}
	});

	it("6. Prevents dental lab cost evaporation when lab orders exceed single service (DEFECT 2)", async () => {
		const orgId = fixtureUuid("doctorPayrollLabTest", 1);
		const doctorId = fixtureUuid("doctorPayrollLabTest", 2);
		const patientId = fixtureUuid("doctorPayrollLabTest", 3);
		const apptId = fixtureUuid("doctorPayrollLabTest", 4);
		const visitId = fixtureUuid("doctorPayrollLabTest", 5);
		const treatId = fixtureUuid("doctorPayrollLabTest", 6);
		const labOrderId = fixtureUuid("doctorPayrollLabTest", 7);

		await purgeFixtureOrganizations([orgId]);

		const orderDate = new Date("2026-09-15T10:00:00Z");

		await withFixtureTenant(orgId, async (tx) => {
			await tx.insert(organizations).values({ id: orgId, name: "Клиника Тест ЗТЛ" });
			await tx.insert(users).values({
				id: doctorId,
				organizationId: orgId,
				email: `doc-lab-${Date.now()}@dente.ru`,
				passwordHash: "hash",
				fullName: "Орлов И.В.",
				role: "doctor",
				specialties: ["orthopedics"],
				isActive: true,
			});
			await tx.insert(patients).values({ id: patientId, organizationId: orgId, fullName: "Семенов С.С." });
			await tx.insert(appointments).values({
				id: apptId,
				organizationId: orgId,
				patientId,
				doctorUserId: doctorId,
				startsAt: orderDate,
				endsAt: new Date("2026-09-15T11:00:00Z"),
				status: "completed",
			});
			await tx.insert(visits).values({ id: visitId, organizationId: orgId, appointmentId: apptId, patientId, status: "signed" });

			// Услуга ортопедии: 10 000 руб
			await tx.insert(treatmentItems).values({
				id: treatId,
				organizationId: orgId,
				patientId,
				visitId,
				title: "Коронка из диоксида циркония на зуб 26",
				toothCode: "26",
				priceKopecks: 1000000n,
				unitPriceKopecks: 1000000n,
				quantity: "1",
			});

			await tx.insert(payments).values({
				id: fixtureUuid("doctorPayrollLabTest", 8),
				organizationId: orgId,
				patientId,
				visitId,
				amountKopecks: 1000000n,
				status: "paid",
				paidAt: orderDate,
				fiscalReceiptNumber: "ЧЕК-ЗТЛ-01",
			});

			// Заказ ЗТЛ на 15 000 руб (1 500 000 коп) — превышает стоимость единичной услуги (10 000 руб)!
			await tx.insert(labOrders).values({
				id: labOrderId,
				organizationId: orgId,
				doctorId,
				patientId,
				appointmentId: apptId,
				toothFdi: "26",
				secureToken: "test-secure-token-12345",
				status: "completed",
				isWarranty: false,
				labCostKopecks: 1500000n,
				createdAt: orderDate,
				completedAt: orderDate,
			});
		});

		try {
			const result = await withFixtureTenant(orgId, async () => {
				return fetchDoctorPayrollDataset({
					orgId,
					resolvedDocId: doctorId,
					fromStr: "2026-09-01",
					toStr: "2026-09-30",
					fromDate: new Date("2026-09-01T00:00:00Z"),
					toDate: new Date("2026-09-30T23:59:59Z"),
				});
			});

			// Суммарная себестоимость ЗТЛ по услугам врача должна составить все 15 000 руб (1 500 000 коп),
			// предотвращая испарение оставшихся 5 000 руб (через услуги + unallocatedLabKop)!
			const totalLabCost =
				result.completedServices.reduce((sum, s) => sum + s.labCostKop, 0) +
				(result.unallocatedLabKop ?? 0);
			assert.equal(totalLabCost, 1500000, "All 1,500,000 kop of lab costs must be preserved and deducted from doctor net revenue");
		} finally {
			await purgeFixtureOrganizations([orgId]);
		}
	});

	it("7. Creates cash_operations expense and debits cash_boxes on period close with markPaid (DEFECT 4)", async () => {
		const orgId = fixtureUuid("doctorPayrollRkoTest", 1);
		const doctorId = fixtureUuid("doctorPayrollRkoTest", 2);
		const cashBoxId = fixtureUuid("doctorPayrollRkoTest", 3);

		await purgeFixtureOrganizations([orgId]);

		await withFixtureTenant(orgId, async (tx) => {
			await tx.insert(organizations).values({ id: orgId, name: "Клиника РКО Тест" });
			await tx.insert(users).values({
				id: doctorId,
				organizationId: orgId,
				email: `doc-rko-${Date.now()}@dente.ru`,
				passwordHash: "hash",
				fullName: "Васильев В.В.",
				role: "doctor",
				specialties: ["therapy"],
				isActive: true,
			});

			// Создаем основную кассу с балансом 200 000 руб (20 000 000 коп)
			await tx.insert(cashBoxes).values({
				id: cashBoxId,
				organizationId: orgId,
				name: "Основная касса клиники",
				type: "main",
				isMain: true,
				balanceKopecks: 20000000n,
			});
		});

		try {
			const res = await withFixtureTenant(orgId, async (tx) => {
				return closeSettlementPeriodInDb({
					organizationId: orgId,
					doctorId,
					periodKey: "2026-09",
					fromDate: new Date("2026-09-01T00:00:00Z"),
					toDate: new Date("2026-09-30T23:59:59Z"),
					payoutModel: "percentage",
					categoryPercent: 30,
					netPayoutKopecks: 6000000, // 60 000 руб к выплате
					netPayoutRub: 60000,
					markPaid: true,
					rkoNumber: "РКО-2026-09-001",
				}, tx);
			});

			assert.ok(res.statement);
			assert.equal(res.statement.rkoNumber, "РКО-2026-09-001");
			assert.ok(res.statement.paidAt);

			// Проверяем проводку в cash_operations и списание с баланса кассы
			await withFixtureTenant(orgId, async (tx) => {
				const ops = await tx
					.select()
					.from(cashOperations)
					.where(eq(cashOperations.organizationId, orgId));

				assert.equal(ops.length, 1, "Must create 1 cash_operations expense entry");
				const op = ops[0]!;
				assert.equal(op.operationType, "expense");
				assert.equal(op.reasonCode, 1, "Must have reasonCode = 1 (Зарплата персонала)");
				assert.equal(Number(op.amountKopecks), 6000000);
				assert.equal(op.cashBoxId, cashBoxId);

				const [box] = await tx
					.select()
					.from(cashBoxes)
					.where(eq(cashBoxes.id, cashBoxId));
				assert.ok(box);
				// Баланс кассы уменьшен: 20 000 000 коп - 6 000 000 коп = 14 000 000 коп (140 000 руб)
				assert.equal(Number(box.balanceKopecks), 14000000);
			});
		} finally {
			await purgeFixtureOrganizations([orgId]);
		}
	});

	it("8. Prioritizes treatmentItems.priceKopecks BIGINT and collects refunded payment deductions (SEV-1.1 & SEV-1.3)", async () => {
		const orgId = fixtureUuid("doctorPayrollTest", 60);
		const doctorId = fixtureUuid("doctorPayrollTest", 61);
		const patientId = fixtureUuid("doctorPayrollTest", 62);
		const apptId = fixtureUuid("doctorPayrollTest", 63);
		const visitId = fixtureUuid("doctorPayrollTest", 64);
		const treatId = fixtureUuid("doctorPayrollTest", 65);
		const paymentId = fixtureUuid("doctorPayrollTest", 66);
		const refundPaymentId = fixtureUuid("doctorPayrollTest", 67);

		await purgeFixtureOrganizations([orgId]);

		const testDate = new Date("2026-10-15T12:00:00Z");

		try {
			await withFixtureTenant(orgId, async (tx) => {
				await tx.insert(organizations).values({
					id: orgId,
					name: "Клиника Точных Копеек",
				});

				await tx.insert(users).values({
					id: doctorId,
					organizationId: orgId,
					email: `doctor-kop-${Date.now()}@dente.ru`,
					passwordHash: "hash",
					fullName: "Тестов К.П.",
					role: "doctor",
					specialties: ["therapy"],
					isActive: true,
				});

				await tx.insert(patients).values({
					id: patientId,
					organizationId: orgId,
					fullName: "Пациентов Т.Т.",
				});

				await tx.insert(appointments).values({
					id: apptId,
					organizationId: orgId,
					patientId,
					doctorUserId: doctorId,
					startsAt: testDate,
					endsAt: new Date("2026-10-15T13:00:00Z"),
					status: "completed",
				});

				await tx.insert(visits).values({
					id: visitId,
					organizationId: orgId,
					appointmentId: apptId,
					patientId,
					status: "signed",
				});

				// Услуга с явным priceKopecks (125 050 коп = 1250.50 руб)
				await tx.insert(treatmentItems).values({
					id: treatId,
					organizationId: orgId,
					patientId,
					visitId,
					title: "Эндодонтическое лечение каналов",
					priceKopecks: 125050n,
					unitPriceKopecks: 125050n,
					quantity: "1",
				});

				// Фактическая оплата на 125 050 коп (1250.50 руб)
				await tx.insert(payments).values({
					id: paymentId,
					organizationId: orgId,
					patientId,
					visitId,
					amountKopecks: 125050n,
					status: "paid",
					paidAt: testDate,
					fiscalReceiptNumber: "ЧЕК-КОПЕЙКИ-001",
				});

				// Возврат пациенту за ранее выполненную процедуру в этом же периоде
				await tx.insert(payments).values({
					id: refundPaymentId,
					organizationId: orgId,
					patientId,
					visitId,
					amountKopecks: 50025n,
					status: "refunded",
					paidAt: testDate,
					updatedAt: testDate,
					fiscalReceiptNumber: "ЧЕК-ВОЗВРАТ-001",
					note: "Возврат по заявлению пациента",
				});
			});

			// Запрос датасета за октябрь 2026
			const dataset = await fetchDoctorPayrollDataset({
				orgId,
				resolvedDocId: doctorId,
				fromStr: "2026-10-01",
				toStr: "2026-10-31",
				fromDate: new Date("2026-10-01T00:00:00Z"),
				toDate: new Date("2026-10-31T23:59:59Z"),
			});

			assert.equal(dataset.orders.length, 1);
			const order = dataset.orders[0]!;
			// Должен точно прочитать priceKopecks (125 050 коп), без округлений float!
			assert.equal(order.grossKopecks, 125050, "Order grossKopecks must be exact integer 125050");
			assert.equal(order.paidKopecks, 125050, "Order paidKopecks must be exact integer 125050");
			assert.equal(order.isPaid54Fz, true);

			// Возврат должен быть собран в refundDeductions
			assert.equal(dataset.refundDeductions.length, 1, "Must collect 1 refund deduction");
			const refund = dataset.refundDeductions[0]!;
			assert.equal(refund.refundedGrossKop, 50025, "Refunded gross kopecks must be 50025");
			assert.equal(refund.receiptNumber, "ЧЕК-ВОЗВРАТ-001");
			assert.equal(refund.doctorId, doctorId);
		} finally {
			await purgeFixtureOrganizations([orgId]);
		}
	});

	it("7. Applies service_catalog_items.salary_price_kopecks when set and falls back to percentage when null", async () => {
		const orgId = fixtureUuid("doctorPayrollTest", 70);
		const doctorId = fixtureUuid("doctorPayrollTest", 71);
		const patientId = fixtureUuid("doctorPayrollTest", 72);
		const apptId = fixtureUuid("doctorPayrollTest", 73);
		const visitId = fixtureUuid("doctorPayrollTest", 74);
		const treatFixedId = fixtureUuid("doctorPayrollTest", 75);
		const treatDefaultId = fixtureUuid("doctorPayrollTest", 76);
		const paymentId = fixtureUuid("doctorPayrollTest", 77);

		await purgeFixtureOrganizations([orgId]);
		const testDate = new Date("2026-11-12T10:00:00Z");

		try {
			await withFixtureTenant(orgId, async (tx) => {
				await tx.insert(organizations).values({ id: orgId, name: "Клиника SalaryPrice Тест" });
				await tx.insert(users).values({
					id: doctorId,
					organizationId: orgId,
					email: `doc-sal-${Date.now()}@dente.ru`,
					passwordHash: "hash",
					fullName: "Врач Расчетной Базы",
					role: "doctor",
					specialties: ["therapy"],
					isActive: true,
				});
				await tx.insert(doctorCommissions).values({
					organizationId: orgId,
					userId: doctorId,
					doctorId,
					serviceCategory: null,
					commissionPercent: "30.00",
					commissionPct: "30.00",
					isActive: true,
					effectiveFrom: new Date("2026-01-01T00:00:00.000Z"),
				});
				await tx.insert(patients).values({
					id: patientId,
					organizationId: orgId,
					fullName: "Пациент Расчетной Базы",
				});
			});

			const fixedSvc = await createServiceCatalogItemInDb(orgId, {
				code: "SVC-FIXED-SAL",
				title: "Коронка с фиксированной базой ЗП",
				category: "therapy",
				specialty: "therapist",
				basePriceRub: 10000,
				durationMinutes: 60,
				taxDeductible: true,
				active: true,
				salaryPriceKopecks: 600000,
			});
			assert.equal(fixedSvc.salaryPriceKopecks, 600000);
			assert.doesNotThrow(() => JSON.stringify(fixedSvc), "Service DTO must serialize without BigInt errors");

			const nullSvc = await createServiceCatalogItemInDb(orgId, {
				code: "SVC-NULL-SAL",
				title: "Пломба без фиксированной базы (процентная)",
				category: "therapy",
				specialty: "therapist",
				basePriceRub: 10000,
				durationMinutes: 40,
				taxDeductible: true,
				active: true,
				salaryPriceKopecks: 400000,
			});
			const clearedNullSvc = await updateServiceCatalogItemInDb(orgId, nullSvc.id, {
				salaryPriceKopecks: null,
			});
			assert.equal(clearedNullSvc.salaryPriceKopecks, null);

			await withFixtureTenant(orgId, async (tx) => {
				await tx.insert(appointments).values({
					id: apptId,
					organizationId: orgId,
					patientId,
					doctorUserId: doctorId,
					startsAt: testDate,
					endsAt: new Date("2026-11-12T11:00:00Z"),
					status: "completed",
				});
				await tx.insert(visits).values({
					id: visitId,
					organizationId: orgId,
					appointmentId: apptId,
					patientId,
					status: "signed",
				});
				await tx.insert(treatmentItems).values([
					{
						id: treatFixedId,
						organizationId: orgId,
						patientId,
						visitId,
						serviceId: fixedSvc.id,
						title: fixedSvc.title,
						priceKopecks: 1000000n,
						unitPriceKopecks: 1000000n,
						quantity: "1",
					},
					{
						id: treatDefaultId,
						organizationId: orgId,
						patientId,
						visitId,
						serviceId: clearedNullSvc.id,
						title: clearedNullSvc.title,
						priceKopecks: 1000000n,
						unitPriceKopecks: 1000000n,
						quantity: "1",
					},
				]);
				await tx.insert(payments).values({
					id: paymentId,
					organizationId: orgId,
					patientId,
					visitId,
					amountKopecks: 2000000n,
					status: "paid",
					paidAt: testDate,
					fiscalReceiptNumber: "ЧЕК-SAL-001",
				});
			});

			const dataset = await fetchDoctorPayrollDataset({
				orgId,
				resolvedDocId: doctorId,
				fromStr: "2026-11-01",
				toStr: "2026-11-30",
				fromDate: new Date("2026-11-01T00:00:00Z"),
				toDate: new Date("2026-11-30T23:59:59Z"),
			});

			const fixedCompleted = dataset.completedServices.find((s) => s.id === treatFixedId);
			const nullCompleted = dataset.completedServices.find((s) => s.id === treatDefaultId);
			assert.ok(fixedCompleted && nullCompleted);
			assert.equal(fixedCompleted.salaryPriceKop, 600000);
			assert.equal(nullCompleted.salaryPriceKop, undefined);

			const payroll = calculateDoctorPeriodPayroll({
				doctorId,
				doctorName: "Врач Расчетной Базы",
				specialtyId: "therapy",
				periodStartIso: "2026-11-01",
				periodEndIso: "2026-11-30",
				services: dataset.completedServices,
				customBasePercentage: 30,
				identSalaryModel: "net_proportional_discount",
				cashAdvancePolicy: "proportional",
			});

			// 30% от 600 000 (180 000) + 30% от 1 000 000 (300 000) = 480 000 коп (вместо 600 000 без salaryPriceKopecks!)
			assert.equal(payroll.grossPayoutBeforeTaxKop, 480000);

			const todaySummary = await withFixtureTenant(orgId, async (tx) =>
				computeDoctorTodayEarningsInTx({
					tx,
					organizationId: orgId,
					doctorId,
					dateIso: "2026-11-12",
				}),
			);
			assert.equal(todaySummary.summary.grossTodayKopecks, 2000000);
			assert.equal(todaySummary.summary.earnedTodayKopecks, 480000);
		} finally {
			await purgeFixtureOrganizations([orgId]);
		}
	});

	it("8. Captures advances & refunds without payments.visit_id via LEFT JOIN visits and preserves priorDebtCarryOverKop when appts=0", async () => {
		const orgId = fixtureUuid("doctorPayrollTest", 80);
		const doctorId = fixtureUuid("doctorPayrollTest", 81);
		const patientId = fixtureUuid("doctorPayrollTest", 82);
		const planId = fixtureUuid("doctorPayrollTest", 83);
		const apptJuneId = fixtureUuid("doctorPayrollTest", 84);
		const visitJuneId = fixtureUuid("doctorPayrollTest", 85);
		const invoiceId = fixtureUuid("doctorPayrollTest", 86);
		const treatJuneId = fixtureUuid("doctorPayrollTest", 87);
		const advanceJulyNoVisitId = fixtureUuid("doctorPayrollTest", 88);
		const refundAugustNoVisitId = fixtureUuid("doctorPayrollTest", 89);

		await purgeFixtureOrganizations([orgId]);

		try {
			await withFixtureTenant(orgId, async (tx) => {
				await tx.insert(organizations).values({ id: orgId, name: "Клиника LeftJoin Тест" });
				await tx.insert(users).values({
					id: doctorId,
					organizationId: orgId,
					email: `doc-lj-${Date.now()}@dente.ru`,
					passwordHash: "hash",
					fullName: "Врач Авансов и Возвратов",
					role: "doctor",
					specialties: ["therapy"],
					isActive: true,
				});
				await tx.insert(patients).values({
					id: patientId,
					organizationId: orgId,
					fullName: "Пациент Аванса Без Визита",
				});
				await tx.insert(treatmentPlans).values({
					id: planId,
					organizationId: orgId,
					patientId,
					doctorId,
					name: "План терапии",
					title: "План терапии",
					status: "Approved",
				});
				await tx.insert(appointments).values({
					id: apptJuneId,
					organizationId: orgId,
					patientId,
					doctorUserId: doctorId,
					treatmentPlanId: planId,
					startsAt: new Date("2026-06-15T10:00:00Z"),
					endsAt: new Date("2026-06-15T11:00:00Z"),
					status: "completed",
				});
				await tx.insert(visits).values({
					id: visitJuneId,
					organizationId: orgId,
					appointmentId: apptJuneId,
					patientId,
					status: "signed",
				});
				await tx.insert(treatmentItems).values({
					id: treatJuneId,
					organizationId: orgId,
					patientId,
					visitId: visitJuneId,
					title: "Восстановление культи",
					priceKopecks: 1500000n,
					unitPriceKopecks: 1500000n,
					quantity: "1",
				});
				await tx.insert(patientInvoices).values({
					id: invoiceId,
					organizationId: orgId,
					patientId,
					visitId: visitJuneId,
					treatmentPlanId: planId,
					totalPriceKopecks: 1500000n,
					status: "paid",
				});
				// Аванс в июле: visitId = null, связан через documentId -> patientInvoices!
				await tx.insert(payments).values({
					id: advanceJulyNoVisitId,
					organizationId: orgId,
					patientId,
					visitId: null,
					documentId: invoiceId,
					amountKopecks: 1500000n,
					status: "paid",
					paidAt: new Date("2026-07-05T12:00:00Z"),
					fiscalReceiptNumber: "ЧЕК-АВАНС-НОЛЬ-ВИЗИТ",
				});
				// Закрытая ведомость за июль с отрицательным сальдо (-200 000 коп).
				// S13-1: остаток долга теперь персистируется в negative_carry_over_kop —
				// следующий период читает перенос долга из неё, а не из модуля netPayoutKopecks.
				await tx.insert(doctorPayrollStatements).values({
					organizationId: orgId,
					doctorId,
					period: "2026-07",
					grossRevenueKopecks: 0n,
					materialsCostKopecks: 0n,
					labCostKopecks: 200000n,
					netBaseRevenueKopecks: 0n,
					netPayoutKopecks: -200000n,
					negativeCarryOverKopecks: 200000n,
					isFinalized: true,
				});
				// Возврат в августе (когда новых записей у врача вообще нет: appts.length === 0!), visitId = null!
				await tx.insert(payments).values({
					id: refundAugustNoVisitId,
					organizationId: orgId,
					patientId,
					visitId: null,
					documentId: invoiceId,
					amountKopecks: 500000n,
					status: "refunded",
					paidAt: new Date("2026-08-10T10:00:00Z"),
					updatedAt: new Date("2026-08-10T10:00:00Z"),
					fiscalReceiptNumber: "ЧЕК-ВОЗВРАТ-НОЛЬ-ВИЗИТ",
					note: "Возврат аванса без visit_id",
				});
			});

			// 1. Июль: при INNER JOIN visits аванс с visitId=null терялся бы и июньский приём не попал бы в расчёт!
			const julyDataset = await fetchDoctorPayrollDataset({
				orgId,
				resolvedDocId: doctorId,
				fromStr: "2026-07-01",
				toStr: "2026-07-31",
				fromDate: new Date("2026-07-01T00:00:00Z"),
				toDate: new Date("2026-07-31T23:59:59Z"),
			});
			assert.equal(julyDataset.orders.length, 1, "LEFT JOIN must pull June appointment via invoice advance in July");

			// 2. Август: при appts.length === 0 обязан сохраниться возврат (без visit_id) И отрицательный перенос долга!
			const augDataset = await fetchDoctorPayrollDataset({
				orgId,
				resolvedDocId: doctorId,
				fromStr: "2026-08-01",
				toStr: "2026-08-31",
				fromDate: new Date("2026-08-01T00:00:00Z"),
				toDate: new Date("2026-08-31T23:59:59Z"),
			});
			assert.equal(augDataset.orders.length, 0);
			assert.equal(augDataset.refundDeductions.length, 1, "Refund without visit_id must survive even when appts.length === 0");
			assert.equal(augDataset.refundDeductions[0]?.refundedGrossKop, 500000);
			assert.equal(augDataset.priorDebtCarryOverKop, 200000, "Negative debt carry-over must survive when appts.length === 0");
		} finally {
			await purgeFixtureOrganizations([orgId]);
		}
	});

	it("9. Formats payroll dates and period boundaries using clinicTimezone instead of UTC midnight shift", () => {
		// 2026-11-26T22:30:00Z — это уже 2026-11-27 08:30 во Владивостоке (UTC+10)!
		const moment = new Date("2026-11-26T22:30:00Z");
		assert.equal(formatDateIsoInTimeZone(moment, "Asia/Vladivostok"), "2026-11-27");
		assert.equal(formatDateIsoInTimeZone(moment, "UTC"), "2026-11-26");

		const bounds = resolvePeriodDateBoundsInTimeZone("2026-11-27", "2026-11-27", "Asia/Vladivostok");
		assert.ok(moment.getTime() >= bounds.fromDate.getTime(), "08:30 local Vladivostok must fall inside 2026-11-27 bounds");
		assert.ok(moment.getTime() <= bounds.toDate.getTime(), "08:30 local Vladivostok must fall inside 2026-11-27 bounds");
	});

	it("10. Persists laborCode137DeferredKop / negativeCarryOverKop on statement close and reads the carry-over from it next period (S13-1)", async () => {
		const orgId = fixtureUuid("doctorPayrollTest", 90);
		const doctorId = fixtureUuid("doctorPayrollTest", 91);
		const patientId = fixtureUuid("doctorPayrollTest", 92);

		await purgeFixtureOrganizations([orgId]);

		try {
			await withFixtureTenant(orgId, async (tx) => {
				await tx.insert(organizations).values({ id: orgId, name: "Клиника Переноса Долга" });
				await tx.insert(users).values({
					id: doctorId,
					organizationId: orgId,
					email: `doc-carry-${Date.now()}@dente.ru`,
					passwordHash: "hash",
					fullName: "Врач С Отложенным Долгом",
					role: "doctor",
					specialties: ["therapy"],
					isActive: true,
				});
				await tx.insert(patients).values({
					id: patientId,
					organizationId: orgId,
					fullName: "Пациент Периода А",
				});
			});

			// Период A: закрытие с cap 137 — удержано 26_100, отложено 173_900.
			// signedNetBalance = -69_500 уходит в net_payout_kopecks, но настоящий
			// остаток долга — именно negative_carry_over_kop = 173_900.
			await closeSettlementPeriodInDb({
				organizationId: orgId,
				doctorId,
				periodKey: "2026-11",
				fromDate: new Date("2026-11-01T00:00:00Z"),
				toDate: new Date("2026-11-30T23:59:59Z"),
				payoutModel: "percentage",
				grossRevenueKopecks: 500000,
				labCostKopecks: 0,
				materialsCostKopecks: 0,
				netBaseRevenueKopecks: 500000,
				categoryPercent: 30,
				totalAccruedKopecks: 150000,
				penaltiesTotalKopecks: 26100,
				ndfl13Kopecks: 19500,
				netPayoutKopecks: -69500,
				laborCode137DeferredKopecks: 173900,
				negativeCarryOverKopecks: 173900,
				markPaid: false,
			});

			const closed = await withFixtureTenant(orgId, async (tx) => {
				return tx
					.select()
					.from(doctorPayrollStatements)
					.where(eq(doctorPayrollStatements.organizationId, orgId));
			});
			assert.equal(closed.length, 1);
			assert.equal(closed[0]?.laborCode137DeferredKopecks, 173900n, "137-deferred must be persisted at statement close");
			assert.equal(closed[0]?.negativeCarryOverKopecks, 173900n, "negative carry-over must be persisted at statement close");

			// Период B: перенос долга читается из персистированного negative_carry_over_kop,
			// а не из модуля отрицательного net_payout_kopecks (-69_500).
			const nextDataset = await fetchDoctorPayrollDataset({
				orgId,
				resolvedDocId: doctorId,
				fromStr: "2026-12-01",
				toStr: "2026-12-31",
				fromDate: new Date("2026-12-01T00:00:00Z"),
				toDate: new Date("2026-12-31T23:59:59Z"),
			});
			assert.equal(nextDataset.priorDebtCarryOverKop, 173900, "next period must carry the persisted negativeCarryOverKop, not |netPayoutKopecks|");
		} finally {
			await purgeFixtureOrganizations([orgId]);
		}
	});

	it("11. Includes orphan visits (appointment_id IS NULL) anchored via treatment plan / payment document / abonement usage (S13-2)", async () => {
		const orgId = fixtureUuid("doctorPayrollTest", 93);
		const doctorId = fixtureUuid("doctorPayrollTest", 94);
		const patientId = fixtureUuid("doctorPayrollTest", 95);
		const planId = fixtureUuid("doctorPayrollTest", 96);
		const clinicId = fixtureUuid("doctorPayrollTest", 97);
		const orphanVisitId = fixtureUuid("doctorPayrollTest", 98);
		const orphanTreatId = fixtureUuid("doctorPayrollTest", 99);
		const invoiceId = fixtureUuid("doctorPayrollTest", 100);

		await purgeFixtureOrganizations([orgId]);

		try {
			await withFixtureTenant(orgId, async (tx) => {
				await tx.insert(organizations).values({ id: orgId, name: "Клиника Сиротских Визитов" });
				await tx.insert(users).values({
					id: doctorId,
					organizationId: orgId,
					email: `doc-orphan-${Date.now()}@dente.ru`,
					passwordHash: "hash",
					fullName: "Врач Без Назначения",
					role: "doctor",
					specialties: ["therapy"],
					isActive: true,
				});
				await tx.insert(patients).values({
					id: patientId,
					organizationId: orgId,
					fullName: "Пациент Сироты",
				});
				await tx.insert(clinics).values({ id: clinicId, organizationId: orgId, name: "Филиал 1" });
				await tx.insert(treatmentPlans).values({
					id: planId,
					organizationId: orgId,
					patientId,
					doctorId,
					name: "План сироты",
					title: "План сироты",
					status: "Approved",
				});
				// Визит БЕЗ appointment_id (ссылка на приём потеряна — onDelete: set null)
				await tx.insert(visits).values({
					id: orphanVisitId,
					organizationId: orgId,
					appointmentId: null,
					patientId,
					status: "signed",
					createdAt: new Date("2026-11-10T09:00:00Z"),
				});
				await tx.insert(treatmentItems).values({
					id: orphanTreatId,
					organizationId: orgId,
					patientId,
					visitId: orphanVisitId,
					treatmentPlanId: planId,
					title: "Пломба по сиротскому визиту",
					priceKopecks: 800000n,
					unitPriceKopecks: 800000n,
					quantity: "1",
				});
				await tx.insert(patientInvoices).values({
					id: invoiceId,
					organizationId: orgId,
					patientId,
					visitId: orphanVisitId,
					treatmentPlanId: planId,
					totalPriceKopecks: 800000n,
					status: "paid",
				});
				// Оплата через documentId -> patient_invoices.visit_id, приёма нет
				await tx.insert(payments).values({
					id: fixtureUuid("doctorPayrollTest", 101),
					organizationId: orgId,
					patientId,
					visitId: null,
					documentId: invoiceId,
					amountKopecks: 800000n,
					status: "paid",
					paidAt: new Date("2026-11-10T10:00:00Z"),
					fiscalReceiptNumber: "ЧЕК-СИРОТА",
				});
			});

			const dataset = await fetchDoctorPayrollDataset({
				orgId,
				resolvedDocId: doctorId,
				fromStr: "2026-11-01",
				toStr: "2026-11-30",
				fromDate: new Date("2026-11-01T00:00:00Z"),
				toDate: new Date("2026-11-30T23:59:59Z"),
			});

			const orphanService = dataset.completedServices.find((cs) => cs.id === orphanTreatId);
			assert.ok(orphanService, "orphan visit's treatment item must appear in completedServices");
			assert.equal(orphanService.grossRevenueKop, 800000);
			assert.equal(orphanService.isPaid, true, "orphan visit's payment via documentId must be attributed to the visit");
		} finally {
			await purgeFixtureOrganizations([orgId]);
		}
	});

	it("12. Dedupes abonement redemption against treatment items of the same visit — visit revenue counted once (S13-3)", async () => {
		const orgId = fixtureUuid("doctorPayrollTest", 102);
		const doctorId = fixtureUuid("doctorPayrollTest", 103);
		const patientId = fixtureUuid("doctorPayrollTest", 104);
		const planId = fixtureUuid("doctorPayrollTest", 105);
		const clinicId = fixtureUuid("doctorPayrollTest", 106);
		const apptId = fixtureUuid("doctorPayrollTest", 107);
		const visitId = fixtureUuid("doctorPayrollTest", 108);
		const treatId = fixtureUuid("doctorPayrollTest", 109);
		const abonementId = fixtureUuid("doctorPayrollTest", 110);

		await purgeFixtureOrganizations([orgId]);

		try {
			await withFixtureTenant(orgId, async (tx) => {
				await tx.insert(organizations).values({ id: orgId, name: "Клиника Абонементного Дедупа" });
				await tx.insert(users).values({
					id: doctorId,
					organizationId: orgId,
					email: `doc-abonement-${Date.now()}@dente.ru`,
					passwordHash: "hash",
					fullName: "Врач По Абонементам",
					role: "doctor",
					specialties: ["therapy"],
					isActive: true,
				});
				await tx.insert(patients).values({
					id: patientId,
					organizationId: orgId,
					fullName: "Пациент По Пакету",
				});
				await tx.insert(clinics).values({ id: clinicId, organizationId: orgId, name: "Филиал 1" });
				await tx.insert(treatmentPlans).values({
					id: planId,
					organizationId: orgId,
					patientId,
					doctorId,
					name: "План пакета",
					title: "План пакета",
					status: "Approved",
				});
				await tx.insert(appointments).values({
					id: apptId,
					organizationId: orgId,
					patientId,
					doctorUserId: doctorId,
					treatmentPlanId: planId,
					startsAt: new Date("2026-11-15T10:00:00Z"),
					endsAt: new Date("2026-11-15T11:00:00Z"),
					status: "completed",
				});
				await tx.insert(visits).values({
					id: visitId,
					organizationId: orgId,
					appointmentId: apptId,
					patientId,
					status: "signed",
				});
				await tx.insert(treatmentItems).values({
					id: treatId,
					organizationId: orgId,
					patientId,
					visitId,
					treatmentPlanId: planId,
					title: "Гигиена по пакету",
					priceKopecks: 1500000n,
					unitPriceKopecks: 1500000n,
					quantity: "1",
				});
				await tx.insert(patientAbonements).values({
					id: abonementId,
					organizationId: orgId,
					sellingClinicId: clinicId,
					sellingLegalInn: "0000000000",
					patientId,
					title: "Абонемент гигиены",
					totalUnits: 4,
					remainingUnits: 3,
					purchasePriceKopecks: 6000000n,
					unitAllocatedKopecks: 1500000n,
					lastUnitAllocatedKopecks: 1500000n,
					listPricePerUnitKopecks: 1500000n,
				});
				// Списание пакета за ТОТ ЖЕ визит — выручка визита уже в treatment_item
				await tx.insert(patientAbonementUsages).values({
					id: fixtureUuid("doctorPayrollTest", 111),
					organizationId: orgId,
					abonementId,
					patientId,
					redeemingClinicId: clinicId,
					sellingLegalInn: "0000000000",
					redeemingLegalInn: "0000000000",
					visitId,
					appointmentId: apptId,
					doctorUserId: doctorId,
					allocatedRevenueKopecks: 1500000n,
					listPriceSnapshotKopecks: 1500000n,
					redeemedAt: new Date("2026-11-15T10:30:00Z"),
				});
			});

			const dataset = await fetchDoctorPayrollDataset({
				orgId,
				resolvedDocId: doctorId,
				fromStr: "2026-11-01",
				toStr: "2026-11-30",
				fromDate: new Date("2026-11-01T00:00:00Z"),
				toDate: new Date("2026-11-30T23:59:59Z"),
			});

			const visitServices = dataset.completedServices.filter(
				(cs) => cs.id === treatId || cs.id.startsWith("abonement_usage:"),
			);
			assert.equal(visitServices.length, 1, "visit revenue must be counted exactly once — no abonement row on top of the treatment item");
			const totalVisitGrossKop = visitServices.reduce((sum, cs) => sum + cs.grossRevenueKop, 0);
			assert.equal(totalVisitGrossKop, 1500000);
		} finally {
			await purgeFixtureOrganizations([orgId]);
		}
	});

	it("Масштабирует единичную salaryPriceKopecks на quantity (1/2/3/4 канала) без занижения ЗП врача и без ложного списания ЗТЛ при 0/null", async () => {
		const { buildPayrollServicesAndAllocateLabOrders } = await import("../../routes/payrollModules/payrollLabAllocation.js");
		const docId = fixtureUuid("doctorPayrollTest", 201);
		const patId = fixtureUuid("doctorPayrollTest", 202);
		const apptId = fixtureUuid("doctorPayrollTest", 203);
		const visitId = fixtureUuid("doctorPayrollTest", 204);
		const unitPriceKop = 350_000n; // 3 500 ₽ за 1 канал
		const unitSalaryKop = 280_000n; // 2 800 ₽ база ЗП за 1 канал

		for (const canals of [1, 2, 3, 4] as const) {
			const grossKop = Number(unitPriceKop) * canals;
			const built = buildPayrollServicesAndAllocateLabOrders({
				treats: [
					{
						id: `treat-endo-${canals}c`,
						visitId,
						toothCode: canals === 1 ? "11" : canals === 2 ? "14" : canals === 3 ? "36" : "16",
						priceKopecks: BigInt(grossKop),
						unitPriceKopecks: unitPriceKop,
						discountKopecks: 0n,
						quantity: String(canals),
						title: `Обработка корневого канала (${canals} кан.)`,
						category: "therapy",
						specialty: "therapist",
						code: "A16.07.030.001",
						order804nCode: "A16.07.030.001",
						salaryPriceKopecks: unitSalaryKop,
					},
				],
				appts: [
					{
						id: apptId,
						patientId: patId,
						status: "completed",
						startsAt: new Date("2026-11-15T10:00:00Z"),
						patientName: "Пациент Каналов",
						cardNumber: "К-1",
					},
				],
				visitToAppt: new Map([[visitId, apptId]]),
				totalGrossByVisit: new Map([[visitId, grossKop]]),
				paidKopByVisit: new Map([[visitId, grossKop]]),
				remainingPaidKopByVisit: new Map([[visitId, grossKop]]),
				fiscalReceiptByVisit: new Map([[visitId, `ЧЕК-${canals}C`]]),
				trackedLabOrders: [
					{
						id: `lab-zero-${canals}`,
						patientId: patId,
						toothFdi: null,
						appointmentId: apptId,
						treatmentPlanId: null,
						remainingCostKop: 0,
					},
				],
				matCostByTreatmentId: new Map(),
				resolvedDocId: docId,
				fromStr: "2026-11-01",
				toStr: "2026-11-30",
				clinicTimeZone: "Europe/Moscow",
			});

			const svc = built.completedServices[0];
			const ord = built.orders[0];
			assert.ok(svc && ord);
			assert.equal(svc.grossRevenueKop, grossKop);
			assert.equal(
				svc.salaryPriceKop,
				Number(unitSalaryKop) * canals,
				`salaryPriceKop обязан масштабироваться ×${canals} для ${canals}-канального зуба`,
			);
			assert.equal(ord.salaryPriceKopecks, Number(unitSalaryKop) * canals);
			assert.equal(svc.labCostKop, 0, "ЗТЛ с remainingCostKop=0 не должен списываться с терапии");

			const payroll = calculateDoctorPeriodPayroll({
				doctorId: docId,
				doctorName: "Врач Эндодонт",
				specialtyId: "therapist",
				periodStartIso: "2026-11-01",
				periodEndIso: "2026-11-30",
				services: built.completedServices,
				customBasePercentage: 30,
				taxRegime: "self_employed",
				identSalaryModel: "net_proportional_discount",
				cashAdvancePolicy: "proportional",
			});
			assert.equal(payroll.earnedBaseCommissionKop, Math.round(Number(unitSalaryKop) * canals * 0.3));
			assert.equal(payroll.negativeCarryOverKop, 0);
		}
	});
});
