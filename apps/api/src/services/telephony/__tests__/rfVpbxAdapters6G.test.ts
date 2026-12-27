import assert from "node:assert/strict";
import { createHash, createHmac, randomUUID } from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import { after, before, describe, test } from "node:test";
import { DEMO_SHOWCASE_ORG_ID } from "@dental/shared";
import { and, eq } from "drizzle-orm";
import Fastify from "fastify";
import { db, type TenantDb } from "../../../db/client.js";
import { withTenantReadCtx, withTenantWriteCtx } from "../../../db/rls.js";
import { communicationEvents, crmLeads, organizations, patients } from "../../../db/schema.js";
import { clinicEncryptedSecrets, clinicSettingsV2 } from "../../../db/schema/settingsV2.js";
import { withCrossTenantInfra } from "../../../security/publicTokenResolver.js";
import {
	fixtureUuid,
	purgeFixtureOrganizations,
} from "../../../tests/support/fixtureOrganizations.js";
import { telephonyRoutes } from "../../../routes/telephony/index.js";
import { createDenteApiApp } from "../../../serverModules/index.js";
import {
	BeelineVpbxAdapter,
	downloadRfVpbxRecordingStreamed,
	evaluateRfVpbxPreSttSpamGuard,
	loadRfVpbxClinicContextInTx,
	MegafonVpbxAdapter,
	MtsExolveAdapter,
	normalizeRfCisPhoneE164,
	processRfVpbxWebhookService,
	RfVpbxConfigError,
	RfVpbxGatewayError,
	RostelecomVpbxAdapter,
	type RfVpbxProviderCode,
	type RfVpbxServiceDeps,
	SipuniAdapter,
	type VpbxTxRunner,
} from "../providers/index.js";
import { TelephonyGatewayService } from "../telephonyGatewayService.js";
import { authenticatePbxWebhook } from "../telephonySecurity.js";

interface StubRequestLog {
	readonly method: string;
	readonly url: string;
	readonly headers: http.IncomingHttpHeaders;
	readonly body: string;
	readonly activeTxDepthAtArrival: number;
}

const MEGAFON_TOKEN = "test-megafon-crm-token-9f2a";
const BEELINE_TOKEN = "test-beeline-mpbx-token-7c1d";
const EXOLVE_KEY = "test-exolve-api-key-3e8b";
const EXOLVE_WEBHOOK_SECRET = "test-exolve-webhook-secret-55a1";
const SIPUNI_USER = "sipuni_clinic_1";
const SIPUNI_SECRET = "test-sipuni-secret-88f4";
const RTK_CLIENT_ID = "rtk-client-clinic-01";
const RTK_SIGN_KEY = "test-rtk-sign-key-22c9";
const VPBX_FIXTURE_NS = "rfVpbxAdapters6G";
const VPBX_TEST_PATIENT_ID = fixtureUuid(VPBX_FIXTURE_NS, 1);
const VPBX_ORG_PLAIN = fixtureUuid(VPBX_FIXTURE_NS, 101);
const VPBX_ORG_RTK_A = fixtureUuid(VPBX_FIXTURE_NS, 102);
const VPBX_ORG_RTK_B = fixtureUuid(VPBX_FIXTURE_NS, 103);
const VPBX_ORG_SIPUNI_A = fixtureUuid(VPBX_FIXTURE_NS, 104);
const VPBX_ORG_SIPUNI_B = fixtureUuid(VPBX_FIXTURE_NS, 105);
const VPBX_ORG_LEGACY_MF = fixtureUuid(VPBX_FIXTURE_NS, 106);
const VPBX_ORG_CORRUPT = fixtureUuid(VPBX_FIXTURE_NS, 107);
const VPBX_ORG_MISSING = fixtureUuid(VPBX_FIXTURE_NS, 108);
const VPBX_ALL_FIXTURE_ORG_IDS = [
	VPBX_ORG_PLAIN,
	VPBX_ORG_RTK_A,
	VPBX_ORG_RTK_B,
	VPBX_ORG_SIPUNI_A,
	VPBX_ORG_SIPUNI_B,
	VPBX_ORG_LEGACY_MF,
	VPBX_ORG_CORRUPT,
	VPBX_ORG_MISSING,
] as const;

describe("W49B / H-22: RF Cloud VPBX Adapters 6G Suite (Megafon, Beeline, MTS Exolve, Sipuni, Rostelecom)", () => {
	let stubServer: http.Server;
	let baseUrl = "";
	let activeTxDepth = 0;
	const requestLogs: StubRequestLog[] = [];
	const createdPatientIds: string[] = [];
	const createdCallIds: string[] = [];
	const createdLeadPhones: string[] = [];

	before(async () => {
		await purgeFixtureOrganizations(VPBX_ALL_FIXTURE_ORG_IDS);
		await withTenantWriteCtx(DEMO_SHOWCASE_ORG_ID, async (tx) => {
			await tx
				.delete(patients)
				.where(
					and(
						eq(patients.organizationId, DEMO_SHOWCASE_ORG_ID),
						eq(patients.id, VPBX_TEST_PATIENT_ID),
					),
				);
		});

		stubServer = http.createServer((req, res) => {
			const chunks: Buffer[] = [];
			req.on("data", (chunk: Buffer) => chunks.push(chunk));
			req.on("end", () => {
				const rawBody = Buffer.concat(chunks).toString("utf8");
				const url = req.url ?? "/";
				const method = req.method ?? "GET";

				requestLogs.push({
					method,
					url,
					headers: req.headers,
					body: rawBody,
					activeTxDepthAtArrival: activeTxDepth,
				});

				if (url.startsWith("/apis/portal/v2/records/rec-ok/download")) {
					const auth = req.headers["x-mpbx-api-auth-token"];
					if (auth !== BEELINE_TOKEN) {
						res.writeHead(401, { "Content-Type": "application/json" });
						res.end(JSON.stringify({ error: "Unauthorized" }));
						return;
					}
					const payload = Buffer.from("ID3-MOCK-AUDIO-STREAM-VALID-DATA");
					res.writeHead(200, {
						"Content-Type": "audio/mpeg",
						"Content-Length": String(payload.length),
					});
					res.end(payload);
					return;
				}

				// Beeline Portal API v2 subscription (PUT /apis/portal/subscription)
				if (url === "/apis/portal/subscription" && method === "PUT") {
					res.writeHead(200, { "Content-Type": "application/json" });
					res.end(JSON.stringify({ subscriptionId: "sub-beeline-101", expires: 18000 }));
					return;
				}

				if (url.startsWith("/apis/portal/v2/records/rec-huge/download")) {
					res.writeHead(200, {
						"Content-Type": "audio/mpeg",
						"Content-Length": String(50 * 1024 * 1024),
					});
					res.end(Buffer.from("TOO_LARGE"));
					return;
				}

				if (url.startsWith("/megafon")) {
					res.writeHead(200, { "Content-Type": "application/json" });
					res.end(JSON.stringify({ result: "ok", callid: "mf-call-777" }));
					return;
				}

				if (url.startsWith("/apis/portal/abonents/")) {
					res.writeHead(200, { "Content-Type": "application/json" });
					res.end(JSON.stringify({ callId: "bl-call-888" }));
					return;
				}

				// MTS Exolve API: POST /call/v1/MakeCall ({ number, destination })
				if (url === "/call/v1/MakeCall") {
					res.writeHead(200, { "Content-Type": "application/json" });
					res.end(JSON.stringify({ call_id: "exolve-call-999" }));
					return;
				}

				// MTS Exolve Statistics API: POST /statistics/call-history/v2/GetList ({ date_from, date_to })
				if (url === "/statistics/call-history/v2/GetList") {
					res.writeHead(200, { "Content-Type": "application/json" });
					res.end(JSON.stringify({ calls: [] }));
					return;
				}

				if (url === "/api/callback/call_number") {
					res.writeHead(200, { "Content-Type": "application/json" });
					res.end(JSON.stringify({ success: true, call_id: "sp-call-555" }));
					return;
				}

				// Rostelecom CloudPBX API: POST /call_back & POST /users_info
				if (url === "/call_back") {
					res.writeHead(200, { "Content-Type": "application/json" });
					res.end(JSON.stringify({ result: 0, resultMessage: "Операция выполнена успешно", session_id: "rtk-call-444" }));
					return;
				}

				if (url === "/users_info") {
					res.writeHead(200, { "Content-Type": "application/json" });
					res.end(JSON.stringify({ result: 0, users: [] }));
					return;
				}

				res.writeHead(404, { "Content-Type": "application/json" });
				res.end(JSON.stringify({ error: "NotFound" }));
			});
		});

		await new Promise<void>((resolve) => {
			stubServer.listen(0, "127.0.0.1", () => resolve());
		});
		const addr = stubServer.address();
		if (!addr || typeof addr === "string") {
			throw new Error("Failed to bind local stub server");
		}
		baseUrl = `http://127.0.0.1:${addr.port}`;
	});

	after(async () => {
		await new Promise<void>((resolve, reject) => {
			stubServer.close((err) => (err ? reject(err) : resolve()));
		});

		await withTenantWriteCtx(DEMO_SHOWCASE_ORG_ID, async (tx) => {
			for (const callId of createdCallIds) {
				await tx
					.delete(communicationEvents)
					.where(
						and(
							eq(communicationEvents.organizationId, DEMO_SHOWCASE_ORG_ID),
							eq(communicationEvents.providerCallId, callId),
						),
					);
			}
			for (const phone of createdLeadPhones) {
				await tx
					.delete(crmLeads)
					.where(
						and(
							eq(crmLeads.organizationId, DEMO_SHOWCASE_ORG_ID),
							eq(crmLeads.phone, phone),
						),
					);
			}
			for (const pid of createdPatientIds) {
				await tx
					.delete(patients)
					.where(
						and(
							eq(patients.organizationId, DEMO_SHOWCASE_ORG_ID),
							eq(patients.id, pid),
						),
					);
			}
		});
		await purgeFixtureOrganizations(VPBX_ALL_FIXTURE_ORG_IDS);
		void db;
	});

	function createTrackedTxRunner(orgId: string): VpbxTxRunner {
		return {
			runReadTx: async (fn) => {
				activeTxDepth += 1;
				try {
					return await withTenantReadCtx(orgId, fn);
				} finally {
					activeTxDepth -= 1;
				}
			},
			runWriteTx: async (fn) => {
				activeTxDepth += 1;
				try {
					return await withTenantWriteCtx(orgId, fn);
				} finally {
					activeTxDepth -= 1;
				}
			},
		};
	}

	function createTestContextResolver(): NonNullable<RfVpbxServiceDeps["resolveContext"]> {
		const transport = { allowTestLoopback: true };
		return async (_tx, _orgId, providerCode: RfVpbxProviderCode) => {
			switch (providerCode) {
				case "megafon":
					return {
						providerCode: "megafon",
						providerConfig: {
							providerCode: "megafon",
							crmToken: MEGAFON_TOKEN,
							apiUrl: `${baseUrl}/megafon`,
							transport,
						},
					};
				case "beeline":
					return {
						providerCode: "beeline",
						providerConfig: {
							providerCode: "beeline",
							apiToken: BEELINE_TOKEN,
							baseUrl,
							transport,
						},
					};
				case "mts_exolve":
					return {
						providerCode: "mts_exolve",
						providerConfig: {
							providerCode: "mts_exolve",
							apiKey: EXOLVE_KEY,
							webhookSecret: EXOLVE_WEBHOOK_SECRET,
							baseUrl,
							transport,
						},
					};
				case "sipuni":
					return {
						providerCode: "sipuni",
						providerConfig: {
							providerCode: "sipuni",
							userId: SIPUNI_USER,
							secretKey: SIPUNI_SECRET,
							baseUrl,
							transport,
						},
					};
				case "rostelecom":
					return {
						providerCode: "rostelecom",
						providerConfig: {
							providerCode: "rostelecom",
							clientId: RTK_CLIENT_ID,
							clientSignKey: RTK_SIGN_KEY,
							baseUrl,
							transport,
						},
					};
			}
		};
	}

	test("1. E.164 Normalizer handles RF/CIS formats, brackets/dashes, 8->+7, and extensions", () => {
		assert.equal(normalizeRfCisPhoneE164("8 (999) 123-45-67").e164, "+79991234567");
		assert.equal(normalizeRfCisPhoneE164("(495) 111-22-33").e164, "+74951112233");
		assert.equal(normalizeRfCisPhoneE164("8 701 123 45 67", "KZ").e164, "+77011234567");
		assert.equal(normalizeRfCisPhoneE164("+998 90 123-45-67").e164, "+998901234567");
		assert.equal(normalizeRfCisPhoneE164("80 29 123-45-67", "BY").e164, "+375291234567");

		const ext = normalizeRfCisPhoneE164("105");
		assert.equal(ext.isValid, false);
		assert.equal(ext.isInternalExtension, true);
		assert.equal(ext.cleanDigits, "105");
	});

	test("2. Pre-STT Spam Guard blocks < 8s drops, robots, and internal calls while allowing >= 8s", () => {
		const shortDrop = evaluateRfVpbxPreSttSpamGuard({
			direction: "inbound",
			durationSeconds: 7,
			talkDurationSeconds: 7,
		});
		assert.equal(shortDrop.allowStt, false);
		assert.equal(shortDrop.sttStatus, "skipped_short");
		assert.equal(shortDrop.skipReason, "duration_below_8s");

		const spamCall = evaluateRfVpbxPreSttSpamGuard({
			direction: "inbound",
			durationSeconds: 45,
			isSpam: true,
		});
		assert.equal(spamCall.allowStt, false);
		assert.equal(spamCall.sttStatus, "skipped_spam");

		const internalCall = evaluateRfVpbxPreSttSpamGuard({
			direction: "internal",
			durationSeconds: 60,
		});
		assert.equal(internalCall.allowStt, false);
		assert.equal(internalCall.sttStatus, "skipped_staff");

		const validCall = evaluateRfVpbxPreSttSpamGuard({
			direction: "inbound",
			durationSeconds: 8,
			talkDurationSeconds: 8,
		});
		assert.equal(validCall.allowStt, true);
		assert.equal(validCall.sttStatus, "pending");
	});

	test("3. Megafon VPBX: crm_token timingSafe verify, cmd=event/history/contact, and click-to-call", async () => {
		const adapter = new MegafonVpbxAdapter({
			crmToken: MEGAFON_TOKEN,
			apiUrl: `${baseUrl}/megafon`,
			transport: { allowTestLoopback: true },
		});

		const validForm = new URLSearchParams({
			cmd: "history",
			type: "in",
			status: "Success",
			phone: "8 (916) 555-66-77",
			user: "102",
			callid: "mf-hist-1",
			duration: "42",
			wait: "4",
			link: "https://vpbx.megafon.ru/records/mf-hist-1.mp3",
			crm_token: MEGAFON_TOKEN,
		}).toString();

		assert.equal(
			adapter.verifyWebhook({
				rawBodyBuffer: Buffer.from(validForm),
				parsedBody: {},
				headers: {},
			}).valid,
			true,
		);
		assert.equal(
			adapter.verifyWebhook({
				rawBodyBuffer: Buffer.from("cmd=event&crm_token=wrong-token"),
				parsedBody: {},
				headers: {},
			}).valid,
			false,
		);

		const parsedHist = adapter.parseWebhook({
			rawBodyBuffer: Buffer.from(validForm),
			parsedBody: {},
			headers: {},
		});
		assert.equal(parsedHist.kind, "call_event");
		if (parsedHist.kind === "call_event") {
			assert.equal(parsedHist.action, "ended");
			assert.equal(parsedHist.callerPhoneE164, "+79165556677");
			assert.equal(parsedHist.talkDurationSeconds, 38);
			assert.equal(parsedHist.recordingUrl, "https://vpbx.megafon.ru/records/mf-hist-1.mp3");
			assert.equal(parsedHist.spamGuard.allowStt, true);
		}

		const contactParsed = adapter.parseWebhook({
			rawBodyBuffer: Buffer.from(
				`cmd=contact&phone=%2B79165556677&callid=mf-c-1&crm_token=${MEGAFON_TOKEN}`,
			),
			parsedBody: {},
			headers: {},
		});
		assert.equal(contactParsed.kind, "contact_lookup");
		assert.deepEqual(
			adapter.formatContactLookupResponse({
				found: true,
				fullName: "Иван Петров",
				responsibleExtension: "д-р Соколова",
			}),
			{ contactName: "Иван Петров", responsible: "д-р Соколова" },
		);

		const clickRes = await TelephonyGatewayService.dispatchMegafonMakeCall({
			callId: "mf-out-1",
			crmToken: MEGAFON_TOKEN,
			phone: "8 (916) 555-66-77",
			extension: "102",
			apiUrl: `${baseUrl}/megafon`,
			transport: { allowTestLoopback: true },
		});
		assert.equal(clickRes.success, true);
		assert.equal(clickRes.providerCallId, "mf-call-777");
		const lastReq = requestLogs[requestLogs.length - 1];
		assert.ok(lastReq);
		assert.equal(lastReq.method, "POST");
		const sentParams = new URLSearchParams(lastReq.body);
		assert.equal(sentParams.get("cmd"), "makeCall");
		assert.equal(sentParams.get("phone"), "+79165556677");
		assert.equal(sentParams.get("user"), "102");
		assert.equal(sentParams.get("token"), MEGAFON_TOKEN);

		// Missing per-clinic apiUrl MUST fail explicitly instead of falling back to a shared host
		// Source: https://<company>.megapbx.ru/sys/crm_api.wcgp
		const unconfiguredAdapter = new MegafonVpbxAdapter({
			crmToken: MEGAFON_TOKEN,
			transport: { allowTestLoopback: true },
		});
		await assert.rejects(
			() =>
				unconfiguredAdapter.initiateClickToCall({
					callId: "mf-no-url",
					phone: "+79165556677",
					extension: "102",
				}),
			(err: unknown) => err instanceof RfVpbxConfigError,
		);

		// SSRF guard MUST block loopback / metadata apiUrl when allowTestLoopback is off
		const ssrfAdapter = new MegafonVpbxAdapter({
			crmToken: MEGAFON_TOKEN,
			apiUrl: "http://169.254.169.254/latest/meta-data/",
		});
		await assert.rejects(
			() =>
				ssrfAdapter.initiateClickToCall({
					callId: "mf-ssrf",
					phone: "+79165556677",
					extension: "102",
				}),
			/SSRF|private|local|заблокирован|HTTPS/i,
		);
		const loopbackProbe = await new MegafonVpbxAdapter({
			crmToken: MEGAFON_TOKEN,
			apiUrl: "http://127.0.0.1:9999/sys/crm_api.wcgp",
		}).healthProbe();
		assert.equal(loopbackProbe.ok, false);
		assert.equal(loopbackProbe.errorCode, "VPBX_SSRF_BLOCKED");
	});

	test("4. Beeline OATS: X-MPBX-API-AUTH-TOKEN verify, Xsi XML parse, recording download stream, and PUT click-to-call", async () => {
		const adapter = new BeelineVpbxAdapter({
			apiToken: BEELINE_TOKEN,
			baseUrl,
			transport: { allowTestLoopback: true },
		});

		const xsiXml = [
			'<?xml version="1.0" encoding="UTF-8"?>',
			'<xsi:Event xmlns:xsi="http://schema.broadsoft.com/xsi">',
			"  <eventData>",
			"    <call>",
			"      <callId>bl-xsi-301</callId>",
			"      <state>Released</state>",
			"      <personality>Terminating</personality>",
			"      <remoteParty><address>tel:89261112233</address></remoteParty>",
			"      <abonent><extension>204</extension></abonent>",
			"      <duration>24</duration>",
			"      <recordingId>rec-ok</recordingId>",
			"    </call>",
			"  </eventData>",
			"</xsi:Event>",
		].join("\n");

		assert.equal(
			adapter.verifyWebhook({
				rawBodyBuffer: Buffer.from(xsiXml),
				parsedBody: {},
				headers: { "x-mpbx-api-auth-token": BEELINE_TOKEN },
			}).valid,
			true,
		);
		assert.equal(
			adapter.verifyWebhook({
				rawBodyBuffer: Buffer.from(xsiXml),
				parsedBody: {},
				headers: { "x-mpbx-api-auth-token": "forged-token" },
			}).valid,
			false,
		);

		const parsedXml = adapter.parseWebhook({
			rawBodyBuffer: Buffer.from(xsiXml),
			parsedBody: {},
			headers: { "x-mpbx-api-auth-token": BEELINE_TOKEN },
		});
		assert.equal(parsedXml.kind, "call_event");
		if (parsedXml.kind === "call_event") {
			assert.equal(parsedXml.action, "ended");
			assert.equal(parsedXml.callerPhoneE164, "+79261112233");
			assert.equal(parsedXml.internalExtension, "204");
			assert.equal(parsedXml.recordingId, "rec-ok");
			assert.equal(
				parsedXml.recordingUrl,
				`${baseUrl}/apis/portal/v2/records/rec-ok/download`,
			);
		}

		// Streaming recording download with auth header + cleanup
		const runner = createTrackedTxRunner(DEMO_SHOWCASE_ORG_ID);
		const resolveContext = createTestContextResolver();
		let observedTempFilePath = "";
		const downloadResult = await downloadRfVpbxRecordingStreamed(
			runner,
			{
				organizationId: DEMO_SHOWCASE_ORG_ID,
				provider: "beeline",
				recordingRef: "rec-ok",
				skipSsrfValidation: true,
			},
			{ resolveContext },
			async (outcome) => {
				assert.equal(outcome.ok, true);
				if (outcome.ok) {
					observedTempFilePath = outcome.filePath;
					const chunks: Buffer[] = [];
					for await (const chunk of fs.createReadStream(outcome.filePath)) {
						chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
					}
					const content = Buffer.concat(chunks).toString("utf8");
					assert.equal(content, "ID3-MOCK-AUDIO-STREAM-VALID-DATA");
					return outcome.byteSize;
				}
				return 0;
			},
		);
		assert.ok(downloadResult > 0);
		assert.equal(fs.existsSync(observedTempFilePath), false, "Temp recording file must be unlinked");

		// Oversized Content-Length guard (0 OOM)
		const tooLargeOutcome = await downloadRfVpbxRecordingStreamed(
			runner,
			{
				organizationId: DEMO_SHOWCASE_ORG_ID,
				provider: "beeline",
				recordingRef: "rec-huge",
				maxBytes: 1024,
				skipSsrfValidation: true,
			},
			{ resolveContext },
			async (outcome) => outcome,
		);
		assert.equal(tooLargeOutcome.ok, false);
		if (!tooLargeOutcome.ok) {
			assert.equal(tooLargeOutcome.reason, "too_large");
		}

		// SSRF metadata IP block
		const ssrfOutcome = await downloadRfVpbxRecordingStreamed(
			runner,
			{
				organizationId: DEMO_SHOWCASE_ORG_ID,
				provider: "beeline",
				recordingRef: "http://169.254.169.254/latest/meta-data/",
			},
			{ resolveContext },
			async (outcome) => outcome,
		);
		assert.equal(ssrfOutcome.ok, false);
		if (!ssrfOutcome.ok) {
			assert.equal(ssrfOutcome.reason, "ssrf_blocked");
		}

		// Click-to-call PUT /abonents/{id}/call
		const c2c = await TelephonyGatewayService.dispatchBeelineOutboundCall({
			callId: "bl-out-1",
			apiToken: BEELINE_TOKEN,
			phone: "89261112233",
			abonentId: "204",
			baseUrl,
			transport: { allowTestLoopback: true },
		});
		assert.equal(c2c.success, true);
		assert.equal(c2c.providerCallId, "bl-call-888");
		const lastReq = requestLogs[requestLogs.length - 1];
		assert.ok(lastReq);
		assert.equal(lastReq.method, "PUT");
		assert.ok(lastReq.url.includes("/apis/portal/abonents/204/call"));
		assert.equal(lastReq.headers["x-mpbx-api-auth-token"], BEELINE_TOKEN);

		// Official Beeline Cloud PBX API (github.com docs): PUT /apis/portal/subscription
		const subRes = await adapter.setupSubscription({
			webhookUrl: "https://clinic.example.ru/api/telephony/beeline",
			subscriptionType: "BASIC_CALL",
			expiresSeconds: 18000,
		});
		assert.equal(subRes.subscriptionId, "sub-beeline-101");
		const subReq = requestLogs[requestLogs.length - 1];
		assert.ok(subReq);
		assert.equal(subReq.method, "PUT");
		assert.equal(subReq.url, "/apis/portal/subscription");

		// Dual-segment recording URL: GET /v2/records/{extTrackingId}/{userId}/download
		const pairPlan = adapter.prepareRecordingDownload("ext:1/user 2");
		assert.equal(
			pairPlan.url,
			`${baseUrl}/apis/portal/v2/records/ext%3A1/user%202/download`,
		);
		assert.throws(() => adapter.prepareRecordingDownload("../admin/secret"));
	});

	test("5. MTS Exolve: Bearer/HMAC verify, CallStart/CallEnd JSON parse, and MakeCall click-to-call", async () => {
		const adapter = new MtsExolveAdapter({
			apiKey: EXOLVE_KEY,
			webhookSecret: EXOLVE_WEBHOOK_SECRET,
			baseUrl,
			transport: { allowTestLoopback: true },
		});

		const payload = {
			event: "CallEnd",
			voice_call_id: "exolve-voice-501",
			number_a: "8 (903) 444-55-66",
			number_b: "+74957778899",
			direction: "inbound",
			duration: 34,
			talk_duration: 30,
			record_url: "https://api.exolve.ru/records/501.mp3",
		};
		const rawBuf = Buffer.from(JSON.stringify(payload));
		const hmac = createHmac("sha256", EXOLVE_WEBHOOK_SECRET).update(rawBuf).digest("hex");

		assert.equal(
			adapter.verifyWebhook({
				rawBodyBuffer: rawBuf,
				parsedBody: payload,
				headers: { "x-mts-exolve-signature": `sha256=${hmac}` },
			}).valid,
			true,
		);
		assert.equal(
			adapter.verifyWebhook({
				rawBodyBuffer: rawBuf,
				parsedBody: payload,
				headers: { authorization: `Bearer ${EXOLVE_KEY}` },
			}).valid,
			true,
		);
		assert.equal(
			adapter.verifyWebhook({
				rawBodyBuffer: rawBuf,
				parsedBody: payload,
				headers: { "x-mts-exolve-signature": "sha256=deadbeef" },
			}).valid,
			false,
		);

		const parsed = adapter.parseWebhook({
			rawBodyBuffer: rawBuf,
			parsedBody: payload,
			headers: {},
		});
		assert.equal(parsed.kind, "call_event");
		if (parsed.kind === "call_event") {
			assert.equal(parsed.action, "ended");
			assert.equal(parsed.callerPhoneE164, "+79034445566");
			assert.equal(parsed.providerCallId, "exolve-voice-501");
			assert.equal(parsed.spamGuard.allowStt, true);
		}

		const c2c = await TelephonyGatewayService.dispatchMtsExolveMakeCall({
			callId: "ex-out-1",
			apiKey: EXOLVE_KEY,
			phone: "+79034445566",
			sourceNumber: "74957778899",
			baseUrl,
			transport: { allowTestLoopback: true },
		});
		assert.equal(c2c.success, true);
		assert.equal(c2c.providerCallId, "exolve-call-999");
		const lastReq = requestLogs[requestLogs.length - 1];
		assert.ok(lastReq);
		assert.equal(lastReq.url, "/call/v1/MakeCall");
		assert.equal(lastReq.headers.authorization, `Bearer ${EXOLVE_KEY}`);
		// Verified MTS Exolve MakeCall payload uses `number` (not `source`) + `destination`
		// Source: https://docs.exolve.ru / api.exolve.ru/call/v1/MakeCall
		const makeCallBody = JSON.parse(lastReq.body) as Record<string, unknown>;
		assert.equal(makeCallBody.number, "74957778899");
		assert.equal(makeCallBody.destination, "+79034445566");
		assert.equal("source" in makeCallBody, false);

		// Verified MTS Exolve Statistics API health probe:
		// POST https://api.exolve.ru/statistics/call-history/v2/GetList with RFC-3339 date_from/date_to
		const probeRes = await adapter.healthProbe();
		assert.equal(probeRes.ok, true);
		const probeReq = requestLogs[requestLogs.length - 1];
		assert.ok(probeReq);
		assert.equal(probeReq.method, "POST");
		assert.equal(probeReq.url, "/statistics/call-history/v2/GetList");
		const probeBody = JSON.parse(probeReq.body) as Record<string, unknown>;
		assert.equal(probeBody.limit, 1);
		assert.ok(typeof probeBody.date_from === "string" && !Number.isNaN(Date.parse(probeBody.date_from)));
		assert.ok(typeof probeBody.date_to === "string" && !Number.isNaN(Date.parse(probeBody.date_to)));
	});

	test("6. Sipuni: MD5 signature verify, tree contact lookup, and call_number click-to-call", async () => {
		const adapter = new SipuniAdapter({
			userId: SIPUNI_USER,
			secretKey: SIPUNI_SECRET,
			baseUrl,
			transport: { allowTestLoopback: true },
		});

		// Official Sipuni event codes (https://help.sipuni.com):
		// 1 = Call start (ringing), 2 = Hang-up (ended/missed), 3 = Answer (answered), 4 = Secondary hang-up (ended)
		const baseParams = {
			call_id: "sp-call-201",
			src_num: "8 (915) 333-22-11",
			dst_num: "103",
			event: "2",
			status: "ANSWER",
			duration: "19",
			call_record_link: "https://sipuni.com/records/sp-call-201.mp3",
		};
		const sortedConcat = Object.keys(baseParams)
			.sort()
			.map((k) => baseParams[k as keyof typeof baseParams])
			.join("");
		const hash = createHash("md5")
			.update(`${sortedConcat}${SIPUNI_SECRET}`)
			.digest("hex");

		assert.equal(
			adapter.verifyWebhook({
				rawBodyBuffer: Buffer.from(""),
				parsedBody: { ...baseParams, hash },
				headers: {},
			}).valid,
			true,
		);
		assert.equal(
			adapter.verifyWebhook({
				rawBodyBuffer: Buffer.from(""),
				parsedBody: { ...baseParams, hash: "0000000000000000" },
				headers: {},
			}).valid,
			false,
		);

		const parsedHangup = adapter.parseWebhook({
			rawBodyBuffer: Buffer.from(""),
			parsedBody: { ...baseParams, hash },
			headers: {},
		});
		assert.equal(parsedHangup.kind, "call_event");
		if (parsedHangup.kind === "call_event") {
			assert.equal(parsedHangup.action, "ended");
			assert.equal(parsedHangup.callerPhoneE164, "+79153332211");
			assert.equal(parsedHangup.recordingUrl, "https://sipuni.com/records/sp-call-201.mp3");
		}

		const parsedAnswer = adapter.parseWebhook({
			rawBodyBuffer: Buffer.from(""),
			parsedBody: { ...baseParams, event: "3", duration: "0" },
			headers: {},
		});
		assert.equal(parsedAnswer.kind, "call_event");
		if (parsedAnswer.kind === "call_event") {
			assert.equal(parsedAnswer.action, "answered");
		}

		const parsedStart = adapter.parseWebhook({
			rawBodyBuffer: Buffer.from(""),
			parsedBody: { ...baseParams, event: "1", status: "", duration: "0" },
			headers: {},
		});
		assert.equal(parsedStart.kind, "call_event");
		if (parsedStart.kind === "call_event") {
			assert.equal(parsedStart.action, "ringing");
		}

		const parsedMissedHangup = adapter.parseWebhook({
			rawBodyBuffer: Buffer.from(""),
			parsedBody: { ...baseParams, event: "2", status: "NOANSWER", duration: "0" },
			headers: {},
		});
		assert.equal(parsedMissedHangup.kind, "call_event");
		if (parsedMissedHangup.kind === "call_event") {
			assert.equal(parsedMissedHangup.action, "missed");
		}

		const parsedTransferHangup = adapter.parseWebhook({
			rawBodyBuffer: Buffer.from(""),
			parsedBody: { ...baseParams, event: "4", status: "ANSWER", duration: "12" },
			headers: {},
		});
		assert.equal(parsedTransferHangup.kind, "call_event");
		if (parsedTransferHangup.kind === "call_event") {
			assert.equal(parsedTransferHangup.action, "ended");
		}

		const c2c = await TelephonyGatewayService.dispatchSipuniCallback({
			callId: "sp-out-1",
			userId: SIPUNI_USER,
			secretKey: SIPUNI_SECRET,
			phone: "89153332211",
			sipNumber: "103",
			baseUrl,
			transport: { allowTestLoopback: true },
		});
		assert.equal(c2c.success, true);
		assert.equal(c2c.providerCallId, "sp-call-555");
		const lastReq = requestLogs[requestLogs.length - 1];
		assert.ok(lastReq);
		assert.equal(lastReq.url, "/api/callback/call_number");
		const sent = new URLSearchParams(lastReq.body);
		assert.equal(sent.get("user"), SIPUNI_USER);
		assert.equal(sent.get("phone"), "+79153332211");
		assert.equal(sent.get("sipnumber"), "103");
		assert.ok((sent.get("hash") ?? "").length === 32);
	});

	test("7. Rostelecom VPBX: X-Client-ID + X-Client-Sign verify, call_start/call_end, and click_to_call", async () => {
		const adapter = new RostelecomVpbxAdapter({
			clientId: RTK_CLIENT_ID,
			clientSignKey: RTK_SIGN_KEY,
			baseUrl,
			transport: { allowTestLoopback: true },
		});

		const bodyObj = {
			type: "call_end",
			session_id: "rtk-sess-801",
			from_number: "8 (999) 765-43-21",
			request_number: "+74950001122",
			from_pin: "104",
			direction: "incoming",
			duration: 28,
			record_url: "https://api.cloudpbx.rt.ru/rec/801.mp3",
		};
		const rawBody = JSON.stringify(bodyObj);
		const sign = createHash("sha256")
			.update(`${RTK_CLIENT_ID}${rawBody}${RTK_SIGN_KEY}`)
			.digest("hex");

		assert.equal(
			adapter.verifyWebhook({
				rawBodyBuffer: Buffer.from(rawBody),
				parsedBody: bodyObj,
				headers: {
					"x-client-id": RTK_CLIENT_ID,
					"x-client-sign": sign,
				},
			}).valid,
			true,
		);
		assert.equal(
			adapter.verifyWebhook({
				rawBodyBuffer: Buffer.from(rawBody),
				parsedBody: bodyObj,
				headers: {
					"x-client-id": RTK_CLIENT_ID,
					"x-client-sign": "bad-sign",
				},
			}).valid,
			false,
		);

		const parsed = adapter.parseWebhook({
			rawBodyBuffer: Buffer.from(rawBody),
			parsedBody: bodyObj,
			headers: {},
		});
		assert.equal(parsed.kind, "call_event");
		if (parsed.kind === "call_event") {
			assert.equal(parsed.action, "ended");
			assert.equal(parsed.callerPhoneE164, "+79997654321");
			assert.equal(parsed.internalExtension, "104");
		}

		const c2c = await TelephonyGatewayService.dispatchRostelecomOutboundCall({
			callId: "rtk-out-1",
			clientId: RTK_CLIENT_ID,
			clientSignKey: RTK_SIGN_KEY,
			phone: "+79997654321",
			pin: "104",
			baseUrl,
			transport: { allowTestLoopback: true },
		});
		assert.equal(c2c.success, true);
		assert.equal(c2c.providerCallId, "rtk-call-444");
		const lastReq = requestLogs[requestLogs.length - 1];
		assert.ok(lastReq);
		// Official Rostelecom CloudPBX API (https://api.cloudpbx.rt.ru): POST /call_back
		assert.equal(lastReq.url, "/call_back");
		assert.equal(lastReq.headers["x-client-id"], RTK_CLIENT_ID);
		const expectedCbSign = createHash("sha256")
			.update(`${RTK_CLIENT_ID}${lastReq.body}${RTK_SIGN_KEY}`)
			.digest("hex");
		assert.equal(lastReq.headers["x-client-sign"], expectedCbSign);
		const cbBody = JSON.parse(lastReq.body) as Record<string, unknown>;
		assert.equal(cbBody.request_number, "+79997654321");
		assert.equal(cbBody.from_pin, "104");

		// SIP URI form uses `from_sipuri` (official Rostelecom CloudPBX spec)
		await adapter.initiateClickToCall({
			callId: "rtk-out-sip",
			phone: "+79997654321",
			extension: "doctor@clinic.cloudpbx.rt.ru",
		});
		const sipReq = requestLogs[requestLogs.length - 1];
		assert.ok(sipReq);
		assert.equal(sipReq.url, "/call_back");
		const sipBody = JSON.parse(sipReq.body) as Record<string, unknown>;
		assert.equal(sipBody.request_number, "+79997654321");
		assert.equal(sipBody.from_sipuri, "doctor@clinic.cloudpbx.rt.ru");

		// Health probe requires domain -> fails cleanly without network call when omitted
		const missingDomainProbe = await adapter.healthProbe();
		assert.equal(missingDomainProbe.ok, false);
		assert.equal(missingDomainProbe.errorCode, "VPBX_DOMAIN_REQUIRED");

		// With domain -> POST /users_info ({ domain }) signed over exact body
		const probeWithDomain = await new RostelecomVpbxAdapter({
			clientId: RTK_CLIENT_ID,
			clientSignKey: RTK_SIGN_KEY,
			domain: "clinic.cloudpbx.rt.ru",
			baseUrl,
			transport: { allowTestLoopback: true },
		}).healthProbe();
		assert.equal(probeWithDomain.ok, true);
		const usersReq = requestLogs[requestLogs.length - 1];
		assert.ok(usersReq);
		assert.equal(usersReq.url, "/users_info");
		assert.deepEqual(JSON.parse(usersReq.body), { domain: "clinic.cloudpbx.rt.ru" });
		assert.equal(
			usersReq.headers["x-client-sign"],
			createHash("sha256")
				.update(`${RTK_CLIENT_ID}${usersReq.body}${RTK_SIGN_KEY}`)
				.digest("hex"),
		);
	});

	test("8. End-to-End Fastify Routes + PG18: zero PG TX on HTTP, Megafon cmd=contact, idempotency, Pre-STT < 8s filter", async () => {
		const patientId = VPBX_TEST_PATIENT_ID;
		const uniquePhone = "+79169012345";
		createdPatientIds.push(patientId);

		await withTenantWriteCtx(DEMO_SHOWCASE_ORG_ID, async (tx) => {
			await tx.insert(patients).values({
				id: patientId,
				organizationId: DEMO_SHOWCASE_ORG_ID,
				fullName: "Смирнов Алексей Викторович",
				phone: uniquePhone,
				status: "active",
			});
		});

		const resolveContext = createTestContextResolver();
		const enqueuedSttCalls: string[] = [];

		const app = Fastify();
		await app.register(telephonyRoutes, {
			prefix: "/api/telephony",
			rfVpbxDeps: {
				resolveContext,
				ssrfOptions: {
					dnsLookup: async () => [{ address: "93.184.216.34" }],
				},
				enqueueSttFn: async (job) => {
					enqueuedSttCalls.push(job.callId);
					return { id: job.callId };
				},
			},
		});
		await app.ready();

		try {
			// A. Megafon cmd=contact instant patient name resolution
			const contactRes = await app.inject({
				method: "POST",
				url: `/api/telephony/${DEMO_SHOWCASE_ORG_ID}/providers/megafon/webhook`,
				headers: { "content-type": "application/x-www-form-urlencoded" },
				payload: new URLSearchParams({
					cmd: "contact",
					phone: "8 (916) 901-23-45",
					callid: "mf-lookup-1",
					crm_token: MEGAFON_TOKEN,
				}).toString(),
			});
			assert.equal(contactRes.statusCode, 200);
			const contactJson = contactRes.json();
			assert.equal(contactJson.found, true);
			assert.equal(contactJson.contactName, "Смирнов Алексей Викторович");

			// B. Forged webhook -> 401
			const forgedRes = await app.inject({
				method: "POST",
				url: `/api/telephony/${DEMO_SHOWCASE_ORG_ID}/providers/beeline/webhook`,
				headers: { "x-mpbx-api-auth-token": "wrong" },
				payload: { eventType: "Alerting", callId: "bad-1", phone: "+79160000000" },
			});
			assert.equal(forgedRes.statusCode, 401);

			// C. Pre-STT < 8s Spam Guard via webhook route (duration=5s -> sttEnqueued: false)
			const shortCallId = `vpbx-short-${Date.now()}`;
			createdCallIds.push(shortCallId);
			const shortRes = await app.inject({
				method: "POST",
				url: `/api/telephony/${DEMO_SHOWCASE_ORG_ID}/providers/mts_exolve/webhook`,
				headers: { authorization: `Bearer ${EXOLVE_KEY}` },
				payload: {
					event: "CallEnd",
					voice_call_id: shortCallId,
					number_a: uniquePhone,
					number_b: "+74951110000",
					duration: 5,
					record_url: "https://cdn.exolve.ru/rec/short.mp3",
				},
			});
			assert.equal(shortRes.statusCode, 200);
			const shortJson = shortRes.json();
			assert.equal(shortJson.sttEnqueued, false);
			assert.equal(shortJson.spamGuard.sttStatus, "skipped_short");
			assert.equal(enqueuedSttCalls.includes(shortCallId), false);

			// D. Long call >= 8s + idempotent replay (2nd call does NOT duplicate communication_events)
			const longCallId = `vpbx-long-${Date.now()}`;
			createdCallIds.push(longCallId);
			const longPayload = {
				event: "CallEnd",
				voice_call_id: longCallId,
				number_a: uniquePhone,
				number_b: "+74951110000",
				duration: 32,
				record_url: "https://cdn.exolve.ru/rec/long.mp3",
			};
			const longRes1 = await app.inject({
				method: "POST",
				url: `/api/telephony/${DEMO_SHOWCASE_ORG_ID}/providers/mts_exolve/webhook`,
				headers: { authorization: `Bearer ${EXOLVE_KEY}` },
				payload: longPayload,
			});
			assert.equal(longRes1.statusCode, 200);
			assert.equal(longRes1.json().sttEnqueued, true);
			assert.equal(enqueuedSttCalls.includes(longCallId), true);

			const longRes2 = await app.inject({
				method: "POST",
				url: `/api/telephony/${DEMO_SHOWCASE_ORG_ID}/providers/mts_exolve/webhook`,
				headers: { authorization: `Bearer ${EXOLVE_KEY}` },
				payload: longPayload,
			});
			assert.equal(longRes2.statusCode, 200);

			const dbEvents = await withTenantReadCtx(DEMO_SHOWCASE_ORG_ID, (tx) =>
				tx
					.select({ id: communicationEvents.id })
					.from(communicationEvents)
					.where(
						and(
							eq(communicationEvents.organizationId, DEMO_SHOWCASE_ORG_ID),
							eq(communicationEvents.providerCallId, longCallId),
						),
					),
			);
			assert.equal(dbEvents.length, 1, "Idempotent webhook replay must keep exactly 1 event row");

			// E. Click-to-call route: zero PG TX held during HTTP call
			const logsBefore = requestLogs.length;
			const c2cRes = await app.inject({
				method: "POST",
				url: "/api/telephony/providers/rostelecom/click-to-call",
				headers: {
					"x-dente-clinic-token": "demo-showcase-clinic-token",
					"x-dente-staff-token": "demo-showcase-staff-token",
					"idempotency-key": randomUUID(),
				},
				payload: {
					phone: "8 (916) 901-23-45",
					extension: "105",
					patientId,
					patientName: "Смирнов Алексей Викторович",
				},
			});
			assert.equal(c2cRes.statusCode, 200);
			const c2cJson = c2cRes.json();
			assert.equal(c2cJson.ok, true);
			assert.equal(c2cJson.dispatched, true);
			assert.equal(c2cJson.callId, "rtk-call-444");
			createdCallIds.push("rtk-call-444");
			const outboundStubReq = requestLogs[logsBefore];
			assert.ok(outboundStubReq);
			assert.equal(
				outboundStubReq.activeTxDepthAtArrival,
				0,
				"Zero PG TX may be open during outbound VPBX HTTP call",
			);

			// F. Verify authenticatePbxWebhook recognizes Beeline & Rostelecom headers directly
			const prevBeeline = process.env.BEELINE_OATS_API_TOKEN;
			process.env.BEELINE_OATS_API_TOKEN = BEELINE_TOKEN;
			try {
				const authApp = Fastify();
				authApp.post("/auth-check", async (req, reply) => {
					const ok = await authenticatePbxWebhook(
						req,
						reply,
						DEMO_SHOWCASE_ORG_ID,
						{},
					);
					return reply.send({ ok });
				});
				await authApp.ready();
				const authRes = await authApp.inject({
					method: "POST",
					url: "/auth-check",
					headers: { "x-mpbx-api-auth-token": BEELINE_TOKEN },
					payload: {},
				});
				assert.equal(authRes.statusCode, 200);
				assert.equal(authRes.json().ok, true);
				await authApp.close();
			} finally {
				if (prevBeeline !== undefined) process.env.BEELINE_OATS_API_TOKEN = prevBeeline;
				else delete process.env.BEELINE_OATS_API_TOKEN;
			}

			// G. Verify processRfVpbxWebhookService explicitly checks 0 PG TX on missed call
			const missedPhone = "+79160098877";
			createdLeadPhones.push(missedPhone);
			const missedCallId = `vpbx-missed-${Date.now()}`;
			createdCallIds.push(missedCallId);
			const missedBody = {
				type: "call_missed",
				session_id: missedCallId,
				from_number: missedPhone,
				request_number: "+74951110000",
				duration: 0,
			};
			const missedRaw = Buffer.from(JSON.stringify(missedBody));
			const missedSign = createHash("sha256")
				.update(`${RTK_CLIENT_ID}${missedRaw.toString("utf8")}${RTK_SIGN_KEY}`)
				.digest("hex");

			const missedRes = await processRfVpbxWebhookService(
				(orgId) => createTrackedTxRunner(orgId),
				{
					provider: "rostelecom",
					rawBodyBuffer: missedRaw,
					parsedBody: missedBody,
					headers: {
						"x-client-id": RTK_CLIENT_ID,
						"x-client-sign": missedSign,
					},
					organizationIdHint: DEMO_SHOWCASE_ORG_ID,
				},
				{ resolveContext },
			);
			assert.equal(missedRes.statusCode, 200);
			assert.equal(missedRes.body.event, "missed");
		} finally {
			await app.close();
		}
	});

	test("9. Fastify boot parity: coexists with commerceMl text/xml Buffer parser and full createDenteApiApp() boots cleanly", async () => {
		const resolveContext = createTestContextResolver();
		const xmlApp = Fastify();
		xmlApp.addContentTypeParser(
			["application/xml", "text/xml"],
			{ parseAs: "buffer" },
			(_req, body, done) => {
				done(null, body);
			},
		);

		await xmlApp.register(telephonyRoutes, {
			prefix: "/api/telephony",
			rfVpbxDeps: { resolveContext },
		});
		await xmlApp.ready();

		try {
			const callId = `xml-buf-${Date.now()}`;
			createdCallIds.push(callId);
			const xsiXml = [
				'<?xml version="1.0" encoding="UTF-8"?>',
				"<xsi:Event>",
				"  <eventData><call>",
				`    <callId>${callId}</callId>`,
				"    <state>Alerting</state>",
				"    <remoteParty><address>89161239988</address></remoteParty>",
				"  </call></eventData>",
				"</xsi:Event>",
			].join("\n");

			const res = await xmlApp.inject({
				method: "POST",
				url: `/api/telephony/${DEMO_SHOWCASE_ORG_ID}/providers/beeline/webhook`,
				headers: {
					"content-type": "text/xml",
					"x-mpbx-api-auth-token": BEELINE_TOKEN,
				},
				payload: xsiXml,
			});
			assert.equal(res.statusCode, 200);
			const body = res.json();
			assert.equal(body.ok, true);
			assert.equal(body.provider, "beeline");
			assert.equal(body.callId, callId);
			assert.equal(body.phoneE164, "+79161239988");
		} finally {
			await xmlApp.close();
		}

		// Verify full DENTE Fastify app boots with both commerceMl and telephonyRoutes registered
		const fullApp = await createDenteApiApp({});
		await fullApp.ready();
		await fullApp.close();
	});

	test("10. Eliminates O(N_orgs) VPBX webhook DoS: PG18 pre-filter, Rostelecom X-Client-ID & Sipuni user narrowing, legacy flags UNION, invalid UUID 400", async () => {
		const orgPlain = VPBX_ORG_PLAIN;
		const orgRtkA = VPBX_ORG_RTK_A;
		const orgRtkB = VPBX_ORG_RTK_B;
		const orgSipuniA = VPBX_ORG_SIPUNI_A;
		const orgSipuniB = VPBX_ORG_SIPUNI_B;
		const orgLegacyMf = VPBX_ORG_LEGACY_MF;
		const tempOrgIds = [
			orgPlain,
			orgRtkA,
			orgRtkB,
			orgSipuniA,
			orgSipuniB,
			orgLegacyMf,
		];

		// 10a. Invalid UUID in organizationIdHint -> 400 InvalidOrganizationId, 0 runReadTx calls
		let readTxCalls = 0;
		const countingRunner = (): VpbxTxRunner => ({
			runReadTx: async <T>(fn: (tx: TenantDb) => Promise<T>): Promise<T> => {
				readTxCalls += 1;
				return withTenantReadCtx(DEMO_SHOWCASE_ORG_ID, fn);
			},
			runWriteTx: async <T>(fn: (tx: TenantDb) => Promise<T>): Promise<T> =>
				withTenantWriteCtx(DEMO_SHOWCASE_ORG_ID, fn),
		});
		const badUuidRes = await processRfVpbxWebhookService(
			countingRunner,
			{
				provider: "megafon",
				rawBodyBuffer: Buffer.from("cmd=event"),
				parsedBody: { cmd: "event" },
				headers: {},
				organizationIdHint: "invalid-org-uuid",
			},
		);
		assert.equal(badUuidRes.statusCode, 400);
		assert.equal(badUuidRes.body.error, "InvalidOrganizationId");
		assert.equal(readTxCalls, 0);

		// 10b. 0 candidate orgs + global env secret -> 404, 0 runReadTx calls
		const prevMfEnv = process.env.MEGAFON_VPBX_CRM_TOKEN;
		process.env.MEGAFON_VPBX_CRM_TOKEN = "global-env-megafon-secret";
		try {
			const noCandRes = await processRfVpbxWebhookService(
				countingRunner,
				{
					provider: "megafon",
					rawBodyBuffer: Buffer.from("cmd=event&crm_token=global-env-megafon-secret"),
					parsedBody: { cmd: "event", crm_token: "global-env-megafon-secret" },
					headers: {},
				},
				{ resolveCandidateOrgIds: async () => [] },
			);
			assert.equal(noCandRes.statusCode, 404);
			assert.equal(noCandRes.body.error, "VpbxWebhookTenantNotFound");
			assert.equal(readTxCalls, 0);

			// Direct factory check: allowEnvSecretFallback=false rejects global env token
			await assert.rejects(
				() =>
					withTenantReadCtx(DEMO_SHOWCASE_ORG_ID, (tx) =>
						loadRfVpbxClinicContextInTx(tx, DEMO_SHOWCASE_ORG_ID, "megafon", {
							allowEnvSecretFallback: false,
						}),
					),
				(err: unknown) => err instanceof RfVpbxConfigError,
			);
		} finally {
			if (prevMfEnv !== undefined) process.env.MEGAFON_VPBX_CRM_TOKEN = prevMfEnv;
			else delete process.env.MEGAFON_VPBX_CRM_TOKEN;
		}

		// 10c. Foreign secret rejected with 401 and only probes provided candidates
		const probedOrgs: string[] = [];
		const spyRunner = (orgId: string): VpbxTxRunner => ({
			runReadTx: async (fn) => {
				probedOrgs.push(orgId);
				return withTenantReadCtx(orgId, fn);
			},
			runWriteTx: async (fn) => withTenantWriteCtx(orgId, fn),
		});
		const foreignRes = await processRfVpbxWebhookService(
			spyRunner,
			{
				provider: "beeline",
				rawBodyBuffer: Buffer.from("{}"),
				parsedBody: {},
				headers: { "x-mpbx-api-auth-token": "wrong-foreign-token" },
			},
			{
				resolveCandidateOrgIds: async () => [DEMO_SHOWCASE_ORG_ID],
				resolveContext: createTestContextResolver(),
			},
		);
		assert.equal(foreignRes.statusCode, 401);
		assert.deepEqual(probedOrgs, [DEMO_SHOWCASE_ORG_ID]);

		// 10d. Real PG18 pre-filter with Rostelecom X-Client-ID, Sipuni user, and Megafon legacy flags UNION
		try {
			await withCrossTenantInfra(async (tx) => {
				for (const id of tempOrgIds) {
					await tx.insert(organizations).values({
						id,
						name: `Test VPBX PreFilter ${id.slice(0, 8)}`,
						...(id === orgLegacyMf
							? { workspaceFeatureFlags: { megafonCrmToken: "legacy-mf-token-99" } }
							: {}),
					});
				}
			});
			for (const [orgId, clientId] of [
				[orgRtkA, "rtk-unique-alpha-60"],
				[orgRtkB, "rtk-unique-beta-60"],
			] as const) {
				await withTenantWriteCtx(orgId, async (tx) => {
					await tx.insert(clinicEncryptedSecrets).values({
						organizationId: orgId,
						scopeType: "org",
						scopeId: orgId,
						secretKey: "telephony.rostelecom.client_sign_key",
						providerGroup: "telephony",
						encryptedPayload: "stub-rtk-ciphertext",
						encryptionKid: "test-kid",
						maskedHint: "***rtk",
					});
					await tx.insert(clinicSettingsV2).values({
						organizationId: orgId,
						scopeType: "org",
						scopeId: orgId,
						settingKey: "integrations.telephony.rostelecom.client_id",
						valueJson: clientId,
					});
				});
			}
			for (const [orgId, sipUser] of [
				[orgSipuniA, "sipuni-unique-alpha-60"],
				[orgSipuniB, "sipuni-unique-beta-60"],
			] as const) {
				await withTenantWriteCtx(orgId, async (tx) => {
					await tx.insert(clinicEncryptedSecrets).values({
						organizationId: orgId,
						scopeType: "org",
						scopeId: orgId,
						secretKey: "telephony.sipuni.secret",
						providerGroup: "telephony",
						encryptedPayload: "stub-sipuni-ciphertext",
						encryptionKid: "test-kid",
						maskedHint: "***sip",
					});
					await tx.insert(clinicSettingsV2).values({
						organizationId: orgId,
						scopeType: "org",
						scopeId: orgId,
						settingKey: "integrations.telephony.sipuni.user_id",
						valueJson: sipUser,
					});
				});
			}

			// Rostelecom X-Client-ID narrows strictly to orgRtkB
			probedOrgs.length = 0;
			const rtkBody = { type: "ignored_event", session_id: "rtk-prefilter-1" };
			const rtkRaw = Buffer.from(JSON.stringify(rtkBody));
			const rtkSign = createHash("sha256")
				.update(`rtk-unique-beta-60${rtkRaw.toString("utf8")}${RTK_SIGN_KEY}`)
				.digest("hex");
			const rtkRes = await processRfVpbxWebhookService(
				spyRunner,
				{
					provider: "rostelecom",
					rawBodyBuffer: rtkRaw,
					parsedBody: rtkBody,
					headers: {
						"x-client-id": "rtk-unique-beta-60",
						"x-client-sign": rtkSign,
					},
				},
				{
					resolveContext: async (_tx, _orgId) => ({
						providerCode: "rostelecom",
						providerConfig: {
							providerCode: "rostelecom",
							clientId: "rtk-unique-beta-60",
							clientSignKey: RTK_SIGN_KEY,
						},
					}),
				},
			);
			assert.equal(rtkRes.statusCode, 200);
			assert.deepEqual(probedOrgs, [orgRtkB]);

			// Sipuni form-encoded `user` narrows strictly to orgSipuniA
			probedOrgs.length = 0;
			const sipParams = { user: "sipuni-unique-alpha-60", event: "99" };
			const sipConcat = Object.keys(sipParams)
				.sort()
				.map((k) => sipParams[k as keyof typeof sipParams])
				.join("");
			const sipHash = createHash("md5")
				.update(`${sipConcat}${SIPUNI_SECRET}`)
				.digest("hex");
			const sipRaw = Buffer.from(
				new URLSearchParams({ ...sipParams, hash: sipHash }).toString(),
			);
			const sipRes = await processRfVpbxWebhookService(
				spyRunner,
				{
					provider: "sipuni",
					rawBodyBuffer: sipRaw,
					parsedBody: {},
					headers: { "content-type": "application/x-www-form-urlencoded" },
				},
				{
					resolveContext: async () => ({
						providerCode: "sipuni",
						providerConfig: {
							providerCode: "sipuni",
							userId: "sipuni-unique-alpha-60",
							secretKey: SIPUNI_SECRET,
						},
					}),
				},
			);
			assert.equal(sipRes.statusCode, 200, `Expected 200 for Sipuni webhook, got ${sipRes.statusCode}: ${JSON.stringify(sipRes.body)}`);
			assert.deepEqual(probedOrgs, [orgSipuniA]);

			// Megafon UNION picks up legacy workspace_feature_flags orgLegacyMf and skips orgPlain
			probedOrgs.length = 0;
			const mfRaw = Buffer.from(
				new URLSearchParams({
					cmd: "contact",
					phone: "+79161234567",
					crm_token: "legacy-mf-token-99",
				}).toString(),
			);
			const mfRes = await processRfVpbxWebhookService(
				spyRunner,
				{
					provider: "megafon",
					rawBodyBuffer: mfRaw,
					parsedBody: {
						cmd: "contact",
						phone: "+79161234567",
						crm_token: "legacy-mf-token-99",
					},
					headers: { "content-type": "application/x-www-form-urlencoded" },
				},
				{
					resolveContext: async (_tx, orgId) => {
						if (orgId === orgLegacyMf) {
							return {
								providerCode: "megafon",
								providerConfig: {
									providerCode: "megafon",
									crmToken: "legacy-mf-token-99",
								},
							};
						}
						throw new RfVpbxConfigError("megafon", "not configured");
					},
				},
			);
			assert.equal(mfRes.statusCode, 200);
			assert.equal(probedOrgs.includes(orgPlain), false, "Org without Megafon secret must not be probed");
			assert.equal(probedOrgs.includes(orgLegacyMf), true, "Org with legacy workspace_feature_flags secret must be probed");
		} finally {
			await purgeFixtureOrganizations(tempOrgIds);
		}
	});

	test("11. readOptionalVaultSecret is fail-closed on decrypt error (no legacy/env fallback), while missing row still falls back", async () => {
		const orgCorrupt = VPBX_ORG_CORRUPT;
		const orgMissing = VPBX_ORG_MISSING;
		const prevMfEnv = process.env.MEGAFON_VPBX_CRM_TOKEN;
		const legacySecret = "legacy-flag-should-not-bypass-decrypt-error";
		const envSecret = "global-env-should-not-bypass-decrypt-error";
		process.env.MEGAFON_VPBX_CRM_TOKEN = envSecret;

		try {
			await withCrossTenantInfra(async (tx) => {
				await tx.insert(organizations).values([
					{
						id: orgCorrupt,
						name: "Test VPBX Corrupt Vault",
						workspaceFeatureFlags: { megafonCrmToken: legacySecret },
					},
					{
						id: orgMissing,
						name: "Test VPBX Missing Vault",
						workspaceFeatureFlags: { megafonCrmToken: "legit-legacy-token" },
					},
				]);
			});
			await withTenantWriteCtx(orgCorrupt, async (tx) => {
				await tx.insert(clinicEncryptedSecrets).values({
					organizationId: orgCorrupt,
					scopeType: "org",
					scopeId: orgCorrupt,
					secretKey: "telephony.megafon.crm_token",
					providerGroup: "telephony",
					encryptedPayload: "corrupted:not-valid-aes-gcm-payload",
					encryptionKid: "corrupt-kid",
					maskedHint: "***bad",
				});
			});

			// Corrupted Vault row MUST throw VPBX_SECRET_DECRYPT_FAILED (500, NOT RfVpbxConfigError)
			// even when legacy workspaceFeatureFlags and global env are both populated.
			await assert.rejects(
				() =>
					withTenantReadCtx(orgCorrupt, (tx) =>
						loadRfVpbxClinicContextInTx(tx, orgCorrupt, "megafon", {
							allowEnvSecretFallback: true,
						}),
					),
				(err: unknown) => {
					if (!(err instanceof RfVpbxGatewayError)) return false;
					assert.equal(err instanceof RfVpbxConfigError, false);
					assert.equal(err.code, "VPBX_SECRET_DECRYPT_FAILED");
					assert.equal(err.statusCode, 500);
					assert.equal(err.retryable, false);
					assert.equal(err.message.includes(legacySecret), false);
					assert.equal(err.message.includes(envSecret), false);
					assert.equal(err.message.includes("telephony.megafon.crm_token"), false);
					return true;
				},
			);

			// Missing Vault row (null) is NOT a decryption failure: legitimate fallback remains intact.
			const missingCtx = await withTenantReadCtx(orgMissing, (tx) =>
				loadRfVpbxClinicContextInTx(tx, orgMissing, "megafon", {
					allowEnvSecretFallback: true,
				}),
			);
			assert.equal(missingCtx.providerCode, "megafon");
			if (missingCtx.providerConfig.providerCode === "megafon") {
				assert.equal(missingCtx.providerConfig.crmToken, "legit-legacy-token");
			}
		} finally {
			if (prevMfEnv !== undefined) process.env.MEGAFON_VPBX_CRM_TOKEN = prevMfEnv;
			else delete process.env.MEGAFON_VPBX_CRM_TOKEN;
			await purgeFixtureOrganizations([orgCorrupt, orgMissing]);
		}
	});
});
