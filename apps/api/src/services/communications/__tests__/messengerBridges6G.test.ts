/**
 * messengerBridges6G.test.ts — 6G Inquisition Suite for W49C / H-23 RF Messenger Bridges.
 *
 * Tests real SUT implementations over a real local HTTP stub server (`127.0.0.1:0`, zero mock of SUT):
 * 1. All 5 RF bridges: Wazzup24 API v3 (`PATCH /v3/webhooks`, `POST /v3/message`, `repeatedCrmMessageId` 400 -> idempotent success),
 *    Green-API, Pact, Radist.Online, and SMSC/SMS.ru
 * 2. E.164 phone normalization across RF (+7) & CIS (+77, +998, +375, +374)
 * 3. Cryptographic webhook verification (`crypto.timingSafeEqual`) & rejection of 1-byte tampered payloads (401)
 * 4. 152-FZ / 323-FZ Zero-Diagnosis guard (`clinicalSecrecyPatterns`) blocking MKB-10 / diagnoses before socket I/O
 * 5. Clinic-timezone quiet hours (`Asia/Vladivostok` vs `Europe/Moscow` at 13:30 UTC) + 12-25s anti-ban jitter
 * 6. 41-FZ patient messenger consent gate & `rfMessengersOnly` sovereign routing (`push -> max -> vk -> sms`)
 * 7. Zero open PG transactions during external HTTP (`activeTxDepth === 0`) + SSRF metadata/URL block
 * 8. Fastify HTTP & Webhook routes via `inject` (`Idempotency-Key`, forged webhook 401, valid webhook 200)
 */

import assert from "node:assert/strict";
import crypto from "node:crypto";
import http from "node:http";
import { after, before, describe, it } from "node:test";
import { generateUuidV7 } from "@dental/shared";
import { eq } from "drizzle-orm";
import Fastify from "fastify";
import type { TenantDb } from "../../../db/client.js";
import { withTenantWriteCtx } from "../../../db/rls.js";
import {
	communicationEvents,
	messengerInboundEvents,
	organizations,
	patientCommunicationConsents,
	patients,
} from "../../../db/schema.js";
import { clinicEncryptedSecrets } from "../../../db/schema/settingsV2.js";
import { withCrossTenantInfra } from "../../../security/publicTokenResolver.js";
import { registerMessengerBridgeRoutes } from "../../../routes/communicationRoutes/messengerBridgeRoutes.js";
import { sendThroughChannel, type ChannelCredentialSet } from "../channelRouter.js";
import {
	BridgeAntiBanPacer,
	type BridgeTxRunner,
	computeAntiBanJitterDelayMs,
	configureWazzupWebhooksService,
	evaluateBridgeDispatchPolicy,
	GreenApiAdapter,
	isBridgeQuietHours,
	loadClinicMessengerBridgeContextInTx,
	normalizeE164Phone,
	PactAdapter,
	probeMessengerBridgeHealthService,
	processBridgeWebhookService,
	RadistAdapter,
	type ResolvedClinicMessengerBridgeContext,
	sendViaMessengerBridgeService,
	SmscRuAdapter,
	verifyBridgeWebhookSignature,
	Wazzup24Adapter,
} from "../bridges/index.js";
import { resolveBestChannelForPatient } from "../../revenue/dispatch/smartChannelResolver.js";

const ORG_ID = "11111111-1111-7111-8111-111111111111";
const PATIENT_ID = "22222222-2222-7222-8222-222222222222";

interface RecordedRequest {
	readonly method: string;
	readonly url: string;
	readonly headers: http.IncomingHttpHeaders;
	readonly bodyText: string;
	readonly bodyJson: Record<string, unknown>;
}

interface MockBridgeServerState {
	requests: RecordedRequest[];
	wazzupSeenCrmIds: Set<string>;
	failNextStatus: number | null;
}

function createPlainRecord(raw: unknown): Record<string, unknown> {
	if (!raw || typeof raw !== "object" || Array.isArray(raw)) return {};
	const out: Record<string, unknown> = {};
	for (const [k, v] of Object.entries(raw)) {
		out[k] = v;
	}
	return out;
}

function startLocalBridgeStubServer(): Promise<{
	baseUrl: string;
	state: MockBridgeServerState;
	close: () => Promise<void>;
}> {
	const state: MockBridgeServerState = {
		requests: [],
		wazzupSeenCrmIds: new Set<string>(),
		failNextStatus: null,
	};

	const server = http.createServer((req, res) => {
		const chunks: Buffer[] = [];
		req.on("data", (chunk: Buffer) => chunks.push(chunk));
		req.on("end", () => {
			const bodyText = Buffer.concat(chunks).toString("utf8");
			let bodyJson: Record<string, unknown> = {};
			if (bodyText.trim().startsWith("{")) {
				try {
					bodyJson = createPlainRecord(JSON.parse(bodyText));
				} catch {
					bodyJson = {};
				}
			}

			const urlPath = req.url ?? "/";
			state.requests.push({
				method: req.method ?? "GET",
				url: urlPath,
				headers: req.headers,
				bodyText,
				bodyJson,
			});

			if (state.failNextStatus !== null) {
				const code = state.failNextStatus;
				state.failNextStatus = null;
				res.writeHead(code, { "Content-Type": "application/json" });
				res.end(JSON.stringify({ error: `HTTP_${code}`, message: "Forced error" }));
				return;
			}

			res.setHeader("Content-Type", "application/json");

			// Wazzup24 API v3 endpoints
			if (urlPath.startsWith("/wazzup/v3/webhooks") && req.method === "PATCH") {
				res.writeHead(200);
				res.end(JSON.stringify({ ok: true }));
				return;
			}
			if (urlPath.startsWith("/wazzup/v3/message") && req.method === "POST") {
				const crmId =
					typeof bodyJson.crmMessageId === "string" ? bodyJson.crmMessageId : "";
				if (crmId && state.wazzupSeenCrmIds.has(crmId)) {
					res.writeHead(400);
					res.end(
						JSON.stringify({
							error: "repeatedCrmMessageId",
							description: "Message with this crmMessageId was already sent",
						}),
					);
					return;
				}
				if (crmId) state.wazzupSeenCrmIds.add(crmId);
				res.writeHead(201);
				res.end(JSON.stringify({ messageId: `wz-msg-${crmId || "1"}`, chatId: bodyJson.chatId }));
				return;
			}
			if (urlPath.startsWith("/wazzup/v3/channels") && req.method === "GET") {
				res.writeHead(200);
				res.end(JSON.stringify([{ channelId: "ch-wz-1", state: "active" }]));
				return;
			}

			// Green-API endpoints
			if (urlPath.includes("/green/waInstance") && urlPath.includes("/sendMessage/")) {
				res.writeHead(200);
				res.end(JSON.stringify({ idMessage: "green-msg-001" }));
				return;
			}
			if (urlPath.includes("/green/waInstance") && urlPath.includes("/sendFileByUrl/")) {
				res.writeHead(200);
				res.end(JSON.stringify({ idMessage: "green-media-001" }));
				return;
			}
			if (urlPath.includes("/green/waInstance") && urlPath.includes("/getStateInstance/")) {
				res.writeHead(200);
				res.end(JSON.stringify({ stateInstance: "authorized" }));
				return;
			}

			// Pact endpoints
			if (urlPath.startsWith("/pact/p1/companies/") && urlPath.endsWith("/messages")) {
				res.writeHead(200);
				res.end(JSON.stringify({ status: "ok", data: { external_id: "pact-msg-001" } }));
				return;
			}
			if (urlPath.startsWith("/pact/p1/companies/") && req.method === "GET") {
				res.writeHead(200);
				res.end(JSON.stringify({ status: "ok", data: { id: 101 } }));
				return;
			}

			// Radist endpoints (https://radist.online/api/v2)
			if (urlPath.startsWith("/radist/v2/companies/") && urlPath.includes("/messaging/chats/sources/")) {
				res.writeHead(200);
				res.end(JSON.stringify({ sources: [{ connection_id: 77, messenger_type: "whatsapp" }] }));
				return;
			}
			if (urlPath.startsWith("/radist/v2/companies/") && urlPath.includes("/messaging/chats/")) {
				res.writeHead(200);
				res.end(
					JSON.stringify({
						chat_id: "radist-chat-77",
						contact_id: "radist-contact-1",
						connection_id: 77,
						created_chat: true,
						created_contact: false,
						status: "active",
					}),
				);
				return;
			}
			if (urlPath.startsWith("/radist/v2/companies/") && urlPath.includes("/messaging/messages/")) {
				res.writeHead(201);
				res.end(JSON.stringify({ message_id: "radist-msg-001", status: "sent" }));
				return;
			}
			if (urlPath.startsWith("/radist/v2/companies/") && urlPath.includes("/connections/")) {
				res.writeHead(200);
				res.end(JSON.stringify({ results: [{ id: 77, state: "active" }] }));
				return;
			}

			// SMS.ru & SMSC.ru endpoints
			if (urlPath.startsWith("/smsru/sms/send")) {
				const params = new URLSearchParams(bodyText);
				const to = params.get("to") ?? "79161234567";
				res.writeHead(200);
				res.end(
					JSON.stringify({
						status: "OK",
						status_code: 100,
						sms: { [to]: { status: "OK", status_code: 100, sms_id: "smsru-9001" } },
					}),
				);
				return;
			}
			if (urlPath.startsWith("/smsru/my/balance")) {
				res.writeHead(200);
				res.end(JSON.stringify({ status: "OK", status_code: 100, balance: 1500.5 }));
				return;
			}
			if (urlPath.startsWith("/smsc/sys/send.php")) {
				res.writeHead(200);
				res.end(JSON.stringify({ id: 55001, cnt: 1 }));
				return;
			}
			if (urlPath.startsWith("/smsc/sys/balance.php")) {
				res.writeHead(200);
				res.end(JSON.stringify({ balance: "420.00", currency: "RUR" }));
				return;
			}

			res.writeHead(404);
			res.end(JSON.stringify({ error: "NotFound", path: urlPath }));
		});
	});

	return new Promise((resolve) => {
		server.listen(0, "127.0.0.1", () => {
			const addr = server.address();
			const port = typeof addr === "object" && addr ? addr.port : 0;
			resolve({
				baseUrl: `http://127.0.0.1:${port}`,
				state,
				close: () =>
					new Promise<void>((resClose) => server.close(() => resClose())),
			});
		});
	});
}

interface FakeTxStore {
	activeTxDepth: number;
	consents: Array<{
		organizationId: string;
		patientId: string;
		channel: string;
		scope: string;
		state: "granted" | "revoked";
	}>;
	patients: Array<{
		id: string;
		organizationId: string;
		phone: string | null;
		email: string | null;
		notes: string | null;
	}>;
	communicationEvents: Array<Record<string, unknown>>;
	inboundEvents: Array<Record<string, unknown>>;
	appliedReceipts: Array<{ providerMessageId: string; state: string; detail: string }>;
}

function createFakeStore(): FakeTxStore {
	return {
		activeTxDepth: 0,
		consents: [
			{
				organizationId: ORG_ID,
				patientId: PATIENT_ID,
				channel: "whatsapp",
				scope: "service",
				state: "granted",
			},
			{
				organizationId: ORG_ID,
				patientId: PATIENT_ID,
				channel: "max",
				scope: "service",
				state: "granted",
			},
			{
				organizationId: ORG_ID,
				patientId: PATIENT_ID,
				channel: "sms",
				scope: "service",
				state: "granted",
			},
		],
		patients: [
			{
				id: PATIENT_ID,
				organizationId: ORG_ID,
				phone: "+7 (916) 123-45-67",
				email: null,
				notes: "MAX:99887766",
			},
		],
		communicationEvents: [],
		inboundEvents: [],
		appliedReceipts: [],
	};
}

function isQueryChunkObj(val: unknown): val is { queryChunks: unknown[] } {
	return (
		val !== null &&
		typeof val === "object" &&
		"queryChunks" in val &&
		Array.isArray(val.queryChunks)
	);
}

function extractEqParams(node: unknown): Array<{ column: string; value: unknown }> {
	const results: Array<{ column: string; value: unknown }> = [];
	const visit = (cur: unknown) => {
		if (!cur || typeof cur !== "object") return;
		if (!isQueryChunkObj(cur)) return;
		const chunks = cur.queryChunks;
		let colName: string | null = null;
		let paramVal: unknown;
		let hasParam = false;
		for (const ch of chunks) {
			if (isQueryChunkObj(ch)) {
				visit(ch);
			} else if (
				ch !== null &&
				typeof ch === "object" &&
				"name" in ch &&
				"columnType" in ch &&
				typeof ch.name === "string"
			) {
				colName = ch.name;
			} else if (
				ch !== null &&
				typeof ch === "object" &&
				"value" in ch &&
				"encoder" in ch &&
				!Array.isArray(ch.value)
			) {
				paramVal = ch.value;
				hasParam = true;
			}
		}
		if (colName && hasParam) {
			results.push({ column: colName, value: paramVal });
		}
	};
	visit(node);
	return results;
}

function buildFakeTxRunner(store: FakeTxStore): BridgeTxRunner {
	const makeTx = (): TenantDb => {
		const txApi = {
			select: () => ({
				from: (table: unknown) => {
					const selectRows = (predicates: Array<{ column: string; value: unknown }>): Array<Record<string, unknown>> => {
						if (table === patientCommunicationConsents) {
							return store.consents
								.filter((c) => {
									const ch = predicates.find((p) => p.column === "channel")?.value;
									const sc = predicates.find((p) => p.column === "scope")?.value;
									const pid = predicates.find((p) => p.column === "patient_id")?.value;
									return (
										(!pid || c.patientId === pid) &&
										(!ch || c.channel === ch) &&
										(!sc || c.scope === sc)
									);
								})
								.map((c) => ({ ...c }));
						}
						if (table === patients) {
							return store.patients.map((p) => ({ ...p }));
						}
						if (table === messengerInboundEvents) {
							const extId = predicates.find((p) => p.column === "external_id")?.value;
							return store.inboundEvents.filter((e) =>
								extId ? e.externalId === extId : true,
							);
						}
						return [];
					};
					return {
						where: (cond: unknown) => {
							const preds = extractEqParams(cond);
							const rows = selectRows(preds);
							const chain = {
								orderBy: () => chain,
								limit: async (n: number) => rows.slice(0, n),
								then: (
									resolve: (val: Array<Record<string, unknown>>) => unknown,
									reject?: (err: unknown) => unknown,
								) => Promise.resolve(rows).then(resolve, reject),
							};
							return chain;
						},
					};
				},
			}),
			insert: (table: unknown) => ({
				values: (row: Record<string, unknown>) => {
					if (table === communicationEvents) {
						store.communicationEvents.push(row);
					} else if (table === messengerInboundEvents) {
						store.inboundEvents.push(row);
					}
					return Promise.resolve([row]);
				},
			}),
		};
		return txApi as unknown as TenantDb;
	};

	const runWithDepth = async <T>(fn: (tx: TenantDb) => Promise<T>): Promise<T> => {
		store.activeTxDepth += 1;
		try {
			return await fn(makeTx());
		} finally {
			store.activeTxDepth -= 1;
		}
	};

	return {
		runReadTx: runWithDepth,
		runWriteTx: runWithDepth,
	};
}

describe("W49C / H-23 RF Messenger Bridges 6G Suite", () => {
	let stub: Awaited<ReturnType<typeof startLocalBridgeStubServer>>;

	before(async () => {
		stub = await startLocalBridgeStubServer();
	});

	after(async () => {
		await stub.close();
	});

	it("1. Normalizes RF & CIS phone numbers to strict E.164", () => {
		assert.equal(normalizeE164Phone("+7 (916) 123-45-67"), "+79161234567");
		assert.equal(normalizeE164Phone("8 916 123 45 67"), "+79161234567");
		assert.equal(normalizeE164Phone("9161234567"), "+79161234567");
		assert.equal(normalizeE164Phone("+7 701 234 56 78"), "+77012345678"); // KZ
		assert.equal(normalizeE164Phone("+998 90 123-45-67"), "+998901234567"); // UZ
		assert.equal(normalizeE164Phone("+375 (29) 123-45-67"), "+375291234567"); // BY
		assert.equal(normalizeE164Phone("79161234567@c.us"), "+79161234567");
		assert.equal(normalizeE164Phone("12345"), null);
	});

	it("2. Wazzup24 API v3: PATCH /v3/webhooks, POST /v3/message with crmMessageId, and 400 repeatedCrmMessageId idempotent success", async () => {
		stub.state.requests = [];
		const adapter = new Wazzup24Adapter({
			apiKey: "wz-secret-key",
			channelId: "ch-wz-1",
			baseUrl: `${stub.baseUrl}/wazzup/v3`,
			webhookSecret: "wz-webhook-secret",
			transport: { allowTestLoopback: true },
		});

		const setup = await adapter.configureWebhooks({
			webhooksUri: `${stub.baseUrl}/webhooks/wazzup24`,
			subscriptions: { messagesAndStatuses: true },
		});
		assert.equal(setup.ok, true);
		assert.equal(stub.state.requests[0]?.method, "PATCH");
		assert.equal(stub.state.requests[0]?.bodyJson.webhooksUri, `${stub.baseUrl}/webhooks/wazzup24`);

		const crmId = generateUuidV7();
		const firstSend = await adapter.sendText({
			to: "8 (916) 111-22-33",
			text: "Напоминаем о приёме завтра в 14:00 к врачу Соколовой А.В.",
			channel: "whatsapp",
			crmMessageId: crmId,
		});
		assert.equal(firstSend.ok, true);
		if (firstSend.ok) {
			assert.equal(firstSend.deduplicated, false);
			assert.equal(firstSend.crmMessageId, crmId);
		}

		// Retry with identical crmMessageId -> HTTP 400 repeatedCrmMessageId MUST succeed idempotently
		const retrySend = await adapter.sendText({
			to: "+79161112233",
			text: "Напоминаем о приёме завтра в 14:00 к врачу Соколовой А.В.",
			channel: "whatsapp",
			crmMessageId: crmId,
		});
		assert.equal(retrySend.ok, true);
		if (retrySend.ok) {
			assert.equal(retrySend.deduplicated, true);
			assert.equal(retrySend.rawStatus, "repeatedCrmMessageId");
		}
	});

	it("3. Green-API, Pact, Radist & SMSC/SMS.ru sendText, sendMedia & healthProbe over real HTTP stub", async () => {
		stub.state.requests = [];
		const transport = { allowTestLoopback: true };

		const green = new GreenApiAdapter({
			idInstance: "1101888999",
			apiTokenInstance: "green-tok-1",
			baseUrl: `${stub.baseUrl}/green`,
			webhookToken: "green-wh-secret",
			transport,
		});
		const gText = await green.sendText({
			to: "+79160001122",
			text: "Здравствуйте! Запись подтверждена.",
		});
		assert.equal(gText.ok, true);
		const gMedia = await green.sendMedia({
			to: "+79160001122",
			mediaUrl: `${stub.baseUrl}/files/plan.pdf`,
			fileName: "plan.pdf",
			caption: "Смета лечения",
		});
		assert.equal(gMedia.ok, true);
		const gProbe = await green.healthProbe();
		assert.equal(gProbe.ok, true);

		const pact = new PactAdapter({
			apiToken: "pact-tok",
			companyId: "comp-77",
			baseUrl: `${stub.baseUrl}/pact/p1`,
			webhookSecret: "pact-wh-secret",
			transport,
		});
		const pRes = await pact.sendText({
			to: "+79160001122",
			text: "Ваш визит завтра в 10:00.",
			channel: "whatsapp",
		});
		assert.equal(pRes.ok, true);
		assert.equal((await pact.healthProbe()).ok, true);

		const radist = new RadistAdapter({
			apiKey: "radist-tok",
			companyId: "comp-88",
			connectionId: 77,
			baseUrl: `${stub.baseUrl}/radist/v2`,
			webhookSecret: "radist-wh-secret",
			transport,
		});
		const rRes = await radist.sendText({
			to: "89160001122",
			text: "Напоминание о визите в клинику.",
			channel: "whatsapp",
		});
		assert.equal(rRes.ok, true);
		assert.equal((await radist.healthProbe()).ok, true);

		const smsRu = new SmscRuAdapter({
			subProvider: "smsru",
			apiId: "smsru-key",
			baseUrl: `${stub.baseUrl}/smsru`,
			webhookSecret: "sms-wh-secret",
			transport,
		});
		const srRes = await smsRu.sendText({
			to: "8 (916) 000-11-22",
			text: "Код подтверждения: 4821",
		});
		assert.equal(srRes.ok, true);
		assert.equal((await smsRu.healthProbe()).ok, true);

		const smsc = new SmscRuAdapter({
			subProvider: "smsc",
			login: "clinic",
			password: "pwd",
			baseUrl: `${stub.baseUrl}/smsc`,
			webhookSecret: "sms-wh-secret",
			transport,
		});
		const scRes = await smsc.sendText({
			to: "+79160001122",
			text: "Напоминание: ждём вас завтра.",
		});
		assert.equal(scRes.ok, true);
		assert.equal((await smsc.healthProbe()).ok, true);

		// SMS gateway rejects direct media payload
		const smscMedia = await smsc.sendMedia({
			to: "+79160001122",
			mediaUrl: `${stub.baseUrl}/files/plan.pdf`,
		});
		assert.equal(smscMedia.ok, false);
	});

	it("4. Blocks medical diagnoses / MKB-10 (152-FZ) BEFORE opening network socket", async () => {
		stub.state.requests = [];
		const adapter = new Wazzup24Adapter({
			apiKey: "wz-key",
			channelId: "ch-1",
			baseUrl: `${stub.baseUrl}/wazzup/v3`,
			transport: { allowTestLoopback: true },
		});

		const blockedDiagnosis = await adapter.sendText({
			to: "+79161234567",
			text: "Здравствуйте! Вам назначено лечение: острый пульпит K04.0 на зуб 46.",
		});
		assert.equal(blockedDiagnosis.ok, false);
		if (!blockedDiagnosis.ok) {
			assert.equal(blockedDiagnosis.errorClass, "medical_secrecy_violation");
		}
		assert.equal(stub.state.requests.length, 0);
	});

	it("5. Enforces clinicTimezone quiet hours (Vladivostok 23:30 vs Moscow 16:30 at 13:30 UTC) and 12-25s anti-ban jitter", () => {
		// 13:30 UTC = 23:30 in Asia/Vladivostok (UTC+10), 16:30 in Europe/Moscow (UTC+3)
		const instant = new Date("2026-12-13T13:30:00Z");
		assert.equal(isBridgeQuietHours(instant, "Asia/Vladivostok", 21, 9), true);
		assert.equal(isBridgeQuietHours(instant, "Europe/Moscow", 21, 9), false);

		const blockedVlad = evaluateBridgeDispatchPolicy({
			organizationId: ORG_ID,
			providerCode: "green_api",
			channel: "whatsapp",
			text: "Приглашаем на профилактический осмотр.",
			scope: "marketing",
			rfMessengersOnly: false,
			consentState: "granted",
			clinicTimezone: "Asia/Vladivostok",
			isCampaignOrBulk: true,
			now: instant,
		});
		assert.equal(blockedVlad.allowed, false);
		if (!blockedVlad.allowed) {
			assert.equal(blockedVlad.errorClass, "quiet_hours_blocked");
		}

		// Anti-ban jitter strictly inside [12_000, 25_000] ms
		const minDelay = computeAntiBanJitterDelayMs({ randomUnitFn: () => 0 });
		const maxDelay = computeAntiBanJitterDelayMs({ randomUnitFn: () => 1 });
		assert.equal(minDelay, 12_000);
		assert.equal(maxDelay, 25_000);

		const pacer = new BridgeAntiBanPacer();
		const moscowAllowed1 = evaluateBridgeDispatchPolicy({
			organizationId: ORG_ID,
			providerCode: "green_api",
			channel: "whatsapp",
			text: "Приглашаем на профилактический осмотр.",
			scope: "marketing",
			rfMessengersOnly: false,
			consentState: "granted",
			clinicTimezone: "Europe/Moscow",
			isCampaignOrBulk: true,
			now: instant,
			pacer,
			randomUnitFn: () => 0.5,
		});
		const moscowAllowed2 = evaluateBridgeDispatchPolicy({
			organizationId: ORG_ID,
			providerCode: "green_api",
			channel: "whatsapp",
			text: "Приглашаем на профилактический осмотр.",
			scope: "marketing",
			rfMessengersOnly: false,
			consentState: "granted",
			clinicTimezone: "Europe/Moscow",
			isCampaignOrBulk: true,
			now: instant,
			pacer,
			randomUnitFn: () => 0.5,
		});
		assert.equal(moscowAllowed1.allowed, true);
		assert.equal(moscowAllowed2.allowed, true);
		if (moscowAllowed1.allowed && moscowAllowed2.allowed) {
			assert.equal(moscowAllowed1.antiBanDelayMs, 18_500);
			assert.equal(moscowAllowed2.antiBanDelayMs, 37_000);
		}
	});

	it("6. Enforces 41-FZ consent & rfMessengersOnly across bridge service, channelRouter & smartChannelResolver", async () => {
		stub.state.requests = [];
		const store = createFakeStore();
		const txRunner = buildFakeTxRunner(store);

		const resolveCtx = async (
			_tx: TenantDb,
			_orgId: string,
			rfMessengersOnly: boolean,
		): Promise<ResolvedClinicMessengerBridgeContext> => ({
			providerCode: "wazzup24",
			clinicTimezone: "Europe/Moscow",
			rfMessengersOnly,
			quietHoursStartHour: 21,
			quietHoursEndHour: 9,
			providerConfig: {
				providerCode: "wazzup24",
				apiKey: "wz-key",
				channelId: "ch-wz-1",
				baseUrl: `${stub.baseUrl}/wazzup/v3`,
				webhookSecret: "wz-wh-secret",
				transport: { allowTestLoopback: true },
			},
		});

		// Missing consent -> blocked (422 MarketingConsentRequired because missing intent escalates to marketing)
		store.consents = [];
		const noConsentRes = await sendViaMessengerBridgeService(
			txRunner,
			{
				organizationId: ORG_ID,
				provider: "wazzup24",
				channel: "whatsapp",
				patientId: PATIENT_ID,
				recipientPhoneOrId: "+79161234567",
				text: "Напоминаем о визите завтра.",
			},
			{
				resolveContext: (tx, orgId) => resolveCtx(tx, orgId, false),
			},
		);
		assert.equal(noConsentRes.ok, false);
		if (!noConsentRes.ok) {
			assert.equal(noConsentRes.statusCode, 422);
			assert.equal(noConsentRes.errorCode, "MarketingConsentRequired");
		}

		// rfMessengersOnly = true -> blocks WhatsApp even with consent
		store.consents = [
			{
				organizationId: ORG_ID,
				patientId: PATIENT_ID,
				channel: "whatsapp",
				scope: "service",
				state: "granted",
			},
			{
				organizationId: ORG_ID,
				patientId: PATIENT_ID,
				channel: "max",
				scope: "service",
				state: "granted",
			},
		];
		const rfBlockedRes = await sendViaMessengerBridgeService(
			txRunner,
			{
				organizationId: ORG_ID,
				provider: "wazzup24",
				channel: "whatsapp",
				patientId: PATIENT_ID,
				recipientPhoneOrId: "+79161234567",
				text: "Напоминаем о визите завтра.",
			},
			{
				resolveContext: (tx, orgId) => resolveCtx(tx, orgId, true),
			},
		);
		assert.equal(rfBlockedRes.ok, false);
		if (!rfBlockedRes.ok) {
			assert.equal(rfBlockedRes.statusCode, 403);
			assert.equal(rfBlockedRes.errorCode, "RF_MESSENGERS_ONLY_BLOCKED");
			assert.ok(rfBlockedRes.recommendedChannels?.includes("max"));
		}

		// channelRouter & smartChannelResolver respect rfMessengersOnly
		const creds: ChannelCredentialSet = {
			sms: null,
			smtp: null,
			whatsapp: null,
			telegramBotToken: "tg-tok",
			maxBotToken: "max-tok",
			vkGroupToken: null,
			rfMessengersOnly: true,
			whatsappBridge: await resolveCtx({} as TenantDb, ORG_ID, true),
		};
		const routerBlocked = await sendThroughChannel(
			{
				channel: "whatsapp",
				recipientAddress: "79161234567",
				subject: null,
				body: "Напоминаем о визите.",
				idempotencyKey: generateUuidV7(),
			},
			creds,
		);
		assert.equal(routerBlocked.ok, false);

		const bestChannel = await txRunner.runReadTx((tx) =>
			resolveBestChannelForPatient(tx, {
				organizationId: ORG_ID,
				patientId: PATIENT_ID,
				requestedChannel: "auto",
				scope: "service",
				credentials: creds,
				rfMessengersOnly: true,
			}),
		);
		assert.equal(bestChannel.ok, true);
		if (bestChannel.ok) {
			assert.equal(bestChannel.channel, "max");
		}
	});

	it("7. Zero PG TX held during external HTTP & SSRF URL blocking", async () => {
		const store = createFakeStore();
		const txRunner = buildFakeTxRunner(store);
		let depthDuringHttp = -1;

		const spyFetch: typeof fetch = async (input, init) => {
			depthDuringHttp = store.activeTxDepth;
			return globalThis.fetch(input, init);
		};

		const sendOutcome = await sendViaMessengerBridgeService(
			txRunner,
			{
				organizationId: ORG_ID,
				provider: "wazzup24",
				channel: "whatsapp",
				patientId: PATIENT_ID,
				recipientPhoneOrId: "+79161234567",
				text: "Напоминаем о приёме завтра в 14:00.",
				scope: "service",
				intent: "appointment_confirmation",
			},
			{
				resolveContext: async () => ({
					providerCode: "wazzup24",
					clinicTimezone: "Europe/Moscow",
					rfMessengersOnly: false,
					quietHoursStartHour: 21,
					quietHoursEndHour: 9,
					providerConfig: {
						providerCode: "wazzup24",
						apiKey: "wz-key",
						channelId: "ch-wz-1",
						baseUrl: `${stub.baseUrl}/wazzup/v3`,
						transport: { allowTestLoopback: true, fetchFn: spyFetch },
					},
				}),
			},
		);

		assert.equal(sendOutcome.ok, true);
		assert.equal(depthDuringHttp, 0, "PG transaction must NEVER remain open during HTTP fetch");
		assert.equal(store.communicationEvents.length, 1);

		// SSRF guard blocks metadata endpoints
		const ssrfOutcome = await sendViaMessengerBridgeService(
			txRunner,
			{
				organizationId: ORG_ID,
				provider: "green_api",
				channel: "whatsapp",
				scope: "service",
				intent: "document_ready",
				recipientPhoneOrId: "+79161234567",
				mediaUrl: "http://169.254.169.254/latest/meta-data/iam/security-credentials/",
			},
			{
				resolveContext: async () => ({
					providerCode: "green_api",
					clinicTimezone: "Europe/Moscow",
					rfMessengersOnly: false,
					quietHoursStartHour: 21,
					quietHoursEndHour: 9,
					providerConfig: {
						providerCode: "green_api",
						idInstance: "1101",
						apiTokenInstance: "tok",
						baseUrl: `${stub.baseUrl}/green`,
						transport: { allowTestLoopback: false },
					},
				}),
			},
		);
		assert.equal(ssrfOutcome.ok, false);
		if (!ssrfOutcome.ok) {
			assert.equal(ssrfOutcome.statusCode, 403);
			assert.equal(ssrfOutcome.errorCode, "BRIDGE_MEDIA_SSRF_BLOCKED");
		}
	});

	it("8. Verifies webhook crypto signatures (`timingSafeEqual`) and Fastify HTTP/Webhook routes via inject", async () => {
		const store = createFakeStore();
		const txRunner = buildFakeTxRunner(store);

		// Direct adapter crypto verification across bridges
		const pactSecret = "pact-hmac-secret-6g";
		const pactBodyBuf = Buffer.from(
			JSON.stringify({
				type: "message",
				data: {
					external_id: "pm-1",
					income: true,
					provider: "whatsapp",
					sender_external_id: "79161234567",
					message: "Да, приду",
				},
			}),
			"utf8",
		);
		const validPactSig = crypto
			.createHmac("sha256", pactSecret)
			.update(pactBodyBuf)
			.digest("hex");
		const pact = new PactAdapter({
			apiToken: "tok",
			companyId: "1",
			webhookSecret: pactSecret,
		});
		assert.equal(
			pact.verifyWebhookSignature({
				rawBodyBuffer: pactBodyBuf,
				parsedBody: {},
				headers: { "x-pact-signature": `sha256=${validPactSig}` },
			}).valid,
			true,
		);
		// 1-char tamper must fail
		const forgedSig = `${validPactSig.slice(0, -1)}${validPactSig.endsWith("0") ? "1" : "0"}`;
		assert.equal(
			pact.verifyWebhookSignature({
				rawBodyBuffer: pactBodyBuf,
				parsedBody: {},
				headers: { "x-pact-signature": `sha256=${forgedSig}` },
			}).valid,
			false,
		);

		// Wazzup24 webhook service & Fastify inject test
		const wzSecret = "wz-wh-secret-2026";
		const app = Fastify({ logger: false });
		await registerMessengerBridgeRoutes(app, {
			resolveOrganizationIdOverride: async () => ORG_ID,
			resolveContext: async (_tx, _orgId, provider) => {
				if (provider === "wazzup24") {
					return {
						providerCode: "wazzup24",
						clinicTimezone: "Europe/Moscow",
						rfMessengersOnly: false,
						quietHoursStartHour: 21,
						quietHoursEndHour: 9,
						providerConfig: {
							providerCode: "wazzup24",
							apiKey: "wz-key",
							channelId: "ch-wz-1",
							baseUrl: `${stub.baseUrl}/wazzup/v3`,
							webhookSecret: wzSecret,
							transport: { allowTestLoopback: true },
						},
					};
				}
				return {
					providerCode: "green_api",
					clinicTimezone: "Europe/Moscow",
					rfMessengersOnly: false,
					quietHoursStartHour: 21,
					quietHoursEndHour: 9,
					providerConfig: {
						providerCode: "green_api",
						idInstance: "1101",
						apiTokenInstance: "tok",
						baseUrl: `${stub.baseUrl}/green`,
						webhookToken: "green-wh-secret",
						transport: { allowTestLoopback: true },
					},
				};
			},
			applyReceiptsFn: async (receipts) => {
				for (const r of receipts) store.appliedReceipts.push(r);
				return { applied: receipts.length };
			},
		});

		// Forged webhook -> 401
		const forgedWebhookRes = await app.inject({
			method: "POST",
			url: "/api/communications/bridges/webhooks/wazzup24",
			headers: {
				authorization: "Bearer wrong-token",
				"content-type": "application/json",
			},
			payload: { test: true },
		});
		assert.equal(forgedWebhookRes.statusCode, 401);

		// Handshake test webhook with valid secret -> 200
		const handshakeRes = await app.inject({
			method: "POST",
			url: "/api/communications/bridges/webhooks/wazzup24",
			headers: {
				authorization: `Bearer ${wzSecret}`,
				"content-type": "application/json",
			},
			payload: { test: true },
		});
		assert.equal(handshakeRes.statusCode, 200);

		// Inbound message + status receipt via processBridgeWebhookService (with fake TX runner)
		const webhookPayload = {
			messages: [
				{
					messageId: "wz-in-100",
					chatType: "whatsapp",
					chatId: "79161234567",
					text: "Подтверждаю визит",
					isEcho: false,
					contact: { name: "Иван Петров", phone: "+79161234567" },
				},
			],
			statuses: [
				{
					messageId: "wz-out-55",
					crmMessageId: "crm-55",
					status: "delivered",
				},
			],
		};
		const webhookRes = await processBridgeWebhookService(
			() => txRunner,
			{
				provider: "wazzup24",
				rawBodyBuffer: Buffer.from(JSON.stringify(webhookPayload), "utf8"),
				parsedBody: webhookPayload,
				headers: { authorization: `Bearer ${wzSecret}` },
				organizationIdHint: ORG_ID,
			},
			{
				resolveContext: async () => ({
					providerCode: "wazzup24",
					clinicTimezone: "Europe/Moscow",
					rfMessengersOnly: false,
					quietHoursStartHour: 21,
					quietHoursEndHour: 9,
					providerConfig: {
						providerCode: "wazzup24",
						apiKey: "wz-key",
						channelId: "ch-wz-1",
						baseUrl: `${stub.baseUrl}/wazzup/v3`,
						webhookSecret: wzSecret,
						transport: { allowTestLoopback: true },
					},
				}),
				applyReceiptsFn: async (receipts) => {
					for (const r of receipts) store.appliedReceipts.push(r);
					return { applied: receipts.length };
				},
			},
		);
		assert.equal(webhookRes.statusCode, 200);
		assert.equal(store.inboundEvents.length, 1);
		assert.equal(store.appliedReceipts.length, 1);
		assert.equal(store.appliedReceipts[0]?.state, "delivered");

		// Configure Wazzup webhooks TX-split service
		const cfgRes = await configureWazzupWebhooksService(
			txRunner,
			ORG_ID,
			{ webhooksUri: `${stub.baseUrl}/api/communications/bridges/webhooks/wazzup24` },
			{
				resolveContext: async () => ({
					providerCode: "wazzup24",
					clinicTimezone: "Europe/Moscow",
					rfMessengersOnly: false,
					quietHoursStartHour: 21,
					quietHoursEndHour: 9,
					providerConfig: {
						providerCode: "wazzup24",
						apiKey: "wz-key",
						channelId: "ch-wz-1",
						baseUrl: `${stub.baseUrl}/wazzup/v3`,
						webhookSecret: wzSecret,
						transport: { allowTestLoopback: true },
					},
				}),
			},
		);
		assert.equal(cfgRes.ok, true);

		// Probe health TX-split service
		const probeRes = await probeMessengerBridgeHealthService(txRunner, ORG_ID, "wazzup24", {
			resolveContext: async () => ({
				providerCode: "wazzup24",
				clinicTimezone: "Europe/Moscow",
				rfMessengersOnly: false,
				quietHoursStartHour: 21,
				quietHoursEndHour: 9,
				providerConfig: {
					providerCode: "wazzup24",
					apiKey: "wz-key",
					channelId: "ch-wz-1",
					baseUrl: `${stub.baseUrl}/wazzup/v3`,
					webhookSecret: wzSecret,
					transport: { allowTestLoopback: true },
				},
			}),
		});
		assert.equal(probeRes.ok, true);

		await app.close();
	});

	it("9. Eliminates O(N_orgs) webhook DoS: pre-filter, invalid UUID 400, no global env fallback, single verification pass", async () => {
		const orgA = crypto.randomUUID();
		const orgB = crypto.randomUUID();
		const orgNoSecret = crypto.randomUUID();
		const secretA = "wz-secret-tenant-a-999";
		const secretB = "wz-secret-tenant-b-888";

		// 9a. Invalid UUID in organizationIdHint -> 400 InvalidOrganizationId, 0 runReadTx calls
		let readTxCalls = 0;
		const countingRunnerFactory = () => ({
			runReadTx: async <T>(fn: (tx: TenantDb) => Promise<T>) => {
				readTxCalls += 1;
				return fn({} as TenantDb);
			},
			runWriteTx: async <T>(fn: (tx: TenantDb) => Promise<T>) => fn({} as TenantDb),
		});
		const badHintRes = await verifyBridgeWebhookSignature(
			countingRunnerFactory,
			{
				provider: "wazzup24",
				rawBodyBuffer: Buffer.from('{"test":true}'),
				parsedBody: { test: true },
				headers: { authorization: `Bearer ${secretA}` },
				organizationIdHint: "not-a-valid-uuid",
			},
		);
		assert.equal(badHintRes.ok, false);
		if (!badHintRes.ok) {
			assert.equal(badHintRes.statusCode, 400);
			assert.equal(badHintRes.error, "InvalidOrganizationId");
		}
		assert.equal(readTxCalls, 0);

		// 9b. 0 candidate orgs + global env secret set -> 404, 0 runReadTx calls
		const prevWzEnv = process.env.WAZZUP24_WEBHOOK_SECRET;
		const prevWzKey = process.env.WAZZUP24_API_KEY;
		const prevWzCh = process.env.WAZZUP24_CHANNEL_ID;
		process.env.WAZZUP24_WEBHOOK_SECRET = "global-env-secret-should-never-open";
		process.env.WAZZUP24_API_KEY = "global-env-api-key";
		process.env.WAZZUP24_CHANNEL_ID = "global-env-channel";
		try {
			const noCandRes = await verifyBridgeWebhookSignature(
				countingRunnerFactory,
				{
					provider: "wazzup24",
					rawBodyBuffer: Buffer.from('{"test":true}'),
					parsedBody: { test: true },
					headers: { authorization: "Bearer global-env-secret-should-never-open" },
				},
				{ resolveCandidateOrgIds: async () => [] },
			);
			assert.equal(noCandRes.ok, false);
			if (!noCandRes.ok) {
				assert.equal(noCandRes.statusCode, 404);
				assert.equal(noCandRes.error, "BridgeWebhookTenantNotFound");
			}
			assert.equal(readTxCalls, 0);

			// 9c. Multi-tenant without organizationIdHint: loadClinicMessengerBridgeContextInTx
			// with allowEnvWebhookSecretFallback=false MUST NOT accept global process.env secret
			const store = createFakeStore();
			const fakeRunner = buildFakeTxRunner(store);
			const envBlockedCtx = await fakeRunner.runReadTx((tx) =>
				loadClinicMessengerBridgeContextInTx(tx, orgA, "wazzup24", {
					allowEnvWebhookSecretFallback: false,
				}),
			);
			assert.equal(envBlockedCtx.providerConfig.providerCode, "wazzup24");
			if (envBlockedCtx.providerConfig.providerCode === "wazzup24") {
				assert.equal(envBlockedCtx.providerConfig.webhookSecret, undefined);
			}
			const envBlockedRes = await verifyBridgeWebhookSignature(
				() => fakeRunner,
				{
					provider: "wazzup24",
					rawBodyBuffer: Buffer.from('{"test":true}'),
					parsedBody: { test: true },
					headers: { authorization: "Bearer global-env-secret-should-never-open" },
				},
				{ resolveCandidateOrgIds: async () => [orgA, orgB] },
			);
			assert.equal(envBlockedRes.ok, false);
			if (!envBlockedRes.ok) {
				assert.equal(envBlockedRes.statusCode, 401);
			}
		} finally {
			if (prevWzEnv !== undefined) process.env.WAZZUP24_WEBHOOK_SECRET = prevWzEnv;
			else delete process.env.WAZZUP24_WEBHOOK_SECRET;
			if (prevWzKey !== undefined) process.env.WAZZUP24_API_KEY = prevWzKey;
			else delete process.env.WAZZUP24_API_KEY;
			if (prevWzCh !== undefined) process.env.WAZZUP24_CHANNEL_ID = prevWzCh;
			else delete process.env.WAZZUP24_CHANNEL_ID;
		}

		// 9d. Foreign secret rejects cleanly & matching secret selects exact tenant
		const probedOrgs: string[] = [];
		const makeSpyRunner = (orgId: string): BridgeTxRunner => ({
			runReadTx: async (fn) => {
				probedOrgs.push(orgId);
				return fn({} as TenantDb);
			},
			runWriteTx: async (fn) => fn({} as TenantDb),
		});
		const resolveSecretCtx = async (
			_tx: TenantDb,
			orgId: string,
		): Promise<ResolvedClinicMessengerBridgeContext> => ({
			providerCode: "wazzup24",
			clinicTimezone: "Europe/Moscow",
			rfMessengersOnly: false,
			quietHoursStartHour: 21,
			quietHoursEndHour: 9,
			providerConfig: {
				providerCode: "wazzup24",
				apiKey: "wz-key",
				channelId: "ch-1",
				webhookSecret: orgId === orgA ? secretA : secretB,
			},
		});

		const foreignRes = await verifyBridgeWebhookSignature(
			makeSpyRunner,
			{
				provider: "wazzup24",
				rawBodyBuffer: Buffer.from('{"test":true}'),
				parsedBody: { test: true },
				headers: { authorization: "Bearer foreign-attacker-secret" },
			},
			{
				resolveCandidateOrgIds: async () => [orgA, orgB],
				resolveContext: resolveSecretCtx,
			},
		);
		assert.equal(foreignRes.ok, false);
		if (!foreignRes.ok) {
			assert.equal(foreignRes.statusCode, 401);
		}
		assert.deepEqual(probedOrgs, [orgA, orgB]);

		probedOrgs.length = 0;
		const matchedB = await verifyBridgeWebhookSignature(
			makeSpyRunner,
			{
				provider: "wazzup24",
				rawBodyBuffer: Buffer.from('{"test":true}'),
				parsedBody: { test: true },
				headers: { authorization: `Bearer ${secretB}` },
			},
			{
				resolveCandidateOrgIds: async () => [orgA, orgB, orgA, "bad-uuid"],
				resolveContext: resolveSecretCtx,
			},
		);
		assert.equal(matchedB.ok, true);
		if (matchedB.ok) {
			assert.equal(matchedB.organizationId, orgB);
		}
		assert.deepEqual(probedOrgs, [orgA, orgB]);

		// 9e. Route verifies invalid UUID returns 400 and candidate lookup runs exactly once
		let candidateCalls = 0;
		const routeApp = Fastify({ logger: false });
		await registerMessengerBridgeRoutes(routeApp, {
			resolveCandidateOrgIds: async () => {
				candidateCalls += 1;
				return [orgB];
			},
			resolveContext: resolveSecretCtx,
		});
		const routeBadUuid = await routeApp.inject({
			method: "POST",
			url: "/api/communications/bridges/webhooks/wazzup24?organizationId=not-a-uuid",
			headers: {
				authorization: `Bearer ${secretB}`,
				"content-type": "application/json",
			},
			payload: { test: true },
		});
		assert.equal(routeBadUuid.statusCode, 400);
		assert.equal(routeBadUuid.json().error, "InvalidOrganizationId");
		assert.equal(candidateCalls, 0);

		const routeOk = await routeApp.inject({
			method: "POST",
			url: "/api/communications/bridges/webhooks/wazzup24",
			headers: {
				authorization: `Bearer ${secretB}`,
				"content-type": "application/json",
			},
			payload: { test: true },
		});
		assert.equal(routeOk.statusCode, 200);
		assert.equal(candidateCalls, 1);
		await routeApp.close();

		// 9f. Real PG18 withCrossTenantInfra pre-filter only probes orgs with stored secret row
		const createdOrgs = [orgNoSecret, orgA, orgB];
		try {
			await withCrossTenantInfra(async (tx) => {
				for (const id of createdOrgs) {
					await tx.insert(organizations).values({
						id,
						name: `Test Bridge PreFilter ${id.slice(0, 8)}`,
					});
				}
			});
			await withTenantWriteCtx(orgB, async (tx) => {
				await tx.insert(clinicEncryptedSecrets).values({
					organizationId: orgB,
					scopeType: "org",
					scopeId: orgB,
					secretKey: "integrations.wazzup24.webhook_secret",
					providerGroup: "messengers",
					encryptedPayload: "stub-nonempty-ciphertext",
					encryptionKid: "test-kid",
					maskedHint: "***888",
				});
			});
			// Empty payload row on orgA MUST be ignored by pre-filter
			await withTenantWriteCtx(orgA, async (tx) => {
				await tx.insert(clinicEncryptedSecrets).values({
					organizationId: orgA,
					scopeType: "org",
					scopeId: orgA,
					secretKey: "integrations.wazzup24.webhook_secret",
					providerGroup: "messengers",
					encryptedPayload: "   ",
					encryptionKid: "test-kid",
					maskedHint: "***",
				});
			});

			probedOrgs.length = 0;
			const pgFiltered = await verifyBridgeWebhookSignature(
				makeSpyRunner,
				{
					provider: "wazzup24",
					rawBodyBuffer: Buffer.from('{"test":true}'),
					parsedBody: { test: true },
					headers: { authorization: `Bearer ${secretB}` },
				},
				{ resolveContext: resolveSecretCtx },
			);
			assert.equal(pgFiltered.ok, true);
			if (pgFiltered.ok) {
				assert.equal(pgFiltered.organizationId, orgB);
			}
			assert.equal(probedOrgs.includes(orgNoSecret), false, "Org without secret must never be probed");
			assert.equal(probedOrgs.includes(orgA), false, "Org with blank secret payload must never be probed");
			assert.equal(probedOrgs.includes(orgB), true, "Org with stored secret must be probed");
		} finally {
			for (const id of createdOrgs) {
				await withTenantWriteCtx(id, async (tx) => {
					await tx
						.delete(clinicEncryptedSecrets)
						.where(eq(clinicEncryptedSecrets.organizationId, id));
					await tx.delete(organizations).where(eq(organizations.id, id));
				});
			}
		}
	});

	it("10. normalizes integrations.sms.provider ('sms_ru' & 'smsru' -> smsru, 'smsc' -> smsc) and rejects 'none' / unknown without silent fallback", async () => {
		const smsOrgId = "33333333-3333-7333-8333-333333333333";
		const prevApiId = process.env.DENTE_SMS_API_ID;
		const prevLogin = process.env.DENTE_SMS_LOGIN;
		const prevPassword = process.env.DENTE_SMS_PASSWORD;
		try {
			await withCrossTenantInfra(async (tx) => {
				await tx
					.insert(organizations)
					.values({ id: smsOrgId, name: "SMS Provider Normalization Org" })
					.onConflictDoNothing();
			});
			const { clinicSettingsV2 } = await import("../../../db/schema/settingsV2.js");
			const setProvider = async (providerValue: string) => {
				await withTenantWriteCtx(smsOrgId, async (tx) => {
					await tx
						.insert(clinicSettingsV2)
						.values({
							organizationId: smsOrgId,
							scopeType: "org",
							scopeId: smsOrgId,
							settingKey: "integrations.sms.provider",
							valueJson: providerValue,
							valueVersion: 1,
						})
						.onConflictDoUpdate({
							target: [
								clinicSettingsV2.organizationId,
								clinicSettingsV2.scopeType,
								clinicSettingsV2.scopeId,
								clinicSettingsV2.settingKey,
							],
							set: { valueJson: providerValue, updatedAt: new Date() },
						});
				});
			};

			process.env.DENTE_SMS_API_ID = "synth-smsru-api-id";
			process.env.DENTE_SMS_LOGIN = "synth-smsc-login";
			process.env.DENTE_SMS_PASSWORD = "synth-smsc-password";

			await setProvider("sms_ru");
			const ctxCanonical = await withTenantWriteCtx(smsOrgId, (tx) =>
				loadClinicMessengerBridgeContextInTx(tx, smsOrgId, "smsc_ru"),
			);
			assert.equal(ctxCanonical.providerConfig.providerCode, "smsc_ru");
			if (ctxCanonical.providerConfig.providerCode === "smsc_ru") {
				assert.equal(ctxCanonical.providerConfig.subProvider, "smsru");
			}

			await setProvider("smsru");
			const ctxLegacy = await withTenantWriteCtx(smsOrgId, (tx) =>
				loadClinicMessengerBridgeContextInTx(tx, smsOrgId, "smsc_ru"),
			);
			assert.equal(ctxLegacy.providerConfig.providerCode, "smsc_ru");
			if (ctxLegacy.providerConfig.providerCode === "smsc_ru") {
				assert.equal(ctxLegacy.providerConfig.subProvider, "smsru");
			}

			await setProvider("smsc");
			const ctxSmsc = await withTenantWriteCtx(smsOrgId, (tx) =>
				loadClinicMessengerBridgeContextInTx(tx, smsOrgId, "smsc_ru"),
			);
			assert.equal(ctxSmsc.providerConfig.providerCode, "smsc_ru");
			if (ctxSmsc.providerConfig.providerCode === "smsc_ru") {
				assert.equal(ctxSmsc.providerConfig.subProvider, "smsc");
			}

			await setProvider("none");
			await assert.rejects(
				() =>
					withTenantWriteCtx(smsOrgId, (tx) =>
						loadClinicMessengerBridgeContextInTx(tx, smsOrgId, "smsc_ru"),
					),
				/SMS_PROVIDER_DISABLED|выключен/,
			);

			await setProvider("invented_sms_vendor");
			await assert.rejects(
				() =>
					withTenantWriteCtx(smsOrgId, (tx) =>
						loadClinicMessengerBridgeContextInTx(tx, smsOrgId, "smsc_ru"),
					),
				/SMS_PROVIDER_UNSUPPORTED|неподдерживаемый/,
			);
		} finally {
			if (prevApiId === undefined) delete process.env.DENTE_SMS_API_ID;
			else process.env.DENTE_SMS_API_ID = prevApiId;
			if (prevLogin === undefined) delete process.env.DENTE_SMS_LOGIN;
			else process.env.DENTE_SMS_LOGIN = prevLogin;
			if (prevPassword === undefined) delete process.env.DENTE_SMS_PASSWORD;
			else process.env.DENTE_SMS_PASSWORD = prevPassword;
			await withTenantWriteCtx(smsOrgId, async (tx) => {
				const { clinicSettingsV2 } = await import("../../../db/schema/settingsV2.js");
				await tx
					.delete(clinicSettingsV2)
					.where(eq(clinicSettingsV2.organizationId, smsOrgId));
				await tx.delete(organizations).where(eq(organizations.id, smsOrgId));
			});
		}
	});
});
