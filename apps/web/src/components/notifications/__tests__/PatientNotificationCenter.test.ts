import assert from "node:assert/strict";
import test from "node:test";
import React, { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { renderToStaticMarkup } from "react-dom/server";
import {
	clickNode,
	collectAllText,
	findAllNodesByTag,
	setupMockDom,
} from "../../schedule/__tests__/scheduleMockDomHarness";
import {
	PatientNotificationCenter,
	type PatientNotificationItem,
} from "../PatientNotificationCenter";

const SAMPLE_ITEMS: readonly PatientNotificationItem[] = [
	{
		id: "notif-2",
		category: "whatsapp",
		title: "Подтверждение приёма",
		description: "Пациент ответил ДА",
		timestamp: "2026-11-10T11:00:00.000Z",
		isRead: true,
		phone: "+79269876543",
		patientName: "Смирнова Е.В.",
		priority: "normal",
		actionType: "whatsapp",
	},
	{
		id: "notif-1",
		category: "call",
		title: "Пропущенный вызов",
		description: "+7 (916) 123-45-67",
		timestamp: "2026-11-10T09:00:00.000Z",
		isRead: false,
		phone: "+79161234567",
		patientName: "Иванов И.И.",
		priority: "urgent",
		actionType: "call",
	},
	{
		id: "notif-3",
		category: "appointment",
		title: "Отмена визита",
		description: "Петров П.П. отменил приём",
		timestamp: "2026-11-10T10:30:00.000Z",
		isRead: false,
		patientId: "pat-3",
		patientName: "Петров П.П.",
		priority: "critical",
		actionType: "schedule",
	},
];

test("PatientNotificationCenter — сортирует непрочитанные первыми, фильтрует категории и отмечает прочитанным", async () => {
	const staticHtml = renderToStaticMarkup(
		createElement(PatientNotificationCenter, {
			extraNotifications: SAMPLE_ITEMS,
		}),
	);
	assert.ok(staticHtml.includes('data-testid="patient-notification-center"'));
	assert.ok(staticHtml.includes("Пропущенный вызов"));
	assert.ok(staticHtml.includes("Отмена визита"));
	assert.ok(staticHtml.includes("Подтверждение приёма"));
	// Непрочитанные ("Пропущенный вызов") идут в DOM раньше прочитанного ("Подтверждение приёма")
	assert.ok(staticHtml.indexOf("Пропущенный вызов") < staticHtml.indexOf("Подтверждение приёма"));

	const { doc } = setupMockDom();
	const container = doc.createElement("div");
	doc.body.appendChild(container);
	const root = createRoot(container);

	try {
		await act(async () => {
			root.render(
				createElement(PatientNotificationCenter, {
					extraNotifications: SAMPLE_ITEMS,
				}),
			);
		});

		const buttons = findAllNodesByTag(container, "button");
		const criticalTab = buttons.find((b) => collectAllText(b).includes("Критические"));
		assert.ok(criticalTab, "Кнопка фильтра 'Критические' должна существовать");

		await clickNode(criticalTab);
		const afterCritical = collectAllText(container);
		assert.ok(afterCritical.includes("Отмена визита"));
		assert.equal(afterCritical.includes("Пропущенный вызов"), false);

		const allTab = findAllNodesByTag(container, "button").find((b) => {
			const txt = collectAllText(b);
			return txt.includes("Все") && !txt.includes("Прочитать");
		});
		assert.ok(allTab, "Кнопка фильтра 'Все' должна существовать");
		await clickNode(allTab);

		const markAllBtn = findAllNodesByTag(container, "button").find((b) =>
			collectAllText(b).includes("Прочитать все"),
		);
		assert.ok(markAllBtn, "Кнопка 'Прочитать все' должна отображаться при наличии непрочитанных");
		await clickNode(markAllBtn);

		const markAllAfter = findAllNodesByTag(container, "button").find((b) =>
			collectAllText(b).includes("Прочитать все"),
		);
		assert.equal(markAllAfter, undefined, "После 'Прочитать все' кнопка исчезает");
	} finally {
		await act(async () => {
			root.unmount();
		});
	}
});
