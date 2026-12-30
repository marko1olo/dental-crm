import assert from "node:assert/strict";
import { describe, it } from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { ROLE_REGISTRY } from "@dental/shared";
import { ConsultationNotesSidePanel } from "../radiologyConsultationSplitModules/ConsultationNotesSidePanel.js";

describe("ConsultationNotesSidePanel — Roles SSOT fallback & clean clinical copy", () => {
	it("renders sentence-case heading, clean tooth label, ellipsis-free placeholder, and ROLE_REGISTRY fallback for unknown role", () => {
		const notes = [
			{
				id: "n-1",
				authorRole: "radiologist",
				authorName: "Д-р Тестов",
				text: "Контрольный срез выполнен",
				timestamp: "10:15",
				targetTooth: "36",
			},
			{
				id: "n-2",
				authorRole: "unknown_role",
				authorName: "Дежурный сотрудник",
				text: "Добавлено примечание",
				timestamp: "10:20",
			},
		];

		const element: React.ReactElement = Reflect.apply(React.createElement, React, [
			ConsultationNotesSidePanel,
			{
				isOpen: true,
				notes,
				activeToothFdi: "36",
				onClose: () => undefined,
				onAddNote: () => undefined,
			},
		]);
		const html = renderToStaticMarkup(element);

		assert.equal(html.includes("Консилиум: заключение"), true);
		assert.equal(html.includes("Консилиум: Заключение"), false);
		assert.equal(html.includes(">Врач-рентгенолог</div>"), true);
		assert.equal(html.includes(`>${ROLE_REGISTRY.doctor.shortLabelRu}</div>`), true);
		assert.equal(html.includes("Зуб 36"), true);
		assert.equal(html.includes("FDI #"), false);
		assert.equal(html.includes('placeholder="Введите врачебное заключение"'), true);
		assert.equal(html.includes("Добавить врачебное заключение..."), false);
	});
});
