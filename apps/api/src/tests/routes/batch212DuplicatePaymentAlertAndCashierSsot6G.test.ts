/**
 * Batch212 — 6G PG18 integration & FORCE RLS tests for:
 * 1. Bank-confirmed duplicate portal SBP payment (`externalBankConfirmed` & `isDbBankConfirmed`)
 *    raising exactly 1 idempotent `critical` alert in `proactive_clinical_alerts`
 *    (`alert_domain = 'duplicate_payment_conflict'`, `dedupe_key = 'dup_sbp:<invoiceId>:<orderId>'`),
 *    with `solo_doctor` vs multi-chair `targetRoles`, `canCloseShiftWithoutBlocking === true`,
 *    and visibility in `GET /api/system/ops/queues` (`proactiveAlertsByDomain`).
 * 2. Unconfirmed duplicate attempt (`!externalBankConfirmed && !isDbBankConfirmed`) on a paid invoice
 *    returning `409 DuplicatePaymentConflict` with ZERO false `critical` alerts.
 * 3. `FORCE RLS` isolation under `withTxLocalRlsTesterRole` (`rolsuper = false`, `rolbypassrls = false`).
 * 4. `confirmSbpSettlement` Tag 1021 `cashierFullName` resolved via `resolveEffectiveCashierFullName`
 *    (real active owner staff name when present, `""` when org has 0 active staff — no phantom portal string).
 */

import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import { after, before, describe, it } from "node:test";
import { formatKopecksToRub, formatShortEntityCode, generateUuidV7 } from "@dental/shared";
import { and, eq, sql } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import { withSavepoint } from "../../db/rls.js";
import {
	fiscalReceiptQueue,
	organizations,
	patientInvoices,
	patients,
	payments,
	proactiveClinicalAlerts,
	sberbankTransactions,
	users,
} from "../../db/schema.js";
import { registerPortalPaymentsRoutes } from "../../routes/portal/portalPaymentsRoutes.js";
import { PORTAL_TOKEN_KIND } from "../../routes/portal/types.js";
import { registerOpsQueuesRoutes } from "../../routes/systemRoutes/opsQueuesRoutes.js";
import { authTokenSecret } from "../../security/authSecret.js";
import { CLINIC_TOKEN_HEADER, STAFF_TOKEN_HEADER } from "../../security/identity.js";
import { issueStaffSession } from "../../security/staffSessionService.js";
import { upsertProactiveClinicalAlertInTx } from "../../services/daemons/proactiveAlertsRepository.js";
import { signToken } from "../../utils/cryptoHelper.js";
import {
	fixtureUuid,
	purgeFixtureOrganizations,
	withFixtureTenant,
} from "../support/fixtureOrganizations.js";
import { withTxLocalRlsTesterRole } from "../support/rlsTesterRole.js";
import { createTenantTestApp } from "../support/tenantTestApp.js";

const NS = `batch212DupPayCashier_${randomBytes(4).toString("hex")}`;
const ORG_MULTI = fixtureUuid(NS, 1);
const ORG_SOLO = fixtureUuid(NS, 2);
const ORG_EMPTY_STAFF = fixtureUuid(NS, 3);
const ORG_OTHER = fixtureUuid(NS, 4);

const USER_MULTI_DOCTOR = fixtureUuid(NS, 10);
const USER_MULTI_OWNER = fixtureUuid(NS, 11);
const USER_MULTI_INACTIVE = fixtureUuid(NS, 12);
const USER_OTHER_OWNER = fixtureUuid(NS, 13);

const PAT_MULTI = fixtureUuid(NS, 20);
const PAT_SOLO = fixtureUuid(NS, 21);
const PAT_EMPTY_STAFF = fixtureUuid(NS, 22);
const PAT_OTHER = fixtureUuid(NS, 23);

const INV_MULTI_PAID_EXT = fixtureUuid(NS, 30);
const INV_MULTI_PAID_DB = fixtureUuid(NS, 31);
const INV_MULTI_PAID_UNCONFIRMED = fixtureUuid(NS, 32);
const INV_MULTI_CASHIER_OK = fixtureUuid(NS, 33);
const INV_MULTI_NET_COVERED_DB = fixtureUuid(NS, 34);
const INV_SOLO_PAID_DB = fixtureUuid(NS, 35);
const INV_EMPTY_STAFF_SETTLE = fixtureUuid(NS, 36);
const INV_OTHER_PAID = fixtureUuid(NS, 37);

const SBP_MULTI_EXT = fixtureUuid(NS, 50);
const SBP_MULTI_DB = fixtureUuid(NS, 51);
const SBP_MULTI_UNCONFIRMED = fixtureUuid(NS, 52);
const SBP_MULTI_SETTLE = fixtureUuid(NS, 53);
const SBP_MULTI_NET_DUP = fixtureUuid(NS, 54);
const SBP_SOLO_DB = fixtureUuid(NS, 55);
const SBP_EMPTY_STAFF_SETTLE = fixtureUuid(NS, 56);
const SBP_OTHER_DB = fixtureUuid(NS, 57);

const ORDER_MULTI_EXT = `SBPA-B212-EXT-${NS.slice(-6)}`;
const ORDER_MULTI_DB = `SBPA-B212-DB-${NS.slice(-6)}`;
const ORDER_MULTI_UNCONF = `SBPA-B212-UNC-${NS.slice(-6)}`;
const ORDER_MULTI_SETTLE = `SBPA-B212-SET-${NS.slice(-6)}`;
const ORDER_MULTI_NET_DUP = `SBPA-B212-NET-${NS.slice(-6)}`;
const ORDER_SOLO_DB = `SBPA-B212-SOLO-${NS.slice(-6)}`;
const ORDER_EMPTY_SETTLE = `SBPA-B212-EMP-${NS.slice(-6)}`;
const ORDER_OTHER_DB = `SBPA-B212-OTH-${NS.slice(-6)}`;

describe("Batch212 — duplicate_payment_conflict alerts & Tag 1021 cashier SSOT (6G)", { concurrency: 1 }, () => {
	let portalApp: FastifyInstance;
	let opsApp: FastifyInstance;
	let portalTokenMulti = "";
	let portalTokenSolo = "";
	let portalTokenEmptyStaff = "";
	let staffHeadersMulti: Record<string, string> = {};
	let staffHeadersOther: Record<string, string> = {};

	const savedEnv = {
		DENTE_DEV_ALLOW_HEADER_ORG: process.env.DENTE_DEV_ALLOW_HEADER_ORG,
		SBERBANK_TERMINAL_TOKEN: process.env.SBERBANK_TERMINAL_TOKEN,
		SBERBANK_IS_TEST_MODE: process.env.SBERBANK_IS_TEST_MODE,
	};
	const prevFetch = globalThis.fetch;

	before(async () => {
		process.env.DENTE_DEV_ALLOW_HEADER_ORG = "0";
		delete process.env.SBERBANK_TERMINAL_TOKEN;
		delete process.env.SBERBANK_IS_TEST_MODE;

		await purgeFixtureOrganizations([ORG_MULTI, ORG_SOLO, ORG_EMPTY_STAFF, ORG_OTHER]);

		await withFixtureTenant(ORG_MULTI, async (tx) => {
			await tx.insert(organizations).values({
				id: ORG_MULTI,
				name: "Клиника Мульти 212",
				clinicMode: "small_clinic",
				workspaceFeatureFlags: { taxationSystem: "usn_income" },
			});
			await tx.insert(users).values([
				{ id: USER_MULTI_DOCTOR, organizationId: ORG_MULTI, fullName: "Тестовый Врач", role: "doctor", isActive: true },
				{ id: USER_MULTI_OWNER, organizationId: ORG_MULTI, fullName: "Тестовый Руководитель", role: "owner", isActive: true },
				{ id: USER_MULTI_INACTIVE, organizationId: ORG_MULTI, fullName: "Неактивный Админ", role: "senior_admin", isActive: false },
			]);
			await tx.insert(patients).values({
				id: PAT_MULTI,
				organizationId: ORG_MULTI,
				fullName: "Пациент Мульти 212",
			});
			await tx.insert(patientInvoices).values([
				{ id: INV_MULTI_PAID_EXT, organizationId: ORG_MULTI, patientId: PAT_MULTI, status: "paid", totalPriceKopecks: 450_000n, paidAt: new Date("2026-12-29T10:00:00Z") },
				{ id: INV_MULTI_PAID_DB, organizationId: ORG_MULTI, patientId: PAT_MULTI, status: "paid", totalPriceKopecks: 320_000n, paidAt: new Date("2026-12-29T10:00:00Z") },
				{ id: INV_MULTI_PAID_UNCONFIRMED, organizationId: ORG_MULTI, patientId: PAT_MULTI, status: "paid", totalPriceKopecks: 200_000n, paidAt: new Date("2026-12-29T10:00:00Z") },
				{ id: INV_MULTI_CASHIER_OK, organizationId: ORG_MULTI, patientId: PAT_MULTI, status: "issued", totalPriceKopecks: 250_000n },
				{ id: INV_MULTI_NET_COVERED_DB, organizationId: ORG_MULTI, patientId: PAT_MULTI, status: "partially_paid", totalPriceKopecks: 180_000n },
			]);
			await tx.insert(payments).values([
				{ id: fixtureUuid(NS, 40), organizationId: ORG_MULTI, patientId: PAT_MULTI, invoiceId: INV_MULTI_NET_COVERED_DB, amountKopecks: 180_000n, method: "card", status: "paid", paidAt: new Date("2026-12-29T11:00:00Z") },
			]);
			await tx.insert(sberbankTransactions).values([
				{ id: SBP_MULTI_EXT, organizationId: ORG_MULTI, patientId: PAT_MULTI, invoiceId: INV_MULTI_PAID_EXT, orderId: ORDER_MULTI_EXT, amountKopecks: 450_000n, status: "WAITING_FOR_CARD" },
				{ id: SBP_MULTI_DB, organizationId: ORG_MULTI, patientId: PAT_MULTI, invoiceId: INV_MULTI_PAID_DB, orderId: ORDER_MULTI_DB, amountKopecks: 320_000n, status: "deposited" },
				{ id: SBP_MULTI_UNCONFIRMED, organizationId: ORG_MULTI, patientId: PAT_MULTI, invoiceId: INV_MULTI_PAID_UNCONFIRMED, orderId: ORDER_MULTI_UNCONF, amountKopecks: 200_000n, status: "WAITING_FOR_CARD" },
				{ id: SBP_MULTI_SETTLE, organizationId: ORG_MULTI, patientId: PAT_MULTI, invoiceId: INV_MULTI_CASHIER_OK, orderId: ORDER_MULTI_SETTLE, amountKopecks: 250_000n, status: "success" },
				{ id: SBP_MULTI_NET_DUP, organizationId: ORG_MULTI, patientId: PAT_MULTI, invoiceId: INV_MULTI_NET_COVERED_DB, orderId: ORDER_MULTI_NET_DUP, amountKopecks: 180_000n, status: "success" },
			]);
		});

		await withFixtureTenant(ORG_SOLO, async (tx) => {
			await tx.insert(organizations).values({
				id: ORG_SOLO,
				name: "Соло Кабинет 212",
				clinicMode: "solo_doctor",
				workspaceFeatureFlags: { taxationSystem: "usn_income" },
			});
			await tx.insert(patients).values({
				id: PAT_SOLO,
				organizationId: ORG_SOLO,
				fullName: "Пациент Соло 212",
			});
			await tx.insert(patientInvoices).values({
				id: INV_SOLO_PAID_DB,
				organizationId: ORG_SOLO,
				patientId: PAT_SOLO,
				status: "paid",
				totalPriceKopecks: 150_000n,
				paidAt: new Date("2026-12-29T10:00:00Z"),
			});
			await tx.insert(sberbankTransactions).values({
				id: SBP_SOLO_DB,
				organizationId: ORG_SOLO,
				patientId: PAT_SOLO,
				invoiceId: INV_SOLO_PAID_DB,
				orderId: ORDER_SOLO_DB,
				amountKopecks: 150_000n,
				status: "success",
			});
		});

		await withFixtureTenant(ORG_EMPTY_STAFF, async (tx) => {
			await tx.insert(organizations).values({
				id: ORG_EMPTY_STAFF,
				name: "Клиника Без Сотрудников 212",
				clinicMode: "one_chair",
				workspaceFeatureFlags: { taxationSystem: "usn_income" },
			});
			await tx.insert(patients).values({
				id: PAT_EMPTY_STAFF,
				organizationId: ORG_EMPTY_STAFF,
				fullName: "Пациент Пустой Штат 212",
			});
			await tx.insert(patientInvoices).values({
				id: INV_EMPTY_STAFF_SETTLE,
				organizationId: ORG_EMPTY_STAFF,
				patientId: PAT_EMPTY_STAFF,
				status: "issued",
				totalPriceKopecks: 95_000n,
			});
			await tx.insert(sberbankTransactions).values({
				id: SBP_EMPTY_STAFF_SETTLE,
				organizationId: ORG_EMPTY_STAFF,
				patientId: PAT_EMPTY_STAFF,
				invoiceId: INV_EMPTY_STAFF_SETTLE,
				orderId: ORDER_EMPTY_SETTLE,
				amountKopecks: 95_000n,
				status: "deposited",
			});
		});

		await withFixtureTenant(ORG_OTHER, async (tx) => {
			await tx.insert(organizations).values({
				id: ORG_OTHER,
				name: "Клиника Чужая 212",
				clinicMode: "small_clinic",
			});
			await tx.insert(users).values({
				id: USER_OTHER_OWNER,
				organizationId: ORG_OTHER,
				fullName: "Чужой Руководитель",
				role: "owner",
				isActive: true,
			});
			await tx.insert(patients).values({
				id: PAT_OTHER,
				organizationId: ORG_OTHER,
				fullName: "Чужой Пациент",
			});
			await tx.insert(patientInvoices).values({
				id: INV_OTHER_PAID,
				organizationId: ORG_OTHER,
				patientId: PAT_OTHER,
				status: "paid",
				totalPriceKopecks: 110_000n,
			});
			await tx.insert(sberbankTransactions).values({
				id: SBP_OTHER_DB,
				organizationId: ORG_OTHER,
				patientId: PAT_OTHER,
				invoiceId: INV_OTHER_PAID,
				orderId: ORDER_OTHER_DB,
				amountKopecks: 110_000n,
				status: "success",
			});
		});

		const secret = authTokenSecret();
		portalTokenMulti = signToken({ sub: PAT_MULTI, organizationId: ORG_MULTI, kind: PORTAL_TOKEN_KIND, jti: randomUUID() }, secret, 3600);
		portalTokenSolo = signToken({ sub: PAT_SOLO, organizationId: ORG_SOLO, kind: PORTAL_TOKEN_KIND, jti: randomUUID() }, secret, 3600);
		portalTokenEmptyStaff = signToken({ sub: PAT_EMPTY_STAFF, organizationId: ORG_EMPTY_STAFF, kind: PORTAL_TOKEN_KIND, jti: randomUUID() }, secret, 3600);

		const multiSession = await withFixtureTenant(ORG_MULTI, (tx) =>
			issueStaffSession({
				organizationId: ORG_MULTI,
				user: { id: USER_MULTI_OWNER, fullName: "Тестовый Руководитель", role: "owner" },
				tx,
			}),
		);
		const otherSession = await withFixtureTenant(ORG_OTHER, (tx) =>
			issueStaffSession({
				organizationId: ORG_OTHER,
				user: { id: USER_OTHER_OWNER, fullName: "Чужой Руководитель", role: "owner" },
				tx,
			}),
		);
		staffHeadersMulti = {
			[CLINIC_TOKEN_HEADER]: signToken({ organizationId: ORG_MULTI }, secret, 3600),
			[STAFF_TOKEN_HEADER]: multiSession.staffToken,
		};
		staffHeadersOther = {
			[CLINIC_TOKEN_HEADER]: signToken({ organizationId: ORG_OTHER }, secret, 3600),
			[STAFF_TOKEN_HEADER]: otherSession.staffToken,
		};

		portalApp = createTenantTestApp();
		await portalApp.register(async (scoped) => {
			await registerPortalPaymentsRoutes(scoped);
		}, { prefix: "/api/portal" });
		await portalApp.ready();

		opsApp = createTenantTestApp();
		registerOpsQueuesRoutes(opsApp);
		await opsApp.ready();
	});

	after(async () => {
		globalThis.fetch = prevFetch;
		if (savedEnv.DENTE_DEV_ALLOW_HEADER_ORG === undefined) delete process.env.DENTE_DEV_ALLOW_HEADER_ORG;
		else process.env.DENTE_DEV_ALLOW_HEADER_ORG = savedEnv.DENTE_DEV_ALLOW_HEADER_ORG;
		if (savedEnv.SBERBANK_TERMINAL_TOKEN === undefined) delete process.env.SBERBANK_TERMINAL_TOKEN;
		else process.env.SBERBANK_TERMINAL_TOKEN = savedEnv.SBERBANK_TERMINAL_TOKEN;
		if (savedEnv.SBERBANK_IS_TEST_MODE === undefined) delete process.env.SBERBANK_IS_TEST_MODE;
		else process.env.SBERBANK_IS_TEST_MODE = savedEnv.SBERBANK_IS_TEST_MODE;
		await portalApp.close();
		await opsApp.close();
		await purgeFixtureOrganizations([ORG_MULTI, ORG_SOLO, ORG_EMPTY_STAFF, ORG_OTHER]);
	});

	it("1. externalBankConfirmed duplicate creates 1 idempotent critical alert, exposes it in ops queues, and uses multi-chair targetRoles", async () => {
		process.env.SBERBANK_TERMINAL_TOKEN = "synthetic-sber-b212";
		process.env.SBERBANK_IS_TEST_MODE = "true";
		globalThis.fetch = (async () =>
			new Response(JSON.stringify({ orderStatus: 2, amount: 450_000 }), { status: 200 })) as typeof fetch;

		try {
			const first = await portalApp.inject({
				method: "POST",
				url: "/api/portal/payments/confirm-sbp",
				headers: { authorization: `Bearer ${portalTokenMulti}`, "idempotency-key": generateUuidV7() },
				payload: { invoiceId: INV_MULTI_PAID_EXT, sbpTransactionId: ORDER_MULTI_EXT },
			});
			assert.equal(first.statusCode, 409, first.body);
			assert.equal(first.json().error, "DuplicatePaymentConflict");

			const expectedDedupe = `dup_sbp:${INV_MULTI_PAID_EXT}:${ORDER_MULTI_EXT}`;
			const shortCode = formatShortEntityCode(INV_MULTI_PAID_EXT, 8);
			const rowsAfterFirst = await withFixtureTenant(ORG_MULTI, (tx) =>
				tx
					.select()
					.from(proactiveClinicalAlerts)
					.where(
						and(
							eq(proactiveClinicalAlerts.organizationId, ORG_MULTI),
							eq(proactiveClinicalAlerts.alertDomain, "duplicate_payment_conflict"),
							eq(proactiveClinicalAlerts.dedupeKey, expectedDedupe),
						),
					),
			);
			assert.equal(rowsAfterFirst.length, 1, "First bank-confirmed duplicate call must raise the critical alert immediately");

			const retry = await portalApp.inject({
				method: "POST",
				url: "/api/portal/payments/confirm-sbp",
				headers: { authorization: `Bearer ${portalTokenMulti}`, "idempotency-key": generateUuidV7() },
				payload: { invoiceId: INV_MULTI_PAID_EXT, sbpTransactionId: ORDER_MULTI_EXT },
			});
			assert.equal(retry.statusCode, 409, retry.body);

			const rows = await withFixtureTenant(ORG_MULTI, (tx) =>
				tx
					.select()
					.from(proactiveClinicalAlerts)
					.where(
						and(
							eq(proactiveClinicalAlerts.organizationId, ORG_MULTI),
							eq(proactiveClinicalAlerts.alertDomain, "duplicate_payment_conflict"),
							eq(proactiveClinicalAlerts.dedupeKey, expectedDedupe),
						),
					),
			);
			assert.equal(rows.length, 1);
			const alert = rows[0];
			assert.ok(alert);
			assert.equal(alert.severity, "critical");
			assert.equal(alert.status, "active");
			assert.equal(alert.patientId, PAT_MULTI);
			assert.equal(alert.title, `Повторная оплата по счёту № ${shortCode}`);
			assert.ok(alert.message.includes(formatKopecksToRub(450_000n)), alert.message);
			assert.deepEqual(alert.payloadJson.targetRoles, ["senior_admin", "registrar", "owner"]);
			assert.equal(alert.payloadJson.amountKopecks, "450000");
			assert.equal(alert.payloadJson.canCloseShiftWithoutBlocking, true);
			assert.equal(alert.payloadJson.actionKind, "open_invoice_refund");
			assert.equal(alert.payloadJson.taskCode, "DUPLICATE_PAYMENT_CONFLICT");

			// Re-activating a previously resolved alert on a fresh duplicate notification works via reactivateResolved
			await withFixtureTenant(ORG_MULTI, async (tx) => {
				await tx
					.update(proactiveClinicalAlerts)
					.set({ status: "resolved" })
					.where(eq(proactiveClinicalAlerts.id, alert.id));
			});
			const reactivated = await portalApp.inject({
				method: "POST",
				url: "/api/portal/payments/confirm-sbp",
				headers: { authorization: `Bearer ${portalTokenMulti}`, "idempotency-key": generateUuidV7() },
				payload: { invoiceId: INV_MULTI_PAID_EXT, sbpTransactionId: ORDER_MULTI_EXT },
			});
			assert.equal(reactivated.statusCode, 409, reactivated.body);
			const [afterReactivate] = await withFixtureTenant(ORG_MULTI, (tx) =>
				tx.select({ status: proactiveClinicalAlerts.status }).from(proactiveClinicalAlerts).where(eq(proactiveClinicalAlerts.id, alert.id)),
			);
			assert.equal(afterReactivate?.status, "active");
		} finally {
			globalThis.fetch = prevFetch;
			delete process.env.SBERBANK_TERMINAL_TOKEN;
			delete process.env.SBERBANK_IS_TEST_MODE;
		}
	});

	it("2. isDbBankConfirmed duplicate (paid & net-covered) raises critical alert with solo_doctor isolation; unconfirmed attempt creates 0 alerts", async () => {
		// DB-confirmed duplicate on multi-chair paid invoice
		const dbDupMulti = await portalApp.inject({
			method: "POST",
			url: "/api/portal/payments/confirm-sbp",
			headers: { authorization: `Bearer ${portalTokenMulti}`, "idempotency-key": generateUuidV7() },
			payload: { invoiceId: INV_MULTI_PAID_DB, sbpTransactionId: ORDER_MULTI_DB },
		});
		assert.equal(dbDupMulti.statusCode, 409, dbDupMulti.body);

		// DB-confirmed duplicate on partially_paid invoice whose net paid covers total
		const netDupMulti = await portalApp.inject({
			method: "POST",
			url: "/api/portal/payments/confirm-sbp",
			headers: { authorization: `Bearer ${portalTokenMulti}`, "idempotency-key": generateUuidV7() },
			payload: { invoiceId: INV_MULTI_NET_COVERED_DB, sbpTransactionId: ORDER_MULTI_NET_DUP },
		});
		assert.equal(netDupMulti.statusCode, 409, netDupMulti.body);

		// Unconfirmed attempt (WAITING_FOR_CARD, no bank adapter configured) -> 409 with ZERO alerts!
		const unconfirmedRes = await portalApp.inject({
			method: "POST",
			url: "/api/portal/payments/confirm-sbp",
			headers: { authorization: `Bearer ${portalTokenMulti}`, "idempotency-key": generateUuidV7() },
			payload: { invoiceId: INV_MULTI_PAID_UNCONFIRMED, sbpTransactionId: ORDER_MULTI_UNCONF },
		});
		assert.equal(unconfirmedRes.statusCode, 409, unconfirmedRes.body);
		assert.equal(unconfirmedRes.json().error, "DuplicatePaymentConflict");

		const unconfAlerts = await withFixtureTenant(ORG_MULTI, (tx) =>
			tx
				.select({ id: proactiveClinicalAlerts.id })
				.from(proactiveClinicalAlerts)
				.where(
					and(
						eq(proactiveClinicalAlerts.organizationId, ORG_MULTI),
						eq(proactiveClinicalAlerts.alertDomain, "duplicate_payment_conflict"),
						eq(proactiveClinicalAlerts.dedupeKey, `dup_sbp:${INV_MULTI_PAID_UNCONFIRMED}:${ORDER_MULTI_UNCONF}`),
					),
				),
		);
		assert.equal(unconfAlerts.length, 0, "Unconfirmed retry MUST NOT spam admin queue with critical alert");

		// Solo doctor clinic -> targetRoles strictly ["doctor"]
		const dbDupSolo = await portalApp.inject({
			method: "POST",
			url: "/api/portal/payments/confirm-sbp",
			headers: { authorization: `Bearer ${portalTokenSolo}`, "idempotency-key": generateUuidV7() },
			payload: { invoiceId: INV_SOLO_PAID_DB, sbpTransactionId: ORDER_SOLO_DB },
		});
		assert.equal(dbDupSolo.statusCode, 409, dbDupSolo.body);
		const [soloAlert] = await withFixtureTenant(ORG_SOLO, (tx) =>
			tx
				.select()
				.from(proactiveClinicalAlerts)
				.where(
					and(
						eq(proactiveClinicalAlerts.organizationId, ORG_SOLO),
						eq(proactiveClinicalAlerts.alertDomain, "duplicate_payment_conflict"),
						eq(proactiveClinicalAlerts.dedupeKey, `dup_sbp:${INV_SOLO_PAID_DB}:${ORDER_SOLO_DB}`),
					),
				),
		);
		assert.ok(soloAlert, `Missing soloAlert for ${INV_SOLO_PAID_DB}:${ORDER_SOLO_DB}; response=${dbDupSolo.body}`);
		assert.deepEqual(soloAlert.payloadJson.targetRoles, ["doctor"]);
		assert.equal(soloAlert.payloadJson.canCloseShiftWithoutBlocking, true);

		// Verify /api/system/ops/queues reports duplicate_payment_conflict count per org
		const multiOpsRes = await opsApp.inject({
			method: "GET",
			url: "/api/system/ops/queues",
			headers: staffHeadersMulti,
		});
		assert.equal(multiOpsRes.statusCode, 200, multiOpsRes.body);
		assert.equal(multiOpsRes.json().proactiveAlertsByDomain.duplicate_payment_conflict, 3);

		const otherOpsRes = await opsApp.inject({
			method: "GET",
			url: "/api/system/ops/queues",
			headers: staffHeadersOther,
		});
		assert.equal(otherOpsRes.statusCode, 200, otherOpsRes.body);
		assert.equal(otherOpsRes.json().proactiveAlertsByDomain.duplicate_payment_conflict ?? 0, 0);
	});

	it("3. FORCE RLS isolates duplicate_payment_conflict alerts under NOSUPERUSER NOBYPASSRLS role", async () => {
		const crossTenantErrCode = await withTxLocalRlsTesterRole(
			{
				tenantId: ORG_OTHER,
				selectTables: ["proactive_clinical_alerts"],
				insertTables: ["proactive_clinical_alerts"],
				updateTables: ["proactive_clinical_alerts"],
				grantSyncLog: true,
			},
			async (tx) => {
				try {
					await withSavepoint(tx, async (spTx) => {
						await upsertProactiveClinicalAlertInTx(spTx, {
							organizationId: ORG_MULTI,
							alertDomain: "duplicate_payment_conflict",
							dedupeKey: `dup_sbp:${INV_OTHER_PAID}:${ORDER_OTHER_DB}`,
							severity: "critical",
							title: "Чужой алерт",
							message: "Не должен записаться под RLS",
							payloadJson: { targetRoles: ["owner", "senior_admin"] },
						});
					});
					return null;
				} catch (err: unknown) {
					const cause =
						err && typeof err === "object" && "cause" in err ? err.cause : undefined;
					const code =
						cause && typeof cause === "object" && "code" in cause
							? String(cause.code)
							: err && typeof err === "object" && "code" in err
								? String(err.code)
								: "";
					const causeMsg = cause instanceof Error ? cause.message : "";
					return `${code} | ${causeMsg}`;
				}
			},
		);
		assert.ok(crossTenantErrCode !== null, "Cross-tenant insert into proactive_clinical_alerts must be blocked by FORCE RLS");
		assert.equal(
			crossTenantErrCode.startsWith("42501 |"),
			true,
			`Expected PG 42501 RLS WITH CHECK violation, got: ${crossTenantErrCode}`,
		);
		assert.match(
			crossTenantErrCode,
			/row-level security|защиты на уровне строк/i,
			`Expected RLS WITH CHECK message, got: ${crossTenantErrCode}`,
		);

		await withTxLocalRlsTesterRole(
			{ tenantId: ORG_OTHER, selectTables: ["proactive_clinical_alerts"] },
			async (tx) => {
				const roleRes = await tx.execute<{ rolsuper: boolean; rolbypassrls: boolean }>(
					sql`select rolsuper, rolbypassrls from pg_roles where rolname = current_user`,
				);
				assert.equal(roleRes.rows[0]?.rolsuper, false);
				assert.equal(roleRes.rows[0]?.rolbypassrls, false);

				const leaked = await tx
					.select({ id: proactiveClinicalAlerts.id })
					.from(proactiveClinicalAlerts)
					.where(
						and(
							eq(proactiveClinicalAlerts.organizationId, ORG_MULTI),
							eq(proactiveClinicalAlerts.alertDomain, "duplicate_payment_conflict"),
						),
					);
				assert.equal(leaked.length, 0);
			},
		);

		await withTxLocalRlsTesterRole(
			{ tenantId: ORG_MULTI, selectTables: ["proactive_clinical_alerts"] },
			async (tx) => {
				const own = await tx
					.select({ id: proactiveClinicalAlerts.id })
					.from(proactiveClinicalAlerts)
					.where(
						and(
							eq(proactiveClinicalAlerts.organizationId, ORG_MULTI),
							eq(proactiveClinicalAlerts.alertDomain, "duplicate_payment_conflict"),
						),
					);
				assert.equal(own.length, 3);
			},
		);
	});

	it("4. confirmSbpSettlement resolves Tag 1021 cashierFullName from real active staff (owner priority) and returns empty string when org has 0 active staff", async () => {
		const settleMulti = await portalApp.inject({
			method: "POST",
			url: "/api/portal/payments/confirm-sbp",
			headers: { authorization: `Bearer ${portalTokenMulti}`, "idempotency-key": generateUuidV7() },
			payload: { invoiceId: INV_MULTI_CASHIER_OK, sbpTransactionId: ORDER_MULTI_SETTLE },
		});
		assert.equal(settleMulti.statusCode, 200, settleMulti.body);

		const [multiFiscal] = await withFixtureTenant(ORG_MULTI, (tx) =>
			tx
				.select({ payloadJson: fiscalReceiptQueue.payloadJson })
				.from(fiscalReceiptQueue)
				.where(eq(fiscalReceiptQueue.paymentId, settleMulti.json().paymentId)),
		);
		assert.ok(multiFiscal);
		assert.equal(multiFiscal.payloadJson?.tag1021_cashierName, "Тестовый Руководитель");
		assert.notEqual(multiFiscal.payloadJson?.tag1021_cashierName, "Онлайн-оплата СБП (Портал)");

		const settleEmpty = await portalApp.inject({
			method: "POST",
			url: "/api/portal/payments/confirm-sbp",
			headers: { authorization: `Bearer ${portalTokenEmptyStaff}`, "idempotency-key": generateUuidV7() },
			payload: { invoiceId: INV_EMPTY_STAFF_SETTLE, sbpTransactionId: ORDER_EMPTY_SETTLE },
		});
		assert.equal(settleEmpty.statusCode, 200, settleEmpty.body);

		const [emptyFiscal] = await withFixtureTenant(ORG_EMPTY_STAFF, (tx) =>
			tx
				.select({ payloadJson: fiscalReceiptQueue.payloadJson })
				.from(fiscalReceiptQueue)
				.where(eq(fiscalReceiptQueue.paymentId, settleEmpty.json().paymentId)),
		);
		assert.ok(emptyFiscal);
		assert.equal(emptyFiscal.payloadJson?.tag1021_cashierName, "");
		assert.notEqual(emptyFiscal.payloadJson?.tag1021_cashierName, "Онлайн-оплата СБП (Портал)");
	});
});
