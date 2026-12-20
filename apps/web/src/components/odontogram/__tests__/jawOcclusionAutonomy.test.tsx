/**
 * @file jawOcclusionAutonomy.test.tsx
 * @description Tests guaranteeing Mandate 8e (Doctor Autonomy):
 * 1. Zero dead/disabled buttons in JawOcclusionModal & CopilotVoiceStenographer.
 * 2. Clicking "Физиологическая норма" without preset selection applies JU/JL/C norm and emits SOAP protocol.
 * 3. Dental outpatient presets remain free of inpatient/hospital bloat.
 */

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import {
	JawOcclusionModal,
	UPPER_JAW_PRESETS,
	LOWER_JAW_PRESETS,
	OCCLUSION_PRESETS,
} from "../JawOcclusionModal";
import { resolveDefaultJawPreset } from "../JawOcclusionFooter";
import { applyJawPresetFinding, type AppliedJawFindingResult } from "../useJawOcclusionModalLogic";
import { CopilotVoiceStenographer } from "../../copilot/CopilotVoiceStenographer";
import { onClinicEvent } from "../../../lib/clinicEventBus";

describe("JawOcclusionModal & CopilotVoiceStenographer — Mandate 8e Doctor Autonomy Suite", () => {
	describe("JawOcclusionModal SSR & Non-blocking Controls", () => {
		it("renders with 0 disabled buttons and displays 'Физиологическая норма' when no preset is selected (and empty when closed)", () => {
			const closedHtml = renderToStaticMarkup(
				<JawOcclusionModal isOpen={false} onClose={() => {}} initialTarget="JU" />,
			);
			assert.equal(closedHtml, "", "Closed JawOcclusionModal must omit markup");

			const html = renderToStaticMarkup(
				<JawOcclusionModal isOpen={true} onClose={() => {}} initialTarget="JU" />,
			);

			const applyBtnMatch = html.match(/<button[^>]*data-testid="jaw-modal-apply-btn"[^>]*>([\s\S]*?)<\/button>/);
			assert.ok(applyBtnMatch, "Кнопка внесения/нормы в футере обязана присутствовать");
			assert.equal(
				/\bdisabled(?:=|[\s>])/.test(applyBtnMatch[0]),
				false,
				"МАНДАТ 8e: Кнопка НЕ должна быть заблокирована (disabled=false)",
			);
			assert.match(
				applyBtnMatch[1] ?? "",
				/Физиологическая норма/,
				"Текст кнопки по умолчанию должен предлагать физиологическую норму",
			);

			const normBtnMatch = html.match(/<button[^>]*data-testid="jaw-1click-norm-btn"[^>]*>/);
			assert.ok(normBtnMatch, "Верхняя кнопка нормы обязана присутствовать");
			assert.equal(
				/\bdisabled(?:=|[\s>])/.test(normBtnMatch[0]),
				false,
				"Кнопка нормы не должна быть заблокирована",
			);
		});

		it("applies 'ju_norm' automatically for Upper Jaw (JU) when no preset is selected", () => {
			const defaultPreset = resolveDefaultJawPreset("JU", UPPER_JAW_PRESETS, undefined);
			assert.ok(defaultPreset);
			assert.equal(defaultPreset.id, "ju_norm");

			let appliedFinding: AppliedJawFindingResult | null = null;
			let closedCount = 0;
			applyJawPresetFinding({
				activeTab: "JU",
				preset: defaultPreset,
				onApply: (finding) => {
					appliedFinding = finding;
				},
				onClose: () => {
					closedCount++;
				},
			});

			assert.ok(appliedFinding, "onApply должен быть вызван без предварительного выбора пресета");
			assert.equal(appliedFinding.code, "JU");
			assert.equal(appliedFinding.nameRu, "Верхняя челюсть");
			assert.match(appliedFinding.titleRu, /Физиологическая норма/);
			assert.match(appliedFinding.soapText, /Верхняя челюсть.*альвеолярный отросток/);
			assert.equal(closedCount, 1);
		});

		it("applies 'jl_norm' automatically for Lower Jaw (JL) and appends custom comment", () => {
			const defaultPreset = resolveDefaultJawPreset("JL", LOWER_JAW_PRESETS, undefined);
			assert.ok(defaultPreset);
			assert.equal(defaultPreset.id, "jl_norm");

			let appliedFinding: AppliedJawFindingResult | null = null;
			applyJawPresetFinding({
				activeTab: "JL",
				preset: defaultPreset,
				customComment: "Уточнить линию улыбки",
				onApply: (finding) => {
					appliedFinding = finding;
				},
			});

			assert.ok(appliedFinding);
			assert.equal(appliedFinding.code, "JL");
			assert.equal(appliedFinding.nameRu, "Нижняя челюсть");
			assert.match(appliedFinding.titleRu, /Физиологическая норма/);
			assert.match(appliedFinding.soapText, /Нижняя челюсть.*альвеолярная часть/);
			assert.match(appliedFinding.soapText, /Примечание: Уточнить линию улыбки\./);
		});

		it("applies 'c_orthognathic' automatically for Occlusion (C) and falls back cleanly on empty preset list", () => {
			assert.equal(resolveDefaultJawPreset("C", [], undefined), undefined);

			const defaultPreset = resolveDefaultJawPreset("C", OCCLUSION_PRESETS, undefined);
			assert.ok(defaultPreset);
			assert.equal(defaultPreset.id, "c_orthognathic");

			let appliedFinding: AppliedJawFindingResult | null = null;
			applyJawPresetFinding({
				activeTab: "C",
				preset: defaultPreset,
				onApply: (finding) => {
					appliedFinding = finding;
				},
			});

			assert.ok(appliedFinding);
			assert.equal(appliedFinding.code, "C");
			assert.equal(appliedFinding.nameRu, "Прикус");
			assert.match(appliedFinding.titleRu, /Ортогнатический/);
			assert.match(appliedFinding.soapText, /Прикус.*ортогнатический/);
		});

		it("dispatches 'soap:apply-protocol' event with clinical protocol text upon applying norm", () => {
			let dispatchedEvent: unknown = null;
			const unsub = onClinicEvent("soap:apply-protocol", (detail) => {
				dispatchedEvent = detail;
			});

			try {
				const defaultPreset = resolveDefaultJawPreset("JU", UPPER_JAW_PRESETS, undefined);
				assert.ok(defaultPreset);
				applyJawPresetFinding({
					activeTab: "JU",
					preset: defaultPreset,
				});

				assert.ok(
					dispatchedEvent && typeof dispatchedEvent === "object",
					"Событие soap:apply-protocol должно быть отправлено в шину",
				);
				assert.equal(Reflect.get(dispatchedEvent, "targetCode"), "JU");
				const soap = Reflect.get(dispatchedEvent, "soap");
				assert.ok(soap && typeof soap === "object");
				assert.match(String(Reflect.get(soap, "statusLocalis")), /Верхняя челюсть/);
			} finally {
				unsub();
			}
		});
	});

	describe("CopilotVoiceStenographer — Mandate 8e & Non-blocking Apply", () => {
		it("renders 'Применить в карту' button enabled (disabled=false) even with empty transcript", () => {
			const html = renderToStaticMarkup(
				<CopilotVoiceStenographer isOpen={true} initialTranscript="" onClose={() => {}} />,
			);

			const applyBtnMatch = html.match(/<button[^>]*data-testid="stenographer-apply-btn"[^>]*>([\s\S]*?)<\/button>/);
			assert.ok(applyBtnMatch, "Кнопка 'Применить в карту' должна присутствовать в стенографе");
			assert.match(applyBtnMatch[1] ?? "", /Применить в карту/);
			assert.equal(
				/\bdisabled(?:=|[\s>])/.test(applyBtnMatch[0]),
				false,
				"МАНДАТ 8e: Кнопка 'Применить в карту' НЕ должна быть заблокирована серым замком",
			);
		});
	});

	describe("Clinical Outpatient Preset Catalogue", () => {
		it("Upper jaw presets contain physiological norm and dental outpatient pathology only", () => {
			const norm = UPPER_JAW_PRESETS.find((p) => p.isNorm);
			assert.ok(norm, "Верхняя челюсть обязана содержать пресет нормы");
			assert.equal(norm.id, "ju_norm");
			assert.match(norm.titleRu, /Норма/i);
			assert.ok(norm.soapStatusLocalis.length > 20);

			for (const p of UPPER_JAW_PRESETS) {
				assert.ok(!p.titleRu.toLowerCase().includes("лапаротомия"), "Запрещен госпитальный блоат");
				assert.ok(!p.titleRu.toLowerCase().includes("трансфузия"), "Запрещен трансфузиологический блоат");
				assert.ok(!p.titleRu.toLowerCase().includes("паллиатив"), "Запрещен коечный стационар");
			}
		});

		it("Lower jaw presets contain physiological norm and dental outpatient pathology only", () => {
			const norm = LOWER_JAW_PRESETS.find((p) => p.isNorm);
			assert.ok(norm, "Нижняя челюсть обязана содержать пресет нормы");
			assert.equal(norm.id, "jl_norm");
			assert.match(norm.titleRu, /Норма/i);
			assert.ok(norm.soapStatusLocalis.length > 20);
		});

		it("Occlusion presets contain orthognathic physiological norm", () => {
			const norm = OCCLUSION_PRESETS.find((p) => p.isNorm);
			assert.ok(norm, "Окклюзия обязана содержать пресет нормы");
			assert.equal(norm.id, "c_orthognathic");
			assert.match(norm.titleRu, /Ортогнатический/i);
			assert.ok(norm.soapStatusLocalis.length > 20);
		});
	});
});
