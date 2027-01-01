/**
 * batch554Audit42KktAndControlPlane6G.test.ts — Real HTTP/mTLS/PG18 & Unit 6G verification
 * for Audit42-RO (`ROT-AUDIT42-01, 02, 04, 08, 09`) + `apps/control-plane` (`A40-29`).
 *
 * Official WebTruth sources verified for fixtures (zero mirror mocks):
 * - Evotor MobCashier: https://developers.evotor.ru/docs/mobcashier_api.html
 *   (root `receipt_uuid`, `order_number`, `device_id`, `operation_type`, `payments[].paymentType`, `positions[].tax`, `settlement_method_type`)
 * - CloudKassir (CloudPayments KKT): https://cloudkassir.ru/ & https://developers.cloudkassir.ru
 *   (`UnitCode` = FFD 1.2 tag 2108; `ProductCodeData: { RawMarkCode, CodeProductNomenclature }` HEX)
 * - OFD.ru Ferma: https://ofd.ru/baza-znaniy/api-servisa-ferma
 *   (`StatusCode`: 0=NEW, 1=PROCESSED->pending, 2=CONFIRMED->printed, 3=KKT_ERROR->failed)
 * - OrangeData API v2: https://github.com/orangedata-official & https://ofd.ru/baza-znaniy/api-v2-orange-data
 * - ATOL Online v5: https://atol.online/ (`timestamp` = `dd.mm.yyyy HH:MM:SS` in clinic local TZ)
 * - kkmserver.ru: https://kkmserver.ru/ (`GoodCodeData: { BarCode }`, `TypeCheck` 0/1/10/11)
 * - CRPT True API: https://cdn.crpt.ru/api/v4/true-api/codes/check (match by `cis`, NOT array index)
 * - Shtrikh-M protocol: `0x8D` (0=sell, 1=buy, 2=sellReturn, 3=buyReturn), `0x80`/`0x81`/`0x82`/`0x83`
 */

import assert from "node:assert/strict";
import { createHash, generateKeyPairSync, randomBytes } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import http from "node:http";
import https from "node:https";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import fs from "node:fs";
import { execFileSync } from "node:child_process";
import { after, before, describe, it } from "node:test";
import { generateUuidV7 } from "@dental/shared";
import { eq } from "drizzle-orm";
import { withTenantWriteCtx } from "../../db/rls.js";
import * as schema from "../../db/schema.js";
import { fiscalReceiptQueue } from "../../db/schema/billingModules/billingPaymentsAndFiscalSchema.js";
import { outboundCircuitBreakerRegistry } from "../../lib/outboundCircuitBreaker.js";
import { dispatchCloudOrMiddlewareReceipt } from "../../services/kkt/cloudFiscalProviders.js";
import {
	clearCrptCdnCacheForTests,
	validateCrptMarkingCodes,
} from "../../services/kkt/crptMarkingService.js";
import { FiscalReceiptFactory } from "../../services/kkt/FiscalReceiptFactory.js";
import { evaluateFnOfdWatchdog } from "../../services/kkt/fnOfdWatchdogService.js";
import { printKktFiscalReceipt } from "../../services/hardware/kktModules/kktReceiptPrinter.js";
import {
	buildCloudKktTenantCircuitKey,
	CloudKassirAdapter,
	CloudKktGatewayError,
	dispatchCloudKktReceiptWithTxSplit,
	EvotorCloudAdapter,
	fromFfd12ReceiptPayloadToCloudInput,
	kopecksToJsonRubleNumber,
	OfdRuFermaAdapter,
	OrangeDataAdapter,
	OrangeDataGatewayError,
	resolveCloudKktWireQuantityAndPrice,
} from "../../services/kkt/providers/index.js";
import {
	applyControlPlaneBaselineDdl,
	ControlPlaneBillingError,
	ControlPlaneConfigError,
	createControlPlanePool,
	hasPublishedLegalRequisites,
	InMemoryControlPlaneRepository,
	PgControlPlaneRepository,
	resolveIpHashSalt,
	resolveOrderTokenHmacSecret,
	type ControlPlanePgPool,
} from "../../../../control-plane/src/index.js";
import { fixtureUuid, purgeFixtureOrganizations } from "../support/fixtureOrganizations.js";

const ORG_RU = fixtureUuid("batch554Audit42", 1);
const CLINIC_VLAD = fixtureUuid("batch554Audit42", 2);
const ORG_KZ = fixtureUuid("batch554Audit42", 3);
const CLINIC_KZ = fixtureUuid("batch554Audit42", 4);

const PUBLISHED_LEGAL = {
	fullName: "ООО «Тест Оператор Денте»",
	inn: "7707083893",
	ogrn: "1027700132195",
	legalAddress: "123456, г. Москва, ул. Тестовая, д. 1",
	privacyEmail: "privacy@dentecrm.test",
	rknRegistryNumber: "77-00-000001",
	publishedDate: "2026-01-01",
} as const;

const UNPUBLISHED_LEGAL = {
	fullName: null,
	inn: null,
	ogrn: null,
	legalAddress: null,
	privacyEmail: null,
	rknRegistryNumber: null,
	publishedDate: null,
} as const;

function resolvePgUrl(): string {
	const fromEnv = process.env.CONTROL_PLANE_DATABASE_URL ?? process.env.DATABASE_URL;
	if (fromEnv && fromEnv.trim().length > 0) return fromEnv.trim();
	const candidates = [
		path.resolve(process.cwd(), ".env"),
		path.resolve(process.cwd(), "../../.env"),
	];
	for (const filePath of candidates) {
		if (!existsSync(filePath)) continue;
		for (const rawLine of readFileSync(filePath, "utf8").split(/\r?\n/)) {
			const line = rawLine.trim();
			if (line.startsWith("DATABASE_URL=")) {
				return line.slice("DATABASE_URL=".length).trim().replace(/^["']|["']$/g, "");
			}
		}
	}
	throw new Error("DATABASE_URL not found for Batch554 PG18 tests");
}

function generateMtls(): {
	readonly caCertPem: string;
	readonly serverCertPem: string;
	readonly serverKeyPem: string;
	readonly clientCertPem: string;
	readonly clientKeyPem: string;
	readonly sigPrivateKeyPem: string;
	readonly cleanup: () => void;
} {
	const candidates = [
		"openssl",
		"C:\\Program Files\\Git\\usr\\bin\\openssl.exe",
		"C:\\Program Files\\OpenSSL-Win64\\bin\\openssl.exe",
	];
	const openssl = candidates.find((c) => {
		try {
			execFileSync(c, ["version"], { stdio: "ignore" });
			return true;
		} catch {
			return false;
		}
	});
	if (!openssl) throw new Error("openssl binary not found");

	const dir = fs.mkdtempSync(path.join(os.tmpdir(), "dente-b554-mtls-"));
	const p = (name: string) => path.join(dir, name);
	const run = (args: readonly string[]) => execFileSync(openssl, [...args], { stdio: "pipe" });
	fs.writeFileSync(
		p("s.ext"),
		"subjectAltName=IP:127.0.0.1,DNS:localhost\nbasicConstraints=CA:FALSE\nkeyUsage=digitalSignature,keyEncipherment\nextendedKeyUsage=serverAuth\n",
	);
	fs.writeFileSync(
		p("c.ext"),
		"basicConstraints=CA:FALSE\nkeyUsage=digitalSignature\nextendedKeyUsage=clientAuth\n",
	);
	run(["genrsa", "-out", p("ca.key"), "2048"]);
	run(["req", "-x509", "-new", "-nodes", "-key", p("ca.key"), "-sha256", "-days", "2", "-subj", "/CN=B554CA", "-out", p("ca.crt")]);
	run(["genrsa", "-out", p("srv.key"), "2048"]);
	run(["req", "-new", "-key", p("srv.key"), "-subj", "/CN=127.0.0.1", "-out", p("srv.csr")]);
	run(["x509", "-req", "-in", p("srv.csr"), "-CA", p("ca.crt"), "-CAkey", p("ca.key"), "-CAcreateserial", "-out", p("srv.crt"), "-days", "2", "-sha256", "-extfile", p("s.ext")]);
	run(["genrsa", "-out", p("cli.key"), "2048"]);
	run(["req", "-new", "-key", p("cli.key"), "-subj", "/CN=b554-cli", "-out", p("cli.csr")]);
	run(["x509", "-req", "-in", p("cli.csr"), "-CA", p("ca.crt"), "-CAkey", p("ca.key"), "-CAcreateserial", "-out", p("cli.crt"), "-days", "2", "-sha256", "-extfile", p("c.ext")]);
	const sigKeys = generateKeyPairSync("rsa", {
		modulusLength: 2048,
		publicKeyEncoding: { type: "spki", format: "pem" },
		privateKeyEncoding: { type: "pkcs8", format: "pem" },
	});
	return {
		caCertPem: fs.readFileSync(p("ca.crt"), "utf8"),
		serverCertPem: fs.readFileSync(p("srv.crt"), "utf8"),
		serverKeyPem: fs.readFileSync(p("srv.key"), "utf8"),
		clientCertPem: fs.readFileSync(p("cli.crt"), "utf8"),
		clientKeyPem: fs.readFileSync(p("cli.key"), "utf8"),
		sigPrivateKeyPem: sigKeys.privateKey,
		cleanup: () => fs.rmSync(dir, { recursive: true, force: true }),
	};
}

function makeSampleFfdReceipt(overrides?: {
	operationType?: "income" | "income_return" | "expense" | "expense_return";
	customerContact?: string;
	quantity?: number;
	priceKopecks?: number;
	amountKopecks?: number;
	totalKopecks?: number;
	markingCode?: string | null;
}) {
	const qty = overrides?.quantity ?? 1;
	const price = overrides?.priceKopecks ?? 100_000;
	const amount = overrides?.amountKopecks ?? Math.round(price * qty);
	const total = overrides?.totalKopecks ?? amount;
	return FiscalReceiptFactory.buildFfd12Receipt({
		patientId: fixtureUuid("batch554Audit42", 99),
		payerType: "individual",
		operationType: overrides?.operationType ?? "income",
		taxationSystem: "usn_income",
		cashierFullName: "Кассир Б554",
		...(overrides?.customerContact !== undefined
			? { customerContact: overrides.customerContact }
			: { customerContact: "patient@b554.test" }),
		cashKopecks: total,
		electronicCardKopecks: 0,
		sbpKopecks: 0,
		prepaidKopecks: 0,
		creditKopecks: 0,
		totalKopecks: total,
		taxDeductionSummaryCode: "code_1_standard",
		isCorrection: false,
		addendumConfirmed: false,
		items: [
			{
				name: "Позиция Б554",
				priceKopecks: price,
				quantity: qty,
				amountKopecks: amount,
				method: "full_payment",
				subject: overrides?.markingCode ? "goods_with_marking" : "service",
				vatRate: "vat_none",
				measure: "piece",
				taxDeductionCode: "code_1_standard",
				medicalServiceCode804n: "B01.065.001",
				markingCode: overrides?.markingCode ?? null,
				isUpsell: false,
				requiresAddendum: false,
				addendumConfirmed: false,
			},
		],
	});
}

describe("Batch554 — Audit42-RO KKT WebTruth & Control Plane Security (6G)", () => {
	const cpSchema = `cp_b554_${randomBytes(4).toString("hex")}`;
	let cpPool: ControlPlanePgPool;

	before(async () => {
		clearCrptCdnCacheForTests();
		outboundCircuitBreakerRegistry.reset();
		await purgeFixtureOrganizations([ORG_RU, ORG_KZ]);
		await withTenantWriteCtx(ORG_RU, async (tx) => {
			await tx.insert(schema.organizations).values({
				id: ORG_RU,
				name: "Клиника Б554 РФ",
				inn: "7707083893",
				email: "ru@b554.test",
				countryCode: "RU",
			});
			await tx.insert(schema.clinics).values({
				id: CLINIC_VLAD,
				organizationId: ORG_RU,
				name: "Филиал Владивосток",
				timezone: "Asia/Vladivostok",
				legalInn: "7707083893",
				address: "г. Владивосток, ул. Светланская, 1",
			});
		});
		await withTenantWriteCtx(ORG_KZ, async (tx) => {
			await tx.insert(schema.organizations).values({
				id: ORG_KZ,
				name: "Клиника Б554 КЗ",
				inn: "1234567890",
				email: "kz@b554.test",
				countryCode: "KZ",
			});
			await tx.insert(schema.clinics).values({
				id: CLINIC_KZ,
				organizationId: ORG_KZ,
				name: "Филиал Алматы",
				timezone: "Asia/Almaty",
				legalInn: "1234567890",
				address: "г. Алматы, пр. Достык, 1",
			});
		});
		cpPool = createControlPlanePool({
			connectionString: resolvePgUrl(),
			schemaName: cpSchema,
			maxConnections: 2,
		});
		await applyControlPlaneBaselineDdl(cpPool, { schemaName: cpSchema });
	});

	after(async () => {
		await purgeFixtureOrganizations([ORG_RU, ORG_KZ]);
		if (cpPool) {
			await cpPool.query(`DROP SCHEMA IF EXISTS "${cpSchema}" CASCADE`);
			await cpPool.end();
		}
		outboundCircuitBreakerRegistry.reset();
	});

	it("1. Evotor MobCashier: sends receipt_uuid, device_id, operation_type='SELL', camelCase payments[].paymentType, tax, settlement_method_type", async () => {
		let captured: Record<string, unknown> = {};
		const adapter = new EvotorCloudAdapter({
			organizationId: ORG_RU,
			mode: "mobcashier_preorder",
			mobCashierToken: "tok-ev",
			androidId: "INTEGRATION-B554",
			transport: {
				fetchFn: async (_url, init) => {
					captured = JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>;
					return new Response(JSON.stringify({ order_id: "ev-b554" }), {
						status: 200,
						headers: { "content-type": "application/json" },
					});
				},
			},
		});
		const res = await adapter.createReceipt({
			organizationId: ORG_RU,
			externalRequestId: "0194f000-0000-7000-8000-00000000b554",
			operationType: "income",
			taxSystem: "usn_income",
			companyInn: "7707083893",
			customerContact: "p@b554.test",
			tenders: { cashKopecks: 50_000n, cardKopecks: 50_000n, sbpKopecks: 0n, advanceKopecks: 0n, creditKopecks: 0n },
			items: [
				{
					lineId: "l1",
					name: "Услуга",
					unitPriceKopecks: 100_000n,
					quantity: 1n,
					vatRate: "none",
					paymentMethod: "full_payment",
				},
			],
		});
		assert.equal(res.status, "pending");
		assert.equal(captured.receipt_uuid, "0194f000-0000-7000-8000-00000000b554");
		assert.equal(captured.order_number, "0194f000-0000-7000-8000-00000000b554");
		assert.equal(captured.device_id, "INTEGRATION-B554");
		assert.equal(captured.operation_type, "SELL");
		assert.equal(captured.payment_type, "COMBO_PAY");
		const payments = captured.payments as Array<Record<string, unknown>>;
		assert.equal(payments[0]?.paymentType, "CASH");
		assert.equal(payments[0]?.payment_type, undefined);
		const positions = captured.positions as Array<Record<string, unknown>>;
		assert.equal(positions[0]?.tax, "NO_VAT");
		assert.equal(positions[0]?.settlement_method_type, "FULL");
	});

	it("2. CloudKassir: emits RawMarkCode + HEX CodeProductNomenclature and keeps FFD 2108 UnitCode (not OKEI 796)", async () => {
		const rawMarking = "010462930887704421DzkcYt2\u001d93dGVz";
		let captured: Record<string, unknown> = {};
		const ck = new CloudKassirAdapter({
			organizationId: ORG_RU,
			publicId: "pk_test",
			apiSecret: "sec_test",
			transport: {
				fetchFn: async (_url, init) => {
					captured = JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>;
					return new Response(JSON.stringify({ Success: true, Model: { Id: "ck-1" } }), {
						status: 200,
						headers: { "content-type": "application/json" },
					});
				},
			},
		});
		await ck.createReceipt({
			organizationId: ORG_RU,
			externalRequestId: "ck-ext-1",
			operationType: "income",
			taxSystem: "osn",
			companyInn: "7707083893",
			paymentPlace: "https://b554.test",
			customerContact: "p@b554.test",
			tenders: { cashKopecks: 100_000n, cardKopecks: 0n, sbpKopecks: 0n, advanceKopecks: 0n, creditKopecks: 0n },
			items: [
				{
					lineId: "m1",
					name: "Маркированный товар",
					unitPriceKopecks: 100_000n,
					quantity: 1n,
					vatRate: "none",
					measure: "piece",
					markingCode: rawMarking,
				},
			],
		});
		const rcpt = captured.CustomerReceipt as { Items: Array<Record<string, unknown>> };
		const item = rcpt.Items[0]!;
		assert.equal(item.UnitCode, 0);
		assert.equal(item.RawMarkCode, rawMarking);
		assert.deepEqual(item.ProductCodeData, {
			CodeProductNomenclature: Buffer.from(rawMarking, "utf8").toString("hex"),
		});
	});

	it("3. OFD.ru Ferma: StatusCode=1 (PROCESSED) stays pending, StatusCode=2 (CONFIRMED) -> printed, StatusCode=3 (KKT_ERROR) -> failed, AuthToken redacted", async () => {
		let nextStatus: Record<string, unknown> = {};
		const ferma = new OfdRuFermaAdapter({
			organizationId: ORG_RU,
			login: "u-b554",
			password: "p",
			transport: {
				fetchFn: async (url) => {
					if (String(url).includes("CreateAuthToken")) {
						return new Response(
							JSON.stringify({
								Status: "Success",
								Data: { AuthToken: "secret-tok-123", ExpirationDateUtc: "2030-01-01T00:00:00" },
							}),
							{ status: 200, headers: { "content-type": "application/json" } },
						);
					}
					return new Response(JSON.stringify(nextStatus), {
						status: 200,
						headers: { "content-type": "application/json" },
					});
				},
			},
		});
		// StatusCode=1 PROCESSED must remain pending even with FN/FDN/FPD triplet!
		nextStatus = {
			Status: "Success",
			Data: { StatusCode: 1, StatusName: "PROCESSED", Device: { FN: "996", FDN: "1", FPD: "2" } },
		};
		assert.equal((await ferma.getReceiptStatus("r1")).status, "pending");
		assert.equal(
			ferma.parseWebhookUnverified({ rawBodyBuffer: Buffer.from("{}"), parsedBody: nextStatus, headers: {} }).status,
			"pending",
		);
		// StatusCode=3 KKT_ERROR must become failed even with empty StatusName!
		nextStatus = {
			Status: "Success",
			Data: { StatusCode: 3, StatusName: "" },
		};
		assert.equal((await ferma.getReceiptStatus("r1")).status, "failed");
		assert.equal(
			ferma.parseWebhookUnverified({ rawBodyBuffer: Buffer.from("{}"), parsedBody: nextStatus, headers: {} }).status,
			"failed",
		);
		// StatusCode=2 CONFIRMED + full triplet -> printed
		nextStatus = {
			Status: "Success",
			Data: { StatusCode: 2, StatusName: "CONFIRMED", Device: { FN: "996", FDN: "1", FPD: "2" } },
		};
		assert.equal((await ferma.getReceiptStatus("r1")).status, "printed");
		// AuthToken redaction in error message
		nextStatus = {
			Status: "Failed",
			Error: { Code: 500, Message: "Bad url ?AuthToken=secret-tok-123&x=1" },
		};
		const errRes = await ferma.getReceiptStatus("r1");
		assert.equal(errRes.status, "failed");
		assert.ok(!errRes.errorMessage?.includes("secret-tok-123"));
		assert.ok(errRes.errorMessage?.includes("AuthToken=[REDACTED]"));
	});

	it("4. OrangeData: rejects empty tenders on >0n receipt, SHA-256 hashes >64 char docId, unifies circuitKey, catches HTTP 200 error", async () => {
		const mtls = generateMtls();
		let lastPostedId = "";
		let lastPostedPayments: Array<{ type: number; amount: number }> = [];
		let statusPayload: Record<string, unknown> = {};
		const server = https.createServer(
			{
				key: mtls.serverKeyPem,
				cert: mtls.serverCertPem,
				ca: mtls.caCertPem,
				requestCert: true,
				rejectUnauthorized: true,
			},
			(req, res) => {
				const chunks: Buffer[] = [];
				req.on("data", (c: Buffer) => chunks.push(c));
				req.on("end", () => {
					if (req.method === "POST" && req.url === "/api/v2/documents/") {
						const body = JSON.parse(Buffer.concat(chunks).toString("utf8")) as {
							id: string;
							content?: { checkClose?: { payments?: Array<{ type: number; amount: number }> } };
						};
						lastPostedId = body.id;
						lastPostedPayments = body.content?.checkClose?.payments ?? [];
						res.writeHead(201).end("");
						return;
					}
					res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify(statusPayload));
				});
			},
		);
		await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
		const port = (server.address() as AddressInfo).port;
		try {
			const od = new OrangeDataAdapter({
				organizationId: ORG_RU,
				companyInn: "7707083893",
				clientCertPem: mtls.clientCertPem,
				clientKeyPem: mtls.clientKeyPem,
				signaturePrivateKeyPem: mtls.sigPrivateKeyPem,
				caCertPem: mtls.caCertPem,
				baseUrl: `https://127.0.0.1:${port}`,
				transport: { allowTestLoopback: true },
			});
			// Empty tenders with non-zero total MUST fail closed (no phantom type: 2)
			await assert.rejects(
				() =>
					od.createReceipt({
						organizationId: ORG_RU,
						externalRequestId: "od-empty-tenders",
						operationType: "income",
						taxSystem: "osn",
						companyInn: "7707083893",
						customerContact: "p@b554.test",
						tenders: { cashKopecks: 0n, cardKopecks: 0n, sbpKopecks: 0n, advanceKopecks: 0n, creditKopecks: 0n },
						items: [{ lineId: "l1", name: "Услуга", unitPriceKopecks: 10_000n, quantity: 1n, vatRate: "none" }],
					}),
				(err: unknown) =>
					err instanceof OrangeDataGatewayError &&
					err.code === "CLOUD_KKT_FISCAL_INVARIANT_ERROR",
			);
			// >64 char docId hashed deterministically via SHA-256 instead of .slice(0, 64)
			const longIdA = `${"a".repeat(64)}-suffix-A`;
			const longIdB = `${"a".repeat(64)}-suffix-B`;
			const expectedHashA = createHash("sha256").update(longIdA, "utf8").digest("hex");
			const expectedHashB = createHash("sha256").update(longIdB, "utf8").digest("hex");
			assert.notEqual(expectedHashA, expectedHashB);
			const resA = await od.createReceipt({
				organizationId: ORG_RU,
				externalRequestId: longIdA,
				operationType: "income",
				taxSystem: "osn",
				companyInn: "7707083893",
				customerContact: "p@b554.test",
				tenders: { cashKopecks: 10_000n, cardKopecks: 0n, sbpKopecks: 0n, advanceKopecks: 0n, creditKopecks: 0n },
				items: [{ lineId: "l1", name: "Услуга", unitPriceKopecks: 10_000n, quantity: 1n, vatRate: "none" }],
			});
			assert.equal(lastPostedId, expectedHashA);
			assert.equal(resA.providerReceiptId, expectedHashA);
			assert.equal(
				outboundCircuitBreakerRegistry.getState(buildCloudKktTenantCircuitKey(ORG_RU, "orange_data", "receipt")),
				"CLOSED",
			);
			// 100%-discounted zero-total receipt MUST emit cash { type: 1, amount: 0 }, never phantom electronic type: 2
			await od.createReceipt({
				organizationId: ORG_RU,
				externalRequestId: "od-zero-total",
				operationType: "income",
				taxSystem: "osn",
				companyInn: "7707083893",
				customerContact: "p@b554.test",
				globalDiscountKopecks: 10_000n,
				tenders: { cashKopecks: 0n, cardKopecks: 0n, sbpKopecks: 0n, advanceKopecks: 0n, creditKopecks: 0n },
				items: [{ lineId: "l1", name: "Услуга", unitPriceKopecks: 10_000n, quantity: 1n, vatRate: "none" }],
			});
			assert.deepEqual(lastPostedPayments, [{ type: 1, amount: 0 }]);
			// HTTP 200 with errors array -> failed (never printed!)
			statusPayload = {
				fsNumber: "996",
				documentNumber: 1,
				fp: "2",
				errors: ["Fiscal validation rejected"],
			};
			const stErr = await od.getReceiptStatus(expectedHashA);
			assert.equal(stErr.status, "failed");
			assert.ok(stErr.errorMessage?.includes("Fiscal validation rejected"));
		} finally {
			await new Promise<void>((r) => server.close(() => r()));
			mtls.cleanup();
		}
	});

	it("5. cloudFiscalProviders: ATOL SSRF block, dd.mm.yyyy HH:MM:SS in clinicTimezone, no companyEmail fallback, kkm_server GoodCodeData.BarCode", async () => {
		// SSRF guard blocks metadata host on ATOL v5
		const ssrfRes = await dispatchCloudOrMiddlewareReceipt(makeSampleFfdReceipt(), {
			provider: "atol_online_v5",
			baseUrl: "http://169.254.169.254",
			groupCode: "grp",
			companyInn: "7707083893",
			companyEmail: "c@b554.test",
			paymentAddress: "https://b554.test",
			externalRequestId: generateUuidV7(),
		});
		assert.equal(ssrfRes.success, false);
		assert.equal(ssrfRes.errorCode, "CLOUD_KKT_SSRF_BLOCKED");

		let atolBody: Record<string, unknown> = {};
		let kkmBody: Record<string, unknown> = {};
		const server = http.createServer((req, res) => {
			const chunks: Buffer[] = [];
			req.on("data", (c: Buffer) => chunks.push(c));
			req.on("end", () => {
				const raw = Buffer.concat(chunks).toString("utf8");
				const parsed = raw ? (JSON.parse(raw) as Record<string, unknown>) : {};
				res.setHeader("content-type", "application/json");
				if (req.url?.includes("/report/")) {
					res.writeHead(404).end("{}");
					return;
				}
				if (req.url?.startsWith("/possystem/v5/")) {
					atolBody = parsed;
					res.writeHead(200).end(JSON.stringify({ status: "done", payload: { fn_number: "996", fiscal_document_number: 10, fiscal_document_attribute: 20 } }));
					return;
				}
				if (req.url === "/Execute") {
					kkmBody = parsed;
					res.writeHead(200).end(JSON.stringify({ Status: 0, FNNumber: "996", FiscalDocumentNumber: 11, FiscalSign: "21" }));
					return;
				}
				res.writeHead(404).end("{}");
			});
		});
		await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
		const port = (server.address() as AddressInfo).port;
		try {
			// Empty customerContact fails closed without explicit allowCompanyEmailFallback
			const noContact = await dispatchCloudOrMiddlewareReceipt(
				makeSampleFfdReceipt({ customerContact: "" }),
				{
					provider: "atol_online_v5",
					baseUrl: `http://127.0.0.1:${port}`,
					groupCode: "grp",
					companyInn: "7707083893",
					companyEmail: "c@b554.test",
					paymentAddress: "https://b554.test",
					externalRequestId: generateUuidV7(),
					allowTestLoopback: true,
				},
			);
			assert.equal(noContact.success, false);
			assert.equal(noContact.errorCode, "ATOL_ONLINE_MISSING_CUSTOMER_CONTACT");

			// ATOL timestamp format dd.mm.yyyy HH:MM:SS (NOT ISO UTC Z) & no empty service.callback_url
			const okAtol = await dispatchCloudOrMiddlewareReceipt(makeSampleFfdReceipt(), {
				provider: "atol_online_v5",
				baseUrl: `http://127.0.0.1:${port}`,
				groupCode: "grp",
				companyInn: "7707083893",
				companyEmail: "c@b554.test",
				paymentAddress: "https://b554.test",
				clinicTimeZone: "Asia/Vladivostok",
				externalRequestId: generateUuidV7(),
				allowTestLoopback: true,
			});
			assert.equal(okAtol.success, true);
			assert.match(String(atolBody.timestamp ?? ""), /^\d{2}\.\d{2}\.\d{4} \d{2}:\d{2}:\d{2}$/);
			assert.equal(atolBody.service, undefined);

			// kkm_server preserves markingCode via GoodCodeData.BarCode
			const markCode = "0104607093310991215DeL++SgPIOGV";
			const okKkm = await dispatchCloudOrMiddlewareReceipt(
				makeSampleFfdReceipt({ markingCode: markCode }),
				{
					provider: "kkm_server",
					baseUrl: `http://127.0.0.1:${port}`,
					externalRequestId: generateUuidV7(),
					allowTestLoopback: true,
				},
			);
			assert.equal(okKkm.success, true);
			const checkStrings = kkmBody.CheckStrings as Array<{ Register: { GoodCodeData?: { BarCode: string } } }>;
			assert.deepEqual(checkStrings[0]?.Register.GoodCodeData, { BarCode: markCode });
		} finally {
			await new Promise<void>((r) => server.close(() => r()));
		}
	});

	it("6. cloudKktTypes: minorDigits (KWD=3, UZS=0, RUB=2) & exact fractional quantity preservation (0.25, 1.5)", () => {
		assert.equal(kopecksToJsonRubleNumber(12345n, 2), 123.45);
		assert.equal(kopecksToJsonRubleNumber(12345n, 3), 12.345);
		assert.equal(kopecksToJsonRubleNumber(12345n, 0), 12345);
		assert.throws(() => kopecksToJsonRubleNumber(100n, 9), RangeError);

		const cloudIn = fromFfd12ReceiptPayloadToCloudInput({
			organizationId: ORG_RU,
			externalRequestId: "frac-1",
			companyInn: "7707083893",
			clinicTimeZone: "Asia/Vladivostok",
			receipt: makeSampleFfdReceipt({ quantity: 0.25, priceKopecks: 40_000, amountKopecks: 10_000, totalKopecks: 10_000 }),
		});
		assert.equal(cloudIn.clinicTimeZone, "Asia/Vladivostok");
		assert.equal(cloudIn.items[0]?.fractionalQuantity, 0.25);
		assert.equal(cloudIn.items[0]?.originalUnitPriceKopecks, 40_000n);
		const wire = resolveCloudKktWireQuantityAndPrice(
			{
				quantity: 1n,
				fractionalQuantity: 0.25,
				originalUnitPriceKopecks: 40_000n,
				unitPriceKopecks: 10_000n,
				netKopecks: 10_000n,
			},
			2,
			false,
		);
		assert.deepEqual(wire, { quantity: 0.25, price: 400 });
	});

	it("7. cloudKktFactory (PG18): rejects non-RU countryCode, marks queue hardware_offline when adapter throws, replays persisted vatTotals", async () => {
		const kzRunner = {
			runReadTx: <T,>(fn: (tx: Parameters<Parameters<typeof withTenantWriteCtx>[1]>[0]) => Promise<T>) =>
				withTenantWriteCtx(ORG_KZ, fn),
			runWriteTx: <T,>(fn: (tx: Parameters<Parameters<typeof withTenantWriteCtx>[1]>[0]) => Promise<T>) =>
				withTenantWriteCtx(ORG_KZ, fn),
		};
		await assert.rejects(
			() =>
				dispatchCloudKktReceiptWithTxSplit(
					kzRunner,
					{
						organizationId: ORG_KZ,
						providerCode: "cloud_kassir",
						receiptInput: {
							organizationId: ORG_KZ,
							externalRequestId: generateUuidV7(),
							operationType: "income",
							customerContact: "kz@b554.test",
							tenders: { cashKopecks: 10_000n, cardKopecks: 0n, sbpKopecks: 0n, advanceKopecks: 0n, creditKopecks: 0n },
							items: [{ lineId: "l1", name: "Услуга", unitPriceKopecks: 10_000n, quantity: 1n, vatRate: "none" }],
						},
					},
					{ allowEnvFallback: false },
				),
			(err: unknown) => err instanceof CloudKktGatewayError && err.statusCode === 400 && err.message.includes("KZ"),
		);

		const ruRunner = {
			runReadTx: <T,>(fn: (tx: Parameters<Parameters<typeof withTenantWriteCtx>[1]>[0]) => Promise<T>) =>
				withTenantWriteCtx(ORG_RU, fn),
			runWriteTx: <T,>(fn: (tx: Parameters<Parameters<typeof withTenantWriteCtx>[1]>[0]) => Promise<T>) =>
				withTenantWriteCtx(ORG_RU, fn),
		};
		await withTenantWriteCtx(ORG_RU, async (tx) => {
			await tx.insert(schema.clinicSettingsV2).values({
				organizationId: ORG_RU,
				scopeType: "org",
				scopeId: ORG_RU,
				settingKey: "hardware.kkt.cloud.cloud_kassir.public_id",
				valueJson: "pk-b554",
			});
		});
		const prevSecret = process.env.CLOUDKASSIR_API_SECRET;
		process.env.CLOUDKASSIR_API_SECRET = "sec-b554";
		try {
			// Throw inside adapter.createReceipt must transition queue row off pending_print -> hardware_offline
			const throwExtId = generateUuidV7();
			await assert.rejects(() =>
				dispatchCloudKktReceiptWithTxSplit(
					ruRunner,
					{
						organizationId: ORG_RU,
						providerCode: "cloud_kassir",
						receiptInput: {
							organizationId: ORG_RU,
							externalRequestId: throwExtId,
							operationType: "income",
							customerContact: "p@b554.test",
							tenders: { cashKopecks: 10_000n, cardKopecks: 0n, sbpKopecks: 0n, advanceKopecks: 0n, creditKopecks: 0n },
							items: [{ lineId: "l1", name: "Услуга", unitPriceKopecks: 10_000n, quantity: 1n, vatRate: "none" }],
						},
					},
					{
						allowEnvFallback: true,
						adapterFactory: () => ({
							providerCode: "cloud_kassir",
							createReceipt: async () => {
								throw new Error("Simulated socket reset");
							},
							getReceiptStatus: async () => ({ providerCode: "cloud_kassir", providerReceiptId: "x", status: "pending" }),
							healthProbe: async () => ({ providerCode: "cloud_kassir", ok: false, latencyMs: 1, humanMessageRu: "err" }),
						}),
					},
				),
			);
			const [failedRow] = await withTenantWriteCtx(ORG_RU, (tx) =>
				tx.select().from(fiscalReceiptQueue).where(eq(fiscalReceiptQueue.externalRequestId, throwExtId)).limit(1),
			);
			assert.equal(failedRow?.status, "hardware_offline");
			assert.equal(failedRow?.retryCount, 1);
			assert.ok(failedRow?.lastError?.includes("Simulated socket reset"));

			// Printed receipt preserves vatTotals on idempotent replay
			const okExtId = generateUuidV7();
			const first = await dispatchCloudKktReceiptWithTxSplit(
				ruRunner,
				{
					organizationId: ORG_RU,
					providerCode: "cloud_kassir",
					receiptInput: {
						organizationId: ORG_RU,
						externalRequestId: okExtId,
						operationType: "income",
						customerContact: "p@b554.test",
						tenders: { cashKopecks: 12_200n, cardKopecks: 0n, sbpKopecks: 0n, advanceKopecks: 0n, creditKopecks: 0n },
						items: [{ lineId: "l1", name: "Товар", unitPriceKopecks: 12_200n, quantity: 1n, vatRate: "vat22" }],
					},
				},
				{
					allowEnvFallback: true,
					adapterFactory: () => ({
						providerCode: "cloud_kassir",
						createReceipt: async () => ({
							providerCode: "cloud_kassir",
							success: true,
							status: "printed",
							externalRequestId: okExtId,
							providerReceiptId: "ck-ok-1",
							fnSerial: "996",
							fiscalDocumentNumber: "1",
							fiscalSign: "2",
							receiptIssuedAt: new Date().toISOString(),
							totalNetKopecks: 12_200n,
							vatTotals: [{ vatRate: "vat22", tag1199_vatRateCode: 11, tag1119_taxableBaseKopecks: 12_200n, tag1120_vatAmountKopecks: 2_200n }],
							withoutVatArt149Kopecks: 0n,
						}),
						getReceiptStatus: async () => ({ providerCode: "cloud_kassir", providerReceiptId: "ck-ok-1", status: "printed" }),
						healthProbe: async () => ({ providerCode: "cloud_kassir", ok: true, latencyMs: 1, humanMessageRu: "ok" }),
					}),
				},
			);
			assert.equal(first.deduplicated, false);
			const replay = await dispatchCloudKktReceiptWithTxSplit(
				ruRunner,
				{
					organizationId: ORG_RU,
					providerCode: "cloud_kassir",
					receiptInput: {
						organizationId: ORG_RU,
						externalRequestId: okExtId,
						operationType: "income",
						customerContact: "p@b554.test",
						tenders: { cashKopecks: 12_200n, cardKopecks: 0n, sbpKopecks: 0n, advanceKopecks: 0n, creditKopecks: 0n },
						items: [{ lineId: "l1", name: "Товар", unitPriceKopecks: 12_200n, quantity: 1n, vatRate: "vat22" }],
					},
				},
				{ allowEnvFallback: true },
			);
			assert.equal(replay.deduplicated, true);
			assert.equal(replay.dispatch.vatTotals.length, 1);
			assert.equal(replay.dispatch.vatTotals[0]?.tag1120_vatAmountKopecks, 2_200n);
		} finally {
			if (prevSecret === undefined) delete process.env.CLOUDKASSIR_API_SECRET;
			else process.env.CLOUDKASSIR_API_SECRET = prevSecret;
		}
	});

	it("8. kktReceiptPrinter (0 RUB fail-closed, expense/expense_return), FiscalReceiptFactory & fnOfdWatchdog", async () => {
		const zeroRes = await printKktFiscalReceipt(makeSampleFfdReceipt({ totalKopecks: 0, amountKopecks: 0, priceKopecks: 0 }));
		assert.equal(zeroRes.success, false);
		assert.equal(zeroRes.errorCode, "ZERO_TOTAL_NO_FISCAL_RECEIPT");

		assert.throws(
			() =>
				FiscalReceiptFactory.buildFfd12Receipt({
					patientId: fixtureUuid("batch554Audit42", 99),
					operationType: "income",
					taxationSystem: "usn_income",
					cashierFullName: "Кассир",
					totalKopecks: 1000,
					cashKopecks: 1000,
					items: [{ name: "X", priceKopecks: 1000, quantity: 0, amountKopecks: 1000, vatRate: "vat_none" }],
				}),
			RangeError,
		);
		assert.throws(
			() =>
				FiscalReceiptFactory.buildFfd12Receipt({
					patientId: fixtureUuid("batch554Audit42", 99),
					operationType: "income",
					taxationSystem: "usn_income",
					cashierFullName: "Кассир",
					totalKopecks: 1000,
					cashKopecks: 1000,
					taxDeductionSummaryCode: "unknown_99" as "code_1_standard",
					items: [{ name: "X", priceKopecks: 1000, quantity: 1, amountKopecks: 1000, vatRate: "vat_none" }],
				}),
			RangeError,
		);
		assert.ok(FiscalReceiptFactory.buildOfdUrl({ fn: "1", fd: "2", fpd: "3", amountKopecks: 100, operationType: "expense" }).endsWith("&n=3"));
		assert.ok(FiscalReceiptFactory.buildOfdUrl({ fn: "1", fd: "2", fpd: "3", amountKopecks: 100, operationType: "expense_return" }).endsWith("&n=4"));

		const nowMs = Date.parse("2026-06-01T12:00:00Z");
		const warn = evaluateFnOfdWatchdog({ ofdNotSentCount: 0, fnValidityEndsAt: "2026-06-20T12:00:00Z", nowMs });
		assert.equal(warn.ofdAlertTier, "warn_ofd_lag");
		assert.ok(warn.fnWarning?.includes("ФН"));
		const urgent = evaluateFnOfdWatchdog({ ofdNotSentCount: 0, fnValidityEndsAt: "2026-06-05T12:00:00Z", nowMs });
		assert.equal(urgent.ofdAlertTier, "urgent_ofd_backlog");
		const expired = evaluateFnOfdWatchdog({ ofdNotSentCount: 0, fnValidityEndsAt: "2026-05-30T12:00:00Z", nowMs });
		assert.equal(expired.ofdAlertTier, "critical_fn_lock_imminent");
		assert.ok(expired.fnWarning?.includes("истёк"));
	});

	it("9. crptMarkingService: matches True API response strictly by raw.cis (out-of-order & missing code) and enforces RU jurisdiction", async () => {
		const res = await validateCrptMarkingCodes(
			ORG_RU,
			{ codes: ["CIS-A", "CIS-B", "CIS-MISSING"] },
			{
				cdnBaseUrl: "https://cdn02.crpt.ru/api/v4/true-api/codes/check",
				fetchFn: async () =>
					new Response(
						JSON.stringify({
							reqId: "req-b554",
							reqTimestamp: 1700000000000,
							codes: [
								// Intentionally reversed order: CIS-B is blocked, CIS-A is allowed!
								{ cis: "CIS-B", valid: true, verified: true, found: true, realizable: false, utilised: true, isBlocked: true },
								{ cis: "CIS-A", valid: true, verified: true, found: true, realizable: true, utilised: true, isBlocked: false },
							],
						}),
						{ status: 200, headers: { "content-type": "application/json" } },
					),
			},
		);
		const byCode = new Map(res.results.map((r) => [r.code, r.isAllowed]));
		assert.equal(byCode.get("CIS-A"), true);
		assert.equal(byCode.get("CIS-B"), false);
		assert.equal(byCode.get("CIS-MISSING"), false);
		assert.equal(res.allAllowed, false);

		await assert.rejects(
			() => validateCrptMarkingCodes(ORG_KZ, { codes: ["CIS-A"] }),
			(err: unknown) => err instanceof Error && err.message.includes("KZ"),
		);
	});

	it("10. Control Plane (PG18 + InMemory): 503 LEGAL_REQUISITES_UNPUBLISHED gate, decoupled HMAC secret, salted ipHash, non-RU legalBasis", async () => {
		assert.equal(hasPublishedLegalRequisites(UNPUBLISHED_LEGAL), false);
		assert.equal(hasPublishedLegalRequisites(PUBLISHED_LEGAL), true);

		// Secret decoupling: ADMIN_SECRET must NOT satisfy orderTokenHmacSecret!
		assert.equal(
			resolveOrderTokenHmacSecret({
				NODE_ENV: "development",
				CONTROL_PLANE_ADMIN_SECRET: "admin-secret-only-1234567890",
				DENTE_CONTROL_PLANE_ADMIN_SECRET: "admin-secret-only-1234567890",
			}),
			undefined,
		);
		assert.throws(
			() =>
				resolveOrderTokenHmacSecret({
					NODE_ENV: "production",
					CONTROL_PLANE_ADMIN_SECRET: "admin-secret-only-1234567890",
				}),
			(err: unknown) => err instanceof ControlPlaneConfigError && err.code === "ORDER_TOKEN_SECRET_REQUIRED",
		);
		assert.throws(
			() => resolveIpHashSalt({ NODE_ENV: "production" }),
			(err: unknown) => err instanceof ControlPlaneConfigError && err.code === "IP_HASH_SALT_REQUIRED",
		);

		const checkoutPayload = {
			clinicName: "ООО Б554",
			inn: "7707083893",
			contactEmail: "b554@clinic.test",
			contactPhone: "+79175551234",
			planCode: "solo" as const,
			chairsCount: 2,
			months: 12,
			paymentMethod: "sbp" as const,
			dpaAccepted: true as const,
			dpaVersion: "152fz-art6-2026.1",
		};

		// InMemory: fails closed with 503 when requisites unpublished
		const memUnpub = new InMemoryControlPlaneRepository({ legalOperatorConfig: UNPUBLISHED_LEGAL });
		await assert.rejects(
			() => memUnpub.createCheckoutOrder(checkoutPayload),
			(err: unknown) => err instanceof ControlPlaneBillingError && err.statusCode === 503 && err.code === "LEGAL_REQUISITES_UNPUBLISHED",
		);
		// PG18: fails closed with 503 when requisites unpublished (zero DB inserts!)
		const pgUnpub = new PgControlPlaneRepository({ pool: cpPool, legalOperatorConfig: UNPUBLISHED_LEGAL });
		await assert.rejects(
			() => pgUnpub.createCheckoutOrder(checkoutPayload),
			(err: unknown) => err instanceof ControlPlaneBillingError && err.statusCode === 503 && err.code === "LEGAL_REQUISITES_UNPUBLISHED",
		);

		// Salted ipHash + non-RU legalBasis persisted verbatim in PG18 & InMemory
		const salt = "b554-ip-hash-salt-0123456789abcdef";
		const unsaltedUnknown = createHash("sha256").update("unknown", "utf8").digest("hex");
		const pgPub = new PgControlPlaneRepository({ pool: cpPool, ipHashSalt: salt, legalOperatorConfig: PUBLISHED_LEGAL });
		const pgOrder = await pgPub.createCheckoutOrder(checkoutPayload, { countryCode: "KZ" });
		assert.notEqual(pgOrder.dpa.ipHash, unsaltedUnknown);
		assert.equal(pgOrder.dpa.legalBasis, "contract_dpa");
		const persistedDpa = await pgPub.getDpaByOrderId(pgOrder.order.id);
		assert.equal(persistedDpa?.legalBasis, "contract_dpa");

		const memPub = new InMemoryControlPlaneRepository({ ipHashSalt: salt, legalOperatorConfig: PUBLISHED_LEGAL });
		const memOrder = await memPub.createCheckoutOrder(checkoutPayload, { countryCode: "KZ" });
		assert.notEqual(memOrder.dpa.ipHash, unsaltedUnknown);
		assert.equal(memOrder.dpa.legalBasis, "contract_dpa");

		// 0-DDL Trade-In fail-closed: unverified proofRef MUST NOT deduct discount from order total
		const unverifiedTradeIn = await pgPub.createCheckoutOrder(
			{
				...checkoutPayload,
				paymentMethod: "trade_in",
				tradeInSourceCrm: "IDENT",
				tradeInProofRef: "SELF-DECLARED-123",
			},
			{ countryCode: "RU" },
		);
		assert.equal(unverifiedTradeIn.order.tradeInDiscountKopecks, 0);
		assert.equal(unverifiedTradeIn.order.netAmountKopecks, unverifiedTradeIn.order.grossAmountKopecks);
		assert.equal(unverifiedTradeIn.tradeIn?.discountKopecks, 0);
		assert.equal(unverifiedTradeIn.tradeIn?.status, "applied");

		const memUnverifiedTradeIn = await memPub.createCheckoutOrder(
			{
				...checkoutPayload,
				paymentMethod: "trade_in",
				tradeInSourceCrm: "IDENT",
				tradeInProofRef: "SELF-DECLARED-123",
			},
			{ countryCode: "RU" },
		);
		assert.equal(memUnverifiedTradeIn.order.tradeInDiscountKopecks, 0);
		assert.equal(memUnverifiedTradeIn.order.netAmountKopecks, memUnverifiedTradeIn.order.grossAmountKopecks);
		assert.equal(memUnverifiedTradeIn.tradeIn?.discountKopecks, 0);

		const verifiedTradeIn = await pgPub.createCheckoutOrder(
			{
				...checkoutPayload,
				paymentMethod: "trade_in",
				tradeInSourceCrm: "IDENT",
				tradeInProofRef: "VERIFIED-MANAGER-999",
			},
			{ countryCode: "RU", tradeInVerified: true },
		);
		assert.ok(verifiedTradeIn.order.tradeInDiscountKopecks > 0);
		assert.equal(
			verifiedTradeIn.order.netAmountKopecks,
			verifiedTradeIn.order.grossAmountKopecks - verifiedTradeIn.order.tradeInDiscountKopecks,
		);
		assert.equal(verifiedTradeIn.tradeIn?.status, "verified");
	});
});
