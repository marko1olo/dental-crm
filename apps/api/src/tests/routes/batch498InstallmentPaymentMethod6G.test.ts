/**
 * batch498InstallmentPaymentMethod6G.test.ts — Live PG18 6G Suite for Audit32-RO #16.
 *
 * Verifies:
 * 1. Explicit paymentMethod validation against cashBoxId:
 *    - "card" / "sbp" / "online" into cash "main" box -> 422 CashBoxPaymentMethodMismatch (0 writes)
 *    - "cash" into "cashless" box -> 422 CashBoxPaymentMethodMismatch (0 writes)
 *    - "card" / "sbp" / "cash" into "dms" / "account" / "expenses" -> 422 CashBoxPaymentMethodMismatch
 *    - "card" into dedicated "sbp" box -> 422 CashBoxPaymentMethodMismatch
 * 2. Omitting cashBoxId with paymentMethod="card" when "cashless" box is locked -> 422 NoCompatibleCashBox
 *    (never falls back silently to "main" cash box!)
 * 3. Default 6-box seed (no dedicated "sbp" box): paymentMethod="sbp" without cashBoxId routes to
 *    "cashless" box (never "main") and writes payments.method="online" + FFD sbpKopecks === paymentKop.
 * 4. Dedicated "sbp" box unlocked: paymentMethod="sbp" without cashBoxId prefers "sbp" over "cashless".
 * 5. Valid "card" -> "cashless" (electronicCardKopecks) and "cash" -> "main" (cashKopecks).
 * 6. Helper matrix (isCashBoxCompatibleWithPaymentMethod / normalizeInstallmentPaymentMethod).
 */

import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, describe, it } from "node:test";
import { and, eq } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import {
	auditEvents,
	cashBoxes,
	clinics,
	fiscalReceiptQueue,
	installmentContracts,
	installmentTranches,
	invoiceItems,
	organizations,
	patientInvoices,
	patients,
	payments,
	users,
} from "../../db/schema.js";
import { upsertClinicTaxProfileInTx } from "../../services/fiscal/taxProfileResolver.js";
import { ensureOrganizationCashBoxes } from "../../db/seeds/seed_cash_and_reasons.js";
import { idempotencyPlugin } from "../../plugins/idempotencyPlugin.js";
import { registerCashboxRoutes } from "../../routes/cashbox.js";
import {
	isCashBoxCompatibleWithPaymentMethod,
	normalizeInstallmentPaymentMethod,
} from "../../routes/cashbox/installmentModules/installmentHelpers.js";
import { authTokenSecret } from "../../security/authSecret.js";
import { CLINIC_TOKEN_HEADER, STAFF_TOKEN_HEADER } from "../../security/identity.js";
import { issueStaffSession } from "../../security/staffSessionService.js";
import { signToken } from "../../utils/cryptoHelper.js";
import {
	fixtureUuid,
	purgeFixtureOrganizations,
	withFixtureTenant,
} from "../support/fixtureOrganizations.js";
import { createTenantTestApp } from "../support/tenantTestApp.js";

const NS = `b498InstPay_${Date.now()}`;
const ORG_ID = fixtureUuid(NS, 1);
const CLINIC_ID = fixtureUuid(NS, 2);
const USER_ID = fixtureUuid(NS, 3);
const PATIENT_ID = fixtureUuid(NS, 4);

function isRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}

describe("Batch498 — Installment paymentMethod & cashBox compatibility (Live PG18)", () => {
	let app: FastifyInstance;
	let headers: Record<string, string>;
	let mainBoxId: string;
	let cashlessBoxId: string;
	let dmsBoxId: string;
	let accountBoxId: string;
	let expensesBoxId: string;

	before(async () => {
		process.env.NODE_ENV = "test";
		await purgeFixtureOrganizations([ORG_ID]);

		await withFixtureTenant(ORG_ID, async (tx) => {
			await tx
				.insert(organizations)
				.values({
					id: ORG_ID,
					name: "Клиника Batch498 Рассрочки",
				})
				.onConflictDoNothing();
			await tx
				.insert(clinics)
				.values({
					id: CLINIC_ID,
					organizationId: ORG_ID,
					name: "Филиал Batch498",
					timezone: "Europe/Moscow",
				})
				.onConflictDoNothing();
			await tx
				.insert(users)
				.values({
					id: USER_ID,
					organizationId: ORG_ID,
					fullName: "Кассир Тестовый",
					role: "admin",
					isActive: true,
				})
				.onConflictDoNothing();
			await tx
				.insert(patients)
				.values({
					id: PATIENT_ID,
					organizationId: ORG_ID,
					fullName: "Пациент Рассрочки",
					phone: "+79990004980",
				})
				.onConflictDoNothing();
			await ensureOrganizationCashBoxes(tx, ORG_ID);
			const boxes = await tx
				.select()
				.from(cashBoxes)
				.where(eq(cashBoxes.organizationId, ORG_ID));
			const findId = (type: string) => {
				const found = boxes.find((b) => b.type === type);
				assert.ok(found, `Missing seeded cashbox type="${type}"`);
				return found.id;
			};
			mainBoxId = findId("main");
			cashlessBoxId = findId("cashless");
			dmsBoxId = findId("dms");
			accountBoxId = findId("account");
			expensesBoxId = findId("expenses");
		});

		const session = await issueStaffSession({
			organizationId: ORG_ID,
			user: {
				id: USER_ID,
				fullName: "Кассир Тестовый",
				role: "admin",
			},
		});
		const clinicToken = signToken({ organizationId: ORG_ID }, authTokenSecret(), 3600);
		headers = {
			[CLINIC_TOKEN_HEADER]: clinicToken,
			[STAFF_TOKEN_HEADER]: session.staffToken,
		};

		app = createTenantTestApp();
		await app.register(idempotencyPlugin);
		await registerCashboxRoutes(app);
		await app.ready();
	});

	after(async () => {
		await app?.close();
		await purgeFixtureOrganizations([ORG_ID]);
	});

	async function createThreeMonthContract(): Promise<{
		contractId: string;
		tranches: Array<{ id: string; trancheNumber: number; amountKopecks: number }>;
	}> {
		const res = await app.inject({
			method: "POST",
			url: "/api/installments",
			headers: { ...headers, "idempotency-key": randomUUID() },
			payload: {
				patientId: PATIENT_ID,
				totalAmountRub: 30000,
				downPaymentRub: 0,
				monthsCount: 3,
			},
		});
		assert.equal(res.statusCode, 201, res.body);
		const parsed = res.json();
		assert.ok(isRecord(parsed) && isRecord(parsed.contract) && Array.isArray(parsed.tranches));
		return {
			contractId: String(parsed.contract.id),
			tranches: parsed.tranches.map((t) => {
				assert.ok(isRecord(t));
				return {
					id: String(t.id),
					trancheNumber: Number(t.trancheNumber),
					amountKopecks: Number(t.amountKopecks),
				};
			}),
		};
	}

	it("1. Rejects mismatched paymentMethod vs cashBoxId with 422 and performs 0 ledger writes", async () => {
		const { contractId, tranches } = await createThreeMonthContract();
		const tr1 = tranches[0];
		assert.ok(tr1);

		const mainBefore = await withFixtureTenant(ORG_ID, async (tx) => {
			const [box] = await tx
				.select({ balanceKopecks: cashBoxes.balanceKopecks })
				.from(cashBoxes)
				.where(and(eq(cashBoxes.id, mainBoxId), eq(cashBoxes.organizationId, ORG_ID)));
			return box?.balanceKopecks ?? -1n;
		});

		const rejectedCases = [
			{ paymentMethod: "card", cashBoxId: mainBoxId, label: "card into main cash box" },
			{ paymentMethod: "sbp", cashBoxId: mainBoxId, label: "sbp into main cash box" },
			{ paymentMethod: "online", cashBoxId: mainBoxId, label: "online into main cash box" },
			{ paymentMethod: "cash", cashBoxId: cashlessBoxId, label: "cash into cashless box" },
			{ paymentMethod: "card", cashBoxId: dmsBoxId, label: "card into dms box" },
			{ paymentMethod: "card", cashBoxId: accountBoxId, label: "card into account box" },
			{ paymentMethod: "cash", cashBoxId: expensesBoxId, label: "cash into expenses box" },
		];

		for (const item of rejectedCases) {
			const res = await app.inject({
				method: "POST",
				url: `/api/installments/tranches/${tr1.id}/pay`,
				headers: { ...headers, "idempotency-key": randomUUID() },
				payload: {
					paymentMethod: item.paymentMethod,
					cashBoxId: item.cashBoxId,
					amountPaidKopecks: 100_000,
				},
			});
			assert.equal(res.statusCode, 422, `${item.label}: expected 422, got ${res.statusCode} ${res.body}`);
			assert.equal(res.json().error, "CashBoxPaymentMethodMismatch", item.label);
		}

		await withFixtureTenant(ORG_ID, async (tx) => {
			const [mainAfter] = await tx
				.select({ balanceKopecks: cashBoxes.balanceKopecks })
				.from(cashBoxes)
				.where(and(eq(cashBoxes.id, mainBoxId), eq(cashBoxes.organizationId, ORG_ID)));
			assert.equal(mainAfter?.balanceKopecks, mainBefore, "Main cash box balance must stay untouched");

			const payRows = await tx
				.select()
				.from(payments)
				.where(
					and(
						eq(payments.organizationId, ORG_ID),
						eq(payments.installmentContractId, contractId),
					),
				);
			assert.equal(payRows.length, 0, "Rejected mismatches must create 0 payment rows");
		});
	});

	it("2. Rejects paymentMethod='card' without cashBoxId when cashless box is locked (never falls back to 'main')", async () => {
		const { contractId, tranches } = await createThreeMonthContract();
		const tr1 = tranches[0];
		assert.ok(tr1);

		await withFixtureTenant(ORG_ID, async (tx) => {
			await tx
				.update(cashBoxes)
				.set({ isLocked: true })
				.where(and(eq(cashBoxes.id, cashlessBoxId), eq(cashBoxes.organizationId, ORG_ID)));
		});

		try {
			const cardRes = await app.inject({
				method: "POST",
				url: `/api/installments/tranches/${tr1.id}/pay`,
				headers: { ...headers, "idempotency-key": randomUUID() },
				payload: {
					paymentMethod: "card",
					amountPaidKopecks: 100_000,
				},
			});
			assert.equal(cardRes.statusCode, 422, cardRes.body);
			assert.equal(cardRes.json().error, "NoCompatibleCashBox");

			const sbpRes = await app.inject({
				method: "POST",
				url: `/api/installments/tranches/${tr1.id}/pay`,
				headers: { ...headers, "idempotency-key": randomUUID() },
				payload: {
					paymentMethod: "sbp",
					amountPaidKopecks: 100_000,
				},
			});
			assert.equal(sbpRes.statusCode, 422, sbpRes.body);
			assert.equal(sbpRes.json().error, "NoCompatibleCashBox");

			await withFixtureTenant(ORG_ID, async (tx) => {
				const payRows = await tx
					.select()
					.from(payments)
					.where(
						and(
							eq(payments.organizationId, ORG_ID),
							eq(payments.installmentContractId, contractId),
						),
					);
				assert.equal(payRows.length, 0);
			});
		} finally {
			await withFixtureTenant(ORG_ID, async (tx) => {
				await tx
					.update(cashBoxes)
					.set({ isLocked: false })
					.where(and(eq(cashBoxes.id, cashlessBoxId), eq(cashBoxes.organizationId, ORG_ID)));
			});
		}
	});

	it("3. Records SBP via cashless box with method='online' & sbpKopecks when no sbp box exists, and prefers dedicated sbp box when present", async () => {
		const { tranches } = await createThreeMonthContract();
		const tr1 = tranches[0];
		const tr2 = tranches[1];
		const tr3 = tranches[2];
		assert.ok(tr1 && tr2 && tr3);

		// 3a. No dedicated sbp box yet -> uses cashless, records method="online" and sbpKopecks
		const sbpViaCashlessKey = randomUUID();
		const res1 = await app.inject({
			method: "POST",
			url: `/api/installments/tranches/${tr1.id}/pay`,
			headers: { ...headers, "idempotency-key": sbpViaCashlessKey },
			payload: {
				paymentMethod: "sbp",
				amountPaidKopecks: 200_000,
			},
		});
		assert.equal(res1.statusCode, 200, res1.body);
		assert.equal(res1.json().cashOperation.cashBoxId, cashlessBoxId, "SBP must hit cashless box, never main");
		assert.equal(res1.json().payment.method, "online");

		await withFixtureTenant(ORG_ID, async (tx) => {
			const [qRow] = await tx
				.select()
				.from(fiscalReceiptQueue)
				.where(
					and(
						eq(fiscalReceiptQueue.organizationId, ORG_ID),
						eq(fiscalReceiptQueue.clientMutationId, sbpViaCashlessKey),
					),
				);
			assert.ok(qRow);
			const payload = isRecord(qRow.payloadJson) ? qRow.payloadJson : {};
			assert.equal(payload.tag1008_customerContact, "+79990004980", "Receipt must carry real patient phone in tag1008");
			const payBreakdown = isRecord(payload.payments) ? payload.payments : {};
			assert.equal(Number(payBreakdown.sbpKopecks ?? 0), 200_000);
			assert.equal(Number(payBreakdown.electronicCardKopecks ?? 0), 0);
			assert.equal(Number(payBreakdown.cashKopecks ?? 0), 0);
		});

		// Verify replay with mismatched amount/cashBoxId/paymentMethod returns 409 IdempotencyKeyConflict
		const badReplayAmount = await app.inject({
			method: "POST",
			url: `/api/installments/tranches/${tr1.id}/pay`,
			headers: { ...headers, "idempotency-key": sbpViaCashlessKey },
			payload: {
				paymentMethod: "sbp",
				amountPaidKopecks: 250_000,
			},
		});
		assert.equal(badReplayAmount.statusCode, 409, badReplayAmount.body);
		assert.equal(badReplayAmount.json().error, "IdempotencyKeyConflict");

		const badReplayBox = await app.inject({
			method: "POST",
			url: `/api/installments/tranches/${tr1.id}/pay`,
			headers: { ...headers, "idempotency-key": sbpViaCashlessKey },
			payload: {
				cashBoxId: mainBoxId,
				amountPaidKopecks: 200_000,
			},
		});
		assert.equal(badReplayBox.statusCode, 409, badReplayBox.body);
		assert.equal(badReplayBox.json().error, "IdempotencyKeyConflict");

		const badReplayMethod = await app.inject({
			method: "POST",
			url: `/api/installments/tranches/${tr1.id}/pay`,
			headers: { ...headers, "idempotency-key": sbpViaCashlessKey },
			payload: {
				paymentMethod: "card",
				amountPaidKopecks: 200_000,
			},
		});
		assert.equal(badReplayMethod.statusCode, 409, badReplayMethod.body);
		assert.equal(badReplayMethod.json().error, "IdempotencyKeyConflict");

		// 3b. Dedicated sbp box added -> "sbp" picks sbp box, "card" rejects sbp box
		const sbpBoxId = fixtureUuid(NS, 99);
		await withFixtureTenant(ORG_ID, async (tx) => {
			await tx.insert(cashBoxes).values({
				id: sbpBoxId,
				organizationId: ORG_ID,
				name: "СБП",
				type: "sbp",
				isMain: false,
				isCashless: false,
				isLocked: false,
				balanceKopecks: 0n,
				displayOrder: 7,
			});
		});

		try {
			const cardIntoSbp = await app.inject({
				method: "POST",
				url: `/api/installments/tranches/${tr2.id}/pay`,
				headers: { ...headers, "idempotency-key": randomUUID() },
				payload: {
					paymentMethod: "card",
					cashBoxId: sbpBoxId,
					amountPaidKopecks: 150_000,
				},
			});
			assert.equal(cardIntoSbp.statusCode, 422, cardIntoSbp.body);
			assert.equal(cardIntoSbp.json().error, "CashBoxPaymentMethodMismatch");

			const sbpDedicated = await app.inject({
				method: "POST",
				url: `/api/installments/tranches/${tr2.id}/pay`,
				headers: { ...headers, "idempotency-key": randomUUID() },
				payload: {
					paymentMethod: "sbp",
					amountPaidKopecks: 150_000,
				},
			});
			assert.equal(sbpDedicated.statusCode, 200, sbpDedicated.body);
			assert.equal(sbpDedicated.json().cashOperation.cashBoxId, sbpBoxId);
			assert.equal(sbpDedicated.json().payment.method, "online");

			// 3c. Explicit card -> cashless, explicit cash -> main
			const cardKey = randomUUID();
			const cardRes = await app.inject({
				method: "POST",
				url: `/api/installments/tranches/${tr3.id}/pay`,
				headers: { ...headers, "idempotency-key": cardKey },
				payload: {
					paymentMethod: "card",
					cashBoxId: cashlessBoxId,
					amountPaidKopecks: 100_000,
				},
			});
			assert.equal(cardRes.statusCode, 200, cardRes.body);
			assert.equal(cardRes.json().payment.method, "card");

			const cashKey = randomUUID();
			const cashRes = await app.inject({
				method: "POST",
				url: `/api/installments/tranches/${tr3.id}/pay`,
				headers: { ...headers, "idempotency-key": cashKey },
				payload: {
					paymentMethod: "cash",
					cashBoxId: mainBoxId,
					amountPaidKopecks: 100_000,
				},
			});
			assert.equal(cashRes.statusCode, 200, cashRes.body);
			assert.equal(cashRes.json().payment.method, "cash");

			await withFixtureTenant(ORG_ID, async (tx) => {
				const [cardQ] = await tx
					.select()
					.from(fiscalReceiptQueue)
					.where(
						and(
							eq(fiscalReceiptQueue.organizationId, ORG_ID),
							eq(fiscalReceiptQueue.clientMutationId, cardKey),
						),
					);
				const cardPayload = cardQ && isRecord(cardQ.payloadJson) ? cardQ.payloadJson : {};
				const cardBreakdown = isRecord(cardPayload.payments) ? cardPayload.payments : {};
				assert.equal(Number(cardBreakdown.electronicCardKopecks ?? 0), 100_000);
				assert.equal(Number(cardBreakdown.cashKopecks ?? 0), 0);

				const [cashQ] = await tx
					.select()
					.from(fiscalReceiptQueue)
					.where(
						and(
							eq(fiscalReceiptQueue.organizationId, ORG_ID),
							eq(fiscalReceiptQueue.clientMutationId, cashKey),
						),
					);
				const cashPayload = cashQ && isRecord(cashQ.payloadJson) ? cashQ.payloadJson : {};
				const cashBreakdown = isRecord(cashPayload.payments) ? cashPayload.payments : {};
				assert.equal(Number(cashBreakdown.cashKopecks ?? 0), 100_000);
				assert.equal(Number(cashBreakdown.electronicCardKopecks ?? 0), 0);

				const [dbContract] = await tx
					.select()
					.from(installmentContracts)
					.where(eq(installmentContracts.organizationId, ORG_ID));
				assert.ok(dbContract);
			});
		} finally {
			await withFixtureTenant(ORG_ID, async (tx) => {
				await tx
					.update(cashBoxes)
					.set({ isLocked: true })
					.where(and(eq(cashBoxes.id, sbpBoxId), eq(cashBoxes.organizationId, ORG_ID)));
			});
		}
	});

	it("4. Pure helper matrix enforces exact cashbox compatibility rules", () => {
		assert.equal(normalizeInstallmentPaymentMethod("sbp"), "online");
		assert.equal(normalizeInstallmentPaymentMethod("card"), "card");
		assert.equal(normalizeInstallmentPaymentMethod("cash"), "cash");

		const makeBox = (type: string, isCashless: boolean): typeof cashBoxes.$inferSelect => ({
			id: randomUUID(),
			organizationId: ORG_ID,
			name: type,
			type,
			balanceKopecks: 0n,
			isMain: type === "main",
			isCashless,
			isLocked: false,
			kkmModel: null,
			kkmSerialNumber: null,
			kkmActive: false,
			branchId: null,
			displayOrder: 1,
			createdAt: new Date(),
			updatedAt: new Date(),
		});

		const main = makeBox("main", false);
		const cashless = makeBox("cashless", true);
		const sbp = makeBox("sbp", false);
		const dms = makeBox("dms", true);
		const account = makeBox("account", true);
		const expenses = makeBox("expenses", false);

		assert.equal(isCashBoxCompatibleWithPaymentMethod(main, "cash"), true);
		assert.equal(isCashBoxCompatibleWithPaymentMethod(main, "card"), false);
		assert.equal(isCashBoxCompatibleWithPaymentMethod(main, "sbp"), false);
		assert.equal(isCashBoxCompatibleWithPaymentMethod(cashless, "card"), true);
		assert.equal(isCashBoxCompatibleWithPaymentMethod(cashless, "sbp"), true);
		assert.equal(isCashBoxCompatibleWithPaymentMethod(cashless, "cash"), false);
		assert.equal(isCashBoxCompatibleWithPaymentMethod(sbp, "sbp"), true);
		assert.equal(isCashBoxCompatibleWithPaymentMethod(sbp, "online"), true);
		assert.equal(isCashBoxCompatibleWithPaymentMethod(sbp, "card"), false);
		assert.equal(isCashBoxCompatibleWithPaymentMethod(sbp, "cash"), false);
		for (const forbidden of [dms, account, expenses]) {
			assert.equal(isCashBoxCompatibleWithPaymentMethod(forbidden, "cash"), false);
			assert.equal(isCashBoxCompatibleWithPaymentMethod(forbidden, "card"), false);
			assert.equal(isCashBoxCompatibleWithPaymentMethod(forbidden, "sbp"), false);
		}
	});

	it("5. Audit33-RO #12: enforces operatorId=session, rejects conflicting amounts & ignored body keys, preserves partial paidAt/cashOperationId, writes audit, and applies Art.149 VAT for pure medical invoice", async () => {
		const medicalInvoiceId = fixtureUuid(NS, 70);
		await withFixtureTenant(ORG_ID, async (tx) => {
			await upsertClinicTaxProfileInTx(tx, ORG_ID, {
				taxSystem: "usn_income",
				usnVatRegime: "usn_5",
				medicalVatExempt: true,
				retailDefaultVatRate: "vat_5",
				effectiveFrom: "2026-01-01",
			});
			await tx.insert(patientInvoices).values({
				id: medicalInvoiceId,
				organizationId: ORG_ID,
				patientId: PATIENT_ID,
				totalPriceKopecks: 3_000_000n,
				status: "issued",
			});
			await tx.insert(invoiceItems).values({
				organizationId: ORG_ID,
				invoiceId: medicalInvoiceId,
				name: "Ортодонтическая активация",
				quantity: "1",
				unitPriceKopecks: 3_000_000n,
				totalPriceKopecks: 3_000_000n,
				fiscalCategory: "medical_service",
			});
		});

		const createRes = await app.inject({
			method: "POST",
			url: "/api/installments",
			headers: { ...headers, "idempotency-key": randomUUID() },
			payload: {
				patientId: PATIENT_ID,
				invoiceId: medicalInvoiceId,
				totalAmountRub: 30000,
				downPaymentRub: 0,
				monthsCount: 3,
			},
		});
		assert.equal(createRes.statusCode, 201, createRes.body);
		const tranches = createRes.json().tranches;
		assert.ok(Array.isArray(tranches) && tranches.length > 0);
		const tr1Id = String(tranches[0].id);

		// Spoofed operatorId -> 403 OperatorMismatch
		const spoofRes = await app.inject({
			method: "POST",
			url: `/api/installments/tranches/${tr1Id}/pay`,
			headers: { ...headers, "idempotency-key": randomUUID() },
			payload: {
				operatorId: randomUUID(),
				paymentMethod: "card",
				amountPaidKopecks: 100_000,
			},
		});
		assert.equal(spoofRes.statusCode, 403, spoofRes.body);
		assert.equal(spoofRes.json().error, "OperatorMismatch");

		// Conflicting amountPaidKopecks vs amountRub -> 400 AmountConflict
		const conflictAmtRes = await app.inject({
			method: "POST",
			url: `/api/installments/tranches/${tr1Id}/pay`,
			headers: { ...headers, "idempotency-key": randomUUID() },
			payload: {
				amountPaidKopecks: 100_000,
				amountRub: 2000,
			},
		});
		assert.equal(conflictAmtRes.statusCode, 400, conflictAmtRes.body);
		assert.equal(conflictAmtRes.json().error, "AmountConflict");

		// Ignored body clientMutationId rejected by strict schema -> 400
		const strictRes = await app.inject({
			method: "POST",
			url: `/api/installments/tranches/${tr1Id}/pay`,
			headers: { ...headers, "idempotency-key": randomUUID() },
			payload: {
				amountPaidKopecks: 100_000,
				clientMutationId: randomUUID(),
			},
		});
		assert.equal(strictRes.statusCode, 400, strictRes.body);

		// Partial payment 4 000 RUB on 10 000 RUB tranche
		const part1Key = randomUUID();
		const part1Res = await app.inject({
			method: "POST",
			url: `/api/installments/tranches/${tr1Id}/pay`,
			headers: { ...headers, "idempotency-key": part1Key },
			payload: {
				paymentMethod: "card",
				amountPaidKopecks: 400_000,
			},
		});
		assert.equal(part1Res.statusCode, 200, part1Res.body);
		const firstOpId = String(part1Res.json().cashOperation.id);
		const part1PayId = String(part1Res.json().payment.id);
		assert.equal(part1Res.json().tranche.isPaid, false);
		assert.equal(part1Res.json().tranche.paidAt, null, "Partial payment must NOT stamp paidAt");
		assert.equal(part1Res.json().tranche.cashOperationId, firstOpId);

		// Second partial payment closing remaining 6 000 RUB keeps first cashOperationId & sets paidAt
		const part2Key = randomUUID();
		const part2Res = await app.inject({
			method: "POST",
			url: `/api/installments/tranches/${tr1Id}/pay`,
			headers: { ...headers, "idempotency-key": part2Key },
			payload: {
				paymentMethod: "card",
				amountPaidKopecks: 600_000,
			},
		});
		assert.equal(part2Res.statusCode, 200, part2Res.body);
		assert.equal(part2Res.json().tranche.isPaid, true);
		assert.ok(part2Res.json().tranche.paidAt, "Full payment must stamp paidAt");
		assert.equal(part2Res.json().tranche.cashOperationId, firstOpId, "First cashOperationId must be preserved");

		await withFixtureTenant(ORG_ID, async (tx) => {
			// Verify Art. 149 NK RF vat_none (tag 1199 = 6) on pure medical invoice under usn_5
			const [qRow] = await tx
				.select()
				.from(fiscalReceiptQueue)
				.where(
					and(
						eq(fiscalReceiptQueue.organizationId, ORG_ID),
						eq(fiscalReceiptQueue.clientMutationId, part1Key),
					),
				);
			assert.ok(qRow);
			const payload = isRecord(qRow.payloadJson) ? qRow.payloadJson : {};
			const items = Array.isArray(payload.items) ? payload.items : [];
			const item0 = isRecord(items[0]) ? items[0] : {};
			assert.equal(item0.tag1199_vatRate, 6, "Pure medical invoice under usn_5 must use vat_none (6), not vat_5_105");

			// Verify audit event written atomically
			const [auditRow] = await tx
				.select()
				.from(auditEvents)
				.where(
					and(
						eq(auditEvents.organizationId, ORG_ID),
						eq(auditEvents.entityId, part1PayId),
					),
				);
			assert.ok(auditRow, "Installment tranche payment must write audit_events row");
			assert.equal(auditRow.action, "installment_tranche_pay");
			assert.equal(auditRow.actorUserId, USER_ID);

			const [dbTr] = await tx
				.select()
				.from(installmentTranches)
				.where(eq(installmentTranches.id, tr1Id));
			assert.equal(dbTr?.cashOperationId, firstOpId);
		});
	});
});
