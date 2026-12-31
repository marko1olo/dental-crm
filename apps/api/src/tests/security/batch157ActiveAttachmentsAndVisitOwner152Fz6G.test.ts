import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { after, before, describe, test } from "node:test";
import { generateUuidV7 } from "@dental/shared";
import { and, eq } from "drizzle-orm";
import multipart from "@fastify/multipart";
import Fastify, { type FastifyInstance } from "fastify";
import { z } from "zod";
import {
	attachments,
	auditEvents,
	organizations,
	patients,
	users,
	visitDiaries,
	visits,
} from "../../db/schema.js";
import { UPLOADS_DIR } from "../../routes/fileModules/common.js";
import { registerFilesRoutes } from "../../routes/files.js";
import { resetAuthSecretCacheForTests } from "../../security/authSecret.js";
import {
	CLINIC_TOKEN_HEADER,
	invalidateStaffSessionCache,
	STAFF_TOKEN_HEADER,
} from "../../security/identity.js";
import { resetKeyRingCacheForTests } from "../../security/keyRing.js";
import { registerMedicalSecrecyPayloadStripping } from "../../security/medicalSecrecyWarden.js";
import { issueStaffSession } from "../../security/staffSessionService.js";
import { signToken } from "../../utils/cryptoHelper.js";
import {
	fixtureUuid,
	purgeFixtureOrganizations,
	withFixtureTenant,
} from "../support/fixtureOrganizations.js";
import { withTxLocalRlsTesterRole } from "../support/rlsTesterRole.js";

const NS = `batch157ActiveAttachments_${randomUUID().slice(0, 8)}`;
const ORG_ID = fixtureUuid(NS, 1);
const FOREIGN_ORG_ID = fixtureUuid(NS, 2);

const USER_OWNER_MED = fixtureUuid(NS, 10);
const USER_OWNER_NON_MED = fixtureUuid(NS, 11);
const USER_DOCTOR = fixtureUuid(NS, 12);
const USER_ADMIN = fixtureUuid(NS, 13);
const USER_REGISTRAR = fixtureUuid(NS, 14);
const USER_SENIOR_ADMIN = fixtureUuid(NS, 15);
const USER_CURATOR = fixtureUuid(NS, 16);
const USER_MANAGER = fixtureUuid(NS, 17);
const USER_MARKETER = fixtureUuid(NS, 18);
const USER_CALL_CENTER = fixtureUuid(NS, 19);
const USER_NET_CALL_CENTER = fixtureUuid(NS, 20);
const USER_ACCOUNTANT = fixtureUuid(NS, 21);
const USER_LAB_TECH = fixtureUuid(NS, 22);
const USER_DENTAL_TECH = fixtureUuid(NS, 23);

const ACTIVE_PATIENT_ID = fixtureUuid(NS, 40);
const ARCHIVED_PATIENT_ID = fixtureUuid(NS, 41);
const FOREIGN_PATIENT_ID = fixtureUuid(NS, 42);

const VISIT_ID = fixtureUuid(NS, 50);
const FOREIGN_VISIT_ID = fixtureUuid(NS, 51);
const DIARY_ID = fixtureUuid(NS, 52);

const ACTIVE_ADMIN_ATT_ID = fixtureUuid(NS, 60);
const ACTIVE_VISIT_ATT_ID = fixtureUuid(NS, 61);
const ARCHIVED_ATT_ID = fixtureUuid(NS, 62);
const ORPHAN_ATT_ID = fixtureUuid(NS, 63);
const FOREIGN_ATT_ID = fixtureUuid(NS, 64);

const TEST_AUTH_SECRET = "b157-synthetic-auth-token-secret-0123456789abcdef";
const TEST_ENC_KEY = "b157-synthetic-clinic-enc-key-0123456789abcdef01";

const VALID_PNG_BYTES = Buffer.from([
	0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
	0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52,
	0x00, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00, 0x01,
	0x08, 0x06, 0x00, 0x00, 0x00, 0x1f, 0x15, 0xc4,
	0x89, 0x00, 0x00, 0x00, 0x0a, 0x49, 0x44, 0x41,
	0x54, 0x78, 0x9c, 0x63, 0x00, 0x01, 0x00, 0x00,
	0x05, 0x00, 0x01, 0x0d, 0x0a, 0x2d, 0xb4, 0x00,
	0x00, 0x00, 0x00, 0x49, 0x45, 0x4e, 0x44, 0xae,
	0x42, 0x60, 0x82,
]);

const errorSchema = z.object({
	error: z.string(),
	permission: z.string().optional(),
	role: z.string().nullable().optional(),
	message: z.string().optional(),
});

const fileListSchema = z.object({
	files: z.array(
		z.object({
			id: z.string(),
			url: z.string(),
			name: z.string(),
			type: z.string(),
		}),
	),
});

const uploadResponseSchema = z.object({
	success: z.boolean(),
	file: z.object({
		id: z.string(),
		url: z.string(),
		name: z.string(),
		type: z.string(),
	}),
});

function buildPngMultipart(fileName: string): { contentType: string; payload: Buffer } {
	const boundary = `----B157Boundary${randomUUID().replace(/-/g, "")}`;
	const head = Buffer.from(
		`--${boundary}\r\n` +
			`Content-Disposition: form-data; name="file"; filename="${fileName}"\r\n` +
			`Content-Type: image/png\r\n\r\n`,
	);
	const tail = Buffer.from(`\r\n--${boundary}--\r\n`);
	return {
		contentType: `multipart/form-data; boundary=${boundary}`,
		payload: Buffer.concat([head, VALID_PNG_BYTES, tail]),
	};
}

describe("Batch157: 152-FZ active patient attachments, visit owner_non_medical & FORCE RLS (6G)", () => {
	const originalEnv = { ...process.env };
	const diskFilesToClean: string[] = [];
	const createdAttachmentIds: string[] = [];

	let app: FastifyInstance;
	let clinicToken = "";
	const tokens = new Map<string, string>();

	const authHeaders = (roleKey: string, extra?: Record<string, string>): Record<string, string> => {
		const staffToken = tokens.get(roleKey);
		if (!staffToken) throw new Error(`Missing staff token for ${roleKey}`);
		return {
			[CLINIC_TOKEN_HEADER]: clinicToken,
			[STAFF_TOKEN_HEADER]: staffToken,
			"idempotency-key": generateUuidV7(),
			...(extra ?? {}),
		};
	};

	const trackUploadedFileFromResponse = async (attachmentId: string): Promise<void> => {
		createdAttachmentIds.push(attachmentId);
		const [row] = await withFixtureTenant(ORG_ID, (tx) =>
			tx
				.select({ storagePath: attachments.storagePath })
				.from(attachments)
				.where(and(eq(attachments.id, attachmentId), eq(attachments.organizationId, ORG_ID)))
				.limit(1),
		);
		if (row?.storagePath) {
			diskFilesToClean.push(path.resolve(UPLOADS_DIR, row.storagePath));
		}
	};

	before(async () => {
		process.env.NODE_ENV = "test";
		process.env.AUTH_TOKEN_SECRET = TEST_AUTH_SECRET;
		process.env.CLINIC_ENCRYPTION_KEY = TEST_ENC_KEY;
		delete process.env.DENTE_DEV_ALLOW_HEADER_ORG;
		delete process.env.DENTE_CLINICAL_ALLOW_UNGUARDED_READS;
		delete process.env.DENTE_CLINICAL_ALLOW_UNGUARDED_MUTATIONS;
		resetAuthSecretCacheForTests();
		resetKeyRingCacheForTests();

		await purgeFixtureOrganizations([ORG_ID, FOREIGN_ORG_ID]);
		await fs.mkdir(UPLOADS_DIR, { recursive: true });

		const seedFiles = [
			`b157-admin-passport-${NS}.png`,
			`b157-visit-photo-${NS}.png`,
			`b157-archived-doc-${NS}.png`,
			`b157-orphan-doc-${NS}.png`,
		] as const;
		for (const fileName of seedFiles) {
			const fullPath = path.resolve(UPLOADS_DIR, fileName);
			await fs.writeFile(fullPath, VALID_PNG_BYTES);
			diskFilesToClean.push(fullPath);
		}

		await withFixtureTenant(ORG_ID, async (tx) => {
			await tx.insert(organizations).values({
				id: ORG_ID,
				name: "Batch157 Clinic",
				clinicMode: "small_clinic",
			});
			await tx.insert(users).values([
				{ id: USER_OWNER_MED, organizationId: ORG_ID, fullName: "Owner Med B157", role: "owner", isMedicalWorker: true, canSignMedicalRecords: true, isActive: true },
				{ id: USER_OWNER_NON_MED, organizationId: ORG_ID, fullName: "Owner Investor B157", role: "owner", isMedicalWorker: false, canSignMedicalRecords: false, isActive: true },
				{ id: USER_DOCTOR, organizationId: ORG_ID, fullName: "Doctor B157", role: "doctor", isMedicalWorker: true, canSignMedicalRecords: true, isActive: true },
				{ id: USER_ADMIN, organizationId: ORG_ID, fullName: "Admin B157", role: "administrator", isMedicalWorker: false, canSignMedicalRecords: false, isActive: true },
				{ id: USER_REGISTRAR, organizationId: ORG_ID, fullName: "Registrar B157", role: "registrar", isMedicalWorker: false, canSignMedicalRecords: false, isActive: true },
				{ id: USER_SENIOR_ADMIN, organizationId: ORG_ID, fullName: "Senior Admin B157", role: "senior_admin", isMedicalWorker: false, canSignMedicalRecords: false, isActive: true },
				{ id: USER_CURATOR, organizationId: ORG_ID, fullName: "Curator B157", role: "curator", isMedicalWorker: false, canSignMedicalRecords: false, isActive: true },
				{ id: USER_MANAGER, organizationId: ORG_ID, fullName: "Manager B157", role: "manager", isMedicalWorker: false, canSignMedicalRecords: false, isActive: true },
				{ id: USER_MARKETER, organizationId: ORG_ID, fullName: "Marketer B157", role: "marketer", isMedicalWorker: false, canSignMedicalRecords: false, isActive: true },
				{ id: USER_CALL_CENTER, organizationId: ORG_ID, fullName: "Call Center B157", role: "call_center_operator", isMedicalWorker: false, canSignMedicalRecords: false, isActive: true },
				{ id: USER_NET_CALL_CENTER, organizationId: ORG_ID, fullName: "Network Call Center B157", role: "network_callcenter", isMedicalWorker: false, canSignMedicalRecords: false, isActive: true },
				{ id: USER_ACCOUNTANT, organizationId: ORG_ID, fullName: "Accountant B157", role: "accountant", isMedicalWorker: false, canSignMedicalRecords: false, isActive: true },
				{ id: USER_LAB_TECH, organizationId: ORG_ID, fullName: "Lab Tech B157", role: "lab_technician", isMedicalWorker: false, canSignMedicalRecords: false, isActive: true },
				{ id: USER_DENTAL_TECH, organizationId: ORG_ID, fullName: "Dental Tech B157", role: "dental_technician", isMedicalWorker: false, canSignMedicalRecords: false, isActive: true },
			]);
			await tx.insert(patients).values([
				{ id: ACTIVE_PATIENT_ID, organizationId: ORG_ID, fullName: "Active Patient B157", phone: "+79001570001", status: "active" },
				{ id: ARCHIVED_PATIENT_ID, organizationId: ORG_ID, fullName: "Archived Patient B157", phone: "+79001570002", status: "archived" },
			]);
			await tx.insert(visits).values({
				id: VISIT_ID,
				organizationId: ORG_ID,
				patientId: ACTIVE_PATIENT_ID,
				status: "draft",
			});
			await tx.insert(visitDiaries).values({
				id: DIARY_ID,
				organizationId: ORG_ID,
				visitId: VISIT_ID,
				patientId: ACTIVE_PATIENT_ID,
				doctorId: USER_DOCTOR,
				diagnosisIcd10: "K04.0",
				diagnosisTooth: "36",
				content: "Secret diary B157",
			});
			await tx.insert(attachments).values([
				{
					id: ACTIVE_ADMIN_ATT_ID,
					organizationId: ORG_ID,
					patientId: ACTIVE_PATIENT_ID,
					visitId: null,
					fileName: "passport_scan_active.png",
					mimeType: "image/png",
					storagePath: seedFiles[0],
					sha256: "a".repeat(64),
				},
				{
					id: ACTIVE_VISIT_ATT_ID,
					organizationId: ORG_ID,
					patientId: ACTIVE_PATIENT_ID,
					visitId: VISIT_ID,
					fileName: "intraoral_tooth36_pulpitis.png",
					mimeType: "image/png",
					storagePath: seedFiles[1],
					sha256: "b".repeat(64),
				},
				{
					id: ARCHIVED_ATT_ID,
					organizationId: ORG_ID,
					patientId: ARCHIVED_PATIENT_ID,
					visitId: null,
					fileName: "archived_consent.png",
					mimeType: "image/png",
					storagePath: seedFiles[2],
					sha256: "c".repeat(64),
				},
				{
					id: ORPHAN_ATT_ID,
					organizationId: ORG_ID,
					patientId: null,
					visitId: null,
					fileName: "orphan_doc.png",
					mimeType: "image/png",
					storagePath: seedFiles[3],
					sha256: "d".repeat(64),
				},
			]);
		});

		await withFixtureTenant(FOREIGN_ORG_ID, async (tx) => {
			await tx.insert(organizations).values({
				id: FOREIGN_ORG_ID,
				name: "Batch157 Foreign Clinic",
				clinicMode: "small_clinic",
			});
			await tx.insert(patients).values({
				id: FOREIGN_PATIENT_ID,
				organizationId: FOREIGN_ORG_ID,
				fullName: "Foreign Patient B157",
				status: "active",
			});
			await tx.insert(visits).values({
				id: FOREIGN_VISIT_ID,
				organizationId: FOREIGN_ORG_ID,
				patientId: FOREIGN_PATIENT_ID,
				status: "draft",
			});
			await tx.insert(attachments).values({
				id: FOREIGN_ATT_ID,
				organizationId: FOREIGN_ORG_ID,
				patientId: FOREIGN_PATIENT_ID,
				visitId: FOREIGN_VISIT_ID,
				fileName: "foreign_secret.png",
				mimeType: "image/png",
				storagePath: "foreign_secret.png",
				sha256: "f".repeat(64),
			});
		});

		clinicToken = signToken({ organizationId: ORG_ID }, TEST_AUTH_SECRET, 3600);

		const roleDefs: ReadonlyArray<{
			key: string;
			id: string;
			role: string;
			fullName: string;
			isMedicalWorker: boolean;
			canSignMedicalRecords: boolean;
		}> = [
			{ key: "owner_med", id: USER_OWNER_MED, role: "owner", fullName: "Owner Med B157", isMedicalWorker: true, canSignMedicalRecords: true },
			{ key: "owner_non_medical", id: USER_OWNER_NON_MED, role: "owner", fullName: "Owner Investor B157", isMedicalWorker: false, canSignMedicalRecords: false },
			{ key: "doctor", id: USER_DOCTOR, role: "doctor", fullName: "Doctor B157", isMedicalWorker: true, canSignMedicalRecords: true },
			{ key: "administrator", id: USER_ADMIN, role: "administrator", fullName: "Admin B157", isMedicalWorker: false, canSignMedicalRecords: false },
			{ key: "registrar", id: USER_REGISTRAR, role: "registrar", fullName: "Registrar B157", isMedicalWorker: false, canSignMedicalRecords: false },
			{ key: "senior_admin", id: USER_SENIOR_ADMIN, role: "senior_admin", fullName: "Senior Admin B157", isMedicalWorker: false, canSignMedicalRecords: false },
			{ key: "curator", id: USER_CURATOR, role: "curator", fullName: "Curator B157", isMedicalWorker: false, canSignMedicalRecords: false },
			{ key: "manager", id: USER_MANAGER, role: "manager", fullName: "Manager B157", isMedicalWorker: false, canSignMedicalRecords: false },
			{ key: "marketer", id: USER_MARKETER, role: "marketer", fullName: "Marketer B157", isMedicalWorker: false, canSignMedicalRecords: false },
			{ key: "call_center_operator", id: USER_CALL_CENTER, role: "call_center_operator", fullName: "Call Center B157", isMedicalWorker: false, canSignMedicalRecords: false },
			{ key: "network_callcenter", id: USER_NET_CALL_CENTER, role: "network_callcenter", fullName: "Network Call Center B157", isMedicalWorker: false, canSignMedicalRecords: false },
			{ key: "accountant", id: USER_ACCOUNTANT, role: "accountant", fullName: "Accountant B157", isMedicalWorker: false, canSignMedicalRecords: false },
			{ key: "lab_technician", id: USER_LAB_TECH, role: "lab_technician", fullName: "Lab Tech B157", isMedicalWorker: false, canSignMedicalRecords: false },
			{ key: "dental_technician", id: USER_DENTAL_TECH, role: "dental_technician", fullName: "Dental Tech B157", isMedicalWorker: false, canSignMedicalRecords: false },
		];
		for (const def of roleDefs) {
			const issued = await issueStaffSession({
				organizationId: ORG_ID,
				user: {
					id: def.id,
					fullName: def.fullName,
					role: def.role,
					isMedicalWorker: def.isMedicalWorker,
					canSignMedicalRecords: def.canSignMedicalRecords,
				},
			});
			tokens.set(def.key, issued.staffToken);
		}

		app = Fastify({ logger: false });
		await app.register(multipart, { limits: { fileSize: 25 * 1024 * 1024 } });
		registerMedicalSecrecyPayloadStripping(app);
		await registerFilesRoutes(app);
		await app.ready();
	});

	after(async () => {
		await app?.close();
		invalidateStaffSessionCache();
		for (const filePath of diskFilesToClean) {
			await fs.rm(filePath, { force: true }).catch(() => undefined);
		}
		await purgeFixtureOrganizations([ORG_ID, FOREIGN_ORG_ID]);
		for (const key of Object.keys(process.env)) {
			if (!(key in originalEnv)) delete process.env[key];
		}
		Object.assign(process.env, originalEnv);
		resetAuthSecretCacheForTests();
		resetKeyRingCacheForTests();
	});

	test("1. Live PG18 FORCE RLS under NOSUPERUSER NOBYPASSRLS isolates attachments/patients/visits", async () => {
		const counts = await withTxLocalRlsTesterRole(
			{
				tenantId: ORG_ID,
				selectTables: ["attachments", "patients", "visits"],
			},
			async (tx) => {
				const ownAtt = await tx
					.select({ id: attachments.id })
					.from(attachments)
					.where(eq(attachments.id, ACTIVE_ADMIN_ATT_ID));
				const foreignAtt = await tx
					.select({ id: attachments.id })
					.from(attachments)
					.where(eq(attachments.id, FOREIGN_ATT_ID));
				const foreignPat = await tx
					.select({ id: patients.id })
					.from(patients)
					.where(eq(patients.id, FOREIGN_PATIENT_ID));
				const foreignVisit = await tx
					.select({ id: visits.id })
					.from(visits)
					.where(eq(visits.id, FOREIGN_VISIT_ID));
				return {
					ownAtt: ownAtt.length,
					foreignAtt: foreignAtt.length,
					foreignPat: foreignPat.length,
					foreignVisit: foreignVisit.length,
				};
			},
		);

		assert.deepEqual(counts, {
			ownAtt: 1,
			foreignAtt: 0,
			foreignPat: 0,
			foreignVisit: 0,
		});
	});

	test("2. GET /api/patients/:patientId/attachments blocks non-doc roles, hides visit attachments from front-desk/owner_non_medical, allows clinical full list", async () => {
		for (const deniedRole of [
			"marketer",
			"call_center_operator",
			"network_callcenter",
			"accountant",
			"lab_technician",
			"dental_technician",
		] as const) {
			const res = await app.inject({
				method: "GET",
				url: `/api/patients/${ACTIVE_PATIENT_ID}/attachments`,
				headers: authHeaders(deniedRole),
			});
			assert.equal(res.statusCode, 403, `${deniedRole} active GET expected 403, got ${res.statusCode} ${res.body}`);
			const err = errorSchema.parse(JSON.parse(res.body));
			assert.equal(err.error, "PermissionDenied");
			assert.equal(err.permission, "patients.attachments.read");

			const archRes = await app.inject({
				method: "GET",
				url: `/api/patients/${ARCHIVED_PATIENT_ID}/attachments`,
				headers: authHeaders(deniedRole),
			});
			assert.equal(archRes.statusCode, 403, `${deniedRole} archived GET expected 403`);
			assert.equal(errorSchema.parse(JSON.parse(archRes.body)).permission, "patients.archived.attachments");
		}

		// Bare clinic_token without staffToken -> 401 StaffAuthRequired on active & archived
		const bareActive = await app.inject({
			method: "GET",
			url: `/api/patients/${ACTIVE_PATIENT_ID}/attachments`,
			headers: { [CLINIC_TOKEN_HEADER]: clinicToken },
		});
		assert.equal(bareActive.statusCode, 401);
		assert.equal(errorSchema.parse(JSON.parse(bareActive.body)).error, "StaffAuthRequired");

		// Front-desk, curator, manager & owner_non_medical see ONLY non-visit administrative scans on active card
		for (const opsRole of [
			"administrator",
			"registrar",
			"senior_admin",
			"curator",
			"manager",
			"owner_non_medical",
		] as const) {
			const res = await app.inject({
				method: "GET",
				url: `/api/patients/${ACTIVE_PATIENT_ID}/attachments`,
				headers: authHeaders(opsRole),
			});
			assert.equal(res.statusCode, 200, `${opsRole} active GET expected 200, got ${res.statusCode} ${res.body}`);
			const parsed = fileListSchema.parse(JSON.parse(res.body));
			assert.equal(parsed.files.length, 1, `${opsRole} must NOT see visit-linked clinical attachments`);
			assert.equal(parsed.files[0]?.id, ACTIVE_ADMIN_ATT_ID);

			const archRes = await app.inject({
				method: "GET",
				url: `/api/patients/${ARCHIVED_PATIENT_ID}/attachments`,
				headers: authHeaders(opsRole),
			});
			assert.equal(archRes.statusCode, 403, `${opsRole} archived GET expected 403`);
			assert.equal(errorSchema.parse(JSON.parse(archRes.body)).permission, "patients.archived.attachments");
		}

		// Clinical roles see both admin doc & visit clinical attachment on active, and archived doc on archived
		for (const clinRole of ["doctor", "owner_med"] as const) {
			const activeRes = await app.inject({
				method: "GET",
				url: `/api/patients/${ACTIVE_PATIENT_ID}/attachments`,
				headers: authHeaders(clinRole),
			});
			assert.equal(activeRes.statusCode, 200);
			const activeFiles = fileListSchema.parse(JSON.parse(activeRes.body)).files;
			assert.equal(activeFiles.length, 2, `${clinRole} must see both admin and visit attachments`);

			const archRes = await app.inject({
				method: "GET",
				url: `/api/patients/${ARCHIVED_PATIENT_ID}/attachments`,
				headers: authHeaders(clinRole),
			});
			assert.equal(archRes.statusCode, 200);
			assert.equal(fileListSchema.parse(JSON.parse(archRes.body)).files.length, 1);
		}

		// Foreign tenant -> 404
		const foreignRes = await app.inject({
			method: "GET",
			url: `/api/patients/${FOREIGN_PATIENT_ID}/attachments`,
			headers: authHeaders("owner_med"),
		});
		assert.equal(foreignRes.statusCode, 404);
	});

	test("3. POST /api/patients/:patientId/attachments (+ /api/files alias) gates call_center/marketer/accountant/lab & allows reception/owner_non_medical on active only", async () => {
		const beforeCount = await withFixtureTenant(ORG_ID, async (tx) =>
			(await tx.select({ id: attachments.id }).from(attachments).where(eq(attachments.organizationId, ORG_ID))).length,
		);

		for (const url of [
			`/api/patients/${ACTIVE_PATIENT_ID}/attachments`,
			`/api/files/patients/${ACTIVE_PATIENT_ID}/attachments`,
		]) {
			for (const deniedRole of [
				"call_center_operator",
				"network_callcenter",
				"marketer",
				"accountant",
				"lab_technician",
				"dental_technician",
			] as const) {
				const mp = buildPngMultipart(`denied_${deniedRole}.png`);
				const res = await app.inject({
					method: "POST",
					url,
					headers: authHeaders(deniedRole, { "content-type": mp.contentType }),
					payload: mp.payload,
				});
				assert.equal(res.statusCode, 403, `${deniedRole} POST ${url} expected 403, got ${res.statusCode} ${res.body}`);
				const err = errorSchema.parse(JSON.parse(res.body));
				assert.equal(err.error, "PermissionDenied");
			}
		}

		const afterDeniedCount = await withFixtureTenant(ORG_ID, async (tx) =>
			(await tx.select({ id: attachments.id }).from(attachments).where(eq(attachments.organizationId, ORG_ID))).length,
		);
		assert.equal(afterDeniedCount, beforeCount, "Denied uploads MUST NOT persist rows");

		// Front-desk & owner_non_medical upload succeeds on active, fails 403 on archived
		for (const opsRole of ["administrator", "registrar", "owner_non_medical"] as const) {
			const mp = buildPngMultipart(`active_${opsRole}.png`);
			const okRes = await app.inject({
				method: "POST",
				url: `/api/patients/${ACTIVE_PATIENT_ID}/attachments`,
				headers: authHeaders(opsRole, { "content-type": mp.contentType }),
				payload: mp.payload,
			});
			assert.equal(okRes.statusCode, 201, `${opsRole} active POST expected 201, got ${okRes.statusCode} ${okRes.body}`);
			const parsed = uploadResponseSchema.parse(JSON.parse(okRes.body));
			await trackUploadedFileFromResponse(parsed.file.id);

			const archMp = buildPngMultipart(`arch_${opsRole}.png`);
			const archRes = await app.inject({
				method: "POST",
				url: `/api/patients/${ARCHIVED_PATIENT_ID}/attachments`,
				headers: authHeaders(opsRole, { "content-type": archMp.contentType }),
				payload: archMp.payload,
			});
			assert.equal(archRes.statusCode, 403, `${opsRole} archived POST expected 403`);
			assert.equal(errorSchema.parse(JSON.parse(archRes.body)).permission, "patients.archived.attachments");
		}

		// Foreign tenant upload -> 404
		const foreignMp = buildPngMultipart("foreign.png");
		const foreignRes = await app.inject({
			method: "POST",
			url: `/api/patients/${FOREIGN_PATIENT_ID}/attachments`,
			headers: authHeaders("owner_med", { "content-type": foreignMp.contentType }),
			payload: foreignMp.payload,
		});
		assert.equal(foreignRes.statusCode, 404);
	});

	test("4. GET /api/attachments/:attachmentId/download blocks non-doc roles on active/orphan docs, blocks front-desk/owner_non_medical on visit/archived, audits without ICD-10 leak on admin doc", async () => {
		for (const deniedRole of [
			"marketer",
			"call_center_operator",
			"network_callcenter",
			"accountant",
			"lab_technician",
			"dental_technician",
		] as const) {
			for (const attId of [ACTIVE_ADMIN_ATT_ID, ORPHAN_ATT_ID]) {
				const res = await app.inject({
					method: "GET",
					url: `/api/attachments/${attId}/download`,
					headers: authHeaders(deniedRole),
				});
				assert.equal(res.statusCode, 403, `${deniedRole} download ${attId} expected 403, got ${res.statusCode}`);
				assert.equal(errorSchema.parse(JSON.parse(res.body)).permission, "patients.attachments.download");
			}
		}

		// Bare clinic_token denied on existing active & orphan attachments (401 StaffAuthRequired)
		for (const attId of [ACTIVE_ADMIN_ATT_ID, ORPHAN_ATT_ID]) {
			const res = await app.inject({
				method: "GET",
				url: `/api/attachments/${attId}/download`,
				headers: { [CLINIC_TOKEN_HEADER]: clinicToken },
			});
			assert.equal(res.statusCode, 401);
			assert.equal(errorSchema.parse(JSON.parse(res.body)).error, "StaffAuthRequired");
		}

		// administrator & owner_non_medical can download active admin doc (200), blocked on visit & archived (403)
		for (const opsRole of ["administrator", "owner_non_medical"] as const) {
			const okRes = await app.inject({
				method: "GET",
				url: `/api/attachments/${ACTIVE_ADMIN_ATT_ID}/download`,
				headers: authHeaders(opsRole),
			});
			assert.equal(okRes.statusCode, 200, `${opsRole} active download expected 200, got ${okRes.statusCode}`);
			assert.ok(okRes.rawPayload.equals(VALID_PNG_BYTES));

			const visitRes = await app.inject({
				method: "GET",
				url: `/api/attachments/${ACTIVE_VISIT_ATT_ID}/download`,
				headers: authHeaders(opsRole),
			});
			assert.equal(visitRes.statusCode, 403);
			assert.equal(errorSchema.parse(JSON.parse(visitRes.body)).permission, "clinical.attachment.download");

			const archRes = await app.inject({
				method: "GET",
				url: `/api/attachments/${ARCHIVED_ATT_ID}/download`,
				headers: authHeaders(opsRole),
			});
			assert.equal(archRes.statusCode, 403);
			assert.equal(errorSchema.parse(JSON.parse(archRes.body)).permission, "patients.archived.attachment.download");
		}

		// Doctor downloads visit photo & archived doc (200)
		for (const attId of [ACTIVE_VISIT_ATT_ID, ARCHIVED_ATT_ID]) {
			const res = await app.inject({
				method: "GET",
				url: `/api/attachments/${attId}/download`,
				headers: authHeaders("doctor"),
			});
			assert.equal(res.statusCode, 200);
			assert.ok(res.rawPayload.equals(VALID_PNG_BYTES));
		}

		// Foreign attachment -> 404
		const foreignRes = await app.inject({
			method: "GET",
			url: `/api/attachments/${FOREIGN_ATT_ID}/download`,
			headers: authHeaders("owner_med"),
		});
		assert.equal(foreignRes.statusCode, 404);

		// Audit check: DOWNLOAD_PATIENT_ATTACHMENT must NOT carry K04.0 diagnosis!
		const adminDownloads = await withFixtureTenant(ORG_ID, (tx) =>
			tx
				.select({ action: auditEvents.action, reason: auditEvents.reason })
				.from(auditEvents)
				.where(
					and(
						eq(auditEvents.organizationId, ORG_ID),
						eq(auditEvents.action, "DOWNLOAD_PATIENT_ATTACHMENT"),
					),
				),
		);
		assert.ok(adminDownloads.length >= 2, "Expected DOWNLOAD_PATIENT_ATTACHMENT audit rows");
		for (const row of adminDownloads) {
			assert.equal(row.reason?.includes("K04.0") ?? false, false, "Admin doc audit MUST NOT leak ICD-10 K04.0");
		}
	});

	test("5. GET & POST /api/files/visits/:visitId/attachments block owner_non_medical (403) and audit doctor uploads", async () => {
		const beforeCount = await withFixtureTenant(ORG_ID, async (tx) =>
			(await tx.select({ id: attachments.id }).from(attachments).where(eq(attachments.visitId, VISIT_ID))).length,
		);

		const getDenied = await app.inject({
			method: "GET",
			url: `/api/files/visits/${VISIT_ID}/attachments`,
			headers: authHeaders("owner_non_medical"),
		});
		assert.equal(getDenied.statusCode, 403);
		assert.equal(errorSchema.parse(JSON.parse(getDenied.body)).permission, "clinical.visit.attachments.read");

		const deniedMp = buildPngMultipart("owner_non_med_visit.png");
		const postDenied = await app.inject({
			method: "POST",
			url: `/api/files/visits/${VISIT_ID}/attachments`,
			headers: authHeaders("owner_non_medical", { "content-type": deniedMp.contentType }),
			payload: deniedMp.payload,
		});
		assert.equal(postDenied.statusCode, 403, `owner_non_medical POST visit attachment expected 403, got ${postDenied.statusCode} ${postDenied.body}`);
		assert.equal(errorSchema.parse(JSON.parse(postDenied.body)).permission, "clinical.visit.attachments.write");

		const afterDeniedCount = await withFixtureTenant(ORG_ID, async (tx) =>
			(await tx.select({ id: attachments.id }).from(attachments).where(eq(attachments.visitId, VISIT_ID))).length,
		);
		assert.equal(afterDeniedCount, beforeCount, "owner_non_medical MUST NOT insert visit attachment");

		// Medical owner and doctor succeed
		for (const clinRole of ["doctor", "owner_med"] as const) {
			const getOk = await app.inject({
				method: "GET",
				url: `/api/files/visits/${VISIT_ID}/attachments`,
				headers: authHeaders(clinRole),
			});
			assert.equal(getOk.statusCode, 200);

			const mp = buildPngMultipart(`visit_ok_${clinRole}.png`);
			const postOk = await app.inject({
				method: "POST",
				url: `/api/files/visits/${VISIT_ID}/attachments`,
				headers: authHeaders(clinRole, { "content-type": mp.contentType }),
				payload: mp.payload,
			});
			assert.equal(postOk.statusCode, 201, `${clinRole} POST visit attachment expected 201, got ${postOk.statusCode} ${postOk.body}`);
			const parsed = uploadResponseSchema.parse(JSON.parse(postOk.body));
			await trackUploadedFileFromResponse(parsed.file.id);
		}

		// Audit row recorded for UPLOAD_VISIT_ATTACHMENT
		const uploadAudits = await withFixtureTenant(ORG_ID, (tx) =>
			tx
				.select({ id: auditEvents.id })
				.from(auditEvents)
				.where(
					and(
						eq(auditEvents.organizationId, ORG_ID),
						eq(auditEvents.action, "UPLOAD_VISIT_ATTACHMENT"),
					),
				),
		);
		assert.ok(uploadAudits.length >= 2, "Expected UPLOAD_VISIT_ATTACHMENT audit rows for doctor & owner_med");

		// Foreign tenant visit blocked
		const foreignGet = await app.inject({
			method: "GET",
			url: `/api/files/visits/${FOREIGN_VISIT_ID}/attachments`,
			headers: authHeaders("owner_med"),
		});
		assert.equal(foreignGet.statusCode, 404);

		const foreignMp = buildPngMultipart("foreign_visit.png");
		const foreignPost = await app.inject({
			method: "POST",
			url: `/api/files/visits/${FOREIGN_VISIT_ID}/attachments`,
			headers: authHeaders("owner_med", { "content-type": foreignMp.contentType }),
			payload: foreignMp.payload,
		});
		assert.equal(foreignPost.statusCode, 403);
	});
});
