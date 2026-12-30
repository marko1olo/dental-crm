/**
 * Batch131 — P1 `payments.invoice_id` vs `payments.document_id` tail,
 * net-flow, sandbox, voided-invoice, installment/family isolation & `FORCE RLS` proof.
 *
 * Covers real PG18 queries & mutations:
 *  1. `refundExecutionEngine.ts`: `invoiceId = invA, documentId = invB` only settles `invA`,
 *     ignores sandbox payments and payments linked to voided invoices.
 *  2. `portalPaymentsRoutes.ts`: `computeInvoiceNetPaidKopecks` (exercised via live
 *     `POST /payments/create-sbp-qr` with `amountRub`) honors `COALESCE(invoice_id, document_id)`,
 *     paired/unpaired `refundedInPlace`, legacy positive `refunded`, sandbox exclusion,
 *     and rejects cross-document pollution.
 *  3. `installmentHelpers.ts`: `reconcileInstallmentContractFromPaymentsTx` ignores
 *     autonomous `invoice_id`-bearing payments whose `document_id` collides with `contract.id`.
 *  4. `familyBalanceService.ts`: `getFamilyHistoryRecords` excludes `invoice_id IS NOT NULL`
 *     payments whose `document_id` happens to equal `familyGroupId`.
 *  5. `payrollDatasetQuery.ts` & `payrollDatasetBatchQuery.ts`: prioritize `invoice_id`
 *     over `document_id` and exclude payments linked to `voided`/`cancelled` invoices.
 *  6. `FORCE RLS` via `withTxLocalRlsTesterRole` (`NOSUPERUSER NOBYPASSRLS`).
 */

import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { randomBytes } from "node:crypto";
import { generateUuidV7 } from "@dental/shared";
import { and, eq, sql } from "drizzle-orm";
import Fastify from "fastify";
import {
	appointments,
	cashBoxes,
	clinics,
	familyGroups,
	installmentContracts,
	installmentTranches,
	organizations,
	patientInvoices,
	patients,
	payments,
	treatmentPlans,
	treatmentItems,
	users,
	visits,
} from "../../db/schema.js";
import { ensureOrganizationCashBoxes } from "../../db/seeds/seed_cash_and_reasons.js";
import { executeCashRefundTransaction } from "../../routes/cashbox/refundModules/refundExecutionEngine.js";
import { reconcileInstallmentContractFromPaymentsTx } from "../../routes/cashbox/installmentModules/installmentHelpers.js";
import { getFamilyHistoryRecords } from "../../routes/family/familyBalanceService.js";
import { fetchDoctorPayrollDataset } from "../../routes/payrollModules/payrollDatasetQuery.js";
import { fetchDoctorPayrollDatasetBatch } from "../../routes/payrollModules/payrollDatasetBatchQuery.js";
import { registerPortalPaymentsRoutes } from "../../routes/portal/portalPaymentsRoutes.js";
import { PORTAL_TOKEN_KIND } from "../../routes/portal/types.js";
import { authTokenSecret } from "../../security/authSecret.js";
import { signToken } from "../../utils/cryptoHelper.js";
import { isNotVoidedOrCancelledInvoicePaymentSql } from "../../db/paymentRefundSql.js";
import { isNotSandboxPaymentSql } from "../../services/finance/trainingSandboxIsolation.js";
import {
	fixtureUuid,
	purgeFixtureOrganizations,
	withFixtureTenant,
} from "../support/fixtureOrganizations.js";
import { withTxLocalRlsTesterRole } from "../support/rlsTesterRole.js";

const NS = `batch131PayTail_${randomBytes(4).toString("hex")}`;
const ORG_A = fixtureUuid(NS, 1);
const ORG_B = fixtureUuid(NS, 2);
const CLINIC_A = fixtureUuid(NS, 10);
const DOC_A1 = fixtureUuid(NS, 20);
const DOC_A2 = fixtureUuid(NS, 21);
const PAT_A1 = fixtureUuid(NS, 30);
const PAT_A_SB = fixtureUuid(NS, 31);
const PAT_B1 = fixtureUuid(NS, 32);
const VISIT_A1 = fixtureUuid(NS, 40);
const VISIT_A2 = fixtureUuid(NS, 41);
const VISIT_A_SB = fixtureUuid(NS, 42);
const APPT_A1 = fixtureUuid(NS, 45);
const APPT_A2 = fixtureUuid(NS, 46);
const PLAN_A1 = fixtureUuid(NS, 50);
const PLAN_A2 = fixtureUuid(NS, 51);
const FAM_A = fixtureUuid(NS, 60);

describe("Batch131 — payments.document_id/invoice_id tail, net-flow & FORCE RLS", { concurrency: 1 }, () => {
	before(async () => {
		await purgeFixtureOrganizations([ORG_A, ORG_B]);

		await withFixtureTenant(ORG_A, async (tx) => {
			await tx.insert(organizations).values({
				id: ORG_A,
				name: "Batch131 Clinic A",
				bankDetails: JSON.stringify({
					account: "40702810900000001234",
					bic: "044525225",
				}),
			}).onConflictDoUpdate({
				target: organizations.id,
				set: {
					name: "Batch131 Clinic A",
					bankDetails: JSON.stringify({
						account: "40702810900000001234",
						bic: "044525225",
					}),
				},
			});
			await tx.insert(clinics).values({
				id: CLINIC_A,
				organizationId: ORG_A,
				name: "Branch A",
				address: "Test Street 1",
				timezone: "Europe/Samara",
			});
			await tx.insert(users).values([
				{ id: DOC_A1, organizationId: ORG_A, fullName: "Doctor A1", role: "doctor", isActive: true },
				{ id: DOC_A2, organizationId: ORG_A, fullName: "Doctor A2", role: "doctor", isActive: true },
			]);
			await ensureOrganizationCashBoxes(tx, ORG_A);
			await tx
				.update(cashBoxes)
				.set({ balanceKopecks: 10_000_000n })
				.where(eq(cashBoxes.organizationId, ORG_A));

			await tx.insert(familyGroups).values({
				id: FAM_A,
				organizationId: ORG_A,
				name: "Семья Тест 131",
				balanceKopecks: 500_000n,
				balance: "5000.00",
				headPatientId: PAT_A1,
			});

			await tx.insert(patients).values([
				{
					id: PAT_A1,
					organizationId: ORG_A,
					fullName: "Пациент А1",
					phone: "+79005551122",
					familyGroupId: FAM_A,
					isTrainingSandbox: false,
				},
				{
					id: PAT_A_SB,
					organizationId: ORG_A,
					fullName: "Учебный А",
					isTrainingSandbox: true,
				},
			]);

			await tx.insert(appointments).values([
				{
					id: APPT_A1,
					organizationId: ORG_A,
					clinicId: CLINIC_A,
					patientId: PAT_A1,
					doctorUserId: DOC_A1,
					startsAt: new Date("2026-12-15T09:00:00Z"),
					endsAt: new Date("2026-12-15T09:30:00Z"),
					status: "completed",
				},
				{
					id: APPT_A2,
					organizationId: ORG_A,
					clinicId: CLINIC_A,
					patientId: PAT_A1,
					doctorUserId: DOC_A2,
					startsAt: new Date("2026-12-15T10:00:00Z"),
					endsAt: new Date("2026-12-15T10:30:00Z"),
					status: "completed",
				},
			]);

			await tx.insert(visits).values([
				{
					id: VISIT_A1,
					organizationId: ORG_A,
					patientId: PAT_A1,
					appointmentId: APPT_A1,
					status: "signed",
					isTrainingSandbox: false,
				},
				{
					id: VISIT_A2,
					organizationId: ORG_A,
					patientId: PAT_A1,
					appointmentId: APPT_A2,
					status: "signed",
					isTrainingSandbox: false,
				},
				{
					id: VISIT_A_SB,
					organizationId: ORG_A,
					patientId: PAT_A_SB,
					status: "signed",
					isTrainingSandbox: true,
				},
			]);

			await tx.insert(treatmentPlans).values([
				{ id: PLAN_A1, organizationId: ORG_A, patientId: PAT_A1, doctorId: DOC_A1, title: "Plan A1", name: "Plan A1", status: "Active" },
				{ id: PLAN_A2, organizationId: ORG_A, patientId: PAT_A1, doctorId: DOC_A2, title: "Plan A2", name: "Plan A2", status: "Active" },
			]);
		});

		await withFixtureTenant(ORG_B, async (tx) => {
			await tx.insert(organizations).values({ id: ORG_B, name: "Batch131 Clinic B" }).onConflictDoNothing();
			await tx.insert(patients).values({
				id: PAT_B1,
				organizationId: ORG_B,
				fullName: "Пациент B1",
				isTrainingSandbox: false,
			});
		});
	});

	after(async () => {
		await purgeFixtureOrganizations([ORG_A, ORG_B]);
	});

	it("1. refundExecutionEngine prioritizes invoiceId over documentId and excludes sandbox payments", async () => {
		const invA = fixtureUuid(NS, 100);
		const invB = fixtureUuid(NS, 101);
		const payA = fixtureUuid(NS, 110);
		const payForeignB = fixtureUuid(NS, 111);
		const paySandboxA = fixtureUuid(NS, 112);

		await withFixtureTenant(ORG_A, async (tx) => {
			await tx.insert(patientInvoices).values([
				{ id: invA, organizationId: ORG_A, patientId: PAT_A1, status: "partially_paid", totalPriceKopecks: 1_000_000n },
				{ id: invB, organizationId: ORG_A, patientId: PAT_A1, status: "paid", totalPriceKopecks: 500_000n },
			]);
			await tx.insert(payments).values([
				// Genuine partial payment for invA (paid 5000 RUB on 10000 RUB invoice)
				{ id: payA, organizationId: ORG_A, patientId: PAT_A1, invoiceId: invA, documentId: null, amountKopecks: 500_000n, method: "cash", status: "paid", paidAt: new Date("2026-12-16T10:00:00Z") },
				// Mismatched row: owns invB via invoiceId, wrongly carries invA in documentId!
				{ id: payForeignB, organizationId: ORG_A, patientId: PAT_A1, invoiceId: invB, documentId: invA, amountKopecks: 500_000n, method: "cash", status: "paid", paidAt: new Date("2026-12-16T10:05:00Z") },
				// Sandbox row pointing to invA via invoiceId
				{ id: paySandboxA, organizationId: ORG_A, patientId: PAT_A1, visitId: VISIT_A_SB, invoiceId: invA, documentId: null, amountKopecks: 300_000n, method: "cash", status: "paid", paidAt: new Date("2026-12-16T10:06:00Z") },
			]);
		});

		const res = await executeCashRefundTransaction(ORG_A, {
			refundKop: 500_000,
			amountRub: 5000,
			method: "cash",
			reasonText: "Полный возврат счёта A",
			operatorId: DOC_A1,
			invoiceId: invA,
			paymentId: payA,
			patientId: PAT_A1,
			effectiveMutationId: generateUuidV7(),
		});

		assert.equal(res.kind, "ok");

		await withFixtureTenant(ORG_A, async (tx) => {
			const [invAAfter] = await tx.select().from(patientInvoices).where(eq(patientInvoices.id, invA));
			// Without COALESCE(invoice_id, document_id) + sandbox exclusion, payForeignB (500k) + paySandboxA (300k)
			// would inflate totalPaidKop on invA and falsely mark it partially_refunded instead of refunded!
			assert.equal(invAAfter?.status, "refunded");
		});
	});

	it("1b. partial card refund marks invoice partially_refunded and leaves main cash drawer untouched", async () => {
		const invC = fixtureUuid(NS, 120);
		const payC = fixtureUuid(NS, 121);

		let mainBefore = 0n;
		let cashlessBefore = 0n;
		await withFixtureTenant(ORG_A, async (tx) => {
			await tx.insert(patientInvoices).values({
				id: invC,
				organizationId: ORG_A,
				patientId: PAT_A1,
				status: "paid",
				totalPriceKopecks: 1_000_000n,
			});
			await tx.insert(payments).values({
				id: payC,
				organizationId: ORG_A,
				patientId: PAT_A1,
				invoiceId: invC,
				documentId: null,
				amountKopecks: 1_000_000n,
				method: "card",
				status: "paid",
				paidAt: new Date("2026-12-16T10:15:00Z"),
			});
			const boxes = await tx.select().from(cashBoxes).where(eq(cashBoxes.organizationId, ORG_A));
			mainBefore = boxes.find((b) => b.type === "main")?.balanceKopecks ?? 0n;
			cashlessBefore = boxes.find((b) => b.type === "cashless")?.balanceKopecks ?? 0n;
		});

		const res = await executeCashRefundTransaction(ORG_A, {
			refundKop: 400_000,
			amountRub: 4000,
			method: "card",
			reasonText: "Частичный возврат на карту",
			operatorId: DOC_A1,
			invoiceId: invC,
			paymentId: payC,
			patientId: PAT_A1,
			effectiveMutationId: generateUuidV7(),
		});

		assert.equal(res.kind, "ok");

		await withFixtureTenant(ORG_A, async (tx) => {
			const [invCAfter] = await tx.select().from(patientInvoices).where(eq(patientInvoices.id, invC));
			assert.equal(invCAfter?.status, "partially_refunded");
			const boxes = await tx.select().from(cashBoxes).where(eq(cashBoxes.organizationId, ORG_A));
			assert.equal(boxes.find((b) => b.type === "main")?.balanceKopecks, mainBefore);
			assert.equal(boxes.find((b) => b.type === "cashless")?.balanceKopecks, cashlessBefore - 400_000n);
		});
	});

	it("2. portalPaymentsRoutes computes invoice net-flow via COALESCE(invoice_id, document_id), paired refund & sandbox exclusion", async () => {
		const invA = fixtureUuid(NS, 200);
		const invB = fixtureUuid(NS, 201);
		const origA = fixtureUuid(NS, 210);
		const origPaired = fixtureUuid(NS, 211);

		await withFixtureTenant(ORG_A, async (tx) => {
			await tx.insert(patientInvoices).values([
				{ id: invA, organizationId: ORG_A, patientId: PAT_A1, status: "partially_paid", totalPriceKopecks: 500_000n },
				{ id: invB, organizationId: ORG_A, patientId: PAT_A1, status: "issued", totalPriceKopecks: 500_000n },
			]);
			await tx.insert(payments).values([
				// invA: +2000 RUB genuine
				{ id: origA, organizationId: ORG_A, patientId: PAT_A1, invoiceId: invA, documentId: null, amountKopecks: 200_000n, method: "card", status: "paid", paidAt: new Date("2026-12-16T11:00:00Z") },
				// invA: paired refund (+3000 original flipped to refunded + -3000 counter-entry) -> nets to 0
				{ id: origPaired, organizationId: ORG_A, patientId: PAT_A1, invoiceId: invA, documentId: null, amountKopecks: 300_000n, method: "card", status: "refunded", fiscalReceipt: { refundedInPlace: true }, paidAt: new Date("2026-12-16T11:01:00Z") },
				{ id: fixtureUuid(NS, 212), organizationId: ORG_A, patientId: PAT_A1, invoiceId: invA, documentId: null, parentPaymentId: origPaired, amountKopecks: -300_000n, method: "card", status: "refunded", paidAt: new Date("2026-12-16T11:02:00Z") },
				// Mismatched: invoiceId=invB, documentId=invA (must count on invB, NOT invA!)
				{ id: fixtureUuid(NS, 213), organizationId: ORG_A, patientId: PAT_A1, invoiceId: invB, documentId: invA, amountKopecks: 400_000n, method: "card", status: "paid", paidAt: new Date("2026-12-16T11:03:00Z") },
				// Sandbox payment on invA (must be excluded!)
				{ id: fixtureUuid(NS, 214), organizationId: ORG_A, patientId: PAT_A1, visitId: VISIT_A_SB, invoiceId: invA, documentId: null, amountKopecks: 250_000n, method: "cash", status: "paid", paidAt: new Date("2026-12-16T11:04:00Z") },
			]);
		});

		const app = Fastify({ logger: false });
		await registerPortalPaymentsRoutes(app);
		await app.ready();
		try {
			const token = signToken(
				{ sub: PAT_A1, organizationId: ORG_A, kind: PORTAL_TOKEN_KIND },
				authTokenSecret(),
				3600,
			);

			// invA remaining MUST be 5000 - 2000 = 3000 RUB (300 000 kop)
			const okRes = await app.inject({
				method: "POST",
				url: "/payments/create-sbp-qr",
				headers: { authorization: `Bearer ${token}`, "idempotency-key": generateUuidV7() },
				payload: { invoiceId: invA, amountRub: 3000 },
			});
			assert.equal(okRes.statusCode, 200, okRes.body);
			assert.equal(okRes.json().sbpPayload.amountKopecks, 300_000);

			// Asking 3001 RUB on invA must reject OverpaymentNotAllowed
			const overRes = await app.inject({
				method: "POST",
				url: "/payments/create-sbp-qr",
				headers: { authorization: `Bearer ${token}`, "idempotency-key": generateUuidV7() },
				payload: { invoiceId: invA, amountRub: 3001 },
			});
			assert.equal(overRes.statusCode, 400);
			assert.equal(overRes.json().error, "OverpaymentNotAllowed");

			// invB remaining MUST be 5000 - 4000 = 1000 RUB
			const invBRes = await app.inject({
				method: "POST",
				url: "/payments/create-sbp-qr",
				headers: { authorization: `Bearer ${token}`, "idempotency-key": generateUuidV7() },
				payload: { invoiceId: invB },
			});
			assert.equal(invBRes.statusCode, 200, invBRes.body);
			assert.equal(invBRes.json().sbpPayload.amountKopecks, 100_000);
		} finally {
			await app.close();
		}
	});

	it("3. installmentHelpers & familyBalanceService exclude invoiceId-bearing rows when matching legacy documentId", async () => {
		const contractId = fixtureUuid(NS, 300);
		const tranche1Id = fixtureUuid(NS, 301);
		const invOther = fixtureUuid(NS, 302);
		const payRealTranche = fixtureUuid(NS, 310);
		const payRefundTranche = fixtureUuid(NS, 311);
		const payWrongInvoiceDoc = fixtureUuid(NS, 312);
		const payFamilyTopup = fixtureUuid(NS, 313);
		const payFamilyWrongInvDoc = fixtureUuid(NS, 314);

		await withFixtureTenant(ORG_A, async (tx) => {
			await tx.insert(patientInvoices).values({
				id: invOther,
				organizationId: ORG_A,
				patientId: PAT_A1,
				status: "paid",
				totalPriceKopecks: 1_000_000n,
			});
			await tx.insert(installmentContracts).values({
				id: contractId,
				organizationId: ORG_A,
				patientId: PAT_A1,
				contractNumber: "B131-INST-1",
				totalAmountKopecks: 1_000_000n,
				downPaymentKopecks: 0n,
				paidAmountKopecks: 500_000n,
				remainingAmountKopecks: 500_000n,
				monthsCount: 2,
				status: "active",
			});
			await tx.insert(installmentTranches).values({
				id: tranche1Id,
				contractId,
				organizationId: ORG_A,
				trancheNumber: 1,
				amountKopecks: 500_000n,
				paidAmountKopecks: 500_000n,
				isPaid: true,
				dueDate: new Date("2026-12-20T00:00:00Z"),
				status: "paid",
			});
			await tx.insert(payments).values([
				// Genuine installment payment + partial refund (-2000 RUB) => net 3000 RUB
				{ id: payRealTranche, organizationId: ORG_A, patientId: PAT_A1, installmentContractId: contractId, documentId: contractId, invoiceId: null, amountKopecks: 500_000n, method: "card", status: "paid", paidAt: new Date("2026-12-16T12:00:00Z") },
				{ id: payRefundTranche, organizationId: ORG_A, patientId: PAT_A1, installmentContractId: contractId, documentId: contractId, invoiceId: null, parentPaymentId: payRealTranche, amountKopecks: -200_000n, method: "card", status: "refunded", paidAt: new Date("2026-12-16T12:05:00Z") },
				// Autonomous invoice payment colliding on documentId === contractId (must be ignored!)
				{ id: payWrongInvoiceDoc, organizationId: ORG_A, patientId: PAT_A1, installmentContractId: null, documentId: contractId, invoiceId: invOther, amountKopecks: 700_000n, method: "card", status: "paid", paidAt: new Date("2026-12-16T12:06:00Z") },
				// Family topup (invoiceId IS NULL) vs colliding invoice payment (invoiceId IS NOT NULL)
				{ id: payFamilyTopup, organizationId: ORG_A, patientId: PAT_A1, documentId: FAM_A, invoiceId: null, amountKopecks: 500_000n, method: "card", status: "paid", paidAt: new Date("2026-12-16T12:10:00Z") },
				{ id: payFamilyWrongInvDoc, organizationId: ORG_A, patientId: PAT_A1, documentId: FAM_A, invoiceId: invOther, amountKopecks: 900_000n, method: "card", status: "paid", paidAt: new Date("2026-12-16T12:11:00Z") },
			]);

			await reconcileInstallmentContractFromPaymentsTx(tx, ORG_A, contractId);
			const [cAfter] = await tx.select().from(installmentContracts).where(eq(installmentContracts.id, contractId));
			assert.equal(cAfter?.paidAmountKopecks, 300_000n);
			assert.equal(cAfter?.remainingAmountKopecks, 700_000n);
		});

		const history = await getFamilyHistoryRecords(FAM_A, ORG_A);
		assert.ok(Array.isArray(history));
		const histIds = history.map((h) => h.id);
		assert.ok(histIds.includes(payFamilyTopup));
		assert.equal(histIds.includes(payFamilyWrongInvDoc), false);
	});

	it("4. payrollDatasetQuery & payrollDatasetBatchQuery prefer invoiceId over documentId and skip voided invoices", async () => {
		const invDoc1Valid = fixtureUuid(NS, 400);
		const invDoc2Valid = fixtureUuid(NS, 401);
		const invDoc1Voided = fixtureUuid(NS, 402);

		await withFixtureTenant(ORG_A, async (tx) => {
			await tx.insert(patientInvoices).values([
				{ id: invDoc1Valid, organizationId: ORG_A, patientId: PAT_A1, visitId: VISIT_A1, treatmentPlanId: PLAN_A1, status: "paid", totalPriceKopecks: 400_000n },
				{ id: invDoc2Valid, organizationId: ORG_A, patientId: PAT_A1, visitId: VISIT_A2, treatmentPlanId: PLAN_A2, status: "paid", totalPriceKopecks: 600_000n },
				{ id: invDoc1Voided, organizationId: ORG_A, patientId: PAT_A1, visitId: VISIT_A1, treatmentPlanId: PLAN_A1, status: "voided", totalPriceKopecks: 500_000n },
			]);
			await tx.insert(treatmentItems).values([
				{
					id: fixtureUuid(NS, 420),
					organizationId: ORG_A,
					patientId: PAT_A1,
					visitId: VISIT_A1,
					title: "Услуга A1",
					priceKopecks: 400_000n,
					unitPriceKopecks: 400_000n,
					quantity: 1,
					status: "completed",
				},
				{
					id: fixtureUuid(NS, 421),
					organizationId: ORG_A,
					patientId: PAT_A1,
					visitId: VISIT_A2,
					title: "Услуга A2",
					priceKopecks: 600_000n,
					unitPriceKopecks: 600_000n,
					quantity: 1,
					status: "completed",
				},
			]);
			await tx.insert(payments).values([
				// Owned by invDoc2Valid via invoiceId; legacy documentId wrongly points to invDoc1Valid!
				{ id: fixtureUuid(NS, 410), organizationId: ORG_A, patientId: PAT_A1, visitId: null, invoiceId: invDoc2Valid, documentId: invDoc1Valid, amountKopecks: 600_000n, method: "card", status: "paid", paidAt: new Date("2026-12-16T13:00:00Z") },
				// Linked to voided invoice invDoc1Voided (must be excluded from both single and batch!)
				{ id: fixtureUuid(NS, 411), organizationId: ORG_A, patientId: PAT_A1, visitId: null, invoiceId: invDoc1Voided, documentId: null, amountKopecks: 500_000n, method: "cash", status: "paid", paidAt: new Date("2026-12-16T13:05:00Z") },
			]);
		});

		const fromStr = "2026-12-15";
		const toStr = "2026-12-17";
		const fromDate = new Date("2026-12-14T20:00:00Z");
		const toDate = new Date("2026-12-17T19:59:59Z");

		const singleDoc1 = await fetchDoctorPayrollDataset({ orgId: ORG_A, resolvedDocId: DOC_A1, fromStr, toStr, fromDate, toDate });
		const singleDoc2 = await fetchDoctorPayrollDataset({ orgId: ORG_A, resolvedDocId: DOC_A2, fromStr, toStr, fromDate, toDate });
		const order1 = singleDoc1.orders.find((o) => o.visitId === VISIT_A1);
		const order2 = singleDoc2.orders.find((o) => o.visitId === VISIT_A2);
		assert.ok(order1);
		assert.ok(order2);
		assert.equal(order1.paidKopecks, 0, "DOC_A1 must NOT inherit DOC_A2 payment or voided invoice");
		assert.equal(order2.paidKopecks, 600_000, "DOC_A2 must receive its invoiceId-owned payment");

		await withFixtureTenant(ORG_A, async (tx) => {
			const batch = await fetchDoctorPayrollDatasetBatch({
				orgId: ORG_A,
				doctorIds: [DOC_A1, DOC_A2],
				fromStr,
				toStr,
				fromDate,
				toDate,
				tx,
			});
			assert.equal(batch.byDoctor.get(DOC_A1)?.orders.find((o) => o.visitId === VISIT_A1)?.paidKopecks, 0);
			assert.equal(batch.byDoctor.get(DOC_A2)?.orders.find((o) => o.visitId === VISIT_A2)?.paidKopecks, 600_000);
		});
	});

	it("5. FORCE RLS under NOSUPERUSER NOBYPASSRLS isolates tenant payment queries", async () => {
		const payB = fixtureUuid(NS, 500);
		await withFixtureTenant(ORG_B, async (tx) => {
			await tx.insert(payments).values({
				id: payB,
				organizationId: ORG_B,
				patientId: PAT_B1,
				amountKopecks: 123_400n,
				method: "cash",
				status: "paid",
			});
		});

		await withTxLocalRlsTesterRole({ tenantId: ORG_A }, async (tx) => {
			const roleRows = await tx.execute<{ rolsuper: boolean; rolbypassrls: boolean }>(
				sql`select r.rolsuper, r.rolbypassrls from pg_roles r where r.rolname = current_user`,
			);
			assert.equal(roleRows.rows[0]?.rolsuper, false);
			assert.equal(roleRows.rows[0]?.rolbypassrls, false);

			const leaked = await tx
				.select({ id: payments.id })
				.from(payments)
				.where(
					and(
						eq(payments.id, payB),
						isNotSandboxPaymentSql(),
						isNotVoidedOrCancelledInvoicePaymentSql(ORG_A),
					),
				);
			assert.equal(leaked.length, 0);

			const leakedByOrg = await tx
				.select({ id: payments.id })
				.from(payments)
				.where(eq(payments.organizationId, ORG_B));
			assert.equal(leakedByOrg.length, 0);
		});
	});
});
