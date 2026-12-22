import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as path from "node:path";
import { after, before, describe, test } from "node:test";
import { and, eq, ilike, or } from "drizzle-orm";
import Fastify from "fastify";
import { withTenantReadCtx, withTenantWriteCtx } from "../../db/rls.js";
import { clinics, communicationEvents, crmLeads, organizations, patients, uisCallSpeechTranscripts, users } from "../../db/schema.js";
import { DEMO_SHOWCASE_ORG_ID } from "@dental/shared";
import { authTokenSecret } from "../../security/authSecret.js";
import { deletePublicRouteIndex, upsertPublicRouteIndex } from "../../security/publicRouteIndex.js";
import { signToken } from "../../utils/cryptoHelper.js";
import { fixtureUuid, purgeFixtureOrganizations, withFixtureTenant } from "../support/fixtureOrganizations.js";
import { telephonyCallLifecycleRoutes } from "../../routes/telephony/telephonyCallLifecycleHandler.js";
import { getAudioCachePath } from "../../routes/telephony/telephonyRecordingStreamHandler.js";
import { telephonyRoutes, validateSsrfSafeRecordingUrl } from "../../routes/telephony/index.js";
import { wsBroker } from "../../services/websocketBroker.js";

const mockPublicDnsValidateRecordingUrl = (rawUrl: string) =>
	validateSsrfSafeRecordingUrl(rawUrl, {
		dnsLookup: async () => [{ address: "93.184.216.34" }],
	});

interface BroadcastedMsg {
	orgId: string;
	message: {
		type?: string;
		payload?: {
			callId?: string;
			phone?: string;
			durationSeconds?: number;
		};
	};
}

const WEBHOOK_NAMESPACE = "telephonyCallLifecycle";
const WEBHOOK_ORG_ID = fixtureUuid(WEBHOOK_NAMESPACE, 1);
const WEBHOOK_STAFF_ID = fixtureUuid(WEBHOOK_NAMESPACE, 2);
const WEBHOOK_CLINIC_ID = fixtureUuid(WEBHOOK_NAMESPACE, 3);
const WEBHOOK_DID_PHONE = "+74959997101";
const WEBHOOK_DID_KEY = "4959997101";

describe("Telephony Call Lifecycle: Answer & End Fastify Routes", () => {
	let webhookStaffToken = "";

	before(async () => {
		await deletePublicRouteIndex("clinic_phone", WEBHOOK_DID_KEY, WEBHOOK_ORG_ID);
		await purgeFixtureOrganizations([WEBHOOK_ORG_ID]);

		await withFixtureTenant(WEBHOOK_ORG_ID, async (tx) => {
			await tx.insert(organizations).values({
				id: WEBHOOK_ORG_ID,
				name: "Клиника Тест Жизненного Цикла Телефонии",
			});
			await tx.insert(users).values({
				id: WEBHOOK_STAFF_ID,
				organizationId: WEBHOOK_ORG_ID,
				fullName: "Администратор Телефонии",
				role: "admin",
			});
			await tx.insert(clinics).values({
				id: WEBHOOK_CLINIC_ID,
				organizationId: WEBHOOK_ORG_ID,
				name: "Филиал Телефония",
				phone: WEBHOOK_DID_PHONE,
			});
		});

		await upsertPublicRouteIndex({
			kind: "clinic_phone",
			rawToken: WEBHOOK_DID_KEY,
			organizationId: WEBHOOK_ORG_ID,
			resourceId: WEBHOOK_CLINIC_ID,
		});

		webhookStaffToken = signToken(
			{
				organizationId: WEBHOOK_ORG_ID,
				userId: WEBHOOK_STAFF_ID,
				role: "admin",
			},
			authTokenSecret(),
		);
	});

	after(async () => {
		await deletePublicRouteIndex("clinic_phone", WEBHOOK_DID_KEY, WEBHOOK_ORG_ID);
		await purgeFixtureOrganizations([WEBHOOK_ORG_ID]);
	});

	test("POST /calls/answer broadcasts TELEPHONY_CALL_ANSWERED event and returns answered status", async () => {
		const broadcasts: BroadcastedMsg[] = [];
		const origBroadcast = wsBroker.broadcastToOrganization;
		wsBroker.broadcastToOrganization = (orgId: string, message: object) => {
			broadcasts.push({ orgId, message: message as BroadcastedMsg["message"] });
			return origBroadcast.call(wsBroker, orgId, message);
		};

		try {
			const app = Fastify();
			await app.register(telephonyCallLifecycleRoutes);
			await app.ready();

			const res = await app.inject({
				method: "POST",
				url: "/calls/answer",
				headers: {
					"x-dente-clinic-token": "demo-showcase-clinic-token",
					"x-dente-staff-token": "demo-showcase-staff-token",
				},
				payload: {
					callId: "test-call-1",
					phone: "+7 999 123-45-67",
					lineId: 1,
				},
			});

			if (res.statusCode !== 200) {
				console.error("AnswerCall Error Body:", res.body);
			}
			assert.equal(res.statusCode, 200);
			const json = res.json();
			assert.equal(json.success, true);
			assert.equal(json.callId, "test-call-1");
			assert.equal(json.status, "answered");
			assert.ok(json.answeredAt);

			const answeredEvt = broadcasts.find((b) => b.message.type === "TELEPHONY_CALL_ANSWERED");
			assert.ok(answeredEvt, "Must broadcast TELEPHONY_CALL_ANSWERED via wsBroker");
			assert.equal(answeredEvt.message.payload?.callId, "test-call-1");

			await app.close();
		} finally {
			wsBroker.broadcastToOrganization = origBroadcast;
		}
	});

	test("POST /calls/end broadcasts TELEPHONY_CALL_ENDED and registers call finish", async () => {
		const broadcasts: BroadcastedMsg[] = [];
		const origBroadcast = wsBroker.broadcastToOrganization;
		wsBroker.broadcastToOrganization = (orgId: string, message: object) => {
			broadcasts.push({ orgId, message: message as BroadcastedMsg["message"] });
			return origBroadcast.call(wsBroker, orgId, message);
		};

		try {
			const app = Fastify();
			await app.register(telephonyCallLifecycleRoutes);
			await app.ready();

			const res = await app.inject({
				method: "POST",
				url: "/calls/end",
				headers: {
					"x-dente-clinic-token": "demo-showcase-clinic-token",
					"x-dente-staff-token": "demo-showcase-staff-token",
				},
				payload: {
					callId: "test-call-2",
					phone: "+7 999 987-65-43",
					durationSeconds: 42,
					notes: "Консультация по имплантации",
				},
			});

			if (res.statusCode !== 200) {
				console.error("EndCall Error Body:", res.body);
			}
			assert.equal(res.statusCode, 200);
			const json = res.json();
			assert.equal(json.success, true);
			assert.equal(json.callId, "test-call-2");
			assert.equal(json.status, "ended");
			assert.equal(json.durationSeconds, 42);

			const endedEvt = broadcasts.find((b) => b.message.type === "TELEPHONY_CALL_ENDED");
			assert.ok(endedEvt, "Must broadcast TELEPHONY_CALL_ENDED via wsBroker");
			assert.equal(endedEvt.message.payload?.callId, "test-call-2");
			assert.equal(endedEvt.message.payload?.durationSeconds, 42);

			await app.close();
		} finally {
			wsBroker.broadcastToOrganization = origBroadcast;
		}
	});

	test("POST /:organizationId/webhook with event: ended broadcasts TELEPHONY_CALL_ENDED via wsBroker", async () => {
		const broadcasts: BroadcastedMsg[] = [];
		const origBroadcast = wsBroker.broadcastToOrganization;
		wsBroker.broadcastToOrganization = (orgId: string, message: object) => {
			broadcasts.push({ orgId, message: message as BroadcastedMsg["message"] });
			return origBroadcast.call(wsBroker, orgId, message);
		};

		const prevSecret = process.env.TELEPHONY_WEBHOOK_SECRET;
		process.env.TELEPHONY_WEBHOOK_SECRET = "test-telephony-secret";

		try {
			const testOrgId = WEBHOOK_ORG_ID;

			const app = Fastify();
			await app.register(telephonyRoutes);
			await app.ready();

			const callId = `webhook-ended-${Date.now()}`;
			const res = await app.inject({
				method: "POST",
				url: `/${testOrgId}/webhook`,
				headers: {
					"x-dente-webhook-secret": "test-telephony-secret",
				},
				payload: {
					event: "ended",
					call_id: callId,
					from: "+79997776655",
					to: WEBHOOK_DID_PHONE,
					duration: 25,
				},
			});

			if (res.statusCode !== 200) {
				console.error("WebhookEnded Error Body:", res.body);
			}
			assert.equal(res.statusCode, 200);
			const json = res.json();
			assert.equal(json.success, true);
			assert.equal(json.event, "ended");

			const endedEvt = broadcasts.find(
				(b) => b.message.type === "TELEPHONY_CALL_ENDED" && b.message.payload?.callId === callId
			);
			assert.ok(endedEvt, "Webhook ended event must broadcast TELEPHONY_CALL_ENDED via wsBroker");
			assert.equal(endedEvt.message.payload?.durationSeconds, 25);

			await app.close();
		} finally {
			wsBroker.broadcastToOrganization = origBroadcast;
			if (prevSecret !== undefined) {
				process.env.TELEPHONY_WEBHOOK_SECRET = prevSecret;
			} else {
				delete process.env.TELEPHONY_WEBHOOK_SECRET;
			}
		}
	});

	test("PATCH /calls/:id persists clinical note in existing communicationEvents and rejects unknown non-UUID id with 404", async () => {
		const app = Fastify();
		await app.register(telephonyRoutes);
		await app.ready();

		const providerCallId = `call-catalog-${Date.now()}`;
		const unknownRes = await app.inject({
			method: "PATCH",
			url: `/calls/${providerCallId}`,
			headers: {
				"x-dente-clinic-token": "demo-showcase-clinic-token",
				"x-dente-staff-token": "demo-showcase-staff-token",
			},
			payload: {
				note: "Не должно создаваться без звонка",
			},
		});
		assert.equal(unknownRes.statusCode, 404, "PATCH for nonexistent callId must return 404");

		const createdEvent = await app.inject({
			method: "POST",
			url: "/calls/end",
			headers: {
				"x-dente-clinic-token": "demo-showcase-clinic-token",
				"x-dente-staff-token": "demo-showcase-staff-token",
			},
			payload: {
				callId: providerCallId,
				phone: "+7 999 111-22-33",
				durationSeconds: 30,
			},
		});
		assert.equal(createdEvent.statusCode, 200);

		const res = await app.inject({
			method: "PATCH",
			url: `/calls/${providerCallId}`,
			headers: {
				"x-dente-clinic-token": "demo-showcase-clinic-token",
				"x-dente-staff-token": "demo-showcase-staff-token",
			},
			payload: {
				note: "Пациент записан на консультацию к ортодонту в субботу",
			},
		});

		assert.equal(res.statusCode, 200);
		const json = res.json();
		assert.equal(json.success, true);
		assert.equal(json.callId, providerCallId);
		assert.equal(json.note, "Пациент записан на консультацию к ортодонту в субботу");
		assert.equal(
			json.call.message,
			"Пациент записан на консультацию к ортодонту в субботу",
			"communicationEvents.message must store pure human note without service tokens",
		);
		assert.equal(
			json.call.providerCallId,
			providerCallId,
			"communicationEvents.providerCallId must store indexed external call ID",
		);

		// Update note a second time: ensure providerCallId is preserved and note updated cleanly
		const res2 = await app.inject({
			method: "PATCH",
			url: `/calls/${json.call.id}`,
			headers: {
				"x-dente-clinic-token": "demo-showcase-clinic-token",
				"x-dente-staff-token": "demo-showcase-staff-token",
			},
			payload: {
				note: "Пациент подтвердил приём и перенёс на 15:00",
			},
		});

		assert.equal(res2.statusCode, 200);
		const json2 = res2.json();
		assert.equal(json2.success, true);
		assert.equal(
			json2.call.message,
			"Пациент подтвердил приём и перенёс на 15:00",
			"Second note update must cleanly update note text",
		);
		assert.equal(
			json2.call.providerCallId,
			providerCallId,
			"Second note update must preserve providerCallId",
		);

		await app.close();
	});

	test("POST /outbound-call rejects unauthenticated requests and legacy /:organizationId/outbound-call alias returns 404", async () => {
		const app = Fastify();
		await app.register(telephonyRoutes);
		await app.ready();

		const fakeAlienOrgId = "a0000000-0000-4000-8000-000000000099";

		// Legacy /:organizationId/outbound-call alias was removed (H-57B 2FP dedup)
		const legacyRes = await app.inject({
			method: "POST",
			url: `/${fakeAlienOrgId}/outbound-call`,
			headers: {
				"x-dente-staff-token": webhookStaffToken,
			},
			payload: {
				phone: "+79991234567",
			},
		});
		assert.equal(legacyRes.statusCode, 404, "Legacy /:organizationId/outbound-call alias must return 404");

		// Canonical route without authentication: rejected by accessGuard
		const unauthRes = await app.inject({
			method: "POST",
			url: "/outbound-call",
			payload: {
				phone: "+79991234567",
			},
		});
		assert.ok(
			unauthRes.statusCode === 401 || unauthRes.statusCode === 403,
			"Unauthenticated outbound call must be rejected",
		);

		// Authenticated canonical route rejects mismatched organizationId header/body without cross-tenant leak
		const authedRes = await app.inject({
			method: "POST",
			url: "/outbound-call",
			headers: {
				"x-dente-staff-token": webhookStaffToken,
			},
			payload: {
				phone: "+79991234567",
			},
		});
		assert.equal(authedRes.statusCode, 422);
		assert.equal(authedRes.json().error, "TelephonyNotConfigured");

		await app.close();
	});

	test("Split-Brain: UI handleEndCall first, then Webhook handleEndedEvent updates recordingUrl and duration without duplicating", async () => {
		const prevSecret = process.env.TELEPHONY_WEBHOOK_SECRET;
		process.env.TELEPHONY_WEBHOOK_SECRET = "test-telephony-secret";

		const testOrgId = WEBHOOK_ORG_ID;

		const app = Fastify();
		await app.register(telephonyRoutes, {
			validateRecordingUrl: mockPublicDnsValidateRecordingUrl,
		});
		await app.ready();

		try {
			const callId = `splitbrain-ui-first-${Date.now()}`;
			const callerPhone = "+79051234567";

			// 1. UI ends call first
			const uiRes = await app.inject({
				method: "POST",
				url: "/calls/end",
				headers: {
					"x-dente-staff-token": webhookStaffToken,
				},
				payload: {
					callId,
					phone: callerPhone,
					durationSeconds: 15,
					notes: "Первичный звонок из UI",
				},
			});
			assert.equal(uiRes.statusCode, 200);

			// 2. Webhook arrives second with recording URL and updated duration
			const recordingUrl = `https://cloud-pbx.example.com/recordings/rec-${callId}.mp3`;
			const webhookRes = await app.inject({
				method: "POST",
				url: `/${testOrgId}/webhook`,
				headers: {
					"x-dente-webhook-secret": "test-telephony-secret",
				},
				payload: {
					event: "ended",
					call_id: callId,
					from: callerPhone,
					to: WEBHOOK_DID_PHONE,
					duration: 48,
					recording_url: recordingUrl,
				},
			});
			assert.equal(webhookRes.statusCode, 200);

			// 3. Verify exactly 1 communicationEvent exists, and recordingUrl/duration were updated
			const events = await withTenantReadCtx(testOrgId, (tx) =>
				tx
					.select()
					.from(communicationEvents)
					.where(
						and(
							eq(communicationEvents.organizationId, testOrgId),
							or(
								eq(communicationEvents.providerCallId, callId),
								ilike(communicationEvents.message, `%${callId}%`),
							),
						),
					),
			);

			assert.equal(events.length, 1, "Must NOT duplicate communicationEvent row");
			assert.ok(events[0]?.recordingUrl, "recordingUrl must be populated by the webhook");
			assert.equal(events[0]?.durationSeconds, 48, "durationSeconds must be updated to accurate PBX duration");
		} finally {
			await app.close();
			if (prevSecret !== undefined) {
				process.env.TELEPHONY_WEBHOOK_SECRET = prevSecret;
			} else {
				delete process.env.TELEPHONY_WEBHOOK_SECRET;
			}
		}
	});

	test("Split-Brain: Webhook handleEndedEvent first, then UI handleEndCall updates notes without duplicating", async () => {
		const prevSecret = process.env.TELEPHONY_WEBHOOK_SECRET;
		process.env.TELEPHONY_WEBHOOK_SECRET = "test-telephony-secret";

		const testOrgId = WEBHOOK_ORG_ID;

		const app = Fastify();
		await app.register(telephonyRoutes, {
			validateRecordingUrl: mockPublicDnsValidateRecordingUrl,
		});
		await app.ready();

		try {
			const callId = `splitbrain-webhook-first-${Date.now()}`;
			const callerPhone = "+79057654321";
			const recordingUrl = `https://cloud-pbx.example.com/recordings/rec-${callId}.mp3`;

			// 1. Webhook arrives first
			const webhookRes = await app.inject({
				method: "POST",
				url: `/${testOrgId}/webhook`,
				headers: {
					"x-dente-webhook-secret": "test-telephony-secret",
				},
				payload: {
					event: "ended",
					call_id: callId,
					from: callerPhone,
					to: WEBHOOK_DID_PHONE,
					duration: 60,
					recording_url: recordingUrl,
				},
			});
			assert.equal(webhookRes.statusCode, 200);

			// 2. UI ends call second with operator note
			const uiRes = await app.inject({
				method: "POST",
				url: "/calls/end",
				headers: {
					"x-dente-staff-token": webhookStaffToken,
				},
				payload: {
					callId,
					phone: callerPhone,
					durationSeconds: 60,
					notes: "Заметка оператора: пациент записался на чистку",
				},
			});
			assert.equal(uiRes.statusCode, 200);

			// 3. Verify exactly 1 communicationEvent exists, note was merged, and recordingUrl preserved
			const events = await withTenantReadCtx(testOrgId, (tx) =>
				tx
					.select()
					.from(communicationEvents)
					.where(
						and(
							eq(communicationEvents.organizationId, testOrgId),
							or(
								eq(communicationEvents.providerCallId, callId),
								ilike(communicationEvents.message, `%${callId}%`),
							),
						),
					),
			);

			assert.equal(events.length, 1, "Must NOT create second communicationEvent on UI endCall");
			assert.ok(events[0]?.message.includes("пациент записался на чистку"), "Operator note must be preserved");
			assert.ok(events[0]?.recordingUrl, "recordingUrl must be preserved");
		} finally {
			await app.close();
			if (prevSecret !== undefined) {
				process.env.TELEPHONY_WEBHOOK_SECRET = prevSecret;
			} else {
				delete process.env.TELEPHONY_WEBHOOK_SECRET;
			}
		}
	});

	test("DEFECT-4: Inbound SMS from unknown number routes to crmLeads and does NOT create fake patients", async () => {
		const prevSecret = process.env.TELEPHONY_WEBHOOK_SECRET;
		process.env.TELEPHONY_WEBHOOK_SECRET = "test-telephony-secret";

		const testOrgId = WEBHOOK_ORG_ID;

		const app = Fastify();
		await app.register(telephonyRoutes);
		await app.ready();

		try {
			const randomSuffix = Math.floor(1000000 + Math.random() * 9000000);
			const unknownPhone = `+7900${randomSuffix}`;
			const smsText = `Тестовое сообщение лида ${randomSuffix}`;

			const smsRes = await app.inject({
				method: "POST",
				url: `/${testOrgId}/sms/webhook`,
				headers: {
					"x-dente-webhook-secret": "test-telephony-secret",
				},
				payload: {
					from: unknownPhone,
					to: WEBHOOK_DID_PHONE,
					message: smsText,
					sms_id: `sms-${randomSuffix}`,
				},
			});
			assert.equal(smsRes.statusCode, 200);

			// 1. Verify NO patient was created
			const { fakePatient, lead, event } = await withTenantReadCtx(testOrgId, async (tx) => {
				const fp = await tx
					.select()
					.from(patients)
					.where(
						and(
							eq(patients.organizationId, testOrgId),
							eq(patients.phone, unknownPhone),
						),
					);
				const ld = await tx
					.select()
					.from(crmLeads)
					.where(
						and(
							eq(crmLeads.organizationId, testOrgId),
							eq(crmLeads.phone, unknownPhone),
						),
					);
				const ev = await tx
					.select()
					.from(communicationEvents)
					.where(
						and(
							eq(communicationEvents.organizationId, testOrgId),
							eq(communicationEvents.callerPhone, unknownPhone),
						),
					);
				return { fakePatient: fp, lead: ld, event: ev };
			});
			assert.equal(fakePatient.length, 0, "Unknown SMS sender must NOT be inserted into patients");
			assert.equal(lead.length, 1, "Must create lead in crmLeads");
			assert.equal(lead[0]?.source, "sms");
			assert.equal(lead[0]?.status, "new");
			assert.equal(event.length, 1);
			assert.equal(event[0]?.patientId, null, "patientId must be null for prospective leads");
			assert.equal(event[0]?.channel, "sms");
		} finally {
			await app.close();
			if (prevSecret !== undefined) {
				process.env.TELEPHONY_WEBHOOK_SECRET = prevSecret;
			} else {
				delete process.env.TELEPHONY_WEBHOOK_SECRET;
			}
		}
	});

	test("ATOMIC UPSERT: Repeated webhook ended events with same call_id do not duplicate communicationEvents", async () => {
		const prevSecret = process.env.TELEPHONY_WEBHOOK_SECRET;
		process.env.TELEPHONY_WEBHOOK_SECRET = "test-telephony-secret";
		const testOrgId = WEBHOOK_ORG_ID;

		const app = Fastify();
		await app.register(telephonyRoutes, {
			validateRecordingUrl: mockPublicDnsValidateRecordingUrl,
		});
		await app.ready();

		try {
			const callId = `atomic-upsert-${Date.now()}`;
			const callerPhone = "+79161239988";

			// First webhook ended event
			const res1 = await app.inject({
				method: "POST",
				url: `/${testOrgId}/webhook`,
				headers: { "x-dente-webhook-secret": "test-telephony-secret" },
				payload: {
					event: "ended",
					call_id: callId,
					from: callerPhone,
					to: WEBHOOK_DID_PHONE,
					duration: 35,
					recording_url: `https://cloud-pbx.example.com/rec1-${callId}.mp3`,
				},
			});
			assert.equal(res1.statusCode, 200);

			// Second webhook ended event for the same call_id (e.g. PBX retry with transcription)
			const res2 = await app.inject({
				method: "POST",
				url: `/${testOrgId}/webhook`,
				headers: { "x-dente-webhook-secret": "test-telephony-secret" },
				payload: {
					event: "ended",
					call_id: callId,
					from: callerPhone,
					to: WEBHOOK_DID_PHONE,
					duration: 38,
					recording_url: `https://cloud-pbx.example.com/rec2-${callId}.mp3`,
				},
			});
			assert.equal(res2.statusCode, 200);

			const rows = await withTenantReadCtx(testOrgId, (tx) =>
				tx
					.select()
					.from(communicationEvents)
					.where(
						and(
							eq(communicationEvents.organizationId, testOrgId),
							eq(communicationEvents.providerCallId, callId),
						),
					),
			);

			assert.equal(rows.length, 1, "Must contain exactly 1 event via atomic onConflictDoUpdate");
			assert.equal(rows[0]?.durationSeconds, 38, "Must update durationSeconds to 38");
			assert.equal(rows[0]?.recordingUrl, `https://cloud-pbx.example.com/rec2-${callId}.mp3`);
		} finally {
			await app.close();
			if (prevSecret !== undefined) process.env.TELEPHONY_WEBHOOK_SECRET = prevSecret;
			else delete process.env.TELEPHONY_WEBHOOK_SECRET;
		}
	});

	test("NOTE CORRUPTION PREVENTION: Updating note for unknown callId returns 404 without inserting or overwriting past calls", async () => {
		const testOrgId = DEMO_SHOWCASE_ORG_ID;
		const app = Fastify();
		await app.register(telephonyRoutes);
		await app.ready();

		try {
			const sharedPhone = "+79037778899";

			// 1. Existing historical call with note A
			const [oldCall] = await withTenantWriteCtx(testOrgId, (tx) =>
				tx
					.insert(communicationEvents)
					.values({
						organizationId: testOrgId,
						providerCallId: `historic-call-${Date.now()}`,
						providerName: "telephony",
						callerPhone: sharedPhone,
						channel: "phone",
						direction: "inbound",
						status: "completed",
						message: "Исторический разговор: Заметка прошлого месяца [call_id: old-call-1]",
						durationSeconds: 120,
					})
					.returning(),
			);

			assert.ok(oldCall);

			// 2. Client sends note update with a NEW unknown callId -> must return 404 and NOT insert fake row
			const newCallId = `new-call-session-${Date.now()}`;
			const res = await app.inject({
				method: "PATCH",
				url: `/calls/${newCallId}`,
				headers: {
					"x-dente-clinic-token": "demo-showcase-clinic-token",
					"x-dente-staff-token": "demo-showcase-staff-token",
				},
				payload: {
					callerPhone: sharedPhone,
					note: "Свежая заметка: Пациент хочет записаться завтра",
				},
			});

			assert.equal(res.statusCode, 404);
			const json = res.json();
			assert.equal(json.error, "CallNotFound");

			// 3. Verify OLD call was NOT overwritten!
			const { recheckedOldCall, createdNewCalls } = await withTenantReadCtx(testOrgId, async (tx) => {
				const [oldRow] = await tx
					.select()
					.from(communicationEvents)
					.where(eq(communicationEvents.id, oldCall.id));
				const newRows = await tx
					.select()
					.from(communicationEvents)
					.where(
						and(
							eq(communicationEvents.organizationId, testOrgId),
							eq(communicationEvents.providerCallId, newCallId),
						),
					);
				return { recheckedOldCall: oldRow, createdNewCalls: newRows };
			});

			assert.ok(
				recheckedOldCall?.message.includes("Исторический разговор: Заметка прошлого месяца"),
				"Old call message must NOT be corrupted by new note!",
			);
			assert.equal(createdNewCalls.length, 0, "Unknown callId PATCH must NOT insert a new call record");
		} finally {
			await app.close();
		}
	});

	test("POST /sip/transfer fails honestly with 422 when no PBX transfer gateway is configured", async () => {
		const prevVars = {
			ASTERISK_AMI_SECRET: process.env.ASTERISK_AMI_SECRET,
			ASTERISK_AMI_HOST: process.env.ASTERISK_AMI_HOST,
			ASTERISK_HOST: process.env.ASTERISK_HOST,
			MANGO_API_KEY: process.env.MANGO_API_KEY,
			MANGO_VPBX_API_KEY: process.env.MANGO_VPBX_API_KEY,
			UIS_API_KEY: process.env.UIS_API_KEY,
			COMAGIC_API_KEY: process.env.COMAGIC_API_KEY,
		};
		delete process.env.ASTERISK_AMI_SECRET;
		delete process.env.ASTERISK_AMI_HOST;
		delete process.env.ASTERISK_HOST;
		delete process.env.MANGO_API_KEY;
		delete process.env.MANGO_VPBX_API_KEY;
		delete process.env.UIS_API_KEY;
		delete process.env.COMAGIC_API_KEY;

		const app = Fastify();
		await app.register(telephonyRoutes);
		await app.ready();

		try {
			const res = await app.inject({
				method: "POST",
				url: "/sip/transfer",
				headers: {
					"x-dente-clinic-token": "demo-showcase-clinic-token",
					"x-dente-staff-token": "demo-showcase-staff-token",
				},
				payload: {
					callId: "call-123",
					targetExtensionOrPhone: "102",
					transferType: "blind",
				},
			});
			assert.equal(res.statusCode, 422);
			const json = res.json();
			assert.equal(json.success, false);
			assert.equal(json.error, "TelephonyTransferNotConfigured");
		} finally {
			await app.close();
			for (const [k, v] of Object.entries(prevVars)) {
				if (v === undefined) delete process.env[k];
				else process.env[k] = v;
			}
		}
	});

	test("AUDIO STREAM & RANGE: Serves cached recording with 206 Partial Content, Range headers, and 304 ETag", async () => {
		const testOrgId = DEMO_SHOWCASE_ORG_ID;
		const app = Fastify();
		await app.register(telephonyRoutes);
		await app.ready();

		const [event] = await withTenantWriteCtx(testOrgId, (tx) =>
			tx
				.insert(communicationEvents)
				.values({
					organizationId: testOrgId,
					providerCallId: `call-stream-test-${Date.now()}`,
					providerName: "telephony",
					callerPhone: "+79031234567",
					channel: "phone",
					direction: "inbound",
					status: "completed",
					message: "Тестовый звонок для потоковой передачи",
					recordingUrl: "https://cloud-pbx.example.com/recordings/test.mp3",
					audioFormat: "audio/mpeg",
					durationSeconds: 15,
				})
				.returning(),
		);

		assert.ok(event);

		// Seed local disk cache file with 100 bytes of dummy audio data
		const cachePath = getAudioCachePath(testOrgId, event.id);
		const orgCacheDir = path.dirname(cachePath);
		await fs.promises.mkdir(orgCacheDir, { recursive: true });
		const dummyAudio = Buffer.alloc(100, 0xaa);
		await fs.promises.writeFile(cachePath, dummyAudio);

		try {
			// 1. Full 200 OK stream from cache
			const resFull = await app.inject({
				method: "GET",
				url: `/recordings/${event.id}/stream`,
				headers: {
					"x-dente-clinic-token": "demo-showcase-clinic-token",
					"x-dente-staff-token": "demo-showcase-staff-token",
				},
			});

			assert.equal(resFull.statusCode, 200);
			assert.equal(resFull.headers["content-type"], "audio/mpeg");
			assert.equal(resFull.headers["content-length"], "100");
			assert.equal(resFull.headers["accept-ranges"], "bytes");
			assert.equal(resFull.headers["x-audio-cache"], "HIT");
			assert.ok(resFull.headers.etag);

			// 2. HTTP Range request (bytes=0-9) -> 206 Partial Content
			const resRange = await app.inject({
				method: "GET",
				url: `/recordings/${event.id}/stream`,
				headers: {
					"x-dente-clinic-token": "demo-showcase-clinic-token",
					"x-dente-staff-token": "demo-showcase-staff-token",
					range: "bytes=0-9",
				},
			});

			assert.equal(resRange.statusCode, 206);
			assert.equal(resRange.headers["content-range"], "bytes 0-9/100");
			assert.equal(resRange.headers["content-length"], "10");
			assert.equal(resRange.headers["accept-ranges"], "bytes");
			assert.equal(resRange.headers["x-audio-cache"], "HIT");
			assert.equal(resRange.rawPayload.length, 10);

			// 3. HTTP Range with open end (bytes=50-) -> 206 Partial Content (50 bytes)
			const resOpenRange = await app.inject({
				method: "GET",
				url: `/recordings/${event.id}/stream`,
				headers: {
					"x-dente-clinic-token": "demo-showcase-clinic-token",
					"x-dente-staff-token": "demo-showcase-staff-token",
					range: "bytes=50-",
				},
			});

			assert.equal(resOpenRange.statusCode, 206);
			assert.equal(resOpenRange.headers["content-range"], "bytes 50-99/100");
			assert.equal(resOpenRange.headers["content-length"], "50");
			assert.equal(resOpenRange.rawPayload.length, 50);

			// 4. Invalid out of bounds Range -> 416 Range Not Satisfiable
			const resInvalidRange = await app.inject({
				method: "GET",
				url: `/recordings/${event.id}/stream`,
				headers: {
					"x-dente-clinic-token": "demo-showcase-clinic-token",
					"x-dente-staff-token": "demo-showcase-staff-token",
					range: "bytes=150-200",
				},
			});

			assert.equal(resInvalidRange.statusCode, 416);
			assert.equal(resInvalidRange.headers["content-range"], "bytes */100");

			// 5. If-None-Match ETag check -> 304 Not Modified
			const resEtag = await app.inject({
				method: "GET",
				url: `/recordings/${event.id}/stream`,
				headers: {
					"x-dente-clinic-token": "demo-showcase-clinic-token",
					"x-dente-staff-token": "demo-showcase-staff-token",
					"if-none-match": resFull.headers.etag as string,
				},
			});

			assert.equal(resEtag.statusCode, 304);
		} finally {
			try { await fs.promises.unlink(cachePath); } catch {}
			await app.close();
		}
	});

	test("GET /calls requires auth and legacy /:organizationId/calls alias returns 404", async () => {
		const app = Fastify();
		await app.register(telephonyRoutes);
		await app.ready();

		const fakeAlienOrgId = "a0000000-0000-4000-8000-000000000099";

		// Legacy /:organizationId/calls alias was removed (H-57B 2FP dedup)
		const legacyRes = await app.inject({
			method: "GET",
			url: `/${fakeAlienOrgId}/calls`,
			headers: {
				"x-dente-staff-token": webhookStaffToken,
			},
		});
		assert.equal(legacyRes.statusCode, 404);

		// Unauthenticated canonical GET /calls is rejected
		const unauthRes = await app.inject({
			method: "GET",
			url: "/calls",
		});
		assert.ok(unauthRes.statusCode === 401 || unauthRes.statusCode === 403);

		// Authenticated canonical GET /calls only serves current tenant
		const authedRes = await app.inject({
			method: "GET",
			url: "/calls?limit=10",
			headers: {
				"x-dente-staff-token": webhookStaffToken,
			},
		});
		assert.equal(authedRes.statusCode, 200);

		await app.close();
	});

	test("POST /sip/transfer enforces auth and legacy /:organizationId/sip/transfer alias returns 404", async () => {
		const app = Fastify();
		await app.register(telephonyRoutes);
		await app.ready();

		const fakeAlienOrgId = "a0000000-0000-4000-8000-000000000099";

		// Legacy /:organizationId/sip/transfer alias was removed (H-57B 2FP dedup)
		const legacyRes = await app.inject({
			method: "POST",
			url: `/${fakeAlienOrgId}/sip/transfer`,
			headers: {
				"x-dente-staff-token": webhookStaffToken,
			},
			payload: {
				callId: "call-123",
				targetExtensionOrPhone: "101",
			},
		});
		assert.equal(legacyRes.statusCode, 404);

		// Unauthenticated canonical POST /sip/transfer -> 401/403
		const unauthRes = await app.inject({
			method: "POST",
			url: "/sip/transfer",
			payload: {
				callId: "call-123",
				targetExtensionOrPhone: "101",
			},
		});
		assert.ok(
			unauthRes.statusCode === 401 || unauthRes.statusCode === 403,
			"Unauthenticated SIP transfer must be rejected",
		);

		await app.close();
	});

	test("Webhook ended and POST /calls/:id/transcript persist uis_call_speech_transcripts and GET /calls returns transcripts", async () => {
		const prevSecret = process.env.TELEPHONY_WEBHOOK_SECRET;
		process.env.TELEPHONY_WEBHOOK_SECRET = "test-telephony-secret";

		const app = Fastify();
		await app.register(telephonyRoutes);
		await app.ready();

		const testOrgId = WEBHOOK_ORG_ID;
		const callId = `call-transcript-${Date.now()}`;

		try {
			const webhookRes = await app.inject({
				method: "POST",
				url: `/${testOrgId}/webhook`,
				headers: {
					"x-dente-webhook-secret": "test-telephony-secret",
				},
				payload: {
					event: "ended",
					call_id: callId,
					from: "+79995554433",
					to: WEBHOOK_DID_PHONE,
					duration: 64,
					transcript: "Оператор: Клиника ДЕНТЕ, добрый день.\nПациент: Хочу записаться на гигиену.",
					ai_summary: "Запрос на профессиональную гигиену полости рта",
					sentiment: "positive",
				},
			});
			assert.equal(webhookRes.statusCode, 200);

			const savedRows = await withTenantReadCtx(testOrgId, (tx) =>
				tx
					.select()
					.from(uisCallSpeechTranscripts)
					.where(
						and(
							eq(uisCallSpeechTranscripts.organizationId, testOrgId),
							eq(uisCallSpeechTranscripts.callId, callId),
						),
					)
					.limit(1),
			);
			assert.equal(savedRows.length, 1, "Transcript must be persisted in uis_call_speech_transcripts");
			assert.equal(savedRows[0]?.aiSummary, "Запрос на профессиональную гигиену полости рта");
			assert.equal(savedRows[0]?.sentiment, "positive");

			const listRes = await app.inject({
				method: "GET",
				url: "/calls?limit=20",
				headers: {
					"x-dente-staff-token": webhookStaffToken,
				},
			});
			assert.equal(listRes.statusCode, 200);
			const listJson = listRes.json() as { calls?: Array<{ id: string; providerCallId?: string; aiSummary?: string | null; transcript?: Array<{ speaker: string; text: string }> }> };
			const matched = listJson.calls?.find((c) => c.providerCallId === callId);
			assert.ok(matched, "GET /calls must include the call");
			assert.equal(matched?.aiSummary, "Запрос на профессиональную гигиену полости рта");
			assert.equal(matched?.transcript?.length, 2);
			assert.equal(matched?.transcript?.[0]?.speaker, "operator");
			assert.equal(matched?.transcript?.[1]?.speaker, "patient");

			const updateRes = await app.inject({
				method: "POST",
				url: `/calls/${callId}/transcript`,
				headers: {
					"x-dente-staff-token": webhookStaffToken,
				},
				payload: {
					transcript: "Оператор: Записали вас на пятницу 14:00.",
					sentiment: "positive",
					aiSummary: "Запись подтверждена на пятницу 14:00",
				},
			});
			assert.equal(updateRes.statusCode, 200);

			const updatedRows = await withTenantReadCtx(testOrgId, (tx) =>
				tx
					.select()
					.from(uisCallSpeechTranscripts)
					.where(
						and(
							eq(uisCallSpeechTranscripts.organizationId, testOrgId),
							eq(uisCallSpeechTranscripts.callId, callId),
						),
					)
					.limit(2),
			);
			assert.equal(updatedRows.length, 1, "POST /calls/:id/transcript must upsert without duplicating");
			assert.equal(updatedRows[0]?.aiSummary, "Запись подтверждена на пятницу 14:00");
		} finally {
			await withTenantWriteCtx(testOrgId, async (tx) => {
				await tx
					.delete(uisCallSpeechTranscripts)
					.where(
						and(
							eq(uisCallSpeechTranscripts.organizationId, testOrgId),
							eq(uisCallSpeechTranscripts.callId, callId),
						),
					);
				await tx
					.delete(communicationEvents)
					.where(
						and(
							eq(communicationEvents.organizationId, testOrgId),
							eq(communicationEvents.providerCallId, callId),
						),
					);
				await tx
					.delete(crmLeads)
					.where(
						and(
							eq(crmLeads.organizationId, testOrgId),
							ilike(crmLeads.notes, `%${callId}%`),
						),
					);
			});
			await app.close();
			if (prevSecret !== undefined) {
				process.env.TELEPHONY_WEBHOOK_SECRET = prevSecret;
			} else {
				delete process.env.TELEPHONY_WEBHOOK_SECRET;
			}
		}
	});

	test("STRICT ZOD SEAL: /webhook and /sms/webhook reject unknown injection fields with 400", async () => {
		const prevSecret = process.env.TELEPHONY_WEBHOOK_SECRET;
		process.env.TELEPHONY_WEBHOOK_SECRET = "test-telephony-secret";

		const app = Fastify();
		await app.register(telephonyRoutes);
		await app.ready();

		try {
			const webhookRes = await app.inject({
				method: "POST",
				url: `/${DEMO_SHOWCASE_ORG_ID}/webhook`,
				headers: { "x-dente-webhook-secret": "test-telephony-secret" },
				payload: {
					event: "ringing",
					from: "+79991234567",
					to: "+74951112233",
					organizationId: "a0000000-0000-4000-8000-000000000099",
					isAdmin: true,
				},
			});
			assert.equal(webhookRes.statusCode, 400);

			const smsRes = await app.inject({
				method: "POST",
				url: `/${DEMO_SHOWCASE_ORG_ID}/sms/webhook`,
				headers: { "x-dente-webhook-secret": "test-telephony-secret" },
				payload: {
					from: "+79991234567",
					message: "Запись подтверждаю",
					isAdmin: true,
				},
			});
			assert.equal(smsRes.statusCode, 400);
		} finally {
			await app.close();
			if (prevSecret !== undefined) process.env.TELEPHONY_WEBHOOK_SECRET = prevSecret;
			else delete process.env.TELEPHONY_WEBHOOK_SECRET;
		}
	});
});
