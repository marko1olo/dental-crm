import assert from "node:assert/strict";
import test from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import {
	buildAndSortNotifications,
	filterNotificationsByCategory,
	markAllNotificationIdsRead,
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

test("PatientNotificationCenter — сортирует непрочитанные первыми, фильтрует категории и отмечает прочитанным", () => {
	const staticHtml = renderToStaticMarkup(
		createElement(PatientNotificationCenter, {
			extraNotifications: SAMPLE_ITEMS,
		}),
	);
	assert.ok(staticHtml.includes('data-testid="patient-notification-center"'));
	assert.ok(staticHtml.includes("Пропущенный вызов"));
	assert.ok(staticHtml.includes("Отмена визита"));
	assert.ok(staticHtml.includes("Подтверждение приёма"));
	assert.ok(staticHtml.includes("Прочитать все"), "Кнопка 'Прочитать все' должна отображаться при наличии непрочитанных");
	// Непрочитанные ("Пропущенный вызов") идут в DOM раньше прочитанного ("Подтверждение приёма")
	assert.ok(staticHtml.indexOf("Пропущенный вызов") < staticHtml.indexOf("Подтверждение приёма"));

	const sorted = buildAndSortNotifications({
		extraNotifications: SAMPLE_ITEMS,
		readIds: new Set(),
	});
	assert.equal(sorted[0]?.id, "notif-3");
	assert.equal(sorted[2]?.id, "notif-2");

	const criticalOnly = filterNotificationsByCategory(sorted, "critical");
	assert.equal(criticalOnly.length, 1);
	assert.equal(criticalOnly[0]?.title, "Отмена визита");

	const allBack = filterNotificationsByCategory(sorted, "all");
	assert.equal(allBack.length, 3);

	const nextReadIds = markAllNotificationIdsRead(new Set(), sorted);
	const afterMarkAll = buildAndSortNotifications({
		extraNotifications: SAMPLE_ITEMS,
		readIds: nextReadIds,
	});
	assert.equal(afterMarkAll.filter((n) => !n.isRead).length, 0);

	const allReadHtml = renderToStaticMarkup(
		createElement(PatientNotificationCenter, {
			extraNotifications: afterMarkAll,
		}),
	);
	assert.equal(allReadHtml.includes("Прочитать все"), false, "После прочтения всех уведомлений кнопка исчезает");
});
