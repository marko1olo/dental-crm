/**
 * dicomNoAutoDraftPatients.test.ts — Реальный PG18 интеграционный тест (W71 / H-72, MANDATE.md §4):
 *
 * Доказывает, что весь фоновый DICOM/Vatech/Watch-Folder/C-STORE инжест по умолчанию
 * использует `autoCreateDraftIfNotFound: false` — НЕ плодит пациентов-дублей в `patients`,
 * но гарантированно сохраняет ненайденные снимки в `imaging_studies` со статусом
 * `bindingStatus = "unassigned"`, `status = "needs_review"`, `patientId = null` (0 потерь!).
 */

import assert from "node:assert/strict";
import fs from "node:fs/promises";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { after, before, describe, test } from "node:test";
import zlib from "node:zlib";
import { and, eq, inArray, ne } from "drizzle-orm";
import { withTenantReadCtx, withTenantWriteCtx } from "../../db/rls.js";
import * as schema from "../../db/schema.js";
import { DicomCrawlerDaemon } from "../../services/dicom/DicomCrawlerDaemon.js";
import {
	DicomCStoreScpServer,
	resolveCStoreIngestBindingOptions,
} from "../../services/dicom/dicomCStoreScpServer.js";
import {
	buildDimseCommand,
	createDimseElement,
	createDimseUsElement,
	encodeDicomUid,
	wrapDimseInPDataTf,
} from "../../services/dicom/cstoreScp/pduParser.js";
import {
	bindPatientFromDicomMetadata,
	rebindStudyToPatient,
	resolveOrAutoCreatePatientForDicom,
	syncExistingStudyPatientBinding,
} from "../../services/dicom/dicomPatientAutoBinder.js";
import {
	COMMAND_C_STORE_RQ,
	PDU_A_ASSOCIATE_AC,
	PDU_A_ASSOCIATE_RQ,
	PDU_A_RELEASE_RQ,
	PDU_P_DATA_TF,
	SOP_CLASS_CT_IMAGE_STORAGE,
	TRANSFER_SYNTAX_EXPLICIT_VR_LITTLE_ENDIAN,
} from "../../services/dicom/dicomProtocolConstants.js";
import { dicomStudyIngestService } from "../../services/dicom/dicomStudyIngestService.js";
import { scanDicomServicesForAutoDraftDefaults } from "./dicomIngestGuardScanner.js";
import { VatechDirectBridgeService } from "../../services/dicom/vatechDirectBridgeService.js";
import { getPacsTenantStorageDir } from "../../services/imaging/localPacsSanitizer.js";
import { registerDicomRoutes } from "../../routes/imaging/dicomRoutes.js";
import { authTokenSecret } from "../../security/authSecret.js";
import { CLINIC_TOKEN_HEADER, invalidateStaffSessionCache, STAFF_TOKEN_HEADER } from "../../security/identity.js";
import { issueStaffSession } from "../../security/staffSessionService.js";
import { signToken } from "../../utils/cryptoHelper.js";
import { createTenantTestApp } from "../support/tenantTestApp.js";
import {
	fixtureUuid,
	purgeFixtureOrganizations,
} from "../support/fixtureOrganizations.js";

const NS = "dicomNoAutoDraftW71";
const ORG_ID = fixtureUuid(NS, 1);
const EXISTING_PATIENT_ID = fixtureUuid(NS, 2);
const EXISTING_CHART_NO = "W71-CARD-5501";

function buildSyntheticPart10Dicom(params: {
	studyUid: string;
	seriesUid: string;
	sopUid: string;
	patientName: string;
	patientId?: string;
	birthDate?: string;
	modality?: string;
}): Buffer {
	const metaElements: Buffer[] = [];
	const dataElements: Buffer[] = [];

	function pushEl(
		target: Buffer[],
		group: number,
		element: number,
		vr: string,
		valueStr: string,
	): void {
		const raw = Buffer.from(valueStr, "utf8");
		const padByte = vr === "UI" ? 0x00 : 0x20;
		const padded = raw.length % 2 === 1 ? Buffer.concat([raw, Buffer.from([padByte])]) : raw;
		const hdr = Buffer.alloc(8);
		hdr.writeUInt16LE(group, 0);
		hdr.writeUInt16LE(element, 2);
		hdr.write(vr, 4, 2, "ascii");
		hdr.writeUInt16LE(padded.length, 6);
		target.push(hdr, padded);
	}

	pushEl(metaElements, 0x0002, 0x0002, "UI", SOP_CLASS_CT_IMAGE_STORAGE);
	pushEl(metaElements, 0x0002, 0x0003, "UI", params.sopUid);
	pushEl(metaElements, 0x0002, 0x0010, "UI", TRANSFER_SYNTAX_EXPLICIT_VR_LITTLE_ENDIAN);

	const metaBody = Buffer.concat(metaElements);
	const groupLenHdr = Buffer.alloc(12);
	groupLenHdr.writeUInt16LE(0x0002, 0);
	groupLenHdr.writeUInt16LE(0x0000, 2);
	groupLenHdr.write("UL", 4, 2, "ascii");
	groupLenHdr.writeUInt16LE(4, 6);
	groupLenHdr.writeUInt32LE(metaBody.length, 8);

	pushEl(dataElements, 0x0008, 0x0005, "CS", "ISO_IR 192");
	pushEl(dataElements, 0x0008, 0x0016, "UI", SOP_CLASS_CT_IMAGE_STORAGE);
	pushEl(dataElements, 0x0008, 0x0018, "UI", params.sopUid);
	pushEl(dataElements, 0x0008, 0x0020, "DA", "20261110");
	pushEl(dataElements, 0x0008, 0x0060, "CS", params.modality ?? "CT");
	pushEl(dataElements, 0x0010, 0x0010, "PN", params.patientName);
	if (params.patientId) {
		pushEl(dataElements, 0x0010, 0x0020, "LO", params.patientId);
	}
	if (params.birthDate) {
		pushEl(dataElements, 0x0010, 0x0030, "DA", params.birthDate);
	}
	pushEl(dataElements, 0x0020, 0x000d, "UI", params.studyUid);
	pushEl(dataElements, 0x0020, 0x000e, "UI", params.seriesUid);

	const preamble = Buffer.alloc(128, 0);
	const magic = Buffer.from("DICM", "ascii");
	return Buffer.concat([preamble, magic, groupLenHdr, metaBody, ...dataElements]);
}

function buildMinimalZip(entries: Array<{ name: string; content: Buffer }>): Buffer {
	const localHeaders: Buffer[] = [];
	const centralHeaders: Buffer[] = [];
	let offset = 0;

	for (const entry of entries) {
		const nameBuf = Buffer.from(entry.name, "utf8");
		const compData = zlib.deflateRawSync(entry.content);

		const localHdr = Buffer.alloc(30);
		localHdr.writeUInt32LE(0x04034b50, 0);
		localHdr.writeUInt16LE(20, 4);
		localHdr.writeUInt16LE(8, 8);
		localHdr.writeUInt32LE(compData.length, 18);
		localHdr.writeUInt32LE(entry.content.length, 22);
		localHdr.writeUInt16LE(nameBuf.length, 26);
		localHeaders.push(localHdr, nameBuf, compData);

		const cdHdr = Buffer.alloc(46);
		cdHdr.writeUInt32LE(0x02014b50, 0);
		cdHdr.writeUInt16LE(20, 4);
		cdHdr.writeUInt16LE(20, 6);
		cdHdr.writeUInt16LE(8, 10);
		cdHdr.writeUInt32LE(compData.length, 20);
		cdHdr.writeUInt32LE(entry.content.length, 24);
		cdHdr.writeUInt16LE(nameBuf.length, 28);
		cdHdr.writeUInt32LE(offset, 42);
		centralHeaders.push(cdHdr, nameBuf);

		offset += 30 + nameBuf.length + compData.length;
	}

	const cdOffset = offset;
	const cdBuf = Buffer.concat(centralHeaders);
	const eocd = Buffer.alloc(22);
	eocd.writeUInt32LE(0x06054b50, 0);
	eocd.writeUInt16LE(entries.length, 8);
	eocd.writeUInt16LE(entries.length, 10);
	eocd.writeUInt32LE(cdBuf.length, 12);
	eocd.writeUInt32LE(cdOffset, 16);

	return Buffer.concat([...localHeaders, cdBuf, eocd]);
}

function buildAssociateRq(callingAe: string, calledAe: string, abstractSyntax: string): Buffer {
	const appCtx = Buffer.from("1.2.840.10008.3.1.1.1", "ascii");
	const appCtxItem = Buffer.alloc(4 + appCtx.length);
	appCtxItem.writeUInt8(0x10, 0);
	appCtxItem.writeUInt16BE(appCtx.length, 2);
	appCtx.copy(appCtxItem, 4);

	const absBuf = Buffer.from(abstractSyntax, "ascii");
	const absItem = Buffer.alloc(4 + absBuf.length);
	absItem.writeUInt8(0x30, 0);
	absItem.writeUInt16BE(absBuf.length, 2);
	absBuf.copy(absItem, 4);

	const tsBuf = Buffer.from(TRANSFER_SYNTAX_EXPLICIT_VR_LITTLE_ENDIAN, "ascii");
	const tsItem = Buffer.alloc(4 + tsBuf.length);
	tsItem.writeUInt8(0x40, 0);
	tsItem.writeUInt16BE(tsBuf.length, 2);
	tsBuf.copy(tsItem, 4);

	const pcSub = Buffer.concat([absItem, tsItem]);
	const pcItem = Buffer.alloc(8 + pcSub.length);
	pcItem.writeUInt8(0x20, 0);
	pcItem.writeUInt16BE(4 + pcSub.length, 2);
	pcItem.writeUInt8(1, 4);
	pcSub.copy(pcItem, 8);

	const fixedHdr = Buffer.alloc(68);
	fixedHdr.writeUInt16BE(0x0001, 0);
	fixedHdr.fill(0x20, 4, 20);
	fixedHdr.write(calledAe.slice(0, 16), 4, "ascii");
	fixedHdr.fill(0x20, 20, 36);
	fixedHdr.write(callingAe.slice(0, 16), 20, "ascii");

	const payload = Buffer.concat([fixedHdr, appCtxItem, pcItem]);
	const pdu = Buffer.alloc(6 + payload.length);
	pdu.writeUInt8(PDU_A_ASSOCIATE_RQ, 0);
	pdu.writeUInt32BE(payload.length, 2);
	payload.copy(pdu, 6);
	return pdu;
}

async function countOrgPatients(): Promise<number> {
	return withTenantReadCtx(ORG_ID, async (tx) => {
		const rows = await tx
			.select({ id: schema.patients.id })
			.from(schema.patients)
			.where(eq(schema.patients.organizationId, ORG_ID));
		return rows.length;
	});
}

describe("W71 / H-72 (MANDATE §4): Zero Phantom Draft Patients Across All Background DICOM Ingest Paths (PG18)", () => {
	let tempRoot = "";

	before(async () => {
		tempRoot = await fs.mkdtemp(path.join(os.tmpdir(), "dente-w71-no-draft-"));
		await purgeFixtureOrganizations([ORG_ID]);
		await withTenantWriteCtx(ORG_ID, async (tx) => {
			await tx
				.insert(schema.organizations)
				.values({ id: ORG_ID, name: "W71 Клиника Без Дублей Пациентов" })
				.onConflictDoNothing();
			const existingAdminProfile = {
				legacyCardNumber: EXISTING_CHART_NO,
				chartNumber: EXISTING_CHART_NO,
				medicalCardNumber: EXISTING_CHART_NO,
				vatechPatId: EXISTING_CHART_NO,
			};
			await tx.insert(schema.patients).values({
				id: EXISTING_PATIENT_ID,
				organizationId: ORG_ID,
				fullName: "Орлова Марина Сергеевна",
				birthDate: "1986-03-19",
				status: "active",
				administrativeProfile: existingAdminProfile,
			});
		});
	});

	after(async () => {
		await purgeFixtureOrganizations([ORG_ID]);
		await fs.rm(tempRoot, { recursive: true, force: true });
		await fs.rm(getPacsTenantStorageDir(ORG_ID), { recursive: true, force: true });
	});

	test("1. dicomPatientAutoBinder: дефолт autoCreateDraftIfNotFound=false, явный true работает, политики AE уважаются", async () => {
		const patientsBefore = await countOrgPatients();
		assert.equal(patientsBefore, 1);

		// (a) Неизвестный пациент без флага -> 0 новых записей, unassigned
		const unmatched = await resolveOrAutoCreatePatientForDicom(ORG_ID, {
			patientFullName: "Неизвестный Пациент Призрак",
			patientChartNumber: "NO-SUCH-CARD-999",
			patientBirthDate: "1991-07-08",
		});
		assert.equal(unmatched.patientId, null);
		assert.equal(unmatched.isNewPatientCreated, false);
		assert.equal(unmatched.bindingStatus, "unassigned");
		assert.equal(await countOrgPatients(), 1, "Фоновый резолвер не должен создавать пациентов по умолчанию");

		// (b) Существующий пациент по номеру карты -> auto_bound, 0 новых записей
		const matchedByChart = await resolveOrAutoCreatePatientForDicom(ORG_ID, {
			patientFullName: "ORLOVA MARINA",
			patientChartNumber: EXISTING_CHART_NO,
			patientBirthDate: "1986-03-19",
		});
		assert.equal(matchedByChart.patientId, EXISTING_PATIENT_ID);
		assert.equal(matchedByChart.isNewPatientCreated, false);
		assert.equal(matchedByChart.bindingStatus, "auto_bound");
		assert.equal(await countOrgPatients(), 1);

		// (c) Существующий пациент по транслитерации ФИО + ДР -> auto_bound, 0 новых записей
		const matchedByFio = await resolveOrAutoCreatePatientForDicom(ORG_ID, {
			patientFullName: "ORLOVA MARINA SERGEEVNA",
			patientChartNumber: null,
			patientBirthDate: "1986-03-19",
		});
		assert.equal(matchedByFio.patientId, EXISTING_PATIENT_ID);
		assert.equal(matchedByFio.isNewPatientCreated, false);
		assert.equal(matchedByFio.bindingStatus, "auto_bound");
		assert.equal(await countOrgPatients(), 1);

		// (d) Политика patient_id_only НЕ делает fuzzy-поиск по ФИО и не создает черновик
		const idOnlyMiss = await resolveOrAutoCreatePatientForDicom(ORG_ID, {
			patientFullName: "ORLOVA MARINA SERGEEVNA",
			patientChartNumber: null,
			patientBirthDate: "1986-03-19",
			autoBindPolicy: "patient_id_only",
		});
		assert.equal(idOnlyMiss.patientId, null);
		assert.equal(idOnlyMiss.bindingStatus, "unassigned");
		assert.equal(idOnlyMiss.isNewPatientCreated, false);

		// (e) Политика unassigned_inbox всегда отправляет в очередь разбора
		const inboxOnly = await resolveOrAutoCreatePatientForDicom(ORG_ID, {
			patientFullName: "Орлова Марина Сергеевна",
			patientChartNumber: EXISTING_CHART_NO,
			patientBirthDate: "1986-03-19",
			autoBindPolicy: "unassigned_inbox",
		});
		assert.equal(inboxOnly.patientId, null);
		assert.equal(inboxOnly.bindingStatus, "unassigned");
		assert.equal(inboxOnly.isNewPatientCreated, false);

		// (f) bindPatientFromDicomMetadata с дефолтным 3-м аргументом также не создает дублей
		const metaUnmatched = await bindPatientFromDicomMetadata(ORG_ID, {
			studyInstanceUid: "1.2.826.0.1.3680043.71.1",
			seriesInstanceUid: "1.2.826.0.1.3680043.71.1.1",
			sopInstanceUid: "1.2.826.0.1.3680043.71.1.1.1",
			sopClassUid: SOP_CLASS_CT_IMAGE_STORAGE,
			modalityRaw: "CT",
			modalityKind: "ct",
			studyDate: "2026-11-10",
			studyTime: null,
			patientFullName: "Фантомов Призрак Тестович",
			patientChartNumber: "GHOST-001",
			patientBirthDate: "1990-01-01",
			patientSex: "male",
			studyDescription: null,
			seriesDescription: null,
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
			kvp: null,
			ma: null,
			exposureTimeMs: null,
			exposureInMas: null,
			doseAreaProductDap: null,
			ctdiVol: null,
			estimatedEffectiveDoseMsv: null,
			suggestedStudyTitle: "КЛКТ",
			warnings: [],
		});
		assert.equal(metaUnmatched.patientId, null);
		assert.equal(metaUnmatched.isNewPatientCreated, false);
		assert.equal(metaUnmatched.bindingStatus, "unassigned");
		assert.equal(await countOrgPatients(), 1);

		// (g) Конфликт года рождения при полном совпадении ФИО -> блокировка автопривязки (<=50, unassigned, 0 дублей)
		const dobConflict = await resolveOrAutoCreatePatientForDicom(ORG_ID, {
			patientFullName: "Орлова Марина Сергеевна",
			patientChartNumber: null,
			patientBirthDate: "1998-03-19",
		});
		assert.equal(dobConflict.patientId, null);
		assert.equal(dobConflict.isNewPatientCreated, false);
		assert.equal(dobConflict.bindingStatus, "unassigned");
		assert.ok(
			dobConflict.bindingConfidence <= 50,
			`При конфликте года рождения уверенность должна быть <=50, получено: ${dobConflict.bindingConfidence}`,
		);
		assert.equal(await countOrgPatients(), 1);

		// (h) Явный autoCreateDraftIfNotFound: true создает черновик (проверяем и удаляем синтетическую строку)
		const explicitCreated = await resolveOrAutoCreatePatientForDicom(ORG_ID, {
			patientFullName: "Ручной Черновик Тестовый",
			patientChartNumber: "MANUAL-DRAFT-W71",
			patientBirthDate: "1994-06-15",
			autoCreateDraftIfNotFound: true,
		});
		assert.equal(explicitCreated.isNewPatientCreated, true);
		assert.ok(explicitCreated.patientId);
		assert.equal(explicitCreated.bindingStatus, "auto_bound");
		assert.equal(explicitCreated.matchMethod, "auto_created_from_dicom");
		await withTenantWriteCtx(ORG_ID, async (tx) => {
			await tx
				.delete(schema.patients)
				.where(
					and(
						eq(schema.patients.organizationId, ORG_ID),
						eq(schema.patients.id, explicitCreated.patientId ?? ""),
					),
				);
		});
		assert.equal(await countOrgPatients(), 1);
	});

	test("2. studyIngestCore (ingestBuffer / ingestBatch / ingestSeriesFolder): 0 новых пациентов, снимок сохранен в imaging_studies как unassigned", async () => {
		const patientsBefore = await countOrgPatients();

		// (a) ingestBuffer с ненайденным ФИО (без передачи autoCreateDraftIfNotFound)
		const bufUid = "1.2.826.0.1.3680043.71.200";
		const unmatchedBuf = buildSyntheticPart10Dicom({
			studyUid: bufUid,
			seriesUid: `${bufUid}.1`,
			sopUid: `${bufUid}.1.1`,
			patientName: "Опечаткин^Ненайденный^Тест",
			patientId: "UNKNOWN-BUF-71",
			birthDate: "19840512",
		});

		const bufRes = await dicomStudyIngestService.ingestBuffer(unmatchedBuf, {
			organizationId: ORG_ID,
			sourceKind: "pacs",
			sourceName: "W71 Buffer Test",
		});
		assert.equal(bufRes.patientId, null);
		assert.equal(bufRes.isNewPatientCreated, false);
		assert.equal(bufRes.bindingStatus, "unassigned");
		assert.equal(await countOrgPatients(), patientsBefore, "ingestBuffer не должен создавать дублей");

		// (b) ingestBatch с ненайденным ФИО
		const batchUid = "1.2.826.0.1.3680043.71.201";
		const batchSlice1 = buildSyntheticPart10Dicom({
			studyUid: batchUid,
			seriesUid: `${batchUid}.1`,
			sopUid: `${batchUid}.1.1`,
			patientName: "Батчевый^Фантом",
			patientId: "UNKNOWN-BATCH-71",
		});
		const batchRes = await dicomStudyIngestService.ingestBatch([batchSlice1], {
			organizationId: ORG_ID,
			sourceKind: "pacs",
			sourceName: "W71 Batch Test",
		});
		assert.equal(batchRes.patientId, null);
		assert.equal(batchRes.isNewPatientCreated, false);
		assert.equal(batchRes.bindingStatus, "unassigned");
		assert.equal(batchRes.newSlicesInserted, 1);

		// (c) ingestSeriesFolder с ненайденным ФИО
		const folderUid = "1.2.826.0.1.3680043.71.202";
		const seriesDir = path.join(tempRoot, "series_unmatched");
		await fs.mkdir(seriesDir, { recursive: true });
		await fs.writeFile(
			path.join(seriesDir, "slice_01.dcm"),
			buildSyntheticPart10Dicom({
				studyUid: folderUid,
				seriesUid: `${folderUid}.1`,
				sopUid: `${folderUid}.1.1`,
				patientName: "Папочный^Неизвестный",
				patientId: "UNKNOWN-FOLDER-71",
			}),
		);
		const folderRes = await dicomStudyIngestService.ingestSeriesFolder(seriesDir, {
			organizationId: ORG_ID,
			sourceKind: "folder_watch",
			sourceName: "W71 Series Folder Test",
		});
		assert.equal(folderRes.patientId, null);
		assert.equal(folderRes.isNewPatientCreated, false);
		assert.equal(folderRes.bindingStatus, "unassigned");
		assert.equal(folderRes.newSlicesInserted, 1);

		assert.equal(await countOrgPatients(), patientsBefore, "Ни один метод studyIngestCore не создал пациента");

		// Проверяем, что все 3 снимка сохранены в PG18 в статусе unassigned / needs_review
		const savedStudies = await withTenantReadCtx(ORG_ID, async (tx) =>
			tx
				.select()
				.from(schema.imagingStudies)
				.where(eq(schema.imagingStudies.organizationId, ORG_ID)),
		);
		for (const uid of [bufUid, batchUid, folderUid]) {
			const row = savedStudies.find((s) => s.studyInstanceUid === uid);
			assert.ok(row, `Исследование ${uid} обязано быть сохранено в imaging_studies`);
			assert.equal(row.patientId, null);
			assert.equal(row.bindingStatus, "unassigned");
			assert.equal(row.status, "needs_review");
		}

		// (d) Ручная перепривязка из очереди переводит исследование в manual_bound / available
		const rebound = await rebindStudyToPatient(ORG_ID, bufRes.studyId, EXISTING_PATIENT_ID);
		assert.equal(rebound.bindingStatus, "manual_bound");
		assert.equal(rebound.patientId, EXISTING_PATIENT_ID);
		const [reboundRow] = await withTenantReadCtx(ORG_ID, async (tx) =>
			tx
				.select()
				.from(schema.imagingStudies)
				.where(
					and(
						eq(schema.imagingStudies.organizationId, ORG_ID),
						eq(schema.imagingStudies.id, bufRes.studyId),
					),
				)
				.limit(1),
		);
		assert.equal(reboundRow?.patientId, EXISTING_PATIENT_ID);
		assert.equal(reboundRow?.status, "available");

		// (e) Существующий пациент привязывается штатно без создания дубля
		const matchedUid = "1.2.826.0.1.3680043.71.203";
		const matchedBuf = buildSyntheticPart10Dicom({
			studyUid: matchedUid,
			seriesUid: `${matchedUid}.1`,
			sopUid: `${matchedUid}.1.1`,
			patientName: "ORLOVA^MARINA^SERGEEVNA",
			patientId: EXISTING_CHART_NO,
			birthDate: "19860319",
		});
		const matchedRes = await dicomStudyIngestService.ingestBuffer(matchedBuf, {
			organizationId: ORG_ID,
			sourceKind: "pacs",
			sourceName: "W71 Matched Test",
		});
		assert.equal(matchedRes.patientId, EXISTING_PATIENT_ID);
		assert.equal(matchedRes.isNewPatientCreated, false);
		assert.equal(matchedRes.bindingStatus, "auto_bound");
		assert.equal(await countOrgPatients(), patientsBefore);
	});

	test("3. DicomCrawlerDaemon (crawler/ingestPipeline): папка и ZIP-архив с ненайденным ФИО создают 0 пациентов и сохраняют снимок", async () => {
		const patientsBefore = await countOrgPatients();
		const cacheDir = path.join(tempRoot, "crawler_cache");
		await fs.mkdir(cacheDir, { recursive: true });
		const crawler = new DicomCrawlerDaemon({
			enabled: false,
			watchPaths: [tempRoot],
			cacheDir,
			autoUnpack: true,
			defaultOrganizationId: ORG_ID,
		});

		// (a) Распакованная папка
		const folderUid = "1.2.826.0.1.3680043.71.300";
		const watchFolder = path.join(tempRoot, "crawler_unmatched_folder");
		await fs.mkdir(watchFolder, { recursive: true });
		await fs.writeFile(
			path.join(watchFolder, "CT_001.dcm"),
			buildSyntheticPart10Dicom({
				studyUid: folderUid,
				seriesUid: `${folderUid}.1`,
				sopUid: `${folderUid}.1.1`,
				patientName: "Краулер^Папочный^Призрак",
				patientId: "CRAWL-FOLDER-404",
			}),
		);
		const folderStudy = await crawler.processFolderCandidate(watchFolder, ORG_ID);
		assert.ok(folderStudy);
		assert.equal(folderStudy.patientId, null);

		// (b) ZIP-архив
		const zipUid = "1.2.826.0.1.3680043.71.301";
		const zipPath = path.join(tempRoot, "crawler_unmatched_archive.zip");
		await fs.writeFile(
			zipPath,
			buildMinimalZip([
				{
					name: "DICOM/CT_001.dcm",
					content: buildSyntheticPart10Dicom({
						studyUid: zipUid,
						seriesUid: `${zipUid}.1`,
						sopUid: `${zipUid}.1.1`,
						patientName: "Краулер^Архивный^Призрак",
						patientId: "CRAWL-ZIP-404",
					}),
				},
			]),
		);
		const zipStudy = await crawler.processArchiveCandidate(zipPath, ORG_ID);
		assert.ok(zipStudy);
		assert.equal(zipStudy.patientId, null);

		assert.equal(await countOrgPatients(), patientsBefore, "Crawler не должен создавать дублей пациентов");

		const rows = await withTenantReadCtx(ORG_ID, async (tx) =>
			tx
				.select()
				.from(schema.imagingStudies)
				.where(eq(schema.imagingStudies.organizationId, ORG_ID)),
		);
		for (const uid of [folderUid, zipUid]) {
			const row = rows.find((r) => r.studyInstanceUid === uid);
			assert.ok(row, `Crawler study ${uid} обязана быть в imaging_studies`);
			assert.equal(row.patientId, null);
			assert.equal(row.bindingStatus, "unassigned");
			assert.equal(row.status, "needs_review");
		}
	});

	test("4. VatechDirectBridgeService: снимок (.jpg + .tag) без пациента НЕ теряется и НЕ создает пациента-дубля", async () => {
		const patientsBefore = await countOrgPatients();
		const bridge = new VatechDirectBridgeService(ORG_ID);
		const vatechDir = path.join(tempRoot, "vatech_frames");
		await fs.mkdir(vatechDir, { recursive: true });

		// (a) Ненайденный пациент в .tag + .jpg
		const unmatchedImg = path.join(vatechDir, "Vatech_Unmatched_36.jpg");
		const unmatchedTag = path.join(vatechDir, "Vatech_Unmatched_36.tag");
		await fs.writeFile(unmatchedImg, Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0xff, 0xd9]));
		await fs.writeFile(
			unmatchedTag,
			"PATIENTID=VAT-UNKNOWN-404\nPATIENTNAME=Призраков^Ватех^Тестович\nDOB=1987-04-12\nDATE=2026-11-10\nKV=65\nMA=7\nSEC=0.14\nTOOTH=36\n",
		);

		await bridge.ingestLocalFile(unmatchedImg);
		// Повторный прогон тем же файлом после «перезапуска» моста (новый инстанс -> пустой processedFiles) НЕ должен создавать дубль в imaging_studies при patientId IS NULL
		const restartedBridge = new VatechDirectBridgeService(ORG_ID);
		await restartedBridge.ingestLocalFile(unmatchedImg);
		assert.equal(await countOrgPatients(), patientsBefore, "Vatech bridge не должен создавать пациента-дубля");

		const vatechUnmatchedRows = await withTenantReadCtx(ORG_ID, async (tx) =>
			tx
				.select()
				.from(schema.imagingStudies)
				.where(
					and(
						eq(schema.imagingStudies.organizationId, ORG_ID),
						eq(schema.imagingStudies.dicomPatientId, "VAT-UNKNOWN-404"),
					),
				),
		);
		assert.equal(vatechUnmatchedRows.length, 1, "Снимок Vatech без пациента ОБЯЗАН сохраниться ровно в 1 экземпляре (дедуп по SHA-256 при patientId IS NULL)!");
		const savedUnmatched = vatechUnmatchedRows[0];
		assert.ok(savedUnmatched);
		assert.equal(savedUnmatched.patientId, null);
		assert.equal(savedUnmatched.bindingStatus, "unassigned");
		assert.equal(savedUnmatched.status, "needs_review");
		assert.equal(savedUnmatched.dicomPatientName, "Призраков Ватех Тестович");
		assert.equal(savedUnmatched.dicomBirthDate, "1987-04-12");
		assert.equal(savedUnmatched.toothCode, "36");

		// (b) Существующий пациент в .tag + .jpg -> привязывается и зеркалируется в xray_scans
		const matchedImg = path.join(vatechDir, "Vatech_Matched_46.jpg");
		const matchedTag = path.join(vatechDir, "Vatech_Matched_46.tag");
		await fs.writeFile(matchedImg, Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x46, 0xff, 0xd9]));
		await fs.writeFile(
			matchedTag,
			`PATIENTID=${EXISTING_CHART_NO}\nPATIENTNAME=Орлова^Марина^Сергеевна\nDOB=1986-03-19\nKV=70\nMA=6\nSEC=0.12\nTOOTH=46\n`,
		);

		await bridge.ingestLocalFile(matchedImg);
		assert.equal(await countOrgPatients(), patientsBefore);

		const matchedXrays = await withTenantReadCtx(ORG_ID, async (tx) =>
			tx
				.select()
				.from(schema.xrayScans)
				.where(
					and(
						eq(schema.xrayScans.organizationId, ORG_ID),
						eq(schema.xrayScans.patientId, EXISTING_PATIENT_ID),
						eq(schema.xrayScans.toothCode, "46"),
					),
				),
		);
		assert.equal(matchedXrays.length, 1, "Привязанный снимок Vatech должен зеркалироваться в xray_scans");
	});

	test("5. C-STORE SCP Server: policy resolver и живой TCP C-STORE при отсутствии маршрута или patient_id_then_name_dob НЕ создают дублей", async () => {
		const patientsBefore = await countOrgPatients();

		// (a) Проверка resolveCStoreIngestBindingOptions для всех политик и null-маршрута
		assert.deepEqual(resolveCStoreIngestBindingOptions(null), {
			autoCreateDraftIfNotFound: false,
			autoBindPolicy: "patient_id_then_name_dob",
		});
		assert.deepEqual(
			resolveCStoreIngestBindingOptions({ autoBindPolicy: "patient_id_then_name_dob" }),
			{ autoCreateDraftIfNotFound: false, autoBindPolicy: "patient_id_then_name_dob" },
		);
		assert.deepEqual(
			resolveCStoreIngestBindingOptions({ autoBindPolicy: "patient_id_only" }),
			{ autoCreateDraftIfNotFound: false, autoBindPolicy: "patient_id_only" },
		);
		assert.deepEqual(
			resolveCStoreIngestBindingOptions({ autoBindPolicy: "unassigned_inbox" }),
			{ autoCreateDraftIfNotFound: false, autoBindPolicy: "unassigned_inbox" },
		);

		// (b) Живой TCP C-STORE с ненайденным ФИО при отсутствии AE route
		const server = new DicomCStoreScpServer({
			port: 0,
			calledAeTitle: "DENTE_W71_SCP",
			defaultOrganizationId: ORG_ID,
		});
		await server.start(0);
		const port = server.getPort();

		const scpStudyUid = `1.2.826.0.1.3680043.71.500.${Date.now()}`;
		const scpSeriesUid = `${scpStudyUid}.1`;
		const scpSopUid = `${scpSeriesUid}.1`;
		const dcmPayload = buildSyntheticPart10Dicom({
			studyUid: scpStudyUid,
			seriesUid: scpSeriesUid,
			sopUid: scpSopUid,
			patientName: "Сетевой^Ненайденный^Кт",
			patientId: "SCP-UNKNOWN-404",
			birthDate: "19930115",
		});

		try {
			await new Promise<void>((resolve, reject) => {
				const sock = net.connect(port, "127.0.0.1", () => {
					sock.write(buildAssociateRq("PLANMECA_SCU", "DENTE_W71_SCP", SOP_CLASS_CT_IMAGE_STORAGE));
				});
				let phase = 0;
				let rx = Buffer.alloc(0);
				sock.on("data", (chunk: Buffer) => {
					rx = Buffer.concat([rx, chunk]);
					if (phase === 0 && rx.length >= 6 && rx[0] === PDU_A_ASSOCIATE_AC) {
						const pduLen = 6 + rx.readUInt32BE(2);
						if (rx.length >= pduLen) {
							rx = rx.subarray(pduLen);
							phase = 1;
							const cmd = buildDimseCommand([
								createDimseElement(0x0000, 0x0002, encodeDicomUid(SOP_CLASS_CT_IMAGE_STORAGE)),
								createDimseUsElement(0x0000, 0x0100, COMMAND_C_STORE_RQ),
								createDimseUsElement(0x0000, 0x0110, 1),
								createDimseUsElement(0x0000, 0x0700, 0),
								createDimseUsElement(0x0000, 0x0800, 0x0000),
								createDimseElement(0x0000, 0x1000, encodeDicomUid(scpSopUid)),
							]);
							sock.write(wrapDimseInPDataTf(1, cmd, true));
							sock.write(wrapDimseInPDataTf(1, dcmPayload, false));
						}
					} else if (phase === 1 && rx.length >= 6 && rx[0] === PDU_P_DATA_TF) {
						const rel = Buffer.alloc(6);
						rel.writeUInt8(PDU_A_RELEASE_RQ, 0);
						sock.write(rel);
						sock.end();
						resolve();
					}
				});
				sock.on("error", reject);
			});
		} finally {
			await server.stop();
		}

		assert.equal(await countOrgPatients(), patientsBefore, "C-STORE SCP не должен создавать пациента-дубля");

		const [scpStudyRow] = await withTenantReadCtx(ORG_ID, async (tx) =>
			tx
				.select()
				.from(schema.imagingStudies)
				.where(
					and(
						eq(schema.imagingStudies.organizationId, ORG_ID),
						eq(schema.imagingStudies.studyInstanceUid, scpStudyUid),
					),
				)
				.limit(1),
		);
		assert.ok(scpStudyRow, "Снимок из C-STORE SCP должен быть сохранен в imaging_studies");
		assert.equal(scpStudyRow.patientId, null);
		assert.equal(scpStudyRow.bindingStatus, "unassigned");
		assert.equal(scpStudyRow.status, "needs_review");
		assert.equal(scpStudyRow.dicomPatientId, "SCP-UNKNOWN-404");

		// (c) Повторная отправка того же буфера с patientId=null через studyIngestCore НЕ создает вторую строку в imaging_studies
		const repeatBufRes = await dicomStudyIngestService.ingestBuffer(dcmPayload, {
			organizationId: ORG_ID,
			sourceKind: "pacs",
			sourceName: "W71 Repeat Dedup Test",
		});
		assert.equal(repeatBufRes.studyId, scpStudyRow.id);
		assert.equal(repeatBufRes.isDuplicate, true);
		assert.equal(repeatBufRes.patientId, null);

		const dupCheckRows = await withTenantReadCtx(ORG_ID, async (tx) =>
			tx
				.select({ id: schema.imagingStudies.id })
				.from(schema.imagingStudies)
				.where(
					and(
						eq(schema.imagingStudies.organizationId, ORG_ID),
						eq(schema.imagingStudies.studyInstanceUid, scpStudyUid),
					),
				),
		);
		assert.equal(dupCheckRows.length, 1, "Повторный прием снимка с patientId=null обязан дедуплицироваться до 1 записи");
	});

	test("6. Видимость всех непривязанных снимков (studyIngestCore + Crawler + Vatech + C-STORE) в запросе очереди GET /api/imaging/daemon/pending", async () => {
		const pendingRows = await withTenantReadCtx(ORG_ID, async (tx) =>
			tx
				.select({
					id: schema.imagingStudies.id,
					patientId: schema.imagingStudies.patientId,
					bindingStatus: schema.imagingStudies.bindingStatus,
					status: schema.imagingStudies.status,
					dicomPatientId: schema.imagingStudies.dicomPatientId,
					sourceKind: schema.imagingStudies.sourceKind,
				})
				.from(schema.imagingStudies)
				.where(
					and(
						eq(schema.imagingStudies.organizationId, ORG_ID),
						inArray(schema.imagingStudies.bindingStatus, ["pending_review", "unassigned"]),
						ne(schema.imagingStudies.status, "failed"),
					),
				),
		);

		const pendingPatientIds = new Set(pendingRows.map((r) => r.dicomPatientId));
		assert.ok(pendingPatientIds.has("UNKNOWN-BATCH-71"), "Снимок из studyIngestCore (batch) должен быть в очереди");
		assert.ok(pendingPatientIds.has("UNKNOWN-FOLDER-71"), "Снимок из studyIngestCore (folder) должен быть в очереди");
		assert.ok(pendingPatientIds.has("CRAWL-FOLDER-404"), "Снимок из DicomCrawlerDaemon (folder) должен быть в очереди");
		assert.ok(pendingPatientIds.has("CRAWL-ZIP-404"), "Снимок из DicomCrawlerDaemon (zip) должен быть в очереди");
		assert.ok(pendingPatientIds.has("VAT-UNKNOWN-404"), "Снимок из VatechDirectBridge должен быть в очереди");
		assert.ok(pendingPatientIds.has("SCP-UNKNOWN-404"), "Снимок из C-STORE SCP должен быть в очереди");
		for (const row of pendingRows) {
			assert.equal(row.patientId, null);
			assert.equal(row.bindingStatus, "unassigned");
			assert.equal(row.status, "needs_review");
		}
	});

	test("7. Анти-Hydrogen архитектурный храповик: в apps/api/src/services/dicom/**/*.ts запрещены дефолты autoCreateDraftIfNotFound=true и autoBindPolicy!==unassigned", async () => {
		const dicomServicesRoot = path.resolve(
			path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, "$1")),
			"../../services/dicom",
		);
		const { scannedFiles, violations } =
			await scanDicomServicesForAutoDraftDefaults(dicomServicesRoot);
		assert.ok(scannedFiles >= 10, `Ожидалось >=10 файлов в services/dicom, найдено: ${scannedFiles}`);

		assert.deepEqual(
			violations,
			[],
			`MANDATE §4: фоновый инжест КТ/РГ не имеет права плодить пациентов-дублей! Обнаружены запрещенные дефолты:\n${violations.join("\n")}`,
		);
	});

	test("8. Гомонимы (полные тёзки без уточняющей ДР) -> pending_review и syncExistingStudyPatientBinding сохраняет needs_review", async () => {
		const homonym1Id = fixtureUuid(NS, 21);
		const homonym2Id = fixtureUuid(NS, 22);
		const homonymStudyId = fixtureUuid(NS, 23);

		await withTenantWriteCtx(ORG_ID, async (tx) => {
			await tx.insert(schema.patients).values([
				{
					id: homonym1Id,
					organizationId: ORG_ID,
					fullName: "Соколов Алексей Петрович",
					birthDate: "1982-05-10",
					status: "active",
				},
				{
					id: homonym2Id,
					organizationId: ORG_ID,
					fullName: "Соколов Алексей Петрович",
					birthDate: "1982-05-10",
					status: "active",
				},
			]);
			await tx.insert(schema.imagingStudies).values({
				id: homonymStudyId,
				organizationId: ORG_ID,
				patientId: null,
				kind: "cbct",
				title: "W71 Homonym Test Study",
				capturedAt: new Date("2026-11-10T10:00:00Z"),
				sourceKind: "pacs",
				sourceName: "W71 Homonym Test",
				status: "needs_review",
				bindingStatus: "unassigned",
				bindingConfidence: 0,
				studyInstanceUid: `1.2.826.0.1.3680043.71.800.${Date.now()}`,
			});
		});

		try {
			const patientsBefore = await countOrgPatients();
			const homonymRes = await resolveOrAutoCreatePatientForDicom(ORG_ID, {
				patientFullName: "Соколов Алексей Петрович",
				patientChartNumber: null,
				patientBirthDate: null,
			});
			assert.equal(homonymRes.bindingStatus, "pending_review", "Полные тёзки обязаны уходить на ручной разбор, а не в auto_bound");
			assert.equal(homonymRes.isNewPatientCreated, false);
			assert.equal(await countOrgPatients(), patientsBefore);

			await withTenantWriteCtx(ORG_ID, async (tx) => {
				await syncExistingStudyPatientBinding(
					homonymStudyId,
					null,
					homonymRes,
					tx,
					ORG_ID,
				);
			});

			const [updatedRow] = await withTenantReadCtx(ORG_ID, async (tx) =>
				tx
					.select({
						patientId: schema.imagingStudies.patientId,
						bindingStatus: schema.imagingStudies.bindingStatus,
						status: schema.imagingStudies.status,
					})
					.from(schema.imagingStudies)
					.where(
						and(
							eq(schema.imagingStudies.organizationId, ORG_ID),
							eq(schema.imagingStudies.id, homonymStudyId),
						),
					)
					.limit(1),
			);
			assert.ok(updatedRow);
			assert.equal(updatedRow.bindingStatus, "pending_review");
			assert.equal(
				updatedRow.status,
				"needs_review",
				"syncExistingStudyPatientBinding не должен переводить pending_review в status='available'",
			);
		} finally {
			await withTenantWriteCtx(ORG_ID, async (tx) => {
				await tx
					.delete(schema.imagingStudies)
					.where(
						and(
							eq(schema.imagingStudies.organizationId, ORG_ID),
							eq(schema.imagingStudies.id, homonymStudyId),
						),
					);
				await tx
					.delete(schema.patients)
					.where(
						and(
							eq(schema.patients.organizationId, ORG_ID),
							inArray(schema.patients.id, [homonym1Id, homonym2Id]),
						),
					);
			});
		}
	});

	test("9. W71 solo_doctor vs network_clinic RBAC in dicomRoutes: solo_doctor manages Watch Folder & pending queue, network_clinic doctor gets 403 DoctorsNotAllowed", async () => {
		const SOLO_ORG = fixtureUuid(NS, 70);
		const NET_ORG = fixtureUuid(NS, 71);
		const SOLO_DOC = fixtureUuid(NS, 72);
		const NET_DOC = fixtureUuid(NS, 73);

		await purgeFixtureOrganizations([SOLO_ORG, NET_ORG]);
		await withTenantWriteCtx(SOLO_ORG, async (tx) => {
			await tx.insert(schema.organizations).values({
				id: SOLO_ORG,
				name: "W71 Соло Врач КТ",
				clinicMode: "solo_doctor",
			});
			await tx.insert(schema.users).values({
				id: SOLO_DOC,
				organizationId: SOLO_ORG,
				fullName: "Д-р Соло КТ",
				role: "doctor",
				isActive: true,
			});
		});
		await withTenantWriteCtx(NET_ORG, async (tx) => {
			await tx.insert(schema.organizations).values({
				id: NET_ORG,
				name: "W71 Сеть Клиник КТ",
				clinicMode: "network_clinic",
			});
			await tx.insert(schema.users).values({
				id: NET_DOC,
				organizationId: NET_ORG,
				fullName: "Д-р Сетевой КТ",
				role: "doctor",
				isActive: true,
			});
		});

		const secret = authTokenSecret();
		const soloClinicTok = signToken({ organizationId: SOLO_ORG }, secret, 3600);
		const netClinicTok = signToken({ organizationId: NET_ORG }, secret, 3600);
		const soloSess = await issueStaffSession({
			organizationId: SOLO_ORG,
			user: { id: SOLO_DOC, role: "doctor", fullName: "Д-р Соло КТ" },
		});
		const netSess = await issueStaffSession({
			organizationId: NET_ORG,
			user: { id: NET_DOC, role: "doctor", fullName: "Д-р Сетевой КТ" },
		});

		const app = createTenantTestApp();
		await registerDicomRoutes(app);
		await app.ready();

		try {
			// solo_doctor: allowed to configure Watch Folder and read pending queue
			const soloConfigRes = await app.inject({
				method: "POST",
				url: "/api/imaging/daemon/config",
				headers: {
					[CLINIC_TOKEN_HEADER]: soloClinicTok,
					[STAFF_TOKEN_HEADER]: soloSess.staffToken,
					"content-type": "application/json",
				},
				payload: { autoUnpack: true, enabled: false },
			});
			assert.equal(soloConfigRes.statusCode, 200, `solo_doctor must be allowed to configure daemon: ${soloConfigRes.body}`);

			const soloPendingRes = await app.inject({
				method: "GET",
				url: "/api/imaging/daemon/pending",
				headers: {
					[CLINIC_TOKEN_HEADER]: soloClinicTok,
					[STAFF_TOKEN_HEADER]: soloSess.staffToken,
				},
			});
			assert.equal(soloPendingRes.statusCode, 200, `solo_doctor must read pending queue: ${soloPendingRes.body}`);

			// network_clinic: doctor stays blocked with 403 DoctorsNotAllowed on daemon management
			const netConfigRes = await app.inject({
				method: "POST",
				url: "/api/imaging/daemon/config",
				headers: {
					[CLINIC_TOKEN_HEADER]: netClinicTok,
					[STAFF_TOKEN_HEADER]: netSess.staffToken,
					"content-type": "application/json",
				},
				payload: { autoUnpack: true },
			});
			assert.equal(netConfigRes.statusCode, 403, `network_clinic doctor must get 403: ${netConfigRes.body}`);
			assert.equal(netConfigRes.json().error, "DoctorsNotAllowed");

			const netStartRes = await app.inject({
				method: "POST",
				url: "/api/imaging/daemon/start",
				headers: {
					[CLINIC_TOKEN_HEADER]: netClinicTok,
					[STAFF_TOKEN_HEADER]: netSess.staffToken,
				},
			});
			assert.equal(netStartRes.statusCode, 403, `network_clinic doctor must get 403 on start: ${netStartRes.body}`);
			assert.equal(netStartRes.json().error, "DoctorsNotAllowed");
		} finally {
			invalidateStaffSessionCache(SOLO_DOC, SOLO_ORG);
			invalidateStaffSessionCache(NET_DOC, NET_ORG);
			await app.close();
			await purgeFixtureOrganizations([SOLO_ORG, NET_ORG]);
		}
	});
});
