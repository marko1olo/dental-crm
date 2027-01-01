/**
 * batch504CloudKkt6AdaptersSecurity6G.test.ts — 6G Security & WebTruth Regression Suite (Batch504 / Audit33-RO #1..#7).
 *
 * Fixture protocol sources (WebTruth 2026):
 * - ModulKassa: https://modulkassa.ru/api/fn/v1/doc (`email`/`phone`, `measure`: `pcs`/`g`/`kg`/`mltr`/`ltr`/`days`/`h`/`min`/`other`, statuses `QUEUED`/`PENDING`/`PRINTED`/`COMPLETED`/`FAILED`)
 * - Komtet Kassa: https://github.com/Komtet/komtet-kassa-python-sdk (`MeasureTypes` 0/10/11/40/41/70/71/72/255, HMAC-MD5 `X-HMAC-Signature`)
 * - LifePay Cloud Print: https://life-pay.ru/cloud-print (`mode: "email"` for email and/or SMS, `measurement_unit`, webhook `fiscal_data` `fnSn`/`fdNum`)
 * - CloudKassir / CloudPayments: https://cloudkassir.ru/ (`UnitCode`, `FnNumber`/`FiscalNumber`/`FiscalSign`, `Content-HMAC`)
 * - OFD.ru Ferma: https://ofd.ru/baza-znaniy/api-servisa-ferma (`CreateAuthToken`, `Measure` enum, `PaymentItems`, zero-sum 100% discount)
 * - Evotor Cloud & MobCashier: https://developers.evotor.ru/docs/mobcashier_api.html & https://developers.evotor.ru/docs/rest_documents.html (`COMBO_PAY`/`ADVANCE`/`CREDIT`/`SBP`, `paging.next_cursor`)
 * - FNS Order ED-7-20/662@ Table 114 (tag 2108): 0=piece, 10=gram, 11=kg, 40=ml, 41=l, 70=day, 71=hour, 72=minute, 255=other
 */

import assert from "node:assert/strict";
import crypto from "node:crypto";
import { after, describe, it } from "node:test";
import { generateUuidV7 } from "@dental/shared";
import { and, eq } from "drizzle-orm";
import Fastify from "fastify";
import { withTenantReadCtx, withTenantWriteCtx } from "../../db/rls.js";
import * as schema from "../../db/schema.js";
import { clinicEncryptedSecrets } from "../../db/schema/settingsV2.js";
import { outboundCircuitBreakerRegistry } from "../../lib/outboundCircuitBreaker.js";
import { registerCloudKktRoutes } from "../../routes/fiscal/cloudKktRoutes.js";
import {
	CloudKassirAdapter,
	CloudKktWebhookAuthError,
	type CloudKktMeasure,
	type CloudKktReceiptInput,
	computeCloudKassirHmacBase64,
	computeKomtetHmacMd5,
	EvotorCloudAdapter,
	EvotorCloudGatewayError,
	formatCloudKktMeasureRu,
	hasCompleteFiscalTriplet,
	KomtetKassaAdapter,
	LifePayAdapter,
	ModulKassaAdapter,
	OfdRuFermaAdapter,
	OfdRuFermaGatewayError,
	resolveTag2108Code,
} from "../../services/kkt/providers/index.js";
import { upsertClinicSecret } from "../../services/settings/clinicSecretVaultService.js";
import {
	fixtureUuid,
	purgeFixtureOrganizations,
} from "../support/fixtureOrganizations.js";

const TEST_NS = `b504-cloud-kkt-${generateUuidV7()}`;
const ORG_A = fixtureUuid(TEST_NS, 1);
const ORG_B = fixtureUuid(TEST_NS, 2);
const ORG_NO_SECRET = fixtureUuid(TEST_NS, 3);
const CREATED_ORGS = [ORG_A, ORG_B, ORG_NO_SECRET];

function createJsonResponse(body: unknown, status = 200): Response {
	return new Response(JSON.stringify(body), {
		status,
		headers: { "Content-Type": "application/json" },
	});
}

function makeBaseReceipt(
	overrides: Partial<CloudKktReceiptInput> = {},
): CloudKktReceiptInput {
	return {
		organizationId: ORG_A,
		externalRequestId: generateUuidV7(),
		operationType: "income",
		taxSystem: "usn_income",
		companyInn: "7707083893",
		paymentAddress: "https://clinic.example.ru",
		customerContact: "patient@clinic.example.ru",
		tenders: {
			cashKopecks: 100_000n,
			cardKopecks: 0n,
			sbpKopecks: 0n,
			advanceKopecks: 0n,
			creditKopecks: 0n,
		},
		items: [
			{
				lineId: "l-1",
				name: "Консультация стоматолога",
				unitPriceKopecks: 100_000n,
				quantity: 1n,
				vatRate: "none",
				isMedicalArt149: true,
				paymentSubject: "service",
				paymentMethod: "full_payment",
				measure: "piece",
			},
		],
		...overrides,
	};
}

function parseJsonRecord(raw: unknown): Record<string, unknown> {
	if (typeof raw !== "string") return {};
	const parsed: unknown = JSON.parse(raw);
	return parsed && typeof parsed === "object" && !Array.isArray(parsed)
		? (parsed as Record<string, unknown>)
		: {};
}

function resetTestCircuits(): void {
	for (const key of [
		`cloud_kkt:${ORG_A}:cloud_kassir:status`,
		`cloud_kkt:${ORG_B}:cloud_kassir:status`,
		`cloud_kkt:${ORG_A}:cloud_kassir:probe`,
		`cloud_kkt:${ORG_B}:cloud_kassir:probe`,
		`cloud_kkt:${ORG_A}:komtet_kassa:status`,
		`cloud_kkt:${ORG_B}:komtet_kassa:status`,
		`cloud_kkt:${ORG_A}:komtet_kassa:probe`,
		`cloud_kkt:${ORG_B}:komtet_kassa:probe`,
		`cloud_kkt:${ORG_A}:modul_kassa:status`,
		`cloud_kkt:${ORG_B}:modul_kassa:status`,
		`cloud_kkt:${ORG_A}:modul_kassa:probe`,
		`cloud_kkt:${ORG_B}:modul_kassa:probe`,
		`cloud_kkt:${ORG_A}:life_pay:status`,
		`cloud_kkt:${ORG_B}:life_pay:status`,
		`cloud_kkt:${ORG_A}:life_pay:probe`,
		`cloud_kkt:${ORG_B}:life_pay:probe`,
		`cloud_kkt:${ORG_A}:ofd_ru_ferma:status`,
		`cloud_kkt:${ORG_B}:ofd_ru_ferma:status`,
		`cloud_kkt:${ORG_A}:ofd_ru_ferma:status:auth`,
		`cloud_kkt:${ORG_B}:ofd_ru_ferma:status:auth`,
		`cloud_kkt:${ORG_A}:ofd_ru_ferma:probe`,
		`cloud_kkt:${ORG_B}:ofd_ru_ferma:probe`,
		`cloud_kkt:${ORG_A}:ofd_ru_ferma:probe:auth`,
		`cloud_kkt:${ORG_B}:ofd_ru_ferma:probe:auth`,
		`cloud_kkt:${ORG_A}:ofd_ru_ferma:receipt`,
		`cloud_kkt:${ORG_B}:ofd_ru_ferma:receipt`,
		`cloud_kkt:${ORG_A}:ofd_ru_ferma:receipt:auth`,
		`cloud_kkt:${ORG_B}:ofd_ru_ferma:receipt:auth`,
		`cloud_kkt:${ORG_A}:evotor_cloud:orders`,
		`cloud_kkt:${ORG_B}:evotor_cloud:orders`,
		`cloud_kkt:${ORG_A}:evotor_cloud:documents`,
		`cloud_kkt:${ORG_B}:evotor_cloud:documents`,
		`cloud_kkt:${ORG_A}:evotor_cloud:probe`,
		`cloud_kkt:${ORG_B}:evotor_cloud:probe`,
	]) {
		outboundCircuitBreakerRegistry.reset(key);
	}
}

describe("Batch504 6G: Cloud KKT 6 Adapters Security, Fail-Closed FN/FD/FPD & Tenant Circuit Isolation", () => {
	after(async () => {
		resetTestCircuits();
		await purgeFixtureOrganizations(CREATED_ORGS);
	});

	it("1. ModulKassa: webhook fails closed without webhookSecret, splits phone vs email, and enforces FN/FD/FPD triplet", async () => {
		const rawBody = Buffer.from(
			JSON.stringify({
				id: "mk-1",
				docNum: "req-1",
				status: "COMPLETED",
				fiscalInfo: { fnNumber: "996001", fnDocNumber: "101", fnDocMark: "555" },
			}),
			"utf8",
		);
		const noSecret = new ModulKassaAdapter({
			organizationId: ORG_A,
			username: "u",
			password: "p",
		});
		assert.throws(
			() =>
				noSecret.verifyWebhook({
					rawBodyBuffer: rawBody,
					parsedBody: parseJsonRecord(rawBody.toString("utf8")),
					headers: {},
				}),
			(err: unknown) =>
				err instanceof CloudKktWebhookAuthError && err.statusCode === 401,
		);

		const capturedBodies: Array<Record<string, unknown>> = [];
		let responseBody: Record<string, unknown> = { id: "mk-1", status: "COMPLETED" };
		const adapter = new ModulKassaAdapter({
			organizationId: ORG_A,
			username: "u",
			password: "p",
			webhookSecret: "mk-wh-secret",
			transport: {
				fetchFn: async (_url, init) => {
					capturedBodies.push(parseJsonRecord(init?.body));
					return createJsonResponse(responseBody);
				},
			},
		});

		// Phone goes to `phone`, never `email`
		const phoneRes = await adapter.createReceipt(
			makeBaseReceipt({ customerContact: "+79991234567" }),
		);
		assert.equal(capturedBodies[0]?.phone, "+79991234567");
		assert.equal(capturedBodies[0]?.email, undefined);
		// COMPLETED without FN/FD/FPD must NOT become "printed"
		assert.equal(phoneRes.status, "pending");

		// Email goes to `email`, never `phone`
		responseBody = {
			id: "mk-2",
			status: "COMPLETED",
			fiscalInfo: { fnNumber: "996001", fnDocNumber: "102", fnDocMark: "666" },
		};
		const emailRes = await adapter.createReceipt(
			makeBaseReceipt({ customerContact: "patient@example.ru" }),
		);
		assert.equal(capturedBodies[1]?.email, "patient@example.ru");
		assert.equal(capturedBodies[1]?.phone, undefined);
		assert.equal(emailRes.status, "printed");

		// Status endpoint: COMPLETED without triplet -> pending; PENDING with triplet -> pending; FAILED -> failed
		responseBody = { id: "mk-3", status: "COMPLETED", fiscalInfo: { fnNumber: "996001" } };
		assert.equal((await adapter.getReceiptStatus("mk-3")).status, "pending");
		responseBody = {
			id: "mk-3",
			status: "PENDING",
			fiscalInfo: { fnNumber: "996001", fnDocNumber: "103", fnDocMark: "777" },
		};
		assert.equal((await adapter.getReceiptStatus("mk-3")).status, "pending");
		responseBody = { id: "mk-3", status: "FAILED" };
		assert.equal((await adapter.getReceiptStatus("mk-3")).status, "failed");

		// Webhook verification: incomplete triplet -> pending, PENDING -> pending, valid COMPLETED+triplet -> printed
		const sign = (buf: Buffer) =>
			crypto.createHmac("sha256", "mk-wh-secret").update(buf).digest("hex");
		const incompleteBuf = Buffer.from(
			JSON.stringify({ id: "mk-4", docNum: "req-4", status: "COMPLETED", fiscalInfo: { fnNumber: "996001" } }),
			"utf8",
		);
		assert.equal(
			adapter.verifyWebhook({
				rawBodyBuffer: incompleteBuf,
				parsedBody: parseJsonRecord(incompleteBuf.toString("utf8")),
				headers: { "x-modul-signature": sign(incompleteBuf) },
			}).status,
			"pending",
		);
		const queuedBuf = Buffer.from(
			JSON.stringify({ id: "mk-5", docNum: "req-5", status: "QUEUED", fiscalInfo: { fnNumber: "996001", fnDocNumber: "105", fnDocMark: "888" } }),
			"utf8",
		);
		assert.equal(
			adapter.verifyWebhook({
				rawBodyBuffer: queuedBuf,
				parsedBody: parseJsonRecord(queuedBuf.toString("utf8")),
				headers: { "x-modul-signature": sign(queuedBuf) },
			}).status,
			"pending",
		);
		assert.equal(
			adapter.verifyWebhook({
				rawBodyBuffer: rawBody,
				parsedBody: parseJsonRecord(rawBody.toString("utf8")),
				headers: { "x-modul-signature": sign(rawBody) },
			}).status,
			"printed",
		);
	});

	it("2. Komtet, LifePay, CloudKassir, and OFD.ru Ferma fail closed on missing secrets/URLs, query leakage, and incomplete FN/FD/FPD", async () => {
		// Komtet: missing webhookUrlForVerify -> CloudKktWebhookAuthError (never sign "")
		const komtetNoUrl = new KomtetKassaAdapter({
			organizationId: ORG_A,
			shopId: "s",
			secretKey: "k-secret",
			queueId: "q1",
			transport: {
				fetchFn: async () => createJsonResponse({ id: "kt-1", state: "done" }),
			},
		});
		const ktBody = Buffer.from(JSON.stringify({ id: "kt-1", external_id: "e1", state: "done" }), "utf8");
		assert.throws(
			() =>
				komtetNoUrl.verifyWebhook({
					rawBodyBuffer: ktBody,
					parsedBody: parseJsonRecord(ktBody.toString("utf8")),
					headers: { "x-hmac-signature": computeKomtetHmacMd5("POST", "", ktBody.toString("utf8"), "k-secret") },
				}),
			CloudKktWebhookAuthError,
		);
		assert.equal((await komtetNoUrl.createReceipt(makeBaseReceipt())).status, "pending");
		assert.equal((await komtetNoUrl.getReceiptStatus("kt-1")).status, "pending");

		const verifyUrl = "https://crm.example.ru/api/fiscal/cloud/webhooks/komtet_kassa";
		const komtet = new KomtetKassaAdapter({
			organizationId: ORG_A,
			shopId: "s",
			secretKey: "k-secret",
			queueId: "q1",
			webhookUrlForVerify: verifyUrl,
		});
		const ktNew = Buffer.from(JSON.stringify({ id: "kt-2", external_id: "e2", state: "new" }), "utf8");
		assert.equal(
			komtet.verifyWebhook({
				rawBodyBuffer: ktNew,
				parsedBody: parseJsonRecord(ktNew.toString("utf8")),
				headers: { "x-hmac-signature": computeKomtetHmacMd5("POST", verifyUrl, ktNew.toString("utf8"), "k-secret") },
			}).status,
			"pending",
		);
		const ktNoTriplet = Buffer.from(
			JSON.stringify({ id: "kt-3", external_id: "e3", state: "done", fiscal_data: { fn_number: "996" } }),
			"utf8",
		);
		assert.equal(
			komtet.verifyWebhook({
				rawBodyBuffer: ktNoTriplet,
				parsedBody: parseJsonRecord(ktNoTriplet.toString("utf8")),
				headers: { "x-hmac-signature": computeKomtetHmacMd5("POST", verifyUrl, ktNoTriplet.toString("utf8"), "k-secret") },
			}).status,
			"pending",
		);
		const ktDone = Buffer.from(
			JSON.stringify({
				id: "kt-4",
				external_id: "e4",
				state: "done",
				fiscal_data: { fn_number: "996001", i: "10", fp: "222" },
			}),
			"utf8",
		);
		assert.equal(
			komtet.verifyWebhook({
				rawBodyBuffer: ktDone,
				parsedBody: parseJsonRecord(ktDone.toString("utf8")),
				headers: { "x-hmac-signature": computeKomtetHmacMd5("POST", verifyUrl, ktDone.toString("utf8"), "k-secret") },
			}).status,
			"printed",
		);

		// LifePay: no fallback to apiKey in verifyWebhook, no apikey=/login= in query strings, documented mode: "email" for phone
		const seenUrls: string[] = [];
		const seenLpBodies: Array<Record<string, unknown>> = [];
		let lpStatusResponse: Record<string, unknown> = {
			code: 0,
			data: { uuid: "lp-1", status: "printed", fn_number: "996001" },
		};
		const lpNoSecret = new LifePayAdapter({
			organizationId: ORG_A,
			apiKey: "super-secret-apikey",
			login: "79990001122",
			transport: {
				fetchFn: async (url, init) => {
					seenUrls.push(String(url));
					if (init?.body) seenLpBodies.push(parseJsonRecord(init.body));
					return createJsonResponse(lpStatusResponse);
				},
			},
		});
		const lpRaw = Buffer.from(JSON.stringify({ uuid: "lp-1", ext_id: "e-lp", status: "printed" }), "utf8");
		assert.throws(
			() =>
				lpNoSecret.verifyWebhook({
					rawBodyBuffer: lpRaw,
					parsedBody: parseJsonRecord(lpRaw.toString("utf8")),
					headers: {
						"x-lifepay-signature": crypto
							.createHmac("sha256", "super-secret-apikey")
							.update(lpRaw)
							.digest("hex"),
					},
				}),
			CloudKktWebhookAuthError,
		);
		assert.equal((await lpNoSecret.getReceiptStatus("lp-1")).status, "pending");
		assert.equal((await lpNoSecret.healthProbe()).ok, true);
		for (const u of seenUrls) {
			assert.equal(u.includes("apikey="), false, `Secret leaked in query: ${u}`);
			assert.equal(u.includes("login="), false, `Login leaked in query: ${u}`);
			assert.equal(u.includes("super-secret-apikey"), false);
		}
		const lpPhoneRes = await lpNoSecret.createReceipt(
			makeBaseReceipt({ customerContact: "+79998887766" }),
		);
		assert.equal(lpPhoneRes.status, "pending");
		assert.equal(seenLpBodies[0]?.customer_phone, "+79998887766");
		assert.equal(seenLpBodies[0]?.customer_email, undefined);
		assert.equal(seenLpBodies[0]?.mode, "email");

		lpStatusResponse = {
			code: 0,
			data: {
				uuid: "lp-1",
				status: "printed",
				fn_number: "996001",
				fiscal_document_number: "44",
				fiscal_document_attribute: "999",
			},
		};
		assert.equal((await lpNoSecret.getReceiptStatus("lp-1")).status, "printed");

		const lpWithSecret = new LifePayAdapter({
			organizationId: ORG_A,
			apiKey: "super-secret-apikey",
			login: "79990001122",
			webhookSecret: "lp-wh-secret",
		});
		const lpSign = (b: Buffer) =>
			crypto.createHmac("sha256", "lp-wh-secret").update(b).digest("hex");
		const lpNestedComplete = Buffer.from(
			JSON.stringify({
				data: {
					uuid: "lp-2",
					ext_id: "e-lp-2",
					status: "printed",
					fiscal_data: { fnSn: "996002", fdNum: "55", fpd: "7788" },
				},
			}),
			"utf8",
		);
		assert.equal(
			lpWithSecret.verifyWebhook({
				rawBodyBuffer: lpNestedComplete,
				parsedBody: parseJsonRecord(lpNestedComplete.toString("utf8")),
				headers: { "x-lifepay-signature": lpSign(lpNestedComplete) },
			}).status,
			"printed",
		);
		assert.equal(
			lpWithSecret.verifyWebhook({
				rawBodyBuffer: lpRaw,
				parsedBody: parseJsonRecord(lpRaw.toString("utf8")),
				headers: { "x-lifepay-signature": lpSign(lpRaw) },
			}).status,
			"pending",
		);

		// CloudKassir verifyWebhook: missing FnNumber -> pending; full triplet -> printed; ErrorCode != 0 -> failed
		const ck = new CloudKassirAdapter({
			organizationId: ORG_A,
			publicId: "pk",
			apiSecret: "ck-sec",
		});
		const ckPartial = Buffer.from(
			JSON.stringify({ Id: "ck-1", InvoiceId: "inv-ck", FiscalNumber: "12", FiscalSign: "34" }),
			"utf8",
		);
		assert.equal(
			ck.verifyWebhook({
				rawBodyBuffer: ckPartial,
				parsedBody: parseJsonRecord(ckPartial.toString("utf8")),
				headers: { "content-hmac": computeCloudKassirHmacBase64(ckPartial, "ck-sec") },
			}).status,
			"pending",
		);
		const ckFull = Buffer.from(
			JSON.stringify({ Id: "ck-1", InvoiceId: "inv-ck", FnNumber: "996", FiscalNumber: "12", FiscalSign: "34" }),
			"utf8",
		);
		assert.equal(
			ck.verifyWebhook({
				rawBodyBuffer: ckFull,
				parsedBody: parseJsonRecord(ckFull.toString("utf8")),
				headers: { "content-hmac": computeCloudKassirHmacBase64(ckFull, "ck-sec") },
			}).status,
			"printed",
		);

		// OFD.ru Ferma parseWebhookUnverified: NEW or missing triplet -> pending; CONFIRMED + triplet -> printed
		const ferma = new OfdRuFermaAdapter({
			organizationId: ORG_A,
			login: "ferma-u",
			password: "ferma-p",
		});
		const fPending = {
			Status: "Success",
			Data: { ReceiptId: "f1", StatusCode: 0, StatusName: "NEW", Device: { FN: "996", FDN: "1", FPD: "2" } },
		};
		assert.equal(
			ferma.parseWebhookUnverified({
				rawBodyBuffer: Buffer.from(JSON.stringify(fPending)),
				parsedBody: fPending,
				headers: {},
			}).status,
			"pending",
		);
		const fNoTriplet = {
			Status: "Success",
			Data: { ReceiptId: "f2", StatusCode: 2, StatusName: "CONFIRMED", Device: { FN: "996" } },
		};
		assert.equal(
			ferma.parseWebhookUnverified({
				rawBodyBuffer: Buffer.from(JSON.stringify(fNoTriplet)),
				parsedBody: fNoTriplet,
				headers: {},
			}).status,
			"pending",
		);
		const fConfirmed = {
			Status: "Success",
			Data: { ReceiptId: "f3", StatusCode: 2, StatusName: "CONFIRMED", Device: { FN: "996", FDN: "1", FPD: "2" } },
		};
		assert.equal(
			ferma.parseWebhookUnverified({
				rawBodyBuffer: Buffer.from(JSON.stringify(fConfirmed)),
				parsedBody: fConfirmed,
				headers: {},
			}).status,
			"printed",
		);

		assert.equal(hasCompleteFiscalTriplet({ fnSerial: "1", fiscalDocumentNumber: "2", fiscalSign: "" }), false);
		assert.equal(hasCompleteFiscalTriplet({ fnSerial: "1", fiscalDocumentNumber: "2", fiscalSign: "3" }), true);
	});

	it("3. Real PG18 cloudKktRoutes webhook: refuses missing secret (401), blocks printed without FN/FD/FPD, updates payments on complete triplet, and blocks downgrade", async () => {
		await purgeFixtureOrganizations([ORG_A, ORG_NO_SECRET]);
		const clinicId = fixtureUuid(TEST_NS, 11);
		const patientId = fixtureUuid(TEST_NS, 21);
		const paymentId = fixtureUuid(TEST_NS, 31);
		const extReqId = generateUuidV7();
		const whSecret = "pg18-modul-wh-secret-2026";

		for (const [orgId, name] of [
			[ORG_A, "Клиника МодульКасса Тест"],
			[ORG_NO_SECRET, "Клиника Без Секрета Вебхука"],
		] as const) {
			await withTenantWriteCtx(orgId, async (tx) => {
				await tx.insert(schema.organizations).values({
					id: orgId,
					name,
					inn: "7707083893",
				});
				await tx.insert(schema.clinics).values({
					id: orgId === ORG_A ? clinicId : fixtureUuid(TEST_NS, 12),
					organizationId: orgId,
					name,
					legalInn: "7707083893",
					timezone: "Europe/Moscow",
				});
				await tx.insert(schema.clinicSettingsV2).values([
					{
						organizationId: orgId,
						scopeType: "org",
						scopeId: orgId,
						settingKey: "hardware.kkt.cloud.modul.username",
						valueJson: "modul-user",
					},
				]);
			});
			await upsertClinicSecret({
				organizationId: orgId,
				scopeType: "org",
				scopeId: orgId,
				secretKey: "kkt.modul.password",
				providerGroup: "kkt",
				plaintextValue: "modul-password",
			});
		}

		await upsertClinicSecret({
			organizationId: ORG_A,
			scopeType: "org",
			scopeId: ORG_A,
			secretKey: "kkt.modul.webhook_secret",
			providerGroup: "kkt",
			plaintextValue: whSecret,
		});

		await withTenantWriteCtx(ORG_A, async (tx) => {
			await tx.insert(schema.patients).values({
				id: patientId,
				organizationId: ORG_A,
				fullName: "Пациент Вебхук Тест",
			});
			await tx.insert(schema.payments).values({
				id: paymentId,
				organizationId: ORG_A,
				clinicId,
				patientId,
				amountKopecks: 150_000n,
				method: "card",
				status: "paid",
				fiscalReceipt: {
					cardKopecks: 150_000,
					provider: "modul_kassa",
				},
			});
			await tx.insert(schema.fiscalReceiptQueue).values({
				organizationId: ORG_A,
				paymentId,
				fiscalProvider: "modul_kassa",
				externalRequestId: extReqId,
				receiptType: "income",
				status: "pending_print",
				payloadJson: { externalRequestId: extReqId, providerCode: "modul_kassa" },
			});
		});

		const app = Fastify({ logger: false });
		await registerCloudKktRoutes(app);
		await app.ready();

		try {
			// Org without webhook_secret MUST get 401
			const unconfiguredRes = await app.inject({
				method: "POST",
				url: `/api/fiscal/cloud/webhooks/modul_kassa?organizationId=${ORG_NO_SECRET}`,
				headers: { "content-type": "application/json" },
				payload: JSON.stringify({
					id: "mk-evil",
					docNum: extReqId,
					status: "COMPLETED",
					fiscalInfo: { fnNumber: "1", fnDocNumber: "2", fnDocMark: "3" },
				}),
			});
			assert.equal(unconfiguredRes.statusCode, 401);

			const sign = (payload: string) =>
				crypto.createHmac("sha256", whSecret).update(Buffer.from(payload, "utf8")).digest("hex");

			// Signed COMPLETED missing fnDocMark -> pending, queue stays pending_print, payment untouched
			const partialPayload = JSON.stringify({
				id: "mk-pg-1",
				docNum: extReqId,
				status: "COMPLETED",
				fiscalInfo: { fnNumber: "996044", fnDocNumber: "441" },
			});
			const partialRes = await app.inject({
				method: "POST",
				url: `/api/fiscal/cloud/webhooks/modul_kassa?organizationId=${ORG_A}`,
				headers: {
					"content-type": "application/json",
					"x-modul-signature": sign(partialPayload),
				},
				payload: partialPayload,
			});
			assert.equal(partialRes.statusCode, 200);
			assert.equal(parseJsonRecord(partialRes.body).status, "pending");

			const [afterPartialQ] = await withTenantReadCtx(ORG_A, (tx) =>
				tx
					.select()
					.from(schema.fiscalReceiptQueue)
					.where(
						and(
							eq(schema.fiscalReceiptQueue.organizationId, ORG_A),
							eq(schema.fiscalReceiptQueue.externalRequestId, extReqId),
						),
					)
					.limit(1),
			);
			assert.equal(afterPartialQ?.status, "pending_print");
			const [afterPartialPay] = await withTenantReadCtx(ORG_A, (tx) =>
				tx
					.select()
					.from(schema.payments)
					.where(
						and(
							eq(schema.payments.organizationId, ORG_A),
							eq(schema.payments.id, paymentId),
						),
					)
					.limit(1),
			);
			assert.equal(afterPartialPay?.fiscalReceiptNumber, null);

			// Full triplet -> printed, queue printed, payment fiscalReceipt* merged
			const fullPayload = JSON.stringify({
				id: "mk-pg-1",
				docNum: extReqId,
				status: "COMPLETED",
				fiscalInfo: { fnNumber: "996044", fnDocNumber: "441", fnDocMark: "889900" },
			});
			const fullRes = await app.inject({
				method: "POST",
				url: `/api/fiscal/cloud/webhooks/modul_kassa?organizationId=${ORG_A}`,
				headers: {
					"content-type": "application/json",
					"x-modul-signature": sign(fullPayload),
				},
				payload: fullPayload,
			});
			assert.equal(fullRes.statusCode, 200);
			assert.equal(parseJsonRecord(fullRes.body).status, "printed");

			const [afterFullQ] = await withTenantReadCtx(ORG_A, (tx) =>
				tx
					.select()
					.from(schema.fiscalReceiptQueue)
					.where(
						and(
							eq(schema.fiscalReceiptQueue.organizationId, ORG_A),
							eq(schema.fiscalReceiptQueue.externalRequestId, extReqId),
						),
					)
					.limit(1),
			);
			assert.equal(afterFullQ?.status, "printed");
			const [afterFullPay] = await withTenantReadCtx(ORG_A, (tx) =>
				tx
					.select()
					.from(schema.payments)
					.where(
						and(
							eq(schema.payments.organizationId, ORG_A),
							eq(schema.payments.id, paymentId),
						),
					)
					.limit(1),
			);
			assert.equal(afterFullPay?.fiscalReceiptNumber, "441");
			assert.ok(afterFullPay?.fiscalReceiptIssuedAt);
			assert.equal(afterFullPay?.fiscalReceipt?.fn, "996044");
			assert.equal(afterFullPay?.fiscalReceipt?.fd, "441");
			assert.equal(afterFullPay?.fiscalReceipt?.fpd, "889900");
			assert.equal(afterFullPay?.fiscalReceipt?.cardKopecks, 150_000);

			// Subsequent FAILED webhook MUST NOT downgrade printed receipt
			const failedPayload = JSON.stringify({
				id: "mk-pg-1",
				docNum: extReqId,
				status: "FAILED",
			});
			const failedRes = await app.inject({
				method: "POST",
				url: `/api/fiscal/cloud/webhooks/modul_kassa?organizationId=${ORG_A}`,
				headers: {
					"content-type": "application/json",
					"x-modul-signature": sign(failedPayload),
				},
				payload: failedPayload,
			});
			assert.equal(failedRes.statusCode, 200);
			const [afterFailQ] = await withTenantReadCtx(ORG_A, (tx) =>
				tx
					.select()
					.from(schema.fiscalReceiptQueue)
					.where(
						and(
							eq(schema.fiscalReceiptQueue.organizationId, ORG_A),
							eq(schema.fiscalReceiptQueue.externalRequestId, extReqId),
						),
					)
					.limit(1),
			);
			assert.equal(afterFailQ?.status, "printed");

			// Clean up secrets explicitly before org purge in after()
			await withTenantWriteCtx(ORG_A, (tx) =>
				tx.delete(clinicEncryptedSecrets).where(eq(clinicEncryptedSecrets.organizationId, ORG_A)),
			);
		} finally {
			await app.close();
		}

		// Route-level defense-in-depth: even if an adapter returns status="printed" without triplet, cloudKktRoutes must downgrade to "pending"
		const defenseApp = Fastify({ logger: false });
		await registerCloudKktRoutes(defenseApp, {
			txRunnerFactory: (orgId) => ({
				runReadTx: (fn) => withTenantReadCtx(orgId, fn),
				runWriteTx: (fn) => withTenantWriteCtx(orgId, fn),
			}),
			serviceDeps: {
				allowEnvFallback: true,
				adapterFactory: () => ({
					providerCode: "modul_kassa",
					createReceipt: async () => {
						throw new Error("unused");
					},
					getReceiptStatus: async () => {
						throw new Error("unused");
					},
					verifyWebhook: () => ({
						providerCode: "modul_kassa",
						providerReceiptId: "mk-route-guard",
						externalRequestId: extReqId,
						status: "printed",
						fnSerial: "996044",
						fiscalDocumentNumber: "441",
						issuedAtIso: new Date().toISOString(),
					}),
					healthProbe: async () => ({
						providerCode: "modul_kassa",
						ok: true,
						latencyMs: 1,
						humanMessageRu: "OK",
					}),
				}),
			},
		});
		await defenseApp.ready();
		const prevUser = process.env.MODULKASSA_USERNAME;
		const prevPass = process.env.MODULKASSA_PASSWORD;
		process.env.MODULKASSA_USERNAME = "guard-u";
		process.env.MODULKASSA_PASSWORD = "guard-p";
		try {
			const guardRes = await defenseApp.inject({
				method: "POST",
				url: `/api/fiscal/cloud/webhooks/modul_kassa?organizationId=${ORG_NO_SECRET}`,
				headers: { "content-type": "application/json" },
				payload: JSON.stringify({ id: "mk-route-guard", docNum: extReqId }),
			});
			assert.equal(guardRes.statusCode, 200);
			assert.equal(parseJsonRecord(guardRes.body).status, "pending");
		} finally {
			if (prevUser === undefined) delete process.env.MODULKASSA_USERNAME;
			else process.env.MODULKASSA_USERNAME = prevUser;
			if (prevPass === undefined) delete process.env.MODULKASSA_PASSWORD;
			else process.env.MODULKASSA_PASSWORD = prevPass;
			await defenseApp.close();
		}
	});

	it("4. Tenant-scoped circuitKey across ALL 6 adapters: tripping tenant A never opens tenant B's circuit", async () => {
		resetTestCircuits();
		const cbOpts = { failureThreshold: 2, resetTimeoutMs: 60_000 };

		const makeTransport = (shouldFail: boolean, provider: string) => ({
			circuitBreakerOptions: cbOpts,
			fetchFn: async (url: string | URL | Request) => {
				const u = String(url);
				if (provider === "ofd_ru_ferma" && u.includes("CreateAuthToken")) {
					if (shouldFail) return createJsonResponse({ Status: "Failed" }, 500);
					return createJsonResponse({
						Status: "Success",
						Data: { AuthToken: "tok-b", ExpirationDateUtc: "2030-01-01T00:00:00" },
					});
				}
				if (shouldFail) return createJsonResponse({ error: "boom" }, 500);
				if (provider === "evotor_cloud") {
					return createJsonResponse({ items: [{ uuid: "doc-1", fnNumber: "1", number: "2", fiscalSign: "3" }] });
				}
				if (provider === "ofd_ru_ferma") {
					return createJsonResponse({ Status: "Success", Data: { StatusCode: 2, StatusName: "CONFIRMED", Device: { FN: "1", FDN: "2", FPD: "3" } } });
				}
				return createJsonResponse({ Success: true, id: "ok", status: "COMPLETED", state: "done", data: { status: "printed", fn_number: "1", fiscal_document_number: "2", fiscal_document_attribute: "3" }, fiscalInfo: { fnNumber: "1", fnDocNumber: "2", fnDocMark: "3" }, fiscal_data: { fn_number: "1", i: "2", fp: "3" }, Model: { FnNumber: "1", FiscalNumber: "2", FiscalSign: "3" } });
			},
		});

		const pairs = [
			{
				name: "cloud_kassir",
				a: new CloudKassirAdapter({ organizationId: ORG_A, publicId: "a", apiSecret: "sa", transport: makeTransport(true, "cloud_kassir") }),
				b: new CloudKassirAdapter({ organizationId: ORG_B, publicId: "b", apiSecret: "sb", transport: makeTransport(false, "cloud_kassir") }),
			},
			{
				name: "komtet_kassa",
				a: new KomtetKassaAdapter({ organizationId: ORG_A, shopId: "a", secretKey: "sa", queueId: "q", transport: makeTransport(true, "komtet_kassa") }),
				b: new KomtetKassaAdapter({ organizationId: ORG_B, shopId: "b", secretKey: "sb", queueId: "q", transport: makeTransport(false, "komtet_kassa") }),
			},
			{
				name: "modul_kassa",
				a: new ModulKassaAdapter({ organizationId: ORG_A, username: "a", password: "sa", transport: makeTransport(true, "modul_kassa") }),
				b: new ModulKassaAdapter({ organizationId: ORG_B, username: "b", password: "sb", transport: makeTransport(false, "modul_kassa") }),
			},
			{
				name: "life_pay",
				a: new LifePayAdapter({ organizationId: ORG_A, apiKey: "a", login: "la", transport: makeTransport(true, "life_pay") }),
				b: new LifePayAdapter({ organizationId: ORG_B, apiKey: "b", login: "lb", transport: makeTransport(false, "life_pay") }),
			},
			{
				name: "ofd_ru_ferma",
				a: new OfdRuFermaAdapter({ organizationId: ORG_A, login: `ferma-trip-${TEST_NS}`, password: "sa", transport: makeTransport(true, "ofd_ru_ferma") }),
				b: new OfdRuFermaAdapter({ organizationId: ORG_B, login: `ferma-ok-${TEST_NS}`, password: "sb", transport: makeTransport(false, "ofd_ru_ferma") }),
			},
			{
				name: "evotor_cloud",
				a: new EvotorCloudAdapter({ organizationId: ORG_A, mode: "inventory_readonly", cloudToken: "ta", storeUuid: "st-a", transport: makeTransport(true, "evotor_cloud") }),
				b: new EvotorCloudAdapter({ organizationId: ORG_B, mode: "inventory_readonly", cloudToken: "tb", storeUuid: "st-b", transport: makeTransport(false, "evotor_cloud") }),
			},
		] as const;

		for (const pair of pairs) {
			// Trip tenant A status breaker (2x HTTP 500)
			for (let i = 0; i < 2; i += 1) {
				if (pair.name === "ofd_ru_ferma") {
					await assert.rejects(() => pair.a.getReceiptStatus("id-1"));
				} else {
					const r = await pair.a.getReceiptStatus("id-1");
					assert.equal(r.status, "failed", `${pair.name} A should fail on 500`);
				}
			}
			// Tenant A is now OPEN (short-circuited), tenant B MUST still be CLOSED and succeed
			const keyA =
				pair.name === "evotor_cloud"
					? `cloud_kkt:${ORG_A}:evotor_cloud:documents`
					: pair.name === "ofd_ru_ferma"
						? `cloud_kkt:${ORG_A}:ofd_ru_ferma:status:auth`
						: `cloud_kkt:${ORG_A}:${pair.name}:status`;
			const keyB =
				pair.name === "evotor_cloud"
					? `cloud_kkt:${ORG_B}:evotor_cloud:documents`
					: pair.name === "ofd_ru_ferma"
						? `cloud_kkt:${ORG_B}:ofd_ru_ferma:status:auth`
						: `cloud_kkt:${ORG_B}:${pair.name}:status`;
			assert.equal(outboundCircuitBreakerRegistry.getState(keyA), "OPEN", `${pair.name} A circuit must OPEN`);
			const bStatus = await pair.b.getReceiptStatus("doc-1");
			assert.equal(bStatus.status, "printed", `${pair.name} B must stay unaffected`);
			assert.equal(outboundCircuitBreakerRegistry.getState(keyB), "CLOSED", `${pair.name} B circuit must stay CLOSED`);

			// Probe breakers are also tenant-isolated
			await pair.a.healthProbe();
			await pair.a.healthProbe();
			assert.equal(
				outboundCircuitBreakerRegistry.getState(
					pair.name === "ofd_ru_ferma"
						? `cloud_kkt:${ORG_A}:ofd_ru_ferma:probe:auth`
						: `cloud_kkt:${ORG_A}:${pair.name}:probe`,
				),
				"OPEN",
			);
			const bProbe = await pair.b.healthProbe();
			assert.equal(bProbe.ok, true, `${pair.name} B healthProbe must stay healthy`);
		}
	});

	it("5. OFD.ru Ferma: shared BoundedTtlMap tokenCache survives new instances per org, rejects empty tenders on non-zero receipt, and handles 0-sum receipt", async () => {
		let authCalls = 0;
		const capturedPayloads: Array<Record<string, unknown>> = [];
		const loginShared = `shared-cache-${TEST_NS}`;
		const fetchFn: typeof fetch = async (url, init) => {
			const u = String(url);
			if (u.includes("CreateAuthToken")) {
				authCalls += 1;
				return createJsonResponse({
					Status: "Success",
					Data: {
						AuthToken: `tok-${authCalls}`,
						ExpirationDateUtc: "2030-01-01T00:00:00",
					},
				});
			}
			capturedPayloads.push(parseJsonRecord(init?.body));
			return createJsonResponse({ Status: "Success", Data: { ReceiptId: "f-rec-1" } });
		};

		const inst1 = new OfdRuFermaAdapter({ organizationId: ORG_A, login: loginShared, password: "p", transport: { fetchFn } });
		const inst2 = new OfdRuFermaAdapter({ organizationId: ORG_A, login: loginShared, password: "p", transport: { fetchFn } });
		const instOtherOrg = new OfdRuFermaAdapter({ organizationId: ORG_B, login: loginShared, password: "p", transport: { fetchFn } });

		await inst1.createReceipt(makeBaseReceipt({ organizationId: ORG_A }));
		await inst2.createReceipt(makeBaseReceipt({ organizationId: ORG_A }));
		assert.equal(authCalls, 1, "New instance for same org/baseUrl/login must reuse module tokenCache");

		await instOtherOrg.createReceipt(makeBaseReceipt({ organizationId: ORG_B }));
		assert.equal(authCalls, 2, "Different organizationId must NOT share cached token");

		// Empty tenders on non-zero receipt fail closed with CLOUD_KKT_FISCAL_INVARIANT_ERROR
		await assert.rejects(
			() =>
				inst1.createReceipt(
					makeBaseReceipt({
						organizationId: ORG_A,
						tenders: { cashKopecks: 0n, cardKopecks: 0n, sbpKopecks: 0n, advanceKopecks: 0n, creditKopecks: 0n },
					}),
				),
			(err: unknown) =>
				err instanceof OfdRuFermaGatewayError &&
				err.code === "CLOUD_KKT_FISCAL_INVARIANT_ERROR" &&
				err.statusCode === 400,
		);

		// Legitimate 100%-discount zero-sum receipt emits PaymentType: 0, Sum: 0
		const zeroRes = await inst1.createReceipt(
			makeBaseReceipt({
				organizationId: ORG_A,
				globalDiscountKopecks: 100_000n,
				tenders: { cashKopecks: 0n, cardKopecks: 0n, sbpKopecks: 0n, advanceKopecks: 0n, creditKopecks: 0n },
			}),
		);
		assert.equal(zeroRes.success, true);
		const reqObj = capturedPayloads[capturedPayloads.length - 1]?.Request as {
			CustomerReceipt?: { PaymentItems?: Array<{ PaymentType?: number; Sum?: number }> };
		};
		assert.deepEqual(reqObj?.CustomerReceipt?.PaymentItems, [{ PaymentType: 0, Sum: 0 }]);
	});

	it("6. Unified measure mapping (FNS Table 114 tag 2108) across all 6 adapters + Evotor COMBO_PAY/marking/cursor pagination", async () => {
		resetTestCircuits();
		const expectedCodes: ReadonlyArray<readonly [CloudKktMeasure, number, string]> = [
			["piece", 0, "шт"],
			["gram", 10, "г"],
			["kilogram", 11, "кг"],
			["milliliter", 40, "мл"],
			["liter", 41, "л"],
			["day", 70, "сут"],
			["hour", 71, "ч"],
			["minute", 72, "мин"],
			["other", 255, "иное"],
		];
		for (const [m, code, ru] of expectedCodes) {
			assert.equal(resolveTag2108Code(m), code);
			assert.equal(formatCloudKktMeasureRu(m), ru);
		}

		const items = expectedCodes.map(([measure], idx) => ({
			lineId: `m-${idx}`,
			name: `Позиция ${measure}`,
			unitPriceKopecks: 10_000n,
			quantity: 1n,
			vatRate: "none" as const,
			isMedicalArt149: true,
			measure,
		}));
		const total = BigInt(items.length * 10_000);
		const multiMeasureReceipt = makeBaseReceipt({
			items,
			tenders: { cashKopecks: total, cardKopecks: 0n, sbpKopecks: 0n, advanceKopecks: 0n, creditKopecks: 0n },
		});

		const captured: Record<string, Record<string, unknown>> = {};
		const recordFetch = (key: string): typeof fetch => async (url, init) => {
			if (key === "ofd_ru_ferma" && String(url).includes("CreateAuthToken")) {
				return createJsonResponse({
					Status: "Success",
					Data: { AuthToken: "m-tok", ExpirationDateUtc: "2030-01-01T00:00:00" },
				});
			}
			captured[key] = parseJsonRecord(init?.body);
			return createJsonResponse({ Success: true, Status: "Success", Data: { ReceiptId: "r1" }, id: "1", order_id: "ev-1", code: 0, data: { uuid: "lp" } });
		};

		await new ModulKassaAdapter({ organizationId: ORG_A, username: "u", password: "p", transport: { fetchFn: recordFetch("modul") } }).createReceipt(multiMeasureReceipt);
		await new KomtetKassaAdapter({ organizationId: ORG_A, shopId: "s", secretKey: "k", queueId: "q", transport: { fetchFn: recordFetch("komtet") } }).createReceipt(multiMeasureReceipt);
		await new LifePayAdapter({ organizationId: ORG_A, apiKey: "a", login: "l", transport: { fetchFn: recordFetch("lifepay") } }).createReceipt(multiMeasureReceipt);
		await new CloudKassirAdapter({ organizationId: ORG_A, publicId: "p", apiSecret: "s", transport: { fetchFn: recordFetch("ck") } }).createReceipt(multiMeasureReceipt);
		await new OfdRuFermaAdapter({ organizationId: ORG_A, login: `meas-${TEST_NS}`, password: "p", transport: { fetchFn: recordFetch("ofd_ru_ferma") } }).createReceipt(multiMeasureReceipt);
		await new EvotorCloudAdapter({ organizationId: ORG_A, mode: "mobcashier_preorder", mobCashierToken: "t", androidId: "aid", transport: { fetchFn: recordFetch("evotor") } }).createReceipt(multiMeasureReceipt);

		assert.deepEqual(
			((captured.modul?.inventPositions as Array<{ measure?: string }>) ?? []).map((p) => p.measure),
			["pcs", "g", "kg", "mltr", "ltr", "days", "h", "min", "other"],
		);
		assert.deepEqual(
			((captured.komtet?.positions as Array<{ measure?: number }>) ?? []).map((p) => p.measure),
			[0, 10, 11, 40, 41, 70, 71, 72, 255],
		);
		assert.deepEqual(
			((captured.komtet?.positions as Array<{ measure_name?: string }>) ?? []).map((p) => p.measure_name),
			["шт", "г", "кг", "мл", "л", "сут", "ч", "мин", "иное"],
		);
		assert.deepEqual(
			(((captured.lifepay?.purchase as { products?: Array<{ measurement_unit?: number }> })?.products) ?? []).map((p) => p.measurement_unit),
			[0, 10, 11, 40, 41, 70, 71, 72, 255],
		);
		assert.deepEqual(
			(((captured.ck?.CustomerReceipt as { Items?: Array<{ UnitCode?: number }> })?.Items) ?? []).map((p) => p.UnitCode),
			[0, 10, 11, 40, 41, 70, 71, 72, 255],
		);
		assert.deepEqual(
			(((captured.ofd_ru_ferma?.Request as { CustomerReceipt?: { Items?: Array<{ Measure?: string }> } })?.CustomerReceipt?.Items) ?? []).map((p) => p.Measure),
			["PIECE", "GRAM", "KILOGRAM", "MILLILITER", "LITER", "DAY", "HOUR", "MINUTE", "OTHER"],
		);
		assert.deepEqual(
			((captured.evotor?.positions as Array<{ measureName?: string }>) ?? []).map((p) => p.measureName),
			["шт", "г", "кг", "мл", "л", "сут", "ч", "мин", "иное"],
		);

		// Evotor: markingCode rejected fail-closed 400; COMBO_PAY preserves cash+card+sbp+advance+credit
		const evMob = new EvotorCloudAdapter({
			organizationId: ORG_A,
			mode: "mobcashier_preorder",
			mobCashierToken: "t",
			androidId: "aid",
			transport: { fetchFn: recordFetch("evotor_combo") },
		});
		const firstItem = items[0];
		assert.ok(firstItem);
		await assert.rejects(
			() =>
				evMob.createReceipt(
					makeBaseReceipt({
						items: [{ ...firstItem, markingCode: "010460049400001121abc123" }],
						tenders: { cashKopecks: 10_000n, cardKopecks: 0n, sbpKopecks: 0n, advanceKopecks: 0n, creditKopecks: 0n },
					}),
				),
			(err: unknown) =>
				err instanceof EvotorCloudGatewayError &&
				err.code === "CLOUD_KKT_FISCAL_INVARIANT_ERROR" &&
				err.statusCode === 400,
		);
		await evMob.createReceipt(
			makeBaseReceipt({
				items: [{ ...firstItem, unitPriceKopecks: 150_000n }],
				tenders: {
					cashKopecks: 50_000n,
					cardKopecks: 20_000n,
					sbpKopecks: 30_000n,
					advanceKopecks: 25_000n,
					creditKopecks: 25_000n,
				},
			}),
		);
		assert.equal(captured.evotor_combo?.payment_type, "COMBO_PAY");
		assert.equal(captured.evotor_combo?.operation_type, "SELL");
		assert.equal(captured.evotor_combo?.device_id, "aid");
		assert.equal(typeof captured.evotor_combo?.receipt_uuid, "string");
		// WebTruth (https://developers.evotor.ru/docs/mobcashier_api.html): COMBO_PAY items use camelCase `paymentType`.
		assert.deepEqual(
			((captured.evotor_combo?.payments as Array<{ paymentType?: string; amount?: number }>) ?? []).map((p) => [p.paymentType, p.amount]),
			[
				["CASH", 500],
				["ELECTRON", 200],
				["SBP", 300],
				["ADVANCE", 250],
				["CREDIT", 250],
			],
		);

		// Evotor inventory_readonly documents pagination follows paging.next_cursor
		const docUrls: string[] = [];
		const evDocs = new EvotorCloudAdapter({
			organizationId: ORG_A,
			mode: "inventory_readonly",
			cloudToken: "tok",
			storeUuid: "store-1",
			transport: {
				fetchFn: async (url) => {
					const u = String(url);
					docUrls.push(u);
					if (u.includes("cursor=page2")) {
						return createJsonResponse({
							items: [{ uuid: "doc-on-page-2", fnNumber: "996", number: "9", fiscalSign: "777" }],
							paging: {},
						});
					}
					return createJsonResponse({
						items: [{ uuid: "doc-on-page-1", fnNumber: "996", number: "1", fiscalSign: "111" }],
						paging: { next_cursor: "page2" },
					});
				},
			},
		});
		const page2Res = await evDocs.getReceiptStatus("doc-on-page-2");
		assert.equal(page2Res.status, "printed");
		assert.equal(page2Res.fiscalDocumentNumber, "9");
		assert.equal(docUrls.length, 2);
		assert.ok(docUrls[0]?.endsWith("/documents?type=SELL"));
		assert.ok(docUrls[1]?.endsWith("/documents?cursor=page2"));
	});
});
