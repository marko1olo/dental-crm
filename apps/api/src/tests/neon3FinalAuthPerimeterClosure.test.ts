import assert from "node:assert/strict";
import { after, before, describe, test } from "node:test";
import {
	DlpExportApprovalRequired,
	generateUuidV7,
	OwnerExportOnly,
	type DlpPolicyResponse,
} from "@dental/shared";
import Fastify, { type FastifyInstance } from "fastify";
import { withTenantReadCtx, withTenantWriteCtx } from "../db/rls.js";
import {
	appointmentWaitlists,
	clinics,
	communicationEvents,
	dlpClinicPolicies,
	organizations,
	patientInvoices,
	patients,
	users,
} from "../db/schema.js";
import { registerBillingRoutes } from "../routes/billingRoutes/billingRouteHandlers.js";
import { registerConsentRoutes } from "../routes/consents/index.js";
import { registerTemplateRenderAndPreviewRoutes } from "../routes/documentTemplatesModules/templateRenderAndPreviewRoutes.js";
import { registerAggregatorsRouteEndpoints } from "../routes/integrations/aggregators/aggregatorsRoutes.js";
import { registerSupplierInvoiceReceiptExecution } from "../routes/inventory/supplierInvoices/invoiceStatusAndApproval.js";
import { registerInvoiceRoutes } from "../routes/invoiceRoutes/index.js";
import { handleUpdatePipelineStage } from "../routes/lab/pipelineModules/pipelineStageHandler.js";
import { handleGetWarrantyPassport } from "../routes/lab/pipelineModules/warrantyPassportHandler.js";
import { registerLanInfoAndPairingRoutes } from "../routes/lanNetworkModules/lanPairingStoreAndRoutes.js";
import { registerCandidateRoutes } from "../routes/patientRecall/candidateRoutes.js";
import { registerSlotLeaseRoutes } from "../routes/schedule/slotLeaseRoutes.js";
import { registerTelegramAccountSessionRoutes } from "../routes/telegram/telegramAccountSessionRoutes.js";
import { registerTelegramAccountVerifyCodeRoute } from "../routes/telegram/telegramAccountVerifyCodeRoute.js";
import { telephonyRoutes } from "../routes/telephony/index.js";
import registerTemplateRoutes from "../routes/templates.js";
import { treatmentPlanRoutes } from "../routes/treatmentPlanRoutes.js";
import { registerV3B5FleetRoutes } from "../routes/v3b5/fleetRoutes.js";
import { registerV3B5OpenPlatformRoutes } from "../routes/v3b5/openPlatformRoutes.js";
import { registerVkAccountRoutes } from "../routes/vk/accountRoutes.js";
import { registerVkBotRoutes } from "../routes/vk/botRoutes.js";
import { registerWaitlistRoutes } from "../routes/waitlist.js";
import { registerWaitlistMatchRoutes } from "../routes/waitlistMatches.js";
import { registerCreateCertificateRoute } from "../routes/warranty/createCertificateRoute.js";
import { registerReadCertificateRoutes } from "../routes/warranty/readCertificateRoutes.js";
import { registerConnectionHubRoutes } from "../routes/whatsappModules/connectionHubRoutes.js";
import { registerMediaHandlerRoutes } from "../routes/whatsappModules/mediaHandlerRoutes.js";
import { registerMessageSenderRoutes } from "../routes/whatsappModules/messageSenderRoutes.js";
import { registerTemplateManagerRoutes } from "../routes/whatsappModules/templateManagerRoutes.js";
import { registerWhiteLabelRoutes } from "../routes/whitelabel/whitelabelRoutes.js";
import { workspaceProfileRoutes } from "../routes/workspaceProfileRoutes/index.js";
import { authTokenSecret, resetAuthSecretCacheForTests } from "../security/authSecret.js";
import {
	CLINIC_TOKEN_HEADER,
	getRequestIdentity,
	invalidateStaffSessionCache,
	STAFF_TOKEN_HEADER,
} from "../security/identity.js";
import {
	issueStaffSession,
	revokeAllStaffSessionsForUser,
} from "../security/staffSessionService.js";
import { authorizeAndConsumeBulkExport } from "../services/sec6/dlpExportArmorService.js";
import { shouldMaskPhonesForActor } from "../services/sec6/dlpPhoneMaskingService.js";
import { invalidateDlpPolicyCache } from "../services/sec6/dlpPolicyService.js";
import { signToken } from "../utils/cryptoHelper.js";
import {
	fixtureUuid,
	purgeFixtureOrganizations,
	withFixtureTenant,
} from "./support/fixtureOrganizations.js";

const FIXTURE_NS = "neon3FinalAuthPerimeterClosure";
const ORG_ID = fixtureUuid(FIXTURE_NS, 1);
const FOREIGN_ORG_ID = fixtureUuid(FIXTURE_NS, 2);
const CLINIC_ID = fixtureUuid(FIXTURE_NS, 10);
const FOREIGN_CLINIC_ID = fixtureUuid(FIXTURE_NS, 11);

const OWNER_USER_ID = fixtureUuid(FIXTURE_NS, 20);
const DOCTOR_USER_ID = fixtureUuid(FIXTURE_NS, 21);
const REGISTRAR_USER_ID = fixtureUuid(FIXTURE_NS, 22);
const ADMIN_USER_ID = fixtureUuid(FIXTURE_NS, 23);
const REVOKED_USER_ID = fixtureUuid(FIXTURE_NS, 24);
const FOREIGN_OWNER_ID = fixtureUuid(FIXTURE_NS, 25);

const OWN_PATIENT_ID = fixtureUuid(FIXTURE_NS, 30);
const FOREIGN_PATIENT_ID = fixtureUuid(FIXTURE_NS, 31);
const FOREIGN_INVOICE_ID = fixtureUuid(FIXTURE_NS, 32);
const FOREIGN_WAITLIST_ID = fixtureUuid(FIXTURE_NS, 33);
const FOREIGN_CALL_ID = fixtureUuid(FIXTURE_NS, 34);

const DUMMY_UUID = "00000000-0000-4000-8000-000000000303";
const ADMIN_SECRET = "neon3-production-admin-secret-regression-0123456789";
const TEST_AUTH_TOKEN_SECRET = "neon3-prod-auth-token-secret-synthetic-fixture-0123456789";
const TEST_CLINIC_ENCRYPTION_KEY = "neon3-clinic-encryption-key-32bytes-fixture!!";

interface RouteProbe {
	readonly label: string;
	readonly method: "GET" | "POST" | "PUT" | "PATCH" | "DELETE";
	readonly url: string;
	readonly payload?: Record<string, unknown>;
}

const STAFF_STRICT_PROBES: readonly RouteProbe[] = [
	// aggregatorsRoutes.ts (ROI hardened to analytics.pnl + staff-strict)
	{ label: "aggregators roi", method: "GET", url: "/api/integrations/aggregators/roi" },
	// v3b5/fleetRoutes.ts (4)
	{ label: "fleet nodes get", method: "GET", url: "/api/fleet/nodes" },
	{ label: "fleet nodes post", method: "POST", url: "/api/fleet/nodes", payload: {} },
	{ label: "fleet restore-drill runs", method: "GET", url: "/api/fleet/restore-drill/runs" },
	{ label: "fleet restore-drill run", method: "POST", url: "/api/fleet/restore-drill/run", payload: {} },
	// v3b5/openPlatformRoutes.ts (4)
	{ label: "open-platform api-keys get", method: "GET", url: "/api/platform/api-keys" },
	{ label: "open-platform api-keys post", method: "POST", url: "/api/platform/api-keys", payload: {} },
	{ label: "open-platform api-keys delete", method: "DELETE", url: `/api/platform/api-keys/${DUMMY_UUID}` },
	{ label: "open-platform webhooks get", method: "GET", url: "/api/platform/webhooks" },
	// whitelabel/whitelabelRoutes.ts (1)
	{ label: "whitelabel demo cleanup", method: "POST", url: "/api/demo/ephemeral-session/cleanup", payload: {} },
	// whatsappModules write routes (staff-strict)
	{ label: "whatsapp waba connect", method: "POST", url: "/api/whatsapp/waba/connect", payload: {} },
	{ label: "whatsapp qr start", method: "POST", url: "/api/whatsapp/qr/session/start", payload: {} },
	{ label: "whatsapp test-message", method: "POST", url: "/api/whatsapp/test-message", payload: {} },
];

const CLINIC_OR_STAFF_PROBES: readonly RouteProbe[] = [
	// Finance / Billing / Invoices / Inventory / Plans / Warranty
	{ label: "billing payments get", method: "GET", url: "/api/billing/payments" },
	{ label: "invoices pending get", method: "GET", url: "/api/invoices/pending" },
	{ label: "invoices list get", method: "GET", url: "/api/invoices" },
	{ label: "invoices validate-plan", method: "POST", url: "/api/invoices/validate-plan", payload: {} },
	{ label: "inventory acceptance-waybill", method: "POST", url: "/api/inventory/acceptance-waybill", payload: {} },
	{ label: "treatment-plans list", method: "GET", url: "/api/treatment-plans" },
	{ label: "warranty create", method: "POST", url: "/api/warranty/certificates", payload: {} },
	{ label: "warranty patient read", method: "GET", url: `/api/warranty/certificates/${OWN_PATIENT_ID}` },
	// Clinical / Docs / Schedule / Recall / Waitlist
	{ label: "consents list", method: "GET", url: `/api/patients/${OWN_PATIENT_ID}/consents` },
	{ label: "document-templates render", method: "POST", url: "/api/document-templates/informed_consent/render", payload: {} },
	{ label: "templates list", method: "GET", url: "/api/templates" },
	{ label: "templates post", method: "POST", url: "/api/templates", payload: { title: "Проверка Neon3" } },
	{ label: "recalls candidates", method: "GET", url: "/api/recalls/candidates" },
	{ label: "schedule leases acquire", method: "POST", url: "/api/schedule/leases/acquire", payload: {} },
	{ label: "waitlist list", method: "GET", url: "/api/waitlist" },
	{ label: "waitlist freed-slots", method: "GET", url: "/api/schedule/freed-slots" },
	// Lab pipeline handlers mounted directly (without preverified ctx)
	{ label: "lab pipeline stage direct", method: "POST", url: `/api/test/lab-stage/${DUMMY_UUID}`, payload: {} },
	{ label: "lab warranty passport direct", method: "GET", url: `/api/test/lab-passport/${DUMMY_UUID}` },
	// Telegram / Telephony / VK / WhatsApp
	{ label: "telegram account status", method: "GET", url: "/api/telegram/account/status" },
	{ label: "telegram account verify-code", method: "POST", url: "/api/telegram/account/verify-code", payload: {} },
	{ label: "telephony calls list", method: "GET", url: "/api/telephony/calls" },
	{ label: "telephony missed-calls", method: "GET", url: "/api/telephony/missed-calls" },
	{ label: "telephony call update", method: "PATCH", url: `/api/telephony/calls/${DUMMY_UUID}`, payload: { note: "test" } },
	{ label: "telephony transcript", method: "POST", url: `/api/telephony/calls/${DUMMY_UUID}/transcript`, payload: {} },
	{ label: "telephony sip status", method: "GET", url: "/api/telephony/sip/status" },
	{ label: "vk account status", method: "GET", url: "/api/vk/account/status" },
	{ label: "vk bot settings", method: "GET", url: "/api/vk/bot/settings" },
	{ label: "whatsapp waba status get", method: "GET", url: "/api/whatsapp/waba/status" },
	{ label: "whatsapp qr session status get", method: "GET", url: "/api/whatsapp/qr/session/status" },
	{ label: "whatsapp media upload", method: "POST", url: "/api/whatsapp/media/upload", payload: {} },
	{ label: "whatsapp send", method: "POST", url: "/api/whatsapp/send", payload: {} },
	{ label: "whatsapp templates sync", method: "POST", url: "/api/whatsapp/templates/sync", payload: {} },
	// LAN / Workspace
	{ label: "lan pair generate", method: "POST", url: "/api/network/pair/generate", payload: { role: "doctor" } },
	{ label: "workspace profile get", method: "GET", url: "/api/workspace/profile" },
];

const ALL_HARDENED_PROBES: readonly RouteProbe[] = [
	...STAFF_STRICT_PROBES,
	...CLINIC_OR_STAFF_PROBES,
];

describe("Neon-3 Final Auth Perimeter Closure (35 route files + DLP + ROI RBAC, PG18)", () => {
	let app: FastifyInstance;
	let clinicToken = "";
	let ownerToken = "";
	let ownerSessionId = "";
	let doctorToken = "";
	let registrarToken = "";
	let adminToken = "";
	let revokedStaffToken = "";

	const prevNodeEnv = process.env.NODE_ENV;
	const prevAuthSecret = process.env.AUTH_TOKEN_SECRET;
	const prevSecret = process.env.DENTE_CLINICAL_ADMIN_SECRET;
	const prevSettingsSecret = process.env.DENTE_SETTINGS_ADMIN_SECRET;
	const prevEncKey = process.env.CLINIC_ENCRYPTION_KEY;

	before(async () => {
		process.env.NODE_ENV = "production";
		process.env.AUTH_TOKEN_SECRET = TEST_AUTH_TOKEN_SECRET;
		process.env.DENTE_CLINICAL_ADMIN_SECRET = ADMIN_SECRET;
		process.env.DENTE_SETTINGS_ADMIN_SECRET = ADMIN_SECRET;
		process.env.CLINIC_ENCRYPTION_KEY = TEST_CLINIC_ENCRYPTION_KEY;
		resetAuthSecretCacheForTests();

		await purgeFixtureOrganizations([ORG_ID, FOREIGN_ORG_ID]);

		await withFixtureTenant(ORG_ID, async (tx) => {
			await tx
				.insert(organizations)
				.values({
					id: ORG_ID,
					name: "Neon-3 Final Perimeter Clinic",
					inn: "7700000303",
					clinicMode: "small_clinic",
				})
				.onConflictDoNothing();
			await tx
				.insert(clinics)
				.values({
					id: CLINIC_ID,
					organizationId: ORG_ID,
					name: "Филиал Neon-3",
					timezone: "Europe/Moscow",
				})
				.onConflictDoNothing();
			await tx
				.insert(users)
				.values([
					{
						id: OWNER_USER_ID,
						organizationId: ORG_ID,
						fullName: "Владелец Neon-3",
						role: "owner",
						isMedicalWorker: true,
						canSignMedicalRecords: true,
						isActive: true,
					},
					{
						id: DOCTOR_USER_ID,
						organizationId: ORG_ID,
						fullName: "Врач Neon-3",
						role: "doctor",
						isMedicalWorker: true,
						canSignMedicalRecords: true,
						isActive: true,
					},
					{
						id: REGISTRAR_USER_ID,
						organizationId: ORG_ID,
						fullName: "Регистратор Neon-3",
						role: "registrar",
						isMedicalWorker: false,
						canSignMedicalRecords: false,
						isActive: true,
					},
					{
						id: ADMIN_USER_ID,
						organizationId: ORG_ID,
						fullName: "Админ Neon-3",
						role: "admin",
						isMedicalWorker: false,
						canSignMedicalRecords: false,
						isActive: true,
					},
					{
						id: REVOKED_USER_ID,
						organizationId: ORG_ID,
						fullName: "Отозванный Neon-3",
						role: "owner",
						isMedicalWorker: true,
						canSignMedicalRecords: true,
						isActive: true,
					},
				])
				.onConflictDoNothing();
			await tx
				.insert(patients)
				.values({
					id: OWN_PATIENT_ID,
					organizationId: ORG_ID,
					fullName: "Пациент Neon-3",
					phone: "+79000000303",
					status: "active",
				})
				.onConflictDoNothing();
			await tx
				.insert(dlpClinicPolicies)
				.values({
					organizationId: ORG_ID,
					enabled: true,
					autoBypassSoloDoctor: false,
					maskPhonesInLists: true,
					maskExemptRoles: ["owner"],
					requireOwnerStepupForExport: true,
					watermarkPdfExports: true,
					notifyOwnerTelegram: false,
				})
				.onConflictDoNothing();
		});
		invalidateDlpPolicyCache(ORG_ID);

		await withFixtureTenant(FOREIGN_ORG_ID, async (tx) => {
			await tx
				.insert(organizations)
				.values({
					id: FOREIGN_ORG_ID,
					name: "Neon-3 Foreign Clinic",
					inn: "7700000304",
					clinicMode: "small_clinic",
				})
				.onConflictDoNothing();
			await tx
				.insert(clinics)
				.values({
					id: FOREIGN_CLINIC_ID,
					organizationId: FOREIGN_ORG_ID,
					name: "Чужой филиал Neon-3",
					timezone: "Europe/Moscow",
				})
				.onConflictDoNothing();
			await tx
				.insert(users)
				.values({
					id: FOREIGN_OWNER_ID,
					organizationId: FOREIGN_ORG_ID,
					fullName: "Чужой Владелец Neon-3",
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
					fullName: "Чужой Пациент Neon-3",
					phone: "+79000000304",
					status: "active",
				})
				.onConflictDoNothing();
			await tx
				.insert(patientInvoices)
				.values({
					id: FOREIGN_INVOICE_ID,
					organizationId: FOREIGN_ORG_ID,
					patientId: FOREIGN_PATIENT_ID,
					status: "issued",
					totalPriceKopecks: 150000n,
				})
				.onConflictDoNothing();
			await tx
				.insert(appointmentWaitlists)
				.values({
					id: FOREIGN_WAITLIST_ID,
					organizationId: FOREIGN_ORG_ID,
					patientId: FOREIGN_PATIENT_ID,
					patientName: "Чужой Пациент Neon-3",
					patientPhone: "+79000000304",
					priorityLevel: "normal",
					status: "active",
				})
				.onConflictDoNothing();
			await tx
				.insert(communicationEvents)
				.values({
					id: FOREIGN_CALL_ID,
					organizationId: FOREIGN_ORG_ID,
					patientId: FOREIGN_PATIENT_ID,
					channel: "phone",
					direction: "inbound",
					status: "completed",
					message: "Чужой звонок Neon-3",
					callerPhone: "+79000000304",
				})
				.onConflictDoNothing();
		});

		const ownerIssued = await issueStaffSession({
			organizationId: ORG_ID,
			user: {
				id: OWNER_USER_ID,
				fullName: "Владелец Neon-3",
				role: "owner",
				isMedicalWorker: true,
				canSignMedicalRecords: true,
			},
		});
		ownerToken = ownerIssued.staffToken;
		ownerSessionId = ownerIssued.sessionId;

		doctorToken = (
			await issueStaffSession({
				organizationId: ORG_ID,
				user: {
					id: DOCTOR_USER_ID,
					fullName: "Врач Neon-3",
					role: "doctor",
					isMedicalWorker: true,
					canSignMedicalRecords: true,
				},
			})
		).staffToken;

		registrarToken = (
			await issueStaffSession({
				organizationId: ORG_ID,
				user: {
					id: REGISTRAR_USER_ID,
					fullName: "Регистратор Neon-3",
					role: "registrar",
					isMedicalWorker: false,
					canSignMedicalRecords: false,
				},
			})
		).staffToken;

		adminToken = (
			await issueStaffSession({
				organizationId: ORG_ID,
				user: {
					id: ADMIN_USER_ID,
					fullName: "Админ Neon-3",
					role: "admin",
					isMedicalWorker: false,
					canSignMedicalRecords: false,
				},
			})
		).staffToken;

		revokedStaffToken = (
			await issueStaffSession({
				organizationId: ORG_ID,
				user: {
					id: REVOKED_USER_ID,
					fullName: "Отозванный Neon-3",
					role: "owner",
					isMedicalWorker: true,
					canSignMedicalRecords: true,
				},
			})
		).staffToken;
		await revokeAllStaffSessionsForUser({
			organizationId: ORG_ID,
			userId: REVOKED_USER_ID,
			reason: "neon3_revoked_probe",
		});

		clinicToken = signToken({ organizationId: ORG_ID }, authTokenSecret());

		app = Fastify({ logger: false });
		app.addHook("onRequest", async (request) => {
			getRequestIdentity(request);
		});

		await registerBillingRoutes(app);
		await registerInvoiceRoutes(app);
		await app.register(
			async (inv) => {
				registerSupplierInvoiceReceiptExecution(inv);
			},
			{ prefix: "/api/inventory" },
		);
		await app.register(treatmentPlanRoutes);
		registerCreateCertificateRoute(app);
		registerReadCertificateRoutes(app);
		await registerConsentRoutes(app);
		await registerTemplateRenderAndPreviewRoutes(app);
		await registerTemplateRoutes(app);
		registerCandidateRoutes(app);
		await registerSlotLeaseRoutes(app);
		await registerWaitlistRoutes(app);
		await registerWaitlistMatchRoutes(app);
		registerTelegramAccountSessionRoutes(app);
		registerTelegramAccountVerifyCodeRoute(app);
		await app.register(telephonyRoutes, { prefix: "/api/telephony" });
		registerVkAccountRoutes(app);
		registerVkBotRoutes(app);
		await registerConnectionHubRoutes(app);
		await registerMediaHandlerRoutes(app);
		await registerMessageSenderRoutes(app);
		await registerTemplateManagerRoutes(app);
		registerLanInfoAndPairingRoutes(app);
		await registerV3B5FleetRoutes(app);
		await registerV3B5OpenPlatformRoutes(app);
		await registerWhiteLabelRoutes(app);
		await app.register(workspaceProfileRoutes);
		await registerAggregatorsRouteEndpoints(app);

		// Direct handlers for lab/pipelineModules (verify internal requireVerifiedPrincipal fallback)
		app.post("/api/test/lab-stage/:id", async (request, reply) =>
			handleUpdatePipelineStage(request, reply),
		);
		app.get("/api/test/lab-passport/:id", async (request, reply) =>
			handleGetWarrantyPassport(request, reply),
		);

		await app.ready();
	});

	after(async () => {
		await app?.close();
		for (const uid of [
			OWNER_USER_ID,
			DOCTOR_USER_ID,
			REGISTRAR_USER_ID,
			ADMIN_USER_ID,
			REVOKED_USER_ID,
		]) {
			invalidateStaffSessionCache(uid, ORG_ID);
		}
		invalidateStaffSessionCache(FOREIGN_OWNER_ID, FOREIGN_ORG_ID);
		invalidateDlpPolicyCache(ORG_ID);
		await purgeFixtureOrganizations([ORG_ID, FOREIGN_ORG_ID]);

		if (prevNodeEnv === undefined) delete process.env.NODE_ENV;
		else process.env.NODE_ENV = prevNodeEnv;
		if (prevAuthSecret === undefined) delete process.env.AUTH_TOKEN_SECRET;
		else process.env.AUTH_TOKEN_SECRET = prevAuthSecret;
		if (prevSecret === undefined) delete process.env.DENTE_CLINICAL_ADMIN_SECRET;
		else process.env.DENTE_CLINICAL_ADMIN_SECRET = prevSecret;
		if (prevSettingsSecret === undefined) delete process.env.DENTE_SETTINGS_ADMIN_SECRET;
		else process.env.DENTE_SETTINGS_ADMIN_SECRET = prevSettingsSecret;
		if (prevEncKey === undefined) delete process.env.CLINIC_ENCRYPTION_KEY;
		else process.env.CLINIC_ENCRYPTION_KEY = prevEncKey;
		resetAuthSecretCacheForTests();
	});

	test("1. NODE_ENV=production: x-dente-admin-secret without staff/clinic token returns 401/403 across all 35 hardened modules without OrgRequired leak", async () => {
		for (const probe of ALL_HARDENED_PROBES) {
			for (const secretHeader of ["", "forged-secret", ADMIN_SECRET]) {
				const res = await app.inject({
					method: probe.method,
					url: probe.url,
					headers: {
						...(probe.payload ? { "content-type": "application/json" } : {}),
						...(secretHeader ? { "x-dente-admin-secret": secretHeader } : {}),
						"idempotency-key": generateUuidV7(),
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

	test("2. NODE_ENV=production: clinicToken + valid x-dente-admin-secret without staffToken returns 401 StaffAuthRequired on staff-strict routes", async () => {
		for (const probe of STAFF_STRICT_PROBES) {
			const res = await app.inject({
				method: probe.method,
				url: probe.url,
				headers: {
					...(probe.payload ? { "content-type": "application/json" } : {}),
					[CLINIC_TOKEN_HEADER]: clinicToken,
					"x-dente-admin-secret": ADMIN_SECRET,
					"idempotency-key": generateUuidV7(),
				},
				...(probe.payload ? { payload: probe.payload } : {}),
			});
			assert.equal(
				res.statusCode,
				401,
				`${probe.label}: expected 401 without staffToken, got ${res.statusCode} (${res.body})`,
			);
			assert.equal(
				res.body.includes("StaffAuthRequired"),
				true,
				`${probe.label}: expected StaffAuthRequired, got ${res.body}`,
			);
		}
	});

	test("3. NODE_ENV=production: RBAC blocks doctor/registrar/admin on ROI, fleet, openPlatform, templates, whitelabel & workspace while owner gets 200", async () => {
		// 3a. Aggregators ROI (Mandate 8n: analytics.pnl only — registrar/doctor/admin -> 403, owner -> 200)
		for (const [roleName, token] of [
			["registrar", registrarToken],
			["doctor", doctorToken],
			["admin", adminToken],
		] as const) {
			const roiDenied = await app.inject({
				method: "GET",
				url: "/api/integrations/aggregators/roi",
				headers: {
					[CLINIC_TOKEN_HEADER]: clinicToken,
					[STAFF_TOKEN_HEADER]: token,
					"x-dente-admin-secret": ADMIN_SECRET,
				},
			});
			assert.equal(
				roiDenied.statusCode,
				403,
				`${roleName} on GET /api/integrations/aggregators/roi: expected 403, got ${roiDenied.statusCode} (${roiDenied.body})`,
			);
		}

		const roiOwner = await app.inject({
			method: "GET",
			url: "/api/integrations/aggregators/roi",
			headers: {
				[CLINIC_TOKEN_HEADER]: clinicToken,
				[STAFF_TOKEN_HEADER]: ownerToken,
			},
		});
		assert.equal(roiOwner.statusCode, 200, `owner ROI expected 200, got ${roiOwner.statusCode} (${roiOwner.body})`);

		// 3b. Fleet, OpenPlatform, Whitelabel cleanup, Workspace write -> 403 for doctor & registrar even with valid admin secret
		const restrictedCases: readonly RouteProbe[] = [
			{ label: "fleet nodes get", method: "GET", url: "/api/fleet/nodes" },
			{ label: "fleet restore-drill runs", method: "GET", url: "/api/fleet/restore-drill/runs" },
			{ label: "open-platform api-keys get", method: "GET", url: "/api/platform/api-keys" },
			{ label: "open-platform webhooks post", method: "POST", url: "/api/platform/webhooks", payload: {} },
			{ label: "whitelabel demo cleanup", method: "POST", url: "/api/demo/ephemeral-session/cleanup", payload: {} },
			{ label: "workspace profile post", method: "POST", url: "/api/workspace/profile", payload: {} },
		];
		for (const [roleName, token] of [
			["doctor", doctorToken],
			["registrar", registrarToken],
		] as const) {
			for (const probe of restrictedCases) {
				const res = await app.inject({
					method: probe.method,
					url: probe.url,
					headers: {
						...(probe.payload ? { "content-type": "application/json" } : {}),
						[CLINIC_TOKEN_HEADER]: clinicToken,
						[STAFF_TOKEN_HEADER]: token,
						"x-dente-admin-secret": ADMIN_SECRET,
						"idempotency-key": generateUuidV7(),
					},
					...(probe.payload ? { payload: probe.payload } : {}),
				});
				assert.equal(
					res.statusCode,
					403,
					`${roleName} on ${probe.label}: expected 403, got ${res.statusCode} (${res.body})`,
				);
			}
		}

		// 3c. Clinical templates: non-medical registrar gets 403 (323-ФЗ), doctor & owner get 200
		const registrarTemplates = await app.inject({
			method: "GET",
			url: "/api/templates",
			headers: {
				[CLINIC_TOKEN_HEADER]: clinicToken,
				[STAFF_TOKEN_HEADER]: registrarToken,
				"x-dente-admin-secret": ADMIN_SECRET,
			},
		});
		assert.equal(registrarTemplates.statusCode, 403, registrarTemplates.body);

		// 3d. Legitimate owner succeeds on privileged endpoints
		for (const probe of [
			{ label: "fleet nodes get", method: "GET" as const, url: "/api/fleet/nodes" },
			{ label: "fleet restore-drill runs", method: "GET" as const, url: "/api/fleet/restore-drill/runs" },
			{ label: "open-platform api-keys get", method: "GET" as const, url: "/api/platform/api-keys" },
			{ label: "open-platform webhooks get", method: "GET" as const, url: "/api/platform/webhooks" },
			{ label: "whitelabel demo cleanup", method: "POST" as const, url: "/api/demo/ephemeral-session/cleanup", payload: {} },
		]) {
			const res = await app.inject({
				method: probe.method,
				url: probe.url,
				headers: {
					...(probe.payload ? { "content-type": "application/json" } : {}),
					[CLINIC_TOKEN_HEADER]: clinicToken,
					[STAFF_TOKEN_HEADER]: ownerToken,
					"idempotency-key": generateUuidV7(),
				},
				...(probe.payload ? { payload: probe.payload } : {}),
			});
			assert.equal(res.statusCode, 200, `owner ${probe.label} expected 200, got ${res.statusCode} (${res.body})`);
		}
	});

	test("4. NODE_ENV=production: revoked staff session returns 401 even with valid x-dente-admin-secret", async () => {
		const sampleProbes: readonly RouteProbe[] = [
			{ label: "billing payments", method: "GET", url: "/api/billing/payments" },
			{ label: "invoices list", method: "GET", url: "/api/invoices" },
			{ label: "treatment-plans", method: "GET", url: "/api/treatment-plans" },
			{ label: "warranty patient", method: "GET", url: `/api/warranty/certificates/${OWN_PATIENT_ID}` },
			{ label: "consents list", method: "GET", url: `/api/patients/${OWN_PATIENT_ID}/consents` },
			{ label: "templates list", method: "GET", url: "/api/templates" },
			{ label: "recalls candidates", method: "GET", url: "/api/recalls/candidates" },
			{ label: "waitlist list", method: "GET", url: "/api/waitlist" },
			{ label: "telegram status", method: "GET", url: "/api/telegram/account/status" },
			{ label: "telephony calls", method: "GET", url: "/api/telephony/calls" },
			{ label: "vk bot settings", method: "GET", url: "/api/vk/bot/settings" },
			{ label: "whatsapp waba status", method: "GET", url: "/api/whatsapp/waba/status" },
			{ label: "fleet nodes", method: "GET", url: "/api/fleet/nodes" },
			{ label: "open-platform keys", method: "GET", url: "/api/platform/api-keys" },
			{ label: "workspace profile", method: "GET", url: "/api/workspace/profile" },
			{ label: "aggregators roi", method: "GET", url: "/api/integrations/aggregators/roi" },
		];
		for (const probe of sampleProbes) {
			const res = await app.inject({
				method: probe.method,
				url: probe.url,
				headers: {
					[CLINIC_TOKEN_HEADER]: clinicToken,
					[STAFF_TOKEN_HEADER]: revokedStaffToken,
					"x-dente-admin-secret": ADMIN_SECRET,
				},
			});
			assert.equal(
				res.statusCode,
				401,
				`${probe.label}: revoked session must return 401, got ${res.statusCode} (${res.body})`,
			);
		}
	});

	test("5. NODE_ENV=production: cross-tenant token mismatch returns 401/403, foreign tenant resources return 403/404, and public routes/webhooks stay reachable", async () => {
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
			"/api/billing/payments",
			"/api/invoices",
			"/api/treatment-plans",
			"/api/templates",
			"/api/waitlist",
			"/api/telephony/calls",
			"/api/fleet/nodes",
			"/api/platform/api-keys",
			"/api/workspace/profile",
			"/api/integrations/aggregators/roi",
		]) {
			const mismatchRes = await app.inject({
				method: "GET",
				url,
				headers: {
					[CLINIC_TOKEN_HEADER]: clinicToken,
					[STAFF_TOKEN_HEADER]: foreignOrgToken,
				},
			});
			assert.equal(
				mismatchRes.statusCode === 401 || mismatchRes.statusCode === 403,
				true,
				`${url}: cross-tenant token mismatch expected 401/403, got ${mismatchRes.statusCode} (${mismatchRes.body})`,
			);
		}

		// Owner from ORG_ID must not read or mutate FOREIGN_ORG_ID entities
		const foreignResourceProbes: readonly RouteProbe[] = [
			{
				label: "foreign invoice patch",
				method: "PATCH",
				url: `/api/invoices/${FOREIGN_INVOICE_ID}`,
				payload: { status: "issued" },
			},
			{ label: "foreign waitlist delete", method: "DELETE", url: `/api/waitlist/${FOREIGN_WAITLIST_ID}` },
			{
				label: "foreign telephony call patch",
				method: "PATCH",
				url: `/api/telephony/calls/${FOREIGN_CALL_ID}`,
				payload: { note: "Cross-tenant tamper" },
			},
		];
		for (const probe of foreignResourceProbes) {
			const res = await app.inject({
				method: probe.method,
				url: probe.url,
				headers: {
					...(probe.payload ? { "content-type": "application/json" } : {}),
					[CLINIC_TOKEN_HEADER]: clinicToken,
					[STAFF_TOKEN_HEADER]: ownerToken,
					"idempotency-key": generateUuidV7(),
				},
				...(probe.payload ? { payload: probe.payload } : {}),
			});
			assert.equal(
				res.statusCode === 403 || res.statusCode === 404,
				true,
				`${probe.label}: expected 403/404 for foreign tenant resource, got ${res.statusCode} (${res.body})`,
			);
		}

		// Public routes / webhooks must remain reachable without staff token
		const lanPingRes = await app.inject({ method: "GET", url: "/api/network/ping" });
		assert.equal(lanPingRes.statusCode, 200, lanPingRes.body);

		const publicWarrantyRes = await app.inject({
			method: "GET",
			url: "/api/public/warranty/check?certNumber=NONEXISTENT-NEON3",
		});
		assert.equal(publicWarrantyRes.statusCode, 404, publicWarrantyRes.body);

		const fleetHeartbeatRes = await app.inject({
			method: "POST",
			url: "/api/fleet/heartbeat",
			headers: { "content-type": "application/json" },
			payload: {
				nodeFingerprint: "a".repeat(64),
				appVersion: "2.9.0",
				migrationHead: "0070_neon3_head",
				osPlatform: "win32",
				diskFreeMb: 40960,
				timestampMs: Date.now(),
				nonce: generateUuidV7(),
				signatureBase64Url: Buffer.alloc(64, 1).toString("base64url"),
			},
		});
		assert.equal(
			fleetHeartbeatRes.statusCode,
			404,
			`fleet heartbeat webhook must stay reachable (404 unknown node, not 401): got ${fleetHeartbeatRes.statusCode} (${fleetHeartbeatRes.body})`,
		);
	});

	test("6. DLP armor & phone masking close admin_secret and clinic_token bypass (fail-closed)", async () => {
		const activePolicy: DlpPolicyResponse = {
			policy: {
				organizationId: ORG_ID,
				enabled: true,
				autoBypassSoloDoctor: false,
				maskPhonesInLists: true,
				maskExemptRoles: ["owner"],
				foreignCardsHourlyLimit: 30,
				keysetPagesPerMinuteLimit: 10,
				requireOwnerStepupForExport: true,
				watermarkPdfExports: true,
				notifyOwnerTelegram: false,
				updatedByUserId: OWNER_USER_ID,
				updatedAt: new Date(0).toISOString(),
			},
			effective: {
				policyConfigured: true,
				shieldActive: true,
				bypassSoloMode: false,
				soloBypassReason: null,
				clinicMode: "small_clinic",
				activeStaffCount: 4,
			},
		};

		// admin_secret & clinic_token NEVER disable phone masking even if role claims "owner"
		assert.equal(
			shouldMaskPhonesForActor(activePolicy, { authMode: "admin_secret", role: "owner" }),
			true,
			"admin_secret must NEVER bypass DLP phone masking",
		);
		assert.equal(
			shouldMaskPhonesForActor(activePolicy, { authMode: "clinic_token", role: "owner" }),
			true,
			"clinic_token must NEVER bypass DLP phone masking",
		);
		// Legitimate owner staff_token is exempt per maskExemptRoles
		assert.equal(
			shouldMaskPhonesForActor(activePolicy, { authMode: "staff_token", role: "owner" }),
			false,
		);
		// Doctor staff_token is masked
		assert.equal(
			shouldMaskPhonesForActor(activePolicy, { authMode: "staff_token", role: "doctor" }),
			true,
		);

		// admin_secret NEVER bypasses bulk export step-up armor
		const adminSecretExport = await authorizeAndConsumeBulkExport({
			organizationId: ORG_ID,
			principal: {
				organizationId: ORG_ID,
				userId: null,
				role: "owner",
				clinicalRole: null,
				canSignMedicalRecords: false,
				fullName: null,
				sessionId: null,
				authMode: "admin_secret",
			},
			exportScope: "patients_csv",
			approvalHeaderValue: undefined,
			ipAddress: "127.0.0.1",
			userAgent: "neon3-test",
			runReadTx: (fn) => withTenantReadCtx(ORG_ID, fn),
			runWriteTx: (fn) => withTenantWriteCtx(ORG_ID, fn),
		});
		assert.equal(adminSecretExport.allowed, false);
		if (!adminSecretExport.allowed) {
			assert.equal(adminSecretExport.statusCode, 403);
			assert.equal(adminSecretExport.error, OwnerExportOnly);
		}

		// Real owner without step-up header is blocked with DlpExportApprovalRequired
		const ownerNoStepup = await authorizeAndConsumeBulkExport({
			organizationId: ORG_ID,
			principal: {
				organizationId: ORG_ID,
				userId: OWNER_USER_ID,
				role: "owner",
				clinicalRole: "doctor",
				canSignMedicalRecords: true,
				fullName: "Владелец Neon-3",
				sessionId: ownerSessionId,
				authMode: "staff_token",
			},
			exportScope: "patients_csv",
			approvalHeaderValue: undefined,
			ipAddress: "127.0.0.1",
			userAgent: "neon3-test",
			runReadTx: (fn) => withTenantReadCtx(ORG_ID, fn),
			runWriteTx: (fn) => withTenantWriteCtx(ORG_ID, fn),
		});
		assert.equal(ownerNoStepup.allowed, false);
		if (!ownerNoStepup.allowed) {
			assert.equal(ownerNoStepup.statusCode, 403);
			assert.equal(ownerNoStepup.error, DlpExportApprovalRequired);
		}
	});

	test("7. NODE_ENV=production: active owner passes auth across all hardened read routes with 200", async () => {
		for (const url of [
			"/api/billing/payments",
			"/api/invoices",
			"/api/invoices/pending",
			"/api/treatment-plans",
			`/api/warranty/certificates/${OWN_PATIENT_ID}`,
			`/api/patients/${OWN_PATIENT_ID}/consents`,
			"/api/templates",
			"/api/recalls/candidates",
			"/api/waitlist",
			"/api/schedule/freed-slots",
			"/api/telegram/account/status",
			"/api/telephony/calls",
			"/api/telephony/missed-calls",
			"/api/vk/account/status",
			"/api/vk/bot/settings",
			"/api/whatsapp/waba/status",
			"/api/fleet/nodes",
			"/api/fleet/restore-drill/runs",
			"/api/platform/api-keys",
			"/api/platform/webhooks",
			"/api/workspace/profile",
			"/api/integrations/aggregators/roi",
		]) {
			const res = await app.inject({
				method: "GET",
				url,
				headers: {
					[CLINIC_TOKEN_HEADER]: clinicToken,
					[STAFF_TOKEN_HEADER]: ownerToken,
				},
			});
			assert.equal(
				res.statusCode,
				200,
				`${url}: expected 200 for active owner, got ${res.statusCode} (${res.body})`,
			);
		}
	});
});
