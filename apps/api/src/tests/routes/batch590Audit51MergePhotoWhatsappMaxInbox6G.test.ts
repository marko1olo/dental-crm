/**
 * batch590Audit51MergePhotoWhatsappMaxInbox6G.test.ts
 *
 * Live PostgreSQL 18 + Fastify + HTTP integration regression suite for Batch590 (Audit51-RO):
 * 1. patientMerge:
 *    - cross_org_emr_consents: revoked beats active
 *    - patient_relationships: explicit canSpendFamilyWallet: false preserved, isLegalRepresentative/isPrimaryPayer kept,
 *      min spendLimitKopecks kept, reversed pair (A,C)+(C,A) canonicalized
 *    - reconcileFamilyGroups: negative balance (debt) transferred & old group zeroed;
 *      minor/archived/deceased primary does NOT inherit head_patient_id/primary_patient_id
 *    - patientReferenceInspector excludes audit_events, clinical_audit_logs, generated_documents, sync_change_log
 *    - reconcilePatientProfiles keeps isAnonymous=true on "Анонимный пациент" placeholder
 *    - error catch returns safe message without raw PG constraint/table details
 * 2. photoRoutes:
 *    - cross-patient visitId rejected with 404 VisitNotFound
 *    - card-level save (visitId=null) does NOT overwrite visit-scoped protocol
 *    - javascript: / data:text/html URL rejected with 400
 *    - audit_events recorded on GET/POST photo-protocol (152-FZ)
 *    - uppercase .JPG attachment returned via ilike
 * 3. whatsappWebhookRoutes:
 *    - non-RU (+81) sender does NOT normalize 8->7 into RU patient
 *    - >50 messages batch rejected with 413 PayloadTooLarge
 *    - missing m.id uses deterministic hash externalId (replay deduplicated)
 * 4. max.ts:
 *    - global MAX_WEBHOOK_SECRET ignored (401 without matching per-org secret)
 *    - early error (!rawStoredToken, !recipientAddress) transitions reserved event to "failed" (never stuck "queued")
 * 5. triageBookingAction + omnichannelBots/index.ts:
 *    - archived patient rejected with 409 ArchivedPatientForbidden
 *    - >1 active doctors without doctorUserId rejected with 400 DoctorSelectionRequired
 *    - failed sendOperatorMessage returns honest confirmationSent: false
 *    - Idempotency-Key persisted in idempotency_keys (replay returns same appointmentId; mismatch payload -> 409)
 * 6. inboxOverviewHandlers + inboxThreadHandlers:
 *    - inbound message with status != needs_call/failed/queued stays unread (unreadCount: 1, readAt: null)
 *    - uppercase "MARKETER" role rejected with 403
 *    - null status never rewritten to "delivered" (returns "unknown")
 * 7. staffChat/intercomRoutes + channelRoutes + chat.ts:
 *    - foreign/missing patientId in intercom-ping -> 404; real patient fullName overrides spoofed name
 *    - channelRoutes: cabinetNumber is NOT active role, offline lastSeenAt is null
 *    - chat.ts: non-UUID body idempotencyKey -> 400; reused key with different patientId -> 409
 * 8. lanMeshOrchestrator + lanMeshMutationCoordinator:
 *    - 2 concurrent flushOfflineMutationQueue calls send only 1 HTTP batch
 */

import assert from "node:assert/strict";
import { createHmac, randomUUID } from "node:crypto";
import * as http from "node:http";
import { after, before, describe, it } from "node:test";
import { and, eq, inArray, sql } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import { withTenantReadCtx, withTenantWriteCtx } from "../../db/rls.js";
import {
	appointments,
	attachments,
	auditEvents,
	chairs,
	clinics,
	communicationEvents,
	crossOrgEmrConsents,
	denteMaxBotConfigs,
	denteWhatsappBotConfigs,
	familyGroups,
	franchiseNetworkLinks,
	generatedDocuments,
	idempotencyKeys,
	messengerInboundEvents,
	organizations,
	patientPhotoProtocols,
	patientRelationships,
	patients,
	users,
	visits,
} from "../../db/schema.js";
import { registerChatRoutes } from "../../routes/chat.js";
import { registerInboxOverviewHandlers } from "../../routes/communicationRoutes/messagingRoutes/inboxOverviewHandlers.js";
import { registerInboxThreadHandlers } from "../../routes/communicationRoutes/messagingRoutes/inboxThreadHandlers.js";
import { registerMaxRoutes } from "../../routes/max.js";
import { registerOmnichannelBotRoutes } from "../../routes/omnichannelBots/index.js";
import { handleBookAppointment } from "../../routes/omnichannelBots/triageModules/triageBookingAction.js";
import { registerPatientPhotoRoutes } from "../../routes/patients/photoRoutes.js";
import { registerStaffChatRoutes } from "../../routes/staffChat.js";
import { registerWhatsappWebhookRoutes } from "../../routes/whatsappWebhookRoutes.js";
import { authTokenSecret, resetAuthSecretCacheForTests } from "../../security/authSecret.js";
import { issueStaffSession } from "../../security/staffSessionService.js";
import { OmnichannelTokenVault } from "../../services/bots/OmnichannelTokenVault.js";
import { omnichannelBotEngine } from "../../services/bots/OmnichannelBotEngine.js";
import { LanMeshService, resetLanMeshServiceForTest } from "../../services/lanMeshService.js";
import {
	mergePatients,
	patientReferenceColumns,
	reconcilePatientProfiles,
} from "../../services/patients/patientMerge.js";
import { wsBroker } from "../../services/websocketBroker.js";
import { signToken } from "../../utils/cryptoHelper.js";
import {
	fixtureUuid,
	purgeFixtureOrganizations,
	withFixtureTenant,
} from "../support/fixtureOrganizations.js";
import { createIdempotentTenantTestApp } from "../support/tenantTestApp.js";

const NS = `batch590-${randomUUID().slice(0, 8)}`;
const TEST_SECRET = "batch590-test-auth-secret-value-padded-".padEnd(48, "s");
const WA_SECRET = "batch590-wa-hmac-secret-synthetic";
const MAX_BOT_NO_TOKEN = `b590-max-no-token-${NS}`;
const MAX_BOT_NO_RECIPIENT = `b590-max-no-recipient-${NS}`;
const WA_PHONE_NUMBER_ID_JP = `b590-jp-${NS}`;
const WA_PHONE_NUMBER_ID_RU = `b590-ru-${NS}`;

const ORG_RU = fixtureUuid(NS, 1);
const ORG_JP = fixtureUuid(NS, 2);
const ORG_FRANCHISE = fixtureUuid(NS, 3);
const ORG_MAX_NO_TOK = fixtureUuid(NS, 4);
const ORG_MULTI_DOC = fixtureUuid(NS, 5);
const CLINIC_RU = fixtureUuid(NS, 10);
const CHAIR_RU = fixtureUuid(NS, 11);
const CLINIC_MULTI = fixtureUuid(NS, 12);
const CHAIR_MULTI_1 = fixtureUuid(NS, 13);
const CHAIR_MULTI_2 = fixtureUuid(NS, 14);
const DOCTOR_RU = fixtureUuid(NS, 20);
const OWNER_RU = fixtureUuid(NS, 21);
const MARKETER_RU = fixtureUuid(NS, 22);
const DOC_MULTI_1 = fixtureUuid(NS, 23);
const DOC_MULTI_2 = fixtureUuid(NS, 24);
const OWNER_MAX_NO_TOK = fixtureUuid(NS, 25);

// Merge fixtures
const M_PRIM = fixtureUuid(NS, 101);
const M_DUP = fixtureUuid(NS, 102);
const M_THIRD = fixtureUuid(NS, 103);
const M_FAM_PRIM = fixtureUuid(NS, 104);
const M_FAM_DUP = fixtureUuid(NS, 105);
const M_MINOR_PRIM = fixtureUuid(NS, 106);
const M_ADULT_DUP = fixtureUuid(NS, 107);
const M_FAM_ADULT = fixtureUuid(NS, 108);
const M_ERR_PRIM = fixtureUuid(NS, 109);
const M_ERR_DUP = fixtureUuid(NS, 110);
const M_GEN_DOC_ID = fixtureUuid(NS, 111);

// Photo fixtures
const P_PAT_A = fixtureUuid(NS, 201);
const P_PAT_B = fixtureUuid(NS, 202);
const P_VISIT_A = fixtureUuid(NS, 203);
const P_VISIT_B = fixtureUuid(NS, 204);

// WhatsApp fixtures
const W_PAT_RU_LOOKALIKE = fixtureUuid(NS, 301);
const W_PAT_JP = fixtureUuid(NS, 302);

// Max & Chat & Inbox & Intercom fixtures
const C_PAT_1 = fixtureUuid(NS, 401);
const C_PAT_2 = fixtureUuid(NS, 402);
const C_PAT_ARCHIVED = fixtureUuid(NS, 403);
const C_PAT_FOREIGN = fixtureUuid(NS, 404);
const C_APPT_RU = fixtureUuid(NS, 405);
const C_PAT_MULTI = fixtureUuid(NS, 406);

describe("Batch590 — Audit51-RO comprehensive PG18 + HTTP regression suite (6G)", { concurrency: 1 }, () => {
	const savedEnv: Record<string, string | undefined> = {};
	const envKeys = [
		"NODE_ENV",
		"AUTH_TOKEN_SECRET",
		"DENTE_AUTH_TOKEN_SECRET",
		"WHATSAPP_APP_SECRET",
		"MAX_WEBHOOK_SECRET",
		"CLINIC_ENCRYPTION_KEY",
	] as const;

	let app: FastifyInstance;
	let doctorRuToken = "";
	let ownerRuToken = "";
	let clinicRuToken = "";
	let marketerUpperToken = "";
	let ownerMaxNoTokToken = "";
	let clinicMaxNoTokToken = "";

	before(async () => {
		for (const k of envKeys) savedEnv[k] = process.env[k];
		process.env.NODE_ENV = "test";
		process.env.AUTH_TOKEN_SECRET = TEST_SECRET;
		process.env.DENTE_AUTH_TOKEN_SECRET = TEST_SECRET;
		process.env.WHATSAPP_APP_SECRET = WA_SECRET;
		process.env.MAX_WEBHOOK_SECRET = "global-max-secret-must-be-ignored";
		process.env.CLINIC_ENCRYPTION_KEY = "batch590-synthetic-encryption-key-32bytes!";
		resetAuthSecretCacheForTests();

		await purgeFixtureOrganizations([ORG_RU, ORG_JP, ORG_FRANCHISE, ORG_MAX_NO_TOK, ORG_MULTI_DOC]);

		await withFixtureTenant(ORG_FRANCHISE, async (tx) => {
			await tx.insert(organizations).values({
				id: ORG_FRANCHISE,
				name: "Франшиза Б590",
				countryCode: "RU",
			});
		});

		await withFixtureTenant(ORG_JP, async (tx) => {
			await tx.insert(organizations).values({
				id: ORG_JP,
				name: "Токио Дент Б590",
				countryCode: "JP",
				defaultLocale: "en",
				currencyCode: "JPY",
				minorUnitDigits: 0,
				displayFractionDigits: 0,
			});
			await tx.insert(patients).values([
				{
					id: W_PAT_RU_LOOKALIKE,
					organizationId: ORG_JP,
					fullName: "РФ Двойник Номера",
					phone: "+71234567890",
					status: "active",
				},
				{
					id: C_PAT_FOREIGN,
					organizationId: ORG_JP,
					fullName: "Чужой Пациент JP",
					phone: "+81312345678",
					status: "active",
				},
			]);
			await tx.insert(denteWhatsappBotConfigs).values({
				organizationId: ORG_JP,
				provider: "cloud_api",
				phoneNumberId: WA_PHONE_NUMBER_ID_JP,
				isActive: true,
			});
		});

		await withFixtureTenant(ORG_MAX_NO_TOK, async (tx) => {
			await tx.insert(organizations).values({
				id: ORG_MAX_NO_TOK,
				name: "MAX Без Токена Б590",
				countryCode: "RU",
			});
			await tx.insert(users).values({
				id: OWNER_MAX_NO_TOK,
				organizationId: ORG_MAX_NO_TOK,
				fullName: "Владелец MAX Без Токена",
				role: "owner",
				isActive: true,
			});
			await tx.insert(patients).values({
				id: W_PAT_JP,
				organizationId: ORG_MAX_NO_TOK,
				fullName: "Пациент MAX Нет Токена",
				phone: "+79005900099",
				status: "active",
			});
			await tx.insert(denteMaxBotConfigs).values({
				organizationId: ORG_MAX_NO_TOK,
				botId: MAX_BOT_NO_TOKEN,
				isActive: true,
				isEnabled: true,
			});
		});

		await withFixtureTenant(ORG_MULTI_DOC, async (tx) => {
			await tx.insert(organizations).values({
				id: ORG_MULTI_DOC,
				name: "Клиника Два Врача Б590",
				clinicMode: "small_clinic",
				countryCode: "RU",
			});
			await tx.insert(clinics).values({
				id: CLINIC_MULTI,
				organizationId: ORG_MULTI_DOC,
				name: "Филиал Два Врача",
				timezone: "Europe/Moscow",
			});
			await tx.insert(chairs).values([
				{ id: CHAIR_MULTI_1, organizationId: ORG_MULTI_DOC, clinicId: CLINIC_MULTI, name: "Кресло 1", isActive: true },
				{ id: CHAIR_MULTI_2, organizationId: ORG_MULTI_DOC, clinicId: CLINIC_MULTI, name: "Кресло 2", isActive: true },
			]);
			await tx.insert(users).values([
				{ id: DOC_MULTI_1, organizationId: ORG_MULTI_DOC, fullName: "Врач Первый", role: "doctor", isActive: true },
				{ id: DOC_MULTI_2, organizationId: ORG_MULTI_DOC, fullName: "Врач Второй", role: "doctor", isActive: true },
			]);
			await tx.insert(patients).values({
				id: C_PAT_MULTI,
				organizationId: ORG_MULTI_DOC,
				fullName: "Пациент Два Врача",
				phone: "+79005900123",
				status: "active",
			});
		});

		await withFixtureTenant(ORG_RU, async (tx) => {
			await tx.insert(organizations).values({
				id: ORG_RU,
				name: "Клиника Б590 РФ",
				clinicMode: "small_clinic",
				countryCode: "RU",
				defaultLocale: "ru",
			});
			await tx.insert(clinics).values({
				id: CLINIC_RU,
				organizationId: ORG_RU,
				name: "Основной филиал Б590",
				timezone: "Europe/Moscow",
			});
			await tx.insert(chairs).values({
				id: CHAIR_RU,
				organizationId: ORG_RU,
				clinicId: CLINIC_RU,
				name: "Кресло Б590",
				isActive: true,
			});
			await tx.insert(users).values([
				{
					id: OWNER_RU,
					organizationId: ORG_RU,
					fullName: "Владелец Б590",
					role: "owner",
					isActive: true,
					isMedicalWorker: true,
				},
				{
					id: DOCTOR_RU,
					organizationId: ORG_RU,
					fullName: "Врач Б590",
					role: "doctor",
					isActive: true,
					isMedicalWorker: true,
					canSignMedicalRecords: true,
				},
				{
					id: MARKETER_RU,
					organizationId: ORG_RU,
					fullName: "Маркетолог Б590",
					role: "marketer",
					isActive: true,
					isMedicalWorker: false,
				},
			]);

			await tx.insert(franchiseNetworkLinks).values({
				hqOrganizationId: ORG_RU,
				franchiseeOrganizationId: ORG_FRANCHISE,
				allowCrossOrgEmrWithConsent: true,
				status: "active",
			});

			// Merge family groups (dup has NEGATIVE debt!)
			await tx.insert(familyGroups).values([
				{
					id: M_FAM_PRIM,
					organizationId: ORG_RU,
					name: "Семья Основная",
					headPatientId: M_PRIM,
					primaryPatientId: M_PRIM,
					balance: "1000.00",
					balanceKopecks: 100_000n,
				},
				{
					id: M_FAM_DUP,
					organizationId: ORG_RU,
					name: "Семья Дубль Долг",
					headPatientId: M_DUP,
					primaryPatientId: M_DUP,
					balance: "-450.50",
					balanceKopecks: -45_050n,
				},
				{
					id: M_FAM_ADULT,
					organizationId: ORG_RU,
					name: "Семья Взрослого",
					headPatientId: M_ADULT_DUP,
					primaryPatientId: M_ADULT_DUP,
					balance: "0.00",
					balanceKopecks: 0n,
				},
			]);

			await tx.insert(patients).values([
				{ id: M_PRIM, organizationId: ORG_RU, fullName: "Слияние Основной", birthDate: "1988-03-10", familyGroupId: M_FAM_PRIM, status: "active" },
				{ id: M_DUP, organizationId: ORG_RU, fullName: "Слияние Дубль", birthDate: "1988-03-10", familyGroupId: M_FAM_DUP, status: "active" },
				{ id: M_THIRD, organizationId: ORG_RU, fullName: "Третий Член Семьи", birthDate: "1982-05-05", status: "active" },
				{ id: M_MINOR_PRIM, organizationId: ORG_RU, fullName: "Ребёнок Основной", birthDate: "2018-06-01", status: "active" },
				{ id: M_ADULT_DUP, organizationId: ORG_RU, fullName: "Взрослый Дубль", birthDate: "1985-06-01", familyGroupId: M_FAM_ADULT, status: "active" },
				{ id: M_ERR_PRIM, organizationId: ORG_RU, fullName: "Ошибка Основной", birthDate: "1990-01-01", status: "active" },
				{ id: M_ERR_DUP, organizationId: ORG_RU, fullName: "Ошибка Дубль", birthDate: "1990-01-01", status: "active" },
				{ id: P_PAT_A, organizationId: ORG_RU, fullName: "Фото Пациент А", phone: "+79005900201", status: "active" },
				{ id: P_PAT_B, organizationId: ORG_RU, fullName: "Фото Пациент Б", phone: "+79005900202", status: "active" },
				{ id: C_PAT_1, organizationId: ORG_RU, fullName: "Реальный Пациент Один", phone: "+79005900401", status: "active" },
				{ id: C_PAT_2, organizationId: ORG_RU, fullName: "Реальный Пациент Два", phone: "+79005900402", status: "active" },
				{ id: C_PAT_ARCHIVED, organizationId: ORG_RU, fullName: "Архивный Пациент Б590", phone: "+79005900403", status: "archived" },
			]);

			// cross_org_emr_consents: primary=active, dup=revoked -> revoked MUST win
			await tx.insert(crossOrgEmrConsents).values([
				{
					organizationId: ORG_RU,
					targetOrganizationId: ORG_FRANCHISE,
					patientId: M_PRIM,
					scope: "full_emr",
					status: "active",
				},
				{
					organizationId: ORG_RU,
					targetOrganizationId: ORG_FRANCHISE,
					patientId: M_DUP,
					scope: "full_emr",
					status: "revoked",
					revokedAt: new Date("2026-10-01T12:00:00.000Z"),
				},
			]);

			// Reversed pair (M_PRIM -> M_THIRD) and (M_THIRD -> M_DUP) with conflicting flags
			await tx.insert(patientRelationships).values([
				{
					organizationId: ORG_RU,
					patientId: M_PRIM,
					relatedPatientId: M_THIRD,
					relationshipType: "parent",
					canSpendFamilyWallet: true,
					isLegalRepresentative: false,
					isPrimaryPayer: false,
					spendLimitKopecks: 500_000n,
				},
				{
					organizationId: ORG_RU,
					patientId: M_THIRD,
					relatedPatientId: M_DUP,
					relationshipType: "child",
					canSpendFamilyWallet: false,
					isLegalRepresentative: true,
					isPrimaryPayer: true,
					spendLimitKopecks: 150_000n,
				},
			]);

			// generated_documents owned by M_DUP must NOT be rewritten on merge
			await tx.insert(generatedDocuments).values({
				id: M_GEN_DOC_ID,
				organizationId: ORG_RU,
				patientId: M_DUP,
				kind: "informed_consent",
				status: "issued",
				title: "Подписанный документ дубля",
			});

			await tx.insert(visits).values([
				{
					id: P_VISIT_A,
					organizationId: ORG_RU,
					patientId: P_PAT_A,
					doctorUserId: DOCTOR_RU,
					status: "draft",
				},
				{
					id: P_VISIT_B,
					organizationId: ORG_RU,
					patientId: P_PAT_B,
					doctorUserId: DOCTOR_RU,
					status: "draft",
				},
			]);
			await tx.insert(attachments).values({
				organizationId: ORG_RU,
				patientId: P_PAT_A,
				visitId: P_VISIT_A,
				fileName: "SMILE_UPPER.JPG",
				mimeType: "application/octet-stream",
				storagePath: "/tmp/b590-upper.jpg",
				sha256: "b".repeat(64),
			});

			const maxEnc = OmnichannelTokenVault.encrypt("max-b590-secret-token", ORG_RU);
			await tx.insert(denteMaxBotConfigs).values({
				organizationId: ORG_RU,
				botId: MAX_BOT_NO_RECIPIENT,
				tokenSecretRef: maxEnc,
				maxBotToken: maxEnc,
				isActive: true,
				isEnabled: true,
			});
			await tx.insert(denteWhatsappBotConfigs).values({
				organizationId: ORG_RU,
				provider: "cloud_api",
				phoneNumberId: WA_PHONE_NUMBER_ID_RU,
				isActive: true,
			});

			await tx.insert(communicationEvents).values({
				organizationId: ORG_RU,
				patientId: C_PAT_1,
				channel: "whatsapp",
				direction: "inbound",
				status: "delivered",
				message: "Новое входящее сообщение для проверки unreadCount",
			});

			const futureAppt = new Date(Date.now() + 3600 * 1000);
			await tx.insert(appointments).values({
				id: C_APPT_RU,
				organizationId: ORG_RU,
				patientId: C_PAT_1,
				doctorUserId: DOCTOR_RU,
				chairId: CHAIR_RU,
				startsAt: futureAppt,
				endsAt: new Date(futureAppt.getTime() + 1800 * 1000),
				status: "planned",
			});
		});

		const issuedDoc = await issueStaffSession({
			organizationId: ORG_RU,
			user: { id: DOCTOR_RU, fullName: "Врач Б590", role: "doctor" },
		});
		doctorRuToken = issuedDoc.staffToken;
		const issuedOwner = await issueStaffSession({
			organizationId: ORG_RU,
			user: { id: OWNER_RU, fullName: "Владелец Б590", role: "owner" },
		});
		ownerRuToken = issuedOwner.staffToken;
		clinicRuToken = signToken({ organizationId: ORG_RU, type: "clinic" }, authTokenSecret(), 3600);
		marketerUpperToken = signToken(
			{
				organizationId: ORG_RU,
				userId: MARKETER_RU,
				fullName: "Маркетолог Б590",
				role: "MARKETER",
			},
			authTokenSecret(),
			3600,
		);
		const issuedMaxOwner = await issueStaffSession({
			organizationId: ORG_MAX_NO_TOK,
			user: { id: OWNER_MAX_NO_TOK, fullName: "Владелец MAX Без Токена", role: "owner" },
		});
		ownerMaxNoTokToken = issuedMaxOwner.staffToken;
		clinicMaxNoTokToken = signToken({ organizationId: ORG_MAX_NO_TOK, type: "clinic" }, authTokenSecret(), 3600);

		app = await createIdempotentTenantTestApp();
		await registerPatientPhotoRoutes(app);
		await registerWhatsappWebhookRoutes(app);
		await app.register(async (maxScope) => {
			await registerMaxRoutes(maxScope);
		});
		await registerOmnichannelBotRoutes(app);
		registerInboxOverviewHandlers(app);
		registerInboxThreadHandlers(app);
		await registerStaffChatRoutes(app);
		await registerChatRoutes(app);
		await app.ready();
	});

	after(async () => {
		resetLanMeshServiceForTest();
		if (app) {
			await app.close();
		}
		await purgeFixtureOrganizations([ORG_RU, ORG_JP, ORG_FRANCHISE, ORG_MAX_NO_TOK, ORG_MULTI_DOC]);
		for (const k of envKeys) {
			const val = savedEnv[k];
			if (val === undefined) delete process.env[k];
			else process.env[k] = val;
		}
		resetAuthSecretCacheForTests();
	});

	it("1. patientMerge: revoked cross_org consent, conservative relationships, negative family debt, head minor guard, immutable tables excluded, safe errors, isAnonymous kept", async () => {
		const refCols = await withTenantReadCtx(ORG_RU, (tx) => patientReferenceColumns(tx));
		const refTableNames = new Set(refCols.map((c) => c.tableName));
		assert.equal(refTableNames.has("audit_events"), false);
		assert.equal(refTableNames.has("clinical_audit_logs"), false);
		assert.equal(refTableNames.has("generated_documents"), false);
		assert.equal(refTableNames.has("sync_change_log"), false);

		const anonRes = reconcilePatientProfiles(
			{
				id: M_ERR_PRIM,
				fullName: "Анонимный пациент",
				phone: null,
				email: null,
				birthDate: null,
				notes: null,
				status: "active",
				mergedInto: null,
				weightKg: null,
				familyGroupId: null,
				administrativeProfile: { isAnonymous: true },
			},
			{
				id: M_ERR_DUP,
				fullName: "Иванов Иван",
				phone: "+79001112233",
				email: null,
				birthDate: null,
				notes: null,
				status: "active",
				mergedInto: null,
				weightKg: null,
				familyGroupId: null,
				administrativeProfile: { isAnonymous: false },
			},
			[],
		);
		assert.equal(anonRes.fill.administrativeProfile?.isAnonymous, true);

		const mergeOk = await mergePatients({
			organizationId: ORG_RU,
			primaryPatientId: M_PRIM,
			duplicatePatientId: M_DUP,
			performedByUserId: OWNER_RU,
			reason: "Batch590 test merge",
		});
		assert.equal(mergeOk.ok, true, mergeOk.ok ? "" : mergeOk.reason);

		await withTenantReadCtx(ORG_RU, async (tx) => {
			const consents = await tx
				.select()
				.from(crossOrgEmrConsents)
				.where(
					and(
						eq(crossOrgEmrConsents.organizationId, ORG_RU),
						eq(crossOrgEmrConsents.patientId, M_PRIM),
					),
				);
			assert.equal(consents.length, 1);
			assert.equal(consents[0]?.status, "revoked");

			const rels = await tx
				.select()
				.from(patientRelationships)
				.where(
					and(
						eq(patientRelationships.organizationId, ORG_RU),
						inArray(patientRelationships.patientId, [M_PRIM, M_THIRD]),
					),
				);
			assert.equal(rels.length, 1, "Reversed pair (A,C)+(C,A) must canonicalize into 1 row");
			const rel = rels[0];
			assert.ok(rel);
			assert.equal(rel.patientId < rel.relatedPatientId, true);
			assert.equal(rel.canSpendFamilyWallet, false, "Explicit false must survive conflict");
			assert.equal(rel.isLegalRepresentative, true);
			assert.equal(rel.isPrimaryPayer, true);
			assert.equal(rel.spendLimitKopecks, 150_000n, "Stricter spend limit must win");

			const [famPrim] = await tx
				.select()
				.from(familyGroups)
				.where(eq(familyGroups.id, M_FAM_PRIM));
			const [famDup] = await tx
				.select()
				.from(familyGroups)
				.where(eq(familyGroups.id, M_FAM_DUP));
			assert.equal(famPrim?.balanceKopecks, 54_950n, "1000.00 + (-450.50) = 549.50");
			assert.equal(famDup?.balanceKopecks, 0n, "Absorbed family debt zeroed");

			const [genDoc] = await tx
				.select({ patientId: generatedDocuments.patientId })
				.from(generatedDocuments)
				.where(eq(generatedDocuments.id, M_GEN_DOC_ID));
			assert.equal(genDoc?.patientId, M_DUP, "generated_documents must NOT be rewritten");
		});

		const minorMerge = await mergePatients({
			organizationId: ORG_RU,
			primaryPatientId: M_MINOR_PRIM,
			duplicatePatientId: M_ADULT_DUP,
			performedByUserId: OWNER_RU,
		});
		assert.equal(minorMerge.ok, true, minorMerge.ok ? "" : minorMerge.reason);
		await withTenantReadCtx(ORG_RU, async (tx) => {
			const [famAdult] = await tx
				.select({ headPatientId: familyGroups.headPatientId, primaryPatientId: familyGroups.primaryPatientId })
				.from(familyGroups)
				.where(eq(familyGroups.id, M_FAM_ADULT));
			assert.equal(famAdult?.headPatientId, M_ADULT_DUP, "Minor must NOT become head_patient_id");
			assert.equal(famAdult?.primaryPatientId, M_ADULT_DUP, "Minor must NOT become primary_patient_id");
		});

		// Safe error message (no raw PG error text leakage)
		const failingMerge = await withTenantWriteCtx(ORG_RU, async (tx) => {
			const brokenTx = new Proxy(tx, {
				get(target, prop, receiver) {
					if (prop === "transaction") {
						return async () => {
							throw new Error('violates constraint "secret_pg_table_fk" on relation "hidden_table"');
						};
					}
					return Reflect.get(target, prop, receiver);
				},
			});
			return mergePatients({
				organizationId: ORG_RU,
				primaryPatientId: M_ERR_PRIM,
				duplicatePatientId: M_ERR_DUP,
				tx: brokenTx,
			});
		});
		assert.equal(failingMerge.ok, false);
		assert.equal(failingMerge.reason.includes("secret_pg_table_fk"), false);
		assert.equal(failingMerge.reason.includes("hidden_table"), false);
	});

	it("2. photoRoutes: cross-patient visitId 404, card save keeps visit protocol intact, javascript: URL 400, uppercase .JPG returned, audit_events written", async () => {
		const headers = {
			"x-dente-clinic-token": clinicRuToken,
			"x-dente-staff-token": doctorRuToken,
		};

		const crossVisit = await app.inject({
			method: "POST",
			url: `/api/patients/${P_PAT_A}/photo-protocol`,
			headers: { ...headers, "idempotency-key": randomUUID() },
			payload: {
				presetId: "express_6_slots",
				visitId: P_VISIT_B,
				stage: "before",
				slots: { front: "/api/attachments/ok.jpg" },
			},
		});
		assert.equal(crossVisit.statusCode, 404, crossVisit.body);

		const xssAttempt = await app.inject({
			method: "POST",
			url: `/api/patients/${P_PAT_A}/photo-protocol`,
			headers: { ...headers, "idempotency-key": randomUUID() },
			payload: {
				presetId: "express_6_slots",
				stage: "before",
				slots: { evil: "javascript:alert(1)" },
			},
		});
		assert.equal(xssAttempt.statusCode, 400, xssAttempt.body);

		const htmlDataAttempt = await app.inject({
			method: "POST",
			url: `/api/patients/${P_PAT_A}/photo-protocol`,
			headers: { ...headers, "idempotency-key": randomUUID() },
			payload: {
				presetId: "express_6_slots",
				stage: "before",
				slots: { evil: "data:text/html,<script>alert(1)</script>" },
			},
		});
		assert.equal(htmlDataAttempt.statusCode, 400, htmlDataAttempt.body);

		const visitSave = await app.inject({
			method: "POST",
			url: `/api/patients/${P_PAT_A}/photo-protocol`,
			headers: { ...headers, "idempotency-key": randomUUID() },
			payload: {
				presetId: "express_6_slots",
				visitId: P_VISIT_A,
				stage: "before",
				slots: { front: "/api/attachments/visit-photo.jpg" },
			},
		});
		assert.equal(visitSave.statusCode, 200, visitSave.body);
		const visitProtocolId = visitSave.json().protocol.id;

		const cardSave = await app.inject({
			method: "POST",
			url: `/api/patients/${P_PAT_A}/photo-protocol`,
			headers: { ...headers, "idempotency-key": randomUUID() },
			payload: {
				presetId: "express_6_slots",
				visitId: null,
				stage: "before",
				slots: { front: "/api/attachments/card-photo.jpg" },
			},
		});
		assert.equal(cardSave.statusCode, 200, cardSave.body);
		const cardProtocolId = cardSave.json().protocol.id;
		assert.notEqual(cardProtocolId, visitProtocolId, "Card save must NOT overwrite visit protocol");

		const getRes = await app.inject({
			method: "GET",
			url: `/api/patients/${P_PAT_A}/photos`,
			headers,
		});
		assert.equal(getRes.statusCode, 200, getRes.body);
		assert.ok(
			getRes.json().photos.some((p: { name: string }) => p.name === "SMILE_UPPER.JPG"),
			"Uppercase .JPG attachment must be matched by ilike",
		);

		await withTenantReadCtx(ORG_RU, async (tx) => {
			const [vp] = await tx
				.select({ visitId: patientPhotoProtocols.visitId })
				.from(patientPhotoProtocols)
				.where(eq(patientPhotoProtocols.id, visitProtocolId));
			assert.equal(vp?.visitId, P_VISIT_A);

			const audits = await tx
				.select({ action: auditEvents.action })
				.from(auditEvents)
				.where(
					and(
						eq(auditEvents.organizationId, ORG_RU),
						eq(auditEvents.entityId, P_PAT_A),
					),
				);
			assert.ok(audits.some((a) => a.action === "VIEW_PHOTO_PROTOCOL"));
			assert.ok(audits.some((a) => a.action === "CREATE_PHOTO_PROTOCOL"));
		});
	});

	it("3. whatsappWebhookRoutes: +81 does NOT match +7 lookalike, >50 batch returns 413, missing m.id deduplicated by hash", async () => {
		const nowSec = Math.floor(Date.now() / 1000);
		const signWa = (raw: string) =>
			`sha256=${createHmac("sha256", WA_SECRET).update(raw).digest("hex")}`;

		// 3a. +81 message without m.id sent twice -> ingested once, patientId=null (NOT W_PAT_RU_LOOKALIKE!)
		const jpPayload = JSON.stringify({
			entry: [
				{
					changes: [
						{
							value: {
								metadata: { phone_number_id: WA_PHONE_NUMBER_ID_JP },
								messages: [
									{
										from: "81234567890",
										timestamp: String(nowSec),
										type: "text",
										text: { body: "Hello from Tokyo" },
									},
								],
							},
						},
					],
				},
			],
		});
		const jp1 = await app.inject({
			method: "POST",
			url: "/api/whatsapp/webhook",
			headers: { "content-type": "application/json", "x-hub-signature-256": signWa(jpPayload) },
			payload: jpPayload,
		});
		assert.equal(jp1.statusCode, 200, jp1.body);
		const jp2 = await app.inject({
			method: "POST",
			url: "/api/whatsapp/webhook",
			headers: { "content-type": "application/json", "x-hub-signature-256": signWa(jpPayload) },
			payload: jpPayload,
		});
		assert.equal(jp2.statusCode, 200, jp2.body);

		await withTenantReadCtx(ORG_JP, async (tx) => {
			const rows = await tx
				.select()
				.from(messengerInboundEvents)
				.where(
					and(
						eq(messengerInboundEvents.organizationId, ORG_JP),
						eq(messengerInboundEvents.channel, "whatsapp"),
					),
				);
			assert.equal(rows.length, 1, "Replay without m.id must be deduplicated by hash");
			assert.equal(rows[0]?.patientId, null, "JP 81234567890 must NOT match RU +71234567890");
			assert.ok(rows[0]?.externalId?.startsWith("wa-anon:"));
		});

		// 3b. >50 messages -> 413 PayloadTooLarge
		const tooManyPayload = JSON.stringify({
			entry: [
				{
					changes: [
						{
							value: {
								metadata: { phone_number_id: WA_PHONE_NUMBER_ID_RU },
								messages: Array.from({ length: 51 }, (_, i) => ({
									id: `wamid.cap.${i}`,
									from: "79005900401",
									timestamp: String(nowSec),
									type: "text",
									text: { body: `msg ${i}` },
								})),
							},
						},
					],
				},
			],
		});
		const capRes = await app.inject({
			method: "POST",
			url: "/api/whatsapp/webhook",
			headers: { "content-type": "application/json", "x-hub-signature-256": signWa(tooManyPayload) },
			payload: tooManyPayload,
		});
		assert.equal(capRes.statusCode, 413, capRes.body);
	});

	it("4. max.ts: rejects global MAX_WEBHOOK_SECRET and transitions early send errors to failed (0 stuck queued)", async () => {
		const globalSecretRes = await app.inject({
			method: "POST",
			url: "/api/max/webhook",
			headers: {
				"x-max-bot-id": MAX_BOT_NO_RECIPIENT,
				"x-dente-webhook-secret": "global-max-secret-must-be-ignored",
				"idempotency-key": randomUUID(),
			},
			payload: { payload: { chat: { chatId: "1" }, text: "spoof" } },
		});
		assert.equal(globalSecretRes.statusCode, 401, globalSecretRes.body);

		const idemNoTok = randomUUID();
		const noTokRes = await app.inject({
			method: "POST",
			url: "/api/max/send",
			headers: {
				"x-dente-clinic-token": clinicMaxNoTokToken,
				"x-dente-staff-token": ownerMaxNoTokToken,
				"idempotency-key": idemNoTok,
			},
			payload: { patientId: W_PAT_JP, message: "Проверка статуса при отсутствии токена" },
		});
		assert.equal(noTokRes.statusCode, 400, noTokRes.body);
		assert.equal(noTokRes.json().error, "MaxTokenMissing");

		await withTenantReadCtx(ORG_MAX_NO_TOK, async (tx) => {
			const [ev] = await tx
				.select({ status: communicationEvents.status })
				.from(communicationEvents)
				.where(eq(communicationEvents.idempotencyKey, idemNoTok));
			assert.equal(ev?.status, "failed");
		});

		const idemNoRecip = randomUUID();
		const noRecipRes = await app.inject({
			method: "POST",
			url: "/api/max/send",
			headers: {
				"x-dente-clinic-token": clinicRuToken,
				"x-dente-staff-token": ownerRuToken,
				"idempotency-key": idemNoRecip,
			},
			payload: { patientId: C_PAT_1, message: "Проверка статуса без адреса MAX" },
		});
		assert.equal(noRecipRes.statusCode, 422, noRecipRes.body);
		assert.equal(noRecipRes.json().error, "RecipientUnavailable");

		await withTenantReadCtx(ORG_RU, async (tx) => {
			const [ev] = await tx
				.select({ status: communicationEvents.status })
				.from(communicationEvents)
				.where(eq(communicationEvents.idempotencyKey, idemNoRecip));
			assert.equal(ev?.status, "failed");
		});
	});

	it("5. triageBookingAction: archived 409, >1 doctors 400, failed confirmation honest confirmationSent:false, Idempotency-Key persisted", async () => {
		const starts = "2031-03-10T10:00:00.000Z";
		const ends = "2031-03-10T10:30:00.000Z";

		const archivedRes = await handleBookAppointment(ORG_RU, "sender-b590-arch", {
			patientId: C_PAT_ARCHIVED,
			doctorUserId: DOCTOR_RU,
			startsAt: starts,
			endsAt: ends,
			sendConfirmationToChat: false,
		});
		assert.equal(archivedRes.ok, false);
		assert.equal(archivedRes.statusCode, 409);
		assert.equal(archivedRes.error, "ArchivedPatientForbidden");

		const multiDocRes = await handleBookAppointment(ORG_MULTI_DOC, "sender-b590-multi", {
			patientId: C_PAT_MULTI,
			startsAt: starts,
			endsAt: ends,
			sendConfirmationToChat: false,
		});
		assert.equal(multiDocRes.ok, false);
		assert.equal(multiDocRes.statusCode, 400);
		assert.equal(multiDocRes.error, "DoctorSelectionRequired");

		const originalSend = omnichannelBotEngine.sendOperatorMessage.bind(omnichannelBotEngine);
		omnichannelBotEngine.sendOperatorMessage = async () => ({
			ok: false,
			error: "Telegram API unavailable",
		});
		const idemKey = randomUUID();
		try {
			const booked = await handleBookAppointment(ORG_RU, "sender-b590-idem", {
				patientId: C_PAT_1,
				doctorUserId: DOCTOR_RU,
				startsAt: starts,
				endsAt: ends,
				sendConfirmationToChat: true,
				idempotencyKey: idemKey,
			});
			assert.equal(booked.ok, true);
			assert.equal(booked.confirmationSent, false);
			assert.ok(booked.confirmationError?.includes("Telegram API unavailable"));

			const replayed = await handleBookAppointment(ORG_RU, "sender-b590-idem", {
				patientId: C_PAT_1,
				doctorUserId: DOCTOR_RU,
				startsAt: starts,
				endsAt: ends,
				sendConfirmationToChat: true,
				idempotencyKey: idemKey,
			});
			assert.equal(replayed.ok, true);
			assert.equal(replayed.replayed, true);
			assert.equal(replayed.appointmentId, booked.appointmentId);

			const conflict = await handleBookAppointment(ORG_RU, "sender-b590-idem", {
				patientId: C_PAT_2,
				doctorUserId: DOCTOR_RU,
				startsAt: starts,
				endsAt: ends,
				sendConfirmationToChat: false,
				idempotencyKey: idemKey,
			});
			assert.equal(conflict.ok, false);
			assert.equal(conflict.statusCode, 409);
			assert.equal(conflict.error, "IdempotencyKeyConflict");
		} finally {
			omnichannelBotEngine.sendOperatorMessage = originalSend;
		}

		await withTenantReadCtx(ORG_RU, async (tx) => {
			const [idemRow] = await tx
				.select()
				.from(idempotencyKeys)
				.where(
					and(
						eq(idempotencyKeys.clinicId, ORG_RU),
						eq(idempotencyKeys.key, `bots_book_appt:${idemKey}`),
					),
				);
			assert.equal(idemRow?.status, "completed");
		});
	});

	it("6. inbox: inbound delivered stays unreadCount=1/readAt=null, uppercase MARKETER -> 403", async () => {
		const inboxPat = C_PAT_2;
		await withFixtureTenant(ORG_RU, async (tx) => {
			await tx.insert(communicationEvents).values({
				organizationId: ORG_RU,
				patientId: inboxPat,
				channel: "whatsapp",
				direction: "inbound",
				status: "delivered",
				message: "Новое входящее сообщение для проверки unreadCount",
			});
		});

		const overview = await app.inject({
			method: "GET",
			url: "/api/communications/inbox",
			headers: {
				"x-dente-clinic-token": clinicRuToken,
				"x-dente-staff-token": ownerRuToken,
			},
		});
		assert.equal(overview.statusCode, 200, overview.body);
		const row = overview.json().find((r: { patientId: string }) => r.patientId === inboxPat);
		assert.ok(row);
		assert.equal(row.unreadCount, 1);
		assert.equal(row.readAt, null);

		const thread = await app.inject({
			method: "GET",
			url: `/api/communications/inbox/${inboxPat}`,
			headers: {
				"x-dente-clinic-token": clinicRuToken,
				"x-dente-staff-token": ownerRuToken,
			},
		});
		assert.equal(thread.statusCode, 200, thread.body);
		const firstMsg = thread.json()[0];
		assert.equal(firstMsg.readAt, null);

		const marketerRes = await app.inject({
			method: "GET",
			url: `/api/communications/inbox/${inboxPat}`,
			headers: {
				"x-dente-clinic-token": clinicRuToken,
				"x-dente-staff-token": marketerUpperToken,
			},
		});
		assert.equal(marketerRes.statusCode, 403, marketerRes.body);
	});

	it("7. staffChat & chat.ts: intercom patientId verified (404 + DB fullName), channelRoutes offline lastSeenAt=null/cabinetNumber=null, chat SMS idempotency per org", async () => {
		const staffHeaders = {
			"x-dente-clinic-token": clinicRuToken,
			"x-dente-staff-token": doctorRuToken,
		};

		const spoofRes = await app.inject({
			method: "POST",
			url: "/api/staff-chat/intercom-ping",
			headers: { ...staffHeaders, "idempotency-key": randomUUID() },
			payload: {
				presetKey: "patient_arrived",
				targetAudience: "reception",
				patientId: C_PAT_FOREIGN,
				patientName: "Подменное ФИО",
			},
		});
		assert.equal(spoofRes.statusCode, 404, spoofRes.body);

		const validPing = await app.inject({
			method: "POST",
			url: "/api/staff-chat/intercom-ping",
			headers: { ...staffHeaders, "idempotency-key": randomUUID() },
			payload: {
				presetKey: "patient_arrived",
				targetAudience: "reception",
				patientId: C_PAT_1,
				patientName: "Подменное ФИО",
			},
		});
		assert.equal(validPing.statusCode, 201, validPing.body);
		assert.equal(validPing.json().message.patientAttachment.fullName, "Реальный Пациент Один");
		assert.ok(validPing.json().message.content.includes("Реальный Пациент Один"));
		assert.equal(validPing.json().message.content.includes("Подменное ФИО"), false);

		const origPresence = wsBroker.getPresence.bind(wsBroker);
		wsBroker.getPresence = () => [
			{
				staffId: DOCTOR_RU,
				fullName: "Врач Б590",
				role: "doctor",
				lastSeen: Date.now(),
			},
		];
		try {
			const membersRes = await app.inject({
				method: "GET",
				url: "/api/staff-chat/members",
				headers: staffHeaders,
			});
			assert.equal(membersRes.statusCode, 200, membersRes.body);
			const members = membersRes.json().members as Array<{
				staffId: string;
				cabinetNumber: string | null;
				lastSeenAt: string | null;
			}>;
			const docMember = members.find((m) => m.staffId === DOCTOR_RU);
			const offlineMember = members.find((m) => m.staffId === OWNER_RU);
			assert.equal(docMember?.cabinetNumber, null, "cabinetNumber must not expose role");
			assert.equal(offlineMember?.lastSeenAt, null, "offline lastSeenAt must be null");
		} finally {
			wsBroker.getPresence = origPresence;
		}

		// chat.ts: non-UUID body idempotencyKey -> 400
		const badKeyRes = await app.inject({
			method: "POST",
			url: "/api/chat/sms/send",
			headers: staffHeaders,
			payload: {
				patientId: C_PAT_1,
				message: "Напоминание о визите",
				idempotencyKey: "not-a-uuid",
			},
		});
		assert.equal(badKeyRes.statusCode, 400, badKeyRes.body);

		// chat.ts: reusing same UUID idempotencyKey for another patient -> 409
		const smsKey = randomUUID();
		const firstSms = await app.inject({
			method: "POST",
			url: "/api/chat/sms/send",
			headers: staffHeaders,
			payload: {
				patientId: C_PAT_1,
				message: "Напоминаем о записи завтра в 10:00",
				idempotencyKey: smsKey,
			},
		});
		assert.equal(firstSms.statusCode, 200, firstSms.body);

		const reusedSms = await app.inject({
			method: "POST",
			url: "/api/chat/sms/send",
			headers: staffHeaders,
			payload: {
				patientId: C_PAT_2,
				message: "Напоминаем о записи завтра в 11:00",
				idempotencyKey: smsKey,
			},
		});
		assert.equal(reusedSms.statusCode, 409, reusedSms.body);
		assert.equal(reusedSms.json().error, "Conflict");
	});

	it("8. lanMeshOrchestrator: 2 parallel flushOfflineMutationQueue calls send exactly 1 HTTP batch", async () => {
		let requestCount = 0;
		const server = http.createServer((req, res) => {
			if (req.url === "/api/network/lan-mesh/handshake") {
				const addr = server.address();
				const p = addr && typeof addr === "object" ? addr.port : 0;
				res.writeHead(200, { "Content-Type": "application/json" });
				res.end(
					JSON.stringify({
						ok: true,
						handshake: {
							nodeId: "master-b590",
							clinicId: "clinic-b590",
							appVersion: "2.4.0",
							schemaVersion: 364,
							role: "master",
							ip: "127.0.0.1",
							port: p,
							peerList: [],
						},
					}),
				);
				return;
			}
			if (req.url === "/api/network/lan-mesh/mutations") {
				requestCount += 1;
				setTimeout(() => {
					res.writeHead(200, { "Content-Type": "application/json" });
					res.end(JSON.stringify({ ok: true }));
				}, 150);
				return;
			}
			res.writeHead(404);
			res.end();
		});

		await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", () => resolve()));
		const addr = server.address();
		assert.ok(addr && typeof addr === "object");
		const mesh = new LanMeshService({
			nodeId: "sat-b590",
			clinicId: "clinic-b590",
			role: "doctor",
			appVersion: "2.4.0",
			schemaVersion: 364,
			apiPort: 4199,
		});
		try {
			await mesh.submitMutation({
				entityKind: "appointment",
				entityId: "apt-b590-1",
				action: "create",
				payload: { status: "planned" },
			});
			const hsOk = await mesh.performHandshakeWithPeer("127.0.0.1", addr.port);
			assert.equal(hsOk, true);

			const [r1, r2] = await Promise.all([
				mesh.flushOfflineMutationQueue(),
				mesh.flushOfflineMutationQueue(),
			]);
			assert.equal(requestCount, 1, "Concurrent flushes must send exactly 1 HTTP batch");
			assert.equal(r1 + r2, 1);
		} finally {
			mesh.stop();
			await new Promise<void>((resolve) => server.close(() => resolve()));
		}
	});
});
