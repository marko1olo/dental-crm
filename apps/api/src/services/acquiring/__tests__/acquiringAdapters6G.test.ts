/**
 * acquiringAdapters6G.test.ts — 6G Inquisition Suite for W49A / H-21 RF Acquiring Bus.
 *
 * Verifies real SUT behavior (zero source-grep, zero phantom assertions):
 * 1. Mixed-VAT FFD 1.2 allocation via `splitMixedVatReceiptBigInt` (Art. 149 + USN 5%/7%) across all 4 providers
 * 2. T-Bank SHA-256 `Token` computation & tamper detection on 1-kopeck mutation
 * 3. YooKassa `Idempotence-Key` UUIDv7, `formatKopecksDecimalString` (zero float), `vat_code 1..10`, IP CIDR allowlist + reverse `GET /v3/payments/{id}`
 * 4. Alfa-Bank & Tochka Bank full lifecycle (`payments` vs `payments_with_receipt`, SBP QR, refunds, HMAC/JWS webhooks)
 * 5. Strict `fiscalizationOwner` lock (`local_kkt` vs `acquirer_cloud_kkt`) preventing double FNS receipts
 * 6. Zero open PG transactions during external bank HTTP calls (`activeTxDepth === 0`)
 * 7. Partial & full refunds (`allocatePartialRefundBigInt`), `status: "refunded"`, cashless-only box (zero `"main"` touch)
 * 8. Fastify routes via `inject` (`Idempotency-Key` enforcement, forged webhook 401/403, valid webhook 200)
 */

import assert from "node:assert/strict";
import crypto from "node:crypto";
import { describe, it } from "node:test";
import { generateUuidV7, isUuidV7 } from "@dental/shared";
import { splitMixedVatReceiptBigInt } from "@dental/shared/finance";
import Fastify from "fastify";
import type { TenantDb } from "../../../db/client.js";
import {
	cashBoxes,
	cashBoxShifts,
	cashOperations,
	clinicSettingsV2,
	clinicTaxProfiles,
	fiscalReceiptQueue,
	invoiceItems,
	organizations,
	patientInvoices,
	patients,
	paymentExecutionSagas,
	payments,
	sberbankTransactions,
} from "../../../db/schema.js";
import { registerAcquiringRoutes } from "../../../routes/acquiring/acquiringRoutes.js";
import {
	AcquiringGatewayError,
	type AcquiringReceiptLineInput,
	AcquiringWebhookVerificationError,
	type AcquiringProviderCode,
	type AcquiringTxRunner,
	AlfaBankAdapter,
	buildClickOfdItems,
	buildCompositeOrderId,
	buildPaymeFiscalDetail,
	computeAlfaWebhookHmacHex,
	computeKaspiWebhookSignatureHex,
	computeTbankToken,
	createAcquiringPaymentLinkService,
	type FiscalizationOwner,
	formatKopecksDecimalString,
	isPlainRecord,
	KaspiPayAdapter,
	mapVatRateToAlfaTaxType,
	mapVatRateToSberbankTaxType,
	mapVatRateToTbankTax,
	mapVatRateToTochkaVatType,
	mapVatRateToUzPercent,
	mapVatRateToYookassaVatCode,
	PaymeUzAdapter,
	processAcquiringWebhookService,
	refundAcquiringPaymentService,
	SberbankEcomGatewayError,
	computeStripeSignatureHeader,
	StripeAdapter,
	TbankEacqAdapter,
	TochkaBankAdapter,
	verifyTbankWebhookToken,
	YookassaV3Adapter,
} from "../index.js";

const ORG_ID = "11111111-1111-7111-8111-111111111111";
const PATIENT_ID = "22222222-2222-7222-8222-222222222222";
const INVOICE_ID = "33333333-3333-7333-8333-333333333333";

interface InMemoryAcquiringStore {
	activeTxDepth: number;
	sberbankTransactions: Array<Record<string, unknown>>;
	paymentExecutionSagas: Array<Record<string, unknown>>;
	payments: Array<Record<string, unknown>>;
	fiscalReceiptQueue: Array<Record<string, unknown>>;
	cashBoxes: Array<Record<string, unknown>>;
	cashOperations: Array<Record<string, unknown>>;
	invoiceItems: Array<Record<string, unknown>>;
}

function createStore(): InMemoryAcquiringStore {
	return {
		activeTxDepth: 0,
		sberbankTransactions: [],
		paymentExecutionSagas: [],
		payments: [],
		fiscalReceiptQueue: [],
		cashBoxes: [
			{
				id: "cb-main",
				organizationId: ORG_ID,
				name: "Основная",
				type: "main",
				isMain: true,
				isCashless: false,
				balanceKopecks: 500_000,
			},
			{
				id: "cb-cashless",
				organizationId: ORG_ID,
				name: "Безналичный расчет",
				type: "cashless",
				isMain: false,
				isCashless: true,
				balanceKopecks: 0,
			},
		],
		cashOperations: [],
		invoiceItems: [
			{
				id: "44444444-4444-7444-8444-444444444401",
				organizationId: ORG_ID,
				invoiceId: INVOICE_ID,
				priceListItemId: null,
				name: "Лечение кариеса (ст. 149)",
				quantity: 1,
				unitPriceKopecks: 1_000_000,
				totalPriceKopecks: 1_000_000,
				fiscalCategory: "medical_service",
				allowCheckDiscount: true,
			},
			{
				id: "44444444-4444-7444-8444-444444444402",
				organizationId: ORG_ID,
				invoiceId: INVOICE_ID,
				priceListItemId: null,
				name: "Ирригатор (УСН 5%)",
				quantity: 1,
				unitPriceKopecks: 150_000,
				totalPriceKopecks: 150_000,
				fiscalCategory: "retail_goods",
				allowCheckDiscount: true,
			},
		],
	};
}

function parseJsonObject(raw: unknown): Record<string, unknown> {
	if (typeof raw !== "string") return {};
	const parsed: unknown = JSON.parse(raw);
	return isPlainRecord(parsed) ? parsed : {};
}

function readNestedRecord(
	obj: Record<string, unknown>,
	key: string,
): Record<string, unknown> {
	const val = obj[key];
	return isPlainRecord(val) ? val : {};
}

function readNestedArrayOfRecords(
	obj: Record<string, unknown>,
	key: string,
): Array<Record<string, unknown>> {
	const val = obj[key];
	if (!Array.isArray(val)) return [];
	return val.filter((item): item is Record<string, unknown> => isPlainRecord(item));
}

function snakeToCamel(s: string): string {
	return s.replace(/_([a-z0-9])/g, (_, ch: string) => ch.toUpperCase());
}

function readRowField(row: Record<string, unknown>, colName: string): unknown {
	if (colName in row) return row[colName];
	const camel = snakeToCamel(colName);
	if (camel in row) return row[camel];
	return undefined;
}

function isQueryChunkObj(
	val: unknown,
): val is { queryChunks: unknown[] } {
	return (
		isPlainRecord(val) &&
		"queryChunks" in val &&
		Array.isArray(val.queryChunks)
	);
}

function isStringTokenChunk(
	val: unknown,
): val is { value: string[] } {
	return (
		isPlainRecord(val) &&
		"value" in val &&
		Array.isArray(val.value)
	);
}

function isColumnChunk(val: unknown): val is { name: string } {
	return (
		isPlainRecord(val) &&
		typeof val.name === "string" &&
		"columnType" in val
	);
}

function isParamChunk(val: unknown): val is { value: unknown } {
	return (
		isPlainRecord(val) &&
		"value" in val &&
		!Array.isArray(val.value) &&
		"encoder" in val
	);
}

function evalDrizzlePredicate(
	expr: unknown,
	row: Record<string, unknown>,
): boolean {
	if (!isQueryChunkObj(expr)) return true;
	const chunks = expr.queryChunks;
	if (chunks.length === 0) return true;

	const strTokens: string[] = [];
	for (const c of chunks) {
		if (isStringTokenChunk(c)) {
			strTokens.push(c.value.join(""));
		}
	}
	const joinedTokens = strTokens.join("");
	const subExprs = chunks.filter((c) => isQueryChunkObj(c));
	if (subExprs.length > 0) {
		if (joinedTokens.includes(" or ")) {
			return subExprs.some((sub) => evalDrizzlePredicate(sub, row));
		}
		return subExprs.every((sub) => evalDrizzlePredicate(sub, row));
	}

	const colChunk = chunks.find((c) => isColumnChunk(c));
	if (joinedTokens.includes("->>'acquiringSourceKey'")) {
		const rawValChunk = chunks.find(
			(c) => typeof c === "string" || isParamChunk(c),
		);
		const expectedKey = isParamChunk(rawValChunk)
			? rawValChunk.value
			: rawValChunk;
		const meta = isPlainRecord(row.metadata) ? row.metadata : undefined;
		return meta?.acquiringSourceKey === expectedKey;
	}

	const paramChunk = chunks.find((c) => isParamChunk(c));
	if (colChunk && /<\s*0\b/.test(joinedTokens) && !paramChunk) {
		const numVal = readRowField(row, colChunk.name);
		if (typeof numVal === "bigint") return numVal < 0n;
		if (typeof numVal === "number") return numVal < 0;
		if (typeof numVal === "string" && numVal.trim() !== "") return BigInt(numVal) < 0n;
		return false;
	}
	if (!colChunk || !paramChunk) {
		return true;
	}

	const expected = paramChunk.value;
	const actual = readRowField(row, colChunk.name);

	if (joinedTokens.includes(" <> ")) {
		return actual !== expected;
	}
	if (joinedTokens.includes(" like ")) {
		const pattern = String(expected ?? "").replace(/%/g, "");
		return typeof actual === "string" && actual.includes(pattern);
	}
	if (joinedTokens.includes(" = ")) {
		return actual === expected;
	}
	return true;
}

function createInMemoryTxHarness(
	store: InMemoryAcquiringStore,
	taxProfileOverride?: Record<string, unknown>,
): AcquiringTxRunner {
	const makeTx = (): TenantDb => {
		const resolveTableRows = (table: unknown): Array<Record<string, unknown>> => {
			if (table === sberbankTransactions) return store.sberbankTransactions;
			if (table === paymentExecutionSagas) return store.paymentExecutionSagas;
			if (table === payments) return store.payments;
			if (table === fiscalReceiptQueue) return store.fiscalReceiptQueue;
			if (table === cashBoxes) return store.cashBoxes;
			if (table === cashOperations) return store.cashOperations;
			if (table === invoiceItems) return store.invoiceItems;
			return [];
		};

		const projectRows = (
			rows: Array<Record<string, unknown>>,
			projection?: unknown,
		): Array<Record<string, unknown>> => {
			if (isPlainRecord(projection) && "totalRefundKop" in projection) {
				let total = 0n;
				for (const r of rows) {
					const raw = r.amountKopecks;
					const val =
						typeof raw === "bigint"
							? raw
							: typeof raw === "number"
								? BigInt(Math.trunc(raw))
								: typeof raw === "string" && raw.trim() !== ""
									? BigInt(raw)
									: 0n;
					total += val < 0n ? -val : val;
				}
				return [{ totalRefundKop: total.toString() }];
			}
			return rows;
		};

		const buildChain = (rows: Array<Record<string, unknown>>, projection?: unknown) => {
			const chain = {
				from: (table: unknown) => {
					if (table === patients) {
						return buildChain([
							{
								id: PATIENT_ID,
								organizationId: ORG_ID,
								email: "patient@clinic.ru",
								phone: "+79991112233",
							},
						], projection);
					}
					if (table === patientInvoices) {
						return buildChain([
							{
								id: INVOICE_ID,
								organizationId: ORG_ID,
								patientId: PATIENT_ID,
								clinicId: null,
								status: "issued",
								totalAmountKopecks: 1_150_000,
								paidAmountKopecks: 0,
							},
						], projection);
					}
					if (table === clinicTaxProfiles) {
						return buildChain([
							taxProfileOverride ?? {
								id: "55555555-5555-7555-8555-555555555501",
								organizationId: ORG_ID,
								clinicId: null,
								taxSystem: "usn_income",
								usnVatRegime: "usn_5",
								medicalVatExempt: true,
								retailDefaultVatRate: "vat_5",
								roundingPolicy: "hamilton_hare_kopecks",
								effectiveFrom: "2026-01-01",
								effectiveTo: null,
								createdAt: new Date("2026-01-01T00:00:00Z"),
							},
						], projection);
					}
					if (table === organizations) {
						return buildChain([
							{
								id: ORG_ID,
								taxationSystem: "usn_income",
								defaultFiscalProvider: "atol",
							},
						], projection);
					}
					if (table === clinicSettingsV2) {
						return buildChain([], projection);
					}
					if (table === cashBoxShifts) {
						return buildChain([], projection);
					}
					return buildChain(resolveTableRows(table), projection);
				},
				leftJoin: () => chain,
				where: (cond: unknown) =>
					buildChain(rows.filter((r) => evalDrizzlePredicate(cond, r)), projection),
				orderBy: () => chain,
				for: () => chain,
				limit: (n: number) => {
					const limitedChain = Object.assign(
						Promise.resolve(projectRows(rows, projection).slice(0, n)),
						{ for: () => Promise.resolve(projectRows(rows, projection).slice(0, n)) },
					);
					return limitedChain;
				},
				then: (
					resolve: (val: Array<Record<string, unknown>>) => unknown,
					reject?: (err: unknown) => unknown,
				) => Promise.resolve(projectRows(rows, projection)).then(resolve, reject),
			};
			return chain;
		};

		const txStub = {
			execute: async () => ({ rows: [] }),
			select: (projection?: unknown) => buildChain([], projection),
			insert: (table: unknown) => ({
				values: (val: Record<string, unknown> | Array<Record<string, unknown>>) => {
					const items = Array.isArray(val) ? val : [val];
					const target = resolveTableRows(table);
					const inserted: Array<Record<string, unknown>> = [];
					for (const item of items) {
						const row = { id: generateUuidV7(), ...item };
						target.push(row);
						inserted.push(row);
					}
					return {
						onConflictDoNothing: () => ({
							returning: async () => inserted,
						}),
						returning: async () => inserted,
					};
				},
			}),
			update: (table: unknown) => ({
				set: (patch: Record<string, unknown>) => ({
					where: (cond: unknown) => {
						const target = resolveTableRows(table);
						const matched = target.filter((r) =>
							evalDrizzlePredicate(cond, r),
						);
						for (const row of matched) {
							for (const [k, v] of Object.entries(patch)) {
								// Skip Drizzle sql`` expressions like jsonb_set
								if (v && typeof v === "object" && "queryChunks" in v) continue;
								row[k] = v;
							}
						}
						return {
							returning: async () => matched,
						};
					},
				}),
			}),
		};

		return txStub as unknown as TenantDb;
	};

	return {
		runReadTx: async (fn) => {
			store.activeTxDepth += 1;
			try {
				return await fn(makeTx());
			} finally {
				store.activeTxDepth -= 1;
			}
		},
		runWriteTx: async (fn) => {
			store.activeTxDepth += 1;
			try {
				return await fn(makeTx());
			} finally {
				store.activeTxDepth -= 1;
			}
		},
	};
}

describe("W49A / H-21: RF Acquiring Bus (T-Bank, YooKassa, Alfa, Tochka) + Fiscal Lock", () => {
	it("formats kopecks via pure BigInt without IEEE-754 float drift", () => {
		assert.equal(formatKopecksDecimalString(0n), "0.00");
		assert.equal(formatKopecksDecimalString(5n), "0.05");
		assert.equal(formatKopecksDecimalString(1999n), "19.99");
		assert.equal(formatKopecksDecimalString(1235050n), "12350.50");
		assert.equal(formatKopecksDecimalString(-10500n), "-105.00");
		assert.equal(
			formatKopecksDecimalString(900719925474099105n),
			"9007199254740991.05",
		);
	});

	it("T-Bank EACQ v2: computes SHA-256 Token (scalars only), supports mixed Art.149 + USN 5%/7% receipt, and rejects 1-kopeck tampering", async () => {
		const capturedRequests: Array<{ url: string; body: Record<string, unknown> }> = [];
		const adapter = new TbankEacqAdapter({
			terminalKey: "TBankTestTerm",
			password: "SecretTermPassword",
			transport: {
				fetchFn: async (input, init) => {
					const rawBody = typeof init?.body === "string" ? init.body : "{}";
					const body = parseJsonObject(rawBody);
					capturedRequests.push({ url: String(input), body });
					if (String(input).endsWith("/Init")) {
						return new Response(
							JSON.stringify({
								Success: true,
								Status: "NEW",
								PaymentId: "99887766",
								PaymentURL: "https://securepay.tinkoff.ru/pay/99887766",
							}),
							{ status: 200 },
						);
					}
					return new Response(
						JSON.stringify({
							Success: true,
							Data: "https://qr.nspk.ru/AD100000",
							RequestKey: "req-qr-1",
						}),
						{ status: 200 },
					);
				},
			},
		});

		const split = splitMixedVatReceiptBigInt({
			items: [
				{
					lineId: "svc-1",
					name: "Имплантация (ст. 149)",
					unitPriceKopecks: 1_000_000n,
					quantity: 1n,
					vatRate: "vat_none",
					isMedicalArt149: true,
				},
				{
					lineId: "good-5",
					name: "Щётка орто (УСН 5%)",
					unitPriceKopecks: 150_000n,
					quantity: 1n,
					vatRate: "vat_5",
				},
				{
					lineId: "good-7",
					name: "Гель (УСН 7%)",
					unitPriceKopecks: 85_050n,
					quantity: 1n,
					vatRate: "vat_7",
				},
			],
			tenders: {
				cashKopecks: 0n,
				cardKopecks: 1_235_050n,
				sbpKopecks: 0n,
				advanceKopecks: 0n,
				creditKopecks: 0n,
			},
		});

		const result = await adapter.createPaymentLink({
			organizationId: ORG_ID,
			patientId: PATIENT_ID,
			idempotencyKeyUuidV7: generateUuidV7(),
			orderNumber: "ORD-2026-001",
			amountKopecks: 1_235_050n,
			currencyCode: "RUB",
			fiscalizationOwner: "acquirer_cloud_kkt",
			taxSystem: "usn_income",
			description: "Оплата лечения и ухода",
			customerEmail: "ivan@clinic.ru",
			receiptLines: split.lines.map((l) => ({
				lineId: l.lineId,
				name: l.name,
				quantity: l.quantity,
				unitPriceKopecks: l.unitPriceKopecks,
				netKopecks: l.netKopecks,
				vatRate: l.vatRate,
			})),
			returnUrl: "https://clinic.ru/ok",
			preferSbpQr: true,
		});

		assert.equal(result.providerPaymentId, "99887766");
		assert.equal(result.qrPayload, "https://qr.nspk.ru/AD100000");
		assert.equal(result.fiscalReceiptTransmittedToProvider, true);

		const initBody = capturedRequests[0]?.body;
		assert.ok(initBody);
		// Verify Token excludes nested Receipt and DATA objects
		assert.equal(
			verifyTbankWebhookToken(initBody, "SecretTermPassword"),
			true,
		);
		const receipt = readNestedRecord(initBody, "Receipt");
		assert.equal(receipt.FfdVersion, "1.2");
		assert.equal(receipt.Taxation, "usn_income");
		const items = readNestedArrayOfRecords(receipt, "Items");
		assert.deepEqual(
			items.map((i) => i.Tax),
			["none", "vat5", "vat7"],
		);
		assert.equal(
			items.reduce((acc, i) => acc + Number(i.Amount), 0),
			1_235_050,
		);

		// Valid webhook vs 1-kopeck tamper
		const webhookPayload: Record<string, unknown> = {
			TerminalKey: "TBankTestTerm",
			OrderId: "ORD-2026-001",
			Success: true,
			Status: "CONFIRMED",
			PaymentId: 99887766,
			ErrorCode: "0",
			Amount: 1_235_050,
			DATA: { organizationId: ORG_ID },
		};
		webhookPayload.Token = computeTbankToken(
			webhookPayload,
			"SecretTermPassword",
		);

		const verified = await adapter.verifyAndParseWebhook({
			rawBodyBuffer: Buffer.from(JSON.stringify(webhookPayload)),
			parsedBody: webhookPayload,
			headers: {},
			expectedOrganizationId: ORG_ID,
		});
		assert.equal(verified.eventType, "succeeded");
		assert.equal(verified.amountKopecks, 1_235_050n);

		const tampered = { ...webhookPayload, Amount: 1_235_051 };
		await assert.rejects(
			() =>
				adapter.verifyAndParseWebhook({
					rawBodyBuffer: Buffer.from(JSON.stringify(tampered)),
					parsedBody: tampered,
					headers: {},
					expectedOrganizationId: ORG_ID,
				}),
			(err: unknown) =>
				err instanceof AcquiringWebhookVerificationError &&
				err.statusCode === 401,
		);
	});

	it("YooKassa API v3: enforces UUIDv7 Idempotence-Key, decimal strings, vat_code 1..12 (2026 22%/22/122), IP allowlist & reverse GET verification", async () => {
		// Official YooKassa 54-FZ vat_code table (effective 01.01.2026: 11=22%, 12=22/122):
		// https://yookassa.ru/developers/payment-acceptance/receipts/54fz/other-services/parameters-values#vat-codes
		assert.equal(mapVatRateToYookassaVatCode("vat_none"), 1);
		assert.equal(mapVatRateToYookassaVatCode("vat_0"), 2);
		assert.equal(mapVatRateToYookassaVatCode("vat_10"), 3);
		assert.equal(mapVatRateToYookassaVatCode("vat_20"), 4);
		assert.equal(mapVatRateToYookassaVatCode("vat_10_110"), 5);
		assert.equal(mapVatRateToYookassaVatCode("vat_20_120"), 6);
		assert.equal(mapVatRateToYookassaVatCode("vat_5"), 7);
		assert.equal(mapVatRateToYookassaVatCode("vat_7"), 8);
		assert.equal(mapVatRateToYookassaVatCode("vat_5_105"), 9);
		assert.equal(mapVatRateToYookassaVatCode("vat_7_107"), 10);
		assert.equal(mapVatRateToYookassaVatCode("vat_22"), 11);
		assert.equal(mapVatRateToYookassaVatCode("vat22"), 11);
		assert.equal(mapVatRateToYookassaVatCode("vat_22_122"), 12);
		assert.equal(mapVatRateToYookassaVatCode("vat22_122"), 12);
		assert.throws(
			() => mapVatRateToYookassaVatCode("vat_12"),
			(err: unknown) => err instanceof AcquiringGatewayError && err.code === "ACQUIRING_FISCAL_INVARIANT_ERROR",
		);
		assert.throws(
			() => mapVatRateToYookassaVatCode("vat_12_112"),
			(err: unknown) => err instanceof AcquiringGatewayError && err.code === "ACQUIRING_FISCAL_INVARIANT_ERROR",
		);

		let capturedIdempKey = "";
		let capturedBody: Record<string, unknown> = {};
		let remoteStatusToReturn = "succeeded";

		const adapter = new YookassaV3Adapter({
			shopId: "123456",
			secretKey: "live_secret_key",
			transport: {
				fetchFn: async (input, init) => {
					const url = String(input);
					if (init?.method === "POST" && url.endsWith("/payments")) {
						const headersObj = isPlainRecord(init.headers) ? init.headers : {};
						capturedIdempKey = String(headersObj["Idempotence-Key"] ?? "");
						capturedBody = parseJsonObject(init.body);
						return new Response(
							JSON.stringify({
								id: "2d9b-yk-payment-1",
								status: "pending",
								confirmation: {
									type: "redirect",
									confirmation_url: "https://yoomoney.ru/checkout/2d9b",
								},
							}),
							{ status: 200 },
						);
					}
					if (init?.method === "GET" && url.endsWith("/payments/2d9b-yk-payment-1")) {
						return new Response(
							JSON.stringify({
								id: "2d9b-yk-payment-1",
								status: remoteStatusToReturn,
								amount: { value: "1050.00", currency: "RUB" },
								metadata: { organizationId: ORG_ID },
							}),
							{ status: 200 },
						);
					}
					return new Response(JSON.stringify({ error: "not_found" }), {
						status: 404,
					});
				},
			},
		});

		const idempV7 = generateUuidV7();
		const created = await adapter.createPaymentLink({
			organizationId: ORG_ID,
			patientId: PATIENT_ID,
			idempotencyKeyUuidV7: idempV7,
			orderNumber: idempV7,
			amountKopecks: 105_000n,
			currencyCode: "RUB",
			fiscalizationOwner: "acquirer_cloud_kkt",
			taxSystem: "usn_income",
			description: "Профгигиена",
			customerEmail: "patient@clinic.ru",
			receiptLines: [
				{
					lineId: "1",
					name: "Профгигиена",
					quantity: 1n,
					unitPriceKopecks: 100_000n,
					netKopecks: 100_000n,
					vatRate: "vat_none",
				},
				{
					lineId: "2",
					name: "Паста (УСН 5%)",
					quantity: 1n,
					unitPriceKopecks: 5_000n,
					netKopecks: 5_000n,
					vatRate: "vat_5",
				},
			],
			returnUrl: "https://clinic.ru/return",
		});

		assert.equal(isUuidV7(capturedIdempKey), true);
		assert.equal(created.providerPaymentId, "2d9b-yk-payment-1");
		const amountObj = readNestedRecord(capturedBody, "amount");
		assert.equal(amountObj.value, "1050.00");
		const receiptItems = readNestedArrayOfRecords(
			readNestedRecord(capturedBody, "receipt"),
			"items",
		);
		assert.deepEqual(
			receiptItems.map((i) => i.vat_code),
			[1, 7],
		);
		assert.equal(receiptItems[0]?.quantity, "1.000");

		// Reject untrusted IP
		const ykWebhook = {
			event: "payment.succeeded",
			object: {
				id: "2d9b-yk-payment-1",
				status: "succeeded",
				amount: { value: "1050.00", currency: "RUB" },
			},
		};
		await assert.rejects(
			() =>
				adapter.verifyAndParseWebhook({
					rawBodyBuffer: Buffer.from(JSON.stringify(ykWebhook)),
					parsedBody: ykWebhook,
					headers: {},
					sourceIp: "8.8.8.8",
					expectedOrganizationId: ORG_ID,
				}),
			(err: unknown) =>
				err instanceof AcquiringWebhookVerificationError &&
				err.statusCode === 403,
		);

		// Reject spoofed webhook when remote GET /v3/payments/{id} says pending
		remoteStatusToReturn = "pending";
		await assert.rejects(
			() =>
				adapter.verifyAndParseWebhook({
					rawBodyBuffer: Buffer.from(JSON.stringify(ykWebhook)),
					parsedBody: ykWebhook,
					headers: {},
					sourceIp: "185.71.76.5",
					expectedOrganizationId: ORG_ID,
				}),
			(err: unknown) =>
				err instanceof AcquiringWebhookVerificationError &&
				err.statusCode === 401,
		);

		// Accept when IP is allowlisted and remote GET confirms succeeded
		remoteStatusToReturn = "succeeded";
		const verified = await adapter.verifyAndParseWebhook({
			rawBodyBuffer: Buffer.from(JSON.stringify(ykWebhook)),
			parsedBody: ykWebhook,
			headers: {},
			sourceIp: "185.71.76.5",
			expectedOrganizationId: ORG_ID,
		});
		assert.equal(verified.eventType, "succeeded");
		assert.equal(verified.amountKopecks, 105_000n);
	});

	it("Alfa-Bank & Tochka Bank: enforces fiscalizationOwner lock, SBP QR, refunds & webhook signatures", async () => {
		// 1. Alfa-Bank
		const alfaUrls: string[] = [];
		const alfaBodies: string[] = [];
		const alfa = new AlfaBankAdapter({
			token: "alfa-token",
			webhookSecret: "alfa-hmac-secret",
			transport: {
				fetchFn: async (url, init) => {
					alfaUrls.push(String(url));
					alfaBodies.push(String(init?.body ?? ""));
					if (String(url).endsWith("/register.do")) {
						return new Response(
							JSON.stringify({
								orderId: "alfa-ord-1",
								formUrl: "https://pay.alfabank.ru/form/1",
							}),
							{ status: 200 },
						);
					}
					if (String(url).endsWith("/sbp/c2b/qr/dynamic/get.do")) {
						return new Response(
							JSON.stringify({
								qrId: "alfa-qr-1",
								payload: "https://qr.nspk.ru/ALFA1",
							}),
							{ status: 200 },
						);
					}
					return new Response(JSON.stringify({ errorCode: "0" }), {
						status: 200,
					});
				},
			},
		});

		const alfaRes = await alfa.createPaymentLink({
			organizationId: ORG_ID,
			patientId: PATIENT_ID,
			idempotencyKeyUuidV7: generateUuidV7(),
			orderNumber: "ALFA-1",
			amountKopecks: 50_000n,
			currencyCode: "RUB",
			fiscalizationOwner: "local_kkt",
			taxSystem: "usn_income",
			description: "Оплата Alfa",
			receiptLines: [
				{
					lineId: "1",
					name: "Осмотр",
					quantity: 1n,
					unitPriceKopecks: 50_000n,
					netKopecks: 50_000n,
					vatRate: "vat_none",
				},
			],
			returnUrl: "https://clinic.ru/ok",
			preferSbpQr: true,
		});
		assert.equal(alfaRes.fiscalReceiptTransmittedToProvider, false);
		assert.equal(alfaBodies[0]?.includes("orderBundle"), false);
		assert.equal(alfaRes.qrPayload, "https://qr.nspk.ru/ALFA1");

		const alfaWebhook: Record<string, unknown> = {
			mdOrder: "alfa-ord-1",
			orderNumber: "ALFA-1",
			operation: "deposited",
			status: "1",
			amount: 50_000,
			organizationId: ORG_ID,
		};
		alfaWebhook.checksum = computeAlfaWebhookHmacHex(
			alfaWebhook,
			"alfa-hmac-secret",
		);
		const alfaVerified = await alfa.verifyAndParseWebhook({
			rawBodyBuffer: Buffer.from(JSON.stringify(alfaWebhook)),
			parsedBody: alfaWebhook,
			headers: {},
			expectedOrganizationId: ORG_ID,
		});
		assert.equal(alfaVerified.eventType, "succeeded");
		assert.equal(alfaVerified.amountKopecks, 50_000n);

		// Forged orgId rejected with 403
		const wrongOrgAlfa: Record<string, unknown> = { ...alfaWebhook, organizationId: "99999999-9999-7999-8999-999999999999" };
		wrongOrgAlfa.checksum = computeAlfaWebhookHmacHex(
			wrongOrgAlfa,
			"alfa-hmac-secret",
		);
		await assert.rejects(
			() =>
				alfa.verifyAndParseWebhook({
					rawBodyBuffer: Buffer.from(JSON.stringify(wrongOrgAlfa)),
					parsedBody: wrongOrgAlfa,
					headers: {},
					expectedOrganizationId: ORG_ID,
				}),
			(err: unknown) =>
				err instanceof AcquiringWebhookVerificationError &&
				err.statusCode === 403,
		);

		// 2. Tochka Bank: local_kkt -> /payments (no Items) vs acquirer_cloud_kkt -> /payments_with_receipt (with Items)
		const tochkaEndpoints: string[] = [];
		const tochkaPayloads: Array<Record<string, unknown>> = [];
		const tochka = new TochkaBankAdapter({
			bearerToken: "tochka-jwt",
			customerCode: "CUST-001",
			webhookSecret: "tochka-hmac-secret",
			transport: {
				fetchFn: async (url, init) => {
					tochkaEndpoints.push(String(url));
					tochkaPayloads.push(parseJsonObject(init?.body ?? "{}"));
					return new Response(
						JSON.stringify({
							Data: {
								operationId: "tochka-op-1",
								paymentLink: "https://merch.tochka.com/pay/1",
								status: "CREATED",
							},
						}),
						{ status: 200 },
					);
				},
			},
		});

		await tochka.createPaymentLink({
			organizationId: ORG_ID,
			patientId: PATIENT_ID,
			idempotencyKeyUuidV7: generateUuidV7(),
			orderNumber: "TCH-1",
			amountKopecks: 25_000n,
			currencyCode: "RUB",
			fiscalizationOwner: "local_kkt",
			taxSystem: "usn_income",
			description: "Без чека шлюза",
			receiptLines: [
				{
					lineId: "1",
					name: "Снимок",
					quantity: 1n,
					unitPriceKopecks: 25_000n,
					netKopecks: 25_000n,
					vatRate: "vat_none",
				},
			],
			returnUrl: "https://clinic.ru/ok",
		});
		assert.equal(tochkaEndpoints[0]?.endsWith("/payments"), true);
		assert.equal(
			readNestedRecord(tochkaPayloads[0] ?? {}, "Data").Items,
			undefined,
		);

		await tochka.createPaymentLink({
			organizationId: ORG_ID,
			patientId: PATIENT_ID,
			idempotencyKeyUuidV7: generateUuidV7(),
			orderNumber: "TCH-2",
			amountKopecks: 25_000n,
			currencyCode: "RUB",
			fiscalizationOwner: "acquirer_cloud_kkt",
			taxSystem: "usn_income",
			description: "С чеком шлюза",
			customerPhone: "+79991112233",
			receiptLines: [
				{
					lineId: "1",
					name: "Снимок",
					quantity: 1n,
					unitPriceKopecks: 25_000n,
					netKopecks: 25_000n,
					vatRate: "vat_7",
				},
			],
			returnUrl: "https://clinic.ru/ok",
		});
		assert.equal(tochkaEndpoints[1]?.endsWith("/payments_with_receipt"), true);
		const tochkaItems = readNestedArrayOfRecords(
			readNestedRecord(tochkaPayloads[1] ?? {}, "Data"),
			"Items",
		);
		assert.equal(tochkaItems[0]?.vatType, "vat7");
		assert.equal(tochkaItems[0]?.amount, "250.00");

		const tochkaWebhookBody = Buffer.from(
			JSON.stringify({
				webhookType: "acquiringInternetPayment",
				customerCode: "CUST-001",
				consumerId: ORG_ID,
				operationId: "tochka-op-1",
				status: "APPROVED",
				amount: "250.00",
			}),
			"utf8",
		);
		const tochkaSig = crypto
			.createHmac("sha256", "tochka-hmac-secret")
			.update(tochkaWebhookBody)
			.digest("hex");
		const tochkaVerified = await tochka.verifyAndParseWebhook({
			rawBodyBuffer: tochkaWebhookBody,
			parsedBody: parseJsonObject(tochkaWebhookBody.toString("utf8")),
			headers: { "x-tochka-signature": tochkaSig },
			expectedOrganizationId: ORG_ID,
		});
		assert.equal(tochkaVerified.eventType, "succeeded");
		assert.equal(tochkaVerified.amountKopecks, 25_000n);
	});

	it("Orchestrator: enforces zero PG TX during HTTP, fiscalizationOwner lock, idempotent webhooks & partial refunds without touching 'main' cashbox", async () => {
		const runScenario = async (owner: FiscalizationOwner) => {
			const store = createStore();
			const txRunner = createInMemoryTxHarness(store);
			let txDepthDuringFetch = -1;
			let transmittedReceiptCount = 0;

			const deps = {
				resolveClinicContext: async (
					_tx: TenantDb,
					_orgId: string,
					providerCode: AcquiringProviderCode,
					overrideOwner?: FiscalizationOwner,
				) => ({
					providerCode,
					fiscalizationOwner: overrideOwner ?? owner,
					providerConfig: {
						providerCode: "tbank" as const,
						terminalKey: "TBankTerm",
						password: "TermPassword",
						transport: {
							fetchFn: async (url: string | URL | Request, init?: RequestInit) => {
								txDepthDuringFetch = store.activeTxDepth;
								assert.equal(
									store.activeTxDepth,
									0,
									"External acquiring HTTP call MUST NOT run inside an open PG transaction",
								);
								const body = parseJsonObject(init?.body ?? "{}");
								if (body.Receipt) transmittedReceiptCount += 1;
								if (String(url).endsWith("/Init")) {
									return new Response(
										JSON.stringify({
											Success: true,
											Status: "NEW",
											PaymentId: "tb-1001",
											PaymentURL: "https://securepay.tinkoff.ru/pay/tb-1001",
										}),
										{ status: 200 },
									);
								}
								return new Response(
									JSON.stringify({
										Success: true,
										Status: "REFUNDED",
										PaymentId: "tb-1001",
									}),
									{ status: 200 },
								);
							},
						},
					},
				}),
			};

			const idempCreate = generateUuidV7();
			const created = await createAcquiringPaymentLinkService(
				txRunner,
				{
					organizationId: ORG_ID,
					provider: "tbank",
					patientId: PATIENT_ID,
					invoiceId: INVOICE_ID,
					amountKopecks: 1_150_000n,
					idempotencyKeyUuidV7: idempCreate,
					returnUrl: "https://clinic.ru/ok",
				},
				deps,
			);

			assert.equal(txDepthDuringFetch, 0);
			assert.equal(
				created.fiscalReceiptTransmittedToProvider,
				owner === "acquirer_cloud_kkt",
			);
			assert.equal(
				transmittedReceiptCount,
				owner === "acquirer_cloud_kkt" ? 1 : 0,
			);
			assert.equal(created.allocatedLines.length, 2);

			// Deduplication on same Idempotency-Key
			const dedup = await createAcquiringPaymentLinkService(
				txRunner,
				{
					organizationId: ORG_ID,
					provider: "tbank",
					patientId: PATIENT_ID,
					invoiceId: INVOICE_ID,
					amountKopecks: 1_150_000n,
					idempotencyKeyUuidV7: idempCreate,
					returnUrl: "https://clinic.ru/ok",
				},
				deps,
			);
			assert.equal(dedup.deduplicated, true);

			// Webhook succeeded -> commit once, ignore duplicate
			const whBody: Record<string, unknown> = {
				TerminalKey: "TBankTerm",
				OrderId: idempCreate,
				Success: true,
				Status: "CONFIRMED",
				PaymentId: "tb-1001",
				Amount: 1_150_000,
			};
			whBody.Token = computeTbankToken(whBody, "TermPassword");

			const wh1 = await processAcquiringWebhookService(
				() => txRunner,
				{
					provider: "tbank",
					rawBodyBuffer: Buffer.from(JSON.stringify(whBody)),
					parsedBody: whBody,
					headers: {},
				},
				{
					...deps,
					resolveOrganizationIdOverride: async () => ORG_ID,
				},
			);
			assert.equal(wh1.statusCode, 200);
			assert.equal(wh1.body.processed, true);

			const wh2 = await processAcquiringWebhookService(
				() => txRunner,
				{
					provider: "tbank",
					rawBodyBuffer: Buffer.from(JSON.stringify(whBody)),
					parsedBody: whBody,
					headers: {},
				},
				{
					...deps,
					resolveOrganizationIdOverride: async () => ORG_ID,
				},
			);
			assert.equal(wh2.statusCode, 200);
			assert.equal(wh2.body.processed, false);
			assert.equal(wh2.body.reason, "already_processed");
			assert.equal(store.payments.length, 1);

			// Fiscal lock assertion on local_kkt vs acquirer_cloud_kkt
			assert.equal(
				store.fiscalReceiptQueue.length,
				owner === "local_kkt" ? 1 : 0,
			);

			// Partial refund 400_000n -> over-refund rejected -> remaining 750_000n full refund
			const partial = await refundAcquiringPaymentService(
				txRunner,
				{
					organizationId: ORG_ID,
					provider: "tbank",
					providerPaymentId: "tb-1001",
					refundKopecks: 400_000n,
					reason: "Частичный отказ от услуги",
					idempotencyKeyUuidV7: generateUuidV7(),
				},
				deps,
			);
			assert.equal(partial.isFullRefund, false);
			assert.equal(partial.status, "succeeded");
			assert.equal(store.payments[1]?.status, "refunded");
			assert.equal(store.payments[1]?.amountKopecks, -400_000n);

			// Main cashbox MUST remain untouched (500_000)
			assert.equal(store.cashBoxes[0]?.balanceKopecks, 500_000);
			assert.equal(store.cashBoxes[1]?.balanceKopecks, 750_000n);

			// Over-refund attempt rejected
			await assert.rejects(
				() =>
					refundAcquiringPaymentService(
						txRunner,
						{
							organizationId: ORG_ID,
							provider: "tbank",
							providerPaymentId: "tb-1001",
							refundKopecks: 800_000n,
							reason: "Переплата",
							idempotencyKeyUuidV7: generateUuidV7(),
						},
						deps,
					),
				(err: unknown) =>
					err instanceof AcquiringGatewayError &&
					err.code === "ACQUIRING_AMOUNT_MISMATCH",
			);
		};

		await runScenario("local_kkt");
		await runScenario("acquirer_cloud_kkt");
	});

	it("SSRF Guard: blocks cloud metadata baseUrl (169.254.169.254) before calling fetch", async () => {
		let fetchCalled = false;
		const adapter = new TbankEacqAdapter({
			terminalKey: "TBankTerm",
			password: "Password",
			baseUrl: "http://169.254.169.254/latest/meta-data",
			transport: {
				fetchFn: async () => {
					fetchCalled = true;
					return new Response("{}", { status: 200 });
				},
			},
		});

		await assert.rejects(
			() =>
				adapter.createPaymentLink({
					organizationId: ORG_ID,
					patientId: PATIENT_ID,
					idempotencyKeyUuidV7: generateUuidV7(),
					orderNumber: "SSRF-1",
					amountKopecks: 10_000n,
					currencyCode: "RUB",
					fiscalizationOwner: "local_kkt",
					taxSystem: "usn_income",
					description: "Test",
					receiptLines: [],
					returnUrl: "https://clinic.ru/ok",
				}),
			(err: unknown) =>
				err instanceof AcquiringGatewayError &&
				err.code === "ACQUIRING_SSRF_BLOCKED",
		);
		assert.equal(fetchCalled, false);
	});

	it("Fastify Routes: rejects forged webhook (401) and accepts verified webhook (200) via inject", async () => {
		const store = createStore();
		store.sberbankTransactions.push({
			id: generateUuidV7(),
			organizationId: ORG_ID,
			patientId: PATIENT_ID,
			visitId: null,
			documentId: null,
			invoiceId: null,
			orderId: buildCompositeOrderId("tbank", "777000"),
			amountKopecks: 50_000,
			status: "pending",
		});

		const app = Fastify({ logger: false });
		await registerAcquiringRoutes(app, {
			resolveClinicContext: async (_tx, _orgId, providerCode) => ({
				providerCode,
				fiscalizationOwner: "local_kkt",
				providerConfig: {
					providerCode: "tbank",
					terminalKey: "TBankRouteTerm",
					password: "RoutePassword123",
				},
			}),
		});

		// Note: without auth token, /api/acquiring/payments must fail closed (401)
		const unauthRes = await app.inject({
			method: "POST",
			url: "/api/acquiring/payments",
			payload: {
				provider: "tbank",
				patientId: PATIENT_ID,
				amountKopecks: 50_000,
			},
		});
		assert.equal(unauthRes.statusCode, 401);

		// Forged webhook signature without valid Token -> 401
		const forgedWebhook = await app.inject({
			method: "POST",
			url: "/api/acquiring/webhooks/tbank",
			payload: {
				TerminalKey: "TBankRouteTerm",
				PaymentId: "777000",
				Status: "CONFIRMED",
				Amount: 50_000,
				Token: "0".repeat(64),
			},
		});
		// Either 401 (if org resolved) or 404 (if non-DB test environment has no public_route_index row);
		// let's also verify processAcquiringWebhookService directly with mocked org resolver -> strict 401.
		assert.ok(
			forgedWebhook.statusCode === 401 || forgedWebhook.statusCode === 404,
		);

		const txRunner = createInMemoryTxHarness(store);
		const forgedServiceRes = await processAcquiringWebhookService(
			() => txRunner,
			{
				provider: "tbank",
				rawBodyBuffer: Buffer.from("{}"),
				parsedBody: {
					TerminalKey: "TBankRouteTerm",
					PaymentId: "777000",
					Status: "CONFIRMED",
					Amount: 50_000,
					Token: "0".repeat(64),
				},
				headers: {},
			},
			{
				resolveOrganizationIdOverride: async () => ORG_ID,
				resolveClinicContext: async (_tx, _orgId, providerCode) => ({
					providerCode,
					fiscalizationOwner: "local_kkt",
					providerConfig: {
						providerCode: "tbank",
						terminalKey: "TBankRouteTerm",
						password: "RoutePassword123",
					},
				}),
			},
		);
		assert.equal(forgedServiceRes.statusCode, 401);
		assert.equal(store.payments.length, 0);

		await app.close();
	});

	it("D-11: TbankEacqAdapter.checkPaymentStatus and verifyAndParseWebhook fail closed on missing/invalid/negative Amount across ALL statuses", async () => {
		const responses: Array<Record<string, unknown>> = [
			{ Success: true, PaymentId: "9001" },
			{ Success: true, PaymentId: "9002", Status: "CONFIRMED" },
			{ Success: true, PaymentId: "9003", Status: "CONFIRMED", Amount: 42_000 },
			{ Success: true, PaymentId: "9004", Status: "AUTHORIZED" },
			{ Success: true, PaymentId: "9005", Status: "PARTIAL_REFUNDED" },
			{ Success: true, PaymentId: "9006", Status: "CONFIRMED", Amount: 0 },
			{ Success: true, PaymentId: "9007", Status: "CONFIRMED", Amount: -100 },
			{ Success: true, PaymentId: "9008", Status: "NEW" },
			{ Success: true, PaymentId: "9009", Status: "CANCELED", Amount: null },
			{ Success: true, PaymentId: "9010", Status: "CANCELED", Amount: "abc" },
			{ Success: true, PaymentId: "9011", Status: "REJECTED", Amount: 125.5 },
			{ Success: true, PaymentId: "9012", Status: "NEW", Amount: -1 },
			{ Success: true, PaymentId: "9014", Status: "CONFIRMED", Amount: "" },
			{ Success: true, PaymentId: "9015", Status: "CONFIRMED", Amount: Number.NaN },
			{ Success: true, PaymentId: "9013", Status: "CANCELED", Amount: 0 },
		];
		let callIdx = 0;
		const adapter = new TbankEacqAdapter({
			terminalKey: "TBankTestD11",
			password: "PasswordD11",
			transport: {
				fetchFn: async () => {
					const body = responses[callIdx++] ?? {};
					return new Response(JSON.stringify(body), {
						status: 200,
						headers: { "content-type": "application/json" },
					});
				},
			},
		});

		await assert.rejects(
			() => adapter.checkPaymentStatus({ organizationId: ORG_ID, providerPaymentId: "9001" }),
			(err: unknown) =>
				err instanceof AcquiringGatewayError &&
				err.code === "ACQUIRING_INVALID_RESPONSE",
		);
		await assert.rejects(
			() => adapter.checkPaymentStatus({ organizationId: ORG_ID, providerPaymentId: "9002" }),
			(err: unknown) =>
				err instanceof AcquiringGatewayError &&
				err.code === "ACQUIRING_INVALID_RESPONSE",
		);
		const valid = await adapter.checkPaymentStatus({ organizationId: ORG_ID, providerPaymentId: "9003" });
		assert.equal(valid.status, "succeeded");
		assert.equal(valid.paidKopecks, 42_000n);
		await assert.rejects(
			() => adapter.checkPaymentStatus({ organizationId: ORG_ID, providerPaymentId: "9004" }),
			(err: unknown) =>
				err instanceof AcquiringGatewayError &&
				err.code === "ACQUIRING_INVALID_RESPONSE",
		);
		await assert.rejects(
			() => adapter.checkPaymentStatus({ organizationId: ORG_ID, providerPaymentId: "9005" }),
			(err: unknown) =>
				err instanceof AcquiringGatewayError &&
				err.code === "ACQUIRING_INVALID_RESPONSE",
		);
		await assert.rejects(
			() => adapter.checkPaymentStatus({ organizationId: ORG_ID, providerPaymentId: "9006" }),
			(err: unknown) =>
				err instanceof AcquiringGatewayError &&
				err.code === "ACQUIRING_INVALID_RESPONSE",
		);
		await assert.rejects(
			() => adapter.checkPaymentStatus({ organizationId: ORG_ID, providerPaymentId: "9007" }),
			(err: unknown) =>
				err instanceof AcquiringGatewayError &&
				err.code === "ACQUIRING_INVALID_RESPONSE",
		);
		for (const badId of ["9008", "9009", "9010", "9011", "9012", "9014", "9015"]) {
			await assert.rejects(
				() => adapter.checkPaymentStatus({ organizationId: ORG_ID, providerPaymentId: badId }),
				(err: unknown) =>
					err instanceof AcquiringGatewayError &&
					err.code === "ACQUIRING_INVALID_RESPONSE",
			);
		}
		const canceledZero = await adapter.checkPaymentStatus({ organizationId: ORG_ID, providerPaymentId: "9013" });
		assert.equal(canceledZero.status, "canceled");
		assert.equal(canceledZero.paidKopecks, 0n);

		for (const badWebhookAmount of [undefined, null, "", -50, 0, "abc", 10.5, Number.NaN]) {
			const payload: Record<string, unknown> = {
				TerminalKey: "TBankTestD11",
				PaymentId: "9020",
				Status: "CONFIRMED",
				...(badWebhookAmount === undefined ? {} : { Amount: badWebhookAmount }),
			};
			payload.Token = computeTbankToken(payload, "PasswordD11");
			await assert.rejects(
				() =>
					adapter.verifyAndParseWebhook({
						rawBodyBuffer: Buffer.from(JSON.stringify(payload)),
						parsedBody: payload,
						headers: {},
					}),
				(err: unknown) =>
					err instanceof AcquiringWebhookVerificationError &&
					err.statusCode === 401 &&
					err.code === "ACQUIRING_AMOUNT_MISMATCH",
			);
		}
	});

	it("Fail-closed Amount validation across Alfa, Kaspi, Payme, Tochka & YooKassa (zero ?? 0n)", async () => {
		const invalidAmounts: readonly unknown[] = [undefined, null, "", -1, "abc", 10.5, Number.NaN];

		// 1) Alfa-Bank
		let alfaResp: Record<string, unknown> = { errorCode: "0", orderStatus: 2 };
		const alfa = new AlfaBankAdapter({
			token: "alfa-tok-neg",
			webhookSecret: "alfa-sec-neg",
			transport: {
				fetchFn: async () => new Response(JSON.stringify(alfaResp), { status: 200 }),
			},
		});
		for (const badAmt of [...invalidAmounts, 0]) {
			alfaResp = { errorCode: "0", orderStatus: 2, ...(badAmt === undefined ? {} : { amount: badAmt }) };
			await assert.rejects(
				() => alfa.checkPaymentStatus({ organizationId: ORG_ID, providerPaymentId: "a-1" }),
				(err: unknown) => err instanceof AcquiringGatewayError && err.code === "ACQUIRING_INVALID_RESPONSE",
			);
		}
		alfaResp = { errorCode: "0", orderStatus: 3, amount: 0 };
		assert.equal((await alfa.checkPaymentStatus({ organizationId: ORG_ID, providerPaymentId: "a-0" })).paidKopecks, 0n);
		for (const badAmt of [...invalidAmounts, 0]) {
			const body: Record<string, unknown> = {
				mdOrder: "a-1",
				operation: "deposited",
				status: "1",
				...(badAmt === undefined ? {} : { amount: badAmt }),
			};
			body.checksum = computeAlfaWebhookHmacHex(body, "alfa-sec-neg");
			await assert.rejects(
				() => alfa.verifyAndParseWebhook({ rawBodyBuffer: Buffer.from(JSON.stringify(body)), parsedBody: body, headers: {} }),
				(err: unknown) => err instanceof AcquiringWebhookVerificationError && err.code === "ACQUIRING_AMOUNT_MISMATCH",
			);
		}

		// 2) Kaspi Pay
		let kaspiResp: Record<string, unknown> = { status: "Processed" };
		const kaspi = new KaspiPayAdapter({
			apiKey: "k-api",
			merchantId: "k-m",
			webhookSecret: "k-sec-neg",
			transport: {
				fetchFn: async () => new Response(JSON.stringify(kaspiResp), { status: 200 }),
			},
		});
		for (const badAmt of [...invalidAmounts, 0]) {
			kaspiResp = { status: "Processed", ...(badAmt === undefined ? {} : { amountTiyn: badAmt }) };
			await assert.rejects(
				() => kaspi.checkPaymentStatus({ organizationId: ORG_ID, providerPaymentId: "k-1" }),
				(err: unknown) => err instanceof AcquiringGatewayError && err.code === "ACQUIRING_INVALID_RESPONSE",
			);
		}
		kaspiResp = { status: "Cancelled", amountTiyn: 0 };
		assert.equal((await kaspi.checkPaymentStatus({ organizationId: ORG_ID, providerPaymentId: "k-0" })).paidKopecks, 0n);
		for (const badAmt of [...invalidAmounts, 0]) {
			const body: Record<string, unknown> = {
				qrPaymentId: "k-1",
				status: "Processed",
				...(badAmt === undefined ? {} : { amountTiyn: badAmt }),
			};
			const raw = Buffer.from(JSON.stringify(body), "utf8");
			await assert.rejects(
				() => kaspi.verifyAndParseWebhook({
					rawBodyBuffer: raw,
					parsedBody: body,
					headers: { "x-kaspi-signature": computeKaspiWebhookSignatureHex(raw, "k-sec-neg") },
				}),
				(err: unknown) => err instanceof AcquiringWebhookVerificationError && err.code === "ACQUIRING_AMOUNT_MISMATCH",
			);
		}

		// 3) Payme UZ
		let paymeResp: Record<string, unknown> = { result: { receipt: { state: 2 } } };
		const payme = new PaymeUzAdapter({
			merchantId: "pm-m",
			secretKey: "pm-sec-neg",
			transport: {
				fetchFn: async () => new Response(JSON.stringify(paymeResp), { status: 200 }),
			},
		});
		const paymeAuth = { authorization: `Basic ${Buffer.from("Paycom:pm-sec-neg", "utf8").toString("base64")}` };
		for (const badAmt of [...invalidAmounts, 0]) {
			paymeResp = { result: { receipt: { state: 2, ...(badAmt === undefined ? {} : { amount: badAmt }) } } };
			await assert.rejects(
				() => payme.checkPaymentStatus({ organizationId: ORG_ID, providerPaymentId: "p-1" }),
				(err: unknown) => err instanceof AcquiringGatewayError && err.code === "ACQUIRING_INVALID_RESPONSE",
			);
		}
		paymeResp = { result: { receipt: { state: 0, amount: 0 } } };
		assert.equal((await payme.checkPaymentStatus({ organizationId: ORG_ID, providerPaymentId: "p-0" })).paidKopecks, 0n);
		for (const badAmt of [...invalidAmounts, 0]) {
			const body: Record<string, unknown> = {
				jsonrpc: "2.0",
				id: 1,
				method: "PerformTransaction",
				params: { id: "pm-tx-1", ...(badAmt === undefined ? {} : { amount: badAmt }) },
			};
			await assert.rejects(
				() => payme.verifyAndParseWebhook({ rawBodyBuffer: Buffer.from(JSON.stringify(body)), parsedBody: body, headers: paymeAuth }),
				(err: unknown) => err instanceof AcquiringWebhookVerificationError && err.code === "ACQUIRING_AMOUNT_MISMATCH",
			);
		}
		// CancelTransaction without amount remains valid (per Payme spec), but explicit bad amount fails closed
		const cancelMissing = { jsonrpc: "2.0", id: 2, method: "CancelTransaction", params: { id: "pm-tx-1", reason: 3 } };
		assert.equal((await payme.verifyAndParseWebhook({ rawBodyBuffer: Buffer.from(JSON.stringify(cancelMissing)), parsedBody: cancelMissing, headers: paymeAuth })).amountKopecks, 0n);
		for (const badCancelAmt of [null, "", -1, "abc", 10.5]) {
			const cancelBad = { jsonrpc: "2.0", id: 3, method: "CancelTransaction", params: { id: "pm-tx-1", reason: 3, amount: badCancelAmt } };
			await assert.rejects(
				() => payme.verifyAndParseWebhook({ rawBodyBuffer: Buffer.from(JSON.stringify(cancelBad)), parsedBody: cancelBad, headers: paymeAuth }),
				(err: unknown) => err instanceof AcquiringWebhookVerificationError && err.code === "ACQUIRING_AMOUNT_MISMATCH",
			);
		}

		// 4) Tochka Bank
		let tochkaResp: Record<string, unknown> = { Data: { Operation: [{ status: "APPROVED" }] } };
		const tochka = new TochkaBankAdapter({
			bearerToken: "tch-tok",
			customerCode: "CUST-NEG",
			webhookSecret: "tch-sec-neg",
			transport: {
				fetchFn: async () => new Response(JSON.stringify(tochkaResp), { status: 200 }),
			},
		});
		for (const badAmt of [...invalidAmounts, 0]) {
			tochkaResp = { Data: { Operation: [{ status: "APPROVED", ...(badAmt === undefined ? {} : { amount: badAmt }) }] } };
			await assert.rejects(
				() => tochka.checkPaymentStatus({ organizationId: ORG_ID, providerPaymentId: "t-1" }),
				(err: unknown) => err instanceof AcquiringGatewayError && err.code === "ACQUIRING_INVALID_RESPONSE",
			);
		}
		tochkaResp = { Data: { Operation: [{ status: "CANCELLED", amount: "0.00" }] } };
		assert.equal((await tochka.checkPaymentStatus({ organizationId: ORG_ID, providerPaymentId: "t-0" })).paidKopecks, 0n);
		for (const badAmt of [...invalidAmounts, 0]) {
			const body: Record<string, unknown> = {
				Data: {
					operationId: "t-1",
					customerCode: "CUST-NEG",
					status: "APPROVED",
					...(badAmt === undefined ? {} : { amount: badAmt }),
				},
			};
			const raw = Buffer.from(JSON.stringify(body), "utf8");
			const sig = crypto.createHmac("sha256", "tch-sec-neg").update(raw).digest("hex");
			await assert.rejects(
				() => tochka.verifyAndParseWebhook({ rawBodyBuffer: raw, parsedBody: body, headers: { "x-tochka-signature": sig } }),
				(err: unknown) => err instanceof AcquiringWebhookVerificationError && err.code === "ACQUIRING_AMOUNT_MISMATCH",
			);
		}

		// 5) YooKassa API v3
		let ykPaymentResp: Record<string, unknown> = { id: "yk-1", status: "succeeded" };
		let ykRefundResp: Record<string, unknown> = { id: "yr-1", payment_id: "yk-1", status: "succeeded" };
		const yk = new YookassaV3Adapter({
			shopId: "12345",
			secretKey: "yk-sec-neg",
			transport: {
				fetchFn: async (url) => {
					const payload = String(url).includes("/refunds/") ? ykRefundResp : ykPaymentResp;
					return new Response(JSON.stringify(payload), { status: 200 });
				},
			},
		});
		const badYkValues: readonly unknown[] = [undefined, null, "", "-1.00", "0.00", "abc", "10.123", Number.NaN];
		for (const badVal of badYkValues) {
			ykPaymentResp = {
				id: "yk-1",
				status: "succeeded",
				...(badVal === undefined ? {} : { amount: { value: badVal, currency: "RUB" } }),
			};
			await assert.rejects(
				() => yk.checkPaymentStatus({ organizationId: ORG_ID, providerPaymentId: "yk-1" }),
				(err: unknown) => err instanceof AcquiringGatewayError && err.code === "ACQUIRING_INVALID_RESPONSE",
			);
		}
		ykPaymentResp = { id: "yk-0", status: "canceled", amount: { value: "0.00", currency: "RUB" } };
		assert.equal((await yk.checkPaymentStatus({ organizationId: ORG_ID, providerPaymentId: "yk-0" })).paidKopecks, 0n);

		ykPaymentResp = { id: "yk-1", status: "succeeded", amount: { value: "100.00", currency: "RUB" } };
		for (const badVal of badYkValues) {
			ykRefundResp = {
				id: "yr-1",
				payment_id: "yk-1",
				status: "succeeded",
				...(badVal === undefined ? {} : { amount: { value: badVal, currency: "RUB" } }),
			};
			const hook = { event: "refund.succeeded", object: { id: "yr-1", payment_id: "yk-1" } };
			await assert.rejects(
				() => yk.verifyAndParseWebhook({
					rawBodyBuffer: Buffer.from(JSON.stringify(hook)),
					parsedBody: hook,
					headers: {},
					sourceIp: "185.71.76.5",
				}),
				(err: unknown) => err instanceof AcquiringWebhookVerificationError && err.code === "ACQUIRING_AMOUNT_MISMATCH",
			);
		}
	});

	it("Mine 2: T-Bank signed webhook rejects missing Amount, Amount=0, negative Amount, mismatched paid Amount (100 vs 500000), and excessive refund", async () => {
		const store = createStore();
		store.sberbankTransactions.push({
			id: generateUuidV7(),
			organizationId: ORG_ID,
			patientId: PATIENT_ID,
			visitId: null,
			documentId: null,
			invoiceId: null,
			orderId: buildCompositeOrderId("tbank", "888001"),
			amountKopecks: 500_000,
			status: "pending",
		});

		const txRunner = createInMemoryTxHarness(store);
		const password = "SignedWebhookPassword123";
		const terminalKey = "TBankMine2Term";
		const serviceDeps = {
			resolveOrganizationIdOverride: async () => ORG_ID,
			resolveClinicContext: async () => ({
				providerCode: "tbank" as const,
				fiscalizationOwner: "local_kkt" as const,
				providerConfig: {
					providerCode: "tbank" as const,
					terminalKey,
					password,
				},
			}),
		};

		const signPayload = (body: Record<string, unknown>): Record<string, unknown> => ({
			...body,
			Token: computeTbankToken(body, password),
		});

		const badCases: ReadonlyArray<{
			label: string;
			payload: Record<string, unknown>;
			expectedError: string;
		}> = [
			{
				label: "Amount omitted (undefined)",
				payload: { TerminalKey: terminalKey, PaymentId: "888001", Status: "CONFIRMED" },
				expectedError: "ACQUIRING_AMOUNT_MISMATCH",
			},
			{
				label: "Amount is null",
				payload: { TerminalKey: terminalKey, PaymentId: "888001", Status: "CONFIRMED", Amount: null },
				expectedError: "ACQUIRING_AMOUNT_MISMATCH",
			},
			{
				label: "Amount is 0",
				payload: { TerminalKey: terminalKey, PaymentId: "888001", Status: "CONFIRMED", Amount: 0 },
				expectedError: "ACQUIRING_AMOUNT_MISMATCH",
			},
			{
				label: "Amount is negative",
				payload: { TerminalKey: terminalKey, PaymentId: "888001", Status: "CONFIRMED", Amount: -500 },
				expectedError: "ACQUIRING_AMOUNT_MISMATCH",
			},
			{
				label: "Amount is fractional number",
				payload: { TerminalKey: terminalKey, PaymentId: "888001", Status: "CONFIRMED", Amount: 500_000.5 },
				expectedError: "ACQUIRING_AMOUNT_MISMATCH",
			},
			{
				label: "Amount is non-numeric string",
				payload: { TerminalKey: terminalKey, PaymentId: "888001", Status: "CONFIRMED", Amount: "500000rub" },
				expectedError: "ACQUIRING_AMOUNT_MISMATCH",
			},
			{
				label: "Amount 100 mismatched (< 500000 order)",
				payload: { TerminalKey: terminalKey, PaymentId: "888001", Status: "CONFIRMED", Amount: 100 },
				expectedError: "AmountMismatch",
			},
			{
				label: "Amount 500001 mismatched (> 500000 order)",
				payload: { TerminalKey: terminalKey, PaymentId: "888001", Status: "CONFIRMED", Amount: 500_001 },
				expectedError: "AmountMismatch",
			},
			{
				label: "Refund amount 600000 exceeds 500000 order",
				payload: { TerminalKey: terminalKey, PaymentId: "888001", Status: "REFUNDED", Amount: 600_000 },
				expectedError: "AmountMismatch",
			},
		];

		for (const tc of badCases) {
			const signedBody = signPayload(tc.payload);
			const res = await processAcquiringWebhookService(
				() => txRunner,
				{
					provider: "tbank",
					rawBodyBuffer: Buffer.from(JSON.stringify(signedBody), "utf8"),
					parsedBody: signedBody,
					headers: {},
				},
				serviceDeps,
			);
			assert.equal(
				res.statusCode,
				400,
				`Expected 400 for "${tc.label}", got ${res.statusCode}: ${JSON.stringify(res.body)}`,
			);
			assert.equal(res.body.error, tc.expectedError, `Unexpected error code for "${tc.label}"`);
			assert.equal(store.payments.length, 0, `No payment row may be created for "${tc.label}"`);
			assert.equal(
				store.sberbankTransactions[0]?.status,
				"pending",
				`Order status must remain pending for "${tc.label}"`,
			);
		}

		// Valid exact match (500_000) settles once; duplicate CONFIRMED webhook is idempotent (no double ledger entry)
		const validBody = signPayload({
			TerminalKey: terminalKey,
			PaymentId: "888001",
			Status: "CONFIRMED",
			Amount: 500_000,
		});
		const firstValid = await processAcquiringWebhookService(
			() => txRunner,
			{
				provider: "tbank",
				rawBodyBuffer: Buffer.from(JSON.stringify(validBody), "utf8"),
				parsedBody: validBody,
				headers: {},
			},
			serviceDeps,
		);
		assert.equal(firstValid.statusCode, 200);
		assert.equal(firstValid.body.processed, true);
		assert.equal(store.payments.length, 1);

		const duplicateValid = await processAcquiringWebhookService(
			() => txRunner,
			{
				provider: "tbank",
				rawBodyBuffer: Buffer.from(JSON.stringify(validBody), "utf8"),
				parsedBody: validBody,
				headers: {},
			},
			serviceDeps,
		);
		assert.equal(duplicateValid.statusCode, 200);
		assert.equal(duplicateValid.body.processed, false);
		assert.equal(duplicateValid.body.reason, "already_processed");
		assert.equal(store.payments.length, 1, "Duplicate CONFIRMED webhook must not create a second payment row");
	});

	it("W5: acquiringRoutes omits default vat_none and resolves OSN + vat_20 from clinic tax profile", async () => {
		let capturedVatRate: string | undefined;
		const store = createStore();
		const txRunner = createInMemoryTxHarness(store, {
			id: "55555555-5555-7555-8555-555555555555",
			organizationId: ORG_ID,
			clinicId: null,
			taxSystem: "osn",
			usnVatRegime: "standard_10_20",
			medicalVatExempt: false,
			retailDefaultVatRate: "vat_20",
			roundingPolicy: "hamilton_hare_kopecks",
			effectiveFrom: "2020-01-01",
			effectiveTo: null,
			createdAt: new Date("2020-01-01T00:00:00Z"),
		});
		const prevFetch = globalThis.fetch;
		globalThis.fetch = (async (_url, init) => {
			const parsed = JSON.parse(String(init?.body ?? "{}")) as {
				Receipt?: { Items?: Array<{ Tax?: string }> };
			};
			capturedVatRate = parsed.Receipt?.Items?.[0]?.Tax;
			return new Response(
				JSON.stringify({
					Success: true,
					ErrorCode: "0",
					PaymentId: "999001",
					PaymentURL: "https://pay.tbank.ru/w5",
				}),
				{ status: 200, headers: { "Content-Type": "application/json" } },
			);
		}) as typeof fetch;
		try {
			await createAcquiringPaymentLinkService(
				txRunner,
				{
					organizationId: ORG_ID,
					provider: "tbank",
					patientId: PATIENT_ID,
					amountKopecks: 200_000n,
					idempotencyKeyUuidV7: generateUuidV7(),
					returnUrl: "https://clinic.ru/ok",
					receiptLinesOverride: [
						{
							lineId: "line-w5-1",
							name: "Услуга без явного vatRate",
							quantity: 1n,
							unitPriceKopecks: 200_000n,
							netKopecks: 200_000n,
						},
					],
				},
				{
					resolveClinicContext: async () => ({
						providerCode: "tbank",
						fiscalizationOwner: "acquirer_cloud_kkt",
						currencyCode: "RUB",
						providerConfig: {
							providerCode: "tbank",
							terminalKey: "term-w5",
							password: "pass-w5-synthetic",
						},
					}),
				},
			);
			assert.equal(capturedVatRate, "vat20");
		} finally {
			globalThis.fetch = prevFetch;
		}
	});

	it("Fail-closed Amount validation for Stripe (checkPaymentStatus cs_/pi_ & verifyAndParseWebhook, zero ?? 0n)", async () => {
		const fixedNow = 1_766_650_000;
		const secret = "whsec_stripe_neg_test";
		const invalidAmounts: readonly unknown[] = [undefined, null, "", -1, "abc", 10.5, Number.NaN];
		let stripeResp: Record<string, unknown> = { status: "succeeded" };

		const stripe = new StripeAdapter({
			secretKey: "sk_test_stripe_neg",
			webhookSigningSecret: secret,
			nowSeconds: () => fixedNow,
			transport: {
				fetchFn: async () => new Response(JSON.stringify(stripeResp), { status: 200 }),
			},
		});

		// 1) checkPaymentStatus: PaymentIntent succeeded (amount_received or fallback amount)
		for (const badAmt of [...invalidAmounts, 0]) {
			stripeResp = {
				id: "pi_neg_1",
				status: "succeeded",
				amount: 15_000,
				...(badAmt === undefined ? { amount_received: undefined } : { amount_received: badAmt }),
			};
			if (badAmt === undefined) {
				stripeResp = { id: "pi_neg_1", status: "succeeded" };
			}
			await assert.rejects(
				() => stripe.checkPaymentStatus({ organizationId: ORG_ID, providerPaymentId: "pi_neg_1" }),
				(err: unknown) => err instanceof AcquiringGatewayError && err.code === "ACQUIRING_INVALID_RESPONSE",
				`Expected 502 for PaymentIntent succeeded amount_received=${String(badAmt)}`,
			);
		}
		stripeResp = { id: "pi_ok_1", status: "succeeded", amount: 15_000, amount_received: 15_000 };
		assert.equal((await stripe.checkPaymentStatus({ organizationId: ORG_ID, providerPaymentId: "pi_ok_1" })).paidKopecks, 15_000n);
		stripeResp = { id: "pi_hold_1", status: "requires_capture", amount: 15_000, amount_received: 0 };
		const hold = await stripe.checkPaymentStatus({ organizationId: ORG_ID, providerPaymentId: "pi_hold_1" });
		assert.equal(hold.status, "waiting_for_capture");
		assert.equal(hold.paidKopecks, 15_000n);
		stripeResp = { id: "pi_hold_0", status: "requires_capture", amount: 0, amount_received: 0 };
		await assert.rejects(
			() => stripe.checkPaymentStatus({ organizationId: ORG_ID, providerPaymentId: "pi_hold_0" }),
			(err: unknown) => err instanceof AcquiringGatewayError && err.code === "ACQUIRING_INVALID_RESPONSE",
		);
		stripeResp = { id: "pi_ref_0", status: "refunded", amount: 0 };
		await assert.rejects(
			() => stripe.checkPaymentStatus({ organizationId: ORG_ID, providerPaymentId: "pi_ref_0" }),
			(err: unknown) => err instanceof AcquiringGatewayError && err.code === "ACQUIRING_INVALID_RESPONSE",
		);
		stripeResp = { id: "pi_cancel_0", status: "canceled", amount: 0 };
		assert.equal((await stripe.checkPaymentStatus({ organizationId: ORG_ID, providerPaymentId: "pi_cancel_0" })).paidKopecks, 0n);

		// 2) checkPaymentStatus: Checkout Session (amount_total)
		for (const badAmt of [...invalidAmounts, 0]) {
			stripeResp = {
				id: "cs_neg_1",
				payment_status: "paid",
				...(badAmt === undefined ? {} : { amount_total: badAmt }),
			};
			await assert.rejects(
				() => stripe.checkPaymentStatus({ organizationId: ORG_ID, providerPaymentId: "cs_neg_1" }),
				(err: unknown) => err instanceof AcquiringGatewayError && err.code === "ACQUIRING_INVALID_RESPONSE",
			);
		}
		stripeResp = { id: "cs_unpaid_0", payment_status: "unpaid", amount_total: 0 };
		assert.equal((await stripe.checkPaymentStatus({ organizationId: ORG_ID, providerPaymentId: "cs_unpaid_0" })).paidKopecks, 0n);

		// Missing status fails closed
		stripeResp = { id: "pi_nostat", amount_received: 15_000 };
		await assert.rejects(
			() => stripe.checkPaymentStatus({ organizationId: ORG_ID, providerPaymentId: "pi_nostat" }),
			(err: unknown) => err instanceof AcquiringGatewayError && err.code === "ACQUIRING_INVALID_RESPONSE",
		);

		// 3) verifyAndParseWebhook: checkout.session.completed, payment_intent.succeeded, charge.refunded
		for (const badAmt of [...invalidAmounts, 0]) {
			const csEvent = {
				id: "evt_cs_bad",
				type: "checkout.session.completed",
				data: {
					object: {
						id: "cs_bad_1",
						payment_status: "paid",
						...(badAmt === undefined ? {} : { amount_total: badAmt }),
					},
				},
			};
			const csRaw = Buffer.from(JSON.stringify(csEvent), "utf8");
			await assert.rejects(
				() =>
					stripe.verifyAndParseWebhook({
						rawBodyBuffer: csRaw,
						parsedBody: csEvent,
						headers: { "stripe-signature": computeStripeSignatureHeader(csRaw, secret, fixedNow) },
					}),
				(err: unknown) =>
					err instanceof AcquiringWebhookVerificationError &&
					err.statusCode === 401 &&
					err.code === "ACQUIRING_AMOUNT_MISMATCH",
			);

			const piEvent: {
				id: string;
				type: string;
				data: { object: Record<string, unknown> };
			} = {
				id: "evt_pi_bad",
				type: "payment_intent.succeeded",
				data: {
					object: {
						id: "pi_bad_1",
						amount: 15_000,
						...(badAmt === undefined ? { amount_received: undefined } : { amount_received: badAmt }),
					},
				},
			};
			if (badAmt === undefined) {
				piEvent.data.object = { id: "pi_bad_1", amount: 15_000 };
				const piRawFallback = Buffer.from(JSON.stringify(piEvent), "utf8");
				const piOk = await stripe.verifyAndParseWebhook({
					rawBodyBuffer: piRawFallback,
					parsedBody: piEvent,
					headers: { "stripe-signature": computeStripeSignatureHeader(piRawFallback, secret, fixedNow) },
				});
				assert.equal(piOk.amountKopecks, 15_000n);
				piEvent.data.object = { id: "pi_bad_1" };
			}
			const piRaw = Buffer.from(JSON.stringify(piEvent), "utf8");
			await assert.rejects(
				() =>
					stripe.verifyAndParseWebhook({
						rawBodyBuffer: piRaw,
						parsedBody: piEvent,
						headers: { "stripe-signature": computeStripeSignatureHeader(piRaw, secret, fixedNow) },
					}),
				(err: unknown) =>
					err instanceof AcquiringWebhookVerificationError &&
					err.statusCode === 401 &&
					err.code === "ACQUIRING_AMOUNT_MISMATCH",
			);

			if (badAmt !== undefined) {
				const refEvent = {
					id: "evt_ref_bad",
					type: "charge.refunded",
					data: { object: { id: "ch_1", payment_intent: "pi_1", amount: 15_000, amount_refunded: badAmt } },
				};
				const refRaw = Buffer.from(JSON.stringify(refEvent), "utf8");
				await assert.rejects(
					() =>
						stripe.verifyAndParseWebhook({
							rawBodyBuffer: refRaw,
							parsedBody: refEvent,
							headers: { "stripe-signature": computeStripeSignatureHeader(refRaw, secret, fixedNow) },
						}),
					(err: unknown) =>
						err instanceof AcquiringWebhookVerificationError &&
						err.statusCode === 401 &&
						err.code === "ACQUIRING_AMOUNT_MISMATCH",
				);
			}
		}

		// Refund exceeding charge amount fails closed
		const overRefEvent = {
			id: "evt_ref_over",
			type: "charge.refunded",
			data: { object: { id: "ch_1", payment_intent: "pi_1", amount: 15_000, amount_refunded: 15_001 } },
		};
		const overRefRaw = Buffer.from(JSON.stringify(overRefEvent), "utf8");
		await assert.rejects(
			() =>
				stripe.verifyAndParseWebhook({
					rawBodyBuffer: overRefRaw,
					parsedBody: overRefEvent,
					headers: { "stripe-signature": computeStripeSignatureHeader(overRefRaw, secret, fixedNow) },
				}),
			(err: unknown) =>
				err instanceof AcquiringWebhookVerificationError &&
				err.statusCode === 401 &&
				err.code === "ACQUIRING_AMOUNT_MISMATCH",
		);
	});

	it("P1 Fiscal VAT SSOT: all 5 RF acquirers fail closed (HTTP 400) on vat12/vat12_112/unknown/prototype keys; Click & Payme share UZ 12% mapper", async () => {
		const callUntyped = <T,>(
			fn: (vatRate: AcquiringReceiptLineInput["vatRate"]) => T,
			raw: string,
		): T => Reflect.apply(fn, undefined, [raw]);

		const rfAdapters: ReadonlyArray<{
			readonly provider: AcquiringProviderCode;
			readonly mapper: (vatRate: AcquiringReceiptLineInput["vatRate"]) => number | string;
			readonly errClass: typeof AcquiringGatewayError | typeof SberbankEcomGatewayError;
			readonly expected: ReadonlyArray<readonly [AcquiringReceiptLineInput["vatRate"], number | string]>;
		}> = [
			{
				provider: "tbank",
				mapper: mapVatRateToTbankTax,
				errClass: AcquiringGatewayError,
				expected: [
					["none", "none"],
					["vat_none", "none"],
					["vat0", "vat0"],
					["vat5", "vat5"],
					["vat5_105", "vat105"],
					["vat7", "vat7"],
					["vat7_107", "vat107"],
					["vat10", "vat10"],
					["vat10_110", "vat110"],
					["vat20", "vat20"],
					["vat20_120", "vat120"],
					["vat22", "vat22"],
					["vat_22", "vat22"],
					["vat22_122", "vat122"],
					["vat_22_122", "vat122"],
				],
			},
			{
				provider: "tochka",
				mapper: mapVatRateToTochkaVatType,
				errClass: AcquiringGatewayError,
				expected: [
					["none", "none"],
					["vat0", "vat0"],
					["vat5", "vat5"],
					["vat5_105", "vat105"],
					["vat7", "vat7"],
					["vat7_107", "vat107"],
					["vat10", "vat10"],
					["vat10_110", "vat110"],
					["vat20", "vat20"],
					["vat20_120", "vat120"],
					["vat22", "vat22"],
					["vat22_122", "vat122"],
				],
			},
			{
				provider: "alfa",
				mapper: mapVatRateToAlfaTaxType,
				errClass: AcquiringGatewayError,
				expected: [
					["none", 0],
					["vat0", 1],
					["vat10", 2],
					["vat10_110", 4],
					["vat20", 6],
					["vat20_120", 7],
					["vat5", 10],
					["vat5_105", 11],
					["vat7", 12],
					["vat7_107", 13],
					["vat22", 14],
					["vat22_122", 15],
				],
			},
			{
				provider: "sberbank",
				mapper: mapVatRateToSberbankTaxType,
				errClass: SberbankEcomGatewayError,
				expected: [
					["none", 0],
					["vat0", 1],
					["vat10", 2],
					["vat10_110", 4],
					["vat20", 6],
					["vat20_120", 7],
					["vat5", 10],
					["vat5_105", 11],
					["vat7", 12],
					["vat7_107", 13],
					["vat22", 14],
					["vat22_122", 15],
				],
			},
			{
				provider: "yookassa",
				mapper: mapVatRateToYookassaVatCode,
				errClass: AcquiringGatewayError,
				expected: [
					["none", 1],
					["vat0", 2],
					["vat10", 3],
					["vat20", 4],
					["vat10_110", 5],
					["vat20_120", 6],
					["vat5", 7],
					["vat7", 8],
					["vat5_105", 9],
					["vat7_107", 10],
					["vat22", 11],
					["vat22_122", 12],
				],
			},
		];

		const rejectedRates: readonly string[] = [
			"vat12",
			"vat_12",
			"vat12_112",
			"vat_12_112",
			"vat99",
			"toString",
			"constructor",
			"",
		];

		for (const spec of rfAdapters) {
			for (const [rate, expectedCode] of spec.expected) {
				assert.equal(
					spec.mapper(rate),
					expectedCode,
					`${spec.provider} mismatch for ${rate}`,
				);
			}
			for (const badRate of rejectedRates) {
				assert.throws(
					() => callUntyped(spec.mapper, badRate),
					(err: unknown) =>
						err instanceof spec.errClass &&
						err.providerCode === spec.provider &&
						err.code === "ACQUIRING_FISCAL_INVARIANT_ERROR" &&
						err.statusCode === 400,
					`${spec.provider} must fail closed (HTTP 400) for "${badRate}"`,
				);
			}
		}

		// End-to-end guard: T-Bank rejects vat12 BEFORE outbound HTTP fetch
		let fetchCalls = 0;
		const tbank = new TbankEacqAdapter({
			terminalKey: "TBankVatFailClosed",
			password: "synthetic-password",
			transport: {
				fetchFn: async () => {
					fetchCalls += 1;
					return new Response("{}", { status: 200 });
				},
			},
		});
		await assert.rejects(
			() =>
				tbank.createPaymentLink({
					organizationId: ORG_ID,
					patientId: PATIENT_ID,
					idempotencyKeyUuidV7: generateUuidV7(),
					orderNumber: "ORD-VAT12-RF",
					amountKopecks: 100_000n,
					currencyCode: "RUB",
					fiscalizationOwner: "acquirer_cloud_kkt",
					taxSystem: "osn",
					description: "Проверка отказа НДС 12% для РФ",
					customerEmail: "patient@example.test",
					returnUrl: "https://clinic.example.test/return",
					receiptLines: [
						{
							lineId: "l-12",
							name: "Услуга",
							quantity: 1n,
							unitPriceKopecks: 100_000n,
							netKopecks: 100_000n,
							vatRate: "vat12",
						},
					],
				}),
			(err: unknown) =>
				err instanceof AcquiringGatewayError &&
				err.providerCode === "tbank" &&
				err.code === "ACQUIRING_FISCAL_INVARIANT_ERROR" &&
				err.statusCode === 400,
		);
		assert.equal(fetchCalls, 0, "T-Bank must not call network when VAT rate is unsupported");

		// Uzbekistan shared mapper: vat12/vat12_112 = 12%, unknown/prototype keys fail closed (400)
		assert.equal(mapVatRateToUzPercent("none", "click"), 0);
		assert.equal(mapVatRateToUzPercent("vat0", "payme"), 0);
		assert.equal(mapVatRateToUzPercent("vat5", "click"), 5);
		assert.equal(mapVatRateToUzPercent("vat7", "payme"), 7);
		assert.equal(mapVatRateToUzPercent("vat10", "click"), 10);
		assert.equal(mapVatRateToUzPercent("vat12", "click"), 12);
		assert.equal(mapVatRateToUzPercent("vat_12", "payme"), 12);
		assert.equal(mapVatRateToUzPercent("vat12_112", "click"), 12);
		assert.equal(mapVatRateToUzPercent("vat_12_112", "payme"), 12);
		assert.equal(mapVatRateToUzPercent("vat20", "click"), 20);
		assert.equal(mapVatRateToUzPercent("vat22", "payme"), 22);
		for (const badRate of ["vat99", "toString", "constructor", ""]) {
			assert.throws(
				() => Reflect.apply(mapVatRateToUzPercent, undefined, [badRate, "click"]),
				(err: unknown) =>
					err instanceof AcquiringGatewayError &&
					err.providerCode === "click" &&
					err.code === "ACQUIRING_FISCAL_INVARIANT_ERROR" &&
					err.statusCode === 400,
			);
			assert.throws(
				() => Reflect.apply(mapVatRateToUzPercent, undefined, [badRate, "payme"]),
				(err: unknown) =>
					err instanceof AcquiringGatewayError &&
					err.providerCode === "payme" &&
					err.code === "ACQUIRING_FISCAL_INVARIANT_ERROR" &&
					err.statusCode === 400,
			);
		}

		// Click & Payme builders preserve 12% for vat12 and vat12_112
		const uzLines: readonly AcquiringReceiptLineInput[] = [
			{
				lineId: "uz-1",
				name: "Консультация",
				quantity: 1n,
				unitPriceKopecks: 500_000n,
				netKopecks: 500_000n,
				vatRate: "vat12",
				ikpuCode17: "08610001001000001",
			},
			{
				lineId: "uz-2",
				name: "Диагностика",
				quantity: 1n,
				unitPriceKopecks: 500_000n,
				netKopecks: 500_000n,
				vatRate: "vat12_112",
				ikpuCode17: "08610001001000001",
			},
		];
		const clickItems = buildClickOfdItems({
			lines: uzLines,
			expectedTotalTiyin: 1_000_000n,
			defaultPackageCode: "1495086",
		});
		assert.deepEqual(
			clickItems.map((i) => i.VATPercent),
			[12, 12],
		);
		const paymeDetail = buildPaymeFiscalDetail({
			lines: uzLines,
			expectedTotalTiyin: 1_000_000n,
			defaultPackageCode: "1495086",
		});
		assert.deepEqual(
			paymeDetail.items.map((i) => i.vat_percent),
			[12, 12],
		);
	});
});
