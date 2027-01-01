/**
 * batch451Audit25AuthWave36G.test.ts
 *
 * Batch451 — P0 Auth/RBAC Wave 3 (`allowClinicTokenWithoutStaff: false, requireStaffToken: true`)
 * Real PostgreSQL 18 integration tests (zero `any`, zero `!`, zero source-grep, zero mocks):
 * 1. Bare `clinic_token` (without `x-dente-staff-token`) is rejected with `401 StaffAuthRequired`
 *    across all hardened routes (Insurance/DMS, Corporate, Currency, SupplyEdo, MDLP, Dashboard,
 *    Pricelist, Schedule, DayConfirmations, Waitlist, Tasks, StaffChat, Leads, Migrations, EGISZ,
 *    Hardware mutations, PhotoBridge session creation, and Licensing offline-certificate).
 * 2. Legitimate device / kiosk / waiting-room TV endpoints keep working on bare `clinic_token`
 *    (`GET /api/dashboard/lounge-queue` 152-FZ anonymized, `GET /api/licensing/status`,
 *    `GET /api/photo-bridge/poll/:token`); `GET /api/hardware/devices`, `GET /api/hardware/probe-tcp`,
 *    and `GET /api/hardware/sensor-status` require `staff_token` (Audit42-RO `ROT-AUDIT42-13`).
 * 3. Real active `staff_token` sessions enforce RBAC (`200`/`201` for `owner`, `403` for unauthorized
 *    `doctor` / `registrar` roles, and `401` when session is revoked).
 */

import assert from "node:assert/strict";
import crypto from "node:crypto";
import { after, before, describe, test } from "node:test";
import { generateUuidV7 } from "@dental/shared";
import { eq, sql } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import {
	organizations,
	patients,
	users,
} from "../../db/schema.js";
import { registerDashboardRoutes } from "../../routes/dashboard.js";
import { registerDayConfirmationRoutes } from "../../routes/dayConfirmations.js";
import { registerEgiszModularRoutes } from "../../routes/egiszModules/egiszRoutes.js";
import { registerHardwareRoutes } from "../../routes/hardware.js";
import { registerInsuranceRoutes } from "../../routes/insuranceRoutes/index.js";
import { registerLeadLifecycleRoutes } from "../../routes/leadsModules/leadLifecycleRoutes.js";
import { registerLeadSourceAnalyticsRoutes } from "../../routes/leadsModules/leadSourceAnalyticsRoutes.js";
import { registerLicensingRoutes } from "../../routes/licensingRoutes.js";
import { registerMdlpRoutes } from "../../routes/mdlp.js";
import { registerMigrationRoutes } from "../../routes/migration.js";
import { registerMigrationRunRoutes } from "../../routes/migrationRuns.js";
import { registerPhotoBridgeSessionRoutes } from "../../routes/photoBridgeModules/photoBridgeSessionRoutes.js";
import { registerPricelistRoutes } from "../../routes/pricelist/routeHandlers.js";
import { registerSlotLeaseRoutes } from "../../routes/schedule/slotLeaseRoutes.js";
import { registerScheduleClipboardRoutes } from "../../routes/scheduleModules/scheduleClipboardRoutes.js";
import { registerScheduleDoctorShiftsRoutes } from "../../routes/scheduleModules/scheduleDoctorShiftsRoutes.js";
import { registerScheduleTimeReservationsRoutes } from "../../routes/scheduleModules/scheduleTimeReservationsRoutes.js";
import { registerScheduleWorkplacesRoutes } from "../../routes/scheduleModules/scheduleWorkplacesRoutes.js";
import { registerStaffChatChannelRoutes } from "../../routes/staffChat/channelRoutes.js";
import { registerStaffChatIntercomRoutes } from "../../routes/staffChat/intercomRoutes.js";
import { registerStaffChatMessageRoutes } from "../../routes/staffChat/messageRoutes.js";
import { registerSupplyEdoRoutes } from "../../routes/supplyEdo/supplyEdoRoutes.js";
import { registerTasksRoutes } from "../../routes/tasks.js";
import { registerCurrencyRoutes } from "../../routes/v3b4/currencyRoutes.js";
import { registerDmsAndCorporateRoutes } from "../../routes/v3b4/dmsAndCorporateRoutes.js";
import { registerWaitlistRoutes } from "../../routes/waitlist.js";
import { registerWaitlistMatchRoutes } from "../../routes/waitlistMatches.js";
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

const NS = "batch451Audit25AuthWave36G";
const ORG_ID = fixtureUuid(NS, 1);
const OWNER_ID = fixtureUuid(NS, 10);
const DOCTOR_ID = fixtureUuid(NS, 11);
const REGISTRAR_ID = fixtureUuid(NS, 12);
const MARKETER_ID = fixtureUuid(NS, 13);
const PATIENT_ID = fixtureUuid(NS, 20);
const FAKE_ENTITY_ID = fixtureUuid(NS, 99);
const FAKE_PHOTO_TOKEN = "a1b2c3d4e5f60718293a4b5c6d7e8f90";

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

describe("Batch451 — Audit25 Auth Wave 3 (requireStaffToken + RBAC on PG18)", () => {
	let app: FastifyInstance;
	let clinicToken = "";
	let ownerToken = "";
	let doctorToken = "";
	let registrarToken = "";
	let marketerToken = "";
	let ownerSessionId = "";
	let createdPhotoToken = "";

	before(async () => {
		invalidateRoleMatrixCache();
		invalidateStaffSessionCache();
		await purgeFixtureOrganizations([ORG_ID]);

		ownerSessionId = crypto.randomUUID();
		const doctorSessionId = crypto.randomUUID();
		const registrarSessionId = crypto.randomUUID();
		const marketerSessionId = crypto.randomUUID();

		await withFixtureTenant(ORG_ID, async (tx) => {
			await tx
				.insert(organizations)
				.values({
					id: ORG_ID,
					name: "Batch451 Auth Wave3 Clinic",
					clinicMode: "small_clinic",
				})
				.onConflictDoUpdate({
					target: organizations.id,
					set: {
						name: "Batch451 Auth Wave3 Clinic",
						clinicMode: "small_clinic",
					},
				});

			await tx
				.insert(users)
				.values([
					{
						id: OWNER_ID,
						organizationId: ORG_ID,
						fullName: "Владелец Волны Три",
						role: "owner",
						isActive: true,
						currentSessionId: ownerSessionId,
					},
					{
						id: DOCTOR_ID,
						organizationId: ORG_ID,
						fullName: "Врач Волны Три",
						role: "doctor",
						isActive: true,
						currentSessionId: doctorSessionId,
					},
					{
						id: REGISTRAR_ID,
						organizationId: ORG_ID,
						fullName: "Администратор Волны Три",
						role: "registrar",
						isActive: true,
						currentSessionId: registrarSessionId,
					},
					{
						id: MARKETER_ID,
						organizationId: ORG_ID,
						fullName: "Маркетолог Волны Три",
						role: "marketer",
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
					fullName: "Тестовый Пациент Волны Три",
					phone: "+79005550451",
				})
				.onConflictDoNothing();
		});

		const secret = authTokenSecret();
		clinicToken = signToken({ organizationId: ORG_ID }, secret, 3600);
		ownerToken = signToken(
			{
				organizationId: ORG_ID,
				userId: OWNER_ID,
				role: "owner",
				sessionId: ownerSessionId,
				fullName: "Владелец Волны Три",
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
				fullName: "Врач Волны Три",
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
				fullName: "Администратор Волны Три",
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
				fullName: "Маркетолог Волны Три",
			},
			secret,
			3600,
		);

		app = await createIdempotentTenantTestApp();
		await registerInsuranceRoutes(app);
		await registerDmsAndCorporateRoutes(app);
		await registerCurrencyRoutes(app);
		await registerSupplyEdoRoutes(app);
		await registerMdlpRoutes(app);
		await registerDashboardRoutes(app);
		await registerPricelistRoutes(app);
		await registerSlotLeaseRoutes(app);
		await registerScheduleClipboardRoutes(app);
		await registerScheduleDoctorShiftsRoutes(app);
		await registerScheduleTimeReservationsRoutes(app);
		await registerScheduleWorkplacesRoutes(app);
		registerDayConfirmationRoutes(app);
		await registerWaitlistRoutes(app);
		await registerWaitlistMatchRoutes(app);
		await registerTasksRoutes(app);
		registerStaffChatChannelRoutes(app);
		registerStaffChatIntercomRoutes(app);
		registerStaffChatMessageRoutes(app);
		await registerLeadLifecycleRoutes(app);
		await registerLeadSourceAnalyticsRoutes(app);
		await registerMigrationRoutes(app);
		await registerMigrationRunRoutes(app);
		await registerEgiszModularRoutes(app);
		await registerHardwareRoutes(app);
		await registerLicensingRoutes(app);
		registerPhotoBridgeSessionRoutes(app);
		await app.ready();
	});

	after(async () => {
		if (createdPhotoToken && app) {
			await app.inject({
				method: "DELETE",
				url: `/api/photo-bridge/session/${createdPhotoToken}`,
				headers: {
					[CLINIC_TOKEN_HEADER]: clinicToken,
					[STAFF_TOKEN_HEADER]: ownerToken,
				},
			});
		}
		invalidateStaffSessionCache();
		await app?.close();
		await purgeFixtureOrganizations([ORG_ID]);
	});

	test("1. Bare clinic_token returns 401 StaffAuthRequired across all hardened Wave 3 routes", async () => {
		const bareHeaders = {
			[CLINIC_TOKEN_HEADER]: clinicToken,
			"idempotency-key": generateUuidV7(),
		};

		const protectedRequests: ReadonlyArray<{
			readonly method: "GET" | "POST" | "PUT" | "PATCH" | "DELETE";
			readonly url: string;
			readonly payload?: Record<string, unknown>;
		}> = [
			// Insurance / DMS / Corporate / Currency
			{ method: "POST", url: "/api/insurance/split-invoice", payload: { items: [] } },
			{ method: "POST", url: "/api/insurance/claims/transition-status", payload: {} },
			{ method: "POST", url: "/api/insurance/pre-auth/request", payload: {} },
			{ method: "GET", url: "/api/insurance/dms-registries" },
			{ method: "GET", url: `/api/insurance/dms-registries/${FAKE_ENTITY_ID}` },
			{ method: "GET", url: "/api/insurance/registry" },
			{ method: "GET", url: "/api/insurance/contracts" },
			{ method: "GET", url: "/api/insurance/insurers" },
			{ method: "GET", url: `/api/insurance/contracts/${FAKE_ENTITY_ID}` },
			{ method: "POST", url: `/api/insurance/contracts/${FAKE_ENTITY_ID}/calculate-coverage`, payload: { items: [] } },
			{ method: "POST", url: "/api/insurance/coverage-check", payload: {} },
			{ method: "GET", url: "/api/corporate-contracts" },
			{ method: "GET", url: "/api/settings/clinic/currency" },
			{ method: "GET", url: "/api/currency/exchange-snapshots" },
			{ method: "POST", url: "/api/currency/consolidate", payload: {} },
			// SupplyEdo / MDLP / Dashboard / Pricelist
			{ method: "GET", url: "/api/supply/procurement/forecast" },
			{ method: "GET", url: "/api/supply/purchase-orders" },
			{ method: "GET", url: "/api/supply/suppliers" },
			{ method: "GET", url: "/api/supply/sku-mappings" },
			{ method: "GET", url: "/api/mdlp/status" },
			{ method: "POST", url: "/api/mdlp/scan", payload: {} },
			{ method: "POST", url: "/api/mdlp/batch-disposal", payload: {} },
			{ method: "GET", url: "/api/mdlp/items" },
			{ method: "GET", url: "/api/dashboard" },
			{ method: "GET", url: "/api/pricelist" },
			{ method: "GET", url: "/api/pricing/catalog" },
			{ method: "GET", url: "/api/pricelist/categories" },
			{ method: "POST", url: "/api/pricelist", payload: {} },
			{ method: "GET", url: "/api/pricelist/export" },
			// Schedule / DayConfirmations / Waitlist / Tasks
			{ method: "POST", url: "/api/schedule/leases/acquire", payload: {} },
			{ method: "GET", url: "/api/schedule/clipboard-items" },
			{ method: "POST", url: "/api/schedule/clipboard-items", payload: {} },
			{ method: "GET", url: "/api/schedule/urgent-schedule-requests" },
			{ method: "GET", url: "/api/schedule/shifts" },
			{ method: "POST", url: "/api/schedule/shifts", payload: { shifts: [] } },
			{ method: "GET", url: "/api/schedule/time-reservations" },
			{ method: "POST", url: "/api/schedule/time-reservations", payload: {} },
			{ method: "GET", url: "/api/schedule/workplaces" },
			{ method: "GET", url: "/api/schedule/slots" },
			{ method: "GET", url: "/api/schedule/day-confirmations" },
			{ method: "POST", url: "/api/schedule/day-confirmations/dispatch", payload: {} },
			{ method: "GET", url: "/api/waitlist" },
			{ method: "POST", url: "/api/waitlist", payload: {} },
			{ method: "GET", url: "/api/schedule/freed-slots" },
			{ method: "GET", url: `/api/appointments/${FAKE_ENTITY_ID}/waitlist-matches` },
			{ method: "GET", url: "/api/tasks/presets" },
			{ method: "GET", url: "/api/tasks" },
			{ method: "POST", url: "/api/tasks", payload: {} },
			// StaffChat / Leads
			{ method: "GET", url: "/api/staff-chat/channels" },
			{ method: "POST", url: "/api/staff-chat/channels/direct", payload: {} },
			{ method: "GET", url: "/api/staff-chat/locations" },
			{ method: "GET", url: "/api/staff-chat/members" },
			{ method: "POST", url: "/api/staff-chat/intercom-ping", payload: {} },
			{ method: "GET", url: `/api/staff-chat/messages?channelId=${FAKE_ENTITY_ID}` },
			{ method: "POST", url: "/api/staff-chat/messages", payload: {} },
			{ method: "GET", url: "/api/leads" },
			{ method: "GET", url: `/api/leads/${FAKE_ENTITY_ID}/stage-history` },
			{ method: "GET", url: "/api/leads/pipeline-metrics" },
			// Migration
			{ method: "GET", url: "/api/migration/bundles" },
			{ method: "GET", url: `/api/migration/bundles/${FAKE_ENTITY_ID}` },
			{ method: "GET", url: `/api/migration/bundles/${FAKE_ENTITY_ID}/quarantine` },
			{ method: "GET", url: "/api/migration/runs" },
			{ method: "GET", url: `/api/migration/runs/${FAKE_ENTITY_ID}/quarantine` },
			{ method: "GET", url: `/api/migration/runs/${FAKE_ENTITY_ID}/reconciliation.csv` },
			{ method: "GET", url: `/api/migration/${FAKE_ENTITY_ID}` },
			{ method: "GET", url: "/api/migration/worker/status" },
			// EGISZ
			{ method: "GET", url: "/api/egisz/n3health/status" },
			{ method: "POST", url: "/api/egisz/n3health/config", payload: {} },
			{ method: "GET", url: "/api/egisz/outbox" },
			{ method: "POST", url: "/api/egisz/outbox/dispatch", payload: {} },
			{ method: "GET", url: `/api/egisz/visits/${FAKE_ENTITY_ID}/cda` },
			{ method: "GET", url: "/api/clinical/egisz/integration-status" },
			{ method: "GET", url: `/api/egisz/logs/${PATIENT_ID}` },
			{ method: "POST", url: "/api/egisz/send", payload: {} },
			// Hybrid mutations hardened
			// Hardware LAN discovery, TCP probe & sensor status now require staffToken (Audit42-RO ROT-AUDIT42-13)
			{ method: "GET", url: "/api/hardware/devices?scope=configured" },
			{ method: "GET", url: "/api/hardware/devices/probe-tcp?ip=192.168.1.10&port=9100" },
			{ method: "GET", url: "/api/hardware/sensor-status" },
			{ method: "POST", url: "/api/hardware/test-print", payload: {} },
			{ method: "POST", url: "/api/hardware/devices", payload: {} },
			{ method: "PUT", url: `/api/hardware/devices/${FAKE_ENTITY_ID}`, payload: {} },
			{ method: "DELETE", url: `/api/hardware/devices/${FAKE_ENTITY_ID}` },
			{ method: "POST", url: "/api/hardware/devices/sync", payload: { devices: [] } },
			{ method: "POST", url: "/api/hardware/self-heal", payload: {} },
			{ method: "POST", url: "/api/photo-bridge/session", payload: { patientId: PATIENT_ID } },
			{ method: "POST", url: "/api/licensing/offline-certificate", payload: {} },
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

		// Second bare clinic_token variant: Authorization: Bearer <clinicToken> (incl. forged role claim) must also fail with 401 StaffAuthRequired
		const forgedClinicToken = signToken(
			{ organizationId: ORG_ID, role: "owner", scope: "clinic" },
			authTokenSecret(),
			3600,
		);
		for (const headers of [
			{ authorization: `Bearer ${clinicToken}`, "idempotency-key": generateUuidV7() },
			{ [CLINIC_TOKEN_HEADER]: forgedClinicToken, "idempotency-key": generateUuidV7() },
			{ authorization: `Bearer ${forgedClinicToken}`, "idempotency-key": generateUuidV7() },
		]) {
			for (const req of [
				{ method: "GET" as const, url: "/api/dashboard" },
				{ method: "GET" as const, url: "/api/insurance/dms-registries" },
				{ method: "GET" as const, url: "/api/supply/suppliers" },
				{ method: "GET" as const, url: "/api/pricelist" },
				{ method: "GET" as const, url: "/api/egisz/n3health/status" },
				{ method: "POST" as const, url: "/api/hardware/devices", payload: {} },
				{ method: "POST" as const, url: "/api/photo-bridge/session", payload: { patientId: PATIENT_ID } },
			]) {
				const res = await app.inject({
					method: req.method,
					url: req.url,
					headers,
					...(req.payload !== undefined ? { payload: req.payload } : {}),
				});
				assert.equal(
					res.statusCode,
					401,
					`Expected 401 on bearer/forged clinic_token for ${req.method} ${req.url}, got ${res.statusCode}: ${res.body.slice(0, 200)}`,
				);
				assert.equal(
					readErrorCode(res.body),
					"StaffAuthRequired",
					`Expected StaffAuthRequired on bearer/forged clinic_token for ${req.method} ${req.url}, got ${res.body.slice(0, 200)}`,
				);
			}
		}
	});

	test("2. Legitimate device/kiosk/lounge-TV endpoints stay accessible on bare clinic_token", async () => {
		const bareHeaders = { [CLINIC_TOKEN_HEADER]: clinicToken };

		const loungeRes = await app.inject({
			method: "GET",
			url: "/api/dashboard/lounge-queue",
			headers: bareHeaders,
		});
		assert.equal(loungeRes.statusCode, 200, loungeRes.body);
		assert.equal(loungeRes.body.includes("Тестовый Пациент Волны Три"), false);

		const licenseStatusRes = await app.inject({
			method: "GET",
			url: "/api/licensing/status",
			headers: bareHeaders,
		});
		assert.equal(licenseStatusRes.statusCode, 200, licenseStatusRes.body);

		const pollRes = await app.inject({
			method: "GET",
			url: `/api/photo-bridge/poll/${FAKE_PHOTO_TOKEN}`,
			headers: bareHeaders,
		});
		assert.equal(pollRes.statusCode, 410, pollRes.body);
	});

	test("3. Real active staff_token enforces RBAC (owner 200/201, unauthorized doctor/registrar 403, revoked session 401)", async () => {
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
		const marketerHeaders = {
			[CLINIC_TOKEN_HEADER]: clinicToken,
			[STAFF_TOKEN_HEADER]: marketerToken,
		};

		// Owner allowed across P0/P1 routes
		for (const url of [
			"/api/insurance/dms-registries",
			"/api/insurance/registry",
			"/api/insurance/contracts",
			"/api/corporate-contracts",
			"/api/settings/clinic/currency",
			"/api/supply/suppliers",
			"/api/dashboard",
			"/api/pricelist",
			"/api/schedule/workplaces",
			"/api/waitlist",
			"/api/tasks",
			"/api/staff-chat/locations",
			"/api/leads",
			"/api/migration/bundles",
			"/api/egisz/n3health/status",
		]) {
			const res = await app.inject({ method: "GET", url, headers: ownerHeaders });
			assert.equal(res.statusCode, 200, `Owner GET ${url} failed: ${res.statusCode} ${res.body.slice(0, 200)}`);
		}

		// Owner can create QR photo-bridge session (201)
		const qrRes = await app.inject({
			method: "POST",
			url: "/api/photo-bridge/session",
			headers: { ...ownerHeaders, "idempotency-key": generateUuidV7() },
			payload: { patientId: PATIENT_ID },
		});
		assert.equal(qrRes.statusCode, 201, qrRes.body);
		const qrParsed: unknown = JSON.parse(qrRes.body);
		if (qrParsed && typeof qrParsed === "object" && !Array.isArray(qrParsed)) {
			const tok: unknown = Reflect.get(qrParsed, "token");
			if (typeof tok === "string") createdPhotoToken = tok;
		}

		// Doctor allowed on clinical/schedule/pricelist/dashboard/mdlp, forbidden on settings/migration/medlegal outbox
		// (Note: permissionMatrix.ts intentionally grants doctor finance.read/write for solo chairside parity.)
		for (const url of [
			"/api/schedule/workplaces",
			"/api/tasks",
			"/api/pricelist",
			"/api/dashboard",
			"/api/mdlp/items",
		]) {
			const res = await app.inject({ method: "GET", url, headers: doctorHeaders });
			assert.equal(res.statusCode, 200, `Doctor GET ${url} failed: ${res.statusCode} ${res.body.slice(0, 200)}`);
		}
		for (const req of [
			{ method: "GET" as const, url: "/api/migration/bundles" },
			{ method: "GET" as const, url: "/api/egisz/outbox" },
			{ method: "POST" as const, url: "/api/egisz/n3health/config", payload: {} },
			{ method: "POST" as const, url: "/api/hardware/devices", payload: {} },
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
			assert.equal(res.statusCode, 403, `Doctor ${req.method} ${req.url} must return 403, got ${res.statusCode}: ${res.body.slice(0, 200)}`);
		}

		// Marketer allowed on pipeline-metrics (analytics.read), forbidden on finance/inventory/schedule/egisz
		const metricsRes = await app.inject({ method: "GET", url: "/api/leads/pipeline-metrics", headers: marketerHeaders });
		assert.equal(metricsRes.statusCode, 200, metricsRes.body);
		for (const url of [
			"/api/insurance/dms-registries",
			"/api/insurance/registry",
			"/api/supply/suppliers",
			"/api/mdlp/items",
			"/api/schedule/workplaces",
			`/api/egisz/visits/${FAKE_ENTITY_ID}/cda`,
		]) {
			const res = await app.inject({ method: "GET", url, headers: marketerHeaders });
			assert.equal(res.statusCode, 403, `Marketer GET ${url} must return 403, got ${res.statusCode}: ${res.body.slice(0, 200)}`);
		}

		// Registrar allowed on leads, forbidden on EGISZ CDA export and hardware settings write
		const leadsRes = await app.inject({ method: "GET", url: "/api/leads", headers: registrarHeaders });
		assert.equal(leadsRes.statusCode, 200, leadsRes.body);

		const regCdaRes = await app.inject({
			method: "GET",
			url: `/api/egisz/visits/${FAKE_ENTITY_ID}/cda`,
			headers: registrarHeaders,
		});
		assert.equal(regCdaRes.statusCode, 403, regCdaRes.body);

		const regHwRes = await app.inject({
			method: "POST",
			url: "/api/hardware/devices",
			headers: { ...registrarHeaders, "idempotency-key": generateUuidV7() },
			payload: {},
		});
		assert.equal(regHwRes.statusCode, 403, regHwRes.body);

		// Revoked session is immediately rejected with 401
		await withFixtureTenant(ORG_ID, async (tx) => {
			await tx
				.update(users)
				.set({ currentSessionId: crypto.randomUUID() })
				.where(eq(users.id, OWNER_ID));
		});
		invalidateStaffSessionCache(OWNER_ID, ORG_ID);

		const revokedRes = await app.inject({
			method: "GET",
			url: "/api/dashboard",
			headers: ownerHeaders,
		});
		assert.equal(revokedRes.statusCode, 401, revokedRes.body);
	});
});
