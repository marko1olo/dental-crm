/**
 * rt8SsrfAndCommissionAudit6G.test.ts — Real PG18 6G security, ledger & audit-diff suite (RT-8).
 *
 * Verifies:
 * 1. `allowTestLoopback` cannot be smuggled via HTTP payloads on calendarSyncRoutes,
 *    openPlatformRoutes, or aggregatorsRoutes (rejected 400 by `.strict()` Zod schemas)
 *    and loopback targets fail closed with 403 SSRF errors without server DI.
 *    Direct adapter call with poisoned `config.allowTestLoopback` still fails closed with 403.
 * 2. `acquiringGatewayService` partial refund webhooks:
 *    - Two DISTINCT equal partial refunds WITHOUT `providerRefundId` (differing by RRN or x-event-id)
 *      both settle into `payments` and both debit cashless `cash_boxes` / `cash_operations`.
 *    - Replaying an identical refund webhook (even with reordered JSON keys) is idempotent (1 row, 1 debit).
 *    - Two DISTINCT equal YooKassa `refund.succeeded` webhooks WITH `providerRefundId` both settle;
 *      replaying the first is idempotent.
 * 3. `PUT /api/settings/staff/:staffId/commission` persists honest `oldState` / `newState`
 *    into `clinical_audit_logs.meta` (joined by `audit_events.id`) and a readable diff in `audit_events.reason`.
 */

import assert from "node:assert/strict";
import { after, before, describe, test } from "node:test";
import { generateUuidV7 } from "@dental/shared";
import { and, desc, eq, sql } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import { withTenantReadCtx, withTenantWriteCtx } from "../db/rls.js";
import {
	auditEvents,
	cashBoxes,
	cashBoxShifts,
	cashOperations,
	clinicalAuditLogs,
	clinics,
	organizations,
	patients,
	paymentExecutionSagas,
	payments,
	sberbankTransactions,
	users,
} from "../db/schema.js";
import { registerAggregatorsRouteEndpoints } from "../routes/integrations/aggregators/aggregatorsRoutes.js";
import { AggregatorGatewayError } from "../routes/integrations/aggregators/aggregatorTransport.js";
import type { AggregatorResolvedConfig } from "../routes/integrations/aggregators/aggregatorTypes.js";
import { yandexMapsBookingAdapter } from "../routes/integrations/aggregators/yandexMapsBookingAdapter.js";
import { registerCalendarSyncRoutes } from "../routes/integrations/calendarSyncRoutes.js";
import { registerStaffCommissionAndAuthorityRoutes } from "../routes/settings/staff/commissionAndAuthorityRoutes.js";
import { registerV3B5OpenPlatformRoutes } from "../routes/v3b5/openPlatformRoutes.js";
import { authTokenSecret } from "../security/authSecret.js";
import { invalidateStaffSessionCache } from "../security/identity.js";
import { issueStaffSession } from "../security/staffSessionService.js";
import {
	type AcquiringTxRunner,
	buildCompositeOrderId,
	processAcquiringWebhookService,
} from "../services/acquiring/acquiringGatewayService.js";
import type { AcquiringProviderCode } from "../services/acquiring/acquiringProviderAdapter.js";
import { computeTbankToken } from "../services/acquiring/tbankEacqAdapter.js";
import { signToken } from "../utils/cryptoHelper.js";
import {
	fixtureUuid,
	purgeFixtureOrganizations,
	withFixtureTenant,
} from "./support/fixtureOrganizations.js";
import { createIdempotentTenantTestApp } from "./support/tenantTestApp.js";

const NS = `rt8SsrfAndCommissionAudit6G_${Date.now()}`;
const ORG_ID = fixtureUuid(NS, 1);
const CLINIC_ID = fixtureUuid(NS, 2);
const OWNER_ID = fixtureUuid(NS, 10);
const DOCTOR_ID = fixtureUuid(NS, 11);
const PATIENT_ID = fixtureUuid(NS, 20);
const BOX_MAIN_ID = fixtureUuid(NS, 30);
const BOX_CASHLESS_ID = fixtureUuid(NS, 31);

function makePgTxRunner(organizationId: string): AcquiringTxRunner {
	return {
		runReadTx: (fn) => withTenantReadCtx(organizationId, fn),
		runWriteTx: (fn) => withTenantWriteCtx(organizationId, fn),
	};
}

describe("RT-8 6G — allowTestLoopback SSRF, equal partial refunds, and commission audit diff", () => {
	let app: FastifyInstance;
	let clinicToken: string;
	let ownerToken: string;

	before(async () => {
		await purgeFixtureOrganizations([ORG_ID]);
		await withFixtureTenant(ORG_ID, async (tx) => {
			await tx.insert(organizations).values({
				id: ORG_ID,
				name: "RT-8 Security & Ledger Clinic",
				inn: "7701234567",
			});
			await tx.insert(clinics).values({
				id: CLINIC_ID,
				organizationId: ORG_ID,
				name: "Main Branch",
				timezone: "Europe/Moscow",
			});
			await tx.insert(users).values([
				{
					id: OWNER_ID,
					organizationId: ORG_ID,
					fullName: "Owner RT8",
					email: "owner.rt8@dente.local",
					role: "owner",
					isActive: true,
				},
				{
					id: DOCTOR_ID,
					organizationId: ORG_ID,
					fullName: "Doctor RT8",
					email: "doc.rt8@dente.local",
					role: "doctor",
					isActive: true,
				},
			]);
			await tx.insert(patients).values({
				id: PATIENT_ID,
				organizationId: ORG_ID,
				fullName: "Patient RT8",
				phone: "+79009000011",
				status: "active",
			});
			await tx.insert(cashBoxes).values([
				{
					id: BOX_MAIN_ID,
					organizationId: ORG_ID,
					name: "Main Cash",
					type: "main",
					isMain: true,
					isCashless: false,
					balanceKopecks: 500_000n,
				},
				{
					id: BOX_CASHLESS_ID,
					organizationId: ORG_ID,
					name: "Cashless Box",
					type: "cashless",
					isMain: false,
					isCashless: true,
					balanceKopecks: 400_000n,
				},
			]);
			await tx.insert(cashBoxShifts).values({
				organizationId: ORG_ID,
				cashBoxId: BOX_CASHLESS_ID,
				openedByUserId: OWNER_ID,
				status: "open",
				startBalanceKopecks: 400_000n,
			});
		});

		const issued = await issueStaffSession({
			organizationId: ORG_ID,
			user: {
				id: OWNER_ID,
				fullName: "Owner RT8",
				role: "owner",
				isMedicalWorker: true,
				canSignMedicalRecords: true,
			},
		});
		ownerToken = issued.staffToken;
		clinicToken = signToken({ organizationId: ORG_ID }, authTokenSecret());

		app = await createIdempotentTenantTestApp();
		await registerCalendarSyncRoutes(app);
		await registerV3B5OpenPlatformRoutes(app);
		await registerAggregatorsRouteEndpoints(app);
		registerStaffCommissionAndAuthorityRoutes(app);
		await app.ready();
	});

	after(async () => {
		await app?.close();
		invalidateStaffSessionCache(OWNER_ID, ORG_ID);
		await purgeFixtureOrganizations([ORG_ID]);
	});

	test("1. Client-supplied allowTestLoopback is rejected across calendar, open-platform, and aggregator HTTP endpoints, and ignored in adapter config", async () => {
		const headers = {
			"content-type": "application/json",
			authorization: `Bearer ${ownerToken}`,
			"x-dente-clinic-token": clinicToken,
			"x-dente-staff-token": ownerToken,
		};

		// A. Calendar Sync
		const calInject = await app.inject({
			method: "POST",
			url: "/api/integrations/calendar-sync/config",
			headers: { ...headers, "idempotency-key": generateUuidV7() },
			payload: {
				provider: "generic_caldav",
				calendarUrl: "http://127.0.0.1:9999/dav",
				allowTestLoopback: true,
			},
		});
		assert.equal(calInject.statusCode, 400, calInject.body);

		const calSsrf = await app.inject({
			method: "POST",
			url: "/api/integrations/calendar-sync/config",
			headers: { ...headers, "idempotency-key": generateUuidV7() },
			payload: {
				provider: "generic_caldav",
				calendarUrl: "http://127.0.0.1:9999/dav",
			},
		});
		assert.equal(calSsrf.statusCode, 403, calSsrf.body);
		assert.equal(calSsrf.json().error, "CALDAV_SSRF_BLOCKED");

		// B. Open Platform outbound webhooks
		const whInject = await app.inject({
			method: "POST",
			url: "/api/platform/webhooks",
			headers: { ...headers, "idempotency-key": generateUuidV7() },
			payload: {
				name: "Evil Hook",
				targetUrl: "http://127.0.0.1:9999/hook",
				eventTypes: ["appointment.created"],
				allowTestLoopback: true,
			},
		});
		assert.equal(whInject.statusCode, 400, whInject.body);

		const whSsrf = await app.inject({
			method: "POST",
			url: "/api/platform/webhooks",
			headers: { ...headers, "idempotency-key": generateUuidV7() },
			payload: {
				name: "Loopback Hook",
				targetUrl: "http://127.0.0.1:9999/hook",
				eventTypes: ["appointment.created"],
			},
		});
		assert.equal(whSsrf.statusCode, 403, whSsrf.body);
		assert.equal(whSsrf.json().error, "WEBHOOK_SSRF_BLOCKED");

		// C. Aggregators (settings, health-probe, status-sync)
		for (const req of [
			{
				method: "PUT" as const,
				url: "/api/integrations/aggregators/settings",
				payload: {
					channel: "yandex_maps",
					isEnabled: true,
					clinicExternalId: "rt8-ym",
					webhookUrl: "http://127.0.0.1:9999/hook",
					allowTestLoopback: true,
				},
			},
			{
				method: "POST" as const,
				url: "/api/integrations/aggregators/yandex_maps/health-probe",
				payload: {
					healthProbeUrl: "http://127.0.0.1:9999/probe",
					allowTestLoopback: true,
				},
			},
			{
				method: "POST" as const,
				url: "/api/integrations/aggregators/yandex_maps/status-sync",
				payload: {
					externalBookingId: "ext-1",
					status: "canceled",
					allowTestLoopback: true,
				},
			},
		]) {
			const res = await app.inject({
				method: req.method,
				url: req.url,
				headers: { ...headers, "idempotency-key": generateUuidV7() },
				payload: req.payload,
			});
			assert.equal(res.statusCode, 400, `${req.url}: ${res.body}`);
		}

		// D. Even if a legacy JSON row carried allowTestLoopback:true, adapter MUST ignore it
		const poisonedConfig: AggregatorResolvedConfig & { allowTestLoopback?: boolean } = {
			organizationId: ORG_ID,
			channel: "yandex_maps",
			isEnabled: true,
			clinicExternalId: "rt8-ym",
			webhookUrl: "http://127.0.0.1:9999/hook",
			autoConfirmBookings: true,
			yandexBusinessPaidContract: false,
			commissionModel: "none",
			commissionKopecks: 0,
			commissionBps: 0,
			slotHorizonDays: 14,
			updatedAtIso: new Date().toISOString(),
			apiToken: "synthetic-token",
			webhookSecret: "synthetic-secret",
			allowTestLoopback: true,
		};
		await assert.rejects(
			() =>
				yandexMapsBookingAdapter.syncBookingStatus({
					organizationId: ORG_ID,
					channel: "yandex_maps",
					externalBookingId: "ext-poison",
					appointmentId: generateUuidV7(),
					status: "canceled",
					yandexBusinessPaidContract: false,
					clinicTimeZone: "Europe/Moscow",
					occurredAtIso: new Date().toISOString(),
					config: poisonedConfig,
				}),
			(err: unknown) =>
				err instanceof AggregatorGatewayError &&
				err.statusCode === 403 &&
				err.code === "AGGREGATOR_SSRF_BLOCKED",
		);
	});

	test("2. Equal partial refund webhooks both record without colliding (without & with providerRefundId), while exact retries remain idempotent and cashbox debits match", async () => {
		const txRunnerFactory = (orgId: string) => makePgTxRunner(orgId);
		const terminalKey = "RT8TermKey";
		const password = "RT8TbankPassword!";
		const tbankDeps = {
			resolveOrganizationIdOverride: async () => ORG_ID,
			resolveClinicContext: async (
				_tx: unknown,
				_orgId: string,
				providerCode: AcquiringProviderCode,
			) => ({
				providerCode,
				fiscalizationOwner: "local_kkt" as const,
				providerConfig: { providerCode: "tbank" as const, terminalKey, password },
			}),
		};

		// A. Two DISTINCT equal 1000 RUB (100_000 kop) partial refunds WITHOUT RefundId (different RRN)
		const payIdTbank = "tb-rt8-equal-refunds";
		const orderIdTbank = buildCompositeOrderId("tbank", payIdTbank);
		await withTenantWriteCtx(ORG_ID, async (tx) => {
			await tx.insert(sberbankTransactions).values({
				organizationId: ORG_ID,
				patientId: PATIENT_ID,
				orderId: orderIdTbank,
				amountKopecks: 300_000n,
				status: "success",
			});
			await tx.insert(payments).values({
				organizationId: ORG_ID,
				patientId: PATIENT_ID,
				method: "card",
				status: "paid",
				amountKopecks: 300_000n,
				paidAt: new Date(),
				clientMutationId: `acquiring:${orderIdTbank}`,
			});
		});

		const sendTbSigned = async (
			extra: Record<string, string>,
			headers: Record<string, string> = {},
			reverseKeys = false,
		) => {
			const base: Record<string, unknown> = {
				TerminalKey: terminalKey,
				PaymentId: payIdTbank,
				Status: "PARTIAL_REFUNDED",
				Amount: 100_000,
				...extra,
			};
			base.Token = computeTbankToken(base, password);
			const payload = reverseKeys
				? Object.fromEntries(Object.entries(base).reverse())
				: base;
			return processAcquiringWebhookService(
				txRunnerFactory,
				{
					provider: "tbank",
					rawBodyBuffer: Buffer.from(JSON.stringify(payload), "utf8"),
					parsedBody: payload,
					headers,
				},
				tbankDeps,
			);
		};

		const r1 = await sendTbSigned({ RRN: "rrn-equal-001" });
		assert.equal(r1.statusCode, 200);
		assert.equal(r1.body.processed, true);

		// Retry of r1 with reordered JSON keys -> idempotent replay!
		const r1Retry = await sendTbSigned({ RRN: "rrn-equal-001" }, {}, true);
		assert.equal(r1Retry.statusCode, 200);
		assert.equal(r1Retry.body.processed, false);
		assert.equal(r1Retry.body.reason, "already_refunded");

		// Distinct second equal 1000 RUB refund (different RRN) -> MUST be recorded!
		const r2 = await sendTbSigned({ RRN: "rrn-equal-002" });
		assert.equal(r2.statusCode, 200);
		assert.equal(r2.body.processed, true);

		// Third equal 1000 RUB refund distinguished ONLY by x-event-id header -> reaches 300_000n full refund!
		const r3a = await sendTbSigned(
			{ RRN: "rrn-header-only" },
			{ "x-event-id": "evt-refund-3" },
		);
		assert.equal(r3a.statusCode, 200);
		assert.equal(r3a.body.processed, true);
		assert.equal(r3a.body.status, "refunded");

		// Replay of r3a -> idempotent!
		const r3aDup = await sendTbSigned(
			{ RRN: "rrn-header-only" },
			{ "x-event-id": "evt-refund-3" },
		);
		assert.equal(r3aDup.statusCode, 200);
		assert.equal(r3aDup.body.processed, false);

		const [refundRows, cashOps, boxes] = await withTenantReadCtx(ORG_ID, async (tx) => {
			const pr = await tx
				.select({ amountKopecks: payments.amountKopecks, clientMutationId: payments.clientMutationId })
				.from(payments)
				.where(
					and(
						eq(payments.organizationId, ORG_ID),
						eq(payments.status, "refunded"),
						sql`${payments.clientMutationId} like ${`acquiring:${orderIdTbank}:webhook_refund:%`}`,
					),
				);
			const ops = await tx
				.select({ amountKopecks: cashOperations.amountKopecks })
				.from(cashOperations)
				.where(
					and(
						eq(cashOperations.organizationId, ORG_ID),
						eq(cashOperations.cashBoxId, BOX_CASHLESS_ID),
						eq(cashOperations.operationType, "expense"),
					),
				);
			const bx = await tx
				.select()
				.from(cashBoxes)
				.where(eq(cashBoxes.organizationId, ORG_ID));
			return [pr, ops, bx] as const;
		});

		assert.equal(refundRows.length, 3, `Expected 3 distinct refund rows, got ${refundRows.length}`);
		assert.equal(
			refundRows.reduce((acc, r) => acc + BigInt(r.amountKopecks ?? 0), 0n),
			-300_000n,
		);
		assert.equal(cashOps.length, 3, "Every partial refund must emit its own cashbox ledger debit");
		assert.equal(boxes.find((b) => b.id === BOX_CASHLESS_ID)?.balanceKopecks, 100_000n);
		assert.equal(boxes.find((b) => b.id === BOX_MAIN_ID)?.balanceKopecks, 500_000n);

		// B. Two distinct equal YooKassa refund.succeeded events WITH providerRefundId
		const ykPayId = "yk-rt8-pay-1";
		const ykOrderId = buildCompositeOrderId("yookassa", ykPayId);
		await withTenantWriteCtx(ORG_ID, async (tx) => {
			await tx.insert(sberbankTransactions).values({
				organizationId: ORG_ID,
				patientId: PATIENT_ID,
				orderId: ykOrderId,
				amountKopecks: 150_000n,
				status: "success",
			});
			await tx.insert(paymentExecutionSagas).values({
				organizationId: ORG_ID,
				patientId: PATIENT_ID,
				clientMutationId: generateUuidV7(),
				paymentChannel: "yookassa_card",
				providerOrderId: ykPayId,
				amountKopecks: 150_000n,
				state: "COMPLETED",
				lastError: "fiscalizationOwner:acquirer_cloud_kkt",
			});
		});

		let ykCurrentRefundId = "re_equal_001";
		const ykDeps = {
			resolveOrganizationIdOverride: async () => ORG_ID,
			resolveClinicContext: async (
				_tx: unknown,
				_orgId: string,
				providerCode: AcquiringProviderCode,
			) => ({
				providerCode,
				fiscalizationOwner: "acquirer_cloud_kkt" as const,
				providerConfig: {
					providerCode: "yookassa" as const,
					shopId: "12345",
					secretKey: "yk-test-secret",
					transport: {
						fetchFn: async (url) => {
							const s = typeof url === "string" ? url : url.toString();
							if (s.includes("/payments/")) {
								return new Response(
									JSON.stringify({
										id: ykPayId,
										status: "succeeded",
										amount: { value: "1500.00", currency: "RUB" },
										metadata: { organizationId: ORG_ID },
									}),
									{ status: 200, headers: { "content-type": "application/json" } },
								);
							}
							return new Response(
								JSON.stringify({
									id: ykCurrentRefundId,
									payment_id: ykPayId,
									status: "succeeded",
									amount: { value: "500.00", currency: "RUB" },
								}),
								{ status: 200, headers: { "content-type": "application/json" } },
							);
						},
					},
				},
			}),
		};

		const sendYkRefund = async (refundId: string) => {
			ykCurrentRefundId = refundId;
			const payload = {
				event: "refund.succeeded",
				object: {
					id: refundId,
					payment_id: ykPayId,
					status: "succeeded",
					amount: { value: "500.00", currency: "RUB" },
				},
			};
			return processAcquiringWebhookService(
				txRunnerFactory,
				{
					provider: "yookassa",
					rawBodyBuffer: Buffer.from(JSON.stringify(payload), "utf8"),
					parsedBody: payload,
					headers: {},
					sourceIp: "185.71.76.5",
				},
				ykDeps,
			);
		};

		const ykR1 = await sendYkRefund("re_equal_001");
		assert.equal(ykR1.statusCode, 200);
		assert.equal(ykR1.body.processed, true);

		const ykR1Dup = await sendYkRefund("re_equal_001");
		assert.equal(ykR1Dup.statusCode, 200);
		assert.equal(ykR1Dup.body.processed, false);
		assert.equal(ykR1Dup.body.reason, "already_refunded");

		const ykR2 = await sendYkRefund("re_equal_002");
		assert.equal(ykR2.statusCode, 200);
		assert.equal(ykR2.body.processed, true);

		const ykRefundRows = await withTenantReadCtx(ORG_ID, (tx) =>
			tx
				.select({ clientMutationId: payments.clientMutationId })
				.from(payments)
				.where(
					and(
						eq(payments.organizationId, ORG_ID),
						sql`${payments.clientMutationId} like ${`acquiring:${ykOrderId}:webhook_refund:rid:%`}`,
					),
				),
		);
		assert.equal(ykRefundRows.length, 2, "Both distinct YooKassa refund IDs must persist");
	});

	test("3. STAFF_COMMISSION_UPDATED persists honest oldState/newState diff in clinical_audit_logs.meta and audit_events.reason", async () => {
		const headers = {
			"content-type": "application/json",
			authorization: `Bearer ${ownerToken}`,
			"x-dente-clinic-token": clinicToken,
			"x-dente-staff-token": ownerToken,
		};

		const firstRes = await app.inject({
			method: "PUT",
			url: `/api/settings/staff/${DOCTOR_ID}/commission`,
			headers: { ...headers, "idempotency-key": generateUuidV7() },
			payload: {
				commissionPct: 25,
				materialCostDeductionPct: 10,
				labCostDeductionPct: 5,
			},
		});
		assert.equal(firstRes.statusCode, 200, firstRes.body);

		const secondRes = await app.inject({
			method: "PUT",
			url: `/api/settings/staff/${DOCTOR_ID}/commission`,
			headers: { ...headers, "idempotency-key": generateUuidV7() },
			payload: {
				commissionPct: 40,
				materialCostDeductionPct: 15,
				labCostDeductionPct: 0,
			},
		});
		assert.equal(secondRes.statusCode, 200, secondRes.body);

		const rows = await withTenantReadCtx(ORG_ID, (tx) =>
			tx
				.select({
					id: auditEvents.id,
					reason: auditEvents.reason,
					meta: clinicalAuditLogs.meta,
					action: auditEvents.action,
					entityType: auditEvents.entityType,
				})
				.from(auditEvents)
				.leftJoin(
					clinicalAuditLogs,
					and(
						eq(clinicalAuditLogs.id, auditEvents.id),
						eq(clinicalAuditLogs.organizationId, ORG_ID),
					),
				)
				.where(
					and(
						eq(auditEvents.organizationId, ORG_ID),
						eq(auditEvents.action, "STAFF_COMMISSION_UPDATED"),
						eq(auditEvents.entityId, DOCTOR_ID),
					),
				)
				.orderBy(desc(auditEvents.createdAt), desc(auditEvents.id)),
		);

		assert.equal(rows.length, 2, `Expected 2 audit rows, got ${rows.length}`);
		const latest = rows[0];
		const initial = rows[1];
		assert.ok(latest && initial);
		assert.match(initial.reason ?? "", /не задана → 25(\.00)?%/);
		assert.match(latest.reason ?? "", /25(\.00)?% → 40(\.00)?%/);
		assert.deepEqual(initial.meta, {
			oldState: null,
			newState: {
				commissionPct: "25",
				materialCostDeductionPct: "10",
				labCostDeductionPct: "5",
			},
		});
		assert.deepEqual(latest.meta, {
			oldState: {
				commissionPct: "25",
				materialCostDeductionPct: "10",
				labCostDeductionPct: "5",
			},
			newState: {
				commissionPct: "40",
				materialCostDeductionPct: "15",
				labCostDeductionPct: "0",
			},
		});
	});
});
