/**
 * @file copilotTriEnvironmentSettings.test.tsx
 * @description Red Team Inquisitor Test Suite: Auto-Detection Runtime Environment,
 * 6 Logical Clinical Settings Categories (Intelligence, Trust & Autonomy, Doctor Persona, Voice & Privacy, Memory, Matrix),
 * Mandate 8b file limits, Mandate 8e doctor autonomy, and Mandate 8x clinical language (Zero COM Ports / Hardware Cargo Cult).
 */

import React from "react";
import { describe, it, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { renderToString } from "react-dom/server";

import {
	useCopilotStore,
	detectRuntimeEnvironment,
} from "../../../store/copilotStore";
import {
	ENVIRONMENT_CAPABILITIES_MATRIX,
} from "../copilotCatalogData";
import { CopilotSettingsModal } from "../CopilotSettingsModal";
import { CopilotSettingsCapabilitiesTable, renderCapabilityStatusBadge } from "../settings/CopilotSettingsCapabilitiesTable";
import { CopilotSettingsIntelligenceTab } from "../settings/CopilotSettingsIntelligenceTab";
import { CopilotSettingsTrustTab, TRUST_LEVELS } from "../settings/CopilotSettingsTrustTab";
import { CopilotSettingsPersonaTab, CLINICAL_PERSONA_PRESETS } from "../settings/CopilotSettingsPersonaTab";
import { CopilotSettingsVoicePrivacyTab } from "../settings/CopilotSettingsVoicePrivacyTab";
import { CopilotSettingsMemoryTab } from "../settings/CopilotSettingsMemoryTab";
import { CopilotThinkingIndicator, getClinicalThinkingPhase } from "../CopilotThinkingIndicator";
import { CopilotHistoryDrawer, getThreadDateCategory } from "../CopilotHistoryDrawer";
import { CopilotMemoryTab as CopilotMemoryMainTab, MEMORY_QUICK_PRESETS } from "../CopilotMemoryTab";
import { isoDateLabel } from "../../../utils/dateTimeUtils";

describe("Copilot Auto-Detection & Logical Settings (Zero Hardware Cargo Cult)", () => {
	beforeEach(() => {
		useCopilotStore.setState({
			settings: {
				...useCopilotStore.getState().settings,
				trustLevel: "balanced",
				provider: "gemini",
				model: "gemini-2.5-flash",
				modelRoutingMode: "server_managed",
				speedMode: "turbo",
				showThinkingProcess: true,
				temperature: 0.2,
				clinicalSpecialization: "therapy",
				diaryTemplate: "soap",
				customDoctorInstructions: "",
				granularPermissions: {
					autoApproveFileReads: true,
					autoApproveFileWrites: false,
					autoApproveClinicalMutations: true,
					autoApproveFinancialDrafts: true,
					autoApproveExternalSoftware: false,
				},
				runtimeMode: "web_browser",
				autoSaveDrafts: true,
				webSpeechSensitivity: "normal",
				maskPhiData: true,
				globalDictationHotkey: "F9",
				localDropzonePath: "C:\\Radiology\\Export",
				gloveModeTouchTarget: true,
				screenWakeLock: true,
				hapticFeedbackEnabled: true,
				autoMicOnAppointmentOpen: false,
			},
		});
	});

	it("1. detectRuntimeEnvironment() автоматически определяет среду без ручного выбора", () => {
		const env = detectRuntimeEnvironment();
		assert.equal(env, "web_browser");

		const store = useCopilotStore.getState();
		const refreshed = store.refreshRuntimeEnvironment();
		assert.equal(refreshed, "web_browser");
		assert.equal(useCopilotStore.getState().settings.runtimeMode, "web_browser");
	});

	it("2. copilotStore содержит параметры клинического интеллекта, доверия и голоса (БЕЗ COM-портов)", () => {
		const settings = useCopilotStore.getState().settings;

		// Интеллект и доверие
		assert.equal(settings.trustLevel, "balanced");
		assert.equal(typeof settings.temperature, "number");
		assert.equal(typeof settings.showThinkingProcess, "boolean");
		assert.equal(typeof settings.granularPermissions.autoApproveClinicalMutations, "boolean");

		// Клиническая персона
		assert.equal(settings.clinicalSpecialization, "therapy");
		assert.equal(settings.diaryTemplate, "soap");

		// Голос и приватность (152-ФЗ)
		assert.equal(typeof settings.autoSaveDrafts, "boolean");
		assert.ok(["high", "normal", "low"].includes(settings.webSpeechSensitivity));
		assert.equal(typeof settings.maskPhiData, "boolean");
		assert.equal(settings.globalDictationHotkey, "F9");

		// Ликвидация аппаратного карго-культа (Мандат 8e / Завет Создателя)
		assert.equal(Reflect.get(settings, "tomographyViewerApp"), undefined, "tomographyViewerApp обязан быть полностью удален из стора");
		assert.equal(Reflect.get(settings, "fiscalRegisterComPort"), undefined, "fiscalRegisterComPort обязан быть полностью удален из стора");
	});

	it("3. updateSettings корректно обновляет параметры доверия, температуры и персоны", () => {
		const store = useCopilotStore.getState();

		store.updateSettings({
			trustLevel: "autonomous",
			temperature: 0.1,
			clinicalSpecialization: "surgery",
			globalDictationHotkey: "F10",
		});

		const updated = useCopilotStore.getState().settings;
		assert.equal(updated.trustLevel, "autonomous");
		assert.equal(updated.temperature, 0.1);
		assert.equal(updated.clinicalSpecialization, "surgery");
		assert.equal(updated.globalDictationHotkey, "F10");
	});

	it("4. ENVIRONMENT_CAPABILITIES_MATRIX содержит честную клиническую раскладку возможностей", () => {
		assert.ok(ENVIRONMENT_CAPABILITIES_MATRIX.length >= 10, "Матрица обязана содержать не менее 10 ключевых возможностей");

		// Импорт DICOM: доступен во всех средах (дисковод, USB, локальный путь)
		const dicom = ENVIRONMENT_CAPABILITIES_MATRIX.find((c) => c.id === "dicom_import");
		assert.ok(dicom, "dicom_import обязан присутствовать в матрице");
		assert.equal(dicom?.web, "available");

		// Касса и сметы
		const kassa = ENVIRONMENT_CAPABILITIES_MATRIX.find((c) => c.id === "fiscal_kassa");
		assert.ok(kassa, "fiscal_kassa обязан присутствовать в матрице");
		assert.equal(kassa?.web, "available");

		// Дневники SOAP: доступны везде
		const diary = ENVIRONMENT_CAPABILITIES_MATRIX.find((c) => c.id === "emr_diary");
		assert.ok(diary);
		assert.equal(diary?.web, "available");
	});

	it("5. Мандат 8x: матрица возможностей не содержит номеров советских приказов и канцелярита", () => {
		for (const cap of ENVIRONMENT_CAPABILITIES_MATRIX) {
			assert.doesNotMatch(cap.name, /043\/у|804н|152-ФЗ|54-ФЗ/i, `Пункт ${cap.id} содержит запрещенный канцелярит в name`);
			assert.doesNotMatch(cap.description, /043\/у|804н|152-ФЗ|54-ФЗ/i, `Пункт ${cap.id} содержит запрещенный канцелярит в description`);
		}
	});

	it("6. renderCapabilityStatusBadge рендерит канонические бейджи возможностей", () => {
		const htmlAvail = renderToString(renderCapabilityStatusBadge("available"));
		assert.ok(htmlAvail.includes("Доступно"));
		assert.ok(htmlAvail.includes("var(--success-soft)") || htmlAvail.includes("var(--success)"));

		const htmlDesk = renderToString(renderCapabilityStatusBadge("desktop_required"));
		assert.ok(htmlDesk.includes("Требуется приложение для ПК"));
		assert.ok(htmlDesk.includes("var(--paper-soft)"));
	});

	it("7. CopilotSettingsModal скрывает папку КЛКТ в web_browser и показывает 3 спокойные клинические вкладки в desktop_native без дев-жаргона", () => {
		const webHtml = renderToString(
			<CopilotSettingsModal
				isOpen={true}
				embedded={true}
				onClose={() => {}}
			/>
		);

		assert.ok(webHtml.includes("Настройки ассистента"));
		assert.ok(webHtml.includes("Стиль и ответы"));
		assert.ok(webHtml.includes("Голос и микрофон"));
		assert.equal(webHtml.includes("Папка КЛКТ на ПК"), false, "Web-режим не должен показывать вкладку папки КЛКТ на ПК");

		const html = renderToString(
			<CopilotSettingsModal
				isOpen={true}
				embedded={true}
				runtimeModeOverride="desktop_native"
				onClose={() => {}}
			/>
		);

		assert.ok(html.includes("Настройки ассистента"));
		assert.ok(html.includes("Стиль и ответы"));
		assert.ok(html.includes("Голос и микрофон"));
		assert.ok(html.includes("Папка КЛКТ на ПК"));

		// Запрет дев-жаргона и ручного селектора сред!
		assert.ok(!html.includes("Текущая рабочая среда врача:"), "Ручной селектор сред обязан быть полностью удален!");
		assert.doesNotMatch(
			html,
			/Token Budget|Температура|BYOK|DICOM Dropzone|Матрица возможностей|Копайлот|Память ИИ|Auto-Approve|Браузер/i,
			"Дев-жаргон не должен попадать в видимый UI настроек ассистента",
		);
		assert.ok(!html.includes("Оборудование кабинета"), "Вкладка Оборудование кабинета обязана отсутствовать");

		// Мандат 8e: кнопка Сохранить настройки не заблокирована
		assert.ok(html.includes("Сохранить настройки"));
		assert.ok(!/<button\b[^>]*\sdisabled(?:=""|\s|>)/i.test(html.replace(/class="[^"]*"/g, "")), "Кнопки сохранения не должны блокироваться атрибутом disabled (Мандат 8e)");
	});

	it("8. CopilotSettingsVoicePrivacyTab рендерит настройки голоса, автосейва, горячей клавиши и opt-in обезличивания ПДн", () => {
		const defaultHtml = renderToString(
			<CopilotSettingsVoicePrivacyTab
				webSpeechSensitivity="normal"
				setSpeechSensitivity={() => {}}
				autoSaveDrafts={true}
				setAutoSaveDrafts={() => {}}
				maskPhiData={false}
				setMaskPhiData={() => {}}
				autoMicOnAppointmentOpen={false}
				setAutoMic={() => {}}
				globalDictationHotkey="F9"
				setGlobalHotkey={() => {}}
			/>
		);

		assert.ok(defaultHtml.includes("Голосовое управление и безопасность данных"));
		assert.ok(defaultHtml.includes("Чувствительность распознавания речи"));
		assert.ok(!defaultHtml.includes("Web Speech"));
		assert.ok(defaultHtml.includes("Автосохранение черновиков дневников приёма"));
		assert.ok(defaultHtml.includes("Обезличивать ФИО и телефоны перед отправкой (опционально)"));
		assert.ok(defaultHtml.includes("По умолчанию выключено"));
		assert.ok(defaultHtml.includes("Горячая клавиша быстрой диктовки"));
		assert.ok(defaultHtml.includes("F9"));

		const optInHtml = renderToString(
			<CopilotSettingsVoicePrivacyTab
				webSpeechSensitivity="normal"
				setSpeechSensitivity={() => {}}
				autoSaveDrafts={true}
				setAutoSaveDrafts={() => {}}
				maskPhiData={true}
				setMaskPhiData={() => {}}
				autoMicOnAppointmentOpen={false}
				setAutoMic={() => {}}
				globalDictationHotkey="F9"
				setGlobalHotkey={() => {}}
			/>
		);
		assert.ok(optInHtml.includes("Обезличивать ФИО и телефоны перед отправкой (опционально)"));
		assert.ok(optInHtml.includes("При включении ФИО и контакты заменяются кодом."));
	});

	it("9. CopilotSettingsTrustTab рендерит 3 уровня доверия и гранулярные чекбоксы", () => {
		const html = renderToString(
			<CopilotSettingsTrustTab
				trustLevel="balanced"
				setTrustLevel={() => {}}
				granularPermissions={{
					autoApproveFileReads: true,
					autoApproveFileWrites: false,
					autoApproveClinicalMutations: true,
					autoApproveFinancialDrafts: true,
					autoApproveExternalSoftware: false,
				}}
				setGranularPermissions={() => {}}
			/>
		);

		assert.ok(html.includes("Уровень самостоятельности ассистента"));
		assert.ok(html.includes("Максимальный контроль"));
		assert.ok(html.includes("Сбалансированный"));
		assert.ok(html.includes("Высокая автономия"));
		assert.ok(html.includes("Разрешённые действия без подтверждения"));
		assert.ok(html.includes("Разметка формулы и дневника приёма"));
	});

	it("10. CopilotSettingsPersonaTab рендерит 6 специализаций врача, шаблоны дневников и клинические пресеты", () => {
		const html = renderToString(
			<CopilotSettingsPersonaTab
				clinicalSpecialization="therapy"
				setClinicalSpecialization={() => {}}
				diaryTemplate="soap"
				setDiaryTemplate={() => {}}
				customInstructions=""
				setCustomInstructions={() => {}}
			/>
		);

		assert.ok(html.includes("Клинический профиль и стиль врача"));
		assert.ok(html.includes("Специализация врача"));
		assert.ok(html.includes("Терапевтическая стоматология"));
		assert.ok(html.includes("Формат дневника приёма"));
		assert.ok(html.includes("Индивидуальные рекомендации и стиль ведения записей"));
		assert.ok(html.includes("Микроскопист-эндодонтист"));
		assert.ok(html.includes("Хирург-имплантолог"));
		assert.ok(html.includes("Ортопед-гнатолог"));
		assert.ok(html.includes("Детский стоматолог"));
		assert.equal(CLINICAL_PERSONA_PRESETS.length, 6);
		const forbiddenBrandRe = /AH\s*Plus|Каласепт|Harmonize|Estelite|Амоксиклав|Damon|Twinky\s*Star|NuSmile|Vector|Gracey|E\.max|Ультракаин/i;
		for (const preset of CLINICAL_PERSONA_PRESETS) {
			assert.doesNotMatch(
				preset.text,
				forbiddenBrandRe,
				`В пресете "${preset.label}" найден коммерческий бренд: ${preset.text}`,
			);
			assert.ok(preset.text.trim().length > 40, `Пресет "${preset.label}" не должен быть пустым`);
		}
	});

	it("11. CopilotSettingsIntelligenceTab рендерит глубину ответа без дев-жаргона (Температура/Token Budget/CoT)", () => {
		const html = renderToString(
			<CopilotSettingsIntelligenceTab
				speedMode="turbo"
				setSpeedMode={() => {}}
				showThinkingProcess={true}
				setShowThinkingProcess={() => {}}
			/>
		);

		assert.ok(html.includes("Глубина клинического ответа"));
		assert.ok(html.includes("Быстрый режим"));
		assert.ok(html.includes("Консилиум"));
		assert.doesNotMatch(html, /(300мс|Турбо|CoT|Температура|Token Budget|BYOK)/i);
	});

	it("12. Матрица возможностей ENVIRONMENT_CAPABILITIES_MATRIX и настройки showTypingAnimation/localDropzonePath корректно инициализируются", () => {
		assert.ok(ENVIRONMENT_CAPABILITIES_MATRIX.length >= 4, "Матрица возможностей должна содержать строки");
		for (const row of ENVIRONMENT_CAPABILITIES_MATRIX) {
			assert.ok(row.name.trim().length > 0, "Название возможности не должно быть пустым");
			assert.doesNotMatch(row.name, /COM-порт|RS-232/i, "В матрице не должно быть карго-культа COM-портов");
		}
		const state = useCopilotStore.getState();
		assert.equal(typeof state.settings.showTypingAnimation, "boolean");
		assert.equal(typeof state.settings.localDropzonePath, "string");
	});

	it("13. Мандат 8d pt 7 & 8x: строго 0 cartoon emojis и 0 бюрократических кодов в отрендеренных вкладках настроек", () => {
		const emojiRegex = /[\u{1F300}-\u{1F9FF}\u{2600}-\u{26FF}\u{2700}-\u{27BF}]/u;
		const renderedTabs = [
			renderToString(
				<CopilotSettingsIntelligenceTab
					modelRoutingMode="server_managed" setModelRoutingMode={() => {}}
					byokProvider="gemini" setByokProvider={() => {}}
					byokApiKey="" setByokApiKey={() => {}}
					byokModel="gemini-2.5-flash" setByokModel={() => {}}
					speedMode="turbo" setSpeedMode={() => {}}
					showThinkingProcess={true} setShowThinkingProcess={() => {}}
					temperature={0.2} setTemperature={() => {}}
				/>,
			),
			renderToString(
				<CopilotSettingsTrustTab trustLevel="balanced" setTrustLevel={() => {}} />,
			),
			renderToString(
				<CopilotSettingsPersonaTab
					clinicalSpecialization="therapist" setClinicalSpecialization={() => {}}
					diaryTemplate="standard" setDiaryTemplate={() => {}}
					customInstructions="" setCustomInstructions={() => {}}
				/>,
			),
			renderToString(
				<CopilotSettingsVoicePrivacyTab
					speechEngine="gemini_live" setSpeechEngine={() => {}}
					webSpeechSensitivity="normal" setSpeechSensitivity={() => {}}
					autoSaveDrafts={true} setAutoSaveDrafts={() => {}}
					maskPhiData={true} setMaskPhiData={() => {}}
					autoMicOnAppointmentOpen={false} setAutoMic={() => {}}
					globalDictationHotkey="F9" setGlobalHotkey={() => {}}
					localDropzonePath="C:\\Radiology\\Export" setLocalDropzonePath={() => {}}
				/>,
			),
			renderToString(<CopilotSettingsMemoryTab onOpenFullMemory={() => {}} />),
			renderToString(<CopilotSettingsCapabilitiesTable runtimeMode="web_browser" />),
		];
		for (const html of renderedTabs) {
			assert.equal(emojiRegex.test(html), false, "В отрендеренной вкладке настроек обнаружен запрещенный cartoon emoji");
			assert.doesNotMatch(html, /043\/у|804н|54-ФЗ/i, "В UI настроек не должно быть сырых кодов приказов");
		}
	});

	it("14. CopilotSettingsGranularPermissions содержит 5-е разрешение для внешнего ПО рентген-диагностики", () => {
		const html = renderToString(
			<CopilotSettingsTrustTab
				trustLevel="balanced"
				setTrustLevel={() => {}}
				granularPermissions={{
					autoApproveFileReads: true,
					autoApproveFileWrites: false,
					autoApproveClinicalMutations: true,
					autoApproveFinancialDrafts: true,
					autoApproveExternalSoftware: true,
				}}
				setGranularPermissions={() => {}}
			/>
		);

		assert.ok(html.includes("Запуск внешнего ПО рентген-диагностики"));
		assert.doesNotMatch(html, /romexis|ez3d/i);
	});

	it("15. CopilotSettingsIntelligenceTab не протекает внутренними настройками лимита токенов в видимый UI", () => {
		const html = renderToString(
			<CopilotSettingsIntelligenceTab
				speedMode="turbo"
				setSpeedMode={() => {}}
				showThinkingProcess={true}
				setShowThinkingProcess={() => {}}
				contextLimitTokens={32768}
				setContextLimitTokens={() => {}}
			/>
		);

		assert.equal(html.includes("Token Budget"), false);
		assert.equal(html.includes("128k"), false);
	});

	it("16. CopilotThinkingIndicator отображает честный прогресс без фейковых таймерных фаз", () => {
		assert.equal(getClinicalThinkingPhase(0.5), "Анализирую запрос и контекст экрана...");
		assert.equal(getClinicalThinkingPhase(2.0), "Анализирую запрос и контекст экрана...");
		assert.equal(getClinicalThinkingPhase(3.5), "Анализирую запрос и контекст экрана...");
		assert.equal(
			getClinicalThinkingPhase(0.5, false, null, null, "Анализ зуба 36: кариес дентина K02.1"),
			"Анализ зуба 36: кариес дентина K02.1",
		);

		const html = renderToString(
			<CopilotThinkingIndicator
				isThinking={true}
				thoughtProcess="Анализ зуба 36: кариес дентина K02.1. Рекомендована нанокомпозитная реставрация."
			/>
		);

		assert.ok(html.includes("Мышление модели"));
		assert.ok(html.includes("K02.1"));
		assert.equal(html.includes("animate-spin"), false);
	});

	it("17. getThreadDateCategory и CopilotHistoryDrawer группируют треды по датам", () => {
		const now = new Date();
		const yesterday = new Date(now.getTime() - 24 * 60 * 60 * 1000);
		const older = new Date(now.getTime() - 72 * 60 * 60 * 1000);

		assert.equal(getThreadDateCategory({ id: "1", title: "Тест", createdAt: now.toISOString(), updatedAt: "12:00" }), "today");
		assert.equal(getThreadDateCategory({ id: "2", title: "Тест", createdAt: yesterday.toISOString(), updatedAt: "вчера 15:30" }), "yesterday");
		assert.equal(getThreadDateCategory({ id: "3", title: "Тест", createdAt: older.toISOString(), updatedAt: "22.10.2024" }), "earlier");

		const html = renderToString(
			<CopilotHistoryDrawer
				isOpen={true}
				onClose={() => {}}
				onSelectThread={() => {}}
			/>
		);

		assert.ok(html.includes("История диалогов"));
		assert.ok(html.includes("Очистить"));
	});

	it("18. CopilotMemoryMainTab отображает клинические пресеты, категорию диагнозов и сброс", () => {
		assert.ok(MEMORY_QUICK_PRESETS.length >= 4);
		const hasDiagnosis = MEMORY_QUICK_PRESETS.some((p) => p.category === "diagnosis");
		assert.ok(hasDiagnosis, "MEMORY_QUICK_PRESETS обязан содержать пресет категории diagnosis");

		const html = renderToString(
			<CopilotMemoryMainTab />
		);

		assert.ok(html.includes("Клинические заметки и правила"));
		assert.ok(html.includes("Быстрые пресеты"));
		assert.ok(html.includes("Диагнозы"));
	});

	it("19. Локальная группировка дат в CopilotHistoryDrawer не смещается на границе UTC-суток и embedded-режим не плодит оверлей", () => {
		const now = new Date();
		const localTodayMidday = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 0, 5, 0);
		assert.equal(
			getThreadDateCategory({ id: "tz-1", title: "Ночной приём", createdAt: localTodayMidday.toISOString() }),
			"today",
			"Локальные 00:05 сегодняшнего дня обязаны относиться к категории today независимо от UTC-сдвига",
		);

		const embeddedSettingsHtml = renderToString(
			<CopilotSettingsModal isOpen={true} embedded={true} onClose={() => {}} />,
		);
		assert.ok(embeddedSettingsHtml.includes('data-testid="copilot-settings-modal"'));
		assert.equal(embeddedSettingsHtml.includes("backdrop-blur-sm"), false, "Embedded настройки не должны иметь backdrop-оверлей");

		const embeddedHistoryHtml = renderToString(
			<CopilotHistoryDrawer isOpen={true} embedded={true} onClose={() => {}} onSelectThread={() => {}} />,
		);
		assert.ok(embeddedHistoryHtml.includes('data-testid="copilot-history-drawer"'));
		assert.equal(embeddedHistoryHtml.includes("backdrop-blur-sm"), false, "Embedded история не должна иметь backdrop-оверлей");
	});

	it("20. Мандат 8d pt 7 & 8x: строго 0 cartoon emojis и 0 кодов приказов в индикаторе, истории и памяти", () => {
		const emojiRegex = /[\u{1F300}-\u{1F9FF}\u{2600}-\u{26FF}\u{2700}-\u{27BF}]/u;
		const htmlSamples = [
			renderToString(<CopilotThinkingIndicator isThinking={true} thoughtProcess="Проверка зуба 36" />),
			renderToString(<CopilotHistoryDrawer isOpen={true} onClose={() => {}} onSelectThread={() => {}} />),
			renderToString(<CopilotMemoryMainTab />),
		];
		for (const html of htmlSamples) {
			assert.equal(emojiRegex.test(html), false, "Обнаружен запрещенный cartoon emoji в отрендеренном компоненте");
			assert.doesNotMatch(html, /043\/у|804н|54-ФЗ/i, "В UI не должно быть сырых кодов приказов");
		}
	});

	it("21. CopilotSettingsMemoryTab & CopilotMemoryTab use concise placeholder and isoDateLabel formats 2026-10-15 -> 15.10.2026", () => {
		assert.equal(isoDateLabel("2026-10-15"), "15.10.2026");
		assert.equal(isoDateLabel("2026-10-15T12:00:00Z"), "15.10.2026");
		assert.equal(isoDateLabel(""), "");

		const settingsHtml = renderToString(<CopilotSettingsMemoryTab />);
		assert.ok(settingsHtml.includes('placeholder="Например: композит и адгезив"'));
		assert.equal(settingsHtml.includes("композит и адгезив для жевательной группы"), false);
		assert.equal(settingsHtml.includes("2026-10-15"), false);

		const mainHtml = renderToString(<CopilotMemoryMainTab />);
		assert.equal(mainHtml.includes("AH Plus"), false, "Memory preset must avoid commercial brand AH Plus");
		assert.equal(mainHtml.includes("ProTaper"), false, "Memory preset must avoid commercial brand ProTaper");
		assert.equal(mainHtml.includes("2026-10-15"), false);
	});
});
