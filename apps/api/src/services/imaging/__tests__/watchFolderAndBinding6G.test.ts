/**
 * watchFolderAndBinding6G.test.ts — 6G Live SUT tests for 08P Watch Folder P1:
 * 1. bindingOrchestrator bounded SQL candidate lookup on live PG18 (120+ patients, Cyrillic<->Latin
 *    transliteration, typos, `c`->`ц`, homonyms, birth-year conflict -45, activeChairId, 0 auto-drafts)
 * 2. .7z & .rar DICOM inspection and safe unpack reusing archiveContainers.ts (zero Viewer.exe/.bat,
 *    Zip-Slip/encrypted/@listfile/size limit rejections, study_manifest.json creation)
 * 3. directoryWatcher findArchivesAndFolders discovery for .zip / .7z / .rar
 * 4. dicomCrawlerDaemon env-autostart config validation & Fastify onReady/onClose lifecycle
 */

import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import fs from "node:fs";
import fsp from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { after, before, describe, it } from "node:test";
import { promisify } from "node:util";
import sevenBin from "7zip-bin";
import Fastify from "fastify";
import { eq } from "drizzle-orm";
import {
	autoBindUnassignedStudies,
	DICOM_CANDIDATE_NAME_LIMIT,
	matchPatientForDicom,
	selectPatientCandidatesForDicom,
} from "../../../routes/imaging/fioBinding/bindingOrchestrator.js";
import {
	inspectArchiveForDicom,
	unpackArchive,
} from "../../dicom/crawler/archiveInspector.js";
import { findArchivesAndFolders } from "../../dicom/crawler/directoryWatcher.js";
import { dicomCrawlerDaemon } from "../../dicom/DicomCrawlerDaemon.js";
import {
	resolveDicomCrawlerAutostartConfig,
	setupBackgroundWorkers,
} from "../../../serverModules/lifecycleHooks.js";
import { withTenantReadCtx } from "../../../db/rls.js";
import * as schema from "../../../db/schema.js";
import {
	fixtureUuid,
	withFixtureTenant,
} from "../../../tests/support/fixtureOrganizations.js";

const execFileAsync = promisify(execFile);

function makeSyntheticDicomSlice(
	studyUid: string,
	patientName = "Petrov^Ivan",
	modality = "CT",
	sopUid?: string,
): Buffer {
	const elements: Buffer[] = [];
	const addEl = (group: number, el: number, vr: string, val: string) => {
		const raw = Buffer.from(val, "utf8");
		const padded = raw.length % 2 === 1 ? Buffer.concat([raw, Buffer.from("\0")]) : raw;
		const hdr = Buffer.alloc(8);
		hdr.writeUInt16LE(group, 0);
		hdr.writeUInt16LE(el, 2);
		hdr.write(vr, 4, 2, "ascii");
		hdr.writeUInt16LE(padded.length, 6);
		elements.push(hdr, padded);
	};
	const resolvedSop = sopUid ?? `${studyUid}.1`;
	addEl(0x0002, 0x0002, "UI", "1.2.840.10008.5.1.4.1.1.2");
	addEl(0x0002, 0x0003, "UI", resolvedSop);
	addEl(0x0002, 0x0010, "UI", "1.2.840.10008.1.2.1");
	addEl(0x0008, 0x0016, "UI", "1.2.840.10008.5.1.4.1.1.2");
	addEl(0x0008, 0x0018, "UI", resolvedSop);
	addEl(0x0008, 0x0020, "DA", "20261201");
	addEl(0x0008, 0x0060, "CS", modality);
	addEl(0x0010, 0x0010, "PN", patientName);
	addEl(0x0010, 0x0030, "DA", "19850412");
	addEl(0x0020, 0x000d, "UI", studyUid);
	addEl(0x0020, 0x000e, "UI", `${studyUid}.series1`);
	return Buffer.concat([Buffer.alloc(128, 0), Buffer.from("DICM", "ascii"), ...elements]);
}

const CRC_TABLE = (() => {
	const table = new Uint32Array(256);
	for (let i = 0; i < 256; i += 1) {
		let c = i;
		for (let k = 0; k < 8; k += 1) {
			c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
		}
		table[i] = c >>> 0;
	}
	return table;
})();

function crc32(buf: Buffer): number {
	let crc = 0xffffffff;
	for (let i = 0; i < buf.length; i += 1) {
		crc = (CRC_TABLE[(crc ^ (buf[i] ?? 0)) & 0xff] ?? 0) ^ (crc >>> 8);
	}
	return (crc ^ 0xffffffff) >>> 0;
}

function buildMinimalRar4Archive(
	entries: Array<{ name: string; content: Buffer; encrypted?: boolean }>,
): Buffer {
	const marker = Buffer.from([0x52, 0x61, 0x72, 0x21, 0x1a, 0x07, 0x00]);
	const mainHdr = Buffer.alloc(13);
	mainHdr[2] = 0x73;
	mainHdr.writeUInt16LE(0x0000, 3);
	mainHdr.writeUInt16LE(13, 5);
	mainHdr.writeUInt16LE(crc32(mainHdr.subarray(2)) & 0xffff, 0);

	const parts: Buffer[] = [marker, mainHdr];
	for (const entry of entries) {
		const nameBuf = Buffer.from(entry.name, "utf8");
		const hdrSize = 32 + nameBuf.length;
		const fileHdr = Buffer.alloc(hdrSize);
		fileHdr[2] = 0x74;
		fileHdr.writeUInt16LE(0x8000 | (entry.encrypted ? 0x04 : 0x00), 3);
		fileHdr.writeUInt16LE(hdrSize, 5);
		fileHdr.writeUInt32LE(entry.content.length, 7);
		fileHdr.writeUInt32LE(entry.content.length, 11);
		fileHdr[15] = 2;
		fileHdr.writeUInt32LE(crc32(entry.content), 16);
		fileHdr.writeUInt32LE(0x54000000, 20);
		fileHdr[24] = 29;
		fileHdr[25] = 0x30;
		fileHdr.writeUInt16LE(nameBuf.length, 26);
		fileHdr.writeUInt32LE(0x20, 28);
		nameBuf.copy(fileHdr, 32);
		fileHdr.writeUInt16LE(crc32(fileHdr.subarray(2)) & 0xffff, 0);
		parts.push(fileHdr, entry.content);
	}

	const endHdr = Buffer.alloc(7);
	endHdr[2] = 0x7b;
	endHdr.writeUInt16LE(0x4000, 3);
	endHdr.writeUInt16LE(7, 5);
	endHdr.writeUInt16LE(crc32(endHdr.subarray(2)) & 0xffff, 0);
	parts.push(endHdr);
	return Buffer.concat(parts);
}

describe("08P Watch Folder P1: bounded SQL binding, .7z/.rar archive reuse, and env autostart", () => {
	const orgId = fixtureUuid("watchFolderBinding08P", 1);
	const clinicId = fixtureUuid("watchFolderBinding08P", 3);
	const chairId = fixtureUuid("watchFolderBinding08P", 2);
	const petrovId = fixtureUuid("watchFolderBinding08P", 10);
	const kuznecovId = fixtureUuid("watchFolderBinding08P", 11);
	const homonym1Id = fixtureUuid("watchFolderBinding08P", 12);
	const homonym2Id = fixtureUuid("watchFolderBinding08P", 13);
	const chairPatientId = fixtureUuid("watchFolderBinding08P", 14);
	const unknownStudyId = fixtureUuid("watchFolderBinding08P", 90);

	let tempDir = "";

	before(async () => {
		tempDir = await fsp.mkdtemp(path.join(os.tmpdir(), "dente-08p-watch-"));

		await withFixtureTenant(orgId, async (tx) => {
			await tx
				.insert(schema.organizations)
				.values({ id: orgId, name: "Тест 08P Watch Folder" })
				.onConflictDoNothing();
			await tx
				.delete(schema.imagingStudies)
				.where(eq(schema.imagingStudies.organizationId, orgId));
			await tx
				.insert(schema.clinics)
				.values({ id: clinicId, organizationId: orgId, name: "Филиал КТ-1" })
				.onConflictDoNothing();
			await tx
				.insert(schema.chairs)
				.values({ id: chairId, organizationId: orgId, clinicId, name: "Кресло КТ-1" })
				.onConflictDoNothing();

			const fillerPatients = Array.from({ length: 120 }, (_, i) => ({
				id: fixtureUuid("watchFolderBinding08PFiller", i + 1),
				organizationId: orgId,
				fullName: `Пациент Тестовый Номер${i + 1} Сергеевич`,
				birthDate: `199${i % 10}-0${(i % 9) + 1}-1${i % 9}`,
				status: "active" as const,
			}));

			await tx
				.insert(schema.patients)
				.values([
					...fillerPatients,
					{
						id: petrovId,
						organizationId: orgId,
						fullName: "Петров Иван Алексеевич",
						birthDate: "1985-04-12",
						status: "active",
					},
					{
						id: kuznecovId,
						organizationId: orgId,
						fullName: "Кузнецов Сергей Владимирович",
						birthDate: "1979-08-21",
						status: "active",
					},
					{
						id: homonym1Id,
						organizationId: orgId,
						fullName: "Соколов Дмитрий",
						birthDate: null,
						status: "active",
					},
					{
						id: homonym2Id,
						organizationId: orgId,
						fullName: "Соколов Дмитрий",
						birthDate: null,
						status: "active",
					},
					{
						id: chairPatientId,
						organizationId: orgId,
						fullName: "Мельников Артём Олегович",
						birthDate: "1992-03-10",
						status: "active",
					},
				])
				.onConflictDoNothing();

			const now = new Date();
			await tx
				.delete(schema.appointments)
				.where(eq(schema.appointments.organizationId, orgId));
			await tx
				.insert(schema.appointments)
				.values({
					id: fixtureUuid("watchFolderBinding08P", 30),
					organizationId: orgId,
					patientId: chairPatientId,
					chairId,
					status: "in_treatment",
					startsAt: new Date(now.getTime() - 15 * 60_000),
					endsAt: new Date(now.getTime() + 45 * 60_000),
					reason: "Прицельный снимок",
				})
				.onConflictDoNothing();

			await tx
				.insert(schema.imagingStudies)
				.values({
					id: unknownStudyId,
					organizationId: orgId,
					patientId: null,
					kind: "cbct",
					title: "Нераспознанная КЛКТ",
					capturedAt: now,
					sourceKind: "folder_watch",
					sourceName: "test",
					status: "needs_review",
					studyInstanceUid: `1.2.840.99999.08p.${orgId}`,
					dicomPatientName: "Зыхъ Эяюй",
					bindingStatus: "unassigned",
				})
				.onConflictDoNothing();
		});
	});

	after(async () => {
		dicomCrawlerDaemon.stop();
		await withFixtureTenant(orgId, async (tx) => {
			await tx.delete(schema.imagingStudies).where(eq(schema.imagingStudies.organizationId, orgId));
			await tx.delete(schema.appointments).where(eq(schema.appointments.organizationId, orgId));
			await tx.delete(schema.patients).where(eq(schema.patients.organizationId, orgId));
			await tx.delete(schema.chairs).where(eq(schema.chairs.organizationId, orgId));
			await tx.delete(schema.syncTombstones).where(eq(schema.syncTombstones.organizationId, orgId));
			await tx.delete(schema.clinics).where(eq(schema.clinics.organizationId, orgId));
			await tx.delete(schema.syncTombstones).where(eq(schema.syncTombstones.organizationId, orgId));
			await tx.delete(schema.organizations).where(eq(schema.organizations.id, orgId));
		});
		if (tempDir && fs.existsSync(tempDir)) {
			await fsp.rm(tempDir, { recursive: true, force: true });
		}
	});

	it("1. bindingOrchestrator matches Latin translit, `c`->`ц`, typos & DOB on 125-patient PG18 without full-table scan", async () => {
		const initialPatientCount = await withTenantReadCtx(orgId, async (tx) => {
			const rows = await tx
				.select({ id: schema.patients.id })
				.from(schema.patients)
				.where(eq(schema.patients.organizationId, orgId));
			return rows.length;
		});
		assert.equal(initialPatientCount, 125);

		// Bounded cap: generic token matching all 120 filler rows must stop at <= DICOM_CANDIDATE_NAME_LIMIT (50)
		const boundedCandidates = await withTenantReadCtx(orgId, async (tx) =>
			selectPatientCandidatesForDicom(
				tx,
				orgId,
				{ dicomPatientName: "Тестовый Номер" },
				"Тестовый Номер",
			),
		);
		assert.ok(boundedCandidates.length > 0);
		assert.ok(
			boundedCandidates.length <= DICOM_CANDIDATE_NAME_LIMIT,
			`Expected <= ${DICOM_CANDIDATE_NAME_LIMIT} SQL candidates, got ${boundedCandidates.length}`,
		);

		// Latin DICOM export -> Cyrillic PG18 patient (`PETROV^IVAN` -> `Петров Иван Алексеевич`)
		const translitMatch = await matchPatientForDicom(orgId, {
			dicomPatientName: "PETROV^IVAN",
			dicomBirthDate: "19850412",
		});
		assert.equal(translitMatch.status, "auto_bound");
		assert.equal(translitMatch.patientId, petrovId);
		assert.ok(translitMatch.confidence >= 92);

		// Translit ambiguity `c` -> `ц` (`KUZNECOV^SERGEY` -> `Кузнецов Сергей Владимирович`)
		const kuznecovMatch = await matchPatientForDicom(orgId, {
			dicomPatientName: "KUZNECOV^SERGEY",
			dicomBirthDate: "19790821",
		});
		assert.equal(kuznecovMatch.status, "auto_bound");
		assert.equal(kuznecovMatch.patientId, kuznecovId);

		// Typo in surname (`PETROF^IVAN` -> stem `петр` + pg_trgm `word_similarity`)
		const typoMatch = await matchPatientForDicom(orgId, {
			dicomPatientName: "PETROF^IVAN",
			dicomBirthDate: "19850412",
		});
		assert.equal(typoMatch.status, "auto_bound");
		assert.equal(typoMatch.patientId, petrovId);

		// First-char typo (`QETROV^IVAN`) caught via exact DOB path
		const dobRescueMatch = await matchPatientForDicom(orgId, {
			dicomPatientName: "QETROV^IVAN",
			dicomBirthDate: "19850412",
		});
		assert.equal(dobRescueMatch.patientId, petrovId);
		assert.ok(dobRescueMatch.confidence >= 60);

		// Birth-year conflict penalty (-45, capped <= 50) blocks auto_bound even for exact FIO!
		const conflictMatch = await matchPatientForDicom(orgId, {
			dicomPatientName: "PETROV^IVAN",
			dicomBirthDate: "19600412",
		});
		assert.equal(conflictMatch.status, "unassigned");
		assert.ok(conflictMatch.confidence <= 50);

		// Homonyms without DOB -> pending_review collision, never auto_bound
		const homonymMatch = await matchPatientForDicom(orgId, {
			dicomPatientName: "SOKOLOV^DMITRIY",
			dicomBirthDate: null,
		});
		assert.equal(homonymMatch.status, "pending_review");
		assert.equal(homonymMatch.matchMethod, "homonym_collision_pending_review");

		const now = new Date();
		const chairCandidates = await withTenantReadCtx(orgId, async (tx) =>
			selectPatientCandidatesForDicom(
				tx,
				orgId,
				{ dicomPatientName: "НераспознанноеИмя" },
				"НераспознанноеИмя",
				{ activeChairId: chairId, capturedAt: now },
			),
		);
		assert.ok(chairCandidates.some((c) => c.id === chairPatientId));

		// Batch autoBindUnassignedStudies must create 0 phantom draft patients
		const scanSummary = await autoBindUnassignedStudies(orgId);
		assert.equal(scanSummary.scanned, 1);
		assert.equal(scanSummary.unassigned, 1);
		const afterPatientCount = await withTenantReadCtx(orgId, async (tx) => {
			const rows = await tx
				.select({ id: schema.patients.id })
				.from(schema.patients)
				.where(eq(schema.patients.organizationId, orgId));
			return rows.length;
		});
		assert.equal(afterPatientCount, 125, "autoBindUnassignedStudies must create zero draft patients");
	});

	it("2. .7z & .rar Watch Folder reuse archiveContainers.ts: inspect, unpack DICOM only, block .exe/Zip-Slip/encrypted", async () => {
		const stage7z = path.join(tempDir, "stage7z");
		const dicomDir7z = path.join(stage7z, "DICOM");
		await fsp.mkdir(dicomDir7z, { recursive: true });
		const study7zUid = "1.2.840.113619.2.55.77001";
		await fsp.writeFile(
			path.join(dicomDir7z, "CT_0001.dcm"),
			makeSyntheticDicomSlice(study7zUid, "Petrov^Ivan", "CT", `${study7zUid}.1`),
		);
		await fsp.writeFile(path.join(stage7z, "Viewer.exe"), Buffer.from("MZ_FAKE_VIEWER"));
		await fsp.writeFile(path.join(stage7z, "dropper.bat"), Buffer.from("@echo off"));

		const archive7z = path.join(tempDir, "petrov_cbct.7z");
		await execFileAsync(sevenBin.path7za, ["a", "-y", archive7z, dicomDir7z, path.join(stage7z, "Viewer.exe"), path.join(stage7z, "dropper.bat")], {
			windowsHide: true,
		});

		const rarStudyUid = "1.2.840.113619.2.55.88001";
		const archiveRar = path.join(tempDir, "kuznecov_cbct.rar");
		await fsp.writeFile(
			archiveRar,
			buildMinimalRar4Archive([
				{ name: "DICOM/CT_0001.dcm", content: makeSyntheticDicomSlice(rarStudyUid, "Kuznecov^Sergey", "CT") },
				{ name: "Viewer.exe", content: Buffer.from("MZ_FAKE") },
				{ name: "run.cmd", content: Buffer.from("echo hi") },
			]),
		);

		// Directory discovery finds .7z and .rar archives alongside .zip
		const found = await findArchivesAndFolders(tempDir, 2);
		assert.ok(found.archives.includes(archive7z));
		assert.ok(found.archives.includes(archiveRar));

		// .7z inspection & unpack filter out Viewer.exe and dropper.bat
		const errors7z: string[] = [];
		const insp7z = await inspectArchiveForDicom(archive7z, errors7z);
		assert.equal(insp7z.isDicomArchive, true);
		assert.equal(insp7z.studyInstanceUid, study7zUid);
		assert.equal(insp7z.patientName, "Petrov Ivan");
		assert.equal(insp7z.sliceCount, 1);

		const dest7z = path.join(tempDir, "out7z");
		const junk7z: number[] = [];
		const extracted7z = await unpackArchive(
			archive7z,
			dest7z,
			{ studyInstanceUid: study7zUid, patientFullName: "Petrov Ivan" },
			{ onJunkSkipped: (bytes) => junk7z.push(bytes) },
			errors7z,
		);
		assert.equal(extracted7z.length, 1);
		assert.equal(path.basename(extracted7z[0] ?? ""), "CT_0001.dcm");
		assert.equal(fs.existsSync(path.join(dest7z, "Viewer.exe")), false);
		assert.equal(fs.existsSync(path.join(dest7z, "dropper.bat")), false);
		assert.equal(fs.existsSync(path.join(dest7z, "study_manifest.json")), true);
		assert.ok(junk7z.length >= 2, "Viewer.exe and dropper.bat must be counted as skipped junk");

		// .rar inspection & unpack filter out Viewer.exe and run.cmd
		const errorsRar: string[] = [];
		const inspRar = await inspectArchiveForDicom(archiveRar, errorsRar);
		assert.equal(inspRar.isDicomArchive, true);
		assert.equal(inspRar.studyInstanceUid, rarStudyUid);
		assert.equal(inspRar.patientName, "Kuznecov Sergey");
		assert.equal(inspRar.sliceCount, 1);

		const destRar = path.join(tempDir, "outRar");
		const extractedRar = await unpackArchive(
			archiveRar,
			destRar,
			{ studyInstanceUid: rarStudyUid, patientFullName: "Kuznecov Sergey" },
			undefined,
			errorsRar,
		);
		assert.equal(extractedRar.length, 1);
		assert.equal(fs.existsSync(path.join(destRar, "Viewer.exe")), false);
		assert.equal(fs.existsSync(path.join(destRar, "run.cmd")), false);
		assert.equal(fs.existsSync(path.join(destRar, "study_manifest.json")), true);

		// Malicious Zip-Slip & encrypted RAR archives must be rejected cleanly
		const slipRar = path.join(tempDir, "slip.rar");
		await fsp.writeFile(
			slipRar,
			buildMinimalRar4Archive([
				{ name: "../../escape.dcm", content: makeSyntheticDicomSlice("1.2.840.1.999") },
			]),
		);
		const slipInsp = await inspectArchiveForDicom(slipRar);
		assert.equal(slipInsp.isDicomArchive, false);

		const encRar = path.join(tempDir, "encrypted.rar");
		await fsp.writeFile(
			encRar,
			buildMinimalRar4Archive([
				{ name: "DICOM/secret.dcm", content: makeSyntheticDicomSlice("1.2.840.1.998"), encrypted: true },
			]),
		);
		const encErrors: string[] = [];
		const encInsp = await inspectArchiveForDicom(encRar, encErrors);
		assert.equal(encInsp.isDicomArchive, false);
		assert.ok(encErrors.some((e) => /парол|зашифров/i.test(e)));
	});

	it("3. resolveDicomCrawlerAutostartConfig & Fastify onReady/onClose lifecycle", async () => {
		const validOrg = fixtureUuid("watchFolderBinding08P", 77);
		assert.deepEqual(resolveDicomCrawlerAutostartConfig({}), { kind: "disabled" });
		assert.equal(
			resolveDicomCrawlerAutostartConfig({ DENTE_DICOM_WATCH_PATHS: tempDir }).kind,
			"invalid",
		);
		assert.equal(
			resolveDicomCrawlerAutostartConfig({
				DENTE_DICOM_WATCH_PATHS: tempDir,
				DENTE_DICOM_DEFAULT_ORG_ID: "not-a-uuid",
			}).kind,
			"invalid",
		);
		assert.equal(
			resolveDicomCrawlerAutostartConfig({
				DENTE_DICOM_WATCH_PATHS: "\\\\attacker\\share",
				DENTE_DICOM_DEFAULT_ORG_ID: validOrg,
			}).kind,
			"invalid",
		);
		assert.equal(
			resolveDicomCrawlerAutostartConfig({
				DENTE_DICOM_WATCH_PATHS: `${tempDir}${path.sep}..${path.sep}escape`,
				DENTE_DICOM_DEFAULT_ORG_ID: validOrg,
			}).kind,
			"invalid",
		);

		const enabled = resolveDicomCrawlerAutostartConfig({
			DENTE_DICOM_WATCH_PATHS: `${tempDir};${tempDir}`,
			DENTE_DICOM_DEFAULT_ORG_ID: validOrg,
		});
		assert.equal(enabled.kind, "enabled");
		if (enabled.kind === "enabled") {
			assert.equal(enabled.watchPaths.length, 1);
			assert.equal(enabled.defaultOrganizationId, validOrg);
		}

		// Use a dedicated empty dir so the background startup scan cannot race against after() cleanup
		const autostartDir = await fsp.mkdtemp(path.join(os.tmpdir(), "dente-08p-autostart-"));
		const prevPaths = process.env.DENTE_DICOM_WATCH_PATHS;
		const prevOrg = process.env.DENTE_DICOM_DEFAULT_ORG_ID;
		const prevRole = process.env.DENTE_PROCESS_ROLE;
		process.env.DENTE_DICOM_WATCH_PATHS = autostartDir;
		process.env.DENTE_DICOM_DEFAULT_ORG_ID = orgId;
		delete process.env.DENTE_PROCESS_ROLE;

		const app = Fastify({ logger: false });
		try {
			await setupBackgroundWorkers(app, {
				startTelegramWorker: false,
				startCommunicationWorker: false,
				startMigrationWorker: false,
				startDaemonScheduler: false,
				startEgiszWorker: false,
			});
			await app.ready();
			assert.equal(dicomCrawlerDaemon.isRunning(), true);
			assert.equal(dicomCrawlerDaemon.getStatus().defaultOrganizationId, orgId);
			await app.close();
			assert.equal(dicomCrawlerDaemon.isRunning(), false);
			for (let waitMs = 0; waitMs < 3000 && dicomCrawlerDaemon.getStatus().isScanning; waitMs += 25) {
				await new Promise((resolve) => setTimeout(resolve, 25));
			}
		} finally {
			dicomCrawlerDaemon.stop();
			if (prevPaths === undefined) delete process.env.DENTE_DICOM_WATCH_PATHS;
			else process.env.DENTE_DICOM_WATCH_PATHS = prevPaths;
			if (prevOrg === undefined) delete process.env.DENTE_DICOM_DEFAULT_ORG_ID;
			else process.env.DENTE_DICOM_DEFAULT_ORG_ID = prevOrg;
			if (prevRole === undefined) delete process.env.DENTE_PROCESS_ROLE;
			else process.env.DENTE_PROCESS_ROLE = prevRole;
			await fsp.rm(autostartDir, { recursive: true, force: true });
		}
	});
});
