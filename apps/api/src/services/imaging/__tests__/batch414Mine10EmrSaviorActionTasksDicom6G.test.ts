/**
 * batch414Mine10EmrSaviorActionTasksDicom6G.test.ts
 * Live PG18 + unit regression suite for Batch414:
 * 1. MINE-10 visionPrompts neutral visual-attention wording (zero clinician personas/diagnoses/recommendations)
 * 2. emrSaviorDaemon zero-fabrication draft output (blank ICD-10, complaints, percussion/coldTest, materials, status "draft")
 * 3. cbctImplantCriticService returns null for recommendedSleeveHeightMm/recommendedOffsetMm without sleeve profile
 * 4. actionTaskMaterializer: corporate roles kept on non-solo, keyset >500 alert auto-resolve,
 *    yesterday's >24h unfilled EMR escalated, completed visits without treatment_items caught (free exams excluded)
 * 5. daemonJobRegistry periodic action task materializer + DENTE_LOW_SPEC interval
 * 6. dicomRoutes: GET /daemon/status returns real PG18 binding counts + watchPaths + pollIntervalMinutes
 *    (anonymized singleton metadata for foreign orgs); POST /daemon/bind-patient enforces evaluateClinicalAccess,
 *    resolves mergedIntoPatientId chains (with cycle guard), sets status="available", mirrors 2D xray_scans (not CBCT)
 */

import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { and, eq } from "drizzle-orm";
import { PASS1_PROMPT, PASS2_PROMPT } from "../../../ai/vision/visionPrompts.js";
import { buildDeterministicGeometricVerdict } from "../../../ai/vision/cbctImplantCriticService.js";
import { endPool } from "../../../db/client.js";
import { withTenantReadCtx, withTenantWriteCtx } from "../../../db/rls.js";
import * as schema from "../../../db/schema.js";
import { registerDicomRoutes } from "../../../routes/imaging/dicomRoutes.js";
import { authTokenSecret } from "../../../security/authSecret.js";
import {
	CLINIC_TOKEN_HEADER,
	invalidateStaffSessionCache,
	STAFF_TOKEN_HEADER,
} from "../../../security/identity.js";
import { issueStaffSession } from "../../../security/staffSessionService.js";
import { createTenantTestApp } from "../../../tests/support/tenantTestApp.js";
import {
	fixtureUuid,
	purgeFixtureOrganizations,
} from "../../../tests/support/fixtureOrganizations.js";
import { signToken } from "../../../utils/cryptoHelper.js";
import {
	ACTION_TASK_LOW_SPEC_INTERVAL_MS,
	ACTION_TASK_MATERIALIZE_INTERVAL_MS,
	resolveActionTaskMaterializeIntervalMs,
	runActionTaskMaterializationTick,
} from "../../daemons/daemonJobRegistry.js";
import { DaemonScheduler } from "../../daemons/daemonScheduler.js";
import { draftSoapFromNomenclatureServices } from "../../daemons/emrSaviorDaemon.js";
import { dicomCrawlerDaemon } from "../../dicom/DicomCrawlerDaemon.js";
import {
	filterRolesForClinicMode,
	isExplicitFreeExamAppointment,
	materializeOrganizationActionTasks,
	resolveFilledEmrAlertsInTx,
} from "../../tasks/actionTaskMaterializer.js";

const NS = "batch414Mine10EmrTasksDicom";
const ORG_CORP = fixtureUuid(NS, 1);
const ORG_FOREIGN = fixtureUuid(NS, 2);
const CLINIC_CORP = fixtureUuid(NS, 10);
const DOC_CORP = fixtureUuid(NS, 20);
const REG_CORP = fixtureUuid(NS, 21);
const SYSADMIN_CORP = fixtureUuid(NS, 23);
const DOC_FOREIGN = fixtureUuid(NS, 22);

const PAT_CANON = fixtureUuid(NS, 30);
const PAT_MERGED = fixtureUuid(NS, 31);
const PAT_CYCLE_A = fixtureUuid(NS, 32);
const PAT_CYCLE_B = fixtureUuid(NS, 33);
const PAT_MISSING = fixtureUuid(NS, 34);

const APPT_NO_ITEMS = fixtureUuid(NS, 40);
const APPT_NO_VISIT = fixtureUuid(NS, 41);
const APPT_ZERO_ITEMS = fixtureUuid(NS, 42);
const APPT_FREE_TEXT = fixtureUuid(NS, 43);
const APPT_PAID_CONSULT = fixtureUuid(NS, 44);
const APPT_YESTERDAY_DRAFT = fixtureUuid(NS, 45);

const VISIT_NO_ITEMS = fixtureUuid(NS, 50);
const VISIT_ZERO_ITEMS = fixtureUuid(NS, 51);
const VISIT_YESTERDAY_DRAFT = fixtureUuid(NS, 52);
const SERVICE_FREE = fixtureUuid(NS, 60);
const ITEM_ZERO = fixtureUuid(NS, 61);

const STUDY_RVG_NEEDS_REVIEW = fixtureUuid(NS, 70);
const STUDY_CBCT_UNASSIGNED = fixtureUuid(NS, 71);
const STUDY_AUTO_BOUND = fixtureUuid(NS, 72);
const STUDY_FAILED_IGNORED = fixtureUuid(NS, 73);
const STUDY_FOREIGN_AUTO = fixtureUuid(NS, 74);

describe("Batch414 P0/P1: MINE-10, emrSavior, cbctCritic, actionTaskMaterializer, dicomRoutes", () => {
	const baseNow = new Date("2026-12-30T12:00:00.000Z");
	const yesterday = new Date(baseNow.getTime() - 26 * 60 * 60_000);
	let corpClinicTok = "";
	let corpDocTok = "";
	let corpRegTok = "";
	let corpSysadminTok = "";
	let foreignClinicTok = "";
	let foreignDocTok = "";

	before(async () => {
		await purgeFixtureOrganizations([ORG_CORP, ORG_FOREIGN]);

		await withTenantWriteCtx(ORG_CORP, async (tx) => {
			await tx.insert(schema.organizations).values({
				id: ORG_CORP,
				name: "Batch414 Corporate Clinic",
				clinicMode: "small_clinic",
			});
			await tx.insert(schema.clinics).values({
				id: CLINIC_CORP,
				organizationId: ORG_CORP,
				name: "Филиал Центр",
				timezone: "UTC",
			});
			await tx.insert(schema.users).values([
				{
					id: DOC_CORP,
					organizationId: ORG_CORP,
					fullName: "Д-р Проверов Тест",
					role: "doctor",
					isMedicalWorker: true,
					isActive: true,
				},
				{
					id: REG_CORP,
					organizationId: ORG_CORP,
					fullName: "Регистраторов Тест",
					role: "registrar",
					isMedicalWorker: false,
					isActive: true,
				},
				{
					id: SYSADMIN_CORP,
					organizationId: ORG_CORP,
					fullName: "Сисадминов Тест",
					role: "system_admin",
					isMedicalWorker: false,
					isActive: true,
				},
			]);
			await tx.insert(schema.patients).values([
				{
					id: PAT_CANON,
					organizationId: ORG_CORP,
					fullName: "Основная Карта Пациента",
					birthDate: "1990-02-14",
				},
				{
					id: PAT_MERGED,
					organizationId: ORG_CORP,
					fullName: "Дубль Карта Пациента",
					birthDate: "1990-02-14",
					mergedIntoPatientId: PAT_CANON,
				},
				{
					id: PAT_CYCLE_A,
					organizationId: ORG_CORP,
					fullName: "Цикл А",
					birthDate: "1985-05-01",
					mergedIntoPatientId: PAT_CYCLE_B,
				},
				{
					id: PAT_CYCLE_B,
					organizationId: ORG_CORP,
					fullName: "Цикл Б",
					birthDate: "1985-05-01",
					mergedIntoPatientId: PAT_CYCLE_A,
				},
			]);
			await tx.insert(schema.appointments).values([
				{
					id: APPT_NO_ITEMS,
					organizationId: ORG_CORP,
					patientId: PAT_CANON,
					doctorUserId: DOC_CORP,
					status: "completed",
					reason: "Терапия",
					startsAt: new Date(baseNow.getTime() - 3 * 60 * 60_000),
					endsAt: new Date(baseNow.getTime() - 2 * 60 * 60_000),
				},
				{
					id: APPT_NO_VISIT,
					organizationId: ORG_CORP,
					patientId: PAT_CANON,
					doctorUserId: DOC_CORP,
					status: "completed",
					reason: "Лечение зуба",
					startsAt: new Date(baseNow.getTime() - 4 * 60 * 60_000),
					endsAt: new Date(baseNow.getTime() - 3 * 60 * 60_000),
				},
				{
					id: APPT_ZERO_ITEMS,
					organizationId: ORG_CORP,
					patientId: PAT_CANON,
					doctorUserId: DOC_CORP,
					status: "completed",
					reason: "Осмотр",
					startsAt: new Date(baseNow.getTime() - 5 * 60 * 60_000),
					endsAt: new Date(baseNow.getTime() - 4 * 60 * 60_000),
				},
				{
					id: APPT_FREE_TEXT,
					organizationId: ORG_CORP,
					patientId: PAT_CANON,
					doctorUserId: DOC_CORP,
					status: "completed",
					reason: "Бесплатный контрольный осмотр",
					startsAt: new Date(baseNow.getTime() - 6 * 60 * 60_000),
					endsAt: new Date(baseNow.getTime() - 5 * 60 * 60_000),
				},
				{
					id: APPT_PAID_CONSULT,
					organizationId: ORG_CORP,
					patientId: PAT_CANON,
					doctorUserId: DOC_CORP,
					status: "completed",
					reason: "Консультация",
					startsAt: new Date(baseNow.getTime() - 7 * 60 * 60_000),
					endsAt: new Date(baseNow.getTime() - 6 * 60 * 60_000),
				},
				{
					id: APPT_YESTERDAY_DRAFT,
					organizationId: ORG_CORP,
					patientId: PAT_CANON,
					doctorUserId: DOC_CORP,
					status: "completed",
					reason: "Вчерашний приём",
					startsAt: yesterday,
					endsAt: new Date(yesterday.getTime() + 45 * 60_000),
				},
			]);
			await tx.insert(schema.visits).values([
				{
					id: VISIT_NO_ITEMS,
					organizationId: ORG_CORP,
					patientId: PAT_CANON,
					appointmentId: APPT_NO_ITEMS,
					status: "signed",
					doctorSummary: "Приём завершён.",
					createdAt: baseNow,
					updatedAt: baseNow,
				},
				{
					id: VISIT_ZERO_ITEMS,
					organizationId: ORG_CORP,
					patientId: PAT_CANON,
					appointmentId: APPT_ZERO_ITEMS,
					status: "signed",
					doctorSummary: "Гарантийный осмотр.",
					createdAt: baseNow,
					updatedAt: baseNow,
				},
				{
					id: VISIT_YESTERDAY_DRAFT,
					organizationId: ORG_CORP,
					patientId: PAT_CANON,
					appointmentId: APPT_YESTERDAY_DRAFT,
					status: "draft",
					doctorSummary: null,
					createdAt: yesterday,
					updatedAt: yesterday,
				},
			]);
			await tx.insert(schema.serviceCatalogItems).values({
				id: SERVICE_FREE,
				organizationId: ORG_CORP,
				code: "B414-FREE-01",
				title: "Гарантийный осмотр",
				priceKopecks: 0n,
				basePriceKopecks: 0n,
			});
			await tx.insert(schema.treatmentItems).values({
				id: ITEM_ZERO,
				organizationId: ORG_CORP,
				patientId: PAT_CANON,
				visitId: VISIT_ZERO_ITEMS,
				serviceId: SERVICE_FREE,
				title: "Гарантийный осмотр",
				priceKopecks: 0n,
				unitPriceKopecks: 0n,
			});
			await tx.insert(schema.imagingStudies).values([
				{
					id: STUDY_RVG_NEEDS_REVIEW,
					organizationId: ORG_CORP,
					patientId: null,
					kind: "periapical",
					title: "Прицельный RVG зуб 36",
					toothCode: "36",
					capturedAt: baseNow,
					sourceKind: "folder_watch",
					sourceName: "b414",
					status: "needs_review",
					bindingStatus: "pending_review",
				},
				{
					id: STUDY_CBCT_UNASSIGNED,
					organizationId: ORG_CORP,
					patientId: null,
					kind: "cbct",
					title: "КЛКТ без пациента",
					capturedAt: baseNow,
					sourceKind: "folder_watch",
					sourceName: "b414",
					status: "needs_review",
					bindingStatus: "unassigned",
				},
				{
					id: STUDY_AUTO_BOUND,
					organizationId: ORG_CORP,
					patientId: PAT_CANON,
					kind: "opg",
					title: "ОПТГ автопривязка",
					capturedAt: baseNow,
					sourceKind: "folder_watch",
					sourceName: "b414",
					status: "available",
					bindingStatus: "auto_bound",
				},
				{
					id: STUDY_FAILED_IGNORED,
					organizationId: ORG_CORP,
					patientId: null,
					kind: "cbct",
					title: "Скрытый бракованный снимок",
					capturedAt: baseNow,
					sourceKind: "folder_watch",
					sourceName: "b414",
					status: "failed",
					bindingStatus: "unassigned",
				},
			]);
		});

		await withTenantWriteCtx(ORG_FOREIGN, async (tx) => {
			await tx.insert(schema.organizations).values({
				id: ORG_FOREIGN,
				name: "Batch414 Foreign Clinic",
				clinicMode: "small_clinic",
			});
			await tx.insert(schema.users).values({
				id: DOC_FOREIGN,
				organizationId: ORG_FOREIGN,
				fullName: "Д-р Чужой",
				role: "doctor",
				isMedicalWorker: true,
				isActive: true,
			});
			await tx.insert(schema.imagingStudies).values({
				id: STUDY_FOREIGN_AUTO,
				organizationId: ORG_FOREIGN,
				patientId: null,
				kind: "cbct",
				title: "Чужая КЛКТ",
				capturedAt: baseNow,
				sourceKind: "folder_watch",
				sourceName: "b414-foreign",
				status: "available",
				bindingStatus: "auto_bound",
			});
		});

		const secret = authTokenSecret();
		corpClinicTok = signToken({ organizationId: ORG_CORP }, secret, 3600);
		corpDocTok = (
			await issueStaffSession({
				organizationId: ORG_CORP,
				user: { id: DOC_CORP, role: "doctor", fullName: "Д-р Проверов Тест" },
			})
		).staffToken;
		corpRegTok = (
			await issueStaffSession({
				organizationId: ORG_CORP,
				user: { id: REG_CORP, role: "registrar", fullName: "Регистраторов Тест" },
			})
		).staffToken;
		corpSysadminTok = (
			await issueStaffSession({
				organizationId: ORG_CORP,
				user: { id: SYSADMIN_CORP, role: "system_admin", fullName: "Сисадминов Тест" },
			})
		).staffToken;
		foreignClinicTok = signToken({ organizationId: ORG_FOREIGN }, secret, 3600);
		foreignDocTok = (
			await issueStaffSession({
				organizationId: ORG_FOREIGN,
				user: { id: DOC_FOREIGN, role: "doctor", fullName: "Д-р Чужой" },
			})
		).staffToken;
	});

	after(async () => {
		invalidateStaffSessionCache(DOC_CORP, ORG_CORP);
		invalidateStaffSessionCache(REG_CORP, ORG_CORP);
		invalidateStaffSessionCache(SYSADMIN_CORP, ORG_CORP);
		invalidateStaffSessionCache(DOC_FOREIGN, ORG_FOREIGN);
		await purgeFixtureOrganizations([ORG_CORP, ORG_FOREIGN]);
		await endPool();
	});

	it("1. MINE-10 visionPrompts strip clinician personas, diagnoses, and treatment recommendations", () => {
		for (const [label, prompt] of [
			["PASS1_PROMPT", PASS1_PROMPT],
			["PASS2_PROMPT", PASS2_PROMPT],
		] as const) {
			assert.equal(/ведущий\s+челюстно-лицевой\s+рентгенолог/i.test(prompt), false, `${label}: clinician persona must be removed`);
			assert.equal(/старший\s+рентгенолог-консультант/i.test(prompt), false, `${label}: consultant persona must be removed`);
			assert.equal(/диагноз\s+кариеса/i.test(prompt), false, `${label}: diagnosis wording must be removed`);
			assert.equal(/диагноз\s+[«"]?периодонтит/i.test(prompt), false, `${label}: diagnosis wording must be removed`);
			assert.equal(/динамическое\s+наблюдение/i.test(prompt.replace(/«рекомендовано динамическое наблюдение»/gi, "")), false, `${label}: observation recommendation must be removed`);
			assert.equal(/касаться\s+только\s+лечения\s+выявленных\s+патологий/i.test(prompt), false, `${label}: treatment recommendation instruction must be removed`);
			assert.equal(/рентгенолог/i.test(prompt), false, `${label}: radiologist persona must be completely absent`);
			assert.ok(prompt.includes("очной проверки врачом"), `${label}: must direct to in-person doctor verification`);
			assert.ok(prompt.includes("visualRegionNote"), `${label}: must keep visualRegionNote`);
		}
	});

	it("2. emrSaviorDaemon leaves ICD-10, complaints, percussion/coldTest, and materials blank with draft status", () => {
		const endo = draftSoapFromNomenclatureServices(
			[
				{ code: "A16.07.030.001", title: "Обработка корневого канала" },
				{ code: "A16.07.008", title: "Пломбирование канала" },
			],
			"Тест",
			"36",
		);
		assert.equal(endo.specialty, "endodontics");
		assert.equal(endo.assessment.icd10Code, "");
		assert.equal(endo.assessment.diagnosisTitleRu, "");
		assert.equal(endo.assessment.validationStatus, "draft");
		assert.deepEqual(endo.subjective.complaints, []);
		assert.equal(endo.subjective.painCharacteristics, undefined);
		assert.equal(endo.objective.percussion, undefined);
		assert.equal(endo.objective.coldTest, undefined);
		assert.deepEqual(endo.plan.materials, []);
		assert.ok(endo.objective.rawObjectiveText.includes("Заполнить врачом"));
		assert.ok(endo.form043Text.includes("Заполнить врачом"));
		assert.equal(endo.form043Text.includes("Самопроизвольные приступообразные ночные боли"), false);
	});

	it("3. cbctImplantCriticService returns null sleeve defaults when no sleeve profile is provided", () => {
		for (const canalMm of [1.2, 2.4, 4.5]) {
			const v = buildDeterministicGeometricVerdict({
				studyId: STUDY_CBCT_UNASSIGNED,
				modality: "cbct_implant",
				toothFdi: "46",
				measuredDistanceToCanalMm: canalMm,
			});
			assert.equal(v.recommendedSleeveHeightMm, null);
			assert.equal(v.recommendedOffsetMm, null);
		}
	});

	it("4. actionTaskMaterializer preserves corporate roles, escalates >24h EMR drafts, catches unbilled visits without items, and resolves >500 stale alerts", async () => {
		assert.deepEqual(
			filterRolesForClinicMode(
				["curator", "marketer", "call_center_operator", "dental_technician", "doctor"],
				false,
			),
			["curator", "marketer", "call_center_operator", "dental_technician", "doctor"],
		);
		assert.deepEqual(
			filterRolesForClinicMode(["curator", "marketer", "doctor"], true),
			["doctor"],
		);

		assert.equal(isExplicitFreeExamAppointment({ reason: "Консультация" }), false);
		assert.equal(isExplicitFreeExamAppointment({ reason: "Осмотр по гарантии" }), true);
		assert.equal(isExplicitFreeExamAppointment({ comment: "Бесплатный приём" }), true);
		assert.equal(isExplicitFreeExamAppointment({ clinicalStage: "0 ₽" }), true);

		// Seed 520 stale unmatched_imaging alerts (>500 old cap!) and 520 stale emr_savior alerts
		await withTenantWriteCtx(ORG_CORP, async (tx) => {
			const imagingBatch = Array.from({ length: 520 }, (_, i) => ({
				organizationId: ORG_CORP,
				alertDomain: "unmatched_imaging" as const,
				dedupeKey: `study:stale-b414-${i}`,
				severity: "info" as const,
				title: "Устаревший снимок",
				message: "Проверка пагинации",
				payloadJson: { taskCode: "UNMATCHED_IMAGING" },
				status: "active" as const,
				expiresAt: new Date(baseNow.getTime() + 72 * 60 * 60_000),
			}));
			const emrBatch = Array.from({ length: 520 }, (_, i) => ({
				organizationId: ORG_CORP,
				alertDomain: "emr_savior" as const,
				dedupeKey: `emr_savior_${fixtureUuid("b414StaleEmr", i + 1)}`,
				severity: "warning" as const,
				title: "Устаревший черновик",
				message: "Проверка пагинации EMR",
				payloadJson: { taskCode: "MISSING_EMR_DIARY" },
				status: "active" as const,
				expiresAt: new Date(baseNow.getTime() + 72 * 60 * 60_000),
			}));
			await tx.insert(schema.proactiveClinicalAlerts).values(imagingBatch.slice(0, 260));
			await tx.insert(schema.proactiveClinicalAlerts).values(imagingBatch.slice(260));
			await tx.insert(schema.proactiveClinicalAlerts).values(emrBatch.slice(0, 260));
			await tx.insert(schema.proactiveClinicalAlerts).values(emrBatch.slice(260));
		});

		const emrResolvedCount = await withTenantWriteCtx(ORG_CORP, (tx) =>
			resolveFilledEmrAlertsInTx(tx, ORG_CORP, baseNow),
		);
		assert.equal(emrResolvedCount, 520, "resolveFilledEmrAlertsInTx must keyset-resolve all >500 orphan alerts");

		const materialized = await materializeOrganizationActionTasks(ORG_CORP, {
			now: baseNow,
			timezone: "UTC",
		});
		assert.equal(materialized.isSoloDoctorMode, false);
		assert.equal(materialized.unmatchedImaging.autoResolved, 520, "resolveMissingAlertsByPrefixInTx must keyset-resolve all >500 stale alerts");
		assert.equal(materialized.missingEmrDiary.active, 1, "Yesterday's unfilled draft visit must not be dropped");
		// Unbilled: APPT_NO_ITEMS, APPT_NO_VISIT, APPT_PAID_CONSULT + APPT_YESTERDAY_DRAFT (30-day lookback!) = 4 (APPT_ZERO_ITEMS & APPT_FREE_TEXT excluded!)
		assert.equal(materialized.unbilledVisits.active, 4);

		const alerts = await withTenantReadCtx(ORG_CORP, (tx) =>
			tx
				.select()
				.from(schema.proactiveClinicalAlerts)
				.where(eq(schema.proactiveClinicalAlerts.organizationId, ORG_CORP)),
		);
		const byKey = new Map(alerts.map((a) => [`${a.alertDomain}:${a.dedupeKey}`, a]));

		const yesterdayAlert = byKey.get(`emr_savior:emr_savior_${VISIT_YESTERDAY_DRAFT}`);
		assert.ok(yesterdayAlert);
		assert.equal(yesterdayAlert.status, "active");
		assert.equal(yesterdayAlert.severity, "critical");
		assert.equal(yesterdayAlert.payloadJson.escalationLevel, "overdue_24h");
		assert.equal(yesterdayAlert.payloadJson.visibilityPhase, "escalated");
		assert.deepEqual(yesterdayAlert.payloadJson.targetRoles, ["doctor", "head_doctor"]);

		assert.equal(byKey.get(`emr_savior:unbilled_appt_${APPT_NO_ITEMS}`)?.status, "active");
		assert.equal(byKey.get(`emr_savior:unbilled_appt_${APPT_NO_ITEMS}`)?.payloadJson.hasTreatmentItems, false);
		assert.equal(byKey.get(`emr_savior:unbilled_appt_${APPT_NO_VISIT}`)?.status, "active");
		assert.equal(byKey.get(`emr_savior:unbilled_appt_${APPT_PAID_CONSULT}`)?.status, "active");
		assert.equal(byKey.get(`emr_savior:unbilled_appt_${APPT_YESTERDAY_DRAFT}`)?.status, "active");
		assert.equal(byKey.get(`emr_savior:unbilled_appt_${APPT_ZERO_ITEMS}`), undefined);
		assert.equal(byKey.get(`emr_savior:unbilled_appt_${APPT_FREE_TEXT}`), undefined);
	});

	it("5. daemonJobRegistry respects DENTE_LOW_SPEC and runs materializeOrganizationActionTasks cleanly", async () => {
		assert.equal(
			resolveActionTaskMaterializeIntervalMs({ DENTE_LOW_SPEC: "1" }),
			ACTION_TASK_LOW_SPEC_INTERVAL_MS,
		);
		assert.equal(
			resolveActionTaskMaterializeIntervalMs({}),
			ACTION_TASK_MATERIALIZE_INTERVAL_MS,
		);

		const tickRes = await runActionTaskMaterializationTick({
			organizationId: ORG_CORP,
			now: baseNow,
		});
		assert.equal(tickRes.organizationsProcessed, 1);
		assert.equal(tickRes.failedOrganizations, 0);

		const scheduler = new DaemonScheduler({
			organizationId: ORG_CORP,
			enableActionTaskMaterializer: true,
		});
		assert.equal(scheduler.jobs.length, 9);
		const trigRes = await scheduler.triggerActionTaskMaterialization({
			organizationId: ORG_CORP,
			now: baseNow,
		});
		assert.equal(trigRes.organizationsProcessed, 1);

		const origLowSpec = process.env.DENTE_LOW_SPEC;
		process.env.DENTE_LOW_SPEC = "1";
		try {
			const lowSpecTick = await runActionTaskMaterializationTick({
				organizationId: ORG_CORP,
				now: baseNow,
			});
			assert.equal(lowSpecTick.intervalMs, ACTION_TASK_LOW_SPEC_INTERVAL_MS);
			assert.equal(lowSpecTick.organizationsProcessed, 1);
		} finally {
			if (origLowSpec === undefined) delete process.env.DENTE_LOW_SPEC;
			else process.env.DENTE_LOW_SPEC = origLowSpec;
		}
	});

	it("6. dicomRoutes status returns real PG18 counts/watchPaths/pollIntervalMinutes; bind-patient checks RBAC, resolves merges, sets available, and mirrors 2D xray_scans", async () => {
		const prev = dicomCrawlerDaemon.getStatus();
		dicomCrawlerDaemon.updateConfig({
			defaultOrganizationId: ORG_CORP,
			watchPaths: [process.cwd()],
			pollIntervalMinutes: 22,
		});

		const app = createTenantTestApp();
		await registerDicomRoutes(app);
		await app.ready();
		try {
			const docHeaders = {
				[CLINIC_TOKEN_HEADER]: corpClinicTok,
				[STAFF_TOKEN_HEADER]: corpDocTok,
				"content-type": "application/json",
			};
			const regHeaders = {
				[CLINIC_TOKEN_HEADER]: corpClinicTok,
				[STAFF_TOKEN_HEADER]: corpRegTok,
				"content-type": "application/json",
			};
			const sysadminHeaders = {
				[CLINIC_TOKEN_HEADER]: corpClinicTok,
				[STAFF_TOKEN_HEADER]: corpSysadminTok,
				"content-type": "application/json",
			};
			const foreignHeaders = {
				[CLINIC_TOKEN_HEADER]: foreignClinicTok,
				[STAFF_TOKEN_HEADER]: foreignDocTok,
				"content-type": "application/json",
			};

			// Own org sees real PG18 counts (ignoring status='failed') + watchPaths + pollIntervalMinutes
			const ownStatus = await app.inject({
				method: "GET",
				url: "/api/imaging/daemon/status",
				headers: docHeaders,
			});
			assert.equal(ownStatus.statusCode, 200);
			const st = ownStatus.json().status;
			assert.equal(st.autoBoundCount, 1);
			assert.equal(st.pendingReviewCount, 1);
			assert.equal(st.unassignedCount, 1);
			assert.equal(st.pollIntervalMinutes, 22);
			assert.deepEqual(st.watchPaths, [process.cwd()]);

			// Foreign org sees anonymized daemon metadata AND strictly its own DB counts
			const foreignStatus = await app.inject({
				method: "GET",
				url: "/api/imaging/daemon/status",
				headers: foreignHeaders,
			});
			assert.equal(foreignStatus.statusCode, 200);
			const fSt = foreignStatus.json().status;
			assert.equal(fSt.defaultOrganizationId, null);
			assert.deepEqual(fSt.watchPaths, []);
			assert.equal(fSt.pollIntervalMinutes, 15);
			assert.equal(fSt.autoBoundCount, 1);
			assert.equal(fSt.pendingReviewCount, 0);
			assert.equal(fSt.unassignedCount, 0);

			// Non-clinical registrar is rejected on bind-patient
			const regBind = await app.inject({
				method: "POST",
				url: "/api/imaging/daemon/bind-patient",
				headers: regHeaders,
				payload: { studyId: STUDY_RVG_NEEDS_REVIEW, patientId: PAT_CANON },
			});
			assert.equal(regBind.statusCode, 403);
			assert.equal(regBind.json().error, "PermissionDenied");

			// system_admin has workstation.write (passes route permission gate),
			// so ONLY evaluateClinicalAccess (clinical.imaging.read) protects 152-FZ here.
			const sysadminBind = await app.inject({
				method: "POST",
				url: "/api/imaging/daemon/bind-patient",
				headers: sysadminHeaders,
				payload: { studyId: STUDY_RVG_NEEDS_REVIEW, patientId: PAT_CANON },
			});
			assert.equal(sysadminBind.statusCode, 403);
			assert.equal(sysadminBind.json().error, "PermissionDenied");
			assert.equal(sysadminBind.json().permission, "clinical.imaging.read");

			// Missing patient returns 404
			const missingBind = await app.inject({
				method: "POST",
				url: "/api/imaging/daemon/bind-patient",
				headers: docHeaders,
				payload: { studyId: STUDY_RVG_NEEDS_REVIEW, patientId: PAT_MISSING },
			});
			assert.equal(missingBind.statusCode, 404);

			// Binding 2D periapical study to merged duplicate resolves to canonical patient, sets status="available", mirrors xray_scans, resolves task
			const mergedBind = await app.inject({
				method: "POST",
				url: "/api/imaging/daemon/bind-patient",
				headers: docHeaders,
				payload: { studyId: STUDY_RVG_NEEDS_REVIEW, patientId: PAT_MERGED },
			});
			assert.equal(mergedBind.statusCode, 200);
			assert.equal(mergedBind.json().patientId, PAT_CANON);

			const [updatedRvg] = await withTenantReadCtx(ORG_CORP, (tx) =>
				tx
					.select()
					.from(schema.imagingStudies)
					.where(and(eq(schema.imagingStudies.organizationId, ORG_CORP), eq(schema.imagingStudies.id, STUDY_RVG_NEEDS_REVIEW))),
			);
			assert.equal(updatedRvg?.patientId, PAT_CANON);
			assert.equal(updatedRvg?.status, "available");
			assert.equal(updatedRvg?.bindingStatus, "manual_bound");

			const [mirroredXray] = await withTenantReadCtx(ORG_CORP, (tx) =>
				tx
					.select()
					.from(schema.xrayScans)
					.where(and(eq(schema.xrayScans.organizationId, ORG_CORP), eq(schema.xrayScans.id, STUDY_RVG_NEEDS_REVIEW))),
			);
			assert.ok(mirroredXray, "2D periapical study must mirror into xray_scans on daemon/bind-patient");
			assert.equal(mirroredXray.patientId, PAT_CANON);

			const [resolvedAlert] = await withTenantReadCtx(ORG_CORP, (tx) =>
				tx
					.select({ status: schema.proactiveClinicalAlerts.status })
					.from(schema.proactiveClinicalAlerts)
					.where(
						and(
							eq(schema.proactiveClinicalAlerts.organizationId, ORG_CORP),
							eq(schema.proactiveClinicalAlerts.alertDomain, "unmatched_imaging"),
							eq(schema.proactiveClinicalAlerts.dedupeKey, `study:${STUDY_RVG_NEEDS_REVIEW}`),
						),
					),
			);
			assert.equal(resolvedAlert?.status, "resolved");

			// Cyclic merge pointer terminates safely; CBCT must NOT insert bogus 2D xray_scans row
			const cbctBind = await app.inject({
				method: "POST",
				url: "/api/imaging/daemon/bind-patient",
				headers: docHeaders,
				payload: { studyId: STUDY_CBCT_UNASSIGNED, patientId: PAT_CYCLE_A },
			});
			assert.equal(cbctBind.statusCode, 200);
			assert.ok(cbctBind.json().patientId === PAT_CYCLE_A || cbctBind.json().patientId === PAT_CYCLE_B);

			const [cbctMirror] = await withTenantReadCtx(ORG_CORP, (tx) =>
				tx
					.select({ id: schema.xrayScans.id })
					.from(schema.xrayScans)
					.where(and(eq(schema.xrayScans.organizationId, ORG_CORP), eq(schema.xrayScans.id, STUDY_CBCT_UNASSIGNED))),
			);
			assert.equal(cbctMirror, undefined, "CBCT must not create a bogus 2D xray_scans row");
		} finally {
			await app.close();
			dicomCrawlerDaemon.updateConfig({
				defaultOrganizationId: prev.defaultOrganizationId ?? null,
				watchPaths: prev.watchPaths ?? prev.scannedDirectories,
				pollIntervalMinutes: prev.pollIntervalMinutes ?? 15,
			});
		}
	});
});
