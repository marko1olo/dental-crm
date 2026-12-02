import assert from "node:assert/strict";
import { describe, it } from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { AnamnesisField } from "../components/documents/AnamnesisField";
import {
	documentFormInitialValues,
	useDocumentStore,
	type DocumentState,
} from "../store/documentStore";

/**
 * Медицинский анамнез и согласия обязаны начинаться пустыми.
 *
 * Подписанная анкета — доказательство, что пациента опросили, и при настоящей
 * аллергии заранее вписанное отрицание опаснее пустого поля.
 * Формулировки отрицания вставляет только сам врач кнопкой «Со слов пациента — нет»
 * в AnamnesisField, а начальное состояние хранилища должно оставаться пустым.
 */
const mustStartEmpty: Array<[field: keyof DocumentState, why: string]> = [
	["intakeAllergyStatus", "аллергоанамнез"],
	["intakeCurrentMedications", "постоянные препараты"],
	["intakeChronicConditions", "хронические заболевания"],
	["intakeAnticoagulants", "антикоагулянты"],
	["intakeInfectiousRiskNotes", "инфекционные риски"],
	["anesthesiaMethod", "метод анестезии"],
	["anesthesiaAnesthetic", "препарат анестезии"],
	["anesthesiaVasoconstrictor", "вазоконстриктор"],
	["anesthesiaAllergyStatus", "аллергия на анестетики"],
	["anesthesiaDoseTime", "время введения"],
	["anesthesiaDoseMl", "доза в миллилитрах"],
	["anesthesiaReaction", "реакция на введение"],
	["informedConsentIntervention", "название вмешательства в согласии"],
	["informedConsentTrustedContact", "кому разрешено сообщать сведения"],
	["procedureConsentProcedureName", "название процедуры в согласии"],
	["procedureConsentPatientRiskFactors", "персональные факторы риска"],
];

describe("анамнез и согласия начинаются пустыми", () => {
	it("хранилище сбрасывается до пустых клинических дефолтов", () => {
		useDocumentStore.getState().resetDocumentForms();
		const initial = documentFormInitialValues();
		const state = useDocumentStore.getState();

		for (const [field, why] of mustStartEmpty) {
			assert.equal(
				initial[field],
				"",
				`${why} (${String(field)}): documentFormInitialValues должен быть пустым`,
			);
			assert.equal(
				state[field],
				"",
				`${why} (${String(field)}): useDocumentStore должен начинаться пустым`,
			);
		}
	});

	for (const [field, why] of mustStartEmpty) {
		it(`${why} не заполнен за пациента`, () => {
			useDocumentStore.getState().resetDocumentForms();
			const stateValue = useDocumentStore.getState()[field];
			assert.equal(
				stateValue,
				"",
				`${why}: значение по умолчанию должно быть пустым, а не ${String(stateValue)}`,
			);
		});
	}

	it("ни одна категория материалов в согласии на фото и видео не отмечена заранее", () => {
		useDocumentStore.getState().resetDocumentForms();
		const initial = documentFormInitialValues();
		const state = useDocumentStore.getState();
		assert.deepEqual(initial.photoVideoMaterials, []);
		assert.deepEqual(state.photoVideoMaterials, []);
	});

	it("кнопка быстрой вставки видна только для пустого поля и скрывается при вводе", () => {
		const emptyHtml = renderToStaticMarkup(
			React.createElement(AnamnesisField, {
				label: "Аллергоанамнез",
				value: "",
				onChange: () => {},
				placeholder: "Укажите аллергии",
				denialText: "Аллергии и нежелательные реакции со слов пациента не отмечены.",
			}),
		);
		assert.ok(
			emptyHtml.includes("Со слов пациента — нет"),
			"пустое поле анамнеза должно показывать кнопку быстрой вставки по умолчанию",
		);
		assert.ok(
			emptyHtml.includes('class="document-anamnesis-quick"'),
			"кнопка быстрой вставки должна рендериться с клиническим классом",
		);

		const filledHtml = renderToStaticMarkup(
			React.createElement(AnamnesisField, {
				label: "Аллергоанамнез",
				value: "Аллергия на артикаин",
				onChange: () => {},
				placeholder: "Укажите аллергии",
				denialText: "Аллергии и нежелательные реакции со слов пациента не отмечены.",
			}),
		);
		assert.equal(
			filledHtml.includes("Со слов пациента — нет"),
			false,
			"при заполненном поле кнопка отрицания должна скрываться",
		);
	});
});
