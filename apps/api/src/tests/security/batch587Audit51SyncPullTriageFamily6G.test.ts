/**
 * batch587Audit51SyncPullTriageFamily6G.test.ts
 *
 * Real PG18 FORCE RLS + Fastify integration tests for Batch587 (Audit51-RO P0/P1):
 * 1. GET /api/sync/pull:
 *    - bare pre-PIN clinic_token -> 401 SyncReplicationAuthRequired (both header & Bearer)
 *    - signed clinic_token with wrong tokenScope -> 401 SyncReplicationAuthRequired
 *    - signed clinic_token with tokenScope="sync_replicate" -> 200, explicit minimal patients/users projections
 *      (zero administrativeProfile/notes/passwordHash/pinCodeHash/phone/email on users)
 *    - active staffToken -> 200
 * 2. triageConversationsQuery & triageMessagesQuery:
 *    - Telegram & VK numeric senderId matching last 10 digits of patient phone NEVER links to patient/lead
 *    - Telegram & VK with identical numeric senderId NEVER mix messages across channels
 *    - WhatsApp matches strictly by full E.164 when count === 1 (ambiguous duplicate phones do NOT auto-link)
 * 3. GET /api/settings/preferences & uiPreferencesQueries:
 *    - pre-PIN bare clinic_token -> { preferences: null } (never leaks owner's settings)
 *    - getUiPreferencesFromDb(orgId, null) / unknown userId -> null
 *    - saveUiPreferencesInDb(orgId, prefs, null) -> rejects (fail-closed)
 *    - authenticated staff gets own preferences
 * 4. GET /api/dashboard/lounge-queue:
 *    - ?clinicId= isolates appointments strictly to chairs of that branch
 *    - unknown/foreign clinicId -> 404 ClinicNotFound
 *    - pre-PIN bare clinic_token masks phone -> null and replaces appointment UUID id with opaque slot-*
 * 5. canSpendFamilyWallet fail-closed (`wallet != payer != legalRepresentative`):
 *    - addFamilyMemberSchema defaults canSpendFamilyWallet = false
 *    - managePatientSchema (link_family) defaults canSpendFamilyWallet = false
 *    - executeAddFamilyMember defaults canSpendFamilyWallet = false
 *    - updatePatientInDb linking familyGroupId inserts patient_relationships with canSpendFamilyWallet = false
 *    - isPatientAdultInClinicTz returns false on null, invalid string, and rolled-over date (2000-02-30)
 *    - getDetailedPatientBalance: isLegalRepresentative=true without canSpendFamilyWallet=true -> canSpend=false;
 *      when family has null headPatientId/primaryPatientId -> never picks unrelated relRows[0]
 *    - PATCH /api/finance/family/permissions when family has no head/primary -> 400 MissingHead
 * 6. GET /api/patients/:patientId/portal:
 *    - !hasClinicalAccess (marketer/call_center_operator/accountant) receives minimal patient DTO
 *      with zero phone/email/passport/SNILS/INN/address/notes
 *    - clinical role (doctor) continues receiving full profile
 */

import { generateUuidV7 } from "@dental/shared";
import assert from "node:assert/strict";
import { after, before, describe, test } from "node:test";
import { eq } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import { managePatientSchema } from "../../ai/dentalTools/databaseModules/managePatientTool.js";
import {
	getUiPreferencesFromDb,
	saveUiPreferencesInDb,
} from "../../db/settings/uiPreferencesQueries.js";
import { updatePatientInDb } from "../../db/patientsQueryModules/patientSearchCore.js";
import {
	appointments,
	chairs,
	clinics,
	communicationEvents,
	crmLeads,
	familyGroups,
	messengerInboundEvents,
	organizations,
	patientRelationships,
	patients,
	users,
} from "../../db/schema.js";
import { getDetailedPatientBalance } from "../../routes/cashbox/balanceModules/balanceQueryService.js";
import { registerDashboardRoutes } from "../../routes/dashboard.js";
import { addFamilyMemberSchema } from "../../routes/family/familyFinanceTypes.js";
import {
	executeAddFamilyMember,
	isPatientAdultInClinicTz,
	registerFamilyGroupWriteRoutes,
} from "../../routes/family/familyGroupWriteRoutes.js";
import { fetchInboxConversations } from "../../routes/omnichannelBots/triageModules/triageConversationsQuery.js";
import { fetchInboxMessages } from "../../routes/omnichannelBots/triageModules/triageMessagesQuery.js";
import { registerPatientTimelineRoutes } from "../../routes/patients/timelineRoutes.js";
import { registerUiPreferencesRoutes } from "../../routes/settings/uiPreferencesRoutes.js";
import { registerSyncRoutes } from "../../routes/sync/index.js";
import {
	authTokenSecret,
	resetAuthSecretCacheForTests,
} from "../../security/authSecret.js";
import {
	CLINIC_TOKEN_HEADER,
	invalidateStaffSessionCache,
	STAFF_TOKEN_HEADER,
} from "../../security/identity.js";
import { issueStaffSession } from "../../security/staffSessionService.js";
import { signToken } from "../../utils/cryptoHelper.js";
import {
	fixtureUuid,
	purgeFixtureOrganizations,
	withFixtureTenant,
} from "../support/fixtureOrganizations.js";
import { createIdempotentTenantTestApp } from "../support/tenantTestApp.js";

const NS = `batch587-${Date.now()}-${process.pid}`;
const ORG_A = fixtureUuid(NS, 1);
const ORG_B = fixtureUuid(NS, 2);
const CLINIC_1 = fixtureUuid(NS, 3);
const CLINIC_2 = fixtureUuid(NS, 4);
const CLINIC_B = fixtureUuid(NS, 5);
const CHAIR_1 = fixtureUuid(NS, 6);
const CHAIR_2 = fixtureUuid(NS, 7);
const OWNER_A = fixtureUuid(NS, 10);
const DOCTOR_A = fixtureUuid(NS, 11);
const MARKETER_A = fixtureUuid(NS, 12);
const CALL_CENTER_A = fixtureUuid(NS, 13);
const ACCOUNTANT_A = fixtureUuid(NS, 14);
const PATIENT_1 = fixtureUuid(NS, 20);
const PATIENT_2 = fixtureUuid(NS, 21);
const PATIENT_3 = fixtureUuid(NS, 22);
const PATIENT_DUP_A = fixtureUuid(NS, 23);
const PATIENT_DUP_B = fixtureUuid(NS, 24);
const PATIENT_WA_UNIQ = fixtureUuid(NS, 25);
const PATIENT_UNLINKED_FAM = fixtureUuid(NS, 26);
const PATIENT_OUTSIDER = fixtureUuid(NS, 27);
const FAM_WITH_HEAD = fixtureUuid(NS, 30);
const FAM_NO_HEAD = fixtureUuid(NS, 31);
const FAM_FOR_PUT = fixtureUuid(NS, 32);
const APPT_C1 = fixtureUuid(NS, 40);
const APPT_C2 = fixtureUuid(NS, 41);
const LEAD_COLLISION = fixtureUuid(NS, 50);

const TEST_SECRET = "batch587-audit51-security-test-secret-".padEnd(48, "s");
const SHARED_SUFFIX_10 = "9105558701";
const PATIENT_1_PHONE = `+7${SHARED_SUFFIX_10}`;
const SHARED_DUP_PHONE = "+79105558709";
const UNIQ_WA_PHONE = "+79105558777";

function getTodayAtUtcOffset(): Date {
	const now = new Date();
	const d = new Date(now.getTime());
	d.setUTCHours(Math.min(20, Math.max(4, now.getUTCHours() + 1)), 15, 0, 0);
	return d;
}

describe("Batch587 Audit51-RO P0 Security & Privacy (PG18 FORCE RLS)", () => {
	const savedEnv = {
		NODE_ENV: process.env.NODE_ENV,
		AUTH_TOKEN_SECRET: process.env.AUTH_TOKEN_SECRET,
		DENTE_DEV_ALLOW_HEADER_ORG: process.env.DENTE_DEV_ALLOW_HEADER_ORG,
		DENTE_CLINICAL_ALLOW_UNGUARDED_READS: process.env.DENTE_CLINICAL_ALLOW_UNGUARDED_READS,
		DENTE_CLINICAL_ALLOW_UNGUARDED_MUTATIONS: process.env.DENTE_CLINICAL_ALLOW_UNGUARDED_MUTATIONS,
		DENTE_SYNC_REPLICATION_SECRET: process.env.DENTE_SYNC_REPLICATION_SECRET,
	};

	let app: FastifyInstance;
	let bareClinicTokenA = "";
	let wrongScopeTokenA = "";
	let syncReplicateTokenA = "";
	let ownerTokenA = "";
	let doctorTokenA = "";
	let marketerTokenA = "";
	let callCenterTokenA = "";
	let accountantTokenA = "";

	before(async () => {
		process.env.NODE_ENV = "test";
		process.env.AUTH_TOKEN_SECRET = TEST_SECRET;
		process.env.DENTE_DEV_ALLOW_HEADER_ORG = "0";
		process.env.DENTE_CLINICAL_ALLOW_UNGUARDED_READS = "0";
		process.env.DENTE_CLINICAL_ALLOW_UNGUARDED_MUTATIONS = "0";
		delete process.env.DENTE_SYNC_REPLICATION_SECRET;
		resetAuthSecretCacheForTests();

		const apptStart = getTodayAtUtcOffset();
		const apptEnd = new Date(apptStart.getTime() + 30 * 60_000);

		await withFixtureTenant(ORG_A, async (tx) => {
			await tx.insert(organizations).values({
				id: ORG_A,
				name: "Batch587 Org A",
				clinicMode: "network_clinic",
			});
			await tx.insert(clinics).values([
				{
					id: CLINIC_1,
					organizationId: ORG_A,
					name: "Филиал Один B587",
					phone: "+74951110001",
					timezone: "UTC",
				},
				{
					id: CLINIC_2,
					organizationId: ORG_A,
					name: "Филиал Два B587",
					phone: "+74951110002",
					timezone: "UTC",
				},
			]);
			await tx.insert(chairs).values([
				{ id: CHAIR_1, organizationId: ORG_A, clinicId: CLINIC_1, name: "Кабинет 1 (Ф1)", isActive: true },
				{ id: CHAIR_2, organizationId: ORG_A, clinicId: CLINIC_2, name: "Кабинет 2 (Ф2)", isActive: true },
			]);
			await tx.insert(users).values([
				{
					id: OWNER_A,
					organizationId: ORG_A,
					fullName: "Владелец B587",
					role: "owner",
					phone: "+79990005870",
					email: "owner-b587@dente.local",
					passwordHash: "secret-password-hash-b587",
					pinCodeHash: "secret-pin-hash-b587",
					uiPreferences: { selectedWorkspaceRole: "owner", scheduleDateFilter: "2026-06-01", version: 1, savedAt: "2026-06-01T10:00:00.000Z" },
					isActive: true,
				},
				{
					id: DOCTOR_A,
					organizationId: ORG_A,
					fullName: "Докторов Сергей Иванович",
					role: "doctor",
					isActive: true,
					isMedicalWorker: true,
				},
				{
					id: MARKETER_A,
					organizationId: ORG_A,
					fullName: "Маркетолог B587",
					role: "marketer",
					isActive: true,
					isMedicalWorker: false,
				},
				{
					id: CALL_CENTER_A,
					organizationId: ORG_A,
					fullName: "Оператор B587",
					role: "call_center_operator",
					isActive: true,
					isMedicalWorker: false,
				},
				{
					id: ACCOUNTANT_A,
					organizationId: ORG_A,
					fullName: "Бухгалтер B587",
					role: "accountant",
					isActive: true,
					isMedicalWorker: false,
				},
			]);

			await tx.insert(familyGroups).values([
				{
					id: FAM_WITH_HEAD,
					organizationId: ORG_A,
					name: "Семья B587 С Главой",
					headPatientId: PATIENT_1,
					primaryPatientId: PATIENT_1,
					balance: "5000.00",
					balanceKopecks: 500_000n,
				},
				{
					id: FAM_NO_HEAD,
					organizationId: ORG_A,
					name: "Семья B587 Без Главы",
					headPatientId: null,
					primaryPatientId: null,
					balance: "9000.00",
					balanceKopecks: 900_000n,
				},
				{
					id: FAM_FOR_PUT,
					organizationId: ORG_A,
					name: "Семья B587 Для PUT",
					headPatientId: PATIENT_1,
					primaryPatientId: PATIENT_1,
					balance: "3000.00",
					balanceKopecks: 300_000n,
				},
			]);

			await tx.insert(patients).values([
				{
					id: PATIENT_1,
					organizationId: ORG_A,
					fullName: "Пациентов Секрет Первый",
					birthDate: "1990-05-10",
					phone: PATIENT_1_PHONE,
					email: "secret-pat1@dente.local",
					notes: "Секретная клиническая заметка B587",
					familyGroupId: FAM_WITH_HEAD,
					administrativeProfile: {
						passportSeries: "4501",
						passportNumber: "123456",
						snils: "123-456-789 01",
						inn: "770123456789",
						address: "г. Москва, ул. Тестовая, д. 1",
					},
					status: "active",
				},
				{
					id: PATIENT_2,
					organizationId: ORG_A,
					fullName: "Представитель Второй B587",
					birthDate: "1988-02-02",
					familyGroupId: FAM_WITH_HEAD,
					status: "active",
				},
				{
					id: PATIENT_3,
					organizationId: ORG_A,
					fullName: "Член Без Главы B587",
					birthDate: "1985-03-03",
					familyGroupId: FAM_NO_HEAD,
					status: "active",
				},
				{
					id: PATIENT_DUP_A,
					organizationId: ORG_A,
					fullName: "Дубль WA Один",
					phone: SHARED_DUP_PHONE,
					status: "active",
				},
				{
					id: PATIENT_DUP_B,
					organizationId: ORG_A,
					fullName: "Дубль WA Два",
					phone: SHARED_DUP_PHONE,
					status: "active",
				},
				{
					id: PATIENT_WA_UNIQ,
					organizationId: ORG_A,
					fullName: "Уникальный WA Пациент",
					phone: UNIQ_WA_PHONE,
					status: "active",
				},
				{
					id: PATIENT_UNLINKED_FAM,
					organizationId: ORG_A,
					fullName: "Новый Член Для PUT",
					birthDate: "1995-07-07",
					status: "active",
				},
				{
					id: PATIENT_OUTSIDER,
					organizationId: ORG_A,
					fullName: "Посторонний Кредитор B587",
					birthDate: "1980-08-08",
					status: "active",
				},
			]);

			// Legal rep WITHOUT canSpendFamilyWallet MUST NOT spend family wallet
			await tx.insert(patientRelationships).values([
				{
					organizationId: ORG_A,
					patientId: PATIENT_1,
					relatedPatientId: PATIENT_2,
					relationshipType: "parent",
					isLegalRepresentative: true,
					canSpendFamilyWallet: false,
				},
				// Unrelated relationship with spendLimitKopecks for PATIENT_3 in a headless family
				{
					organizationId: ORG_A,
					patientId: PATIENT_OUTSIDER,
					relatedPatientId: PATIENT_3,
					relationshipType: "guardian",
					canSpendFamilyWallet: true,
					spendLimitKopecks: 777_00n,
				},
			]);

			await tx.insert(crmLeads).values({
				id: LEAD_COLLISION,
				organizationId: ORG_A,
				name: "Лид Коллизия B587",
				patientName: "Лид Коллизия B587",
				phone: PATIENT_1_PHONE,
				source: "phone",
				status: "new",
			});

			// TG and VK share the exact same numeric senderId matching last 10 digits of PATIENT_1_PHONE
			await tx.insert(messengerInboundEvents).values([
				{
					organizationId: ORG_A,
					channel: "telegram",
					externalChatId: SHARED_SUFFIX_10,
					externalId: "tg-b587-1",
					eventKind: "message",
					messageText: "Сообщение ТОЛЬКО из Telegram",
				},
				{
					organizationId: ORG_A,
					channel: "telegram",
					externalChatId: PATIENT_1_PHONE.slice(1),
					externalId: "tg-b587-full11",
					eventKind: "message",
					messageText: "TG с 11-значным ID равным телефону пациента",
				},
				{
					organizationId: ORG_A,
					channel: "vk",
					externalChatId: SHARED_SUFFIX_10,
					externalId: "vk-b587-1",
					eventKind: "message",
					messageText: "Сообщение ТОЛЬКО из VK",
				},
				{
					organizationId: ORG_A,
					channel: "whatsapp",
					externalChatId: SHARED_DUP_PHONE,
					externalId: "wa-b587-dup",
					eventKind: "message",
					messageText: "WA дубль номера",
				},
				{
					organizationId: ORG_A,
					channel: "whatsapp",
					externalChatId: UNIQ_WA_PHONE,
					externalId: "wa-b587-uniq",
					eventKind: "message",
					messageText: "WA уникальный номер",
				},
			]);

			await tx.insert(communicationEvents).values({
				organizationId: ORG_A,
				patientId: PATIENT_1,
				channel: "telegram",
				direction: "outbound",
				status: "sent",
				message: "СЕКРЕТНАЯ ИСТОРИЯ ПАЦИЕНТА 1",
			});

			await tx.insert(appointments).values([
				{
					id: APPT_C1,
					organizationId: ORG_A,
					chairId: CHAIR_1,
					doctorUserId: DOCTOR_A,
					patientId: PATIENT_1,
					status: "arrived",
					startsAt: apptStart,
					endsAt: apptEnd,
				},
				{
					id: APPT_C2,
					organizationId: ORG_A,
					chairId: CHAIR_2,
					doctorUserId: DOCTOR_A,
					patientId: PATIENT_2,
					status: "in_treatment",
					startsAt: new Date(apptEnd.getTime() + 15 * 60_000),
					endsAt: new Date(apptEnd.getTime() + 45 * 60_000),
				},
			]);
		});

		await withFixtureTenant(ORG_B, async (tx) => {
			await tx.insert(organizations).values({
				id: ORG_B,
				name: "Batch587 Foreign Org B",
				clinicMode: "small_clinic",
			});
			await tx.insert(clinics).values({
				id: CLINIC_B,
				organizationId: ORG_B,
				name: "Чужой Филиал B",
				phone: "+74959999999",
				timezone: "UTC",
			});
		});

		const secret = authTokenSecret();
		bareClinicTokenA = signToken({ organizationId: ORG_A, role: "clinic" }, secret, 3600);
		wrongScopeTokenA = signToken(
			{ organizationId: ORG_A, role: "clinic", tokenScope: "kiosk_display" },
			secret,
			3600,
		);
		syncReplicateTokenA = signToken(
			{ organizationId: ORG_A, role: "clinic", tokenScope: "sync_replicate" },
			secret,
			3600,
		);

		ownerTokenA = (
			await issueStaffSession({
				organizationId: ORG_A,
				user: { id: OWNER_A, fullName: "Владелец B587", role: "owner" },
			})
		).staffToken;
		doctorTokenA = (
			await issueStaffSession({
				organizationId: ORG_A,
				user: { id: DOCTOR_A, fullName: "Докторов Сергей Иванович", role: "doctor" },
			})
		).staffToken;
		marketerTokenA = (
			await issueStaffSession({
				organizationId: ORG_A,
				user: { id: MARKETER_A, fullName: "Маркетолог B587", role: "marketer" },
			})
		).staffToken;
		callCenterTokenA = (
			await issueStaffSession({
				organizationId: ORG_A,
				user: { id: CALL_CENTER_A, fullName: "Оператор B587", role: "call_center_operator" },
			})
		).staffToken;
		accountantTokenA = (
			await issueStaffSession({
				organizationId: ORG_A,
				user: { id: ACCOUNTANT_A, fullName: "Бухгалтер B587", role: "accountant" },
			})
		).staffToken;

		app = await createIdempotentTenantTestApp();
		await registerSyncRoutes(app);
		registerUiPreferencesRoutes(app);
		await registerDashboardRoutes(app);
		registerFamilyGroupWriteRoutes(app);
		registerPatientTimelineRoutes(app);
		await app.ready();
	});

	after(async () => {
		for (const uid of [OWNER_A, DOCTOR_A, MARKETER_A, CALL_CENTER_A, ACCOUNTANT_A]) {
			invalidateStaffSessionCache(uid, ORG_A);
		}
		await app?.close();
		await purgeFixtureOrganizations([ORG_A, ORG_B]);
		for (const [key, val] of Object.entries(savedEnv)) {
			if (val === undefined) Reflect.deleteProperty(process.env, key);
			else process.env[key] = val;
		}
		resetAuthSecretCacheForTests();
	});

	test("1. GET /api/sync/pull blocks bare clinic_token and wrong tokenScope, allows sync_replicate & staffToken with minimal projections", async () => {
		for (const [label, headers] of [
			["bare header", { [CLINIC_TOKEN_HEADER]: bareClinicTokenA }],
			["bare bearer", { authorization: `Bearer ${bareClinicTokenA}` }],
			["wrong scope", { [CLINIC_TOKEN_HEADER]: wrongScopeTokenA }],
		] as const) {
			const res = await app.inject({
				method: "GET",
				url: "/api/sync/pull",
				headers,
			});
			assert.equal(res.statusCode, 401, `[${label}] expected 401, got ${res.statusCode}: ${res.body}`);
			assert.equal(res.json<{ error: string }>().error, "SyncReplicationAuthRequired");
			assert.equal(res.body.includes("Пациентов Секрет Первый"), false);
		}

		// Valid scoped replication token succeeds with stripped sensitive columns
		const scopedRes = await app.inject({
			method: "GET",
			url: "/api/sync/pull",
			headers: { [CLINIC_TOKEN_HEADER]: syncReplicateTokenA },
		});
		assert.equal(scopedRes.statusCode, 200, scopedRes.body);
		assert.equal(scopedRes.body.includes("secret-password-hash-b587"), false);
		assert.equal(scopedRes.body.includes("secret-pin-hash-b587"), false);
		assert.equal(scopedRes.body.includes("owner-b587@dente.local"), false);
		assert.equal(scopedRes.body.includes("+79990005870"), false);
		assert.equal(scopedRes.body.includes("123-456-789 01"), false);
		assert.equal(scopedRes.body.includes("770123456789"), false);
		assert.equal(scopedRes.body.includes("4501"), false);
		assert.equal(scopedRes.body.includes("Секретная клиническая заметка B587"), false);

		const scopedBody = scopedRes.json<{
			patients: Array<Record<string, unknown>>;
			users: Array<Record<string, unknown>>;
		}>();
		const pat1 = scopedBody.patients.find((p) => p.id === PATIENT_1);
		assert.ok(pat1);
		assert.equal("administrativeProfile" in pat1, false);
		assert.equal("notes" in pat1, false);

		const ownerUser = scopedBody.users.find((u) => u.id === OWNER_A);
		assert.ok(ownerUser);
		assert.equal("phone" in ownerUser, false);
		assert.equal("email" in ownerUser, false);
		assert.equal("passwordHash" in ownerUser, false);
		assert.equal("pinCodeHash" in ownerUser, false);

		// Active staff session also succeeds
		const staffRes = await app.inject({
			method: "GET",
			url: "/api/sync/pull",
			headers: {
				[CLINIC_TOKEN_HEADER]: bareClinicTokenA,
				[STAFF_TOKEN_HEADER]: doctorTokenA,
			},
		});
		assert.equal(staffRes.statusCode, 200, staffRes.body);

		// When DENTE_SYNC_REPLICATION_SECRET is set, scoped JWT without header secret fails closed
		process.env.DENTE_SYNC_REPLICATION_SECRET = "sync-bridge-secret-b587-strong";
		try {
			const missingSecretRes = await app.inject({
				method: "GET",
				url: "/api/sync/pull",
				headers: { [CLINIC_TOKEN_HEADER]: syncReplicateTokenA },
			});
			assert.equal(missingSecretRes.statusCode, 401);
			assert.equal(missingSecretRes.json<{ error: string }>().error, "SyncReplicationSecretRequired");

			const validSecretRes = await app.inject({
				method: "GET",
				url: "/api/sync/pull",
				headers: {
					[CLINIC_TOKEN_HEADER]: syncReplicateTokenA,
					"x-dente-sync-replication-secret": "sync-bridge-secret-b587-strong",
				},
			});
			assert.equal(validSecretRes.statusCode, 200);
		} finally {
			delete process.env.DENTE_SYNC_REPLICATION_SECRET;
		}
	});

	test("2. triageConversationsQuery & triageMessagesQuery block TG/VK slice(-10) leaks and channel mixing, match WhatsApp strictly on unique E.164", async () => {
		const inbox = await fetchInboxConversations(ORG_A);
		const tgConv = inbox.conversations.find((c) => c.channel === "telegram" && c.senderId === SHARED_SUFFIX_10);
		const vkConv = inbox.conversations.find((c) => c.channel === "vk" && c.senderId === SHARED_SUFFIX_10);
		const waDupConv = inbox.conversations.find((c) => c.channel === "whatsapp" && c.senderId === SHARED_DUP_PHONE);
		const waUniqConv = inbox.conversations.find((c) => c.channel === "whatsapp" && c.senderId === UNIQ_WA_PHONE);

		assert.ok(tgConv);
		assert.equal(tgConv.patientId, null, "Telegram numeric senderId must NOT match patient phone by slice(-10)");
		assert.equal(tgConv.leadId, null, "Telegram numeric senderId must NOT match lead phone by slice(-10)");
		assert.equal(tgConv.phone, null);

		const tgFull11Conv = inbox.conversations.find(
			(c) => c.channel === "telegram" && c.senderId === PATIENT_1_PHONE.slice(1),
		);
		assert.ok(tgFull11Conv);
		assert.equal(tgFull11Conv.patientId, null, "Telegram 11-digit senderId equal to full phone must NOT link");
		assert.equal(tgFull11Conv.leadId, null, "Telegram 11-digit senderId equal to full phone must NOT link lead");
		assert.equal(tgFull11Conv.phone, null);

		const tgFull11Msgs = await fetchInboxMessages(ORG_A, PATIENT_1_PHONE.slice(1), "telegram");
		assert.equal(tgFull11Msgs.patient, null, "fetchInboxMessages must NOT link Telegram senderId by full phone");

		assert.ok(vkConv);
		assert.equal(vkConv.patientId, null, "VK numeric senderId must NOT match patient phone by slice(-10)");
		assert.equal(vkConv.leadId, null);

		assert.ok(waDupConv);
		assert.equal(waDupConv.patientId, null, "Ambiguous duplicate WhatsApp E.164 phone must NOT auto-link");

		assert.ok(waUniqConv);
		assert.equal(waUniqConv.patientId, PATIENT_WA_UNIQ, "Unique WhatsApp E.164 phone must match");

		// Messages MUST NOT mix TG and VK with the same senderId and MUST NOT leak PATIENT_1 outbound history
		const tgMsgs = await fetchInboxMessages(ORG_A, SHARED_SUFFIX_10, "telegram");
		assert.equal(tgMsgs.patient, null);
		assert.deepEqual(
			tgMsgs.messages.map((m) => m.text),
			["Сообщение ТОЛЬКО из Telegram"],
		);

		const vkMsgs = await fetchInboxMessages(ORG_A, SHARED_SUFFIX_10, "vk");
		assert.equal(vkMsgs.patient, null);
		assert.deepEqual(
			vkMsgs.messages.map((m) => m.text),
			["Сообщение ТОЛЬКО из VK"],
		);

		const waDupMsgs = await fetchInboxMessages(ORG_A, SHARED_DUP_PHONE, "whatsapp");
		assert.equal(waDupMsgs.patient, null);

		const waUniqMsgs = await fetchInboxMessages(ORG_A, UNIQ_WA_PHONE, "whatsapp");
		assert.equal(waUniqMsgs.patient?.id, PATIENT_WA_UNIQ);
	});

	test("3. GET /api/settings/preferences & uiPreferencesQueries fail closed without userId (never leak owner settings)", async () => {
		const prePinRes = await app.inject({
			method: "GET",
			url: "/api/settings/preferences",
			headers: { [CLINIC_TOKEN_HEADER]: bareClinicTokenA },
		});
		assert.equal(prePinRes.statusCode, 200, prePinRes.body);
		assert.deepEqual(prePinRes.json(), { preferences: null });

		assert.equal(await getUiPreferencesFromDb(ORG_A, null), null);
		assert.equal(await getUiPreferencesFromDb(ORG_A, generateUuidV7()), null);

		await assert.rejects(
			() =>
				saveUiPreferencesInDb(
					ORG_A,
					{ theme: "light", version: 1, savedAt: "2026-06-02T10:00:00.000Z" },
					null,
				),
			/пользователь/i,
		);

		const ownerRes = await app.inject({
			method: "GET",
			url: "/api/settings/preferences",
			headers: {
				[CLINIC_TOKEN_HEADER]: bareClinicTokenA,
				[STAFF_TOKEN_HEADER]: ownerTokenA,
			},
		});
		assert.equal(ownerRes.statusCode, 200, ownerRes.body);
		const ownerBody = ownerRes.json<{
			preferences: { selectedWorkspaceRole?: string; scheduleDateFilter?: string } | null;
		}>();
		assert.ok(ownerBody.preferences, `Expected owner preferences, got ${ownerRes.body}`);
		assert.equal(ownerBody.preferences.selectedWorkspaceRole, "owner");
		assert.equal(ownerBody.preferences.scheduleDateFilter, "2026-06-01");
	});

	test("4. GET /api/dashboard/lounge-queue isolates branches by ?clinicId= and redacts phone/UUIDs pre-PIN", async () => {
		const c1PrePin = await app.inject({
			method: "GET",
			url: `/api/dashboard/lounge-queue?clinicId=${CLINIC_1}`,
			headers: { [CLINIC_TOKEN_HEADER]: bareClinicTokenA },
		});
		assert.equal(c1PrePin.statusCode, 200, c1PrePin.body);
		const c1Body = c1PrePin.json<{ clinic: { name: string; phone: string | null }; items: Array<{ id: string }> }>();
		assert.equal(c1Body.clinic.name, "Филиал Один B587");
		assert.equal(c1Body.clinic.phone, null, "Pre-PIN clinic_token must not expose branch phone");
		assert.equal(c1Body.items.length, 1);
		assert.equal(c1PrePin.body.includes(APPT_C1), false, "Pre-PIN clinic_token must not expose appointment UUID");
		assert.equal(c1PrePin.body.includes(APPT_C2), false, "Branch 1 queue must not leak Branch 2");
		assert.ok(c1Body.items[0]?.id.startsWith("slot-1-"));

		const c2Staff = await app.inject({
			method: "GET",
			url: `/api/dashboard/lounge-queue?clinicId=${CLINIC_2}`,
			headers: {
				[CLINIC_TOKEN_HEADER]: bareClinicTokenA,
				[STAFF_TOKEN_HEADER]: doctorTokenA,
			},
		});
		assert.equal(c2Staff.statusCode, 200, c2Staff.body);
		const c2Body = c2Staff.json<{ clinic: { name: string; phone: string | null }; items: Array<{ id: string }> }>();
		assert.equal(c2Body.clinic.name, "Филиал Два B587");
		assert.equal(c2Body.clinic.phone, "+74951110002");
		assert.deepEqual(c2Body.items.map((i) => i.id), [APPT_C2]);

		const foreignClinicRes = await app.inject({
			method: "GET",
			url: `/api/dashboard/lounge-queue?clinicId=${CLINIC_B}`,
			headers: { [CLINIC_TOKEN_HEADER]: bareClinicTokenA },
		});
		assert.equal(foreignClinicRes.statusCode, 404);
		assert.equal(foreignClinicRes.json<{ error: string }>().error, "ClinicNotFound");
	});

	test("5. canSpendFamilyWallet defaults to false everywhere, adult check fails closed, balanceQueryService & PATCH /permissions enforce strict wallet separation", async () => {
		// Schema defaults
		assert.equal(addFamilyMemberSchema.parse({ patientId: PATIENT_2 }).canSpendFamilyWallet, false);
		const linkParsed = managePatientSchema.parse({
			action: "link_family",
			patientId: PATIENT_1,
			relatedPatientId: PATIENT_2,
		});
		assert.equal(linkParsed.action, "link_family");
		if (linkParsed.action === "link_family") {
			assert.equal(linkParsed.canSpendFamilyWallet, false);
		}

		// Adult check fails closed on null / invalid / overflow calendar dates
		const now = new Date("2026-12-31T21:30:00.000Z");
		assert.equal(isPatientAdultInClinicTz(null, "Europe/Moscow", now), false);
		assert.equal(isPatientAdultInClinicTz(undefined, "Europe/Moscow", now), false);
		assert.equal(isPatientAdultInClinicTz("invalid-date", "Europe/Moscow", now), false);
		assert.equal(isPatientAdultInClinicTz("2000-02-30", "Europe/Moscow", now), false);
		assert.equal(isPatientAdultInClinicTz("2000-02-29", "Europe/Moscow", now), true);

		// balanceQueryService: isLegalRepresentative=true with canSpendFamilyWallet=false -> canSpend=false
		await withFixtureTenant(ORG_A, async (tx) => {
			const balLegalRep = await getDetailedPatientBalance(tx, ORG_A, PATIENT_2);
			assert.ok(balLegalRep);
			assert.equal(balLegalRep.familyWallet.canSpend, false);
			assert.equal(balLegalRep.familyWallet.availableToPatientKopecks, 0);

			// Headless family must NOT pick unrelated outsider relRows[0]
			const balNoHead = await getDetailedPatientBalance(tx, ORG_A, PATIENT_3);
			assert.ok(balNoHead);
			assert.equal(balNoHead.familyWallet.canSpend, false);
			assert.equal(balNoHead.familyWallet.spendLimitKopecks, null);
			assert.equal(balNoHead.familyWallet.availableToPatientKopecks, 0);

			// executeAddFamilyMember default = false
			const addRes = await executeAddFamilyMember({
				organizationId: ORG_A,
				familyGroupId: FAM_WITH_HEAD,
				patientId: PATIENT_OUTSIDER,
				txClient: tx,
			});
			assert.equal(addRes.success, true);
			if (addRes.success) {
				assert.equal(addRes.body.canSpendFamilyWallet, false);
			}
			const [addedRel] = await tx
				.select({ canSpendFamilyWallet: patientRelationships.canSpendFamilyWallet })
				.from(patientRelationships)
				.where(eq(patientRelationships.relatedPatientId, PATIENT_OUTSIDER));
			assert.equal(addedRel?.canSpendFamilyWallet, false);
		});

		// updatePatientInDb familyGroupId link inserts canSpendFamilyWallet=false
		await updatePatientInDb(ORG_A, PATIENT_UNLINKED_FAM, { familyGroupId: FAM_FOR_PUT });
		await withFixtureTenant(ORG_A, async (tx) => {
			const [rel] = await tx
				.select({ canSpendFamilyWallet: patientRelationships.canSpendFamilyWallet })
				.from(patientRelationships)
				.where(eq(patientRelationships.relatedPatientId, PATIENT_UNLINKED_FAM));
			assert.ok(rel);
			assert.equal(rel.canSpendFamilyWallet, false);
		});

		// PATCH /api/finance/family/permissions on headless family -> 400 MissingHead
		const noHeadRes = await app.inject({
			method: "PATCH",
			url: "/api/finance/family/permissions",
			headers: {
				[CLINIC_TOKEN_HEADER]: bareClinicTokenA,
				[STAFF_TOKEN_HEADER]: ownerTokenA,
				"idempotency-key": generateUuidV7(),
			},
			payload: {
				familyGroupId: FAM_NO_HEAD,
				patientId: PATIENT_OUTSIDER,
				memberId: PATIENT_3,
				canSpendFamilyWallet: true,
			},
		});
		assert.equal(noHeadRes.statusCode, 400, noHeadRes.body);
		assert.equal(noHeadRes.json<{ error: string }>().error, "MissingHead");
	});

	test("6. GET /api/patients/:patientId/portal returns minimal DTO without PII/passport/SNILS/INN for non-clinical roles", async () => {
		for (const [roleLabel, token] of [
			["marketer", marketerTokenA],
			["call_center_operator", callCenterTokenA],
			["accountant", accountantTokenA],
		] as const) {
			const res = await app.inject({
				method: "GET",
				url: `/api/patients/${PATIENT_1}/portal`,
				headers: {
					[CLINIC_TOKEN_HEADER]: bareClinicTokenA,
					[STAFF_TOKEN_HEADER]: token,
				},
			});
			assert.equal(res.statusCode, 200, `[${roleLabel}] ${res.body}`);
			for (const forbidden of [
				PATIENT_1_PHONE,
				"secret-pat1@dente.local",
				"4501",
				"123456",
				"123-456-789 01",
				"770123456789",
				"ул. Тестовая",
				"Секретная клиническая заметка B587",
			]) {
				assert.equal(res.body.includes(forbidden), false, `[${roleLabel}] leaked ${forbidden}`);
			}
			const pat = res.json<{ patient: Record<string, unknown> }>().patient;
			assert.deepEqual(
				Object.keys(pat).sort(),
				["birthDate", "familyGroupId", "fullName", "homeClinicId", "id", "organizationId", "status"],
			);
		}

		// Clinical doctor still sees full patient data (minus internal notes)
		const docRes = await app.inject({
			method: "GET",
			url: `/api/patients/${PATIENT_1}/portal`,
			headers: {
				[CLINIC_TOKEN_HEADER]: bareClinicTokenA,
				[STAFF_TOKEN_HEADER]: doctorTokenA,
			},
		});
		assert.equal(docRes.statusCode, 200, docRes.body);
		assert.equal(docRes.json<{ patient: { phone: string | null } }>().patient.phone, PATIENT_1_PHONE);
	});
});
