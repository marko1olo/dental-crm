/**
 * auditMetaDiffAndRefundIds6G.test.ts — Real PG18 6G suite verifying:
 * 1. Acquiring webhook `providerRefundId` extraction (Kaspi, Tochka, Alfa, Payme) + negative checks.
 * 2. SSOT `recordAuditWithMetaInTx` 152-FZ redaction + composite id/createdAt parity.
 * 3. Live PG18 `clinical_audit_logs.meta { oldState, newState }` diffs across:
 *    - PATCH /api/appointments/:appointmentId
 *    - PUT /api/settings/staff/:staffId/authority
 *    - PUT /api/settings/role-matrix
 *    - PUT /api/staff/:staffId/profile (role, salary incl. baseSalaryKopecks, authority)
 *    - POST /api/payments (payment_receive discountPercent >= 50 found by GET /api/audit/logs?discountMinPercent=50; 30% excluded)
 *    - executeCashRefundTransaction (payment_refund)
 *    - DELETE /api/expenses/:id (delete_expense)
 *    - POST/PUT/DELETE /api/pricelist (pricelist_create, price_edit, pricelist_archive)
 *    - POST /api/patients/:patientId/{archive,unarchive,archive-status}
 *    - POST /api/inventory/storno (inventory_storno)
 */

import assert from "node:assert/strict";
import crypto from "node:crypto";
import { after, before, describe, test } from "node:test";
import { generateUuidV7 } from "@dental/shared";
import { and, desc, eq, sql } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import { recordAuditWithMetaInTx } from "../../db/auditQuery.js";
import { withTenantReadCtx, withTenantWriteCtx } from "../../db/rls.js";
import {
	appointments,
	auditEvents,
	cashBoxes,
	cashBoxShifts,
	cashOperations,
	chairs,
	clinicalAuditLogs,
	clinics,
	inventoryItems,
	organizations,
	patients,
	payments,
	sberbankTransactions,
	users,
} from "../../db/schema.js";
import { registerAppointmentsRoutes } from "../../routes/appointments/appointmentsMutationRoutes.js";
import { registerAuditRoutes } from "../../routes/audit.js";
import { registerBillingRoutes } from "../../routes/billingRoutes/billingRouteHandlers.js";
import { executeCashRefundTransaction } from "../../routes/cashbox/refundModules/refundExecutionEngine.js";
import { registerExpensesRoutes } from "../../routes/expenses.js";
import { stornoRoutes } from "../../routes/inventory/stornoRoutes.js";
import { registerPatientAdministrativeRoutes } from "../../routes/patients/administrativeRoutes.js";
import { registerPricelistRoutes } from "../../routes/pricelist/routeHandlers.js";
import { registerStaffCommissionAndAuthorityRoutes } from "../../routes/settings/staff/commissionAndAuthorityRoutes.js";
import { registerStaffMutationRoutes } from "../../routes/staff/staffMutationRoutes.js";
import { authTokenSecret } from "../../security/authSecret.js";
import {
	CLINIC_TOKEN_HEADER,
	STAFF_TOKEN_HEADER,
	invalidateStaffSessionCache,
} from "../../security/identity.js";
import { issueStaffSession } from "../../security/staffSessionService.js";
import {
	type AcquiringTxRunner,
	buildCompositeOrderId,
	processAcquiringWebhookService,
} from "../../services/acquiring/acquiringGatewayService.js";
import type { AcquiringProviderCode } from "../../services/acquiring/acquiringProviderAdapter.js";
import {
	AlfaBankAdapter,
	computeAlfaWebhookHmacHex,
} from "../../services/acquiring/alfaBankAdapter.js";
import {
	computeKaspiWebhookSignatureHex,
	KaspiPayAdapter,
} from "../../services/acquiring/kaspiPayAdapter.js";
import { PaymeUzAdapter } from "../../services/acquiring/paymeUzAdapter.js";
import { TochkaBankAdapter } from "../../services/acquiring/tochkaBankAdapter.js";
import { signToken } from "../../utils/cryptoHelper.js";
import {
	fixtureUuid,
	purgeFixtureOrganizations,
	withFixtureTenant,
} from "../support/fixtureOrganizations.js";
import { createIdempotentTenantTestApp } from "../support/tenantTestApp.js";

const NS = `auditMetaDiff6G-${crypto.randomUUID()}`;
const ORG_ID = fixtureUuid(NS, 1);
const CLINIC_ID = fixtureUuid(NS, 2);
const CHAIR_A_ID = fixtureUuid(NS, 3);
const CHAIR_B_ID = fixtureUuid(NS, 4);
const OWNER_ID = fixtureUuid(NS, 10);
const DOC_A_ID = fixtureUuid(NS, 11);
const DOC_B_ID = fixtureUuid(NS, 12);
const STAFF_ID = fixtureUuid(NS, 13);
const PATIENT_ID = fixtureUuid(NS, 20);
const BOX_MAIN_ID = fixtureUuid(NS, 30);
const BOX_CASHLESS_ID = fixtureUuid(NS, 31);
const APPT_ID = fixtureUuid(NS, 40);
const INV_ITEM_ID = fixtureUuid(NS, 50);

interface AuditLogRow {
	id: string;
	action: string;
	entityType: string;
	entityId: string;
	discountPercent: number | null;
	amountKopecks: number | string | null;
	meta: Record<string, unknown> | null;
	oldState: Record<string, unknown> | null;
	newState: Record<string, unknown> | null;
}

describe("Acquiring providerRefundId webhooks (Kaspi, Tochka, Alfa, Payme)", () => {
	test("extracts refund identifiers cleanly and never substitutes payment ID on Tochka or missing cancel_time on Payme", async () => {
		// Kaspi: returnOperationId primary, refundId fallback, undefined on non-refund
		const kaspi = new KaspiPayAdapter({
			apiKey: "k-api",
			merchantId: "k-merch",
			webhookSecret: "k-secret",
		});
		const sendKaspi = async (payload: Record<string, unknown>) => {
			const raw = Buffer.from(JSON.stringify(payload), "utf8");
			return kaspi.verifyAndParseWebhook({
				rawBodyBuffer: raw,
				parsedBody: payload,
				headers: {
					"x-kaspi-signature": computeKaspiWebhookSignatureHex(raw, "k-secret"),
				},
			});
		};
		assert.equal(
			(
				await sendKaspi({
					qrPaymentId: "kp-pay-1",
					returnOperationId: "kp-ret-001",
					refundId: "kp-ref-ignored",
					status: "Returned",
					amountTiyn: 50_000,
				})
			).providerRefundId,
			"kp-ret-001",
		);
		assert.equal(
			(
				await sendKaspi({
					qrPaymentId: "kp-pay-1",
					refundId: "kp-ref-002",
					status: "refunded",
					amountTiyn: 50_000,
				})
			).providerRefundId,
			"kp-ref-002",
		);
		assert.equal(
			(
				await sendKaspi({
					qrPaymentId: "kp-pay-1",
					returnOperationId: "kp-ret-001",
					status: "Processed",
					amountTiyn: 50_000,
				})
			).providerRefundId,
			undefined,
		);

		// Tochka: requestId primary, refundId fallback; MUST NOT fall back to operationId!
		const tochka = new TochkaBankAdapter({
			bearerToken: "tch-bearer",
			customerCode: "CUST-1",
			webhookSecret: "tch-secret",
		});
		const sendTochka = async (data: Record<string, unknown>) => {
			const payload = { Data: data };
			const raw = Buffer.from(JSON.stringify(payload), "utf8");
			const sig = crypto
				.createHmac("sha256", "tch-secret")
				.update(raw)
				.digest("hex");
			return tochka.verifyAndParseWebhook({
				rawBodyBuffer: raw,
				parsedBody: payload,
				headers: { "x-tochka-signature": sig },
			});
		};
		assert.equal(
			(
				await sendTochka({
					operationId: "tch-pay-1",
					requestId: "tch-req-101",
					refundId: "tch-ref-ignored",
					customerCode: "CUST-1",
					status: "REFUNDED",
					amount: "100.00",
				})
			).providerRefundId,
			"tch-req-101",
		);
		assert.equal(
			(
				await sendTochka({
					operationId: "tch-pay-1",
					refundId: "tch-ref-202",
					customerCode: "CUST-1",
					status: "REFUNDED",
					amount: "100.00",
				})
			).providerRefundId,
			"tch-ref-202",
		);
		assert.equal(
			(
				await sendTochka({
					operationId: "tch-pay-1",
					customerCode: "CUST-1",
					status: "REFUNDED",
					amount: "100.00",
				})
			).providerRefundId,
			undefined,
			"Tochka webhook must NOT substitute payment operationId as providerRefundId",
		);

		// Alfa: refundId primary, operationId fallback, undefined when absent; refundPayment parses response
		const alfa = new AlfaBankAdapter({
			token: "alfa-tok",
			webhookSecret: "alfa-sec",
			transport: {
				fetchFn: async () =>
					new Response(
						JSON.stringify({ errorCode: "0", refundId: "alfa-api-ref-7" }),
						{ status: 200 },
					),
			},
		});
		const alfaRefundRes = await alfa.refundPayment({
			organizationId: ORG_ID,
			providerPaymentId: "alfa-md-1",
			idempotencyKeyUuidV7: generateUuidV7(),
			refundKopecks: 25_000n,
			currencyCode: "RUB",
			fiscalizationOwner: "local_kkt",
			taxSystem: "usn_income",
			refundItems: [],
			reason: "Частичный возврат",
		});
		assert.equal(alfaRefundRes.providerRefundId, "alfa-api-ref-7");

		const sendAlfa = async (base: Record<string, unknown>) => {
			const payload: Record<string, unknown> = {
				...base,
				checksum: computeAlfaWebhookHmacHex(base, "alfa-sec"),
			};
			return alfa.verifyAndParseWebhook({
				rawBodyBuffer: Buffer.from(JSON.stringify(payload), "utf8"),
				parsedBody: payload,
				headers: {},
			});
		};
		assert.equal(
			(
				await sendAlfa({
					mdOrder: "alfa-md-1",
					operation: "refunded",
					status: "1",
					amount: 25_000,
					refundId: "alfa-ref-1",
					operationId: "alfa-op-ignored",
				})
			).providerRefundId,
			"alfa-ref-1",
		);
		assert.equal(
			(
				await sendAlfa({
					mdOrder: "alfa-md-1",
					operation: "refunded",
					status: "1",
					amount: 25_000,
					operationId: "alfa-op-2",
				})
			).providerRefundId,
			"alfa-op-2",
		);
		assert.equal(
			(
				await sendAlfa({
					mdOrder: "alfa-md-1",
					operation: "refunded",
					status: "1",
					amount: 25_000,
				})
			).providerRefundId,
			undefined,
		);

		// Payme (developer.help.paycom.uz): CancelTransaction sends only { id, reason } (no cancel_time in request)
		const payme = new PaymeUzAdapter({
			merchantId: "pm-1",
			secretKey: "pm-secret",
		});
		const paymeHeaders = {
			authorization: `Basic ${Buffer.from("Paycom:pm-secret", "utf8").toString("base64")}`,
		};
		const cancelReq = {
			jsonrpc: "2.0",
			id: 1,
			method: "CancelTransaction",
			params: { id: "pm-tx-9", reason: 3 },
		};
		assert.equal(
			(
				await payme.verifyAndParseWebhook({
					rawBodyBuffer: Buffer.from(JSON.stringify(cancelReq)),
					parsedBody: cancelReq,
					headers: paymeHeaders,
				})
			).providerRefundId,
			"pm-tx-9",
		);
		const cancelWithoutId = {
			jsonrpc: "2.0",
			id: 2,
			method: "CancelTransaction",
			params: { account: { order_id: "ord-fallback-9" }, reason: 3 },
		};
		assert.equal(
			(
				await payme.verifyAndParseWebhook({
					rawBodyBuffer: Buffer.from(JSON.stringify(cancelWithoutId)),
					parsedBody: cancelWithoutId,
					headers: paymeHeaders,
				})
			).providerRefundId,
			undefined,
		);
	});
});

describe("PG18 clinical_audit_logs.meta { oldState, newState } anti-fraud suite (6G)", { concurrency: 1 }, () => {
	let app: FastifyInstance;
	let ownerHeaders: Record<string, string>;

	before(async () => {
		await purgeFixtureOrganizations([ORG_ID]);
		await withFixtureTenant(ORG_ID, async (tx) => {
			await tx.insert(organizations).values({
				id: ORG_ID,
				name: "Audit Meta Diff 6G Clinic",
				clinicMode: "small_clinic",
			});
			await tx.insert(clinics).values({
				id: CLINIC_ID,
				organizationId: ORG_ID,
				name: "Главный филиал",
				timezone: "Europe/Moscow",
			});
			await tx.insert(chairs).values([
				{ id: CHAIR_A_ID, organizationId: ORG_ID, clinicId: CLINIC_ID, name: "Кресло 1" },
				{ id: CHAIR_B_ID, organizationId: ORG_ID, clinicId: CLINIC_ID, name: "Кресло 2" },
			]);
			await tx.insert(users).values([
				{
					id: OWNER_ID,
					organizationId: ORG_ID,
					fullName: "Владелец Аудит",
					email: `owner-${NS.slice(-6)}@dente.local`,
					role: "owner",
					isActive: true,
				},
				{
					id: DOC_A_ID,
					organizationId: ORG_ID,
					fullName: "Доктор Первый",
					email: `doc-a-${NS.slice(-6)}@dente.local`,
					role: "doctor",
					isActive: true,
				},
				{
					id: DOC_B_ID,
					organizationId: ORG_ID,
					fullName: "Доктор Второй",
					email: `doc-b-${NS.slice(-6)}@dente.local`,
					role: "doctor",
					isActive: true,
				},
				{
					id: STAFF_ID,
					organizationId: ORG_ID,
					fullName: "Админ Профиль",
					email: `staff-${NS.slice(-6)}@dente.local`,
					role: "registrar",
					isActive: true,
					canManageMoney: false,
					canManageImports: false,
					canSignMedicalRecords: false,
				},
			]);
			await tx.insert(patients).values({
				id: PATIENT_ID,
				organizationId: ORG_ID,
				fullName: "Пациент Аудитов",
				phone: "+79005551122",
				status: "active",
			});
			await tx.insert(cashBoxes).values([
				{
					id: BOX_MAIN_ID,
					organizationId: ORG_ID,
					name: "Основная касса",
					type: "main",
					isMain: true,
					isCashless: false,
					balanceKopecks: 500_000n,
				},
				{
					id: BOX_CASHLESS_ID,
					organizationId: ORG_ID,
					name: "Безнал",
					type: "cashless",
					isMain: false,
					isCashless: true,
					balanceKopecks: 300_000n,
				},
			]);
			await tx.insert(cashBoxShifts).values({
				organizationId: ORG_ID,
				cashBoxId: BOX_MAIN_ID,
				openedByUserId: OWNER_ID,
				status: "open",
				startBalanceKopecks: 500_000n,
			});
			await tx.insert(appointments).values({
				id: APPT_ID,
				organizationId: ORG_ID,
				patientId: PATIENT_ID,
				doctorUserId: DOC_A_ID,
				chairId: CHAIR_A_ID,
				startsAt: new Date("2026-12-28T09:00:00.000Z"),
				endsAt: new Date("2026-12-28T09:30:00.000Z"),
				status: "planned",
			});
			await tx.insert(inventoryItems).values({
				id: INV_ITEM_ID,
				organizationId: ORG_ID,
				name: "Композит тестовый",
				stockQuantity: "10",
				currentQty: "10",
				criticalThreshold: "1",
				unit: "шт",
				unitCostKopecks: 100_000n,
				pricePerUnitKopecks: 100_000n,
			});
		});

		const issued = await issueStaffSession({
			organizationId: ORG_ID,
			user: {
				id: OWNER_ID,
				fullName: "Владелец Аудит",
				role: "owner",
				isMedicalWorker: true,
				canSignMedicalRecords: true,
			},
		});
		const clinicToken = signToken({ organizationId: ORG_ID }, authTokenSecret());
		ownerHeaders = {
			"content-type": "application/json",
			authorization: `Bearer ${issued.staffToken}`,
			[CLINIC_TOKEN_HEADER]: clinicToken,
			[STAFF_TOKEN_HEADER]: issued.staffToken,
		};

		app = await createIdempotentTenantTestApp();
		await registerAuditRoutes(app);
		await registerAppointmentsRoutes(app);
		registerStaffCommissionAndAuthorityRoutes(app);
		await registerStaffMutationRoutes(app);
		await registerBillingRoutes(app);
		await app.register(registerExpensesRoutes);
		await registerPricelistRoutes(app);
		registerPatientAdministrativeRoutes(app);
		await app.register(stornoRoutes, { prefix: "/api/inventory" });
		await app.ready();
	});

	after(async () => {
		await app?.close();
		invalidateStaffSessionCache(OWNER_ID, ORG_ID);
		await purgeFixtureOrganizations([ORG_ID]);
	});

	async function fetchLatestAudit(action: string, entityId?: string) {
		const conditions = [
			eq(auditEvents.organizationId, ORG_ID),
			eq(auditEvents.action, action),
		];
		if (entityId) {
			conditions.push(eq(auditEvents.entityId, entityId));
		}
		const [row] = await withTenantReadCtx(ORG_ID, (tx) =>
			tx
				.select({
					id: auditEvents.id,
					action: auditEvents.action,
					meta: clinicalAuditLogs.meta,
				})
				.from(auditEvents)
				.leftJoin(
					clinicalAuditLogs,
					and(
						eq(clinicalAuditLogs.id, auditEvents.id),
						eq(clinicalAuditLogs.organizationId, ORG_ID),
					),
				)
				.where(and(...conditions))
				.orderBy(desc(auditEvents.createdAt), desc(auditEvents.id))
				.limit(1),
		);
		assert.ok(row, `Expected audit row for action=${action} entityId=${entityId ?? "*"}`);
		return row.meta as Record<string, unknown> | null;
	}

	test("recordAuditWithMetaInTx redacts secrets/PII in clinical_audit_logs.meta", async () => {
		const targetId = generateUuidV7();
		await withTenantWriteCtx(ORG_ID, (tx) =>
			recordAuditWithMetaInTx(tx, ORG_ID, {
				entityType: "security_probe",
				entityId: targetId,
				action: "security_probe_action",
				actorUserId: OWNER_ID,
				meta: {
					oldState: {
						password: "secret-password",
						passwordHash: "$argon2id$secret",
						pinCode: "1234",
						pinCodeHash: "hash-pin",
						passportNumber: "4512 123456",
						identityDocument: "Паспорт РФ 4512 123456",
						inn: "770123456789",
						taxpayerInn: "770123456789",
						phone: "+79991112233",
						role: "admin",
					},
					newState: {
						secret: "super-secret",
						refreshToken: "rt-secret",
						token: "jwt-secret",
						apiKey: "ak_live_123",
						passport: "4512 654321",
						snils: "123-456-789 00",
						cardNumber: "4276 1234 5678 9012",
						note: "Карта 4276 1234 5678 9012 оплачена",
						uuidSafeHex: "dce70000-104b-4917-8275-5242194d000b",
						uuidSafeDigits: "dce70000-104b-4917-8275-52421940000b",
						uuidWithPhone: "id=dce70000-104b-4917-8275-5242194d000b тел 8 (916) 555-00-11",
						role: "owner",
					},
				},
			}),
		);
		const meta = await fetchLatestAudit("security_probe_action", targetId);
		assert.ok(meta);
		const oldState = meta.oldState as Record<string, unknown>;
		const newState = meta.newState as Record<string, unknown>;
		for (const key of [
			"password",
			"passwordHash",
			"pinCode",
			"pinCodeHash",
			"passportNumber",
			"identityDocument",
			"inn",
			"taxpayerInn",
			"phone",
		]) {
			assert.equal(oldState[key], "[REDACTED]", `Expected oldState.${key} to be redacted`);
		}
		assert.equal(oldState.role, "admin");
		for (const key of ["secret", "refreshToken", "token", "apiKey", "passport", "snils", "cardNumber"]) {
			assert.equal(newState[key], "[REDACTED]", `Expected newState.${key} to be redacted`);
		}
		assert.equal(newState.note, "Карта 4276 **** **** 9012 оплачена");
		assert.equal(newState.uuidSafeHex, "dce70000-104b-4917-8275-5242194d000b");
		assert.equal(newState.uuidSafeDigits, "dce70000-104b-4917-8275-52421940000b");
		assert.equal(newState.uuidWithPhone, "id=dce70000-104b-4917-8275-5242194d000b тел [REDACTED_PHONE]");
		assert.equal(newState.role, "owner");
	});

	test("replayed acquiring refund webhooks with identical providerRefundId/cancel_time produce 0 duplicate payments or cash_operations", async () => {
		const txRunnerFactory = (orgId: string): AcquiringTxRunner => ({
			runReadTx: (fn) => withTenantReadCtx(orgId, fn),
			runWriteTx: (fn) => withTenantWriteCtx(orgId, fn),
		});

		const kaspiPayId = `kp-replay-${crypto.randomUUID().slice(0, 8)}`;
		const kaspiOrderId = buildCompositeOrderId("kaspi", kaspiPayId);
		await withTenantWriteCtx(ORG_ID, async (tx) => {
			await tx.insert(sberbankTransactions).values({
				organizationId: ORG_ID,
				patientId: PATIENT_ID,
				orderId: kaspiOrderId,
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
				clientMutationId: `acquiring:${kaspiOrderId}`,
			});
		});

		const kaspiDeps = {
			resolveOrganizationIdOverride: async () => ORG_ID,
			resolveClinicContext: async (_tx: unknown, _orgId: string, providerCode: AcquiringProviderCode) => ({
				providerCode,
				fiscalizationOwner: "acquirer_cloud_kkt" as const,
				providerConfig: {
					providerCode: "kaspi" as const,
					apiKey: "k-api",
					merchantId: "k-merch",
					webhookSecret: "k-secret",
				},
			}),
		};
		const sendKaspiRefund = async (retId: string) => {
			const payload = {
				qrPaymentId: kaspiPayId,
				returnOperationId: retId,
				status: "Returned",
				amountTiyn: 100_000,
			};
			const raw = Buffer.from(JSON.stringify(payload), "utf8");
			return processAcquiringWebhookService(
				txRunnerFactory,
				{
					provider: "kaspi",
					rawBodyBuffer: raw,
					parsedBody: payload,
					headers: { "x-kaspi-signature": computeKaspiWebhookSignatureHex(raw, "k-secret") },
				},
				kaspiDeps,
			);
		};

		const k1 = await sendKaspiRefund("kp-ret-A");
		assert.equal(k1.statusCode, 200);
		assert.equal(k1.body.processed, true);
		const k1Replay = await sendKaspiRefund("kp-ret-A");
		assert.equal(k1Replay.statusCode, 200);
		assert.equal(k1Replay.body.processed, false);
		assert.equal(k1Replay.body.reason, "already_refunded");
		const k2 = await sendKaspiRefund("kp-ret-B");
		assert.equal(k2.statusCode, 200);
		assert.equal(k2.body.processed, true);

		const [kaspiRefundPayments, kaspiCashOps] = await withTenantReadCtx(ORG_ID, async (tx) => {
			const pr = await tx
				.select({ id: payments.id })
				.from(payments)
				.where(
					and(
						eq(payments.organizationId, ORG_ID),
						sql`${payments.clientMutationId} like ${`acquiring:${kaspiOrderId}:webhook_refund:rid:%`}`,
					),
				);
			const ops = await tx
				.select({ id: cashOperations.id })
				.from(cashOperations)
				.where(
					and(
						eq(cashOperations.organizationId, ORG_ID),
						sql`${cashOperations.metadata}->>'acquiringSourceKey' like ${`acquiring:${kaspiOrderId}:webhook_refund:rid:%`}`,
					),
				);
			return [pr, ops] as const;
		});
		assert.equal(kaspiRefundPayments.length, 2, "2 distinct returnOperationIds -> 2 refunds; replay -> 0 duplicate");
		assert.equal(kaspiCashOps.length, 2, "2 distinct returnOperationIds -> 2 cash_operations; replay -> 0 duplicate");
		const paymeTxId = `pm-replay-${crypto.randomUUID().slice(0, 8)}`;
		const paymeOrderId = buildCompositeOrderId("payme", paymeTxId);
		await withTenantWriteCtx(ORG_ID, async (tx) => {
			await tx.insert(sberbankTransactions).values({
				organizationId: ORG_ID,
				patientId: PATIENT_ID,
				orderId: paymeOrderId,
				amountKopecks: 200_000n,
				status: "success",
			});
			await tx.insert(payments).values({
				organizationId: ORG_ID,
				patientId: PATIENT_ID,
				method: "card",
				status: "paid",
				amountKopecks: 200_000n,
				paidAt: new Date(),
				clientMutationId: `acquiring:${paymeOrderId}`,
			});
		});

		const paymeDeps = {
			resolveOrganizationIdOverride: async () => ORG_ID,
			resolveClinicContext: async (_tx: unknown, _orgId: string, providerCode: AcquiringProviderCode) => ({
				providerCode,
				fiscalizationOwner: "acquirer_cloud_kkt" as const,
				providerConfig: {
					providerCode: "payme" as const,
					merchantId: "pm-1",
					secretKey: "pm-secret",
				},
			}),
		};
		const sendPaymeCancel = async () => {
			// Authentic Payme CancelTransaction JSON-RPC request: { id, reason } only
			const payload = {
				jsonrpc: "2.0",
				id: 1,
				method: "CancelTransaction",
				params: { id: paymeTxId, reason: 3 },
			};
			return processAcquiringWebhookService(
				txRunnerFactory,
				{
					provider: "payme",
					rawBodyBuffer: Buffer.from(JSON.stringify(payload), "utf8"),
					parsedBody: payload,
					headers: { authorization: `Basic ${Buffer.from("Paycom:pm-secret", "utf8").toString("base64")}` },
				},
				paymeDeps,
			);
		};
		const p1 = await sendPaymeCancel();
		assert.equal(p1.statusCode, 200);
		assert.equal(p1.body.processed, true);
		const p1Replay = await sendPaymeCancel();
		assert.equal(p1Replay.statusCode, 200);
		assert.equal(p1Replay.body.processed, false);
		assert.equal(p1Replay.body.reason, "already_refunded");

		const [paymeRefundPayments, paymeCashOps] = await withTenantReadCtx(ORG_ID, async (tx) => {
			const pr = await tx
				.select({ id: payments.id })
				.from(payments)
				.where(
					and(
						eq(payments.organizationId, ORG_ID),
						sql`${payments.clientMutationId} like ${`acquiring:${paymeOrderId}:webhook_refund:rid:%`}`,
					),
				);
			const ops = await tx
				.select({ id: cashOperations.id })
				.from(cashOperations)
				.where(
					and(
						eq(cashOperations.organizationId, ORG_ID),
						sql`${cashOperations.metadata}->>'acquiringSourceKey' like ${`acquiring:${paymeOrderId}:webhook_refund:rid:%`}`,
					),
				);
			return [pr, ops] as const;
		});
		assert.equal(paymeRefundPayments.length, 1);
		assert.equal(paymeCashOps.length, 1);
	});

	test("appointments reschedule records oldState and newState (startsAt, endsAt, doctorUserId, chairId, status)", async () => {
		const res = await app.inject({
			method: "PATCH",
			url: `/api/appointments/${APPT_ID}`,
			headers: { ...ownerHeaders, "idempotency-key": generateUuidV7() },
			payload: {
				startsAt: "2026-12-28T11:00:00.000Z",
				endsAt: "2026-12-28T11:45:00.000Z",
				doctorUserId: DOC_B_ID,
				chairId: CHAIR_B_ID,
				status: "confirmed",
			},
		});
		assert.equal(res.statusCode, 200, res.body);
		const meta = await fetchLatestAudit("appointment_reschedule", APPT_ID);
		assert.ok(meta);
		const oldState = meta.oldState as Record<string, unknown>;
		const newState = meta.newState as Record<string, unknown>;
		assert.equal(oldState.doctorUserId, DOC_A_ID);
		assert.equal(oldState.chairId, CHAIR_A_ID);
		assert.equal(oldState.status, "planned");
		assert.equal(newState.doctorUserId, DOC_B_ID);
		assert.equal(newState.chairId, CHAIR_B_ID);
		assert.equal(newState.status, "confirmed");
		assert.equal(newState.startsAt, "2026-12-28T11:00:00.000Z");
		assert.equal(newState.endsAt, "2026-12-28T11:45:00.000Z");
	});

	test("STAFF_AUTHORITY_UPDATED and ROLE_MATRIX_UPDATED capture oldState before update", async () => {
		const authRes = await app.inject({
			method: "PUT",
			url: `/api/settings/staff/${STAFF_ID}/authority`,
			headers: { ...ownerHeaders, "idempotency-key": generateUuidV7() },
			payload: { canManageMoney: true },
		});
		assert.equal(authRes.statusCode, 200, authRes.body);
		const authMeta = await fetchLatestAudit("STAFF_AUTHORITY_UPDATED", STAFF_ID);
		assert.ok(authMeta);
		assert.equal((authMeta.oldState as Record<string, unknown>).canManageMoney, false);
		assert.equal((authMeta.newState as Record<string, unknown>).canManageMoney, true);

		const matrixRes1 = await app.inject({
			method: "PUT",
			url: "/api/settings/role-matrix",
			headers: { ...ownerHeaders, "idempotency-key": generateUuidV7() },
			payload: { matrix: { registrar: { "patients.read": "read" } } },
		});
		assert.equal(matrixRes1.statusCode, 200, matrixRes1.body);

		const matrixRes2 = await app.inject({
			method: "PUT",
			url: "/api/settings/role-matrix",
			headers: { ...ownerHeaders, "idempotency-key": generateUuidV7() },
			payload: { matrix: { registrar: { "patients.read": "full" } } },
		});
		assert.equal(matrixRes2.statusCode, 200, matrixRes2.body);
		const matrixMeta = await fetchLatestAudit("ROLE_MATRIX_UPDATED", ORG_ID);
		assert.ok(matrixMeta);
		assert.deepEqual(
			(matrixMeta.oldState as Record<string, Record<string, string>>).registrar,
			{ "patients.read": "read" },
		);
		assert.deepEqual(
			(matrixMeta.newState as Record<string, Record<string, string>>).registrar,
			{ "patients.read": "full" },
		);
	});

	test("staffMutationRoutes records oldState/newState in meta for role, salary (kopecks), and authority", async () => {
		const res = await app.inject({
			method: "PUT",
			url: `/api/staff/${STAFF_ID}/profile`,
			headers: { ...ownerHeaders, "idempotency-key": generateUuidV7() },
			payload: {
				role: "admin",
				baseSalaryKopecks: 6_500_000,
				canManageImports: true,
			},
		});
		assert.equal(res.statusCode, 200, res.body);

		const roleMeta = await fetchLatestAudit("STAFF_ROLE_CHANGE", STAFF_ID);
		assert.equal((roleMeta?.oldState as Record<string, unknown>).role, "registrar");
		assert.equal((roleMeta?.newState as Record<string, unknown>).role, "admin");

		const salaryMeta = await fetchLatestAudit("STAFF_SALARY_CHANGE", STAFF_ID);
		assert.equal((salaryMeta?.oldState as Record<string, unknown>).baseSalaryKopecks, 0);
		assert.equal((salaryMeta?.newState as Record<string, unknown>).baseSalaryKopecks, 6_500_000);

		const authorityMeta = await fetchLatestAudit("STAFF_AUTHORITY_CHANGE", STAFF_ID);
		assert.equal((authorityMeta?.oldState as Record<string, unknown>).canManageImports, false);
		assert.equal((authorityMeta?.newState as Record<string, unknown>).canManageImports, true);
	});

	test("payment_receive writes numeric discountPercent found by GET /api/audit/logs?discountMinPercent=50; payment_refund stores oldState/newState", async () => {
		const pay55Res = await app.inject({
			method: "POST",
			url: "/api/payments",
			headers: { ...ownerHeaders, "idempotency-key": generateUuidV7() },
			payload: {
				patientId: PATIENT_ID,
				amountRub: 1000,
				amountKopecks: 100_000,
				method: "cash",
				discountPercent: 55,
				note: "Скидка 55% проверка фильтра",
			},
		});
		assert.equal(pay55Res.statusCode, 201, pay55Res.body);
		const pay55Id = pay55Res.json<{ id: string }>().id;

		const pay30Res = await app.inject({
			method: "POST",
			url: "/api/payments",
			headers: { ...ownerHeaders, "idempotency-key": generateUuidV7() },
			payload: {
				patientId: PATIENT_ID,
				amountRub: 500,
				amountKopecks: 50_000,
				method: "cash",
				discountPercent: 30,
				note: "Скидка 30% не должна попасть",
			},
		});
		assert.equal(pay30Res.statusCode, 201, pay30Res.body);
		const pay30Id = pay30Res.json<{ id: string }>().id;

		const filteredRes = await app.inject({
			method: "GET",
			url: "/api/audit/logs?discountMinPercent=50&limit=100",
			headers: ownerHeaders,
		});
		assert.equal(filteredRes.statusCode, 200, filteredRes.body);
		const filteredLogs = filteredRes.json<{ logs: AuditLogRow[] }>().logs;
		const hit55 = filteredLogs.find((r) => r.entityId === pay55Id);
		assert.ok(hit55, "GET /api/audit/logs?discountMinPercent=50 must return 55% payment_receive");
		assert.equal(hit55.discountPercent, 55);
		assert.equal(filteredLogs.some((r) => r.entityId === pay30Id), false);

		const refundRes = await executeCashRefundTransaction(ORG_ID, {
			refundKop: 40_000,
			amountRub: 400,
			method: "cash",
			reasonText: "Частичный возврат тест",
			operatorId: OWNER_ID,
			paymentId: pay55Id,
			patientId: PATIENT_ID,
			effectiveMutationId: generateUuidV7(),
		});
		assert.equal(refundRes.kind, "ok");
		assert.ok(refundRes.refundPaymentId);

		const refundMeta = await fetchLatestAudit("payment_refund", refundRes.refundPaymentId);
		assert.ok(refundMeta);
		assert.equal((refundMeta.oldState as Record<string, unknown>).paymentId, pay55Id);
		assert.equal((refundMeta.oldState as Record<string, unknown>).amountKopecks, 100_000);
		assert.equal((refundMeta.newState as Record<string, unknown>).status, "refunded");
		assert.equal((refundMeta.newState as Record<string, unknown>).amountKopecks, -40_000);
	});

	test("DELETE /api/expenses/:id writes oldState/newState into clinical_audit_logs.meta", async () => {
		const createExp = await app.inject({
			method: "POST",
			url: "/api/expenses",
			headers: { ...ownerHeaders, "idempotency-key": generateUuidV7() },
			payload: {
				category: "supplies",
				amountKopecks: 20_000,
				expenseDate: "2026-12-20",
				paymentMethod: "cash",
				description: "Перчатки тест",
			},
		});
		assert.equal(createExp.statusCode, 201, createExp.body);
		const expenseId = createExp.json<{ data: { id: string } }>().data.id;

		const deleteHeaders = { ...ownerHeaders };
		delete deleteHeaders["content-type"];
		const delExp = await app.inject({
			method: "DELETE",
			url: `/api/expenses/${expenseId}`,
			headers: { ...deleteHeaders, "idempotency-key": generateUuidV7() },
		});
		assert.equal(delExp.statusCode, 200, delExp.body);

		const expMeta = await fetchLatestAudit("delete_expense", expenseId);
		assert.ok(expMeta);
		assert.equal((expMeta.oldState as Record<string, unknown>).amountKopecks, 20_000);
		assert.equal((expMeta.newState as Record<string, unknown>).status, "stornoed");
		assert.ok((expMeta.newState as Record<string, unknown>).stornoOperationId);
	});

	test("pricelist CRUD writes oldState/newState for create, price_edit, and archive", async () => {
		const createRes = await app.inject({
			method: "POST",
			url: "/api/pricelist",
			headers: { ...ownerHeaders, "idempotency-key": generateUuidV7() },
			payload: {
				code: "TEST-01",
				title: "Пломба световая тест",
				category: "therapy",
				specialty: "therapist",
				basePriceRub: 5000,
				basePriceKopecks: 500_000,
				durationMinutes: 45,
				taxDeductible: true,
				active: true,
			},
		});
		assert.equal(createRes.statusCode, 201, createRes.body);
		const serviceId = createRes.json<{ id: string }>().id;

		const createMeta = await fetchLatestAudit("pricelist_create", serviceId);
		assert.equal(createMeta?.oldState, null);
		assert.equal((createMeta?.newState as Record<string, unknown>).basePriceKopecks, 500_000);

		const updateRes = await app.inject({
			method: "PUT",
			url: `/api/pricelist/${serviceId}`,
			headers: { ...ownerHeaders, "idempotency-key": generateUuidV7() },
			payload: {
				basePriceRub: 6500,
				basePriceKopecks: 650_000,
				salaryPriceKopecks: 200_000,
			},
		});
		assert.equal(updateRes.statusCode, 200, updateRes.body);
		const editMeta = await fetchLatestAudit("price_edit", serviceId);
		assert.equal((editMeta?.oldState as Record<string, unknown>).basePriceKopecks, 500_000);
		assert.equal((editMeta?.newState as Record<string, unknown>).basePriceKopecks, 650_000);
		assert.equal((editMeta?.newState as Record<string, unknown>).salaryPriceKopecks, 200_000);

		const delHeaders = { ...ownerHeaders };
		delete delHeaders["content-type"];
		const delRes = await app.inject({
			method: "DELETE",
			url: `/api/pricelist/${serviceId}`,
			headers: { ...delHeaders, "idempotency-key": generateUuidV7() },
		});
		assert.equal(delRes.statusCode, 200, delRes.body);
		const archiveMeta = await fetchLatestAudit("pricelist_archive", serviceId);
		assert.equal((archiveMeta?.oldState as Record<string, unknown>).active, true);
		assert.equal((archiveMeta?.newState as Record<string, unknown>).active, false);
	});

	test("patient archive, unarchive, and blacklist routes record oldState/newState", async () => {
		const archiveRes = await app.inject({
			method: "POST",
			url: `/api/patients/${PATIENT_ID}/archive`,
			headers: { ...ownerHeaders, "idempotency-key": generateUuidV7() },
			payload: {
				reasonCode: "OTHER",
				isBlacklisted: false,
				forceArchive: true,
			},
		});
		assert.equal(archiveRes.statusCode, 200, archiveRes.body);
		const archiveMeta = await fetchLatestAudit("patient_archive", PATIENT_ID);
		assert.equal((archiveMeta?.oldState as Record<string, unknown>).status, "active");
		assert.equal((archiveMeta?.newState as Record<string, unknown>).status, "archived");

		const unarchiveRes = await app.inject({
			method: "POST",
			url: `/api/patients/${PATIENT_ID}/unarchive`,
			headers: { ...ownerHeaders, "idempotency-key": generateUuidV7() },
			payload: {},
		});
		assert.equal(unarchiveRes.statusCode, 200, unarchiveRes.body);
		const unarchiveMeta = await fetchLatestAudit("patient_unarchive", PATIENT_ID);
		assert.equal((unarchiveMeta?.oldState as Record<string, unknown>).status, "archived");
		assert.equal((unarchiveMeta?.newState as Record<string, unknown>).status, "active");

		const blRes = await app.inject({
			method: "POST",
			url: `/api/patients/${PATIENT_ID}/archive-status`,
			headers: { ...ownerHeaders, "idempotency-key": generateUuidV7() },
			payload: { isBlacklisted: true },
		});
		assert.equal(blRes.statusCode, 200, blRes.body);
		const blMeta = await fetchLatestAudit("patient_blacklist_update", PATIENT_ID);
		assert.equal((blMeta?.oldState as Record<string, unknown>).isBlacklisted, false);
		assert.equal((blMeta?.newState as Record<string, unknown>).isBlacklisted, true);
	});

	test("POST /api/inventory/storno writes inventory_storno oldState/newState stock delta", async () => {
		const res = await app.inject({
			method: "POST",
			url: "/api/inventory/storno",
			headers: { ...ownerHeaders, "idempotency-key": generateUuidV7() },
			payload: {
				items: [{ inventoryItemId: INV_ITEM_ID, quantity: 3 }],
				reason: "Возврат ошибочного списания тест",
			},
		});
		assert.equal(res.statusCode, 200, res.body);
		const meta = await fetchLatestAudit("inventory_storno", INV_ITEM_ID);
		assert.ok(meta);
		const oldItems = (meta.oldState as { items: Array<Record<string, unknown>> }).items;
		const newItems = (meta.newState as { items: Array<Record<string, unknown>> }).items;
		assert.equal(oldItems[0]?.stockQuantity, 10);
		assert.equal(newItems[0]?.stockQuantity, 13);
		assert.equal(newItems[0]?.quantityRestored, 3);
	});
});
