/**
 * webTruthPart2GroupA6G.test.ts — WebTruth Part 2 Group A Regression Suite (P0/P1).
 *
 * Zero mirror-mocks: every fixture, URL, status code, field name, and error shape is grounded in
 * official documentation URLs cited inline in each test.
 */

import assert from "node:assert/strict";
import { createHash, createHmac, randomUUID } from "node:crypto";
import http from "node:http";
import { after, before, describe, it } from "node:test";
import Fastify, { type FastifyInstance } from "fastify";
import { eq } from "drizzle-orm";
import { formatDateKeyInTimeZone } from "@dental/shared";
import { clinics, organizations, patients, communicationTasks } from "../../db/schema.js";
import { withSuperuserBypass } from "../../db/rls.js";
import { AlfaBankAdapter } from "../../services/acquiring/alfaBankAdapter.js";
import {
	clearCrptCdnCacheForTests,
	validateCrptMarkingCodes,
} from "../../services/kkt/crptMarkingService.js";
import { TelephonyGatewayService } from "../../services/telephony/telephonyGatewayService.js";
import {
	parseFlexbeTimestampMs,
	registerFlexbeRoutes,
} from "../../routes/integrations/flexbe.js";
import { PactAdapter } from "../../services/communications/bridges/pactAdapter.js";
import { RadistAdapter } from "../../services/communications/bridges/radistAdapter.js";
import { SmscRuAdapter } from "../../services/communications/bridges/smscRuAdapter.js";
import { sendSms } from "../../smsTransport.js";
import { sendWhatsappTextMessage } from "../../whatsappTransport.js";
import { CaldavClient } from "../../services/calendar/caldavClient.js";
import { SqnsApiConnector } from "../../migration/connectors/cloudApi/sqnsApiConnector.js";
import { VkApiClient, VkApiError } from "../../services/bots/VkApiClient.js";
import {
	fixtureUuid,
	purgeFixtureOrganizations,
} from "../support/fixtureOrganizations.js";

const ORG_ID = fixtureUuid("webTruthPart2GroupA6G", 1);
const CLINIC_ID = fixtureUuid("webTruthPart2GroupA6G", 2);
const FLEXBE_SECRET = "wt2-flexbe-secret-2026";

interface CapturedHttpReq {
	readonly method: string;
	readonly url: string;
	readonly headers: http.IncomingHttpHeaders;
	readonly body: string;
}

describe("WebTruth Part 2 — Group A (10 P0/P1 external API & security fixes)", () => {
	const originalFetch = globalThis.fetch;
	const originalEnv = { ...process.env };
	let server: http.Server;
	let baseUrl = "";
	let captured: CapturedHttpReq[] = [];
	let app: FastifyInstance;

	before(async () => {
		process.env.FLEXBE_WEBHOOK_SECRET = FLEXBE_SECRET;
		clearCrptCdnCacheForTests();

		await purgeFixtureOrganizations([ORG_ID]);
		await withSuperuserBypass(async (tx) => {
			await tx.insert(organizations).values({
				id: ORG_ID,
				name: "WebTruth Group A Clinic",
			});
			await tx.insert(clinics).values({
				id: CLINIC_ID,
				organizationId: ORG_ID,
				name: "Филиал Владивосток",
				timezone: "Asia/Vladivostok",
			});
		});

		server = http.createServer((req, res) => {
			const chunks: Buffer[] = [];
			req.on("data", (c: Buffer) => chunks.push(c));
			req.on("end", () => {
				const body = Buffer.concat(chunks).toString("utf8");
				const url = req.url ?? "/";
				captured.push({
					method: req.method ?? "GET",
					url,
					headers: req.headers,
					body,
				});

				res.setHeader("content-type", "application/json; charset=utf-8");

				// Alfa-Bank register.do & refund.do (https://ecomtest.rbsuat.com)
				if (url === "/alfa/register.do") {
					res.writeHead(200);
					res.end(
						JSON.stringify({
							orderId: "70906e55-7114-41d6-8332-4609dc6590f4",
							formUrl: "https://ecomtest.rbsuat.com/payment/merchants/test/payment_ru.html?mdOrder=70906e55",
						}),
					);
					return;
				}
				if (url === "/alfa/refund.do") {
					res.writeHead(200);
					res.end(JSON.stringify({ errorCode: 0, errorMessage: "Успешно" }));
					return;
				}

				// Pact p2 conversation messages (https://api.pact.im/api/p2)
				if (url === "/pact/api/p2/conversations/conv-42/messages") {
					res.writeHead(201);
					res.end(JSON.stringify({ data: { id: "p2-msg-42" } }));
					return;
				}

				// Radist v2 chat sources -> chat creation -> message send (https://radist.online/api/v2)
				if (url === "/radist/v2/companies/99/messaging/chats/sources/") {
					res.writeHead(200);
					res.end(
						JSON.stringify({
							sources: [{ connection_id: 55, messenger_type: "whatsapp" }],
						}),
					);
					return;
				}
				if (url === "/radist/v2/companies/99/messaging/chats/") {
					res.writeHead(200);
					res.end(
						JSON.stringify({
							chat_id: "chat-uuid-55",
							contact_id: "contact-55",
							connection_id: 55,
							created_chat: true,
							created_contact: false,
							status: "active",
						}),
					);
					return;
				}
				if (url === "/radist/v2/companies/99/messaging/messages/") {
					res.writeHead(201);
					res.end(JSON.stringify({ message_id: "radist-msg-55", status: "sent" }));
					return;
				}

				// CalDAV REPORT capture (RFC 6578 sync-collection)
				if (url === "/caldav/work/") {
					res.writeHead(207, { "content-type": "application/xml; charset=utf-8" });
					res.end(
						'<?xml version="1.0"?><d:multistatus xmlns:d="DAV:"><d:sync-token>tok-safe-2</d:sync-token></d:multistatus>',
					);
					return;
				}

				// SQNS API v2 singular /api/v2/client (https://crm3.sqns.ru/docs/swagger/)
				if (url.startsWith("/api/v2/client?")) {
					res.writeHead(200);
					res.end(
						JSON.stringify({
							data: [{ id: 101, firstname: "Иван", lastname: "Петров" }],
							_meta: { currentPage: 1, pageCount: 1 },
						}),
					);
					return;
				}

				// SMSC.ru send.php capture (https://smsc.ru/api/http/send/sms/)
				if (url === "/smsc/sys/send.php") {
					res.writeHead(200);
					res.end(JSON.stringify({ id: 777, cnt: 1 }));
					return;
				}

				res.writeHead(404);
				res.end(JSON.stringify({ error: "NotFound", url }));
			});
		});

		await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
		const addr = server.address();
		const port = typeof addr === "object" && addr ? addr.port : 0;
		baseUrl = `http://127.0.0.1:${port}`;

		app = Fastify({ logger: false });
		await registerFlexbeRoutes(app);
		await app.ready();
	});

	after(async () => {
		globalThis.fetch = originalFetch;
		process.env = { ...originalEnv };
		clearCrptCdnCacheForTests();
		await app.close();
		await new Promise<void>((resolve) => server.close(() => resolve()));
		await purgeFixtureOrganizations([ORG_ID]);
	});

	it("1. Alfa-Bank RBS VAT 2025/2026 taxType codes match rbsuat.com for register.do and refund.do", async () => {
		// Official spec: https://ecomtest.rbsuat.com / rbsuat.com
		// 0=none, 1=0%, 2=10%, 4=10/110, 6=20%, 7=20/120, 10=5%, 11=5/105, 12=7%, 13=7/107, 14=22%, 15=22/122
		captured = [];
		const adapter = new AlfaBankAdapter({
			userName: "test-merchant-api",
			password: "test-password",
			webhookSecret: "alfa-wh-secret",
			baseUrl: `${baseUrl}/alfa`,
			transport: { allowTestLoopback: true },
		});

		const expectedRates: ReadonlyArray<readonly [Parameters<AlfaBankAdapter["createPaymentLink"]>[0]["receiptLines"][number]["vatRate"], number]> = [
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
		];

		const lines = expectedRates.map(([vatRate], idx) => ({
			lineId: `srv-${idx + 1}`,
			name: `Услуга ${vatRate}`,
			quantity: 1n,
			unitPriceKopecks: 10_000n,
			netKopecks: 10_000n,
			vatRate,
			paymentSubject: "service" as const,
			paymentMethod: "full_payment" as const,
		}));
		const totalKop = BigInt(lines.length) * 10_000n;

		const created = await adapter.createPaymentLink({
			organizationId: ORG_ID,
			patientId: randomUUID(),
			idempotencyKeyUuidV7: randomUUID(),
			orderNumber: "ORD-VAT-2026",
			amountKopecks: totalKop,
			currencyCode: "RUB",
			fiscalizationOwner: "acquirer_cloud_kkt",
			taxSystem: "usn_income",
			description: "Оплата лечения",
			customerEmail: "patient@example.com",
			receiptLines: lines,
			returnUrl: "https://clinic.example.com/ok",
		});
		assert.equal(created.fiscalReceiptTransmittedToProvider, true);

		const regForm = new URLSearchParams(captured[0]?.body ?? "");
		const bundle = JSON.parse(regForm.get("orderBundle") ?? "{}") as {
			cartItems: { items: Array<{ tax: { taxType: number } }> };
		};
		assert.deepEqual(
			bundle.cartItems.items.map((i) => i.tax.taxType),
			expectedRates.map(([, code]) => code),
		);

		// Refund direction must carry identical taxType codes in refundItems.items
		await adapter.refundPayment({
			organizationId: ORG_ID,
			providerPaymentId: created.providerPaymentId,
			idempotencyKeyUuidV7: randomUUID(),
			refundKopecks: totalKop,
			currencyCode: "RUB",
			fiscalizationOwner: "acquirer_cloud_kkt",
			taxSystem: "usn_income",
			refundItems: lines,
			reason: "Отказ пациента от услуги",
		});
		const refForm = new URLSearchParams(captured[1]?.body ?? "");
		const refundItems = JSON.parse(refForm.get("refundItems") ?? "{}") as {
			items: Array<{ tax: { taxType: number } }>;
		};
		assert.deepEqual(
			refundItems.items.map((i) => i.tax.taxType),
			expectedRates.map(([, code]) => code),
		);
	});

	it("2. CRPT PP RF 1944: discovers CDN via cdn/info with SSRF allowlist, supports utilised/utilized, fails closed on missing flags & realizable:false", async () => {
		// Official spec: https://markirovka.ru/business/projects/permisive_mode (PP RF 1944)
		// & https://cdn.crpt.ru/api/v4/true-api/cdn/info
		clearCrptCdnCacheForTests();
		const calledUrls: string[] = [];
		const fetchSpy: typeof fetch = async (url, init) => {
			const urlStr = String(url);
			calledUrls.push(urlStr);
			if (urlStr === "https://cdn.crpt.ru/api/v4/true-api/cdn/info") {
				assert.equal(new Headers(init?.headers).get("X-API-KEY"), "crpt-test-key");
				return new Response(
					JSON.stringify({
						code: 0,
						description: "ok",
						hosts: [
							{ host: "http://169.254.169.254" },
							{ host: "https://evil.example.com" },
							{ host: "https://cdn02.crpt.ru" },
						],
					}),
					{ status: 200, headers: { "content-type": "application/json" } },
				);
			}
			if (urlStr === "https://cdn02.crpt.ru/api/v4/true-api/codes/check") {
				return new Response(
					JSON.stringify({
						code: 0,
						description: "ok",
						reqId: "add5dafd-6648-47a9-90e8-2d2846cf0e75",
						reqTimestamp: 1697874169849,
						codes: [
							// 0: valid UK spelling `utilised: true` + `realizable: true`
							{ cis: "CIS-OK-UK", valid: true, verified: true, found: true, realizable: true, utilised: true, isBlocked: false, sold: false },
							// 1: valid US spelling `utilized: true` + `realizable: true`
							{ cis: "CIS-OK-US", valid: true, verified: true, found: true, realizable: true, utilized: true, isBlocked: false, sold: false },
							// 2: realizable: false -> MUST block
							{ cis: "CIS-NOT-IN-TURNOVER", valid: true, verified: true, found: true, realizable: false, utilised: true, isBlocked: false, sold: false },
							// 3: utilised: false -> MUST block
							{ cis: "CIS-NOT-APPLIED", valid: true, verified: true, found: true, realizable: true, utilised: false, isBlocked: false, sold: false },
							// 4: missing valid/verified/found/realizable/utilised -> MUST fail closed
							{ cis: "CIS-MISSING-FLAGS" },
						],
					}),
					{ status: 200, headers: { "content-type": "application/json" } },
				);
			}
			return new Response("unexpected", { status: 500 });
		};

		const res = await validateCrptMarkingCodes(
			ORG_ID,
			{
				codes: [
					"CIS-OK-UK",
					"CIS-OK-US",
					"CIS-NOT-IN-TURNOVER",
					"CIS-NOT-APPLIED",
					"CIS-MISSING-FLAGS",
				],
			},
			{ cdnToken: "crpt-test-key", fetchFn: fetchSpy },
		);

		assert.equal(calledUrls[0], "https://cdn.crpt.ru/api/v4/true-api/cdn/info");
		assert.equal(calledUrls[1], "https://cdn02.crpt.ru/api/v4/true-api/codes/check");
		assert.ok(!calledUrls.some((u) => u.includes("169.254.169.254") || u.includes("evil.example.com")));
		assert.equal(res.allAllowed, false);
		assert.equal(res.results[0]?.isAllowed, true);
		assert.equal(res.results[1]?.isAllowed, true);
		assert.equal(res.results[2]?.isAllowed, false);
		assert.equal(res.results[3]?.isAllowed, false);
		assert.equal(res.results[4]?.isAllowed, false);

		// Second call reuses TTL cache without calling cdn/info again
		calledUrls.length = 0;
		await validateCrptMarkingCodes(
			ORG_ID,
			{ codes: ["CIS-OK-UK"] },
			{ cdnToken: "crpt-test-key", fetchFn: fetchSpy },
		);
		assert.deepEqual(calledUrls, ["https://cdn02.crpt.ru/api/v4/true-api/codes/check"]);
	});

	it("3. Telephony: Mango transfer uses method='hold'+initiator, UIS uses callapi.uiscom.ru/v4.0, Zadarma uses GET", async () => {
		// Mango: https://www.mango-office.ru/upload/api/MangoOffice_VPBX_API_v1.9.pdf
		// UIS: https://www.uiscom.ru/academiya/spravochnyj_centr/dokumentaciya-api/call_api/
		// Zadarma: https://zadarma.com/en/support/api/#api_callback
		const calls: Array<{ url: string; method: string; body: string; headers: Headers }> = [];
		globalThis.fetch = (async (url, init) => {
			calls.push({
				url: String(url),
				method: init?.method ?? "GET",
				body: typeof init?.body === "string" ? init.body : "",
				headers: new Headers(init?.headers),
			});
			return new Response(JSON.stringify({ result: 1000, status: "success" }), {
				status: 200,
				headers: { "content-type": "application/json" },
			});
		}) as typeof fetch;

		try {
			// 3a. Mango attended transfer requires initiator and sends method: "hold"
			process.env.MANGO_API_KEY = "m-key";
			process.env.MANGO_API_SALT = "m-salt";
			delete process.env.ASTERISK_AMI_SECRET;
			delete process.env.ASTERISK_HOST;
			delete process.env.MANGO_DEFAULT_EXTENSION;

			const missingInitiator = await TelephonyGatewayService.transferCall({
				organizationId: ORG_ID,
				callId: "100500",
				targetExtensionOrPhone: "74955404444",
				transferType: "attended",
			});
			assert.equal(missingInitiator.success, false);
			assert.equal(missingInitiator.statusCode, 422);
			assert.equal(calls.length, 0);

			const mangoOk = await TelephonyGatewayService.transferCall({
				organizationId: ORG_ID,
				callId: "100500",
				targetExtensionOrPhone: "74955404444",
				transferType: "attended",
				initiator: "1234",
			});
			assert.equal(mangoOk.success, true);
			const mangoForm = new URLSearchParams(calls[0]?.body ?? "");
			const mangoJson = JSON.parse(mangoForm.get("json") ?? "{}") as { method: string; initiator: string };
			assert.equal(mangoJson.method, "hold");
			assert.equal(mangoJson.initiator, "1234");

			// 3b. UIS outbound & blind transfer use callapi.uiscom.ru/v4.0
			calls.length = 0;
			await TelephonyGatewayService.dispatchUisCallback({
				callId: "uis-req-1",
				apiKey: "uis-tok",
				phone: "+79260000000",
				extension: "79260000001",
				employeeId: 25,
				virtualPhoneNumber: "74993720692",
			});
			assert.equal(calls[0]?.url, "https://callapi.uiscom.ru/v4.0");
			const uisOut = JSON.parse(calls[0]?.body ?? "{}") as {
				method: string;
				params: { employee: { id: number }; first_call: string };
			};
			assert.equal(uisOut.method, "start.employee_call");
			assert.equal(uisOut.params.first_call, "employee");
			assert.equal(uisOut.params.employee.id, 25);

			delete process.env.MANGO_API_KEY;
			delete process.env.MANGO_API_SALT;
			process.env.UIS_API_KEY = "uis-tok";
			calls.length = 0;
			const uisTransfer = await TelephonyGatewayService.transferCall({
				organizationId: ORG_ID,
				callId: "2354891",
				targetExtensionOrPhone: "79260000000",
				transferType: "blind",
			});
			assert.equal(uisTransfer.success, true);
			assert.deepEqual(
				calls.map((c) => (JSON.parse(c.body) as { method: string }).method),
				["hold.call", "make.call", "transfer.talk"],
			);
			assert.ok(calls.every((c) => c.url === "https://callapi.uiscom.ru/v4.0"));

			// 3c. Zadarma callback uses GET with RFC1738 sorted query and HMAC-SHA1
			calls.length = 0;
			await TelephonyGatewayService.dispatchZadarmaCallback({
				callId: "zd-1",
				apiKey: "zd-key",
				apiSecret: "zd-sec",
				phone: "442037691881",
				extension: "100",
			});
			assert.equal(calls[0]?.method, "GET");
			assert.equal(
				calls[0]?.url,
				"https://api.zadarma.com/v1/request/callback/?from=100&to=442037691881",
			);
			assert.equal(calls[0]?.body, "");
			const paramsStr = "from=100&to=442037691881";
			const md5 = createHash("md5").update(paramsStr).digest("hex");
			const expectedSig = createHmac("sha1", "zd-sec")
				.update(`/v1/request/callback/${paramsStr}${md5}`)
				.digest("base64");
			assert.equal(calls[0]?.headers.get("Authorization"), `zd-key:${expectedSig}`);
		} finally {
			globalThis.fetch = originalFetch;
		}
	});

	it("4. Flexbe webhook reads data.client.{name,phone,email} and parses wall-clock YYYY-MM-DD HH:MM:SS in clinicTimezone", async () => {
		// Official Flexbe webhook payload shape: https://flexbe.com/help/webhooks/
		const now = new Date();
		const vladWallParts = new Intl.DateTimeFormat("sv-SE", {
			timeZone: "Asia/Vladivostok",
			year: "numeric",
			month: "2-digit",
			day: "2-digit",
			hour: "2-digit",
			minute: "2-digit",
			second: "2-digit",
			hour12: false,
		}).format(now);

		// Verify parser interprets wall-clock time in clinicTimezone (UTC+10), NOT UTC
		const parsedVlad = parseFlexbeTimestampMs(vladWallParts, "Asia/Vladivostok");
		assert.ok(parsedVlad !== null);
		assert.ok(Math.abs(parsedVlad - now.getTime()) < 2000);
		assert.equal(parseFlexbeTimestampMs("2026-02-31 12:00:00", "Europe/Moscow"), null);
		assert.equal(parseFlexbeTimestampMs("1700000000abc", "Europe/Moscow"), null);
		assert.equal(formatDateKeyInTimeZone(new Date(parsedVlad), "Asia/Vladivostok"), vladWallParts.slice(0, 10));

		const subId = `flexbe-${randomUUID().slice(0, 8)}`;
		const res = await app.inject({
			method: "POST",
			url: `/api/integrations/flexbe/webhook?organizationId=${ORG_ID}`,
			headers: { "x-dente-webhook-secret": FLEXBE_SECRET },
			payload: {
				event: "lead",
				data: {
					id: subId,
					client: {
						name: "Мария Соколова",
						phone: "+79990001234",
						email: "maria@example.com",
					},
					time: vladWallParts,
				},
			},
		});
		assert.equal(res.statusCode, 200, res.body);

		await withSuperuserBypass(async (tx) => {
			const [patient] = await tx
				.select()
				.from(patients)
				.where(eq(patients.organizationId, ORG_ID))
				.limit(1);
			assert.equal(patient?.fullName, "Мария Соколова");
			assert.equal(patient?.phone, "+79990001234");
			assert.equal(patient?.email, "maria@example.com");

			const [task] = await tx
				.select()
				.from(communicationTasks)
				.where(eq(communicationTasks.organizationId, ORG_ID))
				.limit(1);
			assert.ok(task?.body?.includes("maria@example.com"));
			assert.ok(task?.body?.includes(subId));
		});
	});

	it("5. Pact.im HMAC-SHA512 + /api/p2 Bearer & Radist.Online v2 chat creation + messages.delivery.* webhooks", async () => {
		// Pact: https://pact.im/ (HMAC-SHA512) & https://api.pact.im/api/p2/conversations/{id}/messages
		// Radist: https://radist.online/api/v2 (chats/sources -> chats -> messages & messages.delivery.*)
		captured = [];
		const pactSecret = "pact-sha512-secret";
		const pact = new PactAdapter({
			apiToken: "pact-bearer-tok",
			companyId: "c1",
			baseUrl: `${baseUrl}/pact/api/p2`,
			webhookSecret: pactSecret,
			transport: { allowTestLoopback: true },
		});
		const p2Send = await pact.sendText({
			to: "+79161112233",
			text: "Напоминаем о записи на приём.",
			chatIdOverride: "conv-42",
		});
		assert.equal(p2Send.ok, true);
		assert.equal(captured[0]?.url, "/pact/api/p2/conversations/conv-42/messages");
		assert.equal(captured[0]?.headers.authorization, "Bearer pact-bearer-tok");
		assert.equal(captured[0]?.headers["x-private-api-token"], undefined);

		const bodyBuf = Buffer.from('{"type":"message","data":{"id":"1"}}', "utf8");
		const sig512Hex = createHmac("sha512", pactSecret).update(bodyBuf).digest("hex");
		const sig512B64 = createHmac("sha512", pactSecret).update(bodyBuf).digest("base64");
		assert.equal(
			pact.verifyWebhookSignature({
				rawBodyBuffer: bodyBuf,
				parsedBody: {},
				headers: { "x-pact-signature": `sha512=${sig512Hex}` },
			}).valid,
			true,
		);
		assert.equal(
			pact.verifyWebhookSignature({
				rawBodyBuffer: bodyBuf,
				parsedBody: {},
				headers: { "x-hub-signature-512": sig512B64 },
			}).valid,
			true,
		);
		assert.equal(
			pact.verifyWebhookSignature({
				rawBodyBuffer: bodyBuf,
				parsedBody: {},
				headers: { "x-pact-signature": "sha512=deadbeef" },
			}).valid,
			false,
		);

		// Radist v2 3-step chat creation (connectionId="" forces GET /chats/sources/ -> POST /chats/ -> POST /messages/)
		captured = [];
		const radist = new RadistAdapter({
			apiKey: "radist-key",
			companyId: "99",
			connectionId: "",
			baseUrl: `${baseUrl}/radist/v2`,
			webhookSecret: "radist-wh",
			transport: { allowTestLoopback: true },
		});
		const rSend = await radist.sendText({
			to: "+79161112233",
			text: "Напоминаем о приёме завтра.",
			channel: "whatsapp",
		});
		assert.equal(rSend.ok, true);
		assert.deepEqual(
			captured.map((r) => `${r.method} ${r.url}`),
			[
				"GET /radist/v2/companies/99/messaging/chats/sources/",
				"POST /radist/v2/companies/99/messaging/chats/",
				"POST /radist/v2/companies/99/messaging/messages/",
			],
		);
		const msgBody = JSON.parse(captured[2]?.body ?? "{}") as { chat_id: string };
		assert.equal(msgBody.chat_id, "chat-uuid-55");

		for (const [eventType, expectedStatus] of [
			["messages.delivery.delivered", "delivered"],
			["messages.delivery.read", "delivered"],
			["messages.delivery.error", "failed"],
		] as const) {
			const parsed = radist.parseInboundWebhook({
				rawBodyBuffer: Buffer.from("{}"),
				headers: {},
				parsedBody: {
					company_id: 99,
					event_type: eventType,
					event: {
						message_id: `msg-${eventType}`,
						error: eventType === "messages.delivery.error" ? { code: 400, message: "No WhatsApp" } : undefined,
					},
				},
			});
			assert.equal(parsed.statusReceipts.length, 1);
			assert.equal(parsed.statusReceipts[0]?.status, expectedStatus);
			if (eventType === "messages.delivery.error") {
				assert.ok(parsed.statusReceipts[0]?.detail.includes("No WhatsApp"));
			}
		}
	});

	it("6. WhatsApp Cloud API targets Graph API v25.0 (past v21.0 2027-01-21 sunset)", async () => {
		// Official Meta changelog: https://developers.facebook.com/docs/graph-api/changelog/versions
		let seenUrl = "";
		globalThis.fetch = (async (url) => {
			seenUrl = String(url);
			return new Response(
				JSON.stringify({ messages: [{ id: "wamid.HBgLNzkxNjExMTIyMzM=" }] }),
				{ status: 200, headers: { "content-type": "application/json" } },
			);
		}) as typeof fetch;

		try {
			const res = await sendWhatsappTextMessage({
				phoneNumberId: "123456789",
				accessToken: "wa-synthetic-token",
				toPhoneE164: "79161112233",
				text: "Напоминаем о записи завтра в 10:00.",
			});
			assert.equal(res.ok, true);
			assert.ok(seenUrl.startsWith("https://graph.facebook.com/v25.0/123456789/messages"));
		} finally {
			globalThis.fetch = originalFetch;
		}
	});

	it("7. CalDAV escapes syncToken & time-range XML attributes against injection (RFC 6578)", async () => {
		// Official spec: https://datatracker.ietf.org/doc/html/rfc6578
		captured = [];
		const client = new CaldavClient({
			organizationId: ORG_ID,
			calendarUrl: `${baseUrl}/caldav/work/`,
			auth: { kind: "bearer", accessToken: "cal-tok" },
			transport: { allowTestLoopback: true },
		});

		await client.reportEvents({
			defaultTimezone: "Europe/Moscow",
			syncToken: "tok</d:sync-token><evil attr=\"1\"/>&",
		});
		const sentXml = captured[0]?.body ?? "";
		assert.ok(!sentXml.includes("<evil"), "Raw XML injection tag must be escaped");
		assert.ok(sentXml.includes("tok&lt;/d:sync-token&gt;&lt;evil attr=&quot;1&quot;/&gt;&amp;"));
	});

	it("8. SQNS connector hits singular /api/v2/client per Swagger", async () => {
		// Official SQNS Swagger: https://crm3.sqns.ru/docs/swagger/
		captured = [];
		const connector = new SqnsApiConnector({
			baseUrl,
			apiKey: "sqns-key",
			bundleDir: "C:/Clinic_MVP/dental-crm/scratch/sqns-wt2-test",
			sleepFn: async () => {},
		});
		const probe = await connector.probe();
		assert.equal(probe.ok, true);
		assert.ok(captured[0]?.url.startsWith("/api/v2/client?"));
		assert.ok(!captured[0]?.url.startsWith("/api/v2/clients"));
	});

	it("9. VK API 5.199 removes mock_vk_* hardcode, uses POST form body without token in URL, and rejects missing messageId", async () => {
		// Official VK API: https://dev.vk.com/method/messages.send
		const seen: Array<{ url: string; method: string; body: string; contentType: string }> = [];
		globalThis.fetch = (async (url, init) => {
			seen.push({
				url: String(url),
				method: init?.method ?? "GET",
				body: typeof init?.body === "string" ? init.body : "",
				contentType: new Headers(init?.headers).get("content-type") ?? "",
			});
			if (seen.length === 1) {
				// Even mock_vk_token MUST hit real fetch (no prod bypass!)
				return new Response(
					JSON.stringify({ error: { error_code: 5, error_msg: "User authorization failed" } }),
					{ status: 200, headers: { "content-type": "application/json" } },
				);
			}
			// Unexpected response without numeric messageId MUST throw (never fallback to 101!)
			return new Response(JSON.stringify({ response: { unexpected: true } }), {
				status: 200,
				headers: { "content-type": "application/json" },
			});
		}) as typeof fetch;

		try {
			await assert.rejects(
				() => VkApiClient.sendMessage("mock_vk_group_token_bypass_attempt", "12345", "Тест"),
				(err: unknown) => err instanceof VkApiError && err.errorCode === 5,
			);
			assert.equal(seen[0]?.url, "https://api.vk.com/method/messages.send");
			assert.equal(seen[0]?.method, "POST");
			assert.ok(seen[0]?.contentType.includes("application/x-www-form-urlencoded"));
			assert.ok(!seen[0]?.url.includes("access_token"));
			assert.ok(seen[0]?.body.includes("access_token=mock_vk_group_token_bypass_attempt"));

			await assert.rejects(
				() => VkApiClient.sendMessage("real-tok", "12345", "Тест 2"),
				(err: unknown) =>
					err instanceof VkApiError &&
					err.message.includes("не вернул идентификатор отправленного сообщения"),
			);
		} finally {
			globalThis.fetch = originalFetch;
		}
	});

	it("10. SMSC.ru numeric idempotency id stays strictly inside 1..2147483647 even on int32 overflow vectors", async () => {
		// Official SMSC.ru spec: https://smsc.ru/api/http/send/sms/ (id in 1..2147483647)
		// "polygenelubricants" has 32-bit hashCode -2147483648 (Math.abs overflows to 2147483648).
		const overflowKey = "polygenelubricants";
		captured = [];
		const smscAdapter = new SmscRuAdapter({
			subProvider: "smsc",
			login: "clinic",
			password: "pwd",
			baseUrl: `${baseUrl}/smsc`,
			transport: { allowTestLoopback: true },
		});
		const adapterRes = await smscAdapter.sendText({
			to: "+79161112233",
			text: "Напоминаем о приёме завтра.",
			crmMessageId: overflowKey,
		});
		assert.equal(adapterRes.ok, true);
		const adapterId = Number(new URLSearchParams(captured[0]?.body ?? "").get("id"));
		assert.ok(Number.isInteger(adapterId) && adapterId >= 1 && adapterId <= 2_147_483_647, `Got invalid SMSC id=${adapterId}`);

		captured = [];
		const transportRes = await sendSms({
			credentials: {
				provider: "smsc",
				apiId: null,
				login: "clinic",
				password: "pwd",
				sender: null,
				baseUrl: `${baseUrl}/smsc`,
			},
			toMsisdn: "79161112233",
			text: "Напоминаем о приёме завтра.",
			idempotencyKey: overflowKey,
		});
		assert.equal(transportRes.ok, true);
		const transportId = Number(new URLSearchParams(captured[0]?.body ?? "").get("id"));
		assert.ok(Number.isInteger(transportId) && transportId >= 1 && transportId <= 2_147_483_647, `Got invalid SMSC id=${transportId}`);
		assert.equal(transportId, adapterId);
	});
});
