/**
 * batch495CloudKktTenantIsolation6G.test.ts — Real PG18 + Loopback HTTP/HTTPS 6G verification
 * for Audit32-RO #2, #6, #11, #13a:
 * 1. All 7 cloud KKT providers refuse `process.env.*` fallback without explicit `allowEnvFallback: true`.
 * 2. `clinicSettingsV2` scopes (`branch`, `workstation`, `user`) are isolated strictly by scopeId
 *    and `clinics` resolution is deterministic (`orderBy(asc(clinics.id))` / explicit `clinicId`).
 * 3. Concurrent `dispatchCloudKktReceiptWithTxSplit` with the same `externalRequestId` never fails
 *    with `23505` (real PG18 `uq_fiscal_receipt_queue_org_ext_req`) and pending dedup returns
 *    `success: false` with `CLOUD_KKT_DEDUP_PENDING` (not a false fresh success).
 * 4. `OrangeDataAdapter` `getReceiptStatus` & `healthProbe` isolate circuit breaker keys per tenant
 *    so failures of tenant A never trip tenant B.
 * 5. `cloudFiscalProviders` handles `tag1054 = 1..4`, `tag1214 = 1..7`, `creditKopecks` (`tag1216`),
 *    BigInt-exact money conversion, explicit ATOL `groupCode`, zero silent `{ type: 1 }` payment
 *    fabrication, and fail-closed `kkm_server` when FN/FD/FPD are missing.
 *
 * Official protocol references (WebTruth):
 * - ATOL Online v5: https://atol.online/ (sell/sell_refund/buy/buy_refund, payment_method enum, payments[].type 0..3)
 * - kkmserver.ru: https://kkmserver.ru/ (RegisterCheck TypeCheck 0/1/10/11, Credit, FNNumber/FiscalDocumentNumber/FiscalSign)
 * - OrangeData API v2: https://github.com/orangedata-official
 */

import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import https from "node:https";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import { after, before, describe, it } from "node:test";
import { generateUuidV7 } from "@dental/shared";
import { eq } from "drizzle-orm";
import { withTenantReadCtx, withTenantWriteCtx } from "../../db/rls.js";
import * as schema from "../../db/schema.js";
import { fiscalReceiptQueue } from "../../db/schema/billingModules/billingPaymentsAndFiscalSchema.js";
import { clinicSettingsV2 } from "../../db/schema/settingsV2.js";
import { outboundCircuitBreakerRegistry } from "../../lib/outboundCircuitBreaker.js";
import { dispatchCloudOrMiddlewareReceipt } from "../../services/kkt/cloudFiscalProviders.js";
import { FiscalReceiptFactory } from "../../services/kkt/FiscalReceiptFactory.js";
import {
	CloudKktConfigError,
	type CloudKktProviderCode,
	type CloudKktTxRunner,
	dispatchCloudKktReceiptWithTxSplit,
	loadClinicCloudKktContextInTx,
	OrangeDataAdapter,
} from "../../services/kkt/providers/index.js";
import { fixtureUuid, purgeFixtureOrganizations } from "../support/fixtureOrganizations.js";

const ORG_A = fixtureUuid("batch495CloudKktIso", 1);
const ORG_B = fixtureUuid("batch495CloudKktIso", 2);
const CLINIC_A1 = fixtureUuid("batch495CloudKktIso", 11);
const CLINIC_A2 = fixtureUuid("batch495CloudKktIso", 12);
const CLINIC_B1 = fixtureUuid("batch495CloudKktIso", 13);
const WS_A1 = fixtureUuid("batch495CloudKktIso", 21);
const WS_A2 = fixtureUuid("batch495CloudKktIso", 22);
const USER_A1 = fixtureUuid("batch495CloudKktIso", 31);
const USER_A2 = fixtureUuid("batch495CloudKktIso", 32);

function createMtlsCerts(): {
	readonly caCertPem: string;
	readonly serverCertPem: string;
	readonly serverKeyPem: string;
	readonly clientCertPem: string;
	readonly clientKeyPem: string;
	readonly sigPrivateKeyPem: string;
} {
	const opensslCandidates = [
		"openssl",
		"C:\\Program Files\\Git\\usr\\bin\\openssl.exe",
		"C:\\Program Files\\OpenSSL-Win64\\bin\\openssl.exe",
	];
	const opensslBin = opensslCandidates.find((candidate) => {
		try {
			execFileSync(candidate, ["version"], { stdio: "ignore" });
			return true;
		} catch {
			return false;
		}
	});
	assert.ok(opensslBin, "OpenSSL binary is required for mTLS loopback fixture");

	const dir = fs.mkdtempSync(path.join(os.tmpdir(), "dente-b495-mtls-"));
	try {
		const caKey = path.join(dir, "ca.key");
		const caCert = path.join(dir, "ca.crt");
		const srvKey = path.join(dir, "srv.key");
		const srvCsr = path.join(dir, "srv.csr");
		const srvCert = path.join(dir, "srv.crt");
		const srvExt = path.join(dir, "srv.ext");
		const cliKey = path.join(dir, "cli.key");
		const cliCsr = path.join(dir, "cli.csr");
		const cliCert = path.join(dir, "cli.crt");

		execFileSync(opensslBin, ["req", "-x509", "-newkey", "rsa:2048", "-nodes", "-keyout", caKey, "-out", caCert, "-days", "2", "-subj", "/CN=B495-CA"], { stdio: "ignore" });
		execFileSync(opensslBin, ["req", "-newkey", "rsa:2048", "-nodes", "-keyout", srvKey, "-out", srvCsr, "-subj", "/CN=127.0.0.1"], { stdio: "ignore" });
		fs.writeFileSync(srvExt, "subjectAltName=IP:127.0.0.1\n", "utf8");
		execFileSync(opensslBin, ["x509", "-req", "-in", srvCsr, "-CA", caCert, "-CAkey", caKey, "-CAcreateserial", "-out", srvCert, "-days", "2", "-extfile", srvExt], { stdio: "ignore" });
		execFileSync(opensslBin, ["req", "-newkey", "rsa:2048", "-nodes", "-keyout", cliKey, "-out", cliCsr, "-subj", "/CN=B495-Client"], { stdio: "ignore" });
		execFileSync(opensslBin, ["x509", "-req", "-in", cliCsr, "-CA", caCert, "-CAkey", caKey, "-CAcreateserial", "-out", cliCert, "-days", "2"], { stdio: "ignore" });

		const sigKeys = crypto.generateKeyPairSync("rsa", {
			modulusLength: 2048,
			publicKeyEncoding: { type: "spki", format: "pem" },
			privateKeyEncoding: { type: "pkcs8", format: "pem" },
		});

		return {
			caCertPem: fs.readFileSync(caCert, "utf8"),
			serverCertPem: fs.readFileSync(srvCert, "utf8"),
			serverKeyPem: fs.readFileSync(srvKey, "utf8"),
			clientCertPem: fs.readFileSync(cliCert, "utf8"),
			clientKeyPem: fs.readFileSync(cliKey, "utf8"),
			sigPrivateKeyPem: sigKeys.privateKey,
		};
	} finally {
		fs.rmSync(dir, { recursive: true, force: true });
	}
}

function buildSampleReceipt(overrides: {
	readonly operationType: "income" | "income_return" | "expense" | "expense_return";
	readonly method:
		| "full_prepayment"
		| "prepayment"
		| "advance"
		| "full_payment"
		| "partial_payment_and_credit"
		| "credit_handover"
		| "credit_payment";
	readonly cashKopecks?: number;
	readonly electronicCardKopecks?: number;
	readonly sbpKopecks?: number;
	readonly prepaidKopecks?: number;
	readonly creditKopecks?: number;
	readonly totalKopecks?: number;
}) {
	const total = overrides.totalKopecks ?? 100_000;
	return FiscalReceiptFactory.buildFfd12Receipt({
		patientId: USER_A1,
		payerType: "individual",
		customerContact: "patient@b495.test",
		operationType: overrides.operationType,
		taxationSystem: "usn_income",
		cashierFullName: "Кассир Тест",
		cashKopecks: overrides.cashKopecks ?? 0,
		electronicCardKopecks: overrides.electronicCardKopecks ?? 0,
		sbpKopecks: overrides.sbpKopecks ?? 0,
		prepaidKopecks: overrides.prepaidKopecks ?? 0,
		creditKopecks: overrides.creditKopecks ?? 0,
		totalKopecks: total,
		taxDeductionSummaryCode: "code_1_standard",
		isCorrection: false,
		addendumConfirmed: false,
		items: [
			{
				name: "Стоматологическая услуга",
				priceKopecks: total,
				quantity: 1,
				amountKopecks: total,
				method: overrides.method,
				subject: "service",
				vatRate: "vat_none",
				measure: "piece",
				taxDeductionCode: "code_1_standard",
				medicalServiceCode804n: "B01.065.001",
				isUpsell: false,
				requiresAddendum: false,
				addendumConfirmed: false,
			},
		],
	});
}

describe("Batch495 6G: Cloud KKT Tenant Isolation, Race Safety & Provider Protocol Parity", () => {
	const envKeys = [
		"CLOUDKASSIR_PUBLIC_ID",
		"CLOUDKASSIR_API_SECRET",
		"KOMTET_SHOP_ID",
		"KOMTET_SECRET_KEY",
		"KOMTET_QUEUE_ID",
		"MODULKASSA_USERNAME",
		"MODULKASSA_PASSWORD",
		"OFD_RU_FERMA_LOGIN",
		"OFD_RU_FERMA_PASSWORD",
		"ORANGE_DATA_CLIENT_CERT_PEM",
		"ORANGE_DATA_CLIENT_KEY_PEM",
		"ORANGE_DATA_SIGNATURE_PRIVATE_KEY_PEM",
		"EVOTOR_CLOUD_TOKEN",
		"EVOTOR_STORE_UUID",
		"LIFEPAY_API_KEY",
		"LIFEPAY_LOGIN",
	] as const;
	const savedEnv: Record<string, string | undefined> = {};

	before(async () => {
		for (const k of envKeys) {
			savedEnv[k] = process.env[k];
		}
		await purgeFixtureOrganizations([ORG_A, ORG_B]);
		await withTenantWriteCtx(ORG_A, async (tx) => {
			await tx.insert(schema.organizations).values({
				id: ORG_A,
				name: "Клиника Б495 Альфа",
				inn: "7701000001",
				email: "alpha@b495.test",
			});
			await tx.insert(schema.clinics).values([
				{
					id: CLINIC_A1,
					organizationId: ORG_A,
					name: "Филиал А1",
					legalInn: "7701000011",
					address: "г. Москва, ул. Тестовая, д. 1",
					timezone: "Europe/Moscow",
				},
				{
					id: CLINIC_A2,
					organizationId: ORG_A,
					name: "Филиал А2",
					legalInn: "7701000022",
					address: "г. Владивосток, ул. Морская, д. 2",
					timezone: "Asia/Vladivostok",
				},
			]);
			await tx.insert(clinicSettingsV2).values([
				{
					organizationId: ORG_A,
					scopeType: "org",
					scopeId: ORG_A,
					settingKey: "hardware.kkt.cloud.cloud_kassir.public_id",
					valueJson: "pk_org_a",
				},
				{
					organizationId: ORG_A,
					scopeType: "branch",
					scopeId: CLINIC_A2,
					settingKey: "hardware.kkt.cloud.cloud_kassir.public_id",
					valueJson: "pk_branch_a2_only",
				},
				{
					organizationId: ORG_A,
					scopeType: "workstation",
					scopeId: WS_A2,
					settingKey: "hardware.kkt.cloud.cloud_kassir.public_id",
					valueJson: "pk_ws_a2_only",
				},
				{
					organizationId: ORG_A,
					scopeType: "user",
					scopeId: USER_A2,
					settingKey: "hardware.kkt.cloud.cloud_kassir.public_id",
					valueJson: "pk_user_a2_only",
				},
			]);
		});

		await withTenantWriteCtx(ORG_B, async (tx) => {
			await tx.insert(schema.organizations).values({
				id: ORG_B,
				name: "Клиника Б495 Бета",
				inn: "7702000002",
				email: "beta@b495.test",
			});
			await tx.insert(schema.clinics).values({
				id: CLINIC_B1,
				organizationId: ORG_B,
				name: "Филиал Б1",
				legalInn: "7702000021",
				timezone: "Europe/Moscow",
			});
		});
	});

	after(async () => {
		for (const k of envKeys) {
			const prev = savedEnv[k];
			if (prev === undefined) delete process.env[k];
			else process.env[k] = prev;
		}
		outboundCircuitBreakerRegistry.reset();
		await purgeFixtureOrganizations([ORG_A, ORG_B]);
	});

	it("1. All 7 cloud KKT providers refuse process.env.* fallback by default (zero cross-tenant leak)", async () => {
		process.env.CLOUDKASSIR_PUBLIC_ID = "env-ck-pub";
		process.env.CLOUDKASSIR_API_SECRET = "env-ck-sec";
		process.env.KOMTET_SHOP_ID = "env-komtet-shop";
		process.env.KOMTET_SECRET_KEY = "env-komtet-sec";
		process.env.KOMTET_QUEUE_ID = "env-komtet-q";
		process.env.MODULKASSA_USERNAME = "env-modul-user";
		process.env.MODULKASSA_PASSWORD = "env-modul-pass";
		process.env.OFD_RU_FERMA_LOGIN = "env-ferma-login";
		process.env.OFD_RU_FERMA_PASSWORD = "env-ferma-pass";
		process.env.ORANGE_DATA_CLIENT_CERT_PEM = "ENV-CERT";
		process.env.ORANGE_DATA_CLIENT_KEY_PEM = "ENV-KEY";
		process.env.ORANGE_DATA_SIGNATURE_PRIVATE_KEY_PEM = "ENV-SIG";
		process.env.EVOTOR_CLOUD_TOKEN = "env-evotor-tok";
		process.env.EVOTOR_STORE_UUID = "00000000-0000-4000-8000-000000000099";
		process.env.LIFEPAY_API_KEY = "env-lp-key";
		process.env.LIFEPAY_LOGIN = "env-lp-login";

		const providers: readonly CloudKktProviderCode[] = [
			"cloud_kassir",
			"komtet_kassa",
			"modul_kassa",
			"ofd_ru_ferma",
			"orange_data",
			"evotor_cloud",
			"life_pay",
		];

		for (const provider of providers) {
			await assert.rejects(
				() =>
					withTenantReadCtx(ORG_B, (tx) =>
						loadClinicCloudKktContextInTx(tx, ORG_B, provider),
					),
				(err: unknown) => err instanceof CloudKktConfigError,
				`${provider} must reject global process.env fallback without explicit allowEnvFallback`,
			);
		}

		// With explicit single-tenant DI opt-in, env fallback still works for legacy dev/tests
		const optedIn = await withTenantReadCtx(ORG_B, (tx) =>
			loadClinicCloudKktContextInTx(tx, ORG_B, "cloud_kassir", {
				allowEnvFallback: true,
			}),
		);
		assert.equal(optedIn.providerCode, "cloud_kassir");
		if (optedIn.providerConfig.providerCode === "cloud_kassir") {
			assert.equal(optedIn.providerConfig.publicId, "env-ck-pub");
			assert.equal(optedIn.providerConfig.apiSecret, "env-ck-sec");
		}
	});

	it("2. Branch/workstation/user settingsV2 rows are strictly isolated by scopeId and clinics lookup is deterministic", async () => {
		process.env.CLOUDKASSIR_API_SECRET = "env-ck-sec-scope-test";

		// No clinicId -> deterministically selects CLINIC_A1 (lowest UUID), ignores CLINIC_A2 / WS_A2 / USER_A2 overrides
		const defaultCtx = await withTenantReadCtx(ORG_A, (tx) =>
			loadClinicCloudKktContextInTx(tx, ORG_A, "cloud_kassir", {
				clinicId: CLINIC_A1,
				workstationId: WS_A1,
				userId: USER_A1,
				allowEnvFallback: true,
			}),
		);
		assert.equal(defaultCtx.companyInn, "7701000011");
		assert.equal(defaultCtx.clinicTimeZone, "Europe/Moscow");
		if (defaultCtx.providerConfig.providerCode === "cloud_kassir") {
			assert.equal(defaultCtx.providerConfig.publicId, "pk_org_a");
		}

		// Explicit CLINIC_A2 picks branch override only (not WS_A2 or USER_A2)
		const branchCtx = await withTenantReadCtx(ORG_A, (tx) =>
			loadClinicCloudKktContextInTx(tx, ORG_A, "cloud_kassir", {
				clinicId: CLINIC_A2,
				workstationId: WS_A1,
				userId: USER_A1,
				allowEnvFallback: true,
			}),
		);
		assert.equal(branchCtx.companyInn, "7701000022");
		assert.equal(branchCtx.clinicTimeZone, "Asia/Vladivostok");
		if (branchCtx.providerConfig.providerCode === "cloud_kassir") {
			assert.equal(branchCtx.providerConfig.publicId, "pk_branch_a2_only");
		}

		// Explicit WS_A2 overrides branch
		const wsCtx = await withTenantReadCtx(ORG_A, (tx) =>
			loadClinicCloudKktContextInTx(tx, ORG_A, "cloud_kassir", {
				clinicId: CLINIC_A2,
				workstationId: WS_A2,
				userId: USER_A1,
				allowEnvFallback: true,
			}),
		);
		if (wsCtx.providerConfig.providerCode === "cloud_kassir") {
			assert.equal(wsCtx.providerConfig.publicId, "pk_ws_a2_only");
		}

		// Explicit USER_A2 overrides workstation
		const userCtx = await withTenantReadCtx(ORG_A, (tx) =>
			loadClinicCloudKktContextInTx(tx, ORG_A, "cloud_kassir", {
				clinicId: CLINIC_A2,
				workstationId: WS_A2,
				userId: USER_A2,
				allowEnvFallback: true,
			}),
		);
		if (userCtx.providerConfig.providerCode === "cloud_kassir") {
			assert.equal(userCtx.providerConfig.publicId, "pk_user_a2_only");
		}

		// Omitted clinicId resolves lowest clinic UUID deterministically (CLINIC_A1 < CLINIC_A2)
		const minClinicCtx = await withTenantReadCtx(ORG_A, (tx) =>
			loadClinicCloudKktContextInTx(tx, ORG_A, "cloud_kassir", {
				allowEnvFallback: true,
			}),
		);
		const expectedFirstClinic = [CLINIC_A1, CLINIC_A2].sort()[0];
		assert.equal(
			minClinicCtx.companyInn,
			expectedFirstClinic === CLINIC_A1 ? "7701000011" : "7701000022",
		);
	});

	it("3. Concurrent dispatchCloudKktReceiptWithTxSplit handles uq_fiscal_receipt_queue_org_ext_req conflict without 23505 and marks pending dedup honestly", async () => {
		process.env.CLOUDKASSIR_API_SECRET = "env-ck-race-secret";
		let adapterCalls = 0;
		const runner: CloudKktTxRunner = {
			runReadTx: (fn) => withTenantReadCtx(ORG_A, fn),
			runWriteTx: (fn) => withTenantWriteCtx(ORG_A, fn),
		};
		const extReqId = generateUuidV7();
		const call = () =>
			dispatchCloudKktReceiptWithTxSplit(
				runner,
				{
					organizationId: ORG_A,
					providerCode: "cloud_kassir",
					receiptInput: {
						organizationId: ORG_A,
						externalRequestId: extReqId,
						operationType: "income",
						customerContact: "race@b495.test",
						tenders: {
							cashKopecks: 150_000n,
							cardKopecks: 0n,
							sbpKopecks: 0n,
							advanceKopecks: 0n,
							creditKopecks: 0n,
						},
						items: [
							{
								lineId: "item-1",
								name: "Осмотр",
								unitPriceKopecks: 150_000n,
								quantity: 1n,
								vatRate: "none",
								isMedicalArt149: true,
							},
						],
					},
				},
				{
					allowEnvFallback: true,
					adapterFactory: () => ({
						providerCode: "cloud_kassir",
						createReceipt: async (input) => {
							adapterCalls += 1;
							await new Promise((r) => setTimeout(r, 40));
							return {
								providerCode: "cloud_kassir",
								success: true,
								status: "pending",
								externalRequestId: input.externalRequestId,
								providerReceiptId: "ck-pending-1",
								receiptIssuedAt: new Date().toISOString(),
								totalNetKopecks: 150_000n,
								vatTotals: [],
								withoutVatArt149Kopecks: 150_000n,
							};
						},
						getReceiptStatus: async (id) => ({
							providerCode: "cloud_kassir",
							providerReceiptId: id,
							status: "pending",
						}),
						healthProbe: async () => ({
							providerCode: "cloud_kassir",
							ok: true,
							latencyMs: 1,
							humanMessageRu: "OK",
						}),
					}),
				},
			);

		const results = await Promise.all([call(), call(), call(), call()]);
		assert.equal(adapterCalls, 1, "Only one concurrent caller may insert and invoke provider HTTP");
		const fresh = results.filter((r) => !r.deduplicated);
		const dedup = results.filter((r) => r.deduplicated);
		assert.equal(fresh.length, 1);
		assert.equal(dedup.length, 3);
		for (const d of dedup) {
			assert.equal(d.queueId, fresh[0]?.queueId);
			assert.equal(d.dispatch.status, "pending");
			assert.equal(d.dispatch.success, false, "Dedup hit on pending_print must NOT claim success: true");
			assert.equal(d.dispatch.errorCode, "CLOUD_KKT_DEDUP_PENDING");
		}

		const queueRows = await withTenantReadCtx(ORG_A, (tx) =>
			tx
				.select()
				.from(fiscalReceiptQueue)
				.where(eq(fiscalReceiptQueue.externalRequestId, extReqId)),
		);
		assert.equal(queueRows.length, 1);
	});

	it("4. OrangeDataAdapter isolates status/probe circuit breaker keys per organizationId", async () => {
		outboundCircuitBreakerRegistry.reset();
		const certs = createMtlsCerts();
		const server = https.createServer(
			{
				key: certs.serverKeyPem,
				cert: certs.serverCertPem,
				ca: certs.caCertPem,
				requestCert: true,
				rejectUnauthorized: true,
			},
			(req, res) => {
				if (req.url?.includes("/7701000001/")) {
					res.writeHead(500, { "Content-Type": "application/json" });
					res.end(JSON.stringify({ errors: ["tenant A boom"] }));
					return;
				}
				if (req.url?.includes("/7702000002/")) {
					res.writeHead(200, { "Content-Type": "application/json" });
					res.end(
						JSON.stringify({
							fsNumber: "9999078900009999",
							documentNumber: 77,
							fp: "1122334455",
						}),
					);
					return;
				}
				res.writeHead(404).end("{}");
			},
		);
		await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
		const port = (server.address() as AddressInfo).port;
		try {
			const makeAdapter = (organizationId: string, companyInn: string) =>
				new OrangeDataAdapter({
					organizationId,
					companyInn,
					clientCertPem: certs.clientCertPem,
					clientKeyPem: certs.clientKeyPem,
					signaturePrivateKeyPem: certs.sigPrivateKeyPem,
					caCertPem: certs.caCertPem,
					baseUrl: `https://127.0.0.1:${port}`,
					transport: {
						allowTestLoopback: true,
						circuitBreakerOptions: {
							failureThreshold: 1,
							resetTimeoutMs: 60_000,
						},
					},
				});

			const odA = makeAdapter(ORG_A, "7701000001");
			const odB = makeAdapter(ORG_B, "7702000002");

			// Trip both status and probe circuits for tenant A
			const failStatusA = await odA.getReceiptStatus("doc-a-1");
			assert.equal(failStatusA.status, "failed");
			await assert.rejects(() => odA.getReceiptStatus("doc-a-2"));

			const failProbeA = await odA.healthProbe();
			assert.equal(failProbeA.ok, false);
			const openProbeA = await odA.healthProbe();
			assert.equal(openProbeA.ok, false);

			// Tenant B status & probe MUST remain healthy and unblocked
			const okStatusB = await odB.getReceiptStatus("doc-b-1");
			assert.equal(okStatusB.status, "printed");
			assert.equal(okStatusB.fnSerial, "9999078900009999");

			const okProbeB = await odB.healthProbe();
			assert.equal(okProbeB.ok, true);
		} finally {
			await new Promise<void>((resolve) => server.close(() => resolve()));
			outboundCircuitBreakerRegistry.reset();
		}
	});

	it("5. cloudFiscalProviders: tag1054=1..4, tag1214=1..7, creditKopecks (tag1216), explicit groupCode, zero silent type:1, fail-closed kkm_server", async () => {
		const capturedAtol: Array<{ url: string; body: Record<string, unknown> }> = [];
		const capturedKkm: Array<Record<string, unknown>> = [];
		let kkmResponse: Record<string, unknown> = { Status: 0 };

		const server = http.createServer((req, res) => {
			const chunks: Buffer[] = [];
			req.on("data", (c: Buffer) => chunks.push(c));
			req.on("end", () => {
				const url = req.url ?? "/";
				const raw = Buffer.concat(chunks).toString("utf8");
				const parsed = raw.trim() ? (JSON.parse(raw) as Record<string, unknown>) : {};
				res.setHeader("Content-Type", "application/json");
				if (url.includes("/report/")) {
					res.writeHead(404).end(JSON.stringify({ status: "wait" }));
					return;
				}
				if (url.startsWith("/possystem/v5/")) {
					capturedAtol.push({ url, body: parsed });
					res.writeHead(200).end(
						JSON.stringify({
							status: "done",
							payload: {
								fn_number: "9999000011112222",
								fiscal_document_number: 101,
								fiscal_document_attribute: 202020,
							},
						}),
					);
					return;
				}
				if (url === "/Execute") {
					capturedKkm.push(parsed);
					res.writeHead(200).end(JSON.stringify(kkmResponse));
					return;
				}
				res.writeHead(404).end("{}");
			});
		});
		await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
		const port = (server.address() as AddressInfo).port;
		const baseUrl = `http://127.0.0.1:${port}`;
		try {
			// Missing groupCode fails closed (zero "default" fallback)
			const noGroup = await dispatchCloudOrMiddlewareReceipt(
				buildSampleReceipt({ operationType: "income", method: "full_payment", cashKopecks: 100_000 }),
				{
					provider: "atol_online_v5",
					baseUrl,
					companyInn: "7701000001",
					companyEmail: "kkt@b495.test",
					paymentAddress: "https://b495.test",
					externalRequestId: generateUuidV7(),
					allowTestLoopback: true,
				},
			);
			assert.equal(noGroup.success, false);
			assert.equal(noGroup.errorCode, "ATOL_ONLINE_MISSING_GROUP_CODE");

			// Empty tenders with non-zero total MUST fail closed (never invent electronic type:1)
			const noTenders = await dispatchCloudOrMiddlewareReceipt(
				buildSampleReceipt({ operationType: "income", method: "full_payment", totalKopecks: 100_000 }),
				{
					provider: "atol_online_v5",
					baseUrl,
					groupCode: "clinic-grp",
					companyInn: "7701000001",
					companyEmail: "kkt@b495.test",
					paymentAddress: "https://b495.test",
					externalRequestId: generateUuidV7(),
					allowTestLoopback: true,
				},
			);
			assert.equal(noTenders.success, false);
			assert.equal(noTenders.errorCode, "CLOUD_KKT_INVALID_PAYLOAD");

			// All tag1054 (1..4) -> sell, sell_refund, buy, buy_refund
			const opCases: Array<["income" | "income_return" | "expense" | "expense_return", string, number]> = [
				["income", "sell", 0],
				["income_return", "sell_refund", 1],
				["expense", "buy", 10],
				["expense_return", "buy_refund", 11],
			];
			for (const [op, atolSlug, kkmTypeCheck] of opCases) {
				const atolRes = await dispatchCloudOrMiddlewareReceipt(
					buildSampleReceipt({ operationType: op, method: "full_payment", creditKopecks: 123_456, totalKopecks: 123_456 }),
					{
						provider: "atol_online_v5",
						baseUrl,
						groupCode: "clinic-grp",
						companyInn: "7701000001",
						companyEmail: "kkt@b495.test",
						paymentAddress: "https://b495.test",
						externalRequestId: generateUuidV7(),
						allowTestLoopback: true,
					},
				);
				assert.equal(atolRes.success, true);
				const lastAtol = capturedAtol[capturedAtol.length - 1];
				assert.ok(lastAtol?.url.endsWith(`/possystem/v5/clinic-grp/${atolSlug}`), lastAtol?.url);
				const rcpt = lastAtol?.body.receipt as { payments: Array<{ type: number; sum: number }> };
				assert.deepEqual(rcpt.payments, [{ type: 3, sum: 1234.56 }]);

				kkmResponse = {
					Status: 0,
					FNNumber: "9960000011223344",
					FiscalDocumentNumber: 55,
					FiscalSign: "99887766",
				};
				const kkmRes = await dispatchCloudOrMiddlewareReceipt(
					buildSampleReceipt({ operationType: op, method: "credit_handover", creditKopecks: 123_456, totalKopecks: 123_456 }),
					{
						provider: "kkm_server",
						baseUrl,
						externalRequestId: generateUuidV7(),
						allowTestLoopback: true,
					},
				);
				assert.equal(kkmRes.success, true);
				const lastKkm = capturedKkm[capturedKkm.length - 1];
				assert.equal(lastKkm?.TypeCheck, kkmTypeCheck);
				assert.equal(lastKkm?.Credit, 1234.56);
			}

			// All tag1214 (1..7) mapped strictly for ATOL Online v5
			const methodCases = [
				["full_prepayment", "full_prepayment"],
				["prepayment", "prepayment"],
				["advance", "advance"],
				["full_payment", "full_payment"],
				["partial_payment_and_credit", "partial_payment"],
				["credit_handover", "credit"],
				["credit_payment", "credit_payment"],
			] as const;
			for (const [method, expectedAtolMethod] of methodCases) {
				const res = await dispatchCloudOrMiddlewareReceipt(
					buildSampleReceipt({ operationType: "income", method, electronicCardKopecks: 50_000, totalKopecks: 50_000 }),
					{
						provider: "atol_online_v5",
						baseUrl,
						groupCode: "clinic-grp",
						companyInn: "7701000001",
						companyEmail: "kkt@b495.test",
						paymentAddress: "https://b495.test",
						externalRequestId: generateUuidV7(),
						allowTestLoopback: true,
					},
				);
				assert.equal(res.success, true);
				const lastAtol = capturedAtol[capturedAtol.length - 1];
				const rcpt = lastAtol?.body.receipt as { items: Array<{ payment_method: string }> };
				assert.equal(rcpt.items[0]?.payment_method, expectedAtolMethod);
			}

			// kkm_server fail-closed without FN/FD/FPD
			for (const badResp of [
				{ Status: 0 },
				{ Status: 0, FNNumber: "9960000011223344", CheckNumber: 1 },
				{ Status: 0, CheckNumber: 1, FiscalSign: "12345" },
				{ Status: 0, FNNumber: "9960000011223344", FiscalSign: "12345" },
			]) {
				kkmResponse = badResp;
				const failedKkm = await dispatchCloudOrMiddlewareReceipt(
					buildSampleReceipt({ operationType: "income", method: "full_payment", cashKopecks: 100_000 }),
					{
						provider: "kkm_server",
						baseUrl,
						externalRequestId: generateUuidV7(),
						allowTestLoopback: true,
					},
				);
				assert.equal(failedKkm.success, false);
				assert.equal(failedKkm.status, "hardware_offline");
				assert.equal(failedKkm.errorCode, "KKMSERVER_MISSING_FISCAL_PARAMS");
			}
		} finally {
			await new Promise<void>((resolve) => server.close(() => resolve()));
		}
	});
});
