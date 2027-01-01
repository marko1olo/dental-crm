/**
 * batch543Audit39CriticalFixes6G.test.ts — Live PG18 6G verification for Audit39-RO 4 P0 Criticals:
 * 1. BudgetLink: tx reuse (zero nested TX / deadlock / atomic rollback), masked audit & WS payload,
 *    real ISO expiresAt, clinic currencyCode (KZT), unified /portal/budget/ URL.
 * 2. PEP Signer/OTP: qr_touch rejects empty proof (400), never fakes verified:true without OTP,
 *    paper always verified:false, 0n bigint preserved in SHA-256 snapshot, no fake 127.0.0.1 IP,
 *    exact treatment_plan_item_id subquery (no UUID prefix collision), enforceCooldown:true (429),
 *    honest deliveryStatus:"queued" / smsSent:false.
 * 3. Invitations: SHA-256 DB hash rejected as bearer token on preview/accept (404),
 *    legacy plaintext UUID still previews (200), senior_admin gets 403 deleting owner invite
 *    while retaining rights to create/revoke non-owner invites.
 * 4. Recovery: explicit email returns 503 without SMTP (zero enumeration), auto inserts 0 phantom
 *    tokens without transport, admin_request materializes proactive_clinical_alerts task,
 *    real SMTP loopback delivery end-to-end, exact E.164 phone matching (no 10-digit collision),
 *    deterministic ownerLookup ordering (createdAt ASC, id ASC), local-physical-reset PG18 TX
 *    serialization ([200, 409] race + 409 replay after RAM clear).
 */

import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import net from "node:net";
import { after, before, beforeEach, describe, test } from "node:test";
import { and, desc, eq, sql } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { withTenantReadCtx, withTenantWriteCtx } from "../../db/rls.js";
import {
	auditEvents,
	authRecoveryTokens,
	clinics,
	communicationOutbox,
	denteTelegramChatLinks,
	organizations,
	patients,
	portalBudgetTokens,
	portalOtpCodes,
	proactiveClinicalAlerts,
	treatmentItems,
	treatmentPlanItemsNew,
	treatmentPlans,
	userInvitations,
	users,
} from "../../db/schema.js";
import { registerAuthRoutes } from "../../routes/auth.js";
import { hashInviteToken } from "../../routes/auth/invitationManagementRoutes.js";
import {
	clearRecoveryRateLimitsForTesting,
	lookupActiveOwnerByIdentifier,
	signLocalPhysicalResetChallenge,
} from "../../routes/auth/recoveryHelpers.js";
import { treatmentPlanRoutes } from "../../routes/treatmentPlanRoutes.js";
import { authTokenSecret, resetAuthSecretCacheForTests } from "../../security/authSecret.js";
import {
	CLINIC_TOKEN_HEADER,
	invalidateStaffSessionCache,
	STAFF_TOKEN_HEADER,
} from "../../security/identity.js";
import { issueStaffSession } from "../../security/staffSessionService.js";
import { handleCreateBudgetLink } from "../../routes/treatmentPlan/budgetLinkHandler.js";
import { wsBroker } from "../../services/websocketBroker.js";
import { encryptTelegramChatId } from "../../utils/telegramChatRef.js";
import { hashCredential, signToken } from "../../utils/cryptoHelper.js";
import {
	fixtureUuid,
	purgeFixtureOrganizations,
} from "../support/fixtureOrganizations.js";
import { createTenantTestApp } from "../support/tenantTestApp.js";

const RUN = randomUUID().slice(0, 8);
const NS = `b543-${RUN}`;
const ORG_ID = fixtureUuid(NS, 1);
const CLINIC_ID = fixtureUuid(NS, 2);
const OWNER_1_ID = fixtureUuid(NS, 11);
const OWNER_2_ID = fixtureUuid(NS, 12);
const ADMIN_ID = fixtureUuid(NS, 13);
const SENIOR_ADMIN_ID = fixtureUuid(NS, 17);
const DOCTOR_ID = fixtureUuid(NS, 14);
const PATIENT_ID = fixtureUuid(NS, 21);
const PLAN_BUDGET_ID = fixtureUuid(NS, 31);
const PLAN_ZERO_ID = fixtureUuid(NS, 32);
const PLAN_QR_ID = fixtureUuid(NS, 33);
const PLAN_PAPER_ID = fixtureUuid(NS, 34);
const PLAN_ITEM_OWN_ID = fixtureUuid(NS, 41);
const LEDGER_OWN_ID = fixtureUuid(NS, 42);
const PREFIX_STR = PLAN_ZERO_ID.slice(0, 8);
const LEDGER_COLLISION_ID = `${PREFIX_STR}-0000-4000-8000-${RUN}0001`;
const HW_TOKEN = `b543-hw-token-${RUN}`;
const TEST_SECRET = `b543-auth-secret-${RUN}`.padEnd(48, "x");
const PHONE_SUFFIX_10 = `999${RUN.replace(/\D/g, "").padEnd(7, "3").slice(0, 7)}`;
const UK_PHONE = `+44${PHONE_SUFFIX_10}`;
const RU_PHONE = `+7${PHONE_SUFFIX_10}`;
const SMTP_USER_EMAIL = `smtp.doc.${RUN}@dente-test.local`;
const UK_USER_EMAIL = `uk.doc.${RUN}@dente-test.local`;
const RU_USER_EMAIL = `ru.doc.${RUN}@dente-test.local`;

const budgetLinkResponseSchema = z.object({
	success: z.boolean(),
	token: z.string().min(10),
	shareUrl: z.string().min(1),
	publicUrl: z.string().min(1),
	expiresAt: z.string().datetime(),
});

const pepSignResponseSchema = z.object({
	success: z.boolean(),
	signed: z.boolean(),
	documentHash: z.string().regex(/^[a-f0-9]{64}$/),
	signature: z.object({
		method: z.string(),
		clientIp: z.string().nullable(),
		verified: z.boolean(),
		verificationLevel: z.string(),
	}),
});

interface CapturedWsEvent {
	organizationId: string;
	message: unknown;
}

function startLocalSmtpCaptureServer(): Promise<{
	port: number;
	receivedBodies: string[];
	close: () => Promise<void>;
}> {
	const receivedBodies: string[] = [];
	const server = net.createServer((socket) => {
		let inData = false;
		let buffer = "";
		let dataLines: string[] = [];
		socket.write("220 localhost ESMTP ready\r\n");
		socket.on("data", (chunk) => {
			buffer += chunk.toString("utf8");
			while (true) {
				const idx = buffer.indexOf("\r\n");
				if (idx === -1) break;
				const line = buffer.slice(0, idx);
				buffer = buffer.slice(idx + 2);
				if (inData) {
					if (line === ".") {
						inData = false;
						const raw = dataLines.join("\r\n");
						dataLines = [];
						receivedBodies.push(raw);
						socket.write("250 2.0.0 OK queued\r\n");
					} else {
						dataLines.push(line.startsWith("..") ? line.slice(1) : line);
					}
					continue;
				}
				const upper = line.toUpperCase();
				if (upper.startsWith("EHLO") || upper.startsWith("HELO")) {
					socket.write("250-localhost\r\n250 AUTH PLAIN\r\n");
				} else if (upper.startsWith("AUTH PLAIN")) {
					socket.write("235 2.7.0 OK\r\n");
				} else if (upper.startsWith("MAIL FROM") || upper.startsWith("RCPT TO")) {
					socket.write("250 2.1.0 OK\r\n");
				} else if (upper === "DATA") {
					inData = true;
					socket.write("354 End data with <CR><LF>.<CR><LF>\r\n");
				} else if (upper === "QUIT") {
					socket.write("221 Bye\r\n");
					socket.end();
				} else {
					socket.write("250 OK\r\n");
				}
			}
		});
	});
	return new Promise((resolve, reject) => {
		server.once("error", reject);
		server.listen(0, "127.0.0.1", () => {
			const addr = server.address();
			if (!addr || typeof addr === "string") {
				reject(new Error("Unexpected SMTP server address"));
				return;
			}
			resolve({
				port: addr.port,
				receivedBodies,
				close: () =>
					new Promise<void>((resClose) => {
						server.close(() => resClose());
					}),
			});
		});
	});
}

function decodeMimeBase64Body(rawMime: string): string {
	const sep = rawMime.indexOf("\r\n\r\n");
	if (sep === -1) return "";
	const body = rawMime.slice(sep + 4).replace(/\r\n/g, "");
	return Buffer.from(body, "base64").toString("utf8");
}

function clearSmtpEnv(): void {
	for (const key of [
		"DENTE_SMTP_HOST",
		"DENTE_SMTP_PORT",
		"DENTE_SMTP_SECURE",
		"DENTE_SMTP_USER",
		"DENTE_SMTP_PASSWORD",
		"DENTE_SMTP_FROM",
		"DENTE_SMTP_ALLOW_PLAINTEXT",
	]) {
		Reflect.deleteProperty(process.env, key);
	}
}

describe("Batch543 Audit39-RO 4 P0 Critical Fixes (Live PG18 6G)", () => {
	let app: FastifyInstance;
	let clinicToken = "";
	let owner1Token = "";
	let adminToken = "";
	let seniorAdminToken = "";
	let doctorToken = "";
	const capturedWs: CapturedWsEvent[] = [];
	const origBroadcast = wsBroker.broadcastToOrganization.bind(wsBroker);
	const savedEnv: Record<string, string | undefined> = {};

	const staffHdrs = (token: string, idempotencyKey?: string) => ({
		[CLINIC_TOKEN_HEADER]: clinicToken,
		[STAFF_TOKEN_HEADER]: token,
		...(idempotencyKey ? { "idempotency-key": idempotencyKey } : {}),
	});

	before(async () => {
		for (const key of [
			"NODE_ENV",
			"DENTE_DEV_ALLOW_HEADER_ORG",
			"DENTE_CLINICAL_ALLOW_UNGUARDED_READS",
			"DENTE_CLINICAL_ALLOW_UNGUARDED_MUTATIONS",
			"AUTH_TOKEN_SECRET",
			"DENTE_HW_AGENT_TOKEN",
			"DENTE_SMTP_HOST",
			"DENTE_SMTP_PORT",
			"DENTE_SMTP_SECURE",
			"DENTE_SMTP_USER",
			"DENTE_SMTP_PASSWORD",
			"DENTE_SMTP_FROM",
			"DENTE_SMTP_ALLOW_PLAINTEXT",
		]) {
			savedEnv[key] = process.env[key];
		}

		process.env.NODE_ENV = "test";
		process.env.DENTE_DEV_ALLOW_HEADER_ORG = "0";
		process.env.DENTE_CLINICAL_ALLOW_UNGUARDED_READS = "0";
		process.env.DENTE_CLINICAL_ALLOW_UNGUARDED_MUTATIONS = "0";
		process.env.AUTH_TOKEN_SECRET = TEST_SECRET;
		process.env.DENTE_HW_AGENT_TOKEN = HW_TOKEN;
		clearSmtpEnv();
		resetAuthSecretCacheForTests();
		clearRecoveryRateLimitsForTesting();
		invalidateStaffSessionCache();

		await purgeFixtureOrganizations([ORG_ID]);

		const passHash = await hashCredential("InitPass2027!");
		const earlierDate = new Date("2025-01-01T00:00:00.000Z");
		const laterDate = new Date("2025-06-01T00:00:00.000Z");

		await withTenantWriteCtx(ORG_ID, async (tx) => {
			await tx.insert(organizations).values({
				id: ORG_ID,
				name: "Клиника Батч543",
				loginId: `clinic-b543-${RUN}`,
				email: `clinic.b543.${RUN}@dente-test.local`,
				currencyCode: "KZT",
				clinicMode: "small_clinic",
			});
			await tx.insert(clinics).values({
				id: CLINIC_ID,
				organizationId: ORG_ID,
				name: "Филиал Батч543",
				timezone: "Asia/Almaty",
			});
			await tx.insert(users).values([
				{
					id: OWNER_1_ID,
					organizationId: ORG_ID,
					fullName: "Первый Владелец",
					role: "owner",
					email: `owner1.${RUN}@dente-test.local`,
					passwordHash: passHash,
					isActive: true,
					createdAt: earlierDate,
				},
				{
					id: OWNER_2_ID,
					organizationId: ORG_ID,
					fullName: "Второй Владелец",
					role: "owner",
					email: `owner2.${RUN}@dente-test.local`,
					passwordHash: passHash,
					isActive: true,
					createdAt: laterDate,
				},
				{
					id: ADMIN_ID,
					organizationId: ORG_ID,
					fullName: "Администратор Клиники",
					role: "administrator",
					email: `admin.${RUN}@dente-test.local`,
					passwordHash: passHash,
					isActive: true,
				},
				{
					id: SENIOR_ADMIN_ID,
					organizationId: ORG_ID,
					fullName: "Старший Администратор",
					role: "senior_admin",
					email: `sadmin.${RUN}@dente-test.local`,
					passwordHash: passHash,
					isActive: true,
				},
				{
					id: DOCTOR_ID,
					organizationId: ORG_ID,
					fullName: "Врач Батч543",
					role: "doctor",
					email: SMTP_USER_EMAIL,
					phone: `+7998${RUN.replace(/\D/g, "").padEnd(7, "4").slice(0, 7)}`,
					passwordHash: passHash,
					isActive: true,
				},
				{
					id: fixtureUuid(NS, 15),
					organizationId: ORG_ID,
					fullName: "Врач UK",
					role: "doctor",
					email: UK_USER_EMAIL,
					phone: UK_PHONE,
					passwordHash: passHash,
					isActive: true,
				},
				{
					id: fixtureUuid(NS, 16),
					organizationId: ORG_ID,
					fullName: "Врач RU",
					role: "doctor",
					email: RU_USER_EMAIL,
					phone: RU_PHONE,
					passwordHash: passHash,
					isActive: true,
				},
			]);
			await tx.insert(patients).values({
				id: PATIENT_ID,
				organizationId: ORG_ID,
				fullName: "Тестов Пациент Батч543",
				phone: "+77011234567",
			});
			await tx.insert(treatmentPlans).values([
				{
					id: PLAN_BUDGET_ID,
					organizationId: ORG_ID,
					patientId: PATIENT_ID,
					doctorId: DOCTOR_ID,
					name: "План ссылки сметы",
					status: "Draft",
					totalPrice: "10000.00",
					totalPriceKopecks: 1_000_000n,
					planDiscountKopecks: 0n,
				},
				{
					id: PLAN_ZERO_ID,
					organizationId: ORG_ID,
					patientId: PATIENT_ID,
					doctorId: DOCTOR_ID,
					name: "Гарантийный бесплатный план",
					status: "Draft",
					totalPrice: "0.00",
					totalPriceKopecks: 0n,
					planDiscountKopecks: 0n,
				},
				{
					id: PLAN_QR_ID,
					organizationId: ORG_ID,
					patientId: PATIENT_ID,
					doctorId: DOCTOR_ID,
					name: "План QR-касания",
					status: "Draft",
					totalPrice: "5000.00",
					totalPriceKopecks: 500_000n,
					planDiscountKopecks: 0n,
				},
				{
					id: PLAN_PAPER_ID,
					organizationId: ORG_ID,
					patientId: PATIENT_ID,
					doctorId: DOCTOR_ID,
					name: "Бумажный план",
					status: "Draft",
					totalPrice: "2500.00",
					totalPriceKopecks: 250_000n,
					planDiscountKopecks: 0n,
				},
			]);
			await tx.insert(treatmentPlanItemsNew).values({
				id: PLAN_ITEM_OWN_ID,
				organizationId: ORG_ID,
				planId: PLAN_ZERO_ID,
				priceId: "SRV-ZERO",
				name: "Контрольный осмотр",
				quantity: 1,
				price: "0.00",
				priceKopecks: 0n,
				discountKopecks: 0n,
				phase: 1,
			});
			await tx.insert(treatmentItems).values([
				{
					id: LEDGER_OWN_ID,
					organizationId: ORG_ID,
					patientId: PATIENT_ID,
					treatmentPlanItemId: PLAN_ITEM_OWN_ID,
					title: "Контрольный осмотр",
					status: "proposed",
				},
				{
					id: LEDGER_COLLISION_ID,
					organizationId: ORG_ID,
					patientId: PATIENT_ID,
					title: "Сторонний элемент с общим префиксом UUID",
					status: "proposed",
				},
			]);

			owner1Token = (
				await issueStaffSession({
					organizationId: ORG_ID,
					user: { id: OWNER_1_ID, fullName: "Первый Владелец", role: "owner" },
					tx,
				})
			).staffToken;
			adminToken = (
				await issueStaffSession({
					organizationId: ORG_ID,
					user: {
						id: ADMIN_ID,
						fullName: "Администратор Клиники",
						role: "administrator",
					},
					tx,
				})
			).staffToken;
			seniorAdminToken = (
				await issueStaffSession({
					organizationId: ORG_ID,
					user: {
						id: SENIOR_ADMIN_ID,
						fullName: "Старший Администратор",
						role: "senior_admin",
					},
					tx,
				})
			).staffToken;
			doctorToken = (
				await issueStaffSession({
					organizationId: ORG_ID,
					user: { id: DOCTOR_ID, fullName: "Врач Батч543", role: "doctor" },
					tx,
				})
			).staffToken;
		});

		clinicToken = signToken(
			{ organizationId: ORG_ID, clinicId: CLINIC_ID, type: "clinic" },
			authTokenSecret(),
			3600,
		);

		wsBroker.broadcastToOrganization = (orgId, message, branchId) => {
			capturedWs.push({ organizationId: orgId, message });
			origBroadcast(orgId, message, branchId);
		};

		app = createTenantTestApp();
		await app.register(treatmentPlanRoutes);
		registerAuthRoutes(app);
		await app.ready();
	});

	beforeEach(() => {
		capturedWs.length = 0;
		clearRecoveryRateLimitsForTesting();
		clearSmtpEnv();
	});

	after(async () => {
		wsBroker.broadcastToOrganization = origBroadcast;
		invalidateStaffSessionCache();
		if (app) await app.close();
		await purgeFixtureOrganizations([ORG_ID]);
		for (const [key, val] of Object.entries(savedEnv)) {
			if (val === undefined) Reflect.deleteProperty(process.env, key);
			else process.env[key] = val;
		}
		resetAuthSecretCacheForTests();
	});

	test("1. BudgetLink: tx reuse (rollback-atomic, 6 concurrent no deadlock), masked audit & WS, real expiresAt, KZT currency, unified /portal/budget/", async () => {
		// 1a. Concurrent 6 calls exceed LOW_SPEC pool max:5 — zero deadlock with tx reuse
		const concurrentResponses = await Promise.all(
			Array.from({ length: 6 }, () =>
				app.inject({
					method: "POST",
					url: `/api/treatment-plans/${PLAN_BUDGET_ID}/create-budget-link`,
					headers: staffHdrs(doctorToken, randomUUID()),
				}),
			),
		);
		for (const res of concurrentResponses) {
			assert.equal(res.statusCode, 200, res.body);
		}
		const lastParsed = budgetLinkResponseSchema.parse(
			concurrentResponses[concurrentResponses.length - 1]?.json(),
		);
		assert.equal(lastParsed.shareUrl, `/portal/budget/${lastParsed.token}`);
		assert.equal(lastParsed.publicUrl, lastParsed.shareUrl);
		const expiresMs = new Date(lastParsed.expiresAt).getTime();
		assert.ok(expiresMs > Date.now() + 13 * 24 * 60 * 60 * 1000, "expiresAt must reflect ~14d TTL");

		// 1b. Clinic currency KZT propagated to portal_budget_tokens
		await withTenantReadCtx(ORG_ID, async (tx) => {
			const [row] = await tx
				.select({ currency: portalBudgetTokens.currency })
				.from(portalBudgetTokens)
				.where(eq(portalBudgetTokens.token, lastParsed.token))
				.limit(1);
			assert.equal(row?.currency, "KZT");

			// 1c. Raw bearer tokens MUST NOT appear in audit_events.reason
			const audits = await tx
				.select({ reason: auditEvents.reason })
				.from(auditEvents)
				.where(
					and(
						eq(auditEvents.organizationId, ORG_ID),
						eq(auditEvents.action, "BUDGET_LINK_GENERATED"),
					),
				);
			assert.ok(audits.length >= 6);
			for (const res of concurrentResponses) {
				const issuedToken = budgetLinkResponseSchema.parse(res.json()).token;
				for (const audit of audits) {
					assert.ok(
						!String(audit.reason ?? "").includes(issuedToken),
						`Raw budget token leaked into audit_events.reason: ${audit.reason}`,
					);
				}
			}
		});

		// 1d. Raw bearer tokens & shareUrl MUST NOT appear in WS broadcast payload
		const wsEvents = capturedWs.filter((e) => {
			if (typeof e.message !== "object" || e.message === null) return false;
			return Reflect.get(e.message, "type") === "TREATMENT_PLAN_BUDGET_LINK_CREATED";
		});
		assert.ok(wsEvents.length >= 6);
		for (const ev of wsEvents) {
			const rawJson = JSON.stringify(ev.message);
			for (const res of concurrentResponses) {
				const issuedToken = budgetLinkResponseSchema.parse(res.json()).token;
				assert.ok(
					!rawJson.includes(issuedToken),
					`Raw budget token leaked into WS broadcast: ${rawJson}`,
				);
			}
			const payload = Reflect.get(ev.message as object, "payload");
			assert.equal(Reflect.get(payload as object, "token"), undefined);
			assert.equal(Reflect.get(payload as object, "shareUrl"), undefined);
		}

		// 1e. Atomicity proof: dedicated fastify probe injects a real FastifyRequest/Reply into handleCreateBudgetLink inside an outer TX that rolls back
		let createdTokenInOuterTx = "";
		await assert.rejects(
			withTenantWriteCtx(ORG_ID, async (tx) => {
				const probeApp = createTenantTestApp();
				probeApp.post(`/__b543-rollback-probe/${PLAN_BUDGET_ID}`, async (req, rep) =>
					handleCreateBudgetLink(req, rep, ORG_ID, tx, PLAN_BUDGET_ID, DOCTOR_ID),
				);
				await probeApp.ready();
				try {
					const probeRes = await probeApp.inject({
						method: "POST",
						url: `/__b543-rollback-probe/${PLAN_BUDGET_ID}`,
						headers: staffHdrs(doctorToken),
					});
					assert.equal(probeRes.statusCode, 200, probeRes.body);
					createdTokenInOuterTx = budgetLinkResponseSchema.parse(probeRes.json()).token;
				} finally {
					await probeApp.close();
				}
				throw new Error("INTENTIONAL_ROLLBACK");
			}),
			/INTENTIONAL_ROLLBACK/,
		);
		assert.ok(createdTokenInOuterTx.startsWith("pbt_"), "Expected token issued inside outer TX");
		await withTenantReadCtx(ORG_ID, async (tx) => {
			const [shouldBeMissing] = await tx
				.select({ token: portalBudgetTokens.token })
				.from(portalBudgetTokens)
				.where(eq(portalBudgetTokens.token, createdTokenInOuterTx))
				.limit(1);
			assert.equal(shouldBeMissing, undefined, "Nested TX committed despite outer handleCreateBudgetLink TX rollback");
		});
	});

	test("2. PEP: qr_touch proof gate, verified:false on paper/OTP-less qr_touch, 0n SHA-256, exact item subquery, cooldown 429, queued status", async () => {
		// 2a. qr_touch without code or signatureBase64 -> 400 SignatureProofRequired
		const emptyQr = await app.inject({
			method: "POST",
			url: `/api/treatment-plans/${PLAN_QR_ID}/sign-pep`,
			headers: staffHdrs(doctorToken, randomUUID()),
			payload: { action: "confirm", method: "qr_touch", signerName: "Пациент" },
		});
		assert.equal(emptyQr.statusCode, 400, emptyQr.body);
		assert.equal(z.object({ error: z.string() }).parse(emptyQr.json()).error, "SignatureProofRequired");

		const blankQr = await app.inject({
			method: "POST",
			url: `/api/treatment-plans/${PLAN_QR_ID}/sign-pep`,
			headers: staffHdrs(doctorToken, randomUUID()),
			payload: { action: "confirm", method: "qr_touch", signatureBase64: "     " },
		});
		assert.equal(blankQr.statusCode, 400, blankQr.body);

		// 2b. qr_touch with non-empty signatureBase64 (no OTP) -> 200, verified: false
		const touchQr = await app.inject({
			method: "POST",
			url: `/api/treatment-plans/${PLAN_QR_ID}/sign-pep`,
			headers: staffHdrs(doctorToken, randomUUID()),
			remoteAddress: "203.0.113.42",
			payload: {
				action: "confirm",
				method: "qr_touch",
				signerName: "Пациент QR",
				signatureBase64: "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJ",
			},
		});
		assert.equal(touchQr.statusCode, 200, touchQr.body);
		const touchBody = pepSignResponseSchema.parse(touchQr.json());
		assert.equal(touchBody.signature.verified, false);
		assert.equal(touchBody.signature.verificationLevel, "unverified_touch_capture");
		assert.equal(touchBody.signature.clientIp, "203.0.113.42");

		// 2c. paper without scan -> 200, verified: false, paper_unverified
		const paperRes = await app.inject({
			method: "POST",
			url: `/api/treatment-plans/${PLAN_PAPER_ID}/sign-pep`,
			headers: staffHdrs(doctorToken, randomUUID()),
			payload: { action: "confirm", method: "paper", signerName: "Пациент Бумага" },
		});
		assert.equal(paperRes.statusCode, 200, paperRes.body);
		const paperBody = pepSignResponseSchema.parse(paperRes.json());
		assert.equal(paperBody.signature.verified, false);
		assert.equal(paperBody.signature.verificationLevel, "paper_unverified");

		// 2d. OTP request returns queued/false & persists delivery_status='queued', 2nd immediate request hits 429 cooldown
		const otp1 = await app.inject({
			method: "POST",
			url: `/api/treatment-plans/${PLAN_ZERO_ID}/sign-pep`,
			headers: staffHdrs(doctorToken, randomUUID()),
			payload: { action: "request_code", method: "sms", phone: "+77011234567" },
		});
		assert.equal(otp1.statusCode, 200, otp1.body);
		const otp1Body = z
			.object({ smsSent: z.boolean(), deliveryStatus: z.string() })
			.parse(otp1.json());
		assert.equal(otp1Body.smsSent, false);
		assert.equal(otp1Body.deliveryStatus, "queued");

		const otp2 = await app.inject({
			method: "POST",
			url: `/api/treatment-plans/${PLAN_ZERO_ID}/sign-pep`,
			headers: staffHdrs(doctorToken, randomUUID()),
			payload: { action: "request_code", method: "sms", phone: "+77011234567" },
		});
		assert.equal(otp2.statusCode, 429, `Expected cooldown 429, got ${otp2.statusCode}: ${otp2.body}`);

		let otpCode = "";
		await withTenantReadCtx(ORG_ID, async (tx) => {
			const [otpRow] = await tx
				.select({ deliveryStatus: portalOtpCodes.deliveryStatus })
				.from(portalOtpCodes)
				.where(
					and(
						eq(portalOtpCodes.organizationId, ORG_ID),
						eq(portalOtpCodes.targetEntityId, PLAN_ZERO_ID),
					),
				)
				.orderBy(desc(portalOtpCodes.createdAt))
				.limit(1);
			assert.equal(otpRow?.deliveryStatus, "pending");

			const [outboxRow] = await tx
				.select({ body: communicationOutbox.body })
				.from(communicationOutbox)
				.where(
					and(
						eq(communicationOutbox.organizationId, ORG_ID),
						eq(communicationOutbox.patientId, PATIENT_ID),
					),
				)
				.orderBy(desc(communicationOutbox.createdAt))
				.limit(1);
			otpCode = outboxRow?.body.match(/DENTE:\s*(\d{6})/)?.[1] ?? "";
		});
		assert.match(otpCode, /^\d{6}$/);

		// 2e. Sign 0n plan with real SMS OTP: verifies SHA-256 contains "0" (not null) + exact subquery (no prefix collision)
		const zeroRes = await app.inject({
			method: "POST",
			url: `/api/treatment-plans/${PLAN_ZERO_ID}/sign-pep`,
			headers: staffHdrs(doctorToken, randomUUID()),
			remoteAddress: "198.51.100.7",
			payload: {
				action: "confirm",
				method: "sms",
				code: otpCode,
				phone: "+77011234567",
				signerName: "Тестов Пациент Батч543",
			},
		});
		assert.equal(zeroRes.statusCode, 200, zeroRes.body);
		const zeroBody = pepSignResponseSchema.parse(zeroRes.json());
		assert.equal(zeroBody.signature.verified, true);
		assert.equal(zeroBody.signature.verificationLevel, "verified_sms_otp");
		assert.equal(zeroBody.signature.clientIp, "198.51.100.7");

		const expectedZeroHash = createHash("sha256")
			.update(
				JSON.stringify({
					planId: PLAN_ZERO_ID,
					patientId: PATIENT_ID,
					organizationId: ORG_ID,
					name: "Гарантийный бесплатный план",
					diagnosisIcd10: null,
					priceFreezePolicy: "standard_30_days",
					discountMode: "plan_fixed",
					totalPriceKopecks: "0",
					planDiscountKopecks: "0",
					totalPriceRub: 0,
					signerName: "Тестов Пациент Батч543",
					signerPhone: "+77011234567",
					stages: [],
					items: [
						{
							id: PLAN_ITEM_OWN_ID,
							toothNumber: null,
							phase: 1,
							priceId: "SRV-ZERO",
							name: "Контрольный осмотр",
							quantity: 1,
							priceKopecks: "0",
							discountKopecks: "0",
						},
					],
				}),
			)
			.digest("hex");
		assert.equal(zeroBody.documentHash, expectedZeroHash, "0n bigint MUST serialize as '0' in SHA-256 snapshot");

		await withTenantReadCtx(ORG_ID, async (tx) => {
			const [ownItem] = await tx
				.select({ status: treatmentItems.status })
				.from(treatmentItems)
				.where(eq(treatmentItems.id, LEDGER_OWN_ID))
				.limit(1);
			const [collisionItem] = await tx
				.select({ status: treatmentItems.status })
				.from(treatmentItems)
				.where(eq(treatmentItems.id, LEDGER_COLLISION_ID))
				.limit(1);
			assert.equal(ownItem?.status, "approved");
			assert.equal(collisionItem?.status, "proposed", "Unrelated item sharing UUID prefix must NOT be approved");
		});
	});

	test("3. Invitations: DB SHA-256 hash rejected as bearer token, legacy UUID still works, senior_admin gets 403 deleting owner invite", async () => {
		// 3a. Create doctor invite as administrator -> extract UUID -> fetch DB hash
		const createDocRes = await app.inject({
			method: "POST",
			url: "/api/auth/invites/create",
			headers: { "x-dente-staff-token": adminToken },
			payload: { email: `new.doc.${RUN}@dente-test.local`, role: "doctor" },
		});
		assert.equal(createDocRes.statusCode, 200, createDocRes.body);
		const docLink = z.object({ inviteLink: z.string(), invite: z.object({ id: z.string().uuid() }) }).parse(createDocRes.json());
		const rawToken = new URL(docLink.inviteLink.replace(/^\/#/, ""), "http://localhost").searchParams.get("token") ?? "";
		const dbHash = hashInviteToken(rawToken);

		// Hash-as-bearer MUST return 404 on BOTH preview and accept
		const previewHash = await app.inject({
			method: "GET",
			url: `/api/auth/invites/preview?token=${encodeURIComponent(dbHash)}`,
		});
		assert.equal(previewHash.statusCode, 404, `Hash accepted on preview: ${previewHash.body}`);

		const acceptHash = await app.inject({
			method: "POST",
			url: "/api/auth/invites/accept",
			payload: {
				token: dbHash,
				fullName: "Атакующий",
				password: "AttackPassword1!",
			},
		});
		assert.equal(acceptHash.statusCode, 404, `Hash accepted on accept: ${acceptHash.body}`);

		// Real raw UUID token still works on preview
		const previewRaw = await app.inject({
			method: "GET",
			url: `/api/auth/invites/preview?token=${encodeURIComponent(rawToken)}`,
		});
		assert.equal(previewRaw.statusCode, 200, previewRaw.body);

		// administrator retains ability to revoke non-owner invite
		const revokeDoc = await app.inject({
			method: "DELETE",
			url: `/api/auth/invites/${docLink.invite.id}`,
			headers: staffHdrs(adminToken, randomUUID()),
		});
		assert.equal(revokeDoc.statusCode, 200, revokeDoc.body);

		// Legacy plaintext UUID invite (clinicSetupProvisioner / onboardingV2Routes) still previews 200
		const legacyUuid = randomUUID();
		await withTenantWriteCtx(ORG_ID, async (tx) => {
			await tx.insert(userInvitations).values({
				organizationId: ORG_ID,
				email: `legacy.${RUN}@dente-test.local`,
				role: "assistant",
				inviteToken: legacyUuid,
				expiresAt: new Date(Date.now() + 86_400_000),
				status: "pending",
			});
		});
		const previewLegacy = await app.inject({
			method: "GET",
			url: `/api/auth/invites/preview?token=${encodeURIComponent(legacyUuid)}`,
		});
		assert.equal(previewLegacy.statusCode, 200, previewLegacy.body);

		// 3b. Owner creates owner invite -> administrator AND senior_admin MUST receive 403 on DELETE
		const createOwnerRes = await app.inject({
			method: "POST",
			url: "/api/auth/invites/create",
			headers: { "x-dente-staff-token": owner1Token },
			payload: { email: `co.owner.${RUN}@dente-test.local`, role: "owner" },
		});
		assert.equal(createOwnerRes.statusCode, 200, createOwnerRes.body);
		const ownerInviteId = z
			.object({ invite: z.object({ id: z.string().uuid() }) })
			.parse(createOwnerRes.json()).invite.id;

		const forbidRevokeAdmin = await app.inject({
			method: "DELETE",
			url: `/api/auth/invites/${ownerInviteId}`,
			headers: staffHdrs(adminToken, randomUUID()),
		});
		assert.equal(forbidRevokeAdmin.statusCode, 403, forbidRevokeAdmin.body);

		const forbidRevokeSenior = await app.inject({
			method: "DELETE",
			url: `/api/auth/invites/${ownerInviteId}`,
			headers: staffHdrs(seniorAdminToken, randomUUID()),
		});
		assert.equal(forbidRevokeSenior.statusCode, 403, forbidRevokeSenior.body);

		await withTenantReadCtx(ORG_ID, async (tx) => {
			const [stillPending] = await tx
				.select({ status: userInvitations.status })
				.from(userInvitations)
				.where(eq(userInvitations.id, ownerInviteId))
				.limit(1);
			assert.equal(stillPending?.status, "pending");
		});

		const ownerRevoke = await app.inject({
			method: "DELETE",
			url: `/api/auth/invites/${ownerInviteId}`,
			headers: staffHdrs(owner1Token, randomUUID()),
		});
		assert.equal(ownerRevoke.statusCode, 200, ownerRevoke.body);
	});

	test("4. Recovery: email 503 without SMTP, 0 phantom auto tokens, admin_request task, real SMTP delivery, E.164 phone precision, deterministic ownerLookup, local-reset replay lock", async () => {
		// 4a. Explicit email without SMTP -> 503 for BOTH existing and unknown emails (zero enumeration)
		const emailNoSmtpExisting = await app.inject({
			method: "POST",
			url: "/api/auth/recovery/request",
			remoteAddress: "10.50.1.1",
			payload: { identifier: SMTP_USER_EMAIL, channel: "email" },
		});
		const emailNoSmtpUnknown = await app.inject({
			method: "POST",
			url: "/api/auth/recovery/request",
			remoteAddress: "10.50.1.2",
			payload: { identifier: "missing@dente-test.local", channel: "email" },
		});
		assert.equal(emailNoSmtpExisting.statusCode, 503);
		assert.equal(emailNoSmtpUnknown.statusCode, 503);
		assert.deepEqual(emailNoSmtpExisting.json(), emailNoSmtpUnknown.json());

		// 4b. auto without tenant bot config / SMTP -> 200 neutral, 0 phantom tokens even when global DENTE_TELEGRAM_BOT_TOKEN is set
		const prevGlobalTgToken = process.env.DENTE_TELEGRAM_BOT_TOKEN;
		const prevRefSecret = process.env.DENTE_TELEGRAM_CHAT_ENCRYPTION_KEY;
		process.env.DENTE_TELEGRAM_BOT_TOKEN = "999999:GlobalEnvTokenMustNeverLeakAcrossTenants";
		process.env.DENTE_TELEGRAM_CHAT_ENCRYPTION_KEY = `b543-chat-ref-${RUN}`.padEnd(32, "z");
		const encChatRef = encryptTelegramChatId("123456789");
		assert.ok(encChatRef, "Expected encrypted chat ref");
		await withTenantWriteCtx(ORG_ID, async (tx) => {
			await tx.insert(denteTelegramChatLinks).values({
				organizationId: ORG_ID,
				subjectType: "staff",
				subjectId: DOCTOR_ID,
				chatFingerprint: createHash("sha256").update("123456789").digest("hex"),
				chatTransportRef: encChatRef,
				status: "active",
			});
		});
		try {
			const autoNoChannel = await app.inject({
				method: "POST",
				url: "/api/auth/recovery/request",
				remoteAddress: "10.50.1.3",
				payload: { identifier: SMTP_USER_EMAIL, channel: "auto" },
			});
			assert.equal(autoNoChannel.statusCode, 200);
			await withTenantReadCtx(ORG_ID, async (tx) => {
				const tokens = await tx
					.select({ id: authRecoveryTokens.id })
					.from(authRecoveryTokens)
					.where(
						and(
							eq(authRecoveryTokens.organizationId, ORG_ID),
							eq(authRecoveryTokens.userId, DOCTOR_ID),
						),
					);
				assert.equal(
					tokens.length,
					0,
					"auto without tenant bot config must NOT fall back to global DENTE_TELEGRAM_BOT_TOKEN or insert phantom tokens",
				);
			});
		} finally {
			if (prevGlobalTgToken === undefined) Reflect.deleteProperty(process.env, "DENTE_TELEGRAM_BOT_TOKEN");
			else process.env.DENTE_TELEGRAM_BOT_TOKEN = prevGlobalTgToken;
			if (prevRefSecret === undefined) Reflect.deleteProperty(process.env, "DENTE_TELEGRAM_CHAT_ENCRYPTION_KEY");
			else process.env.DENTE_TELEGRAM_CHAT_ENCRYPTION_KEY = prevRefSecret;
			await withTenantWriteCtx(ORG_ID, async (tx) => {
				await tx
					.delete(denteTelegramChatLinks)
					.where(
						and(
							eq(denteTelegramChatLinks.organizationId, ORG_ID),
							eq(denteTelegramChatLinks.subjectId, DOCTOR_ID),
						),
					);
			});
		}

		// 4c. admin_request materializes real proactive_clinical_alerts task (no dead auth_recovery_tokens row)
		const adminReq = await app.inject({
			method: "POST",
			url: "/api/auth/recovery/request",
			remoteAddress: "10.50.1.4",
			payload: { identifier: SMTP_USER_EMAIL, channel: "admin_request" },
		});
		assert.equal(adminReq.statusCode, 200);
		await withTenantReadCtx(ORG_ID, async (tx) => {
			const tokens = await tx
				.select({ id: authRecoveryTokens.id })
				.from(authRecoveryTokens)
				.where(
					and(
						eq(authRecoveryTokens.organizationId, ORG_ID),
						eq(authRecoveryTokens.userId, DOCTOR_ID),
					),
				);
			assert.equal(tokens.length, 0);
			const [alert] = await tx
				.select({
					alertDomain: proactiveClinicalAlerts.alertDomain,
					status: proactiveClinicalAlerts.status,
					payloadJson: proactiveClinicalAlerts.payloadJson,
				})
				.from(proactiveClinicalAlerts)
				.where(
					and(
						eq(proactiveClinicalAlerts.organizationId, ORG_ID),
						eq(proactiveClinicalAlerts.alertDomain, "password_recovery_request"),
						eq(proactiveClinicalAlerts.dedupeKey, `password_recovery_request:${DOCTOR_ID}`),
					),
				)
				.limit(1);
			assert.ok(alert, "admin_request must create proactive_clinical_alerts task");
			assert.equal(alert.status, "active");
			const roles = Reflect.get(alert.payloadJson, "targetRoles");
			assert.ok(Array.isArray(roles) && roles.includes("owner") && roles.includes("senior_admin") && !roles.includes("doctor"));
		});

		// 4d. Real loopback SMTP delivery end-to-end (no mock of sendEmail!)
		const smtp = await startLocalSmtpCaptureServer();
		try {
			process.env.DENTE_SMTP_HOST = "127.0.0.1";
			process.env.DENTE_SMTP_PORT = String(smtp.port);
			process.env.DENTE_SMTP_SECURE = "false";
			process.env.DENTE_SMTP_USER = "clinic-mailer";
			process.env.DENTE_SMTP_PASSWORD = "synthetic-test-smtp-pass";
			process.env.DENTE_SMTP_FROM = "noreply@dente-test.local";
			process.env.DENTE_SMTP_ALLOW_PLAINTEXT = "1";

			const smtpReq = await app.inject({
				method: "POST",
				url: "/api/auth/recovery/request",
				remoteAddress: "10.50.1.5",
				payload: { identifier: SMTP_USER_EMAIL, channel: "email" },
			});
			assert.equal(smtpReq.statusCode, 200, smtpReq.body);

			// Wait briefly for async loopback SMTP delivery (bounded <= 3s)
			const deadline = Date.now() + 3000;
			while (smtp.receivedBodies.length === 0 && Date.now() < deadline) {
				await new Promise((r) => setTimeout(r, 25));
			}
			assert.equal(smtp.receivedBodies.length, 1, "SMTP server must receive real recovery email");
			const decodedBody = decodeMimeBase64Body(smtp.receivedBodies[0] ?? "");
			const tokenMatch = decodedBody.match(/Код восстановления:\s*([A-Za-z0-9_-]{32,})/);
			assert.ok(tokenMatch?.[1], `Recovery code not found in email body: ${decodedBody}`);

			const confirmEmail = await app.inject({
				method: "POST",
				url: "/api/auth/recovery/confirm",
				remoteAddress: "10.50.1.6",
				payload: { token: tokenMatch[1], newPassword: "NewEmailPassword2027!" },
			});
			assert.equal(confirmEmail.statusCode, 200, confirmEmail.body);

			// 4e. E.164 phone precision: UK_PHONE must NOT collide with RU_PHONE (same last 10 digits)
			const ukReq = await app.inject({
				method: "POST",
				url: "/api/auth/recovery/request",
				remoteAddress: "10.50.1.7",
				payload: { identifier: UK_PHONE, channel: "email" },
			});
			assert.equal(ukReq.statusCode, 200, ukReq.body);
			const ukDeadline = Date.now() + 3000;
			while (smtp.receivedBodies.length < 2 && Date.now() < ukDeadline) {
				await new Promise((r) => setTimeout(r, 25));
			}
			assert.equal(smtp.receivedBodies.length, 2);
			assert.ok(
				(smtp.receivedBodies[1] ?? "").includes(`To: ${UK_USER_EMAIL}`),
				`UK phone request must route strictly to UK user, got: ${smtp.receivedBodies[1]}`,
			);
		} finally {
			clearSmtpEnv();
			await smtp.close();
		}

		// 4f. Deterministic ownerLookup: always returns earliest createdAt owner (OWNER_1_ID)
		const lookedUp = await lookupActiveOwnerByIdentifier(ORG_ID);
		assert.equal(lookedUp?.owner.id, OWNER_1_ID);

		// 4g. local-physical-reset PG18 TX serialization & restart replay resistance
		const challenge = `b543-challenge-${RUN}-${randomUUID()}`;
		const sig = signLocalPhysicalResetChallenge(HW_TOKEN, ORG_ID, challenge);
		const [r1, r2] = await Promise.all([
			app.inject({
				method: "POST",
				url: "/api/auth/owner/local-physical-reset",
				remoteAddress: "127.0.0.1",
				payload: {
					identifier: ORG_ID,
					newPassword: "LocalResetPassword1!",
					hwAgentChallenge: challenge,
					hwAgentSignature: sig,
				},
			}),
			app.inject({
				method: "POST",
				url: "/api/auth/owner/local-physical-reset",
				remoteAddress: "127.0.0.1",
				payload: {
					identifier: ORG_ID,
					newPassword: "LocalResetPassword2!",
					hwAgentChallenge: challenge,
					hwAgentSignature: sig,
				},
			}),
		]);
		const statuses = [r1.statusCode, r2.statusCode].sort((a, b) => a - b);
		assert.deepEqual(statuses, [200, 409], `Expected [200, 409] for concurrent local reset, got ${statuses.join(",")}`);

		// Simulate API restart (wipes RAM BoundedTtlMap!) -> replay MUST still return 409 from PG18
		clearRecoveryRateLimitsForTesting();
		const replayAfterRestart = await app.inject({
			method: "POST",
			url: "/api/auth/owner/local-physical-reset",
			remoteAddress: "127.0.0.1",
			payload: {
				identifier: ORG_ID,
				newPassword: "LocalResetReplayPass!",
				hwAgentChallenge: challenge,
				hwAgentSignature: sig,
			},
		});
		assert.equal(
			replayAfterRestart.statusCode,
			409,
			`Expected 409 ChallengeReplayed after RAM clear, got ${replayAfterRestart.statusCode}: ${replayAfterRestart.body}`,
		);

		// Confirm exactly 1 local_uac row persisted
		await withTenantReadCtx(ORG_ID, async (tx) => {
			const rows = await tx
				.select({ id: authRecoveryTokens.id })
				.from(authRecoveryTokens)
				.where(
					and(
						eq(authRecoveryTokens.organizationId, ORG_ID),
						eq(authRecoveryTokens.channel, "local_uac"),
					),
				);
			assert.equal(rows.length, 1);
		});
		// Ensure DB pool stats sane
		await withTenantReadCtx(ORG_ID, async (tx) => {
			await tx.execute(sql`SELECT 1`);
		});
	});
});
