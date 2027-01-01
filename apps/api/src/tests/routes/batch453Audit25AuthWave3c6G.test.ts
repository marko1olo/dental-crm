/**
 * batch453Audit25AuthWave3c6G.test.ts
 *
 * Batch453 — P0 Auth/RBAC Wave 3c (`allowClinicTokenWithoutStaff: false, requireStaffToken: true`)
 * Real PostgreSQL 18 integration tests (zero `any`, zero `!`, zero source-grep, zero mocks):
 * 1. Bare `clinic_token` (without `x-dente-staff-token`) is rejected with `401 StaffAuthRequired`
 *    across all 10 hardened Wave 3c route files (branches, chairs, protocolTemplates, serviceCatalog,
 *    staff commission/authority/role-matrix, settings/v2/resolved, staffQueryRoutes, clinicWorkflows,
 *    aggregators private/fallback routes, booking-channels list).
 * 2. Legitimate clinic-level / public / webhook endpoints stay working without `staff_token`
 *    (`GET /api/settings/branding` for WaitingLoungeSignage TV kiosk, `GET /api/licensing/status`,
 *    `GET /api/integrations/aggregators/yandex_maps/slots?organizationId=...`,
 *    `GET /api/public/feeds/:orgSlug/yandex-medicine.yml`,
 *    `POST /api/integrations/aggregators/yandex_maps/webhook`,
 *    `POST /api/webhooks/booking/yandex_maps`).
 * 3. Real active `staff_token` enforces RBAC (`200`/`201` for `owner`, `403` for unauthorized
 *    `doctor` / `registrar` roles, and `401` when the session is revoked).
 */

import assert from "node:assert/strict";
import crypto from "node:crypto";
import { after, before, describe, test } from "node:test";
import { generateUuidV7 } from "@dental/shared";
import { eq, sql } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import { clinics, organizations, users } from "../../db/schema.js";
import { registerClinicWorkflowsRoutes } from "../../routes/clinicWorkflows.js";
import { registerAggregatorsRouteEndpoints } from "../../routes/integrations/aggregators/aggregatorsRoutes.js";
import { registerLicensingRoutes } from "../../routes/licensingRoutes.js";
import { registerBranchesRoutes } from "../../routes/settings/branchesRoutes.js";
import { registerBrandingRoutes } from "../../routes/settings/brandingRoutes.js";
import { registerChairsRoutes } from "../../routes/settings/chairsRoutes.js";
import { registerProtocolTemplatesRoutes } from "../../routes/settings/protocolTemplatesRoutes.js";
import { registerServiceCatalogRoutes } from "../../routes/settings/serviceCatalogRoutes.js";
import { registerStaffCommissionAndAuthorityRoutes } from "../../routes/settings/staff/commissionAndAuthorityRoutes.js";
import { registerResolvedAndBatchRoutes } from "../../routes/settingsV2/resolvedAndBatchRoutes.js";
import { registerStaffQueryRoutes } from "../../routes/staff/staffQueryRoutes.js";
import { registerBookingHubRoutes } from "../../routes/v3b4/bookingHubRoutes.js";
import { authTokenSecret } from "../../security/authSecret.js";
import {
	CLINIC_TOKEN_HEADER,
	STAFF_TOKEN_HEADER,
} from "../../security/identity.js";
import { invalidateRoleMatrixCache } from "../../security/permissions.js";
import { invalidateStaffSessionCache } from "../../security/unifiedAuthPerimeter.js";
import { signToken } from "../../utils/cryptoHelper.js";
import {
	fixtureUuid,
	purgeFixtureOrganizations,
	withFixtureTenant,
} from "../support/fixtureOrganizations.js";
import { createIdempotentTenantTestApp } from "../support/tenantTestApp.js";

const NS = "batch453Audit25AuthWave3c6G";
const ORG_ID = fixtureUuid(NS, 1);
const CLINIC_ID = fixtureUuid(NS, 2);
const OWNER_ID = fixtureUuid(NS, 10);
const DOCTOR_ID = fixtureUuid(NS, 11);
const REGISTRAR_ID = fixtureUuid(NS, 12);
const FAKE_ENTITY_ID = fixtureUuid(NS, 99);
const BRANDING_LOGO_URL = "https://cdn.example.test/b453/logo.png";
const BRANDING_STAMP_URL = "https://cdn.example.test/b453/stamp.png";
const BRANDING_LICENSE_NUMBER = "Л041-01137-77/00998877";

function readBrandingObject(rawBody: string): Record<string, unknown> {
	const parsed: unknown = JSON.parse(rawBody);
	assert.ok(parsed && typeof parsed === "object" && !Array.isArray(parsed));
	const branding: unknown = Reflect.get(parsed, "branding");
	assert.ok(branding && typeof branding === "object" && !Array.isArray(branding));
	return branding as Record<string, unknown>;
}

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

function readNestedId(rawBody: string, key: string): string | null {
	try {
		const parsed: unknown = JSON.parse(rawBody);
		if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
			const node: unknown = Reflect.get(parsed, key);
			if (node && typeof node === "object" && !Array.isArray(node)) {
				const id: unknown = Reflect.get(node, "id");
				return typeof id === "string" ? id : null;
			}
		}
	} catch {
		return null;
	}
	return null;
}

describe("Batch453 — Audit25 Auth Wave 3c (requireStaffToken + RBAC on PG18)", () => {
	let app: FastifyInstance;
	let clinicToken = "";
	let ownerToken = "";
	let doctorToken = "";
	let registrarToken = "";
	let ownerSessionId = "";

	before(async () => {
		invalidateRoleMatrixCache();
		invalidateStaffSessionCache();
		await purgeFixtureOrganizations([ORG_ID]);

		ownerSessionId = crypto.randomUUID();
		const doctorSessionId = crypto.randomUUID();
		const registrarSessionId = crypto.randomUUID();

		await withFixtureTenant(ORG_ID, async (tx) => {
			await tx
				.insert(organizations)
				.values({
					id: ORG_ID,
					name: "Batch453 Auth Wave3c Clinic",
					clinicMode: "small_clinic",
					medicalLicenseNumber: BRANDING_LICENSE_NUMBER,
				})
				.onConflictDoUpdate({
					target: organizations.id,
					set: {
						name: "Batch453 Auth Wave3c Clinic",
						clinicMode: "small_clinic",
						medicalLicenseNumber: BRANDING_LICENSE_NUMBER,
					},
				});

			await tx
				.insert(clinics)
				.values({
					id: CLINIC_ID,
					organizationId: ORG_ID,
					name: "Главный филиал B453",
					timezone: "Europe/Moscow",
					brandLogoUrl: BRANDING_LOGO_URL,
					stampImageUrl: BRANDING_STAMP_URL,
				})
				.onConflictDoUpdate({
					target: clinics.id,
					set: {
						name: "Главный филиал B453",
						brandLogoUrl: BRANDING_LOGO_URL,
						stampImageUrl: BRANDING_STAMP_URL,
					},
				});

			await tx
				.insert(users)
				.values([
					{
						id: OWNER_ID,
						organizationId: ORG_ID,
						fullName: "Владелец Волны 3c",
						role: "owner",
						isActive: true,
						currentSessionId: ownerSessionId,
					},
					{
						id: DOCTOR_ID,
						organizationId: ORG_ID,
						fullName: "Врач Волны 3c",
						role: "doctor",
						isActive: true,
						currentSessionId: doctorSessionId,
					},
					{
						id: REGISTRAR_ID,
						organizationId: ORG_ID,
						fullName: "Администратор Волны 3c",
						role: "registrar",
						isActive: true,
						currentSessionId: registrarSessionId,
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
		});

		const secret = authTokenSecret();
		clinicToken = signToken({ organizationId: ORG_ID }, secret, 3600);
		ownerToken = signToken(
			{
				organizationId: ORG_ID,
				userId: OWNER_ID,
				role: "owner",
				sessionId: ownerSessionId,
				fullName: "Владелец Волны 3c",
				canSignMedicalRecords: true,
				isMedicalWorker: true,
			},
			secret,
			3600,
		);
		doctorToken = signToken(
			{
				organizationId: ORG_ID,
				userId: DOCTOR_ID,
				role: "doctor",
				sessionId: doctorSessionId,
				fullName: "Врач Волны 3c",
				canSignMedicalRecords: true,
				isMedicalWorker: true,
			},
			secret,
			3600,
		);
		registrarToken = signToken(
			{
				organizationId: ORG_ID,
				userId: REGISTRAR_ID,
				role: "registrar",
				sessionId: registrarSessionId,
				fullName: "Администратор Волны 3c",
			},
			secret,
			3600,
		);

		app = await createIdempotentTenantTestApp();
		registerBranchesRoutes(app);
		registerBrandingRoutes(app);
		registerChairsRoutes(app);
		registerProtocolTemplatesRoutes(app);
		registerServiceCatalogRoutes(app);
		registerStaffCommissionAndAuthorityRoutes(app);
		registerResolvedAndBatchRoutes(app);
		await registerStaffQueryRoutes(app);
		await registerClinicWorkflowsRoutes(app);
		await registerAggregatorsRouteEndpoints(app);
		await registerBookingHubRoutes(app);
		await registerLicensingRoutes(app);
		await app.ready();
	});

	after(async () => {
		invalidateStaffSessionCache();
		invalidateRoleMatrixCache(ORG_ID);
		await app?.close();
		await purgeFixtureOrganizations([ORG_ID]);
	});

	test("1. Bare clinic_token returns 401 StaffAuthRequired on all hardened Wave 3c routes", async () => {
		const bareHeaders = {
			[CLINIC_TOKEN_HEADER]: clinicToken,
			"idempotency-key": generateUuidV7(),
		};

		const protectedRequests: ReadonlyArray<{
			readonly method: "GET" | "POST" | "PUT" | "PATCH" | "DELETE";
			readonly url: string;
			readonly payload?: Record<string, unknown>;
		}> = [
			// Branches
			{ method: "GET", url: "/api/branches" },
			{ method: "POST", url: "/api/branches", payload: { name: "Филиал B453" } },
			{ method: "PATCH", url: `/api/branches/${CLINIC_ID}`, payload: { name: "Новое имя" } },
			// Branding mutation (GET stays open for WaitingLoungeSignage TV kiosk)
			{ method: "PATCH", url: "/api/settings/branding", payload: { slogan: "Тест" } },
			// Chairs
			{ method: "GET", url: "/api/settings/chairs" },
			{ method: "POST", url: "/api/settings/chairs", payload: { name: "Кресло 99" } },
			{ method: "PUT", url: `/api/settings/chairs/${FAKE_ENTITY_ID}/working-hours`, payload: {} },
			{ method: "PUT", url: `/api/settings/chairs/${FAKE_ENTITY_ID}`, payload: { name: "Кресло" } },
			{ method: "DELETE", url: `/api/settings/chairs/${FAKE_ENTITY_ID}` },
			// Protocol templates
			{ method: "POST", url: "/api/settings/protocols", payload: {} },
			{ method: "PUT", url: `/api/settings/protocols/${FAKE_ENTITY_ID}`, payload: {} },
			{ method: "DELETE", url: `/api/settings/protocols/${FAKE_ENTITY_ID}` },
			// Service catalog compatibility mutations
			{ method: "POST", url: "/api/settings/catalog", payload: {} },
			{ method: "PUT", url: `/api/settings/catalog/${FAKE_ENTITY_ID}`, payload: {} },
			{ method: "DELETE", url: `/api/settings/catalog/${FAKE_ENTITY_ID}` },
			// Staff commissions, authority, role-matrix
			{ method: "GET", url: "/api/settings/staff/commissions" },
			{ method: "PUT", url: `/api/settings/staff/${DOCTOR_ID}/commission`, payload: { commissionPct: 25 } },
			{ method: "PUT", url: `/api/settings/staff/${DOCTOR_ID}/authority`, payload: { canManageMoney: false } },
			{ method: "GET", url: "/api/settings/role-matrix" },
			{ method: "PUT", url: "/api/settings/role-matrix", payload: { matrix: {} } },
			// Settings v2 resolved
			{ method: "GET", url: "/api/settings/v2/resolved" },
			// Staff queries & helpers
			{ method: "GET", url: "/api/staff/extended" },
			{ method: "GET", url: `/api/staff/${DOCTOR_ID}/profile` },
			{ method: "POST", url: "/api/staff/validate-duplicates", payload: { fullName: "Тест" } },
			{ method: "POST", url: "/api/staff/evaluate-password", payload: { password: "Synthetic-Password-2026!" } },
			// Clinic workflows
			{ method: "GET", url: "/api/clinic/workflows" },
			{ method: "POST", url: "/api/clinic/workflows", payload: { name: "Тест", definition: {} } },
			{ method: "POST", url: `/api/clinic/workflows/${FAKE_ENTITY_ID}/toggle`, payload: { active: true } },
			{ method: "DELETE", url: `/api/clinic/workflows/${FAKE_ENTITY_ID}` },
			// Aggregators private + authenticated slots fallback + ROI
			{ method: "GET", url: "/api/integrations/aggregators/settings" },
			{ method: "PUT", url: "/api/integrations/aggregators/settings", payload: {} },
			{ method: "POST", url: "/api/integrations/aggregators/events/slot-clicked", payload: {} },
			{ method: "POST", url: "/api/integrations/aggregators/yandex_maps/status-sync", payload: {} },
			{ method: "POST", url: "/api/integrations/aggregators/yandex_maps/health-probe", payload: {} },
			{ method: "GET", url: "/api/integrations/aggregators/yandex_maps/slots" },
			{ method: "GET", url: "/api/integrations/aggregators/roi" },
			// Booking hub channels list
			{ method: "GET", url: "/api/integrations/booking-channels" },
		];

		for (const req of protectedRequests) {
			const res = await app.inject({
				method: req.method,
				url: req.url,
				headers: bareHeaders,
				...(req.payload !== undefined ? { payload: req.payload } : {}),
			});
			assert.equal(
				res.statusCode,
				401,
				`Expected 401 on bare clinic_token for ${req.method} ${req.url}, got ${res.statusCode}: ${res.body.slice(0, 200)}`,
			);
			assert.equal(
				readErrorCode(res.body),
				"StaffAuthRequired",
				`Expected StaffAuthRequired for ${req.method} ${req.url}, got ${res.body.slice(0, 200)}`,
			);
		}
	});

	test("2. Legitimate kiosk/public/webhook endpoints remain reachable without staff_token", async () => {
		const bareHeaders = { [CLINIC_TOKEN_HEADER]: clinicToken };

		const brandingRes = await app.inject({
			method: "GET",
			url: "/api/settings/branding",
			headers: bareHeaders,
		});
		assert.equal(brandingRes.statusCode, 200, brandingRes.body);
		const kioskBranding = readBrandingObject(brandingRes.body);
		assert.equal(kioskBranding.clinicName, "Главный филиал B453");
		assert.equal(kioskBranding.logoUrl, BRANDING_LOGO_URL);
		for (const privateField of [
			"stampUrl",
			"signatureUrl",
			"clinicLegalName",
			"clinicLicenseNumber",
			"organizationId",
			"showStamp",
			"showClinicRequisites",
			"showWatermark",
			"customWatermarkText",
			"layoutDensity",
		]) {
			assert.equal(
				privateField in kioskBranding,
				false,
				`Bare clinic_token must not expose ${privateField} on GET /api/settings/branding`,
			);
		}

		// Explicit ?scope=full with bare clinic_token must NOT bypass kiosk DTO stripping
		const brandingEscalationRes = await app.inject({
			method: "GET",
			url: "/api/settings/branding?scope=full",
			headers: bareHeaders,
		});
		assert.equal(brandingEscalationRes.statusCode, 200, brandingEscalationRes.body);
		const escalatedBranding = readBrandingObject(brandingEscalationRes.body);
		assert.equal("stampUrl" in escalatedBranding, false);
		assert.equal("clinicLicenseNumber" in escalatedBranding, false);
		assert.equal("clinicLegalName" in escalatedBranding, false);

		const badScopeRes = await app.inject({
			method: "GET",
			url: "/api/settings/branding?scope=invalid",
			headers: bareHeaders,
		});
		assert.equal(badScopeRes.statusCode, 400, badScopeRes.body);
		assert.equal(readErrorCode(badScopeRes.body), "BrandingQueryValidationError");

		const licenseRes = await app.inject({
			method: "GET",
			url: "/api/licensing/status",
			headers: bareHeaders,
		});
		assert.equal(licenseRes.statusCode, 200, licenseRes.body);

		const publicSlotsRes = await app.inject({
			method: "GET",
			url: `/api/integrations/aggregators/yandex_maps/slots?organizationId=${ORG_ID}`,
		});
		assert.equal(publicSlotsRes.statusCode, 200, publicSlotsRes.body);

		const feedRes = await app.inject({
			method: "GET",
			url: "/api/public/feeds/nonexistent-b453-slug/yandex-medicine.yml",
		});
		assert.equal(feedRes.statusCode, 404, feedRes.body);
		assert.equal(readErrorCode(feedRes.body), "OrganizationNotFound");

		const aggWebhookRes = await app.inject({
			method: "POST",
			url: "/api/integrations/aggregators/yandex_maps/webhook",
			payload: { clinicExternalId: "missing-b453-ext" },
		});
		assert.equal(aggWebhookRes.statusCode, 404, aggWebhookRes.body);
		assert.equal(readErrorCode(aggWebhookRes.body), "ClinicIntegrationNotFound");

		const bookingWebhookRes = await app.inject({
			method: "POST",
			url: "/api/webhooks/booking/yandex_maps",
			payload: {
				externalClinicId: "missing-b453-ext",
				externalBookingId: "ext-b453-1",
				action: "create",
				doctorUserId: DOCTOR_ID,
				startsAt: "2027-02-01T10:00:00+03:00",
				endsAt: "2027-02-01T10:30:00+03:00",
				patient: {
					fullName: "Тест Пациент",
					phone: "+79001112233",
				},
			},
		});
		assert.equal(bookingWebhookRes.statusCode, 404, bookingWebhookRes.body);
		assert.equal(readErrorCode(bookingWebhookRes.body), "BookingChannelNotFound");
	});

	test("3. Active staff_token enforces RBAC (owner 200/201, unauthorized doctor/registrar 403, revoked 401)", async () => {
		const ownerHeaders = {
			[CLINIC_TOKEN_HEADER]: clinicToken,
			[STAFF_TOKEN_HEADER]: ownerToken,
		};
		const doctorHeaders = {
			[CLINIC_TOKEN_HEADER]: clinicToken,
			[STAFF_TOKEN_HEADER]: doctorToken,
		};
		const registrarHeaders = {
			[CLINIC_TOKEN_HEADER]: clinicToken,
			[STAFF_TOKEN_HEADER]: registrarToken,
		};

		// Owner reads
		for (const url of [
			"/api/branches",
			"/api/settings/branding",
			"/api/settings/chairs",
			"/api/settings/role-matrix",
			"/api/settings/v2/resolved",
			"/api/staff/extended",
			`/api/staff/${DOCTOR_ID}/profile`,
			"/api/clinic/workflows",
			"/api/integrations/aggregators/settings",
			"/api/integrations/aggregators/roi",
			"/api/integrations/booking-channels",
		]) {
			const res = await app.inject({ method: "GET", url, headers: ownerHeaders });
			assert.equal(res.statusCode, 200, `Owner GET ${url} failed: ${res.statusCode} ${res.body.slice(0, 200)}`);
		}

		// Owner staff_token gets full branding DTO with stampUrl/legal/license, and ?scope=kiosk strips them
		const ownerFullBrandingRes = await app.inject({
			method: "GET",
			url: "/api/settings/branding",
			headers: ownerHeaders,
		});
		assert.equal(ownerFullBrandingRes.statusCode, 200, ownerFullBrandingRes.body);
		const ownerFullBranding = readBrandingObject(ownerFullBrandingRes.body);
		assert.equal(ownerFullBranding.stampUrl, BRANDING_STAMP_URL);
		assert.equal(ownerFullBranding.logoUrl, BRANDING_LOGO_URL);
		assert.equal(ownerFullBranding.clinicLegalName, "Batch453 Auth Wave3c Clinic");
		assert.equal(ownerFullBranding.clinicLicenseNumber, BRANDING_LICENSE_NUMBER);
		assert.equal(ownerFullBranding.showStamp, true);

		const ownerKioskBrandingRes = await app.inject({
			method: "GET",
			url: "/api/settings/branding?scope=kiosk",
			headers: ownerHeaders,
		});
		assert.equal(ownerKioskBrandingRes.statusCode, 200, ownerKioskBrandingRes.body);
		const ownerKioskBranding = readBrandingObject(ownerKioskBrandingRes.body);
		assert.equal(ownerKioskBranding.logoUrl, BRANDING_LOGO_URL);
		assert.equal("stampUrl" in ownerKioskBranding, false);
		assert.equal("clinicLicenseNumber" in ownerKioskBranding, false);
		assert.equal("showStamp" in ownerKioskBranding, false);

		// Owner POST workflow + DELETE cleanup
		const wfCreate = await app.inject({
			method: "POST",
			url: "/api/clinic/workflows",
			headers: { ...ownerHeaders, "idempotency-key": generateUuidV7() },
			payload: { name: "B453 Smoke Workflow", definition: { steps: [] } },
		});
		assert.equal(wfCreate.statusCode, 201, wfCreate.body);
		const wfId = readNestedId(wfCreate.body, "workflow");
		assert.ok(wfId, "Expected created workflow id");
		const wfDelete = await app.inject({
			method: "DELETE",
			url: `/api/clinic/workflows/${wfId}`,
			headers: { ...ownerHeaders, "idempotency-key": generateUuidV7() },
		});
		assert.equal(wfDelete.statusCode, 200, wfDelete.body);

		// Owner POST staff query helpers
		const dupRes = await app.inject({
			method: "POST",
			url: "/api/staff/validate-duplicates",
			headers: { ...ownerHeaders, "idempotency-key": generateUuidV7() },
			payload: { fullName: "Уникальный Врач B453" },
		});
		assert.equal(dupRes.statusCode, 200, dupRes.body);

		const pwdRes = await app.inject({
			method: "POST",
			url: "/api/staff/evaluate-password",
			headers: { ...ownerHeaders, "idempotency-key": generateUuidV7() },
			payload: { password: "Synthetic-Strong-Password-2026!" },
		});
		assert.equal(pwdRes.statusCode, 200, pwdRes.body);

		// Doctor allowed on clinical/schedule reads, forbidden on settings.write / analytics.pnl / admin reads
		for (const url of [
			"/api/branches",
			"/api/settings/chairs",
			"/api/settings/v2/resolved",
			"/api/staff/extended",
		]) {
			const res = await app.inject({ method: "GET", url, headers: doctorHeaders });
			assert.equal(res.statusCode, 200, `Doctor GET ${url} failed: ${res.statusCode} ${res.body.slice(0, 200)}`);
		}
		for (const req of [
			{ method: "GET" as const, url: "/api/clinic/workflows" },
			{ method: "GET" as const, url: "/api/settings/role-matrix" },
			{ method: "PUT" as const, url: "/api/settings/role-matrix", payload: { matrix: {} } },
			{ method: "GET" as const, url: "/api/integrations/aggregators/settings" },
			{ method: "GET" as const, url: "/api/integrations/aggregators/roi" },
			{ method: "GET" as const, url: "/api/integrations/booking-channels" },
			{ method: "POST" as const, url: "/api/branches", payload: { name: "Запрещённый филиал" } },
			{ method: "POST" as const, url: "/api/settings/protocols", payload: {} },
		]) {
			const res = await app.inject({
				method: req.method,
				url: req.url,
				headers:
					req.method === "GET"
						? doctorHeaders
						: { ...doctorHeaders, "idempotency-key": generateUuidV7() },
				...(req.payload !== undefined ? { payload: req.payload } : {}),
			});
			assert.equal(
				res.statusCode,
				403,
				`Doctor ${req.method} ${req.url} must return 403, got ${res.statusCode}: ${res.body.slice(0, 200)}`,
			);
		}

		// Registrar lacks settings.write and analytics.pnl (permissionMatrix.ts:189-201)
		// Note: registrar currently holds settings.read & finance.write, so test 403 on settings.write / analytics.pnl.
		for (const req of [
			{ method: "GET" as const, url: "/api/integrations/aggregators/roi" },
			{ method: "POST" as const, url: "/api/branches", payload: { name: "Нельзя" } },
			{ method: "POST" as const, url: "/api/settings/protocols", payload: {} },
			{ method: "PUT" as const, url: "/api/settings/role-matrix", payload: { matrix: {} } },
			{ method: "POST" as const, url: "/api/clinic/workflows", payload: { name: "Нельзя", definition: {} } },
			{ method: "PUT" as const, url: "/api/integrations/aggregators/settings", payload: {} },
		]) {
			const res = await app.inject({
				method: req.method,
				url: req.url,
				headers:
					req.method === "GET"
						? registrarHeaders
						: { ...registrarHeaders, "idempotency-key": generateUuidV7() },
				...(req.payload !== undefined ? { payload: req.payload } : {}),
			});
			assert.equal(
				res.statusCode,
				403,
				`Registrar ${req.method} ${req.url} must return 403, got ${res.statusCode}: ${res.body.slice(0, 200)}`,
			);
		}

		// Revoked owner session is rejected with 401
		await withFixtureTenant(ORG_ID, async (tx) => {
			await tx
				.update(users)
				.set({ currentSessionId: crypto.randomUUID() })
				.where(eq(users.id, OWNER_ID));
		});
		invalidateStaffSessionCache(OWNER_ID, ORG_ID);

		for (const url of ["/api/branches", "/api/settings/v2/resolved"]) {
			const revokedRes = await app.inject({
				method: "GET",
				url,
				headers: ownerHeaders,
			});
			assert.equal(revokedRes.statusCode, 401, `Revoked owner GET ${url} must return 401, got ${revokedRes.statusCode}`);
		}
	});
});
