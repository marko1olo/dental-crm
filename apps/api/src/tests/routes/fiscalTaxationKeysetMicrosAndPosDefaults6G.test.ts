/**
 * fiscalTaxationKeysetMicrosAndPosDefaults6G.test.ts
 *
 * Regression suite (PG18 + Fastify real HTTP inject) covering:
 * 1. Real acquiring fiscalizationOwner, taxSystem (including eshn/patent mapping),
 *    currencyCode, and receiptLines in POST /api/sberbank/pay,
 *    POST /api/portal/payments/create-card-order, and POST /api/portal/payments/confirm-sbp
 *    (plus 422 FiscalReceiptLinesRequired and 422 UnsupportedAcquiringCurrency guards).
 * 2. ROT-KEYSET-MICROS: lossless microsecond PG18 timestamptz keyset pagination
 *    for two rows separated by only 500µs (...721100Z vs ...721600Z) across:
 *    - GET /api/patients (updatedAt & createdAt cursors)
 *    - GET /api/invoices (updatedAt cursor)
 *    - biFactsService (visits, payments, unit economics + biFactsQuerySchema check)
 *    - mediaVaultService (listColdBackfillQueueJobsInTx)
 * 3. Removal of phantom POS defaults (POS-TERM-01 / SBER_MERCHANT / :4000) in
 *    sberWebhook schemas and handlers.
 * 4. ClinicSettings / ClinicProfile directly support 0|2|3 minor digits without wrapper types.
 */

import assert from "node:assert/strict";
import crypto from "node:crypto";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { after, before, describe, test } from "node:test";
import { biFactsQuerySchema, generateUuidV7 } from "@dental/shared";
import { and, eq, sql } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import { requireAuthTokenSecret } from "../../accessGuard.js";
import { withTenantReadCtx, withTenantWriteCtx } from "../../db/rls.js";
import {
	fiscalReceiptQueue,
	invoiceItems,
	migrationMediaBackfillQueue,
	organizations,
	patientInvoices,
	patients,
	payments,
	sberbankTransactions,
	users,
	visitUnitEconomics,
	visits,
} from "../../db/schema.js";
import { clinicSettingsV2 } from "../../db/schema/settingsV2.js";
import { getClinicSettingsFromDb } from "../../db/settings/clinicProfileQueries.js";
import { registerInvoiceRoutes } from "../../routes/invoiceRoutes/index.js";
import { registerPatientRoutes } from "../../routes/patients/index.js";
import { registerSberPosWebhookRoutes } from "../../routes/payments/sberWebhook/index.js";
import {
	executeSberPosTransactionSchema,
	initiateSberPosPaymentSchema,
} from "../../routes/payments/sberWebhook/types.js";
import { portalRoutes } from "../../routes/portal/index.js";
import { resolveAcquiringOrderFiscalContextInTx } from "../../routes/sberbankRoutes/fiscalTaxation.js";
import { registerSberbankRoutes } from "../../routes/sberbankRoutes/index.js";
import { authTokenSecret } from "../../security/authSecret.js";
import {
	resolveClinicTaxProfile,
	upsertClinicTaxProfileInTx,
} from "../../services/fiscal/taxProfileResolver.js";
import { listColdBackfillQueueJobsInTx } from "../../services/imaging/mediaVaultService.js";
import { upsertClinicSecret } from "../../services/settings/clinicSecretVaultService.js";
import {
	queryBiPaymentFactsInTx,
	queryBiUnitEconomicsFactsInTx,
	queryBiVisitFactsInTx,
} from "../../services/openPlatform/biFactsService.js";
import { signToken } from "../../utils/cryptoHelper.js";
import {
	fixtureUuid,
	purgeFixtureOrganizations,
} from "../support/fixtureOrganizations.js";
import { createIdempotentTenantTestApp } from "../support/tenantTestApp.js";

const NS = "fiscalTaxKeysetMicrosPos6G";
const ORG_ACQ_ID = fixtureUuid(NS, 1);
const OWNER_ACQ_ID = fixtureUuid(NS, 2);
const PATIENT_ACQ_ID = fixtureUuid(NS, 3);
const INV_WITH_ITEMS_ID = fixtureUuid(NS, 4);
const INV_EMPTY_ID = fixtureUuid(NS, 5);
const INV_SBP_ID = fixtureUuid(NS, 6);

const ORG_DEFAULT_ID = fixtureUuid(NS, 11);
const OWNER_DEFAULT_ID = fixtureUuid(NS, 12);
const PATIENT_DEFAULT_ID = fixtureUuid(NS, 13);

const ORG_MICROS_ID = fixtureUuid(NS, 21);
const OWNER_MICROS_ID = fixtureUuid(NS, 22);
const PAT_A_ID = fixtureUuid(NS, 23);
const PAT_B_ID = fixtureUuid(NS, 24);
const VISIT_A_ID = fixtureUuid(NS, 25);
const VISIT_B_ID = fixtureUuid(NS, 26);
const INV_A_ID = fixtureUuid(NS, 27);
const INV_B_ID = fixtureUuid(NS, 28);
const PAY_A_ID = fixtureUuid(NS, 29);
const PAY_B_ID = fixtureUuid(NS, 30);
const JOB_A_ID = fixtureUuid(NS, 31);
const JOB_B_ID = fixtureUuid(NS, 32);

const TS_A_US = "2026-06-01T12:00:00.721100Z";
const TS_B_US = "2026-06-01T12:00:00.721600Z";

function readHttpBody(req: http.IncomingMessage): Promise<string> {
	return new Promise<string>((resolve, reject) => {
		const chunks: Buffer[] = [];
		req.on("data", (chunk: Buffer) => chunks.push(chunk));
		req.on("end", () => resolve(Buffer.concat(chunks).toString("utf8")));
		req.on("error", reject);
	});
}

function signStaffToken(organizationId: string, userId: string): string {
	return signToken({ organizationId, userId, role: "owner" }, authTokenSecret(), 3600);
}

function signPortalToken(patientId: string, organizationId: string): string {
	return signToken(
		{ sub: patientId, organizationId, kind: "portal" },
		requireAuthTokenSecret(),
		3600,
	);
}

describe("Fiscal taxation + ROT-KEYSET-MICROS + POS defaults + ClinicSettings 0|2|3", () => {
	let mockBankServer: http.Server | undefined;
	let mockBankPort = 0;
	let capturedRegisterRequests: Array<Record<string, string>> = [];
	let app: FastifyInstance;
	let prevFetch: typeof fetch;
	const savedEnv = {
		appUrl: process.env.APP_URL,
		sberToken: process.env.SBERBANK_TERMINAL_TOKEN,
		sberMerchantId: process.env.SBER_MERCHANT_ID,
		sberBaseUrl: process.env.SBERBANK_API_BASE_URL,
		authSecret: process.env.DENTE_AUTH_TOKEN_SECRET,
	};

	before(async () => {
		process.env.DENTE_AUTH_TOKEN_SECRET =
			process.env.DENTE_AUTH_TOKEN_SECRET || "fiscal-keyset-micros-pos-secret-32c!";
		process.env.APP_URL = "https://clinic.example.ru";
		process.env.SBERBANK_TERMINAL_TOKEN = "synthetic-ecom-token-fiscal";
		delete process.env.SBER_MERCHANT_ID;
		delete process.env.SBERBANK_API_BASE_URL;

		capturedRegisterRequests = [];
		mockBankServer = http.createServer(async (req, res) => {
			const raw = await readHttpBody(req);
			const params = new URLSearchParams(raw);
			res.setHeader("Content-Type", "application/json");
			if (req.url === "/register.do") {
				const record: Record<string, string> = {};
				params.forEach((v, k) => {
					record[k] = v;
				});
				capturedRegisterRequests.push(record);
				const orderId = `sber-ft-${capturedRegisterRequests.length}`;
				res.writeHead(200).end(
					JSON.stringify({
						orderId,
						formUrl: `https://ecomtest.sberbank.ru/pay?mdOrder=${orderId}`,
					}),
				);
				return;
			}
			res.writeHead(404).end("{}");
		});
		await new Promise<void>((resolve) => mockBankServer?.listen(0, "127.0.0.1", resolve));
		const addr = mockBankServer.address();
		assert.ok(addr && typeof addr === "object");
		mockBankPort = (addr as AddressInfo).port;

		prevFetch = globalThis.fetch;
		globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
			const rawUrl =
				typeof input === "string"
					? input
					: input instanceof URL
						? input.toString()
						: input.url;
			const parsed = new URL(rawUrl);
			if (
				parsed.host === "ecommerce.sberbank.ru" &&
				parsed.pathname.startsWith("/ecomm/gw/partner/api/v1/")
			) {
				const suffix = parsed.pathname.slice("/ecomm/gw/partner/api/v1".length);
				return prevFetch(`http://127.0.0.1:${mockBankPort}${suffix}`, init);
			}
			return prevFetch(input, init);
		}) as typeof fetch;

		await purgeFixtureOrganizations([ORG_ACQ_ID, ORG_DEFAULT_ID, ORG_MICROS_ID]);

		await withTenantWriteCtx(ORG_ACQ_ID, async (tx) => {
			await tx.insert(organizations).values({
				id: ORG_ACQ_ID,
				name: "Клиника ОСН Облачный Чек",
				currencyCode: "KZT",
				minorUnitDigits: 2,
				displayFractionDigits: 2,
				clinicMode: "small_clinic",
			}).onConflictDoNothing();
			await tx.insert(users).values({
				id: OWNER_ACQ_ID,
				organizationId: ORG_ACQ_ID,
				fullName: "Владелец ОСН",
				role: "owner",
				isActive: true,
			}).onConflictDoNothing();
			await tx.insert(patients).values({
				id: PATIENT_ACQ_ID,
				organizationId: ORG_ACQ_ID,
				fullName: "Пациент Эквайринг Тест",
				email: "payer@example.test",
				phone: "+79001112233",
			}).onConflictDoNothing();
			await tx.insert(clinicSettingsV2).values({
				organizationId: ORG_ACQ_ID,
				scopeType: "org",
				scopeId: ORG_ACQ_ID,
				settingKey: "finance.acquiring.fiscalization_owner",
				valueJson: "acquirer_cloud_kkt",
			}).onConflictDoNothing();
			await upsertClinicSecret({
				organizationId: ORG_ACQ_ID,
				scopeType: "org",
				scopeId: ORG_ACQ_ID,
				secretKey: "acquiring.sberbank.token",
				providerGroup: "acquiring",
				plaintextValue: "synthetic-ecom-token-fiscal",
				changeSource: "api",
				tx,
			});
			await upsertClinicTaxProfileInTx(tx, ORG_ACQ_ID, {
				taxSystem: "osn",
				usnVatRegime: "standard_10_22",
				medicalVatExempt: false,
				retailDefaultVatRate: "vat_22",
				effectiveFrom: "2020-01-01",
			});
			await tx.insert(patientInvoices).values([
				{
					id: INV_WITH_ITEMS_ID,
					organizationId: ORG_ACQ_ID,
					patientId: PATIENT_ACQ_ID,
					status: "issued",
					totalPriceKopecks: 1_000_000n,
				},
				{
					id: INV_EMPTY_ID,
					organizationId: ORG_ACQ_ID,
					patientId: PATIENT_ACQ_ID,
					status: "issued",
					totalPriceKopecks: 500_000n,
				},
				{
					id: INV_SBP_ID,
					organizationId: ORG_ACQ_ID,
					patientId: PATIENT_ACQ_ID,
					status: "issued",
					totalPriceKopecks: 200_000n,
				},
			]);
			await tx.insert(invoiceItems).values([
				{
					organizationId: ORG_ACQ_ID,
					invoiceId: INV_WITH_ITEMS_ID,
					name: "Имплантация зуба",
					quantity: "1",
					unitPriceKopecks: 700_000n,
					totalPriceKopecks: 700_000n,
					fiscalCategory: "medical_service",
				},
				{
					organizationId: ORG_ACQ_ID,
					invoiceId: INV_WITH_ITEMS_ID,
					name: "Установка коронки",
					quantity: "1",
					unitPriceKopecks: 300_000n,
					totalPriceKopecks: 300_000n,
					fiscalCategory: "medical_service",
				},
			]);
			await tx.insert(sberbankTransactions).values({
				organizationId: ORG_ACQ_ID,
				patientId: PATIENT_ACQ_ID,
				invoiceId: INV_SBP_ID,
				orderId: "SBP-OSN-001",
				amountKopecks: 200_000n,
				status: "success",
			});
		});

		await withTenantWriteCtx(ORG_DEFAULT_ID, async (tx) => {
			await tx.insert(organizations).values({
				id: ORG_DEFAULT_ID,
				name: "Клиника Дефолт Локальная ККТ",
				clinicMode: "solo_doctor",
			}).onConflictDoNothing();
			await tx.insert(users).values({
				id: OWNER_DEFAULT_ID,
				organizationId: ORG_DEFAULT_ID,
				fullName: "Владелец Дефолт",
				role: "owner",
				isActive: true,
			}).onConflictDoNothing();
			await tx.insert(patients).values({
				id: PATIENT_DEFAULT_ID,
				organizationId: ORG_DEFAULT_ID,
				fullName: "Пациент Дефолт",
			}).onConflictDoNothing();
		});

		await withTenantWriteCtx(ORG_MICROS_ID, async (tx) => {
			await tx.insert(organizations).values({
				id: ORG_MICROS_ID,
				name: "Клиника Микросекунды",
				clinicMode: "small_clinic",
			}).onConflictDoNothing();
			await tx.insert(users).values({
				id: OWNER_MICROS_ID,
				organizationId: ORG_MICROS_ID,
				fullName: "Владелец Микросекунд",
				role: "owner",
				isActive: true,
			}).onConflictDoNothing();
			await tx.execute(sql`
				INSERT INTO patients (id, organization_id, full_name, status, created_at, updated_at)
				VALUES
					(${PAT_A_ID}::uuid, ${ORG_MICROS_ID}::uuid, 'Микросекунд Первый', 'active', ${TS_A_US}::timestamptz, ${TS_A_US}::timestamptz),
					(${PAT_B_ID}::uuid, ${ORG_MICROS_ID}::uuid, 'Микросекунд Второй', 'active', ${TS_B_US}::timestamptz, ${TS_B_US}::timestamptz)
				ON CONFLICT (id) DO UPDATE SET updated_at = EXCLUDED.updated_at, created_at = EXCLUDED.created_at
			`);
			await tx.execute(sql`
				INSERT INTO visits (id, organization_id, patient_id, status, is_training_sandbox, created_at, updated_at)
				VALUES
					(${VISIT_A_ID}::uuid, ${ORG_MICROS_ID}::uuid, ${PAT_A_ID}::uuid, 'signed', false, ${TS_A_US}::timestamptz, ${TS_A_US}::timestamptz),
					(${VISIT_B_ID}::uuid, ${ORG_MICROS_ID}::uuid, ${PAT_B_ID}::uuid, 'signed', false, ${TS_B_US}::timestamptz, ${TS_B_US}::timestamptz)
				ON CONFLICT (id) DO UPDATE SET updated_at = EXCLUDED.updated_at, created_at = EXCLUDED.created_at
			`);
			await tx.execute(sql`
				INSERT INTO patient_invoices (id, organization_id, patient_id, visit_id, status, total_price_kopecks, created_at, updated_at)
				VALUES
					(${INV_A_ID}::uuid, ${ORG_MICROS_ID}::uuid, ${PAT_A_ID}::uuid, ${VISIT_A_ID}::uuid, 'issued', 100000, ${TS_A_US}::timestamptz, ${TS_A_US}::timestamptz),
					(${INV_B_ID}::uuid, ${ORG_MICROS_ID}::uuid, ${PAT_B_ID}::uuid, ${VISIT_B_ID}::uuid, 'issued', 200000, ${TS_B_US}::timestamptz, ${TS_B_US}::timestamptz)
				ON CONFLICT (id) DO UPDATE SET updated_at = EXCLUDED.updated_at, created_at = EXCLUDED.created_at
			`);
			await tx.execute(sql`
				INSERT INTO payments (id, organization_id, patient_id, visit_id, invoice_id, amount_kopecks, method, status, paid_at, created_at, updated_at)
				VALUES
					(${PAY_A_ID}::uuid, ${ORG_MICROS_ID}::uuid, ${PAT_A_ID}::uuid, ${VISIT_A_ID}::uuid, ${INV_A_ID}::uuid, 100000, 'card', 'paid', ${TS_A_US}::timestamptz, ${TS_A_US}::timestamptz, ${TS_A_US}::timestamptz),
					(${PAY_B_ID}::uuid, ${ORG_MICROS_ID}::uuid, ${PAT_B_ID}::uuid, ${VISIT_B_ID}::uuid, ${INV_B_ID}::uuid, 200000, 'card', 'paid', ${TS_B_US}::timestamptz, ${TS_B_US}::timestamptz, ${TS_B_US}::timestamptz)
				ON CONFLICT (id) DO UPDATE SET updated_at = EXCLUDED.updated_at, created_at = EXCLUDED.created_at, paid_at = EXCLUDED.paid_at
			`);
			await tx.execute(sql`
				INSERT INTO visit_unit_economics (visit_id, organization_id, service_date, net_paid_kopecks, net_contribution_kopecks, recomputed_at)
				VALUES
					(${VISIT_A_ID}::uuid, ${ORG_MICROS_ID}::uuid, '2026-06-01'::date, 100000, 50000, ${TS_A_US}::timestamptz),
					(${VISIT_B_ID}::uuid, ${ORG_MICROS_ID}::uuid, '2026-06-01'::date, 200000, 100000, ${TS_B_US}::timestamptz)
				ON CONFLICT (visit_id) DO UPDATE SET recomputed_at = EXCLUDED.recomputed_at
			`);
			await tx.execute(sql`
				INSERT INTO migration_media_backfill_queue (job_id, organization_id, external_url_encrypted, target_patient_id, state, created_at, updated_at)
				VALUES
					(${JOB_A_ID}::uuid, ${ORG_MICROS_ID}::uuid, 'invalid-not-needed-for-keyset-a', ${PAT_A_ID}::uuid, 'pending', ${TS_A_US}::timestamptz, ${TS_A_US}::timestamptz),
					(${JOB_B_ID}::uuid, ${ORG_MICROS_ID}::uuid, 'invalid-not-needed-for-keyset-b', ${PAT_B_ID}::uuid, 'pending', ${TS_B_US}::timestamptz, ${TS_B_US}::timestamptz)
				ON CONFLICT (job_id) DO UPDATE SET updated_at = EXCLUDED.updated_at, created_at = EXCLUDED.created_at
			`);
		});

		app = await createIdempotentTenantTestApp();
		await registerSberbankRoutes(app);
		await app.register(portalRoutes, { prefix: "/api/portal" });
		await registerPatientRoutes(app);
		await registerInvoiceRoutes(app);
		await registerSberPosWebhookRoutes(app);
		await app.ready();
	});

	after(async () => {
		globalThis.fetch = prevFetch;
		await purgeFixtureOrganizations([ORG_ACQ_ID, ORG_DEFAULT_ID, ORG_MICROS_ID]);
		if (app) await app.close();
		if (mockBankServer) {
			mockBankServer.closeAllConnections?.();
			await new Promise<void>((resolve) => mockBankServer?.close(() => resolve()));
		}
		if (savedEnv.appUrl === undefined) delete process.env.APP_URL;
		else process.env.APP_URL = savedEnv.appUrl;
		if (savedEnv.sberToken === undefined) delete process.env.SBERBANK_TERMINAL_TOKEN;
		else process.env.SBERBANK_TERMINAL_TOKEN = savedEnv.sberToken;
		if (savedEnv.sberMerchantId === undefined) delete process.env.SBER_MERCHANT_ID;
		else process.env.SBER_MERCHANT_ID = savedEnv.sberMerchantId;
		if (savedEnv.sberBaseUrl === undefined) delete process.env.SBERBANK_API_BASE_URL;
		else process.env.SBERBANK_API_BASE_URL = savedEnv.sberBaseUrl;
		if (savedEnv.authSecret === undefined) delete process.env.DENTE_AUTH_TOKEN_SECRET;
		else process.env.DENTE_AUTH_TOKEN_SECRET = savedEnv.authSecret;
	});

	test("0. 520 rows sharing the exact same millisecond (varying only in microseconds) paginate losslessly without duplicates/skips", async () => {
		const bulkOrgId = fixtureUuid(NS, 70);
		const bulkOwnerId = fixtureUuid(NS, 71);
		const bulkToken = signStaffToken(bulkOrgId, bulkOwnerId);
		const totalRows = 520;
		const expectedIds: string[] = [];

		await purgeFixtureOrganizations([bulkOrgId]);
		try {
			await withTenantWriteCtx(bulkOrgId, async (tx) => {
				await tx.insert(organizations).values({
					id: bulkOrgId,
					name: "Клиника 520 Микросекунд",
					clinicMode: "small_clinic",
				}).onConflictDoNothing();
				await tx.insert(users).values({
					id: bulkOwnerId,
					organizationId: bulkOrgId,
					fullName: "Владелец 520",
					role: "owner",
					isActive: true,
				}).onConflictDoNothing();
				// All 520 rows fall inside 2026-07-01T10:00:00.721000Z..721519Z (identical JS ms!).
				const valuesSql: ReturnType<typeof sql>[] = [];
				for (let i = 0; i < totalRows; i += 1) {
					const id = fixtureUuid(NS, 1000 + i);
					expectedIds.push(id);
					const us = String(i).padStart(6, "0");
					const ts = `2026-07-01T10:00:00.${721000 + i >= 1_000_000 ? us : String(721000 + i).padStart(6, "0")}Z`;
					valuesSql.push(
						sql`(${id}::uuid, ${bulkOrgId}::uuid, ${`Пациент Батч ${i}`}, 'active', ${ts}::timestamptz, ${ts}::timestamptz)`,
					);
				}
				await tx.execute(sql`
					INSERT INTO patients (id, organization_id, full_name, status, created_at, updated_at)
					VALUES ${sql.join(valuesSql, sql`, `)}
					ON CONFLICT (id) DO UPDATE SET updated_at = EXCLUDED.updated_at, created_at = EXCLUDED.created_at
				`);
			});

			const collected: string[] = [];
			let cursorUpdatedAt: string | undefined;
			let cursorId: string | undefined;
			let pageCount = 0;
			while (pageCount < 10) {
				pageCount += 1;
				const qs = cursorUpdatedAt && cursorId
					? `envelope=1&sortBy=updatedAt&limit=200&cursorUpdatedAt=${encodeURIComponent(cursorUpdatedAt)}&cursorId=${encodeURIComponent(cursorId)}`
					: "envelope=1&sortBy=updatedAt&limit=200";
				const res = await app.inject({
					method: "GET",
					url: `/api/patients?${qs}`,
					headers: { "x-dente-staff-token": bulkToken },
				});
				assert.equal(res.statusCode, 200, res.body);
				const body = res.json() as {
					items: Array<{ id: string }>;
					hasMore: boolean;
					nextCursorUpdatedAt: string | null;
					nextCursorId: string | null;
				};
				for (const item of body.items) {
					collected.push(item.id);
				}
				if (!body.hasMore) break;
				assert.ok(body.nextCursorUpdatedAt && body.nextCursorId);
				cursorUpdatedAt = body.nextCursorUpdatedAt;
				cursorId = body.nextCursorId;
			}

			assert.equal(pageCount, 3, "520 rows at limit=200 must take exactly 3 pages");
			assert.equal(collected.length, totalRows, "Must fetch all 520 rows with zero skips/duplicates");
			assert.equal(new Set(collected).size, totalRows, "All 520 returned IDs must be unique");
			assert.deepEqual(collected, [...expectedIds].reverse(), "DESC updatedAt order must match exact microsecond order");
		} finally {
			await purgeFixtureOrganizations([bulkOrgId]);
		}
	});

	test("1. /api/sberbank/pay & /api/portal/payments/create-card-order use real taxSystem, fiscalizationOwner, currencyCode, and receiptLines", async () => {
		const staffToken = signStaffToken(ORG_ACQ_ID, OWNER_ACQ_ID);
		const defaultOrgStaffToken = signStaffToken(ORG_DEFAULT_ID, OWNER_DEFAULT_ID);
		const portalToken = signPortalToken(PATIENT_ACQ_ID, ORG_ACQ_ID);
		capturedRegisterRequests = [];

		// 1.0. Negative: org without Vault credentials fails closed with 501 even when process.env.SBERBANK_TERMINAL_TOKEN is set
		const noVaultRes = await app.inject({
			method: "POST",
			url: "/api/sberbank/pay",
			headers: {
				"x-dente-staff-token": defaultOrgStaffToken,
				"idempotency-key": crypto.randomUUID(),
			},
			payload: { patientId: PATIENT_DEFAULT_ID, amountKopecks: 150_000 },
		});
		assert.equal(noVaultRes.statusCode, 501, noVaultRes.body);
		assert.equal(noVaultRes.json().error, "PaymentGatewayNotConfigured");
		assert.equal(capturedRegisterRequests.length, 0);

		// 1a. Negative: acquirer_cloud_kkt without invoiceId -> 422 FiscalReceiptLinesRequired (0 bank calls)
		const noInvRes = await app.inject({
			method: "POST",
			url: "/api/sberbank/pay",
			headers: {
				"x-dente-staff-token": staffToken,
				"idempotency-key": crypto.randomUUID(),
			},
			payload: { patientId: PATIENT_ACQ_ID, amountKopecks: 150_000 },
		});
		assert.equal(noInvRes.statusCode, 422, noInvRes.body);
		assert.equal(noInvRes.json().error, "FiscalReceiptLinesRequired");
		assert.equal(capturedRegisterRequests.length, 0);

		// 1b. Negative: acquirer_cloud_kkt with empty invoice -> 422 FiscalReceiptLinesRequired on BOTH routes
		const emptyInvStaff = await app.inject({
			method: "POST",
			url: "/api/sberbank/pay",
			headers: {
				"x-dente-staff-token": staffToken,
				"idempotency-key": crypto.randomUUID(),
			},
			payload: {
				patientId: PATIENT_ACQ_ID,
				invoiceId: INV_EMPTY_ID,
				amountKopecks: 500_000,
			},
		});
		assert.equal(emptyInvStaff.statusCode, 422, emptyInvStaff.body);
		assert.equal(emptyInvStaff.json().error, "FiscalReceiptLinesRequired");

		const emptyInvPortal = await app.inject({
			method: "POST",
			url: "/api/portal/payments/create-card-order",
			headers: {
				authorization: `Bearer ${portalToken}`,
				origin: "https://clinic.example.ru",
				"idempotency-key": generateUuidV7(),
			},
			payload: { invoiceId: INV_EMPTY_ID },
		});
		assert.equal(emptyInvPortal.statusCode, 422, emptyInvPortal.body);
		assert.equal(emptyInvPortal.json().error, "FiscalReceiptLinesRequired");
		assert.equal(capturedRegisterRequests.length, 0);

		// 1c. Positive partial payment (500_000 of 1_000_000) via /api/sberbank/pay
		const okStaff = await app.inject({
			method: "POST",
			url: "/api/sberbank/pay",
			headers: {
				"x-dente-staff-token": staffToken,
				"idempotency-key": crypto.randomUUID(),
			},
			payload: {
				patientId: PATIENT_ACQ_ID,
				invoiceId: INV_WITH_ITEMS_ID,
				amountKopecks: 500_000,
			},
		});
		assert.equal(okStaff.statusCode, 200, okStaff.body);
		assert.equal(capturedRegisterRequests.length, 1);
		const req1 = capturedRegisterRequests[0];
		assert.ok(req1);
		assert.equal(req1.currency, "KZT");
		assert.equal(req1.taxSystem, "0"); // OSN = 0 (NOT USN 1)
		assert.equal(req1.ffdVersion, "1.2");
		assert.ok(req1.orderBundle);
		const bundle1 = JSON.parse(req1.orderBundle) as {
			taxSystem: number;
			cartItems: { items: Array<{ itemAmount: number; tax: { taxType: number } }> };
		};
		assert.equal(bundle1.taxSystem, 0);
		assert.equal(bundle1.cartItems.items.length, 2);
		assert.equal(
			bundle1.cartItems.items.reduce((acc, it) => acc + it.itemAmount, 0),
			500_000,
		);
		assert.equal(bundle1.cartItems.items[0]?.tax.taxType, 14); // 22% VAT (2026)

		// 1d. Positive via /api/portal/payments/create-card-order
		const okPortal = await app.inject({
			method: "POST",
			url: "/api/portal/payments/create-card-order",
			headers: {
				authorization: `Bearer ${portalToken}`,
				origin: "https://clinic.example.ru",
				"idempotency-key": generateUuidV7(),
			},
			payload: { invoiceId: INV_WITH_ITEMS_ID, amountRub: 10000 },
		});
		assert.equal(okPortal.statusCode, 200, okPortal.body);
		assert.equal(capturedRegisterRequests.length, 2);
		const req2 = capturedRegisterRequests[1];
		assert.ok(req2);
		assert.equal(req2.currency, "KZT");
		assert.equal(req2.taxSystem, "0");
		assert.ok(req2.orderBundle);

		// 1e. /api/portal/payments/confirm-sbp resolves real OSN + vat_22 (no hardcoded vat_none)
		const sbpRes = await app.inject({
			method: "POST",
			url: "/api/portal/payments/confirm-sbp",
			headers: {
				authorization: `Bearer ${portalToken}`,
				"idempotency-key": generateUuidV7(),
			},
			payload: {
				invoiceId: INV_SBP_ID,
				amountRub: 2000,
				sbpTransactionId: "SBP-OSN-001",
			},
		});
		assert.equal(sbpRes.statusCode, 200, sbpRes.body);
		const [receiptRow] = await withTenantReadCtx(ORG_ACQ_ID, (tx) =>
			tx
				.select()
				.from(fiscalReceiptQueue)
				.where(
					and(
						eq(fiscalReceiptQueue.organizationId, ORG_ACQ_ID),
						eq(fiscalReceiptQueue.receiptType, "income"),
					),
				)
				.limit(1),
		);
		assert.ok(receiptRow);
		const payloadJson = receiptRow.payloadJson as {
			tag1055_taxationSystem?: number;
			items?: Array<{ tag1199_vatRate?: number }>;
		};
		assert.equal(payloadJson.tag1055_taxationSystem, 1); // FFD 1.2 Tag 1055: OSN = 1
		assert.equal(payloadJson.items?.[0]?.tag1199_vatRate, 11); // FFD 1.2 Tag 1199: VAT 22% (2026) = 11

		// 1f. eshn / patent tax mapping + unsupported currency 422 check
		const eshnCtx = await withTenantWriteCtx(ORG_ACQ_ID, async (tx) => {
			await upsertClinicTaxProfileInTx(tx, ORG_ACQ_ID, {
				taxSystem: "eshn",
				usnVatRegime: "exempt",
				medicalVatExempt: true,
				retailDefaultVatRate: "vat_none",
				effectiveFrom: "2020-01-02",
			});
			return resolveAcquiringOrderFiscalContextInTx(tx, {
				organizationId: ORG_ACQ_ID,
				invoiceId: INV_WITH_ITEMS_ID,
				patientId: PATIENT_ACQ_ID,
				amountKopecks: 1_000_000n,
			});
		});
		assert.equal(eshnCtx.ok, true);
		if (eshnCtx.ok) {
			assert.equal(eshnCtx.taxSystem, "eshn");
			assert.equal(eshnCtx.taxationSystem, "esxn");
		}

		const patentCtx = await withTenantWriteCtx(ORG_ACQ_ID, async (tx) => {
			await upsertClinicTaxProfileInTx(tx, ORG_ACQ_ID, {
				taxSystem: "patent",
				usnVatRegime: "exempt",
				medicalVatExempt: true,
				retailDefaultVatRate: "vat_none",
				effectiveFrom: "2020-01-03",
			});
			await tx
				.update(organizations)
				.set({ currencyCode: "JPY", minorUnitDigits: 0, displayFractionDigits: 0 })
				.where(eq(organizations.id, ORG_ACQ_ID));
			const unsupported = await resolveAcquiringOrderFiscalContextInTx(tx, {
				organizationId: ORG_ACQ_ID,
				invoiceId: INV_WITH_ITEMS_ID,
				patientId: PATIENT_ACQ_ID,
				amountKopecks: 1_000_000n,
			});
			// Restore KZT currency and verify patent mapping
			await tx
				.update(organizations)
				.set({ currencyCode: "KZT", minorUnitDigits: 2, displayFractionDigits: 2 })
				.where(eq(organizations.id, ORG_ACQ_ID));
			const okPatent = await resolveAcquiringOrderFiscalContextInTx(tx, {
				organizationId: ORG_ACQ_ID,
				invoiceId: INV_WITH_ITEMS_ID,
				patientId: PATIENT_ACQ_ID,
				amountKopecks: 1_000_000n,
			});
			return { unsupported, okPatent };
		});
		assert.equal(patentCtx.unsupported.ok, false);
		if (!patentCtx.unsupported.ok) {
			assert.equal(patentCtx.unsupported.error, "UnsupportedAcquiringCurrency");
		}
		assert.equal(patentCtx.okPatent.ok, true);
		if (patentCtx.okPatent.ok) {
			assert.equal(patentCtx.okPatent.taxSystem, "patent");
			assert.equal(patentCtx.okPatent.taxationSystem, "psn");
		}

		// 1g. Default org (no clinic_settings_v2 row) falls back to local_kkt + RUB + usn_income
		const defaultCtx = await withTenantReadCtx(ORG_DEFAULT_ID, async (tx) => {
			const profile = await resolveClinicTaxProfile(tx, ORG_DEFAULT_ID, null);
			const ctx = await resolveAcquiringOrderFiscalContextInTx(tx, {
				organizationId: ORG_DEFAULT_ID,
				patientId: PATIENT_DEFAULT_ID,
				amountKopecks: 100_000n,
			});
			return { profile, ctx };
		});
		assert.equal(defaultCtx.ctx.ok, true);
		if (defaultCtx.ctx.ok) {
			assert.equal(defaultCtx.ctx.fiscalizationOwner, "local_kkt");
			assert.equal(defaultCtx.ctx.currencyCode, "RUB");
			assert.equal(defaultCtx.ctx.taxSystem, defaultCtx.profile.taxSystem);
			assert.equal(defaultCtx.ctx.receiptLines.length, 0);
		}
	});

	test("2. ROT-KEYSET-MICROS: 500µs delta pages cleanly without duplicates or skips across patients, invoices, BI facts & cold media", async () => {
		const staffToken = signStaffToken(ORG_MICROS_ID, OWNER_MICROS_ID);
		const staffHeaders = { "x-dente-staff-token": staffToken };

		// 2a. GET /api/patients (DESC updatedAt cursor)
		const p1 = await app.inject({
			method: "GET",
			url: "/api/patients?envelope=1&sortBy=updatedAt&limit=1",
			headers: staffHeaders,
		});
		assert.equal(p1.statusCode, 200, p1.body);
		const p1Json = p1.json() as {
			items: Array<{ id: string }>;
			hasMore: boolean;
			nextCursorUpdatedAt: string;
			nextCursorId: string;
			nextCursor: string;
		};
		assert.deepEqual(
			p1Json.items.map((x) => x.id),
			[PAT_B_ID],
		);
		assert.equal(p1Json.hasMore, true);
		assert.match(p1Json.nextCursorUpdatedAt, /\.721600Z$/);
		assert.match(p1Json.nextCursor, /\.721600Z::/);

		const p2 = await app.inject({
			method: "GET",
			url: `/api/patients?envelope=1&sortBy=updatedAt&limit=1&cursorUpdatedAt=${encodeURIComponent(p1Json.nextCursorUpdatedAt)}&cursorId=${encodeURIComponent(p1Json.nextCursorId)}`,
			headers: staffHeaders,
		});
		assert.equal(p2.statusCode, 200, p2.body);
		const p2Json = p2.json() as { items: Array<{ id: string }>; hasMore: boolean };
		assert.deepEqual(
			p2Json.items.map((x) => x.id),
			[PAT_A_ID],
		);
		assert.equal(p2Json.hasMore, false);

		// 2a-bis. GET /api/patients (DESC createdAt token cursor)
		const p2Created = await app.inject({
			method: "GET",
			url: `/api/patients?envelope=1&limit=1&cursor=${encodeURIComponent(p1Json.nextCursor)}`,
			headers: staffHeaders,
		});
		assert.equal(p2Created.statusCode, 200, p2Created.body);
		const p2CreatedJson = p2Created.json() as { items: Array<{ id: string }>; hasMore: boolean };
		assert.deepEqual(
			p2CreatedJson.items.map((x) => x.id),
			[PAT_A_ID],
		);
		assert.equal(p2CreatedJson.hasMore, false);

		// 2b. GET /api/invoices (DESC updatedAt cursor)
		const i1 = await app.inject({
			method: "GET",
			url: "/api/invoices?sortBy=updatedAt&limit=1",
			headers: staffHeaders,
		});
		assert.equal(i1.statusCode, 200, i1.body);
		const i1Json = i1.json() as {
			invoices: Array<{ id: string }>;
			hasMore: boolean;
			nextCursorUpdatedAt: string;
			nextCursorId: string;
		};
		assert.deepEqual(
			i1Json.invoices.map((x) => x.id),
			[INV_B_ID],
		);
		assert.equal(i1Json.hasMore, true);
		assert.match(i1Json.nextCursorUpdatedAt, /\.721600Z$/);

		const i2 = await app.inject({
			method: "GET",
			url: `/api/invoices?sortBy=updatedAt&limit=1&cursorUpdatedAt=${encodeURIComponent(i1Json.nextCursorUpdatedAt)}&cursorId=${encodeURIComponent(i1Json.nextCursorId)}`,
			headers: staffHeaders,
		});
		assert.equal(i2.statusCode, 200, i2.body);
		const i2Json = i2.json() as { invoices: Array<{ id: string }>; hasMore: boolean };
		assert.deepEqual(
			i2Json.invoices.map((x) => x.id),
			[INV_A_ID],
		);
		assert.equal(i2Json.hasMore, false);

		// 2c. biFactsService (ASC updatedAt / recomputedAt across all 3 queries + Zod biFactsQuerySchema)
		await withTenantReadCtx(ORG_MICROS_ID, async (tx) => {
			const v1 = await queryBiVisitFactsInTx(tx, ORG_MICROS_ID, { limit: 1 }, false);
			assert.deepEqual(v1.items.map((x) => x.visitId), [VISIT_A_ID]);
			assert.ok(v1.nextCursor);
			assert.match(v1.nextCursor.cursorUpdatedAt, /\.721100Z$/);
			const parsedV = biFactsQuerySchema.safeParse({
				limit: 1,
				cursorUpdatedAt: v1.nextCursor.cursorUpdatedAt,
				cursorId: v1.nextCursor.cursorId,
			});
			assert.equal(parsedV.success, true, "biFactsQuerySchema must accept 6-digit microsecond ISO cursor");
			const v2 = await queryBiVisitFactsInTx(tx, ORG_MICROS_ID, parsedV.data, false);
			assert.deepEqual(v2.items.map((x) => x.visitId), [VISIT_B_ID]);
			assert.equal(v2.hasMore, false);

			const pay1 = await queryBiPaymentFactsInTx(tx, ORG_MICROS_ID, { limit: 1 });
			assert.deepEqual(pay1.items.map((x) => x.paymentId), [PAY_A_ID]);
			assert.ok(pay1.nextCursor);
			assert.match(pay1.nextCursor.cursorUpdatedAt, /\.721100Z$/);
			const pay2 = await queryBiPaymentFactsInTx(tx, ORG_MICROS_ID, {
				limit: 1,
				cursorUpdatedAt: pay1.nextCursor.cursorUpdatedAt,
				cursorId: pay1.nextCursor.cursorId,
			});
			assert.deepEqual(pay2.items.map((x) => x.paymentId), [PAY_B_ID]);
			assert.equal(pay2.hasMore, false);

			const ue1 = await queryBiUnitEconomicsFactsInTx(tx, ORG_MICROS_ID, { limit: 1 });
			assert.deepEqual(ue1.items.map((x) => x.visitId), [VISIT_A_ID]);
			assert.ok(ue1.nextCursor);
			assert.match(ue1.nextCursor.cursorUpdatedAt, /\.721100Z$/);
			const ue2 = await queryBiUnitEconomicsFactsInTx(tx, ORG_MICROS_ID, {
				limit: 1,
				cursorUpdatedAt: ue1.nextCursor.cursorUpdatedAt,
				cursorId: ue1.nextCursor.cursorId,
			});
			assert.deepEqual(ue2.items.map((x) => x.visitId), [VISIT_B_ID]);
			assert.equal(ue2.hasMore, false);

			// 2d. mediaVaultService listColdBackfillQueueJobsInTx (DESC createdAt)
			const j1 = await listColdBackfillQueueJobsInTx(ORG_MICROS_ID, tx, { limit: 1 });
			assert.deepEqual(j1.items.map((x) => x.jobId), [JOB_B_ID]);
			assert.ok(j1.nextCursor);
			assert.match(j1.nextCursor, /\.721600Z\|/);
			const j2 = await listColdBackfillQueueJobsInTx(ORG_MICROS_ID, tx, {
				limit: 1,
				cursor: j1.nextCursor,
			});
			assert.deepEqual(j2.items.map((x) => x.jobId), [JOB_A_ID]);
			assert.equal(j2.nextCursor, null);
		});
	});

	test("3. POS webhook schemas and handlers emit zero phantom terminal/merchant defaults", async () => {
		const initParsed = initiateSberPosPaymentSchema.safeParse({
			patientId: PATIENT_DEFAULT_ID,
			amountKopecks: 1000,
		});
		assert.equal(initParsed.success, true);
		assert.equal(initParsed.data.terminalId, undefined);

		const txParsed = executeSberPosTransactionSchema.safeParse({
			amountKopecks: 1000,
		});
		assert.equal(txParsed.success, true);
		assert.equal(txParsed.data.terminalId, undefined);

		const staffToken = signStaffToken(ORG_DEFAULT_ID, OWNER_DEFAULT_ID);
		const orderId = `pos-no-phantom-${crypto.randomUUID().slice(0, 8)}`;

		const initRes = await app.inject({
			method: "POST",
			url: "/api/payments/sberbank/pos/initiate",
			headers: {
				"x-dente-staff-token": staffToken,
				"idempotency-key": generateUuidV7(),
			},
			payload: {
				patientId: PATIENT_DEFAULT_ID,
				amountKopecks: 50_000,
			},
		});
		assert.equal(initRes.statusCode, 201, initRes.body);
		const initBody = initRes.json() as Record<string, unknown>;
		assert.equal(initBody.terminalId, undefined);

		const txRes = await app.inject({
			method: "POST",
			url: "/api/payments/sberbank/pos/transaction",
			headers: {
				"x-dente-staff-token": staffToken,
				"idempotency-key": crypto.randomUUID(),
			},
			payload: {
				orderId,
				patientId: PATIENT_DEFAULT_ID,
				amountKopecks: 50_000,
				operation: "sale",
				originalRrn: "112233445566",
				originalAuthCode: "ZX9876",
			},
		});
		assert.equal(txRes.statusCode, 200, txRes.body);
		const txBody = txRes.json() as {
			terminalId: string;
			merchantId: string;
			customerSlip: string;
			merchantSlip: string;
		};
		assert.equal(txBody.terminalId, "");
		assert.equal(txBody.merchantId, "");
		assert.equal(txBody.customerSlip.includes("SBER" + "_MERCHANT"), false);
		assert.equal(txBody.merchantSlip.includes("POS-" + "TERM-01"), false);
	});

	test("4. getClinicSettingsFromDb returns native ClinicSettings preserving minorUnitDigits=3", async () => {
		const settings = await getClinicSettingsFromDb(ORG_DEFAULT_ID);
		assert.equal(settings.profile.minorUnitDigits, 2);
		assert.equal(settings.profile.displayFractionDigits, 2);
		await withTenantWriteCtx(ORG_DEFAULT_ID, async (tx) => {
			await tx
				.update(organizations)
				.set({ currencyCode: "KWD", minorUnitDigits: 3, displayFractionDigits: 3 })
				.where(eq(organizations.id, ORG_DEFAULT_ID));
		});
		const kwdSettings = await getClinicSettingsFromDb(ORG_DEFAULT_ID);
		assert.equal(kwdSettings.profile.minorUnitDigits, 3);
		assert.equal(kwdSettings.profile.displayFractionDigits, 3);
		// Restore RUB
		await withTenantWriteCtx(ORG_DEFAULT_ID, async (tx) => {
			await tx
				.update(organizations)
				.set({ currencyCode: "RUB", minorUnitDigits: 2, displayFractionDigits: 2 })
				.where(eq(organizations.id, ORG_DEFAULT_ID));
		});
	});
});
