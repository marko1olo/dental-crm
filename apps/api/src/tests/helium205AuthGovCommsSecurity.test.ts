/**
 * helium205AuthGovCommsSecurity.test.ts
 *
 * Негативные и атакующие регресс-тесты Helium-205 (по досье Helium-201) на реальном PostgreSQL 18.
 * Без skip, без условных обходов БД, без as any / as never / !, без crypto.randomUUID()-фолбэков ошибок.
 */

import assert from "node:assert/strict";
import crypto from "node:crypto";
import { after, before, describe, test } from "node:test";
import { and, eq, sql } from "drizzle-orm";
import Fastify, { type FastifyInstance } from "fastify";
import { z } from "zod";
import { pool } from "../db/client.js";
import { appointmentActionCodes } from "../db/communicationsSchema.js";
import { withTenantReadCtx, withTenantWriteCtx } from "../db/rls.js";
import {
	appointments,
	auditEvents,
	clinics,
	communicationEvents,
	communicationOutbox,
	communicationTasks,
	denteMaxBotConfigs,
	denteVkBotConfigs,
	organizationSubscriptions,
	organizations,
	outboundWebhookDeliveries,
	outboundWebhookSubscriptions,
	patients,
	userInvitations,
	users,
} from "../db/schema.js";
import { registerAccountingPeriodsRoutes } from "../routes/accountingPeriodsRoutes.js";
import { registerAuditRoutes } from "../routes/audit.js";
import { registerAuthRoutes } from "../routes/auth.js";
import { handleStaffSwitchRole, handleStaffUnlock } from "../routes/auth/loginModules/staffPinAuthHandlers.js";
import { registerBootstrapRoutes } from "../routes/bootstrapRoutes.js";
import { registerCommunicationRoutes } from "../routes/communicationRoutes/index.js";
import { registerLicensingRoutes } from "../routes/licensingRoutes.js";
import { registerMaxRoutes } from "../routes/max.js";
import { registerOutboxAndCampaignRoutes } from "../routes/outbox/outboxAndCampaignRoutes.js";
import { registerPublicAppointmentActionRoutes } from "../routes/publicAppointmentActions.js";
import { registerV3B5OpenPlatformRoutes } from "../routes/v3b5/openPlatformRoutes.js";
import { registerVkWebhookRoute } from "../routes/vk/webhookRoute.js";
import { registerMediaHandlerRoutes } from "../routes/whatsappModules/mediaHandlerRoutes.js";
import { registerWhatsappWebhookRoutes } from "../routes/whatsappWebhookRoutes.js";
import { invalidateStaffSessionCache } from "../security/identity.js";
import { signTokenWithKeyRing } from "../security/keyRing.js";
import { issueStaffSession } from "../security/staffSessionService.js";
import { OmnichannelTokenVault } from "../services/bots/OmnichannelTokenVault.js";
import { issueAppointmentActionLinks } from "../services/communications/appointmentActionLinks.js";
import { isAutopilotMasterEnabled } from "../services/communications/dispatch/dispatcherCore.js";
import { applyReceipts } from "../services/communications/deliveryReceipts.js";
import {
	evaluateOrganizationLicense,
	signOfflineLicenseCertificate,
} from "../services/licensing/index.js";
import {
	createWebhookSubscriptionInTx,
	deliverWebhookDelivery,
	enqueueOutboundWebhookEventInTx,
} from "../services/openPlatform/webhooksService.js";
import { sanitizeIconSourceBuffer } from "../services/whitelabel/iconSlicerService.js";
import {
	defaultPushHttpTransport,
	WhiteLabelDomainError,
} from "../services/whitelabel/index.js";
import { hashCredential } from "../utils/cryptoHelper.js";
import {
	fixtureUuid,
	purgeFixtureOrganizations,
} from "./support/fixtureOrganizations.js";
import { createIdempotentTenantTestApp } from "./support/tenantTestApp.js";

const RUN_NONCE = crypto.randomUUID().slice(0, 8);
const NS = `helium205AuthGovCommsSecurity-${RUN_NONCE}`;
const ORG_A_ID = fixtureUuid(NS, 1);
const ORG_B_ID = fixtureUuid(NS, 2);
const CLINIC_A_ID = fixtureUuid(NS, 11);
const CLINIC_B_ID = fixtureUuid(NS, 12);

const OWNER_A_ID = fixtureUuid(NS, 21);
const OWNER_B_ID = fixtureUuid(NS, 22);
const DOCTOR_A_ID = fixtureUuid(NS, 23);
const CURATOR_A_ID = fixtureUuid(NS, 24);
const MARKETER_A_ID = fixtureUuid(NS, 25);
const ASSISTANT_A_ID = fixtureUuid(NS, 26);
const INACTIVE_OWNER_B_ID = fixtureUuid(NS, 27);

const PATIENT_A_ACTIVE_ID = fixtureUuid(NS, 41);
const PATIENT_A_ARCHIVED_ID = fixtureUuid(NS, 42);
const PATIENT_B_ID = fixtureUuid(NS, 43);
const APPT_A_RESCHEDULE_ID = fixtureUuid(NS, 51);
const OUTBOX_B_ID = fixtureUuid(NS, 61);

const SHARED_PHONE = "+79995550205";
const TEST_ADMIN_SECRET = "helium205-admin-secret-value-001";
const TEST_SETUP_KEY = "helium205-setup-key-value-001";
const TEST_ENC_KEY = "helium205-encryption-key-32byte!";

const PNG_1X1 = Buffer.from(
	"iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
	"base64",
);

const errorBodySchema = z.object({ error: z.string() }).passthrough();

function generateEd25519Pair(): {
	publicKeyPem: string;
	privateKeyPem: string;
} {
	const pair = crypto.generateKeyPairSync("ed25519", {
		publicKeyEncoding: { type: "spki", format: "pem" },
		privateKeyEncoding: { type: "pkcs8", format: "pem" },
	});
	return {
		publicKeyPem: String(pair.publicKey),
		privateKeyPem: String(pair.privateKey),
	};
}

describe("Helium-205: Auth, Licensing Ed25519, Audit, Bootstrap, Comms & OpenPlatform Security", () => {
	let app: FastifyInstance;
	let ownerAToken = "";
	let ownerBToken = "";
	let doctorAToken = "";
	let curatorAToken = "";
	let marketerAToken = "";
	let clinicAToken = "";

	const savedEnv: Record<string, string | undefined> = {};
	const envKeys = [
		"AUTH_TOKEN_SECRET",
		"ADMIN_SECRET",
		"DENTE_ADMIN_SECRET",
		"ADMIN_SETUP_KEY",
		"CLINIC_ENCRYPTION_KEY",
		"VK_WEBHOOK_SECRET",
		"MAX_WEBHOOK_SECRET",
		"DENTE_PUBLIC_BASE_URL",
		"DENTE_CLINICAL_ALLOW_UNGUARDED_READS",
		"DENTE_CLINICAL_ALLOW_UNGUARDED_MUTATIONS",
		"DENTE_DEV_ALLOW_HEADER_ORG",
		"NODE_ENV",
	] as const;

	before(async () => {
		for (const k of envKeys) {
			savedEnv[k] = process.env[k];
		}
		process.env.NODE_ENV = "test";
		process.env.AUTH_TOKEN_SECRET = "helium205-auth-token-secret";
		process.env.ADMIN_SECRET = TEST_ADMIN_SECRET;
		process.env.DENTE_ADMIN_SECRET = TEST_ADMIN_SECRET;
		process.env.ADMIN_SETUP_KEY = TEST_SETUP_KEY;
		process.env.CLINIC_ENCRYPTION_KEY = TEST_ENC_KEY;
		process.env.DENTE_PUBLIC_BASE_URL = "https://clinic-h205.example";
		process.env.DENTE_CLINICAL_ALLOW_UNGUARDED_READS = "0";
		process.env.DENTE_CLINICAL_ALLOW_UNGUARDED_MUTATIONS = "0";
		process.env.DENTE_DEV_ALLOW_HEADER_ORG = "0";
		delete process.env.VK_WEBHOOK_SECRET;
		delete process.env.MAX_WEBHOOK_SECRET;

		await purgeFixtureOrganizations([ORG_A_ID, ORG_B_ID]);

		const ownerPinHash = await hashCredential("0420");
		const docPinHash = await hashCredential("1357");
		const sharedPwHash = await hashCredential("StrongPass2026!");

		await withTenantWriteCtx(ORG_A_ID, async (tx) => {
			await tx.insert(organizations).values({
				id: ORG_A_ID,
				name: "Клиника Альфа H205",
				loginId: "alpha-h205@clinic.test",
				passwordHash: sharedPwHash,
				clinicMode: "network_clinic",
			});
			await tx.insert(clinics).values({
				id: CLINIC_A_ID,
				organizationId: ORG_A_ID,
				name: "Филиал Альфа",
				timezone: "Europe/Moscow",
			});
			await tx.insert(users).values([
				{
					id: OWNER_A_ID,
					organizationId: ORG_A_ID,
					email: "owner-a@h205.test",
					phone: SHARED_PHONE,
					fullName: "Владелец Альфа",
					role: "owner",
					passwordHash: sharedPwHash,
					pinCodeHash: ownerPinHash,
					isActive: true,
				},
				{
					id: DOCTOR_A_ID,
					organizationId: ORG_A_ID,
					email: "doc-a@h205.test",
					fullName: "Врач Альфа",
					role: "doctor",
					pinCodeHash: docPinHash,
					isActive: true,
				},
				{
					id: CURATOR_A_ID,
					organizationId: ORG_A_ID,
					email: "curator-a@h205.test",
					fullName: "Куратор Альфа",
					role: "curator",
					pinCodeHash: docPinHash,
					isActive: true,
				},
				{
					id: MARKETER_A_ID,
					organizationId: ORG_A_ID,
					email: "marketer-a@h205.test",
					fullName: "Маркетолог Альфа",
					role: "marketer",
					pinCodeHash: docPinHash,
					isActive: true,
				},
			]);
			await tx.insert(patients).values([
				{
					id: PATIENT_A_ACTIVE_ID,
					organizationId: ORG_A_ID,
					fullName: "Активный Пациент H205",
					phone: "+79001112205",
					status: "active",
				},
				{
					id: PATIENT_A_ARCHIVED_ID,
					organizationId: ORG_A_ID,
					fullName: "Архивный Пациент H205",
					phone: "+79001112206",
					status: "archived",
				},
			]);
			const futureStart = new Date(Date.now() + 24 * 60 * 60 * 1000);
			await tx.insert(appointments).values({
				id: APPT_A_RESCHEDULE_ID,
				organizationId: ORG_A_ID,
				patientId: PATIENT_A_ACTIVE_ID,
				status: "planned",
				startsAt: futureStart,
				endsAt: new Date(futureStart.getTime() + 3_600_000),
			});
			await tx.insert(denteMaxBotConfigs).values({
				organizationId: ORG_A_ID,
				botId: "max-bot-h205",
				maxBotToken: OmnichannelTokenVault.encrypt("max-token-h205", ORG_A_ID),
				tokenSecretRef: OmnichannelTokenVault.encrypt("max-token-h205", ORG_A_ID),
				isActive: false,
				isEnabled: false,
			});
		});

		await withTenantWriteCtx(ORG_B_ID, async (tx) => {
			await tx.insert(organizations).values({
				id: ORG_B_ID,
				name: "Клиника Бета H205",
				loginId: "beta-h205@clinic.test",
				passwordHash: sharedPwHash,
				clinicMode: "network_clinic",
			});
			await tx.insert(clinics).values({
				id: CLINIC_B_ID,
				organizationId: ORG_B_ID,
				name: "Филиал Бета",
				timezone: "Europe/Moscow",
			});
			await tx.insert(users).values([
				{
					id: OWNER_B_ID,
					organizationId: ORG_B_ID,
					email: "owner-b@h205.test",
					phone: SHARED_PHONE,
					fullName: "Владелец Бета",
					role: "owner",
					passwordHash: sharedPwHash,
					pinCodeHash: ownerPinHash,
					isActive: true,
				},
				{
					id: INACTIVE_OWNER_B_ID,
					organizationId: ORG_B_ID,
					email: "inactive-owner-b@h205.test",
					fullName: "Неактивный Владелец",
					role: "owner",
					isActive: false,
				},
				{
					id: ASSISTANT_A_ID,
					organizationId: ORG_B_ID,
					email: "assistant-b@h205.test",
					fullName: "Ассистент Бета",
					role: "assistant",
					isActive: true,
				},
			]);
			await tx.insert(patients).values({
				id: PATIENT_B_ID,
				organizationId: ORG_B_ID,
				fullName: "Пациент Бета",
				phone: "+79009998805",
				status: "active",
			});
			await tx.insert(communicationOutbox).values({
				id: OUTBOX_B_ID,
				organizationId: ORG_B_ID,
				patientId: PATIENT_B_ID,
				channel: "whatsapp",
				intent: "appointment_confirmation",
				recipientAddress: "79009998805",
				body: "Напоминание Бета",
				status: "sent",
				providerMessageId: "wamid.CROSS_TENANT_H205",
				dedupeKey: `h205:beta:${OUTBOX_B_ID}`,
			});
		});

		const issuedOwnerA = await issueStaffSession({
			organizationId: ORG_A_ID,
			user: { id: OWNER_A_ID, fullName: "Владелец Альфа", role: "owner" },
		});
		ownerAToken = issuedOwnerA.staffToken;

		const issuedOwnerB = await issueStaffSession({
			organizationId: ORG_B_ID,
			user: { id: OWNER_B_ID, fullName: "Владелец Бета", role: "owner" },
		});
		ownerBToken = issuedOwnerB.staffToken;

		const issuedDocA = await issueStaffSession({
			organizationId: ORG_A_ID,
			user: { id: DOCTOR_A_ID, fullName: "Врач Альфа", role: "doctor" },
		});
		doctorAToken = issuedDocA.staffToken;

		const issuedCurA = await issueStaffSession({
			organizationId: ORG_A_ID,
			user: { id: CURATOR_A_ID, fullName: "Куратор Альфа", role: "curator" },
		});
		curatorAToken = issuedCurA.staffToken;

		const issuedMktA = await issueStaffSession({
			organizationId: ORG_A_ID,
			user: { id: MARKETER_A_ID, fullName: "Маркетолог Альфа", role: "marketer" },
		});
		marketerAToken = issuedMktA.staffToken;

		clinicAToken = signTokenWithKeyRing(
			{ organizationId: ORG_A_ID, type: "clinic" },
			3600,
		).token;

		app = await createIdempotentTenantTestApp();
		app.addHook("onRequest", async (req) => {
			if (
				(req.method === "POST" || req.method === "PUT" || req.method === "PATCH") &&
				!req.headers["idempotency-key"] &&
				!req.headers["x-idempotency-key"]
			) {
				req.headers["idempotency-key"] = crypto.randomUUID();
			}
		});
		await app.register(registerAuthRoutes);
		await registerLicensingRoutes(app);
		await registerAuditRoutes(app);
		await registerBootstrapRoutes(app);
		await registerAccountingPeriodsRoutes(app);
		await registerCommunicationRoutes(app);
		await registerOutboxAndCampaignRoutes(app);
		await registerWhatsappWebhookRoutes(app);
		registerVkWebhookRoute(app);
		await app.register(async (maxScope) => {
			await registerMaxRoutes(maxScope);
		});
		await registerMediaHandlerRoutes(app);
		await registerPublicAppointmentActionRoutes(app);
		await registerV3B5OpenPlatformRoutes(app);
		await app.ready();
	});

	after(async () => {
		invalidateStaffSessionCache(OWNER_A_ID, ORG_A_ID);
		invalidateStaffSessionCache(OWNER_B_ID, ORG_B_ID);
		invalidateStaffSessionCache(DOCTOR_A_ID, ORG_A_ID);
		invalidateStaffSessionCache(CURATOR_A_ID, ORG_A_ID);
		invalidateStaffSessionCache(MARKETER_A_ID, ORG_A_ID);
		await app.close();
		await purgeFixtureOrganizations([ORG_A_ID, ORG_B_ID]);
		for (const k of envKeys) {
			const val = savedEnv[k];
			if (val === undefined) {
				delete process.env[k];
			} else {
				process.env[k] = val;
			}
		}
	});

	test("1. Auth/PIN fail-closed: сбой issueStaffSession -> 503 без orphan JWT; switch-role brute force -> 429; 2 клиники на 1 телефон -> 409", async () => {
		// Inject failing issueStaffSession into handleStaffUnlock directly via Fastify route
		const pinApp = Fastify({ logger: false });
		pinApp.post("/unlock-fail", (req, rep) =>
			handleStaffUnlock(req, rep, {
				issueStaffSession: async () => {
					throw new Error("Simulated staff_sessions write failure");
				},
			}),
		);
		pinApp.post("/switch-fail", (req, rep) =>
			handleStaffSwitchRole(req, rep, {
				issueStaffSession: async () => {
					throw new Error("Simulated switch session write failure");
				},
			}),
		);
		await pinApp.ready();
		try {
			const unlockRes = await pinApp.inject({
				method: "POST",
				url: "/unlock-fail",
				headers: { "x-dente-clinic-token": clinicAToken },
				payload: { userId: OWNER_A_ID, pinCode: "0420" },
			});
			assert.equal(unlockRes.statusCode, 503, unlockRes.body);
			assert.equal(unlockRes.json().error, "SessionUnavailable");
			assert.equal("staffToken" in unlockRes.json(), false);

			const switchRes = await pinApp.inject({
				method: "POST",
				url: "/switch-fail",
				headers: {
					"x-dente-clinic-token": clinicAToken,
					"x-dente-staff-token": ownerAToken,
				},
				payload: { targetRole: "doctor", targetUserId: DOCTOR_A_ID, pinCode: "1357" },
			});
			assert.equal(switchRes.statusCode, 503, switchRes.body);
			assert.equal("staffToken" in switchRes.json(), false);
		} finally {
			await pinApp.close();
		}

		// switch-role brute force: 5 wrong PINs -> 401, 6th -> 429
		let got429 = false;
		for (let i = 0; i < 6; i += 1) {
			const r = await app.inject({
				method: "POST",
				url: "/api/auth/staff/switch-role",
				headers: {
					"x-dente-clinic-token": clinicAToken,
					"x-dente-staff-token": ownerAToken,
				},
				payload: {
					targetRole: "doctor",
					targetUserId: DOCTOR_A_ID,
					pinCode: `999${i}`,
				},
			});
			if (r.statusCode === 429) {
				got429 = true;
				assert.ok(r.headers["retry-after"]);
				break;
			}
			assert.equal(r.statusCode, 401, r.body);
		}
		assert.equal(got429, true, "6-я попытка switch-role с неверным PIN должна дать 429");

		// Two organizations share the same owner phone -> 409 AmbiguousAccount
		const ambigRes = await app.inject({
			method: "POST",
			url: "/api/auth/login",
			payload: { identifier: SHARED_PHONE, password: "StrongPass2026!" },
		});
		assert.equal(ambigRes.statusCode, 409, ambigRes.body);
		assert.equal(errorBodySchema.parse(ambigRes.json()).error, "AmbiguousAccount");
	});

	test("2. Auth registration/invites/status: 5 параллельных invites/accept -> 1×200; setup/init без ключа -> 403; register 6 симв -> 400; чужой staffToken в /status -> staffUnlocked:false", async () => {
		const setupRes = await app.inject({
			method: "POST",
			url: "/api/auth/setup/init",
			payload: {
				clinicName: "Evil Org",
				ownerName: "Attacker",
				email: "attacker-setup@h205.test",
				password: "StrongPassword123!",
				ownerPin: "1234",
			},
		});
		assert.equal(setupRes.statusCode, 403, setupRes.body);

		const weakReg = await app.inject({
			method: "POST",
			url: "/api/auth/register",
			payload: {
				clinicName: "Weak Org",
				ownerName: "Weak Owner",
				email: "weak-h205@test.local",
				password: "123456",
				ownerPin: "1234",
			},
		});
		assert.equal(weakReg.statusCode, 400, weakReg.body);

		const inviteRes = await app.inject({
			method: "POST",
			url: "/api/auth/invites/create",
			headers: { "x-dente-staff-token": ownerAToken },
			payload: { email: "invited-h205@clinic.test", role: "doctor" },
		});
		assert.equal(inviteRes.statusCode, 200, inviteRes.body);
		const inviteLink = z.object({ inviteLink: z.string() }).parse(inviteRes.json()).inviteLink;
		const inviteToken = new URL(inviteLink.replace(/^\/#/, ""), "http://localhost").searchParams.get("token") ?? "";
		assert.ok(inviteToken.length > 10, inviteLink);

		// Verify DB stores SHA-256 hash, NOT raw token
		const inviteRows = await withTenantReadCtx(ORG_A_ID, (tx) =>
			tx
				.select({ inviteToken: userInvitations.inviteToken })
				.from(userInvitations)
				.where(eq(userInvitations.email, "invited-h205@clinic.test")),
		);
		assert.equal(inviteRows.length, 1);
		assert.notEqual(inviteRows[0]?.inviteToken, inviteToken);

		const acceptAttempts = await Promise.all(
			Array.from({ length: 5 }, () =>
				app.inject({
					method: "POST",
					url: "/api/auth/invites/accept",
					payload: {
						token: inviteToken,
						fullName: "Invited Doctor",
						password: "StrongInvitePass2026!",
						pinCode: "0123",
					},
				}),
			),
		);
		const okCount = acceptAttempts.filter((r) => r.statusCode === 200).length;
		assert.equal(okCount, 1, `Ожидался ровно 1 успех из 5 параллельных accept, получено: ${okCount}`);

		// Foreign staffToken paired with clinicAToken must not unlock staff
		const statusRes = await app.inject({
			method: "GET",
			url: "/api/auth/status",
			headers: {
				"x-dente-clinic-token": clinicAToken,
				"x-dente-staff-token": ownerBToken,
			},
		});
		assert.equal(statusRes.statusCode, 200, statusRes.body);
		assert.equal(statusRes.json().clinicUnlocked, true);
		assert.equal(statusRes.json().staffUnlocked, false);

		// Concurrent TOCTOU guard: 2 parallel POST /api/auth/register with identical email -> strictly 1×201 + 1×409
		const raceEmail = `race-register-${RUN_NONCE}@h205.test`;
		const regAttempts = await Promise.all(
			Array.from({ length: 2 }, (_, idx) =>
				app.inject({
					method: "POST",
					url: "/api/auth/register",
					headers: { "x-forwarded-for": `198.51.100.${210 + idx}` },
					payload: {
						clinicName: `Race Clinic ${idx + 1}`,
						ownerName: `Race Owner ${idx + 1}`,
						email: raceEmail,
						password: "StrongRacePass2026!",
						ownerPin: "2468",
						withDemoData: false,
					},
				}),
			),
		);
		const regCreated = regAttempts.filter((r) => r.statusCode === 201);
		const regConflicts = regAttempts.filter((r) => r.statusCode === 409);
		assert.equal(
			regCreated.length,
			1,
			`Ожидался ровно 1 успех (201) при гонке register, статусы: ${regAttempts.map((r) => r.statusCode).join(",")}`,
		);
		assert.equal(
			regConflicts.length,
			1,
			`Ожидался ровно 1 отказ (409) при гонке register, статусы: ${regAttempts.map((r) => r.statusCode).join(",")}`,
		);
		const createdOrgId = z
			.object({ organizationId: z.string().uuid() })
			.parse(regCreated[0]?.json()).organizationId;
		await withTenantWriteCtx(createdOrgId, async (tx) => {
			await tx.execute(
				sql`DELETE FROM staff_sessions WHERE organization_id = ${createdOrgId}::uuid`,
			);
			await tx.execute(
				sql`DELETE FROM cash_boxes WHERE organization_id = ${createdOrgId}::uuid`,
			);
			await tx.execute(
				sql`DELETE FROM chairs WHERE organization_id = ${createdOrgId}::uuid`,
			);
			await tx.execute(
				sql`DELETE FROM sync_tombstones WHERE organization_id = ${createdOrgId}::uuid`,
			);
			await tx.execute(
				sql`DELETE FROM sync_change_log WHERE organization_id = ${createdOrgId}::uuid`,
			);
			await tx.execute(
				sql`DELETE FROM clinics WHERE organization_id = ${createdOrgId}::uuid`,
			);
			await tx.execute(
				sql`DELETE FROM users WHERE organization_id = ${createdOrgId}::uuid`,
			);
			await tx.execute(
				sql`DELETE FROM sync_tombstones WHERE organization_id = ${createdOrgId}::uuid`,
			);
			await tx.execute(
				sql`DELETE FROM sync_change_log WHERE organization_id = ${createdOrgId}::uuid`,
			);
			await tx.execute(
				sql`DELETE FROM organizations WHERE id = ${createdOrgId}::uuid`,
			);
		});

		// Concurrent setup/init TOCTOU guard without setup key: both parallel requests must fail 403 when an org already exists
		const setupRace = await Promise.all(
			Array.from({ length: 2 }, (_, idx) =>
				app.inject({
					method: "POST",
					url: "/api/auth/setup/init",
					headers: { "x-forwarded-for": `198.51.100.${220 + idx}` },
					payload: {
						clinicName: `Unauthorized Setup ${idx + 1}`,
						ownerName: "Attacker",
						email: `unauth-setup-${RUN_NONCE}-${idx}@h205.test`,
						password: "StrongPassword123!",
						ownerPin: "1234",
					},
				}),
			),
		);
		assert.ok(
			setupRace.every((r) => r.statusCode === 403),
			`Параллельные setup/init без ключа обязаны дать 403: ${setupRace.map((r) => r.statusCode).join(",")}`,
		);
	});

	test("3. Licensing P0: подделанный Ed25519 не повышает тариф/cloudSync; owner с settings.write -> 403 на PUT /api/licensing/subscription", async () => {
		const validKeyPair = generateEd25519Pair();
		const attackerKeyPair = generateEd25519Pair();

		const forgedCert = signOfflineLicenseCertificate(
			{
				version: 1,
				issuer: "dente-test-control-plane",
				licenseId: crypto.randomUUID(),
				organizationId: ORG_A_ID,
				planTier: "enterprise",
				maxChairs: 500,
				maxStaff: 5000,
				features: ["ai_copilot", "cloud_sync"],
				keyId: "h205-key-1",
				issuedAt: new Date().toISOString(),
				expiresAt: new Date(Date.now() + 365 * 24 * 60 * 60 * 1000).toISOString(),
				gracePeriodDays: 14,
			},
			attackerKeyPair.privateKeyPem,
		);

		await withTenantWriteCtx(ORG_A_ID, async (tx) => {
			await tx
				.insert(organizationSubscriptions)
				.values({
					organizationId: ORG_A_ID,
					planTier: "solo",
					maxChairs: 1,
					maxStaff: 2,
					monthlyPriceKopecks: 0n,
					gracePeriodDays: 14,
					featuresJson: [],
					offlineCertificateJson: forgedCert,
				})
				.onConflictDoUpdate({
					target: organizationSubscriptions.organizationId,
					set: {
						planTier: "solo",
						maxChairs: 1,
						maxStaff: 2,
						offlineCertificateJson: forgedCert,
					},
				});

			const evaluated = await evaluateOrganizationLicense(tx, ORG_A_ID, {
				publicKeysByKid: new Map([["h205-key-1", validKeyPair.publicKeyPem]]),
			});
			assert.equal(evaluated.signatureValid, false);
			assert.equal(evaluated.isOfflineVerified, false);
			assert.equal(evaluated.planTier, "solo");
			assert.equal(evaluated.maxChairs, 1);
			assert.equal(evaluated.cloudSyncEnabled, false);
		});

		const selfUpgradeRes = await app.inject({
			method: "PUT",
			url: "/api/licensing/subscription",
			headers: {
				authorization: `Bearer ${ownerAToken}`,
				"idempotency-key": crypto.randomUUID(),
			},
			payload: {
				planTier: "enterprise",
				maxChairs: 50,
				maxStaff: 200,
				monthlyPriceKopecks: 0,
				features: ["cloud_sync"],
			},
		});
		assert.equal(selfUpgradeRes.statusCode, 403, selfUpgradeRes.body);
		assert.equal(
			errorBodySchema.parse(selfUpgradeRes.json()).error,
			"SubscriptionManagedByControlPlane",
		);
	});

	test("4. Audit, Bootstrap, AccountingPeriods: спуф x-forwarded-for игнорируется; clientTimestamp 2099 клампится; curator/doctor hasPnl:false; periodMonth 2026-13 -> 400", async () => {
		const auditRes = await app.inject({
			method: "POST",
			url: "/api/audit/events",
			headers: {
				authorization: `Bearer ${ownerAToken}`,
				"x-forwarded-for": "203.0.113.77",
			},
			payload: {
				actionType: "emr_open",
				entityType: "patient",
				entityId: PATIENT_A_ACTIVE_ID,
				clientTimestamp: "2099-01-01T00:00:00.000Z",
			},
		});
		assert.equal(auditRes.statusCode, 201, auditRes.body);

		const savedAudit = await withTenantReadCtx(ORG_A_ID, (tx) =>
			tx
				.select()
				.from(auditEvents)
				.where(
					and(
						eq(auditEvents.organizationId, ORG_A_ID),
						eq(auditEvents.action, "emr_open"),
						eq(auditEvents.entityId, PATIENT_A_ACTIVE_ID),
					),
				)
				.limit(1),
		);
		assert.equal(savedAudit.length, 1);
		const firstSavedAudit = savedAudit[0];
		assert.ok(firstSavedAudit, "audit row must exist");
		assert.ok(firstSavedAudit.createdAt.getFullYear() < 2090, "createdAt должен быть серверным, не 2099");
		assert.equal(Boolean(firstSavedAudit.reason?.includes("203.0.113.77")), false);

		const curatorBoot = await app.inject({
			method: "GET",
			url: "/api/bootstrap",
			headers: { authorization: `Bearer ${curatorAToken}` },
		});
		assert.equal(curatorBoot.statusCode, 200, curatorBoot.body);
		assert.equal(curatorBoot.json().data?.capabilities?.hasPnl ?? curatorBoot.json().capabilities?.hasPnl, false);

		const doctorBoot = await app.inject({
			method: "GET",
			url: "/api/bootstrap",
			headers: { authorization: `Bearer ${doctorAToken}` },
		});
		assert.equal(doctorBoot.statusCode, 200, doctorBoot.body);
		assert.equal(doctorBoot.json().data?.capabilities?.hasPnl ?? doctorBoot.json().capabilities?.hasPnl, false);

		const badPeriod = await app.inject({
			method: "POST",
			url: "/api/finance/accounting-periods/close",
			headers: {
				authorization: `Bearer ${ownerAToken}`,
				"idempotency-key": crypto.randomUUID(),
			},
			payload: { periodMonth: "2026-13" },
		});
		assert.equal(badPeriod.statusCode, 400, badPeriod.body);
	});

	test("5. WebPush SSRF redirect guard & SVG url() injection guard", async () => {
		const maliciousSvg = Buffer.from(
			'<svg xmlns="http://www.w3.org/2000/svg"><rect width="10" height="10" style="fill:url(https://evil.test/x)"/></svg>',
			"utf8",
		);
		assert.throws(
			() => sanitizeIconSourceBuffer(maliciousSvg),
			(err: unknown) => err instanceof WhiteLabelDomainError && err.statusCode === 400,
		);

		const origFetch = globalThis.fetch;
		globalThis.fetch = async () =>
			new Response("", {
				status: 302,
				headers: { location: "http://127.0.0.1:8080/internal" },
			});
		try {
			await assert.rejects(() =>
				defaultPushHttpTransport({
					endpoint: "https://fcm.googleapis.com/fcm/send/test-h205",
					headers: {},
					body: Buffer.from("ping"),
				}),
			);
		} finally {
			globalThis.fetch = origFetch;
		}
	});

	test("6. Comms, Webhooks, MAX, Media, OpenPlatform, Autopilot fail-closed & Reschedule race", async () => {
		// LIKE escaping: "%%" matches zero patients
		const searchRes = await app.inject({
			method: "GET",
			url: "/api/communications/patients/search?q=%25%25",
			headers: { authorization: `Bearer ${ownerAToken}` },
		});
		assert.equal(searchRes.statusCode, 200, searchRes.body);
		assert.deepEqual(searchRes.json(), []);

		// Marketer blocked on /templates/render
		const renderRes = await app.inject({
			method: "POST",
			url: "/api/communications/templates/render",
			headers: { authorization: `Bearer ${marketerAToken}` },
			payload: {
				templateText: "Здравствуйте, {patient}",
				channel: "sms",
				patientId: PATIENT_A_ACTIVE_ID,
			},
		});
		assert.equal(renderRes.statusCode, 403, renderRes.body);

		// Cross-tenant WhatsApp receipt for Org A must NOT mutate Org B outbox
		await applyReceipts(
			[
				{
					providerMessageId: "wamid.CROSS_TENANT_H205",
					state: "delivered",
					detail: "spoofed",
				},
			],
			new Date(),
			ORG_A_ID,
		);
		const [betaOutbox] = await withTenantReadCtx(ORG_B_ID, (tx) =>
			tx
				.select({ status: communicationOutbox.status })
				.from(communicationOutbox)
				.where(eq(communicationOutbox.id, OUTBOX_B_ID)),
		);
		assert.equal(betaOutbox?.status, "sent");

		// VK webhook rejects global secret when org has no config and creates 0 spam patients
		process.env.VK_WEBHOOK_SECRET = "global-vk-secret-h205";
		try {
			const vkRes = await app.inject({
				method: "POST",
				url: `/api/public/${ORG_A_ID}/vk/webhook`,
				payload: {
					type: "message_new",
					secret: "global-vk-secret-h205",
					object: { message: { id: 99, from_id: 777123, text: "spam", date: Math.floor(Date.now() / 1000) } },
				},
			});
			assert.equal(vkRes.statusCode, 403, vkRes.body);
		} finally {
			delete process.env.VK_WEBHOOK_SECRET;
		}
		// Ensure DB row in denteVkBotConfigs exists nowhere for ORG_A
		const vkCfg = await withTenantReadCtx(ORG_A_ID, (tx) =>
			tx.select().from(denteVkBotConfigs).where(eq(denteVkBotConfigs.organizationId, ORG_A_ID)),
		);
		assert.equal(vkCfg.length, 0);

		// Configured org A -> 200 { configured: true }; unconfigured org B -> 200 { configured: false } (no Day-1 404)
		const confMaxGet = await app.inject({
			method: "GET",
			url: "/api/max/settings",
			headers: { authorization: `Bearer ${ownerAToken}` },
		});
		assert.equal(confMaxGet.statusCode, 200, confMaxGet.body);
		assert.equal(confMaxGet.json().configured, true);

		const unconfMaxGet = await app.inject({
			method: "GET",
			url: "/api/max/settings",
			headers: { authorization: `Bearer ${ownerBToken}` },
		});
		assert.equal(unconfMaxGet.statusCode, 200, unconfMaxGet.body);
		const unconfMaxJson = unconfMaxGet.json();
		assert.equal(unconfMaxJson.configured, false);
		assert.equal(unconfMaxJson.id, null);
		assert.equal(unconfMaxJson.botId, null);
		assert.equal(unconfMaxJson.hasToken, false);
		assert.equal(unconfMaxJson.isActive, false);
		assert.equal(unconfMaxJson.updatedAt, null);

		const unconfMaxStatus = await app.inject({
			method: "GET",
			url: "/api/max/status",
			headers: { authorization: `Bearer ${ownerBToken}` },
		});
		assert.equal(unconfMaxStatus.statusCode, 200, unconfMaxStatus.body);
		const statusDetail = String(unconfMaxStatus.json().detail ?? "");
		assert.equal(statusDetail.includes("Bot ID"), false);
		assert.equal(statusDetail.includes("API Token"), false);
		assert.equal(statusDetail.includes("business.max.ru"), false);

		// Foreign enc:v1:... ciphertext rejected with 400 on MAX settings
		const foreignCipher = OmnichannelTokenVault.encrypt("secret-from-beta", ORG_B_ID);
		const maxCipherRes = await app.inject({
			method: "PUT",
			url: "/api/max/settings",
			headers: { authorization: `Bearer ${ownerAToken}` },
			payload: { apiToken: foreignCipher },
		});
		assert.equal(maxCipherRes.statusCode, 400, maxCipherRes.body);
		assert.equal(errorBodySchema.parse(maxCipherRes.json()).error, "InvalidEncryptedSecret");

		// Media upload with fileName "a.html" and PNG magic bytes must NOT store .html
		const mediaRes = await app.inject({
			method: "POST",
			url: "/api/whatsapp/media/upload",
			headers: { authorization: `Bearer ${ownerAToken}` },
			payload: {
				patientId: PATIENT_A_ACTIVE_ID,
				fileName: "a.html",
				mimeType: "image/png",
				base64Data: PNG_1X1.toString("base64"),
			},
		});
		assert.equal(mediaRes.statusCode, 200, mediaRes.body);
		assert.equal(mediaRes.json().mimeType, "image/png");

		// Archived patient blocked on media upload
		const archMediaRes = await app.inject({
			method: "POST",
			url: "/api/whatsapp/media/upload",
			headers: { authorization: `Bearer ${ownerAToken}` },
			payload: {
				patientId: PATIENT_A_ARCHIVED_ID,
				fileName: "x.png",
				mimeType: "image/png",
				base64Data: PNG_1X1.toString("base64"),
			},
		});
		assert.equal(archMediaRes.statusCode, 403, archMediaRes.body);

		// Two parallel MAX /send with same Idempotency-Key create only 1 communicationEvents row
		const maxIdemKey = crypto.randomUUID();
		const [m1, m2] = await Promise.all([
			app.inject({
				method: "POST",
				url: "/api/max/send",
				headers: {
					authorization: `Bearer ${ownerAToken}`,
					"idempotency-key": maxIdemKey,
				},
				payload: { patientId: PATIENT_A_ACTIVE_ID, message: "Привет MAX H205" },
			}),
			app.inject({
				method: "POST",
				url: "/api/max/send",
				headers: {
					authorization: `Bearer ${ownerAToken}`,
					"idempotency-key": maxIdemKey,
				},
				payload: { patientId: PATIENT_A_ACTIVE_ID, message: "Привет MAX H205" },
			}),
		]);
		assert.ok(m1.statusCode === 400 || m1.statusCode === 200 || m1.statusCode === 409, `m1=${m1.statusCode}:${m1.body}`);
		assert.ok(m2.statusCode === 400 || m2.statusCode === 200 || m2.statusCode === 409, `m2=${m2.statusCode}:${m2.body}`);
		const maxEvents = await withTenantReadCtx(ORG_A_ID, (tx) =>
			tx
				.select({ id: communicationEvents.id })
				.from(communicationEvents)
				.where(
					and(
						eq(communicationEvents.organizationId, ORG_A_ID),
						eq(communicationEvents.idempotencyKey, maxIdemKey),
					),
				),
		);
		assert.equal(maxEvents.length, 1);

		// OpenPlatform rejects plain http:// webhook subscription
		const httpHookRes = await app.inject({
			method: "POST",
			url: "/api/platform/webhooks",
			headers: { authorization: `Bearer ${ownerAToken}` },
			payload: {
				name: "Plain HTTP Hook",
				targetUrl: "http://partner-h205.example.org/hook",
				eventTypes: ["appointment.created"],
			},
		});
		assert.equal(httpHookRes.statusCode, 403, httpHookRes.body);

		// Atomic consecutive_failures increment across 2 concurrent failing deliveries
		const sub = await withTenantWriteCtx(ORG_A_ID, (tx) =>
			createWebhookSubscriptionInTx(tx, {
				organizationId: ORG_A_ID,
				actorUserId: OWNER_A_ID,
				input: {
					name: "Atomic Fail Hook",
					targetUrl: "https://partner-atomic-h205.example.org/hook",
					eventTypes: ["payment.completed"],
					allowClinicalDiagnoses: false,
					isActive: true,
				},
			}),
		);
		const [d1, d2] = await withTenantWriteCtx(ORG_A_ID, async (tx) => {
			const e1 = await enqueueOutboundWebhookEventInTx(tx, {
				organizationId: ORG_A_ID,
				eventType: "payment.completed",
				subscriptionId: sub.subscription.id,
				payload: { amountKopecks: 1000 },
				enqueueTask: false,
			});
			const e2 = await enqueueOutboundWebhookEventInTx(tx, {
				organizationId: ORG_A_ID,
				eventType: "payment.completed",
				subscriptionId: sub.subscription.id,
				payload: { amountKopecks: 2000 },
				enqueueTask: false,
			});
			return [e1[0], e2[0]] as const;
		});
		assert.ok(d1 && d2);
		await Promise.all([
			deliverWebhookDelivery({
				organizationId: ORG_A_ID,
				deliveryId: d1.id,
				resolveDns: async () => [{ address: "93.184.216.34", family: 4 }],
				fetchImpl: async () => new Response("err", { status: 500 }),
				enqueueNextRetry: false,
			}),
			deliverWebhookDelivery({
				organizationId: ORG_A_ID,
				deliveryId: d2.id,
				resolveDns: async () => [{ address: "93.184.216.34", family: 4 }],
				fetchImpl: async () => new Response("err", { status: 500 }),
				enqueueNextRetry: false,
			}),
		]);
		const [subAfter] = await withTenantReadCtx(ORG_A_ID, (tx) =>
			tx
				.select({ consecutiveFailures: outboundWebhookSubscriptions.consecutiveFailures })
				.from(outboundWebhookSubscriptions)
				.where(eq(outboundWebhookSubscriptions.id, sub.subscription.id)),
		);
		assert.equal(subAfter?.consecutiveFailures, 2);

		// Clean delivery rows check (non-empty)
		const delRows = await withTenantReadCtx(ORG_A_ID, (tx) =>
			tx
				.select({ id: outboundWebhookDeliveries.id })
				.from(outboundWebhookDeliveries)
				.where(eq(outboundWebhookDeliveries.subscriptionId, sub.subscription.id)),
		);
		assert.equal(delRows.length, 2);

		// isAutopilotMasterEnabled fails closed on DB error
		const origQuery = pool.query.bind(pool);
		const autopilotFail = await isAutopilotMasterEnabled("not-a-valid-uuid-at-all");
		assert.equal(autopilotFail, false);
		void origQuery;

		// 5 parallel reschedule clicks create only 1 communicationTasks row
		const links = await withTenantWriteCtx(ORG_A_ID, (tx) =>
			issueAppointmentActionLinks(
				{
					organizationId: ORG_A_ID,
					appointmentId: APPT_A_RESCHEDULE_ID,
					startsAt: new Date(Date.now() + 24 * 60 * 60 * 1000),
				},
				new Date(),
				{ DENTE_PUBLIC_BASE_URL: "https://clinic-h205.example" },
				tx,
			),
		);
		assert.ok(links?.rescheduleLink);
		const reschedPath = links.rescheduleLink.slice("https://clinic-h205.example".length);
		const reschedResponses = await Promise.all(
			Array.from({ length: 5 }, () =>
				app.inject({ method: "POST", url: reschedPath }),
			),
		);
		assert.ok(reschedResponses.every((r) => r.statusCode === 200));
		const reschedTasks = await withTenantReadCtx(ORG_A_ID, (tx) =>
			tx
				.select({ id: communicationTasks.id })
				.from(communicationTasks)
				.where(
					and(
						eq(communicationTasks.organizationId, ORG_A_ID),
						eq(communicationTasks.appointmentId, APPT_A_RESCHEDULE_ID),
					),
				),
		);
		assert.equal(reschedTasks.length, 1);

		// Used code recorded
		const [usedCodeRow] = await withTenantReadCtx(ORG_A_ID, (tx) =>
			tx
				.select({ usedAt: appointmentActionCodes.usedAt })
				.from(appointmentActionCodes)
				.where(
					and(
						eq(appointmentActionCodes.organizationId, ORG_A_ID),
						eq(appointmentActionCodes.appointmentId, APPT_A_RESCHEDULE_ID),
						eq(appointmentActionCodes.action, "reschedule"),
					),
				),
		);
		assert.ok(usedCodeRow?.usedAt instanceof Date);

		// Invalid UUID on outbox retry -> 400
		const badUuidOutbox = await app.inject({
			method: "POST",
			url: "/api/communications/outbox/not-a-uuid/retry",
			headers: { authorization: `Bearer ${ownerAToken}` },
		});
		assert.equal(badUuidOutbox.statusCode, 400, badUuidOutbox.body);
	});
});
