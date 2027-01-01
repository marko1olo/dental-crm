import assert from "node:assert/strict";
import crypto from "node:crypto";
import { after, before, describe, it } from "node:test";
import { and, eq } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import { withTenantReadCtx, withTenantWriteCtx } from "../../db/rls.js";
import {
	clinicMobileApps,
	clinics,
	communicationEvents,
	communicationOutbox,
	copilotHitlCards,
	doctorPreferences,
	generatedDocuments,
	idempotencyKeys,
	organizations,
	patientReclamations,
	patientRelationships,
	patients,
	rebookingConversionRules,
	uisSmsChatQuotas,
	users,
} from "../../db/schema.js";
import { clearInMemoryIdempotencyCache } from "../../plugins/idempotencyModules/idempotencyStorageEngine.js";
import { registerAgentProactiveAndNudgeRoutes } from "../../routes/agent/agentProactiveAndNudgeRoutes.js";
import { registerAgentSettingsAndMemoryRoutes } from "../../routes/agent/agentSettingsAndMemoryRoutes.js";
import { registerCuratorRoutes } from "../../routes/analytics/curatorRoutes.js";
import { registerRebookingRoutes } from "../../routes/analytics/rebookingRoutes.js";
import { registerChatRoutes } from "../../routes/chat.js";
import { registerConsentRoutes } from "../../routes/consents/index.js";
import { registerMarketingPromosRoutes } from "../../routes/marketingModules/promos/marketingPromoHandlers.js";
import { registerPatientReclamationRoutes } from "../../routes/patients/reclamationRoutes.js";
import { registerPediatricDiplomaRoutes } from "../../routes/pediatric/pediatricDiplomaRoutes.js";
import { registerWhiteLabelRoutes } from "../../routes/whitelabel/whitelabelRoutes.js";
import { authTokenSecret } from "../../security/authSecret.js";
import { issueStaffSession } from "../../security/staffSessionService.js";
import { signToken } from "../../utils/cryptoHelper.js";
import {
	fixtureUuid,
	purgeFixtureOrganizations,
} from "../support/fixtureOrganizations.js";
import { createIdempotentTenantTestApp } from "../support/tenantTestApp.js";

const NS = `tenantMutationRollbackBatch5-${crypto.randomUUID()}`;
const ORG_ID = fixtureUuid(NS, 1);
const ORG_CHAT_ID = fixtureUuid(NS, 2);
const CLINIC_ID = fixtureUuid(NS, 10);
const CLINIC_CHAT_ID = fixtureUuid(NS, 11);
const OWNER_ID = fixtureUuid(NS, 20);
const DOCTOR_ID = fixtureUuid(NS, 21);
const CHAT_OWNER_ID = fixtureUuid(NS, 22);
const SESSION_OWNER_ID = fixtureUuid(NS, 30);
const SESSION_DOCTOR_ID = fixtureUuid(NS, 31);
const SESSION_CHAT_OWNER_ID = fixtureUuid(NS, 32);
const PATIENT_ID = fixtureUuid(NS, 40);
const PATIENT_ARCHIVED_ID = fixtureUuid(NS, 41);
const PATIENT_NO_PHONE_ID = fixtureUuid(NS, 42);
const PATIENT_CHAT_OK_ID = fixtureUuid(NS, 43);
const MISSING_ID = fixtureUuid(NS, 50);
const MISSING_DOCTOR_ID = fixtureUuid(NS, 51);
const HITL_APPROVE_ID = fixtureUuid(NS, 60);
const HITL_REJECT_ID = fixtureUuid(NS, 61);
const HITL_DISMISS_ID = fixtureUuid(NS, 62);
const SIGNED_DOC_ID = fixtureUuid(NS, 70);

const SVG_VALID =
	'<svg xmlns="http://www.w3.org/2000/svg"><path d="M 10 20 L 50 60"/></svg>';
const SVG_UNSAFE =
	'<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>';

function headers(
	token: string,
	idempotencyKey?: string,
): Record<string, string> {
	return {
		authorization: `Bearer ${token}`,
		"content-type": "application/json",
		...(idempotencyKey ? { "idempotency-key": idempotencyKey } : {}),
	};
}

function readErrorField(rawBody: string, field: string): unknown {
	const parsed: unknown = JSON.parse(rawBody);
	if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
		return undefined;
	}
	return Reflect.get(parsed, field);
}

async function countIdempotencyKeyRows(
	orgId: string,
	key: string,
): Promise<number> {
	return withTenantReadCtx(orgId, async (tx) => {
		const rows = await tx
			.select({ id: idempotencyKeys.id })
			.from(idempotencyKeys)
			.where(
				and(
					eq(idempotencyKeys.clinicId, orgId),
					eq(idempotencyKeys.key, key),
				),
			);
		return rows.length;
	});
}

describe("Batch 5 — 11 remaining route files defineTenantMutation onHandlerError rollback & idempotency hygiene (PG18)", () => {
	let app: FastifyInstance;
	let ownerToken = "";
	let doctorToken = "";
	let chatOwnerToken = "";
	let clinicToken = "";

	before(async () => {
		clearInMemoryIdempotencyCache();
		await purgeFixtureOrganizations([ORG_ID, ORG_CHAT_ID]);

		app = await createIdempotentTenantTestApp();
		await registerWhiteLabelRoutes(app);
		registerPediatricDiplomaRoutes(app);
		await registerMarketingPromosRoutes(app);
		await registerAgentProactiveAndNudgeRoutes(app);
		await registerAgentSettingsAndMemoryRoutes(app);
		await registerCuratorRoutes(app);
		await registerRebookingRoutes(app);
		await registerChatRoutes(app);
		await registerConsentRoutes(app);
		registerPatientReclamationRoutes(app);
		await app.ready();

		await withTenantWriteCtx(ORG_ID, async (tx) => {
			await tx.insert(organizations).values({
				id: ORG_ID,
				name: "Тестовая клиника Rollback Batch 5",
				inn: "7701234570",
				clinicMode: "network_clinic",
			});
			await tx.insert(clinics).values({
				id: CLINIC_ID,
				organizationId: ORG_ID,
				name: "Филиал Основной Б5",
				legalInn: "7701234570",
				timezone: "Europe/Moscow",
			});
			await tx.insert(users).values([
				{
					id: OWNER_ID,
					organizationId: ORG_ID,
					email: `owner-${ORG_ID.slice(0, 8)}@dente.local`,
					fullName: "Владелец Тестовый Б5",
					role: "owner",
					isActive: true,
				},
				{
					id: DOCTOR_ID,
					organizationId: ORG_ID,
					email: `doctor-${ORG_ID.slice(0, 8)}@dente.local`,
					fullName: "Доктор Тестовый Б5",
					role: "head_doctor",
					isMedicalWorker: true,
					canSignMedicalRecords: true,
					isActive: true,
				},
			]);
			await tx.insert(patients).values({
				id: PATIENT_ID,
				organizationId: ORG_ID,
				fullName: "Пациент Основной Б5",
				phone: "+79005550501",
				birthDate: "2018-05-10",
				status: "active",
			});
			await tx.insert(copilotHitlCards).values([
				{
					id: HITL_APPROVE_ID,
					organizationId: ORG_ID,
					patientId: PATIENT_ID,
					patientName: "Пациент Основной Б5",
					phone: "+79005550501",
					intent: "appointment_confirm",
					urgency: "NORMAL",
					incomingSnippet: "Когда приём?",
					draftReply: "Ждём вас завтра в 11:00.",
					channel: "whatsapp",
					status: "pending",
				},
				{
					id: HITL_REJECT_ID,
					organizationId: ORG_ID,
					patientId: PATIENT_ID,
					patientName: "Пациент Основной Б5",
					phone: "+79005550501",
					intent: "appointment_confirm",
					urgency: "NORMAL",
					incomingSnippet: "Можно перенести?",
					draftReply: "Да, конечно.",
					channel: "whatsapp",
					status: "pending",
				},
				{
					id: HITL_DISMISS_ID,
					organizationId: ORG_ID,
					patientId: PATIENT_ID,
					patientName: "Пациент Основной Б5",
					phone: "+79005550501",
					intent: "general",
					urgency: "NORMAL",
					incomingSnippet: "Спасибо!",
					draftReply: "Всего доброго!",
					channel: "whatsapp",
					status: "pending",
				},
			]);
			await tx.insert(generatedDocuments).values({
				id: SIGNED_DOC_ID,
				organizationId: ORG_ID,
				patientId: PATIENT_ID,
				kind: "informed_consent",
				status: "issued",
				title: "Уже подписанное согласие Б5",
				signatureSvg: SVG_VALID,
				issuedSnapshotSha256: "a".repeat(64),
				issuedAt: new Date(),
			});
		});

		await withTenantWriteCtx(ORG_CHAT_ID, async (tx) => {
			await tx.insert(organizations).values({
				id: ORG_CHAT_ID,
				name: "Тестовая клиника Chat Batch 5",
				inn: "7701234571",
				clinicMode: "network_clinic",
			});
			await tx.insert(clinics).values({
				id: CLINIC_CHAT_ID,
				organizationId: ORG_CHAT_ID,
				name: "Филиал Чат Б5",
				legalInn: "7701234571",
				timezone: "Europe/Moscow",
			});
			await tx.insert(users).values({
				id: CHAT_OWNER_ID,
				organizationId: ORG_CHAT_ID,
				email: `chat-owner-${ORG_CHAT_ID.slice(0, 8)}@dente.local`,
				fullName: "Владелец Чат Б5",
				role: "owner",
				isActive: true,
			});
			await tx.insert(patients).values([
				{
					id: PATIENT_CHAT_OK_ID,
					organizationId: ORG_CHAT_ID,
					fullName: "Пациент Чат Активный Б5",
					phone: "+79005550510",
					status: "active",
				},
				{
					id: PATIENT_ARCHIVED_ID,
					organizationId: ORG_CHAT_ID,
					fullName: "Пациент Чат Архив Б5",
					phone: "+79005550511",
					status: "archived",
				},
				{
					id: PATIENT_NO_PHONE_ID,
					organizationId: ORG_CHAT_ID,
					fullName: "Пациент Без Телефона Б5",
					phone: null,
					status: "active",
				},
			]);
		});

		ownerToken = (
			await issueStaffSession({
				sessionId: SESSION_OWNER_ID,
				organizationId: ORG_ID,
				user: { id: OWNER_ID, fullName: "Владелец Тестовый Б5", role: "owner" },
			})
		).staffToken;
		doctorToken = (
			await issueStaffSession({
				sessionId: SESSION_DOCTOR_ID,
				organizationId: ORG_ID,
				user: {
					id: DOCTOR_ID,
					fullName: "Доктор Тестовый Б5",
					role: "head_doctor",
					isMedicalWorker: true,
					canSignMedicalRecords: true,
				},
			})
		).staffToken;
		chatOwnerToken = (
			await issueStaffSession({
				sessionId: SESSION_CHAT_OWNER_ID,
				organizationId: ORG_CHAT_ID,
				user: { id: CHAT_OWNER_ID, fullName: "Владелец Чат Б5", role: "owner" },
			})
		).staffToken;
		clinicToken = signToken(
			{ organizationId: ORG_ID, role: "clinic" },
			authTokenSecret(),
			3600,
		);
	});

	after(async () => {
		await app.close();
		clearInMemoryIdempotencyCache();
		await purgeFixtureOrganizations([ORG_ID, ORG_CHAT_ID]);
	});

	it("1. whitelabelRoutes POST /keystore clears idempotency_keys on 400/404 and replays cleanly with same key", async () => {
		const sizeKey = crypto.randomUUID();
		const tooSmallBase64 = Buffer.alloc(48, 7).toString("base64");
		const sizeRes = await app.inject({
			method: "POST",
			url: "/api/settings/mobile-app/keystore",
			headers: headers(ownerToken, sizeKey),
			payload: {
				keystoreBase64: tooSmallBase64,
				keyAlias: "dente-b5",
				keyPassword: "synthetic-pass-1234",
			},
		});
		assert.equal(sizeRes.statusCode, 400, sizeRes.body);
		assert.equal(readErrorField(sizeRes.body, "error"), "INVALID_KEYSTORE_SIZE");
		assert.equal(await countIdempotencyKeyRows(ORG_ID, sizeKey), 0);

		const missingKey = crypto.randomUUID();
		const validKeystoreBase64 = Buffer.alloc(128, 7).toString("base64");
		const missingRes = await app.inject({
			method: "POST",
			url: "/api/settings/mobile-app/keystore",
			headers: headers(ownerToken, missingKey),
			payload: {
				keystoreBase64: validKeystoreBase64,
				keyAlias: "dente-b5",
				keyPassword: "synthetic-pass-1234",
			},
		});
		assert.equal(missingRes.statusCode, 404, missingRes.body);
		assert.equal(readErrorField(missingRes.body, "error"), "MOBILE_APP_CONFIG_NOT_FOUND");
		assert.equal(await countIdempotencyKeyRows(ORG_ID, missingKey), 0);

		await withTenantWriteCtx(ORG_ID, async (tx) => {
			await tx.insert(clinicMobileApps).values({
				organizationId: ORG_ID,
				clinicSlug: `b5-${ORG_ID.slice(0, 8)}`,
				appName: "Клиника Б5",
				shortName: "Б5",
			});
		});

		const replayRes = await app.inject({
			method: "POST",
			url: "/api/settings/mobile-app/keystore",
			headers: headers(ownerToken, missingKey),
			payload: {
				keystoreBase64: validKeystoreBase64,
				keyAlias: "dente-b5",
				keyPassword: "synthetic-pass-1234",
			},
		});
		assert.equal(replayRes.statusCode, 200, replayRes.body);
		assert.equal(readErrorField(replayRes.body, "ok"), true);
	});

	it("2. pediatricDiplomaRoutes keeps 0 idempotency_keys on 400/404 and replays diploma, memo, and legal representative", async () => {
		const diplomaKey = crypto.randomUUID();
		const badUuidRes = await app.inject({
			method: "POST",
			url: "/api/patients/not-a-uuid/pediatric/bravery-diploma",
			headers: headers(doctorToken, diplomaKey),
			payload: {},
		});
		assert.equal(badUuidRes.statusCode, 400, badUuidRes.body);
		assert.equal(await countIdempotencyKeyRows(ORG_ID, diplomaKey), 0);

		const missingPatRes = await app.inject({
			method: "POST",
			url: `/api/patients/${MISSING_ID}/pediatric/bravery-diploma`,
			headers: headers(doctorToken, diplomaKey),
			payload: {},
		});
		assert.equal(missingPatRes.statusCode, 404, missingPatRes.body);
		assert.equal(await countIdempotencyKeyRows(ORG_ID, diplomaKey), 0);

		const okDiplomaRes = await app.inject({
			method: "POST",
			url: `/api/patients/${PATIENT_ID}/pediatric/bravery-diploma`,
			headers: headers(doctorToken, diplomaKey),
			payload: { patientAgeYears: 7 },
		});
		assert.equal(okDiplomaRes.statusCode, 201, okDiplomaRes.body);

		const memoKey = crypto.randomUUID();
		const memoFailRes = await app.inject({
			method: "POST",
			url: `/api/patients/${PATIENT_ID}/pediatric/parent-memo`,
			headers: headers(doctorToken, memoKey),
			payload: {},
		});
		assert.equal(memoFailRes.statusCode, 400, memoFailRes.body);
		assert.equal(await countIdempotencyKeyRows(ORG_ID, memoKey), 0);

		const memoOkRes = await app.inject({
			method: "POST",
			url: `/api/patients/${PATIENT_ID}/pediatric/parent-memo`,
			headers: headers(doctorToken, memoKey),
			payload: { memoText: "Не есть горячее 2 часа." },
		});
		assert.equal(memoOkRes.statusCode, 201, memoOkRes.body);

		const repKey = crypto.randomUUID();
		const repFailRes = await app.inject({
			method: "POST",
			url: `/api/patients/${MISSING_ID}/pediatric/legal-representative`,
			headers: headers(doctorToken, repKey),
			payload: { fullName: "Тестовый Представитель" },
		});
		assert.equal(repFailRes.statusCode, 404, repFailRes.body);
		assert.equal(await countIdempotencyKeyRows(ORG_ID, repKey), 0);

		const repOkRes = await app.inject({
			method: "POST",
			url: `/api/patients/${PATIENT_ID}/pediatric/legal-representative`,
			headers: headers(doctorToken, repKey),
			payload: { fullName: "Тестовый Представитель", role: "Мать", phone: "+79005550599" },
		});
		assert.equal(repOkRes.statusCode, 200, repOkRes.body);

		const rels = await withTenantReadCtx(ORG_ID, (tx) =>
			tx
				.select({ id: patientRelationships.id })
				.from(patientRelationships)
				.where(eq(patientRelationships.organizationId, ORG_ID)),
		);
		assert.equal(rels.length, 1);
	});

	it("3. marketingChannelRoutes & marketingPromoHandlers clear idempotency_keys on 400/404 and replay cleanly", async () => {
		const validChannel = {
			id: "ch_b5_gis2",
			channelKey: "gis2",
			nameRu: "2GIS",
			categoryRu: "Гео-сервисы",
			spentKopecks: 150_000,
			primaryPatientsCount: 3,
			revenueKopecks: 900_000,
		};

		const campKey = crypto.randomUUID();
		const campBad = await app.inject({
			method: "POST",
			url: "/api/marketing/campaigns",
			headers: headers(ownerToken, campKey),
			payload: { invalid: true },
		});
		assert.equal(campBad.statusCode, 400, campBad.body);
		assert.equal(await countIdempotencyKeyRows(ORG_ID, campKey), 0);

		const campOk = await app.inject({
			method: "POST",
			url: "/api/marketing/campaigns",
			headers: headers(ownerToken, campKey),
			payload: { campaigns: [validChannel] },
		});
		assert.equal(campOk.statusCode, 200, campOk.body);

		const romiKey = crypto.randomUUID();
		const romiBad = await app.inject({
			method: "POST",
			url: "/api/marketing/romi-channels",
			headers: headers(ownerToken, romiKey),
			payload: { channels: [{ bad: 1 }] },
		});
		assert.equal(romiBad.statusCode, 400, romiBad.body);
		assert.equal(await countIdempotencyKeyRows(ORG_ID, romiKey), 0);

		const romiOk = await app.inject({
			method: "POST",
			url: "/api/marketing/romi-channels",
			headers: headers(ownerToken, romiKey),
			payload: { channels: [validChannel] },
		});
		assert.equal(romiOk.statusCode, 200, romiOk.body);

		const promoKey = crypto.randomUUID();
		const promoBad = await app.inject({
			method: "POST",
			url: "/api/marketing/promos",
			headers: headers(ownerToken, promoKey),
			payload: { id: "promo_b5" },
		});
		assert.equal(promoBad.statusCode, 400, promoBad.body);
		assert.equal(await countIdempotencyKeyRows(ORG_ID, promoKey), 0);

		const promoOk = await app.inject({
			method: "POST",
			url: "/api/marketing/promos",
			headers: headers(ownerToken, promoKey),
			payload: {
				id: "promo_b5",
				title: "Профгигиена Б5",
				discountText: "10%",
				promoCode: "B5TEST",
				templates: {
					sms: "Приходите на осмотр",
					whatsapp: "Приходите на осмотр",
					telegram: "Приходите на осмотр",
				},
			},
		});
		assert.equal(promoOk.statusCode, 201, promoOk.body);

		const patchKey = crypto.randomUUID();
		const patchMissing = await app.inject({
			method: "PATCH",
			url: "/api/marketing/promos/nonexistent_promo/status",
			headers: headers(ownerToken, patchKey),
			payload: { status: "paused" },
		});
		assert.equal(patchMissing.statusCode, 404, patchMissing.body);
		assert.equal(readErrorField(patchMissing.body, "error"), "PromoNotFound");
		assert.equal(await countIdempotencyKeyRows(ORG_ID, patchKey), 0);

		const patchOk = await app.inject({
			method: "PATCH",
			url: "/api/marketing/promos/promo_b5/status",
			headers: headers(ownerToken, patchKey),
			payload: { status: "paused" },
		});
		assert.equal(patchOk.statusCode, 200, patchOk.body);

		const resetKey = crypto.randomUUID();
		const resetUnconfirmed = await app.inject({
			method: "POST",
			url: "/api/marketing/romi-channels/reset",
			headers: headers(ownerToken, resetKey),
			payload: {},
		});
		assert.equal(resetUnconfirmed.statusCode, 409, resetUnconfirmed.body);
		assert.equal(readErrorField(resetUnconfirmed.body, "error"), "ResetConfirmationRequired");
		assert.equal(await countIdempotencyKeyRows(ORG_ID, resetKey), 0);

		const resetOk = await app.inject({
			method: "POST",
			url: "/api/marketing/romi-channels/reset",
			headers: headers(ownerToken, resetKey),
			payload: { confirmReset: true },
		});
		assert.equal(resetOk.statusCode, 200, resetOk.body);
	});

	it("4. agentProactiveAndNudgeRoutes & agentSettingsAndMemoryRoutes keep 0 idempotency_keys on 400/404/409 and replay cleanly", async () => {
		const nudgeKey = crypto.randomUUID();
		const nudgeBad = await app.inject({
			method: "POST",
			url: "/api/agent/dismiss-nudge",
			headers: headers(doctorToken, nudgeKey),
			payload: { wrong: true },
		});
		assert.equal(nudgeBad.statusCode, 400, nudgeBad.body);
		assert.equal(await countIdempotencyKeyRows(ORG_ID, nudgeKey), 0);

		const nudgeOk = await app.inject({
			method: "POST",
			url: "/api/agent/dismiss-nudge",
			headers: headers(doctorToken, nudgeKey),
			payload: { id: "nudge-b5-1" },
		});
		assert.equal(nudgeOk.statusCode, 200, nudgeOk.body);

		const approveKey = crypto.randomUUID();
		const approveMissing = await app.inject({
			method: "POST",
			url: "/api/agent/proactive/approve",
			headers: headers(doctorToken, approveKey),
			payload: { approvalId: MISSING_ID },
		});
		assert.equal(approveMissing.statusCode, 404, approveMissing.body);
		assert.equal(await countIdempotencyKeyRows(ORG_ID, approveKey), 0);

		const approveOk = await app.inject({
			method: "POST",
			url: "/api/agent/proactive/approve",
			headers: headers(doctorToken, approveKey),
			payload: { approvalId: HITL_APPROVE_ID },
		});
		assert.equal(approveOk.statusCode, 200, approveOk.body);

		const conflictKey = crypto.randomUUID();
		const approveConflict = await app.inject({
			method: "POST",
			url: "/api/agent/proactive/approve",
			headers: headers(doctorToken, conflictKey),
			payload: { approvalId: HITL_APPROVE_ID },
		});
		assert.equal(approveConflict.statusCode, 409, approveConflict.body);
		assert.equal(await countIdempotencyKeyRows(ORG_ID, conflictKey), 0);

		const rejectKey = crypto.randomUUID();
		const rejectMissing = await app.inject({
			method: "POST",
			url: "/api/agent/proactive/reject",
			headers: headers(doctorToken, rejectKey),
			payload: { approvalId: MISSING_ID },
		});
		assert.equal(rejectMissing.statusCode, 404, rejectMissing.body);
		assert.equal(await countIdempotencyKeyRows(ORG_ID, rejectKey), 0);

		const rejectOk = await app.inject({
			method: "POST",
			url: "/api/agent/proactive/reject",
			headers: headers(doctorToken, rejectKey),
			payload: { approvalId: HITL_REJECT_ID, reason: "Не актуально" },
		});
		assert.equal(rejectOk.statusCode, 200, rejectOk.body);

		const dismissAlertKey = crypto.randomUUID();
		const dismissAlertBad = await app.inject({
			method: "POST",
			url: "/api/agent/proactive/dismiss-alert",
			headers: headers(doctorToken, dismissAlertKey),
			payload: {},
		});
		assert.equal(dismissAlertBad.statusCode, 400, dismissAlertBad.body);
		assert.equal(await countIdempotencyKeyRows(ORG_ID, dismissAlertKey), 0);

		const dismissAlertOk = await app.inject({
			method: "POST",
			url: "/api/agent/proactive/dismiss-alert",
			headers: headers(doctorToken, dismissAlertKey),
			payload: { alertId: HITL_DISMISS_ID },
		});
		assert.equal(dismissAlertOk.statusCode, 200, dismissAlertOk.body);

		const memKey = crypto.randomUUID();
		const memBad = await app.inject({
			method: "PUT",
			url: "/api/agent/memory",
			headers: headers(doctorToken, memKey),
			payload: { memoryFacts: "not-an-array" },
		});
		assert.equal(memBad.statusCode, 400, memBad.body);
		assert.equal(await countIdempotencyKeyRows(ORG_ID, memKey), 0);

		const memOk = await app.inject({
			method: "PUT",
			url: "/api/agent/memory",
			headers: headers(doctorToken, memKey),
			payload: { memoryFacts: ["Факт Б5"] },
		});
		assert.equal(memOk.statusCode, 200, memOk.body);

		const settingsKey = crypto.randomUUID();
		const ssrfBad = await app.inject({
			method: "PUT",
			url: "/api/agent/settings",
			headers: headers(doctorToken, settingsKey),
			payload: {
				settings: {
					provider: "custom",
					byokBaseUrl: "http://127.0.0.1:8080/v1",
				},
			},
		});
		assert.equal(ssrfBad.statusCode, 400, ssrfBad.body);
		assert.equal(await countIdempotencyKeyRows(ORG_ID, settingsKey), 0);

		const settingsOk = await app.inject({
			method: "PUT",
			url: "/api/agent/settings",
			headers: headers(doctorToken, settingsKey),
			payload: {
				settings: { interactionMode: "agent", trustLevel: "balanced" },
			},
		});
		assert.equal(settingsOk.statusCode, 200, settingsOk.body);

		const prefsRows = await withTenantReadCtx(ORG_ID, (tx) =>
			tx
				.select({ id: doctorPreferences.id })
				.from(doctorPreferences)
				.where(eq(doctorPreferences.organizationId, ORG_ID)),
		);
		assert.equal(prefsRows.length, 1);
	});

	it("5. curatorRoutes & rebookingRoutes clear idempotency_keys on 400/404 and replay cleanly", async () => {
		const curatorKey = crypto.randomUUID();
		const curatorBad = await app.inject({
			method: "PATCH",
			url: "/api/analytics/curators/stage",
			headers: headers(ownerToken, curatorKey),
			payload: { patientId: "invalid" },
		});
		assert.equal(curatorBad.statusCode, 400, curatorBad.body);
		assert.equal(await countIdempotencyKeyRows(ORG_ID, curatorKey), 0);

		const curatorMissing = await app.inject({
			method: "PATCH",
			url: "/api/analytics/curators/stage",
			headers: headers(ownerToken, curatorKey),
			payload: { patientId: MISSING_ID, stage: "consultation" },
		});
		assert.equal(curatorMissing.statusCode, 404, curatorMissing.body);
		assert.equal(await countIdempotencyKeyRows(ORG_ID, curatorKey), 0);

		const curatorOk = await app.inject({
			method: "PATCH",
			url: "/api/analytics/curators/stage",
			headers: headers(ownerToken, curatorKey),
			payload: { patientId: PATIENT_ID, stage: "consultation" },
		});
		assert.equal(curatorOk.statusCode, 200, curatorOk.body);

		const rebookKey = crypto.randomUUID();
		const rebookBad = await app.inject({
			method: "POST",
			url: "/api/analytics/rebooking-conversion",
			headers: headers(ownerToken, rebookKey),
			payload: { unexpectedField: 123 },
		});
		assert.equal(rebookBad.statusCode, 400, rebookBad.body);
		assert.equal(await countIdempotencyKeyRows(ORG_ID, rebookKey), 0);

		const rebookOk = await app.inject({
			method: "POST",
			url: "/api/analytics/rebooking-conversion",
			headers: headers(ownerToken, rebookKey),
			payload: { patientName: "Пациент Основной Б5", timeDeltaMinutes: 5 },
		});
		assert.equal(rebookOk.statusCode, 201, rebookOk.body);

		const rules = await withTenantReadCtx(ORG_ID, (tx) =>
			tx
				.select({ id: rebookingConversionRules.id })
				.from(rebookingConversionRules)
				.where(eq(rebookingConversionRules.organizationId, ORG_ID)),
		);
		assert.equal(rules.length, 1);
	});

	it("6. chat.ts rolls back pre-inserted uis_sms_chat_quotas row and clears idempotency_keys on 400/403/404/422, then replays cleanly", async () => {
		const chatKey = crypto.randomUUID();
		const missingPatRes = await app.inject({
			method: "POST",
			url: "/api/chat/sms/send",
			headers: headers(chatOwnerToken, chatKey),
			payload: { patientId: MISSING_ID, message: "Напоминание о визите." },
		});
		assert.equal(missingPatRes.statusCode, 404, missingPatRes.body);
		assert.equal(await countIdempotencyKeyRows(ORG_CHAT_ID, chatKey), 0);

		const archivedRes = await app.inject({
			method: "POST",
			url: "/api/chat/sms/send",
			headers: headers(chatOwnerToken, chatKey),
			payload: { patientId: PATIENT_ARCHIVED_ID, message: "Напоминание о визите." },
		});
		assert.equal(archivedRes.statusCode, 403, archivedRes.body);
		assert.equal(await countIdempotencyKeyRows(ORG_CHAT_ID, chatKey), 0);

		const noPhoneRes = await app.inject({
			method: "POST",
			url: "/api/chat/sms/send",
			headers: headers(chatOwnerToken, chatKey),
			payload: { patientId: PATIENT_NO_PHONE_ID, message: "Напоминание о визите." },
		});
		assert.equal(noPhoneRes.statusCode, 400, noPhoneRes.body);
		assert.equal(await countIdempotencyKeyRows(ORG_CHAT_ID, chatKey), 0);

		const secrecyRes = await app.inject({
			method: "POST",
			url: "/api/chat/sms/send",
			headers: headers(chatOwnerToken, chatKey),
			payload: { patientId: PATIENT_CHAT_OK_ID, message: "Диагноз: кариес зуба 36" },
		});
		assert.equal(secrecyRes.statusCode, 422, secrecyRes.body);
		assert.equal(readErrorField(secrecyRes.body, "error"), "MedicalSecrecyViolationError");
		assert.ok(Array.isArray(readErrorField(secrecyRes.body, "detectedTerms")));
		assert.equal(await countIdempotencyKeyRows(ORG_CHAT_ID, chatKey), 0);

		const quotasAfterFailures = await withTenantReadCtx(ORG_CHAT_ID, (tx) =>
			tx
				.select({ id: uisSmsChatQuotas.id })
				.from(uisSmsChatQuotas)
				.where(eq(uisSmsChatQuotas.organizationId, ORG_CHAT_ID)),
		);
		assert.equal(
			quotasAfterFailures.length,
			0,
			"Failed SMS mutations must roll back pre-inserted uis_sms_chat_quotas row",
		);

		const okRes = await app.inject({
			method: "POST",
			url: "/api/chat/sms/send",
			headers: headers(chatOwnerToken, chatKey),
			payload: {
				patientId: PATIENT_CHAT_OK_ID,
				message: "Ждём вас на визит завтра в 14:00.",
			},
		});
		assert.equal(okRes.statusCode, 200, okRes.body);

		const [quotasAfterOk, outboxRows, eventRows] = await withTenantReadCtx(
			ORG_CHAT_ID,
			async (tx) => [
				await tx
					.select({ smsSentCount: uisSmsChatQuotas.smsSentCount })
					.from(uisSmsChatQuotas)
					.where(eq(uisSmsChatQuotas.organizationId, ORG_CHAT_ID)),
				await tx
					.select({ id: communicationOutbox.id })
					.from(communicationOutbox)
					.where(eq(communicationOutbox.organizationId, ORG_CHAT_ID)),
				await tx
					.select({ id: communicationEvents.id })
					.from(communicationEvents)
					.where(eq(communicationEvents.organizationId, ORG_CHAT_ID)),
			],
		);
		assert.equal(quotasAfterOk[0]?.smsSentCount, 1);
		assert.equal(outboxRows.length, 1);
		assert.equal(eventRows.length, 1);
	});

	it("7. consents/index.ts & reclamationRoutes.ts enforce 401 StaffAuthRequired on bare clinicToken, clear idempotency_keys on pre-write 400/404/409, and replay cleanly", async () => {
		const consentKey = crypto.randomUUID();
		const consentBareClinicRes = await app.inject({
			method: "POST",
			url: `/api/patients/${PATIENT_ID}/consents`,
			headers: headers(clinicToken, consentKey),
			payload: { kind: "informed_consent", signatureSvg: SVG_VALID },
		});
		assert.equal(consentBareClinicRes.statusCode, 401, consentBareClinicRes.body);
		assert.equal(readErrorField(consentBareClinicRes.body, "error"), "StaffAuthRequired");
		assert.equal(await countIdempotencyKeyRows(ORG_ID, consentKey), 0);

		const badPatRes = await app.inject({
			method: "POST",
			url: "/api/patients/not-a-uuid/consents",
			headers: headers(doctorToken, consentKey),
			payload: { kind: "informed_consent", signatureSvg: SVG_VALID },
		});
		assert.equal(badPatRes.statusCode, 400, badPatRes.body);
		assert.equal(await countIdempotencyKeyRows(ORG_ID, consentKey), 0);

		const unsafeSvgRes = await app.inject({
			method: "POST",
			url: `/api/patients/${PATIENT_ID}/consents`,
			headers: headers(doctorToken, consentKey),
			payload: { kind: "informed_consent", signatureSvg: SVG_UNSAFE },
		});
		assert.equal(unsafeSvgRes.statusCode, 400, unsafeSvgRes.body);
		assert.equal(await countIdempotencyKeyRows(ORG_ID, consentKey), 0);

		const alreadySignedRes = await app.inject({
			method: "POST",
			url: `/api/patients/${PATIENT_ID}/consents`,
			headers: headers(doctorToken, consentKey),
			payload: {
				documentId: SIGNED_DOC_ID,
				kind: "informed_consent",
				signatureSvg: SVG_VALID,
			},
		});
		assert.equal(alreadySignedRes.statusCode, 409, alreadySignedRes.body);
		assert.equal(readErrorField(alreadySignedRes.body, "error"), "DocumentAlreadySigned");
		assert.equal(await countIdempotencyKeyRows(ORG_ID, consentKey), 0);

		const consentOkRes = await app.inject({
			method: "POST",
			url: `/api/patients/${PATIENT_ID}/consents`,
			headers: headers(doctorToken, consentKey),
			payload: { kind: "informed_consent", signatureSvg: SVG_VALID },
		});
		assert.equal(consentOkRes.statusCode, 201, consentOkRes.body);

		const postReclKey = crypto.randomUUID();
		const reclBadPat = await app.inject({
			method: "POST",
			url: "/api/patients/not-a-uuid/reclamations",
			headers: headers(ownerToken, postReclKey),
			payload: { complicationDetails: "Жалоба Б5", doctorId: DOCTOR_ID },
		});
		assert.equal(reclBadPat.statusCode, 400, reclBadPat.body);
		assert.equal(await countIdempotencyKeyRows(ORG_ID, postReclKey), 0);

		const reclEmpty = await app.inject({
			method: "POST",
			url: `/api/patients/${PATIENT_ID}/reclamations`,
			headers: headers(ownerToken, postReclKey),
			payload: { complicationDetails: "   ", doctorId: DOCTOR_ID },
		});
		assert.equal(reclEmpty.statusCode, 400, reclEmpty.body);
		assert.equal(await countIdempotencyKeyRows(ORG_ID, postReclKey), 0);

		// Bare clinicToken is rejected with 401 StaffAuthRequired (requireStaffToken: true, PATIENT_CLINIC_AUTH_OPTIONS)
		const reclNoDoc = await app.inject({
			method: "POST",
			url: `/api/patients/${PATIENT_ID}/reclamations`,
			headers: headers(clinicToken, postReclKey),
			payload: { complicationDetails: "Жалоба без врача" },
		});
		assert.equal(reclNoDoc.statusCode, 401, reclNoDoc.body);
		assert.equal(readErrorField(reclNoDoc.body, "error"), "StaffAuthRequired");
		assert.equal(await countIdempotencyKeyRows(ORG_ID, postReclKey), 0);

		const reclBadDoctorFk = await app.inject({
			method: "POST",
			url: `/api/patients/${PATIENT_ID}/reclamations`,
			headers: headers(ownerToken, postReclKey),
			payload: { complicationDetails: "Жалоба Б5", doctorId: MISSING_DOCTOR_ID },
		});
		assert.equal(reclBadDoctorFk.statusCode, 404, reclBadDoctorFk.body);
		assert.equal(readErrorField(reclBadDoctorFk.body, "error"), "DoctorNotFound");
		assert.equal(await countIdempotencyKeyRows(ORG_ID, postReclKey), 0);

		const reclOk = await app.inject({
			method: "POST",
			url: `/api/patients/${PATIENT_ID}/reclamations`,
			headers: headers(ownerToken, postReclKey),
			payload: { complicationDetails: "Жалоба Б5", doctorId: DOCTOR_ID },
		});
		assert.equal(reclOk.statusCode, 201, reclOk.body);
		const createdReclId = String(readErrorField(reclOk.body, "id"));

		const putReclKey = crypto.randomUUID();
		const putBadUuid = await app.inject({
			method: "PUT",
			url: `/api/patients/${PATIENT_ID}/reclamations/not-a-uuid`,
			headers: headers(ownerToken, putReclKey),
			payload: { status: "resolved" },
		});
		assert.equal(putBadUuid.statusCode, 400, putBadUuid.body);
		assert.equal(await countIdempotencyKeyRows(ORG_ID, putReclKey), 0);

		const putBadStatus = await app.inject({
			method: "PUT",
			url: `/api/patients/${PATIENT_ID}/reclamations/${createdReclId}`,
			headers: headers(ownerToken, putReclKey),
			payload: {},
		});
		assert.equal(putBadStatus.statusCode, 400, putBadStatus.body);
		assert.equal(await countIdempotencyKeyRows(ORG_ID, putReclKey), 0);

		const putMissing = await app.inject({
			method: "PUT",
			url: `/api/patients/${PATIENT_ID}/reclamations/${MISSING_ID}`,
			headers: headers(ownerToken, putReclKey),
			payload: { status: "resolved" },
		});
		assert.equal(putMissing.statusCode, 404, putMissing.body);
		assert.equal(readErrorField(putMissing.body, "error"), "PatientReclamationNotFound");
		assert.equal(await countIdempotencyKeyRows(ORG_ID, putReclKey), 0);

		const putOk = await app.inject({
			method: "PUT",
			url: `/api/patients/${PATIENT_ID}/reclamations/${createdReclId}`,
			headers: headers(ownerToken, putReclKey),
			payload: { status: "resolved" },
		});
		assert.equal(putOk.statusCode, 200, putOk.body);

		const delReclKey = crypto.randomUUID();
		const delHeaders = {
			authorization: `Bearer ${ownerToken}`,
			"idempotency-key": delReclKey,
		};
		const delBadUuid = await app.inject({
			method: "DELETE",
			url: `/api/patients/${PATIENT_ID}/reclamations/not-a-uuid`,
			headers: delHeaders,
		});
		assert.equal(delBadUuid.statusCode, 400, delBadUuid.body);
		assert.equal(readErrorField(delBadUuid.body, "error"), "PatientRouteValidationError");
		assert.equal(await countIdempotencyKeyRows(ORG_ID, delReclKey), 0);

		const delMissing = await app.inject({
			method: "DELETE",
			url: `/api/patients/${PATIENT_ID}/reclamations/${MISSING_ID}`,
			headers: delHeaders,
		});
		assert.equal(delMissing.statusCode, 404, delMissing.body);
		assert.equal(readErrorField(delMissing.body, "error"), "PatientReclamationNotFound");
		assert.equal(await countIdempotencyKeyRows(ORG_ID, delReclKey), 0);

		const delOk = await app.inject({
			method: "DELETE",
			url: `/api/patients/${PATIENT_ID}/reclamations/${createdReclId}`,
			headers: delHeaders,
		});
		assert.equal(delOk.statusCode, 200, delOk.body);

		const remaining = await withTenantReadCtx(ORG_ID, (tx) =>
			tx
				.select({ id: patientReclamations.id })
				.from(patientReclamations)
				.where(eq(patientReclamations.organizationId, ORG_ID)),
		);
		assert.equal(remaining.length, 0);
	});
});
