import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, describe, test } from "node:test";
import Fastify, { type FastifyInstance } from "fastify";
import { generateUuidV7 } from "@dental/shared";
import { eq } from "drizzle-orm";
import { clinics, labOrders, organizations, patients, users } from "../db/schema.js";
import { registerOrderItemsRoutes } from "../routes/lab/orderItemsRoutes.js";
import { registerOrderStatusPatchRoutes } from "../routes/lab/orderStatusPatchRoutes.js";
import { createLabOrderHandler } from "../routes/lab/ordersCrudModules/labOrderCreateHandler.js";
import { deleteLabOrderHandler } from "../routes/lab/ordersCrudModules/labOrderDeleteHandler.js";
import { getLabOrdersHandler } from "../routes/lab/ordersCrudModules/labOrderGetHandler.js";
import { putLabOrderHandler } from "../routes/lab/ordersCrudModules/labOrderPutHandler.js";
import {
	handleCheckPlanContinuity,
	handleGetExpressPresets,
} from "../routes/lab/ordersCrudModules/labPresetsHandlers.js";
import {
	labClinicalPermission,
	registerOrdersCrudRoutes,
} from "../routes/lab/ordersCrudRoutes.js";
import { batchPatchLabOrdersHandler } from "../routes/lab/patchModules/labOrderBatchPatchHandler.js";
import { patchLabOrderHandler } from "../routes/lab/patchModules/labOrderPatchHandler.js";
import {
	handleCreateLabOrderEvent,
	handleGetLabOrderEvents,
} from "../routes/lab/pipelineModules/labOrderEventsHandlers.js";
import { registerLabPipelineRoutes } from "../routes/lab/pipelineRoutes.js";
import { handleLabScanDownloadUrl } from "../routes/lab/scansDownloadHandler.js";
import { handleLabScanUploadUrl } from "../routes/lab/scansUploadHandlers.js";
import { registerLabScansUploadRoutes } from "../routes/lab/scansUploadRoutes.js";
import { registerTelegramAccountQrRoutes } from "../routes/telegram/telegramAccountQrRoutes.js";
import { registerTelegramAccountRequestCodeRoute } from "../routes/telegram/telegramAccountRequestCodeRoute.js";
import { registerTelegramAccountVerify2faRoute } from "../routes/telegram/telegramAccountVerify2faRoute.js";
import { registerTelegramBotConnectionRoutes } from "../routes/telegram/telegramBotConnectionRoutes.js";
import { registerTelegramBotTokenRoutes } from "../routes/telegram/telegramBotTokenRoutes.js";
import { authTokenSecret, resetAuthSecretCacheForTests } from "../security/authSecret.js";
import {
	CLINIC_TOKEN_HEADER,
	getRequestIdentity,
	invalidateStaffSessionCache,
	STAFF_TOKEN_HEADER,
} from "../security/identity.js";
import { issueStaffSession, revokeAllStaffSessionsForUser } from "../security/staffSessionService.js";
import { signToken } from "../utils/cryptoHelper.js";
import {
	fixtureUuid,
	purgeFixtureOrganizations,
	withFixtureTenant,
} from "./support/fixtureOrganizations.js";

const FIXTURE_NS = "helium214BypassBatch6";
const ORG_ID = fixtureUuid(FIXTURE_NS, 1);
const FOREIGN_ORG_ID = fixtureUuid(FIXTURE_NS, 2);
const OWNER_USER_ID = fixtureUuid(FIXTURE_NS, 3);
const FOREIGN_OWNER_ID = fixtureUuid(FIXTURE_NS, 4);
const REVOKED_USER_ID = fixtureUuid(FIXTURE_NS, 5);
const FOREIGN_PATIENT_ID = fixtureUuid(FIXTURE_NS, 6);
const FOREIGN_LAB_ORDER_ID = fixtureUuid(FIXTURE_NS, 7);
const FOREIGN_CLINIC_ID = fixtureUuid(FIXTURE_NS, 8);
const DUMMY_UUID = "00000000-0000-4000-8000-000000000214";
const ADMIN_SECRET = "h214-production-admin-secret-regression-0123456789";
const TEST_AUTH_TOKEN_SECRET = "h214-prod-auth-token-secret-synthetic-fixture-0123456789";
const TEST_CLINIC_ENCRYPTION_KEY = "h214-prod-encryption-key-synthetic-fixture-0123456789";

interface RouteProbe {
	readonly label: string;
	readonly method: "GET" | "POST" | "PUT" | "PATCH" | "DELETE";
	readonly url: string;
	readonly payload?: Record<string, unknown>;
}

const HARDENED_PROBES: readonly RouteProbe[] = [
	// lab/ordersCrudRoutes.ts
	{ label: "lab orders list", method: "GET", url: "/api/lab/orders" },
	{ label: "lab orders create", method: "POST", url: "/api/lab/orders", payload: {} },
	{ label: "lab presets", method: "GET", url: "/api/clinical/dental-lab/presets" },
	{ label: "lab orders put", method: "PUT", url: `/api/lab/orders/${DUMMY_UUID}`, payload: {} },
	{ label: "lab orders delete", method: "DELETE", url: `/api/lab/orders/${DUMMY_UUID}` },
	// lab/orderItemsRoutes.ts (inherits LAB_READ_AUTH / LAB_WRITE_AUTH)
	{ label: "lab order items get", method: "GET", url: `/api/lab/orders/${DUMMY_UUID}/items` },
	{ label: "lab order items post", method: "POST", url: `/api/lab/orders/${DUMMY_UUID}/items`, payload: {} },
	{ label: "lab order items put", method: "PUT", url: `/api/lab/orders/${DUMMY_UUID}/items/${DUMMY_UUID}`, payload: {} },
	{ label: "lab order items delete", method: "DELETE", url: `/api/lab/orders/${DUMMY_UUID}/items/${DUMMY_UUID}` },
	// lab/orderStatusPatchRoutes.ts (inherits LAB_WRITE_AUTH)
	{ label: "lab orders batch-status", method: "PATCH", url: "/api/lab/orders/batch-status", payload: {} },
	{ label: "lab orders patch", method: "PATCH", url: `/api/lab/orders/${DUMMY_UUID}`, payload: {} },
	{ label: "lab orders patch status", method: "PATCH", url: `/api/lab/orders/${DUMMY_UUID}/status`, payload: {} },
	// lab/pipelineRoutes.ts
	{ label: "lab order events get", method: "GET", url: `/api/lab/orders/${DUMMY_UUID}/events` },
	{ label: "lab order events post", method: "POST", url: `/api/lab/orders/${DUMMY_UUID}/events`, payload: {} },
	{ label: "lab warranty passport get", method: "GET", url: `/api/lab/orders/${DUMMY_UUID}/warranty-passport` },
	{ label: "lab warranty passport post", method: "POST", url: `/api/lab/orders/${DUMMY_UUID}/warranty-passport`, payload: {} },
	{ label: "lab pipeline-stage post", method: "POST", url: `/api/lab/orders/${DUMMY_UUID}/pipeline-stage`, payload: {} },
	// lab/scansUploadRoutes.ts (inherits LAB_READ_AUTH / LAB_WRITE_AUTH)
	{ label: "lab scan upload-url", method: "POST", url: `/api/lab/orders/${DUMMY_UUID}/scans/upload-url`, payload: {} },
	{ label: "lab scan download-url", method: "GET", url: `/api/lab/orders/${DUMMY_UUID}/scans/download-url?storageKey=missing` },
	// Direct handler fallback probes (without ctx.organizationId)
	{ label: "direct labOrdersGet", method: "GET", url: "/__test/lab/orders" },
	{ label: "direct labOrdersCreate", method: "POST", url: "/__test/lab/orders", payload: {} },
	{ label: "direct labOrdersPut", method: "PUT", url: `/__test/lab/orders/${DUMMY_UUID}`, payload: {} },
	{ label: "direct labOrdersDelete", method: "DELETE", url: `/__test/lab/orders/${DUMMY_UUID}` },
	{ label: "direct labPresets", method: "GET", url: "/__test/lab/presets" },
	{ label: "direct labPlanContinuity", method: "POST", url: "/__test/lab/plan-continuity", payload: {} },
	{ label: "direct labBatchPatch", method: "PATCH", url: "/__test/lab/batch-status", payload: {} },
	{ label: "direct labPatch", method: "PATCH", url: `/__test/lab/orders/${DUMMY_UUID}`, payload: {} },
	{ label: "direct labEventsGet", method: "GET", url: `/__test/lab/orders/${DUMMY_UUID}/events` },
	{ label: "direct labEventsPost", method: "POST", url: `/__test/lab/orders/${DUMMY_UUID}/events`, payload: {} },
	{ label: "direct labScanDownload", method: "GET", url: `/__test/lab/orders/${DUMMY_UUID}/scans/download-url?storageKey=missing` },
	{ label: "direct labScanUpload", method: "POST", url: `/__test/lab/orders/${DUMMY_UUID}/scans/upload-url`, payload: {} },
	// telegram clean files (5)
	{ label: "telegram account request-qr", method: "POST", url: "/api/telegram/account/request-qr", payload: { clinicId: "not-a-uuid" } },
	{ label: "telegram account confirm-qr", method: "POST", url: "/api/telegram/account/confirm-qr", payload: {} },
	{ label: "telegram account request-code", method: "POST", url: "/api/telegram/account/request-code", payload: {} },
	{ label: "telegram account verify-2fa", method: "POST", url: "/api/telegram/account/verify-2fa", payload: {} },
	{ label: "telegram bot connect", method: "POST", url: "/api/telegram/bot/connect", payload: {} },
	{ label: "telegram bot disconnect", method: "POST", url: "/api/telegram/bot/disconnect", payload: {} },
	{ label: "telegram bot status", method: "GET", url: "/api/telegram/bot/status" },
];

const STAFF_REQUIRED_WRITE_PROBES: readonly RouteProbe[] = [
	{ label: "telegram account verify-2fa", method: "POST", url: "/api/telegram/account/verify-2fa", payload: {} },
	{ label: "lab orders create", method: "POST", url: "/api/lab/orders", payload: {} },
	{ label: "lab orders put", method: "PUT", url: `/api/lab/orders/${DUMMY_UUID}`, payload: {} },
	{ label: "lab orders delete", method: "DELETE", url: `/api/lab/orders/${DUMMY_UUID}` },
	{ label: "lab order items post", method: "POST", url: `/api/lab/orders/${DUMMY_UUID}/items`, payload: {} },
	{ label: "lab order items put", method: "PUT", url: `/api/lab/orders/${DUMMY_UUID}/items/${DUMMY_UUID}`, payload: {} },
	{ label: "lab order items delete", method: "DELETE", url: `/api/lab/orders/${DUMMY_UUID}/items/${DUMMY_UUID}` },
	{ label: "lab orders batch-status", method: "PATCH", url: "/api/lab/orders/batch-status", payload: {} },
	{ label: "lab orders patch", method: "PATCH", url: `/api/lab/orders/${DUMMY_UUID}`, payload: {} },
	{ label: "lab orders patch status", method: "PATCH", url: `/api/lab/orders/${DUMMY_UUID}/status`, payload: {} },
	{ label: "lab order events post", method: "POST", url: `/api/lab/orders/${DUMMY_UUID}/events`, payload: {} },
	{ label: "lab warranty passport post", method: "POST", url: `/api/lab/orders/${DUMMY_UUID}/warranty-passport`, payload: {} },
	{ label: "lab pipeline-stage post", method: "POST", url: `/api/lab/orders/${DUMMY_UUID}/pipeline-stage`, payload: {} },
	{ label: "lab scan upload-url", method: "POST", url: `/api/lab/orders/${DUMMY_UUID}/scans/upload-url`, payload: {} },
	{ label: "direct labOrdersCreate", method: "POST", url: "/__test/lab/orders", payload: {} },
	{ label: "direct labOrdersPut", method: "PUT", url: `/__test/lab/orders/${DUMMY_UUID}`, payload: {} },
	{ label: "direct labOrdersDelete", method: "DELETE", url: `/__test/lab/orders/${DUMMY_UUID}` },
	{ label: "direct labBatchPatch", method: "PATCH", url: "/__test/lab/batch-status", payload: {} },
	{ label: "direct labPatch", method: "PATCH", url: `/__test/lab/orders/${DUMMY_UUID}`, payload: {} },
	{ label: "direct labScanUpload", method: "POST", url: `/__test/lab/orders/${DUMMY_UUID}/scans/upload-url`, payload: {} },
];

const FOREIGN_TENANT_RESOURCE_PROBES: readonly RouteProbe[] = [
	{ label: "foreign lab order put", method: "PUT", url: `/api/lab/orders/${FOREIGN_LAB_ORDER_ID}`, payload: { material: "Zirconia" } },
	{ label: "foreign lab order delete", method: "DELETE", url: `/api/lab/orders/${FOREIGN_LAB_ORDER_ID}` },
	{ label: "foreign lab order patch", method: "PATCH", url: `/api/lab/orders/${FOREIGN_LAB_ORDER_ID}`, payload: { notes: "probe" } },
	{ label: "foreign lab order items post", method: "POST", url: `/api/lab/orders/${FOREIGN_LAB_ORDER_ID}/items`, payload: { toothFdi: 11, restorationType: "crown_monolithic", material: "zirconia_multilayer_gradient", shadeSystem: "VITA_CLASSICAL" } },
	{ label: "foreign lab order events post", method: "POST", url: `/api/lab/orders/${FOREIGN_LAB_ORDER_ID}/events`, payload: { milestone: "sent_to_lab", actorType: "clinic_doctor", actorName: "Тест" } },
	{ label: "foreign lab scan upload-url", method: "POST", url: `/api/lab/orders/${FOREIGN_LAB_ORDER_ID}/scans/upload-url`, payload: { fileName: "upper.stl" } },
	{ label: "foreign lab scan download-url", method: "GET", url: `/api/lab/orders/${FOREIGN_LAB_ORDER_ID}/scans/download-url?storageKey=org_${FOREIGN_ORG_ID}/lab_orders/${FOREIGN_LAB_ORDER_ID}/upper.stl` },
	{ label: "foreign clinic telegram request-qr", method: "POST", url: "/api/telegram/account/request-qr", payload: { clinicId: FOREIGN_CLINIC_ID } },
	{ label: "foreign clinic telegram confirm-qr", method: "POST", url: "/api/telegram/account/confirm-qr", payload: { token: "synthetic-qr", clinicId: FOREIGN_CLINIC_ID } },
];

describe("Helium-214 allowAdminSecretBypass Batch 6 regression (PG18)", () => {
	let app: FastifyInstance;
	let clinicToken = "";
	let staffToken = "";
	let ownerSessionId = "";
	let revokedStaffToken = "";
	const prevNodeEnv = process.env.NODE_ENV;
	const prevAuthSecret = process.env.AUTH_TOKEN_SECRET;
	const prevClinicEncKey = process.env.CLINIC_ENCRYPTION_KEY;
	const prevClinicEncKeys = process.env.CLINIC_ENCRYPTION_KEYS;
	const prevEncKeysJson = process.env.DENTE_ENCRYPTION_KEYS_JSON;
	const prevSecret = process.env.DENTE_CLINICAL_ADMIN_SECRET;
	const prevSettingsSecret = process.env.DENTE_SETTINGS_ADMIN_SECRET;

	before(async () => {
		process.env.NODE_ENV = "production";
		process.env.AUTH_TOKEN_SECRET = TEST_AUTH_TOKEN_SECRET;
		process.env.CLINIC_ENCRYPTION_KEY = TEST_CLINIC_ENCRYPTION_KEY;
		delete process.env.CLINIC_ENCRYPTION_KEYS;
		delete process.env.DENTE_ENCRYPTION_KEYS_JSON;
		process.env.DENTE_CLINICAL_ADMIN_SECRET = ADMIN_SECRET;
		process.env.DENTE_SETTINGS_ADMIN_SECRET = ADMIN_SECRET;
		resetAuthSecretCacheForTests();

		await purgeFixtureOrganizations([ORG_ID, FOREIGN_ORG_ID]);

		await withFixtureTenant(ORG_ID, async (tx) => {
			await tx
				.insert(organizations)
				.values({ id: ORG_ID, name: "Helium-214 Batch 6 Clinic", inn: "7700000214", clinicMode: "small_clinic" })
				.onConflictDoNothing();
			await tx
				.insert(users)
				.values([
					{
						id: OWNER_USER_ID,
						organizationId: ORG_ID,
						fullName: "Владелец Тестовый Б6",
						role: "owner",
						isMedicalWorker: true,
						canSignMedicalRecords: true,
						isActive: true,
					},
					{
						id: REVOKED_USER_ID,
						organizationId: ORG_ID,
						fullName: "Отозванная Сессия Б6",
						role: "owner",
						isMedicalWorker: true,
						canSignMedicalRecords: true,
						isActive: true,
					},
				])
				.onConflictDoNothing();
			await tx
				.update(users)
				.set({ isActive: true, isMedicalWorker: true, canSignMedicalRecords: true })
				.where(eq(users.id, OWNER_USER_ID));
		});

		await withFixtureTenant(FOREIGN_ORG_ID, async (tx) => {
			await tx
				.insert(organizations)
				.values({ id: FOREIGN_ORG_ID, name: "Helium-214 Foreign Clinic", inn: "7700000215", clinicMode: "small_clinic" })
				.onConflictDoNothing();
			await tx
				.insert(users)
				.values({
					id: FOREIGN_OWNER_ID,
					organizationId: FOREIGN_ORG_ID,
					fullName: "Чужой Владелец Б6",
					role: "owner",
					isMedicalWorker: true,
					canSignMedicalRecords: true,
					isActive: true,
				})
				.onConflictDoNothing();
			await tx
				.insert(clinics)
				.values({
					id: FOREIGN_CLINIC_ID,
					organizationId: FOREIGN_ORG_ID,
					name: "Чужой филиал Б6",
				})
				.onConflictDoNothing();
			await tx
				.insert(patients)
				.values({
					id: FOREIGN_PATIENT_ID,
					organizationId: FOREIGN_ORG_ID,
					fullName: "Чужой Пациент Б6",
					status: "active",
				})
				.onConflictDoNothing();
			await tx
				.insert(labOrders)
				.values({
					id: FOREIGN_LAB_ORDER_ID,
					organizationId: FOREIGN_ORG_ID,
					patientId: FOREIGN_PATIENT_ID,
					doctorId: FOREIGN_OWNER_ID,
					secureToken: `h214-foreign-lab-${randomUUID()}`,
					status: "draft",
				})
				.onConflictDoNothing();
		});

		const ownerIssued = await issueStaffSession({
			organizationId: ORG_ID,
			user: {
				id: OWNER_USER_ID,
				fullName: "Владелец Тестовый Б6",
				role: "owner",
				isMedicalWorker: true,
				canSignMedicalRecords: true,
			},
		});
		staffToken = ownerIssued.staffToken;
		ownerSessionId = ownerIssued.sessionId;

		const revokedIssued = await issueStaffSession({
			organizationId: ORG_ID,
			user: {
				id: REVOKED_USER_ID,
				fullName: "Отозванная Сессия Б6",
				role: "owner",
				isMedicalWorker: true,
				canSignMedicalRecords: true,
			},
		});
		revokedStaffToken = revokedIssued.staffToken;
		await revokeAllStaffSessionsForUser({
			organizationId: ORG_ID,
			userId: REVOKED_USER_ID,
			reason: "h214_regression_revoked_probe",
		});

		clinicToken = signToken({ organizationId: ORG_ID }, authTokenSecret());

		app = Fastify({ logger: false });
		app.addHook("onRequest", async (request) => {
			getRequestIdentity(request);
		});
		await registerOrdersCrudRoutes(app);
		await registerOrderItemsRoutes(app);
		await registerOrderStatusPatchRoutes(app);
		await registerLabPipelineRoutes(app);
		await registerLabScansUploadRoutes(app);
		registerTelegramAccountQrRoutes(app);
		registerTelegramAccountRequestCodeRoute(app);
		registerTelegramAccountVerify2faRoute(app);
		registerTelegramBotConnectionRoutes(app);
		registerTelegramBotTokenRoutes(app);

		// Direct probes verifying fallback requireVerifiedPrincipal paths when ctx.organizationId is omitted
		app.get("/__test/lab/orders", async (request, reply) => getLabOrdersHandler(request, reply));
		app.post("/__test/lab/orders", async (request, reply) => createLabOrderHandler(request, reply));
		app.put("/__test/lab/orders/:id", async (request, reply) => putLabOrderHandler(request, reply));
		app.delete("/__test/lab/orders/:id", async (request, reply) => deleteLabOrderHandler(request, reply));
		app.get("/__test/lab/presets", async (request, reply) => handleGetExpressPresets(request, reply));
		app.post("/__test/lab/plan-continuity", async (request, reply) => handleCheckPlanContinuity(request, reply));
		app.patch("/__test/lab/batch-status", async (request, reply) => batchPatchLabOrdersHandler(request, reply));
		app.patch("/__test/lab/orders/:id", async (request, reply) => patchLabOrderHandler(request, reply));
		app.get("/__test/lab/orders/:id/events", async (request, reply) => handleGetLabOrderEvents(request, reply));
		app.post("/__test/lab/orders/:id/events", async (request, reply) => handleCreateLabOrderEvent(request, reply));
		app.get("/__test/lab/orders/:id/scans/download-url", async (request, reply) => handleLabScanDownloadUrl(request, reply));
		app.post("/__test/lab/orders/:id/scans/upload-url", async (request, reply) => handleLabScanUploadUrl(request, reply));
		app.get("/__test/lab/custom-check-admin-secret", async (request, reply) => {
			const perm = labClinicalPermission("clinical.lab_order.write");
			const allowed = await perm.customCheck(
				{
					organizationId: ORG_ID,
					userId: null,
					role: "registrar",
					clinicalRole: null,
					canSignMedicalRecords: false,
					isMedicalWorker: false,
					fullName: null,
					sessionId: null,
					authMode: "admin_secret",
				},
				request,
				reply,
			);
			if (!reply.sent) {
				return reply.code(allowed ? 200 : 403).send({ allowed });
			}
			return reply;
		});

		await app.ready();
	});

	after(async () => {
		await app?.close();
		invalidateStaffSessionCache(OWNER_USER_ID, ORG_ID);
		invalidateStaffSessionCache(FOREIGN_OWNER_ID, FOREIGN_ORG_ID);
		invalidateStaffSessionCache(REVOKED_USER_ID, ORG_ID);
		await purgeFixtureOrganizations([ORG_ID, FOREIGN_ORG_ID]);
		if (prevNodeEnv === undefined) delete process.env.NODE_ENV;
		else process.env.NODE_ENV = prevNodeEnv;
		if (prevAuthSecret === undefined) delete process.env.AUTH_TOKEN_SECRET;
		else process.env.AUTH_TOKEN_SECRET = prevAuthSecret;
		if (prevClinicEncKey === undefined) delete process.env.CLINIC_ENCRYPTION_KEY;
		else process.env.CLINIC_ENCRYPTION_KEY = prevClinicEncKey;
		if (prevClinicEncKeys === undefined) delete process.env.CLINIC_ENCRYPTION_KEYS;
		else process.env.CLINIC_ENCRYPTION_KEYS = prevClinicEncKeys;
		if (prevEncKeysJson === undefined) delete process.env.DENTE_ENCRYPTION_KEYS_JSON;
		else process.env.DENTE_ENCRYPTION_KEYS_JSON = prevEncKeysJson;
		if (prevSecret === undefined) delete process.env.DENTE_CLINICAL_ADMIN_SECRET;
		else process.env.DENTE_CLINICAL_ADMIN_SECRET = prevSecret;
		if (prevSettingsSecret === undefined) delete process.env.DENTE_SETTINGS_ADMIN_SECRET;
		else process.env.DENTE_SETTINGS_ADMIN_SECRET = prevSettingsSecret;
		resetAuthSecretCacheForTests();
	});

	test("NODE_ENV=production: missing staffToken with missing/forged/valid x-dente-admin-secret returns 401/403 on every route and handler", async () => {
		for (const probe of HARDENED_PROBES) {
			for (const secretHeader of ["", "forged-secret", ADMIN_SECRET]) {
				const res = await app.inject({
					method: probe.method,
					url: probe.url,
					headers: {
						...(probe.payload ? { "content-type": "application/json" } : {}),
						...(secretHeader ? { "x-dente-admin-secret": secretHeader } : {}),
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

	test("NODE_ENV=production: clinicToken + valid x-dente-admin-secret without staffToken returns 401 StaffAuthRequired on all lab write doors", async () => {
		for (const probe of STAFF_REQUIRED_WRITE_PROBES) {
			const res = await app.inject({
				method: probe.method,
				url: probe.url,
				headers: {
					...(probe.payload ? { "content-type": "application/json" } : {}),
					[CLINIC_TOKEN_HEADER]: clinicToken,
					"x-dente-admin-secret": ADMIN_SECRET,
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

	test("NODE_ENV=production: revoked staff session returns 401 across lab and telegram routes even with valid admin secret", async () => {
		const sampleProbes: readonly RouteProbe[] = [
			{ label: "lab orders list", method: "GET", url: "/api/lab/orders" },
			{ label: "lab orders create", method: "POST", url: "/api/lab/orders", payload: {} },
			{ label: "lab presets", method: "GET", url: "/api/clinical/dental-lab/presets" },
			{ label: "lab batch-status", method: "PATCH", url: "/api/lab/orders/batch-status", payload: {} },
			{ label: "lab order events", method: "GET", url: `/api/lab/orders/${DUMMY_UUID}/events` },
			{ label: "lab scan upload-url", method: "POST", url: `/api/lab/orders/${DUMMY_UUID}/scans/upload-url`, payload: {} },
			{ label: "lab scan download-url", method: "GET", url: `/api/lab/orders/${DUMMY_UUID}/scans/download-url?storageKey=missing` },
			{ label: "telegram request-qr", method: "POST", url: "/api/telegram/account/request-qr", payload: { clinicId: "not-a-uuid" } },
			{ label: "telegram request-code", method: "POST", url: "/api/telegram/account/request-code", payload: {} },
			{ label: "telegram verify-2fa", method: "POST", url: "/api/telegram/account/verify-2fa", payload: {} },
			{ label: "telegram bot connect", method: "POST", url: "/api/telegram/bot/connect", payload: {} },
			{ label: "telegram bot status", method: "GET", url: "/api/telegram/bot/status" },
		];
		for (const probe of sampleProbes) {
			const res = await app.inject({
				method: probe.method,
				url: probe.url,
				headers: {
					...(probe.payload ? { "content-type": "application/json" } : {}),
					[CLINIC_TOKEN_HEADER]: clinicToken,
					[STAFF_TOKEN_HEADER]: revokedStaffToken,
					"x-dente-admin-secret": ADMIN_SECRET,
				},
				...(probe.payload ? { payload: probe.payload } : {}),
			});
			assert.equal(
				res.statusCode,
				401,
				`${probe.label}: revoked session must return 401, got ${res.statusCode} (${res.body})`,
			);
		}
	});

	test("NODE_ENV=production: foreign organizationId and foreign lab/clinic resources are rejected (401/403/404)", async () => {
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
		const mismatchRes = await app.inject({
			method: "GET",
			url: "/api/lab/orders",
			headers: {
				[CLINIC_TOKEN_HEADER]: clinicToken,
				[STAFF_TOKEN_HEADER]: foreignOrgToken,
				"x-organization-id": FOREIGN_ORG_ID,
			},
		});
		assert.equal(
			mismatchRes.statusCode === 401 || mismatchRes.statusCode === 403,
			true,
			`expected 401/403 on mismatched org session, got ${mismatchRes.statusCode} (${mismatchRes.body})`,
		);

		const tgMismatchRes = await app.inject({
			method: "GET",
			url: "/api/telegram/bot/status",
			headers: {
				[STAFF_TOKEN_HEADER]: foreignOrgToken,
				"x-organization-id": FOREIGN_ORG_ID,
			},
		});
		assert.equal(
			tgMismatchRes.statusCode === 401 || tgMismatchRes.statusCode === 403,
			true,
			`expected 401/403 on mismatched telegram staff org session, got ${tgMismatchRes.statusCode} (${tgMismatchRes.body})`,
		);

		const mismatchLabWriteRes = await app.inject({
			method: "POST",
			url: "/api/lab/orders",
			headers: {
				"content-type": "application/json",
				[CLINIC_TOKEN_HEADER]: clinicToken,
				[STAFF_TOKEN_HEADER]: foreignOrgToken,
				"x-organization-id": FOREIGN_ORG_ID,
			},
			payload: {},
		});
		assert.equal(
			mismatchLabWriteRes.statusCode === 401 || mismatchLabWriteRes.statusCode === 403,
			true,
			`expected 401/403 on mismatched lab write org session, got ${mismatchLabWriteRes.statusCode} (${mismatchLabWriteRes.body})`,
		);

		for (const probe of FOREIGN_TENANT_RESOURCE_PROBES) {
			const res = await app.inject({
				method: probe.method,
				url: probe.url,
				headers: {
					...(probe.payload ? { "content-type": "application/json" } : {}),
					[CLINIC_TOKEN_HEADER]: clinicToken,
					[STAFF_TOKEN_HEADER]: staffToken,
					"idempotency-key": generateUuidV7(),
				},
				...(probe.payload ? { payload: probe.payload } : {}),
			});
			assert.equal(
				res.statusCode === 403 || res.statusCode === 404,
				true,
				`${probe.label}: expected 403/404 for foreign resource, got ${res.statusCode} (${res.body})`,
			);
		}
	});

	test("NODE_ENV=production: labClinicalPermission no longer bypasses RBAC on admin_secret authMode", async () => {
		const res = await app.inject({
			method: "GET",
			url: "/__test/lab/custom-check-admin-secret",
		});
		assert.equal(
			res.statusCode,
			403,
			`labClinicalPermission must reject non-clinical role even with authMode=admin_secret, got ${res.statusCode} (${res.body})`,
		);
	});

	test("NODE_ENV=production: active staffToken + clinicToken pass authentication on every hardened route and direct handler", async () => {
		for (const probe of HARDENED_PROBES) {
			const res = await app.inject({
				method: probe.method,
				url: probe.url,
				headers: {
					...(probe.payload ? { "content-type": "application/json" } : {}),
					[CLINIC_TOKEN_HEADER]: clinicToken,
					[STAFF_TOKEN_HEADER]: staffToken,
					"idempotency-key": generateUuidV7(),
				},
				...(probe.payload ? { payload: probe.payload } : {}),
			});
			assert.notEqual(
				res.statusCode,
				401,
				`${probe.label}: valid active staffToken returned 401 (${res.body})`,
			);
			assert.equal(
				res.body.includes("StaffAuthRequired"),
				false,
				`${probe.label}: valid active staffToken hit StaffAuthRequired`,
			);
			assert.equal(
				res.body.includes("AuthRequired"),
				false,
				`${probe.label}: valid active staffToken hit AuthRequired`,
			);
		}
	});
});
