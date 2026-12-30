import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, describe, it } from "node:test";
import { and, eq, sql } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import {
	AiPrivacyBlockedError,
	AiPrivacySession,
	resolveClinicAiPrivacyPolicy,
	runWithAiPrivacyContext,
} from "../../ai/privacy/index.js";
import { AgentRouterClient } from "../../ai/router/agentRouterCore.js";
import {
	withSuperuserBypass,
	withTenantWriteCtx,
} from "../../db/rls.js";
import {
	clinicSettingsV2,
	clinics,
	organizations,
	outpatientVerifications,
	patients,
	users,
	visits,
} from "../../db/schema.js";
import { registerAgentRoutes } from "../../routes/agentRoutes.js";
import { registerAiModelsSyncRoutes } from "../../routes/aiModelsSyncRoutes.js";
import { registerAnalyticsRoutes } from "../../routes/analytics.js";
import { registerAuthRoutes } from "../../routes/auth.js";
import { handleDemoRoleSwitch } from "../../routes/auth/loginModules/pin/staffPinSessionTokens.js";
import { registerFinancialPnlRoutes } from "../../routes/financialPnl.js";
import { registerDiagnocatRoutes } from "../../routes/integrations/diagnocat.js";
import { registerOutpatientRoutes } from "../../routes/outpatient.js";
import { registerSpeechRoutes } from "../../routes/speech.js";
import { registerStaffRoutes } from "../../routes/staff.js";
import { registerRecognitionRoutes } from "../../routes/ai/recognitionRoutes.js";
import { authTokenSecret, resetAuthSecretCacheForTests } from "../../security/authSecret.js";
import {
	CLINIC_TOKEN_HEADER,
	invalidateStaffSessionCache,
	ORGANIZATION_HEADER,
	STAFF_TOKEN_HEADER,
} from "../../security/identity.js";
import { DEMO_SHOWCASE_ORG_ID } from "../../services/demo/deepDemoSeeder.js";
import { issueStaffSession, revokeAllStaffSessionsForUser } from "../../security/staffSessionService.js";
import { transcribeGeminiBatch } from "../../speech/geminiBatchTranscribe.js";
import { hashCredential, signToken } from "../../utils/cryptoHelper.js";
import { fixtureUuid, purgeFixtureOrganizations } from "../support/fixtureOrganizations.js";
import { createIdempotentTenantTestApp } from "../support/tenantTestApp.js";
import { withTxLocalRlsTesterRole } from "../support/rlsTesterRole.js";

const NS = `neon2-auth-rls-152fz-${randomUUID()}`;
const ORG_A = fixtureUuid(NS, 1);
const ORG_B = fixtureUuid(NS, 2);

const OWNER_SOLO_A = fixtureUuid(NS, 11);
const OWNER_INVESTOR_A = fixtureUuid(NS, 12);
const DOCTOR_A = fixtureUuid(NS, 13);
const REGISTRAR_A = fixtureUuid(NS, 14);
const OWNER_B = fixtureUuid(NS, 15);

const PATIENT_A = fixtureUuid(NS, 21);
const PATIENT_B = fixtureUuid(NS, 22);
const VISIT_A = fixtureUuid(NS, 31);
const VERIF_A = fixtureUuid(NS, 41);

const memoryResponseSchema = z.object({
	memoryFacts: z.array(z.unknown()),
});
const modelManifestResponseSchema = z.object({
	ok: z.literal(true),
	manifest: z.object({
		slots: z.record(z.unknown()),
	}),
	availability: z.object({
		activeSlots: z.array(z.unknown()),
	}),
});
const gatewayHealthSchema = z.object({
	providers: z.array(z.unknown()),
});

function clinicHeaders(orgId: string): Record<string, string> {
	return {
		[CLINIC_TOKEN_HEADER]: signToken(
			{ organizationId: orgId, type: "clinic" },
			authTokenSecret(),
			3600,
		),
	};
}

const TEST_AUTH_TOKEN_SECRET = "neon2-redteam-auth-token-secret-32-chars-minimum";

describe("Neon-2 Red-Team: Zero-503 Diagnostics, Auth Perimeter, Instant Revocation, BOLA/RBAC & 152-FZ S3-09", () => {
	let app: FastifyInstance;
	let savedEnv: Record<string, string | undefined>;

	let soloOwnerTokenA = "";
	let investorOwnerTokenA = "";
	let doctorTokenA = "";
	let registrarTokenA = "";
	let ownerTokenB = "";

	before(async () => {
		savedEnv = {
			AUTH_TOKEN_SECRET: process.env.AUTH_TOKEN_SECRET,
			NODE_ENV: process.env.NODE_ENV,
			DENTE_DEV_ALLOW_HEADER_ORG: process.env.DENTE_DEV_ALLOW_HEADER_ORG,
			DENTE_CLINICAL_ALLOW_UNGUARDED_READS:
				process.env.DENTE_CLINICAL_ALLOW_UNGUARDED_READS,
			DENTE_CLINICAL_ALLOW_UNGUARDED_MUTATIONS:
				process.env.DENTE_CLINICAL_ALLOW_UNGUARDED_MUTATIONS,
			DENTE_AI_PRIVACY_MODE: process.env.DENTE_AI_PRIVACY_MODE,
			GEMINI_API_KEY: process.env.GEMINI_API_KEY,
			GOOGLE_SPEECH_API_KEY: process.env.GOOGLE_SPEECH_API_KEY,
			GROQ_API_KEY: process.env.GROQ_API_KEY,
			OPENAI_API_KEY: process.env.OPENAI_API_KEY,
		};
		process.env.AUTH_TOKEN_SECRET = TEST_AUTH_TOKEN_SECRET;
		process.env.NODE_ENV = "test";
		process.env.DENTE_DEV_ALLOW_HEADER_ORG = "0";
		process.env.DENTE_CLINICAL_ALLOW_UNGUARDED_READS = "0";
		process.env.DENTE_CLINICAL_ALLOW_UNGUARDED_MUTATIONS = "0";
		delete process.env.DENTE_AI_PRIVACY_MODE;
		delete process.env.GEMINI_API_KEY;
		delete process.env.GOOGLE_SPEECH_API_KEY;
		delete process.env.GROQ_API_KEY;
		delete process.env.OPENAI_API_KEY;
		resetAuthSecretCacheForTests();
		invalidateStaffSessionCache();

		await purgeFixtureOrganizations([ORG_A, ORG_B]);

		const pinHash = await hashCredential("1234");
		const passHash = await hashCredential("StrongPass123!");

		await withSuperuserBypass(async (tx) => {
			await tx
				.insert(organizations)
				.values([
					{
						id: ORG_A,
						name: "Neon-2 Clinic A",
						clinicMode: "small_clinic",
						passwordHash: passHash,
					},
					{
						id: ORG_B,
						name: "Neon-2 Clinic B",
						clinicMode: "small_clinic",
						passwordHash: passHash,
					},
				])
				.onConflictDoNothing();
		});

		await withTenantWriteCtx(ORG_A, async (tx) => {
			await tx
				.insert(clinics)
				.values({
					organizationId: ORG_A,
					name: "Филиал A",
					timezone: "Europe/Moscow",
				})
				.onConflictDoNothing();

			await tx
				.insert(users)
				.values([
					{
						id: OWNER_SOLO_A,
						organizationId: ORG_A,
						fullName: "Владелец-Врач Соло",
						role: "owner",
						isActive: true,
						pinCodeHash: pinHash,
					},
					{
						id: OWNER_INVESTOR_A,
						organizationId: ORG_A,
						fullName: "Владелец-Инвестор Немедик",
						role: "owner",
						isActive: true,
						pinCodeHash: pinHash,
					},
					{
						id: DOCTOR_A,
						organizationId: ORG_A,
						fullName: "Врач Терапевт А",
						role: "doctor",
						isActive: true,
						pinCodeHash: pinHash,
					},
					{
						id: REGISTRAR_A,
						organizationId: ORG_A,
						fullName: "Регистратор А",
						role: "registrar",
						isActive: true,
						pinCodeHash: pinHash,
					},
				])
				.onConflictDoNothing();

			await tx
				.insert(patients)
				.values({
					id: PATIENT_A,
					organizationId: ORG_A,
					fullName: "Иванов Сергей Петрович",
					phone: "+7 (999) 123-45-67",
				})
				.onConflictDoNothing();

			await tx
				.insert(visits)
				.values({
					id: VISIT_A,
					organizationId: ORG_A,
					patientId: PATIENT_A,
					status: "draft",
					complaint: "Боль в зубе 36",
					diagnosis: "K04.0",
				})
				.onConflictDoNothing();

			await tx
				.insert(outpatientVerifications)
				.values({
					id: VERIF_A,
					organizationId: ORG_A,
					visitId: VISIT_A,
					patientId: PATIENT_A,
					doctorId: DOCTOR_A,
					status: "review",
					editableDeadline: new Date(Date.now() + 86_400_000),
					submittedAt: new Date(),
				})
				.onConflictDoNothing();
		});

		await withTenantWriteCtx(ORG_B, async (tx) => {
			await tx
				.insert(clinics)
				.values({
					organizationId: ORG_B,
					name: "Филиал B",
					timezone: "Europe/Moscow",
				})
				.onConflictDoNothing();

			await tx
				.insert(users)
				.values({
					id: OWNER_B,
					organizationId: ORG_B,
					fullName: "Владелец B",
					role: "owner",
					isActive: true,
					pinCodeHash: pinHash,
				})
				.onConflictDoNothing();

			await tx
				.insert(patients)
				.values({
					id: PATIENT_B,
					organizationId: ORG_B,
					fullName: "Секретный Пациент Клиники B",
					phone: "+7 (900) 555-66-77",
				})
				.onConflictDoNothing();
		});

		soloOwnerTokenA = (
			await issueStaffSession({
				organizationId: ORG_A,
				user: {
					id: OWNER_SOLO_A,
					fullName: "Владелец-Врач Соло",
					role: "owner",
					isMedicalWorker: true,
					canSignMedicalRecords: true,
				},
			})
		).staffToken;

		investorOwnerTokenA = (
			await issueStaffSession({
				organizationId: ORG_A,
				user: {
					id: OWNER_INVESTOR_A,
					fullName: "Владелец-Инвестор Немедик",
					role: "owner",
					isMedicalWorker: false,
					canSignMedicalRecords: false,
				},
			})
		).staffToken;

		doctorTokenA = (
			await issueStaffSession({
				organizationId: ORG_A,
				user: {
					id: DOCTOR_A,
					fullName: "Врач Терапевт А",
					role: "doctor",
					isMedicalWorker: true,
					canSignMedicalRecords: true,
				},
			})
		).staffToken;

		registrarTokenA = (
			await issueStaffSession({
				organizationId: ORG_A,
				user: {
					id: REGISTRAR_A,
					fullName: "Регистратор А",
					role: "registrar",
					isMedicalWorker: false,
				},
			})
		).staffToken;

		ownerTokenB = (
			await issueStaffSession({
				organizationId: ORG_B,
				user: {
					id: OWNER_B,
					fullName: "Владелец B",
					role: "owner",
					isMedicalWorker: true,
					canSignMedicalRecords: true,
				},
			})
		).staffToken;

		app = await createIdempotentTenantTestApp();
		await registerAuthRoutes(app);
		await registerSpeechRoutes(app);
		await registerAiModelsSyncRoutes(app);
		await registerAgentRoutes(app, {});
		await registerOutpatientRoutes(app);
		await registerStaffRoutes(app);
		await registerDiagnocatRoutes(app);
		await registerRecognitionRoutes(app);
		await registerAnalyticsRoutes(app);
		await registerFinancialPnlRoutes(app);
		await app.ready();
	});

	after(async () => {
		await purgeFixtureOrganizations([ORG_A, ORG_B]);
		await app.close();
		for (const [key, value] of Object.entries(savedEnv)) {
			if (value === undefined) delete process.env[key];
			else process.env[key] = value;
		}
		resetAuthSecretCacheForTests();
		invalidateStaffSessionCache();
	});

	it("1. Zero-503 Diagnostics: /api/speech/gateway-health, /api/ai/model-manifest, /api/agent/memory return 200 on clean clinic without cloud keys and 401 without token", async () => {
		const validHeaders = {
			...clinicHeaders(ORG_A),
			[STAFF_TOKEN_HEADER]: soloOwnerTokenA,
		};

		// Authenticated -> 200 (never 503 even with zero cloud keys & empty memory)
		const gwRes = await app.inject({
			method: "GET",
			url: "/api/speech/gateway-health",
			headers: validHeaders,
		});
		assert.equal(gwRes.statusCode, 200, gwRes.body);
		gatewayHealthSchema.parse(gwRes.json());

		const manifestRes = await app.inject({
			method: "GET",
			url: "/api/ai/model-manifest",
			headers: validHeaders,
		});
		assert.equal(manifestRes.statusCode, 200, manifestRes.body);
		modelManifestResponseSchema.parse(manifestRes.json());

		const memRes = await app.inject({
			method: "GET",
			url: "/api/agent/memory",
			headers: validHeaders,
		});
		assert.equal(memRes.statusCode, 200, memRes.body);
		const memBody = memoryResponseSchema.parse(memRes.json());
		assert.deepEqual(memBody.memoryFacts, []);

		// Burst concurrency (15 parallel requests > pg.Pool max:10) proves diagnostic routes do not starve PG18 pool
		const burstResponses = await Promise.all(
			Array.from({ length: 15 }, (_, idx) =>
				app.inject({
					method: "GET",
					url:
						idx % 3 === 0
							? "/api/speech/gateway-health"
							: idx % 3 === 1
								? "/api/ai/model-manifest"
								: "/api/agent/memory",
					headers: validHeaders,
				}),
			),
		);
		for (const res of burstResponses) {
			assert.equal(res.statusCode, 200, `Unexpected status in burst: ${res.statusCode} ${res.body}`);
		}

		// Unauthenticated -> 401 on all three
		for (const url of [
			"/api/speech/gateway-health",
			"/api/ai/model-manifest",
			"/api/agent/memory",
		]) {
			const unauth = await app.inject({ method: "GET", url });
			assert.equal(unauth.statusCode, 401, `Unauth ${url} -> ${unauth.statusCode}`);
		}
	});

	it("2. Zero-Bypass Perimeter: unsigned x-organization-id / x-staff-role headers get 401; solo_doctor owner keeps access while non-medical owner gets 403 on medical secrecy", async () => {
		const unsignedHeaders = {
			[ORGANIZATION_HEADER]: ORG_A,
			"x-staff-role": "owner",
		};

		// Intentional negative dev-flag probe: even when DENTE_DEV_ALLOW_HEADER_ORG="1"
		// in test mode, all 6 protected GET routes must reject unsigned headers with 401 UnverifiedOrganizationCannotMutate.
		const prevAllowHeaderOrg = process.env.DENTE_DEV_ALLOW_HEADER_ORG;
		try {
			process.env.DENTE_DEV_ALLOW_HEADER_ORG = "1";
			for (const url of [
				"/api/analytics/dashboard",
				"/api/reports/pnl",
				`/api/clinical-ai/reports/${PATIENT_A}`,
				"/api/ai/recognition-jobs",
				"/api/outpatient/verify",
				`/api/staff/${DOCTOR_A}/sessions`,
			]) {
				const res = await app.inject({
					method: "GET",
					url,
					headers: unsignedHeaders,
				});
				assert.equal(res.statusCode, 401, `Unsigned header GET ${url} -> ${res.statusCode}: ${res.body}`);
				const errBody = z.object({ error: z.string() }).parse(res.json());
				assert.equal(
					errBody.error,
					"UnverifiedOrganizationCannotMutate",
					`Unsigned header GET ${url} unexpected error: ${res.body}`,
				);
			}
		} finally {
			if (prevAllowHeaderOrg === undefined) delete process.env.DENTE_DEV_ALLOW_HEADER_ORG;
			else process.env.DENTE_DEV_ALLOW_HEADER_ORG = prevAllowHeaderOrg;
		}
		// Post-restore check: confirms DENTE_DEV_ALLOW_HEADER_ORG was restored to "0" (no leak to subsequent tests).
		const afterRestoreRes = await app.inject({
			method: "GET",
			url: "/api/analytics/dashboard",
			headers: unsignedHeaders,
		});
		assert.equal(afterRestoreRes.statusCode, 401, afterRestoreRes.body);
		assert.equal(
			z.object({ error: z.string() }).parse(afterRestoreRes.json()).error,
			"AuthRequired",
		);

		// solo_doctor (owner with isMedicalWorker=true) retains full clinical access
		const soloPut = await app.inject({
			method: "PUT",
			url: `/api/outpatient/verify/${VERIF_A}/status`,
			headers: {
				...clinicHeaders(ORG_A),
				[STAFF_TOKEN_HEADER]: soloOwnerTokenA,
				"idempotency-key": randomUUID(),
			},
			payload: { status: "approved" },
		});
		assert.equal(soloPut.statusCode, 200, soloPut.body);

		// Hardened analytics/dashboard requires staffToken (401 without staffToken); solo_doctor owner retains 200 access
		const clinicOnlyDash = await app.inject({
			method: "GET",
			url: "/api/analytics/dashboard",
			headers: clinicHeaders(ORG_A),
		});
		assert.equal(clinicOnlyDash.statusCode, 401, clinicOnlyDash.body);

		const soloStaffDash = await app.inject({
			method: "GET",
			url: "/api/analytics/dashboard",
			headers: {
				...clinicHeaders(ORG_A),
				[STAFF_TOKEN_HEADER]: soloOwnerTokenA,
			},
		});
		assert.equal(soloStaffDash.statusCode, 200, soloStaffDash.body);

		// Non-medical investor owner (isMedicalWorker=false) MUST get 403 on medical secrecy
		const investorVerify = await app.inject({
			method: "PUT",
			url: `/api/outpatient/verify/${VERIF_A}/status`,
			headers: {
				...clinicHeaders(ORG_A),
				[STAFF_TOKEN_HEADER]: investorOwnerTokenA,
				"idempotency-key": randomUUID(),
			},
			payload: { status: "approved" },
		});
		assert.equal(investorVerify.statusCode, 403, investorVerify.body);

		// Doctor cannot inspect another staff member's live sessions; registrar/doctor blocked from PnL
		const docOtherSessions = await app.inject({
			method: "GET",
			url: `/api/staff/${OWNER_SOLO_A}/sessions`,
			headers: {
				...clinicHeaders(ORG_A),
				[STAFF_TOKEN_HEADER]: doctorTokenA,
			},
		});
		assert.equal(docOtherSessions.statusCode, 403, docOtherSessions.body);

		for (const [label, tok] of [
			["doctor", doctorTokenA],
			["registrar", registrarTokenA],
		] as const) {
			const pnlRes = await app.inject({
				method: "GET",
				url: "/api/reports/pnl",
				headers: {
					...clinicHeaders(ORG_A),
					[STAFF_TOKEN_HEADER]: tok,
				},
			});
			assert.equal(pnlRes.statusCode, 403, `${label} GET /api/reports/pnl -> ${pnlRes.statusCode}: ${pnlRes.body}`);
		}
	});

	it("3. Instant Session Revocation (0 cache window): revoked token fails immediately on /api/agent/memory, /api/auth/staff/switch-role, /api/auth/clinic/set-password & /api/auth/staff/set-pin; production demo switch blocked", async () => {
		// Warm BoundedTtlMap cache with a valid request first
		const freshSession = await issueStaffSession({
			organizationId: ORG_A,
			user: {
				id: OWNER_SOLO_A,
				fullName: "Владелец-Врач Соло",
				role: "owner",
				isMedicalWorker: true,
				canSignMedicalRecords: true,
			},
		});
		const warmHeaders = {
			...clinicHeaders(ORG_A),
			[STAFF_TOKEN_HEADER]: freshSession.staffToken,
		};
		const beforeRevoke = await app.inject({
			method: "GET",
			url: "/api/agent/memory",
			headers: warmHeaders,
		});
		assert.equal(beforeRevoke.statusCode, 200, beforeRevoke.body);

		// Revoke inside an explicit outer tenant TX to test post-commit cache invalidation
		await withTenantWriteCtx(ORG_A, async (tx) => {
			await revokeAllStaffSessionsForUser({
				organizationId: ORG_A,
				userId: OWNER_SOLO_A,
				reason: "redteam_instant_revoke_test",
				tx,
			});
		});

		// Immediately rejected (0 cache window!) across protected & auth routes
		const afterRevokeMem = await app.inject({
			method: "GET",
			url: "/api/agent/memory",
			headers: warmHeaders,
		});
		assert.equal(afterRevokeMem.statusCode, 401, afterRevokeMem.body);

		const afterRevokeSwitch = await app.inject({
			method: "POST",
			url: "/api/auth/staff/switch-role",
			headers: { ...warmHeaders, "idempotency-key": randomUUID() },
			payload: { targetRole: "owner", targetUserId: OWNER_SOLO_A },
		});
		assert.equal(afterRevokeSwitch.statusCode, 401, afterRevokeSwitch.body);

		const afterRevokeClinicPass = await app.inject({
			method: "POST",
			url: "/api/auth/clinic/set-password",
			headers: { ...warmHeaders, "idempotency-key": randomUUID() },
			payload: { newPassword: "HijackedPassword999!" },
		});
		assert.equal(afterRevokeClinicPass.statusCode, 401, afterRevokeClinicPass.body);

		const afterRevokeSetPin = await app.inject({
			method: "POST",
			url: "/api/auth/staff/set-pin",
			headers: { ...warmHeaders, "idempotency-key": randomUUID() },
			payload: { userId: DOCTOR_A, newPin: "9999" },
		});
		assert.equal(afterRevokeSetPin.statusCode, 401, afterRevokeSetPin.body);

		// Production guard on handleDemoRoleSwitch: even DEMO_SHOWCASE_ORG_ID must return null in production
		const prevNodeEnv = process.env.NODE_ENV;
		const prevAllowDemo = process.env.DENTE_ALLOW_DEMO_LOGIN;
		try {
			process.env.NODE_ENV = "production";
			delete process.env.DENTE_ALLOW_DEMO_LOGIN;
			const prodDemoRes = handleDemoRoleSwitch({
				orgId: DEMO_SHOWCASE_ORG_ID,
				targetRole: "owner",
			});
			assert.equal(prodDemoRes, null, "handleDemoRoleSwitch must return null in production even for DEMO_SHOWCASE_ORG_ID");
		} finally {
			if (prevNodeEnv === undefined) delete process.env.NODE_ENV;
			else process.env.NODE_ENV = prevNodeEnv;
			if (prevAllowDemo === undefined) delete process.env.DENTE_ALLOW_DEMO_LOGIN;
			else process.env.DENTE_ALLOW_DEMO_LOGIN = prevAllowDemo;
		}
	});

	it("4. Cross-Tenant BOLA/FORCE RLS: Org B token with Org A resource IDs & forged x-organization-id header sees ZERO Org A rows", async () => {
		const orgBWithForgedHeader = {
			...clinicHeaders(ORG_B),
			[STAFF_TOKEN_HEADER]: ownerTokenB,
			[ORGANIZATION_HEADER]: ORG_A,
		};

		// Attempting to approve Org A verification using Org B token -> 404 (not found in Org B RLS scope)
		const crossVerify = await app.inject({
			method: "PUT",
			url: `/api/outpatient/verify/${VERIF_A}/status`,
			headers: { ...orgBWithForgedHeader, "idempotency-key": randomUUID() },
			payload: { status: "approved" },
		});
		assert.equal(crossVerify.statusCode, 404, crossVerify.body);

		// Attempting to read Org A staff profile with Org B token -> 404
		const crossStaff = await app.inject({
			method: "GET",
			url: `/api/staff/${DOCTOR_A}/profile`,
			headers: orgBWithForgedHeader,
		});
		assert.equal(crossStaff.statusCode, 404, crossStaff.body);

		// Direct PG18 FORCE RLS check under tx-local NOSUPERUSER NOBYPASSRLS role:
		// Org A sees PATIENT_A, while Org B with NO organization_id WHERE clause sees 0 rows and gets RLS 42501 on cross-tenant INSERT.
		const ownPatients = await withTxLocalRlsTesterRole(
			{ tenantId: ORG_A, selectTables: ["patients"], insertTables: ["patients"] },
			async (tx) => {
				const roleRes = await tx.execute<{ rolsuper: boolean; rolbypassrls: boolean }>(
					sql`SELECT rolsuper, rolbypassrls FROM pg_roles WHERE rolname = current_user`,
				);
				assert.deepEqual(roleRes.rows[0], { rolsuper: false, rolbypassrls: false });
				const grantRes = await tx.execute<{ can_select: boolean; can_insert: boolean }>(
					sql`SELECT has_table_privilege(current_user, 'public.patients', 'SELECT') AS can_select, has_table_privilege(current_user, 'public.patients', 'INSERT') AS can_insert`,
				);
				assert.deepEqual(grantRes.rows[0], { can_select: true, can_insert: true });
				return tx
					.select({ id: patients.id })
					.from(patients)
					.where(eq(patients.id, PATIENT_A));
			},
		);
		assert.equal(ownPatients.length, 1);

		const leakedPatients = await withTxLocalRlsTesterRole(
			{ tenantId: ORG_B, selectTables: ["patients"] },
			(tx) =>
				tx
					.select({ id: patients.id })
					.from(patients)
					.where(eq(patients.id, PATIENT_A)),
		);
		assert.equal(leakedPatients.length, 0);

		await assert.rejects(
			() =>
				withTxLocalRlsTesterRole(
					{
						tenantId: ORG_B,
						selectTables: ["patients"],
						insertTables: ["patients"],
					},
					async (tx) => {
						await tx.insert(patients).values({
							organizationId: ORG_A,
							fullName: "Cross-tenant Patient Probe",
							phone: "+79000000000",
						});
					},
				),
			(err: unknown) => {
				const cause =
					err !== null && typeof err === "object" ? Reflect.get(err, "cause") : undefined;
				const code =
					(err !== null && typeof err === "object" ? Reflect.get(err, "code") : undefined) ??
					(cause !== null && typeof cause === "object" ? Reflect.get(cause, "code") : undefined);
				const msg = `${err instanceof Error ? err.message : ""} ${
					cause instanceof Error ? cause.message : ""
				}`;
				return code === "42501" && /row-level security|политику защиты на уровне строк/i.test(msg);
			},
		);
	});

	it("5. Sealed Relay Default & Explicit Opt-In (maskPatientPhi / rf_only): clean clinic defaults to anonymized_cloud + gemini_live with opt-in PHI masking=false; explicit opt-in activates masking and rf_only blocks foreign LLM/STT", async () => {
		// Unconfigured clinic defaults to anonymized_cloud + gemini_live with opt-in maskPatientPhi=false
		// so dates/names/schedules and BYOK are never silently corrupted unless clinic explicitly opts in.
		const defaultPolicy = await resolveClinicAiPrivacyPolicy(ORG_A);
		assert.equal(defaultPolicy.privacyMode, "anonymized_cloud");
		assert.equal(defaultPolicy.preferredSttProvider, "gemini_live");
		assert.equal(defaultPolicy.maskPatientPhi, false);

		// Explicit opt-in via clinic_settings_v2 activates maskPatientPhi=true on org scope
		await withTenantWriteCtx(ORG_A, async (tx) => {
			await tx
				.insert(clinicSettingsV2)
				.values({
					organizationId: ORG_A,
					scopeType: "org",
					scopeId: ORG_A,
					settingKey: "ai.privacy.mask_patient_phi",
					valueJson: true,
				})
				.onConflictDoUpdate({
					target: [
						clinicSettingsV2.organizationId,
						clinicSettingsV2.scopeType,
						clinicSettingsV2.scopeId,
						clinicSettingsV2.settingKey,
					],
					set: { valueJson: true, updatedAt: new Date() },
				});
		});
		try {
			const optInMaskPolicy = await resolveClinicAiPrivacyPolicy(ORG_A);
			assert.equal(optInMaskPolicy.privacyMode, "anonymized_cloud");
			assert.equal(optInMaskPolicy.maskPatientPhi, true);
		} finally {
			await withTenantWriteCtx(ORG_A, async (tx) => {
				await tx
					.delete(clinicSettingsV2)
					.where(
						and(
							eq(clinicSettingsV2.organizationId, ORG_A),
							eq(clinicSettingsV2.scopeType, "org"),
							eq(clinicSettingsV2.scopeId, ORG_A),
							eq(clinicSettingsV2.settingKey, "ai.privacy.mask_patient_phi"),
						),
					);
			});
		}

		// Explicit rf_only opt-in strictly blocks foreign cloud STT/LLM and downgrades STT to whisper_local
		let foreignNetworkHit = false;
		const prevFetch = globalThis.fetch;
		globalThis.fetch = (async () => {
			foreignNetworkHit = true;
			return new Response("{}", { status: 200 });
		}) as typeof fetch;
		try {
			const rfPolicy = await runWithAiPrivacyContext(
				{ organizationId: ORG_A, privacyMode: "rf_only" },
				() => resolveClinicAiPrivacyPolicy(ORG_A),
			);
			assert.equal(rfPolicy.privacyMode, "rf_only");
			assert.equal(rfPolicy.preferredSttProvider, "whisper_local");

			await assert.rejects(
				() =>
					runWithAiPrivacyContext(
						{ organizationId: ORG_A, privacyMode: "rf_only" },
						() =>
							transcribeGeminiBatch({
								audio: Buffer.from("RIFFtest-voice-pii"),
								apiKey: "fake-google-key",
								organizationId: ORG_A,
								userId: DOCTOR_A,
							}),
					),
				(err: unknown) =>
					err instanceof AiPrivacyBlockedError &&
					err.code === "AI_PRIVACY_RF_ONLY_BLOCKED",
			);
			assert.equal(foreignNetworkHit, false);

			const foreignLlm = new AgentRouterClient({
				apiKeys: ["fake-openai-key"],
				baseUrl: "https://api.openai.com/v1",
				defaultModel: "gpt-4o-mini",
				fetchFn: async () => {
					foreignNetworkHit = true;
					return new Response("{}", { status: 200 });
				},
			});
			await assert.rejects(
				() =>
					runWithAiPrivacyContext(
						{ organizationId: ORG_A, privacyMode: "rf_only" },
						() =>
							foreignLlm.createChatCompletion({
								organizationId: ORG_A,
								messages: [{ role: "user", content: "Пациент Иванов Сергей Петрович +79991234567" }],
							}),
					),
				(err: unknown) =>
					err instanceof AiPrivacyBlockedError &&
					err.code === "AI_PRIVACY_RF_ONLY_BLOCKED",
			);
			assert.equal(foreignNetworkHit, false);
		} finally {
			globalThis.fetch = prevFetch;
		}

		// Explicit anonymized_cloud session scrubs FIO, phone, SNILS, passport, DOB, email completely
		const piiText =
			"Пациент Иванов Сергей Петрович, д.р. 14.05.1985, тел. +7 (999) 123-45-67, СНИЛС 123-456-789 01, паспорт 4510 123456, email ivanov@clinic-test.ru, зуб 36 K02.1";
		const session = new AiPrivacySession("anonymized_cloud", true);
		session.registerKnownNames(["Иванов Сергей Петрович"]);
		const scrubbed = session.sanitizeText(piiText);
		for (const secret of [
			"Иванов",
			"Сергей",
			"14.05.1985",
			"999",
			"123-456-789",
			"4510 123456",
			"ivanov@clinic-test.ru",
		]) {
			assert.equal(
				scrubbed.includes(secret),
				false,
				`PII fragment "${secret}" leaked in scrubbed text: ${scrubbed}`,
			);
		}
		assert.ok(scrubbed.includes("36") && scrubbed.includes("K02.1"));
		const restored = session.restoreText(scrubbed);
		assert.ok(restored.includes("Иванов Сергей Петрович"));
		assert.ok(restored.includes("+7 (999) 123-45-67"));

		// Verify runWithAiPrivacyContext propagates explicit override when clinic opts in
		const explicitPolicy = await runWithAiPrivacyContext(
			{ organizationId: ORG_A, privacyMode: "anonymized_cloud" },
			() => resolveClinicAiPrivacyPolicy(ORG_A),
		);
		assert.equal(explicitPolicy.privacyMode, "anonymized_cloud");
	});
});
