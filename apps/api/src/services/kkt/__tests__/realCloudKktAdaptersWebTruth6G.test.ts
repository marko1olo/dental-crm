/**
 * realCloudKktAdaptersWebTruth6G.test.ts — Loopback & real mTLS WebTruth tests (ROT-WebTruth 6G.7).
 *
 * Fixture sources (verified 2026):
 * - OFD.ru Ferma: https://ofd.ru/baza-znaniy/api-servisa-ferma
 *   (`CreateAuthToken`, `cloud/receipt`, `cloud/status`, `Vat22`/`CalculatedVat22122`, `PaymentItems`)
 * - OrangeData API v2: https://github.com/orangedata-official & https://ofd.ru/baza-znaniy/api-v2-orange-data
 *   (`POST /api/v2/documents/`, `GET /api/v2/documents/{inn}/status/{id}`, mTLS, `X-Signature`, `useTax20`)
 * - Evotor Cloud & MobCashier: https://developers.evotor.ru/docs/rest_documents.html
 *   & https://developers.evotor.ru/docs/mobcashier_api.html
 *
 * Note: Uses zero `any`, zero `t.skip()`, real loopback HTTP/HTTPS servers, and real X.509 mTLS certs
 * generated via local `openssl` (cleaned up in `finally`).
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
import test from "node:test";
import { dispatchCloudOrMiddlewareReceipt } from "../cloudFiscalProviders.js";
import { FiscalReceiptFactory } from "../FiscalReceiptFactory.js";
import {
	CloudKktGatewayError,
	cloudKktProviderCodeSchema,
	createCloudKktAdapter,
	EvotorCloudAdapter,
	EvotorCloudConfigError,
	mapVatRateToEvotorTax,
	mapVatRateToFermaVat,
	mapVatRateToOrangeDataTax,
	OfdRuFermaAdapter,
	OfdRuFermaConfigError,
	OfdRuFermaGatewayError,
	OrangeDataAdapter,
	OrangeDataConfigError,
	OrangeDataGatewayError,
	type CloudKktReceiptInput,
} from "../providers/index.js";

function findOpensslBinary(): string {
	const candidates = [
		"openssl",
		"C:\\Program Files\\Git\\usr\\bin\\openssl.exe",
		"C:\\Program Files\\OpenSSL-Win64\\bin\\openssl.exe",
	];
	for (const candidate of candidates) {
		try {
			execFileSync(candidate, ["version"], { stdio: "ignore" });
			return candidate;
		} catch (err: unknown) {
			if (candidate === candidates[candidates.length - 1]) {
				throw new Error(
					`OpenSSL binary not found for real mTLS test: ${err instanceof Error ? err.message : String(err)}`,
				);
			}
		}
	}
	throw new Error("OpenSSL binary not found");
}

interface GeneratedMtlsFixture {
	readonly tempDir: string;
	readonly caCertPem: string;
	readonly serverKeyPem: string;
	readonly serverCertPem: string;
	readonly clientKeyPem: string;
	readonly clientCertPem: string;
	readonly wrongClientKeyPem: string;
	readonly wrongClientCertPem: string;
	readonly cleanup: () => void;
}

function generateMtlsFixture(): GeneratedMtlsFixture {
	const openssl = findOpensslBinary();
	const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "dente-od-mtls-"));
	const p = (name: string) => path.join(tempDir, name);

	const run = (args: readonly string[]) => {
		execFileSync(openssl, [...args], { stdio: "pipe" });
	};

	const serverExt = p("server.ext");
	fs.writeFileSync(
		serverExt,
		"subjectAltName=IP:127.0.0.1,DNS:localhost\nbasicConstraints=CA:FALSE\nkeyUsage=digitalSignature,keyEncipherment\nextendedKeyUsage=serverAuth\n",
		"utf8",
	);
	const clientExt = p("client.ext");
	fs.writeFileSync(
		clientExt,
		"basicConstraints=CA:FALSE\nkeyUsage=digitalSignature\nextendedKeyUsage=clientAuth\n",
		"utf8",
	);

	// Trusted CA
	run(["genrsa", "-out", p("ca.key"), "2048"]);
	run([
		"req",
		"-x509",
		"-new",
		"-nodes",
		"-key",
		p("ca.key"),
		"-sha256",
		"-days",
		"2",
		"-subj",
		"/CN=DenteTestCA",
		"-out",
		p("ca.crt"),
	]);

	// Server cert
	run(["genrsa", "-out", p("server.key"), "2048"]);
	run([
		"req",
		"-new",
		"-key",
		p("server.key"),
		"-subj",
		"/CN=127.0.0.1",
		"-out",
		p("server.csr"),
	]);
	run([
		"x509",
		"-req",
		"-in",
		p("server.csr"),
		"-CA",
		p("ca.crt"),
		"-CAkey",
		p("ca.key"),
		"-CAcreateserial",
		"-out",
		p("server.crt"),
		"-days",
		"2",
		"-sha256",
		"-extfile",
		serverExt,
	]);

	// Valid client cert signed by CA
	run(["genrsa", "-out", p("client.key"), "2048"]);
	run([
		"req",
		"-new",
		"-key",
		p("client.key"),
		"-subj",
		"/CN=clinic-client",
		"-out",
		p("client.csr"),
	]);
	run([
		"x509",
		"-req",
		"-in",
		p("client.csr"),
		"-CA",
		p("ca.crt"),
		"-CAkey",
		p("ca.key"),
		"-CAcreateserial",
		"-out",
		p("client.crt"),
		"-days",
		"2",
		"-sha256",
		"-extfile",
		clientExt,
	]);

	// Untrusted client cert (self-signed, NOT signed by CA)
	run(["genrsa", "-out", p("wrong.key"), "2048"]);
	run([
		"req",
		"-x509",
		"-new",
		"-nodes",
		"-key",
		p("wrong.key"),
		"-sha256",
		"-days",
		"2",
		"-subj",
		"/CN=untrusted-client",
		"-out",
		p("wrong.crt"),
	]);

	return {
		tempDir,
		caCertPem: fs.readFileSync(p("ca.crt"), "utf8"),
		serverKeyPem: fs.readFileSync(p("server.key"), "utf8"),
		serverCertPem: fs.readFileSync(p("server.crt"), "utf8"),
		clientKeyPem: fs.readFileSync(p("client.key"), "utf8"),
		clientCertPem: fs.readFileSync(p("client.crt"), "utf8"),
		wrongClientKeyPem: fs.readFileSync(p("wrong.key"), "utf8"),
		wrongClientCertPem: fs.readFileSync(p("wrong.crt"), "utf8"),
		cleanup: () => {
			fs.rmSync(tempDir, { recursive: true, force: true });
		},
	};
}

function readHttpBody(req: http.IncomingMessage): Promise<Buffer> {
	return new Promise<Buffer>((resolve, reject) => {
		const chunks: Buffer[] = [];
		req.on("data", (chunk: Buffer) => chunks.push(chunk));
		req.on("end", () => resolve(Buffer.concat(chunks)));
		req.on("error", reject);
	});
}

function createSampleMixedVatReceipt(
	externalRequestId = "0194f000-0000-7000-8000-000000000001",
): CloudKktReceiptInput {
	return {
		organizationId: "org-test-clinic",
		externalRequestId,
		operationType: "income",
		taxSystem: "usn_income",
		companyInn: "7700000000",
		paymentPlace: "https://clinic.example.ru",
		customerContact: "patient@example.ru",
		tenders: {
			cashKopecks: 100_000n,
			cardKopecks: 22_000n,
			sbpKopecks: 0n,
			advanceKopecks: 10_500n,
			creditKopecks: 0n,
		},
		items: [
			{
				lineId: "l-med",
				name: "Консультация врача",
				unitPriceKopecks: 100_000n,
				quantity: 1n,
				vatRate: "none",
				isMedicalArt149: true,
				paymentSubject: "service",
				paymentMethod: "full_payment",
			},
			{
				lineId: "l-vat22",
				name: "Ирригатор домашний",
				unitPriceKopecks: 22_000n,
				quantity: 1n,
				vatRate: "vat22",
				paymentSubject: "commodity",
				paymentMethod: "full_payment",
			},
			{
				lineId: "l-vat5",
				name: "Зубная щётка",
				unitPriceKopecks: 10_500n,
				quantity: 1n,
				vatRate: "vat5",
				paymentSubject: "commodity",
				paymentMethod: "full_payment",
			},
		],
	};
}

test("OFD.ru Ferma: AuthToken cache, 401 refresh, Vat22/CalculatedVat22122, 409 idempotency, status (https://ofd.ru/baza-znaniy/api-servisa-ferma)", async () => {
	assert.throws(
		() => new OfdRuFermaAdapter({ login: "", password: "secret" }),
		OfdRuFermaConfigError,
	);
	assert.equal(mapVatRateToFermaVat("none"), "VatNo");
	assert.equal(mapVatRateToFermaVat("vat5"), "Vat5");
	assert.equal(mapVatRateToFermaVat("vat7_107"), "CalculatedVat7107");
	assert.equal(mapVatRateToFermaVat("vat22"), "Vat22");
	assert.equal(mapVatRateToFermaVat("vat22_122"), "CalculatedVat22122");

	let authCalls = 0;
	let receiptCalls = 0;
	let expireTokenOnNextReceipt = false;
	let simulateDuplicate = false;
	const capturedReceipts: Array<Record<string, unknown>> = [];

	const nowMs = Date.parse("2026-06-26T12:00:00Z");
	const server = http.createServer(async (req, res) => {
		const rawBody = await readHttpBody(req);
		const url = new URL(req.url ?? "/", "http://127.0.0.1");
		res.setHeader("Content-Type", "application/json");

		if (req.method === "POST" && url.pathname === "/api/Authorization/CreateAuthToken") {
			authCalls += 1;
			const creds = JSON.parse(rawBody.toString("utf8")) as {
				Login?: string;
				Password?: string;
			};
			assert.equal(creds.Login, "ferma-login");
			assert.equal(creds.Password, "ferma-pass");
			// Official Ferma response without trailing Z (parsed as UTC).
			res.writeHead(200).end(
				JSON.stringify({
					Status: "Success",
					Data: {
						AuthToken: `tok-${authCalls}`,
						ExpirationDateUtc: "2026-06-26T13:00:00",
					},
				}),
			);
			return;
		}

		if (req.method === "POST" && url.pathname === "/api/kkt/cloud/receipt") {
			receiptCalls += 1;
			const token = url.searchParams.get("AuthToken");
			if (expireTokenOnNextReceipt && token === "tok-1") {
				expireTokenOnNextReceipt = false;
				res.writeHead(401).end(
					JSON.stringify({
						Status: "Failed",
						Error: { Code: 1001, Message: "AuthToken expired" },
					}),
				);
				return;
			}
			const parsed = JSON.parse(rawBody.toString("utf8")) as Record<string, unknown>;
			capturedReceipts.push(parsed);
			if (simulateDuplicate) {
				simulateDuplicate = false;
				res.writeHead(409).end(
					JSON.stringify({
						Status: "Failed",
						Data: { ReceiptId: "ferma-rec-dup" },
						Error: { Code: 1018, Message: "Duplicate InvoiceId" },
					}),
				);
				return;
			}
			res.writeHead(200).end(
				JSON.stringify({
					Status: "Success",
					Data: {
						ReceiptId: "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
					},
				}),
			);
			return;
		}

		if (req.method === "POST" && url.pathname === "/api/kkt/cloud/status") {
			assert.equal(url.searchParams.get("AuthToken"), "tok-2");
			const parsed = JSON.parse(rawBody.toString("utf8")) as {
				Request?: { ReceiptId?: string };
			};
			assert.equal(parsed.Request?.ReceiptId, "a1b2c3d4-e5f6-7890-abcd-ef1234567890");
			res.writeHead(200).end(
				JSON.stringify({
					Status: "Success",
					Data: {
						StatusCode: 2,
						StatusName: "CONFIRMED",
						ReceiptId: "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
						Device: {
							FN: "9999078902001735",
							FDN: "78224",
							FPD: "1599519205",
							OfdReceiptUrl: "https://check-demo.ofd.ru/rec/9999078902001735/78224/1599519205",
						},
					},
				}),
			);
			return;
		}

		res.writeHead(404).end("{}");
	});

	await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
	const port = (server.address() as AddressInfo).port;
	try {
		const adapter = new OfdRuFermaAdapter({
			login: "ferma-login",
			password: "ferma-pass",
			baseUrl: `http://127.0.0.1:${port}`,
			clock: () => nowMs,
			transport: { allowTestLoopback: true },
		});

		// 1st + 2nd calls share cached token (authCalls remains 1).
		const first = await adapter.createReceipt(createSampleMixedVatReceipt("inv-1"));
		assert.equal(first.success, true);
		assert.equal(first.status, "pending");
		assert.equal(first.providerReceiptId, "a1b2c3d4-e5f6-7890-abcd-ef1234567890");
		const second = await adapter.createReceipt(createSampleMixedVatReceipt("inv-2"));
		assert.equal(second.success, true);
		assert.equal(authCalls, 1);

		const reqBody = capturedReceipts[0]?.Request as {
			Inn?: string;
			Type?: string;
			InvoiceId?: string;
			CustomerReceipt?: {
				TaxationSystem?: string;
				Items?: Array<{ Vat?: string; PaymentType?: number; PaymentMethod?: number }>;
				PaymentItems?: Array<{ PaymentType?: number; Sum?: number }>;
			};
		};
		assert.equal(reqBody.Inn, "7700000000");
		assert.equal(reqBody.Type, "Income");
		assert.equal(reqBody.InvoiceId, "inv-1");
		assert.equal(reqBody.CustomerReceipt?.TaxationSystem, "SimpleIn");
		assert.deepEqual(
			reqBody.CustomerReceipt?.Items?.map((i) => i.Vat),
			["VatNo", "Vat22", "Vat5"],
		);
		assert.deepEqual(reqBody.CustomerReceipt?.PaymentItems, [
			{ PaymentType: 0, Sum: 1000 },
			{ PaymentType: 1, Sum: 220 },
			{ PaymentType: 2, Sum: 105 },
		]);

		// 401 triggers cache invalidation + single refresh + retry.
		expireTokenOnNextReceipt = true;
		const refreshed = await adapter.createReceipt(createSampleMixedVatReceipt("inv-3"));
		assert.equal(refreshed.success, true);
		assert.equal(authCalls, 2);

		// 409 duplicate InvoiceId returns idempotent pending result.
		simulateDuplicate = true;
		const dup = await adapter.createReceipt(createSampleMixedVatReceipt("inv-3"));
		assert.equal(dup.success, true);
		assert.equal(dup.status, "pending");
		assert.equal(dup.idempotentDuplicate, true);
		assert.equal(dup.providerReceiptId, "ferma-rec-dup");

		// Status lookup parses Device.FN/FDN/FPD/OfdReceiptUrl.
		const st = await adapter.getReceiptStatus("a1b2c3d4-e5f6-7890-abcd-ef1234567890");
		assert.equal(st.status, "printed");
		assert.equal(st.fnSerial, "9999078902001735");
		assert.equal(st.fiscalDocumentNumber, "78224");
		assert.equal(st.fiscalSign, "1599519205");
		assert.equal(
			st.ofdReceiptUrl,
			"https://check-demo.ofd.ru/rec/9999078902001735/78224/1599519205",
		);
		assert.ok(receiptCalls >= 4);

		// SSRF guard blocks metadata host.
		const ssrfAdapter = new OfdRuFermaAdapter({
			login: "ferma-login",
			password: "ferma-pass",
			baseUrl: "http://169.254.169.254/latest/meta-data",
		});
		await assert.rejects(() => ssrfAdapter.createReceipt(createSampleMixedVatReceipt()), {
			code: "CLOUD_KKT_SSRF_BLOCKED",
		});

		// Unsupported vat12 rejected honestly.
		assert.throws(() => mapVatRateToFermaVat("vat12"), {
			code: "CLOUD_KKT_FISCAL_INVARIANT_ERROR",
		});

		// Shared Hamilton allocator preserves OfdRuFermaGatewayError subclass & provider message.
		await assert.rejects(
			() =>
				adapter.createReceipt({
					...createSampleMixedVatReceipt("inv-no-contact"),
					customerContact: "   ",
				}),
			(err: unknown) =>
				err instanceof OfdRuFermaGatewayError &&
				err.code === "CLOUD_KKT_FISCAL_INVARIANT_ERROR" &&
				err.statusCode === 400 &&
				err.message.includes("OFD.ru Ferma"),
		);

		// Edge cases: 0 items rejected; 100% discount balances to 0n (no bogus negative/drift); 1-kopeck remainder distributed cleanly.
		await assert.rejects(
			() =>
				adapter.createReceipt({
					...createSampleMixedVatReceipt("inv-zero-items"),
					items: [],
					tenders: { cashKopecks: 0n, cardKopecks: 0n, sbpKopecks: 0n, advanceKopecks: 0n, creditKopecks: 0n },
				}),
			(err: unknown) =>
				err instanceof OfdRuFermaGatewayError &&
				err.code === "CLOUD_KKT_FISCAL_INVARIANT_ERROR" &&
				err.statusCode === 400,
		);
		const fullDiscountRes = await adapter.createReceipt({
			...createSampleMixedVatReceipt("inv-full-discount"),
			globalDiscountKopecks: 132_500n,
			tenders: { cashKopecks: 0n, cardKopecks: 0n, sbpKopecks: 0n, advanceKopecks: 0n, creditKopecks: 0n },
		});
		assert.equal(fullDiscountRes.success, true);
		assert.equal(fullDiscountRes.totalNetKopecks, 0n);
		assert.equal(fullDiscountRes.withoutVatArt149Kopecks, 0n);
		const fullDiscSent = capturedReceipts[capturedReceipts.length - 1]?.Request as {
			CustomerReceipt?: { Items?: Array<{ Amount?: number }> };
		};
		assert.deepEqual(
			(fullDiscSent.CustomerReceipt?.Items ?? []).map((it) => it.Amount),
			[0, 0, 0],
		);
		const remRes = await adapter.createReceipt({
			organizationId: "org-test-clinic",
			externalRequestId: "inv-1kop-rem",
			operationType: "income",
			taxSystem: "usn_income",
			companyInn: "7700000000",
			customerContact: "patient@example.ru",
			globalDiscountKopecks: 100n,
			tenders: { cashKopecks: 200n, cardKopecks: 0n, sbpKopecks: 0n, advanceKopecks: 0n, creditKopecks: 0n },
			items: [
				{ lineId: "r1", name: "Услуга 1", unitPriceKopecks: 100n, quantity: 1n, vatRate: "none", isMedicalArt149: true },
				{ lineId: "r2", name: "Услуга 2", unitPriceKopecks: 100n, quantity: 1n, vatRate: "none", isMedicalArt149: true },
				{ lineId: "r3", name: "Услуга 3", unitPriceKopecks: 100n, quantity: 1n, vatRate: "none", isMedicalArt149: true },
			],
		});
		assert.equal(remRes.success, true);
		assert.equal(remRes.totalNetKopecks, 200n);
		const remSent = capturedReceipts[capturedReceipts.length - 1]?.Request as {
			CustomerReceipt?: { Items?: Array<{ Amount?: number }> };
		};
		const remSumKopecks = (remSent.CustomerReceipt?.Items ?? []).reduce(
			(acc, it) => acc + Math.round((it.Amount ?? 0) * 100),
			0,
		);
		assert.equal(remSumKopecks, 200);
	} finally {
		await new Promise<void>((resolve) => server.close(() => resolve()));
	}
});

test("OrangeData API v2: real mTLS client cert + RSA-SHA256 X-Signature + useTax20 + 409 + 202/200 status (https://github.com/orangedata-official)", async () => {
	assert.throws(
		() =>
			new OrangeDataAdapter({
				companyInn: "7725713770",
				clientCertPem: "",
				clientKeyPem: "",
				signaturePrivateKeyPem: "",
			}),
		OrangeDataConfigError,
	);
	assert.deepEqual(mapVatRateToOrangeDataTax("vat22"), {
		taxCode: 1,
		requiresUseTax20: false,
		omitTaxSum: false,
	});
	assert.deepEqual(mapVatRateToOrangeDataTax("vat20"), {
		taxCode: 1,
		requiresUseTax20: true,
		omitTaxSum: false,
	});
	assert.deepEqual(mapVatRateToOrangeDataTax("vat5"), {
		taxCode: 7,
		requiresUseTax20: false,
		omitTaxSum: false,
	});
	assert.deepEqual(mapVatRateToOrangeDataTax("none"), {
		taxCode: 6,
		requiresUseTax20: false,
		omitTaxSum: true,
	});

	const mtls = generateMtlsFixture();
	const sigKeys = crypto.generateKeyPairSync("rsa", {
		modulusLength: 2048,
		publicKeyEncoding: { type: "spki", format: "pem" },
		privateKeyEncoding: { type: "pkcs8", format: "pem" },
	});

	let statusMode: "pending" | "printed" = "pending";
	let nextPostStatus = 201;
	let verifiedSignatureCount = 0;
	let statusRequestCount = 0;
	const capturedPayloads: Array<Record<string, unknown>> = [];

	const server = https.createServer(
		{
			key: mtls.serverKeyPem,
			cert: mtls.serverCertPem,
			ca: mtls.caCertPem,
			requestCert: true,
			rejectUnauthorized: true,
		},
		async (req, res) => {
			const rawBody = await readHttpBody(req);
			if (req.method === "POST" && req.url === "/api/v2/documents/") {
				const sigHeader = req.headers["x-signature"];
				assert.equal(typeof sigHeader, "string", "X-Signature header is required");
				const isSigValid = crypto.verify(
					"RSA-SHA256",
					rawBody,
					sigKeys.publicKey,
					Buffer.from(String(sigHeader), "base64"),
				);
				assert.equal(isSigValid, true, "X-Signature must verify exact rawBody bytes");
				verifiedSignatureCount += 1;

				const parsed = JSON.parse(rawBody.toString("utf8")) as Record<string, unknown>;
				capturedPayloads.push(parsed);
				res.writeHead(nextPostStatus, { "Content-Type": "application/json" });
				if (nextPostStatus === 409) {
					res.end(JSON.stringify({ errors: ["Document already exists"] }));
				} else {
					res.end("");
				}
				return;
			}

			if (
				req.method === "GET" &&
				req.url?.startsWith("/api/v2/documents/7725713770/status/")
			) {
				statusRequestCount += 1;
				if (statusMode === "pending") {
					res.writeHead(202).end("");
					return;
				}
				res.writeHead(200, { "Content-Type": "application/json" }).end(
					JSON.stringify({
						id: "od-doc-1",
						fsNumber: "9999078900001341",
						documentNumber: 117,
						fp: "2364009522",
						processedAt: "2026-06-26T14:16:00",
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
		const adapter = new OrangeDataAdapter({
			companyInn: "7725713770",
			clientCertPem: mtls.clientCertPem,
			clientKeyPem: mtls.clientKeyPem,
			signaturePrivateKeyPem: sigKeys.privateKey,
			caCertPem: mtls.caCertPem,
			baseUrl: `https://127.0.0.1:${port}`,
			transport: { allowTestLoopback: true },
		});

		const created = await adapter.createReceipt({
			...createSampleMixedVatReceipt("od-doc-1"),
			companyInn: "7725713770",
		});
		assert.equal(created.success, true);
		assert.equal(created.status, "pending");
		assert.equal(verifiedSignatureCount, 1);

		const doc0 = capturedPayloads[0] as {
			useTax20?: boolean;
			content?: {
				positions?: Array<{ tax?: number; taxSum?: number }>;
				checkClose?: { payments?: Array<{ type?: number; amount?: number }> };
			};
		};
		assert.equal(doc0.useTax20, undefined);
		assert.deepEqual(
			doc0.content?.positions?.map((pos) => pos.tax),
			[6, 1, 7],
		);
		assert.equal(doc0.content?.positions?.[0]?.taxSum, undefined, "tax=6 omits taxSum");
		assert.ok(doc0.content?.positions?.[1]?.taxSum !== undefined, "tax=1 includes taxSum");
		assert.deepEqual(doc0.content?.checkClose?.payments, [
			{ type: 1, amount: 1000 },
			{ type: 2, amount: 220 },
			{ type: 14, amount: 105 },
		]);

		// Legacy VAT 20% sets root useTax20: true.
		await adapter.createReceipt({
			organizationId: "org-test-clinic",
			externalRequestId: "od-doc-20",
			operationType: "income_return",
			taxSystem: "osn",
			companyInn: "7725713770",
			customerContact: "patient@example.ru",
			tenders: {
				cashKopecks: 0n,
				cardKopecks: 12_000n,
				sbpKopecks: 0n,
				advanceKopecks: 0n,
				creditKopecks: 0n,
			},
			items: [
				{
					lineId: "l-20",
					name: "Возврат позиции 2025",
					unitPriceKopecks: 12_000n,
					quantity: 1n,
					vatRate: "vat20",
					paymentSubject: "commodity",
					paymentMethod: "full_payment",
				},
			],
		});
		assert.equal(capturedPayloads[1]?.useTax20, true);

		// Mixing vat20 and vat22 in one OrangeData document is rejected honestly.
		await assert.rejects(
			() =>
				adapter.createReceipt({
					organizationId: "org-test-clinic",
					externalRequestId: "od-doc-mix-err",
					operationType: "income",
					taxSystem: "osn",
					companyInn: "7725713770",
					customerContact: "patient@example.ru",
					tenders: {
						cashKopecks: 0n,
						cardKopecks: 24_200n,
						sbpKopecks: 0n,
						advanceKopecks: 0n,
						creditKopecks: 0n,
					},
					items: [
						{
							lineId: "a",
							name: "Товар 20%",
							unitPriceKopecks: 12_000n,
							quantity: 1n,
							vatRate: "vat20",
						},
						{
							lineId: "b",
							name: "Товар 22%",
							unitPriceKopecks: 12_200n,
							quantity: 1n,
							vatRate: "vat22",
						},
					],
				}),
			{ code: "CLOUD_KKT_FISCAL_INVARIANT_ERROR" },
		);

		// 409 Conflict treated as idempotent duplicate acceptance.
		nextPostStatus = 409;
		const dup = await adapter.createReceipt({
			...createSampleMixedVatReceipt("od-doc-1"),
			companyInn: "7725713770",
		});
		assert.equal(dup.success, true);
		assert.equal(dup.idempotentDuplicate, true);

		// Shared Hamilton allocator preserves OrangeDataGatewayError subclass & provider message.
		await assert.rejects(
			() =>
				adapter.createReceipt({
					...createSampleMixedVatReceipt("od-no-contact"),
					companyInn: "7725713770",
					customerContact: "",
				}),
			(err: unknown) =>
				err instanceof OrangeDataGatewayError &&
				err.code === "CLOUD_KKT_FISCAL_INVARIANT_ERROR" &&
				err.statusCode === 400 &&
				err.message.includes("OrangeData"),
		);

		// 202 Accepted -> pending, 200 OK -> printed.
		statusMode = "pending";
		assert.equal((await adapter.getReceiptStatus("od-doc-1")).status, "pending");
		statusMode = "printed";
		const printed = await adapter.getReceiptStatus("od-doc-1");
		assert.equal(printed.status, "printed");
		assert.equal(printed.fnSerial, "9999078900001341");
		assert.equal(printed.fiscalDocumentNumber, "117");
		assert.equal(printed.fiscalSign, "2364009522");

		// Invalid PEM and expired client cert MUST fail closed with OrangeDataConfigError (no key leakage).
		assert.throws(
			() =>
				new OrangeDataAdapter({
					companyInn: "7725713770",
					clientCertPem: "NOT-A-CERT",
					clientKeyPem: mtls.clientKeyPem,
					signaturePrivateKeyPem: sigKeys.privateKey,
				}),
			(err: unknown) =>
				err instanceof OrangeDataConfigError &&
				!err.message.includes("PRIVATE KEY"),
		);
		assert.throws(
			() =>
				new OrangeDataAdapter({
					companyInn: "7725713770",
					clientCertPem: mtls.clientCertPem,
					clientKeyPem: mtls.clientKeyPem,
					signaturePrivateKeyPem: sigKeys.privateKey,
					clock: () => Date.now() + 10 * 24 * 60 * 60 * 1000,
				}),
			(err: unknown) =>
				err instanceof OrangeDataConfigError &&
				err.message.includes("истёк") &&
				!err.message.includes("PRIVATE KEY"),
		);

		// Untrusted client cert MUST fail mTLS handshake.
		const badClientAdapter = new OrangeDataAdapter({
			companyInn: "7725713770",
			clientCertPem: mtls.wrongClientCertPem,
			clientKeyPem: mtls.wrongClientKeyPem,
			signaturePrivateKeyPem: sigKeys.privateKey,
			caCertPem: mtls.caCertPem,
			baseUrl: `https://127.0.0.1:${port}`,
			transport: { allowTestLoopback: true },
		});
		const probeBad = await badClientAdapter.healthProbe();
		assert.equal(probeBad.ok, false);

		// Proactive X.509 certificate expiry warning (<= 30 days) vs healthy (> 30 days) vs expired.
		const certValidToMs = Date.parse(new crypto.X509Certificate(mtls.clientCertPem).validTo);
		const msPerDay = 86_400_000;
		const soonAdapter = new OrangeDataAdapter({
			companyInn: "7725713770",
			clientCertPem: mtls.clientCertPem,
			clientKeyPem: mtls.clientKeyPem,
			signaturePrivateKeyPem: sigKeys.privateKey,
			caCertPem: mtls.caCertPem,
			baseUrl: `https://127.0.0.1:${port}`,
			clock: () => certValidToMs - 10 * msPerDay,
			transport: { allowTestLoopback: true },
		});
		const probeSoon = await soonAdapter.healthProbe();
		assert.equal(probeSoon.ok, true);
		assert.equal(probeSoon.certDaysRemaining, 10);
		assert.equal(probeSoon.certExpiresAt, new Date(certValidToMs).toISOString());
		assert.ok(probeSoon.warningRu?.includes("10 дней"));
		assert.ok(probeSoon.humanMessageRu.includes("10 дней"));

		const healthyAdapter = new OrangeDataAdapter({
			companyInn: "7725713770",
			clientCertPem: mtls.clientCertPem,
			clientKeyPem: mtls.clientKeyPem,
			signaturePrivateKeyPem: sigKeys.privateKey,
			caCertPem: mtls.caCertPem,
			baseUrl: `https://127.0.0.1:${port}`,
			clock: () => certValidToMs - 90 * msPerDay,
			transport: { allowTestLoopback: true },
		});
		const probeHealthy = await healthyAdapter.healthProbe();
		assert.equal(probeHealthy.ok, true);
		assert.equal(probeHealthy.certDaysRemaining, 90);
		assert.equal(probeHealthy.warningRu, undefined);
		assert.equal(probeHealthy.humanMessageRu, "Связь и клиентский сертификат OrangeData проверены.");

		let mutableClockMs = certValidToMs - 5 * msPerDay;
		const expiringMidRunAdapter = new OrangeDataAdapter({
			companyInn: "7725713770",
			clientCertPem: mtls.clientCertPem,
			clientKeyPem: mtls.clientKeyPem,
			signaturePrivateKeyPem: sigKeys.privateKey,
			caCertPem: mtls.caCertPem,
			baseUrl: `https://127.0.0.1:${port}`,
			clock: () => mutableClockMs,
			transport: { allowTestLoopback: true },
		});
		mutableClockMs = certValidToMs + 1000;
		const statusCallsBeforeExpired = statusRequestCount;
		const probeExpired = await expiringMidRunAdapter.healthProbe();
		assert.equal(probeExpired.ok, false);
		assert.equal(probeExpired.errorCode, "CERT_EXPIRED");
		assert.ok(probeExpired.warningRu?.includes("истёк"));
		assert.equal(statusRequestCount, statusCallsBeforeExpired);

		// Plain HTTP URL rejected even on loopback.
		const httpAdapter = new OrangeDataAdapter({
			companyInn: "7725713770",
			clientCertPem: mtls.clientCertPem,
			clientKeyPem: mtls.clientKeyPem,
			signaturePrivateKeyPem: sigKeys.privateKey,
			baseUrl: `http://127.0.0.1:${port}`,
			transport: { allowTestLoopback: true },
		});
		await assert.rejects(
			() => httpAdapter.createReceipt(createSampleMixedVatReceipt("od-http")),
			{ code: "CLOUD_KKT_SSRF_BLOCKED" },
		);
	} finally {
		await new Promise<void>((resolve) => server.close(() => resolve()));
		mtls.cleanup();
	}
});

test("Evotor Cloud & MobCashier: honest read-only vs preorder contract (https://developers.evotor.ru)", async () => {
	assert.equal(mapVatRateToEvotorTax("none"), "NO_VAT");
	assert.equal(mapVatRateToEvotorTax("vat5"), "VAT_5");
	assert.equal(mapVatRateToEvotorTax("vat22"), "VAT_22");
	assert.equal(mapVatRateToEvotorTax("vat22_122"), "VAT_22_122");

	let lastHeaders: http.IncomingHttpHeaders = {};
	let deletedOrderIds: string[] = [];

	const server = http.createServer(async (req, res) => {
		lastHeaders = req.headers;
		const rawBody = await readHttpBody(req);
		const url = new URL(req.url ?? "/", "http://127.0.0.1");
		res.setHeader("Content-Type", "application/json");

		if (req.method === "POST" && url.pathname === "/api/v1/orders/create") {
			const payload = JSON.parse(rawBody.toString("utf8")) as {
				receipt_uuid?: string;
				operation_type?: string;
				positions?: Array<{ tax?: string; settlement_method_type?: string }>;
			};
			assert.equal(payload.receipt_uuid, "ev-1");
			assert.equal(payload.operation_type, "SELL");
			assert.deepEqual(
				payload.positions?.map((p) => p.tax),
				["NO_VAT", "VAT_22", "VAT_5"],
			);
			assert.deepEqual(
				payload.positions?.map((p) => p.settlement_method_type),
				["FULL", "FULL", "FULL"],
			);
			res.writeHead(200).end(JSON.stringify({ order_id: "ev-order-42" }));
			return;
		}
		if (req.method === "GET" && url.pathname === "/api/v1/orders/get") {
			res.writeHead(200).end(
				JSON.stringify([{ order_id: "ev-order-42", status: "CREATED" }]),
			);
			return;
		}
		if (req.method === "DELETE" && url.pathname === "/api/v1/orders/delete") {
			const payload = JSON.parse(rawBody.toString("utf8")) as { order_ids?: string[] };
			deletedOrderIds = payload.order_ids ?? [];
			res.writeHead(200).end("{}");
			return;
		}
		if (
			req.method === "GET" &&
			url.pathname === "/api/v1/inventories/stores/store-1/documents" &&
			url.searchParams.get("type") === "SELL"
		) {
			res.writeHead(200).end(
				JSON.stringify({
					items: [
						{
							uuid: "doc-sell-1",
							fnNumber: "9999000011112222",
							number: "44",
							fiscalSign: "99887766",
							closeDate: "2026-06-26T10:00:00.000+0000",
						},
					],
				}),
			);
			return;
		}
		if (req.method === "GET" && url.pathname === "/stores") {
			res.writeHead(200).end(JSON.stringify([{ uuid: "store-1" }]));
			return;
		}
		res.writeHead(404).end("{}");
	});

	await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
	const port = (server.address() as AddressInfo).port;
	try {
		// 1. inventory_readonly honestly refuses createReceipt.
		const readonlyAdapter = new EvotorCloudAdapter({
			mode: "inventory_readonly",
			cloudToken: "ev-cloud-tok",
			storeUuid: "store-1",
			cloudBaseUrl: `http://127.0.0.1:${port}`,
			transport: { allowTestLoopback: true },
		});
		await assert.rejects(
			() => readonlyAdapter.createReceipt(createSampleMixedVatReceipt("ev-ro-1")),
			EvotorCloudConfigError,
		);
		const docStatus = await readonlyAdapter.getReceiptStatus("doc-sell-1");
		assert.equal(docStatus.status, "printed");
		assert.equal(lastHeaders["x-authorization"], "ev-cloud-tok");
		assert.equal(lastHeaders.accept, "application/vnd.evotor.v2+json");
		assert.equal((await readonlyAdapter.healthProbe()).ok, true);

		// 2. mobcashier_preorder creates pending preorder (never fake "printed").
		const mobAdapter = new EvotorCloudAdapter({
			mode: "mobcashier_preorder",
			mobCashierToken: "mob-jwt",
			androidId: "INTEGRATION-7700000000",
			mobCashierBaseUrl: `http://127.0.0.1:${port}`,
			transport: { allowTestLoopback: true },
		});
		const preorder = await mobAdapter.createReceipt(createSampleMixedVatReceipt("ev-1"));
		assert.equal(preorder.success, true);
		assert.equal(preorder.status, "pending");
		assert.equal(preorder.preorderOnly, true);
		assert.equal(preorder.providerReceiptId, "ev-order-42");
		assert.equal(lastHeaders.authorization, "Bearer mob-jwt");
		assert.equal(lastHeaders.androidid, "INTEGRATION-7700000000");

		assert.equal((await mobAdapter.getReceiptStatus("ev-order-42")).status, "pending");
		assert.equal(await mobAdapter.deletePreorders(["ev-order-42"]), true);
		assert.deepEqual(deletedOrderIds, ["ev-order-42"]);

		// Return operation honestly rejected on mobcashier preorder API.
		await assert.rejects(
			() =>
				mobAdapter.createReceipt({
					...createSampleMixedVatReceipt("ev-ret-1"),
					operationType: "income_return",
				}),
			EvotorCloudConfigError,
		);
	} finally {
		await new Promise<void>((resolve) => server.close(() => resolve()));
	}
});

test("End-to-end wiring: cloudKktProviderCodeSchema, createCloudKktAdapter, CloudKktGatewayError hierarchy, dispatchCloudOrMiddlewareReceipt", async () => {
	assert.equal(cloudKktProviderCodeSchema.parse("ofd_ru_ferma"), "ofd_ru_ferma");
	assert.equal(cloudKktProviderCodeSchema.parse("orange_data"), "orange_data");
	assert.equal(cloudKktProviderCodeSchema.parse("evotor_cloud"), "evotor_cloud");

	// All 3 adapter error classes must inherit CloudKktGatewayError so Fastify routes preserve HTTP 400/403/501.
	assert.ok(new OfdRuFermaConfigError("x") instanceof CloudKktGatewayError);
	assert.ok(new OrangeDataConfigError("x") instanceof CloudKktGatewayError);
	assert.ok(new EvotorCloudConfigError("x") instanceof CloudKktGatewayError);

	const fermaInstance = createCloudKktAdapter({
		providerCode: "ofd_ru_ferma",
		login: "l",
		password: "p",
	});
	assert.ok(fermaInstance instanceof OfdRuFermaAdapter);

	const evotorInstance = createCloudKktAdapter({
		providerCode: "evotor_cloud",
		mode: "inventory_readonly",
		cloudToken: "tok",
		storeUuid: "store-1",
	});
	assert.ok(evotorInstance instanceof EvotorCloudAdapter);

	const buildReceipt = (vatRates: readonly ("vat_none" | "vat_20" | "vat_22")[]) =>
		FiscalReceiptFactory.buildFfd12Receipt({
			patientId: "11111111-1111-1111-1111-111111111111",
			operationType: "income",
			taxationSystem: "osn",
			cashierFullName: "Кассир",
			cashKopecks: 0,
			electronicCardKopecks: vatRates.length * 10_000,
			sbpKopecks: 0,
			prepaidKopecks: 0,
			creditKopecks: 0,
			totalKopecks: vatRates.length * 10_000,
			taxDeductionSummaryCode: "code_1_standard",
			isCorrection: false,
			addendumConfirmed: false,
			items: vatRates.map((vatRate, idx) => ({
				name: `Позиция ${idx + 1}`,
				priceKopecks: 10_000,
				quantity: 1,
				amountKopecks: 10_000,
				method: "full_payment" as const,
				subject: "service" as const,
				vatRate,
				measure: "piece" as const,
				taxDeductionCode: "code_1_standard" as const,
				medicalServiceCode804n: "B01.065.001",
				isUpsell: false,
				requiresAddendum: false,
				addendumConfirmed: false,
			})),
		});

	// Evotor direct receipt dispatch MUST remain fail-closed with UNSUPPORTED_PROVIDER_PROTOCOL.
	for (const provider of ["evotor", "evotor_cloud"] as const) {
		const res = await dispatchCloudOrMiddlewareReceipt(buildReceipt(["vat_none"]), {
			provider,
			baseUrl: "http://127.0.0.1:9",
			organizationId: "org-test",
			companyInn: "7707083893",
			externalRequestId: "0194f000-0000-7000-8000-000000000101",
			allowTestLoopback: true,
		});
		assert.equal(res.success, false);
		assert.equal(res.errorCode, "UNSUPPORTED_PROVIDER_PROTOCOL");
		assert.match(res.errorMessage ?? "", /Мобильный кассир|kkmserver/);
	}

	// Missing credentials for ofd_ferma and orange_data fail closed with CLOUD_KKT_NOT_CONFIGURED.
	const missingFerma = await dispatchCloudOrMiddlewareReceipt(buildReceipt(["vat_none"]), {
		provider: "ofd_ferma",
		baseUrl: "http://127.0.0.1:9",
		organizationId: "org-test",
		companyInn: "7707083893",
		externalRequestId: "0194f000-0000-7000-8000-000000000102",
		allowTestLoopback: true,
	});
	assert.equal(missingFerma.success, false);
	assert.equal(missingFerma.errorCode, "CLOUD_KKT_NOT_CONFIGURED");

	const missingOd = await dispatchCloudOrMiddlewareReceipt(buildReceipt(["vat_none"]), {
		provider: "orange_data",
		baseUrl: "https://127.0.0.1:9",
		organizationId: "org-test",
		companyInn: "7707083893",
		externalRequestId: "0194f000-0000-7000-8000-000000000103",
		allowTestLoopback: true,
	});
	assert.equal(missingOd.success, false);
	assert.equal(missingOd.errorCode, "CLOUD_KKT_NOT_CONFIGURED");

	// OFD.ru Ferma loopback through dispatchCloudOrMiddlewareReceipt: pending -> polled printed vs still pending.
	let fermaStatusMode: "confirmed" | "queued" = "confirmed";
	const fermaServer = http.createServer(async (req, res) => {
		await readHttpBody(req);
		const url = new URL(req.url ?? "/", "http://127.0.0.1");
		res.setHeader("Content-Type", "application/json");
		if (url.pathname === "/api/Authorization/CreateAuthToken") {
			res.writeHead(200).end(
				JSON.stringify({
					Status: "Success",
					Data: { AuthToken: "ferma-tok-e2e", ExpirationDateUtc: "2030-01-01T00:00:00" },
				}),
			);
			return;
		}
		if (url.pathname === "/api/kkt/cloud/receipt") {
			res.writeHead(200).end(
				JSON.stringify({
					Status: "Success",
					Data: { ReceiptId: "ferma-e2e-rcpt-1" },
				}),
			);
			return;
		}
		if (url.pathname === "/api/kkt/cloud/status") {
			if (fermaStatusMode === "queued") {
				res.writeHead(200).end(
					JSON.stringify({
						Status: "Success",
						Data: { StatusCode: 0, StatusName: "NEW", ReceiptId: "ferma-e2e-rcpt-1" },
					}),
				);
				return;
			}
			res.writeHead(200).end(
				JSON.stringify({
					Status: "Success",
					Data: {
						StatusCode: 2,
						StatusName: "CONFIRMED",
						ReceiptId: "ferma-e2e-rcpt-1",
						Device: { FN: "9999078902001735", FDN: "881", FPD: "1122334455" },
					},
				}),
			);
			return;
		}
		res.writeHead(404).end("{}");
	});
	await new Promise<void>((resolve) => fermaServer.listen(0, "127.0.0.1", resolve));
	const fermaPort = (fermaServer.address() as AddressInfo).port;
	try {
		fermaStatusMode = "confirmed";
		const printed = await dispatchCloudOrMiddlewareReceipt(buildReceipt(["vat_22"]), {
			provider: "ofd_ferma",
			baseUrl: `http://127.0.0.1:${fermaPort}`,
			organizationId: "org-e2e",
			companyInn: "7707083893",
			companyEmail: "checks@e2e-dental.ru",
			login: "ferma-user",
			password: "ferma-password",
			externalRequestId: "0194f000-0000-7000-8000-000000000104",
			allowTestLoopback: true,
		});
		assert.equal(printed.success, true);
		assert.equal(printed.status, "printed");
		assert.equal(printed.fnSerial, "9999078902001735");
		assert.equal(printed.fiscalDocumentNumber, "881");
		assert.equal(printed.fiscalSign, "1122334455");

		fermaStatusMode = "queued";
		const pending = await dispatchCloudOrMiddlewareReceipt(buildReceipt(["vat_22"]), {
			provider: "ofd_ru_ferma",
			baseUrl: `http://127.0.0.1:${fermaPort}`,
			organizationId: "org-e2e",
			companyInn: "7707083893",
			companyEmail: "checks@e2e-dental.ru",
			login: "ferma-user",
			password: "ferma-password",
			externalRequestId: "0194f000-0000-7000-8000-000000000105",
			allowTestLoopback: true,
		});
		assert.equal(pending.success, false);
		assert.equal(pending.status, "hardware_offline");
		assert.equal(pending.errorCode, "OFD_RU_FERMA_PENDING");
	} finally {
		await new Promise<void>((resolve) => fermaServer.close(() => resolve()));
	}

	// OrangeData mTLS loopback through dispatchCloudOrMiddlewareReceipt + createCloudKktAdapter.
	const mtls = generateMtlsFixture();
	const sigKeys = crypto.generateKeyPairSync("rsa", {
		modulusLength: 2048,
		publicKeyEncoding: { type: "spki", format: "pem" },
		privateKeyEncoding: { type: "pkcs8", format: "pem" },
	});
	let odStatusMode: "pending" | "printed" = "pending";
	const odServer = https.createServer(
		{
			key: mtls.serverKeyPem,
			cert: mtls.serverCertPem,
			ca: mtls.caCertPem,
			requestCert: true,
			rejectUnauthorized: true,
		},
		async (req, res) => {
			await readHttpBody(req);
			if (req.method === "POST" && req.url === "/api/v2/documents/") {
				res.writeHead(201).end("");
				return;
			}
			if (req.method === "GET" && req.url?.startsWith("/api/v2/documents/7725713770/status/")) {
				if (odStatusMode === "pending") {
					res.writeHead(202).end("");
					return;
				}
				res.writeHead(200, { "Content-Type": "application/json" }).end(
					JSON.stringify({
						fsNumber: "9999078900001341",
						documentNumber: 205,
						fp: "5544332211",
					}),
				);
				return;
			}
			res.writeHead(404).end("{}");
		},
	);
	await new Promise<void>((resolve) => odServer.listen(0, "127.0.0.1", resolve));
	const odPort = (odServer.address() as AddressInfo).port;
	try {
		const odInstance = createCloudKktAdapter({
			providerCode: "orange_data",
			companyInn: "7725713770",
			clientCertPem: mtls.clientCertPem,
			clientKeyPem: mtls.clientKeyPem,
			signaturePrivateKeyPem: sigKeys.privateKey,
			caCertPem: mtls.caCertPem,
			baseUrl: `https://127.0.0.1:${odPort}`,
			transport: { allowTestLoopback: true },
		});
		assert.ok(odInstance instanceof OrangeDataAdapter);

		odStatusMode = "pending";
		const odPending = await dispatchCloudOrMiddlewareReceipt(buildReceipt(["vat_22"]), {
			provider: "orange_data",
			baseUrl: `https://127.0.0.1:${odPort}`,
			organizationId: "org-e2e",
			companyInn: "7725713770",
			companyEmail: "checks@e2e-dental.ru",
			clientCertPem: mtls.clientCertPem,
			clientKeyPem: mtls.clientKeyPem,
			signaturePrivateKeyPem: sigKeys.privateKey,
			caCertPem: mtls.caCertPem,
			externalRequestId: "0194f000-0000-7000-8000-000000000106",
			allowTestLoopback: true,
		});
		assert.equal(odPending.success, false);
		assert.equal(odPending.status, "hardware_offline");
		assert.equal(odPending.errorCode, "ORANGE_DATA_PENDING");

		odStatusMode = "printed";
		const odPrinted = await dispatchCloudOrMiddlewareReceipt(buildReceipt(["vat_22"]), {
			provider: "orange_data",
			baseUrl: `https://127.0.0.1:${odPort}`,
			organizationId: "org-e2e",
			companyInn: "7725713770",
			companyEmail: "checks@e2e-dental.ru",
			clientCertPem: mtls.clientCertPem,
			clientKeyPem: mtls.clientKeyPem,
			signaturePrivateKeyPem: sigKeys.privateKey,
			caCertPem: mtls.caCertPem,
			externalRequestId: "0194f000-0000-7000-8000-000000000107",
			allowTestLoopback: true,
		});
		assert.equal(odPrinted.success, true);
		assert.equal(odPrinted.status, "printed");
		assert.equal(odPrinted.fiscalDocumentNumber, "205");

		// Mixing vat20 and vat22 preserves CLOUD_KKT_FISCAL_INVARIANT_ERROR (not flattened to network error).
		const odMix = await dispatchCloudOrMiddlewareReceipt(buildReceipt(["vat_20", "vat_22"]), {
			provider: "orange_data",
			baseUrl: `https://127.0.0.1:${odPort}`,
			organizationId: "org-e2e",
			companyInn: "7725713770",
			companyEmail: "checks@e2e-dental.ru",
			clientCertPem: mtls.clientCertPem,
			clientKeyPem: mtls.clientKeyPem,
			signaturePrivateKeyPem: sigKeys.privateKey,
			caCertPem: mtls.caCertPem,
			externalRequestId: "0194f000-0000-7000-8000-000000000108",
			allowTestLoopback: true,
		});
		assert.equal(odMix.success, false);
		assert.equal(odMix.errorCode, "CLOUD_KKT_FISCAL_INVARIANT_ERROR");
	} finally {
		await new Promise<void>((resolve) => odServer.close(() => resolve()));
		mtls.cleanup();
	}
});
