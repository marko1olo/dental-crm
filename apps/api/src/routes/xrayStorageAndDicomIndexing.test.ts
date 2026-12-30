import assert from "node:assert";
import { existsSync, promises as fs } from "node:fs";
import { after, before, describe, it } from "node:test";
import { and, eq } from "drizzle-orm";
import { db } from "../db/client.js";
import {
	imagingInstances,
	imagingStudies,
	organizations,
	patients,
	users,
	xrayScans,
} from "../db/schema.js";
import { LocalPacsStorageService } from "../services/imaging/localPacsStorageService.js";
import { registerStudiesRoutes } from "./imaging/studiesRoutes.js";
import { scanToResponse } from "./xraySchemas.js";
import { signToken } from "../utils/cryptoHelper.js";
import { authTokenSecret } from "../security/authSecret.js";
import {
	CLINIC_TOKEN_HEADER,
	invalidateStaffSessionCache,
	STAFF_TOKEN_HEADER,
} from "../security/identity.js";
import { issueStaffSession } from "../security/staffSessionService.js";
import {
	fixtureUuid,
	withFixtureTenant,
	purgeFixtureOrganizations,
} from "../tests/support/fixtureOrganizations.js";
import { withTxLocalRlsTesterRole } from "../tests/support/rlsTesterRole.js";
import { createTenantTestApp } from "../tests/support/tenantTestApp.js";

const TINY_PNG_BASE64 =
	"iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";
const TINY_PNG_DATA_URI = `data:image/png;base64,${TINY_PNG_BASE64}`;
const TINY_PNG_BUFFER = Buffer.from(TINY_PNG_BASE64, "base64");

async function readBinaryArtifact(location: string): Promise<Buffer> {
	return fs.readFile(location);
}

describe("МАНДАТ 8l: Редтим-аудит схемы БД радиологии и PACS (6G Live SUT)", () => {
	it("1.1 Таблица imaging_studies содержит поле doctorId (nullable FK на users) и нужные индексы", () => {
		assert.ok(imagingStudies.doctorId, "imagingStudies.doctorId должно быть объявлено");
		assert.strictEqual(imagingStudies.doctorId.name, "doctor_id");
		assert.ok(imagingStudies.dicomStudyUid, "imagingStudies.dicomStudyUid должно существовать");
		assert.ok(imagingStudies.createdAt, "imagingStudies.createdAt должно существовать");
		assert.ok(imagingStudies.patientId, "imagingStudies.patientId должно существовать");
	});

	it("1.2 Таблица imaging_instances доработана для послойной индексации DICOM срезов", () => {
		assert.strictEqual(imagingInstances.sopInstanceUid.name, "sop_instance_uid");
		assert.strictEqual(imagingInstances.seriesId.name, "series_id");
		assert.strictEqual(imagingInstances.instanceNumber.name, "instance_number");
		assert.strictEqual(imagingInstances.sliceLocation.name, "slice_location");
		assert.strictEqual(imagingInstances.storageKey.name, "storage_key");
		assert.strictEqual(imagingInstances.fileSizeBytes.name, "file_size_bytes");
		assert.strictEqual(imagingInstances.windowCenter.name, "window_center");
		assert.strictEqual(imagingInstances.windowWidth.name, "window_width");
		assert.strictEqual(imagingInstances.rows.name, "rows");
		assert.strictEqual(imagingInstances.cols.name, "cols");
		assert.ok(imagingInstances.dicomSopInstanceUid, "dicomSopInstanceUid сохранено");
		assert.ok(imagingInstances.storagePath, "storagePath сохранено");
		assert.ok(imagingInstances.columns, "columns сохранено");
	});

	it("1.3 Таблица xray_scans содержит поля для объектного хранилища без base64", () => {
		assert.ok(xrayScans.storagePath, "storagePath должно существовать");
		assert.strictEqual(xrayScans.fileUrl.name, "file_url");
		assert.strictEqual(xrayScans.fileSizeBytes.name, "file_size_bytes");
		assert.strictEqual(xrayScans.sha256.name, "sha256");
	});
});

const NAMESPACE = "xrayPacsAudit";
const TEST_ORG_ID = fixtureUuid(NAMESPACE, 1);
const TEST_DOCTOR_ID = fixtureUuid(NAMESPACE, 2);
const TEST_PATIENT_ID = fixtureUuid(NAMESPACE, 3);
const LEGACY_SCAN_ID = fixtureUuid(NAMESPACE, 4);
const OTHER_ORG_ID = fixtureUuid(NAMESPACE, 5);
const OTHER_DOCTOR_ID = fixtureUuid(NAMESPACE, 6);
const OTHER_OWNER_ID = fixtureUuid(NAMESPACE, 7);

describe("МАНДАТ 8l: Ликвидация хранения base64 в PostgreSQL и файловый движок PACS", () => {
	const createdTestFiles: string[] = [];
	let app: ReturnType<typeof createTenantTestApp>;
	let createdScanId: string | null = null;
	let authHeaders: Record<string, string> = {};
	let otherAuthHeaders: Record<string, string> = {};
	let otherOwnerHeaders: Record<string, string> = {};
	const savedEnv = {
		AUTH_TOKEN_SECRET: process.env.AUTH_TOKEN_SECRET,
		DENTE_CLINICAL_ALLOW_UNGUARDED_MUTATIONS:
			process.env.DENTE_CLINICAL_ALLOW_UNGUARDED_MUTATIONS,
		DENTE_CLINICAL_ALLOW_UNGUARDED_READS:
			process.env.DENTE_CLINICAL_ALLOW_UNGUARDED_READS,
		DENTE_DEV_ALLOW_HEADER_ORG: process.env.DENTE_DEV_ALLOW_HEADER_ORG,
		NODE_ENV: process.env.NODE_ENV,
	};

	before(async () => {
		process.env.NODE_ENV = "test";
		process.env.DENTE_DEV_ALLOW_HEADER_ORG = "0";
		process.env.DENTE_CLINICAL_ALLOW_UNGUARDED_MUTATIONS = "0";
		process.env.DENTE_CLINICAL_ALLOW_UNGUARDED_READS = "0";
		process.env.AUTH_TOKEN_SECRET ??= "test-auth-token-secret";

		await purgeFixtureOrganizations([TEST_ORG_ID, OTHER_ORG_ID]);

		await withFixtureTenant(TEST_ORG_ID, async () => {
			await db
				.insert(organizations)
				.values({
					id: TEST_ORG_ID,
					name: "Клиника Рентгенологии Mandate 8l",
				})
				.onConflictDoNothing();

			await db
				.insert(users)
				.values([
					{
						id: TEST_DOCTOR_ID,
						organizationId: TEST_ORG_ID,
						fullName: "Врач Стоматолог В.С.",
						role: "doctor",
						isActive: true,
					},
				])
				.onConflictDoNothing();

			await db
				.insert(patients)
				.values({
					id: TEST_PATIENT_ID,
					organizationId: TEST_ORG_ID,
					fullName: "Рентгенов Тест Тестович",
					birthDate: "1980-01-01",
					phone: "+79998887766",
					status: "active",
				})
				.onConflictDoNothing();
		});

		await withFixtureTenant(OTHER_ORG_ID, async () => {
			await db
				.insert(organizations)
				.values({
					id: OTHER_ORG_ID,
					name: "Соседняя Клиника Рентгенологии Mandate 8l",
				})
				.onConflictDoNothing();

			await db
				.insert(users)
				.values([
					{
						id: OTHER_DOCTOR_ID,
						organizationId: OTHER_ORG_ID,
						fullName: "Врач Соседней Клиники",
						role: "doctor",
						isActive: true,
					},
					{
						id: OTHER_OWNER_ID,
						organizationId: OTHER_ORG_ID,
						fullName: "Владелец Соседней Клиники",
						role: "owner",
						isActive: true,
					},
				])
				.onConflictDoNothing();
		});

		const secret = authTokenSecret();
		const sessionA = await issueStaffSession({
			organizationId: TEST_ORG_ID,
			user: {
				id: TEST_DOCTOR_ID,
				role: "doctor",
				fullName: "Врач Стоматолог В.С.",
			},
		});
		const sessionB = await issueStaffSession({
			organizationId: OTHER_ORG_ID,
			user: {
				id: OTHER_DOCTOR_ID,
				role: "doctor",
				fullName: "Врач Соседней Клиники",
			},
		});
		const sessionOwnerB = await issueStaffSession({
			organizationId: OTHER_ORG_ID,
			user: {
				id: OTHER_OWNER_ID,
				role: "owner",
				fullName: "Владелец Соседней Клиники",
			},
		});
		const otherClinicToken = signToken({ organizationId: OTHER_ORG_ID }, secret, 3600);
		authHeaders = {
			[CLINIC_TOKEN_HEADER]: signToken({ organizationId: TEST_ORG_ID }, secret, 3600),
			[STAFF_TOKEN_HEADER]: sessionA.staffToken,
		};
		otherAuthHeaders = {
			[CLINIC_TOKEN_HEADER]: otherClinicToken,
			[STAFF_TOKEN_HEADER]: sessionB.staffToken,
		};
		otherOwnerHeaders = {
			[CLINIC_TOKEN_HEADER]: otherClinicToken,
			[STAFF_TOKEN_HEADER]: sessionOwnerB.staffToken,
		};

		app = createTenantTestApp();
		await registerStudiesRoutes(app);
		await app.ready();
	});

	after(async () => {
		invalidateStaffSessionCache(TEST_DOCTOR_ID, TEST_ORG_ID);
		invalidateStaffSessionCache(OTHER_DOCTOR_ID, OTHER_ORG_ID);
		invalidateStaffSessionCache(OTHER_OWNER_ID, OTHER_ORG_ID);
		for (const artifact of createdTestFiles) {
			try {
				if (existsSync(artifact)) {
					await fs.unlink(artifact);
				}
			} catch (err) {
				console.warn("[xrayStorageAndDicomIndexing.test] cleanup failed:", err);
			}
		}
		await purgeFixtureOrganizations([TEST_ORG_ID, OTHER_ORG_ID]);
		await app?.close();
		for (const [k, v] of Object.entries(savedEnv)) {
			if (v === undefined) Reflect.deleteProperty(process.env, k);
			else process.env[k] = v;
		}
	});

	it("2.1 LocalPacsStorageService.storeXrayScanFile сохраняет бинарный буфер на диск в изолированный каталог организации", async () => {
		const stored = await LocalPacsStorageService.storeXrayScanFile(
			TEST_ORG_ID,
			"periapical_46.png",
			TINY_PNG_BUFFER,
			"image/png",
		);

		createdTestFiles.push(stored.storagePath);

		assert.strictEqual(existsSync(stored.storagePath), true, "Файл должен физически существовать на диске");
		assert.strictEqual(stored.fileSizeBytes, TINY_PNG_BUFFER.length);
		assert.strictEqual(stored.storagePath.includes(TEST_ORG_ID), true, "Путь должен содержать ID организации");
		assert.strictEqual(typeof stored.sha256, "string");
		assert.strictEqual(stored.sha256.length, 64);

		const diskContent = await readBinaryArtifact(stored.storagePath);
		assert.deepStrictEqual(diskContent, TINY_PNG_BUFFER);
	});

	it("2.2 POST /api/imaging/studies НЕ сохраняет base64 в PostgreSQL, а пишет storagePath на диск", async () => {
		const response = await app.inject({
			method: "POST",
			url: "/api/imaging/studies",
			headers: authHeaders,
			payload: {
				patientId: TEST_PATIENT_ID,
				imageBase64: TINY_PNG_DATA_URI,
				title: "tooth_36_xray.png",
				toothCode: "36",
				kind: "periapical",
				sourceKind: "sensor_bridge",
				sourceName: "Визиограф",
			},
		});

		assert.strictEqual(response.statusCode, 201, response.body);
		const body = JSON.parse(response.body) as { id: string; previewUrl: string; viewerUrl: string; storagePath: string };
		assert.ok(body.id, "Ответ должен содержать ID созданного снимка");
		createdScanId = body.id;

		const [savedRow] = await withFixtureTenant(TEST_ORG_ID, async () => {
			return db
				.select()
				.from(xrayScans)
				.where(eq(xrayScans.id, body.id))
				.limit(1);
		});

		assert.ok(savedRow, "Строка снимка обязана существовать в PostgreSQL");
		assert.strictEqual(savedRow.imageDataUri, null);
		assert.ok(typeof savedRow.storagePath === "string" && savedRow.storagePath.length > 0);
		assert.strictEqual(existsSync(savedRow.storagePath), true);
		createdTestFiles.push(savedRow.storagePath);

		assert.strictEqual(body.previewUrl, `/api/imaging/studies/${body.id}/file`);
		assert.strictEqual(body.viewerUrl, `/api/imaging/studies/${body.id}/file`);
		assert.strictEqual(body.storagePath, savedRow.storagePath);
	});

	it("2.3 GET /api/imaging/studies/:id/file отдает бинарный файл напрямую с диска", async () => {
		assert.ok(createdScanId, "Scan ID должен быть создан в тесте 2.2");

		const response = await app.inject({
			method: "GET",
			url: `/api/imaging/studies/${createdScanId}/file`,
			headers: authHeaders,
		});

		assert.strictEqual(response.statusCode, 200);
		assert.strictEqual(response.headers["content-type"], "image/png");
		assert.strictEqual(Number(response.headers["content-length"]), TINY_PNG_BUFFER.length);
		assert.deepStrictEqual(response.rawPayload, TINY_PNG_BUFFER);
	});

	it("2.4 Обратная совместимость: старые записи с imageDataUri в базе отдаются без сбоев", async () => {
		await withFixtureTenant(TEST_ORG_ID, async () => {
			await db
				.insert(xrayScans)
				.values({
					id: LEGACY_SCAN_ID,
					organizationId: TEST_ORG_ID,
					patientId: TEST_PATIENT_ID,
					imageDataUri: TINY_PNG_DATA_URI,
					storagePath: null,
					fileUrl: null,
					originalFilename: "legacy_xray.png",
					mimeType: "image/png",
					kind: "periapical",
					toothCode: "11",
					status: "done",
				})
				.onConflictDoNothing();
		});

		const response = await app.inject({
			method: "GET",
			url: `/api/imaging/studies/${LEGACY_SCAN_ID}/file`,
			headers: authHeaders,
		});

		assert.strictEqual(response.statusCode, 200);
		assert.strictEqual(response.headers["content-type"], "image/png");
		assert.deepStrictEqual(response.rawPayload, TINY_PNG_BUFFER);
	});

	it("2.5 GET /api/imaging/studies/:id возвращает previewUrl/storagePath и поток с диска", async () => {
		assert.ok(createdScanId, "Scan ID должен быть создан в тесте 2.2");

		const response = await app.inject({
			method: "GET",
			url: `/api/imaging/studies/${createdScanId}`,
			headers: authHeaders,
		});

		assert.strictEqual(response.statusCode, 200);
		const body = JSON.parse(response.body) as { previewUrl: string; viewerUrl: string; storagePath: string };

		assert.strictEqual(body.previewUrl, `/api/imaging/studies/${createdScanId}/file`);
		assert.strictEqual(body.viewerUrl, `/api/imaging/studies/${createdScanId}/file`);
		assert.ok(typeof body.storagePath === "string" && body.storagePath.length > 0);

		const fileRes = await app.inject({
			method: "GET",
			url: body.previewUrl,
			headers: authHeaders,
		});
		assert.strictEqual(fileRes.statusCode, 200);
		assert.deepStrictEqual(fileRes.rawPayload, TINY_PNG_BUFFER);
	});

	it("2.6 scanToResponse включает fileUrl (/api/imaging/studies/:id/file) и storagePath", () => {
		const dummyScan = {
			id: "999e4567-e89b-12d3-a456-426614174000",
			organizationId: TEST_ORG_ID,
			patientId: TEST_PATIENT_ID,
			visitId: null,
			imageDataUri: null,
			storagePath: "C:\\pacs\\scan.jpg",
			originalFilename: "scan.jpg",
			mimeType: "image/jpeg",
			kind: "bitewing",
			toothCode: "16",
			status: "done",
			aiReport: null,
			aiSummary: null,
			aiToothStates: null,
			aiModelName: null,
			aiAnalyzedAt: null,
			aiError: null,
			notes: null,
			sha256: null,
			fileSizeBytes: 1024n,
			fileUrl: null,
			capturedAt: new Date("2026-05-01T10:00:00Z"),
			createdAt: new Date("2026-05-01T10:00:00Z"),
			updatedAt: new Date("2026-05-01T10:00:00Z"),
		};

		const res = scanToResponse(dummyScan, false);
		assert.strictEqual(res.fileUrl, `/api/imaging/studies/999e4567-e89b-12d3-a456-426614174000/file`);
		assert.strictEqual(res.storagePath, "C:\\pacs\\scan.jpg");
		assert.strictEqual(res.hasImage, true);
	});

	it("2.7 FORCE RLS и подмена x-organization-id не позволяют читать, изменять, удалять или создавать снимки чужой клиники", async () => {
		assert.ok(createdScanId, "Scan ID должен быть создан в тесте 2.2");

		const unauthSpoofHeaders = {
			"x-organization-id": TEST_ORG_ID,
			organizationid: TEST_ORG_ID,
		};
		const unauthRead = await app.inject({
			method: "GET",
			url: `/api/imaging/studies/${createdScanId}`,
			headers: unauthSpoofHeaders,
		});
		assert.strictEqual(unauthRead.statusCode, 401, unauthRead.body);

		const unauthFile = await app.inject({
			method: "GET",
			url: `/api/imaging/studies/${createdScanId}/file`,
			headers: unauthSpoofHeaders,
		});
		assert.strictEqual(unauthFile.statusCode, 401, unauthFile.body);

		const unauthCreate = await app.inject({
			method: "POST",
			url: "/api/imaging/studies",
			headers: unauthSpoofHeaders,
			payload: {
				patientId: TEST_PATIENT_ID,
				imageBase64: TINY_PNG_DATA_URI,
				title: "spoof_unauth.png",
				toothCode: "36",
				kind: "periapical",
				sourceKind: "sensor_bridge",
				sourceName: "Визиограф",
			},
		});
		assert.strictEqual(unauthCreate.statusCode, 401, unauthCreate.body);

		const spoofHeaders = {
			...otherAuthHeaders,
			"x-organization-id": TEST_ORG_ID,
			organizationid: TEST_ORG_ID,
		};

		const spoofList = await app.inject({
			method: "GET",
			url: "/api/imaging/studies",
			headers: spoofHeaders,
		});
		assert.strictEqual(spoofList.statusCode, 200, spoofList.body);
		assert.strictEqual(spoofList.body.includes(createdScanId), false);
		assert.strictEqual(spoofList.body.includes(LEGACY_SCAN_ID), false);
		assert.strictEqual(spoofList.body.includes(TEST_ORG_ID), false);

		const spoofRead = await app.inject({
			method: "GET",
			url: `/api/imaging/studies/${createdScanId}`,
			headers: spoofHeaders,
		});
		assert.strictEqual(spoofRead.statusCode, 404, spoofRead.body);

		const spoofFile = await app.inject({
			method: "GET",
			url: `/api/imaging/studies/${createdScanId}/file`,
			headers: spoofHeaders,
		});
		assert.strictEqual(spoofFile.statusCode, 404, spoofFile.body);

		const spoofPatch = await app.inject({
			method: "PATCH",
			url: `/api/imaging/studies/${createdScanId}`,
			headers: spoofHeaders,
			payload: { title: "spoofed_title.png" },
		});
		assert.strictEqual(spoofPatch.statusCode, 404, spoofPatch.body);

		const spoofDeleteDoctor = await app.inject({
			method: "DELETE",
			url: `/api/imaging/studies/${createdScanId}`,
			headers: spoofHeaders,
		});
		assert.strictEqual(spoofDeleteDoctor.statusCode, 403, spoofDeleteDoctor.body);

		const spoofDeleteOwner = await app.inject({
			method: "DELETE",
			url: `/api/imaging/studies/${createdScanId}`,
			headers: {
				...otherOwnerHeaders,
				"x-organization-id": TEST_ORG_ID,
				organizationid: TEST_ORG_ID,
			},
		});
		assert.strictEqual(spoofDeleteOwner.statusCode, 404, spoofDeleteOwner.body);

		const spoofCreate = await app.inject({
			method: "POST",
			url: "/api/imaging/studies",
			headers: spoofHeaders,
			payload: {
				patientId: TEST_PATIENT_ID,
				imageBase64: TINY_PNG_DATA_URI,
				title: "spoof_cross_tenant.png",
				toothCode: "36",
				kind: "periapical",
				sourceKind: "sensor_bridge",
				sourceName: "Визиограф",
			},
		});
		if (spoofCreate.statusCode === 201) {
			const parsed = JSON.parse(spoofCreate.body) as { storagePath?: unknown };
			if (typeof parsed.storagePath === "string" && parsed.storagePath.length > 0) {
				createdTestFiles.push(parsed.storagePath);
			}
		}
		assert.strictEqual(spoofCreate.statusCode, 404, spoofCreate.body);

		await withTxLocalRlsTesterRole(
			{ tenantId: OTHER_ORG_ID, selectTables: ["xray_scans", "imaging_studies"] },
			async (tx) => {
				const leakedScans = await tx
					.select({ id: xrayScans.id })
					.from(xrayScans)
					.where(eq(xrayScans.organizationId, TEST_ORG_ID));
				const leakedStudies = await tx
					.select({ id: imagingStudies.id })
					.from(imagingStudies)
					.where(eq(imagingStudies.organizationId, TEST_ORG_ID));
				assert.strictEqual(leakedScans.length, 0);
				assert.strictEqual(leakedStudies.length, 0);
			},
		);

		await withTxLocalRlsTesterRole(
			{ tenantId: TEST_ORG_ID, selectTables: ["xray_scans"] },
			async (tx) => {
				const ownScans = await tx
					.select({ id: xrayScans.id, originalFilename: xrayScans.originalFilename })
					.from(xrayScans)
					.where(and(eq(xrayScans.organizationId, TEST_ORG_ID), eq(xrayScans.id, createdScanId)));
				assert.strictEqual(ownScans.length, 1);
				assert.strictEqual(ownScans[0]?.originalFilename, "tooth_36_xray.png");
			},
		);
	});
});
