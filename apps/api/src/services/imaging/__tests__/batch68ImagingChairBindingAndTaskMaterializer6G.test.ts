/**
 * batch68ImagingChairBindingAndTaskMaterializer6G.test.ts
 * Live PG18 + FORCE RLS integration suite for 08P Phase A (Zero-DDL):
 * - Chairside active-visit `+94` auto-bind for generic `"Patient 1"` when exactly 1 active patient is in chair
 * - Block auto-bind on 2 active patients, foreign FIO conflict (`pending_review`), and birth-year conflict `-45` (`pending_review`)
 * - Filename hints extraction wired into `bindingOrchestrator`, `dicomPatientAutoBinder`, and `crawler/ingestPipeline` (`autoCreateDraftIfNotFound: false`)
 * - Zero-DDL `actionTaskMaterializer` idempotency (`uq_proactive_clinical_alerts_org_domain_dedupe`) & deterministic auto-resolve
 * - `FORCE RLS` cross-tenant isolation & `solo_doctor` isolation (`canCloseShiftWithoutBlocking: true`)
 * - `dicomRoutes` migrated factories (`GET /daemon/status`, `POST /daemon/{start,stop,config}`) RBAC & solo_doctor access
 */

import assert from "node:assert/strict";
import fsp from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import zlib from "node:zlib";
import { after, before, describe, it } from "node:test";
import { and, eq, sql } from "drizzle-orm";
import { endPool } from "../../../db/client.js";
import { withTenantReadCtx, withTenantWriteCtx } from "../../../db/rls.js";
import * as schema from "../../../db/schema.js";
import { extractImagingFilenameHints } from "@dental/shared";
import { matchPatientForDicom } from "../../../routes/imaging/fioBinding/bindingOrchestrator.js";
import { calculateMatchScore } from "../../../routes/imaging/fioBinding/fioMatcher.js";
import { registerDicomRoutes } from "../../../routes/imaging/dicomRoutes.js";
import { authTokenSecret } from "../../../security/authSecret.js";
import {
	CLINIC_TOKEN_HEADER,
	invalidateStaffSessionCache,
	STAFF_TOKEN_HEADER,
} from "../../../security/identity.js";
import { issueStaffSession } from "../../../security/staffSessionService.js";
import { signToken } from "../../../utils/cryptoHelper.js";
import { createTenantTestApp } from "../../../tests/support/tenantTestApp.js";
import {
	fixtureUuid,
	purgeFixtureOrganizations,
} from "../../../tests/support/fixtureOrganizations.js";
import { DicomCrawlerDaemon } from "../../dicom/DicomCrawlerDaemon.js";
import { runEmrSaviorScan } from "../../daemons/emrSaviorDaemon.js";
import { materializeOrganizationActionTasks } from "../../tasks/actionTaskMaterializer.js";

const NS = "batch68PhaseA08P";
const ORG_A = fixtureUuid(NS, 1);
const ORG_B = fixtureUuid(NS, 2);
const ORG_NET = fixtureUuid(NS, 3);
const CLINIC_A = fixtureUuid(NS, 10);
const CHAIR_SINGLE = fixtureUuid(NS, 11);
const CHAIR_DOUBLE = fixtureUuid(NS, 12);
const DOC_A = fixtureUuid(NS, 20);
const DOC_DOUBLE_A = fixtureUuid(NS, 22);
const DOC_DOUBLE_B = fixtureUuid(NS, 23);
const DOC_NET = fixtureUuid(NS, 21);

const PAT_CHAIR_1 = fixtureUuid(NS, 31);
const PAT_CHAIR_2A = fixtureUuid(NS, 32);
const PAT_CHAIR_2B = fixtureUuid(NS, 33);
const PAT_HINT = fixtureUuid(NS, 34);
const PAT_ZTL = fixtureUuid(NS, 35);

const STUDY_BIND = fixtureUuid(NS, 41);
const STUDY_DISMISS = fixtureUuid(NS, 42);
const APPT_SINGLE_CHAIR = fixtureUuid(NS, 51);
const APPT_DOUBLE_A = fixtureUuid(NS, 52);
const APPT_DOUBLE_B = fixtureUuid(NS, 53);
const APPT_COMPLETED = fixtureUuid(NS, 54);
const APPT_ZTL_UPCOMING = fixtureUuid(NS, 55);
const VISIT_DRAFT = fixtureUuid(NS, 61);
const VISIT_UNBILLED = fixtureUuid(NS, 62);
const ITEM_UNBILLED = fixtureUuid(NS, 71);
const LAB_UPCOMING = fixtureUuid(NS, 81);
const LAB_OVERDUE = fixtureUuid(NS, 82);
const INVOICE_SETTLED = fixtureUuid(NS, 91);
const SERVICE_A = fixtureUuid(NS, 95);

function buildPart10Dicom(params: {
	studyUid: string;
	patientName: string;
	patientId?: string;
	birthDate?: string;
	studyDate?: string;
}): Buffer {
	const els: Buffer[] = [];
	const push = (group: number, el: number, vr: string, val: string) => {
		const raw = Buffer.from(val, "utf8");
		const padded = raw.length % 2 === 1 ? Buffer.concat([raw, Buffer.from([vr === "UI" ? 0x00 : 0x20])]) : raw;
		const hdr = Buffer.alloc(8);
		hdr.writeUInt16LE(group, 0);
		hdr.writeUInt16LE(el, 2);
		hdr.write(vr, 4, 2, "ascii");
		hdr.writeUInt16LE(padded.length, 6);
		els.push(hdr, padded);
	};
	const sopUid = `${params.studyUid}.1.1`;
	push(0x0002, 0x0002, "UI", "1.2.840.10008.5.1.4.1.1.2");
	push(0x0002, 0x0003, "UI", sopUid);
	push(0x0002, 0x0010, "UI", "1.2.840.10008.1.2.1");
	push(0x0008, 0x0005, "CS", "ISO_IR 192");
	push(0x0008, 0x0016, "UI", "1.2.840.10008.5.1.4.1.1.2");
	push(0x0008, 0x0018, "UI", sopUid);
	push(0x0008, 0x0020, "DA", params.studyDate ?? "20261229");
	push(0x0008, 0x0060, "CS", "CT");
	push(0x0010, 0x0010, "PN", params.patientName);
	if (params.patientId) push(0x0010, 0x0020, "LO", params.patientId);
	if (params.birthDate) push(0x0010, 0x0030, "DA", params.birthDate);
	push(0x0020, 0x000d, "UI", params.studyUid);
	push(0x0020, 0x000e, "UI", `${params.studyUid}.1`);
	return Buffer.concat([Buffer.alloc(128, 0), Buffer.from("DICM", "ascii"), ...els]);
}

function buildMinimalZip(name: string, content: Buffer): Buffer {
	const nameBuf = Buffer.from(name, "utf8");
	const comp = zlib.deflateRawSync(content);
	const lh = Buffer.alloc(30);
	lh.writeUInt32LE(0x04034b50, 0);
	lh.writeUInt16LE(20, 4);
	lh.writeUInt16LE(8, 8);
	lh.writeUInt32LE(comp.length, 18);
	lh.writeUInt32LE(content.length, 22);
	lh.writeUInt16LE(nameBuf.length, 26);
	const cd = Buffer.alloc(46);
	cd.writeUInt32LE(0x02014b50, 0);
	cd.writeUInt16LE(20, 4);
	cd.writeUInt16LE(20, 6);
	cd.writeUInt16LE(8, 10);
	cd.writeUInt32LE(comp.length, 20);
	cd.writeUInt32LE(content.length, 24);
	cd.writeUInt16LE(nameBuf.length, 28);
	cd.writeUInt32LE(0, 42);
	const eocd = Buffer.alloc(22);
	eocd.writeUInt32LE(0x06054b50, 0);
	eocd.writeUInt16LE(1, 8);
	eocd.writeUInt16LE(1, 10);
	eocd.writeUInt32LE(cd.length + nameBuf.length, 12);
	eocd.writeUInt32LE(lh.length + nameBuf.length + comp.length, 16);
	return Buffer.concat([lh, nameBuf, comp, cd, nameBuf, eocd]);
}

describe("Batch68 08P Phase A (Zero-DDL): filenameHints, chair +94/-45, ActionTaskMaterializer & dicomRoutes", () => {
	const baseNow = new Date("2026-12-29T10:00:00.000Z");
	let tempRoot = "";
	let soloClinicTok = "";
	let soloStaffTok = "";
	let netClinicTok = "";
	let netStaffTok = "";

	before(async () => {
		tempRoot = await fsp.mkdtemp(path.join(os.tmpdir(), "dente-b68-08p-"));
		await purgeFixtureOrganizations([ORG_A, ORG_B, ORG_NET]);

		await withTenantWriteCtx(ORG_A, async (tx) => {
			await tx.insert(schema.organizations).values({
				id: ORG_A,
				name: "Batch68 Solo Clinic",
				clinicMode: "solo_doctor",
			});
			await tx.insert(schema.clinics).values({
				id: CLINIC_A,
				organizationId: ORG_A,
				name: "Главный кабинет",
				timezone: "UTC",
			});
			await tx.insert(schema.chairs).values([
				{ id: CHAIR_SINGLE, organizationId: ORG_A, clinicId: CLINIC_A, name: "Кресло 1" },
				{ id: CHAIR_DOUBLE, organizationId: ORG_A, clinicId: CLINIC_A, name: "Кресло 2" },
			]);
			await tx.insert(schema.users).values([
				{
					id: DOC_A,
					organizationId: ORG_A,
					fullName: "Д-р Соло Тестов",
					role: "doctor",
					isMedicalWorker: true,
					isActive: true,
				},
				{
					id: DOC_DOUBLE_A,
					organizationId: ORG_A,
					fullName: "Д-р Тест А",
					role: "doctor",
					isMedicalWorker: true,
					isActive: true,
				},
				{
					id: DOC_DOUBLE_B,
					organizationId: ORG_A,
					fullName: "Д-р Тест Б",
					role: "doctor",
					isMedicalWorker: true,
					isActive: true,
				},
			]);
			await tx.insert(schema.patients).values([
				{
					id: PAT_CHAIR_1,
					organizationId: ORG_A,
					fullName: "Мельников Артём Олегович",
					birthDate: "1992-03-10",
					phone: "+79001110001",
				},
				{
					id: PAT_CHAIR_2A,
					organizationId: ORG_A,
					fullName: "Орлов Виктор Петрович",
					birthDate: "1980-05-11",
				},
				{
					id: PAT_CHAIR_2B,
					organizationId: ORG_A,
					fullName: "Волкова Ирина Игоревна",
					birthDate: "1988-09-22",
				},
				{
					id: PAT_HINT,
					organizationId: ORG_A,
					fullName: "Иванов Иван Петрович",
					birthDate: "1985-04-12",
					phone: "+79991234567",
				},
				{
					id: PAT_ZTL,
					organizationId: ORG_A,
					fullName: "Соколова Анна Сергеевна",
					birthDate: "1991-07-22",
				},
			]);
			await tx.insert(schema.appointments).values([
				{
					id: APPT_SINGLE_CHAIR,
					organizationId: ORG_A,
					patientId: PAT_CHAIR_1,
					doctorUserId: DOC_A,
					chairId: CHAIR_SINGLE,
					status: "in_treatment",
					startsAt: new Date(baseNow.getTime() - 20 * 60_000),
					endsAt: new Date(baseNow.getTime() + 40 * 60_000),
				},
				{
					id: APPT_DOUBLE_A,
					organizationId: ORG_A,
					patientId: PAT_CHAIR_2A,
					doctorUserId: DOC_DOUBLE_A,
					chairId: CHAIR_DOUBLE,
					status: "arrived",
					isOverbooking: true,
					startsAt: new Date(baseNow.getTime() - 10 * 60_000),
					endsAt: new Date(baseNow.getTime() + 30 * 60_000),
				},
				{
					id: APPT_DOUBLE_B,
					organizationId: ORG_A,
					patientId: PAT_CHAIR_2B,
					doctorUserId: DOC_DOUBLE_B,
					chairId: CHAIR_DOUBLE,
					status: "in_treatment",
					isOverbooking: true,
					startsAt: new Date(baseNow.getTime() - 5 * 60_000),
					endsAt: new Date(baseNow.getTime() + 35 * 60_000),
				},
				{
					id: APPT_COMPLETED,
					organizationId: ORG_A,
					patientId: PAT_HINT,
					doctorUserId: DOC_A,
					chairId: CHAIR_SINGLE,
					status: "completed",
					startsAt: new Date(baseNow.getTime() - 90 * 60_000),
					endsAt: new Date(baseNow.getTime() - 60 * 60_000),
				},
				{
					id: APPT_ZTL_UPCOMING,
					organizationId: ORG_A,
					patientId: PAT_ZTL,
					doctorUserId: DOC_A,
					chairId: CHAIR_SINGLE,
					status: "confirmed",
					startsAt: new Date(baseNow.getTime() + 3 * 60 * 60_000),
					endsAt: new Date(baseNow.getTime() + 4 * 60 * 60_000),
				},
			]);
			await tx.insert(schema.visits).values([
				{
					id: VISIT_DRAFT,
					organizationId: ORG_A,
					patientId: PAT_CHAIR_1,
					appointmentId: APPT_SINGLE_CHAIR,
					status: "draft",
					doctorSummary: null,
					createdAt: baseNow,
					updatedAt: baseNow,
				},
				{
					id: VISIT_UNBILLED,
					organizationId: ORG_A,
					patientId: PAT_HINT,
					appointmentId: APPT_COMPLETED,
					status: "signed",
					doctorSummary: "Осмотр проведён, лечение выполнено.",
					createdAt: baseNow,
					updatedAt: baseNow,
				},
			]);
			await tx.insert(schema.serviceCatalogItems).values({
				id: SERVICE_A,
				organizationId: ORG_A,
				code: "SVC-B68-01",
				title: "Пломба композитная",
				priceKopecks: 500_000n,
				basePriceKopecks: 500_000n,
			});
			await tx.insert(schema.treatmentItems).values({
				id: ITEM_UNBILLED,
				organizationId: ORG_A,
				patientId: PAT_HINT,
				visitId: VISIT_UNBILLED,
				serviceId: SERVICE_A,
				toothCode: "36",
				title: "Пломба композитная",
				priceKopecks: 500_000n,
				unitPriceKopecks: 500_000n,
			});
			await tx.insert(schema.labOrders).values([
				{
					id: LAB_UPCOMING,
					organizationId: ORG_A,
					patientId: PAT_ZTL,
					doctorId: DOC_A,
					secureToken: `b68-tok-${LAB_UPCOMING}`,
					toothFdi: "26",
					material: "Диоксид циркония",
					status: "in_progress",
				},
				{
					id: LAB_OVERDUE,
					organizationId: ORG_A,
					patientId: PAT_HINT,
					doctorId: DOC_A,
					secureToken: `b68-tok-${LAB_OVERDUE}`,
					toothFdi: "46",
					material: "Керамика",
					status: "sent",
					dueDate: new Date(baseNow.getTime() - 24 * 60 * 60_000),
				},
			]);
			await tx.insert(schema.imagingStudies).values([
				{
					id: STUDY_BIND,
					organizationId: ORG_A,
					patientId: null,
					kind: "cbct",
					title: "Нераспознанная КЛКТ 1",
					capturedAt: baseNow,
					sourceKind: "folder_watch",
					sourceName: "test",
					status: "needs_review",
					bindingStatus: "unassigned",
					dicomPatientName: "Patient 1",
				},
				{
					id: STUDY_DISMISS,
					organizationId: ORG_A,
					patientId: null,
					kind: "periapical",
					title: "Нераспознанный снимок 2",
					capturedAt: baseNow,
					sourceKind: "folder_watch",
					sourceName: "test",
					status: "needs_review",
					bindingStatus: "pending_review",
					dicomPatientName: "Test",
				},
			]);
		});

		await withTenantWriteCtx(ORG_B, async (tx) => {
			await tx.insert(schema.organizations).values({
				id: ORG_B,
				name: "Batch68 Foreign Clinic",
				clinicMode: "small_clinic",
			});
		});

		await withTenantWriteCtx(ORG_NET, async (tx) => {
			await tx.insert(schema.organizations).values({
				id: ORG_NET,
				name: "Batch68 Network Clinic",
				clinicMode: "network_clinic",
			});
			await tx.insert(schema.users).values({
				id: DOC_NET,
				organizationId: ORG_NET,
				fullName: "Д-р Сетевой Тестов",
				role: "doctor",
				isMedicalWorker: true,
				isActive: true,
			});
		});

		const secret = authTokenSecret();
		soloClinicTok = signToken({ organizationId: ORG_A }, secret, 3600);
		soloStaffTok = (
			await issueStaffSession({
				organizationId: ORG_A,
				user: { id: DOC_A, role: "doctor", fullName: "Д-р Соло Тестов" },
			})
		).staffToken;
		netClinicTok = signToken({ organizationId: ORG_NET }, secret, 3600);
		netStaffTok = (
			await issueStaffSession({
				organizationId: ORG_NET,
				user: { id: DOC_NET, role: "doctor", fullName: "Д-р Сетевой Тестов" },
			})
		).staffToken;
	});

	after(async () => {
		invalidateStaffSessionCache(DOC_A, ORG_A);
		invalidateStaffSessionCache(DOC_NET, ORG_NET);
		await purgeFixtureOrganizations([ORG_A, ORG_B, ORG_NET]);
		await fsp.rm(tempRoot, { recursive: true, force: true });
		await endPool();
	});

	it("1. chairside scoring: generic 'Patient 1' + 1 active patient = +94 auto_bound; foreign FIO / DOB conflict -45 = pending_review", async () => {
		// Direct unit boundary check on calculateMatchScore
		const okChair = calculateMatchScore(
			{ dicomPatientName: "Patient 1" },
			{ id: PAT_CHAIR_1, fullName: "Мельников Артём Олегович", birthDate: "1992-03-10" },
			{ activeChairPatientCount: 1, isPatientInActiveChair: true },
		);
		assert.equal(okChair.confidence, 94);
		assert.equal(okChair.status, "auto_bound");
		assert.equal(okChair.matchMethod, "chair_active_visit_generic_name");

		// Live PG18 match via active chairId with generic "Patient 1"
		const liveChairMatch = await matchPatientForDicom(
			ORG_A,
			{ dicomPatientName: "Patient 1" },
			undefined,
			undefined,
			{ activeChairId: CHAIR_SINGLE, capturedAt: baseNow },
		);
		assert.equal(liveChairMatch.status, "auto_bound");
		assert.equal(liveChairMatch.confidence, 94);
		assert.equal(liveChairMatch.patientId, PAT_CHAIR_1);

		// Two active patients in chair -> NO +94 auto-bind
		const doubleChair = await matchPatientForDicom(
			ORG_A,
			{ dicomPatientName: "Patient 1" },
			undefined,
			undefined,
			{ activeChairId: CHAIR_DOUBLE, capturedAt: baseNow },
		);
		assert.equal(doubleChair.status, "unassigned");
		assert.equal(doubleChair.confidence, 0);

		// Foreign FIO conflict in single active chair -> strictly pending_review
		const fioConflict = await matchPatientForDicom(
			ORG_A,
			{ dicomPatientName: "Сидоров Пётр" },
			undefined,
			undefined,
			{ activeChairId: CHAIR_SINGLE, capturedAt: baseNow },
		);
		assert.equal(fioConflict.status, "pending_review");
		assert.equal(fioConflict.matchMethod, "chair_fio_conflict_pending_review");
		assert.equal(fioConflict.patientId, PAT_CHAIR_1);

		// Birth-year conflict (-45, capped <= 50) in single active chair -> strictly pending_review
		const dobConflict = await matchPatientForDicom(
			ORG_A,
			{ dicomPatientName: "Мельников Артём Олегович", dicomBirthDate: "19700310" },
			undefined,
			undefined,
			{ activeChairId: CHAIR_SINGLE, capturedAt: baseNow },
		);
		assert.equal(dobConflict.status, "pending_review");
		assert.equal(dobConflict.matchMethod, "chair_birth_year_conflict_pending_review");
		assert.ok(dobConflict.confidence <= 50);
	});

	it("2. filename hints + ingestPipeline bind real patient with toothCode and create zero phantom draft patients", async () => {
		const hints = extractImagingFilenameHints("Иванов_Иван_1985-04-12_зуб36.zip", {
			referenceDate: baseNow,
		});
		const matchByHint = await matchPatientForDicom(
			ORG_A,
			{ dicomPatientName: "Anonymous" },
			undefined,
			undefined,
			{ filenameHints: hints, capturedAt: baseNow },
		);
		assert.equal(matchByHint.status, "auto_bound");
		assert.equal(matchByHint.patientId, PAT_HINT);

		const patientsBefore = await withTenantReadCtx(ORG_A, (tx) =>
			tx.select({ id: schema.patients.id }).from(schema.patients).where(eq(schema.patients.organizationId, ORG_A)),
		);

		const cacheDir = path.join(tempRoot, "cache");
		await fsp.mkdir(cacheDir, { recursive: true });
		const crawler = new DicomCrawlerDaemon({
			enabled: false,
			watchPaths: [tempRoot],
			cacheDir,
			autoUnpack: false,
			defaultOrganizationId: ORG_A,
		});

		const studyUid = "1.2.826.0.1.3680043.68.100";
		const archivePath = path.join(tempRoot, "Иванов_Иван_1985-04-12_зуб36.zip");
		await fsp.writeFile(
			archivePath,
			buildMinimalZip("DICOM/CT_001.dcm", buildPart10Dicom({ studyUid, patientName: "Patient 1" })),
		);

		const ingested = await crawler.processArchiveCandidate(archivePath, ORG_A);
		assert.ok(ingested);
		assert.equal(ingested.patientId, PAT_HINT);

		const [savedStudy] = await withTenantReadCtx(ORG_A, (tx) =>
			tx
				.select({
					patientId: schema.imagingStudies.patientId,
					bindingStatus: schema.imagingStudies.bindingStatus,
					toothCode: schema.imagingStudies.toothCode,
				})
				.from(schema.imagingStudies)
				.where(and(eq(schema.imagingStudies.organizationId, ORG_A), eq(schema.imagingStudies.studyInstanceUid, studyUid)))
				.limit(1),
		);
		assert.equal(savedStudy?.patientId, PAT_HINT);
		assert.equal(savedStudy?.bindingStatus, "auto_bound");
		assert.equal(savedStudy?.toothCode, "36");

		// Unknown archive must NOT create a draft patient
		const unknownUid = "1.2.826.0.1.3680043.68.101";
		const unknownZip = path.join(tempRoot, "Несуществующий_Призрак_1999-01-01.zip");
		await fsp.writeFile(
			unknownZip,
			buildMinimalZip("DICOM/CT_001.dcm", buildPart10Dicom({ studyUid: unknownUid, patientName: "Unknown" })),
		);
		const unknownIngested = await crawler.processArchiveCandidate(unknownZip, ORG_A);
		assert.ok(unknownIngested);
		assert.equal(unknownIngested.patientId, null);

		const patientsAfter = await withTenantReadCtx(ORG_A, (tx) =>
			tx.select({ id: schema.patients.id }).from(schema.patients).where(eq(schema.patients.organizationId, ORG_A)),
		);
		assert.equal(patientsAfter.length, patientsBefore.length, "autoCreateDraftIfNotFound must stay false");
	});

	it("3. actionTaskMaterializer is idempotent, FORCE-RLS isolated, solo-safe, and auto-resolves cleared causes", async () => {
		const first = await materializeOrganizationActionTasks(ORG_A, { now: baseNow, timezone: "UTC" });
		const second = await materializeOrganizationActionTasks(ORG_A, { now: baseNow, timezone: "UTC" });

		assert.equal(first.canCloseShiftWithoutBlocking, true);
		assert.equal(first.isSoloDoctorMode, true);
		assert.ok(first.unmatchedImaging.active >= 2);
		assert.equal(first.missingEmrDiary.active, 1);
		assert.equal(first.unbilledVisits.active, 1);
		assert.equal(first.ztlOverdue.active, 2);
		assert.equal(second.missingEmrDiary.active, 1);
		assert.equal(second.unbilledVisits.active, 1);
		assert.equal(second.ztlOverdue.active, 2);

		const orgAAlerts = await withTenantReadCtx(ORG_A, (tx) =>
			tx
				.select()
				.from(schema.proactiveClinicalAlerts)
				.where(eq(schema.proactiveClinicalAlerts.organizationId, ORG_A)),
		);
		const dedupeSet = new Set(orgAAlerts.map((r) => `${r.alertDomain}:${r.dedupeKey}`));
		assert.equal(dedupeSet.size, orgAAlerts.length, "Repeat materialization must create zero duplicates");

		for (const row of orgAAlerts) {
			const roles = Array.isArray(row.payloadJson.targetRoles)
				? (row.payloadJson.targetRoles as string[])
				: [];
			assert.deepEqual(roles, ["doctor"], "solo_doctor must never get foreign corporate role tasks");
		}

		// Verify FORCE RLS policy & real cross-tenant isolation using a NOSUPERUSER/NOBYPASSRLS role inside a TX
		const [rlsInfo] = await withTenantReadCtx(ORG_B, async (tx) => {
			const res = await tx.execute<{ relrowsecurity: boolean; relforcerowsecurity: boolean }>(
				sql`SELECT relrowsecurity, relforcerowsecurity FROM pg_class WHERE relname = 'proactive_clinical_alerts' LIMIT 1`,
			);
			return res.rows;
		});
		assert.equal(rlsInfo?.relrowsecurity, true, "proactive_clinical_alerts must have RLS enabled");
		assert.equal(rlsInfo?.relforcerowsecurity, true, "proactive_clinical_alerts must have FORCE RLS enabled");

		// Materialize under ORG_B and verify tenant isolation
		const orgBMaterialized = await materializeOrganizationActionTasks(ORG_B, { now: baseNow, timezone: "UTC" });
		assert.equal(orgBMaterialized.unmatchedImaging.active, 0);
		assert.equal(orgBMaterialized.missingEmrDiary.active, 0);
		assert.equal(orgBMaterialized.unbilledVisits.active, 0);
		assert.equal(orgBMaterialized.ztlOverdue.active, 0);

		const orgBIsolatedCount = await withTenantWriteCtx(ORG_B, async (tx) => {
			await tx.execute(sql.raw("DROP ROLE IF EXISTS dente_b68_rls_probe"));
			await tx.execute(sql.raw("CREATE ROLE dente_b68_rls_probe NOSUPERUSER NOBYPASSRLS NOLOGIN"));
			await tx.execute(sql.raw("GRANT USAGE ON SCHEMA public TO dente_b68_rls_probe"));
			await tx.execute(sql.raw("GRANT SELECT ON proactive_clinical_alerts TO dente_b68_rls_probe"));
			try {
				await tx.execute(sql.raw("SET LOCAL ROLE dente_b68_rls_probe"));
				const res = await tx.execute<{ cnt: string }>(
					sql`SELECT count(*)::text AS cnt FROM proactive_clinical_alerts WHERE organization_id = ${ORG_A}`,
				);
				return Number(res.rows[0]?.cnt ?? -1);
			} finally {
				await tx.execute(sql.raw("RESET ROLE"));
				await tx.execute(sql.raw("REVOKE SELECT ON proactive_clinical_alerts FROM dente_b68_rls_probe"));
				await tx.execute(sql.raw("REVOKE USAGE ON SCHEMA public FROM dente_b68_rls_probe"));
				await tx.execute(sql.raw("DROP ROLE dente_b68_rls_probe"));
			}
		});
		assert.equal(orgBIsolatedCount, 0, "FORCE RLS under NOSUPERUSER/NOBYPASSRLS must hide ORG_A alerts from ORG_B");

		// Auto-resolve EMR alert via runEmrSaviorScan after filling doctorSummary
		await withTenantWriteCtx(ORG_A, async (tx) => {
			await tx
				.update(schema.visits)
				.set({ doctorSummary: "Дневник заполнен врачом." })
				.where(and(eq(schema.visits.organizationId, ORG_A), eq(schema.visits.id, VISIT_DRAFT)));
		});
		await runEmrSaviorScan({ organizationId: ORG_A, targetDate: baseNow, timezone: "UTC" });

		// Auto-resolve UNBILLED_COMPLETED_VISIT & ZTL_OVERDUE when root causes clear
		await withTenantWriteCtx(ORG_A, async (tx) => {
			await tx.insert(schema.patientInvoices).values({
				id: INVOICE_SETTLED,
				organizationId: ORG_A,
				patientId: PAT_HINT,
				visitId: VISIT_UNBILLED,
				totalPriceKopecks: 500_000n,
				status: "paid",
			});
			await tx
				.update(schema.labOrders)
				.set({ status: "received" })
				.where(and(eq(schema.labOrders.organizationId, ORG_A), eq(schema.labOrders.id, LAB_UPCOMING)));
			await tx
				.update(schema.labOrders)
				.set({ status: "completed" })
				.where(and(eq(schema.labOrders.organizationId, ORG_A), eq(schema.labOrders.id, LAB_OVERDUE)));
		});
		await materializeOrganizationActionTasks(ORG_A, { now: baseNow, timezone: "UTC" });

		const afterAlerts = await withTenantReadCtx(ORG_A, (tx) =>
			tx
				.select({
					alertDomain: schema.proactiveClinicalAlerts.alertDomain,
					dedupeKey: schema.proactiveClinicalAlerts.dedupeKey,
					status: schema.proactiveClinicalAlerts.status,
				})
				.from(schema.proactiveClinicalAlerts)
				.where(eq(schema.proactiveClinicalAlerts.organizationId, ORG_A)),
		);
		const byKey = new Map(afterAlerts.map((r) => [`${r.alertDomain}:${r.dedupeKey}`, r.status]));
		assert.equal(byKey.get(`emr_savior:emr_savior_${VISIT_DRAFT}`), "resolved");
		assert.equal(byKey.get(`emr_savior:unbilled_appt_${APPT_COMPLETED}`), "resolved");
		assert.equal(byKey.get(`ztl_lookahead:ztl_alert_${APPT_ZTL_UPCOMING}_${LAB_UPCOMING}`), "resolved");
		assert.equal(byKey.get(`ztl_lookahead:ztl_overdue_${LAB_OVERDUE}`), "resolved");
	});

	it("4. dicomRoutes migrated factories: solo_doctor 200 on status/config/bind/dismiss, network_clinic 403 on config, auto-resolve imaging alerts", async () => {
		const app = createTenantTestApp();
		await registerDicomRoutes(app);
		await app.ready();
		try {
			const soloHeaders = {
				[CLINIC_TOKEN_HEADER]: soloClinicTok,
				[STAFF_TOKEN_HEADER]: soloStaffTok,
				"content-type": "application/json",
			};
			const netHeaders = {
				[CLINIC_TOKEN_HEADER]: netClinicTok,
				[STAFF_TOKEN_HEADER]: netStaffTok,
				"content-type": "application/json",
			};

			// solo_doctor gets 200 on /daemon/status & /daemon/config (never 403!)
			const soloStatus = await app.inject({ method: "GET", url: "/api/imaging/daemon/status", headers: soloHeaders });
			assert.equal(soloStatus.statusCode, 200);

			const soloConfig = await app.inject({
				method: "POST",
				url: "/api/imaging/daemon/config",
				headers: soloHeaders,
				payload: { autoUnpack: true, enabled: false },
			});
			assert.equal(soloConfig.statusCode, 200);

			// Invalid Idempotency-Key rejected with 400 by defineTenantMutation
			const badIdem = await app.inject({
				method: "POST",
				url: "/api/imaging/daemon/config",
				headers: { ...soloHeaders, "idempotency-key": "not-a-uuid" },
				payload: { autoUnpack: true },
			});
			assert.equal(badIdem.statusCode, 400);

			// network_clinic doctor gets 200 on /status, 403 DoctorsNotAllowed on /config
			const netStatus = await app.inject({ method: "GET", url: "/api/imaging/daemon/status", headers: netHeaders });
			assert.equal(netStatus.statusCode, 200);

			const netConfig = await app.inject({
				method: "POST",
				url: "/api/imaging/daemon/config",
				headers: netHeaders,
				payload: { enabled: true },
			});
			assert.equal(netConfig.statusCode, 403);
			assert.equal(netConfig.json().error, "DoctorsNotAllowed");

			// bind-patient and dismiss auto-resolve unmatched_imaging alerts inside same PG TX
			const bindRes = await app.inject({
				method: "POST",
				url: "/api/imaging/daemon/bind-patient",
				headers: soloHeaders,
				payload: { studyId: STUDY_BIND, patientId: PAT_CHAIR_1 },
			});
			assert.equal(bindRes.statusCode, 200);

			const dismissRes = await app.inject({
				method: "POST",
				url: "/api/imaging/daemon/dismiss",
				headers: soloHeaders,
				payload: { studyId: STUDY_DISMISS },
			});
			assert.equal(dismissRes.statusCode, 200);

			const imagingAlerts = await withTenantReadCtx(ORG_A, (tx) =>
				tx
					.select({
						dedupeKey: schema.proactiveClinicalAlerts.dedupeKey,
						status: schema.proactiveClinicalAlerts.status,
					})
					.from(schema.proactiveClinicalAlerts)
					.where(
						and(
							eq(schema.proactiveClinicalAlerts.organizationId, ORG_A),
							eq(schema.proactiveClinicalAlerts.alertDomain, "unmatched_imaging"),
						),
					),
			);
			const alertStatus = new Map(imagingAlerts.map((r) => [r.dedupeKey, r.status]));
			assert.equal(alertStatus.get(`study:${STUDY_BIND}`), "resolved");
			assert.equal(alertStatus.get(`study:${STUDY_DISMISS}`), "resolved");
		} finally {
			await app.close();
		}
	});
});
