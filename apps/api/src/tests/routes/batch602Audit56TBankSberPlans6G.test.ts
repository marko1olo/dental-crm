/**
 * batch602Audit56TBankSberPlans6G.test.ts
 *
 * Real PostgreSQL 18 + FORCE RLS 6G behavioral regression suite for Batch602 (Audit56-RO):
 * 1. T-Bank /v2/Cancel REFUNDING, ASYNC_REFUNDING, REVERSING -> status "pending" ->
 *    acquiring refund route returns HTTP 202 and keeps saga TERMINAL_PENDING, blocking repeat refund (409).
 *    WebTruth source: https://developer.tbank.ru/eacq/api/ & https://www.tbank.ru/kassa/dev/payments/
 * 2. acquiringGatewayService:
 *    - When persisting providerRefundId on a pending refund saga fails after bank accepted refund,
 *      returns HTTP 503 with needsReconciliation: true (not silent 202).
 *    - sumAlreadyRefundedKopecksInTx aggregates >500 prior partial refund rows via SQL SUM (no .limit(500) truncation)
 *      and ignores negative rows with status "voided".
 * 3. acquiringAdapterFactory passes tenant-scoped circuitKey `acquiring:${orgId}:${provider}` to all 9 providers.
 * 4. sberWebhook (paymentStateTransition + idempotencyHandler):
 *    - buildSberPaymentLookupPredicates matches sberpos:, sberbank:, acquiring:sberbank:.
 *    - validateSberInvoiceInTx rejects non-empty non-UUID invoiceId with 400 InvalidInvoiceId.
 *    - sumSberPriorRefundsKopecksInTx uses SQL SUM across >500 refund rows (no .limit(500)) and excludes "voided".
 *    - onConflictDoNothing (!counterRow) on alreadyRefundedKop > 0n does NOT repeat cashbox ledger or fiscal receipt queue.
 *    - online (SBP) refund preserves method "online" and sbpKopecks (not hardcoded "card").
 *    - sberPosTransactionHandler ignores process.env.SBER_MERCHANT_ID and returns "" for absent EMV tags.
 * 5. resourceGovernorService:
 *    - Org B cannot evict Org A's lower-priority lease; Org B's acquireLease/getSnapshot mask Org A's RAM usage.
 * 6. B570 plans/portal/visits:
 *    - calculateEffectivePlanDiscount: "on_selection" does not apply discount prematurely.
 *    - stageTransitionHandler: "in_progress_abandoned" preserves Approved/Completed status while updating stage.
 *    - guardAndRollbackApprovedPlanInTx: >100 linked invoices fails closed with 409 TooManyLinkedInvoices.
 *    - pepSigner: delegates atomically to approveTreatmentPlanTx (CAS, TREATMENT_PLAN_SIGNED_PEP, single invoice, sibling declined).
 *    - portalDocumentsRoutes: Draft/404 checked BEFORE verifyOtpCode (does not burn OTP attempts),
 *      attempts_exceeded returns 429, GET /api/portal/treatment-plans runs without forcing "standard" from missing profile.
 *    - buildEffectiveDraft: distinguishes undefined (preserve) vs "" / null (explicit clear).
 * 7. vatechDirectBridgeService: decodeVatechTagBuffer decodes Windows-1251 without throwing.
 * 8. B591 packaging_type tail: legacy aliases removed from sterilizationConsumablesTypes,
 *    sterilizationEnums, shiftCloseAutoclaveSaver, and shiftAutofillDateUtils.
 */

import assert from "node:assert/strict";
import crypto from "node:crypto";
import { after, before, describe, it } from "node:test";
import { generateUuidV7 } from "@dental/shared";
import { and, eq, sql } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import {
	cashBoxes,
	cashOperations,
	communicationOutbox,
	fiscalReceiptQueue,
	organizations,
	patientInvoices,
	patients,
	payments,
	portalOtpCodes,
	sberbankTransactions,
	treatmentPlanItemsNew,
	treatmentPlans,
	users,
} from "../../db/schema.js";
import { ensureOrganizationCashBoxes } from "../../db/seeds/seed_cash_and_reasons.js";
import { withTenantReadCtx, withTenantWriteCtx } from "../../db/rls.js";
import { registerAcquiringRoutes } from "../../routes/acquiring/acquiringRoutes.js";
import { issuePepSmsOtpInTx } from "../../routes/documents/pepOtpCore.js";
import {
	buildSberPaymentLookupPredicates,
	sumSberPriorRefundsKopecksInTx,
	validateSberInvoiceInTx,
} from "../../routes/payments/sberWebhook/paymentStateTransition.js";
import { registerSberPosWebhookRoutes } from "../../routes/payments/sberWebhook/index.js";
import { registerPortalDocumentsRoutes } from "../../routes/portal/portalDocumentsRoutes.js";
import { PORTAL_TOKEN_KIND } from "../../routes/portal/types.js";
import { normalizePackagingType } from "../../routes/sanpin/shiftAutofillModules/calculators/shiftAutofillDateUtils.js";
import { resolveConsumablesToDeduct } from "../../routes/sanpin/sterilizationModules/handlers/sterilizationConsumablesTypes.js";
import { normalizeSterilizationBody } from "../../routes/sanpin/sterilizationModules/schemas/sterilizationEnums.js";
import { calculateEffectivePlanDiscount } from "../../routes/treatmentPlan/handlers/treatmentPlanTotalsCalculator.js";
import { guardAndRollbackApprovedPlanInTx } from "../../routes/treatmentPlan/handlers/mutations/treatmentPlanStatusMachine.js";
import { TreatmentPlanRouteError } from "../../routes/treatmentPlan/treatmentPlanRouteError.js";
import { treatmentPlanRoutes } from "../../routes/treatmentPlanRoutes.js";
import { buildEffectiveDraft } from "../../routes/visits/buildEffectiveDraft.js";
import { authTokenSecret, resetAuthSecretCacheForTests } from "../../security/authSecret.js";
import {
	CLINIC_TOKEN_HEADER,
	invalidateStaffSessionCache,
	STAFF_TOKEN_HEADER,
} from "../../security/identity.js";
import {
	AcquiringGatewayError,
	type AcquiringProviderCode,
	createAcquiringProviderAdapter,
	loadClinicAcquiringContextInTx,
	refundAcquiringPaymentService,
	TbankEacqAdapter,
} from "../../services/acquiring/index.js";
import { decodeVatechTagBuffer } from "../../services/dicom/vatechDirectBridgeService.js";
import { upsertClinicTaxProfileInTx } from "../../services/fiscal/taxProfileResolver.js";
import { ResourceLeaseArbitrator } from "../../services/fiscal/resourceGovernorService.js";
import { upsertClinicSecret } from "../../services/settings/clinicSecretVaultService.js";
import { signToken } from "../../utils/cryptoHelper.js";
import {
	fixtureUuid,
	purgeFixtureOrganizations,
	withFixtureTenant,
} from "../support/fixtureOrganizations.js";
import { createIdempotentTenantTestApp, createTenantTestApp } from "../support/tenantTestApp.js";

const NS = `batch602_${crypto.randomBytes(4).toString("hex")}`;
const ORG_A = fixtureUuid(NS, 1);
const ORG_B = fixtureUuid(NS, 2);
const OWNER_A = fixtureUuid(NS, 10);
const OWNER_B = fixtureUuid(NS, 11);
const PAT_A = fixtureUuid(NS, 20);
const PAT_B = fixtureUuid(NS, 21);

const INV_TBANK_PENDING = fixtureUuid(NS, 30);
const PAY_TBANK_ORIG = fixtureUuid(NS, 31);
const TX_TBANK_ORIG = fixtureUuid(NS, 32);

const INV_TBANK_FAIL = fixtureUuid(NS, 33);
const PAY_TBANK_FAIL = fixtureUuid(NS, 34);
const TX_TBANK_FAIL = fixtureUuid(NS, 35);

const INV_ACQ_SUM505 = fixtureUuid(NS, 36);
const PAY_ACQ_SUM505 = fixtureUuid(NS, 37);
const TX_ACQ_SUM505 = fixtureUuid(NS, 38);

const INV_SBER_CONFLICT = fixtureUuid(NS, 40);
const PAY_SBER_CONFLICT = fixtureUuid(NS, 41);
const TX_SBER_CONFLICT = fixtureUuid(NS, 42);

const INV_SBER_ONLINE = fixtureUuid(NS, 43);
const PAY_SBER_ONLINE = fixtureUuid(NS, 44);
const TX_SBER_ONLINE = fixtureUuid(NS, 45);

const PAY_SBER_SUM505 = fixtureUuid(NS, 46);
const PAY_SBER_LOOKUP_ACQ = fixtureUuid(NS, 47);

const PLAN_STAGE_APPROVED = fixtureUuid(NS, 50);
const PLAN_STAGE_COMPLETED = fixtureUuid(NS, 51);
const PLAN_ROLLBACK_101 = fixtureUuid(NS, 52);
const PLAN_GROUP_PEP = fixtureUuid(NS, 53);
const PLAN_PEP_MAIN = fixtureUuid(NS, 54);
const PLAN_PEP_SIBLING = fixtureUuid(NS, 55);
const PLAN_PORTAL_DRAFT = fixtureUuid(NS, 56);
const PLAN_PORTAL_ACTIVE = fixtureUuid(NS, 57);
const PLAN_PORTAL_EXCEED = fixtureUuid(NS, 58);

const SBER_POS_SECRET = "batch602-synthetic-sber-pos-secret-32chars!";
const TBANK_ORDER_PENDING = `tbank-pend-${NS.slice(-6)}`;
const TBANK_ORDER_FAIL = `tbank-fail-${NS.slice(-6)}`;
const TBANK_ORDER_SUM505 = `sum505-${NS.slice(-6)}`;
const SBER_ORDER_CONFLICT = `sber-conf-${NS.slice(-6)}`;
const SBER_ORDER_ONLINE = `sber-onl-${NS.slice(-6)}`;
const SBER_ORDER_LOOKUP = `sber-lkp-${NS.slice(-6)}`;
const SBER_ORDER_SUM505 = `sber-sum-${NS.slice(-6)}`;
const PAT_PHONE = "+7 913 602-00-01";
const OWNER_SESSION_A = `sess-b602-${NS.slice(-6)}`;

function signSberParams(params: Record<string, string>, secret: string): string {
	const sorted = Object.keys(params).sort();
	const body = `${sorted.map((k) => `${k};${params[k]}`).join(";")};`;
	return crypto.createHmac("sha256", secret).update(body).digest("hex");
}

function makeTbankAdapter(statusToReturn: string) {
	return new TbankEacqAdapter({
		terminalKey: "TBankTestKey",
		password: "TBankTestPassword",
		transport: {
			fetchFn: async () =>
				new Response(
					JSON.stringify({
						Success: true,
						ErrorCode: "0",
						PaymentId: "999001",
						Status: statusToReturn,
					}),
					{ status: 200, headers: { "content-type": "application/json" } },
				),
		},
	});
}

describe("Batch602 — Audit56-RO: T-Bank REFUNDING, SberWebhook, ResourceGovernor, B570 Plans/Portal, Vatech & Packaging (6G PG18)", { concurrency: 1 }, () => {
	let app: FastifyInstance;
	let plansApp: FastifyInstance;
	let portalApp: FastifyInstance;
	let staffTokenA = "";
	let clinicTokenA = "";
	let portalTokenA = "";
	const savedEnv = { ...process.env };

	before(async () => {
		process.env.NODE_ENV = "test";
		process.env.SBER_MERCHANT_ID = "ENV_SHOULD_BE_IGNORED_602";
		process.env.SBERBANK_POS_WEBHOOK_SECRET = SBER_POS_SECRET;
		process.env.AUTH_TOKEN_SECRET = "batch602-auth-secret-minimum-32-chars-ok!";
		process.env.CLINIC_TOKEN_SECRET = "batch602-clinic-secret-min-32-chars-ok!";
		resetAuthSecretCacheForTests();

		await purgeFixtureOrganizations([ORG_A, ORG_B]);

		await withFixtureTenant(ORG_A, async (tx) => {
			await tx.insert(organizations).values({
				id: ORG_A,
				name: "Клиника Батч 602 А",
				clinicMode: "small_clinic",
			});
			await ensureOrganizationCashBoxes(tx, ORG_A);
			await tx
				.update(cashBoxes)
				.set({ balanceKopecks: 5_000_000n })
				.where(and(eq(cashBoxes.organizationId, ORG_A), eq(cashBoxes.type, "cashless")));
			await tx.insert(cashBoxes).values({
				organizationId: ORG_A,
				name: "СБП (тест 602)",
				type: "sbp",
				isCashless: true,
				balanceKopecks: 5_000_000n,
			});
			await upsertClinicTaxProfileInTx(tx, ORG_A, {
				taxSystem: "usn_income",
				usnVatRegime: "usn_5",
				medicalVatExempt: true,
				retailDefaultVatRate: "vat_5",
				effectiveFrom: "2020-01-01",
			});
			await tx.insert(users).values({
				id: OWNER_A,
				organizationId: ORG_A,
				fullName: "Владелец 602 А",
				role: "owner",
				isActive: true,
				currentSessionId: OWNER_SESSION_A,
			});
			await tx.insert(patients).values({
				id: PAT_A,
				organizationId: ORG_A,
				fullName: "Пациент Батч 602 А",
				phone: PAT_PHONE,
				administrativeProfile: {},
			});
			await upsertClinicSecret({
				organizationId: ORG_A,
				scopeType: "org",
				scopeId: ORG_A,
				secretKey: "acquiring.tbank.terminal_key",
				providerGroup: "acquiring",
				plaintextValue: "TBankVaultKey602",
				changeSource: "api",
				tx,
			});
			await upsertClinicSecret({
				organizationId: ORG_A,
				scopeType: "org",
				scopeId: ORG_A,
				secretKey: "acquiring.tbank.password",
				providerGroup: "acquiring",
				plaintextValue: "TBankVaultPass602",
				changeSource: "api",
				tx,
			});

			await tx.insert(patientInvoices).values([
				{ id: INV_TBANK_PENDING, organizationId: ORG_A, patientId: PAT_A, status: "paid", totalPriceKopecks: 100000n },
				{ id: INV_TBANK_FAIL, organizationId: ORG_A, patientId: PAT_A, status: "paid", totalPriceKopecks: 100000n },
				{ id: INV_ACQ_SUM505, organizationId: ORG_A, patientId: PAT_A, status: "paid", totalPriceKopecks: 600000n },
				{ id: INV_SBER_CONFLICT, organizationId: ORG_A, patientId: PAT_A, status: "paid", totalPriceKopecks: 100000n },
				{ id: INV_SBER_ONLINE, organizationId: ORG_A, patientId: PAT_A, status: "paid", totalPriceKopecks: 80000n },
			]);

			await tx.insert(sberbankTransactions).values([
				{ id: TX_TBANK_ORIG, organizationId: ORG_A, patientId: PAT_A, invoiceId: INV_TBANK_PENDING, orderId: `tbank:${TBANK_ORDER_PENDING}`, amountKopecks: 100000n, status: "SETTLED" },
				{ id: TX_TBANK_FAIL, organizationId: ORG_A, patientId: PAT_A, invoiceId: INV_TBANK_FAIL, orderId: `tbank:${TBANK_ORDER_FAIL}`, amountKopecks: 100000n, status: "SETTLED" },
				{ id: TX_ACQ_SUM505, organizationId: ORG_A, patientId: PAT_A, invoiceId: INV_ACQ_SUM505, orderId: `tbank:${TBANK_ORDER_SUM505}`, amountKopecks: 600000n, status: "SETTLED" },
				{ id: TX_SBER_CONFLICT, organizationId: ORG_A, patientId: PAT_A, invoiceId: INV_SBER_CONFLICT, orderId: SBER_ORDER_CONFLICT, amountKopecks: 100000n, status: "SETTLED" },
				{ id: TX_SBER_ONLINE, organizationId: ORG_A, patientId: PAT_A, invoiceId: INV_SBER_ONLINE, orderId: SBER_ORDER_ONLINE, amountKopecks: 80000n, status: "SETTLED" },
			]);

			await tx.insert(payments).values([
				{ id: PAY_TBANK_ORIG, organizationId: ORG_A, patientId: PAT_A, invoiceId: INV_TBANK_PENDING, method: "card", status: "paid", amountKopecks: 100000n, paidAt: new Date(), clientMutationId: `acquiring:tbank:${TBANK_ORDER_PENDING}` },
				{ id: PAY_TBANK_FAIL, organizationId: ORG_A, patientId: PAT_A, invoiceId: INV_TBANK_FAIL, method: "card", status: "paid", amountKopecks: 100000n, paidAt: new Date(), clientMutationId: `acquiring:tbank:${TBANK_ORDER_FAIL}` },
				{ id: PAY_ACQ_SUM505, organizationId: ORG_A, patientId: PAT_A, invoiceId: INV_ACQ_SUM505, method: "card", status: "paid", amountKopecks: 600000n, paidAt: new Date(), clientMutationId: `acquiring:tbank:${TBANK_ORDER_SUM505}` },
				{ id: PAY_SBER_CONFLICT, organizationId: ORG_A, patientId: PAT_A, invoiceId: INV_SBER_CONFLICT, method: "card", status: "paid", amountKopecks: 100000n, paidAt: new Date(), clientMutationId: `sberpos:${SBER_ORDER_CONFLICT}` },
				{ id: PAY_SBER_ONLINE, organizationId: ORG_A, patientId: PAT_A, invoiceId: INV_SBER_ONLINE, method: "online", status: "paid", amountKopecks: 80000n, paidAt: new Date(), clientMutationId: `sberpos:${SBER_ORDER_ONLINE}` },
				{ id: PAY_SBER_SUM505, organizationId: ORG_A, patientId: PAT_A, method: "card", status: "paid", amountKopecks: 600000n, paidAt: new Date(), clientMutationId: `sberpos:${SBER_ORDER_SUM505}` },
				{ id: PAY_SBER_LOOKUP_ACQ, organizationId: ORG_A, patientId: PAT_A, method: "online", status: "paid", amountKopecks: 50000n, paidAt: new Date(), clientMutationId: `acquiring:sberbank:${SBER_ORDER_LOOKUP}` },
			]);

			// Prior partial refund + existing webhook counter row to simulate conflict retry + ignored voided rows
			await tx.insert(payments).values([
				{
					id: fixtureUuid(NS, 90),
					organizationId: ORG_A,
					patientId: PAT_A,
					parentPaymentId: PAY_SBER_CONFLICT,
					invoiceId: INV_SBER_CONFLICT,
					method: "card",
					status: "refunded",
					amountKopecks: -30000n,
					paidAt: new Date(),
					clientMutationId: `sberpos:${SBER_ORDER_CONFLICT}:refund:prev1`,
				},
				{
					id: fixtureUuid(NS, 91),
					organizationId: ORG_A,
					patientId: PAT_A,
					parentPaymentId: PAY_SBER_CONFLICT,
					invoiceId: INV_SBER_CONFLICT,
					method: "card",
					status: "refunded",
					amountKopecks: -10000n,
					paidAt: new Date(),
					clientMutationId: `sberpos:${SBER_ORDER_CONFLICT}:refund:webhook`,
				},
				{
					id: fixtureUuid(NS, 92),
					organizationId: ORG_A,
					patientId: PAT_A,
					parentPaymentId: PAY_SBER_SUM505,
					method: "card",
					status: "voided",
					amountKopecks: -50000n,
					paidAt: new Date(),
					clientMutationId: `sberpos:${SBER_ORDER_SUM505}:refund:voided`,
				},
				{
					id: fixtureUuid(NS, 93),
					organizationId: ORG_A,
					patientId: PAT_A,
					parentPaymentId: PAY_ACQ_SUM505,
					invoiceId: INV_ACQ_SUM505,
					method: "card",
					status: "voided",
					amountKopecks: -50000n,
					paidAt: new Date(),
					clientMutationId: `acquiring:tbank:${TBANK_ORDER_SUM505}:refund:voided`,
				},
			]);

			// 505 partial refunds (1000 kop each = 505000 kop) for both acquiring and sber SQL SUM checks
			const acqRefundRows = Array.from({ length: 505 }, (_, i) => ({
				id: fixtureUuid(NS, 1000 + i),
				organizationId: ORG_A,
				patientId: PAT_A,
				parentPaymentId: PAY_ACQ_SUM505,
				invoiceId: INV_ACQ_SUM505,
				method: "card" as const,
				status: "refunded" as const,
				amountKopecks: -1000n,
				paidAt: new Date(),
				clientMutationId: `acquiring:tbank:${TBANK_ORDER_SUM505}:refund:${i}`,
			}));
			const sberRefundRows = Array.from({ length: 505 }, (_, i) => ({
				id: fixtureUuid(NS, 2000 + i),
				organizationId: ORG_A,
				patientId: PAT_A,
				parentPaymentId: PAY_SBER_SUM505,
				method: "card" as const,
				status: "refunded" as const,
				amountKopecks: -1000n,
				paidAt: new Date(),
				clientMutationId: `sberpos:${SBER_ORDER_SUM505}:refund:${i}`,
			}));
			for (let offset = 0; offset < acqRefundRows.length; offset += 200) {
				await tx.insert(payments).values(acqRefundRows.slice(offset, offset + 200));
			}
			for (let offset = 0; offset < sberRefundRows.length; offset += 200) {
				await tx.insert(payments).values(sberRefundRows.slice(offset, offset + 200));
			}

			// Treatment plans for B570
			await tx.insert(treatmentPlans).values([
				{ id: PLAN_STAGE_APPROVED, organizationId: ORG_A, patientId: PAT_A, name: "Утверждённый план", title: "Утверждённый план", status: "Approved", totalPrice: "10000.00", totalPriceKopecks: 1_000_000n },
				{ id: PLAN_STAGE_COMPLETED, organizationId: ORG_A, patientId: PAT_A, name: "Завершённый план", title: "Завершённый план", status: "Completed", totalPrice: "10000.00", totalPriceKopecks: 1_000_000n },
				{ id: PLAN_ROLLBACK_101, organizationId: ORG_A, patientId: PAT_A, name: "План 101 счёт", title: "План 101 счёт", status: "Approved", totalPrice: "10000.00", totalPriceKopecks: 1_000_000n },
				{ id: PLAN_PEP_MAIN, organizationId: ORG_A, patientId: PAT_A, planGroupId: PLAN_GROUP_PEP, name: "Основной ПЭП план", title: "Основной ПЭП план", status: "Active", totalPrice: "20000.00", totalPriceKopecks: 2_000_000n },
				{ id: PLAN_PEP_SIBLING, organizationId: ORG_A, patientId: PAT_A, planGroupId: PLAN_GROUP_PEP, name: "Альтернатива ПЭП", title: "Альтернатива ПЭП", status: "Active", totalPrice: "30000.00", totalPriceKopecks: 3_000_000n },
				{ id: PLAN_PORTAL_DRAFT, organizationId: ORG_A, patientId: PAT_A, name: "Черновик портала", title: "Черновик портала", status: "Draft", totalPrice: "5000.00", totalPriceKopecks: 500_000n },
				{ id: PLAN_PORTAL_ACTIVE, organizationId: ORG_A, patientId: PAT_A, name: "Активный портала", title: "Активный портала", status: "Active", totalPrice: "15000.00", totalPriceKopecks: 1_500_000n },
				{ id: PLAN_PORTAL_EXCEED, organizationId: ORG_A, patientId: PAT_A, name: "Лимит OTP портала", title: "Лимит OTP портала", status: "Active", totalPrice: "15000.00", totalPriceKopecks: 1_500_000n },
			]);

			// 101 unpaid invoices linked to PLAN_ROLLBACK_101
			const inv101 = Array.from({ length: 101 }, (_, idx) => ({
				id: fixtureUuid(NS, 3000 + idx),
				organizationId: ORG_A,
				patientId: PAT_A,
				treatmentPlanId: PLAN_ROLLBACK_101,
				status: "draft" as const,
				totalPriceKopecks: 10000n,
			}));
			await tx.insert(patientInvoices).values(inv101);
			await tx.insert(treatmentPlanItemsNew).values([
				{ id: fixtureUuid(NS, 60), organizationId: ORG_A, planId: PLAN_PORTAL_ACTIVE, priceId: "SRV-1::Консультация", toothNumber: 11, quantity: 1, price: "15000.00", discount: "0", phase: 1 },
			]);
		});

		await withFixtureTenant(ORG_B, async (tx) => {
			await tx.insert(organizations).values({
				id: ORG_B,
				name: "Клиника Батч 602 Б",
				clinicMode: "small_clinic",
			});
			await tx.insert(users).values({
				id: OWNER_B,
				organizationId: ORG_B,
				fullName: "Владелец 602 Б",
				role: "owner",
				isActive: true,
			});
			await tx.insert(patients).values({
				id: PAT_B,
				organizationId: ORG_B,
				fullName: "Пациент Батч 602 Б",
				phone: "+7 913 602-00-02",
			});
		});

		const secret = authTokenSecret();
		staffTokenA = signToken(
			{ userId: OWNER_A, organizationId: ORG_A, role: "owner", sessionId: OWNER_SESSION_A },
			secret,
			3600,
		);
		clinicTokenA = signToken({ organizationId: ORG_A, scope: "clinic" }, secret, 3600);
		portalTokenA = signToken(
			{ kind: PORTAL_TOKEN_KIND, sub: PAT_A, organizationId: ORG_A },
			secret,
			3600,
		);

		app = createTenantTestApp();
		await registerAcquiringRoutes(app, {
			createAdapter: (ctx) =>
				ctx.providerCode === "tbank"
					? makeTbankAdapter("REFUNDING")
					: createAcquiringProviderAdapter(ctx.providerConfig),
		});
		await registerSberPosWebhookRoutes(app);
		await app.ready();

		plansApp = await createIdempotentTenantTestApp();
		await plansApp.register(treatmentPlanRoutes);
		await plansApp.ready();

		portalApp = await createIdempotentTenantTestApp();
		await portalApp.register(registerPortalDocumentsRoutes, { prefix: "/api/portal" });
		await portalApp.ready();
	});

	after(async () => {
		for (const k of Object.keys(process.env)) {
			if (!(k in savedEnv)) delete process.env[k];
		}
		Object.assign(process.env, savedEnv);
		resetAuthSecretCacheForTests();
		invalidateStaffSessionCache();

		await app?.close();
		await plansApp?.close();
		await portalApp?.close();
		await purgeFixtureOrganizations([ORG_A, ORG_B]);
	});

	it("1. T-Bank /v2/Cancel maps REFUNDING/ASYNC_REFUNDING/REVERSING to pending, returns 202, and blocks repeat refund (409)", async () => {
		for (const status of ["REFUNDING", "ASYNC_REFUNDING", "REVERSING"]) {
			const adapter = makeTbankAdapter(status);
			const res = await adapter.refundPayment({
				organizationId: ORG_A,
				providerPaymentId: "999001",
				idempotencyKeyUuidV7: generateUuidV7(),
				refundKopecks: 50000n,
				originalAmountKopecks: 100000n,
				currencyCode: "RUB",
				fiscalizationOwner: "local_kkt",
				taxSystem: "usn_income",
				refundItems: [
					{
						lineId: "1",
						name: "Услуга",
						quantity: 1n,
						unitPriceKopecks: 50000n,
						netKopecks: 50000n,
						vatRate: "vat_none",
					},
				],
			});
			assert.equal(res.status, "pending", `${status} must map to pending`);
		}

		const firstRefundRes = await app.inject({
			method: "POST",
			url: `/api/acquiring/payments/tbank/${TBANK_ORDER_PENDING}/refund`,
			headers: {
				[STAFF_TOKEN_HEADER]: staffTokenA,
				"idempotency-key": generateUuidV7(),
			},
			payload: {
				refundKopecks: 60000,
				reason: "Тестовый асинхронный возврат",
			},
		});
		assert.equal(firstRefundRes.statusCode, 202, firstRefundRes.body);
		assert.equal(firstRefundRes.json().status, "pending");

		const secondRefundRes = await app.inject({
			method: "POST",
			url: `/api/acquiring/payments/tbank/${TBANK_ORDER_PENDING}/refund`,
			headers: {
				[STAFF_TOKEN_HEADER]: staffTokenA,
				"idempotency-key": generateUuidV7(),
			},
			payload: {
				refundKopecks: 60000,
				reason: "Повторный возврат при REFUNDING",
			},
		});
		assert.equal(secondRefundRes.statusCode, 409, secondRefundRes.body);
	});

	it("2. acquiringGatewayService escalates 503 needsReconciliation when persisting pending providerRefundId fails and sums >500 refunds in SQL", async () => {
		let writeCalls = 0;
		const failingRunner = {
			runReadTx: <T,>(fn: (tx: Parameters<Parameters<typeof withTenantReadCtx>[1]>[0]) => Promise<T>) =>
				withTenantReadCtx(ORG_A, fn),
			runWriteTx: async <T,>(fn: (tx: Parameters<Parameters<typeof withTenantWriteCtx>[1]>[0]) => Promise<T>) => {
				writeCalls += 1;
				if (writeCalls >= 2) {
					throw new Error("Simulated DB outage while saving providerRefundId");
				}
				return withTenantWriteCtx(ORG_A, fn);
			},
		};
		await assert.rejects(
			() =>
				refundAcquiringPaymentService(
					failingRunner,
					{
						organizationId: ORG_A,
						provider: "tbank",
						providerPaymentId: TBANK_ORDER_FAIL,
						refundKopecks: 40000n,
						reason: "Сбой сохранения providerRefundId",
						idempotencyKeyUuidV7: generateUuidV7(),
					},
					{
						createAdapter: () => makeTbankAdapter("REFUNDING"),
					},
				),
			(err: unknown) => {
				assert.ok(err instanceof AcquiringGatewayError);
				assert.equal(err.statusCode, 503);
				assert.equal(err.needsReconciliation, true);
				return true;
			},
		);

		// SQL SUM guard: 505 * 1000 = 505000 refunded (ignoring 50000 voided) out of 600000 -> remaining 95000; 100000 MUST fail 409!
		await assert.rejects(
			() =>
				refundAcquiringPaymentService(
					{
						runReadTx: (fn) => withTenantReadCtx(ORG_A, fn),
						runWriteTx: (fn) => withTenantWriteCtx(ORG_A, fn),
					},
					{
						organizationId: ORG_A,
						provider: "tbank",
						providerPaymentId: TBANK_ORDER_SUM505,
						refundKopecks: 100000n,
						reason: "Превышение остатка после 505 возвратов",
						idempotencyKeyUuidV7: generateUuidV7(),
					},
					{
						createAdapter: () => makeTbankAdapter("REFUNDED"),
					},
				),
			(err: unknown) => {
				assert.ok(err instanceof AcquiringGatewayError);
				assert.equal(err.statusCode, 409);
				return true;
			},
		);
	});

	it("3. acquiringAdapterFactory sets tenant-scoped circuitKey on all 9 providers", async () => {
		const providers: AcquiringProviderCode[] = [
			"tbank", "yookassa", "alfa", "tochka", "sberbank", "stripe", "kaspi", "payme", "click",
		];
		const tempEnv = { ...process.env };
		try {
			process.env.TBANK_TERMINAL_KEY = "env-tbank-k";
			process.env.TBANK_TERMINAL_PASSWORD = "env-tbank-p";
			process.env.YOOKASSA_SHOP_ID = "shop123";
			process.env.YOOKASSA_SECRET_KEY = "yk_secret";
			process.env.ALFABANK_API_TOKEN = "alfa_tok";
			process.env.ALFABANK_WEBHOOK_SECRET = "alfa_wh";
			process.env.TOCHKA_API_TOKEN = "tochka_jwt";
			process.env.TOCHKA_CUSTOMER_CODE = "cust1";
			process.env.SBERBANK_TERMINAL_TOKEN = "sber_tok";
			process.env.SBERBANK_WEBHOOK_SECRET = "sber_wh";
			process.env.STRIPE_SECRET_KEY = "sk_test_602";
			process.env.STRIPE_WEBHOOK_SECRET = "stripe_wh";
			process.env.KASPI_PAY_MERCHANT_ID = "kaspi_m";
			process.env.KASPI_PAY_API_KEY = "kaspi_t";
			process.env.KASPI_PAY_WEBHOOK_SECRET = "kaspi_wh";
			process.env.PAYME_MERCHANT_ID = "payme_m";
			process.env.PAYME_SECRET_KEY = "payme_k";
			process.env.CLICK_SERVICE_ID = "123";
			process.env.CLICK_MERCHANT_ID = "456";
			process.env.CLICK_SECRET_KEY = "click_s";

			await withTenantReadCtx(ORG_A, async (tx) => {
				for (const provider of providers) {
					const ctx = await loadClinicAcquiringContextInTx(tx, ORG_A, provider, {
						allowEnvFallback: true,
					});
					assert.equal(
						ctx.providerConfig.circuitKey,
						`acquiring:${ORG_A}:${provider}`,
						`Provider ${provider} must use tenant-scoped circuitKey`,
					);
				}
			});
		} finally {
			for (const k of Object.keys(process.env)) {
				if (!(k in tempEnv)) delete process.env[k];
			}
			Object.assign(process.env, tempEnv);
		}
	});

	it("4. sberWebhook: 3-prefix lookup, non-UUID 400, SQL SUM >500 (excl voided), no double ledger on conflict, online method preserved, no env/EMV fakes", async () => {
		await withTenantReadCtx(ORG_A, async (tx) => {
			const [matched] = await tx
				.select({ id: payments.id })
				.from(payments)
				.where(and(eq(payments.organizationId, ORG_A), buildSberPaymentLookupPredicates(SBER_ORDER_LOOKUP)));
			assert.equal(matched?.id, PAY_SBER_LOOKUP_ACQ);

			const badInv = await validateSberInvoiceInTx(tx, ORG_A, "not-a-uuid", PAT_A, { requireOpenForSale: true });
			assert.equal(badInv.ok, false);
			if (!badInv.ok) assert.equal(badInv.statusCode, 400);

			const sumKop = await sumSberPriorRefundsKopecksInTx(tx, ORG_A, SBER_ORDER_SUM505, PAY_SBER_SUM505);
			assert.equal(sumKop, 505000n, "SQL SUM must include all 505 refunded rows and exclude voided -50000 row");
		});

		// Conflict retry on alreadyRefundedKop > 0n with existing :refund:webhook counter row -> 0 new cashOperations or fiscalReceiptQueue!
		const conflictParams = { orderId: SBER_ORDER_CONFLICT, status: "REFUNDED" };
		const conflictRes = await app.inject({
			method: "POST",
			url: "/api/payments/sberbank/pos/webhook",
			payload: { ...conflictParams, checksum: signSberParams(conflictParams, SBER_POS_SECRET) },
		});
		assert.equal(conflictRes.statusCode, 200, conflictRes.body);

		await withTenantReadCtx(ORG_A, async (tx) => {
			const ops = await tx
				.select({ id: cashOperations.id })
				.from(cashOperations)
				.where(and(eq(cashOperations.organizationId, ORG_A), eq(cashOperations.invoiceId, INV_SBER_CONFLICT)));
			assert.equal(ops.length, 0, "Conflict on counter row MUST NOT post duplicate cashbox ledger operation");

			const receipts = await tx
				.select({ id: fiscalReceiptQueue.id })
				.from(fiscalReceiptQueue)
				.where(and(eq(fiscalReceiptQueue.organizationId, ORG_A), eq(fiscalReceiptQueue.paymentId, PAY_SBER_CONFLICT)));
			assert.equal(receipts.length, 0, "Conflict on counter row MUST NOT enqueue duplicate fiscal receipt");
		});

		// Online (SBP) refund keeps method "online" and sbpKopecks (not "card" / electronicCardKopecks)
		const onlineParams = { orderId: SBER_ORDER_ONLINE, status: "REFUNDED" };
		const onlineRes = await app.inject({
			method: "POST",
			url: "/api/payments/sberbank/pos/webhook",
			payload: { ...onlineParams, checksum: signSberParams(onlineParams, SBER_POS_SECRET) },
		});
		assert.equal(onlineRes.statusCode, 200, onlineRes.body);

		await withTenantReadCtx(ORG_A, async (tx) => {
			const [op] = await tx
				.select({
					cashBoxType: cashBoxes.type,
					metadata: cashOperations.metadata,
				})
				.from(cashOperations)
				.innerJoin(cashBoxes, eq(cashOperations.cashBoxId, cashBoxes.id))
				.where(and(eq(cashOperations.organizationId, ORG_A), eq(cashOperations.invoiceId, INV_SBER_ONLINE)));
			assert.equal(op?.cashBoxType, "sbp", `Expected SBP cashbox for online refund, got ${String(op?.cashBoxType)}`);

			const [fq] = await tx
				.select({ payloadJson: fiscalReceiptQueue.payloadJson })
				.from(fiscalReceiptQueue)
				.where(and(eq(fiscalReceiptQueue.organizationId, ORG_A), eq(fiscalReceiptQueue.paymentId, PAY_SBER_ONLINE)));
			const rawJson = JSON.stringify(fq?.payloadJson ?? {});
			assert.ok(rawJson.includes('"sbpKopecks":80000') || rawJson.includes('"type":"electronically"') || rawJson.includes('"sum":80000'), rawJson);
			assert.ok(!rawJson.includes('"electronicCardKopecks":80000'), rawJson);
		});

		// sberPosTransactionHandler ignores process.env.SBER_MERCHANT_ID and emits "" for missing EMV tags
		const txRes = await app.inject({
			method: "POST",
			url: "/api/payments/sberbank/pos/transaction",
			headers: {
				[STAFF_TOKEN_HEADER]: staffTokenA,
				"idempotency-key": generateUuidV7(),
			},
			payload: {
				operation: "sale",
				amountKopecks: 10000,
				patientId: PAT_A,
				originalRrn: "998877665544",
				originalAuthCode: "AA11BB",
			},
		});
		assert.equal(txRes.statusCode, 200, txRes.body);
		const txBody = txRes.json();
		assert.equal(txBody.merchantId, "");
		assert.equal(txBody.cardIssuer, null);
		assert.equal(txBody.aid, null);
		assert.equal(txBody.tvr, null);
	});

	it("5. ResourceLeaseArbitrator isolates eviction and masks other tenants' RAM usage", () => {
		const arb = new ResourceLeaseArbitrator("potato_4gb");
		// potato_4gb leasePoolBudgetMb = 448; fill 320 (stt_on_device P1) + 64 (cbct_slicer P2) + 64 (backup_vault P2) = 448 MB for ORG_A
		const leaseA1 = arb.acquireLease(
			{ workload: "stt_on_device", holderId: "job-a1", requestedRamMb: 320, ttlMs: 60_000 },
			{ organizationId: ORG_A },
		);
		const leaseA2 = arb.acquireLease(
			{ workload: "cbct_slicer", holderId: "job-a2", requestedRamMb: 64, ttlMs: 60_000 },
			{ organizationId: ORG_A },
		);
		const leaseA3 = arb.acquireLease(
			{ workload: "backup_vault", holderId: "job-a3", requestedRamMb: 64, ttlMs: 60_000 },
			{ organizationId: ORG_A },
		);
		assert.equal(leaseA1.granted, true);
		assert.equal(leaseA2.granted, true);
		assert.equal(leaseA3.granted, true);

		const snapB = arb.getSnapshot(Date.now(), ORG_B);
		assert.equal(snapB.usedRamMb, 0);
		assert.equal(snapB.availableRamMb, snapB.budget.leasePoolBudgetMb);

		// Org B requests 32 MB with highest priority (kkt_fiscal P0) -> MUST NOT evict Org A's P2 leases!
		const leaseB = arb.acquireLease(
			{ workload: "kkt_fiscal", holderId: "job-b", requestedRamMb: 32, ttlMs: 60_000 },
			{ organizationId: ORG_B },
		);
		assert.equal(leaseB.granted, false);
		assert.equal(leaseB.reason, "denied_higher_priority_active");
		assert.equal(leaseB.usedRamMb, 0);
		assert.equal(leaseB.availableRamMb, snapB.budget.leasePoolBudgetMb);

		const snapAAfter = arb.getSnapshot(Date.now(), ORG_A);
		assert.equal(snapAAfter.activeLeases.length, 3);
		assert.equal(snapAAfter.usedRamMb, 448);
	});

	it("6. B570: on_selection discount, in_progress_abandoned status, >100 invoice rollback 409, pepSigner SSOT, portal Draft-before-OTP & 429 & GET plans, buildEffectiveDraft clear", async () => {
		const onSel = calculateEffectivePlanDiscount({
			baseTotalKopecks: 1_000_000,
			discountMode: "on_selection",
			planDiscountPercent: 20,
			planDiscountKopecks: 200_000n,
		});
		assert.equal(onSel.discountKopecks, 0);
		assert.equal(onSel.finalTotalKopecks, 1_000_000);

		const stageAppRes = await plansApp.inject({
			method: "POST",
			url: `/api/v1/treatment-plans/${PLAN_STAGE_APPROVED}/transition-stage`,
			headers: { [CLINIC_TOKEN_HEADER]: clinicTokenA, [STAFF_TOKEN_HEADER]: staffTokenA, "idempotency-key": generateUuidV7() },
			payload: { targetStage: "in_progress_abandoned", reason: "Пауза" },
		});
		assert.equal(stageAppRes.statusCode, 200, stageAppRes.body);
		assert.equal(stageAppRes.json().newStatus, "Approved");

		const stageCompRes = await plansApp.inject({
			method: "POST",
			url: `/api/v1/treatment-plans/${PLAN_STAGE_COMPLETED}/transition-stage`,
			headers: { [CLINIC_TOKEN_HEADER]: clinicTokenA, [STAFF_TOKEN_HEADER]: staffTokenA, "idempotency-key": generateUuidV7() },
			payload: { targetStage: "in_progress_abandoned", reason: "Повторная пауза" },
		});
		assert.equal(stageCompRes.statusCode, 200, stageCompRes.body);
		assert.equal(stageCompRes.json().newStatus, "Completed");

		await withTenantWriteCtx(ORG_A, async (tx) => {
			await assert.rejects(
				() =>
					guardAndRollbackApprovedPlanInTx(tx, {
						organizationId: ORG_A,
						patientId: PAT_A,
						planId: PLAN_ROLLBACK_101,
						targetStatus: "Active",
						now: new Date(),
					}),
				(err: unknown) => {
					assert.ok(err instanceof TreatmentPlanRouteError);
					assert.equal(err.statusCode, 409);
					assert.equal(err.errorCode, "TooManyLinkedInvoices");
					return true;
				},
			);
		});

		// pepSigner delegates to approveTreatmentPlanTx -> sibling declined & single invoice created
		const reqOtpRes = await plansApp.inject({
			method: "POST",
			url: `/api/treatment-plans/${PLAN_PEP_MAIN}/sign-pep`,
			headers: { [CLINIC_TOKEN_HEADER]: clinicTokenA, [STAFF_TOKEN_HEADER]: staffTokenA, "idempotency-key": generateUuidV7() },
			payload: { action: "request_code", method: "sms", phone: PAT_PHONE },
		});
		assert.equal(reqOtpRes.statusCode, 200, reqOtpRes.body);
		const [smsRow] = await withTenantReadCtx(ORG_A, (tx) =>
			tx
				.select({ body: communicationOutbox.body })
				.from(communicationOutbox)
				.where(and(eq(communicationOutbox.organizationId, ORG_A), eq(communicationOutbox.patientId, PAT_A)))
				.orderBy(sql`${communicationOutbox.createdAt} DESC`)
				.limit(1),
		);
		const otpMatch = smsRow?.body.match(/DENTE:\s*(\d{6})/);
		assert.ok(otpMatch?.[1]);
		const signRes = await plansApp.inject({
			method: "POST",
			url: `/api/treatment-plans/${PLAN_PEP_MAIN}/sign-pep`,
			headers: { [CLINIC_TOKEN_HEADER]: clinicTokenA, [STAFF_TOKEN_HEADER]: staffTokenA, "idempotency-key": generateUuidV7() },
			payload: { action: "confirm", method: "sms", code: otpMatch[1], signerName: "Пациент 602" },
		});
		assert.equal(signRes.statusCode, 200, signRes.body);
		await withTenantReadCtx(ORG_A, async (tx) => {
			const [sibling] = await tx
				.select({ status: treatmentPlans.status })
				.from(treatmentPlans)
				.where(eq(treatmentPlans.id, PLAN_PEP_SIBLING));
			assert.equal(sibling?.status, "Rejected");
			const createdInvs = await tx
				.select({ id: patientInvoices.id })
				.from(patientInvoices)
				.where(and(eq(patientInvoices.organizationId, ORG_A), eq(patientInvoices.treatmentPlanId, PLAN_PEP_MAIN)));
			assert.equal(createdInvs.length, 1);
		});

		// Portal: Draft check runs BEFORE OTP verification (attempt_count stays 0!)
		await withTenantWriteCtx(ORG_A, async (tx) => {
			await issuePepSmsOtpInTx({
				tx,
				organizationId: ORG_A,
				patientId: PAT_A,
				phone: PAT_PHONE,
				dedupeScopeKey: PLAN_PORTAL_DRAFT,
				targetEntityType: "treatment_plan",
				targetEntityId: PLAN_PORTAL_DRAFT,
				purpose: "pep_sign_treatment_plan",
				enforceCooldown: false,
				smsBody: (c) => `Code: ${c}`,
			});
			await issuePepSmsOtpInTx({
				tx,
				organizationId: ORG_A,
				patientId: PAT_A,
				phone: PAT_PHONE,
				dedupeScopeKey: PLAN_PORTAL_EXCEED,
				targetEntityType: "treatment_plan",
				targetEntityId: PLAN_PORTAL_EXCEED,
				purpose: "pep_sign_treatment_plan",
				enforceCooldown: false,
				smsBody: (c) => `Code: ${c}`,
			});
		});

		const draftApproveRes = await portalApp.inject({
			method: "POST",
			url: `/api/portal/treatment-plans/${PLAN_PORTAL_DRAFT}/approve`,
			headers: { authorization: `Bearer ${portalTokenA}`, "idempotency-key": generateUuidV7() },
			payload: { pepCode: "000000" },
		});
		assert.equal(draftApproveRes.statusCode, 409, draftApproveRes.body);
		await withTenantReadCtx(ORG_A, async (tx) => {
			const [otpRow] = await tx
				.select({ attemptCount: portalOtpCodes.attemptCount })
				.from(portalOtpCodes)
				.where(and(eq(portalOtpCodes.organizationId, ORG_A), eq(portalOtpCodes.targetEntityId, PLAN_PORTAL_DRAFT)));
			assert.equal(otpRow?.attemptCount, 0, "Draft 409 MUST NOT burn OTP attempt_count");
		});

		// Exhaust OTP attempts -> 429 OtpAttemptsExceeded
		let lastStatus = 0;
		for (let i = 0; i < 6; i += 1) {
			const r = await portalApp.inject({
				method: "POST",
				url: `/api/portal/treatment-plans/${PLAN_PORTAL_EXCEED}/approve`,
				headers: { authorization: `Bearer ${portalTokenA}`, "idempotency-key": generateUuidV7() },
				payload: { pepCode: "111111" },
			});
			lastStatus = r.statusCode;
			if (lastStatus === 429) break;
		}
		assert.equal(lastStatus, 429, "Portal approve MUST return 429 on OTP attempts exceeded");

		// GET /api/portal/treatment-plans executes cleanly with unset selectedTreatmentTier
		const plansGetRes = await portalApp.inject({
			method: "GET",
			url: "/api/portal/treatment-plans",
			headers: { authorization: `Bearer ${portalTokenA}` },
		});
		assert.equal(plansGetRes.statusCode, 200, plansGetRes.body);

		// buildEffectiveDraft distinguishes undefined vs "" / null
		const cleared = buildEffectiveDraft(
			{ complaint: "", anamnesis: null, objectiveStatus: undefined, diagnosis: "", treatmentPlan: "Новый план" },
			{ complaint: "Старая жалоба", anamnesis: "Старый анамнез", objectiveStatus: "Старый статус", diagnosis: "K02.1", treatmentPlan: "Старый план" },
		);
		assert.equal(cleared.complaint, null);
		assert.equal(cleared.anamnesis, null);
		assert.equal(cleared.objectiveStatus, "Старый статус");
		assert.equal(cleared.diagnosis, null);
		assert.equal(cleared.treatmentPlan, "Новый план");
	});

	it("7. vatechDirectBridgeService decodes Windows-1251 .tag buffer and B591 removes legacy packaging aliases", () => {
		// Windows-1251 bytes for "PATIENTNAME=Иванов"
		const cp1251 = Buffer.from([
			...Buffer.from("PATIENTNAME=", "ascii"),
			0xc8, 0xe2, 0xe0, 0xed, 0xee, 0xe2,
		]);
		assert.equal(decodeVatechTagBuffer(cp1251), "PATIENTNAME=Иванов");

		for (const legacy of ["bix", "unpacked", "kraft_pouch", "kraft_bag", "kraft_bag_combined", "kraft_self_seal"]) {
			assert.equal(normalizePackagingType(legacy), null, `Legacy ${legacy} must return null`);
			assert.deepEqual(resolveConsumablesToDeduct(10, legacy, null), [], `Legacy ${legacy} must not deduct pouches`);
			assert.equal(normalizeSterilizationBody({ packagingType: legacy }).packagingType, legacy);
		}
		assert.equal(normalizePackagingType("kraft_heat_sealed"), "kraft_heat_sealed");
		assert.equal(resolveConsumablesToDeduct(10, "kraft_heat_sealed", null).length, 1);
	});
});
