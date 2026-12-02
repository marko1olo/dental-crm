import { describe, it } from "vitest";
import assert from "node:assert/strict";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import {
	defaultFormatDateTime,
	hasCommunicationSummaryNumbers,
	resolveEffectiveCommunicationEvents,
	resolveEffectiveCommunicationTasks,
} from "../components/communications/communicationsViewModules";
import { CommunicationsView } from "../CommunicationsView";
import { AppLogicProvider } from "../contexts/AppLogicContext";

describe("CommunicationsView safe monolith decomposition", () => {
	it("1. рендерит канонический компонент CommunicationsView без падения в SSR", () => {
		const html = renderToStaticMarkup(
			React.createElement(AppLogicProvider, {
				value: {},
				children: React.createElement(CommunicationsView),
			}),
		);
		assert.equal(html.includes('data-testid="communications-view"') || html.includes("Коммуникац") || html.includes("Сообщен"), true);
		assert.equal(html.includes("NaN"), false);
		assert.equal(html.includes("undefined"), false);
	});

	it("2. чистая утилита defaultFormatDateTime форматирует ISO дату в ru-RU ДД.ММ, ЧЧ:ММ", () => {
		const formatted = defaultFormatDateTime("2026-05-15T10:30:00.000Z");
		assert.match(formatted, /\d{2}\.\d{2},\s*\d{2}:\d{2}/);
	});

	it("3. чистая утилита hasCommunicationSummaryNumbers реагирует на наличие счетчиков", () => {
		assert.equal(hasCommunicationSummaryNumbers(undefined), false);
		assert.equal(
			hasCommunicationSummaryNumbers({
				communicationSummary: {
					openTasks: 0,
					dueToday: 0,
					overdue: 0,
					urgentTasks: 0,
					appointmentConfirmations: 0,
					postVisitInstructions: 0,
				},
			}),
			false,
		);
		assert.equal(
			hasCommunicationSummaryNumbers({
				communicationSummary: {
					openTasks: 3,
					dueToday: 0,
					overdue: 0,
					urgentTasks: 0,
					appointmentConfirmations: 0,
					postVisitInstructions: 0,
				},
			}),
			true,
		);
	});

	it("4. чистая утилита resolveEffectiveCommunicationTasks подставляет демо-задачи при пустом списке", () => {
		const demoTasks = resolveEffectiveCommunicationTasks(undefined, undefined, true);
		assert.ok(demoTasks.length > 0);
		assert.equal(demoTasks[0]?.id, "demo-comm-task-1");

		const emptyLiveTasks = resolveEffectiveCommunicationTasks([], undefined, false);
		assert.equal(emptyLiveTasks.length, 0);
	});

	it("5. resolveEffectiveCommunicationEvents возвращает communicationEvents из dashboard без выдуманного демо-массива", () => {
		assert.equal(resolveEffectiveCommunicationEvents(undefined, false), undefined);
		assert.equal(resolveEffectiveCommunicationEvents(undefined, true), undefined);

		const liveEvents = resolveEffectiveCommunicationEvents(
			{
				communicationEvents: [
					{
						id: "evt-1",
						organizationId: "org-1",
						patientId: "pat-1",
						channel: "whatsapp",
						direction: "outbound",
						status: "sent",
						body: "Напоминание о визите",
						createdAt: "2026-05-15T10:00:00.000Z",
					},
				],
			},
			false,
		);
		assert.equal(liveEvents?.length, 1);
		assert.equal(liveEvents?.[0]?.id, "evt-1");
	});

	it("6. defaultFormatDateTime возвращает Invalid Date на невалидную и пустую строку", () => {
		assert.equal(defaultFormatDateTime(""), "Invalid Date");
		assert.equal(defaultFormatDateTime("invalid-date-value"), "Invalid Date");
	});
});
