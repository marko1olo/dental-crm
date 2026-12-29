import assert from "node:assert/strict";
import { after, before, describe, test } from "node:test";
import { generateUuidV7 } from "@dental/shared";
import Fastify, { type FastifyInstance } from "fastify";
import {
	organizations,
	patients,
	users,
	visits,
} from "../db/schema.js";
import { registerAccountingPeriodsRoutes } from "../routes/accountingPeriodsRoutes.js";
import { registerAcquiringRoutes } from "../routes/acquiring/acquiringRoutes.js";
import { registerCuratorRoutes } from "../routes/analytics/curatorRoutes.js";
import { registerDashboardRoutes as registerAnalyticsDashboardRoutes } from "../routes/analytics/dashboardRoutes.js";
import { registerDiagnocatAnalyticsRoutes } from "../routes/analytics/diagnocatRoutes.js";
import { registerRebookingRoutes } from "../routes/analytics/rebookingRoutes.js";
import { registerUtilizationRoutes } from "../routes/analytics/utilizationRoutes.js";
import { registerBootstrapRoutes } from "../routes/bootstrapRoutes.js";
import { registerChatRoutes } from "../routes/chat.js";
import { registerDashboardRoutes } from "../routes/dashboard.js";
import { registerDayConfirmationDispatchRoutes } from "../routes/dayConfirmations/dispatchHandler.js";
import { registerDayConfirmationQueryRoute } from "../routes/dayConfirmations/queryHandler.js";
import { registerDiaryCrudRoutes } from "../routes/diary/diaryCrudRoutes.js";
import { registerDiarySigningRoutes } from "../routes/diary/signingRoutes.js";
import { registerDicomwebRoutes } from "../routes/dicomweb/modules/dicomwebRegistration.js";
import { registerTemplateCrudRoutes } from "../routes/documentTemplatesModules/templateCrudRoutes.js";
import { authTokenSecret, resetAuthSecretCacheForTests } from "../security/authSecret.js";
import { resetKeyRingCacheForTests } from "../security/keyRing.js";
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

const FIXTURE_NS = "helium217BypassBatch8";
const ORG_ID = fixtureUuid(FIXTURE_NS, 1);
const FOREIGN_ORG_ID = fixtureUuid(FIXTURE_NS, 2);
const OWNER_USER_ID = fixtureUuid(FIXTURE_NS, 3);
const FOREIGN_OWNER_ID = fixtureUuid(FIXTURE_NS, 4);
const REVOKED_USER_ID = fixtureUuid(FIXTURE_NS, 5);
const FOREIGN_PATIENT_ID = fixtureUuid(FIXTURE_NS, 6);
const FOREIGN_VISIT_ID = fixtureUuid(FIXTURE_NS, 7);
const DUMMY_UUID = "00000000-0000-4000-8000-000000000217";
const ADMIN_SECRET = "h217-production-admin-secret-regression-0123456789";
const TEST_AUTH_TOKEN_SECRET = "h217-prod-auth-token-secret-synthetic-fixture-0123456789";
const TEST_ENCRYPTION_KEY = "h217-prod-encryption-key-synthetic-fixture-0123456789";

interface RouteProbe {
	readonly label: string;
	readonly method: "GET" | "POST" | "PUT" | "PATCH" | "DELETE";
	readonly url: string;
	readonly payload?: Record<string, unknown>;
}

const HARDENED_PROBES: readonly RouteProbe[] = [
	// accountingPeriodsRoutes (1)
	{ label: "accounting periods list", method: "GET", url: "/api/finance/accounting-periods" },
	{ label: "accounting periods close", method: "POST", url: "/api/finance/accounting-periods/close", payload: { periodMonth: "2026-01" } },
	{ label: "accounting periods reopen", method: "POST", url: "/api/finance/accounting-periods/reopen", payload: { periodMonth: "2026-01" } },
	// acquiringRoutes (1)
	{
		label: "acquiring create payment",
		method: "POST",
		url: "/api/acquiring/payments",
		payload: {
			provider: "yookassa",
			patientId: DUMMY_UUID,
			amountKopecks: 10000,
		},
	},
	{ label: "acquiring status", method: "GET", url: "/api/acquiring/payments/yookassa/h217-pay/status" },
	{
		label: "acquiring refund",
		method: "POST",
		url: "/api/acquiring/payments/yookassa/h217-pay/refund",
		payload: { refundKopecks: 10000, reason: "Тестовый возврат" },
	},
	{ label: "acquiring probe", method: "POST", url: "/api/acquiring/probe/yookassa", payload: {} },
	// analytics (5): curator, dashboard, diagnocat, rebooking, utilization
	{ label: "analytics curators", method: "GET", url: "/api/analytics/curators" },
	{
		label: "analytics curators stage",
		method: "PATCH",
		url: "/api/analytics/curators/stage",
		payload: { patientId: DUMMY_UUID, stage: "consultation" },
	},
	{ label: "analytics dashboard", method: "GET", url: "/api/analytics/dashboard?range=month" },
	{ label: "analytics ai-diagnostics", method: "GET", url: "/api/analytics/ai-diagnostics?range=month" },
	{ label: "analytics rebooking get", method: "GET", url: "/api/analytics/rebooking-conversion?range=month" },
	{
		label: "analytics rebooking post",
		method: "POST",
		url: "/api/analytics/rebooking-conversion",
		payload: { patientName: "Тест Б8", rebookedBy: "Врач", timeDeltaMinutes: 5 },
	},
	{ label: "analytics utilization", method: "GET", url: "/api/analytics/utilization?range=month" },
	// bootstrapRoutes (1)
	{ label: "bootstrap", method: "GET", url: "/api/bootstrap" },
	// chat (1)
	{ label: "chat quota", method: "GET", url: "/api/chat/quota" },
	{
		label: "chat sms send",
		method: "POST",
		url: "/api/chat/sms/send",
		payload: { patientId: DUMMY_UUID, message: "Напоминание о приёме" },
	},
	// dashboard (1)
	{ label: "dashboard", method: "GET", url: "/api/dashboard" },
	// dayConfirmations (2): dispatchHandler, queryHandler
	{ label: "day-confirmations get", method: "GET", url: "/api/schedule/day-confirmations?date=2026-12-23" },
	{
		label: "day-confirmations dispatch",
		method: "POST",
		url: "/api/schedule/day-confirmations/dispatch",
		payload: { date: "2026-12-23" },
	},
	{
		label: "tomorrow-reminders dispatch",
		method: "POST",
		url: "/api/schedule/tomorrow-reminders/dispatch",
		payload: { date: "2026-12-23" },
	},
	// diary (3): diaryCrudRoutes, diaryUpsertHandler, signingRoutes
	{ label: "diary visit get", method: "GET", url: `/api/diaries/visit/${DUMMY_UUID}` },
	{
		label: "diary upsert",
		method: "POST",
		url: "/api/diaries",
		payload: {
			visitId: DUMMY_UUID,
			patientId: DUMMY_UUID,
			anamnesis: "Жалобы отсутствуют",
			statusLocalis: "Физиологическая норма",
			diagnosisIcd10: "K02.1",
			diagnosisTooth: "16",
			treatmentDescription: "Осмотр",
			status: "draft",
		},
	},
	{ label: "diary lock", method: "POST", url: `/api/diaries/${DUMMY_UUID}/lock`, payload: {} },
	// dicomweb (2): dicomwebRegistration, stowRegistration
	{ label: "dicomweb qido studies", method: "GET", url: "/api/dicomweb/studies" },
	{ label: "dicomweb qido series", method: "GET", url: "/api/dicomweb/studies/1.2.3/series" },
	{ label: "dicomweb qido instances", method: "GET", url: "/api/dicomweb/studies/1.2.3/series/1.2.3.4/instances" },
	{ label: "dicomweb wado metadata", method: "GET", url: "/api/dicomweb/studies/1.2.3/series/1.2.3.4/metadata" },
	{ label: "dicomweb wado instance", method: "GET", url: "/api/dicomweb/studies/1.2.3/series/1.2.3.4/instances/1.2.3.4.5" },
	{ label: "dicomweb wado frames", method: "GET", url: "/api/dicomweb/studies/1.2.3/series/1.2.3.4/instances/1.2.3.4.5/frames/1" },
	{ label: "dicomweb stow root", method: "POST", url: "/api/dicomweb/studies", payload: {} },
	{ label: "dicomweb stow study", method: "POST", url: "/api/dicomweb/studies/1.2.3", payload: {} },
	// documentTemplatesModules/templateCrudRoutes (1 clean file)
	{ label: "document-templates variables", method: "GET", url: "/api/document-templates/variables" },
	{ label: "document-templates list", method: "GET", url: "/api/document-templates" },
	{ label: "document-templates by id", method: "GET", url: `/api/document-templates/${DUMMY_UUID}` },
];

const FOREIGN_TENANT_PROBES: readonly RouteProbe[] = [
	{
		label: "foreign curator stage",
		method: "PATCH",
		url: "/api/analytics/curators/stage",
		payload: { patientId: FOREIGN_PATIENT_ID, stage: "consultation" },
	},
	{
		label: "foreign chat sms send",
		method: "POST",
		url: "/api/chat/sms/send",
		payload: { patientId: FOREIGN_PATIENT_ID, message: "Напоминание о приёме" },
	},
	{
		label: "foreign diary visit get",
		method: "GET",
		url: `/api/diaries/visit/${FOREIGN_VISIT_ID}`,
	},
	{
		label: "foreign diary upsert",
		method: "POST",
		url: "/api/diaries",
		payload: {
			visitId: FOREIGN_VISIT_ID,
			patientId: FOREIGN_PATIENT_ID,
			anamnesis: "Чужой визит",
			statusLocalis: "Норма",
			diagnosisIcd10: "K02.1",
			diagnosisTooth: "16",
			treatmentDescription: "Осмотр",
			status: "draft",
		},
	},
];

describe("Helium-217 allowAdminSecretBypass Batch 8 regression (PG18)", () => {
	let app: FastifyInstance;
	let clinicToken = "";
	let staffToken = "";
	let ownerSessionId = "";
	let revokedStaffToken = "";
	const prevNodeEnv = process.env.NODE_ENV;
	const prevAuthSecret = process.env.AUTH_TOKEN_SECRET;
	const prevEncryptionKey = process.env.CLINIC_ENCRYPTION_KEY;
	const prevSecret = process.env.DENTE_CLINICAL_ADMIN_SECRET;
	const prevSettingsSecret = process.env.DENTE_SETTINGS_ADMIN_SECRET;

	before(async () => {
		process.env.NODE_ENV = "production";
		process.env.AUTH_TOKEN_SECRET = TEST_AUTH_TOKEN_SECRET;
		process.env.CLINIC_ENCRYPTION_KEY = TEST_ENCRYPTION_KEY;
		process.env.DENTE_CLINICAL_ADMIN_SECRET = ADMIN_SECRET;
		process.env.DENTE_SETTINGS_ADMIN_SECRET = ADMIN_SECRET;
		resetAuthSecretCacheForTests();
		resetKeyRingCacheForTests();

		await purgeFixtureOrganizations([ORG_ID, FOREIGN_ORG_ID]);

		await withFixtureTenant(ORG_ID, async (tx) => {
			await tx
				.insert(organizations)
				.values({ id: ORG_ID, name: "Helium-217 Batch 8 Clinic", inn: "7700000217", clinicMode: "small_clinic" })
				.onConflictDoNothing();
			await tx
				.insert(users)
				.values([
					{
						id: OWNER_USER_ID,
						organizationId: ORG_ID,
						fullName: "Владелец Тестовый Б8",
						role: "owner",
						isMedicalWorker: true,
						canSignMedicalRecords: true,
						isActive: true,
					},
					{
						id: REVOKED_USER_ID,
						organizationId: ORG_ID,
						fullName: "Отозванная Сессия Б8",
						role: "owner",
						isMedicalWorker: true,
						canSignMedicalRecords: true,
						isActive: true,
					},
				])
				.onConflictDoNothing();
		});

		await withFixtureTenant(FOREIGN_ORG_ID, async (tx) => {
			await tx
				.insert(organizations)
				.values({ id: FOREIGN_ORG_ID, name: "Helium-217 Foreign Clinic", inn: "7700000218", clinicMode: "small_clinic" })
				.onConflictDoNothing();
			await tx
				.insert(users)
				.values({
					id: FOREIGN_OWNER_ID,
					organizationId: FOREIGN_ORG_ID,
					fullName: "Чужой Владелец Б8",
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
					fullName: "Чужой Пациент Б8",
					phone: "+79000000217",
					status: "active",
				})
				.onConflictDoNothing();
			await tx
				.insert(visits)
				.values({
					id: FOREIGN_VISIT_ID,
					organizationId: FOREIGN_ORG_ID,
					patientId: FOREIGN_PATIENT_ID,
					status: "draft",
				})
				.onConflictDoNothing();
		});

		const ownerIssued = await issueStaffSession({
			organizationId: ORG_ID,
			user: {
				id: OWNER_USER_ID,
				fullName: "Владелец Тестовый Б8",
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
				fullName: "Отозванная Сессия Б8",
				role: "owner",
				isMedicalWorker: true,
				canSignMedicalRecords: true,
			},
		});
		revokedStaffToken = revokedIssued.staffToken;
		await revokeAllStaffSessionsForUser({
			organizationId: ORG_ID,
			userId: REVOKED_USER_ID,
			reason: "h217_regression_revoked_probe",
		});

		clinicToken = signToken({ organizationId: ORG_ID }, authTokenSecret());

		app = Fastify({ logger: false });
		app.addHook("onRequest", async (request) => {
			getRequestIdentity(request);
		});

		await registerAccountingPeriodsRoutes(app);
		await registerAcquiringRoutes(app);
		await registerCuratorRoutes(app);
		await registerAnalyticsDashboardRoutes(app);
		await registerDiagnocatAnalyticsRoutes(app);
		await registerRebookingRoutes(app);
		await registerUtilizationRoutes(app);
		registerBootstrapRoutes(app);
		await registerChatRoutes(app);
		await registerDashboardRoutes(app);
		registerDayConfirmationDispatchRoutes(app);
		registerDayConfirmationQueryRoute(app);
		await registerDiaryCrudRoutes(app);
		await registerDiarySigningRoutes(app);
		await registerDicomwebRoutes(app);
		await registerTemplateCrudRoutes(app);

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
		if (prevEncryptionKey === undefined) delete process.env.CLINIC_ENCRYPTION_KEY;
		else process.env.CLINIC_ENCRYPTION_KEY = prevEncryptionKey;
		if (prevSecret === undefined) delete process.env.DENTE_CLINICAL_ADMIN_SECRET;
		else process.env.DENTE_CLINICAL_ADMIN_SECRET = prevSecret;
		if (prevSettingsSecret === undefined) delete process.env.DENTE_SETTINGS_ADMIN_SECRET;
		else process.env.DENTE_SETTINGS_ADMIN_SECRET = prevSettingsSecret;
		resetAuthSecretCacheForTests();
		resetKeyRingCacheForTests();
	});

	test("NODE_ENV=production: missing staffToken with missing/forged/valid x-dente-admin-secret returns 401/403 on every hardened route", async () => {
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

	test("NODE_ENV=production: clinicToken + valid x-dente-admin-secret without staffToken never grants admin_secret privilege", async () => {
		for (const probe of [
			{
				label: "accounting periods list",
				method: "GET" as const,
				url: "/api/finance/accounting-periods",
			},
			{
				label: "accounting periods close",
				method: "POST" as const,
				url: "/api/finance/accounting-periods/close",
				payload: { periodMonth: "2026-01" },
			},
			{
				label: "analytics dashboard",
				method: "GET" as const,
				url: "/api/analytics/dashboard?range=month",
			},
			{
				label: "dicomweb studies",
				method: "GET" as const,
				url: "/api/dicomweb/studies",
			},
		]) {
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
				res.statusCode === 401 || res.statusCode === 403,
				true,
				`${probe.label}: expected 401/403 without staffToken even with valid admin secret, got ${res.statusCode} (${res.body})`,
			);
		}
	});

	test("NODE_ENV=production: revoked staff session returns 401 across hardened Batch 8 routes even with valid admin secret", async () => {
		const sampleProbes: readonly RouteProbe[] = [
			{ label: "accounting periods list", method: "GET", url: "/api/finance/accounting-periods" },
			{ label: "acquiring probe", method: "POST", url: "/api/acquiring/probe/yookassa", payload: {} },
			{ label: "analytics curators", method: "GET", url: "/api/analytics/curators" },
			{ label: "analytics dashboard", method: "GET", url: "/api/analytics/dashboard" },
			{ label: "analytics ai-diagnostics", method: "GET", url: "/api/analytics/ai-diagnostics" },
			{ label: "analytics rebooking", method: "GET", url: "/api/analytics/rebooking-conversion" },
			{ label: "analytics utilization", method: "GET", url: "/api/analytics/utilization" },
			{ label: "bootstrap", method: "GET", url: "/api/bootstrap" },
			{ label: "chat quota", method: "GET", url: "/api/chat/quota" },
			{ label: "dashboard", method: "GET", url: "/api/dashboard" },
			{ label: "day-confirmations get", method: "GET", url: "/api/schedule/day-confirmations?date=2026-12-23" },
			{ label: "diary visit get", method: "GET", url: `/api/diaries/visit/${DUMMY_UUID}` },
			{ label: "diary lock", method: "POST", url: `/api/diaries/${DUMMY_UUID}/lock`, payload: {} },
			{ label: "dicomweb studies", method: "GET", url: "/api/dicomweb/studies" },
			{ label: "dicomweb stow", method: "POST", url: "/api/dicomweb/studies", payload: {} },
			{ label: "document-templates list", method: "GET", url: "/api/document-templates" },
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

	test("NODE_ENV=production: foreign organizationId session and foreign tenant resources are rejected (401/403/404)", async () => {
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
			"/api/finance/accounting-periods",
			"/api/analytics/dashboard",
			"/api/dicomweb/studies",
		]) {
			const mismatchRes = await app.inject({
				method: "GET",
				url,
				headers: {
					[CLINIC_TOKEN_HEADER]: clinicToken,
					[STAFF_TOKEN_HEADER]: foreignOrgToken,
					"x-organization-id": FOREIGN_ORG_ID,
				},
			});
			assert.equal(
				mismatchRes.statusCode === 401 || mismatchRes.statusCode === 403,
				true,
				`${url}: expected 401/403 on mismatched org session, got ${mismatchRes.statusCode} (${mismatchRes.body})`,
			);
		}

		// /api/bootstrap with staffToken-only from foreign org & forged x-organization-id must return 401
		const bootstrapStaffOnlyRes = await app.inject({
			method: "GET",
			url: "/api/bootstrap",
			headers: {
				[STAFF_TOKEN_HEADER]: foreignOrgToken,
				"x-organization-id": ORG_ID,
			},
		});
		assert.equal(
			bootstrapStaffOnlyRes.statusCode,
			401,
			`/api/bootstrap staff-only foreign session must return 401, got ${bootstrapStaffOnlyRes.statusCode} (${bootstrapStaffOnlyRes.body})`,
		);

		// /api/bootstrap with clinicToken(ORG_ID) + mismatched staffToken(FOREIGN_ORG_ID):
		// identity.ts:105 drops mismatched staffPayload instead of rejecting; verify zero foreign org/staff leakage.
		const bootstrapMismatchRes = await app.inject({
			method: "GET",
			url: "/api/bootstrap",
			headers: {
				[CLINIC_TOKEN_HEADER]: clinicToken,
				[STAFF_TOKEN_HEADER]: foreignOrgToken,
				"x-organization-id": FOREIGN_ORG_ID,
			},
		});
		if (bootstrapMismatchRes.statusCode === 200) {
			const body: unknown = bootstrapMismatchRes.json();
			assert.equal(typeof body === "object" && body !== null, true);
			const orgObj =
				typeof body === "object" && body !== null && "organization" in body
					? body.organization
					: null;
			const staffObj =
				typeof body === "object" && body !== null && "staff" in body
					? body.staff
					: null;
			assert.equal(
				typeof orgObj === "object" && orgObj !== null && "id" in orgObj ? orgObj.id : null,
				ORG_ID,
				"bootstrap must never expose FOREIGN_ORG_ID data",
			);
			assert.equal(
				typeof staffObj === "object" && staffObj !== null && "userId" in staffObj ? staffObj.userId : undefined,
				null,
				"bootstrap must not attach mismatched staff userId",
			);
		} else {
			assert.equal(
				bootstrapMismatchRes.statusCode === 401 || bootstrapMismatchRes.statusCode === 403,
				true,
				`/api/bootstrap: expected 401/403 or ORG_ID-only clinic payload, got ${bootstrapMismatchRes.statusCode}`,
			);
		}

		for (const probe of FOREIGN_TENANT_PROBES) {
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

	test("NODE_ENV=production: active staffToken + clinicToken pass authentication on every hardened Batch 8 route", async () => {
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
			assert.equal(
				res.body.includes("ClinicalReadSecretRequired"),
				false,
				`${probe.label}: valid active staffToken hit ClinicalReadSecretRequired`,
			);
		}
	});
});
