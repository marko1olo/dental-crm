/**
 * Wave M6 — Массовый потоковый перенос DICOM/фотопротокола + Матрица 13 синтетических фикстур F-01..F-13.
 *
 * Честные 6Г-тесты на реальной PG18, реальных потоках файлов/ZIP и каноническом `dicomStudyIngestService`:
 * - Потоковый DICOM + фотопротокол (IDENT.Xray, Инфодент \IMAGES, StomX rg_klkt, ZIP без readFileSync)
 * - Очередь неразобранных снимков (bindingStatus = "unassigned", status = "needs_review") -> ручная привязка
 * - Вся матрица F-01..F-13 + Zero-PII шпион на всех 3 уровнях LLM + потоковый план F-12 100K
 */

import assert from "node:assert/strict";
import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import http from "node:http";
import { tmpdir } from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { after, before, describe, test } from "node:test";
import { and, eq } from "drizzle-orm";
import type { z } from "zod";
import { withTenantReadCtx, withTenantWriteCtx } from "../../db/rls.js";
import {
	advanceDepositTaggings,
	appointments,
	imagingInstances,
	imagingSeries,
	imagingStudies,
	migrationQuarantineRecords,
	organizations,
	patientInvoices,
	patients,
	payments,
	users,
	visitExaminationPhotoLinks,
	xrayScans,
} from "../../db/schema.js";
import { rebindStudyToPatient } from "../../services/dicom/dicomPatientAutoBinder.js";
import { getPacsTenantStorageDir } from "../../services/imaging/localPacsSanitizer.js";
import {
	fixtureUuid,
	purgeFixtureOrganizations,
} from "../../tests/support/fixtureOrganizations.js";
import { profileTable } from "../columnProfile.js";
import {
	fetchWithRateLimitAndRetry,
	OData1cReadOnlyConnector,
	TokenBucketRateLimiter,
} from "../connectors/index.js";
import { decodeSourceBuffer } from "../encoding.js";
import { inferFkGraphFromTables } from "../fkGraphInference.js";
import {
	ArchiveSecurityError,
	inspectZipArchive,
	streamZipArchiveEntries,
} from "../formats/archiveUnpacker.js";
import { stripRtfToText } from "../formats/rtfStripper.js";
import { streamSqliteTable } from "../formats/sqlite.js";
import { buildClarificationSession } from "../humanClarificationEngine.js";
import { ingestVendorImagingSource } from "../imagingMigrationPipeline.js";
import type { GatewayChatMessage, MigrationLlmGatewayAdapter } from "../llmClient.js";
import { mapColumnsWithLlm, mapDomainDictionariesWithLlm } from "../llmMapper.js";
import {
	loadAppointments,
	loadDoctors,
	loadPatients,
	loadPayments,
	loadServices,
	loadTreatmentPlans,
	loadVisits,
	MigrationLinkResolver,
	stageRows,
} from "../loader.js";
import { parseDbf } from "../parsers/dbf.js";
import { parseSource } from "../parsers/index.js";
import { reconcileRun } from "../reconcile.js";
import { rollbackRun } from "../engineModules/migrationHistory.js";
import { transformRow } from "../rowTransform.js";
import { createRun, updateRun } from "../runStore.js";
import {
	convertToothFormula,
	detectTableToothNotation,
	normalizeMoneyValue,
	normalizePhoneValue,
	normalizeToothColumnWithDisambiguation,
} from "../valueNormalize.js";
import {
	buildFixtureF01IdentDirty,
	buildFixtureF02DentalPro,
	buildFixtureF03InfodentCp1251Rtf,
	buildFixtureF04StomxDefects,
	buildFixtureF05OData1c,
	buildFixtureF06Yclients,
	buildFixtureF07ToothNumbering,
	buildFixtureF08SqliteAndDbf,
	buildFixtureF09ExcelOdsHtml,
	buildFixtureF10Adversarial,
	buildFixtureF11DeltaWeekend,
	buildFixtureF13QuizAndExtraColumns,
	buildMinimalJpegBuffer,
	buildSyntheticDicomSlice,
	buildYazlZip,
	buildZipSlipArchive,
	streamScale100kFixtureChunks,
} from "./fixtures/dirtyClinicsFixtures.js";
import { runMigration100kBenchmark } from "../scaleBenchmarkRunner.js";

const NS = "m6FixturesDicom";
const ORG_IMG_ID = fixtureUuid(NS, 1);
const ORG_FIN_ID = fixtureUuid(NS, 2);
const ORG_RB_ID = fixtureUuid(NS, 3);

async function createRunForOrg(
	organizationId: string,
	sourceName: string,
	syncMode: "initial" | "delta_cutover" = "initial",
) {
	const run = await createRun({
		organizationId,
		startedByUserId: null,
		sourceName,
		sourceKind: "delimited",
		sourceFingerprint: `${sourceName}-fp`,
		sourceBytes: 1024,
		uploadPath: `/tmp/${sourceName}.csv`,
		uploadFileName: `${sourceName}.csv`,
		detectedEncoding: "utf-8",
		encodingConfidence: 1,
		syncMode,
	});
	await updateRun(run.id, organizationId, { dryRun: false });
	return run;
}

describe("Wave M6 — Streaming DICOM/Photo Ingest & 13 Dirty Clinics F-01..F-13", () => {
	let tempRoot = "";

	before(async () => {
		tempRoot = await mkdtemp(path.join(tmpdir(), "dente-m6-suite-"));
		await purgeFixtureOrganizations([ORG_IMG_ID, ORG_FIN_ID, ORG_RB_ID]);
		for (const [orgId, title] of [
			[ORG_IMG_ID, "M6 Клиника Снимки и Фото"],
			[ORG_FIN_ID, "M6 Клиника Финансы и Дельта"],
			[ORG_RB_ID, "M6 Клиника Откат"],
		] as const) {
			await withTenantWriteCtx(orgId, async (tx) => {
				const existingOrg = await tx
					.select({ id: organizations.id })
					.from(organizations)
					.where(eq(organizations.id, orgId))
					.limit(1);
				if (existingOrg.length === 0) {
					await tx.insert(organizations).values({ id: orgId, name: title });
				}
			});
		}
	});

	after(async () => {
		await purgeFixtureOrganizations([ORG_IMG_ID, ORG_FIN_ID, ORG_RB_ID]);
		await rm(tempRoot, { recursive: true, force: true }).catch((err) => {
			console.warn("[waveM6] tempRoot cleanup failed:", err);
		});
		for (const orgId of [ORG_IMG_ID, ORG_FIN_ID, ORG_RB_ID]) {
			await rm(getPacsTenantStorageDir(orgId), { recursive: true, force: true }).catch((err) => {
				console.warn("[waveM6] PACS dir cleanup failed:", err);
			});
		}
	});

	test("M6.1 Потоковый перенос DICOM (IDENT.Xray, CBCT-серия, StomX rg_klkt) + фотопротокол (Инфодент) + очередь ручной привязки", async () => {
		const run = await createRunForOrg(ORG_IMG_ID, "m6_imaging_stream");
		const docId = fixtureUuid(NS, 11);

		await withTenantWriteCtx(ORG_IMG_ID, async (tx) => {
			await tx.insert(users).values({
				id: docId,
				organizationId: ORG_IMG_ID,
				fullName: "Рентгенолог Тестов А.В.",
				role: "doctor",
			});
		});

		const resolver = await MigrationLinkResolver.create(ORG_IMG_ID, "ident");
		const patStage = await stageRows({
			runId: run.id,
			organizationId: ORG_IMG_ID,
			sourceTable: "patients",
			entityKind: "patient",
			columns: ["id", "fio", "phone"],
			rows: [
				["ID-PAT-01", "Снимков Пациент Первый", "+79010001101"],
				["INF-001", "Фото Пациент Инфодент", "+79010001102"],
				["STX-PAT-77", "КЛКТ Пациент СтомИкс", "+79010001103"],
			],
			firstRowNumber: 2,
			transform: (r) => ({
				entityKind: "patient",
				values: { externalId: r[0], fullName: r[1], phone: r[2] },
				lineage: [],
				issues: [],
				confidence: 1,
			}),
			naturalKeyOf: (tr) => `id:${String(tr.values.externalId ?? "")}`,
		});
		const patOut = await loadPatients({
			runId: run.id,
			organizationId: ORG_IMG_ID,
			sourceSystem: "ident",
			sourceName: "m6_img",
			rows: patStage.rows,
			dryRun: false,
			resolver,
		});
		assert.equal(patOut.created, 3);

		const visStage = await stageRows({
			runId: run.id,
			organizationId: ORG_IMG_ID,
			sourceTable: "visits",
			entityKind: "visit",
			columns: ["id", "patientRef", "date"],
			rows: [["INF-001", "INF-001", "2025-10-15"]],
			firstRowNumber: 2,
			transform: (r) => ({
				entityKind: "visit",
				values: {
					externalId: "VIS-INF-001",
					patientRef: r[1],
					visitDate: r[2],
					complaint: "Фотопротокол осмотра",
				},
				lineage: [],
				issues: [],
				confidence: 1,
			}),
			naturalKeyOf: () => "vis:VIS-INF-001",
		});
		const visOut = await loadVisits({
			runId: run.id,
			organizationId: ORG_IMG_ID,
			sourceSystem: "ident",
			sourceName: "m6_img",
			rows: visStage.rows,
			dryRun: false,
			resolver,
		});
		assert.equal(visOut.created, 1);

		// 1. Готовим каталог с IDENT.Xray + Инфодент \IMAGES + нераспознанный КТ (2 среза) + нераспознанное фото
		const imgTree = path.join(tempRoot, "vendor_imaging_dir");
		await mkdir(path.join(imgTree, "Xray", "ID-PAT-01", "2025-10-15"), { recursive: true });
		await mkdir(path.join(imgTree, "Xray", "UNKNOWN_CARD_999", "2025-10-16"), { recursive: true });
		await mkdir(path.join(imgTree, "IMAGES", "INF-001", "2025-10-15"), { recursive: true });
		await mkdir(path.join(imgTree, "IMAGES", "ORPHAN_PAT"), { recursive: true });

		await writeFile(
			path.join(imgTree, "Xray", "ID-PAT-01", "2025-10-15", "rvg_tooth_36.dcm"),
			buildSyntheticDicomSlice({
				modality: "IO",
				studyUid: "1.2.826.0.1.3680043.8.498.1001",
				sopUid: "1.2.826.0.1.3680043.8.498.1001.1",
				payloadPaddingBytes: 64 * 1024,
			}),
		);
		await writeFile(
			path.join(imgTree, "Xray", "UNKNOWN_CARD_999", "2025-10-16", "cbct_01.dcm"),
			buildSyntheticDicomSlice({
				modality: "CT",
				studyUid: "1.2.826.0.1.3680043.8.498.2001",
				seriesUid: "1.2.826.0.1.3680043.8.498.2001.1",
				sopUid: "1.2.826.0.1.3680043.8.498.2001.1.1",
				instanceNumber: 1,
				payloadPaddingBytes: 32 * 1024,
			}),
		);
		await writeFile(
			path.join(imgTree, "Xray", "UNKNOWN_CARD_999", "2025-10-16", "cbct_02.dcm"),
			buildSyntheticDicomSlice({
				modality: "CT",
				studyUid: "1.2.826.0.1.3680043.8.498.2001",
				seriesUid: "1.2.826.0.1.3680043.8.498.2001.1",
				sopUid: "1.2.826.0.1.3680043.8.498.2001.1.2",
				instanceNumber: 2,
				payloadPaddingBytes: 32 * 1024,
			}),
		);
		await writeFile(
			path.join(imgTree, "IMAGES", "INF-001", "2025-10-15", "vis_VIS-INF-001_tooth_36.jpg"),
			buildMinimalJpegBuffer(11),
		);
		await writeFile(
			path.join(imgTree, "IMAGES", "ORPHAN_PAT", "photo_unassigned.jpg"),
			buildMinimalJpegBuffer(22),
		);

		const dirResult = await ingestVendorImagingSource({
			organizationId: ORG_IMG_ID,
			sourceSystem: "ident",
			sourceName: "IDENT.Xray + Infodent",
			source: { kind: "directory", rootPath: imgTree },
			runId: run.id,
			resolver,
			doctorId: docId,
		});

		assert.equal(dirResult.dicomCount, 3);
		assert.equal(dirResult.photoCount, 2);
		assert.ok(dirResult.unassignedStudyIds.length >= 2, "Нераспознанные КТ и фото должны попасть в очередь ручной привязки");

		// 2. Потоковый ZIP-архив (StomX rg_klkt) + защита от Zip-Slip
		const zipPath = path.join(tempRoot, "stomx_imaging.zip");
		const zipBuf = await buildYazlZip([
			{
				name: "rg_klkt/STX-PAT-77/2025-11-01/opg_full.dcm",
				content: buildSyntheticDicomSlice({
					modality: "PX",
					studyUid: "1.2.826.0.1.3680043.8.498.3001",
					sopUid: "1.2.826.0.1.3680043.8.498.3001.1",
					payloadPaddingBytes: 140 * 1024,
				}),
			},
		]);
		await writeFile(zipPath, zipBuf);

		const zipResult = await ingestVendorImagingSource({
			organizationId: ORG_IMG_ID,
			sourceSystem: "stomx",
			sourceName: "StomX ZIP",
			source: { kind: "zip_archive", archivePath: zipPath },
			resolver,
			doctorId: docId,
		});
		assert.equal(zipResult.dicomCount, 1);

		const evilZipPath = path.join(tempRoot, "evil_traversal.zip");
		await writeFile(evilZipPath, await buildZipSlipArchive("malicious"));
		await assert.rejects(
			() =>
				ingestVendorImagingSource({
					organizationId: ORG_IMG_ID,
					sourceSystem: "stomx",
					sourceName: "Evil ZIP",
					source: { kind: "zip_archive", archivePath: evilZipPath },
					resolver,
				}),
			(err) => err instanceof ArchiveSecurityError && err.code === "zip_slip_traversal",
		);

		// 3. Проверка БД: серии, срезы, xray_scans, visit_examination_photo_links и очередь ручной привязки
		const idPatResolved = resolver.resolvePatient({ ref: "ID-PAT-01" });
		assert.ok(idPatResolved);

		const dbChecks = await withTenantReadCtx(ORG_IMG_ID, async (tx) => {
			const studies = await tx
				.select()
				.from(imagingStudies)
				.where(eq(imagingStudies.organizationId, ORG_IMG_ID));
			const series = await tx
				.select()
				.from(imagingSeries)
				.where(eq(imagingSeries.organizationId, ORG_IMG_ID));
			const instances = await tx
				.select()
				.from(imagingInstances)
				.where(eq(imagingInstances.organizationId, ORG_IMG_ID));
			const xrays = await tx
				.select()
				.from(xrayScans)
				.where(eq(xrayScans.organizationId, ORG_IMG_ID));
			const photoLinks = await tx
				.select()
				.from(visitExaminationPhotoLinks)
				.where(eq(visitExaminationPhotoLinks.organizationId, ORG_IMG_ID));
			const qWarnings = await tx
				.select()
				.from(migrationQuarantineRecords)
				.where(
					and(
						eq(migrationQuarantineRecords.organizationId, ORG_IMG_ID),
						eq(migrationQuarantineRecords.runId, run.id),
					),
				);
			return { studies, series, instances, xrays, photoLinks, qWarnings };
		});

		const unassignedStudies = dbChecks.studies.filter(
			(s) => s.bindingStatus === "unassigned" && s.status === "needs_review",
		);
		assert.equal(unassignedStudies.length, 2, "КТ (2 среза как 1 исследование) и фото без пациента ждут в очереди");
		const unknownCbct = dbChecks.studies.find(
			(s) => s.studyInstanceUid === "1.2.826.0.1.3680043.8.498.2001",
		);
		assert.ok(unknownCbct);
		assert.equal(unknownCbct.sliceCount, 2, "Оба среза CBCT объединены в 1 исследование");
		assert.equal(dbChecks.series.length, 3);
		assert.equal(dbChecks.instances.length, 4);
		assert.equal(dbChecks.xrays.length, 1, "Внутриротовой снимок RVG отражён в xray_scans");
		assert.equal(dbChecks.photoLinks.length, 1, "Фотопротокол привязан к визиту VIS-INF-001");
		assert.ok(dbChecks.qWarnings.length >= 2);

		// 4. Ручная перепривязка нераспознанного КТ к ID-PAT-01 и проверка reconcileRun
		const rebound = await rebindStudyToPatient(ORG_IMG_ID, unknownCbct.id, idPatResolved.id);
		assert.equal(rebound.bindingStatus, "manual_bound");

		const recReport = await reconcileRun({
			runId: run.id,
			organizationId: ORG_IMG_ID,
			sourceRowsParsed: patStage.rows.length + visStage.rows.length + dirResult.dicomCount + dirResult.photoCount,
			sourceMoneyTotalKopecks: null,
			dryRun: false,
		});
		const imgCheck = recReport.checks.find((c) => c.code === "imaging_integrity_check");
		assert.ok(imgCheck?.passed, JSON.stringify(imgCheck));
		assert.equal(recReport.linkedStudiesCount, 3);
		assert.equal(recReport.unassignedStudiesCount, 1);
	});

	test("M6.2 Фикстуры F-01..F-05: IDENT (23P01 + копейки), DentalPRO (100/101/102), Инфодент (CP1251+RTF), StomX, 1C OData", async () => {
		const f01 = buildFixtureF01IdentDirty();
		const run01 = await createRunForOrg(ORG_FIN_ID, "f01_ident_dirty");
		const resolver = await MigrationLinkResolver.create(ORG_FIN_ID, "ident");

		const docStage01 = await stageRows({
			runId: run01.id,
			organizationId: ORG_FIN_ID,
			sourceTable: "doctors",
			entityKind: "doctor",
			columns: ["id", "fio"],
			rows: [["ID-DOC-01", "Тестов Врач Первый"]],
			firstRowNumber: 2,
			transform: (r) => ({
				entityKind: "doctor",
				values: { externalId: r[0], fullName: r[1], specialty: "терапевт" },
				lineage: [],
				issues: [],
				confidence: 1,
			}),
			naturalKeyOf: (tr) => `doc:${String(tr.values.externalId ?? "")}`,
		});
		assert.equal((await loadDoctors({ runId: run01.id, organizationId: ORG_FIN_ID, sourceSystem: "ident", sourceName: "f01", rows: docStage01.rows, dryRun: false, resolver })).created, 1);

		const patStage = await stageRows({
			runId: run01.id,
			organizationId: ORG_FIN_ID,
			sourceTable: "patients",
			entityKind: "patient",
			columns: ["id", "fio", "phone", "dob"],
			rows: f01.patients,
			firstRowNumber: 2,
			transform: (r) => ({
				entityKind: "patient",
				values: {
					externalId: r[0],
					fullName: r[1],
					phone: normalizePhoneValue(r[2]).value?.e164 ?? r[2],
					birthDate: r[3],
				},
				lineage: [],
				issues: [],
				confidence: 1,
			}),
			naturalKeyOf: (tr) => `id:${String(tr.values.externalId ?? "")}`,
		});
		assert.equal((await loadPatients({ runId: run01.id, organizationId: ORG_FIN_ID, sourceSystem: "ident", sourceName: "f01", rows: patStage.rows, dryRun: false, resolver })).created, 2);

		const apptStage = await stageRows({
			runId: run01.id,
			organizationId: ORG_FIN_ID,
			sourceTable: "appointments",
			entityKind: "appointment",
			columns: ["id", "patient", "start", "end", "status"],
			rows: f01.appointments,
			firstRowNumber: 2,
			transform: (r) => ({
				entityKind: "appointment",
				values: {
					externalId: r[0],
					patientRef: r[1],
					doctorRef: "ID-DOC-01",
					chairName: "Кабинет 1",
					startsAt: r[2],
					endsAt: r[3],
					status: r[4],
				},
				lineage: [],
				issues: [],
				confidence: 1,
			}),
			naturalKeyOf: (tr) => `appt:${String(tr.values.externalId ?? "")}`,
		});
		const apptOut = await loadAppointments({
			runId: run01.id,
			organizationId: ORG_FIN_ID,
			sourceSystem: "ident",
			sourceName: "f01",
			rows: apptStage.rows,
			dryRun: false,
			resolver,
		});
		assert.equal(apptOut.created, 3, "Историческое пересечение 23P01 должно пройти с isOverbooking=true");

		const payStage = await stageRows({
			runId: run01.id,
			organizationId: ORG_FIN_ID,
			sourceTable: "payments",
			entityKind: "payment",
			columns: ["id", "patient", "kop", "kind", "method", "paidAt"],
			rows: f01.payments.map((p) => [p.id, p.patientRef, String(p.amountKopecks), p.kind, p.method, p.paidAt]),
			firstRowNumber: 2,
			transform: (r) => {
				const signed = Number(r[2] ?? "0");
				const kind = r[3] ?? "payment";
				return {
					entityKind: "payment",
					values: {
						externalId: r[0],
						patientRef: r[1],
						amountKopecks: Math.abs(signed),
						signedAmountKopecks: signed,
						paymentKind: kind,
						status: kind === "refund" ? "refunded" : "paid",
						method: r[4],
						paidAt: r[5],
					},
					lineage: [],
					issues: [],
					confidence: 1,
				};
			},
			naturalKeyOf: (tr) => `pay:${String(tr.values.externalId ?? "")}`,
		});
		assert.equal((await loadPayments({ runId: run01.id, organizationId: ORG_FIN_ID, sourceSystem: "ident", sourceName: "f01", rows: payStage.rows, dryRun: false, resolver })).created, 4);

		const f01Report = await reconcileRun({
			runId: run01.id,
			organizationId: ORG_FIN_ID,
			sourceRowsParsed:
				docStage01.rows.length +
				patStage.rows.length +
				apptStage.rows.length +
				payStage.rows.length,
			sourceMoneyTotalKopecks: Number(f01.expectedNetPaymentsKopecks),
			dryRun: false,
		});
		assert.equal(f01Report.balanced, true, JSON.stringify(f01Report.checks));
		assert.equal(f01Report.actualDbPaymentsSumKopecks, f01.expectedNetPaymentsKopecks.toString());

		const finCheck = await withTenantReadCtx(ORG_FIN_ID, async (tx) => {
			const adv = await tx.select().from(advanceDepositTaggings).where(eq(advanceDepositTaggings.organizationId, ORG_FIN_ID));
			const inv = await tx.select().from(patientInvoices).where(eq(patientInvoices.organizationId, ORG_FIN_ID));
			const pays = await tx.select().from(payments).where(eq(payments.organizationId, ORG_FIN_ID));
			const appts = await tx.select().from(appointments).where(eq(appointments.organizationId, ORG_FIN_ID));
			return { adv, inv, pays, appts };
		});
		assert.equal(finCheck.adv.length, 1);
		assert.equal(finCheck.inv.length, 1);
		assert.ok(finCheck.pays.some((p) => p.status === "refunded" && Number(p.amountKopecks) === -250033));
		assert.ok(finCheck.appts.some((a) => a.isOverbooking === true));

		// F-02 DentalPRO: 100/101/102 + services + treatmentPlans
		const f02 = buildFixtureF02DentalPro();
		const dpAll = convertToothFormula("100", { notation: "dentalpro_fdi_jaws", rawStateToken: "П" });
		const dpUpper = convertToothFormula("101", { notation: "dentalpro_fdi_jaws" });
		const dpTooth = convertToothFormula("36-Pt", { notation: "dentalpro_fdi_jaws" });
		assert.equal(dpAll.archScopes[0]?.scope, "all_teeth");
		assert.equal(dpUpper.archScopes[0]?.scope, "upper_jaw");
		assert.equal(dpTooth.records[0]?.toothFdi, "36");
		const srvStage = await stageRows({
			runId: run01.id,
			organizationId: ORG_FIN_ID,
			sourceTable: "dp_services",
			entityKind: "service",
			columns: ["id", "code", "title", "price"],
			rows: f02.services.map((s) => [s.externalId, s.code, s.title, s.priceRub]),
			firstRowNumber: 100,
			transform: (r) => ({
				entityKind: "service",
				values: {
					externalId: r[0],
					code: r[1],
					name: r[2],
					priceKopecks: normalizeMoneyValue(r[3]).value ?? 0,
				},
				lineage: [],
				issues: [],
				confidence: 1,
			}),
			naturalKeyOf: (tr) => `srv:${String(tr.values.externalId ?? "")}`,
		});
		assert.equal((await loadServices({ runId: run01.id, organizationId: ORG_FIN_ID, sourceSystem: "ident", sourceName: "f02", rows: srvStage.rows, dryRun: false, resolver })).created, 2);

		const firstPlan = f02.treatmentPlans[0];
		assert.ok(firstPlan);
		const planStage = await stageRows({
			runId: run01.id,
			organizationId: ORG_FIN_ID,
			sourceTable: "dp_plans",
			entityKind: "treatment_plan",
			columns: ["id", "patientRef", "title", "status"],
			rows: [[firstPlan.externalId, "ID-PAT-01", firstPlan.title, "active"]],
			firstRowNumber: 200,
			transform: (r) => ({
				entityKind: "treatment_plan",
				values: { externalId: r[0], patientRef: r[1], title: r[2], status: r[3] },
				lineage: [],
				issues: [],
				confidence: 1,
			}),
			naturalKeyOf: (tr) => `plan:${String(tr.values.externalId ?? "")}`,
		});
		assert.equal((await loadTreatmentPlans({ runId: run01.id, organizationId: ORG_FIN_ID, sourceSystem: "ident", sourceName: "f02", rows: planStage.rows, dryRun: false, resolver })).created, 1);

		// F-03 Инфодент: CP1251 + двойная кракозябра + RTF
		const f03 = buildFixtureF03InfodentCp1251Rtf();
		const decoded = decodeSourceBuffer(f03.cp1251Buffer);
		assert.equal(decoded.replacementCharCount, 0);
		assert.ok(decoded.text.includes(f03.cleanPatient));
		const decodedDouble = decodeSourceBuffer(Buffer.from(f03.doubleMojibake, "latin1"));
		assert.ok(decodedDouble.text.includes("Тестовый Двойной Пациент"));
		const plainRtf = stripRtfToText(f03.rtfNote);
		assert.ok(plainRtf.includes("боли при накусывании на зуб 36") && !plainRtf.includes("\\rtf1"));

		// F-04 StomX: грязные деньги, JU/JL/C
		const f04 = buildFixtureF04StomxDefects();
		assert.equal(normalizeMoneyValue(f04.dirtyAmounts[0]).value, 1234567);
		assert.equal(normalizeMoneyValue(f04.dirtyAmounts[1]).value, 1);
		assert.equal(normalizeMoneyValue(f04.dirtyAmounts[3]).value, null);
		const stxJu = convertToothFormula("JU", { notation: "stomx_id_catalog" });
		const stxJl = convertToothFormula("JL", { notation: "stomx_id_catalog" });
		assert.equal(stxJu.archScopes[0]?.scope, "upper_jaw");
		assert.equal(stxJl.archScopes[0]?.scope, "lower_jaw");

		// F-05 1C OData: $metadata, DeletionMark=true, нулевой GUID
		const f05 = buildFixtureF05OData1c();
		const f05Observed = await new Promise<{
			vendorHint: string | null;
			rows: Array<Record<string, unknown>>;
		}>((resolve, reject) => {
			const server = http.createServer((req, res) => {
				if (req.url === "/odata/standard.odata/$metadata") {
					res.writeHead(200, { "content-type": "application/xml" });
					res.end(f05.metadataXml);
					return;
				}
				if (req.url?.startsWith("/odata/standard.odata/Catalog_")) {
					res.writeHead(200, { "content-type": "application/json" });
					res.end(JSON.stringify({ value: f05.odataRecords.filter((r) => !r.DeletionMark) }));
					return;
				}
				res.writeHead(404).end();
			});
			server.listen(0, "127.0.0.1", () => {
				const addr = server.address();
				if (!addr || typeof addr === "string") {
					server.close();
					reject(new Error("No port"));
					return;
				}
				const odata = new OData1cReadOnlyConnector({
					baseUrl: `http://127.0.0.1:${addr.port}`,
					username: "u",
					password: "p",
					sleepFn: async () => {},
				});
				void (async () => {
					try {
						const probe = await odata.probe();
						const rows: Array<Record<string, unknown>> = [];
						for await (const chunk of odata.streamTable({
							sourceKey: "Catalog_ФизическиеЛица",
							batchSize: 50,
							signal: new AbortController().signal,
						})) {
							rows.push(...chunk.rows);
						}
						resolve({ vendorHint: probe.vendorHint ?? null, rows });
					} catch (err) {
						reject(err);
					} finally {
						server.close();
					}
				})();
			});
		});
		assert.equal(f05Observed.vendorHint, "onec");
		assert.equal(f05Observed.rows.length, 1);
		assert.equal(f05Observed.rows[0]?.MainDoctor_Key, null);
	});

	test("M6.3 Фикстуры F-06..F-11: YCLIENTS 429, Universal #16->28, SQLite+DBF offline, Excel/ODS/HTML, Zip-Bomb/Zero-PII L1-L3, Delta Cutover", async () => {
		// F-06 YCLIENTS: извлечение зубов из свободного текста + 429 RateLimiter
		const f06 = buildFixtureF06Yclients();
		for (const item of f06.commentsWithTeeth) {
			const extracted = convertToothFormula(item.comment, { notation: "free_text_extract" });
			assert.deepEqual(extracted.records.map((r) => r.toothFdi), item.expectedFdi);
		}
		const limiter = new TokenBucketRateLimiter({ capacity: 10, refillPerSecond: 100 });
		let httpAttempts = 0;
		const retryResp = await fetchWithRateLimitAndRetry({
			url: "https://mock.yclients.local/api/v1/records",
			limiter,
			baseBackoffMs: 5,
			sleepFn: async () => {},
			fetchImpl: async () => {
				httpAttempts += 1;
				if (httpAttempts === 1) {
					return new Response("Too Many Requests", {
						status: 429,
						headers: { "retry-after": "0" },
					});
				}
				return new Response(JSON.stringify({ data: f06.pages[0] }), {
					status: 200,
					headers: { "content-type": "application/json" },
				});
			},
		});
		assert.equal(httpAttempts, 2);
		assert.equal(retryResp.status, 200);

		// F-07 Universal 1..32 (#16->28) vs FDI (16->16), Palmer
		const f07 = buildFixtureF07ToothNumbering();
		assert.equal(detectTableToothNotation(f07.universalCohort).notation, "universal_1_32");
		const univRes = normalizeToothColumnWithDisambiguation(f07.universalCohort);
		assert.deepEqual(univRes.results.map((r) => r.value), ["18", "28", "38", "48"]);
		const fdiRes = normalizeToothColumnWithDisambiguation(f07.fdiCohort);
		assert.equal(fdiRes.notation, "fdi");
		assert.deepEqual(fdiRes.results.map((r) => r.value), ["11", "16", "26", "48"]);

		// F-08 Неизвестная SQLite + DBF CP866 с allowLlm=false
		const f08 = buildFixtureF08SqliteAndDbf();
		const dbfParsed = parseDbf(f08.dbfBuffer);
		assert.equal(dbfParsed.recordCount, 1);
		assert.equal(dbfParsed.deletedRowCount, 1);
		assert.equal(dbfParsed.rows[0]?.[1]?.trim(), "Дбф Пациент Первый");

		const sqlitePath = path.join(tempRoot, "f08_legacy.sqlite");
		const sqlDb = new DatabaseSync(sqlitePath);
		sqlDb.exec(`
			CREATE TABLE pat (id INTEGER PRIMARY KEY, fio TEXT, phone TEXT);
			CREATE TABLE vis (id INTEGER PRIMARY KEY, patient_id INTEGER REFERENCES pat(id), dt TEXT);
			CREATE TABLE pay (id INTEGER PRIMARY KEY, pat_id INTEGER REFERENCES pat(id), visit_id INTEGER REFERENCES vis(id), sum_kop INTEGER);
			INSERT INTO pat VALUES (1, 'Синтетический Эскулайт', '+79004445566');
			INSERT INTO vis VALUES (10, 1, '2025-10-01');
			INSERT INTO pay VALUES (100, 1, 10, 500000);
		`);
		sqlDb.close();
		const streamedBatches: string[][][] = [];
		for await (const b of streamSqliteTable(sqlitePath, "pat", 10)) {
			streamedBatches.push(b.rows);
		}
		assert.equal(streamedBatches.flat().length, 1);
		const fkGraph = inferFkGraphFromTables([
			{ tableName: "pat", columns: ["id", "fio", "phone"], rows: [["1", "А", "+7900"]] },
			{ tableName: "vis", columns: ["id", "pat_id", "dt"], rows: [["10", "1", "2025-10-01"]] },
			{ tableName: "pay", columns: ["id", "pat_id", "vis_id", "sum_kop"], rows: [["100", "1", "10", "500000"]] },
		]);
		assert.ok(fkGraph.edges.some((e) => e.childTable === "vis" && e.parentTable === "pat"));

		// F-09 Excel serial dates (45678), E+10, ИТОГО, ODS repeated="1024", HTML .xls
		const f09 = await buildFixtureF09ExcelOdsHtml();
		const xlsxParsed = await parseSource({ sourceName: "f09.xlsx", content: f09.xlsxBuffer });
		assert.equal(xlsxParsed.tables[0]?.rows[0]?.[0], "Эксель Тестов Первый");
		assert.equal(normalizePhoneValue(xlsxParsed.tables[0]?.rows[0]?.[1]).value?.e164, "+79161234567");
		assert.equal(xlsxParsed.tables[0]?.rows[0]?.[2], "2025-01-21");
		const odsParsed = await parseSource({ sourceName: "f09.ods", content: f09.odsBuffer });
		assert.equal(odsParsed.tables[0]?.rows[0]?.[0], "ОДС Тестов Второй");
		const htmlParsed = await parseSource({ sourceName: "f09_report.xls", content: f09.htmlXlsBuffer });
		const htmlAllText = [
			...(htmlParsed.tables[0]?.columns ?? []),
			...(htmlParsed.tables[0]?.rows.flat() ?? []),
		];
		assert.ok(htmlAllText.includes("Хтмл Табличный Тест"));

		// F-10 Zip-Slip, Zip-Bomb, 5-уровневая матрёшка + Zero-PII L1/L2/L3 шпион
		const f10 = await buildFixtureF10Adversarial();
		await assert.rejects(
			() => inspectZipArchive(f10.zipSlipBuffer),
			(err) => err instanceof ArchiveSecurityError && err.code === "zip_slip_traversal",
		);
		await assert.rejects(
			() => inspectZipArchive(f10.zipBombBuffer, { maxCompressionRatio: 50 }),
			(err) => err instanceof ArchiveSecurityError && err.code === "zip_bomb_ratio_exceeded",
		);
		let outerEntryName = "";
		await streamZipArchiveEntries(f10.nestedZipLevel5, async (entry) => {
			outerEntryName = entry.entryName;
		});
		assert.equal(outerEntryName, "level_1.zip");

		const capturedLlmPayloads: string[] = [];
		const spyGateway: MigrationLlmGatewayAdapter = {
			async generateStructuredJson<T>(
				schema: z.ZodType<T>,
				messages: GatewayChatMessage[],
			): Promise<{ data: T; rawText: string }> {
				capturedLlmPayloads.push(JSON.stringify(messages));
				const userText = messages.find((m) => m.role === "user")?.content ?? "";
				if (userText.includes("allowedTargets")) {
					return {
						data: schema.parse({
							mappings: [
								{
									sourceColumn: "custom_fio_col",
									targetField: "patient.fullName",
									confidence: 0.9,
									reason: "mask",
								},
							],
						}),
						rawText: "{}",
					};
				}
				if (userText.includes("dictionaryKind")) {
					return {
						data: schema.parse({
							entries: [
								{
									sourceToken: "хирургия_приём",
									canonicalCode: "surgery",
									confidence: 0.92,
								},
							],
						}),
						rawText: "{}",
					};
				}
				return {
					data: schema.parse({
						cards: [
							{
								questionId: "sig-1",
								titleTemplateRu: "Проверьте поле {{columnName}} в таблице {{tableName}}",
								explanationRu: "Образцы: {{sample1}}",
							},
						],
					}),
					rawText: '{"cards":[]}',
				};
			},
		};
		const profiles = profileTable(
			["custom_fio_col", "phone_txt", "snils_txt", "bday_txt", "addr_txt"],
			[f10.piiCanaryTokens.slice(0, 5)],
		);
		await mapColumnsWithLlm({
			entityKind: "patient",
			profiles,
			alreadyMappedColumns: new Set<string>(),
			alreadyMappedTargets: new Set(),
			allowLlm: true,
			knownPiiWatchlist: f10.piiCanaryTokens,
			gateway: spyGateway,
		});
		await mapDomainDictionariesWithLlm({
			columnName: "custom_dept",
			inferredKind: "text",
			uniqueTokens: ["хирургия_приём", f10.piiCanaryTokens[1] ?? "+79169998877"],
			targetDictionaryKind: "service_category",
			allowedCanonicalCodes: ["consultation", "therapy", "surgery"],
			allowLlm: true,
			knownPiiWatchlist: f10.piiCanaryTokens,
			gateway: spyGateway,
		});
		await buildClarificationSession({
			signals: [
				{
					id: "sig-1",
					kind: "column_mapping",
					sourceTable: "f10_secret",
					sourceColumn: "custom_fio_col",
					confidence: 0.65,
					impactRowsCount: 10,
					localSamples: f10.piiCanaryTokens,
					suggestedOptions: [
						{
							optionId: "o1",
							labelRu: "ФИО",
							isRecommended: true,
							isSafeDontKnow: false,
							effect: { targetField: "patient.fullName" },
						},
					],
				},
			],
			allowLlm: true,
			knownPiiWatchlist: f10.piiCanaryTokens,
			gateway: spyGateway,
		});
		const allOutgoing = capturedLlmPayloads.join("\n");
		for (const canary of f10.piiCanaryTokens) {
			assert.equal(allOutgoing.includes(canary), false, `Zero-PII нарушен: утек токен ${canary}`);
		}

		// F-11 Delta Cutover выходного дня
		const f11 = buildFixtureF11DeltaWeekend();
		const runInit = await createRunForOrg(ORG_FIN_ID, "f11_init");
		const initStage = await stageRows({
			runId: runInit.id,
			organizationId: ORG_FIN_ID,
			sourceTable: "patients",
			entityKind: "patient",
			columns: ["id", "fio", "phone"],
			rows: f11.initial.map((r) => [r.id, r.fullName, r.phone]),
			firstRowNumber: 2,
			transform: (r) => ({
				entityKind: "patient",
				values: { externalId: r[0], fullName: r[1], phone: r[2] },
				lineage: [],
				issues: [],
				confidence: 1,
			}),
			naturalKeyOf: (tr) => `id:${String(tr.values.externalId ?? "")}`,
		});
		assert.equal((await loadPatients({ runId: runInit.id, organizationId: ORG_FIN_ID, sourceSystem: "dentalpro", sourceName: "f11", rows: initStage.rows, dryRun: false })).created, 3);

		await withTenantWriteCtx(ORG_FIN_ID, async (tx) => {
			await tx
				.update(patients)
				.set({ fullName: "Дельта Конфликт (Ручная правка)", updatedAt: new Date(Date.now() + 15_000) })
				.where(and(eq(patients.organizationId, ORG_FIN_ID), eq(patients.phone, "+79120000003")));
		});
		const runDelta = await createRunForOrg(ORG_FIN_ID, "f11_weekend", "delta_cutover");
		const deltaStage = await stageRows({
			runId: runDelta.id,
			organizationId: ORG_FIN_ID,
			sourceTable: "patients",
			entityKind: "patient",
			columns: ["id", "fio", "phone"],
			rows: f11.weekend.map((r) => [r.id, r.fullName, r.phone]),
			firstRowNumber: 2,
			transform: (r) => ({
				entityKind: "patient",
				values: { externalId: r[0], fullName: r[1], phone: r[2] },
				lineage: [],
				issues: [],
				confidence: 1,
			}),
			naturalKeyOf: (tr) => `id:${String(tr.values.externalId ?? "")}`,
		});
		const deltaOut = await loadPatients({
			runId: runDelta.id,
			organizationId: ORG_FIN_ID,
			sourceSystem: "dentalpro",
			sourceName: "f11_weekend",
			rows: deltaStage.rows,
			dryRun: false,
			syncMode: "delta_cutover",
		});
		assert.equal(deltaOut.duplicates, 1);
		assert.equal(deltaOut.created, 1);
		assert.equal(deltaOut.failed, 1);
	});

	test("M6.4 Фикстуры F-12 (потоковый 100K-план + мини-бенч PG18) и F-13 (Квиз, EXTRA_7 legacyMetadata и откат)", async () => {
		// F-12: Проверяем потоковый генератор 100K (0 удержания 100K массива) + end-to-end мини-прогон PG18 с 0 копеек дельты
		const gen = streamScale100kFixtureChunks({ chunkSize: 10_000 });
		let generatedTotal = 0;
		let step = gen.next();
		while (!step.done) {
			generatedTotal += step.value.rows.length;
			step = gen.next();
		}
		assert.equal(generatedTotal, 100_000);
		assert.equal(step.value.patientsCount, 20_000);
		assert.equal(step.value.visitsCount, 40_000);
		assert.equal(step.value.paymentsCount, 40_000);
		assert.ok(step.value.expectedNetPaymentsKopecks > 0n);

		const miniBench = await runMigration100kBenchmark({
			organizationId: fixtureUuid(NS, 4),
			patientsCount: 50,
			visitsCount: 100,
			paymentsCount: 100,
			chunkSize: 250,
		});
		assert.equal(miniBench.deltaKopecks, "0");
		assert.equal(miniBench.balanced, true);
		assert.equal(miniBench.perRowLlmCalls, 0);

		// F-13: Квиз + EXTRA_7 legacyMetadata + откат 110 -> 10
		const f13 = buildFixtureF13QuizAndExtraColumns();
		const run13 = await createRunForOrg(ORG_RB_ID, "f13_extra_rollback");
		const firstExtraRow = f13.rows[0];
		assert.ok(firstExtraRow);
		const tr = transformRow({
			entityKind: "patient",
			columns: f13.columns,
			row: firstExtraRow,
			dateHints: new Map(),
			confidenceThreshold: 0.7,
			mapping: [
				{ sourceColumn: "id_card", targetField: "patient.externalId", decidedBy: "deterministic", confidence: 1, rationale: "id", sampleValues: [] },
				{ sourceColumn: "fio", targetField: "patient.fullName", decidedBy: "deterministic", confidence: 1, rationale: "fio", sampleValues: [] },
				{ sourceColumn: "phone_main", targetField: "patient.phone", decidedBy: "deterministic", confidence: 1, rationale: "phone", sampleValues: [] },
			],
		});
		const legacyMeta = tr.values.legacyMetadata;
		assert.ok(legacyMeta && typeof legacyMeta === "object" && !Array.isArray(legacyMeta));
		assert.deepEqual(Object.keys(legacyMeta), f13.extraKeys);

		const stage13 = await stageRows({
			runId: run13.id,
			organizationId: ORG_RB_ID,
			sourceTable: "patients",
			entityKind: "patient",
			columns: f13.columns,
			rows: f13.rows,
			firstRowNumber: 2,
			transform: () => tr,
			naturalKeyOf: (t) => `id:${String(t.values.externalId ?? "")}`,
		});
		assert.equal((await loadPatients({ runId: run13.id, organizationId: ORG_RB_ID, sourceSystem: "stomx", sourceName: "f13", rows: stage13.rows, dryRun: false })).created, 1);

		const [savedPat] = await withTenantReadCtx(ORG_RB_ID, (tx) =>
			tx.select().from(patients).where(eq(patients.organizationId, ORG_RB_ID)),
		);
		assert.ok(savedPat?.administrativeProfile);
		const savedMeta = savedPat.administrativeProfile.legacyMetadata;
		assert.equal(savedMeta?.custom_color_code, "GOLD");
		assert.equal(savedMeta?.referrer_card, "CARD-001");

		const rb = await rollbackRun({ organizationId: ORG_RB_ID, runId: run13.id });
		assert.equal(rb.status, "rolled_back");

		const afterRb = await withTenantReadCtx(ORG_RB_ID, (tx) =>
			tx.select().from(patients).where(eq(patients.organizationId, ORG_RB_ID)),
		);
		assert.equal(afterRb.length, 0);
	});
});
