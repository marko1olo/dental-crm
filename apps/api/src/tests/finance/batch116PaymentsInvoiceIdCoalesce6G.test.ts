/**
 * Batch116 — P1 `payments.invoice_id`-only coalesce, refund net-flow & `FORCE RLS` proof.
 *
 * Covers real PG18 queries & mutations for:
 *  1. `certificateRedemption.ts`: `invoice_id`-only partial pay, partial paired refund,
 *     full paired refund, unpaired `refundedInPlace`, legacy positive `refunded`,
 *     `invoiceId !== documentId`, sandbox exclusion, cross-tenant B, idempotent replay (`:60`).
 *  2. `sbpWebhookContext.ts` / `sbpWebhookSuccess.ts` / `sbpWebhookRefund.ts` / `sbpRefundRouteHandler.ts`:
 *     `invoiceId != null, documentId = null` AND `invoiceId != documentId`,
 *     cross-patient `403`, partial/full refund invoice reconciliation + queue `invoiceId`.
 *  3. `revenueAttributionEngine.ts`: `invoice_id`-only plan/appointment resolution,
 *     standalone invoice (`treatmentPlanId = null`, zero FK `23503`),
 *     `invoiceId = inv, documentId = plan`, legacy `documentId = inv` (zero FK `23503`),
 *     cross-tenant plan isolation.
 *  4. `invoiceBalanceReconciler.ts` + `bonusRedemptionUtils.ts`:
 *     `invoice_id`-only payment on visit is NOT treated as legacy unlinked payment.
 *  5. `listInvoicesHandler.ts` + `pendingInvoicesHandler.ts`:
 *     partial paired refund, full paired refund, unpaired `refundedInPlace`,
 *     `primaryPayment` skips newer negative refund row, `invoiceId !== documentId`,
 *     sandbox exclusion.
 *  6. `receiptRefundHandler.ts` + `refundLookupAndValidation.ts`:
 *     `invoice_id`-only partial refund sets `partially_refunded` without reverting
 *     completed `treatment_items`; remaining refund sets `refunded` and reverts once;
 *     `lockAndValidateRefundTargets` resolves `linkedInvoice` via `invoiceId`.
 *  7. `FORCE RLS` via `withTxLocalRlsTesterRole` (`NOSUPERUSER NOBYPASSRLS`) +
 *     `EXPLAIN (FORMAT TEXT)` confirming `isNotVoidedOrCancelledInvoicePaymentSql(orgId)`
 *     stays tenant-scoped.
 */

import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, describe, it } from "node:test";
import { generateUuidV7 } from "@dental/shared";
import { and, eq, sql } from "drizzle-orm";
import { isNotVoidedOrCancelledInvoicePaymentSql } from "../../db/paymentRefundSql.js";
import {
	appointments,
	cashBoxes,
	clinics,
	fiscalReceiptQueue,
	giftCertificates,
	organizations,
	patientInvoices,
	patients,
	payments,
	revenueAttributionEvents,
	treatmentItems,
	treatmentPlans,
	users,
	visits,
} from "../../db/schema.js";
import { ensureOrganizationCashBoxes } from "../../db/seeds/seed_cash_and_reasons.js";
import {
	reconcileInvoiceBalanceInDb,
} from "../../routes/billingRoutes/invoiceBalanceReconciler.js";
import { lockAndValidateRefundTargets } from "../../routes/cashbox/refundModules/refundLookupAndValidation.js";
import { handleFiscalRefund } from "../../routes/fiscal/receiptRoutes/correction/receiptRefundHandler.js";
import { handleListInvoices } from "../../routes/invoiceRoutes/handlers/listInvoicesHandler.js";
import { handlePendingInvoices } from "../../routes/invoiceRoutes/handlers/pendingInvoicesHandler.js";
import { lockAndResolveLoyaltyInvoice } from "../../routes/loyaltyModules/bonusRedemptionUtils.js";
import { executeRedeemGiftCertificate } from "../../routes/loyaltyModules/certificateRedemption.js";
import { handleRefundSbpQr } from "../../routes/sbp/handlers/sbpRefundRouteHandler.js";
import { locateSbpWebhookContext } from "../../routes/sbp/sbpWebhookContext.js";
import { handleSbpWebhookRefund } from "../../routes/sbp/sbpWebhookRefund.js";
import { handleSbpWebhookSuccess } from "../../routes/sbp/sbpWebhookSuccess.js";
import { authTokenSecret } from "../../security/authSecret.js";
import { invalidateStaffSessionCache } from "../../security/identity.js";
import { issueStaffSession } from "../../security/staffSessionService.js";
import {
	attributePaymentInTx,
	runAttributePaymentTask,
} from "../../services/revenue/attribution/revenueAttributionEngine.js";
import { signToken } from "../../utils/cryptoHelper.js";
import {
	fixtureUuid,
	purgeFixtureOrganizations,
	withFixtureTenant,
} from "../support/fixtureOrganizations.js";
import { withTxLocalRlsTesterRole } from "../support/rlsTesterRole.js";

const NS = "batch116InvCoalesce";
const ORG_A = fixtureUuid(NS, 1);
const ORG_B = fixtureUuid(NS, 2);
const CLINIC_A = fixtureUuid(NS, 10);
const OWNER_A = fixtureUuid(NS, 20);
const OWNER_B = fixtureUuid(NS, 21);
const PAT_A1 = fixtureUuid(NS, 30);
const PAT_A2 = fixtureUuid(NS, 31);
const PAT_A_SB = fixtureUuid(NS, 32);
const PAT_B1 = fixtureUuid(NS, 33);
const APPT_A1 = fixtureUuid(NS, 40);
const VISIT_A1 = fixtureUuid(NS, 41);
const VISIT_A_SB = fixtureUuid(NS, 42);
const VISIT_A_LEGACY = fixtureUuid(NS, 43);
const PLAN_A1 = fixtureUuid(NS, 50);
const PLAN_A2 = fixtureUuid(NS, 51);
const PLAN_B1 = fixtureUuid(NS, 52);

function makeMockReply<T = Record<string, unknown>>() {
	let statusCode = 200;
	let body: unknown = null;
	const headers: Record<string, string> = {};
	const reply = {
		sent: false,
		code(c: number) {
			statusCode = c;
			return reply;
		},
		status(c: number) {
			statusCode = c;
			return reply;
		},
		header(name: string, value: string | number | boolean) {
			headers[name] = String(value);
			return reply;
		},
		send(data: unknown) {
			body = data;
			reply.sent = true;
			return reply;
		},
		get statusCode() {
			return statusCode;
		},
		get headers() {
			return headers;
		},
		get body() {
			return body as T;
		},
	};
	return reply;
}

function readPayloadInvoiceId(payloadJson: unknown): string | null {
	if (!payloadJson || typeof payloadJson !== "object") return null;
	const val = Reflect.get(payloadJson, "invoiceId");
	return typeof val === "string" ? val : null;
}

describe("Batch116 — payments.invoice_id coalesce, refunds & FORCE RLS", { concurrency: 1 }, () => {
	let staffHeadersA: Record<string, string> = {};

	before(async () => {
		await purgeFixtureOrganizations([ORG_A, ORG_B]);

		await withFixtureTenant(ORG_A, async (tx) => {
			await tx
				.insert(organizations)
				.values({
					id: ORG_A,
					name: "Batch116 Clinic A",
				})
				.onConflictDoUpdate({
					target: organizations.id,
					set: { name: "Batch116 Clinic A" },
				});
			await tx.insert(clinics).values({
				id: CLINIC_A,
				organizationId: ORG_A,
				name: "Branch A",
				address: "Test Street 1",
				timezone: "Europe/Moscow",
			});
			await tx
				.insert(users)
				.values({
					id: OWNER_A,
					organizationId: ORG_A,
					fullName: "Owner A",
					role: "owner",
					isActive: true,
				})
				.onConflictDoUpdate({
					target: users.id,
					set: { fullName: "Owner A", role: "owner", isActive: true },
				});
			await ensureOrganizationCashBoxes(tx, ORG_A);
			await tx
				.update(cashBoxes)
				.set({ balanceKopecks: 10_000_000n })
				.where(eq(cashBoxes.organizationId, ORG_A));

			await tx.insert(patients).values([
				{
					id: PAT_A1,
					organizationId: ORG_A,
					fullName: "Пациент Первый",
					phone: "+79001112233",
					isTrainingSandbox: false,
				},
				{
					id: PAT_A2,
					organizationId: ORG_A,
					fullName: "Пациент Второй",
					phone: "+79001112244",
					isTrainingSandbox: false,
				},
				{
					id: PAT_A_SB,
					organizationId: ORG_A,
					fullName: "Учебный Пациент",
					isTrainingSandbox: true,
				},
			]);
			await tx.insert(appointments).values({
				id: APPT_A1,
				organizationId: ORG_A,
				clinicId: CLINIC_A,
				patientId: PAT_A1,
				doctorUserId: OWNER_A,
				startsAt: new Date("2026-12-20T10:00:00Z"),
				endsAt: new Date("2026-12-20T10:30:00Z"),
				status: "completed",
			});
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
					id: VISIT_A_SB,
					organizationId: ORG_A,
					patientId: PAT_A_SB,
					status: "signed",
					isTrainingSandbox: true,
				},
				{
					id: VISIT_A_LEGACY,
					organizationId: ORG_A,
					patientId: PAT_A1,
					status: "signed",
					isTrainingSandbox: false,
				},
			]);
			await tx.insert(treatmentPlans).values([
				{
					id: PLAN_A1,
					organizationId: ORG_A,
					patientId: PAT_A1,
					doctorId: OWNER_A,
					title: "План A1",
					name: "План A1",
					status: "Active",
				},
				{
					id: PLAN_A2,
					organizationId: ORG_A,
					patientId: PAT_A1,
					doctorId: OWNER_A,
					title: "План A2",
					name: "План A2",
					status: "Active",
				},
			]);
		});

		await withFixtureTenant(ORG_B, async (tx) => {
			await tx
				.insert(organizations)
				.values({
					id: ORG_B,
					name: "Batch116 Clinic B",
				})
				.onConflictDoUpdate({
					target: organizations.id,
					set: { name: "Batch116 Clinic B" },
				});
			await tx
				.insert(users)
				.values({
					id: OWNER_B,
					organizationId: ORG_B,
					fullName: "Owner B",
					role: "owner",
					isActive: true,
				})
				.onConflictDoUpdate({
					target: users.id,
					set: { fullName: "Owner B", role: "owner", isActive: true },
				});
			await tx.insert(patients).values({
				id: PAT_B1,
				organizationId: ORG_B,
				fullName: "Пациент Чужой",
				isTrainingSandbox: false,
			});
			await tx.insert(treatmentPlans).values({
				id: PLAN_B1,
				organizationId: ORG_B,
				patientId: PAT_B1,
				doctorId: OWNER_B,
				title: "План B1",
				name: "План B1",
				status: "Active",
			});
		});

		const sessionA = await issueStaffSession({
			organizationId: ORG_A,
			user: { id: OWNER_A, fullName: "Owner A", role: "owner" },
		});
		staffHeadersA = {
			"x-dente-clinic-token": signToken({ organizationId: ORG_A }, authTokenSecret()),
			"x-dente-staff-token": sessionA.staffToken,
		};
	});

	after(async () => {
		invalidateStaffSessionCache(OWNER_A, ORG_A);
		await purgeFixtureOrganizations([ORG_A, ORG_B]);
	});

	it("1. certificateRedemption honors invoice_id-only payments, all refund formats, invoiceId !== documentId, sandbox, replay & cross-tenant", async () => {
		const invPartial = fixtureUuid(NS, 100);
		const invPartialRef = fixtureUuid(NS, 101);
		const invFullPaired = fixtureUuid(NS, 102);
		const invInPlace = fixtureUuid(NS, 103);
		const invLegacyPos = fixtureUuid(NS, 104);
		const invDiffA = fixtureUuid(NS, 105);
		const invDiffB = fixtureUuid(NS, 106);
		const invSandboxCheck = fixtureUuid(NS, 107);
		const invForeignB = fixtureUuid(NS, 108);
		const invReplay = fixtureUuid(NS, 109);
		const certFuture = new Date("2028-12-31T23:59:59Z");

		const makeCert = async (orgId: string, id: string, serial: string, balKop: bigint) => {
			await withFixtureTenant(orgId, async (tx) => {
				await tx.insert(giftCertificates).values({
					id,
					organizationId: orgId,
					serialNumber: serial,
					nominalKopecks: balKop,
					initialBalanceKopecks: balKop,
					currentBalanceKopecks: balKop,
					status: "active",
					expiresAt: certFuture,
				});
			});
		};

		await withFixtureTenant(ORG_A, async (tx) => {
			await tx.insert(patientInvoices).values([
				{ id: invPartial, organizationId: ORG_A, patientId: PAT_A1, status: "partially_paid", totalPriceKopecks: 500_000n },
				{ id: invPartialRef, organizationId: ORG_A, patientId: PAT_A1, status: "partially_refunded", totalPriceKopecks: 500_000n },
				{ id: invFullPaired, organizationId: ORG_A, patientId: PAT_A1, status: "issued", totalPriceKopecks: 500_000n },
				{ id: invInPlace, organizationId: ORG_A, patientId: PAT_A1, status: "issued", totalPriceKopecks: 500_000n },
				{ id: invLegacyPos, organizationId: ORG_A, patientId: PAT_A1, status: "partially_paid", totalPriceKopecks: 500_000n },
				{ id: invDiffA, organizationId: ORG_A, patientId: PAT_A1, status: "issued", totalPriceKopecks: 500_000n },
				{ id: invDiffB, organizationId: ORG_A, patientId: PAT_A1, status: "issued", totalPriceKopecks: 500_000n },
				{ id: invSandboxCheck, organizationId: ORG_A, patientId: PAT_A1, status: "issued", totalPriceKopecks: 500_000n },
				{ id: invReplay, organizationId: ORG_A, patientId: PAT_A1, status: "issued", totalPriceKopecks: 500_000n },
			]);
			const fullPairedOrigId = fixtureUuid(NS, 120);
			const partialRefOrigId = fixtureUuid(NS, 121);
			await tx.insert(payments).values([
				// (a) invoice_id-only partial payment: 3000 ₽ paid => 2000 ₽ remaining
				{ id: fixtureUuid(NS, 110), organizationId: ORG_A, patientId: PAT_A1, invoiceId: invPartial, documentId: null, amountKopecks: 300_000n, method: "card", status: "paid" },
				// (b) partial paired refund: +4000 ₽ - 1500 ₽ = 2500 ₽ paid => 2500 ₽ remaining
				{ id: partialRefOrigId, organizationId: ORG_A, patientId: PAT_A1, invoiceId: invPartialRef, documentId: null, amountKopecks: 400_000n, method: "card", status: "paid" },
				{ id: fixtureUuid(NS, 122), organizationId: ORG_A, patientId: PAT_A1, invoiceId: invPartialRef, documentId: null, parentPaymentId: partialRefOrigId, amountKopecks: -150_000n, method: "card", status: "refunded" },
				// (c) full paired refund with refundedInPlace=true: +5000 - 5000 = 0 paid => 5000 ₽ remaining
				{ id: fullPairedOrigId, organizationId: ORG_A, patientId: PAT_A1, invoiceId: invFullPaired, documentId: null, amountKopecks: 500_000n, method: "card", status: "refunded", fiscalReceipt: { refundedInPlace: true } },
				{ id: fixtureUuid(NS, 123), organizationId: ORG_A, patientId: PAT_A1, invoiceId: invFullPaired, documentId: null, parentPaymentId: fullPairedOrigId, amountKopecks: -500_000n, method: "card", status: "refunded" },
				// (d) unpaired refundedInPlace=true: 0 paid => 5000 ₽ remaining
				{ id: fixtureUuid(NS, 124), organizationId: ORG_A, patientId: PAT_A1, invoiceId: invInPlace, documentId: null, amountKopecks: 500_000n, method: "online", status: "refunded", fiscalReceipt: { refundedInPlace: true } },
				// (e) legacy standalone positive status=refunded: +4000 - 1000 = 3000 ₽ paid => 2000 ₽ remaining
				{ id: fixtureUuid(NS, 125), organizationId: ORG_A, patientId: PAT_A1, invoiceId: invLegacyPos, documentId: null, amountKopecks: 400_000n, method: "cash", status: "paid" },
				{ id: fixtureUuid(NS, 126), organizationId: ORG_A, patientId: PAT_A1, invoiceId: invLegacyPos, documentId: null, amountKopecks: 100_000n, method: "cash", status: "refunded" },
				// (f) invoiceId !== documentId: payment belongs to invDiffA, documentId wrongly points to invDiffB
				{ id: fixtureUuid(NS, 127), organizationId: ORG_A, patientId: PAT_A1, invoiceId: invDiffA, documentId: invDiffB, amountKopecks: 500_000n, method: "card", status: "paid" },
				// (g) sandbox payment linked via sandbox visit must be excluded
				{ id: fixtureUuid(NS, 128), organizationId: ORG_A, patientId: PAT_A1, visitId: VISIT_A_SB, invoiceId: invSandboxCheck, documentId: null, amountKopecks: 500_000n, method: "cash", status: "paid" },
				// (h) replay case: invReplay has +2000 ₽ paid (invoice_id-only) and -500 ₽ refund
				{ id: fixtureUuid(NS, 129), organizationId: ORG_A, patientId: PAT_A1, invoiceId: invReplay, documentId: null, amountKopecks: 200_000n, method: "card", status: "paid" },
				{ id: fixtureUuid(NS, 130), organizationId: ORG_A, patientId: PAT_A1, invoiceId: invReplay, documentId: null, parentPaymentId: fixtureUuid(NS, 129), amountKopecks: -50_000n, method: "card", status: "refunded" },
			]);
		});

		await withFixtureTenant(ORG_B, async (tx) => {
			await tx.insert(patientInvoices).values({
				id: invForeignB,
				organizationId: ORG_B,
				patientId: PAT_B1,
				status: "issued",
				totalPriceKopecks: 500_000n,
			});
		});

		await makeCert(ORG_A, fixtureUuid(NS, 150), "B116-PARTIAL", 1_000_000n);
		await makeCert(ORG_A, fixtureUuid(NS, 151), "B116-PARTREF", 1_000_000n);
		await makeCert(ORG_A, fixtureUuid(NS, 152), "B116-FULLPAIR", 1_000_000n);
		await makeCert(ORG_A, fixtureUuid(NS, 153), "B116-INPLACE", 1_000_000n);
		await makeCert(ORG_A, fixtureUuid(NS, 154), "B116-LEGPOS", 1_000_000n);
		await makeCert(ORG_A, fixtureUuid(NS, 155), "B116-DIFFA", 1_000_000n);
		await makeCert(ORG_A, fixtureUuid(NS, 156), "B116-DIFFB", 1_000_000n);
		await makeCert(ORG_A, fixtureUuid(NS, 157), "B116-SANDBOX", 1_000_000n);
		await makeCert(ORG_A, fixtureUuid(NS, 158), "B116-REPLAY", 1_000_000n);

		const resPartial = await executeRedeemGiftCertificate(ORG_A, {
			serialNumber: "B116-PARTIAL",
			invoiceId: invPartial,
			patientId: PAT_A1,
			amountKopecks: 500_000,
		}, generateUuidV7());
		assert.equal("success" in resPartial && resPartial.redeemedAmountRub, 2000);

		const resPartRef = await executeRedeemGiftCertificate(ORG_A, {
			serialNumber: "B116-PARTREF",
			invoiceId: invPartialRef,
			patientId: PAT_A1,
			amountKopecks: 500_000,
		}, generateUuidV7());
		assert.equal("success" in resPartRef && resPartRef.redeemedAmountRub, 2500);

		const resFullPair = await executeRedeemGiftCertificate(ORG_A, {
			serialNumber: "B116-FULLPAIR",
			invoiceId: invFullPaired,
			patientId: PAT_A1,
			amountKopecks: 500_000,
		}, generateUuidV7());
		assert.equal("success" in resFullPair && resFullPair.redeemedAmountRub, 5000);

		const resInPlace = await executeRedeemGiftCertificate(ORG_A, {
			serialNumber: "B116-INPLACE",
			invoiceId: invInPlace,
			patientId: PAT_A1,
			amountKopecks: 500_000,
		}, generateUuidV7());
		assert.equal("success" in resInPlace && resInPlace.redeemedAmountRub, 5000);

		const resLegacyPos = await executeRedeemGiftCertificate(ORG_A, {
			serialNumber: "B116-LEGPOS",
			invoiceId: invLegacyPos,
			patientId: PAT_A1,
			amountKopecks: 500_000,
		}, generateUuidV7());
		assert.equal("success" in resLegacyPos && resLegacyPos.redeemedAmountRub, 2000);

		// invDiffA is already paid 5000 ₽ via invoiceId => MUST reject 409!
		const resDiffA = await executeRedeemGiftCertificate(ORG_A, {
			serialNumber: "B116-DIFFA",
			invoiceId: invDiffA,
			patientId: PAT_A1,
			amountKopecks: 100_000,
		}, generateUuidV7());
		assert.equal("error" in resDiffA && resDiffA.code, 409);

		// invDiffB has NO payment owning it via invoiceId => MUST allow full 5000 ₽!
		const resDiffB = await executeRedeemGiftCertificate(ORG_A, {
			serialNumber: "B116-DIFFB",
			invoiceId: invDiffB,
			patientId: PAT_A1,
			amountKopecks: 500_000,
		}, generateUuidV7());
		assert.equal("success" in resDiffB && resDiffB.redeemedAmountRub, 5000);

		// Sandbox payment must be ignored => full 5000 ₽ redeemable
		const resSandbox = await executeRedeemGiftCertificate(ORG_A, {
			serialNumber: "B116-SANDBOX",
			invoiceId: invSandboxCheck,
			patientId: PAT_A1,
			amountKopecks: 500_000,
		}, generateUuidV7());
		assert.equal("success" in resSandbox && resSandbox.redeemedAmountRub, 5000);

		// Cross-tenant B invoice must return 404
		const resForeign = await executeRedeemGiftCertificate(ORG_A, {
			serialNumber: "B116-DIFFA",
			invoiceId: invForeignB,
			patientId: PAT_A1,
			amountKopecks: 100_000,
		}, generateUuidV7());
		assert.equal("error" in resForeign && resForeign.code, 404);

		// Idempotent replay with invoice_id-only payment (simulate existingPayment having documentId = PLAN_A1)
		const replayMutId = generateUuidV7();
		const firstReplay = await executeRedeemGiftCertificate(ORG_A, {
			serialNumber: "B116-REPLAY",
			invoiceId: invReplay,
			patientId: PAT_A1,
			amountKopecks: 100_000,
		}, replayMutId);
		assert.equal("success" in firstReplay && firstReplay.redeemedAmountRub, 1000);
		assert.equal("success" in firstReplay && firstReplay.remainingInvoiceAmountRub, 2500);

		// Flip stored replay payment to invoiceId=invReplay, documentId=PLAN_A1 (no invoice UUID in documentId)
		await withFixtureTenant(ORG_A, async (tx) => {
			await tx
				.update(payments)
				.set({ invoiceId: invReplay, documentId: PLAN_A1 })
				.where(and(eq(payments.organizationId, ORG_A), eq(payments.clientMutationId, replayMutId)));
		});

		const replayed = await executeRedeemGiftCertificate(ORG_A, {
			serialNumber: "B116-REPLAY",
			patientId: PAT_A1,
			amountKopecks: 100_000,
		}, replayMutId);
		assert.equal("success" in replayed && replayed.replayed, true);
		assert.equal("success" in replayed && replayed.remainingInvoiceAmountRub, 2500);
	});

	it("2. SBP context, success, webhook refund & manual refund preserve invoiceId priority over documentId", async () => {
		const invCtxOnly = fixtureUuid(NS, 200);
		const invCtxDiff = fixtureUuid(NS, 201);
		const invSuccess = fixtureUuid(NS, 202);
		const invCrossPat = fixtureUuid(NS, 203);
		const invWebhookRef = fixtureUuid(NS, 204);
		const invManualRef = fixtureUuid(NS, 205);

		const opCtxOnly = `b116-ctx-only-${randomUUID()}`;
		const opCtxDiff = `b116-ctx-diff-${randomUUID()}`;
		const opSuccess = `b116-succ-${randomUUID()}`;
		const opCrossPat = `b116-cross-${randomUUID()}`;
		const opWebhookRef = `b116-whref-${randomUUID()}`;
		const opManualRef = `b116-mref-${randomUUID()}`;

		const paySuccessId = fixtureUuid(NS, 212);
		const payCrossId = fixtureUuid(NS, 213);
		const payWebhookRefId = fixtureUuid(NS, 214);
		const payManualRefId = fixtureUuid(NS, 215);

		await withFixtureTenant(ORG_A, async (tx) => {
			await tx.insert(patientInvoices).values([
				{ id: invCtxOnly, organizationId: ORG_A, patientId: PAT_A1, status: "issued", totalPriceKopecks: 100_000n },
				{ id: invCtxDiff, organizationId: ORG_A, patientId: PAT_A1, status: "issued", totalPriceKopecks: 100_000n },
				{ id: invSuccess, organizationId: ORG_A, patientId: PAT_A1, status: "issued", totalPriceKopecks: 120_000n },
				{ id: invCrossPat, organizationId: ORG_A, patientId: PAT_A2, status: "issued", totalPriceKopecks: 120_000n },
				{ id: invWebhookRef, organizationId: ORG_A, patientId: PAT_A1, status: "paid", totalPriceKopecks: 150_000n },
				{ id: invManualRef, organizationId: ORG_A, patientId: PAT_A1, status: "paid", totalPriceKopecks: 200_000n },
			]);
			await tx.insert(payments).values([
				{ id: fixtureUuid(NS, 210), organizationId: ORG_A, patientId: PAT_A1, invoiceId: invCtxOnly, documentId: null, amountKopecks: 100_000n, method: "online", status: "planned", clientMutationId: `sbp:${opCtxOnly}` },
				{ id: fixtureUuid(NS, 211), organizationId: ORG_A, patientId: PAT_A1, invoiceId: invCtxDiff, documentId: PLAN_A1, amountKopecks: 100_000n, method: "online", status: "planned", clientMutationId: `sbp:${opCtxDiff}` },
				{ id: paySuccessId, organizationId: ORG_A, patientId: PAT_A1, invoiceId: invSuccess, documentId: null, amountKopecks: 120_000n, method: "online", status: "planned", clientMutationId: `sbp:${opSuccess}` },
				{ id: payCrossId, organizationId: ORG_A, patientId: PAT_A1, invoiceId: invCrossPat, documentId: null, amountKopecks: 120_000n, method: "online", status: "planned", clientMutationId: `sbp:${opCrossPat}` },
				{ id: payWebhookRefId, organizationId: ORG_A, patientId: PAT_A1, invoiceId: invWebhookRef, documentId: PLAN_A1, amountKopecks: 150_000n, method: "online", status: "paid", clientMutationId: `sbp:${opWebhookRef}` },
				{ id: payManualRefId, organizationId: ORG_A, patientId: PAT_A1, invoiceId: invManualRef, documentId: null, amountKopecks: 200_000n, method: "online", status: "paid", clientMutationId: `sbp:${opManualRef}` },
			]);
		});

		const ctxOnly = await locateSbpWebhookContext(opCtxOnly, {}, { allowPayloadFallback: false });
		assert.equal(ctxOnly?.invoiceId, invCtxOnly);
		const ctxDiff = await locateSbpWebhookContext(opCtxDiff, {}, { allowPayloadFallback: false });
		assert.equal(ctxDiff?.invoiceId, invCtxDiff);

		// Success with stale targetContext.invoiceId = null must still pick lockedPayment.invoiceId
		await withFixtureTenant(ORG_A, async (tx) => {
			const [lockedPay] = await tx.select().from(payments).where(eq(payments.id, paySuccessId));
			assert.ok(lockedPay);
			const res = await handleSbpWebhookSuccess({
				tx,
				orgId: ORG_A,
				operationId: opSuccess,
				mutationId: `sbp:${opSuccess}`,
				targetContext: {
					source: "payments",
					organizationId: ORG_A,
					patientId: PAT_A1,
					visitId: null,
					documentId: null,
					invoiceId: null,
					amountKopecks: 120_000,
					existingPayment: lockedPay,
				},
				payload: {},
				incomingAmountKopecks: 120_000,
				lockedPayment: lockedPay,
			});
			assert.equal(res.statusCode, 200);
			const [invAfter] = await tx.select().from(patientInvoices).where(eq(patientInvoices.id, invSuccess));
			assert.equal(invAfter?.status, "paid");

			// Cross-patient lockedPayment.invoiceId must return 403 ForbiddenInvoice
			const [lockedCross] = await tx.select().from(payments).where(eq(payments.id, payCrossId));
			assert.ok(lockedCross);
			const crossRes = await handleSbpWebhookSuccess({
				tx,
				orgId: ORG_A,
				operationId: opCrossPat,
				mutationId: `sbp:${opCrossPat}`,
				targetContext: {
					source: "payments",
					organizationId: ORG_A,
					patientId: PAT_A1,
					visitId: null,
					documentId: null,
					invoiceId: null,
					amountKopecks: 120_000,
					existingPayment: lockedCross,
				},
				payload: {},
				incomingAmountKopecks: 120_000,
				lockedPayment: lockedCross,
			});
			assert.equal(crossRes.statusCode, 403);

			// Webhook refund with invoiceId=invWebhookRef, documentId=PLAN_A1 reconciles invWebhookRef & writes queue invoiceId
			const [lockedWhRef] = await tx.select().from(payments).where(eq(payments.id, payWebhookRefId));
			assert.ok(lockedWhRef);
			const whRefRes = await handleSbpWebhookRefund({
				tx,
				orgId: ORG_A,
				lockedPayment: lockedWhRef,
			});
			assert.equal(whRefRes.statusCode, 200);
			const whRefundPaymentId =
				typeof whRefRes.body.paymentId === "string" ? whRefRes.body.paymentId : null;
			assert.ok(
				whRefundPaymentId && whRefundPaymentId !== payWebhookRefId,
				"Webhook refund must return inserted negative refund row id",
			);
			const [whRefundRow] = await tx
				.select()
				.from(payments)
				.where(and(eq(payments.organizationId, ORG_A), eq(payments.id, whRefundPaymentId)));
			assert.ok(whRefundRow, "Inserted negative refund row must exist");
			assert.equal(whRefundRow.parentPaymentId, payWebhookRefId);
			assert.equal(whRefundRow.invoiceId, invWebhookRef);
			assert.equal(whRefundRow.amountKopecks, -150_000n);
			const [invWhAfter] = await tx.select().from(patientInvoices).where(eq(patientInvoices.id, invWebhookRef));
			assert.equal(invWhAfter?.status, "refunded");
			const [qWh] = await tx
				.select()
				.from(fiscalReceiptQueue)
				.where(and(eq(fiscalReceiptQueue.organizationId, ORG_A), eq(fiscalReceiptQueue.paymentId, whRefundPaymentId)));
			assert.ok(qWh, "Return receipt must reference inserted refund row id");
			assert.equal(readPayloadInvoiceId(qWh.payloadJson), invWebhookRef);
		});

		// Manual SBP refund: partial then full on invoice_id-only payment
		const partReply = makeMockReply();
		await handleRefundSbpQr(
			{
				params: { id: opManualRef },
				body: { refundAmountKopecks: 80_000, reason: "Частичный возврат СБП" },
				headers: { ...staffHeadersA, "idempotency-key": generateUuidV7() },
				log: { warn: () => {}, info: () => {}, error: () => {} },
			} as never,
			partReply as never,
		);
		assert.equal(partReply.statusCode, 200, JSON.stringify(partReply.body));
		await withFixtureTenant(ORG_A, async (tx) => {
			const [invMid] = await tx.select().from(patientInvoices).where(eq(patientInvoices.id, invManualRef));
			assert.equal(invMid?.status, "partially_refunded");
			const [refundRow] = await tx
				.select()
				.from(payments)
				.where(and(eq(payments.organizationId, ORG_A), eq(payments.parentPaymentId, payManualRefId)));
			assert.ok(refundRow, "Negative refund row must exist");
			assert.equal(refundRow.status, "refunded");
			const [qManual] = await tx
				.select()
				.from(fiscalReceiptQueue)
				.where(and(eq(fiscalReceiptQueue.organizationId, ORG_A), eq(fiscalReceiptQueue.paymentId, refundRow.id)));
			assert.ok(qManual, "Return receipt must reference refundRow.id");
			assert.equal(readPayloadInvoiceId(qManual?.payloadJson), invManualRef);
		});

		const fullReply = makeMockReply();
		await handleRefundSbpQr(
			{
				params: { id: opManualRef },
				body: { refundAmountKopecks: 120_000, reason: "Полный возврат остатка СБП" },
				headers: { ...staffHeadersA, "idempotency-key": generateUuidV7() },
				log: { warn: () => {}, info: () => {}, error: () => {} },
			} as never,
			fullReply as never,
		);
		assert.equal(fullReply.statusCode, 200, JSON.stringify(fullReply.body));
		await withFixtureTenant(ORG_A, async (tx) => {
			const [invFinal] = await tx.select().from(patientInvoices).where(eq(patientInvoices.id, invManualRef));
			assert.equal(invFinal?.status, "refunded");
		});
	});

	it("3. revenueAttributionEngine resolves invoiceId-only plans/appointments and prevents FK 23503 on standalone invoices", async () => {
		const invWithPlan = fixtureUuid(NS, 300);
		const invNoPlan = fixtureUuid(NS, 301);
		const payInvOnlyPlan = fixtureUuid(NS, 310);
		const payStandalone = fixtureUuid(NS, 311);
		const payInvAndPlan = fixtureUuid(NS, 312);
		const payLegacyInvDoc = fixtureUuid(NS, 313);
		const payLegacyPlanDoc = fixtureUuid(NS, 314);
		const payCrossTenantPlan = fixtureUuid(NS, 315);

		await withFixtureTenant(ORG_A, async (tx) => {
			await tx
				.update(patients)
				.set({ administrativeProfile: { utmSource: "yandex" } })
				.where(eq(patients.id, PAT_A1));
			await tx.insert(patientInvoices).values([
				{ id: invWithPlan, organizationId: ORG_A, patientId: PAT_A1, treatmentPlanId: PLAN_A1, visitId: VISIT_A1, status: "paid", totalPriceKopecks: 100_000n },
				{ id: invNoPlan, organizationId: ORG_A, patientId: PAT_A1, treatmentPlanId: null, visitId: null, status: "paid", totalPriceKopecks: 100_000n },
			]);
			await tx.insert(payments).values([
				{ id: payInvOnlyPlan, organizationId: ORG_A, patientId: PAT_A1, invoiceId: invWithPlan, documentId: null, amountKopecks: 100_000n, method: "card", status: "paid" },
				{ id: payStandalone, organizationId: ORG_A, patientId: PAT_A1, invoiceId: invNoPlan, documentId: null, amountKopecks: 100_000n, method: "card", status: "paid" },
				{ id: payInvAndPlan, organizationId: ORG_A, patientId: PAT_A1, invoiceId: invNoPlan, documentId: PLAN_A2, amountKopecks: 100_000n, method: "card", status: "paid" },
				{ id: payLegacyInvDoc, organizationId: ORG_A, patientId: PAT_A1, invoiceId: null, documentId: invNoPlan, amountKopecks: 100_000n, method: "card", status: "paid" },
				{ id: payLegacyPlanDoc, organizationId: ORG_A, patientId: PAT_A1, invoiceId: null, documentId: PLAN_A2, amountKopecks: 100_000n, method: "card", status: "paid" },
				{ id: payCrossTenantPlan, organizationId: ORG_A, patientId: PAT_A1, invoiceId: null, documentId: PLAN_B1, amountKopecks: 100_000n, method: "card", status: "paid" },
			]);

			await runAttributePaymentTask(tx, ORG_A, payInvOnlyPlan);
			await runAttributePaymentTask(tx, ORG_A, payStandalone);
			await runAttributePaymentTask(tx, ORG_A, payInvAndPlan);
			await runAttributePaymentTask(tx, ORG_A, payLegacyInvDoc);
			await runAttributePaymentTask(tx, ORG_A, payLegacyPlanDoc);
			await attributePaymentInTx(tx, ORG_A, {
				paymentId: payCrossTenantPlan,
				patientId: PAT_A1,
				documentId: PLAN_B1,
				amountKopecks: 100_000,
			});

			const rows = await tx
				.select()
				.from(revenueAttributionEvents)
				.where(eq(revenueAttributionEvents.organizationId, ORG_A));
			const byPay = new Map(rows.map((r) => [r.paymentId, r]));
			assert.equal(byPay.get(payInvOnlyPlan)?.treatmentPlanId, PLAN_A1);
			assert.equal(byPay.get(payInvOnlyPlan)?.appointmentId, APPT_A1);
			assert.equal(byPay.get(payStandalone)?.treatmentPlanId, null);
			assert.equal(byPay.get(payInvAndPlan)?.treatmentPlanId, PLAN_A2);
			assert.equal(byPay.get(payLegacyInvDoc)?.treatmentPlanId, null);
			assert.equal(byPay.get(payLegacyPlanDoc)?.treatmentPlanId, PLAN_A2);
			assert.equal(byPay.get(payCrossTenantPlan)?.treatmentPlanId, null);
		});
	});

	it("4. invoiceBalanceReconciler & bonusRedemptionUtils ignore invoice_id-only payments in legacy visit fallback", async () => {
		const invVisit = fixtureUuid(NS, 400);
		const invOther = fixtureUuid(NS, 401);

		await withFixtureTenant(ORG_A, async (tx) => {
			await tx.insert(patientInvoices).values([
				{ id: invVisit, organizationId: ORG_A, patientId: PAT_A1, visitId: VISIT_A_LEGACY, status: "issued", totalPriceKopecks: 500_000n },
				{ id: invOther, organizationId: ORG_A, patientId: PAT_A1, visitId: null, status: "issued", totalPriceKopecks: 300_000n },
			]);
			await tx.insert(payments).values([
				// Linked to invOther via invoiceId ONLY while sitting on VISIT_A_LEGACY
				{ id: fixtureUuid(NS, 410), organizationId: ORG_A, patientId: PAT_A1, visitId: VISIT_A_LEGACY, invoiceId: invOther, documentId: null, amountKopecks: 300_000n, method: "card", status: "paid" },
				// Truly unlinked legacy visit payment
				{ id: fixtureUuid(NS, 411), organizationId: ORG_A, patientId: PAT_A1, visitId: VISIT_A_LEGACY, invoiceId: null, documentId: null, amountKopecks: 100_000n, method: "cash", status: "paid" },
			]);

			const rec = await reconcileInvoiceBalanceInDb(tx, ORG_A, invVisit);
			assert.equal(rec.paidKopecks, 100_000, "Must count ONLY truly unlinked legacy payment, not invOther's invoice_id-only payment");
			assert.equal(rec.remainingKopecks, 400_000);

			const loy = await lockAndResolveLoyaltyInvoice(tx, {
				orgId: ORG_A,
				invoiceId: invVisit,
				allowedPatientIds: [PAT_A1],
			});
			assert.equal(loy.ok, true);
			if (loy.ok) {
				assert.equal(loy.invoiceTotalKop, 400_000);
			}
		});
	});

	it("5. listInvoicesHandler & pendingInvoicesHandler compute net refund flow, prefer positive primaryPayment & isolate invoiceId vs documentId", async () => {
		const invPart = fixtureUuid(NS, 500);
		const invFull = fixtureUuid(NS, 501);
		const invInPlace = fixtureUuid(NS, 502);
		const invSplitA = fixtureUuid(NS, 503);
		const invSplitB = fixtureUuid(NS, 504);
		const origPartId = fixtureUuid(NS, 510);
		const refundPartId = fixtureUuid(NS, 511);
		const origFullId = fixtureUuid(NS, 512);

		await withFixtureTenant(ORG_A, async (tx) => {
			await tx.insert(patientInvoices).values([
				{ id: invPart, organizationId: ORG_A, patientId: PAT_A2, status: "partially_paid", totalPriceKopecks: 500_000n },
				{ id: invFull, organizationId: ORG_A, patientId: PAT_A2, status: "issued", totalPriceKopecks: 500_000n },
				{ id: invInPlace, organizationId: ORG_A, patientId: PAT_A2, status: "issued", totalPriceKopecks: 500_000n },
				{ id: invSplitA, organizationId: ORG_A, patientId: PAT_A2, status: "partially_paid", totalPriceKopecks: 500_000n },
				{ id: invSplitB, organizationId: ORG_A, patientId: PAT_A2, status: "issued", totalPriceKopecks: 500_000n },
			]);
			await tx.insert(payments).values([
				// Partial refund is NEWER than original payment
				{ id: origPartId, organizationId: ORG_A, patientId: PAT_A2, invoiceId: invPart, documentId: null, amountKopecks: 500_000n, method: "card", status: "paid", paidAt: new Date("2026-12-20T10:00:00Z") },
				{ id: refundPartId, organizationId: ORG_A, patientId: PAT_A2, invoiceId: invPart, documentId: null, parentPaymentId: origPartId, amountKopecks: -200_000n, method: "card", status: "refunded", paidAt: new Date("2026-12-21T10:00:00Z") },
				// Full paired refund with refundedInPlace=true
				{ id: origFullId, organizationId: ORG_A, patientId: PAT_A2, invoiceId: invFull, documentId: null, amountKopecks: 500_000n, method: "card", status: "refunded", fiscalReceipt: { refundedInPlace: true } },
				{ id: fixtureUuid(NS, 513), organizationId: ORG_A, patientId: PAT_A2, invoiceId: invFull, documentId: null, parentPaymentId: origFullId, amountKopecks: -500_000n, method: "card", status: "refunded" },
				// Unpaired in-place refund
				{ id: fixtureUuid(NS, 514), organizationId: ORG_A, patientId: PAT_A2, invoiceId: invInPlace, documentId: null, amountKopecks: 500_000n, method: "online", status: "refunded", fiscalReceipt: { refundedInPlace: true } },
				// invoiceId !== documentId (invSplitA owns it, invSplitB must NOT receive it)
				{ id: fixtureUuid(NS, 515), organizationId: ORG_A, patientId: PAT_A2, invoiceId: invSplitA, documentId: invSplitB, amountKopecks: 250_000n, method: "cash", status: "paid" },
				// Sandbox payment must be excluded from invSplitB
				{ id: fixtureUuid(NS, 516), organizationId: ORG_A, patientId: PAT_A2, visitId: VISIT_A_SB, invoiceId: invSplitB, documentId: null, amountKopecks: 150_000n, method: "cash", status: "paid" },
			]);
		});

		const listReply = makeMockReply<{
			invoices: Array<{ id: string; paidAmountKopecks: number; remainingAmountKopecks: number; originalPaymentId?: string }>;
		}>();
		await handleListInvoices(
			{
				query: { patientId: PAT_A2 },
				headers: staffHeadersA,
				log: { warn: () => {}, info: () => {}, error: () => {} },
			} as never,
			listReply as never,
		);
		assert.equal(listReply.statusCode, 200);
		const byId = new Map(listReply.body.invoices.map((i) => [i.id, i]));
		assert.equal(byId.get(invPart)?.paidAmountKopecks, 300_000);
		assert.equal(byId.get(invPart)?.remainingAmountKopecks, 200_000);
		assert.equal(byId.get(invPart)?.originalPaymentId, origPartId, "Must skip newer negative refund row");
		assert.equal(byId.get(invFull)?.paidAmountKopecks, 0);
		assert.equal(byId.get(invFull)?.remainingAmountKopecks, 500_000);
		assert.equal(byId.get(invInPlace)?.paidAmountKopecks, 0);
		assert.equal(byId.get(invSplitA)?.paidAmountKopecks, 250_000);
		assert.equal(byId.get(invSplitB)?.paidAmountKopecks, 0);

		const pendReply = makeMockReply<{
			invoices: Array<{ id: string; paidAmountKopecks: number; remainingAmountKopecks: number }>;
		}>();
		await handlePendingInvoices(
			{
				query: {},
				headers: staffHeadersA,
				log: { warn: () => {}, info: () => {}, error: () => {} },
			} as never,
			pendReply as never,
		);
		assert.equal(pendReply.statusCode, 200);
		const pById = new Map(pendReply.body.invoices.map((i) => [i.id, i]));
		assert.equal(pById.get(invPart)?.paidAmountKopecks, 300_000);
		assert.equal(pById.get(invPart)?.remainingAmountKopecks, 200_000);
		assert.equal(pById.get(invFull)?.paidAmountKopecks, 0);
		assert.equal(pById.get(invInPlace)?.paidAmountKopecks, 0);
		assert.equal(pById.get(invSplitA)?.paidAmountKopecks, 250_000);
		assert.equal(pById.get(invSplitB)?.paidAmountKopecks, 0);
	});

	it("6. receiptRefundHandler & refundLookupAndValidation reconcile invoice_id-only payments without premature item revert", async () => {
		const invFiscal = fixtureUuid(NS, 600);
		const payFiscalId = fixtureUuid(NS, 601);
		const tiId = fixtureUuid(NS, 602);

		await withFixtureTenant(ORG_A, async (tx) => {
			await tx.insert(patientInvoices).values({
				id: invFiscal,
				organizationId: ORG_A,
				patientId: PAT_A1,
				status: "paid",
				totalPriceKopecks: 500_000n,
			});
			await tx.insert(treatmentItems).values({
				id: tiId,
				organizationId: ORG_A,
				patientId: PAT_A1,
				invoiceId: invFiscal,
				title: "Пломба тест",
				quantity: "1.00",
				unitPriceKopecks: 500_000n,
				priceKopecks: 500_000n,
				status: "completed",
			});
			await tx.insert(payments).values({
				id: payFiscalId,
				organizationId: ORG_A,
				patientId: PAT_A1,
				invoiceId: invFiscal,
				documentId: null,
				amountKopecks: 500_000n,
				method: "card",
				status: "paid",
			});

			const targets = await lockAndValidateRefundTargets(tx, ORG_A, 200_000, payFiscalId);
			assert.equal(targets.ok, true);
			if (targets.ok) {
				assert.equal(targets.targets.linkedInvoice?.id, invFiscal);
			}
		});

		const runRefund = async (amountKop: number) => {
			const rep = makeMockReply();
			await handleFiscalRefund(
				{
					headers: { ...staffHeadersA, "idempotency-key": generateUuidV7() },
					body: {
						originalPaymentId: payFiscalId,
						patientId: PAT_A1,
						refundElectronicKopecks: amountKop,
						totalRefundKopecks: amountKop,
						reason: "Проверка возврата по invoiceId",
						items: [
							{
								name: "Пломба тест",
								priceKopecks: amountKop,
								quantity: 1,
								amountKopecks: amountKop,
								vatRate: "vat_none",
							},
						],
					},
					log: { warn: () => {}, info: () => {}, error: () => {} },
				} as never,
				rep as never,
			);
			return rep;
		};

		// Partial refund (2000 of 5000): invoice -> partially_refunded, treatment_item MUST stay completed!
		const rPart = await runRefund(200_000);
		assert.equal(rPart.statusCode, 200, JSON.stringify(rPart.body));
		await withFixtureTenant(ORG_A, async (tx) => {
			const [inv1] = await tx.select().from(patientInvoices).where(eq(patientInvoices.id, invFiscal));
			const [ti1] = await tx.select().from(treatmentItems).where(eq(treatmentItems.id, tiId));
			assert.equal(inv1?.status, "partially_refunded");
			assert.equal(ti1?.status, "completed");
		});

		// Remaining refund (3000 of 5000): invoice -> refunded, treatment_item MUST revert to approved!
		const rFull = await runRefund(300_000);
		assert.equal(rFull.statusCode, 200, JSON.stringify(rFull.body));
		await withFixtureTenant(ORG_A, async (tx) => {
			const [inv2] = await tx.select().from(patientInvoices).where(eq(patientInvoices.id, invFiscal));
			const [ti2] = await tx.select().from(treatmentItems).where(eq(treatmentItems.id, tiId));
			assert.equal(inv2?.status, "refunded");
			assert.equal(ti2?.status, "approved");
		});
	});

	it("7. FORCE RLS under NOSUPERUSER NOBYPASSRLS role + tenant-scoped EXPLAIN plan", async () => {
		const rlsCheck = await withTxLocalRlsTesterRole(
			{
				tenantId: ORG_A,
				insertTables: ["revenue_attribution_events"],
				updateTables: ["patient_invoices"],
			},
			async (tx) => {
				const roleRows = await tx.execute<{ rolsuper: boolean; rolbypassrls: boolean }>(sql`
					SELECT rolsuper, rolbypassrls FROM pg_roles WHERE rolname = current_user
				`);
				const foreignInvoices = await tx
					.select({ id: patientInvoices.id })
					.from(patientInvoices)
					.where(eq(patientInvoices.organizationId, ORG_B));
				const ownListReply = makeMockReply<{ invoices: Array<{ id: string }> }>();
				await handleListInvoices(
					{
						query: { patientId: PAT_A2 },
						headers: staffHeadersA,
						log: { warn: () => {}, info: () => {}, error: () => {} },
					} as never,
					ownListReply as never,
					{ organizationId: ORG_A, tx },
				);
				const explain = await tx.execute<{ "QUERY PLAN": string }>(sql`
					EXPLAIN (FORMAT TEXT)
					SELECT count(*)::int FROM payments
					WHERE ${and(
						eq(payments.organizationId, ORG_A),
						isNotVoidedOrCancelledInvoicePaymentSql(ORG_A),
					)}
				`);
				return {
					role: roleRows.rows[0],
					foreignInvoicesCount: foreignInvoices.length,
					listStatus: ownListReply.statusCode,
					listCount: ownListReply.body.invoices.length,
					planText: explain.rows.map((r) => r["QUERY PLAN"]).join("\n"),
				};
			},
		);
		assert.equal(rlsCheck.role?.rolsuper, false);
		assert.equal(rlsCheck.role?.rolbypassrls, false);
		assert.equal(rlsCheck.foreignInvoicesCount, 0);
		assert.equal(rlsCheck.listStatus, 200);
		assert.ok(rlsCheck.listCount >= 5);
		assert.ok(
			rlsCheck.planText.includes(ORG_A),
			`EXPLAIN must scope patient_invoices SubPlan by explicit orgId=${ORG_A}\n${rlsCheck.planText}`,
		);
	});
});
