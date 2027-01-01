import "../../../../testCssStub.mjs";
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { Patient } from "@dental/shared";
import { DenteSwitch } from "../../ui/DenteSwitch";
import { SelectedPatientCard } from "../../schedule/quickBookingPatient/SelectedPatientCard";
import {
	QuickBookingDrawer,
	QuickBookingDrawerHeader,
} from "../../schedule/QuickBookingDrawer";
import { formatPatientBalanceBadge } from "../../schedule/patientReliabilityScore";
import type { PatientReliabilityAssessment } from "../../schedule/patientReliabilityScore";
import { BookingSubmitButton } from "../BookingSubmitButton";
import { BookingAnyDoctorCard } from "../BookingAnyDoctorCard";
import { BookingDoctorCard } from "../BookingDoctorCard";
import { BookingDaysRibbon } from "../BookingDaysRibbon";
import { BookingSlotPeriodFilters } from "../BookingSlotPeriodFilters";
import { BookingMonthCalendar } from "../BookingMonthCalendar";
import { BookingSlotButton } from "../BookingSlotButton";
import { QuickDurationPresetsRow } from "../../schedule/quickBookingService/QuickDurationPresetsRow";
import {
	BookingFloatingBottomBar,
	formatCompactBookingSlotDateTime,
} from "../publicWidget/BookingFloatingBottomBar";
import {
	fetchCopilotSessionEventsWithStatus,
	isSessionUuid,
} from "../../../store/copilotSessionApi";
import {
	createTestChair,
	createTestDashboard,
	createTestPatient,
	createTestStaffMember,
} from "../../schedule/__tests__/scheduleTestFixtures";

const noop = () => {};

const SAMPLE_CATEGORY = {
	id: "therapy",
	title: "Консультация",
	subtitle: "Первичный осмотр врача",
	durationMinutes: 30,
	priceLabel: "Бесплатно",
	iconName: "Stethoscope" as const,
};

function createReliabilityForBalance(balanceRub: number): PatientReliabilityAssessment {
	return {
		patientId: "pat-r5",
		score: 90,
		category: "reliable",
		stats: {
			totalAppointments: 4,
			completedCount: 4,
			noShowCount: 0,
			cancelledCount: 0,
			lateCount: 0,
			consecutiveNoShows: 0,
			maxConsecutiveNoShows: 0,
			onTimeRatePercent: 100,
			attendanceRatePercent: 100,
		},
		reliabilityBadge: {
			category: "reliable",
			status: "reliable",
			badgeText: "Надёжный пациент",
			shortLabel: "Надёжный",
			emoji: "reliable",
			recommendation: "Стандартная запись.",
			summary: "100% визитов вовремя",
			badgeClass: "",
			requiresTwoHourConfirmation: false,
		},
		financialBadge: formatPatientBalanceBadge(balanceRub),
		flags: [],
	};
}

describe("Route 3B + Portal R5 Surgical Polish (6G)", () => {
	it("1. DenteSwitch adds disabled:opacity-100 and solid WCAG >=3:1 track/thumb + >=4.5:1 label/description contrast without opacity dimming", () => {
		const enabledOffHtml = renderToStaticMarkup(
			React.createElement(DenteSwitch, {
				checked: false,
				disabled: false,
				onCheckedChange: noop,
				label: "Напоминания",
				description: "Отправлять за сутки до визита",
				testId: "sw-r5-enabled-off",
			}),
		);
		assert.ok(enabledOffHtml.includes("disabled:opacity-100"));
		assert.ok(enabledOffHtml.includes("bg-[var(--paper-soft)] border-[var(--muted)]"));
		assert.ok(enabledOffHtml.includes("bg-[var(--muted)]"));
		assert.equal(enabledOffHtml.includes("border-[var(--line-strong)]"), false);
		assert.equal(enabledOffHtml.includes("opacity-70"), false);

		const disabledOffHtml = renderToStaticMarkup(
			React.createElement(DenteSwitch, {
				checked: false,
				disabled: true,
				onCheckedChange: noop,
				label: "Отключённая опция",
				description: "Недоступно для текущего тарифа",
				testId: "sw-r5-disabled-off",
			}),
		);
		assert.ok(disabledOffHtml.includes("disabled:opacity-100"));
		assert.ok(disabledOffHtml.includes("bg-[var(--paper)] border-[var(--muted)]"));
		assert.ok(disabledOffHtml.includes("bg-[var(--muted)]"));
		assert.equal(disabledOffHtml.includes("border-[var(--line-strong)]"), false);
		assert.equal(disabledOffHtml.includes("opacity-70"), false, "Disabled label/description MUST NOT apply opacity-70 (drops WCAG < 4.5:1)");
		assert.equal(disabledOffHtml.includes("/75"), false, "Must use solid CSS tokens without fragile alpha modifiers");
		assert.equal(disabledOffHtml.includes("/80"), false, "Must use solid CSS tokens without fragile alpha modifiers");
		assert.ok(disabledOffHtml.includes("text-[var(--ink-muted)]"), "Disabled label uses solid --ink-muted (>=8:1 Light/Dark)");

		const disabledOnHtml = renderToStaticMarkup(
			React.createElement(DenteSwitch, {
				checked: true,
				disabled: true,
				onCheckedChange: noop,
				label: "Включённая опция",
				description: "Управляется политикой клиники",
				testId: "sw-r5-disabled-on",
			}),
		);
		assert.ok(disabledOnHtml.includes("disabled:opacity-100"));
		assert.ok(disabledOnHtml.includes("bg-[var(--primary)] border-[var(--primary)]"));
		assert.ok(disabledOnHtml.includes("bg-[var(--switch-thumb)]"));
		assert.equal(disabledOnHtml.includes("opacity-70"), false);
		assert.equal(disabledOnHtml.includes("bg-[var(--primary)]/80"), false, "Dark --primary at 80% drops below 3:1 — must stay solid");
	});

	it("2. SelectedPatientCard renders debt sum exactly ONCE ('Долг 67 700 ₽') + interactive remind button, and keeps positive deposit badge", () => {
		const patient: Patient = createTestPatient({
			id: "pat-kuz",
			fullName: "Кузнецов Михаил Викторович",
			phone: "+7 999 111-22-33",
			balanceRub: -67700,
		});

		const debtHtml = renderToStaticMarkup(
			React.createElement(SelectedPatientCard, {
				selectedPatient: patient,
				onClearPatient: noop,
				patientReliability: createReliabilityForBalance(-67700),
				hasActivePatientVisit: false,
			}),
		).replace(/\u00a0/g, " ");

		assert.ok(debtHtml.includes("Долг 67 700 ₽"), `Expected concise single debt label in: ${debtHtml}`);
		assert.equal(debtHtml.includes("Финансовый долг:"), false, "Must NOT duplicate debt as 'Финансовый долг:'");
		assert.equal(debtHtml.includes("Долг:"), false, "Must NOT show duplicate 'Долг:' badge above debt alert");
		assert.equal(
			(debtHtml.match(/67 700/g) ?? []).length,
			1,
			"Debt amount 67 700 must appear exactly ONCE",
		);
		assert.ok(debtHtml.includes('data-testid="btn-remind-patient-debt"'));
		assert.ok(debtHtml.includes("Напомнить об оплате"));

		const depositHtml = renderToStaticMarkup(
			React.createElement(SelectedPatientCard, {
				selectedPatient: patient,
				onClearPatient: noop,
				patientReliability: createReliabilityForBalance(15000),
				hasActivePatientVisit: false,
			}),
		).replace(/\u00a0/g, " ");
		assert.ok(depositHtml.includes("Депозит: 15 000 ₽"));
		assert.equal(depositHtml.includes('data-testid="patient-reliability-debt-alert"'), false);

		const zeroHtml = renderToStaticMarkup(
			React.createElement(SelectedPatientCard, {
				selectedPatient: patient,
				onClearPatient: noop,
				patientReliability: createReliabilityForBalance(0),
				hasActivePatientVisit: false,
			}),
		);
		assert.equal(zeroHtml.includes('data-testid="patient-reliability-section"'), false);
	});

	it("3. QuickBookingDrawer preserves DB cabinet name ('Кабинет 1 (Терапия)') and removes 'ЗТЛ' abbreviation", () => {
		const headerHtml = renderToStaticMarkup(
			React.createElement(QuickBookingDrawerHeader, {
				isEmergencyMode: false,
				isEditing: false,
				startsAtLocal: "2026-12-28T09:00",
				durationMinutes: 60,
				chairName: "Кабинет 1 (Терапия)",
				onClose: noop,
			}),
		);
		assert.ok(headerHtml.includes("Кабинет 1 (Терапия)"), "Header must preserve real DB cabinet name");
		assert.equal(headerHtml.includes("Кресло 1 (Терапия)"), false, "Must NOT rewrite 'Кабинет' to 'Кресло'");

		const patient = createTestPatient({ id: "pat-1", fullName: "Смирнова Анна Сергеевна" });
		const doctor = createTestStaffMember({ id: "doc-1", fullName: "Морозова Елена Ивановна" });
		const chair = createTestChair({ id: "chair-1", name: "Кабинет 1 (Терапия)" });
		const dashboard = createTestDashboard({
			patients: [patient],
			clinicSettings: {
				profile: { clinicName: "Клиника Тест", timezone: "Europe/Moscow" },
				chairs: [chair],
				staff: [doctor],
			},
			labOrders: [
				{
					id: "lab-42",
					orderNumber: "LAB-42",
					patientId: patient.id,
					status: "in_lab",
					dueDate: "2026-12-30",
					workType: "Коронка из циркония",
				},
			],
		});

		const drawerHtml = renderToStaticMarkup(
			React.createElement(QuickBookingDrawer, {
				isOpen: true,
				onClose: noop,
				dashboard,
				initialSlot: {
					patientId: patient.id,
					patientName: patient.fullName,
					doctorUserId: doctor.id,
					chairId: chair.id,
					chairName: chair.name,
					startsAt: "2026-12-28T06:00:00.000Z",
					durationMinutes: 60,
					reason: "Примерка коронки",
				},
			}),
		);
		assert.ok(drawerHtml.includes("Кабинет 1 (Терапия)"), "Drawer subtitle must keep DB cabinet name");
		assert.equal(drawerHtml.includes("Кресло 1 (Терапия)"), false, "Drawer subtitle must NOT rewrite 'Кабинет' to 'Кресло'");
		assert.ok(drawerHtml.includes("Сдвинуть на готовность работы"), "Lab collision CTA must use clean Russian without ЗТЛ");
		assert.ok(drawerHtml.includes("<span>Лаборатория</span>"), "Collapsible lab section must say 'Лаборатория'");
		const shiftBtnMatch = drawerHtml.match(/<button[^>]*data-testid="btn-shift-appointment-to-lab-ready"[^>]*>[\s\S]*?<\/button>/);
		assert.ok(shiftBtnMatch, "Lab collision shift button must render");
		assert.equal(shiftBtnMatch[0].includes("ЗТЛ"), false, "Shift button must NOT contain ЗТЛ");
		const toggleBtnMatch = drawerHtml.match(/<button[^>]*data-testid="btn-toggle-quick-booking-lab-section"[^>]*>[\s\S]*?<\/button>/);
		assert.ok(toggleBtnMatch, "Lab collapsible toggle button must render");
		assert.equal(toggleBtnMatch[0].includes("ЗТЛ"), false, "Lab toggle header must NOT contain ЗТЛ");
		assert.equal(drawerHtml.includes("Лаборатория (ЗТЛ)"), false);
	});

	it("4. BookingSubmitButton renders active verb 'Записываем' without ellipsis and uses leftIcon slot for gap-2 spacing", () => {
		const submittingHtml = renderToStaticMarkup(
			React.createElement(BookingSubmitButton, { isSubmitting: true }),
		);
		assert.ok(submittingHtml.includes("Записываем"));
		assert.equal(submittingHtml.includes("Оформление записи..."), false);
		assert.equal(submittingHtml.includes("..."), false);
		assert.ok(
			submittingHtml.includes('aria-hidden="true"><svg'),
			"Submitting icon must be rendered inside DenteButton leftIcon span for gap-2 spacing",
		);
		assert.ok(
			submittingHtml.includes('<span class="whitespace-nowrap">Записываем</span>'),
			"Submitting text must sit in separate children span after leftIcon",
		);

		const idleHtml = renderToStaticMarkup(
			React.createElement(BookingSubmitButton, { isSubmitting: false }),
		);
		assert.ok(idleHtml.includes("Записаться на приём"));
		assert.ok(
			idleHtml.includes('aria-hidden="true"><svg'),
			"Idle CheckCircle2 icon must be rendered inside DenteButton leftIcon span (no 0px glue)",
		);
		assert.ok(
			idleHtml.includes('<span class="whitespace-nowrap">Записаться на приём</span>'),
			"Idle label must sit in DenteButton text slot",
		);
	});

	it("5. BookingFloatingBottomBar renders compact '28 дек, 09:00' via clinicTimezone on narrow screens without truncation", () => {
		const moscowCompact = formatCompactBookingSlotDateTime(
			"2026-12-28",
			{ time: "09:00", startsAt: "2026-12-28T06:00:00.000Z" },
			"Europe/Moscow",
		);
		assert.equal(moscowCompact, "28 дек, 09:00");

		// Midnight boundary in Asia/Vladivostok (+10): 2026-12-27T14:30:00Z -> 28 дек, 00:30
		const vladivostokCompact = formatCompactBookingSlotDateTime(
			"2026-12-27",
			{ time: "00:30", startsAt: "2026-12-27T14:30:00.000Z" },
			"Asia/Vladivostok",
		);
		assert.equal(vladivostokCompact, "28 дек, 00:30");

		// Longest Russian month/weekday date ("Четверг, 29 сентября, 18:30") stays compact ("29 сен, 18:30")
		const septemberCompact = formatCompactBookingSlotDateTime(
			"2026-09-29",
			{ time: "18:30", startsAt: "2026-09-29T15:30:00.000Z" },
			"Europe/Moscow",
		);
		assert.equal(septemberCompact, "29 сен, 18:30");
		assert.equal(septemberCompact.includes("..."), false);

		// Fallback when startsAt is empty/unparseable
		const fallbackCompact = formatCompactBookingSlotDateTime(
			"2026-12-28",
			{ time: "09:00", startsAt: "" },
			"Europe/Moscow",
		);
		assert.equal(fallbackCompact, "28 дек, 09:00");

		const html = renderToStaticMarkup(
			React.createElement(BookingFloatingBottomBar, {
				selectedCategory: SAMPLE_CATEGORY,
				selectedDate: "2026-12-28",
				selectedSlot: {
					time: "09:00",
					startsAt: "2026-12-28T06:00:00.000Z",
					endsAt: "2026-12-28T06:30:00.000Z",
					period: "morning",
				},
				patientName: "Анна",
				patientPhone: "+7 999 123-45-67",
				isSubmitting: false,
				onSubmit: noop,
				clinicTimezone: "Europe/Moscow",
			}),
		);
		assert.ok(html.includes('data-testid="floating-summary-compact-date"'));
		assert.ok(html.includes(">28 дек, 09:00</span>"));
		assert.ok(html.includes("sm:hidden whitespace-nowrap"));
	});

	it("6. Frontend isSessionUuid + fetchCopilotSessionEventsWithStatus accept PG18 deterministic UUIDs and NEVER fire network GET /events for empty/invalid IDs", async () => {
		assert.equal(isSessionUuid("01a00000-0000-0000-0000-000000000000"), true);
		assert.equal(isSessionUuid("2ccadbb1-d9cc-4de0-afe3-893cdcf939f5"), true);
		assert.equal(isSessionUuid("thread-active"), false);
		assert.equal(isSessionUuid(""), false);

		const prevFetch = globalThis.fetch;
		const calledUrls: string[] = [];
		globalThis.fetch = (async (input: string | URL | Request) => {
			calledUrls.push(String(input));
			return new Response(JSON.stringify({ ok: false }), { status: 404 });
		}) as typeof globalThis.fetch;
		try {
			const emptyRes = await fetchCopilotSessionEventsWithStatus("", 0);
			assert.deepEqual(emptyRes, { status: "error" });
			const localRes = await fetchCopilotSessionEventsWithStatus("thread-active", 0);
			assert.deepEqual(localRes, { status: "error" });
			const brokenRes = await fetchCopilotSessionEventsWithStatus("not-a-uuid", 0);
			assert.deepEqual(brokenRes, { status: "error" });
			assert.equal(
				calledUrls.length,
				0,
				`Clean browser MUST NOT fire GET /api/agent/sessions/:id/events for empty/local/broken IDs; saw: ${calledUrls.join(", ")}`,
			);
		} finally {
			globalThis.fetch = prevFetch;
		}
	});

	it("7. R6 Final: Doctor cards render multiline (no max-md:h-11 collapse), Booking ribbon/filters/calendar/slot stay Secondary with --primary-text (pCTA === 1), and QuickDurationPresetsRow adds '· ' separator", () => {
		const anyDocHtml = renderToStaticMarkup(
			React.createElement(BookingAnyDoctorCard, { isSelected: true, onSelect: noop }),
		);
		assert.ok(anyDocHtml.includes("max-md:h-auto"), "BookingAnyDoctorCard MUST pass multiline so max-md:h-auto prevents 44px collapse on 390px");
		assert.equal(anyDocHtml.includes("max-md:h-11"), false, "BookingAnyDoctorCard MUST NOT have fixed max-md:h-11 height");

		const docHtml = renderToStaticMarkup(
			React.createElement(BookingDoctorCard, {
				doctor: {
					id: "doc-r6",
					fullName: "Д-р Морозова Ольга",
					specialties: ["Терапевт", "Эндодонтист"],
					experienceYears: 9,
					rating: 4.95,
					reviewsCount: 84,
					bio: "Лечение под микроскопом",
					categoryIds: ["all"],
				},
				isSelected: true,
				onSelect: noop,
			}),
		);
		assert.ok(docHtml.includes("max-md:h-auto"), "BookingDoctorCard MUST pass multiline");
		assert.equal(docHtml.includes("max-md:h-11"), false, "BookingDoctorCard MUST NOT have fixed max-md:h-11 height");

		const ribbonHtml = renderToStaticMarkup(
			React.createElement(BookingDaysRibbon, {
				selectedDate: "2026-12-26",
				onSelectDate: noop,
				showFullMonthCalendar: false,
				onToggleMonthCalendar: noop,
				clinicTimezone: "Europe/Moscow",
				referenceDate: new Date("2026-12-26T10:00:00Z"),
			}),
		);
		const filtersHtml = renderToStaticMarkup(
			React.createElement(BookingSlotPeriodFilters, {
				activePeriodFilter: "all",
				onPeriodFilterChange: noop,
				totalSlotsCount: 6,
				morningCount: 2,
				afternoonCount: 2,
				eveningCount: 2,
			}),
		);
		const calendarHtml = renderToStaticMarkup(
			React.createElement(BookingMonthCalendar, {
				showFullMonthCalendar: true,
				monthLabel: "Декабрь 2026",
				onPrevMonth: noop,
				onNextMonth: noop,
				calendarDays: [
					{ dayNumber: 26, dateStr: "2026-12-26", isCurrentMonth: true, isPast: false, isToday: true, isSelected: true },
				],
				onSelectDate: noop,
			}),
		);
		const slotHtml = renderToStaticMarkup(
			React.createElement(BookingSlotButton, {
				slot: { time: "10:00", startsAt: "2026-12-26T07:00:00Z", endsAt: "2026-12-26T07:30:00Z", period: "morning" },
				isSelected: true,
				onSelectSlot: noop,
			}),
		);
		const submitHtml = renderToStaticMarkup(
			React.createElement(BookingSubmitButton, { isSubmitting: false }),
		);
		const floatingBarHtml = renderToStaticMarkup(
			React.createElement(BookingFloatingBottomBar, {
				selectedCategory: SAMPLE_CATEGORY,
				selectedDate: "2026-12-26",
				selectedSlot: { time: "10:00", startsAt: "2026-12-26T07:00:00Z", endsAt: "2026-12-26T07:30:00Z", period: "morning" },
				patientName: "Анна",
				patientPhone: "+7 999 123-45-67",
				isSubmitting: false,
				onSubmit: noop,
				clinicTimezone: "Europe/Moscow",
			}),
		);

		const countPrimaryBg = (markup: string) =>
			(markup.match(/class="[^"]*(?:^|\s)bg-\[var\(--primary\)\](?![\w/])[^"]*"/g) ?? []).length;

		assert.equal(countPrimaryBg(ribbonHtml), 0, "BookingDaysRibbon selected day must NOT render variant=primary");
		assert.equal(countPrimaryBg(filtersHtml), 0, "BookingSlotPeriodFilters active tab must NOT render variant=primary");
		assert.equal(countPrimaryBg(calendarHtml), 0, "BookingMonthCalendar selected day must NOT render variant=primary");
		assert.equal(countPrimaryBg(slotHtml), 0, "BookingSlotButton selected slot must NOT render variant=primary");
		assert.equal(countPrimaryBg(submitHtml), 0, "BookingSubmitButton stays Secondary per afaf279dae (BookingFloatingBottomBar is sole primary CTA)");
		assert.equal(countPrimaryBg(floatingBarHtml), 1, "BookingFloatingBottomBar must be the sole variant=primary CTA");
		assert.equal(
			countPrimaryBg(`${ribbonHtml}\n${filtersHtml}\n${calendarHtml}\n${slotHtml}\n${submitHtml}\n${floatingBarHtml}`),
			1,
			"Combined Booking portal selection + submit + floating bar controls must maintain strictly pCTA === 1",
		);
		for (const activeHtml of [ribbonHtml, filtersHtml, calendarHtml, slotHtml]) {
			assert.ok(activeHtml.includes("bg-[var(--primary-soft)]"), "Active booking selection uses --primary-soft");
			assert.ok(activeHtml.includes("text-[var(--primary-text)]"), "Active booking selection uses WCAG --primary-text (ROT-058)");
		}

		const durationHtml = renderToStaticMarkup(
			React.createElement(QuickDurationPresetsRow, {
				durationMinutes: 30,
				handleSelectDuration: noop,
			}),
		);
		const durationPlain = durationHtml.replace(/<[^>]+>/g, "");
		assert.ok(durationPlain.includes("30 мин · "), `Expected '30 мин · ' separator without glue in: ${durationPlain}`);
		assert.equal(durationPlain.includes("30 мин("), false, "Duration label MUST NOT glue '30 мин(' without space");
	});
});
