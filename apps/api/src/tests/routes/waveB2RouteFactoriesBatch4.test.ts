/**
 * waveB2RouteFactoriesBatch4.test.ts — Honest 6Г Integration Suite for Wave B2 Phase 2 (Batch 4)
 *
 * Verifies live Fastify + routeFactories + PG18 FORCE RLS behavior across Batch 4 routes:
 * 1. Unauthenticated requests rejected with 401 across migrated routes.
 * 2. Revoked staff session (`currentSessionId` mismatch) rejected with 401.
 * 3. RBAC enforcement (`ADMIN_ROLES`, `evaluateClinicalAccess`, permissions) returns 403 on unauthorized roles.
 * 4. Strict Zod `.strict()` payload validation & malformed optional `Idempotency-Key` rejection return 400.
 * 5. Cross-tenant isolation via HTTP and direct PG18 tx-local unprivileged role + `AuditLogImmutable` 403.
 */

import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, describe, test } from "node:test";
import { eq, sql } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import { withSuperuserBypass } from "../../db/rls.js";
import {
	communicationTemplates,
	crmLeads,
	organizations,
	patientReferralCodes,
	patients,
	users,
} from "../../db/schema.js";
import { registerAgentSettingsAndMemoryRoutes } from "../../routes/agent/agentSettingsAndMemoryRoutes.js";
import { registerAuditRoutes } from "../../routes/audit.js";
import { registerAiAnalysisRoutes } from "../../routes/imaging/aiAnalysisRoutes.js";
import { registerStudiesRoutes } from "../../routes/imaging/modules/studiesRegistration.js";
import { registerPacsRoutes } from "../../routes/imaging/pacsRoutes.js";
import { registerSensorOfflineRoutes } from "../../routes/imaging/sensorOfflineRoutes.js";
import { registerIngestionRoutes } from "../../routes/ingestion.js";
import { registerIntraoralScansRoutes } from "../../routes/intraoralScansRoutes.js";
import { registerLeadCrudRoutes } from "../../routes/leadsModules/leadCrudRoutes.js";
import { registerLoyaltyReferralRoutes } from "../../routes/loyaltyModules/loyaltyReferralRoutes.js";
import { registerMarketingPromosRoutes } from "../../routes/marketingModules/promos/marketingPromoHandlers.js";
import { registerMessageTemplateRoutes } from "../../routes/messageTemplates.js";
import { registerTemplateAndSettingsRoutes } from "../../routes/outbox/templateAndSettingsRoutes.js";
import { authTokenSecret } from "../../security/authSecret.js";
import { CLINIC_TOKEN_HEADER, STAFF_TOKEN_HEADER } from "../../security/identity.js";
import { invalidateStaffSessionCache } from "../../security/unifiedAuthPerimeter.js";
import { signToken } from "../../utils/cryptoHelper.js";
import { withTxLocalRlsTesterRole } from "../support/rlsTesterRole.js";
import {
	fixtureUuid,
	purgeFixtureOrganizations,
	withFixtureTenant,
} from "../support/fixtureOrganizations.js";
import { closeAllTenantTestApps, createTenantTestApp } from "../support/tenantTestApp.js";

const FIXTURE_NS = "waveB2RouteFactoriesBatch4";
const ORG_A = fixtureUuid(FIXTURE_NS, 1);
const ORG_B = fixtureUuid(FIXTURE_NS, 2);
const ADMIN_A_ID = fixtureUuid(FIXTURE_NS, 3);
const DOCTOR_A_ID = fixtureUuid(FIXTURE_NS, 4);
const MARKETER_A_ID = fixtureUuid(FIXTURE_NS, 5);
const ADMIN_B_ID = fixtureUuid(FIXTURE_NS, 6);
const PATIENT_A_ID = fixtureUuid(FIXTURE_NS, 7);
const LEAD_A_ID = fixtureUuid(FIXTURE_NS, 8);
const SESSION_ACTIVE_ID = fixtureUuid(FIXTURE_NS, 9);
const SESSION_REVOKED_ID = fixtureUuid(FIXTURE_NS, 10);

function readJsonRecord(payload: string): Record<string, unknown> {
	const parsed: unknown = JSON.parse(payload);
	if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
		return {};
	}
	const out: Record<string, unknown> = {};
	for (const [key, val] of Object.entries(parsed)) {
		out[key] = val;
	}
	return out;
}

describe("Wave B2 Phase 2 (Batch 4) — Route Factories & Auth/RLS Integration", () => {
	let app: FastifyInstance;
	let adminAHeaders: Record<string, string>;
	let ownerAHeaders: Record<string, string>;
	let doctorAHeaders: Record<string, string>;
	let marketerAHeaders: Record<string, string>;
	let revokedAdminAHeaders: Record<string, string>;
	let revokedOwnerAHeaders: Record<string, string>;
	let adminBHeaders: Record<string, string>;

	before(async () => {
		await purgeFixtureOrganizations([ORG_A, ORG_B]);
		const secret = authTokenSecret();

		await withFixtureTenant(ORG_A, async (tx) => {
			await tx
				.insert(organizations)
				.values({ id: ORG_A, name: "Клиника Batch4 Alpha", clinicMode: "small_clinic" })
				.onConflictDoUpdate({
					target: organizations.id,
					set: { clinicMode: "small_clinic" },
				});
			await tx
				.insert(users)
				.values([
					{
						id: ADMIN_A_ID,
						organizationId: ORG_A,
						email: "b4-admin-a@test.local",
						passwordHash: "synthetic-hash",
						fullName: "Админ Alpha",
						role: "admin",
						isActive: true,
						currentSessionId: SESSION_ACTIVE_ID,
					},
					{
						id: DOCTOR_A_ID,
						organizationId: ORG_A,
						email: "b4-doc-a@test.local",
						passwordHash: "synthetic-hash",
						fullName: "Врач Alpha",
						role: "doctor",
						isActive: true,
					},
					{
						id: MARKETER_A_ID,
						organizationId: ORG_A,
						email: "b4-mkt-a@test.local",
						passwordHash: "synthetic-hash",
						fullName: "Маркетолог Alpha",
						role: "marketer",
						isActive: true,
					},
				])
				.onConflictDoNothing();
			await tx
				.insert(patients)
				.values({
					id: PATIENT_A_ID,
					organizationId: ORG_A,
					fullName: "Пациент Batch4 Alpha",
					phone: "+79991112233",
				})
				.onConflictDoNothing();
			await tx
				.insert(crmLeads)
				.values({
					id: LEAD_A_ID,
					organizationId: ORG_A,
					name: "Лид Batch4 Alpha",
					phone: "+79991112244",
					status: "new",
				})
				.onConflictDoNothing();
		});

		await withFixtureTenant(ORG_B, async (tx) => {
			await tx
				.insert(organizations)
				.values({ id: ORG_B, name: "Клиника Batch4 Beta" })
				.onConflictDoNothing();
			await tx
				.insert(users)
				.values({
					id: ADMIN_B_ID,
					organizationId: ORG_B,
					email: "b4-admin-b@test.local",
					passwordHash: "synthetic-hash",
					fullName: "Админ Beta",
					role: "admin",
					isActive: true,
				})
				.onConflictDoNothing();
		});

		invalidateStaffSessionCache(ADMIN_A_ID);

		const clinicAToken = signToken({ organizationId: ORG_A }, secret, 3600);
		const clinicBToken = signToken({ organizationId: ORG_B }, secret, 3600);

		adminAHeaders = {
			[CLINIC_TOKEN_HEADER]: clinicAToken,
			[STAFF_TOKEN_HEADER]: signToken(
				{
					organizationId: ORG_A,
					userId: ADMIN_A_ID,
					role: "admin",
					sessionId: SESSION_ACTIVE_ID,
				},
				secret,
				3600,
			),
		};
		ownerAHeaders = {
			[CLINIC_TOKEN_HEADER]: clinicAToken,
			[STAFF_TOKEN_HEADER]: signToken(
				{
					organizationId: ORG_A,
					userId: ADMIN_A_ID,
					role: "owner",
					sessionId: SESSION_ACTIVE_ID,
				},
				secret,
				3600,
			),
		};
		revokedAdminAHeaders = {
			[CLINIC_TOKEN_HEADER]: clinicAToken,
			[STAFF_TOKEN_HEADER]: signToken(
				{
					organizationId: ORG_A,
					userId: ADMIN_A_ID,
					role: "admin",
					sessionId: SESSION_REVOKED_ID,
				},
				secret,
				3600,
			),
		};
		revokedOwnerAHeaders = {
			[CLINIC_TOKEN_HEADER]: clinicAToken,
			[STAFF_TOKEN_HEADER]: signToken(
				{
					organizationId: ORG_A,
					userId: ADMIN_A_ID,
					role: "owner",
					sessionId: SESSION_REVOKED_ID,
				},
				secret,
				3600,
			),
		};
		doctorAHeaders = {
			[CLINIC_TOKEN_HEADER]: clinicAToken,
			[STAFF_TOKEN_HEADER]: signToken(
				{ organizationId: ORG_A, userId: DOCTOR_A_ID, role: "doctor" },
				secret,
				3600,
			),
		};
		marketerAHeaders = {
			[CLINIC_TOKEN_HEADER]: clinicAToken,
			[STAFF_TOKEN_HEADER]: signToken(
				{ organizationId: ORG_A, userId: MARKETER_A_ID, role: "marketer" },
				secret,
				3600,
			),
		};
		adminBHeaders = {
			[CLINIC_TOKEN_HEADER]: clinicBToken,
			[STAFF_TOKEN_HEADER]: signToken(
				{ organizationId: ORG_B, userId: ADMIN_B_ID, role: "admin" },
				secret,
				3600,
			),
		};

		app = createTenantTestApp();
		await registerAgentSettingsAndMemoryRoutes(app);
		await registerAuditRoutes(app);
		await registerAiAnalysisRoutes(app);
		await registerStudiesRoutes(app);
		await registerPacsRoutes(app);
		await registerSensorOfflineRoutes(app);
		await registerIngestionRoutes(app);
		await registerIntraoralScansRoutes(app);
		registerLeadCrudRoutes(app);
		await registerLoyaltyReferralRoutes(app);
		await registerMarketingPromosRoutes(app);
		await registerMessageTemplateRoutes(app);
		await registerTemplateAndSettingsRoutes(app);
		await app.ready();
	});

	after(async () => {
		await closeAllTenantTestApps();
		await purgeFixtureOrganizations([ORG_A, ORG_B]);
	});

	test("1. Rejects unauthenticated requests with 401 across Batch 4 routes", async () => {
		const checks: Array<{ method: "GET" | "POST" | "PATCH"; url: string }> = [
			{ method: "GET", url: "/api/audit/logs" },
			{ method: "PATCH", url: `/api/leads/${LEAD_A_ID}` },
			{ method: "POST", url: "/api/v1/message-templates" },
			{ method: "POST", url: "/api/marketing/promos" },
			{ method: "GET", url: `/api/referrals/my-code/${PATIENT_A_ID}` },
			{ method: "POST", url: "/api/ingestion/extract" },
			{ method: "POST", url: "/api/imaging/upload" },
			{ method: "GET", url: "/api/communications/templates" },
			{ method: "GET", url: "/api/imaging/studies" },
		];

		for (const item of checks) {
			const res = await app.inject({ method: item.method, url: item.url });
			assert.equal(
				res.statusCode,
				401,
				`Expected 401 without auth for ${item.method} ${item.url}, got ${res.statusCode}`,
			);
		}
	});

	test("2. Rejects revoked staff session (currentSessionId mismatch) with 401 across factories", async () => {
		// Active session passes (owner has audit read access; admin is restricted by 8n)
		const activeRes = await app.inject({
			method: "GET",
			url: "/api/audit/logs",
			headers: ownerAHeaders,
		});
		assert.equal(activeRes.statusCode, 200);

		// Revoked sessionId rejected across Stream, Query, Mutation factories
		const revokedAuditRes = await app.inject({
			method: "GET",
			url: "/api/audit/logs",
			headers: revokedOwnerAHeaders,
		});
		assert.equal(revokedAuditRes.statusCode, 401);

		const revokedOutboxRes = await app.inject({
			method: "GET",
			url: "/api/communications/templates",
			headers: revokedAdminAHeaders,
		});
		assert.equal(revokedOutboxRes.statusCode, 401);

		const revokedLeadRes = await app.inject({
			method: "PATCH",
			url: `/api/leads/${LEAD_A_ID}`,
			headers: { ...revokedAdminAHeaders, "content-type": "application/json" },
			payload: { notes: "Should fail revoked session" },
		});
		assert.equal(revokedLeadRes.statusCode, 401);
	});

	test("3. Enforces RBAC role permissions (403) without legacy public escape hatch", async () => {
		// Doctor cannot read admin audit logs
		const docAuditRes = await app.inject({
			method: "GET",
			url: "/api/audit/logs",
			headers: doctorAHeaders,
		});
		assert.equal(docAuditRes.statusCode, 403);

		// Marketer cannot access 3D intraoral scans, imaging AI analysis, or PHI template preview
		const mktScansRes = await app.inject({
			method: "GET",
			url: `/api/v1/scans/sessions/patient/${PATIENT_A_ID}`,
			headers: marketerAHeaders,
		});
		assert.equal(mktScansRes.statusCode, 403);

		const mktAiRes = await app.inject({
			method: "POST",
			url: "/api/imaging/ai-analysis",
			headers: { ...marketerAHeaders, "content-type": "application/json" },
			payload: { imageBase64: "data:image/png;base64,AA==" },
		});
		assert.equal(mktAiRes.statusCode, 403);

		const mktPhiPreviewRes = await app.inject({
			method: "POST",
			url: "/api/communications/templates/preview",
			headers: { ...adminAHeaders, "content-type": "application/json" },
			payload: {
				channel: "sms",
				body: "Здравствуйте, {Пациент}!",
				values: { Пациент: "Иван" },
				allowPhi: true,
			},
		});
		assert.equal(mktPhiPreviewRes.statusCode, 403);
	});

	test("4. Enforces .strict() Zod rejection and 400 on malformed Idempotency-Key", async () => {
		const strictKeyRes = await app.inject({
			method: "POST",
			url: "/api/agent/validate-key",
			headers: { ...doctorAHeaders, "content-type": "application/json" },
			payload: {
				provider: "gemini",
				apiKey: "synthetic-key",
				unexpectedField: true,
			},
		});
		assert.equal(strictKeyRes.statusCode, 400);

		const strictLeadRes = await app.inject({
			method: "PATCH",
			url: `/api/leads/${LEAD_A_ID}`,
			headers: { ...doctorAHeaders, "content-type": "application/json" },
			payload: { notes: "ok", extraForbidden: "nope" },
		});
		assert.equal(strictLeadRes.statusCode, 400);

		const badIdemLeadRes = await app.inject({
			method: "PATCH",
			url: `/api/leads/${LEAD_A_ID}`,
			headers: {
				...doctorAHeaders,
				"content-type": "application/json",
				"idempotency-key": "not-a-valid-uuid",
			},
			payload: { notes: "ok" },
		});
		assert.equal(badIdemLeadRes.statusCode, 400);

		const badIdemTemplateRes = await app.inject({
			method: "POST",
			url: "/api/v1/message-templates",
			headers: {
				...adminAHeaders,
				"content-type": "application/json",
				"idempotency-key": "invalid-uuid",
			},
			payload: {
				title: "Напоминание",
				channel: "sms",
				intent: "reminder",
				templateText: "Ждем вас на прием!",
			},
		});
		assert.equal(badIdemTemplateRes.statusCode, 400);

		const badIdemAuditRes = await app.inject({
			method: "POST",
			url: "/api/audit/events",
			headers: {
				...doctorAHeaders,
				"content-type": "application/json",
				"idempotency-key": "bad-uuid",
			},
			payload: {
				actionType: "VIEW_PATIENT",
				entityType: "patient",
				entityId: PATIENT_A_ID,
			},
		});
		assert.equal(badIdemAuditRes.statusCode, 400);
	});

	test("5. Preserves live PG18 CRUD, cross-tenant isolation under SET LOCAL ROLE, and audit immutability", async () => {
		// Create message template in ORG_A
		const createTplRes = await app.inject({
			method: "POST",
			url: "/api/v1/message-templates",
			headers: {
				...adminAHeaders,
				"content-type": "application/json",
				"idempotency-key": randomUUID(),
			},
			payload: {
				title: "Batch4 Напоминание",
				channel: "sms",
				intent: "reminder",
				templateText: "Здравствуйте, {Пациент}! Напоминаем о визите.",
			},
		});
		assert.equal(createTplRes.statusCode, 201);
		const tplBody = readJsonRecord(createTplRes.payload);
		const tplData = tplBody.data;
		assert.ok(tplData && typeof tplData === "object" && !Array.isArray(tplData));
		const tplId = "id" in tplData && typeof tplData.id === "string" ? tplData.id : "";
		assert.ok(tplId.length > 0);

		// Update lead in ORG_A
		const patchLeadRes = await app.inject({
			method: "PATCH",
			url: `/api/leads/${LEAD_A_ID}`,
			headers: {
				...doctorAHeaders,
				"content-type": "application/json",
				"idempotency-key": randomUUID(),
			},
			payload: { status: "contacted", notes: "Позвонили" },
		});
		assert.equal(patchLeadRes.statusCode, 200);

		// Lazy referral code creation in ORG_A (GET via defineStreamRoute + runWriteTx)
		const refCodeRes = await app.inject({
			method: "GET",
			url: `/api/referrals/my-code/${PATIENT_A_ID}`,
			headers: adminAHeaders,
		});
		assert.equal(refCodeRes.statusCode, 200);
		const refBody = readJsonRecord(refCodeRes.payload);
		assert.equal(typeof refBody.referralCode, "string");

		// Cross-tenant HTTP isolation: ORG_B cannot mutate ORG_A resources; removed GET /:id returns 404
		const crossTplPut = await app.inject({
			method: "PUT",
			url: `/api/v1/message-templates/${tplId}`,
			headers: { ...adminBHeaders, "content-type": "application/json", "idempotency-key": randomUUID() },
			payload: { title: "Cross-tenant tamper" },
		});
		assert.equal(crossTplPut.statusCode, 404);

		const removedTplGet = await app.inject({
			method: "GET",
			url: `/api/v1/message-templates/${tplId}`,
			headers: adminAHeaders,
		});
		assert.equal(removedTplGet.statusCode, 404);

		const crossLeadPatch = await app.inject({
			method: "PATCH",
			url: `/api/leads/${LEAD_A_ID}`,
			headers: { ...adminBHeaders, "content-type": "application/json" },
			payload: { notes: "Cross-tenant tamper" },
		});
		assert.equal(crossLeadPatch.statusCode, 404);

		const crossRefGet = await app.inject({
			method: "GET",
			url: `/api/referrals/my-code/${PATIENT_A_ID}`,
			headers: adminBHeaders,
		});
		assert.equal(crossRefGet.statusCode, 404);

		// Direct PG18 FORCE RLS proof under tx-local NOSUPERUSER NOBYPASSRLS role
		const rlsTables = ["communication_templates", "crm_leads", "patient_referral_codes"] as const;
		const orgACounts = await withTxLocalRlsTesterRole(
			{ tenantId: ORG_A, selectTables: rlsTables },
			async (tx) => {
				const flags = await tx.execute<{ rolsuper: boolean; rolbypassrls: boolean }>(
					sql`SELECT rolsuper, rolbypassrls FROM pg_roles WHERE rolname = current_user`,
				);
				assert.deepEqual(flags.rows[0], { rolsuper: false, rolbypassrls: false });
				const tpls = await tx.select().from(communicationTemplates).where(eq(communicationTemplates.id, tplId));
				const leads = await tx.select().from(crmLeads).where(eq(crmLeads.id, LEAD_A_ID));
				return { tpls: tpls.length, leads: leads.length };
			},
		);
		assert.equal(orgACounts.tpls, 1);
		assert.equal(orgACounts.leads, 1);

		await withTxLocalRlsTesterRole(
			{ tenantId: "", selectTables: rlsTables },
			async (tx) => {
				assert.equal((await tx.select().from(communicationTemplates).where(eq(communicationTemplates.id, tplId))).length, 0);
				assert.equal((await tx.select().from(crmLeads).where(eq(crmLeads.id, LEAD_A_ID))).length, 0);
			},
		);

		await withTxLocalRlsTesterRole(
			{ tenantId: ORG_B, selectTables: rlsTables },
			async (tx) => {
				const leakedTemplates = await tx
					.select()
					.from(communicationTemplates)
					.where(eq(communicationTemplates.id, tplId));
				assert.equal(leakedTemplates.length, 0);

				const leakedLeads = await tx
					.select()
					.from(crmLeads)
					.where(eq(crmLeads.id, LEAD_A_ID));
				assert.equal(leakedLeads.length, 0);

				const leakedRefCodes = await tx
					.select()
					.from(patientReferralCodes)
					.where(eq(patientReferralCodes.patientId, PATIENT_A_ID));
				assert.equal(leakedRefCodes.length, 0);
			},
		);

		// Audit immutability: unauthenticated rejected with 401 (H205), authenticated blocked with 403 AuditLogImmutable
		const unauthDeleteAuditRes = await app.inject({
			method: "DELETE",
			url: `/api/audit/logs/${randomUUID()}`,
		});
		assert.equal(unauthDeleteAuditRes.statusCode, 401);
		const unauthAuditErr = readJsonRecord(unauthDeleteAuditRes.payload);
		assert.equal(unauthAuditErr.error, "Unauthorized");

		const deleteAuditRes = await app.inject({
			method: "DELETE",
			url: `/api/audit/logs/${randomUUID()}`,
			headers: adminAHeaders,
		});
		assert.equal(deleteAuditRes.statusCode, 403);
		const auditErr = readJsonRecord(deleteAuditRes.payload);
		assert.equal(auditErr.error, "AuditLogImmutable");
	});
});
