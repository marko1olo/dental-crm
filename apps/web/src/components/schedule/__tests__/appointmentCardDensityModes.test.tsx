import assert from "node:assert/strict";
import { describe, it } from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { Appointment, Dashboard, Patient } from "@dental/shared";
import { AppointmentCard } from "../AppointmentCard";

describe("AppointmentCard Adaptive Density Modes (15m, 30-45m, 60m+)", () => {
	const mockPatient: Patient = {
		id: "pat-1",
		organizationId: "org-1",
		fullName: "Иванов Иван Иванович",
		phone: "+7 (999) 111-22-33",
		email: null,
		notes: null,
		birthDate: "1990-01-01",
		status: "active",
		balanceRub: 0,
		gender: null,
		administrativeProfile: null,
		createdAt: "2026-01-01T00:00:00.000Z",
		updatedAt: "2026-01-01T00:00:00.000Z",
	};

	const mockDashboard: any = {
		patients: [mockPatient],
		appointments: [],
		clinicSettings: {
			staff: [{ id: "doc-1", fullName: "Смирнов Алексей Викторович", role: "doctor", active: true }],
			chairs: [{ id: "chair-1", name: "Кресло 1", active: true }],
			profile: { mode: "standard", timezone: "Europe/Moscow" },
		},
	};

	const mockAppointmentLabels: Record<Appointment["status"], string> = {
		planned: "Запланирован",
		confirmed: "Подтвержден",
		arrived: "Прибыл",
		in_treatment: "В кресле",
		completed: "Завершен",
		cancelled: "Отменен",
		no_show: "Не явился",
	};

	function createProps(startsAt: string, endsAt: string, reason = "Осмотр") {
		const appointment: any = {
			id: "app-test",
			organizationId: "org-1",
			patientId: "pat-1",
			doctorUserId: "doc-1",
			chairId: "chair-1",
			assistantUserId: null,
			startsAt,
			endsAt,
			status: "planned",
			reason,
			comment: "Проверка режима плотности",
		};

		return {
			appointment,
			dashboard: mockDashboard as Dashboard,
			visibleScheduleSuggestions: [],
			appointmentReadinessById: new Map(),
			appointmentLabels: mockAppointmentLabels,
			appointmentDraft: {},
			appointmentSaveState: "idle" as const,
			appointmentSaveError: null,
			appointmentDirty: false,
			appointmentEditing: false,
			appointmentHasOpenVisit: false,
			appointmentActiveVisitStatusLocked: false,
			appointmentMissingSteps: [],
			appointmentReadyToSave: true,
			openScheduleSuggestion: () => {},
			formatTime: (iso: string) => iso.slice(11, 16),
			patientName: () => "Иванов Иван Иванович",
			openAppointmentEditor: () => {},
			repeatAppointment: () => {},
			closeAppointmentEditor: () => {},
			updateAppointmentScheduleDraft: () => {},
			saveAppointmentSchedule: async () => true,
			normalizedAppointmentStatus: (v: any) => v,
			toDateTimeLocalValue: (v: string) => v,
			fromDateTimeLocalValue: (v: string) => v,
			useManualSelects: false,
			activeVisitLockedAppointmentStatuses: new Set<Appointment["status"]>(),
		};
	}

	it("15-min slot (09:00 - 09:15): renders unified 4-column timeline row without minHeight bloat", () => {
		const props = createProps("2026-10-04T09:00:00.000Z", "2026-10-04T09:15:00.000Z", "Осмотр");
		const html = renderToStaticMarkup(React.createElement(AppointmentCard, props));

		assert.ok(html.includes('data-density="unified-row"'), "Должен быть data-density='unified-row'");
		assert.ok(html.includes('data-testid="timeline-unified-row"'), "Должен рендерить единую 4-колоночную строку");
		assert.ok(html.includes("09:00"), "Должен содержать время 09:00");
		assert.ok(html.includes("09:15"), "Должен содержать время 09:15");
		assert.ok(html.includes("15 мин"), "Должен содержать длительность 15 мин");
		assert.ok(html.includes("Иванов Иван И."), "Должен содержать ФИО пациента Иванов Иван И.");
		assert.ok(html.includes("Осмотр"), "Должен содержать процедуру Осмотр");
		assert.ok(html.includes("Смирнов А.В."), "Должен содержать врача");
		assert.ok(html.includes("appointment-status-badge-selector"), "Должен содержать селектор статуса");
	});

	it("20-min slot (09:00 - 09:20): renders unified 4-column timeline row consistently", () => {
		const props = createProps("2026-10-04T09:00:00.000Z", "2026-10-04T09:20:00.000Z", "Снятие швов");
		const html = renderToStaticMarkup(React.createElement(AppointmentCard, props));

		assert.ok(html.includes('data-density="unified-row"'), "Должен быть data-density='unified-row'");
		assert.ok(html.includes('data-testid="timeline-unified-row"'), "Должен рендерить единую строку");
		assert.ok(html.includes("Снятие швов"), "Должен содержать процедуру Снятие швов");
	});

	it("30-min slot (09:00 - 09:30): renders unified row with time, FIO, procedure and doctor without chip-reason pill", () => {
		const props = createProps("2026-10-04T09:00:00.000Z", "2026-10-04T09:30:00.000Z", "Лечение кариеса");
		const html = renderToStaticMarkup(React.createElement(AppointmentCard, props));

		assert.ok(html.includes('data-density="unified-row"'), "Должен быть data-density='unified-row'");
		assert.ok(html.includes('data-testid="timeline-unified-row"'), "Должен рендерить единую строку");
		assert.ok(html.includes("09:00"), "Должен содержать время начала");
		assert.ok(html.includes("09:30"), "Должен содержать время окончания");
		assert.ok(html.includes("Иванов Иван И."), "Должен содержать ФИО пациента");
		assert.ok(html.includes("Лечение кариеса"), "Должен содержать процедуру");
		assert.ok(!html.includes("chip-reason"), "Не должен оборачивать услугу в синюю рамку-пилюлю chip-reason");
		assert.ok(html.includes("Смирнов А.В."), "Должен содержать врача");
	});

	it("60-min slot (09:00 - 10:00): renders identical unified row style with tooth badge and zero proportionalHeight bloat", () => {
		const props = createProps("2026-10-04T09:00:00.000Z", "2026-10-04T10:00:00.000Z", "Эндодонтия");
		props.appointment.toothNumber = 36;
		const html = renderToStaticMarkup(React.createElement(AppointmentCard, props));

		assert.ok(html.includes('data-density="unified-row"'), "Должен быть data-density='unified-row'");
		assert.ok(html.includes('data-testid="timeline-unified-row"'), "Должен рендерить единую строку");
		assert.ok(html.includes("Зуб 36"), "Должен содержать чип зуба 36");
		assert.ok(!html.includes("min-height:152px"), "Не должен раздувать строку ленты до 152px");
		assert.ok(!html.includes("chip-reason"), "Не должен содержать chip-reason");
	});

	it("all durations (15m, 30m, 60m, 90m) use compact content-driven min-h-[60px] without giant empty boxes", () => {
		for (const [start, end] of [
			["2026-10-04T09:00:00.000Z", "2026-10-04T09:15:00.000Z"],
			["2026-10-04T09:00:00.000Z", "2026-10-04T09:30:00.000Z"],
			["2026-10-04T09:00:00.000Z", "2026-10-04T10:00:00.000Z"],
			["2026-10-04T09:00:00.000Z", "2026-10-04T10:30:00.000Z"],
		] as const) {
			const html = renderToStaticMarkup(React.createElement(AppointmentCard, createProps(start, end)));
			assert.ok(html.includes("min-h-[60px]"), "Строка ленты должна иметь единую компактную высоту min-h-[60px]");
			assert.ok(!html.includes("min-height:152px") && !html.includes("min-height:228px"), "Запрещены гигантские пустые коробки");
		}
	});
});
