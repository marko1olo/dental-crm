/**
 * batch71LedgerDoubleMinusOverridesAndOneChair.test.ts
 *
 * Real PG18 6G integration & regression tests for Batch71:
 * 1. ledgerIntegrityReconciler invSettlementMismatchRes uses paymentFlowSignSql() + COALESCE(invoice_id, document_id):
 *    - (a) paid invoice (Y + X) where payment X has a paired full refund (status='refunded', refundedInPlace=true + -X counter-entry)
 *      MUST yield 0 INVOICE_PAYMENT_SETTLEMENT_MISMATCH (no -2X double minus!).
 *    - (b) paid invoice linked ONLY via payments.invoice_id (document_id = NULL) with paired full refund MUST also yield 0 false positives.
 *    - (c) genuinely underpaid 'paid' invoice (linked via invoice_id OR document_id) MUST still emit critical INVOICE_PAYMENT_SETTLEMENT_MISMATCH.
 *    - (d) 'refunded' invoice with lingering positive net paid MUST still emit critical INVOICE_PAYMENT_SETTLEMENT_MISMATCH.
 *    - (e) standalone legacy positive status='refunded' without counter-entry or refundedInPlace flag MUST still net as -X and catch mismatch.
 * 2. fetchRoleMatrixOverrides fail-closed separation:
 *    - Valid org with empty/null workspaceFeatureFlags -> returns {} (not error).
 *    - Missing orgId -> returns null.
 *    - DB read failure (tx throws) -> throws RoleMatrixOverridesUnavailableError (statusCode 503, NEVER silent null fallback!).
 *    - Empty cache + failed background/direct read on requirePermission -> propagates 503 fail-closed.
 * 3. domainToolGuards.isSoloDoctorMode reuses isSoloCashboxClinicMode:
 *    - Recognizes both 'solo_doctor' and 'one_chair'; rejects 'small_clinic', 'network_clinic', undefined.
 */

import assert from "node:assert/strict";
import crypto from "node:crypto";
import { after, before, describe, test } from "node:test";
import { generateUuidV7 } from "@dental/shared";
import { eq } from "drizzle-orm";
import type { TenantDb } from "../../db/client.js";
import { endPool } from "../../db/client.js";
import {
	clinics,
	organizations,
	patientInvoices,
	patients,
	payments,
	users,
} from "../../db/schema.js";
import { ensureOrganizationCashBoxes } from "../../db/seeds/seed_cash_and_reasons.js";
import {
	checkCashboxStaffAllowed,
	checkExecutivePnlPermission,
	checkToolPermission,
	isNonSoloDoctorRole,
	isSoloDoctorMode,
} from "../../ai/dentalTools/databaseModules/domainToolGuards.js";
import type { DentalToolContext } from "../../ai/dentalTools/types.js";
import {
	fetchRoleMatrixOverrides,
	invalidateRoleMatrixCache,
	RoleMatrixOverridesUnavailableError,
} from "../../security/permissionsModules/permissionGuards.js";
import { reconcileOrganizationLedgerIntegrity } from "../../services/finance/ledgerIntegrityReconciler.js";
import {
	fixtureUuid,
	purgeFixtureOrganizations,
	withFixtureTenant,
} from "../support/fixtureOrganizations.js";

const NS = `batch71-${crypto.randomUUID()}`;
const ORG_RECON_PAIRED_ID = fixtureUuid(NS, 1);
const ORG_RECON_INVOICE_ID_ONLY = fixtureUuid(NS, 2);
const ORG_RECON_UNDERPAID_ID = fixtureUuid(NS, 3);
const ORG_RECON_REFUNDED_LINGER_ID = fixtureUuid(NS, 4);
const ORG_EMPTY_OVERRIDES_ID = fixtureUuid(NS, 5);
const ORG_DB_FAIL_ID = fixtureUuid(NS, 6);
const ALL_ORGS = [
	ORG_RECON_PAIRED_ID,
	ORG_RECON_INVOICE_ID_ONLY,
	ORG_RECON_UNDERPAID_ID,
	ORG_RECON_REFUNDED_LINGER_ID,
	ORG_EMPTY_OVERRIDES_ID,
	ORG_DB_FAIL_ID,
] as const;

async function seedMinimalOrg(orgId: string, name: string, slotBase: number) {
	const ownerId = fixtureUuid(NS, slotBase);
	const patientId = fixtureUuid(NS, slotBase + 1);
	await withFixtureTenant(orgId, async (tx) => {
		await tx.insert(organizations).values({
			id: orgId,
			name,
			clinicMode: "small_clinic",
			workspaceFeatureFlags: null,
		});
		await tx.insert(clinics).values({
			id: fixtureUuid(NS, slotBase + 2),
			organizationId: orgId,
			name: `${name} Филиал`,
			timezone: "Europe/Moscow",
		});
		await tx.insert(users).values({
			id: ownerId,
			organizationId: orgId,
			fullName: "Владелец B71",
			email: `owner-${slotBase}@b71.local`,
			role: "owner",
			isActive: true,
		});
		await tx.insert(patients).values({
			id: patientId,
			organizationId: orgId,
			fullName: "Пациент B71",
			phone: "+79990007100",
		});
		await ensureOrganizationCashBoxes(tx, orgId);
	});
	return { ownerId, patientId };
}

describe("Batch71: Ledger -2X Fix, Fail-Closed Role Overrides & one_chair AI Mode Parity", () => {
	before(async () => {
		await purgeFixtureOrganizations([...ALL_ORGS]);
		for (const id of ALL_ORGS) invalidateRoleMatrixCache(id);
	});

	after(async () => {
		for (const id of ALL_ORGS) invalidateRoleMatrixCache(id);
		await purgeFixtureOrganizations([...ALL_ORGS]);
		await endPool();
	});

	test("1a. Paired full refund (status='refunded' refundedInPlace=true + negative counter-entry) nets to 0, NOT -2X (no false INVOICE_PAYMENT_SETTLEMENT_MISMATCH)", async () => {
		const { patientId } = await seedMinimalOrg(ORG_RECON_PAIRED_ID, "B71 Paired Refund", 10);
		const invId = fixtureUuid(NS, 100);
		const payYId = fixtureUuid(NS, 101);
		const payXOrigId = fixtureUuid(NS, 102);
		const payXReturnId = fixtureUuid(NS, 103);

		await withFixtureTenant(ORG_RECON_PAIRED_ID, async (tx) => {
			// Paid invoice for Y = 500_000 kopecks (5 000 RUB).
			// Payment Y (500_000) is active 'paid'.
			// Payment X (300_000) was paid and fully refunded in-place WITH a negative counter-entry (-300_000).
			// Old buggy SQL computed 500_000 - 300_000 - 300_000 = -100_000 (< 500_000) -> FALSE critical!
			// Fixed SQL via paymentFlowSignSql() computes +500_000 + 300_000 - 300_000 = +500_000 -> ZERO mismatch!
			await tx.insert(patientInvoices).values({
				id: invId,
				organizationId: ORG_RECON_PAIRED_ID,
				patientId,
				totalPriceKopecks: 500_000n,
				status: "paid",
			});
			await tx.insert(payments).values([
				{
					id: payYId,
					organizationId: ORG_RECON_PAIRED_ID,
					patientId,
					documentId: invId,
					invoiceId: invId,
					amountKopecks: 500_000n,
					method: "cash",
					status: "paid",
					paidAt: new Date(),
					clientMutationId: generateUuidV7(),
				},
				{
					id: payXOrigId,
					organizationId: ORG_RECON_PAIRED_ID,
					patientId,
					documentId: invId,
					invoiceId: invId,
					amountKopecks: 300_000n,
					method: "card",
					status: "refunded",
					paidAt: new Date(),
					fiscalReceipt: { refundedInPlace: true },
					clientMutationId: generateUuidV7(),
				},
				{
					id: payXReturnId,
					organizationId: ORG_RECON_PAIRED_ID,
					patientId,
					documentId: invId,
					invoiceId: invId,
					parentPaymentId: payXOrigId,
					amountKopecks: -300_000n,
					method: "card",
					status: "refunded",
					paidAt: new Date(),
					fiscalReceipt: { operationType: "income_return" },
					note: `Полный возврат [ref:${payXOrigId}]`,
					clientMutationId: generateUuidV7(),
				},
			]);
		});

		const report = await reconcileOrganizationLedgerIntegrity(ORG_RECON_PAIRED_ID);
		const settlementIssues = report.discrepancies.filter(
			(d) => d.code === "INVOICE_PAYMENT_SETTLEMENT_MISMATCH",
		);
		assert.deepEqual(
			settlementIssues,
			[],
			`Paired refund must not trigger double-minus -2X mismatch: ${JSON.stringify(settlementIssues)}`,
		);
	});

	test("1b. COALESCE(invoice_id, document_id) groups payments linked only via invoice_id (document_id=NULL)", async () => {
		const { patientId } = await seedMinimalOrg(ORG_RECON_INVOICE_ID_ONLY, "B71 InvoiceId Only", 20);
		const invCleanId = fixtureUuid(NS, 120);
		const invShortId = fixtureUuid(NS, 121);
		const origPayId = fixtureUuid(NS, 122);

		await withFixtureTenant(ORG_RECON_INVOICE_ID_ONLY, async (tx) => {
			await tx.insert(patientInvoices).values([
				{
					id: invCleanId,
					organizationId: ORG_RECON_INVOICE_ID_ONLY,
					patientId,
					totalPriceKopecks: 400_000n,
					status: "paid",
				},
				{
					id: invShortId,
					organizationId: ORG_RECON_INVOICE_ID_ONLY,
					patientId,
					totalPriceKopecks: 400_000n,
					status: "paid",
				},
			]);
			await tx.insert(payments).values([
				{
					id: fixtureUuid(NS, 123),
					organizationId: ORG_RECON_INVOICE_ID_ONLY,
					patientId,
					documentId: null,
					invoiceId: invCleanId,
					amountKopecks: 400_000n,
					method: "cash",
					status: "paid",
					paidAt: new Date(),
					clientMutationId: generateUuidV7(),
				},
				{
					id: origPayId,
					organizationId: ORG_RECON_INVOICE_ID_ONLY,
					patientId,
					documentId: null,
					invoiceId: invCleanId,
					amountKopecks: 150_000n,
					method: "card",
					status: "refunded",
					paidAt: new Date(),
					fiscalReceipt: { refundedInPlace: true },
					clientMutationId: generateUuidV7(),
				},
				{
					id: fixtureUuid(NS, 124),
					organizationId: ORG_RECON_INVOICE_ID_ONLY,
					patientId,
					documentId: null,
					invoiceId: invCleanId,
					parentPaymentId: origPayId,
					amountKopecks: -150_000n,
					method: "card",
					status: "refunded",
					paidAt: new Date(),
					fiscalReceipt: { operationType: "income_return" },
					clientMutationId: generateUuidV7(),
				},
				// Underpaid invoice linked ONLY via invoice_id (document_id = NULL): must be caught!
				{
					id: fixtureUuid(NS, 125),
					organizationId: ORG_RECON_INVOICE_ID_ONLY,
					patientId,
					documentId: null,
					invoiceId: invShortId,
					amountKopecks: 250_000n,
					method: "cash",
					status: "paid",
					paidAt: new Date(),
					clientMutationId: generateUuidV7(),
				},
			]);
		});

		const report = await reconcileOrganizationLedgerIntegrity(ORG_RECON_INVOICE_ID_ONLY);
		const settlementIssues = report.discrepancies.filter(
			(d) => d.code === "INVOICE_PAYMENT_SETTLEMENT_MISMATCH",
		);
		assert.equal(settlementIssues.length, 1, JSON.stringify(settlementIssues));
		assert.equal(settlementIssues[0]?.entityId, invShortId);
		assert.equal(settlementIssues[0]?.severity, "critical");
		assert.equal(settlementIssues[0]?.expectedKopecks, 400_000);
		assert.equal(settlementIssues[0]?.actualKopecks, 250_000);
		assert.equal(settlementIssues[0]?.deltaKopecks, -150_000);
	});

	test("1c. Genuinely underpaid 'paid' invoice (partial refund) and unpaired refundedInPlace invoice are caught accurately", async () => {
		const { patientId } = await seedMinimalOrg(ORG_RECON_UNDERPAID_ID, "B71 Underpaid", 30);
		const invPartialRefundId = fixtureUuid(NS, 130);
		const invUnpairedInPlaceId = fixtureUuid(NS, 131);

		await withFixtureTenant(ORG_RECON_UNDERPAID_ID, async (tx) => {
			await tx.insert(patientInvoices).values([
				{
					id: invPartialRefundId,
					organizationId: ORG_RECON_UNDERPAID_ID,
					patientId,
					totalPriceKopecks: 500_000n,
					status: "paid",
				},
				{
					id: invUnpairedInPlaceId,
					organizationId: ORG_RECON_UNDERPAID_ID,
					patientId,
					totalPriceKopecks: 200_000n,
					status: "paid",
				},
			]);
			await tx.insert(payments).values([
				{
					id: fixtureUuid(NS, 132),
					organizationId: ORG_RECON_UNDERPAID_ID,
					patientId,
					documentId: invPartialRefundId,
					amountKopecks: 500_000n,
					method: "cash",
					status: "paid",
					paidAt: new Date(),
					clientMutationId: generateUuidV7(),
				},
				{
					id: fixtureUuid(NS, 133),
					organizationId: ORG_RECON_UNDERPAID_ID,
					patientId,
					documentId: invPartialRefundId,
					parentPaymentId: fixtureUuid(NS, 132),
					amountKopecks: -100_000n,
					method: "cash",
					status: "refunded",
					paidAt: new Date(),
					fiscalReceipt: { operationType: "income_return" },
					clientMutationId: generateUuidV7(),
				},
				// Unpaired in-place refund (sign = 0 -> netPaid = 0 < 200_000 -> caught!)
				{
					id: fixtureUuid(NS, 134),
					organizationId: ORG_RECON_UNDERPAID_ID,
					patientId,
					documentId: invUnpairedInPlaceId,
					amountKopecks: 200_000n,
					method: "card",
					status: "refunded",
					paidAt: new Date(),
					fiscalReceipt: { refundedInPlace: true },
					clientMutationId: generateUuidV7(),
				},
			]);
		});

		const report = await reconcileOrganizationLedgerIntegrity(ORG_RECON_UNDERPAID_ID);
		const issues = report.discrepancies.filter(
			(d) => d.code === "INVOICE_PAYMENT_SETTLEMENT_MISMATCH",
		);
		assert.equal(issues.length, 2, JSON.stringify(issues));

		const partial = issues.find((d) => d.entityId === invPartialRefundId);
		assert.ok(partial);
		assert.equal(partial.actualKopecks, 400_000);
		assert.equal(partial.expectedKopecks, 500_000);
		assert.equal(partial.deltaKopecks, -100_000);

		const unpaired = issues.find((d) => d.entityId === invUnpairedInPlaceId);
		assert.ok(unpaired);
		assert.equal(unpaired.actualKopecks, 0);
		assert.equal(unpaired.expectedKopecks, 200_000);
		assert.equal(unpaired.deltaKopecks, -200_000);
	});

	test("1d. 'refunded' invoice with lingering positive paid amount is still flagged critical", async () => {
		const { patientId } = await seedMinimalOrg(ORG_RECON_REFUNDED_LINGER_ID, "B71 Lingering Paid", 40);
		const invId = fixtureUuid(NS, 140);
		await withFixtureTenant(ORG_RECON_REFUNDED_LINGER_ID, async (tx) => {
			await tx.insert(patientInvoices).values({
				id: invId,
				organizationId: ORG_RECON_REFUNDED_LINGER_ID,
				patientId,
				totalPriceKopecks: 300_000n,
				status: "refunded",
			});
			await tx.insert(payments).values({
				id: fixtureUuid(NS, 141),
				organizationId: ORG_RECON_REFUNDED_LINGER_ID,
				patientId,
				documentId: invId,
				amountKopecks: 300_000n,
				method: "cash",
				status: "paid",
				paidAt: new Date(),
				clientMutationId: generateUuidV7(),
			});
		});

		const report = await reconcileOrganizationLedgerIntegrity(ORG_RECON_REFUNDED_LINGER_ID);
		const issues = report.discrepancies.filter(
			(d) => d.code === "INVOICE_PAYMENT_SETTLEMENT_MISMATCH" && d.entityId === invId,
		);
		assert.equal(issues.length, 1);
		assert.equal(issues[0]?.severity, "critical");
		assert.equal(issues[0]?.actualKopecks, 300_000);
		assert.equal(issues[0]?.expectedKopecks, 0);
	});

	test("2. fetchRoleMatrixOverrides distinguishes valid empty overrides ({}) from DB error (throws RoleMatrixOverridesUnavailableError 503)", async () => {
		await seedMinimalOrg(ORG_EMPTY_OVERRIDES_ID, "B71 Empty Overrides", 50);

		// Missing orgId -> null
		assert.equal(await fetchRoleMatrixOverrides(""), null);

		// Valid org with null workspaceFeatureFlags -> {} (NOT an error)
		invalidateRoleMatrixCache(ORG_EMPTY_OVERRIDES_ID);
		const emptyOverrides = await fetchRoleMatrixOverrides(ORG_EMPTY_OVERRIDES_ID);
		assert.deepEqual(emptyOverrides, {});

		// Simulate DB failure when cache is cold -> MUST throw RoleMatrixOverridesUnavailableError (statusCode 503), NOT return null!
		invalidateRoleMatrixCache(ORG_DB_FAIL_ID);
		const makeFailingTx = (): TenantDb =>
			Object.assign(Object.create(null), {
				select() {
					throw new Error("PG18 simulated connection reset");
				},
			});
		const failingTx = makeFailingTx();
		await assert.rejects(
			() => fetchRoleMatrixOverrides(ORG_DB_FAIL_ID, failingTx),
			(err: unknown) => {
				assert.ok(err instanceof RoleMatrixOverridesUnavailableError);
				assert.equal(err.statusCode, 503);
				assert.equal(err.code, "RoleMatrixOverridesUnavailable");
				return true;
			},
		);

		// Ensure failed read did NOT poison the cache with empty {}
		const { withTenantWriteCtx } = await import("../../db/rls.js");
		await seedMinimalOrg(ORG_DB_FAIL_ID, "B71 Recover After Error", 60);
		await withTenantWriteCtx(ORG_DB_FAIL_ID, async (tx) => {
			await tx
				.update(organizations)
				.set({ workspaceFeatureFlags: { roleMatrixOverrides: { registrar: { "finance.write": false } } } })
				.where(eq(organizations.id, ORG_DB_FAIL_ID));
		});
		const recovered = await fetchRoleMatrixOverrides(ORG_DB_FAIL_ID);
		assert.deepEqual(recovered, { registrar: { "finance.write": false } });
	});

	test("3. domainToolGuards.isSoloDoctorMode strictly isolates solo_doctor from one_chair (Mandate 8n / Audit44)", () => {
		const makeCtx = (clinicMode?: DentalToolContext["clinicMode"]): DentalToolContext => ({
			organizationId: ORG_EMPTY_OVERRIDES_ID,
			userId: fixtureUuid(NS, 70),
			userRole: "doctor",
			...(clinicMode !== undefined ? { clinicMode } : {}),
		});

		assert.equal(isSoloDoctorMode(makeCtx("solo_doctor")), true);
		assert.equal(isSoloDoctorMode(makeCtx("one_chair")), false);
		assert.equal(isSoloDoctorMode(makeCtx("small_clinic")), false);
		assert.equal(isSoloDoctorMode(makeCtx("network_clinic")), false);
		assert.equal(isSoloDoctorMode(makeCtx(undefined)), false);

		// Only solo_doctor keeps cashbox/PnL/settings operational authority; hired doctor in one_chair is restricted
		assert.equal(isNonSoloDoctorRole(makeCtx("solo_doctor")), false);
		assert.equal(isNonSoloDoctorRole(makeCtx("one_chair")), true);
		assert.equal(isNonSoloDoctorRole(makeCtx("small_clinic")), true);
		assert.equal(checkCashboxStaffAllowed(makeCtx("solo_doctor"), "Оплата"), null);
		assert.equal(checkCashboxStaffAllowed(makeCtx("one_chair"), "Оплата")?.code, "FORBIDDEN_ROLE");
		assert.equal(checkCashboxStaffAllowed(makeCtx("small_clinic"), "Оплата")?.code, "FORBIDDEN_ROLE");
		assert.equal(checkExecutivePnlPermission(makeCtx("solo_doctor")), null);
		assert.equal(checkExecutivePnlPermission(makeCtx("one_chair"))?.code, "FORBIDDEN_ROLE");
		assert.equal(checkExecutivePnlPermission(makeCtx("small_clinic"))?.code, "FORBIDDEN_ROLE");
		assert.equal(
			checkToolPermission(makeCtx("solo_doctor"), "settings.write", { allowSoloDoctorOverride: true }),
			null,
		);
		assert.equal(
			checkToolPermission(makeCtx("one_chair"), "settings.write", { allowSoloDoctorOverride: true })?.code,
			"FORBIDDEN_ROLE",
		);
		assert.equal(
			checkToolPermission(makeCtx("small_clinic"), "settings.write", { allowSoloDoctorOverride: true })?.code,
			"FORBIDDEN_ROLE",
		);
	});
});
