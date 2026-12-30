import React from "react";
import { renderToString } from "react-dom/server";
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { shiftCalendarDay, todayDateKeyInTimeZone, wallClockToUtcInTimeZone } from "@dental/shared";
import { ClinicalTasksTable } from "../ClinicalTasksTable";
import {
	CLINICAL_TASK_PRESETS,
	countTasksByDeadline,
	filterTasksByDeadline,
	getDeadlineBadge,
	getTaskDeadlineCategory,
} from "../clinicalTasksPresets";
import type { ClinicalTask } from "../clinicalTasksTypes";
import { hasDisabledButtonAttr } from "../../../tests/helpers/htmlButtonAssertions.js";

describe("ClinicalTasksHubRedTeam — Ergonomic Clinical Tasks Hub, Apple HIG & Doctor Autonomy", () => {
	const testTz = "Europe/Moscow";
	const now = new Date();
	const todayYmd = todayDateKeyInTimeZone(testTz, now);
	const overdueYmd = shiftCalendarDay(todayYmd, -2);
	const tomorrowYmd = shiftCalendarDay(todayYmd, 1);
	const nextWeekYmd = shiftCalendarDay(todayYmd, 7);
	const toClinicIso = (ymd: string, hour: number) => {
		const dt = wallClockToUtcInTimeZone(ymd, hour, 0, testTz);
		assert.ok(dt, `Failed to build UTC instant for ${ymd} ${hour}:00 in ${testTz}`);
		return dt.toISOString();
	};
	const overdueDate = toClinicIso(overdueYmd, 12);
	const todayDate = toClinicIso(todayYmd, 15);
	const tomorrowDate = toClinicIso(tomorrowYmd, 14);
	const nextWeekDate = toClinicIso(nextWeekYmd, 10);

	const mockTasks: ClinicalTask[] = [
		{
			id: "task-overdue-1",
			organizationId: "org-1",
			patientId: "pat-1",
			patientName: "Ковалев А.В.",
			treatmentPlanId: null,
			assignedDoctorId: "doc-1",
			taskType: "custom_reminder",
			status: "pending",
			title: "Забрать коронку из лаборатории",
			description: "Коронка из диоксида циркония на 26 зуб",
			dueAt: overdueDate,
			createdAt: new Date(now.getTime() - 5 * 86400000).toISOString(),
		},
		{
			id: "task-today-1",
			organizationId: "org-1",
			patientId: "pat-1",
			patientName: "Ковалев А.В.",
			treatmentPlanId: null,
			assignedDoctorId: "doc-1",
			taskType: "postop_call",
			status: "pending",
			title: "Контрольный звонок после удаления",
			description: "Оценить самочувствие после сложного удаления 38 зуба",
			dueAt: todayDate,
			createdAt: new Date().toISOString(),
		},
		{
			id: "task-tomorrow-1",
			organizationId: "org-1",
			patientId: "pat-2",
			patientName: "Смирнова Е.П.",
			treatmentPlanId: null,
			assignedDoctorId: "doc-1",
			taskType: "order_implant",
			status: "in_progress",
			title: "Заказать имплантат и костный материал",
			description: "Имплантат 4.0x10 мм + гранулы Bio-Oss",
			dueAt: tomorrowDate,
			createdAt: new Date().toISOString(),
		},
		{
			id: "task-completed-1",
			organizationId: "org-1",
			patientId: "pat-1",
			patientName: "Ковалев А.В.",
			treatmentPlanId: null,
			assignedDoctorId: "doc-1",
			taskType: "recall_hygiene",
			status: "completed",
			title: "Пригласить на профгигиену",
			description: "Контроль через 6 месяцев",
			dueAt: overdueDate, // дата в прошлом, но задача выполнена!
			createdAt: new Date(now.getTime() - 100 * 86400000).toISOString(),
		},
	];

	it("1. Accurately calculates deadline categories and counters (overdue, today, tomorrow)", () => {
		assert.strictEqual(getTaskDeadlineCategory(overdueDate, testTz, now), "overdue");
		assert.strictEqual(getTaskDeadlineCategory(todayDate, testTz, now), "today");
		assert.strictEqual(getTaskDeadlineCategory(tomorrowDate, testTz, now), "tomorrow");
		assert.strictEqual(getTaskDeadlineCategory(nextWeekDate, testTz, now), "upcoming");
		assert.strictEqual(getTaskDeadlineCategory(null, testTz, now), "no_due");

		const counts = countTasksByDeadline(mockTasks, testTz, now);
		assert.strictEqual(counts.all, 4, "Total tasks must be 4");
		assert.strictEqual(counts.overdue, 1, "Only open overdue task must count (completed task must not trigger panic)");
		assert.strictEqual(counts.today, 1, "Today count must be 1");
		assert.strictEqual(counts.tomorrow, 1, "Tomorrow count must be 1");

		// Midnight boundary: 2026-12-30T23:30:00Z -> Moscow 02:30 Dec 31, Samara 03:30 Dec 31, Vladivostok 09:30 Dec 31;
		// and 2026-12-30T20:30:00Z -> Moscow 23:30 Dec 30, Samara 00:30 Dec 31, Vladivostok 06:30 Dec 31.
		const splitInstant = new Date("2026-12-30T20:30:00.000Z");
		const dec30LateMsk = "2026-12-30T20:45:00.000Z"; // Dec 30 23:45 MSK, Dec 31 00:45 Samara, Dec 31 06:45 Vladivostok
		assert.strictEqual(getTaskDeadlineCategory(dec30LateMsk, "Europe/Moscow", splitInstant), "today");
		assert.strictEqual(getTaskDeadlineCategory(dec30LateMsk, "Europe/Samara", splitInstant), "today");
		assert.strictEqual(getTaskDeadlineCategory(dec30LateMsk, "Asia/Vladivostok", splitInstant), "today");

		const dec30MorningUtc = "2026-12-30T19:30:00.000Z"; // Dec 30 22:30 MSK (today), Dec 30 23:30 Samara (overdue), Dec 31 05:30 Vladivostok (today)
		const dec30BorderUtc = "2026-12-30T13:30:00.000Z"; // Dec 30 16:30 MSK (today), Dec 30 17:30 Samara (overdue), Dec 30 23:30 Vladivostok (overdue at 20:30Z!)
		assert.strictEqual(getTaskDeadlineCategory(dec30BorderUtc, "Europe/Moscow", splitInstant), "today");
		assert.strictEqual(getTaskDeadlineCategory(dec30BorderUtc, "Europe/Samara", splitInstant), "overdue");
		assert.strictEqual(getTaskDeadlineCategory(dec30BorderUtc, "Asia/Vladivostok", splitInstant), "overdue");
		assert.strictEqual(getDeadlineBadge(dec30BorderUtc, "Europe/Moscow", splitInstant).tone, "warning");
		assert.strictEqual(getDeadlineBadge(dec30BorderUtc, "Europe/Samara", splitInstant).isOverdue, true);
		assert.strictEqual(getDeadlineBadge(dec30BorderUtc, "Asia/Vladivostok", splitInstant).isOverdue, true);
		assert.strictEqual(getTaskDeadlineCategory(dec30MorningUtc, "Europe/Samara", splitInstant), "overdue");
		assert.strictEqual(getTaskDeadlineCategory(dec30MorningUtc, "Asia/Vladivostok", splitInstant), "today");
	});

	it("2. Filters tasks by deadline category correctly", () => {
		const overdueTasks = filterTasksByDeadline(mockTasks, "overdue", testTz, now);
		assert.strictEqual(overdueTasks.length, 2, "2 tasks had past due dates (1 pending, 1 completed)");

		const todayTasks = filterTasksByDeadline(mockTasks, "today", testTz, now);
		assert.strictEqual(todayTasks.length, 1);
		assert.strictEqual(todayTasks[0]?.id, "task-today-1");

		const tomorrowTasks = filterTasksByDeadline(mockTasks, "tomorrow", testTz, now);
		assert.strictEqual(tomorrowTasks.length, 1);
		assert.strictEqual(tomorrowTasks[0]?.id, "task-tomorrow-1");

		const allTasks = filterTasksByDeadline(mockTasks, "all", testTz, now);
		assert.strictEqual(allTasks.length, 4);
	});

	it("3. Renders deadline filter chips and quick task action without disabled buttons", () => {
		const html = renderToString(
			<ClinicalTasksTable
				visibleTasks={mockTasks}
				completingTaskId={null}
				onCompleteTask={() => {}}
				patientId="pat-1"
				patientName="Ковалев А.В."
				clinicTimezone={testTz}
			/>,
		);

		assert.ok(html.includes('data-testid="clinical-tasks-hub"'), "Must render clinical tasks hub");
		assert.ok(html.includes('data-testid="filter-deadline-all"'), "Must render 'Все' filter chip");
		assert.ok(html.includes('data-testid="filter-deadline-today"'), "Must render 'Сегодня' filter chip");
		assert.ok(html.includes('data-testid="filter-deadline-tomorrow"'), "Must render 'Завтра' filter chip");
		assert.ok(html.includes('data-testid="filter-deadline-overdue"'), "Must render 'Просрочено' filter chip");
		assert.ok(html.includes('data-testid="btn-add-quick-task"'), "Must render '+ Новая задача' action button");

		// Check 1-click completion action in table
		assert.ok(html.includes('data-testid="btn-complete-task-task-overdue-1"'), "Must render 1-click complete button");
		assert.ok(html.includes("Выполнено"), "Must render 'Выполнено' action label");

		// Mandate 8e: Zero disabled buttons (parses real boolean disabled attr outside quoted class/data values)
		assert.equal(hasDisabledButtonAttr(html), false, "No button must be disabled");
	});

	it("4. Complies with Apple HIG for mobile view: Grouped List Cards and 44x44px touch targets", () => {
		const html = renderToString(
			<ClinicalTasksTable
				visibleTasks={mockTasks}
				completingTaskId={null}
				onCompleteTask={() => {}}
				patientId="pat-1"
				patientName="Ковалев А.В."
				clinicTimezone={testTz}
			/>,
		);

		assert.ok(
			html.includes('data-testid="clinical-tasks-mobile-cards"'),
			"Must render mobile grouped list cards container",
		);
		assert.ok(
			html.includes('data-testid="mobile-task-card-task-overdue-1"'),
			"Must render mobile task card",
		);
		assert.ok(
			html.includes('data-testid="mobile-checkbox-task-overdue-1"'),
			"Must render mobile checkbox",
		);

		// Verify 44x44px minimum touch target on mobile checkbox
		assert.ok(
			html.includes("min-width:44px") && html.includes("min-height:44px"),
			"Mobile touch target must be at least 44x44px",
		);

		// Verify row height >= 52px (min-height: 56px)
		assert.ok(
			html.includes("min-height:56px"),
			"Mobile card height must be >= 52px (Apple HIG grouped list standard)",
		);
	});

	it("5. Complies with Mandate 8d p. 7 (Zero cartoon emojis in tasks hub)", () => {
		const html = renderToString(
			<ClinicalTasksTable
				visibleTasks={mockTasks}
				completingTaskId={null}
				onCompleteTask={() => {}}
				patientId="pat-1"
				patientName="Ковалев А.В."
				clinicTimezone={testTz}
			/>,
		);

		const forbiddenEmojis = /[\u{1F300}-\u{1F9FF}\u{2600}-\u{26FF}\u{2700}-\u{27BF}]/u;
		assert.ok(!forbiddenEmojis.test(html), "ClinicalTasksTable must contain 0 cartoon emojis");
	});

	it("6. Contains all required clinical presets (implants, ZTL, postop call, hygiene, CT)", () => {
		const postop = CLINICAL_TASK_PRESETS.find((p) => p.id === "preset-postop-call");
		assert.ok(postop, "Postop call preset must exist");
		assert.ok(postop.title.includes("Контрольный звонок"), "Postop title must be correct");

		const implant = CLINICAL_TASK_PRESETS.find((p) => p.id === "preset-order-implant");
		assert.ok(implant, "Implant order preset must exist");
		assert.ok(implant.label.includes("Заказать имплантат"), "Implant label must mention implant/bone");

		const ztl = CLINICAL_TASK_PRESETS.find((p) => p.id === "preset-prosthetics-ztl");
		assert.ok(ztl, "ZTL preset must exist");
		assert.ok(ztl.label.includes("лаборатории") || ztl.title.includes("лаборатории"), "ZTL must mention laboratory");

		const recall = CLINICAL_TASK_PRESETS.find((p) => p.id === "preset-recall-6m");
		assert.ok(recall, "Recall preset must exist");
		assert.ok(recall.label.includes("профгигиен") || recall.title.includes("профгигиен"), "Recall must mention hygiene");

		const ct = CLINICAL_TASK_PRESETS.find((p) => p.id === "preset-ct-planning");
		assert.ok(ct, "CT preset must exist");
		assert.ok(ct.label.includes("КТ/ОПТГ"), "CT label must mention CT/OPTG");
	});
});
