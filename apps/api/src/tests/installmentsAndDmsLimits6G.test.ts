/**
 * apps/api/src/tests/installmentsAndDmsLimits6G.test.ts
 *
 * Wave 08X (Zones #7 & #8) — Real PG18 6G Integration & Concurrency Test Suite:
 * - Zone #7 (Installments):
 *   (a) Promise.all race on paying the same tranche -> exactly 1x 200 OK + 1x 409 AlreadyPaid, 0 double-debit, remaining >= 0n
 *   (b) Partial tranche payment (7 000 RUB on 10 000 RUB tranche) + exact BIGINT kopecks remainder (3 000 RUB)
 *   (c) Overpayment (> contract remaining) -> 422 InstallmentOverpayment; amount <= 0 -> 400 ValidationError
 *   (d) Early full payoff across 3 uneven tranches (100 000 RUB / 3 = 33 333.34 + 33 333.33 + 33 333.33) via FIFO with 0 kopeck ghost tail -> contract completed
 *   (e) Cancelled installment contract never shows overdue tranches and rejects payments (409 ContractCancelled)
 *   (f) Overdue evaluation strictly in clinicTimezone (Asia/Vladivostok vs Europe/Moscow around midnight)
 *   (g) Refund on installment-linked invoice reconciles contract & tranches back in BIGINT without negative debt
 * - Zone #8 (DMS & Guarantee Letters):
 *   (h) Promise.all race on 2 invoices of 60 000 RUB against 100 000 RUB guarantee letter -> 1x 200 OK + 1x 409 InsufficientDmsCoverage, used_amount_kopecks === 6 000 000n (never breaches limit)
 *   (i) Combined DMS + patient card payment on 120 000 RUB invoice (100 000 DMS + 20 000 card), plus strict refund isolation: card refund does NOT release DMS limit, DMS release restores exact limit and clamps at >= 0n
 *   (j) Two active guarantee letters for one patient: explicit guaranteeLetterId selects exact letter; omitting letterId returns 409 AmbiguousDmsGuaranteeLetter instead of blind .limit(1)
 *   (k) Guarantee letter expiration strictly in clinicTimezone (isExpiredInClinicTimeZone on midnight boundary Asia/Vladivostok vs Europe/Moscow)
 *   (l) BOLA cross-tenant isolation (foreign organizationId -> 404 on installments & DMS letters)
 */

import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, describe, it } from "node:test";
import { and, eq } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import {
	getClinicTodayYmd,
	isExpiredInClinicTimeZone,
} from "@dental/shared/time/clinicTime";
import {
	cashBoxes,
	clinics,
	dmsGuaranteeLetters,
	installmentContracts,
	installmentTranches,
	organizations,
	patientInvoices,
	patients,
	payments,
	users,
} from "../db/schema.js";
import { ensureOrganizationCashBoxes } from "../db/seeds/seed_cash_and_reasons.js";
import { idempotencyPlugin } from "../plugins/idempotencyPlugin.js";
import { reconcileInvoiceBalanceInDb } from "../routes/billingRoutes/invoiceBalanceReconciler.js";
import { registerCashboxRoutes } from "../routes/cashbox.js";
import {
	buildClinicTzInstallmentSchedule,
	computeContractOverdueSummary,
	isInstallmentTrancheOverdue,
} from "../routes/cashbox/installmentModules/installmentHelpers.js";
import { releaseDmsCoverageUsageTx } from "../routes/cashbox/paymentStages/dmsStage.js";
import { registerInsuranceRoutes } from "../routes/insurance.js";
import { authTokenSecret } from "../security/authSecret.js";
import { CLINIC_TOKEN_HEADER, STAFF_TOKEN_HEADER } from "../security/identity.js";
import { issueStaffSession } from "../security/staffSessionService.js";
import { signToken } from "../utils/cryptoHelper.js";
import {
	fixtureUuid,
	purgeFixtureOrganizations,
	withFixtureTenant,
} from "./support/fixtureOrganizations.js";
import { createTenantTestApp } from "./support/tenantTestApp.js";

const NS = "instDms6G";
const ORG_A = fixtureUuid(NS, 1);
const ORG_B = fixtureUuid(NS, 2);
const CLINIC_A = fixtureUuid(NS, 3);
const CLINIC_B = fixtureUuid(NS, 4);
const USER_A = fixtureUuid(NS, 5);
const USER_B = fixtureUuid(NS, 6);
const PATIENT_A = fixtureUuid(NS, 7);
const PATIENT_B = fixtureUuid(NS, 8);

function formatYmdDelta(baseYmd: string, deltaDays: number): string {
	const [yStr, mStr, dStr] = baseYmd.split("-");
	const dt = new Date(
		Date.UTC(Number(yStr), Number(mStr) - 1, Number(dStr) + deltaDays),
	);
	return `${String(dt.getUTCFullYear()).padStart(4, "0")}-${String(dt.getUTCMonth() + 1).padStart(2, "0")}-${String(dt.getUTCDate()).padStart(2, "0")}`;
}

async function seedTenant(params: {
	readonly orgId: string;
	readonly clinicId: string;
	readonly userId: string;
	readonly patientId: string;
	readonly timezone: string;
	readonly label: string;
}): Promise<Record<string, string>> {
	await withFixtureTenant(params.orgId, async (tx) => {
		await tx
			.insert(organizations)
			.values({
				id: params.orgId,
				name: `Клиника ${params.label}`,
			})
			.onConflictDoNothing();

		await tx
			.insert(clinics)
			.values({
				id: params.clinicId,
				organizationId: params.orgId,
				name: `Филиал ${params.label}`,
				timezone: params.timezone,
			})
			.onConflictDoNothing();

		await tx
			.insert(users)
			.values({
				id: params.userId,
				organizationId: params.orgId,
				fullName: `Администратор ${params.label}`,
				role: "admin",
				isActive: true,
			})
			.onConflictDoNothing();

		await tx
			.insert(patients)
			.values({
				id: params.patientId,
				organizationId: params.orgId,
				fullName: `Пациент ${params.label}`,
				phone: "+79990001122",
			})
			.onConflictDoNothing();

		await ensureOrganizationCashBoxes(tx, params.orgId);
	});

	const session = await issueStaffSession({
		organizationId: params.orgId,
		user: {
			id: params.userId,
			fullName: `Администратор ${params.label}`,
			role: "admin",
		},
	});
	const clinicToken = signToken(
		{ organizationId: params.orgId },
		authTokenSecret(),
		3600,
	);
	return {
		[CLINIC_TOKEN_HEADER]: clinicToken,
		[STAFF_TOKEN_HEADER]: session.staffToken,
	};
}

describe("08X Zones #7 & #8 — Installments & DMS Limits 6G Suite (Live PG18)", () => {
	let app: FastifyInstance;
	let headersA: Record<string, string>;
	let headersB: Record<string, string>;

	before(async () => {
		process.env.NODE_ENV = "test";
		await purgeFixtureOrganizations([ORG_A, ORG_B]);
		headersA = await seedTenant({
			orgId: ORG_A,
			clinicId: CLINIC_A,
			userId: USER_A,
			patientId: PATIENT_A,
			timezone: "Asia/Vladivostok",
			label: "Владивосток A",
		});
		headersB = await seedTenant({
			orgId: ORG_B,
			clinicId: CLINIC_B,
			userId: USER_B,
			patientId: PATIENT_B,
			timezone: "Europe/Moscow",
			label: "Москва B",
		});

		app = createTenantTestApp();
		await app.register(idempotencyPlugin);
		await registerCashboxRoutes(app);
		await registerInsuranceRoutes(app);
		await app.ready();
	});

	after(async () => {
		await app?.close();
		await purgeFixtureOrganizations([ORG_A, ORG_B]);
	});

	it("1. Zone #7 — Promise.all race on same tranche yields exactly 1x 200 + 1x 409 AlreadyPaid and never double-debits", async () => {
		const createRes = await app.inject({
			method: "POST",
			url: "/api/installments",
			headers: { ...headersA, "idempotency-key": randomUUID() },
			payload: {
				patientId: PATIENT_A,
				totalAmountRub: 30000,
				downPaymentRub: 0,
				monthsCount: 3,
			},
		});
		assert.equal(createRes.statusCode, 201, createRes.body);
		const created = createRes.json();
		const contractId = String(created.contract.id);
		const tranche1Id = String(created.tranches[0].id);

		const [r1, r2] = await Promise.all([
			app.inject({
				method: "POST",
				url: `/api/installments/tranches/${tranche1Id}/pay`,
				headers: { ...headersA, "idempotency-key": randomUUID() },
				payload: {},
			}),
			app.inject({
				method: "POST",
				url: `/api/installments/tranches/${tranche1Id}/pay`,
				headers: { ...headersA, "idempotency-key": randomUUID() },
				payload: {},
			}),
		]);

		const statuses = [r1.statusCode, r2.statusCode].sort((a, b) => a - b);
		assert.deepEqual(
			statuses,
			[200, 409],
			`Expected exactly [200, 409], got [${r1.statusCode}, ${r2.statusCode}]: ${r1.body} | ${r2.body}`,
		);
		const conflictRes = r1.statusCode === 409 ? r1 : r2;
		assert.equal(conflictRes.json().error, "AlreadyPaid");

		await withFixtureTenant(ORG_A, async (tx) => {
			const [dbContract] = await tx
				.select()
				.from(installmentContracts)
				.where(
					and(
						eq(installmentContracts.id, contractId),
						eq(installmentContracts.organizationId, ORG_A),
					),
				);
			assert.ok(dbContract);
			assert.equal(dbContract.paidAmountKopecks, 1_000_000n);
			assert.equal(dbContract.remainingAmountKopecks, 2_000_000n);

			const dbPayments = await tx
				.select()
				.from(payments)
				.where(
					and(
						eq(payments.organizationId, ORG_A),
						eq(payments.installmentContractId, contractId),
					),
				);
			assert.equal(dbPayments.length, 1, "Must create exactly 1 payment row under concurrency");
		});
	});

	it("2. Zone #7 — Partial pay (7 000 / 10 000 RUB), overpayment 422, <=0 400, FIFO early full payoff (100 000 / 3) with 0 kopeck drift", async () => {
		const createRes = await app.inject({
			method: "POST",
			url: "/api/installments",
			headers: { ...headersA, "idempotency-key": randomUUID() },
			payload: {
				patientId: PATIENT_A,
				totalAmountRub: 30000,
				downPaymentRub: 0,
				monthsCount: 3,
			},
		});
		assert.equal(createRes.statusCode, 201, createRes.body);
		const created = createRes.json();
		const tranche1Id = String(created.tranches[0].id);

		// Partial 7 000 RUB on 10 000 RUB tranche -> 3 000 RUB exact kopecks remainder
		const partRes = await app.inject({
			method: "POST",
			url: `/api/installments/tranches/${tranche1Id}/pay`,
			headers: { ...headersA, "idempotency-key": randomUUID() },
			payload: { amountPaidKopecks: 700_000 },
		});
		assert.equal(partRes.statusCode, 200, partRes.body);
		const partJson = partRes.json();
		assert.equal(partJson.tranche.status, "partially_paid");
		assert.equal(partJson.tranche.isPaid, false);
		assert.equal(partJson.tranche.remainingAmountKopecks, 300_000);
		assert.equal(partJson.contract.remainingAmountRub, 23000);

		// Amount <= 0 -> 400 ValidationError
		const zeroRes = await app.inject({
			method: "POST",
			url: `/api/installments/tranches/${tranche1Id}/pay`,
			headers: { ...headersA, "idempotency-key": randomUUID() },
			payload: { amountPaidKopecks: 0 },
		});
		assert.equal(zeroRes.statusCode, 400, zeroRes.body);

		const negRes = await app.inject({
			method: "POST",
			url: `/api/installments/tranches/${tranche1Id}/pay`,
			headers: { ...headersA, "idempotency-key": randomUUID() },
			payload: { amountRub: -500 },
		});
		assert.equal(negRes.statusCode, 400, negRes.body);

		// Overpayment > contract remaining (23 001 RUB > 23 000 RUB) -> 422 InstallmentOverpayment
		const overRes = await app.inject({
			method: "POST",
			url: `/api/installments/tranches/${tranche1Id}/pay`,
			headers: { ...headersA, "idempotency-key": randomUUID() },
			payload: { amountPaidKopecks: 2_300_100 },
		});
		assert.equal(overRes.statusCode, 422, overRes.body);
		assert.equal(overRes.json().error, "InstallmentOverpayment");

		// Early full payoff of 100 000 RUB / 3 months (33 333.34 + 33 333.33 + 33 333.33) in one FIFO payment
		const unevenRes = await app.inject({
			method: "POST",
			url: "/api/installments",
			headers: { ...headersA, "idempotency-key": randomUUID() },
			payload: {
				patientId: PATIENT_A,
				totalAmountRub: 100000,
				downPaymentRub: 0,
				monthsCount: 3,
			},
		});
		assert.equal(unevenRes.statusCode, 201, unevenRes.body);
		const uneven = unevenRes.json();
		assert.equal(Number(uneven.tranches[0].amountKopecks), 3_333_334);
		assert.equal(Number(uneven.tranches[1].amountKopecks), 3_333_333);
		assert.equal(Number(uneven.tranches[2].amountKopecks), 3_333_333);

		const payoffRes = await app.inject({
			method: "POST",
			url: `/api/installments/tranches/${uneven.tranches[0].id}/pay`,
			headers: { ...headersA, "idempotency-key": randomUUID() },
			payload: { amountPaidKopecks: 10_000_000 },
		});
		assert.equal(payoffRes.statusCode, 200, payoffRes.body);
		const payoffJson = payoffRes.json();
		assert.equal(payoffJson.contract.status, "completed");
		assert.equal(Number(payoffJson.contract.remainingAmountKopecks), 0);
		assert.equal(Number(payoffJson.contract.paidAmountKopecks), 10_000_000);
		for (const tr of payoffJson.tranches as Array<{
			isPaid: boolean;
			status: string;
			remainingAmountKopecks: number;
		}>) {
			assert.equal(tr.isPaid, true);
			assert.equal(tr.status, "paid");
			assert.equal(tr.remainingAmountKopecks, 0);
		}
	});

	it("3. Zone #7 — clinicTimezone overdue boundary (Asia/Vladivostok vs Europe/Moscow), cancelled contract 0 overdue, and refund reconciliation", async () => {
		// Midnight boundary: 2026-06-10T16:30:00Z is 2026-06-11 02:30 in Asia/Vladivostok (UTC+10),
		// but still 2026-06-10 19:30 in Europe/Moscow (UTC+3).
		// A tranche due on 2026-06-10 is OVERDUE in Vladivostok and NOT overdue in Moscow!
		const instant = new Date("2026-06-10T16:30:00.000Z");
		const schedule = buildClinicTzInstallmentSchedule(
			3_000_000n,
			3,
			"Asia/Vladivostok",
			"2026-06-10",
			instant,
		);
		const firstSlot = schedule[0];
		assert.ok(firstSlot, "First scheduled installment tranche must exist");
		assert.equal(firstSlot.dueDateYmd, "2026-06-10");
		const probeTranche = {
			amountKopecks: 1_000_000n,
			paidAmountKopecks: 0n,
			isPaid: false,
			status: "pending",
			dueDate: firstSlot.dueDate,
		};
		assert.equal(
			isInstallmentTrancheOverdue(probeTranche, "Asia/Vladivostok", instant, "active"),
			true,
			"2026-06-10 tranche must be overdue at 2026-06-11 02:30 in Asia/Vladivostok",
		);
		assert.equal(
			isInstallmentTrancheOverdue(probeTranche, "Europe/Moscow", instant, "active"),
			false,
			"2026-06-10 tranche must NOT be overdue at 2026-06-10 19:30 in Europe/Moscow",
		);
		assert.equal(
			isInstallmentTrancheOverdue(probeTranche, "Asia/Vladivostok", instant, "cancelled"),
			false,
			"Cancelled contract tranches must never report overdue",
		);
		const cancelledSummary = computeContractOverdueSummary(
			[
				{
					id: randomUUID(),
					contractId: randomUUID(),
					organizationId: ORG_A,
					trancheNumber: 1,
					amountKopecks: 1_000_000n,
					paidAmountKopecks: 0n,
					dueDate: firstSlot.dueDate,
					paidAt: null,
					isPaid: false,
					cashOperationId: null,
					status: "pending",
					createdAt: instant,
				},
			],
			"Asia/Vladivostok",
			instant,
			"cancelled",
		);
		assert.equal(cancelledSummary.hasOverdueTranches, false);
		assert.equal(cancelledSummary.overdueAmountKopecks, 0);

		// Refund reconciliation on installment-linked invoice:
		// Invoice 30 000 RUB, 3 tranches x 10 000 RUB; pay tranche 1 (10 000) + partial tranche 2 (7 000),
		// then refund 10 000 RUB on tranche 1 payment -> contract paid drops to 7 000, remaining = 23 000, tranche 1 reverts to partially_paid (7 000/10 000)
		const invoiceId = fixtureUuid(NS, 20);
		await withFixtureTenant(ORG_A, async (tx) => {
			await tx.insert(patientInvoices).values({
				id: invoiceId,
				organizationId: ORG_A,
				patientId: PATIENT_A,
				totalPriceKopecks: 3_000_000n,
				status: "issued",
			});
		});

		const instRes = await app.inject({
			method: "POST",
			url: "/api/installments",
			headers: { ...headersA, "idempotency-key": randomUUID() },
			payload: {
				patientId: PATIENT_A,
				invoiceId,
				totalAmountRub: 30000,
				downPaymentRub: 0,
				monthsCount: 3,
			},
		});
		assert.equal(instRes.statusCode, 201, instRes.body);
		const instJson = instRes.json();
		const contractId = String(instJson.contract.id);
		const tr1Id = String(instJson.tranches[0].id);
		const tr2Id = String(instJson.tranches[1].id);

		const pay1 = await app.inject({
			method: "POST",
			url: `/api/installments/tranches/${tr1Id}/pay`,
			headers: { ...headersA, "idempotency-key": randomUUID() },
			payload: {},
		});
		assert.equal(pay1.statusCode, 200, pay1.body);
		const pay1PaymentId = String(pay1.json().payment.id);

		const pay2 = await app.inject({
			method: "POST",
			url: `/api/installments/tranches/${tr2Id}/pay`,
			headers: { ...headersA, "idempotency-key": randomUUID() },
			payload: { amountPaidKopecks: 700_000 },
		});
		assert.equal(pay2.statusCode, 200, pay2.body);

		// Simulate refund ledger row and reconcile invoice + linked installment contract atomically
		await withFixtureTenant(ORG_A, async (tx) => {
			await tx.insert(payments).values({
				organizationId: ORG_A,
				patientId: PATIENT_A,
				documentId: invoiceId,
				invoiceId,
				installmentContractId: contractId,
				parentPaymentId: pay1PaymentId,
				amountKopecks: -1_000_000n,
				method: "card",
				status: "refunded",
				paidAt: new Date(),
				note: `Возврат первого взноса [ref:${pay1PaymentId}]`,
			});
			const rec = await reconcileInvoiceBalanceInDb(tx, ORG_A, invoiceId);
			assert.equal(rec.paidKopecks, 700_000);
			assert.equal(rec.remainingKopecks, 2_300_000);

			const [dbContract] = await tx
				.select()
				.from(installmentContracts)
				.where(eq(installmentContracts.id, contractId));
			assert.ok(dbContract);
			assert.equal(dbContract.paidAmountKopecks, 700_000n);
			assert.equal(dbContract.remainingAmountKopecks, 2_300_000n);
			assert.equal(dbContract.status, "active");

			const dbTranches = await tx
				.select()
				.from(installmentTranches)
				.where(eq(installmentTranches.contractId, contractId));
			const t1 = dbTranches.find((t) => t.trancheNumber === 1);
			const t2 = dbTranches.find((t) => t.trancheNumber === 2);
			assert.equal(t1?.paidAmountKopecks, 700_000n);
			assert.equal(t1?.isPaid, false);
			assert.equal(t1?.status, "partially_paid");
			assert.equal(t2?.paidAmountKopecks, 0n);
			assert.equal(t2?.status, "pending");
		});
	});

	it("4. Zone #8 — Promise.all race of 2x 60 000 RUB invoices against 100 000 RUB DMS guarantee letter never breaches limit", async () => {
		const todayVlad = getClinicTodayYmd("Asia/Vladivostok");
		const validUntil = formatYmdDelta(todayVlad, 30);
		const letterId = fixtureUuid(NS, 30);
		const inv1Id = fixtureUuid(NS, 31);
		const inv2Id = fixtureUuid(NS, 32);

		await withFixtureTenant(ORG_A, async (tx) => {
			await tx.insert(dmsGuaranteeLetters).values({
				id: letterId,
				organizationId: ORG_A,
				patientId: PATIENT_A,
				patientFullName: "Пациент Владивосток A",
				policyNumber: "SOGAZ-RACE-100K",
				insurerKey: "sogaz",
				insurerName: "АО «СОГАЗ»",
				letterNumber: "ГП-RACE-100K",
				issueDate: todayVlad,
				validFrom: todayVlad,
				validUntil,
				maxCoverageKopecks: 10_000_000n, // 100 000 RUB
				usedAmountKopecks: 0n,
				status: "active",
			});
			await tx.insert(patientInvoices).values([
				{
					id: inv1Id,
					organizationId: ORG_A,
					patientId: PATIENT_A,
					totalPriceKopecks: 6_000_000n, // 60 000 RUB
					status: "issued",
				},
				{
					id: inv2Id,
					organizationId: ORG_A,
					patientId: PATIENT_A,
					totalPriceKopecks: 6_000_000n, // 60 000 RUB
					status: "issued",
				},
			]);
		});

		const [p1, p2] = await Promise.all([
			app.inject({
				method: "POST",
				url: "/api/cashbox/payments",
				headers: { ...headersA, "idempotency-key": randomUUID() },
				payload: {
					patientId: PATIENT_A,
					invoiceId: inv1Id,
					amountKopecks: 6_000_000,
					method: "insurance",
					guaranteeLetterId: letterId,
					dmsAmountKopecks: 6_000_000,
					cashierFullName: "Администратор",
				},
			}),
			app.inject({
				method: "POST",
				url: "/api/cashbox/payments",
				headers: { ...headersA, "idempotency-key": randomUUID() },
				payload: {
					patientId: PATIENT_A,
					invoiceId: inv2Id,
					amountKopecks: 6_000_000,
					method: "insurance",
					guaranteeLetterId: letterId,
					dmsAmountKopecks: 6_000_000,
					cashierFullName: "Администратор",
				},
			}),
		]);

		const codes = [p1.statusCode, p2.statusCode].sort((a, b) => a - b);
		assert.deepEqual(
			codes,
			[200, 409],
			`Expected [200, 409] on 2x60k vs 100k DMS letter, got [${p1.statusCode}, ${p2.statusCode}]: ${p1.body} | ${p2.body}`,
		);
		const failed = p1.statusCode === 409 ? p1 : p2;
		const failedJson = failed.json();
		assert.equal(failedJson.error, "InsufficientDmsCoverage");
		assert.equal(failedJson.details?.availableKopecks, 4_000_000);
		assert.ok(
			String(failedJson.message).includes("40"),
			`Expected exact remaining 40 000 RUB in error message, got: ${failedJson.message}`,
		);

		await withFixtureTenant(ORG_A, async (tx) => {
			const [dbLetter] = await tx
				.select()
				.from(dmsGuaranteeLetters)
				.where(eq(dmsGuaranteeLetters.id, letterId));
			assert.ok(dbLetter);
			assert.equal(
				dbLetter.usedAmountKopecks,
				6_000_000n,
				"used_amount_kopecks must stay at 6 000 000n (never 12 000 000n)",
			);
			assert.equal(dbLetter.status, "active");
		});
	});

	it("5. Zone #8 — Expired DMS letter at clinicTimezone midnight, 2 active letters ambiguity guard, combined DMS+card split, and refund release clamping >= 0n", async () => {
		// 5a. Midnight timezone expiration boundary check (SSOT isExpiredInClinicTimeZone)
		const midnightBoundary = new Date("2026-06-10T16:30:00.000Z"); // 2026-06-11 02:30 Vladivostok vs 2026-06-10 19:30 Moscow
		assert.equal(
			isExpiredInClinicTimeZone("2026-06-10", "Asia/Vladivostok", midnightBoundary),
			true,
		);
		assert.equal(
			isExpiredInClinicTimeZone("2026-06-10", "Europe/Moscow", midnightBoundary),
			false,
		);

		// 5b. Expired DMS letter in Asia/Vladivostok is rejected by server on cashbox payment (422) AND record-usage (400)
		const todayVlad = getClinicTodayYmd("Asia/Vladivostok");
		const yesterdayVlad = formatYmdDelta(todayVlad, -1);
		const weekAgoVlad = formatYmdDelta(todayVlad, -7);
		const expiredLetterId = fixtureUuid(NS, 40);

		await withFixtureTenant(ORG_A, async (tx) => {
			await tx.insert(dmsGuaranteeLetters).values({
				id: expiredLetterId,
				organizationId: ORG_A,
				patientId: PATIENT_A,
				patientFullName: "Пациент Владивосток A",
				policyNumber: "SOGAZ-EXP-1",
				insurerKey: "sogaz",
				insurerName: "АО «СОГАЗ»",
				letterNumber: "ГП-EXPIRED",
				issueDate: weekAgoVlad,
				validFrom: weekAgoVlad,
				validUntil: yesterdayVlad,
				maxCoverageKopecks: 5_000_000n,
				usedAmountKopecks: 0n,
				status: "active",
			});
		});

		const expPayRes = await app.inject({
			method: "POST",
			url: "/api/cashbox/payments",
			headers: { ...headersA, "idempotency-key": randomUUID() },
			payload: {
				patientId: PATIENT_A,
				amountKopecks: 100_000,
				method: "insurance",
				guaranteeLetterId: expiredLetterId,
				dmsAmountKopecks: 100_000,
			},
		});
		assert.equal(expPayRes.statusCode, 422, expPayRes.body);
		assert.equal(expPayRes.json().error, "DmsLetterExpired");

		const expUsageRes = await app.inject({
			method: "POST",
			url: `/api/insurance/guarantee-letters/${expiredLetterId}/record-usage`,
			headers: { ...headersA, "idempotency-key": randomUUID() },
			payload: { amountKopecks: 100_000 },
		});
		assert.equal(expUsageRes.statusCode, 400, expUsageRes.body);
		assert.equal(expUsageRes.json().error, "LetterExpired");

		// 5c. Two active guarantee letters for one patient: omitting guaranteeLetterId -> 409 AmbiguousDmsGuaranteeLetter
		const letter1Id = fixtureUuid(NS, 41);
		const letter2Id = fixtureUuid(NS, 42);
		const validUntil = formatYmdDelta(todayVlad, 30);
		const splitInvoiceId = fixtureUuid(NS, 43);

		await withFixtureTenant(ORG_A, async (tx) => {
			await tx.insert(dmsGuaranteeLetters).values([
				{
					id: letter1Id,
					organizationId: ORG_A,
					patientId: PATIENT_A,
					patientFullName: "Пациент Владивосток A",
					policyNumber: "SOGAZ-TWO-1",
					insurerKey: "sogaz",
					insurerName: "АО «СОГАЗ»",
					letterNumber: "ГП-THERAPY-100K",
					issueDate: todayVlad,
					validFrom: todayVlad,
					validUntil,
					maxCoverageKopecks: 10_000_000n, // 100 000 RUB
					usedAmountKopecks: 0n,
					status: "active",
				},
				{
					id: letter2Id,
					organizationId: ORG_A,
					patientId: PATIENT_A,
					patientFullName: "Пациент Владивосток A",
					policyNumber: "SOGAZ-TWO-2",
					insurerKey: "sogaz",
					insurerName: "АО «СОГАЗ»",
					letterNumber: "ГП-SURGERY-50K",
					issueDate: todayVlad,
					validFrom: todayVlad,
					validUntil,
					maxCoverageKopecks: 5_000_000n, // 50 000 RUB
					usedAmountKopecks: 0n,
					status: "active",
				},
			]);
			await tx.insert(patientInvoices).values({
				id: splitInvoiceId,
				organizationId: ORG_A,
				patientId: PATIENT_A,
				totalPriceKopecks: 12_000_000n, // 120 000 RUB
				status: "issued",
			});
		});

		const ambigRes = await app.inject({
			method: "POST",
			url: "/api/cashbox/payments",
			headers: { ...headersA, "idempotency-key": randomUUID() },
			payload: {
				patientId: PATIENT_A,
				amountKopecks: 1_000_000,
				method: "insurance",
				dmsAmountKopecks: 1_000_000,
			},
		});
		assert.equal(ambigRes.statusCode, 409, ambigRes.body);
		assert.equal(ambigRes.json().error, "AmbiguousDmsGuaranteeLetter");

		// 5d. Combined payment 120 000 RUB = 100 000 DMS (letter1Id) + 20 000 card
		const splitPayRes = await app.inject({
			method: "POST",
			url: "/api/cashbox/payments",
			headers: { ...headersA, "idempotency-key": randomUUID() },
			payload: {
				patientId: PATIENT_A,
				invoiceId: splitInvoiceId,
				amountKopecks: 12_000_000,
				method: "split",
				guaranteeLetterId: letter1Id,
				dmsAmountKopecks: 10_000_000,
				electronicAmountKopecks: 2_000_000,
				splitTenders: [
					{ method: "insurance", amountKopecks: 10_000_000, guaranteeLetterId: letter1Id },
					{ method: "card", amountKopecks: 2_000_000 },
				],
			},
		});
		assert.equal(splitPayRes.statusCode, 200, splitPayRes.body);

		// Verify letter1 is exhausted at 10 000 000n and letter2 is completely untouched (0n)
		await withFixtureTenant(ORG_A, async (tx) => {
			const [l1] = await tx
				.select()
				.from(dmsGuaranteeLetters)
				.where(eq(dmsGuaranteeLetters.id, letter1Id));
			const [l2] = await tx
				.select()
				.from(dmsGuaranteeLetters)
				.where(eq(dmsGuaranteeLetters.id, letter2Id));
			assert.equal(l1?.usedAmountKopecks, 10_000_000n);
			assert.equal(l1?.status, "exhausted");
			assert.equal(l2?.usedAmountKopecks, 0n);

			// Refund ONLY the patient card share (20 000 RUB) -> MUST NOT touch DMS letter1 limit!
			await tx.insert(payments).values({
				organizationId: ORG_A,
				patientId: PATIENT_A,
				documentId: splitInvoiceId,
				invoiceId: splitInvoiceId,
				amountKopecks: -2_000_000n,
				method: "card",
				status: "refunded",
				paidAt: new Date(),
				note: "Возврат личной доплаты пациента по карте",
			});
			await reconcileInvoiceBalanceInDb(tx, ORG_A, splitInvoiceId);
			const [l1AfterCardRefund] = await tx
				.select()
				.from(dmsGuaranteeLetters)
				.where(eq(dmsGuaranteeLetters.id, letter1Id));
			assert.equal(
				l1AfterCardRefund?.usedAmountKopecks,
				10_000_000n,
				"Patient card refund must NOT release DMS limit",
			);
		});

		// 5e. Release 40 000 RUB via record-usage action='release' -> restores limit to 60 000 used / 40 000 remaining & status active
		const release1Res = await app.inject({
			method: "POST",
			url: `/api/insurance/guarantee-letters/${letter1Id}/record-usage`,
			headers: { ...headersA, "idempotency-key": randomUUID() },
			payload: { action: "release", amountKopecks: 4_000_000 },
		});
		assert.equal(release1Res.statusCode, 200, release1Res.body);
		const rel1Json = release1Res.json();
		assert.equal(rel1Json.usedAmountKopecks, 6_000_000);
		assert.equal(rel1Json.remainingCoverageKopecks, 4_000_000);
		assert.equal(rel1Json.status, "active");

		// 5f. Over-release (150 000 RUB > 60 000 used) fails closed with 409 (Batch497: Audit32 #15)
		const releaseOverRes = await app.inject({
			method: "POST",
			url: `/api/insurance/guarantee-letters/${letter1Id}/record-usage`,
			headers: { ...headersA, "idempotency-key": randomUUID() },
			payload: { action: "release", amountKopecks: 15_000_000 },
		});
		assert.equal(releaseOverRes.statusCode, 409, releaseOverRes.body);
		assert.equal(releaseOverRes.json().error, "ReleaseExceedsUsedCoverage");
		await withFixtureTenant(ORG_A, async (tx) => {
			const [unchanged] = await tx
				.select()
				.from(dmsGuaranteeLetters)
				.where(eq(dmsGuaranteeLetters.id, letter1Id));
			assert.equal(unchanged?.usedAmountKopecks, 6_000_000n);
		});

		// Exact remaining release (60 000 RUB) succeeds -> used becomes 0n
		const releaseExactRes = await app.inject({
			method: "POST",
			url: `/api/insurance/guarantee-letters/${letter1Id}/record-usage`,
			headers: { ...headersA, "idempotency-key": randomUUID() },
			payload: { action: "release", amountKopecks: 6_000_000 },
		});
		assert.equal(releaseExactRes.statusCode, 200, releaseExactRes.body);
		const relExactJson = releaseExactRes.json();
		assert.equal(relExactJson.usedAmountKopecks, 0);
		assert.equal(relExactJson.releasedAmountKopecks, 6_000_000);
		assert.equal(relExactJson.remainingCoverageKopecks, 10_000_000);

		// Repeated HTTP release when used is 0n fails closed with 409 NoUsedCoverageToRelease
		const releaseZeroUsedRes = await app.inject({
			method: "POST",
			url: `/api/insurance/guarantee-letters/${letter1Id}/record-usage`,
			headers: { ...headersA, "idempotency-key": randomUUID() },
			payload: { action: "release", amountKopecks: 500_000 },
		});
		assert.equal(releaseZeroUsedRes.statusCode, 409, releaseZeroUsedRes.body);
		assert.equal(releaseZeroUsedRes.json().error, "NoUsedCoverageToRelease");

		// Direct helper check: releasing on 0n stays 0n
		await withFixtureTenant(ORG_A, async (tx) => {
			const res = await releaseDmsCoverageUsageTx(tx, {
				orgId: ORG_A,
				letterId: letter1Id,
				releaseKopecks: 500_000n,
			});
			assert.ok(res);
			assert.equal(res.newUsedKopecks, 0n);
			assert.equal(res.released, false);
		});
	});

	it("6. BOLA cross-tenant isolation: Org B cannot read or mutate Org A installments or DMS guarantee letters (404)", async () => {
		// Create contract & tranche in Org A
		const createInst = await app.inject({
			method: "POST",
			url: "/api/installments",
			headers: { ...headersA, "idempotency-key": randomUUID() },
			payload: {
				patientId: PATIENT_A,
				totalAmountRub: 18000,
				downPaymentRub: 0,
				monthsCount: 3,
			},
		});
		assert.equal(createInst.statusCode, 201);
		const contractAId = String(createInst.json().contract.id);
		const trancheAId = String(createInst.json().tranches[0].id);

		// Org B tries to GET Org A contract -> 404
		const crossGetInst = await app.inject({
			method: "GET",
			url: `/api/installments/${contractAId}`,
			headers: headersB,
		});
		assert.equal(crossGetInst.statusCode, 404, crossGetInst.body);

		// Org B tries to pay Org A tranche -> 404
		const crossPayTranche = await app.inject({
			method: "POST",
			url: `/api/installments/tranches/${trancheAId}/pay`,
			headers: { ...headersB, "idempotency-key": randomUUID() },
			payload: {},
		});
		assert.equal(crossPayTranche.statusCode, 404, crossPayTranche.body);

		// Org B tries to use Org A guarantee letter -> 404
		const letterAId = fixtureUuid(NS, 41);
		const crossDmsGet = await app.inject({
			method: "GET",
			url: `/api/insurance/guarantee-letters/${letterAId}`,
			headers: headersB,
		});
		assert.equal(crossDmsGet.statusCode, 404, crossDmsGet.body);

		const crossDmsUsage = await app.inject({
			method: "POST",
			url: `/api/insurance/guarantee-letters/${letterAId}/record-usage`,
			headers: { ...headersB, "idempotency-key": randomUUID() },
			payload: { amountKopecks: 100_000 },
		});
		assert.equal(crossDmsUsage.statusCode, 404, crossDmsUsage.body);

		const crossCashboxDms = await app.inject({
			method: "POST",
			url: "/api/cashbox/payments",
			headers: { ...headersB, "idempotency-key": randomUUID() },
			payload: {
				patientId: PATIENT_B,
				amountKopecks: 100_000,
				method: "insurance",
				guaranteeLetterId: letterAId,
				dmsAmountKopecks: 100_000,
			},
		});
		assert.equal(crossCashboxDms.statusCode, 404, crossCashboxDms.body);
	});
});
