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
import { withSuperuserBypass, withTenantReadCtx, withTenantWriteCtx } from "../../db/rls.js";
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
import { LanKktDriverService } from "../../services/hardware/lanKktDriverService.js";
import { signToken } from "../../utils/cryptoHelper.js";
import { fixtureUuid, purgeFixtureOrganizations } from "../support/fixtureOrganizations.js";
import { createIdempotentTenantTestApp } from "../support/tenantTestApp.js";

const NS = `lab-auth-get-sec-${randomUUID()}`;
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

const SESS_DOCTOR = fixtureUuid(NS, 41);
const SESS_ASSISTANT = fixtureUuid(NS, 42);
const SESS_ADMIN_PLAIN = fixtureUuid(NS, 43);
const SESS_ADMIN_CLINICAL = fixtureUuid(NS, 44);
const SESS_OWNER_NON_MED = fixtureUuid(NS, 45);
const SESS_OWNER_EMPTY = fixtureUuid(NS, 46);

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

function buildStaffHeaders(params: {
	organizationId: string;
	userId: string;
	role: string;
	sessionId: string;
	clinicalRole?: string | undefined;
	canSignMedicalRecords?: boolean | undefined;
	specialties?: string[] | undefined;
	isMedicalWorker?: boolean | undefined;
}): Record<string, string> {
	const secret = authTokenSecret();
	const clinicToken = signToken(
		{ organizationId: params.organizationId, type: "clinic" },
		secret,
		3600,
	);
	const staffToken = signToken(
		{
			organizationId: params.organizationId,
			userId: params.userId,
			role: params.role,
			sessionId: params.sessionId,
			fullName: `Test ${params.role}`,
			...(params.clinicalRole !== undefined ? { clinicalRole: params.clinicalRole } : {}),
			...(params.canSignMedicalRecords !== undefined
				? { canSignMedicalRecords: params.canSignMedicalRecords }
				: {}),
			...(params.specialties !== undefined ? { specialties: params.specialties } : {}),
			...(params.isMedicalWorker !== undefined
				? { isMedicalWorker: params.isMedicalWorker }
				: {}),
		},
		secret,
		3600,
	);
	return {
		[CLINIC_TOKEN_HEADER]: clinicToken,
		[STAFF_TOKEN_HEADER]: staffToken,
		"idempotency-key": randomUUID(),
	};
}

describe("Lab auth, UUID guards, scan traversal, GET side-effects & unverified headers security", () => {
	let app: FastifyInstance;
	const origEnv = { ...process.env };

	let doctorHeaders: Record<string, string>;
	let assistantHeaders: Record<string, string>;
	let adminPlainHeaders: Record<string, string>;
	let adminClinicalHeaders: Record<string, string>;
	let ownerNonMedHeaders: Record<string, string>;
	let ownerEmptyOrgHeaders: Record<string, string>;

	before(async () => {
		process.env.AUTH_SECRET = "test-lab-auth-get-sec-secret-32-chars-minimum";
		process.env.NODE_ENV = "test";
		process.env.DENTE_DEV_ALLOW_HEADER_ORG = "1";
		process.env.DENTE_CLINICAL_ALLOW_UNGUARDED_READS = "0";
		process.env.DENTE_CLINICAL_ALLOW_UNGUARDED_MUTATIONS = "0";
		resetAuthSecretCacheForTests();
		invalidateStaffSessionCache();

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

		doctorHeaders = buildStaffHeaders({
			organizationId: ORG_ID,
			userId: DOCTOR_ID,
			role: "doctor",
			sessionId: SESS_DOCTOR,
			canSignMedicalRecords: true,
			isMedicalWorker: true,
		});
		assistantHeaders = buildStaffHeaders({
			organizationId: ORG_ID,
			userId: ASSISTANT_ID,
			role: "assistant",
			sessionId: SESS_ASSISTANT,
			isMedicalWorker: true,
		});
		adminPlainHeaders = buildStaffHeaders({
			organizationId: ORG_ID,
			userId: ADMIN_PLAIN_ID,
			role: "admin",
			sessionId: SESS_ADMIN_PLAIN,
			canSignMedicalRecords: false,
		});
		adminClinicalHeaders = buildStaffHeaders({
			organizationId: ORG_ID,
			userId: ADMIN_CLINICAL_ID,
			role: "admin",
			sessionId: SESS_ADMIN_CLINICAL,
			clinicalRole: "doctor",
			canSignMedicalRecords: true,
			specialties: ["orthopedist"],
		});
		ownerNonMedHeaders = buildStaffHeaders({
			organizationId: ORG_ID,
			userId: OWNER_NON_MED_ID,
			role: "owner",
			sessionId: SESS_OWNER_NON_MED,
			isMedicalWorker: false,
		});
		ownerEmptyOrgHeaders = buildStaffHeaders({
			organizationId: EMPTY_ORG_ID,
			userId: OWNER_EMPTY_ORG_ID,
			role: "owner",
			sessionId: SESS_OWNER_EMPTY,
			isMedicalWorker: true,
		});

		await withSuperuserBypass(async (tx) => {
			await tx
				.insert(organizations)
				.values([
					{ id: ORG_ID, name: "Lab Auth Sec Clinic" },
					{ id: EMPTY_ORG_ID, name: "Empty Archive Reasons Clinic" },
				])
				.onConflictDoNothing();
		});

		await withTenantWriteCtx(ORG_ID, async (tx) => {
			await tx
				.insert(users)
				.values([
					{
						id: DOCTOR_ID,
						organizationId: ORG_ID,
						fullName: "Доктор Тест",
						role: "doctor",
						isActive: true,
						currentSessionId: SESS_DOCTOR,
					},
					{
						id: ASSISTANT_ID,
						organizationId: ORG_ID,
						fullName: "Ассистент Тест",
						role: "assistant",
						isActive: true,
						currentSessionId: SESS_ASSISTANT,
					},
					{
						id: ADMIN_PLAIN_ID,
						organizationId: ORG_ID,
						fullName: "Админ Без Клиники",
						role: "admin",
						isActive: true,
						currentSessionId: SESS_ADMIN_PLAIN,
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
						currentSessionId: SESS_OWNER_NON_MED,
					},
				])
				.onConflictDoNothing();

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
					doctorUserId: DOCTOR_ID,
					toothFdi: "11",
					constructionType: "Коронка ZrO2",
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

		await withTenantWriteCtx(EMPTY_ORG_ID, async (tx) => {
			await tx
				.insert(users)
				.values({
					id: OWNER_EMPTY_ORG_ID,
					organizationId: EMPTY_ORG_ID,
					fullName: "Владелец Пустой Клиники",
					role: "owner",
					isActive: true,
					currentSessionId: SESS_OWNER_EMPTY,
				})
				.onConflictDoNothing();
		});
	});

	after(async () => {
		await purgeFixtureOrganizations([ORG_ID, EMPTY_ORG_ID]);
		await app.close();
		process.env = origEnv;
		resetAuthSecretCacheForTests();
		invalidateStaffSessionCache();
	});

	test("1. lab events & scans/upload-url honor clinicalRole, canSignMedicalRecords & isMedicalWorker", async () => {

		// Plain admin (no clinicalRole, canSignMedicalRecords=false) -> 403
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

		// Non-medical owner (isMedicalWorker=false) -> 403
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

		// Clinical admin (clinicalRole="doctor", canSignMedicalRecords=true) -> allowed!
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

		// Verify afterRead DLP audit event was written for GET /api/lab/orders/:id/events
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

		// Verify GET performed zero INSERTs on empty org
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
});
