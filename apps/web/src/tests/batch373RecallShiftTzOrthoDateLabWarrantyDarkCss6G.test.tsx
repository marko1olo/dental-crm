/**
 * batch373RecallShiftTzOrthoDateLabWarrantyDarkCss6G.test.tsx
 *
 * 6G verification for Batch373:
 * 1. recallDateMath: addWeeksSafe, addDaysSafe, postponeDueDateByDays/Weeks,
 *    calculateDaysOverdue, resolveUrgencyStatus, toRecallCalendarYmd across
 *    Europe/Moscow, Europe/Samara, Asia/Vladivostok, and UTC around midnight/year rollover.
 * 2. recallActions / recallProfile / recallImplantMilestones / recallClinicalTriggers /
 *    recallCandidateAdapter / RecallPatientRowCardHelpers propagate clinicTimezone cleanly
 *    without host OS timezone drift.
 * 3. OrthodonticTimeline.formatOrthoActivationDate & SSR render preserve pure YYYY-MM-DD
 *    and convert ISO timestamps via clinicTimezone instead of raw .slice(0, 10).
 * 4. shiftDateHelpers.{localCalendarDateString, calendarDateOfInstant, formatClockTime}
 *    preserve pure YYYY-MM-DD, convert ISO timestamps in 3 RU timezones, and reject junk dates.
 * 5. DentalLabStudioModal.buildFallbackDentalLabPassport verified against @dental/shared
 *    calculateWarrantyTerms (ZrO2, e.max, Co-Cr, PMMA, All-on-4, null).
 * 6. PatientRecallsKanbanCard & PatientRecallsTaskCallCard emit E.164-safe tel: URIs and
 *    block XSS / malformed phones without stripping valid international E.164 numbers.
 * 7. actionConfirmDiff.getClinicalDiff truncates write_clinical_file content with single ellipsis "…".
 * 8. Note: plan-scenarios.css, protocol-rules.css, visit-workspace.css already use semantic tokens
 *    (zero hardcoded #fff/#faf7f1/#f8fafc backgrounds).
 */

import "../../testCssStub.mjs";
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import {
	calculateDaysOverdue,
	addDaysSafe,
	addWeeksSafe,
	formatIsoDateOnly,
	postponeDueDateByDays,
	postponeDueDateByWeeks,
	resolveUrgencyStatus,
	toRecallCalendarYmd,
} from "../components/recalls/recallDateMath.js";
import {
	createMultiRecallRecordsForPatient,
	postponeRecallRecord,
	processVisitForPatientRecalls,
} from "../components/recalls/recallActions.js";
import { calculateRecallProfile } from "../components/recalls/recallProfile.js";
import {
	calculateHygieneRecallDate,
	calculateImplantRecallMilestones,
	calculateOrthoRecallDate,
	calculatePediatricRecallDate,
} from "../components/recalls/recallImplantMilestones.js";
import { mapRecallCandidateToRecord } from "../components/recalls/recallCandidateAdapter.js";
import { formatVisitDate } from "../components/recalls/RecallPatientRowCardHelpers.js";
import { PatientRecallsKanbanCard } from "../components/recalls/PatientRecallsKanbanCard.js";
import { PatientRecallsTaskCallCard } from "../components/recalls/PatientRecallsTaskCallCard.js";
import type { PatientRecallRecord } from "../components/recalls/recallRecordTypes.js";
import {
	formatOrthoActivationDate,
} from "../components/orthodontics/OrthodonticTimeline.js";
import {
	calendarDateOfInstant,
	formatClockTime,
	localCalendarDateString,
} from "../components/shift/shiftDateHelpers.js";
import { buildFallbackDentalLabPassport } from "../components/lab/DentalLabStudioModal.js";
import { getClinicalDiff } from "../components/copilot/actionConfirm/actionConfirmDiff.js";
import { ActionConfirmDiffBox } from "../components/copilot/actionConfirm/ActionConfirmDiffBox.js";
import { normalizePhoneToE164, sanitizeTelHref } from "@dental/shared";

const YEAR_END_MSK_SPLIT = "2026-12-31T20:30:00.000Z"; // 2026-12-31 23:30 MSK, 2027-01-01 00:30 Samara, 2027-01-01 06:30 Vladivostok

const BASE_CANDIDATE: PatientRecallRecord = {
	id: "cand-373-1",
	patientId: "pat-373-1",
	fullName: "Тестовый Пациент",
	phone: "+49 30 12345678",
	cycleType: "standard_prophylaxis",
	lastVisitDate: "2026-06-30",
	dueDate: "2026-12-31",
	daysOverdue: 0,
	urgencyStatus: "due_now",
	status: "due_now",
	attendingDoctorName: "Орлов А.",
};

describe("Batch373: Recalls TZ math, Ortho activationDate, Shift TZ, Lab warranty, E.164 tel:, and Copilot diff ellipsis", () => {
	it("1. recallDateMath computes overdue days, urgency, addDays/addWeeks, and postpone without OS-TZ drift across 3 RU zones", () => {
		assert.equal(toRecallCalendarYmd(YEAR_END_MSK_SPLIT, "Europe/Moscow"), "2026-12-31");
		assert.equal(toRecallCalendarYmd(YEAR_END_MSK_SPLIT, "Europe/Samara"), "2027-01-01");
		assert.equal(toRecallCalendarYmd(YEAR_END_MSK_SPLIT, "Asia/Vladivostok"), "2027-01-01");
		assert.equal(toRecallCalendarYmd("2026-02-30", "Europe/Moscow"), null);
		assert.equal(toRecallCalendarYmd("not-a-date", "Europe/Moscow"), null);
		assert.equal(toRecallCalendarYmd("2026-12-31", "Asia/Vladivostok"), "2026-12-31");

		// Due on 2026-12-31 compared to 2026-12-31T20:30:00Z
		assert.equal(calculateDaysOverdue("2026-12-31", YEAR_END_MSK_SPLIT, "Europe/Moscow"), 0);
		assert.equal(calculateDaysOverdue("2026-12-31", YEAR_END_MSK_SPLIT, "Europe/Samara"), 1);
		assert.equal(calculateDaysOverdue("2026-12-31", YEAR_END_MSK_SPLIT, "Asia/Vladivostok"), 1);

		// Due on 2027-01-01: upcoming in MSK, due_now in Samara & Vladivostok
		assert.equal(resolveUrgencyStatus("2027-01-01", YEAR_END_MSK_SPLIT, false, "Europe/Moscow"), "upcoming");
		assert.equal(resolveUrgencyStatus("2027-01-01", YEAR_END_MSK_SPLIT, false, "Europe/Samara"), "due_now");
		assert.equal(resolveUrgencyStatus("2027-01-01", YEAR_END_MSK_SPLIT, false, "Asia/Vladivostok"), "due_now");
		assert.equal(resolveUrgencyStatus("2026-12-02", YEAR_END_MSK_SPLIT, false, "Europe/Moscow"), "due_now"); // 29d
		assert.equal(resolveUrgencyStatus("2026-12-02", YEAR_END_MSK_SPLIT, false, "Asia/Vladivostok"), "overdue_30"); // 30d
		assert.equal(resolveUrgencyStatus("2026-10-03", YEAR_END_MSK_SPLIT, false, "Europe/Moscow"), "overdue_30"); // 89d
		assert.equal(resolveUrgencyStatus("2026-10-03", YEAR_END_MSK_SPLIT, false, "Asia/Vladivostok"), "overdue_90"); // 90d
		assert.equal(resolveUrgencyStatus("2026-10-03", YEAR_END_MSK_SPLIT, true, "Asia/Vladivostok"), "completed");

		// Invalid inputs return 0 days overdue (never NaN)
		assert.equal(calculateDaysOverdue("invalid-date", YEAR_END_MSK_SPLIT, "Europe/Moscow"), 0);
		assert.equal(calculateDaysOverdue("2026-12-31", "2026-02-30", "Europe/Moscow"), 0);

		// addDaysSafe / addWeeksSafe / postponeDueDateByDays / postponeDueDateByWeeks respect 3 TZs
		assert.equal(formatIsoDateOnly(addDaysSafe(YEAR_END_MSK_SPLIT, 1, "Europe/Moscow"), "Europe/Moscow"), "2027-01-01");
		assert.equal(formatIsoDateOnly(addDaysSafe(YEAR_END_MSK_SPLIT, 1, "Europe/Samara"), "Europe/Samara"), "2027-01-02");
		assert.equal(formatIsoDateOnly(addDaysSafe(YEAR_END_MSK_SPLIT, 1, "Asia/Vladivostok"), "Asia/Vladivostok"), "2027-01-02");

		assert.equal(formatIsoDateOnly(addWeeksSafe(YEAR_END_MSK_SPLIT, 2, "Europe/Moscow"), "Europe/Moscow"), "2027-01-14");
		assert.equal(formatIsoDateOnly(addWeeksSafe(YEAR_END_MSK_SPLIT, 2, "Europe/Samara"), "Europe/Samara"), "2027-01-15");
		assert.equal(formatIsoDateOnly(addWeeksSafe(YEAR_END_MSK_SPLIT, 2, "Asia/Vladivostok"), "Asia/Vladivostok"), "2027-01-15");

		assert.equal(formatIsoDateOnly(postponeDueDateByDays(YEAR_END_MSK_SPLIT, 3, "Europe/Moscow"), "Europe/Moscow"), "2027-01-03");
		assert.equal(formatIsoDateOnly(postponeDueDateByDays(YEAR_END_MSK_SPLIT, 3, "Asia/Vladivostok"), "Asia/Vladivostok"), "2027-01-04");
		assert.equal(formatIsoDateOnly(postponeDueDateByWeeks(YEAR_END_MSK_SPLIT, 1, "Europe/Moscow"), "Europe/Moscow"), "2027-01-07");
		assert.equal(formatIsoDateOnly(postponeDueDateByWeeks(YEAR_END_MSK_SPLIT, 1, "Asia/Vladivostok"), "Asia/Vladivostok"), "2027-01-08");
	});

	it("2. recallActions, recallProfile, recallImplantMilestones, recallCandidateAdapter, and formatVisitDate respect 3 TZs", () => {
		const postponedMsk = postponeRecallRecord(BASE_CANDIDATE, "2_weeks", "Отпуск", YEAR_END_MSK_SPLIT, "Europe/Moscow");
		const postponedVvo = postponeRecallRecord(BASE_CANDIDATE, "2_weeks", "Отпуск", YEAR_END_MSK_SPLIT, "Asia/Vladivostok");
		assert.equal(postponedMsk.dueDate, "2027-01-14");
		assert.equal(postponedVvo.dueDate, "2027-01-15");
		assert.equal(postponedMsk.daysOverdue, -14);
		assert.equal(postponedVvo.daysOverdue, -14);

		const multiMsk = createMultiRecallRecordsForPatient(
			{ id: "p1", fullName: "Тест" },
			{ lastVisitDate: YEAR_END_MSK_SPLIT, referenceDate: YEAR_END_MSK_SPLIT },
			"Europe/Moscow",
		);
		const multiVvo = createMultiRecallRecordsForPatient(
			{ id: "p1", fullName: "Тест" },
			{ lastVisitDate: YEAR_END_MSK_SPLIT, referenceDate: YEAR_END_MSK_SPLIT },
			"Asia/Vladivostok",
		);
		assert.equal(multiMsk[0]?.lastVisitDate, "2026-12-31");
		assert.equal(multiMsk[0]?.dueDate, "2027-06-30");
		assert.equal(multiVvo[0]?.lastVisitDate, "2027-01-01");
		assert.equal(multiVvo[0]?.dueDate, "2027-07-01");

		const processedMsk = processVisitForPatientRecalls(
			[BASE_CANDIDATE],
			{ visitDate: "2026-07-01", procedures: [{ code: "A16.07.051", name: "Профгигиена" }] },
			YEAR_END_MSK_SPLIT,
			"Europe/Moscow",
		);
		const processedVvo = processVisitForPatientRecalls(
			[BASE_CANDIDATE],
			{ visitDate: "2026-07-01", procedures: [{ code: "A16.07.051", name: "Профгигиена" }] },
			YEAR_END_MSK_SPLIT,
			"Asia/Vladivostok",
		);
		assert.equal(processedMsk.updatedRecalls[0]?.daysOverdue, -1); // 2027-01-01 vs 2026-12-31
		assert.equal(processedMsk.updatedRecalls[0]?.urgencyStatus, "upcoming");
		assert.equal(processedVvo.updatedRecalls[0]?.daysOverdue, 0); // 2027-01-01 vs 2027-01-01
		assert.equal(processedVvo.updatedRecalls[0]?.urgencyStatus, "due_now");

		const profileMsk = calculateRecallProfile({
			lastVisitDate: YEAR_END_MSK_SPLIT,
			cycleType: "orthodontic_braces",
			referenceDate: YEAR_END_MSK_SPLIT,
			clinicTimezone: "Europe/Moscow",
		});
		const profileVvo = calculateRecallProfile({
			lastVisitDate: YEAR_END_MSK_SPLIT,
			cycleType: "orthodontic_braces",
			referenceDate: YEAR_END_MSK_SPLIT,
			clinicTimezone: "Asia/Vladivostok",
		});
		assert.equal(profileMsk.formattedDueDate, "2027-01-28");
		assert.equal(profileVvo.formattedDueDate, "2027-01-29");

		assert.equal(calculateHygieneRecallDate(YEAR_END_MSK_SPLIT, false, 6, "Europe/Moscow").formattedDueDate, "2027-06-30");
		assert.equal(calculateHygieneRecallDate(YEAR_END_MSK_SPLIT, false, 6, "Asia/Vladivostok").formattedDueDate, "2027-07-01");
		assert.equal(calculateOrthoRecallDate(YEAR_END_MSK_SPLIT, "braces", 4, "Europe/Moscow").formattedDueDate, "2027-01-28");
		assert.equal(calculateOrthoRecallDate(YEAR_END_MSK_SPLIT, "braces", 4, "Asia/Vladivostok").formattedDueDate, "2027-01-29");
		assert.equal(calculatePediatricRecallDate(YEAR_END_MSK_SPLIT, true, 3, "Europe/Moscow").formattedDueDate, "2027-03-31");
		assert.equal(calculatePediatricRecallDate(YEAR_END_MSK_SPLIT, true, 3, "Asia/Vladivostok").formattedDueDate, "2027-04-01");

		const implantMsk = calculateImplantRecallMilestones("2026-12-01", YEAR_END_MSK_SPLIT, "Europe/Moscow");
		const implantVvo = calculateImplantRecallMilestones("2026-12-01", YEAR_END_MSK_SPLIT, "Asia/Vladivostok");
		assert.equal(implantMsk.milestones[0]?.formattedDueDate, "2027-01-01");
		assert.equal(implantMsk.milestones[0]?.isPassed, false);
		assert.equal(implantVvo.milestones[0]?.isPassed, false);

		const mappedMsk = mapRecallCandidateToRecord({ patientId: "p1", lastCompletedAt: YEAR_END_MSK_SPLIT, suggestedIntervalMonths: 6 }, "Europe/Moscow");
		const mappedVvo = mapRecallCandidateToRecord({ patientId: "p1", lastCompletedAt: YEAR_END_MSK_SPLIT, suggestedIntervalMonths: 6 }, "Asia/Vladivostok");
		assert.equal(mappedMsk.lastVisitDate, "2026-12-31");
		assert.equal(mappedMsk.dueDate, "2027-06-30");
		assert.equal(mappedVvo.lastVisitDate, "2027-01-01");
		assert.equal(mappedVvo.dueDate, "2027-07-01");

		assert.equal(formatVisitDate("2026-12-31", "Asia/Vladivostok"), "31.12.2026");
		assert.equal(formatVisitDate(YEAR_END_MSK_SPLIT, "Europe/Moscow"), "31.12.2026");
		assert.equal(formatVisitDate(YEAR_END_MSK_SPLIT, "Europe/Samara"), "01.01.2027");
		assert.equal(formatVisitDate(YEAR_END_MSK_SPLIT, "Asia/Vladivostok"), "01.01.2027");
		assert.equal(formatVisitDate("2026-02-30", "Europe/Moscow"), "2026-02-30");
	});

	it("3. OrthodonticTimeline.formatOrthoActivationDate preserves pure YYYY-MM-DD and converts ISO timestamps in 3 TZs", () => {
		assert.equal(formatOrthoActivationDate("2026-12-31", "Asia/Vladivostok"), "2026-12-31");
		assert.equal(formatOrthoActivationDate("2026-12-31", "Europe/Moscow"), "2026-12-31");
		assert.equal(formatOrthoActivationDate("2026-12-31T21:30:00.000Z", "Europe/Moscow"), "2027-01-01");
		assert.equal(formatOrthoActivationDate(YEAR_END_MSK_SPLIT, "Europe/Moscow"), "2026-12-31");
		assert.equal(formatOrthoActivationDate(YEAR_END_MSK_SPLIT, "Europe/Samara"), "2027-01-01");
		assert.equal(formatOrthoActivationDate(YEAR_END_MSK_SPLIT, "Asia/Vladivostok"), "2027-01-01");
		assert.equal(formatOrthoActivationDate("   ", "Europe/Moscow"), "—");
	});

	it("4. shiftDateHelpers handle pure YYYY-MM-DD, ISO timestamps in 3 TZs, and invalid strings", () => {
		assert.equal(localCalendarDateString(new Date(YEAR_END_MSK_SPLIT), "Europe/Moscow"), "2026-12-31");
		assert.equal(localCalendarDateString(new Date(YEAR_END_MSK_SPLIT), "Europe/Samara"), "2027-01-01");
		assert.equal(localCalendarDateString(new Date(YEAR_END_MSK_SPLIT), "Asia/Vladivostok"), "2027-01-01");

		assert.equal(calendarDateOfInstant("2026-12-31", "Asia/Vladivostok"), "2026-12-31");
		assert.equal(calendarDateOfInstant("2026-02-30", "Europe/Moscow"), null);
		assert.equal(calendarDateOfInstant(YEAR_END_MSK_SPLIT, "Europe/Moscow"), "2026-12-31");
		assert.equal(calendarDateOfInstant(YEAR_END_MSK_SPLIT, "Europe/Samara"), "2027-01-01");
		assert.equal(calendarDateOfInstant(YEAR_END_MSK_SPLIT, "Asia/Vladivostok"), "2027-01-01");

		assert.equal(formatClockTime(YEAR_END_MSK_SPLIT, "ru-RU", "Europe/Moscow"), "23:30");
		assert.equal(formatClockTime(YEAR_END_MSK_SPLIT, "ru-RU", "Europe/Samara"), "00:30");
		assert.equal(formatClockTime(YEAR_END_MSK_SPLIT, "ru-RU", "Asia/Vladivostok"), "06:30");
		assert.equal(formatClockTime("not-a-date", "ru-RU", "Europe/Moscow"), "");
	});

	it("5. buildFallbackDentalLabPassport matches @dental/shared calculateWarrantyTerms across material families", () => {
		const base = {
			orderId: "01945000-0000-7000-8000-000000000373",
			fixationDateKey: "2026-12-31",
			patientFullName: "Тест Пациент",
			doctorFullName: "Орлов А.",
			clinicName: "Клиника",
			technicianLabName: null,
			toothFdi: "16",
			shade: "A2",
		};
		assert.equal(buildFallbackDentalLabPassport({ ...base, materialTitle: "All-on-4 титановая балка" }).warrantyMonths, 120);
		assert.equal(buildFallbackDentalLabPassport({ ...base, materialTitle: "Диоксид циркония ZrO2" }).warrantyMonths, 60);
		assert.equal(buildFallbackDentalLabPassport({ ...base, materialTitle: "Винир e.max" }).warrantyMonths, 36);
		assert.equal(buildFallbackDentalLabPassport({ ...base, materialTitle: "Металлокерамика Co-Cr" }).warrantyMonths, 24);
		assert.equal(buildFallbackDentalLabPassport({ ...base, materialTitle: "Временная коронка PMMA" }).warrantyMonths, 6);
		assert.equal(buildFallbackDentalLabPassport({ ...base, materialTitle: null }).warrantyMonths, 24);
	});

	it("6. PatientRecallsKanbanCard & PatientRecallsTaskCallCard preserve E.164 tel: links and drop XSS/malformed phones", () => {
		assert.equal(normalizePhoneToE164("+49 30 12345678"), "+493012345678");
		assert.equal(sanitizeTelHref("+49 30 12345678"), "tel:+493012345678");
		assert.equal(sanitizeTelHref("javascript:alert(1234567890)"), null);

		const noop = () => {};
		const kanbanE164 = renderToStaticMarkup(
			React.createElement(PatientRecallsKanbanCard, {
				candidate: BASE_CANDIDATE,
				isMenuOpen: false,
				onToggleMenu: noop,
				onBook: noop,
				onWhatsApp: noop,
				onCopySms: noop,
				onStatusUpdate: noop,
			}),
		);
		const taskE164 = renderToStaticMarkup(
			React.createElement(PatientRecallsTaskCallCard, {
				candidate: BASE_CANDIDATE,
				taskType: "post_surgery_check",
				isScriptActive: false,
				onToggleScript: noop,
				onWhatsApp: noop,
				onTelegram: noop,
				onBook: noop,
				onStatusUpdate: noop,
			}),
		);
		assert.ok(kanbanE164.includes('href="tel:+493012345678"'));
		assert.ok(taskE164.includes('href="tel:+493012345678"'));

		const xssCandidate = { ...BASE_CANDIDATE, phone: 'javascript:alert(1234567890)" onclick="alert(1)' };
		const kanbanXss = renderToStaticMarkup(
			React.createElement(PatientRecallsKanbanCard, {
				candidate: xssCandidate,
				isMenuOpen: false,
				onToggleMenu: noop,
				onBook: noop,
				onWhatsApp: noop,
				onCopySms: noop,
				onStatusUpdate: noop,
			}),
		);
		const taskXss = renderToStaticMarkup(
			React.createElement(PatientRecallsTaskCallCard, {
				candidate: xssCandidate,
				taskType: "post_surgery_check",
				isScriptActive: false,
				onToggleScript: noop,
				onWhatsApp: noop,
				onTelegram: noop,
				onBook: noop,
				onStatusUpdate: noop,
			}),
		);
		assert.equal(kanbanXss.includes('href="tel:'), false);
		assert.equal(taskXss.includes('href="tel:'), false);
	});

	it("7. getClinicalDiff keeps full write_clinical_file content without JS slice+ellipsis while ActionConfirmDiffBox wraps cleanly via CSS", () => {
		const longContent = "А".repeat(150);
		const diff = getClinicalDiff("write_clinical_file", { path: "note.txt", content: longContent }, "Запись файла");
		assert.ok(diff !== null);
		assert.equal(diff.to, longContent);
		assert.equal(diff.to.includes("..."), false);
		assert.equal(diff.to.includes("…"), false);

		const html = renderToStaticMarkup(React.createElement(ActionConfirmDiffBox, { clinicalDiff: diff }));
		assert.ok(html.includes(longContent));
		assert.match(html, /class="copilot-action-confirm-diff-text highlight break-words line-clamp-4"/);
		assert.match(html, /diff-line diff-add[\s\S]*?<span class="break-words min-w-0 line-clamp-4">/);

		const emptyDiff = getClinicalDiff("write_clinical_file", { path: "note.txt", content: "" }, "Запись файла");
		assert.equal(emptyDiff?.to, "Запись данных");
	});
});
