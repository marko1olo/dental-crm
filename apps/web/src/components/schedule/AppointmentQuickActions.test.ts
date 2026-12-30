import assert from "node:assert/strict";
import { describe, it } from "node:test";
import React from "react";
import { renderToString } from "react-dom/server";
import type { Appointment } from "@dental/shared";
import {
	findButtonTags,
	hasDisabledAttrOnTag,
	hasDisabledButtonAttr,
} from "../../tests/helpers/htmlButtonAssertions.js";
import {
	AppointmentQuickActions,
} from "./AppointmentQuickActions";

describe("AppointmentQuickActions", () => {
	it("renders all 7 status pills with correct Russian labels and accessible attributes", () => {
		const html = renderToString(
			React.createElement(AppointmentQuickActions, {
				appointmentId: "appt-123",
				currentStatus: "planned",
				patientName: "Иванов Иван Иванович",
				onStatusChange: () => {},
			}),
		);

		assert.ok(html.includes("Пришел"), "должна быть кнопка «Пришел»");
		assert.ok(html.includes("В кресле"), "должна быть кнопка «В кресле»");
		assert.ok(html.includes("Завершен"), "должна быть кнопка «Завершен»");
		assert.ok(html.includes("Подтвердить"), "должна быть кнопка «Подтвердить»");
		assert.ok(html.includes("Опоздал"), "должна быть кнопка «Опоздал»");
		assert.ok(html.includes("Не пришел"), "должна быть кнопка «Не пришел»");
		assert.ok(html.includes("Отменен"), "должна быть кнопка «Отменен»");
		assert.ok(
			html.includes('data-testid="appointment-quick-actions-appt-123"'),
			"должен быть data-testid с ID записи",
		);
		assert.ok(
			html.includes('role="toolbar"'),
			"должен быть role=toolbar для доступности клавиатуры",
		);
	});

	it("marks current status as active and pressed", () => {
		const html = renderToString(
			React.createElement(AppointmentQuickActions, {
				appointmentId: "appt-456",
				currentStatus: "arrived",
				patientName: "Петрова Анна Сергеевна",
				onStatusChange: () => {},
			}),
		);

		assert.ok(html.includes('aria-pressed="true"'), "активный статус должен иметь aria-pressed=true");
	});

	it("keeps status buttons unlocked with aria-busy when disabled prop is true (Mandate 8e)", () => {
		const busyHtml = renderToString(
			React.createElement(AppointmentQuickActions, {
				appointmentId: "appt-789",
				currentStatus: "planned",
				patientName: "Сидоров Алексей",
				disabled: true,
				onStatusChange: () => {},
			}),
		);

		assert.equal(hasDisabledButtonAttr(busyHtml), false, "кнопки статуса не должны иметь HTML disabled (Мандат 8e)");
		const busyStatusTags = findButtonTags(busyHtml).filter((tag) =>
			tag.includes("quick-action-pill"),
		);
		assert.equal(busyStatusTags.length, 7, "должны отрендериться 7 кнопок статуса");
		for (const tag of busyStatusTags) {
			assert.equal(hasDisabledAttrOnTag(tag), false, "HTML disabled запрещён на кнопке статуса (Мандат 8e)");
			assert.ok(tag.includes('aria-busy="true"'), "при disabled=true кнопка должна отмечать aria-busy=\"true\"");
		}

		const idleHtml = renderToString(
			React.createElement(AppointmentQuickActions, {
				appointmentId: "appt-790",
				currentStatus: "planned",
				patientName: "Сидоров Алексей",
				disabled: false,
				onStatusChange: () => {},
			}),
		);
		const idleStatusTags = findButtonTags(idleHtml).filter((tag) =>
			tag.includes("quick-action-pill"),
		);
		assert.equal(idleStatusTags.length, 7, "должны отрендериться 7 кнопок статуса");
		for (const tag of idleStatusTags) {
			assert.equal(tag.includes("aria-busy="), false, "при disabled=false атрибут aria-busy должен отсутствовать");
		}
	});

	it("locks closed visit statuses via aria-disabled when appointment has active open visit", () => {
		const lockedStatuses = new Set<Appointment["status"]>(["completed", "no_show"]);
		const html = renderToString(
			React.createElement(AppointmentQuickActions, {
				appointmentId: "appt-lock",
				currentStatus: "in_treatment",
				patientName: "Смирнов Павел",
				appointmentHasOpenVisit: true,
				activeVisitLockedAppointmentStatuses: lockedStatuses,
				onStatusChange: () => {},
			}),
		);

		assert.ok(html.includes("Статус заблокирован"), "подсказка должна указывать на блокировку открытым визитом");
		assert.equal(hasDisabledButtonAttr(html), false, "заблокированные статусы используют aria-disabled без HTML disabled");
		const lockedTags = findButtonTags(html).filter(
			(tag) => tag.includes("quick-action-pill") && tag.includes('aria-disabled="true"'),
		);
		assert.equal(lockedTags.length, 2, "при открытом визите no_show и late должны иметь aria-disabled=\"true\"");
	});

	it("renders WhatsApp 1-click trigger button when patientPhone and startsAt are provided", () => {
		const html = renderToString(
			React.createElement(AppointmentQuickActions, {
				appointmentId: "appt-wa",
				currentStatus: "planned",
				patientName: "Кузнецов Денис",
				patientPhone: "+79998887766",
				startsAt: "2026-08-21T15:00:00.000Z",
				onStatusChange: () => {},
			}),
		);

		assert.ok(html.includes("WhatsApp"), "должна присутствовать кнопка WhatsApp");
		assert.ok(html.includes("Кузнецов Денис"), "aria-label должен содержать имя пациента");
	});

	it("enforces accessible quick action buttons with hotkeys", () => {
		const html = renderToString(
			React.createElement(AppointmentQuickActions, {
				appointmentId: "appt-touch",
				currentStatus: "planned",
				patientName: "Васильев Олег",
				patientPhone: "+79991112233",
				startsAt: "2026-08-21T16:00:00.000Z",
				onStatusChange: () => {},
			}),
		);

		assert.ok(html.includes("quick-action-pill"), "кнопки быстрых действий должны иметь класс quick-action-pill");
		assert.ok(html.includes("Клавиша 1"), "кнопка Пришел должна содержать горячую клавишу 1");
		assert.ok(html.includes("Клавиша 2"), "кнопка В кресле должна содержать горячую клавишу 2");
		assert.ok(html.includes("Клавиша 3"), "кнопка Завершен должна содержать горячую клавишу 3");
	});
});

