import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, describe, test } from "node:test";
import { and, eq } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import {
	auditEvents,
	labItems,
	labOrders,
	organizations,
	patientArchiveReasons,
	patients,
	users,
} from "../../db/schema.js";
import { withTenantReadCtx } from "../../db/rls.js";
import { registerShiftReconciliationRoutes } from "../../routes/cashbox/cashboxShiftModules/shiftReconciliationRoutes.js";
import { registerOrderItemsRoutes } from "../../routes/lab/orderItemsRoutes.js";
import { registerOrdersCrudRoutes } from "../../routes/lab/ordersCrudRoutes.js";
import { registerLabPipelineRoutes } from "../../routes/lab/pipelineRoutes.js";
import { registerLabScansUploadRoutes } from "../../routes/lab/scansUploadRoutes.js";
import { registerCandidateRoutes } from "../../routes/patientRecall/candidateRoutes.js";
import { registerPatientAdministrativeRoutes } from "../../routes/patients/administrativeRoutes.js";
import { registerScheduleWorkplacesRoutes } from "../../routes/scheduleModules/scheduleWorkplacesRoutes.js";
import { authTokenSecret, resetAuthSecretCacheForTests } from "../../security/authSecret.js";
import {
	CLINIC_TOKEN_HEADER,
	invalidateStaffSessionCache,
	ORGANIZATION_HEADER,
	STAFF_TOKEN_HEADER,
} from "../../security/identity.js";
import { issueStaffSession } from "../../security/staffSessionService.js";
import { LanKktDriverService } from "../../services/hardware/lanKktDriverService.js";
import { signToken } from "../../utils/cryptoHelper.js";
import {
	fixtureUuid,
	purgeFixtureOrganizations,
	withFixtureTenant,
} from "../support/fixtureOrganizations.js";
import { withTxLocalRlsTesterRole } from "../support/rlsTesterRole.js";
import { createIdempotentTenantTestApp } from "../support/tenantTestApp.js";

const NS = "labAuthAndGetSideEffectSecurity";
const ORG_ID = fixtureUuid(NS, 1);
const EMPTY_ORG_ID = fixtureUuid(NS, 2);
const PATIENT_ID = fixtureUuid(NS, 10);
const LAB_ORDER_ID = fixtureUuid(NS, 20);
const LAB_ITEM_ID = fixtureUuid(NS, 21);

const DOCTOR_ID = fixtureUuid(NS, 31);
const ASSISTANT_ID = fixtureUuid(NS, 32);
const ADMIN_PLAIN_ID = fixtureUuid(NS, 33);
const ADMIN_CLINICAL_ID = fixtureUuid(NS, 34);
const OWNER_NON_MED_ID = fixtureUuid(NS, 35);
const OWNER_EMPTY_ORG_ID = fixtureUuid(NS, 36);

const SESS_ADMIN_CLINICAL = fixtureUuid(NS, 44);

const TEST_AUTH_TOKEN_SECRET = "l".repeat(48);
const TEST_LAB_AUTH_SECRET = "test-lab-auth-get-sec-secret-32-chars-minimum";

const errorSchema = z.object({ error: z.string() });
const archiveReasonsSchema = z.object({
	success: z.literal(true),
	reasons: z.array(z.object({ code: z.string(), name: z.string() })).min(1),
});
const xReportSchema = z.object({
	success: z.literal(true),
	reportType: z.literal("x_report"),
	kktResult: z.undefined(),
});

function buildClinicAndStaffHeaders(params: {
	organizationId: string;
	staffToken: string;
}): Record<string, string> {
	const clinicToken = signToken(
		{ organizationId: params.organizationId, type: "clinic" },
		authTokenSecret(),
		3600,
	);
	return {
		[CLINIC_TOKEN_HEADER]: clinicToken,
		[STAFF_TOKEN_HEADER]: params.staffToken,
		"idempotency-key": randomUUID(),
	};
}

// staffSessionService.issueStaffSession does not currently propagate `clinicalRole` into the JWT payload,
// while identity.ts:161 reads `clinicalRole` from the JWT; preserve a real session-backed signed token for ADMIN_CLINICAL_ID.
function buildClinicalAdminHeaders(params: {
	organizationId: string;
	userId: string;
	sessionId: string;
}): Record<string, string> {
	const secret = authTokenSecret();
	const staffToken = signToken(
		{
			organizationId: params.organizationId,
			userId: params.userId,
			role: "admin",
			sessionId: params.sessionId,
			fullName: "Test admin",
			clinicalRole: "doctor",
			canSignMedicalRecords: true,
			specialties: ["orthopedist"],
		},
		secret,
		3600,
	);
	return buildClinicAndStaffHeaders({
		organizationId: params.organizationId,
		staffToken,
	});
}

describe("Lab auth, UUID guards, scan traversal, GET side-effects & unverified headers security", () => {
	let app: FastifyInstance;
	const savedEnv = {
		AUTH_SECRET: process.env.AUTH_SECRET,
		AUTH_TOKEN_SECRET: process.env.AUTH_TOKEN_SECRET,
		NODE_ENV: process.env.NODE_ENV,
		DENTE_DEV_ALLOW_HEADER_ORG: process.env.DENTE_DEV_ALLOW_HEADER_ORG,
		DENTE_CLINICAL_ALLOW_UNGUARDED_READS:
			process.env.DENTE_CLINICAL_ALLOW_UNGUARDED_READS,
		DENTE_CLINICAL_ALLOW_UNGUARDED_MUTATIONS:
			process.env.DENTE_CLINICAL_ALLOW_UNGUARDED_MUTATIONS,
	};

	let doctorHeaders: Record<string, string>;
	let assistantHeaders: Record<string, string>;
	let adminPlainHeaders: Record<string, string>;
	let adminClinicalHeaders: Record<string, string>;
	let ownerNonMedHeaders: Record<string, string>;
	let ownerEmptyOrgHeaders: Record<string, string>;

	before(async () => {
		// AUTH_TOKEN_SECRET signs clinic/staff tokens in authSecret.ts and derives
		// domain subkeys for labPortalTokenSecurity / labScanDirectUpload when
		// LAB_PORTAL_SECRET / STORAGE_SIGNING_SECRET are unset; legacy AUTH_SECRET
		// is kept here explicitly to verify backward compatibility alongside AUTH_TOKEN_SECRET.
		process.env.AUTH_SECRET = TEST_LAB_AUTH_SECRET;
		process.env.AUTH_TOKEN_SECRET = TEST_AUTH_TOKEN_SECRET;
		process.env.NODE_ENV = "test";
		process.env.DENTE_DEV_ALLOW_HEADER_ORG = "0";
		process.env.DENTE_CLINICAL_ALLOW_UNGUARDED_READS = "0";
		process.env.DENTE_CLINICAL_ALLOW_UNGUARDED_MUTATIONS = "0";
		resetAuthSecretCacheForTests();
		invalidateStaffSessionCache();

		await purgeFixtureOrganizations([ORG_ID, EMPTY_ORG_ID]);

		app = await createIdempotentTenantTestApp();
		await registerOrdersCrudRoutes(app);
		await registerOrderItemsRoutes(app);
		await registerLabPipelineRoutes(app);
		await registerLabScansUploadRoutes(app);
		registerPatientAdministrativeRoutes(app);
		registerShiftReconciliationRoutes(app);
		registerCandidateRoutes(app);
		await registerScheduleWorkplacesRoutes(app);
		await app.ready();

		await withFixtureTenant(ORG_ID, async (tx) => {
			await tx
				.insert(organizations)
				.values({ id: ORG_ID, name: "Lab Auth Sec Clinic" })
				.onConflictDoNothing();

			await tx
				.insert(users)
				.values([
					{
						id: DOCTOR_ID,
						organizationId: ORG_ID,
						fullName: "Доктор Тест",
						role: "doctor",
						isActive: true,
					},
					{
						id: ASSISTANT_ID,
						organizationId: ORG_ID,
						fullName: "Ассистент Тест",
						role: "assistant",
						isActive: true,
					},
					{
						id: ADMIN_PLAIN_ID,
						organizationId: ORG_ID,
						fullName: "Админ Без Клиники",
						role: "admin",
						isActive: true,
					},
					{
						id: ADMIN_CLINICAL_ID,
						organizationId: ORG_ID,
						fullName: "Админ-Врач",
						role: "admin",
						isActive: true,
						currentSessionId: SESS_ADMIN_CLINICAL,
					},
					{
						id: OWNER_NON_MED_ID,
						organizationId: ORG_ID,
						fullName: "Владелец Инвестор",
						role: "owner",
						isActive: true,
					},
				])
				.onConflictDoNothing();

			await tx
				.update(users)
				.set({ currentSessionId: SESS_ADMIN_CLINICAL })
				.where(and(eq(users.id, ADMIN_CLINICAL_ID), eq(users.organizationId, ORG_ID)));

			await tx
				.insert(patients)
				.values({
					id: PATIENT_ID,
					organizationId: ORG_ID,
					fullName: "Пациент ЗТЛ Тест",
					phone: "+79001112233",
				})
				.onConflictDoNothing();

			await tx
				.insert(labOrders)
				.values({
					id: LAB_ORDER_ID,
					organizationId: ORG_ID,
					patientId: PATIENT_ID,
					doctorId: DOCTOR_ID,
					toothFdi: "11",
					material: "zirconia",
					colorVita: "A2",
					status: "draft",
					priceKopecks: 1500000n,
					secureToken: `test-lab-token-${randomUUID()}`,
				})
				.onConflictDoNothing();

			await tx
				.insert(labItems)
				.values({
					id: LAB_ITEM_ID,
					organizationId: ORG_ID,
					labOrderId: LAB_ORDER_ID,
					toothFdi: 11,
					restorationType: "crown_monolithic",
					material: "zirconia_multilayer_gradient",
					shadeSystem: "VITA_CLASSICAL",
					shadeFinal: "A2",
					priceKopecks: 1500000n,
				})
				.onConflictDoNothing();
		});

		await withFixtureTenant(EMPTY_ORG_ID, async (tx) => {
			await tx
				.insert(organizations)
				.values({ id: EMPTY_ORG_ID, name: "Empty Archive Reasons Clinic" })
				.onConflictDoNothing();
			await tx
				.insert(users)
				.values({
					id: OWNER_EMPTY_ORG_ID,
					organizationId: EMPTY_ORG_ID,
					fullName: "Владелец Пустой Клиники",
					role: "owner",
					isActive: true,
				})
				.onConflictDoNothing();
		});

		const doctorSession = await issueStaffSession({
			organizationId: ORG_ID,
			user: {
				id: DOCTOR_ID,
				fullName: "Доктор Тест",
				role: "doctor",
				canSignMedicalRecords: true,
				isMedicalWorker: true,
			},
		});
		const assistantSession = await issueStaffSession({
			organizationId: ORG_ID,
			user: {
				id: ASSISTANT_ID,
				fullName: "Ассистент Тест",
				role: "assistant",
				isMedicalWorker: true,
			},
		});
		const adminPlainSession = await issueStaffSession({
			organizationId: ORG_ID,
			user: {
				id: ADMIN_PLAIN_ID,
				fullName: "Админ Без Клиники",
				role: "admin",
				canSignMedicalRecords: false,
			},
		});
		const ownerNonMedSession = await issueStaffSession({
			organizationId: ORG_ID,
			user: {
				id: OWNER_NON_MED_ID,
				fullName: "Владелец Инвестор",
				role: "owner",
				isMedicalWorker: false,
			},
		});
		const ownerEmptySession = await issueStaffSession({
			organizationId: EMPTY_ORG_ID,
			user: {
				id: OWNER_EMPTY_ORG_ID,
				fullName: "Владелец Пустой Клиники",
				role: "owner",
				isMedicalWorker: true,
			},
		});

		doctorHeaders = buildClinicAndStaffHeaders({
			organizationId: ORG_ID,
			staffToken: doctorSession.staffToken,
		});
		assistantHeaders = buildClinicAndStaffHeaders({
			organizationId: ORG_ID,
			staffToken: assistantSession.staffToken,
		});
		adminPlainHeaders = buildClinicAndStaffHeaders({
			organizationId: ORG_ID,
			staffToken: adminPlainSession.staffToken,
		});
		adminClinicalHeaders = buildClinicalAdminHeaders({
			organizationId: ORG_ID,
			userId: ADMIN_CLINICAL_ID,
			sessionId: SESS_ADMIN_CLINICAL,
		});
		ownerNonMedHeaders = buildClinicAndStaffHeaders({
			organizationId: ORG_ID,
			staffToken: ownerNonMedSession.staffToken,
		});
		ownerEmptyOrgHeaders = buildClinicAndStaffHeaders({
			organizationId: EMPTY_ORG_ID,
			staffToken: ownerEmptySession.staffToken,
		});
	});

	after(async () => {
		invalidateStaffSessionCache(DOCTOR_ID, ORG_ID);
		invalidateStaffSessionCache(ASSISTANT_ID, ORG_ID);
		invalidateStaffSessionCache(ADMIN_PLAIN_ID, ORG_ID);
		invalidateStaffSessionCache(ADMIN_CLINICAL_ID, ORG_ID);
		invalidateStaffSessionCache(OWNER_NON_MED_ID, ORG_ID);
		invalidateStaffSessionCache(OWNER_EMPTY_ORG_ID, EMPTY_ORG_ID);
		await purgeFixtureOrganizations([ORG_ID, EMPTY_ORG_ID]);
		await app.close();
		for (const [k, v] of Object.entries(savedEnv)) {
			if (v === undefined) {
				Reflect.deleteProperty(process.env, k);
			} else {
				process.env[k] = v;
			}
		}
		resetAuthSecretCacheForTests();
		invalidateStaffSessionCache();
	});

	test("1. lab events & scans/upload-url honor clinicalRole, canSignMedicalRecords & isMedicalWorker", async () => {
		for (const req of [
			{ method: "GET" as const, url: `/api/lab/orders/${LAB_ORDER_ID}/events` },
			{
				method: "POST" as const,
				url: `/api/lab/orders/${LAB_ORDER_ID}/events`,
				payload: { milestone: "cad_modeling", actorType: "clinic_doctor", actorName: "Admin" },
			},
			{
				method: "POST" as const,
				url: `/api/lab/orders/${LAB_ORDER_ID}/scans/upload-url`,
				payload: { fileName: "upper.stl", fileSizeBytes: 1024 },
			},
		]) {
			const res = await app.inject({
				method: req.method,
				url: req.url,
				headers: { ...adminPlainHeaders, "idempotency-key": randomUUID() },
				...(req.payload ? { payload: req.payload } : {}),
			});
			assert.equal(res.statusCode, 403, `Plain admin ${req.method} ${req.url} -> ${res.body}`);
			assert.equal(errorSchema.parse(res.json()).error, "PermissionDenied");
		}

		for (const req of [
			{ method: "GET" as const, url: `/api/lab/orders/${LAB_ORDER_ID}/events` },
			{
				method: "POST" as const,
				url: `/api/lab/orders/${LAB_ORDER_ID}/scans/upload-url`,
				payload: { fileName: "upper.stl", fileSizeBytes: 1024 },
			},
		]) {
			const res = await app.inject({
				method: req.method,
				url: req.url,
				headers: { ...ownerNonMedHeaders, "idempotency-key": randomUUID() },
				...(req.payload ? { payload: req.payload } : {}),
			});
			assert.equal(res.statusCode, 403, `Non-med owner ${req.method} ${req.url} -> ${res.body}`);
		}

		const getEv = await app.inject({
			method: "GET",
			url: `/api/lab/orders/${LAB_ORDER_ID}/events`,
			headers: adminClinicalHeaders,
		});
		assert.equal(getEv.statusCode, 200, getEv.body);

		const postEv = await app.inject({
			method: "POST",
			url: `/api/lab/orders/${LAB_ORDER_ID}/events`,
			headers: { ...adminClinicalHeaders, "idempotency-key": randomUUID() },
			payload: { milestone: "cad_modeling", actorType: "clinic_doctor", actorName: "Админ-Врач" },
		});
		assert.equal(postEv.statusCode, 201, postEv.body);

		const uploadUrl = await app.inject({
			method: "POST",
			url: `/api/lab/orders/${LAB_ORDER_ID}/scans/upload-url`,
			headers: { ...adminClinicalHeaders, "idempotency-key": randomUUID() },
			payload: { fileName: "upper.stl", fileSizeBytes: 2048 },
		});
		assert.equal(uploadUrl.statusCode, 200, uploadUrl.body);

		const auditRows = await withTenantReadCtx(ORG_ID, (tx) =>
			tx
				.select({ action: auditEvents.action })
				.from(auditEvents)
				.where(
					and(
						eq(auditEvents.organizationId, ORG_ID),
						eq(auditEvents.action, "VIEW_LAB_ORDER_EVENTS"),
					),
				),
		);
		assert.ok(auditRows.length >= 1, "Expected VIEW_LAB_ORDER_EVENTS audit entry after GET");
	});

	test("2. non-UUID params on lab items/events/scans return 400 (never 500 PG 22P02)", async () => {
		const invalidRequests = [
			{ method: "GET" as const, url: "/api/lab/orders/not-a-uuid/items" },
			{
				method: "POST" as const,
				url: "/api/lab/orders/not-a-uuid/items",
				payload: {
					toothFdi: 12,
					restorationType: "crown_monolithic",
					material: "zirconia_multilayer_gradient",
					shadeSystem: "VITA_CLASSICAL",
					shadeFinal: "A2",
					priceRub: 5000,
				},
			},
			{
				method: "PUT" as const,
				url: `/api/lab/orders/${LAB_ORDER_ID}/items/not-a-uuid`,
				payload: { shadeFinal: "A3" },
			},
			{
				method: "DELETE" as const,
				url: `/api/lab/orders/${LAB_ORDER_ID}/items/not-a-uuid`,
			},
			{ method: "GET" as const, url: "/api/lab/orders/not-a-uuid/events" },
			{
				method: "POST" as const,
				url: "/api/lab/orders/not-a-uuid/scans/upload-url",
				payload: { fileName: "scan.stl", fileSizeBytes: 1024 },
			},
			{
				method: "GET" as const,
				url: `/api/lab/orders/not-a-uuid/scans/download-url?storageKey=org_${ORG_ID}/lab_orders/bad/scan.stl`,
			},
		];

		for (const req of invalidRequests) {
			const res = await app.inject({
				method: req.method,
				url: req.url,
				headers: { ...doctorHeaders, "idempotency-key": randomUUID() },
				...(req.payload ? { payload: req.payload } : {}),
			});
			assert.equal(res.statusCode, 400, `${req.method} ${req.url} -> ${res.statusCode}: ${res.body}`);
			assert.equal(errorSchema.parse(res.json()).error, "ValidationError");
		}
	});

	test("3. read-only clinical role (assistant) can read lab items but is blocked (403) from PUT/DELETE/POST mutations", async () => {
		const readRes = await app.inject({
			method: "GET",
			url: `/api/lab/orders/${LAB_ORDER_ID}/items`,
			headers: assistantHeaders,
		});
		assert.equal(readRes.statusCode, 200, readRes.body);

		const mutations = [
			{
				method: "PUT" as const,
				url: `/api/lab/orders/${LAB_ORDER_ID}/items/${LAB_ITEM_ID}`,
				payload: { shadeFinal: "B1" },
			},
			{
				method: "DELETE" as const,
				url: `/api/lab/orders/${LAB_ORDER_ID}/items/${LAB_ITEM_ID}`,
			},
			{
				method: "POST" as const,
				url: `/api/lab/orders/${LAB_ORDER_ID}/events`,
				payload: { milestone: "cad_modeling", actorType: "clinic_doctor", actorName: "Ассистент" },
			},
			{
				method: "POST" as const,
				url: `/api/lab/orders/${LAB_ORDER_ID}/scans/upload-url`,
				payload: { fileName: "hack.stl", fileSizeBytes: 512 },
			},
		];

		for (const req of mutations) {
			const res = await app.inject({
				method: req.method,
				url: req.url,
				headers: { ...assistantHeaders, "idempotency-key": randomUUID() },
				...(req.payload ? { payload: req.payload } : {}),
			});
			assert.equal(res.statusCode, 403, `assistant ${req.method} ${req.url} -> ${res.body}`);
			assert.equal(errorSchema.parse(res.json()).error, "PermissionDenied");
		}
	});

	test("4. scans/download-url blocks path traversal payloads with 403 AccessDenied", async () => {
		const prefix = `org_${ORG_ID}/lab_orders/${LAB_ORDER_ID}/`;
		const badKeys = [
			`${prefix}../../other/scan.stl`,
			`${prefix}..\\..\\other\\scan.stl`,
			`${prefix}%2e%2e/other/scan.stl`,
			`${prefix}nested/scan.stl`,
		];

		for (const key of badKeys) {
			const res = await app.inject({
				method: "GET",
				url: `/api/lab/orders/${LAB_ORDER_ID}/scans/download-url?storageKey=${encodeURIComponent(key)}`,
				headers: doctorHeaders,
			});
			assert.equal(res.statusCode, 403, `Traversal key ${key} -> ${res.statusCode}: ${res.body}`);
			assert.equal(errorSchema.parse(res.json()).error, "AccessDenied");
		}
	});

	test("5. GET /api/fiscal/x-report?print=true NEVER triggers hardware printXReport", async () => {
		let printCalls = 0;
		const origPrint = LanKktDriverService.printXReport.bind(LanKktDriverService);
		LanKktDriverService.printXReport = async () => {
			printCalls += 1;
			throw new Error("Hardware printXReport must never be called on HTTP GET");
		};
		try {
			const res = await app.inject({
				method: "GET",
				url: "/api/fiscal/x-report?print=true",
				headers: ownerEmptyOrgHeaders,
			});
			assert.equal(res.statusCode, 200, res.body);
			const parsed = xReportSchema.parse(res.json());
			assert.equal(parsed.reportType, "x_report");
			assert.equal(printCalls, 0, "GET /api/fiscal/x-report?print=true must not invoke KKT print");
		} finally {
			LanKktDriverService.printXReport = origPrint;
		}
	});

	test("6. GET /api/patients/archive-reasons succeeds in READ ONLY TX under FORCE RLS without INSERT", async () => {
		const res = await app.inject({
			method: "GET",
			url: "/api/patients/archive-reasons",
			headers: ownerEmptyOrgHeaders,
		});
		assert.equal(res.statusCode, 200, res.body);
		const parsed = archiveReasonsSchema.parse(res.json());
		assert.ok(parsed.reasons.some((r) => r.code === "RELOCATION"));

		const rows = await withTenantReadCtx(EMPTY_ORG_ID, (tx) =>
			tx
				.select({ id: patientArchiveReasons.id })
				.from(patientArchiveReasons)
				.where(eq(patientArchiveReasons.organizationId, EMPTY_ORG_ID)),
		);
		assert.equal(rows.length, 0, "READ ONLY GET must not insert rows into patient_archive_reasons");
	});

	test("7. schedule/workplaces and schedule/slots reject unverified x-organization-id header with 401", async () => {
		for (const url of ["/api/schedule/workplaces", "/api/schedule/slots"]) {
			const res = await app.inject({
				method: "GET",
				url,
				headers: { [ORGANIZATION_HEADER]: ORG_ID },
			});
			assert.equal(res.statusCode, 401, `Unverified header GET ${url} -> ${res.statusCode}: ${res.body}`);
		}
	});

	test("8. bare clinic_token without staffToken is rejected (401 StaffAuthRequired) on lab write mutations", async () => {
		const clinicOnlyToken = signToken(
			{ organizationId: ORG_ID, type: "clinic" },
			authTokenSecret(),
			3600,
		);
		const clinicOnlyHeaders = {
			[CLINIC_TOKEN_HEADER]: clinicOnlyToken,
			"idempotency-key": randomUUID(),
		};

		const writeRequests = [
			{
				method: "POST" as const,
				url: `/api/lab/orders/${LAB_ORDER_ID}/items`,
				payload: {
					toothFdi: 12,
					restorationType: "crown_monolithic",
					material: "zirconia_multilayer_gradient",
					shadeSystem: "VITA_CLASSICAL",
					shadeFinal: "A2",
					priceRub: 5000,
				},
			},
			{
				method: "PUT" as const,
				url: `/api/lab/orders/${LAB_ORDER_ID}/items/${LAB_ITEM_ID}`,
				payload: { shadeFinal: "B2" },
			},
			{
				method: "DELETE" as const,
				url: `/api/lab/orders/${LAB_ORDER_ID}/items/${LAB_ITEM_ID}`,
			},
			{
				method: "POST" as const,
				url: `/api/lab/orders/${LAB_ORDER_ID}/scans/upload-url`,
				payload: { fileName: "upper.stl", fileSizeBytes: 1024 },
			},
		];

		for (const req of writeRequests) {
			const res = await app.inject({
				method: req.method,
				url: req.url,
				headers: { ...clinicOnlyHeaders, "idempotency-key": randomUUID() },
				...(req.payload ? { payload: req.payload } : {}),
			});
			assert.equal(res.statusCode, 401, `Clinic-only ${req.method} ${req.url} -> ${res.statusCode}: ${res.body}`);
			assert.equal(errorSchema.parse(res.json()).error, "StaffAuthRequired");
		}
	});

	test("9. FORCE RLS & spoofed x-organization-id isolation for lab orders, items, events, and scans", async () => {
		for (const req of [
			{ method: "GET" as const, url: `/api/lab/orders/${LAB_ORDER_ID}/items` },
			{ method: "GET" as const, url: `/api/lab/orders/${LAB_ORDER_ID}/events` },
			{
				method: "POST" as const,
				url: `/api/lab/orders/${LAB_ORDER_ID}/scans/upload-url`,
				payload: { fileName: "spoof.stl", fileSizeBytes: 512 },
			},
		]) {
			const unauth = await app.inject({
				method: req.method,
				url: req.url,
				headers: {
					[ORGANIZATION_HEADER]: ORG_ID,
					organizationid: ORG_ID,
					"idempotency-key": randomUUID(),
				},
				...(req.payload ? { payload: req.payload } : {}),
			});
			assert.equal(unauth.statusCode, 401, `Unauth ${req.method} ${req.url} -> ${unauth.body}`);
		}

		const spoofHeaders = {
			...ownerEmptyOrgHeaders,
			[ORGANIZATION_HEADER]: ORG_ID,
			organizationid: ORG_ID,
		};

		const crossItems = await app.inject({
			method: "GET",
			url: `/api/lab/orders/${LAB_ORDER_ID}/items`,
			headers: spoofHeaders,
		});
		assert.equal(crossItems.statusCode, 200, crossItems.body);
		assert.deepEqual(crossItems.json(), { items: [] });

		const crossEvents = await app.inject({
			method: "GET",
			url: `/api/lab/orders/${LAB_ORDER_ID}/events`,
			headers: spoofHeaders,
		});
		assert.equal(crossEvents.statusCode, 200, crossEvents.body);
		assert.deepEqual(crossEvents.json(), { events: [] });

		const crossUpload = await app.inject({
			method: "POST",
			url: `/api/lab/orders/${LAB_ORDER_ID}/scans/upload-url`,
			headers: { ...spoofHeaders, "idempotency-key": randomUUID() },
			payload: { fileName: "cross.stl", fileSizeBytes: 1024 },
		});
		assert.equal(crossUpload.statusCode, 404, crossUpload.body);

		const crossPutItem = await app.inject({
			method: "PUT",
			url: `/api/lab/orders/${LAB_ORDER_ID}/items/${LAB_ITEM_ID}`,
			headers: { ...spoofHeaders, "idempotency-key": randomUUID() },
			payload: { shadeFinal: "C3" },
		});
		assert.equal(crossPutItem.statusCode, 404, crossPutItem.body);

		await withTxLocalRlsTesterRole(
			{
				tenantId: EMPTY_ORG_ID,
				selectTables: ["lab_orders", "lab_items", "patients"],
			},
			async (tx) => {
				const leakedOrders = await tx
					.select({ id: labOrders.id })
					.from(labOrders)
					.where(eq(labOrders.id, LAB_ORDER_ID));
				assert.equal(leakedOrders.length, 0);

				const leakedItems = await tx
					.select({ id: labItems.id })
					.from(labItems)
					.where(eq(labItems.id, LAB_ITEM_ID));
				assert.equal(leakedItems.length, 0);

				const leakedPatients = await tx
					.select({ id: patients.id })
					.from(patients)
					.where(eq(patients.id, PATIENT_ID));
				assert.equal(leakedPatients.length, 0);
			},
		);

		await withTxLocalRlsTesterRole(
			{
				tenantId: ORG_ID,
				selectTables: ["lab_orders", "lab_items"],
			},
			async (tx) => {
				const mineOrders = await tx
					.select({ id: labOrders.id })
					.from(labOrders)
					.where(eq(labOrders.id, LAB_ORDER_ID));
				assert.equal(mineOrders.length, 1);
			},
		);
	});
});
