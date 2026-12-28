/**
 * clinicalAiPersonalizeDecomposition.test.tsx (6G Live SUT)
 */

import { afterEach, describe, it } from "node:test";
import assert from "node:assert/strict";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { hasDisabledButtonAttr } from "../../../tests/helpers/htmlButtonAssertions.js";

import { ClinicalAiPersonalizePanel } from "../../../ClinicalAiPersonalizePanel";
import { HttpResponseError } from "../../../lib/apiResponseHandler";
import {
	personalizePostVisitApi,
	personalizeTreatmentPlanApi,
} from "../../../services/doctorWorkbenchApi";
import {
	AiPersonalizeFooter,
	AiPersonalizePreview,
	AiProtocolPromptEditor,
	ClinicalAiPersonalizeModal,
	DoctorVoiceStyleCard,
	buildTreatmentPlanPayload,
	inferCareTopic,
	lineTotal,
	loadDoctorAiPersonalizeSettings,
	moneyLine,
	resetDoctorAiPersonalizeSettings,
	saveDoctorAiPersonalizeSettings,
	DEFAULT_DOCTOR_VOICE_SETTINGS,
	DEFAULT_PROMPT_SETTINGS,
	STANDARD_PROTOCOL_TEMPLATES,
} from "../index";

const originalFetch = globalThis.fetch;

afterEach(() => {
	globalThis.fetch = originalFetch;
});

describe("ClinicalAiPersonalizePanel Safe Decomposition (6G Live SUT)", () => {
	it("Gate 1 & Gate 2: moneyLine formatting, protocol templates, and doctor settings persistence behave deterministically", () => {
		assert.equal(moneyLine(5000), 5000);
		assert.equal(moneyLine(123.456), 123.46);
		assert.equal(moneyLine(-10), 0);
		assert.ok(STANDARD_PROTOCOL_TEMPLATES.length >= 3);

		const initial = loadDoctorAiPersonalizeSettings();
		assert.equal(initial.doctorVoice.tone, DEFAULT_DOCTOR_VOICE_SETTINGS.tone);

		saveDoctorAiPersonalizeSettings({
			doctorVoice: { ...DEFAULT_DOCTOR_VOICE_SETTINGS, highlightAllergies: false },
			promptSettings: DEFAULT_PROMPT_SETTINGS,
		});
		assert.equal(
			loadDoctorAiPersonalizeSettings().doctorVoice.highlightAllergies,
			DEFAULT_DOCTOR_VOICE_SETTINGS.highlightAllergies,
		);

		const reset = resetDoctorAiPersonalizeSettings();
		assert.equal(
			reset.doctorVoice.highlightAllergies,
			DEFAULT_DOCTOR_VOICE_SETTINGS.highlightAllergies,
		);
	});

	it("Gate 3 & Gate 5: renders empty state without patientId with canonical test-anchor and zero emojis", () => {
		const html = renderToStaticMarkup(
			<ClinicalAiPersonalizePanel patientId={null} />,
		);
		assert.ok(
			html.includes('data-testid="clinical-ai-personalize-panel"'),
			"Must include data-testid='clinical-ai-personalize-panel'",
		);
		assert.ok(html.includes("Пациенту простым языком"), "Must include heading");
		assert.ok(html.includes("Выберите пациента"), "Must prompt to select patient");
		const emojiRegex = /[\u{1F300}-\u{1F9FF}\u{2600}-\u{26FF}\u{2700}-\u{27BF}]/u;
		assert.equal(emojiRegex.test(html), false);
	});

	it("Gate 3: renders DoctorVoiceStyleCard with UI Kit controls and zero dev-jargon", () => {
		const html = renderToStaticMarkup(
			<DoctorVoiceStyleCard
				settings={DEFAULT_DOCTOR_VOICE_SETTINGS}
				onChange={() => {}}
			/>,
		);
		assert.ok(html.includes('data-testid="doctor-voice-style-card"'));
		assert.ok(html.includes('data-testid="conciseness-select"'));
		assert.ok(html.includes('data-testid="xray-detail-select"'));
		assert.ok(html.includes('data-testid="mkb10-mode-select"'));
		assert.ok(html.includes('data-testid="tone-select"'));
		assert.ok(html.includes('data-testid="highlight-allergies-checkbox"'));
		assert.ok(html.includes('data-testid="auto-complaints-checkbox"'));
		assert.equal(html.includes("Автономия врача"), false);
		assert.equal(html.includes("LLM"), false);
		assert.equal(html.includes("RAG"), false);
		assert.equal(html.includes("BiDi"), false);
	});

	it("Gate 3: renders AiProtocolPromptEditor collapsed by default and expands fine-tuning fields", () => {
		const collapsedHtml = renderToStaticMarkup(
			<AiProtocolPromptEditor
				promptSettings={DEFAULT_PROMPT_SETTINGS}
				onChange={() => {}}
			/>,
		);
		assert.ok(collapsedHtml.includes('data-testid="ai-protocol-prompt-editor"'));
		assert.ok(collapsedHtml.includes('data-testid="protocol-template-select"'));
		assert.ok(
			collapsedHtml.includes('data-testid="toggle-protocol-fine-tuning-btn"'),
		);
		assert.equal(collapsedHtml.includes("Редактор промптов"), false);
		assert.equal(collapsedHtml.includes("триггер"), false);

		const expandedHtml = renderToStaticMarkup(
			<AiProtocolPromptEditor
				promptSettings={DEFAULT_PROMPT_SETTINGS}
				onChange={() => {}}
				defaultExpanded={true}
			/>,
		);
		assert.ok(expandedHtml.includes('data-testid="system-instructions-textarea"'));
		assert.ok(expandedHtml.includes('data-testid="clinical-triggers-input"'));
		assert.ok(expandedHtml.includes('data-testid="custom-vocabulary-input"'));
		assert.ok(expandedHtml.includes("Терапия: Лечение кариеса"));
	});

	it("Gate 3: renders AiPersonalizePreview with DenteSegmented and zero hardcoded brands", () => {
		const html = renderToStaticMarkup(
			<AiPersonalizePreview
				doctorVoice={DEFAULT_DOCTOR_VOICE_SETTINGS}
				planResult={null}
				postResult={null}
				copied={null}
				onCopy={() => {}}
			/>,
		);
		assert.ok(html.includes('data-testid="ai-personalize-preview"'));
		assert.ok(html.includes('data-testid="preview-tab-case"'));
		assert.ok(html.includes("Пример записи"));
		assert.ok(html.includes("Зуб 2.6"));
		assert.equal(html.includes("Septanest"), false);
		assert.equal(html.includes("Filtek"), false);
		assert.equal(html.includes("OptiBond"), false);
	});

	it("Gate 3: renders AiPersonalizeFooter with non-blocking CTA and zero dev-jargon", () => {
		const html = renderToStaticMarkup(
			<AiPersonalizeFooter
				planLoading={false}
				postLoading={false}
				onRunPlan={() => {}}
				onRunPost={() => {}}
				onSaveSettings={() => {}}
				onResetSettings={() => {}}
				onClose={() => {}}
			/>,
		);
		assert.ok(html.includes('data-testid="ai-personalize-plan-btn"'));
		assert.ok(html.includes('data-testid="ai-personalize-post-btn"'));
		assert.ok(html.includes('data-testid="ai-cancel-style-btn"'));
		assert.ok(html.includes('data-testid="ai-save-style-btn"'));
		assert.ok(html.includes('data-testid="ai-reset-style-btn"'));

		const modalHtml = renderToStaticMarkup(
			<ClinicalAiPersonalizeModal
				open={true}
				onClose={() => {}}
				patientId="pat-1"
			/>,
		);
		assert.ok(modalHtml.includes('data-testid="clinical-ai-personalize-modal"'));
		assert.ok(modalHtml.includes("Пациенту простым языком"));
		assert.ok(modalHtml.includes("Отмена"));
		assert.ok(modalHtml.includes("Сохранить шаблон"));
		assert.ok(html.includes("Объяснить план пациенту"));
		assert.ok(html.includes("Памятка после приёма"));
		assert.ok(html.includes("Сохранить шаблон"));
		assert.ok(html.includes("Сбросить стиль"));
		assert.equal(hasDisabledButtonAttr(html), false);
		assert.equal(hasDisabledButtonAttr(modalHtml), false);
		assert.equal(html.includes("1 клик"), false);
		assert.equal(html.includes("<50мс"), false);
	});

	it("calculates lineTotal safely without multiplying negative or invalid quantities", () => {
		assert.equal(
			lineTotal({ unitPriceRub: 1000, quantity: 2, discountRub: 200 }),
			1800,
		);
		assert.equal(
			lineTotal({ unitPriceRub: 1000, quantity: 0, discountRub: 0 }),
			0,
		);
		assert.equal(
			lineTotal({ unitPriceRub: 1000, quantity: -1, discountRub: 0 }),
			0,
		);
		assert.equal(
			lineTotal({ unitPriceRub: 1000, quantity: 1.5, discountRub: 0 }),
			0,
		);
	});

	it("classifies post-visit care topics accurately from procedure descriptions", () => {
		assert.equal(
			inferCareTopic([], "Профессиональная гигиена и Air Flow"),
			"hygiene",
		);
		assert.equal(inferCareTopic([], "Сложное удаление зуба 3.8"), "extraction");
		assert.equal(
			inferCareTopic([], "Дентальная имплантация верхней челюсти"),
			"implantation",
		);
		assert.equal(
			inferCareTopic([], "Эндодонтическое лечение каналов"),
			"endo",
		);
		assert.equal(inferCareTopic([], "Неизвестная процедура"), "other");
	});

	it("builds compliant treatment plan payload and returns structured error when no procedures exist", () => {
		const payload = buildTreatmentPlanPayload({
			items: [
				{
					snapshotServiceName: "Лечение глубокого кариеса",
					toothCode: "1.6",
					unitPriceRub: 5000,
					quantity: 1,
					status: "planned",
				},
			],
			scenarios: [],
			complaint: "Боль от холодного",
			diagnosis: "К02.1 Кариес дентина",
			treatmentPlanText: null,
			doctorFullName: "Иванов И.И.",
		});

		assert.equal(
			"error" in payload,
			false,
			"Should not return error for valid items",
		);
		if ("error" in payload) {
			assert.fail("Unexpected error payload");
		}
		assert.equal(payload.clinicalReason, "Боль от холодного");
		assert.equal(payload.teethOrArea, "1.6");
		assert.equal(payload.estimatedTotalRub, 5000);

		const emptyPayload = buildTreatmentPlanPayload({
			items: [],
			scenarios: [],
			complaint: "",
			diagnosis: "",
			treatmentPlanText: null,
			doctorFullName: "Иванов И.И.",
		});
		assert.equal("error" in emptyPayload, true);
	});

	it("doctorWorkbenchApi sends Idempotency-Key and throws HttpResponseError on 500", async () => {
		let capturedHeaders: HeadersInit | undefined;
		globalThis.fetch = async (_input, init) => {
			capturedHeaders = init?.headers;
			return new Response(
				JSON.stringify({
					patientFriendlyExplanation: "Объяснение готово",
					patientHygieneAdvice: "Щадящая чистка",
				}),
				{ status: 200, headers: { "Content-Type": "application/json" } },
			);
		};

		const validPayload = buildTreatmentPlanPayload({
			items: [
				{
					snapshotServiceName: "Лечение кариеса",
					toothCode: "2.6",
					unitPriceRub: 4500,
					quantity: 1,
					status: "planned",
				},
			],
			scenarios: [],
			complaint: "Боль от холодного",
			diagnosis: "К02.1",
			treatmentPlanText: null,
			doctorFullName: "Смирнов А.П.",
		});
		if ("error" in validPayload) {
			assert.fail("Expected valid payload");
		}

		const okRes = await personalizeTreatmentPlanApi(validPayload);
		assert.equal(okRes.patientFriendlyExplanation, "Объяснение готово");
		const headerEntries = new Headers(capturedHeaders);
		const idempKey = headerEntries.get("Idempotency-Key");
		assert.ok(idempKey && idempKey.length >= 32, "Must attach UUIDv7 Idempotency-Key");

		globalThis.fetch = async () =>
			new Response(
				JSON.stringify({ message: "Сервер временно перегружен" }),
				{ status: 500, headers: { "Content-Type": "application/json" } },
			);

		await assert.rejects(
			() =>
				personalizePostVisitApi({
					careTopic: "filling",
					procedureName: "Пломба",
					toothOrArea: "2.6",
					doctorFullName: "Смирнов А.П.",
				}),
			(err: unknown) => {
				assert.ok(err instanceof HttpResponseError);
				assert.equal(err.status, 500);
				assert.ok(err.message.includes("Сервер временно перегружен"));
				return true;
			},
		);
	});
});
