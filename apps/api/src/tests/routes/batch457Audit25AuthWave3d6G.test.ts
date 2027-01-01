/**
 * batch457Audit25AuthWave3d6G.test.ts
 *
 * Batch457 — Audit25 Auth Wave 3d (final closure of `allowClinicTokenWithoutStaff: true` -> `requireStaffToken: true`)
 * Real PostgreSQL 18 integration tests (zero `any`, zero `!`, zero source-grep, zero mocks):
 * 1. Bare `clinicToken` (both `x-dente-clinic-token` only and `Authorization: Bearer <clinicToken>`)
 *    is rejected with `401 StaffAuthRequired` across every hardened route group:
 *    documents, document-templates render, lab (internal clinical), odontogram, periodontogram,
 *    diary, sanpin, supplierInvoices waybills, agent C1-C4, speech + speechLive + WS bare clinicToken,
 *    marketing, prodoctorov/medflex private routes, catalogs, system local-bridges/single-session,
 *    workspaceProfile writes, sync writes & admin.
 * 2. Direct helper guards (`labClinicalPermission`, `requireMarketingReadAccess`) reject `clinic_token`
 *    with `401 StaffAuthRequired`.
 * 3. Valid `owner` `staffToken` succeeds (`200`) across all domains.
 * 4. Preserved pre-login / Day-1 read / device / paired LAN / external portal / webhook routes keep working:
 *    `GET /api/bootstrap`, `GET /api/workspace/profile`, `GET /api/sync/pull`,
 *    `GET /api/onboarding/status`, `GET /api/onboarding/v2/checklist`, `GET /api/onboarding/v2/my-progress`,
 *    `POST /api/onboarding/v2/ai-preview`, `GET /api/network/lan-info`, `GET /api/network/ping`,
 *    `GET /api/network/lan-mesh/status`, `GET /api/network/lan-standby/status`,
 *    `GET /api/portal/lab-order/:token`, `GET /api/integrations/prodoctorov/:ext/pricelist.xml`,
 *    and patient portal JWT on `GET /api/documents` & `GET /api/documents/:id`.
 * 5. RBAC (`marketer` -> `403` on clinical routes) and instant session revocation (`owner` revoked -> `401`).
 */

import assert from "node:assert/strict";
import crypto from "node:crypto";
import { after, before, describe, test } from "node:test";
import { eq, sql } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import WebSocket from "ws";
import { clinics, organizations, patients, users, visits } from "../../db/schema.js";
import { registerAgentC1C4Routes } from "../../routes/agent/agentC1C4Routes.js";
import { registerBootstrapRoutes } from "../../routes/bootstrapRoutes.js";
import { registerCatalogsRoutes } from "../../routes/catalogsRoutes.js";
import { registerDiaryCrudRoutes } from "../../routes/diary/diaryCrudRoutes.js";
import { registerDocumentRoutes } from "../../routes/documents.js";
import { registerTemplateRenderAndPreviewRoutes } from "../../routes/documentTemplatesModules/templateRenderAndPreviewRoutes.js";
import { registerProdoctorovRoutes } from "../../routes/integrations/prodoctorov.js";
import { supplierInvoiceRoutes } from "../../routes/inventory/supplierInvoices/supplierInvoiceRoutes.js";
import {
	labClinicalPermission,
	registerLabRoutes,
} from "../../routes/lab/index.js";
import { registerLanNetworkRoutes } from "../../routes/lanNetwork.js";
import { registerMarketingRoutes } from "../../routes/marketing.js";
import { requireMarketingReadAccess } from "../../routes/marketingModules/marketingAccessGuard.js";
import { registerOdontogramRoutes } from "../../routes/odontogram/index.js";
import { registerOnboardingRoutes } from "../../routes/onboarding/index.js";
import { registerPeriodontogramRoutes } from "../../routes/periodontogram/index.js";
import { PORTAL_TOKEN_KIND } from "../../routes/portal/types.js";
import { registerSanpinRoutes } from "../../routes/sanpin.js";
import { registerSpeechRoutes } from "../../routes/speech.js";
import { registerSpeechLiveRoutes } from "../../routes/speechLive.js";
import { registerSyncRoutes } from "../../routes/sync/index.js";
import { registerSystemRoutes } from "../../routes/systemRoutes/index.js";
import { workspaceProfileRoutes } from "../../routes/workspaceProfileRoutes/index.js";
import {
	authTokenSecret,
	resetAuthSecretCacheForTests,
} from "../../security/authSecret.js";
import {
	CLINIC_TOKEN_HEADER,
	STAFF_TOKEN_HEADER,
} from "../../security/identity.js";
import { invalidateRoleMatrixCache } from "../../security/permissions.js";
import {
	invalidateStaffSessionCache,
	type VerifiedPrincipal,
} from "../../security/unifiedAuthPerimeter.js";
import { signToken } from "../../utils/cryptoHelper.js";
import {
	fixtureUuid,
	purgeFixtureOrganizations,
	withFixtureTenant,
} from "../support/fixtureOrganizations.js";
import { createIdempotentTenantTestApp } from "../support/tenantTestApp.js";

const NS = "batch457Audit25AuthWave3d6G";
const ORG_ID = fixtureUuid(NS, 1);
const CLINIC_ID = fixtureUuid(NS, 2);
const OWNER_ID = fixtureUuid(NS, 10);
const MARKETER_ID = fixtureUuid(NS, 11);
const PATIENT_ID = fixtureUuid(NS, 20);
const VISIT_ID = fixtureUuid(NS, 30);
const MISSING_UUID = fixtureUuid(NS, 99);
const TEST_SECRET = "batch457-audit25-auth-wave3d-secret-".padEnd(48, "s");

type ProbeMethod = "GET" | "POST" | "PUT" | "PATCH" | "DELETE";

interface RouteProbe {
	readonly domain: string;
	readonly method: ProbeMethod;
	readonly url: string;
	readonly payload?: Record<string, unknown>;
}

const BARE_CLINIC_TOKEN_PROBES: readonly RouteProbe[] = [
	// Documents & Templates Render
	{ domain: "documents", method: "GET", url: "/api/documents" },
	{ domain: "documents", method: "GET", url: `/api/documents/${MISSING_UUID}` },
	{ domain: "documents", method: "GET", url: `/api/documents/${MISSING_UUID}/audit-facts` },
	{ domain: "documents", method: "POST", url: "/api/documents", payload: {} },
	{ domain: "documents", method: "GET", url: `/api/documents/${MISSING_UUID}/html` },
	{ domain: "documents", method: "POST", url: `/api/documents/${MISSING_UUID}/issue`, payload: {} },
	{ domain: "documents", method: "GET", url: `/api/documents/${MISSING_UUID}/pdf` },
	{ domain: "documents", method: "GET", url: `/api/documents/tax-deduction/preview/${PATIENT_ID}` },
	{ domain: "documents", method: "POST", url: "/api/documents/tax-deduction/xml", payload: {} },
	{ domain: "documents", method: "GET", url: `/api/documents/statutory/pdn-consent/${PATIENT_ID}` },
	{ domain: "documents", method: "POST", url: `/api/documents/statutory/pdn-consent/${PATIENT_ID}`, payload: {} },
	{ domain: "documents", method: "GET", url: `/api/documents/statutory/egisz-refusal/${PATIENT_ID}` },
	{ domain: "documents", method: "POST", url: `/api/documents/statutory/egisz-refusal/${PATIENT_ID}`, payload: {} },
	{ domain: "documents", method: "GET", url: "/api/documents/cis-fiscal-codes" },
	{ domain: "documents", method: "PUT", url: "/api/documents/cis-fiscal-codes", payload: {} },
	{ domain: "templates", method: "POST", url: `/api/document-templates/${MISSING_UUID}/render`, payload: {} },

	// Lab (internal clinical staff routes)
	{ domain: "lab", method: "GET", url: "/api/lab/orders" },
	{ domain: "lab", method: "POST", url: "/api/lab/orders", payload: {} },
	{ domain: "lab", method: "GET", url: "/api/clinical/dental-lab/presets" },
	{ domain: "lab", method: "PUT", url: `/api/lab/orders/${MISSING_UUID}`, payload: {} },
	{ domain: "lab", method: "DELETE", url: `/api/lab/orders/${MISSING_UUID}` },
	{ domain: "lab", method: "PATCH", url: `/api/lab/orders/${MISSING_UUID}`, payload: {} },
	{ domain: "lab", method: "GET", url: `/api/lab/orders/${MISSING_UUID}/items` },
	{ domain: "lab", method: "POST", url: `/api/lab/orders/${MISSING_UUID}/items`, payload: {} },
	{ domain: "lab", method: "GET", url: `/api/lab/orders/${MISSING_UUID}/events` },
	{ domain: "lab", method: "POST", url: `/api/lab/orders/${MISSING_UUID}/events`, payload: {} },
	{ domain: "lab", method: "GET", url: `/api/lab/orders/${MISSING_UUID}/warranty-passport` },
	{ domain: "lab", method: "POST", url: `/api/lab/orders/${MISSING_UUID}/warranty-passport`, payload: {} },
	{ domain: "lab", method: "POST", url: `/api/lab/orders/${MISSING_UUID}/pipeline-stage`, payload: {} },
	{ domain: "lab", method: "POST", url: `/api/lab/orders/${MISSING_UUID}/scans/upload-url`, payload: {} },
	{ domain: "lab", method: "GET", url: `/api/lab/orders/${MISSING_UUID}/scans/download-url?storageKey=x` },

	// Odontogram, Periodontogram, Diary
	{ domain: "odontogram", method: "GET", url: `/api/patients/${PATIENT_ID}/tooth-states/36/endo` },
	{ domain: "odontogram", method: "POST", url: `/api/patients/${PATIENT_ID}/tooth-states/36/endo`, payload: {} },
	{ domain: "odontogram", method: "GET", url: `/api/patients/${PATIENT_ID}/tooth-states/36/history` },
	{ domain: "odontogram", method: "GET", url: `/api/patients/${PATIENT_ID}/tooth-states/history` },
	{ domain: "odontogram", method: "GET", url: `/api/odontogram/tooth-history/${PATIENT_ID}/36` },
	{ domain: "odontogram", method: "GET", url: `/api/odontogram/tooth-connections/${PATIENT_ID}/36` },
	{ domain: "odontogram", method: "GET", url: `/api/patients/${PATIENT_ID}/treatment-plans/${MISSING_UUID}/price-freeze` },
	{ domain: "odontogram", method: "POST", url: `/api/patients/${PATIENT_ID}/treatment-plans/${MISSING_UUID}/price-freeze`, payload: {} },
	{ domain: "odontogram", method: "POST", url: `/api/patients/${PATIENT_ID}/treatment-plans/${MISSING_UUID}/discount-mode`, payload: {} },
	{ domain: "odontogram", method: "GET", url: `/api/patients/${PATIENT_ID}/tooth-states` },
	{ domain: "odontogram", method: "POST", url: "/api/odontogram/status", payload: {} },
	{ domain: "odontogram", method: "POST", url: `/api/patients/${PATIENT_ID}/odontogram/status`, payload: {} },
	{ domain: "odontogram", method: "POST", url: `/api/patients/${PATIENT_ID}/tooth-states/batch`, payload: {} },
	{ domain: "periodontogram", method: "GET", url: `/api/periodontogram/${PATIENT_ID}` },
	{ domain: "periodontogram", method: "GET", url: `/api/periodontogram/patients/${PATIENT_ID}/snapshots` },
	{ domain: "periodontogram", method: "GET", url: `/api/periodontogram/patients/${PATIENT_ID}/healing-timeline` },
	{ domain: "periodontogram", method: "GET", url: `/api/periodontogram/patients/${PATIENT_ID}/draft` },
	{ domain: "periodontogram", method: "GET", url: `/api/periodontogram/snapshots/${MISSING_UUID}` },
	{ domain: "diary", method: "GET", url: `/api/diaries/visit/${VISIT_ID}` },

	// SanPiN & Supplier Invoices
	{ domain: "sanpin", method: "GET", url: "/api/sanpin/sterilization" },
	{ domain: "sanpin", method: "POST", url: "/api/sanpin/sterilization", payload: {} },
	{ domain: "sanpin", method: "POST", url: "/api/sanpin/sterilization/quick-norm", payload: {} },
	{ domain: "sanpin", method: "GET", url: "/api/sanpin/sterilization/equipments" },
	{ domain: "sanpin", method: "POST", url: "/api/sanpin/sterilization/equipments", payload: {} },
	{ domain: "sanpin", method: "PUT", url: `/api/sanpin/sterilization/equipments/${MISSING_UUID}`, payload: {} },
	{ domain: "sanpin", method: "DELETE", url: `/api/sanpin/sterilization/equipments/${MISSING_UUID}` },
	{ domain: "sanpin", method: "POST", url: "/api/sanpin/sterilization/autoclave-import", payload: {} },
	{ domain: "sanpin", method: "POST", url: "/api/registers/autofill-shift", payload: {} },
	{ domain: "sanpin", method: "POST", url: "/api/registers/autofill-month", payload: {} },
	{ domain: "sanpin", method: "GET", url: "/api/registers/summary" },
	{ domain: "inventory", method: "GET", url: `/api/inventory/${ORG_ID}/waybills` },

	// Agent C1-C4 & Speech & SpeechLive
	{ domain: "agent", method: "GET", url: "/api/agent/configurator/settings" },
	{ domain: "agent", method: "POST", url: "/api/agent/configurator/preview-diff", payload: {} },
	{ domain: "agent", method: "POST", url: "/api/agent/configurator/apply-batch", payload: {} },
	{ domain: "agent", method: "POST", url: "/api/agent/configurator/rollback", payload: {} },
	{ domain: "agent", method: "POST", url: "/api/agent/tier0/route", payload: { prompt: "test" } },
	{ domain: "agent", method: "GET", url: "/api/agent/skills" },
	{ domain: "agent", method: "POST", url: "/api/agent/skills", payload: {} },
	{ domain: "agent", method: "GET", url: "/api/agent/rules" },
	{ domain: "agent", method: "POST", url: "/api/agent/rules", payload: {} },
	{ domain: "agent", method: "GET", url: "/api/agent/hooks" },
	{ domain: "agent", method: "POST", url: "/api/agent/hooks", payload: {} },
	{ domain: "agent", method: "GET", url: "/api/agent/mcp/servers" },
	{ domain: "agent", method: "GET", url: "/api/agent/scheduled-tasks" },
	{ domain: "agent", method: "POST", url: "/api/agent/scheduled-tasks", payload: {} },
	{ domain: "agent", method: "POST", url: "/api/agent/offload-research", payload: {} },
	{ domain: "agent", method: "GET", url: "/api/agent/usage-buckets" },
	{ domain: "speech", method: "GET", url: "/api/speech/status" },
	{ domain: "speech", method: "GET", url: "/api/speech/gateway-health" },
	{ domain: "speech", method: "GET", url: "/api/speech/providers/runtime" },
	{ domain: "speech", method: "POST", url: "/api/speech/recording-strategy", payload: {} },
	{ domain: "speech", method: "GET", url: "/api/speech/chunks" },
	{ domain: "speech", method: "GET", url: "/api/speech/recordings/recovery" },
	{ domain: "speech", method: "GET", url: "/api/speech/recordings/rec-1/assemble" },
	{ domain: "speech", method: "POST", url: "/api/speech/transcribe-chunk", payload: {} },
	{ domain: "speech", method: "POST", url: "/api/speech/polish-transcript", payload: {} },
	{ domain: "speech", method: "POST", url: "/api/speech/tts", payload: { text: "Тест" } },
	{ domain: "speechLive", method: "GET", url: "/api/v1/speech/live/status" },
	{ domain: "speechLive", method: "POST", url: "/api/v1/speech/live/ticket", payload: {} },

	// Marketing & Prodoctorov/MedFlex private routes
	{ domain: "marketing", method: "GET", url: "/api/marketing/attribution" },
	{ domain: "marketing", method: "GET", url: "/api/marketing/romi" },
	{ domain: "marketing", method: "GET", url: "/api/marketing/online-booking/funnel" },
	{ domain: "marketing", method: "GET", url: "/api/marketing/cohort-segments" },
	{ domain: "marketing", method: "GET", url: "/api/marketing/patient-field-requirements" },
	{ domain: "marketing", method: "PUT", url: "/api/marketing/patient-field-requirements", payload: {} },
	{ domain: "marketing", method: "GET", url: "/api/marketing/reports" },
	{ domain: "marketing", method: "GET", url: "/api/marketing/romi-channels" },
	{ domain: "marketing", method: "POST", url: "/api/marketing/romi-channels", payload: { channels: [] } },
	{ domain: "marketing", method: "POST", url: "/api/marketing/campaigns", payload: { campaigns: [] } },
	{ domain: "marketing", method: "POST", url: "/api/marketing/romi-channels/reset", payload: {} },
	{ domain: "prodoctorov", method: "GET", url: "/api/integrations/medflex/settings" },
	{ domain: "prodoctorov", method: "PUT", url: "/api/integrations/medflex/settings", payload: {} },
	{ domain: "prodoctorov", method: "POST", url: "/api/integrations/medflex/settings/generate-secret", payload: {} },
	{ domain: "prodoctorov", method: "GET", url: "/api/integrations/medflex/doctor-mappings" },
	{ domain: "prodoctorov", method: "PUT", url: "/api/integrations/medflex/doctor-mappings", payload: { mappings: [] } },
	{ domain: "prodoctorov", method: "GET", url: "/api/integrations/medflex/webhook-logs" },
	{ domain: "prodoctorov", method: "GET", url: "/api/integrations/prodoctorov/pricelist.xml" },
	{ domain: "prodoctorov", method: "GET", url: "/api/integrations/prodoctorov/slots?startDate=2026-12-31&endDate=2027-01-01" },

	// Catalogs, System, WorkspaceProfile writes, Sync writes & admin, Onboarding writes, LAN writes
	{ domain: "catalogs", method: "GET", url: "/api/catalogs/mkb10" },
	{ domain: "system", method: "GET", url: "/api/system/local-bridges/use-plans" },
	{ domain: "system", method: "GET", url: "/api/system/local-bridges/readiness" },
	{ domain: "system", method: "GET", url: "/api/system/single-session-enforcements" },
	{ domain: "workspace", method: "POST", url: "/api/workspace/profile", payload: {} },
	{ domain: "workspace", method: "POST", url: "/api/workspace/preset/solo", payload: {} },
	{ domain: "sync", method: "POST", url: "/api/sync/gateway", payload: {} },
	{ domain: "sync", method: "POST", url: "/api/sync/reconcile", payload: {} },
	{ domain: "sync", method: "GET", url: "/api/sync/admin/queue/stats" },
	{ domain: "sync", method: "GET", url: "/api/sync/admin/dlq" },
	{ domain: "sync", method: "POST", url: "/api/sync/admin/replay", payload: {} },
	{ domain: "sync", method: "GET", url: "/api/sync/admin/vectors" },
	{ domain: "sync", method: "POST", url: "/api/sync/admin/recover-stale", payload: {} },
	{ domain: "onboarding", method: "POST", url: "/api/onboarding/skip", payload: {} },
	{ domain: "lan", method: "POST", url: "/api/network/pair/generate", payload: {} },
];

function readErrorCode(rawBody: string): string | null {
	try {
		const parsed: unknown = JSON.parse(rawBody);
		if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
			const code: unknown = Reflect.get(parsed, "error");
			return typeof code === "string" ? code : null;
		}
	} catch {
		return null;
	}
	return null;
}

describe("Batch457 — Audit25 Auth Wave 3d (final requireStaffToken closure on PG18)", () => {
	const savedEnv = {
		NODE_ENV: process.env.NODE_ENV,
		AUTH_TOKEN_SECRET: process.env.AUTH_TOKEN_SECRET,
		DENTE_DEV_ALLOW_HEADER_ORG: process.env.DENTE_DEV_ALLOW_HEADER_ORG,
		DENTE_CLINICAL_ALLOW_UNGUARDED_READS:
			process.env.DENTE_CLINICAL_ALLOW_UNGUARDED_READS,
		DENTE_CLINICAL_ALLOW_UNGUARDED_MUTATIONS:
			process.env.DENTE_CLINICAL_ALLOW_UNGUARDED_MUTATIONS,
	};

	let app: FastifyInstance;
	let clinicToken = "";
	let ownerToken = "";
	let marketerToken = "";
	let portalPatientToken = "";
	let ownerSessionId = "";

	function staffHeaders(
		staffToken: string,
		extra?: Record<string, string>,
	): Record<string, string> {
		return {
			[CLINIC_TOKEN_HEADER]: clinicToken,
			[STAFF_TOKEN_HEADER]: staffToken,
			authorization: `Bearer ${staffToken}`,
			...extra,
		};
	}

	function bareClinicHeaders(
		variant: "header" | "bearer",
		extra?: Record<string, string>,
	): Record<string, string> {
		if (variant === "bearer") {
			return {
				authorization: `Bearer ${clinicToken}`,
				...extra,
			};
		}
		return {
			[CLINIC_TOKEN_HEADER]: clinicToken,
			...extra,
		};
	}

	before(async () => {
		process.env.NODE_ENV = "test";
		process.env.AUTH_TOKEN_SECRET = TEST_SECRET;
		process.env.DENTE_DEV_ALLOW_HEADER_ORG = "0";
		process.env.DENTE_CLINICAL_ALLOW_UNGUARDED_READS = "0";
		process.env.DENTE_CLINICAL_ALLOW_UNGUARDED_MUTATIONS = "0";
		resetAuthSecretCacheForTests();
		invalidateRoleMatrixCache();
		invalidateStaffSessionCache();

		await purgeFixtureOrganizations([ORG_ID]);

		ownerSessionId = crypto.randomUUID();
		const marketerSessionId = crypto.randomUUID();

		await withFixtureTenant(ORG_ID, async (tx) => {
			await tx
				.insert(organizations)
				.values({
					id: ORG_ID,
					name: "Batch457 Auth Wave3d Clinic",
					clinicMode: "small_clinic",
				})
				.onConflictDoUpdate({
					target: organizations.id,
					set: {
						name: "Batch457 Auth Wave3d Clinic",
						clinicMode: "small_clinic",
					},
				});

			await tx
				.insert(clinics)
				.values({
					id: CLINIC_ID,
					organizationId: ORG_ID,
					name: "Главный филиал B457",
					timezone: "Europe/Moscow",
				})
				.onConflictDoNothing();

			await tx
				.insert(users)
				.values([
					{
						id: OWNER_ID,
						organizationId: ORG_ID,
						fullName: "Владелец Волны 3d",
						role: "owner",
						isMedicalWorker: true,
						canSignMedicalRecords: true,
						isActive: true,
						currentSessionId: ownerSessionId,
					},
					{
						id: MARKETER_ID,
						organizationId: ORG_ID,
						fullName: "Маркетолог Волны 3d",
						role: "marketer",
						isMedicalWorker: false,
						canSignMedicalRecords: false,
						isActive: true,
						currentSessionId: marketerSessionId,
					},
				])
				.onConflictDoUpdate({
					target: users.id,
					set: {
						isActive: true,
						role: sql`excluded.role`,
						currentSessionId: sql`excluded.current_session_id`,
					},
				});

			await tx
				.insert(patients)
				.values({
					id: PATIENT_ID,
					organizationId: ORG_ID,
					fullName: "Пациент Волны 3d",
					birthDate: "1990-06-12",
					phone: "+79004570001",
				})
				.onConflictDoNothing();

			await tx
				.insert(visits)
				.values({
					id: VISIT_ID,
					organizationId: ORG_ID,
					patientId: PATIENT_ID,
					status: "draft",
					complaint: "Осмотр B457",
				})
				.onConflictDoNothing();
		});

		const secret = authTokenSecret();
		clinicToken = signToken({ organizationId: ORG_ID, role: "clinic" }, secret, 3600);
		ownerToken = signToken(
			{
				organizationId: ORG_ID,
				userId: OWNER_ID,
				role: "owner",
				sessionId: ownerSessionId,
				fullName: "Владелец Волны 3d",
				canSignMedicalRecords: true,
				isMedicalWorker: true,
			},
			secret,
			3600,
		);
		marketerToken = signToken(
			{
				organizationId: ORG_ID,
				userId: MARKETER_ID,
				role: "marketer",
				sessionId: marketerSessionId,
				fullName: "Маркетолог Волны 3d",
				canSignMedicalRecords: false,
				isMedicalWorker: false,
			},
			secret,
			3600,
		);
		portalPatientToken = signToken(
			{
				kind: PORTAL_TOKEN_KIND,
				sub: PATIENT_ID,
				organizationId: ORG_ID,
			},
			secret,
			3600,
		);

		app = await createIdempotentTenantTestApp();
		await registerDocumentRoutes(app);
		await registerTemplateRenderAndPreviewRoutes(app);
		await registerLabRoutes(app);
		await registerOdontogramRoutes(app);
		await registerPeriodontogramRoutes(app);
		await registerDiaryCrudRoutes(app);
		await registerSanpinRoutes(app);
		await app.register(supplierInvoiceRoutes, { prefix: "/api/inventory" });
		await registerAgentC1C4Routes(app);
		await registerSpeechRoutes(app);
		await registerSpeechLiveRoutes(app);
		await registerMarketingRoutes(app);
		await registerProdoctorovRoutes(app);
		registerCatalogsRoutes(app);
		await registerSystemRoutes(app);
		await app.register(workspaceProfileRoutes);
		await registerSyncRoutes(app);
		registerBootstrapRoutes(app);
		await registerOnboardingRoutes(app);
		await registerLanNetworkRoutes(app);
		app.get("/__test/b457/lab-guard", async (request, reply) => {
			const barePrincipal: VerifiedPrincipal = {
				organizationId: ORG_ID,
				userId: null,
				role: "clinic",
				clinicalRole: null,
				canSignMedicalRecords: false,
				fullName: null,
				sessionId: null,
				authMode: "clinic_token",
			};
			const allowed = await labClinicalPermission("clinical.lab_order.read").customCheck(
				barePrincipal,
				request,
				reply,
			);
			if (!reply.sent) {
				return reply.code(200).send({ allowed });
			}
			return reply;
		});
		app.get("/__test/b457/marketing-guard", async (request, reply) => {
			const resolvedOrgId = await requireMarketingReadAccess(request, reply, "test");
			if (!reply.sent) {
				return reply.code(200).send({ resolvedOrgId });
			}
			return reply;
		});
		await app.ready();
	});

	after(async () => {
		invalidateStaffSessionCache(OWNER_ID, ORG_ID);
		invalidateStaffSessionCache(MARKETER_ID, ORG_ID);
		await app?.close();
		await purgeFixtureOrganizations([ORG_ID]);
		for (const [k, v] of Object.entries(savedEnv)) {
			if (v === undefined) {
				Reflect.deleteProperty(process.env, k);
			} else {
				process.env[k] = v;
			}
		}
		resetAuthSecretCacheForTests();
	});

	test("1. All hardened endpoints reject bare clinicToken (header AND Bearer) with 401 StaffAuthRequired", async () => {
		for (const variant of ["header", "bearer"] as const) {
			for (const probe of BARE_CLINIC_TOKEN_PROBES) {
				const res = await app.inject({
					method: probe.method,
					url: probe.url,
					headers: bareClinicHeaders(
						variant,
						probe.method === "GET" || probe.method === "DELETE"
							? undefined
							: { "idempotency-key": crypto.randomUUID() },
					),
					...(probe.payload !== undefined ? { payload: probe.payload } : {}),
				});
				assert.equal(
					res.statusCode,
					401,
					`[${variant}][${probe.domain}] ${probe.method} ${probe.url} expected 401, got ${res.statusCode}: ${res.body}`,
				);
				assert.equal(
					readErrorCode(res.body),
					"StaffAuthRequired",
					`[${variant}][${probe.domain}] ${probe.method} ${probe.url} expected StaffAuthRequired, got ${res.body}`,
				);
			}
		}
	});

	test("2. Direct guards labClinicalPermission & requireMarketingReadAccess reject bare clinic_token with 401 StaffAuthRequired", async () => {
		const labRes = await app.inject({
			method: "GET",
			url: "/__test/b457/lab-guard",
		});
		assert.equal(labRes.statusCode, 401, labRes.body);
		assert.equal(readErrorCode(labRes.body), "StaffAuthRequired");

		const mktRes = await app.inject({
			method: "GET",
			url: "/__test/b457/marketing-guard",
			headers: { [CLINIC_TOKEN_HEADER]: clinicToken },
		});
		assert.equal(mktRes.statusCode, 401, mktRes.body);
		assert.equal(readErrorCode(mktRes.body), "StaffAuthRequired");
	});

	test("3. WebSocket /api/speech/live rejects bare clinicToken first-frame auth with 4001", async () => {
		const addr = await app.listen({ host: "127.0.0.1", port: 0 });
		const port = Number(new URL(addr).port);
		const closeCode = await new Promise<number>((resolve) => {
			const ws = new WebSocket(`ws://127.0.0.1:${port}/api/speech/live`);
			ws.on("open", () => {
				ws.send(
					JSON.stringify({
						type: "session_init",
						clinicToken,
						sampleRate: 16000,
					}),
				);
			});
			ws.on("close", (code) => resolve(code));
			ws.on("error", () => {});
			setTimeout(() => resolve(-1), 2500);
		});
		assert.equal(closeCode, 4001, `Bare clinicToken WS auth must close with 4001, got ${closeCode}`);
	});

	test("4. Valid owner staffToken succeeds (200) across every hardened domain", async () => {
		const ownerGetUrls = [
			"/api/documents",
			`/api/documents/tax-deduction/preview/${PATIENT_ID}`,
			`/api/documents/statutory/pdn-consent/${PATIENT_ID}`,
			"/api/documents/cis-fiscal-codes",
			"/api/lab/orders",
			"/api/clinical/dental-lab/presets",
			`/api/patients/${PATIENT_ID}/tooth-states`,
			`/api/patients/${PATIENT_ID}/tooth-states/history`,
			`/api/odontogram/tooth-history/${PATIENT_ID}/36`,
			`/api/periodontogram/${PATIENT_ID}`,
			`/api/periodontogram/patients/${PATIENT_ID}/snapshots`,
			`/api/diaries/visit/${VISIT_ID}`,
			"/api/sanpin/sterilization",
			"/api/sanpin/sterilization/equipments",
			"/api/registers/summary",
			`/api/inventory/${ORG_ID}/waybills`,
			"/api/agent/configurator/settings",
			"/api/agent/skills",
			"/api/agent/rules",
			"/api/agent/hooks",
			"/api/agent/mcp/servers",
			"/api/agent/scheduled-tasks",
			"/api/agent/usage-buckets",
			"/api/speech/status",
			"/api/v1/speech/live/status",
			"/api/marketing/attribution",
			"/api/marketing/romi",
			"/api/marketing/romi-channels",
			"/api/integrations/medflex/settings",
			"/api/integrations/medflex/doctor-mappings",
			"/api/integrations/medflex/webhook-logs",
			"/api/catalogs/mkb10",
			"/api/system/local-bridges/use-plans",
			"/api/system/local-bridges/readiness",
			"/api/system/single-session-enforcements",
			"/api/sync/admin/queue/stats",
			"/api/sync/admin/dlq",
			"/api/sync/admin/vectors",
		];

		for (const url of ownerGetUrls) {
			const res = await app.inject({
				method: "GET",
				url,
				headers: staffHeaders(ownerToken),
			});
			assert.equal(
				res.statusCode,
				200,
				`owner expected 200 on GET ${url}, got ${res.statusCode}: ${res.body}`,
			);
		}
	});

	test("5. Preserved pre-login, Day-1 read, device, LAN, external lab portal, aggregator, and patient portal routes stay intact", async () => {
		const bareClinicAllowedGets = [
			"/api/bootstrap",
			"/api/workspace/profile",
			"/api/sync/pull",
			"/api/onboarding/status",
			"/api/onboarding/v2/checklist",
			"/api/onboarding/v2/my-progress",
			"/api/network/lan-info",
			"/api/network/ping",
			"/api/network/lan-mesh/status",
			"/api/network/lan-standby/status",
		];
		for (const url of bareClinicAllowedGets) {
			const res = await app.inject({
				method: "GET",
				url,
				headers: bareClinicHeaders("header"),
			});
			assert.equal(
				res.statusCode,
				200,
				`Preserved clinic-level GET ${url} expected 200, got ${res.statusCode}: ${res.body}`,
			);
		}

		const aiPreviewRes = await app.inject({
			method: "POST",
			url: "/api/onboarding/v2/ai-preview",
			headers: bareClinicHeaders("header", { "idempotency-key": crypto.randomUUID() }),
			payload: { clinicName: "День 1 Клиника" },
		});
		assert.equal(aiPreviewRes.statusCode, 200, aiPreviewRes.body);

		const labPortalRes = await app.inject({
			method: "GET",
			url: "/api/portal/lab-order/invalid-token-b457",
		});
		assert.notEqual(
			readErrorCode(labPortalRes.body),
			"StaffAuthRequired",
			`External lab portal must not require staff token: ${labPortalRes.body}`,
		);

		const prodocFeedRes = await app.inject({
			method: "GET",
			url: "/api/integrations/prodoctorov/unknown-clinic-b457/pricelist.xml",
		});
		assert.equal(prodocFeedRes.statusCode, 404, prodocFeedRes.body);
		assert.equal(readErrorCode(prodocFeedRes.body), "ClinicIntegrationNotFound");

		const portalDocsRes = await app.inject({
			method: "GET",
			url: "/api/documents",
			headers: { authorization: `Bearer ${portalPatientToken}` },
		});
		assert.equal(portalDocsRes.statusCode, 200, portalDocsRes.body);
	});

	test("6. Marketer gets 403 on clinical routes, and revoked owner session gets 401", async () => {
		for (const url of [
			"/api/documents",
			"/api/lab/orders",
			`/api/patients/${PATIENT_ID}/tooth-states`,
		]) {
			const res = await app.inject({
				method: "GET",
				url,
				headers: staffHeaders(marketerToken),
			});
			assert.equal(
				res.statusCode,
				403,
				`marketer expected 403 on GET ${url}, got ${res.statusCode}: ${res.body}`,
			);
		}

		await withFixtureTenant(ORG_ID, async (tx) => {
			await tx
				.update(users)
				.set({ currentSessionId: crypto.randomUUID() })
				.where(eq(users.id, OWNER_ID));
		});
		invalidateStaffSessionCache(OWNER_ID, ORG_ID);

		const revokedRes = await app.inject({
			method: "GET",
			url: "/api/documents",
			headers: staffHeaders(ownerToken),
		});
		assert.equal(revokedRes.statusCode, 401, revokedRes.body);
	});
});
