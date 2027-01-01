/**
 * batch512DicomBinderCrawlerStow6G.test.ts
 * Live PG18 + real FS + Fastify 6G integration suite for Batch512 (Audit34-RO #3, #4, #8, #10, #13a):
 * 1. chartNumber / UUID exact match with birth-year conflict -> pending_review (<=50), NOT auto_bound
 * 2. mirrorIntraoralXrayScan sets id === studyId, omits "EzSensor" brand, unbind-patient cleans xray_scans,
 *    and resolveUnmatchedImagingTaskInTx fires on syncExistingStudyPatientBinding, rebindStudyToPatient, autoBindUnassignedStudies
 * 3. Concurrent ensureStudyRecord / ensureSeriesRecord produce strictly 1 row each without error
 * 4. HotFolderWatchController does NOT cache sha256 when handler throws; retry succeeds then caches;
 *    DicomCrawlerDaemon forwards folderChairIdMap / activeChairId into createPipelineContext
 * 5. Two export.zip archives missing StudyInstanceUID get distinct archive.sha256.* UIDs;
 *    renamed non-DICOM fake.dcm is rejected by unpackZipArchive and unpackNonZipArchive
 * 6. ingestPipeline does not leak absolute folderPath in aiSummary; concurrent processFolderCandidate emits 1 event
 * 7. Parallel STOW-RS writes never delete winner file on disk (even on PG18 FK failure) and resolve unmatched task on bind
 */

import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { after, before, describe, test } from "node:test";
import { promisify } from "node:util";
import zlib from "node:zlib";
import sevenBin from "7zip-bin";
import { and, eq, sql } from "drizzle-orm";
import { endPool } from "../../db/client.js";
import { withTenantReadCtx, withTenantWriteCtx } from "../../db/rls.js";
import * as schema from "../../db/schema.js";
import { registerDicomwebStowRoutes } from "../../routes/dicomwebStow.js";
import {
	autoBindUnassignedStudies,
	matchPatientForDicom,
} from "../../routes/imaging/fioBinding/bindingOrchestrator.js";
import { calculateMatchScore } from "../../routes/imaging/fioBinding/fioMatcher.js";
import { registerStudiesRoutes } from "../../routes/imaging/modules/studiesRegistration.js";
import { authTokenSecret } from "../../security/authSecret.js";
import { CLINIC_TOKEN_HEADER, STAFF_TOKEN_HEADER } from "../../security/identity.js";
import { issueStaffSession } from "../../security/staffSessionService.js";
import {
	inspectArchiveForDicom,
	unpackArchive,
	unpackZipArchive,
} from "../../services/dicom/crawler/archiveInspector.js";
import { DicomCrawlerDaemon } from "../../services/dicom/crawler/crawlerDaemon.js";
import { HotFolderWatchController } from "../../services/dicom/crawler/directoryWatcher.js";
import {
	ensureSeriesRecord,
	ensureStudyRecord,
	mirrorIntraoralXrayScan,
	rebindStudyToPatient,
	resolveOrAutoCreatePatientForDicom,
	syncExistingStudyPatientBinding,
} from "../../services/dicom/dicomPatientAutoBinder.js";
import type { DicomIngestMetadataWithRequiredUids } from "../../services/dicom/ingest/types.js";
import { signToken } from "../../utils/cryptoHelper.js";
import {
	fixtureUuid,
	purgeFixtureOrganizations,
	withFixtureTenant,
} from "../support/fixtureOrganizations.js";
import { createTenantTestApp } from "../support/tenantTestApp.js";

const execFileAsync = promisify(execFile);

const NS = "batch512DicomBinderCrawlerStow";
const ORG_ID = fixtureUuid(NS, 1);
const CLINIC_ID = fixtureUuid(NS, 2);
const CHAIR_ID = fixtureUuid(NS, 3);
const DOC_ID = fixtureUuid(NS, 10);
const PAT_DOB = fixtureUuid(NS, 20);
const PAT_CHAIR = fixtureUuid(NS, 21);
const PAT_REBIND = fixtureUuid(NS, 22);
const APPT_CHAIR = fixtureUuid(NS, 30);
const STUDY_MIRROR = fixtureUuid(NS, 40);
const STUDY_SYNC = fixtureUuid(NS, 41);
const STUDY_REBIND = fixtureUuid(NS, 42);
const STUDY_AUTOBIND = fixtureUuid(NS, 43);
const MISSING_VISIT_ID = fixtureUuid(NS, 99);
const CHART_NO = "B512-CHART-771";

function buildDicomBuffer(params: {
	studyUid?: string | null;
	seriesUid?: string | null;
	sopUid: string;
	patientName?: string;
	patientId?: string;
	birthDate?: string;
	modality?: string;
	studyDate?: string;
	extraPadding?: string;
}): Buffer {
	const els: Buffer[] = [];
	const push = (group: number, el: number, vr: string, val: string) => {
		const raw = Buffer.from(val, "utf8");
		const padByte = vr === "UI" ? 0x00 : 0x20;
		const padded = raw.length % 2 === 1 ? Buffer.concat([raw, Buffer.from([padByte])]) : raw;
		const hdr = Buffer.alloc(8);
		hdr.writeUInt16LE(group, 0);
		hdr.writeUInt16LE(el, 2);
		hdr.write(vr, 4, 2, "ascii");
		hdr.writeUInt16LE(padded.length, 6);
		els.push(hdr, padded);
	};

	const now = new Date();
	const todayDicomDa = `${now.getUTCFullYear()}${String(now.getUTCMonth() + 1).padStart(2, "0")}${String(now.getUTCDate()).padStart(2, "0")}`;

	push(0x0002, 0x0002, "UI", "1.2.840.10008.5.1.4.1.1.2");
	push(0x0002, 0x0003, "UI", params.sopUid);
	push(0x0002, 0x0010, "UI", "1.2.840.10008.1.2.1");
	push(0x0008, 0x0005, "CS", "ISO_IR 192");
	push(0x0008, 0x0016, "UI", "1.2.840.10008.5.1.4.1.1.2");
	push(0x0008, 0x0018, "UI", params.sopUid);
	push(0x0008, 0x0020, "DA", params.studyDate ?? todayDicomDa);
	push(0x0008, 0x0060, "CS", params.modality ?? "CT");
	if (params.patientName !== undefined) push(0x0010, 0x0010, "PN", params.patientName);
	if (params.patientId) push(0x0010, 0x0020, "LO", params.patientId);
	if (params.birthDate) push(0x0010, 0x0030, "DA", params.birthDate);
	if (params.studyUid) push(0x0020, 0x000d, "UI", params.studyUid);
	if (params.seriesUid) push(0x0020, 0x000e, "UI", params.seriesUid);
	if (params.extraPadding) push(0x0020, 0x4000, "LT", params.extraPadding);

	return Buffer.concat([Buffer.alloc(128, 0), Buffer.from("DICM", "ascii"), ...els]);
}

function buildMinimalZip(entries: ReadonlyArray<{ name: string; content: Buffer }>): Buffer {
	const locals: Buffer[] = [];
	const centrals: Buffer[] = [];
	let offset = 0;

	for (const entry of entries) {
		const nameBuf = Buffer.from(entry.name, "utf8");
		const comp = zlib.deflateRawSync(entry.content);
		const lh = Buffer.alloc(30);
		lh.writeUInt32LE(0x04034b50, 0);
		lh.writeUInt16LE(20, 4);
		lh.writeUInt16LE(8, 8);
		lh.writeUInt32LE(comp.length, 18);
		lh.writeUInt32LE(entry.content.length, 22);
		lh.writeUInt16LE(nameBuf.length, 26);
		locals.push(lh, nameBuf, comp);

		const cd = Buffer.alloc(46);
		cd.writeUInt32LE(0x02014b50, 0);
		cd.writeUInt16LE(20, 4);
		cd.writeUInt16LE(20, 6);
		cd.writeUInt16LE(8, 10);
		cd.writeUInt32LE(comp.length, 20);
		cd.writeUInt32LE(entry.content.length, 24);
		cd.writeUInt16LE(nameBuf.length, 28);
		cd.writeUInt32LE(offset, 42);
		centrals.push(cd, nameBuf);

		offset += 30 + nameBuf.length + comp.length;
	}

	const cdOffset = offset;
	const cdBuf = Buffer.concat(centrals);
	const eocd = Buffer.alloc(22);
	eocd.writeUInt32LE(0x06054b50, 0);
	eocd.writeUInt16LE(entries.length, 8);
	eocd.writeUInt16LE(entries.length, 10);
	eocd.writeUInt32LE(cdBuf.length, 12);
	eocd.writeUInt32LE(cdOffset, 16);

	return Buffer.concat([...locals, cdBuf, eocd]);
}

function makeSampleMetadata(overrides: {
	studyInstanceUid: string;
	seriesInstanceUid: string;
	sopInstanceUid: string;
	modalityKind?: "ct" | "intraoral";
}): DicomIngestMetadataWithRequiredUids {
	const modalityKind = overrides.modalityKind ?? "ct";
	return {
		studyInstanceUid: overrides.studyInstanceUid,
		seriesInstanceUid: overrides.seriesInstanceUid,
		sopInstanceUid: overrides.sopInstanceUid,
		sopClassUid:
			modalityKind === "intraoral"
				? "1.2.840.10008.5.1.4.1.1.1.3"
				: "1.2.840.10008.5.1.4.1.1.2",
		modalityRaw: modalityKind === "intraoral" ? "IO" : "CT",
		modalityKind,
		studyDate: "2027-01-01",
		studyTime: null,
		patientFullName: "Тестов Иван",
		patientChartNumber: CHART_NO,
		patientBirthDate: "1985-04-12",
		patientSex: "male",
		studyDescription: null,
		seriesDescription: "Тестовая серия",
		manufacturer: null,
		manufacturerModelName: null,
		stationName: null,
		institutionName: null,
		rows: 512,
		columns: 512,
		bitsAllocated: 16,
		bitsStored: 16,
		pixelSpacing: null,
		sliceThickness: null,
		sliceLocation: null,
		spacingBetweenSlices: null,
		instanceNumber: 1,
		windowCenter: null,
		windowWidth: null,
		rescaleIntercept: null,
		rescaleSlope: null,
		kvp: 65,
		ma: 7,
		exposureTimeMs: 120,
		exposureInMas: null,
		doseAreaProductDap: null,
		ctdiVol: null,
		estimatedEffectiveDoseMsv: null,
		suggestedStudyTitle: modalityKind === "intraoral" ? "Прицельный снимок" : "КЛКТ тест",
		warnings: [],
	};
}

async function seedUnmatchedAlert(studyId: string): Promise<void> {
	await withTenantWriteCtx(ORG_ID, async (tx) => {
		await tx
			.insert(schema.proactiveClinicalAlerts)
			.values({
				organizationId: ORG_ID,
				alertDomain: "unmatched_imaging",
				dedupeKey: `study:${studyId}`,
				severity: "warning",
				title: "Снимок ждёт привязки",
				message: "Проверьте пациента для снимка",
				status: "active",
				payloadJson: { targetRoles: ["doctor", "registrar"] },
			})
			.onConflictDoNothing();
	});
}

async function readAlertStatus(studyId: string): Promise<string | null> {
	return withTenantReadCtx(ORG_ID, async (tx) => {
		const [row] = await tx
			.select({ status: schema.proactiveClinicalAlerts.status })
			.from(schema.proactiveClinicalAlerts)
			.where(
				and(
					eq(schema.proactiveClinicalAlerts.organizationId, ORG_ID),
					eq(schema.proactiveClinicalAlerts.alertDomain, "unmatched_imaging"),
					eq(schema.proactiveClinicalAlerts.dedupeKey, `study:${studyId}`),
				),
			)
			.limit(1);
		return row?.status ?? null;
	});
}

describe("Batch512 (Audit34-RO #3, #4, #8, #10, #13a): DICOM Binder, Crawler & STOW-RS (6G PG18)", () => {
	let tempRoot = "";
	let clinicToken = "";
	let staffToken = "";

	before(async () => {
		tempRoot = await fs.mkdtemp(path.join(os.tmpdir(), "dente-b512-"));
		await purgeFixtureOrganizations([ORG_ID]);

		await withFixtureTenant(ORG_ID, async (tx) => {
			await tx
				.insert(schema.organizations)
				.values({
					id: ORG_ID,
					name: "Batch512 DICOM Test Clinic",
					clinicMode: "solo_doctor",
				})
				.onConflictDoNothing();
			await tx
				.insert(schema.clinics)
				.values({
					id: CLINIC_ID,
					organizationId: ORG_ID,
					name: "Кабинет КТ",
					timezone: "UTC",
				})
				.onConflictDoNothing();
			await tx
				.insert(schema.chairs)
				.values({
					id: CHAIR_ID,
					organizationId: ORG_ID,
					clinicId: CLINIC_ID,
					name: "Кресло 1",
				})
				.onConflictDoNothing();
			await tx
				.insert(schema.users)
				.values({
					id: DOC_ID,
					organizationId: ORG_ID,
					fullName: "Д-р Снимков Олег",
					role: "doctor",
					isMedicalWorker: true,
					canSignMedicalRecords: true,
					isActive: true,
				})
				.onConflictDoNothing();
			await tx
				.insert(schema.patients)
				.values([
					{
						id: PAT_DOB,
						organizationId: ORG_ID,
						fullName: "Громов Виктор Сергеевич",
						birthDate: "1985-04-12",
						status: "active",
						administrativeProfile: {
							chartNumber: CHART_NO,
							medicalCardNumber: CHART_NO,
							vatechPatId: CHART_NO,
						},
					},
					{
						id: PAT_CHAIR,
						organizationId: ORG_ID,
						fullName: "Волкова Ирина Петровна",
						birthDate: "1991-09-03",
						status: "active",
					},
					{
						id: PAT_REBIND,
						organizationId: ORG_ID,
						fullName: "Захаров Антон Олегович",
						birthDate: "1978-11-22",
						status: "active",
					},
				])
				.onConflictDoNothing();

			const now = new Date();
			await tx
				.insert(schema.appointments)
				.values({
					id: APPT_CHAIR,
					organizationId: ORG_ID,
					patientId: PAT_CHAIR,
					chairId: CHAIR_ID,
					status: "in_treatment",
					startsAt: new Date(now.getTime() - 10 * 60_000),
					endsAt: new Date(now.getTime() + 45 * 60_000),
					reason: "Прицельный снимок",
				})
				.onConflictDoNothing();
		});

		const secret = authTokenSecret();
		clinicToken = signToken({ organizationId: ORG_ID }, secret, 3600);
		staffToken = (
			await issueStaffSession({
				organizationId: ORG_ID,
				user: { id: DOC_ID, fullName: "Д-р Снимков Олег", role: "doctor" },
			})
		).staffToken;
	});

	after(async () => {
		await purgeFixtureOrganizations([ORG_ID]);
		await fs.rm(tempRoot, { recursive: true, force: true }).catch(() => undefined);
		await fs
			.rm(path.resolve(process.cwd(), "uploads", "dicom", ORG_ID), {
				recursive: true,
				force: true,
			})
			.catch(() => undefined);
		await endPool();
	});

	test("1. chartNumber and UUID matches with birth-year conflict degrade to pending_review (<=50), not auto_bound", async () => {
		const chartConflict = await resolveOrAutoCreatePatientForDicom(ORG_ID, {
			patientFullName: "Громов Виктор Сергеевич",
			patientChartNumber: CHART_NO,
			patientBirthDate: "1999-04-12",
		});
		assert.equal(chartConflict.bindingStatus, "pending_review");
		assert.equal(chartConflict.patientId, PAT_DOB);
		assert.ok(chartConflict.bindingConfidence <= 50);
		assert.equal(chartConflict.matchMethod, "chart_number_birth_year_conflict_pending_review");

		const uuidConflict = await resolveOrAutoCreatePatientForDicom(ORG_ID, {
			patientFullName: "Громов Виктор Сергеевич",
			patientChartNumber: PAT_DOB,
			patientBirthDate: "1999-04-12",
		});
		assert.equal(uuidConflict.bindingStatus, "pending_review");
		assert.equal(uuidConflict.patientId, PAT_DOB);
		assert.ok(uuidConflict.bindingConfidence <= 50);
		assert.equal(uuidConflict.matchMethod, "uuid_birth_year_conflict_pending_review");

		const orchChartConflict = await matchPatientForDicom(ORG_ID, {
			dicomPatientName: "Громов Виктор Сергеевич",
			dicomPatientId: CHART_NO,
			dicomBirthDate: "19620412",
		});
		assert.equal(orchChartConflict.status, "pending_review");
		assert.equal(orchChartConflict.patientId, PAT_DOB);
		assert.ok(orchChartConflict.confidence <= 50);
		assert.equal(
			orchChartConflict.matchMethod,
			"dicom_chart_number_birth_year_conflict_pending_review",
		);

		const orchUuidConflict = await matchPatientForDicom(ORG_ID, {
			dicomPatientName: "Громов Виктор Сергеевич",
			dicomPatientId: PAT_DOB,
			dicomBirthDate: "19620412",
		});
		assert.equal(orchUuidConflict.status, "pending_review");
		assert.equal(orchUuidConflict.patientId, PAT_DOB);
		assert.ok(orchUuidConflict.confidence <= 50);
		assert.equal(
			orchUuidConflict.matchMethod,
			"dicom_patient_id_birth_year_conflict_pending_review",
		);

		const scoreConflict = calculateMatchScore(
			{
				dicomPatientId: PAT_DOB,
				dicomPatientName: "Громов Виктор Сергеевич",
				dicomBirthDate: "19620412",
			},
			{
				id: PAT_DOB,
				fullName: "Громов Виктор Сергеевич",
				birthDate: "1985-04-12",
			},
		);
		assert.equal(scoreConflict.status, "pending_review");
		assert.ok(scoreConflict.confidence <= 50);
		assert.equal(
			scoreConflict.matchMethod,
			"dicom_patient_id_birth_year_conflict_pending_review",
		);

		// Positive control: matching chartNumber + matching DOB still auto-binds with 100
		const exactOk = await resolveOrAutoCreatePatientForDicom(ORG_ID, {
			patientFullName: "Громов Виктор Сергеевич",
			patientChartNumber: CHART_NO,
			patientBirthDate: "1985-04-12",
		});
		assert.equal(exactOk.bindingStatus, "auto_bound");
		assert.equal(exactOk.bindingConfidence, 100);
		assert.equal(exactOk.patientId, PAT_DOB);
	});

	test("2. mirrorIntraoralXrayScan uses id===studyId without brand leak, unbind cleans xray_scans, and all 3 bind paths resolve unmatched alert", async () => {
		const studyUid = "1.2.826.0.1.3680043.512.200";
		await withTenantWriteCtx(ORG_ID, async (tx) => {
			await tx.insert(schema.imagingStudies).values([
				{
					id: STUDY_MIRROR,
					organizationId: ORG_ID,
					patientId: PAT_DOB,
					kind: "periapical",
					title: "Прицельный тест B512",
					capturedAt: new Date("2027-01-01T08:00:00Z"),
					sourceKind: "pacs",
					sourceName: "Визиограф",
					status: "available",
					bindingStatus: "auto_bound",
					bindingConfidence: 100,
					studyInstanceUid: studyUid,
				},
				{
					id: STUDY_SYNC,
					organizationId: ORG_ID,
					patientId: null,
					kind: "cbct",
					title: "Синхронизация B512",
					capturedAt: new Date("2027-01-01T08:05:00Z"),
					sourceKind: "pacs",
					sourceName: "КЛКТ",
					status: "needs_review",
					bindingStatus: "unassigned",
					bindingConfidence: 0,
					studyInstanceUid: `${studyUid}.sync`,
				},
				{
					id: STUDY_REBIND,
					organizationId: ORG_ID,
					patientId: null,
					kind: "cbct",
					title: "Перепривязка B512",
					capturedAt: new Date("2027-01-01T08:10:00Z"),
					sourceKind: "pacs",
					sourceName: "КЛКТ",
					status: "needs_review",
					bindingStatus: "unassigned",
					bindingConfidence: 0,
					studyInstanceUid: `${studyUid}.rebind`,
				},
				{
					id: STUDY_AUTOBIND,
					organizationId: ORG_ID,
					patientId: null,
					kind: "cbct",
					title: "Автопривязка B512",
					capturedAt: new Date("2027-01-01T08:15:00Z"),
					sourceKind: "pacs",
					sourceName: "КЛКТ",
					status: "needs_review",
					bindingStatus: "unassigned",
					bindingConfidence: 0,
					dicomPatientName: "Захаров Антон Олегович",
					dicomBirthDate: "1978-11-22",
					studyInstanceUid: `${studyUid}.autobind`,
				},
			]);
		});

		const mirroredId = await withTenantWriteCtx(ORG_ID, async (tx) =>
			mirrorIntraoralXrayScan(
				{
					organizationId: ORG_ID,
					patientId: PAT_DOB,
					visitId: null,
					studyId: STUDY_MIRROR,
					relativeStoragePath: "uploads/dicom/test/mirror.dcm",
					fileSizeBytes: 1024,
					toothCode: "36",
					metadata: makeSampleMetadata({
						studyInstanceUid: studyUid,
						seriesInstanceUid: `${studyUid}.1`,
						sopInstanceUid: `${studyUid}.1.1`,
						modalityKind: "intraoral",
					}),
				},
				tx,
			),
		);
		assert.equal(mirroredId, STUDY_MIRROR);

		// Second slice sharing same studyId is idempotent and returns STUDY_MIRROR
		const secondSliceId = await withTenantWriteCtx(ORG_ID, async (tx) =>
			mirrorIntraoralXrayScan(
				{
					organizationId: ORG_ID,
					patientId: PAT_DOB,
					visitId: null,
					studyId: STUDY_MIRROR,
					relativeStoragePath: "uploads/dicom/test/mirror2.dcm",
					fileSizeBytes: 1024,
					toothCode: "36",
					metadata: makeSampleMetadata({
						studyInstanceUid: studyUid,
						seriesInstanceUid: `${studyUid}.1`,
						sopInstanceUid: `${studyUid}.1.2`,
						modalityKind: "intraoral",
					}),
				},
				tx,
			),
		);
		assert.equal(secondSliceId, STUDY_MIRROR);

		const [xrayRow] = await withTenantReadCtx(ORG_ID, async (tx) =>
			tx
				.select({ id: schema.xrayScans.id, notes: schema.xrayScans.notes })
				.from(schema.xrayScans)
				.where(
					and(
						eq(schema.xrayScans.organizationId, ORG_ID),
						eq(schema.xrayScans.id, STUDY_MIRROR),
					),
				)
				.limit(1),
		);
		assert.ok(xrayRow);
		assert.equal(xrayRow.id, STUDY_MIRROR);
		assert.ok(xrayRow.notes?.startsWith("Визиограф:"));
		assert.equal(/EzSensor/i.test(xrayRow.notes ?? ""), false);

		// Unbind via live route deletes the matching xray_scans row (0 orphans!)
		const app = createTenantTestApp();
		await registerStudiesRoutes(app);
		await app.ready();
		try {
			const unbindRes = await app.inject({
				method: "POST",
				url: `/api/imaging/studies/${STUDY_MIRROR}/unbind-patient`,
				headers: {
					[CLINIC_TOKEN_HEADER]: clinicToken,
					[STAFF_TOKEN_HEADER]: staffToken,
				},
			});
			assert.equal(unbindRes.statusCode, 200, unbindRes.body);
		} finally {
			await app.close();
		}

		const remainingXrays = await withTenantReadCtx(ORG_ID, async (tx) =>
			tx
				.select({ id: schema.xrayScans.id })
				.from(schema.xrayScans)
				.where(
					and(
						eq(schema.xrayScans.organizationId, ORG_ID),
						eq(schema.xrayScans.id, STUDY_MIRROR),
					),
				),
		);
		assert.equal(remainingXrays.length, 0, "unbind-patient must remove mirrored xray_scans row");

		// All 3 bind paths resolve unmatched_imaging alert (and pending_review does NOT resolve it!)
		await Promise.all([
			seedUnmatchedAlert(STUDY_SYNC),
			seedUnmatchedAlert(STUDY_REBIND),
			seedUnmatchedAlert(STUDY_AUTOBIND),
		]);

		// pending_review keeps alert active
		await withTenantWriteCtx(ORG_ID, async (tx) => {
			await syncExistingStudyPatientBinding(
				STUDY_SYNC,
				null,
				{
					patientId: PAT_DOB,
					patientFullName: "Громов Виктор Сергеевич",
					isNewPatientCreated: false,
					bindingStatus: "pending_review",
					bindingConfidence: 50,
					matchMethod: "chart_number_birth_year_conflict_pending_review",
					matchDetails: "Конфликт даты рождения",
				},
				tx,
				ORG_ID,
			);
		});
		assert.equal(await readAlertStatus(STUDY_SYNC), "active");

		// Now resolve STUDY_SYNC with auto_bound
		await withTenantWriteCtx(ORG_ID, async (tx) => {
			await syncExistingStudyPatientBinding(
				STUDY_SYNC,
				null,
				{
					patientId: PAT_DOB,
					patientFullName: "Громов Виктор Сергеевич",
					isNewPatientCreated: false,
					bindingStatus: "auto_bound",
					bindingConfidence: 100,
					matchMethod: "exact_chart_number_match",
					matchDetails: "Совпадение карты и даты рождения",
				},
				tx,
				ORG_ID,
			);
		});
		assert.equal(await readAlertStatus(STUDY_SYNC), "resolved");

		await rebindStudyToPatient(ORG_ID, STUDY_REBIND, PAT_REBIND);
		assert.equal(await readAlertStatus(STUDY_REBIND), "resolved");

		const autoSummary = await autoBindUnassignedStudies(ORG_ID);
		assert.ok(autoSummary.autoBound >= 1);
		assert.equal(await readAlertStatus(STUDY_AUTOBIND), "resolved");
		const [autoRow] = await withTenantReadCtx(ORG_ID, async (tx) =>
			tx
				.select({ status: schema.imagingStudies.status, patientId: schema.imagingStudies.patientId })
				.from(schema.imagingStudies)
				.where(
					and(
						eq(schema.imagingStudies.organizationId, ORG_ID),
						eq(schema.imagingStudies.id, STUDY_AUTOBIND),
					),
				)
				.limit(1),
		);
		assert.equal(autoRow?.patientId, PAT_REBIND);
		assert.equal(autoRow?.status, "available");
	});

	test("3. Concurrent ensureStudyRecord and ensureSeriesRecord produce strictly 1 row each", async () => {
		const meta = makeSampleMetadata({
			studyInstanceUid: "1.2.826.0.1.3680043.512.300",
			seriesInstanceUid: "1.2.826.0.1.3680043.512.300.1",
			sopInstanceUid: "1.2.826.0.1.3680043.512.300.1.1",
		});
		const binding = {
			patientId: PAT_DOB,
			patientFullName: "Громов Виктор Сергеевич",
			isNewPatientCreated: false,
			bindingStatus: "auto_bound" as const,
			bindingConfidence: 100,
			matchMethod: "exact_chart_number_match",
			matchDetails: "Test",
		};

		const studyResults = await Promise.all([
			withTenantWriteCtx(ORG_ID, async (tx) =>
				ensureStudyRecord(
					{
						organizationId: ORG_ID,
						visitId: null,
						doctorId: DOC_ID,
						sourceKind: "pacs",
						sourceName: "Race Test A",
						toothCode: null,
						region: null,
						studyKind: "cbct",
						storagePath: "uploads/dicom/race-a.dcm",
						initialSliceCount: 1,
						initialFileSizeBytes: 512,
						metadata: meta,
						patientBinding: binding,
					},
					tx,
				),
			),
			withTenantWriteCtx(ORG_ID, async (tx) =>
				ensureStudyRecord(
					{
						organizationId: ORG_ID,
						visitId: null,
						doctorId: DOC_ID,
						sourceKind: "pacs",
						sourceName: "Race Test B",
						toothCode: null,
						region: null,
						studyKind: "cbct",
						storagePath: "uploads/dicom/race-b.dcm",
						initialSliceCount: 1,
						initialFileSizeBytes: 512,
						metadata: meta,
						patientBinding: binding,
					},
					tx,
				),
			),
		]);

		assert.equal(studyResults[0].studyId, studyResults[1].studyId);
		assert.equal(
			studyResults.filter((r) => r.isNewStudy).length,
			1,
			"Exactly one concurrent caller should create the study",
		);

		const studyRows = await withTenantReadCtx(ORG_ID, async (tx) =>
			tx
				.select({ id: schema.imagingStudies.id })
				.from(schema.imagingStudies)
				.where(
					and(
						eq(schema.imagingStudies.organizationId, ORG_ID),
						eq(schema.imagingStudies.studyInstanceUid, meta.studyInstanceUid),
					),
				),
		);
		assert.equal(studyRows.length, 1);

		const studyId = studyResults[0].studyId;
		const seriesResults = await Promise.all([
			withTenantWriteCtx(ORG_ID, async (tx) =>
				ensureSeriesRecord(ORG_ID, studyId, meta, tx),
			),
			withTenantWriteCtx(ORG_ID, async (tx) =>
				ensureSeriesRecord(ORG_ID, studyId, meta, tx),
			),
		]);
		assert.equal(seriesResults[0], seriesResults[1]);

		const seriesRows = await withTenantReadCtx(ORG_ID, async (tx) =>
			tx
				.select({ id: schema.imagingSeries.id })
				.from(schema.imagingSeries)
				.where(
					and(
						eq(schema.imagingSeries.organizationId, ORG_ID),
						eq(schema.imagingSeries.studyId, studyId),
						eq(schema.imagingSeries.dicomSeriesUid, meta.seriesInstanceUid),
					),
				),
		);
		assert.equal(seriesRows.length, 1);
	});

	test("4. HotFolderWatchController retries after handler failure and caches sha256 only on success; daemon forwards chair mapping", async () => {
		const hotDir = path.join(tempRoot, "hot_retry");
		await fs.mkdir(hotDir, { recursive: true });
		const targetFile = path.join(hotDir, "slice_retry.dcm");
		await fs.writeFile(
			targetFile,
			buildDicomBuffer({
				studyUid: "1.2.826.0.1.3680043.512.400",
				seriesUid: "1.2.826.0.1.3680043.512.400.1",
				sopUid: "1.2.826.0.1.3680043.512.400.1.1",
			}),
		);

		const watcher = new HotFolderWatchController({
			stabilityIntervalMs: 15,
			requiredStablePasses: 1,
			maxStabilityRetries: 10,
			maxHandlerFailureAttempts: 3,
			handlerFailureBackoffMs: 0,
			deduplicateBySha256: true,
		});
		let attempts = 0;
		const handler = async () => {
			attempts += 1;
			if (attempts === 1) {
				throw new Error("Simulated transient PG18 disconnect");
			}
		};

		try {
			watcher.scheduleCandidate(hotDir, "slice_retry.dcm", handler);
			for (let i = 0; i < 60 && attempts < 1; i += 1) {
				await new Promise((r) => setTimeout(r, 20));
			}
			assert.equal(attempts, 1);
			await new Promise((r) => setTimeout(r, 60));

			// Retry after failure MUST execute handler again
			watcher.scheduleCandidate(hotDir, "slice_retry.dcm", handler);
			for (let i = 0; i < 60 && attempts < 2; i += 1) {
				await new Promise((r) => setTimeout(r, 20));
			}
			assert.equal(attempts, 2, "SHA-256 must NOT be cached after handler failure");
			await new Promise((r) => setTimeout(r, 60));

			// Third attempt after success MUST be deduplicated by SHA-256
			watcher.scheduleCandidate(hotDir, "slice_retry.dcm", handler);
			await new Promise((r) => setTimeout(r, 150));
			assert.equal(attempts, 2, "SHA-256 MUST be cached after handler succeeds");
		} finally {
			watcher.closeWatchers();
		}

		// Permanently broken file stops after maxHandlerFailureAttempts (no infinite CPU/HDD spin)
		const brokenFile = path.join(hotDir, "broken_forever.dcm");
		await fs.writeFile(brokenFile, Buffer.from("CORRUPT_ARCHIVE_BYTES_FOREVER"));
		const boundedWatcher = new HotFolderWatchController({
			stabilityIntervalMs: 15,
			requiredStablePasses: 1,
			maxStabilityRetries: 10,
			maxHandlerFailureAttempts: 3,
			handlerFailureBackoffMs: 0,
			deduplicateBySha256: true,
		});
		let brokenAttempts = 0;
		const alwaysFail = async () => {
			brokenAttempts += 1;
			throw new Error("Corrupt ZIP forever");
		};
		try {
			for (let round = 1; round <= 5; round += 1) {
				boundedWatcher.scheduleCandidate(hotDir, "broken_forever.dcm", alwaysFail);
				await new Promise((r) => setTimeout(r, 90));
			}
			assert.equal(
				brokenAttempts,
				3,
				"Permanently failing file must stop after maxHandlerFailureAttempts=3",
			);
		} finally {
			boundedWatcher.closeWatchers();
		}

		// Backoff gate suppresses immediate rapid retry before backoff window expires
		const backoffFile = path.join(hotDir, "backoff_once.dcm");
		await fs.writeFile(backoffFile, Buffer.from("BACKOFF_TRANSIENT_FAILURE_BYTES"));
		const backoffWatcher = new HotFolderWatchController({
			stabilityIntervalMs: 15,
			requiredStablePasses: 1,
			maxStabilityRetries: 10,
			maxHandlerFailureAttempts: 3,
			handlerFailureBackoffMs: 5000,
			deduplicateBySha256: true,
		});
		let backoffAttempts = 0;
		const failOnce = async () => {
			backoffAttempts += 1;
			throw new Error("Temporary DB blip");
		};
		try {
			backoffWatcher.scheduleCandidate(hotDir, "backoff_once.dcm", failOnce);
			for (let i = 0; i < 60 && backoffAttempts < 1; i += 1) {
				await new Promise((r) => setTimeout(r, 20));
			}
			assert.equal(backoffAttempts, 1);
			backoffWatcher.scheduleCandidate(hotDir, "backoff_once.dcm", failOnce);
			await new Promise((r) => setTimeout(r, 120));
			assert.equal(
				backoffAttempts,
				1,
				"Immediate retry during backoff window must be deferred",
			);
		} finally {
			backoffWatcher.closeWatchers();
		}

		// Daemon chair mapping forwards activeChairId into createPipelineContext
		const chairDir = path.join(tempRoot, "chair_mapped_folder");
		await fs.mkdir(chairDir, { recursive: true });
		await fs.writeFile(
			path.join(chairDir, "chair_generic.dcm"),
			buildDicomBuffer({
				studyUid: "1.2.826.0.1.3680043.512.401",
				seriesUid: "1.2.826.0.1.3680043.512.401.1",
				sopUid: "1.2.826.0.1.3680043.512.401.1.1",
				patientName: "Patient 1",
			}),
		);
		const daemon = new DicomCrawlerDaemon({
			enabled: false,
			watchPaths: [chairDir],
			hotFolders: [],
			cacheDir: path.join(tempRoot, "chair_cache"),
			autoUnpack: false,
			defaultOrganizationId: ORG_ID,
			folderChairIdMap: { [chairDir]: CHAIR_ID },
		});
		const discovered = await daemon.processFolderCandidate(chairDir, ORG_ID);
		assert.ok(discovered);
		assert.equal(
			discovered.patientId,
			PAT_CHAIR,
			"folderChairIdMap must bind generic 'Patient 1' to the active patient in the mapped chair",
		);

		// Negative control: old date-only StudyDate must NOT falsely bind to today's active chair patient
		const staleChairDir = path.join(tempRoot, "chair_stale_folder");
		await fs.mkdir(staleChairDir, { recursive: true });
		await fs.writeFile(
			path.join(staleChairDir, "chair_stale.dcm"),
			buildDicomBuffer({
				studyUid: "1.2.826.0.1.3680043.512.402",
				seriesUid: "1.2.826.0.1.3680043.512.402.1",
				sopUid: "1.2.826.0.1.3680043.512.402.1.1",
				patientName: "Patient 1",
				studyDate: "20250115",
			}),
		);
		daemon.setFolderChairIdMap({ [chairDir]: CHAIR_ID, [staleChairDir]: CHAIR_ID });
		const staleDiscovered = await daemon.processFolderCandidate(staleChairDir, ORG_ID);
		assert.ok(staleDiscovered);
		assert.equal(
			staleDiscovered.patientId,
			null,
			"Stale date-only archive must NOT bind to today's active patient in chair",
		);
	});

	test("5. Two different export.zip archives without StudyInstanceUID get distinct archive.sha256.* UIDs; fake.dcm is rejected", async () => {
		const dirA = path.join(tempRoot, "expA");
		const dirB = path.join(tempRoot, "expB");
		await fs.mkdir(dirA, { recursive: true });
		await fs.mkdir(dirB, { recursive: true });

		const zipA = path.join(dirA, "export.zip");
		const zipB = path.join(dirB, "export.zip");
		const zipACopy = path.join(dirB, "copy_of_a.zip");

		const dcmNoUidA = buildDicomBuffer({
			studyUid: null,
			seriesUid: "1.2.826.0.1.3680043.512.500.1",
			sopUid: "1.2.826.0.1.3680043.512.500.1.1",
			extraPadding: "PAYLOAD_ALPHA",
		});
		const dcmNoUidB = buildDicomBuffer({
			studyUid: null,
			seriesUid: "1.2.826.0.1.3680043.512.501.1",
			sopUid: "1.2.826.0.1.3680043.512.501.1.1",
			extraPadding: "PAYLOAD_BRAVO",
		});

		await fs.writeFile(zipA, buildMinimalZip([{ name: "DICOM/slice_1.dcm", content: dcmNoUidA }]));
		await fs.writeFile(zipB, buildMinimalZip([{ name: "DICOM/slice_1.dcm", content: dcmNoUidB }]));
		await fs.copyFile(zipA, zipACopy);

		const inspA = await inspectArchiveForDicom(zipA);
		const inspB = await inspectArchiveForDicom(zipB);
		const inspACopy = await inspectArchiveForDicom(zipACopy);

		assert.equal(inspA.isDicomArchive, true);
		assert.equal(inspB.isDicomArchive, true);
		assert.match(inspA.studyInstanceUid ?? "", /^archive\.sha256\.[a-f0-9]{32}$/);
		assert.match(inspB.studyInstanceUid ?? "", /^archive\.sha256\.[a-f0-9]{32}$/);
		assert.notEqual(inspA.studyInstanceUid, inspB.studyInstanceUid);
		assert.equal(inspA.studyInstanceUid, inspACopy.studyInstanceUid);

		// Renamed non-DICOM binary fake.dcm must be rejected in ZIP and 7z
		const validSlice = buildDicomBuffer({
			studyUid: "1.2.826.0.1.3680043.512.502",
			seriesUid: "1.2.826.0.1.3680043.512.502.1",
			sopUid: "1.2.826.0.1.3680043.512.502.1.1",
		});
		const fakeDcmBytes = Buffer.from("MZ_RENAMED_BINARY_NOT_REAL_DICOM_CONTENT_" + "X".repeat(200));
		const mixedZip = path.join(tempRoot, "mixed_fake_dcm.zip");
		await fs.writeFile(
			mixedZip,
			buildMinimalZip([
				{ name: "DICOM/real.dcm", content: validSlice },
				{ name: "DICOM/fake.dcm", content: fakeDcmBytes },
			]),
		);
		const zipOut = path.join(tempRoot, "mixed_zip_out");
		const extractedZip = await unpackZipArchive(mixedZip, zipOut);
		assert.deepEqual(
			extractedZip.map((p) => path.basename(p)),
			["real.dcm"],
		);

		const stage7z = path.join(tempRoot, "stage_7z_fake");
		await fs.mkdir(stage7z, { recursive: true });
		await fs.writeFile(path.join(stage7z, "real.dcm"), validSlice);
		await fs.writeFile(path.join(stage7z, "fake.dcm"), fakeDcmBytes);
		const mixed7z = path.join(tempRoot, "mixed_fake_dcm.7z");
		await execFileAsync(sevenBin.path7za, ["a", "-y", mixed7z, path.join(stage7z, "real.dcm"), path.join(stage7z, "fake.dcm")], {
			windowsHide: true,
		});
		const out7z = path.join(tempRoot, "mixed_7z_out");
		const extracted7z = await unpackArchive(mixed7z, out7z);
		assert.deepEqual(
			extracted7z.map((p) => path.basename(p)),
			["real.dcm"],
		);
	});

	test("6. ingestPipeline omits absolute folderPath from aiSummary and emits studyDiscovered once under concurrency", async () => {
		const folderUid = "1.2.826.0.1.3680043.512.600";
		const leafName = "CT_Export_Leaf_B512";
		const studyFolder = path.join(tempRoot, "secret_server_parent", leafName);
		await fs.mkdir(studyFolder, { recursive: true });
		await fs.writeFile(
			path.join(studyFolder, "slice_001.dcm"),
			buildDicomBuffer({
				studyUid: folderUid,
				seriesUid: `${folderUid}.1`,
				sopUid: `${folderUid}.1.1`,
				patientName: "Неизвестный^Пациент",
			}),
		);

		const d1 = new DicomCrawlerDaemon({
			enabled: false,
			watchPaths: [studyFolder],
			hotFolders: [],
			cacheDir: path.join(tempRoot, "c1"),
			autoUnpack: false,
			defaultOrganizationId: ORG_ID,
		});
		const d2 = new DicomCrawlerDaemon({
			enabled: false,
			watchPaths: [studyFolder],
			hotFolders: [],
			cacheDir: path.join(tempRoot, "c2"),
			autoUnpack: false,
			defaultOrganizationId: ORG_ID,
		});
		let discoveredEvents = 0;
		d1.on("studyDiscovered", () => {
			discoveredEvents += 1;
		});
		d2.on("studyDiscovered", () => {
			discoveredEvents += 1;
		});

		const [r1, r2] = await Promise.all([
			d1.processFolderCandidate(studyFolder, ORG_ID),
			d2.processFolderCandidate(studyFolder, ORG_ID),
		]);
		assert.ok(r1 && r2);
		assert.equal(discoveredEvents, 1, "Only the winning insert may emit studyDiscovered");

		const rows = await withTenantReadCtx(ORG_ID, async (tx) =>
			tx
				.select({ id: schema.imagingStudies.id, aiSummary: schema.imagingStudies.aiSummary })
				.from(schema.imagingStudies)
				.where(
					and(
						eq(schema.imagingStudies.organizationId, ORG_ID),
						eq(schema.imagingStudies.studyInstanceUid, folderUid),
					),
				),
		);
		assert.equal(rows.length, 1);
		const summary = rows[0]?.aiSummary ?? "";
		assert.ok(summary.includes(leafName));
		assert.equal(summary.includes(studyFolder), false, "Absolute folderPath must not leak into aiSummary");
		assert.equal(summary.includes("secret_server_parent"), false);
	});

	test("7. Parallel STOW-RS preserves winning file on disk (even on DB FK failure) and resolves unmatched alert", async () => {
		const app = createTenantTestApp();
		registerDicomwebStowRoutes(app);
		await app.ready();

		const studyUid = "1.2.826.0.1.3680043.512.700";
		const seriesUid = `${studyUid}.1`;
		const sopUid = `${seriesUid}.1`;
		const payload = buildDicomBuffer({
			studyUid,
			seriesUid,
			sopUid,
			patientName: "Неизвестный^Стой",
		});

		try {
			// (a) Concurrent STOW-RS upload with same sopInstanceUid (unassigned first)
			const [resA, resB] = await Promise.all([
				app.inject({
					method: "POST",
					url: "/api/dicomweb/studies",
					headers: {
						[CLINIC_TOKEN_HEADER]: clinicToken,
						[STAFF_TOKEN_HEADER]: staffToken,
						"content-type": "application/dicom",
					},
					payload,
				}),
				app.inject({
					method: "POST",
					url: "/api/dicomweb/studies",
					headers: {
						[CLINIC_TOKEN_HEADER]: clinicToken,
						[STAFF_TOKEN_HEADER]: staffToken,
						"content-type": "application/dicom",
					},
					payload,
				}),
			]);
			assert.equal(resA.statusCode, 200, resA.body);
			assert.equal(resB.statusCode, 200, resB.body);

			const permanentPath = path.resolve(
				process.cwd(),
				"uploads",
				"dicom",
				ORG_ID,
				studyUid,
				seriesUid,
				`${sopUid}.dcm`,
			);
			const savedBytes = await fs.readFile(permanentPath);
			assert.deepEqual(savedBytes, payload);

			const studyRows = await withTenantReadCtx(ORG_ID, async (tx) =>
				tx
					.select({ id: schema.imagingStudies.id })
					.from(schema.imagingStudies)
					.where(
						and(
							eq(schema.imagingStudies.organizationId, ORG_ID),
							eq(schema.imagingStudies.dicomStudyUid, studyUid),
						),
					),
			);
			assert.equal(studyRows.length, 1);
			const studyId = studyRows[0]?.id ?? "";
			assert.ok(studyId.length > 0);

			const seriesCount = await withTenantReadCtx(ORG_ID, async (tx) => {
				const r = await tx.execute(
					sql`SELECT count(*)::int AS cnt FROM imaging_series WHERE organization_id = ${ORG_ID} AND study_id = ${studyId}`,
				);
				return Number(r.rows[0]?.cnt ?? 0);
			});
			const instCount = await withTenantReadCtx(ORG_ID, async (tx) => {
				const r = await tx.execute(
					sql`SELECT count(*)::int AS cnt FROM imaging_instances WHERE organization_id = ${ORG_ID} AND dicom_sop_instance_uid = ${sopUid}`,
				);
				return Number(r.rows[0]?.cnt ?? 0);
			});
			assert.equal(seriesCount, 1);
			assert.equal(instCount, 1);

			// (b) Explicit STOW-RS DB failure when winner file already exists on disk MUST NOT delete winner file
			const failStudyUid = "1.2.826.0.1.3680043.512.701";
			const failSeriesUid = `${failStudyUid}.1`;
			const failSopUid = `${failSeriesUid}.1`;
			const failPayload = buildDicomBuffer({
				studyUid: failStudyUid,
				seriesUid: failSeriesUid,
				sopUid: failSopUid,
				extraPadding: "LOSER_PAYLOAD",
			});
			const winnerDiskPath = path.resolve(
				process.cwd(),
				"uploads",
				"dicom",
				ORG_ID,
				failStudyUid,
				failSeriesUid,
				`${failSopUid}.dcm`,
			);
			const winnerSentinel = Buffer.from("WINNER_FILE_SENTINEL_MUST_SURVIVE");
			await fs.mkdir(path.dirname(winnerDiskPath), { recursive: true });
			await fs.writeFile(winnerDiskPath, winnerSentinel);

			const failRes = await app.inject({
				method: "POST",
				url: `/api/dicomweb/studies?patientId=${PAT_DOB}&visitId=${MISSING_VISIT_ID}`,
				headers: {
					[CLINIC_TOKEN_HEADER]: clinicToken,
					[STAFF_TOKEN_HEADER]: staffToken,
					"content-type": "application/dicom",
				},
				payload: failPayload,
			});
			assert.equal(failRes.statusCode, 500, failRes.body);
			const afterFailBytes = await fs.readFile(winnerDiskPath);
			assert.deepEqual(
				afterFailBytes,
				winnerSentinel,
				"Losing STOW-RS request must NOT delete or overwrite the winner file",
			);

			// (c) Explicit patientId binding via STOW-RS resolves unmatched_imaging alert for new slice in same study
			await seedUnmatchedAlert(studyId);
			const sopUid2 = `${seriesUid}.2`;
			const payload2 = buildDicomBuffer({
				studyUid,
				seriesUid,
				sopUid: sopUid2,
				patientName: "Неизвестный^Стой",
			});
			const bindRes = await app.inject({
				method: "POST",
				url: `/api/dicomweb/studies?patientId=${PAT_DOB}`,
				headers: {
					[CLINIC_TOKEN_HEADER]: clinicToken,
					[STAFF_TOKEN_HEADER]: staffToken,
					"content-type": "application/dicom",
				},
				payload: payload2,
			});
			assert.equal(bindRes.statusCode, 200, bindRes.body);
			assert.equal(await readAlertStatus(studyId), "resolved");
		} finally {
			await app.close();
		}
	});
});
