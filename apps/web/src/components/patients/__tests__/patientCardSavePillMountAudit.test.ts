import assert from "node:assert/strict";
import { describe, test } from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { PatientCardSavePill, patientCardSavePill } from "../patientCardSavePill";

describe("плашка состояния сохранения карточки пациента (PatientCardSavePill)", () => {
	test("не рендерится без выбранного пациента и выдает корректный статус при ошибках/сохранении", () => {
		assert.equal(
			renderToStaticMarkup(
				React.createElement(PatientCardSavePill, {
					hasSelectedPatient: false,
					sections: [{ dirty: true, saveState: "error" }],
				}),
			),
			"",
		);

		const errDescriptor = patientCardSavePill({
			hasSelectedPatient: true,
			sections: [
				{ dirty: false, saveState: "saving" },
				{ dirty: true, saveState: "error" },
			],
		});
		assert.equal(errDescriptor?.tone, "error");
		assert.equal(errDescriptor?.label, "Ошибка");

		const dirtyHtml = renderToStaticMarkup(
			React.createElement(PatientCardSavePill, {
				hasSelectedPatient: true,
				sections: [{ dirty: true, saveState: "idle" }],
			}),
		);
		assert.ok(dirtyHtml.includes('data-save-tone="dirty"'));
		assert.ok(dirtyHtml.includes("Не сохранено"));
	});
});
