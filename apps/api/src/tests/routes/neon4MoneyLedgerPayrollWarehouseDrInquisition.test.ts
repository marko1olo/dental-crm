/**
 * neon4MoneyLedgerPayrollWarehouseDrInquisition.test.ts
 *
 * Real PG18 concurrent & regression test suite for Neon-4 Inquisition:
 * 1. Refunds: concurrent double refund (different/same Idempotency-Key), parentPaymentId over-refund guard,
 *    personal advance refund isolation from family_wallet, partial refund item rollback, invoiceId split lookup.
 * 2. IDENT Payroll: Russia timezone (Europe/Moscow UTC+3) adjacent-month priorDebtCarryOverKop carry-over,
 *    invoiceId attribution, and single-TX settlement close/reopen without nested pool connections.
 * 3. Warehouse / BOM / Soft Negative Stock: concurrent 2-doctor opposite-order deduction into negative stock
 *    on same-timestamp FEFO batches without deadlock (40P01) or lost updates.
 * 4. Migrate catch-up (S1-03): fail-fast guard when drizzle/_archive is missing/incomplete (< 0314).
 * 5. Disaster Recovery (DENTETB2): AuthTag tampering rejected strictly BEFORE COMMIT/DELETE + clean restore
 *    preserving user password_hash.
 */

import assert from "node:assert/strict";
import fsp from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import { and, eq } from "drizzle-orm";
import pg from "pg";
import { calculateDoctorPeriodPayroll, generateUuidV7 } from "@dental/shared";
import { requireDatabaseUrl } from "../../db/client.js";
import {
	assertArchiveCatchUpComplete,
	CANONICAL_BASELINE_FILE,
	runMigrations,
	SQUASHED_THRESHOLD,
} from "../../db/migrate.js";
import { withTenantReadCtx, withTenantWriteCtx } from "../../db/rls.js";
import {
	advanceDepositTaggings,
	cashBoxes,
	clinics,
	doctorPayrollStatements,
	familyGroups,
	inventoryItems,
	organizations,
	patientInvoices,
	patients,
	payments,
	stockBatches,
	treatmentItems,
	treatmentPlans,
	users,
	visits,
} from "../../db/schema.js";
import { executeCashRefundTransaction } from "../../routes/cashbox/refundModules/refundExecutionEngine.js";
import { getFamilyHistoryRecords } from "../../routes/family/familyBalanceService.js";
import { fetchDoctorPayrollDataset } from "../../routes/payrollModules/payrollDatasetQuery.js";
import {
	parseClosedPeriodRange,
	resolvePeriodDateBoundsInTimeZone,
} from "../../routes/payrollModules/payrollTypesAndQueries.js";
import {
	closeSettlementPeriodInDb,
	reopenSettlementPeriodInDb,
	resolveDoctorUserUuid,
} from "../../routes/payrollSettlementDbQueries.js";
import { resolveEncryptionKey } from "../../services/backup/backupCryptoUtils.js";
import {
	DenteBackupIntegrityError,
	restoreTenantSnapshotStreaming,
} from "../../services/backup/streamingSnapshotRestorer.js";
import { createTenantEncryptedBackup } from "../../services/backup/tenantSnapshotSerializer.js";
import { executeUnifiedStockDeduction } from "../../services/treatmentConsumables/unifiedStockDeductionEngine.js";
import {
	fixtureUuid,
	purgeFixtureOrganizations,
	withFixtureTenant,
} from "../support/fixtureOrganizations.js";

function buildDbUrlWithName(baseUrlStr: string, dbName: string): string {
	const url = new URL(baseUrlStr);
	url.pathname = `/${dbName}`;
	return url.toString();
}

function resolveTestBackupKey(): { key: Buffer; restore: () => void } {
	const existing = resolveEncryptionKey();
	if ("key" in existing) {
		return { key: existing.key, restore: () => {} };
	}
	const prev = process.env.CLINIC_ENCRYPTION_KEY;
	process.env.CLINIC_ENCRYPTION_KEY = "neon4-dr-inquisition-test-key-32b";
	const afterSet = resolveEncryptionKey();
	if (!("key" in afterSet)) {
		throw new Error(afterSet.error);
	}
	return {
		key: afterSet.key,
		restore: () => {
			if (prev === undefined) delete process.env.CLINIC_ENCRYPTION_KEY;
			else process.env.CLINIC_ENCRYPTION_KEY = prev;
		},
	};
}

describe("Neon-4 Inquisition: Money Ledger, Payroll, Warehouse, Migrate & DENTETB2 (PG18)", () => {
	it("Axis 1A: concurrent double refund (different & identical Idempotency-Key) prevents over-refund and double cash deduction", async () => {
		const orgId = fixtureUuid("n4RefRace", 1);
		const patientId = fixtureUuid("n4RefRace", 2);
		const visitId = fixtureUuid("n4RefRace", 3);
		const invoiceId = fixtureUuid("n4RefRace", 4);
		const paymentId = fixtureUuid("n4RefRace", 5);
		const mainBoxId = fixtureUuid("n4RefRace", 6);

		await purgeFixtureOrganizations([orgId]);
		try {
			await withFixtureTenant(orgId, async (tx) => {
				await tx.insert(organizations).values({ id: orgId, name: "Neon4 Refund Race Clinic" });
				await tx.insert(cashBoxes).values({
					id: mainBoxId,
					organizationId: orgId,
					name: "Главная касса",
					type: "main",
					isMain: true,
					isCashless: false,
					balanceKopecks: 1_000_000n,
					displayOrder: 1,
				});
				await tx.insert(patients).values({
					id: patientId,
					organizationId: orgId,
					fullName: "Конкурентный Пациент",
				});
				await tx.insert(visits).values({
					id: visitId,
					organizationId: orgId,
					patientId,
					status: "signed",
				});
				await tx.insert(patientInvoices).values({
					id: invoiceId,
					organizationId: orgId,
					patientId,
					visitId,
					totalPriceKopecks: 500_000n,
					status: "paid",
				});
				await tx.insert(payments).values({
					id: paymentId,
					organizationId: orgId,
					patientId,
					visitId,
					documentId: invoiceId,
					invoiceId,
					amountKopecks: 500_000n,
					method: "cash",
					status: "paid",
					paidAt: new Date(),
				});
			});

			// 1. Concurrent storm with DIFFERENT Idempotency-Keys on the same 5 000 RUB payment
			const keyA = generateUuidV7();
			const keyB = generateUuidV7();
			const [resA, resB] = await Promise.all([
				executeCashRefundTransaction(orgId, {
					cashBoxId: mainBoxId,
					refundKop: 500_000,
					amountRub: 5000,
					method: "cash",
					paymentId,
					invoiceId,
					patientId,
					effectiveMutationId: keyA,
				}),
				executeCashRefundTransaction(orgId, {
					cashBoxId: mainBoxId,
					refundKop: 500_000,
					amountRub: 5000,
					method: "cash",
					paymentId,
					invoiceId,
					patientId,
					effectiveMutationId: keyB,
				}),
			]);

			const kinds = [resA.kind, resB.kind].sort();
			assert.deepEqual(
				kinds,
				["ok", "over_refund_forbidden"],
				`Expected exactly one ok and one over_refund_forbidden, got ${JSON.stringify(kinds)}`,
			);

			// 2. Replay with SAME Idempotency-Key as the winning refund must return replay without touching balance
			const winningKey = resA.kind === "ok" ? keyA : keyB;
			const replayRes = await executeCashRefundTransaction(orgId, {
				cashBoxId: mainBoxId,
				refundKop: 500_000,
				amountRub: 5000,
				method: "cash",
				paymentId,
				invoiceId,
				patientId,
				effectiveMutationId: winningKey,
			});
			assert.equal(replayRes.kind, "replay");

			await withTenantReadCtx(orgId, async (tx) => {
				const [box] = await tx
					.select({ balanceKopecks: cashBoxes.balanceKopecks })
					.from(cashBoxes)
					.where(and(eq(cashBoxes.id, mainBoxId), eq(cashBoxes.organizationId, orgId)));
				assert.equal(box?.balanceKopecks, 500_000n, "Cash drawer must be debited exactly once");

				const [inv] = await tx
					.select({ status: patientInvoices.status })
					.from(patientInvoices)
					.where(and(eq(patientInvoices.id, invoiceId), eq(patientInvoices.organizationId, orgId)));
				assert.equal(inv?.status, "refunded", "Invoice status must be refunded, never draft");
			});

			// 3. Non-cash (SBP) 100% refund rejects cash drawer "main" (invalid_cashbox_for_method) and succeeds via bank cashbox without touching "main", setting invoice to "refunded" and reverting treatment_items
			const sbpBoxId = fixtureUuid("n4RefRace", 19);
			const sbpInvoiceId = fixtureUuid("n4RefRace", 20);
			const sbpVisitId = fixtureUuid("n4RefRace", 21);
			const sbpPaymentId = fixtureUuid("n4RefRace", 22);
			const sbpItemId = fixtureUuid("n4RefRace", 23);
			await withFixtureTenant(orgId, async (tx) => {
				await tx.insert(cashBoxes).values({
					id: sbpBoxId,
					organizationId: orgId,
					name: "Расчётный счёт / СБП",
					type: "bank",
					isMain: false,
					isCashless: true,
					balanceKopecks: 1_000_000n,
					displayOrder: 2,
				});
				await tx.insert(visits).values({
					id: sbpVisitId,
					organizationId: orgId,
					patientId,
					status: "signed",
				});
				await tx.insert(patientInvoices).values({
					id: sbpInvoiceId,
					organizationId: orgId,
					patientId,
					visitId: sbpVisitId,
					invoiceNumber: "INV-N4-SBP",
					totalPriceKopecks: 400_000n,
					status: "paid",
				});
				await tx.insert(payments).values({
					id: sbpPaymentId,
					organizationId: orgId,
					patientId,
					visitId: sbpVisitId,
					invoiceId: sbpInvoiceId,
					method: "bank_transfer",
					amountKopecks: 400_000n,
					status: "paid",
				});
				await tx.insert(treatmentItems).values({
					id: sbpItemId,
					organizationId: orgId,
					patientId,
					visitId: sbpVisitId,
					title: "Профгигиена СБП",
					priceKopecks: 400_000n,
					status: "completed",
				});
			});

			const sbpWrongBoxRes = await executeCashRefundTransaction(orgId, {
				cashBoxId: mainBoxId,
				refundKop: 400_000,
				amountRub: 4000,
				method: "sbp",
				paymentId: sbpPaymentId,
				invoiceId: sbpInvoiceId,
				patientId,
				effectiveMutationId: generateUuidV7(),
			});
			assert.equal(sbpWrongBoxRes.kind, "invalid_cashbox_for_method", "SBP refund targeting main cash drawer MUST be rejected");

			const sbpRefundRes = await executeCashRefundTransaction(orgId, {
				cashBoxId: sbpBoxId,
				refundKop: 400_000,
				amountRub: 4000,
				method: "sbp",
				paymentId: sbpPaymentId,
				invoiceId: sbpInvoiceId,
				patientId,
				effectiveMutationId: generateUuidV7(),
			});
			assert.equal(sbpRefundRes.kind, "ok");

			await withTenantReadCtx(orgId, async (tx) => {
				const [boxAfterSbp] = await tx
					.select({ balanceKopecks: cashBoxes.balanceKopecks })
					.from(cashBoxes)
					.where(and(eq(cashBoxes.id, mainBoxId), eq(cashBoxes.organizationId, orgId)));
				assert.equal(boxAfterSbp?.balanceKopecks, 500_000n, "SBP refund MUST NOT touch cash drawer main");

				const [bankBoxAfterSbp] = await tx
					.select({ balanceKopecks: cashBoxes.balanceKopecks })
					.from(cashBoxes)
					.where(and(eq(cashBoxes.id, sbpBoxId), eq(cashBoxes.organizationId, orgId)));
				assert.equal(bankBoxAfterSbp?.balanceKopecks, 600_000n, "SBP refund must debit bank cashless box");

				const [invSbp] = await tx
					.select({ status: patientInvoices.status })
					.from(patientInvoices)
					.where(and(eq(patientInvoices.id, sbpInvoiceId), eq(patientInvoices.organizationId, orgId)));
				assert.equal(invSbp?.status, "refunded", "100% SBP refund must set invoice status to refunded");

				const [tiSbp] = await tx
					.select({ status: treatmentItems.status })
					.from(treatmentItems)
					.where(and(eq(treatmentItems.id, sbpItemId), eq(treatmentItems.organizationId, orgId)));
				assert.equal(tiSbp?.status, "approved", "100% SBP refund must revert treatment item to approved");
			});
		} finally {
			await purgeFixtureOrganizations([orgId]);
		}
	});

	it("Axis 1B: personal advance refund stays isolated from family_wallet, parentPaymentId blocks over-refund without [ref:] note, and partial visit refund rolls back only refundedItemIds", async () => {
		const orgId = fixtureUuid("n4RefPart", 1);
		const patientId = fixtureUuid("n4RefPart", 2);
		const familyId = fixtureUuid("n4RefPart", 3);
		const visitId = fixtureUuid("n4RefPart", 4);
		const paymentId = fixtureUuid("n4RefPart", 5);
		const item1Id = fixtureUuid("n4RefPart", 6);
		const item2Id = fixtureUuid("n4RefPart", 7);
		const mainBoxId = fixtureUuid("n4RefPart", 8);

		await purgeFixtureOrganizations([orgId]);
		try {
			await withFixtureTenant(orgId, async (tx) => {
				await tx.insert(organizations).values({ id: orgId, name: "Neon4 Partial Refund Clinic" });
				await tx.insert(cashBoxes).values({
					id: mainBoxId,
					organizationId: orgId,
					name: "Главная касса",
					type: "main",
					isMain: true,
					isCashless: false,
					balanceKopecks: 1_000_000n,
					displayOrder: 1,
				});
				await tx.insert(familyGroups).values({
					id: familyId,
					organizationId: orgId,
					name: "Семья Тест",
					balance: "0.00",
					balanceKopecks: 0n,
				});
				await tx.insert(patients).values({
					id: patientId,
					organizationId: orgId,
					fullName: "Частично Возвратный",
					familyGroupId: familyId,
				});
				await tx.insert(visits).values({
					id: visitId,
					organizationId: orgId,
					patientId,
					status: "signed",
				});
				await tx.insert(treatmentItems).values([
					{
						id: item1Id,
						organizationId: orgId,
						patientId,
						visitId,
						title: "Пломба 16",
						quantity: "1",
						unitPriceKopecks: 300_000n,
						priceKopecks: 300_000n,
						discountKopecks: 0n,
						status: "completed",
					},
					{
						id: item2Id,
						organizationId: orgId,
						patientId,
						visitId,
						title: "Гигиена",
						quantity: "1",
						unitPriceKopecks: 200_000n,
						priceKopecks: 200_000n,
						discountKopecks: 0n,
						status: "completed",
					},
				]);
				await tx.insert(payments).values({
					id: paymentId,
					organizationId: orgId,
					patientId,
					visitId,
					amountKopecks: 500_000n,
					method: "cash",
					status: "paid",
					paidAt: new Date(),
				});
			});

			// Partial refund of 3 000 RUB (out of 5 000 RUB) onto personal advance_deposit, reverting only item1Id
			const res1 = await executeCashRefundTransaction(orgId, {
				cashBoxId: mainBoxId,
				refundKop: 300_000,
				amountRub: 3000,
				method: "advance_deposit",
				paymentId,
				patientId,
				refundedItemIds: [item1Id],
				effectiveMutationId: generateUuidV7(),
			});
			assert.equal(res1.kind, "ok");
			assert.ok(res1.refundPaymentId, "Refund payment row must be created");

			// Strip legacy [ref:...] marker from note to prove parentPaymentId alone enforces over-refund guard
			await withTenantWriteCtx(orgId, async (tx) => {
				const [refRow] = await tx
					.select({ method: payments.method, parentPaymentId: payments.parentPaymentId })
					.from(payments)
					.where(and(eq(payments.id, res1.refundPaymentId ?? ""), eq(payments.organizationId, orgId)));
				assert.equal(refRow?.method, "other", "Personal advance refund must NOT use family_wallet method");
				assert.equal(refRow?.parentPaymentId, paymentId);

				await tx
					.update(payments)
					.set({ note: "Edited note without ref tag" })
					.where(and(eq(payments.id, res1.refundPaymentId ?? ""), eq(payments.organizationId, orgId)));

				const [ti1] = await tx
					.select({ status: treatmentItems.status })
					.from(treatmentItems)
					.where(and(eq(treatmentItems.id, item1Id), eq(treatmentItems.organizationId, orgId)));
				const [ti2] = await tx
					.select({ status: treatmentItems.status })
					.from(treatmentItems)
					.where(and(eq(treatmentItems.id, item2Id), eq(treatmentItems.organizationId, orgId)));
				assert.equal(ti1?.status, "approved", "Selected refunded item must revert to approved");
				assert.equal(ti2?.status, "completed", "Unselected item must remain completed on partial refund");

				const taggings = await tx
					.select({ amount: advanceDepositTaggings.depositAmountKopecks })
					.from(advanceDepositTaggings)
					.where(and(eq(advanceDepositTaggings.patientId, patientId), eq(advanceDepositTaggings.organizationId, orgId)));
				assert.equal(taggings.length, 1);
				assert.equal(taggings[0]?.amount, 300_000n);
			});

			// Must NOT leak into family wallet history
			const familyHistory = await getFamilyHistoryRecords(familyId, orgId);
			assert.equal(familyHistory?.length ?? 0, 0, "Personal advance refund must not leak into family wallet history");

			// Attempt second refund of 3 000 RUB (only 2 000 RUB remaining!) — must fail via parentPaymentId
			const resOver = await executeCashRefundTransaction(orgId, {
				cashBoxId: mainBoxId,
				refundKop: 300_000,
				amountRub: 3000,
				method: "advance_deposit",
				paymentId,
				patientId,
				effectiveMutationId: generateUuidV7(),
			});
			assert.equal(resOver.kind, "over_refund_forbidden");
			assert.equal(resOver.availableRub, "2000.00");
		} finally {
			await purgeFixtureOrganizations([orgId]);
		}
	});

	it("Axis 2: IDENT payroll carries over priorDebtCarryOverKop across adjacent months in Europe/Moscow (UTC+3) and supports single-TX settlement close/reopen", async () => {
		const orgId = fixtureUuid("n4PayTz", 1);
		const clinicId = fixtureUuid("n4PayTz", 2);
		const doctorId = fixtureUuid("n4PayTz", 3);

		await purgeFixtureOrganizations([orgId]);
		try {
			await withFixtureTenant(orgId, async (tx) => {
				await tx.insert(organizations).values({ id: orgId, name: "Neon4 Moscow Payroll Clinic" });
				await tx.insert(clinics).values({
					id: clinicId,
					organizationId: orgId,
					name: "Филиал Москва",
					timezone: "Europe/Moscow",
				});
				await tx.insert(users).values({
					id: doctorId,
					organizationId: orgId,
					fullName: "Д-р Переносов И. И.",
					role: "doctor",
					isActive: true,
				});
				const walkInPatientId = fixtureUuid("n4PayTz", 4);
				await tx.insert(patients).values({
					id: walkInPatientId,
					organizationId: orgId,
					fullName: "Безвизитный Пациент",
					phone: "+79990002222",
				});
				// Orphan visit without appointment (tests LEFT JOIN visits / orphan-visit attribution + invoiceId join)
				const orphanVisitId = fixtureUuid("n4PayTz", 7);
				const walkInInvoiceId = fixtureUuid("n4PayTz", 6);
				const walkInPlanId = fixtureUuid("n4PayTz", 8);
				await tx.insert(visits).values({
					id: orphanVisitId,
					organizationId: orgId,
					patientId: walkInPatientId,
					appointmentId: null,
					status: "signed",
					signedAt: new Date("2026-04-10T10:00:00.000Z"),
				});
				await tx.insert(treatmentPlans).values({
					id: walkInPlanId,
					organizationId: orgId,
					patientId: walkInPatientId,
					doctorId,
					name: "План без приёма",
					title: "План без приёма",
					status: "Approved",
				});
				await tx.insert(treatmentItems).values({
					id: fixtureUuid("n4PayTz", 9),
					organizationId: orgId,
					patientId: walkInPatientId,
					treatmentPlanId: walkInPlanId,
					visitId: orphanVisitId,
					title: "Пломба без записи",
					priceKopecks: 1_000_000n,
					status: "completed",
				});
				await tx.insert(patientInvoices).values({
					id: walkInInvoiceId,
					organizationId: orgId,
					patientId: walkInPatientId,
					visitId: orphanVisitId,
					treatmentPlanId: walkInPlanId,
					invoiceNumber: "INV-N4-WALKIN",
					totalPriceKopecks: 1_000_000n,
					status: "paid",
				});
				await tx.insert(payments).values({
					id: fixtureUuid("n4PayTz", 5),
					organizationId: orgId,
					patientId: walkInPatientId,
					visitId: null,
					invoiceId: walkInInvoiceId,
					method: "card",
					amountKopecks: 1_000_000n,
					status: "paid",
					paidAt: new Date("2026-04-10T10:00:00.000Z"),
					createdAt: new Date("2026-04-10T10:00:00.000Z"),
				});
				await tx.insert(doctorPayrollStatements).values({
					organizationId: orgId,
					doctorId,
					period: "2026-03",
					grossRevenueKopecks: 100_000n,
					labCostKopecks: 0n,
					materialsCostKopecks: 0n,
					netBaseRevenueKopecks: 100_000n,
					categoryPercent: 30,
					calculatedPieceworkKopecks: 30_000n,
					fixedSalaryKopecks: 0n,
					serviceSalaryPriceKopecks: 0n,
					bonusesTotalKopecks: 0n,
					penaltiesTotalKopecks: 0n,
					totalAccruedKopecks: 30_000n,
					ndfl13Kopecks: 3_900n,
					netPayoutKopecks: -350_000n,
					laborCode137DeferredKopecks: 350_000n,
					negativeCarryOverKopecks: 350_000n,
					isFinalized: true,
				});
			});

			// Direct timezone boundary proof: March end in Europe/Moscow MUST be strictly before April start in Europe/Moscow
			const marchRange = parseClosedPeriodRange("2026-03", "Europe/Moscow");
			const aprilBounds = resolvePeriodDateBoundsInTimeZone("2026-04-01", "2026-04-30", "Europe/Moscow");
			assert.ok(marchRange, "marchRange must parse");
			assert.ok(
				marchRange.end.getTime() < aprilBounds.fromDate.getTime(),
				`March end (${marchRange.end.toISOString()}) must be < April start (${aprilBounds.fromDate.toISOString()}) in Europe/Moscow`,
			);

			// Real PG18 fetchDoctorPayrollDataset for April 2026 must carry over 350 000 kopecks from March 2026
			const aprilDataset = await fetchDoctorPayrollDataset({
				orgId,
				resolvedDocId: doctorId,
				fromStr: "2026-04-01",
				toStr: "2026-04-30",
				fromDate: aprilBounds.fromDate,
				toDate: aprilBounds.toDate,
			});
			assert.equal(
				aprilDataset.priorDebtCarryOverKop,
				350_000,
				"priorDebtCarryOverKop from 2026-03 must NOT be lost in 2026-04 for Europe/Moscow clinics",
			);
			assert.equal(
				aprilDataset.completedServices.length,
				1,
				"Orphan visit paid via invoiceId with payments.visitId=null must be preserved in completedServices",
			);

			// Verify all 3 IDENT discount models (with distinct salaryPriceKop < listPriceKop), 3 cash advance policies, chairRentalKop, and Labor Code Art. 137 20% cap
			const baseService = {
				id: "svc-1",
				dateIso: "2026-04-10",
				patientName: "Тест Пациент",
				medicalCardNumber: "MC-1",
				serviceNameRu: "Лечение кариеса",
				category: "therapy" as const,
				grossRevenueKop: 800_000, // paid 8 000 RUB after 2 000 RUB discount on 10 000 RUB list
				listPriceKop: 1_000_000,
				salaryPriceKop: 600_000, // IDENT salary price 6 000 RUB (< 10 000 list) so proportional vs doctor-bears-discount diverge cleanly
				discountKop: 200_000,
				labCostKop: 0,
				materialCostKop: 0,
				performerId: doctorId,
				doctorId,
				isPaid: true,
				actuallyPaidGrossKop: 400_000, // 50% advance paid
			};
			const baseInput = {
				doctorId,
				doctorName: "Д-р Переносов И. И.",
				specialtyId: "therapist",
				periodStartIso: "2026-04-01",
				periodEndIso: "2026-04-30",
				customBasePercentage: 30,
				taxRegime: "employee" as const,
				services: [baseService],
			};
			const mGross = calculateDoctorPeriodPayroll({ ...baseInput, identSalaryModel: "gross_before_discount", cashAdvancePolicy: "proportional" });
			const mProp = calculateDoctorPeriodPayroll({ ...baseInput, identSalaryModel: "net_proportional_discount", cashAdvancePolicy: "proportional" });
			const mDoc = calculateDoctorPeriodPayroll({ ...baseInput, identSalaryModel: "net_doctor_bears_discount", cashAdvancePolicy: "proportional" });
			// gross_before_discount: 600_000 * 30% = 180_000
			// net_proportional_discount (50% paid): (600_000 * 0.8 * 0.5) * 30% = 240_000 * 30% = 72_000
			// net_doctor_bears_discount (50% paid): ((600_000 - 200_000) * 0.5) * 30% = 200_000 * 30% = 60_000
			assert.equal(mGross.earnedBaseCommissionKop, 180_000);
			assert.equal(mProp.earnedBaseCommissionKop, 72_000);
			assert.equal(mDoc.earnedBaseCommissionKop, 60_000);

			const advClinic = calculateDoctorPeriodPayroll({ ...baseInput, identSalaryModel: "net_proportional_discount", cashAdvancePolicy: "clinic_first" });
			const advProp = calculateDoctorPeriodPayroll({ ...baseInput, identSalaryModel: "net_proportional_discount", cashAdvancePolicy: "proportional" });
			const advDoc = calculateDoctorPeriodPayroll({ ...baseInput, identSalaryModel: "net_proportional_discount", cashAdvancePolicy: "doctor_first" });
			// clinic_first: clinicCost = 1_000_000 - 600_000 = 400_000; netPaid 400_000 - 400_000 = 0 -> 0
			// proportional: 240_000 * 30% = 72_000
			// doctor_first: min(400_000, 480_000) * 30% = 120_000
			assert.equal(advClinic.earnedBaseCommissionKop, 0);
			assert.equal(advProp.earnedBaseCommissionKop, 72_000);
			assert.equal(advDoc.earnedBaseCommissionKop, 120_000);

			const rentalRes = calculateDoctorPeriodPayroll({
				...baseInput,
				payoutModel: "chair_rental",
				chairRentalMode: "fixed",
				chairRentalKop: 150_000,
				services: [{ ...baseService, salaryPriceKop: undefined, actuallyPaidGrossKop: 800_000 }],
			});
			assert.equal(rentalRes.chairRentalKop, 150_000);
			assert.equal(rentalRes.totalNetBaseKop, 650_000);

			const art137Res = calculateDoctorPeriodPayroll({
				...baseInput,
				services: [{ ...baseService, salaryPriceKop: 900_000, actuallyPaidGrossKop: 800_000 }],
				priorDebtCarryOverKop: 350_000,
			});
			assert.equal(art137Res.laborCode137CapApplied, true, "Labor Code Art. 137 20% cap must engage on large priorDebtCarryOverKop");
			assert.ok((art137Res.negativeCarryOverKop ?? 0) > 0, "Remaining unpaid debt must carry over to next period");

			// Verify single-TX close + resolveDoctorUserUuid + reopen using explicit externalTx (zero nested pool connections)
			await withTenantWriteCtx(orgId, async (tx) => {
				const resolved = await resolveDoctorUserUuid(orgId, doctorId, undefined, undefined, tx);
				assert.equal(resolved, doctorId);

				const closed = await closeSettlementPeriodInDb(
					{
						organizationId: orgId,
						doctorId,
						periodKey: "2026-04",
						fromDate: aprilBounds.fromDate,
						toDate: aprilBounds.toDate,
						payoutModel: "percentage",
						grossRevenueKopecks: 0,
						categoryPercent: 30,
						netPayoutKopecks: 0,
						negativeCarryOverKopecks: 350_000,
						markPaid: false,
					},
					tx,
				);
				assert.ok(closed.statementId);

				const reopened = await reopenSettlementPeriodInDb(orgId, doctorId, "2026-04", tx);
				assert.equal(reopened?.id, closed.statementId);
				assert.equal(reopened?.isFinalized, false);
			});
		} finally {
			await purgeFixtureOrganizations([orgId]);
		}
	});

	it("Axis 3: concurrent 2-doctor BOM deduction into Soft Negative Stock on same-timestamp FEFO batches has zero deadlocks and exact final balance", async () => {
		const orgId = fixtureUuid("n4BomRace", 1);
		const itemAId = fixtureUuid("n4BomRace", 2);
		const itemBId = fixtureUuid("n4BomRace", 3);
		const sameCreatedAt = new Date("2026-01-15T10:00:00.000Z");

		await purgeFixtureOrganizations([orgId]);
		try {
			await withFixtureTenant(orgId, async (tx) => {
				await tx.insert(organizations).values({ id: orgId, name: "Neon4 BOM Concurrency Clinic" });
				await tx.insert(inventoryItems).values([
					{
						id: itemAId,
						organizationId: orgId,
						name: "Артикаин Конкурентный A",
						unit: "шт",
						stockQuantity: "3",
						currentQty: "3",
						unitCostKopecks: 15_000n,
						pricePerUnitKopecks: 15_000n,
					},
					{
						id: itemBId,
						organizationId: orgId,
						name: "Композит Конкурентный B",
						unit: "шт",
						stockQuantity: "2",
						currentQty: "2",
						unitCostKopecks: 45_000n,
						pricePerUnitKopecks: 45_000n,
					},
				]);
				await tx.insert(stockBatches).values([
					{
						organizationId: orgId,
						inventoryItemId: itemAId,
						batchNumber: "LOT-A-1",
						expirationDate: "2027-06-01",
						initialQty: "2",
						remainingQty: "2",
						purchasePricePerUnitKopecks: 15_000n,
						status: "active",
						createdAt: sameCreatedAt,
					},
					{
						organizationId: orgId,
						inventoryItemId: itemAId,
						batchNumber: "LOT-A-2",
						expirationDate: "2027-06-01",
						initialQty: "1",
						remainingQty: "1",
						purchasePricePerUnitKopecks: 15_000n,
						status: "active",
						createdAt: sameCreatedAt,
					},
					{
						organizationId: orgId,
						inventoryItemId: itemBId,
						batchNumber: "LOT-B-1",
						expirationDate: "2027-06-01",
						initialQty: "2",
						remainingQty: "2",
						purchasePricePerUnitKopecks: 45_000n,
						status: "active",
						createdAt: sameCreatedAt,
					},
				]);
			});

			// Doctor 1 deducts [A, B], Doctor 2 deducts [B, A] concurrently into negative stock
			const [doc1Res, doc2Res] = await Promise.all([
				withTenantWriteCtx(orgId, (tx) =>
					executeUnifiedStockDeduction(tx, {
						organizationId: orgId,
						transactionType: "auto_deduct",
						items: [
							{
								exactItemId: itemAId,
								defaultName: "Артикаин Конкурентный A",
								category: "material",
								unit: "шт",
								qty: 5,
								label: "Артикаин A",
							},
							{
								exactItemId: itemBId,
								defaultName: "Композит Конкурентный B",
								category: "material",
								unit: "шт",
								qty: 4,
								label: "Композит B",
							},
						],
					}),
				),
				withTenantWriteCtx(orgId, (tx) =>
					executeUnifiedStockDeduction(tx, {
						organizationId: orgId,
						transactionType: "auto_deduct",
						items: [
							{
								exactItemId: itemBId,
								defaultName: "Композит Конкурентный B",
								category: "material",
								unit: "шт",
								qty: 3,
								label: "Композит B",
							},
							{
								exactItemId: itemAId,
								defaultName: "Артикаин Конкурентный A",
								category: "material",
								unit: "шт",
								qty: 5,
								label: "Артикаин A",
							},
						],
					}),
				),
			]);

			assert.equal(doc1Res.success, true);
			assert.equal(doc2Res.success, true);
			assert.equal(doc1Res.isOverdraft || doc2Res.isOverdraft, true);

			await withTenantReadCtx(orgId, async (tx) => {
				const [rowA] = await tx
					.select({ stockQuantity: inventoryItems.stockQuantity })
					.from(inventoryItems)
					.where(and(eq(inventoryItems.id, itemAId), eq(inventoryItems.organizationId, orgId)));
				const [rowB] = await tx
					.select({ stockQuantity: inventoryItems.stockQuantity })
					.from(inventoryItems)
					.where(and(eq(inventoryItems.id, itemBId), eq(inventoryItems.organizationId, orgId)));
				assert.equal(Number(rowA?.stockQuantity), -7, "Item A stock must be 3 - 5 - 5 = -7 (Soft Negative Stock)");
				assert.equal(Number(rowB?.stockQuantity), -5, "Item B stock must be 2 - 4 - 3 = -5 (Soft Negative Stock)");
			});
		} finally {
			await purgeFixtureOrganizations([orgId]);
		}
	});

	it("Axis 4 (S1-03): migrate.ts refuses to silently stamp canonical baseline when _archive catch-up stops below #314", async () => {
		assert.throws(
			() => assertArchiveCatchUpComplete(250, false, false),
			/314/,
			"Incomplete catch-up below 0314 without baseline must fail fast",
		);
		assert.doesNotThrow(() => assertArchiveCatchUpComplete(SQUASHED_THRESHOLD, false, false));
		assert.doesNotThrow(() => assertArchiveCatchUpComplete(250, true, false));
		assert.doesNotThrow(() => assertArchiveCatchUpComplete(250, false, true));

		const adminUrl = buildDbUrlWithName(requireDatabaseUrl(), "postgres");
		const tempDbName = `dente_neon4_s103_${process.pid}_${Date.now()}`;
		const tempDir = await fsp.mkdtemp(path.join(os.tmpdir(), "dente-neon4-s103-"));

		const adminClient = new pg.Client({ connectionString: adminUrl });
		await adminClient.connect();
		try {
			await adminClient.query(`CREATE DATABASE "${tempDbName}"`);
		} finally {
			await adminClient.end();
		}

		try {
			const tempUrl = buildDbUrlWithName(requireDatabaseUrl(), tempDbName);
			const seedClient = new pg.Client({ connectionString: tempUrl });
			await seedClient.connect();
			try {
				await seedClient.query(`
					CREATE TABLE "_dente_migrations" (
						"name" text PRIMARY KEY,
						"checksum" text NOT NULL,
						"applied_at" timestamp with time zone NOT NULL DEFAULT now()
					);
					INSERT INTO "_dente_migrations" ("name", "checksum")
					VALUES ('0250_historical_mid_era.sql', 'sha-0250');
				`);
			} finally {
				await seedClient.end();
			}

			// Directory with canonical baseline ONLY and NO _archive directory
			const sourceBaselinePath = path.resolve(
				path.dirname(fileURLToPath(import.meta.url)),
				"..",
				"..",
				"..",
				"drizzle",
				CANONICAL_BASELINE_FILE,
			);
			await fsp.copyFile(sourceBaselinePath, path.join(tempDir, CANONICAL_BASELINE_FILE));

			await assert.rejects(
				async () =>
					await runMigrations({
						connectionString: tempUrl,
						migrationsDir: tempDir,
						strict: true,
					}),
				/Catch-up миграций из drizzle\/_archive не довёл существующую БД до #314/,
			);

			const verifyClient = new pg.Client({ connectionString: tempUrl });
			await verifyClient.connect();
			try {
				const res = await verifyClient.query<{ name: string }>(
					`SELECT "name" FROM "_dente_migrations" WHERE "name" = $1`,
					[CANONICAL_BASELINE_FILE],
				);
				assert.equal(res.rows.length, 0, "Baseline must NOT be silently marked on incomplete DB");
			} finally {
				await verifyClient.end();
			}
		} finally {
			const dropClient = new pg.Client({ connectionString: adminUrl });
			await dropClient.connect();
			try {
				await dropClient.query(`DROP DATABASE IF EXISTS "${tempDbName}" WITH (FORCE)`);
			} finally {
				await dropClient.end();
			}
			await fsp.rm(tempDir, { recursive: true, force: true });
		}
	});

	it("Axis 5: DENTETB2 AuthTag tampering rejects BEFORE COMMIT/DELETE leaving PG18 intact, while valid archive restores password_hash", async () => {
		const orgId = fixtureUuid("n4DrTb2", 1);
		const userId = fixtureUuid("n4DrTb2", 2);
		const patientId = fixtureUuid("n4DrTb2", 3);
		const expectedPasswordHash = "$scrypt$neon4-preserved-login-hash-0123456789";
		const tempDir = await fsp.mkdtemp(path.join(os.tmpdir(), "dente-neon4-dr-"));
		const keyInfo = resolveTestBackupKey();

		await purgeFixtureOrganizations([orgId]);
		try {
			await withFixtureTenant(orgId, async (tx) => {
				await tx.insert(organizations).values({ id: orgId, name: "Neon4 DR Clinic" });
				await tx.insert(users).values({
					id: userId,
					organizationId: orgId,
					fullName: "Владелец Бэкапа",
					role: "owner",
					isActive: true,
					passwordHash: expectedPasswordHash,
				});
				await tx.insert(patients).values({
					id: patientId,
					organizationId: orgId,
					fullName: "Пациент До Аварии",
				});
			});

			const backupRes = await createTenantEncryptedBackup(orgId, {
				backupDir: tempDir,
				sanitizeForSupport: false,
			});
			assert.equal(backupRes.success, true, `Backup creation failed: ${backupRes.error ?? ""}`);
			assert.ok(backupRes.filePath, "Backup filePath must be returned");

			// Mutate live patient to detect whether tampered restore touches PG18
			await withTenantWriteCtx(orgId, async (tx) => {
				await tx
					.update(patients)
					.set({ fullName: "Живые Данные Клиники" })
					.where(and(eq(patients.id, patientId), eq(patients.organizationId, orgId)));
			});

			// Tamper the final byte (16B AES-GCM AuthTag)
			const tamperedPath = path.join(tempDir, "tampered_authtag.dentalbackup");
			const rawArchive = await fsp.readFile(backupRes.filePath);
			const tamperedBuf = Buffer.from(rawArchive);
			const lastIdx = tamperedBuf.length - 1;
			tamperedBuf[lastIdx] = (tamperedBuf[lastIdx] ?? 0) ^ 0xff;
			await fsp.writeFile(tamperedPath, tamperedBuf);

			const pgClient = new pg.Client({ connectionString: requireDatabaseUrl() });
			await pgClient.connect();
			try {
				await assert.rejects(
					async () =>
						await restoreTenantSnapshotStreaming({
							archivePath: tamperedPath,
							encryptionKey32Bytes: keyInfo.key,
							expectedOrganizationId: orgId,
							pgClient,
							tempDir,
						}),
					(err: unknown) =>
						err instanceof DenteBackupIntegrityError &&
						err.code === "ERR_BACKUP_INTEGRITY_FAILED",
				);

				// Verify live PG18 data was NOT touched/deleted
				await withTenantReadCtx(orgId, async (tx) => {
					const [pat] = await tx
						.select({ fullName: patients.fullName })
						.from(patients)
						.where(and(eq(patients.id, patientId), eq(patients.organizationId, orgId)));
					assert.equal(pat?.fullName, "Живые Данные Клиники", "Tampered archive must leave PG18 untouched");
				});

				// Now restore the authentic archive and verify patient + user passwordHash restored 1:1
				const restoreRes = await restoreTenantSnapshotStreaming({
					archivePath: backupRes.filePath,
					encryptionKey32Bytes: keyInfo.key,
					expectedOrganizationId: orgId,
					pgClient,
					tempDir,
				});
				assert.equal(restoreRes.format, "DENTETB2");
				assert.ok(restoreRes.restoredRows >= 3);

				await withTenantReadCtx(orgId, async (tx) => {
					const [pat] = await tx
						.select({ fullName: patients.fullName })
						.from(patients)
						.where(and(eq(patients.id, patientId), eq(patients.organizationId, orgId)));
					const [usr] = await tx
						.select({ passwordHash: users.passwordHash })
						.from(users)
						.where(and(eq(users.id, userId), eq(users.organizationId, orgId)));
					assert.equal(pat?.fullName, "Пациент До Аварии");
					assert.equal(usr?.passwordHash, expectedPasswordHash, "DR restore must preserve login password_hash");
				});
			} finally {
				await pgClient.end();
			}
		} finally {
			keyInfo.restore();
			await purgeFixtureOrganizations([orgId]);
			await fsp.rm(tempDir, { recursive: true, force: true });
		}
	});
});
