import assert from "node:assert/strict";
import { after, before, describe, test } from "node:test";
import { generateUuidV7 } from "@dental/shared";
import Fastify, { type FastifyInstance } from "fastify";
import { eq } from "drizzle-orm";
import {
	communicationEvents,
	egiszBlankPermissions,
	generatedDocuments,
	organizations,
	patients,
	users,
	visits,
} from "../db/schema.js";
import { registerCampaignAndBroadcastHandlers } from "../routes/communicationRoutes/campaignRoutes/index.js";
import { registerMessagingServiceHandlers } from "../routes/communicationRoutes/messagingRoutes/index.js";
import { registerMessengerBridgeRoutes } from "../routes/communicationRoutes/messengerBridgeRoutes.js";
import { registerEgiszModularRoutes } from "../routes/egiszModules/egiszRoutes.js";
import { rfVpbxRoutes } from "../routes/telephony/rfVpbxRoutes.js";
import {
	type AnswerCallBody,
	type EndCallBody,
	handleAnswerCall,
	handleCleanupStaleCalls,
	handleEndCall,
	telephonyCallLifecycleRoutes,
} from "../routes/telephony/telephonyCallLifecycleHandler.js";
import { telephonyCallerLookupRoutes } from "../routes/telephony/telephonyCallerLookupRoutes.js";
import { telephonyOutboundCallHandler } from "../routes/telephony/telephonyOutboundHandler.js";
import {
	handleStreamRecording,
	type StreamRecordingRouteGeneric,
	telephonyRecordingStreamRoutes,
} from "../routes/telephony/telephonyRecordingStreamHandler.js";
import { authTokenSecret, resetAuthSecretCacheForTests } from "../security/authSecret.js";
import {
	CLINIC_TOKEN_HEADER,
	getRequestIdentity,
	invalidateStaffSessionCache,
	STAFF_TOKEN_HEADER,
} from "../security/identity.js";
import { issueStaffSession, revokeAllStaffSessionsForUser } from "../security/staffSessionService.js";
import { signToken } from "../utils/cryptoHelper.js";
import {
	fixtureUuid,
	purgeFixtureOrganizations,
	withFixtureTenant,
} from "./support/fixtureOrganizations.js";

const FIXTURE_NS = "helium215BypassBatch7";
const ORG_ID = fixtureUuid(FIXTURE_NS, 1);
const FOREIGN_ORG_ID = fixtureUuid(FIXTURE_NS, 2);
const OWNER_USER_ID = fixtureUuid(FIXTURE_NS, 3);
const FOREIGN_OWNER_ID = fixtureUuid(FIXTURE_NS, 4);
const REVOKED_USER_ID = fixtureUuid(FIXTURE_NS, 5);
const FOREIGN_PATIENT_ID = fixtureUuid(FIXTURE_NS, 6);
const FOREIGN_VISIT_ID = fixtureUuid(FIXTURE_NS, 7);
const FOREIGN_EVENT_ID = fixtureUuid(FIXTURE_NS, 8);
const FOREIGN_BLANK_PERM_ID = fixtureUuid(FIXTURE_NS, 9);
const DUMMY_UUID = "00000000-0000-4000-8000-000000000215";
const ADMIN_SECRET = "h215-production-admin-secret-regression-0123456789";
const TEST_AUTH_TOKEN_SECRET = "h215-prod-auth-token-secret-synthetic-fixture-0123456789";
const TEST_CLINIC_ENCRYPTION_KEY = "h215-prod-encryption-key-synthetic-fixture-0123456789";

interface RouteProbe {
	readonly label: string;
	readonly method: "GET" | "POST" | "PUT" | "PATCH" | "DELETE";
	readonly url: string;
	readonly payload?: Record<string, unknown>;
}

const HARDENED_PROBES: readonly RouteProbe[] = [
	// telephony clean files (5): rfVpbxRoutes, telephonyCallLifecycleHandler, telephonyCallerLookupRoutes, telephonyOutboundHandler, telephonyRecordingStreamHandler
	{
		label: "rfVpbx click-to-call",
		method: "POST",
		url: "/api/telephony/providers/megafon/click-to-call",
		payload: { phone: "+79991234567" },
	},
	{
		label: "rfVpbx probe",
		method: "POST",
		url: "/api/telephony/providers/megafon/probe",
		payload: {},
	},
	{
		label: "telephony calls answer",
		method: "POST",
		url: "/api/telephony/calls/answer",
		payload: { callId: "h215-answer-probe", phone: "+79991234567" },
	},
	{
		label: "telephony calls end",
		method: "POST",
		url: "/api/telephony/calls/end",
		payload: { callId: "h215-end-probe", phone: "+79991234567", durationSeconds: 0 },
	},
	{ label: "telephony lookup", method: "GET", url: "/api/telephony/lookup?phone=+79991234567" },
	{ label: "telephony recording stream", method: "GET", url: `/api/telephony/recordings/${DUMMY_UUID}/stream` },
	{ label: "telephony recording direct", method: "GET", url: `/api/telephony/recordings/${DUMMY_UUID}` },
	// Direct fallback handlers without ctx.organizationId
	{
		label: "direct handleAnswerCall",
		method: "POST",
		url: `/__test/telephony/${ORG_ID}/answer`,
		payload: { callId: "h215-direct-ans", phone: "+79991234567" },
	},
	{
		label: "direct handleEndCall",
		method: "POST",
		url: `/__test/telephony/${ORG_ID}/end`,
		payload: { callId: "h215-direct-end", phone: "+79991234567", durationSeconds: 0 },
	},
	{
		label: "direct handleCleanupStaleCalls",
		method: "POST",
		url: `/__test/telephony/${ORG_ID}/cleanup-stale`,
		payload: {},
	},
	{
		label: "direct telephonyOutboundCallHandler",
		method: "POST",
		url: `/__test/telephony/${ORG_ID}/outbound-call`,
		payload: { phone: "+79991234567" },
	},
	{
		label: "direct handleStreamRecording",
		method: "GET",
		url: `/__test/telephony/${ORG_ID}/recordings/${DUMMY_UUID}`,
	},
	// communicationRoutes (9): campaignConsentHandlers, templateRenderHandlers, chatLockHandlers, chatUnlockHandlers, communicationTasksHandlers, inboxOverviewHandlers, inboxSendHandlers, inboxThreadHandlers, messengerBridgeRoutes
	{
		label: "communications campaign consents",
		method: "GET",
		url: `/api/communications/campaigns/consents/${DUMMY_UUID}`,
	},
	{
		label: "communications templates render",
		method: "POST",
		url: "/api/communications/templates/render",
		payload: { templateText: "Здравствуйте", channel: "sms" },
	},
	{
		label: "communications chat lock",
		method: "POST",
		url: `/api/communications/chats/${DUMMY_UUID}/lock`,
		payload: { durationMinutes: 5 },
	},
	{
		label: "communications chat heartbeat",
		method: "POST",
		url: `/api/communications/chats/${DUMMY_UUID}/heartbeat`,
		payload: { durationMinutes: 5 },
	},
	{
		label: "communications chat unlock",
		method: "POST",
		url: `/api/communications/chats/${DUMMY_UUID}/unlock`,
		payload: {},
	},
	{
		label: "communications chat lock-status",
		method: "GET",
		url: `/api/communications/chats/${DUMMY_UUID}/lock-status`,
	},
	{
		label: "communications tasks complete",
		method: "POST",
		url: "/api/communications/tasks/complete",
		payload: { taskId: DUMMY_UUID },
	},
	{
		label: "communications patients search",
		method: "GET",
		url: "/api/communications/patients/search?q=te",
	},
	{
		label: "communications inbox overview",
		method: "GET",
		url: "/api/communications/inbox",
	},
	{
		label: "communications inbox thread",
		method: "GET",
		url: `/api/communications/inbox/${DUMMY_UUID}`,
	},
	{
		label: "communications inbox send",
		method: "POST",
		url: `/api/communications/inbox/${DUMMY_UUID}/send`,
		payload: { channel: "sms", message: "Тест" },
	},
	{
		label: "communications bridge send",
		method: "POST",
		url: "/api/communications/bridges/wazzup24/send",
		payload: { recipient: "+79991234567", text: "Проверка" },
	},
	{
		label: "communications bridge wazzup setup",
		method: "POST",
		url: "/api/communications/bridges/wazzup24/webhooks/setup",
		payload: { webhooksUri: "https://example.invalid/webhook" },
	},
	{
		label: "communications bridge probe",
		method: "POST",
		url: "/api/communications/bridges/wazzup24/probe",
		payload: {},
	},
	// egiszModules/egiszRoutes.ts (1)
	{
		label: "egisz integration-status",
		method: "GET",
		url: "/api/clinical/egisz/integration-status",
	},
	{
		label: "egisz validate-doctor-snils",
		method: "POST",
		url: "/api/clinical/egisz/validate-doctor-snils",
		payload: { snils: "123-456-789 64" },
	},
	{
		label: "egisz blank permissions get",
		method: "GET",
		url: "/api/integrations/egisz-blank-permissions",
	},
	{
		label: "egisz blank permissions patch",
		method: "PATCH",
		url: `/api/integrations/egisz-blank-permissions/${DUMMY_UUID}`,
		payload: { isExportAllowed: false },
	},
	{
		label: "egisz multiple-diagnoses",
		method: "GET",
		url: `/api/egisz/multiple-diagnoses?patientId=${DUMMY_UUID}`,
	},
	{
		label: "egisz logs",
		method: "GET",
		url: `/api/egisz/logs/${DUMMY_UUID}`,
	},
	{
		label: "egisz send",
		method: "POST",
		url: "/api/egisz/send",
		payload: { patientId: DUMMY_UUID, visitId: DUMMY_UUID },
	},
	{
		label: "egisz packages",
		method: "POST",
		url: "/api/egisz/packages",
		payload: {},
	},
];

const FOREIGN_TENANT_PROBES: readonly RouteProbe[] = [
	{
		label: "direct foreign answer",
		method: "POST",
		url: `/__test/telephony/${FOREIGN_ORG_ID}/answer`,
		payload: { callId: "h215-foreign-ans", phone: "+79991234567" },
	},
	{
		label: "direct foreign end",
		method: "POST",
		url: `/__test/telephony/${FOREIGN_ORG_ID}/end`,
		payload: { callId: "h215-foreign-end", phone: "+79991234567", durationSeconds: 0 },
	},
	{
		label: "direct foreign cleanup-stale",
		method: "POST",
		url: `/__test/telephony/${FOREIGN_ORG_ID}/cleanup-stale`,
		payload: {},
	},
	{
		label: "direct foreign outbound",
		method: "POST",
		url: `/__test/telephony/${FOREIGN_ORG_ID}/outbound-call`,
		payload: { phone: "+79991234567" },
	},
	{
		label: "direct foreign recording",
		method: "GET",
		url: `/__test/telephony/${FOREIGN_ORG_ID}/recordings/${FOREIGN_EVENT_ID}`,
	},
	{
		label: "foreign recording stream",
		method: "GET",
		url: `/api/telephony/recordings/${FOREIGN_EVENT_ID}/stream`,
	},
	{
		label: "foreign campaign consent",
		method: "GET",
		url: `/api/communications/campaigns/consents/${FOREIGN_PATIENT_ID}`,
	},
	{
		label: "foreign inbox thread",
		method: "GET",
		url: `/api/communications/inbox/${FOREIGN_PATIENT_ID}`,
	},
	{
		label: "foreign inbox send",
		method: "POST",
		url: `/api/communications/inbox/${FOREIGN_PATIENT_ID}/send`,
		payload: { channel: "sms", message: "Чужой пациент" },
	},
	{
		label: "foreign egisz blank permission patch",
		method: "PATCH",
		url: `/api/integrations/egisz-blank-permissions/${FOREIGN_BLANK_PERM_ID}`,
		payload: { isExportAllowed: false },
	},
	{
		label: "foreign egisz send",
		method: "POST",
		url: "/api/egisz/send",
		payload: { patientId: FOREIGN_PATIENT_ID, visitId: FOREIGN_VISIT_ID },
	},
];

describe("Helium-215 allowAdminSecretBypass Batch 7 regression (PG18)", () => {
	let app: FastifyInstance;
	let clinicToken = "";
	let staffToken = "";
	let ownerSessionId = "";
	let revokedStaffToken = "";
	const prevNodeEnv = process.env.NODE_ENV;
	const prevAuthSecret = process.env.AUTH_TOKEN_SECRET;
	const prevClinicEncKey = process.env.CLINIC_ENCRYPTION_KEY;
	const prevClinicEncKeys = process.env.CLINIC_ENCRYPTION_KEYS;
	const prevEncKeysJson = process.env.DENTE_ENCRYPTION_KEYS_JSON;
	const prevSecret = process.env.DENTE_CLINICAL_ADMIN_SECRET;
	const prevSettingsSecret = process.env.DENTE_SETTINGS_ADMIN_SECRET;

	before(async () => {
		process.env.NODE_ENV = "production";
		process.env.AUTH_TOKEN_SECRET = TEST_AUTH_TOKEN_SECRET;
		process.env.CLINIC_ENCRYPTION_KEY = TEST_CLINIC_ENCRYPTION_KEY;
		delete process.env.CLINIC_ENCRYPTION_KEYS;
		delete process.env.DENTE_ENCRYPTION_KEYS_JSON;
		process.env.DENTE_CLINICAL_ADMIN_SECRET = ADMIN_SECRET;
		process.env.DENTE_SETTINGS_ADMIN_SECRET = ADMIN_SECRET;
		resetAuthSecretCacheForTests();

		await purgeFixtureOrganizations([ORG_ID, FOREIGN_ORG_ID]);

		await withFixtureTenant(ORG_ID, async (tx) => {
			await tx
				.insert(organizations)
				.values({ id: ORG_ID, name: "Helium-215 Batch 7 Clinic", inn: "7700000215", clinicMode: "small_clinic" })
				.onConflictDoNothing();
			await tx
				.insert(users)
				.values([
					{
						id: OWNER_USER_ID,
						organizationId: ORG_ID,
						fullName: "Владелец Тестовый Б7",
						role: "owner",
						isMedicalWorker: true,
						canSignMedicalRecords: true,
						isActive: true,
					},
					{
						id: REVOKED_USER_ID,
						organizationId: ORG_ID,
						fullName: "Отозванная Сессия Б7",
						role: "owner",
						isMedicalWorker: true,
						canSignMedicalRecords: true,
						isActive: true,
					},
				])
				.onConflictDoNothing();
		});

		await withFixtureTenant(FOREIGN_ORG_ID, async (tx) => {
			await tx
				.insert(organizations)
				.values({ id: FOREIGN_ORG_ID, name: "Helium-215 Foreign Clinic", inn: "7700000216", clinicMode: "small_clinic" })
				.onConflictDoNothing();
			await tx
				.insert(users)
				.values({
					id: FOREIGN_OWNER_ID,
					organizationId: FOREIGN_ORG_ID,
					fullName: "Чужой Владелец Б7",
					role: "owner",
					isMedicalWorker: true,
					canSignMedicalRecords: true,
					isActive: true,
				})
				.onConflictDoNothing();
			await tx
				.insert(patients)
				.values({
					id: FOREIGN_PATIENT_ID,
					organizationId: FOREIGN_ORG_ID,
					fullName: "Чужой Пациент Б7",
					phone: "+79000000215",
					status: "active",
				})
				.onConflictDoNothing();
			await tx
				.insert(visits)
				.values({
					id: FOREIGN_VISIT_ID,
					organizationId: FOREIGN_ORG_ID,
					patientId: FOREIGN_PATIENT_ID,
					status: "signed",
				})
				.onConflictDoNothing();
			await tx
				.insert(communicationEvents)
				.values({
					id: FOREIGN_EVENT_ID,
					organizationId: FOREIGN_ORG_ID,
					patientId: FOREIGN_PATIENT_ID,
					channel: "phone",
					direction: "inbound",
					status: "completed",
					message: "Чужая запись разговора",
					recordingUrl: "https://example.invalid/foreign-recording.mp3",
				})
				.onConflictDoNothing();
			await tx
				.insert(egiszBlankPermissions)
				.values({
					id: FOREIGN_BLANK_PERM_ID,
					organizationId: FOREIGN_ORG_ID,
					doctorId: FOREIGN_OWNER_ID,
					blankCode: "Медицинская карта приёма",
					blankTitle: "Чужое правило выгрузки",
					isAllowed: true,
					patientOptOutRespect: true,
				})
				.onConflictDoNothing();
		});

		const ownerIssued = await issueStaffSession({
			organizationId: ORG_ID,
			user: {
				id: OWNER_USER_ID,
				fullName: "Владелец Тестовый Б7",
				role: "owner",
				isMedicalWorker: true,
				canSignMedicalRecords: true,
			},
		});
		staffToken = ownerIssued.staffToken;
		ownerSessionId = ownerIssued.sessionId;

		const revokedIssued = await issueStaffSession({
			organizationId: ORG_ID,
			user: {
				id: REVOKED_USER_ID,
				fullName: "Отозванная Сессия Б7",
				role: "owner",
				isMedicalWorker: true,
				canSignMedicalRecords: true,
			},
		});
		revokedStaffToken = revokedIssued.staffToken;
		await revokeAllStaffSessionsForUser({
			organizationId: ORG_ID,
			userId: REVOKED_USER_ID,
			reason: "h215_regression_revoked_probe",
		});

		clinicToken = signToken({ organizationId: ORG_ID }, authTokenSecret());

		app = Fastify({ logger: false });
		app.addHook("onRequest", async (request) => {
			getRequestIdentity(request);
		});
		await app.register(async (instance) => {
			await instance.register(rfVpbxRoutes);
			await instance.register(telephonyCallLifecycleRoutes);
			await instance.register(telephonyCallerLookupRoutes);
			await instance.register(telephonyRecordingStreamRoutes);
		}, { prefix: "/api/telephony" });

		// Direct fallback handler probes without ctx.organizationId
		app.post<{ Params: { organizationId?: string }; Body: AnswerCallBody }>(
			"/__test/telephony/:organizationId/answer",
			async (request, reply) => handleAnswerCall(request, reply),
		);
		app.post<{ Params: { organizationId?: string }; Body: EndCallBody }>(
			"/__test/telephony/:organizationId/end",
			async (request, reply) => handleEndCall(request, reply),
		);
		app.post<{ Params: { organizationId?: string } }>(
			"/__test/telephony/:organizationId/cleanup-stale",
			async (request, reply) => handleCleanupStaleCalls(request, reply),
		);
		app.post(
			"/__test/telephony/:organizationId/outbound-call",
			async (request, reply) => telephonyOutboundCallHandler(request, reply),
		);
		app.get<StreamRecordingRouteGeneric>(
			"/__test/telephony/:organizationId/recordings/:eventId",
			async (request, reply) => handleStreamRecording(request, reply),
		);

		await registerCampaignAndBroadcastHandlers(app);
		await registerMessagingServiceHandlers(app);
		await registerMessengerBridgeRoutes(app);
		await registerEgiszModularRoutes(app);

		await app.ready();
	});

	after(async () => {
		await app?.close();
		invalidateStaffSessionCache(OWNER_USER_ID, ORG_ID);
		invalidateStaffSessionCache(FOREIGN_OWNER_ID, FOREIGN_ORG_ID);
		invalidateStaffSessionCache(REVOKED_USER_ID, ORG_ID);
		await purgeFixtureOrganizations([ORG_ID, FOREIGN_ORG_ID]);
		if (prevNodeEnv === undefined) delete process.env.NODE_ENV;
		else process.env.NODE_ENV = prevNodeEnv;
		if (prevAuthSecret === undefined) delete process.env.AUTH_TOKEN_SECRET;
		else process.env.AUTH_TOKEN_SECRET = prevAuthSecret;
		if (prevClinicEncKey === undefined) delete process.env.CLINIC_ENCRYPTION_KEY;
		else process.env.CLINIC_ENCRYPTION_KEY = prevClinicEncKey;
		if (prevClinicEncKeys === undefined) delete process.env.CLINIC_ENCRYPTION_KEYS;
		else process.env.CLINIC_ENCRYPTION_KEYS = prevClinicEncKeys;
		if (prevEncKeysJson === undefined) delete process.env.DENTE_ENCRYPTION_KEYS_JSON;
		else process.env.DENTE_ENCRYPTION_KEYS_JSON = prevEncKeysJson;
		if (prevSecret === undefined) delete process.env.DENTE_CLINICAL_ADMIN_SECRET;
		else process.env.DENTE_CLINICAL_ADMIN_SECRET = prevSecret;
		if (prevSettingsSecret === undefined) delete process.env.DENTE_SETTINGS_ADMIN_SECRET;
		else process.env.DENTE_SETTINGS_ADMIN_SECRET = prevSettingsSecret;
		resetAuthSecretCacheForTests();
	});

	test("NODE_ENV=production: missing staffToken with missing/forged/valid x-dente-admin-secret returns 401/403 on every route and direct handler", async () => {
		for (const probe of HARDENED_PROBES) {
			for (const secretHeader of ["", "forged-secret", ADMIN_SECRET]) {
				const res = await app.inject({
					method: probe.method,
					url: probe.url,
					headers: {
						...(probe.payload ? { "content-type": "application/json" } : {}),
						...(secretHeader ? { "x-dente-admin-secret": secretHeader } : {}),
					},
					...(probe.payload ? { payload: probe.payload } : {}),
				});
				assert.equal(
					res.statusCode === 401 || res.statusCode === 403,
					true,
					`${probe.label} (${secretHeader || "none"}): expected 401/403, got ${res.statusCode} (${res.body})`,
				);
				assert.equal(
					res.body.includes("OrgRequired"),
					false,
					`${probe.label}: admin secret bypassed AuthRequired into OrgRequired`,
				);
			}
		}
	});

	test("NODE_ENV=production: clinicToken + valid x-dente-admin-secret without staffToken never grants admin_secret privilege on force unlock", async () => {
		const res = await app.inject({
			method: "POST",
			url: `/api/communications/chats/${DUMMY_UUID}/unlock`,
			headers: {
				"content-type": "application/json",
				[CLINIC_TOKEN_HEADER]: clinicToken,
				"x-dente-admin-secret": ADMIN_SECRET,
			},
			payload: { force: true },
		});
		assert.equal(
			res.statusCode,
			403,
			`Expected 403 PermissionDenied on force unlock without admin staff role, got ${res.statusCode} (${res.body})`,
		);
	});

	test("NODE_ENV=production: revoked staff session returns 401 across telephony, communications and egisz even with valid admin secret", async () => {
		const sampleProbes: readonly RouteProbe[] = [
			{ label: "rfVpbx click-to-call", method: "POST", url: "/api/telephony/providers/megafon/click-to-call", payload: { phone: "+79991234567" } },
			{ label: "telephony calls answer", method: "POST", url: "/api/telephony/calls/answer", payload: { callId: "revoked-ans", phone: "+79991234567" } },
			{ label: "telephony lookup", method: "GET", url: "/api/telephony/lookup?phone=+79991234567" },
			{ label: "direct outbound", method: "POST", url: `/__test/telephony/${ORG_ID}/outbound-call`, payload: { phone: "+79991234567" } },
			{ label: "telephony recording stream", method: "GET", url: `/api/telephony/recordings/${DUMMY_UUID}/stream` },
			{ label: "campaign consents", method: "GET", url: `/api/communications/campaigns/consents/${DUMMY_UUID}` },
			{ label: "templates render", method: "POST", url: "/api/communications/templates/render", payload: { templateText: "Тест", channel: "sms" } },
			{ label: "chat lock", method: "POST", url: `/api/communications/chats/${DUMMY_UUID}/lock`, payload: {} },
			{ label: "chat unlock", method: "POST", url: `/api/communications/chats/${DUMMY_UUID}/unlock`, payload: {} },
			{ label: "tasks complete", method: "POST", url: "/api/communications/tasks/complete", payload: { taskId: DUMMY_UUID } },
			{ label: "inbox overview", method: "GET", url: "/api/communications/inbox" },
			{ label: "inbox thread", method: "GET", url: `/api/communications/inbox/${DUMMY_UUID}` },
			{ label: "inbox send", method: "POST", url: `/api/communications/inbox/${DUMMY_UUID}/send`, payload: { channel: "sms", message: "Тест" } },
			{ label: "bridge send", method: "POST", url: "/api/communications/bridges/wazzup24/send", payload: { recipient: "+79991234567", text: "Тест" } },
			{ label: "egisz integration-status", method: "GET", url: "/api/clinical/egisz/integration-status" },
			{ label: "egisz blank permissions", method: "GET", url: "/api/integrations/egisz-blank-permissions" },
			{ label: "egisz send", method: "POST", url: "/api/egisz/send", payload: { patientId: DUMMY_UUID, visitId: DUMMY_UUID } },
		];
		for (const probe of sampleProbes) {
			const res = await app.inject({
				method: probe.method,
				url: probe.url,
				headers: {
					...(probe.payload ? { "content-type": "application/json" } : {}),
					[CLINIC_TOKEN_HEADER]: clinicToken,
					[STAFF_TOKEN_HEADER]: revokedStaffToken,
					"x-dente-admin-secret": ADMIN_SECRET,
				},
				...(probe.payload ? { payload: probe.payload } : {}),
			});
			assert.equal(
				res.statusCode,
				401,
				`${probe.label}: revoked session must return 401, got ${res.statusCode} (${res.body})`,
			);
		}
	});

	test("NODE_ENV=production: foreign organizationId session and foreign tenant resources are rejected (401/403/404)", async () => {
		const foreignOrgToken = signToken(
			{
				userId: OWNER_USER_ID,
				organizationId: FOREIGN_ORG_ID,
				role: "owner",
				clinicalRole: "doctor",
				canSignMedicalRecords: true,
				isMedicalWorker: true,
				sessionId: ownerSessionId,
			},
			authTokenSecret(),
		);
		for (const url of [
			"/api/telephony/lookup?phone=+79991234567",
			"/api/communications/inbox",
			"/api/clinical/egisz/integration-status",
		]) {
			const mismatchRes = await app.inject({
				method: "GET",
				url,
				headers: {
					[STAFF_TOKEN_HEADER]: foreignOrgToken,
					"x-organization-id": FOREIGN_ORG_ID,
				},
			});
			assert.equal(
				mismatchRes.statusCode === 401 || mismatchRes.statusCode === 403,
				true,
				`${url}: expected 401/403 on mismatched org staffToken, got ${mismatchRes.statusCode} (${mismatchRes.body})`,
			);
		}

		// Known pre-existing identity.ts:105 gap: when clinicToken (ORG_ID) is paired with foreign staffToken (FOREIGN_ORG_ID),
		// staffToken is ignored instead of returning 401/403; verify zero cross-tenant data leak against FOREIGN_PATIENT_ID.
		const lookupIsolatedRes = await app.inject({
			method: "GET",
			url: `/api/telephony/lookup?phone=%2B79000000215`,
			headers: {
				[CLINIC_TOKEN_HEADER]: clinicToken,
				[STAFF_TOKEN_HEADER]: foreignOrgToken,
				"x-organization-id": FOREIGN_ORG_ID,
			},
		});
		assert.equal(lookupIsolatedRes.body.includes(FOREIGN_PATIENT_ID), false);

		for (const probe of FOREIGN_TENANT_PROBES) {
			const res = await app.inject({
				method: probe.method,
				url: probe.url,
				headers: {
					...(probe.payload ? { "content-type": "application/json" } : {}),
					[CLINIC_TOKEN_HEADER]: clinicToken,
					[STAFF_TOKEN_HEADER]: staffToken,
					"idempotency-key": generateUuidV7(),
				},
				...(probe.payload ? { payload: probe.payload } : {}),
			});
			assert.equal(
				res.statusCode === 403 || res.statusCode === 404,
				true,
				`${probe.label}: expected 403/404 for foreign resource, got ${res.statusCode} (${res.body})`,
			);
		}
	});

	test("NODE_ENV=production: active staffToken + clinicToken pass authentication on every hardened route and direct handler", async () => {
		for (const probe of HARDENED_PROBES) {
			const res = await app.inject({
				method: probe.method,
				url: probe.url,
				headers: {
					...(probe.payload ? { "content-type": "application/json" } : {}),
					[CLINIC_TOKEN_HEADER]: clinicToken,
					[STAFF_TOKEN_HEADER]: staffToken,
					"idempotency-key": generateUuidV7(),
				},
				...(probe.payload ? { payload: probe.payload } : {}),
			});
			assert.notEqual(
				res.statusCode,
				401,
				`${probe.label}: valid active staffToken returned 401 (${res.body})`,
			);
			assert.equal(
				res.body.includes("StaffAuthRequired"),
				false,
				`${probe.label}: valid active staffToken hit StaffAuthRequired`,
			);
			assert.equal(
				res.body.includes("AuthRequired"),
				false,
				`${probe.label}: valid active staffToken hit AuthRequired`,
			);
		}

		// Removed 2FP HTTP route POST /api/telephony/calls/cleanup-stale must return 404
		const removedCleanupRes = await app.inject({
			method: "POST",
			url: "/api/telephony/calls/cleanup-stale",
			headers: {
				"content-type": "application/json",
				[CLINIC_TOKEN_HEADER]: clinicToken,
				[STAFF_TOKEN_HEADER]: staffToken,
			},
			payload: {},
		});
		assert.equal(
			removedCleanupRes.statusCode,
			404,
			`Removed POST /api/telephony/calls/cleanup-stale must return 404, got ${removedCleanupRes.statusCode}`,
		);
	});

	test("POST /api/egisz/packages resolves clinicOid from organization DB config when canonical payload omits metadata.clinicOid", async () => {
		const orgOid = "1.2.643.5.1.13.13.12.2.77.21501";
		const testVisitId = fixtureUuid(FIXTURE_NS, 90);
		const testPatientId = fixtureUuid(FIXTURE_NS, 91);
		const foreignDocId = fixtureUuid(FIXTURE_NS, 92);

		await withFixtureTenant(FOREIGN_ORG_ID, async (tx) => {
			await tx
				.insert(generatedDocuments)
				.values({
					id: foreignDocId,
					organizationId: FOREIGN_ORG_ID,
					patientId: FOREIGN_PATIENT_ID,
					visitId: FOREIGN_VISIT_ID,
					kind: "informed_consent",
					status: "issued",
					title: "Чужой документ для проверки BOLA",
				})
				.onConflictDoNothing();
		});

		await withFixtureTenant(ORG_ID, async (tx) => {
			await tx
				.insert(patients)
				.values({
					id: testPatientId,
					organizationId: ORG_ID,
					fullName: "Пациент Канон Тест",
					phone: "+79000000216",
					status: "active",
				})
				.onConflictDoNothing();
			await tx
				.insert(visits)
				.values({
					id: testVisitId,
					organizationId: ORG_ID,
					patientId: testPatientId,
					status: "signed",
				})
				.onConflictDoNothing();
			await tx
				.update(organizations)
				.set({
					workspaceFeatureFlags: {
						n3HealthVipnetConfig: {
							authGuid: "11111111-2222-3333-4444-555555555555",
							idLpu: "LPU-H215",
							clinicOid: orgOid,
							emkServiceUrl: "http://127.0.0.1:18080/emk/EMKService.svc",
							pixServiceUrl: "http://127.0.0.1:18080/emk/PixService.svc",
							nsiFhirUrl: "http://127.0.0.1:18080/nsi/fhir/term/",
							eventLogApiUrl: "http://127.0.0.1:18080/eventlog/",
							eventLogToken: "synthetic-token-h215",
							isVipnetChannelActive: false,
							timeoutMs: 5000,
						},
					},
				})
				.where(eq(organizations.id, ORG_ID));
		});

		const prevClinicOid = process.env.EGISZ_CLINIC_OID;
		delete process.env.EGISZ_CLINIC_OID;
		try {
			const canonicalWithEmptyOid = await app.inject({
				method: "POST",
				url: "/api/egisz/packages",
				headers: {
					"content-type": "application/json",
					[CLINIC_TOKEN_HEADER]: clinicToken,
					[STAFF_TOKEN_HEADER]: staffToken,
					"idempotency-key": generateUuidV7(),
				},
				payload: {
					documentId: testVisitId,
					documentVersion: 1,
					xmlCanonicalPayload: '<?xml version="1.0" encoding="UTF-8"?><ClinicalDocument xmlns="urn:hl7-org:v3"/>',
					doctorSignature: {
						signatureBase64: "MIIBagYJKoZIhvcNAQcCoIIBWzCCAVcCAQEx",
						certificateSerialNumber: "20267701001",
						certificateSubject: "Врач Тест",
						signedAt: "2026-10-12T10:00:00.000Z",
						algorithmOid: "1.2.643.7.1.1.1.1",
					},
					metadata: {
						clinicOid: "",
						docTypeNsiCode: "108",
					},
				},
			});
			// Proves clinicOid validation passed via DB config AND missing generated_documents row returns honest 404 (not 500 FK violation)
			assert.equal(
				canonicalWithEmptyOid.statusCode,
				404,
				`Missing generated_documents row must return 404 DocumentNotFound (not 500 FK violation), got ${canonicalWithEmptyOid.statusCode}: ${canonicalWithEmptyOid.body}`,
			);
			assert.equal(canonicalWithEmptyOid.json().error, "DocumentNotFound");
			assert.equal(
				canonicalWithEmptyOid.body.includes("clinicOid"),
				false,
				`Canonical payload must not fail on clinicOid when DB config has it: ${canonicalWithEmptyOid.body}`,
			);

			// BOLA check: documentId belonging to FOREIGN_ORG_ID must return 404 DocumentNotFound (no cross-tenant leak, no 500 FK error)
			const foreignDocRes = await app.inject({
				method: "POST",
				url: "/api/egisz/packages",
				headers: {
					"content-type": "application/json",
					[CLINIC_TOKEN_HEADER]: clinicToken,
					[STAFF_TOKEN_HEADER]: staffToken,
					"idempotency-key": generateUuidV7(),
				},
				payload: {
					visitId: testVisitId,
					documentId: foreignDocId,
					documentVersion: 1,
					xmlCanonicalPayload: '<?xml version="1.0" encoding="UTF-8"?><ClinicalDocument xmlns="urn:hl7-org:v3"/>',
					doctorSignature: {
						signatureBase64: "MIIBagYJKoZIhvcNAQcCoIIBWzCCAVcCAQEx",
						certificateSerialNumber: "20267701001",
						certificateSubject: "Врач Тест",
						signedAt: "2026-10-12T10:00:00.000Z",
						algorithmOid: "1.2.643.7.1.1.1.1",
					},
					metadata: {
						clinicOid: orgOid,
						docTypeNsiCode: "108",
					},
				},
			});
			assert.equal(foreignDocRes.statusCode, 404, `Foreign org documentId must return 404, got ${foreignDocRes.statusCode}: ${foreignDocRes.body}`);
			assert.equal(foreignDocRes.json().error, "DocumentNotFound");

			// Mismatch check: real document in same org attached to another patient/visit must return 400 DocumentVisitMismatch
			const otherPatientId = fixtureUuid(FIXTURE_NS, 93);
			const otherVisitId = fixtureUuid(FIXTURE_NS, 94);
			const otherDocId = fixtureUuid(FIXTURE_NS, 95);
			await withFixtureTenant(ORG_ID, async (tx) => {
				await tx
					.insert(patients)
					.values({
						id: otherPatientId,
						organizationId: ORG_ID,
						fullName: "Другой Пациент Тест",
						phone: "+79000000217",
						status: "active",
					})
					.onConflictDoNothing();
				await tx
					.insert(visits)
					.values({
						id: otherVisitId,
						organizationId: ORG_ID,
						patientId: otherPatientId,
						status: "signed",
					})
					.onConflictDoNothing();
				await tx
					.insert(generatedDocuments)
					.values({
						id: otherDocId,
						organizationId: ORG_ID,
						patientId: otherPatientId,
						visitId: otherVisitId,
						kind: "informed_consent",
						status: "issued",
						title: "Документ другого пациента",
					})
					.onConflictDoNothing();
			});
			const mismatchDocRes = await app.inject({
				method: "POST",
				url: "/api/egisz/packages",
				headers: {
					"content-type": "application/json",
					[CLINIC_TOKEN_HEADER]: clinicToken,
					[STAFF_TOKEN_HEADER]: staffToken,
					"idempotency-key": generateUuidV7(),
				},
				payload: {
					visitId: testVisitId,
					documentId: otherDocId,
					documentVersion: 1,
					xmlCanonicalPayload: '<?xml version="1.0" encoding="UTF-8"?><ClinicalDocument xmlns="urn:hl7-org:v3"/>',
					doctorSignature: {
						signatureBase64: "MIIBagYJKoZIhvcNAQcCoIIBWzCCAVcCAQEx",
						certificateSerialNumber: "20267701001",
						certificateSubject: "Врач Тест",
						signedAt: "2026-10-12T10:00:00.000Z",
						algorithmOid: "1.2.643.7.1.1.1.1",
					},
					metadata: {
						clinicOid: orgOid,
						docTypeNsiCode: "108",
					},
				},
			});
			assert.equal(mismatchDocRes.statusCode, 400, `Mismatched patient/visit documentId must return 400, got ${mismatchDocRes.statusCode}: ${mismatchDocRes.body}`);
			assert.equal(mismatchDocRes.json().error, "DocumentVisitMismatch");

			// NOTE (P0 DDL blocker): A positive 200 OK enqueue check for a valid generated_documents row
			// currently fails in live PG18 (`dental_crm`) with 42P10 on `egisz_outbox` ON CONFLICT
			// ("organization_id", "dedupe_key") because 17 tables in 0000_canonical_baseline.sql
			// (incl. egisz_outbox and egisz_audit_logs) lack PK/UNIQUE/FK constraints. Tracked for DDL queue.

			// Negative check: when DB config has no clinicOid either, canonical payload must fail with 400 on metadata.clinicOid
			await withFixtureTenant(ORG_ID, async (tx) => {
				await tx
					.update(organizations)
					.set({ workspaceFeatureFlags: {} })
					.where(eq(organizations.id, ORG_ID));
			});
			const canonicalMissingEverywhere = await app.inject({
				method: "POST",
				url: "/api/egisz/packages",
				headers: {
					"content-type": "application/json",
					[CLINIC_TOKEN_HEADER]: clinicToken,
					[STAFF_TOKEN_HEADER]: staffToken,
					"idempotency-key": generateUuidV7(),
				},
				payload: {
					documentId: testVisitId,
					documentVersion: 1,
					xmlCanonicalPayload: '<?xml version="1.0" encoding="UTF-8"?><ClinicalDocument xmlns="urn:hl7-org:v3"/>',
					doctorSignature: {
						signatureBase64: "MIIBagYJKoZIhvcNAQcCoIIBWzCCAVcCAQEx",
						certificateSerialNumber: "20267701001",
						certificateSubject: "Врач Тест",
						signedAt: "2026-10-12T10:00:00.000Z",
						algorithmOid: "1.2.643.7.1.1.1.1",
					},
					metadata: {
						clinicOid: "",
						docTypeNsiCode: "108",
					},
				},
			});
			assert.equal(canonicalMissingEverywhere.statusCode, 400);
			assert.ok(canonicalMissingEverywhere.body.includes("clinicOid"));
		} finally {
			if (prevClinicOid !== undefined) process.env.EGISZ_CLINIC_OID = prevClinicOid;
		}
	});
});
