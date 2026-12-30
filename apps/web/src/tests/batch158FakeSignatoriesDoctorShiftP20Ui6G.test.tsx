/**
 * batch158FakeSignatoriesDoctorShiftP20Ui6G.test.tsx — 6G regression suite for Batch158:
 * - Item B: DoctorShiftDrawer, printableRosterSchedule, calculateChairUtilization never leak
 *   DEFAULT_CLINIC_STAFF / CLINIC_CABINETS_CATALOG outside demo showcase mode.
 * - Item D (Part 20 Timeless Runtime UI): telemetryTypes, SmartMicrophoneButton,
 *   copilotCatalogData, CopilotSettingsModelRouting dynamic providers.
 */

import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, it } from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { setRuntimeDemoMode } from "../lib/demoMode";
import { DoctorShiftDrawer } from "../components/schedule/roster/DoctorShiftDrawer";
import { generatePrintableRosterHtml } from "../components/schedule/roster/printableRosterSchedule";
import { calculateChairUtilization } from "../components/schedule/roster/rosterEngine/rosterChairUtilizationCalculator";
import {
	PRODUCTION_TELEMETRY,
	SHOWCASE_TELEMETRY,
} from "../components/copilot/telemetry/telemetryTypes";
import { SmartMicrophoneButton } from "../components/SmartMicrophoneButton";
import { inspectSpeechEngineHealth } from "../components/copilot/copilotCatalogData";
import {
	buildByokProviderOptions,
	CopilotSettingsModelRouting,
	formatByokProviderLabel,
} from "../components/copilot/settings/CopilotSettingsModelRouting";
import type { LiveModelManifestOption } from "../services/ai/modelManifestClient";

const noop = () => {};

describe("Batch158 — DoctorShift Demo Isolation & Part 20 Timeless Runtime UI (6G)", () => {
	beforeEach(() => {
		setRuntimeDemoMode(false);
	});

	afterEach(() => {
		setRuntimeDemoMode(false);
	});

	it("DoctorShiftDrawer does not leak DEFAULT_CLINIC_STAFF or CLINIC_CABINETS_CATALOG when empty in production mode", () => {
		const html = renderToStaticMarkup(
			<DoctorShiftDrawer
				editingShift={{
					id: "shift-prod-1",
					doctorId: "",
					cabinetId: "",
					chairId: "",
					dateIso: "2026-10-05",
					startTime: "09:00",
					endTime: "15:00",
				}}
				isNewShift={true}
				staffList={[]}
				cabinets={[]}
				weekStartDateIso="2026-10-05"
				onClose={noop}
				onChangeEditingShift={noop}
				onSaveShift={noop}
				onDeleteShift={noop}
			/>,
		);
		assert.equal(html.includes("Смирнов"), false, "Не должен утекать демо-врач Смирнов");
		assert.equal(html.includes("Волков"), false, "Не должен утекать демо-врач Волков");
		assert.equal(html.includes("Кузнецова"), false, "Не должен утекать демо-врач Кузнецова");
		assert.equal(html.includes("A-dec"), false, "Не должен утекать демо-кабинет с брендом A-dec");
		assert.equal(html.includes("KaVo"), false, "Не должен утекать демо-кабинет с брендом KaVo");
		assert.equal(html.includes("Planmeca"), false, "Не должен утекать демо-кабинет с брендом Planmeca");
		assert.ok(html.includes('data-testid="doctor-shift-drawer-empty-staff"'));
		assert.ok(html.includes('data-testid="doctor-shift-drawer-empty-cabinets"'));
		assert.ok(html.includes("В клинике пока нет врачей"));
		assert.ok(html.includes("В клинике пока нет кабинетов и кресел"));
	});

	it("DoctorShiftDrawer still exposes demo catalog when demo showcase mode is explicitly active", () => {
		setRuntimeDemoMode(true);
		const html = renderToStaticMarkup(
			<DoctorShiftDrawer
				editingShift={{
					id: "shift-demo-1",
					doctorId: "doc-smirnov",
					cabinetId: "cab-1",
					chairId: "chair-1a",
					dateIso: "2026-10-05",
					startTime: "09:00",
					endTime: "15:00",
				}}
				isNewShift={true}
				weekStartDateIso="2026-10-05"
				onClose={noop}
				onChangeEditingShift={noop}
				onSaveShift={noop}
				onDeleteShift={noop}
			/>,
		);
		assert.ok(html.includes("Смирнов Алексей Павлович"));
		assert.ok(html.includes("Кабинет 1 (Терапия и эндодонтия)"));
	});

	it("DoctorShiftDrawer formats unknown doctor roles cleanly without literal (undefined)", () => {
		const html = renderToStaticMarkup(
			<DoctorShiftDrawer
				editingShift={{
					id: "shift-role-1",
					doctorId: "doc-custom",
					cabinetId: "cab-custom",
					chairId: "chair-custom",
					dateIso: "2026-10-05",
					startTime: "09:00",
					endTime: "15:00",
				}}
				isNewShift={true}
				staffList={[
					{
						id: "doc-custom",
						fullName: "Тестовый Врач",
						shortName: "Врач Т.",
						role: "unknown_role" as "therapist",
						tabNumber: "1",
						isDoctor: true,
						isAssistant: false,
						weeklyHourLimit: 33,
						avatarColor: "#0f766e",
					},
				]}
				cabinets={[
					{
						id: "cab-custom",
						number: 1,
						name: "Кабинет 1",
						specialty: "Терапия",
						chairs: [{ id: "chair-custom", name: "Кресло 1", equipment: "" }],
					},
				]}
				weekStartDateIso="2026-10-05"
				onClose={noop}
				onChangeEditingShift={noop}
				onSaveShift={noop}
				onDeleteShift={noop}
			/>,
		);
		assert.ok(html.includes("Тестовый Врач"));
		assert.equal(html.includes("(undefined)"), false);
	});

	it("generatePrintableRosterHtml and calculateChairUtilization default to empty cabinets outside demo mode", () => {
		const html = generatePrintableRosterHtml([], "2026-10-05", "2026-10-11", "Клиника");
		assert.equal(html.includes("A-dec"), false);
		assert.equal(html.includes("KaVo"), false);
		assert.equal(html.includes("Dentsply Sirona"), false);

		const metrics = calculateChairUtilization([], [], "2026-10-05");
		assert.deepEqual(metrics, []);

		setRuntimeDemoMode(true);
		const demoMetrics = calculateChairUtilization([], [], "2026-10-05");
		assert.ok(demoMetrics.length >= 4);
	});

	it("Part 20: telemetryTypes removes hardcoded Gemini 2.5 Flash model badges", () => {
		assert.equal(PRODUCTION_TELEMETRY.modelBadge, "");
		assert.equal(SHOWCASE_TELEMETRY.modelBadge, "Профиль клиники");
		assert.equal(PRODUCTION_TELEMETRY.modelBadge.toLowerCase().includes("gemini"), false);
		assert.equal(SHOWCASE_TELEMETRY.modelBadge.toLowerCase().includes("gemini"), false);
	});

	it("Part 20: SmartMicrophoneButton uses neutral clinical title without Gemini Live VAD", () => {
		const html = renderToStaticMarkup(
			<SmartMicrophoneButton context="visit" onResult={noop} />,
		);
		assert.ok(html.includes('title="Голосовая диктовка"'));
		assert.ok(html.includes('aria-label="Голосовая диктовка"'));
		assert.equal(/Gemini|VAD|Whisper|Groq/i.test(html), false);
	});

	it("Part 20: inspectSpeechEngineHealth uses server providerLabel/providerId and neutral fallbacks", () => {
		const withoutLabel = inspectSpeechEngineHealth({
			serverTranscriptionEnabled: true,
			providers: [
				{
					providerId: "custom_stream",
					healthLevel: "ready",
					safeToUseInVisit: true,
					keyHealth: [{ available: true }],
				},
			],
		});
		assert.equal(withoutLabel.engine, "cloud_stt");
		assert.equal(withoutLabel.providerId, "custom_stream");
		assert.equal(withoutLabel.label, "Потоковая диктовка");

		const legacyHealth = inspectSpeechEngineHealth({
			health: { "groq:k1": { consecutiveFailures: 0, cooldownUntil: 0 } },
		});
		assert.equal(legacyHealth.engine, "cloud_stt");
		assert.equal(legacyHealth.providerId, "groq");
		assert.equal(legacyHealth.label, "Серверная транскрибация");
		assert.equal(/Groq|Whisper|Gemini/i.test(legacyHealth.label), false);

		const directAvail = inspectSpeechEngineHealth({
			serverTranscriptionCurrentlyAvailable: true,
			keyConfigured: true,
			activeProviderLabel: "Поток клиники",
		});
		assert.equal(directAvail.engine, "cloud_stt");
		assert.equal(directAvail.label, "Поток клиники");

		const directNoLabel = inspectSpeechEngineHealth({
			serverTranscriptionCurrentlyAvailable: true,
			keyConfigured: true,
		});
		assert.equal(directNoLabel.engine, "cloud_stt");
		assert.equal(directNoLabel.label, "Потоковая диктовка");
	});

	it("Part 20: CopilotSettingsModelRouting builds provider options dynamically from server models", () => {
		const serverModels: LiveModelManifestOption[] = [
			{ id: "yandexgpt-pro", provider: "yandexgpt", label: "YandexGPT Pro", note: "РФ", slot: "rf_chairside_fast" },
			{ id: "GigaChat-Max", provider: "gigachat", label: "GigaChat Max", note: "РФ", slot: "rf_clinical_vision" },
			{ id: "qwen/qwen-max", provider: "qwen", label: "Qwen Max", note: "", slot: "clinical_reasoning" },
			{ id: "or/model-1", provider: "openrouter", label: "OR Model 1", note: "", slot: "chairside_fast" },
			{ id: "future-x", provider: "future_ai", label: "Future X", note: "", slot: "future_slot" },
			{ id: "yandexgpt-lite", provider: "yandexgpt", label: "YandexGPT Lite", note: "", slot: "chairside_fast" },
		];
		const options = buildByokProviderOptions(serverModels, "yandexgpt");
		const values = options.map((o) => o.value);
		assert.ok(values.includes("yandexgpt"));
		assert.ok(values.includes("gigachat"));
		assert.ok(values.includes("qwen"));
		assert.ok(values.includes("openrouter"));
		assert.ok(values.includes("future_ai"));
		assert.equal(values.filter((v) => v === "yandexgpt").length, 1, "Без дублей провайдеров");
		assert.equal(values[values.length - 1], "custom", "custom всегда в конце");
		assert.equal(formatByokProviderLabel("yandexgpt"), "YandexGPT");
		assert.equal(formatByokProviderLabel("future_ai"), "future_ai");

		const yandexHtml = renderToStaticMarkup(
			<CopilotSettingsModelRouting
				modelRoutingMode="custom_byok"
				setModelRoutingMode={noop}
				byokProvider="yandexgpt"
				setByokProvider={noop}
				byokApiKey=""
				setByokApiKey={noop}
				byokModel="yandexgpt-pro"
				setByokModel={noop}
				initialModels={serverModels}
				skipRemoteFetch={true}
			/>,
		);
		assert.ok(yandexHtml.includes("YandexGPT"));
		assert.ok(yandexHtml.includes("YandexGPT Pro"));

		const futureHtml = renderToStaticMarkup(
			<CopilotSettingsModelRouting
				modelRoutingMode="custom_byok"
				setModelRoutingMode={noop}
				byokProvider="future_ai"
				setByokProvider={noop}
				byokApiKey=""
				setByokApiKey={noop}
				byokModel="future-x"
				setByokModel={noop}
				initialModels={serverModels}
				skipRemoteFetch={true}
			/>,
		);
		assert.ok(futureHtml.includes("future_ai"));
		assert.ok(futureHtml.includes("Future X"));
	});
});
