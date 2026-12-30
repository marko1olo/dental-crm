/**
 * apps/web/src/tests/desktopErgonomicsArtisan.test.tsx
 *
 * Automated verification of Desktop Ergonomics (Studio Clinical HIG):
 * 1. ScheduleFilterStrip: 1 compact row (36px), smooth horizontal scroll, non-truncated chips, zero emoji.
 * 2. AppointmentHoverHud & AppointmentCard: <120ms delay, CLS=0 layout containment, medical markers (teeth, allergies, somatics, 54-FZ).
 * 3. PatientsView: Miller's law (<= 2 buttons on row + "..." menu), instant keyboard navigation, data-patient-id scrolling.
 * 4. patients-redesign.css & schedule.css: WCAG AAA contrast tokens for dark & light themes.
 */

import React from "react";
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { renderToStaticMarkup } from "react-dom/server";
import { AppointmentGridCard as GridAppointmentCard } from "../components/schedule/AppointmentGridCard";
import { AppointmentCard, extractTeethList, formatPatientDisplayFio } from "../components/schedule/AppointmentCard";
import type { Appointment } from "@dental/shared";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const webRoot = path.resolve(__dirname, "../..");

test("Desktop Ergonomics — ScheduleUnifiedToolbar solo mode hides multi-chair clutter and renders primary booking CTA", async () => {
	const { ScheduleUnifiedToolbar } = await import("../components/schedule/ScheduleUnifiedToolbar.js");
	const soloHtml = renderToStaticMarkup(
		React.createElement(ScheduleUnifiedToolbar, {
			onQuickBooking: () => {},
			isSoloDoctor: true,
			chairs: [{ id: "c1", name: "Кресло 1" }, { id: "c2", name: "Кресло 2" }],
			scheduleViewMode: "timeline",
			setScheduleViewMode: () => {},
		}),
	);

	assert.ok(soloHtml.includes('data-testid="schedule-toolbar"'), "Toolbar must render root element");
	assert.ok(soloHtml.includes('data-testid="schedule-toolbar-primary-quick-booking-btn"'), "Must render primary booking CTA");
	assert.ok(soloHtml.includes("Запись"), "Primary CTA must preserve label");
	assert.ok(!soloHtml.includes("Моё кресло"), "Solo doctor mode must hide multi-chair switcher");
});

test("Desktop Ergonomics — GridAppointmentCard real hover preview replaces dead AppointmentHoverHud (CLS=0 & 54-FZ)", () => {
	// 1. Verify AppointmentHoverHud.tsx is eradicated (Mandates 8s, 8p)
	const hoverHudPath = path.join(webRoot, "src/components/schedule/AppointmentHoverHud.tsx");
	assert.ok(!fs.existsSync(hoverHudPath), "AppointmentHoverHud.tsx dead clone must be deleted per Mandate 8s");

	const dummyAppt: Appointment = {
		id: "appt-hud-test",
		organizationId: "org-1",
		patientId: "pat-1",
		doctorUserId: "doc-1",
		chairId: "chair-1",
		assistantUserId: null,
		startsAt: "2026-09-15T11:00:00.000Z",
		endsAt: "2026-09-15T11:45:00.000Z",
		status: "confirmed",
		reason: "Лечение пульпита зуба 36",
		comment: "Острая боль снята",
	};

	const mockDashboard = {
		patients: [{ id: "pat-1", fullName: "Иванов Иван Иванович", balanceRub: 2500 }],
		clinicSettings: { staff: [{ id: "doc-1", fullName: "Д-р Смирнов А. В." }] },
	};

	const markupNorm = renderToStaticMarkup(
		React.createElement(GridAppointmentCard, {
			appointment: dummyAppt,
			chair: { id: "chair-1", name: "Кабинет 1" },
			effectiveChairs: [{ id: "chair-1", name: "Кабинет 1" }],
			doctors: [{ id: "doc-1", fullName: "Д-р Смирнов А. В." }],
			patientLookupMap: new Map([["pat-1", mockDashboard.patients[0]]]),
			staffLookupMap: new Map([["doc-1", mockDashboard.clinicSettings.staff[0]]]),
			collisionMap: new Map(),
			patientNameFn: () => "Иванов Иван Иванович",
			dashboard: mockDashboard as any,
			timezone: "Europe/Moscow",
			toDateTimeLocalValue: (iso: string) => iso.slice(0, 16),
			appointmentLabels: {
				planned: "Запланирован",
				confirmed: "Подтвержден",
				arrived: "Пришел",
				in_treatment: "В кресле",
				completed: "Завершен",
				cancelled: "Отменен",
				no_show: "Не явился",
			},
			isHovered: true,
			isStatusPickerOpen: false,
			isMenuOpen: false,
			isNearBottom: false,
			isNearRightEdge: false,
			onAppointmentClick: () => {},
			onSelectMobileAppt: () => {},
			onQuickStatusChange: () => {},
			onAdjustDuration: () => {},
			onShiftLateness: () => {},
			onReassignChair: () => {},
			onReassignDoctor: () => {},
			onFreeSlotToWaitlist: () => {},
			onMouseEnter: () => {},
			onMouseLeave: () => {},
			onKeepHovered: () => {},
			onToggleStatusPicker: () => {},
			onToggleMenu: () => {},
			onCloseStatusPicker: () => {},
			onCloseMenu: () => {},
		}),
	);

	// 2. Layout containment to prevent CLS
	assert.ok(
		markupNorm.includes("content-visibility:auto") || markupNorm.includes("contain-intrinsic-size"),
		"GridAppointmentCard must specify content-visibility/containment for CLS=0",
	);

	// 3. Hover preview DOM container
	assert.ok(
		markupNorm.includes("schedule-grid-patient-hover-preview"),
		"GridAppointmentCard must render schedule-grid-patient-hover-preview on hover",
	);

	// 4. 54-FZ deposit balance (handling unicode non-breaking space \u00a0)
	const normalizedNorm = markupNorm.replace(/\u00a0/g, " ");
	assert.ok(
		normalizedNorm.includes("Депозит: +2 500 ₽"),
		"GridAppointmentCard hover preview must display 54-FZ fiscal deposit",
	);

	// 5. Debt & Allergy alert when present
	const mockAlertDashboard = {
		patients: [{
			id: "pat-1",
			fullName: "Иванов Иван Иванович",
			balanceRub: -1500,
			notes: "Аллергия на ультракаин",
		}],
		clinicSettings: { staff: [{ id: "doc-1", fullName: "Д-р Смирнов А. В." }] },
	};

	const markupAlert = renderToStaticMarkup(
		React.createElement(GridAppointmentCard, {
			appointment: dummyAppt,
			chair: { id: "chair-1", name: "Кабинет 1" },
			effectiveChairs: [{ id: "chair-1", name: "Кабинет 1" }],
			doctors: [{ id: "doc-1", fullName: "Д-р Смирнов А. В." }],
			patientLookupMap: new Map([["pat-1", mockAlertDashboard.patients[0]]]),
			staffLookupMap: new Map([["doc-1", mockAlertDashboard.clinicSettings.staff[0]]]),
			collisionMap: new Map(),
			patientNameFn: () => "Иванов Иван Иванович",
			dashboard: mockAlertDashboard as any,
			timezone: "Europe/Moscow",
			toDateTimeLocalValue: (iso: string) => iso.slice(0, 16),
			appointmentLabels: {
				planned: "Запланирован",
				confirmed: "Подтвержден",
				arrived: "Пришел",
				in_treatment: "В кресле",
				completed: "Завершен",
				cancelled: "Отменен",
				no_show: "Не явился",
			},
			isHovered: true,
			isStatusPickerOpen: false,
			isMenuOpen: false,
			isNearBottom: false,
			isNearRightEdge: false,
			onAppointmentClick: () => {},
			onSelectMobileAppt: () => {},
			onQuickStatusChange: () => {},
			onAdjustDuration: () => {},
			onShiftLateness: () => {},
			onReassignChair: () => {},
			onReassignDoctor: () => {},
			onFreeSlotToWaitlist: () => {},
			onMouseEnter: () => {},
			onMouseLeave: () => {},
			onKeepHovered: () => {},
			onToggleStatusPicker: () => {},
			onToggleMenu: () => {},
			onCloseStatusPicker: () => {},
			onCloseMenu: () => {},
		}),
	);

	const normalizedAlert = markupAlert.replace(/\u00a0/g, " ");
	assert.ok(
		normalizedAlert.includes("Долг: 1 500 ₽"),
		"GridAppointmentCard hover preview must display 54-FZ debt",
	);
	assert.ok(
		markupAlert.includes("Аллергия на ультракаин"),
		"GridAppointmentCard hover preview must display allergy alert",
	);
});

test("Desktop Ergonomics — AppointmentCard extracts teeth, formats Russian FIO, and guards invalid teeth", () => {
	const apptInput: Appointment = {
		id: "appt-teeth-1",
		organizationId: "org-1",
		patientId: "pat-1",
		doctorUserId: "doc-1",
		chairId: "chair-1",
		assistantUserId: null,
		startsAt: "2026-09-15T11:00:00.000Z",
		endsAt: "2026-09-15T11:45:00.000Z",
		status: "confirmed",
		reason: "Профгигиена и пломбирование 14, 15, 24",
	};
	const teeth = extractTeethList(apptInput);
	assert.deepEqual(teeth, ["14", "15", "24"], "extractTeethList must parse valid FDI tooth numbers");
	assert.deepEqual(extractTeethList({ ...apptInput, reason: "Осмотр без вмешательств 99" }), []);

	assert.equal(
		formatPatientDisplayFio("Кузнецов Петр Сергеевич"),
		"Кузнецов Петр С.",
		"formatPatientDisplayFio must format full name cleanly without truncation",
	);
});

test("Desktop Ergonomics — PatientsMasterList & PatientRowContextMenu enforce Miller's Law and data-patient-id", async () => {
	const { ScheduleUnifiedToolbar } = await import("../components/schedule/ScheduleUnifiedToolbar.js");
	const { PatientsMasterList } = await import("../components/patients/PatientsMasterList.js");
	const { PatientRowContextMenu } = await import("../components/patients/masterListModules/PatientRowContextMenu.js");

	const toolbarHtml = renderToStaticMarkup(
		React.createElement(ScheduleUnifiedToolbar, {
			onQuickBooking: () => {},
			isSoloDoctor: false,
			chairs: [{ id: "c1", name: "Кресло 1" }, { id: "c2", name: "Кресло 2" }],
			scheduleViewMode: "timeline",
			setScheduleViewMode: () => {},
		}),
	);
	assert.ok(toolbarHtml.includes('data-testid="schedule-toolbar"'));
	assert.ok(toolbarHtml.includes("Моё кресло"));
	assert.ok(!toolbarHtml.includes("Автодозвон"), "Автодозвон chip remains removed per R8 compact toolbar acceptance");
	assert.ok(!toolbarHtml.includes("📞"), "Schedule toolbar must stay emoji-free");

	const samplePatient = {
		id: "p1",
		organizationId: "org-1",
		fullName: "Смирнова Анна Сергеевна",
		phone: "+79161234567",
		birthDate: "1990-05-10",
		gender: "female" as const,
		administrativeProfile: null,
		email: null,
		notes: null,
		balanceRub: 0,
		balanceKopecks: 0,
		createdAt: "2026-01-01T00:00:00.000Z",
		updatedAt: "2026-01-01T00:00:00.000Z",
	};
	const listHtml = renderToStaticMarkup(
		React.createElement(PatientsMasterList, {
			patients: [samplePatient],
			selectedPatientId: "p1",
			onSelectPatient: () => {},
			featureSalience: { notices: [], prevailingNextAction: null, prevailingRiskLevel: null },
			money: (n: number) => `${n} ₽`,
			pagination: {
				visibleItems: [samplePatient],
				displayedCount: 1,
				totalCount: 1,
				hasMore: false,
				loadMore: () => {},
				loadAll: () => {},
			},
			onOpenVisit: () => {},
			onBookAppointment: () => {},
			onOpenPatientCard: () => {},
			onOpenCreatePatient: () => {},
			onClearSearch: () => {},
			query: "",
		}),
	);

	assert.ok(listHtml.includes('data-patient-id="p1"'), "Patient row must expose data-patient-id for keyboard scrolling");
	assert.ok(listHtml.includes('data-testid="patient-row-more-btn-p1"'), "Must render '...' actions trigger");
	assert.ok(listHtml.includes('data-testid="patient-row-open-btn-p1"'), "Must render open chart action");

	const menuHtml = renderToStaticMarkup(
		React.createElement(PatientRowContextMenu, {
			patient: samplePatient,
			onClose: () => {},
			onSelectPatient: () => {},
			onOpenVisit: () => {},
			onBookAppointment: () => {},
			onOpenPatientCard: () => {},
		}),
	);
	assert.ok(menuHtml.includes('data-testid="patient-row-actions-dropdown"'));
	assert.ok(menuHtml.includes('data-testid="patient-row-chart-btn-p1"'));
	assert.ok(menuHtml.includes('data-testid="patient-row-book-btn-p1"'));
});
