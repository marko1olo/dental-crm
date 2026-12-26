import assert from "node:assert/strict";
import { describe, it } from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { MedicalRecordStudioModal } from "../../emr/MedicalRecordStudioModal";
import { RecordHeaderMoreMenu } from "../../emr/record/RecordHeaderMoreMenu";
import { ImplantActionButtons } from "../../radiology/mpr/workspaces/modules/implant/ImplantActionButtons";
import { ImplantRidgeMorphometryCard } from "../../radiology/mpr/workspaces/modules/implant/ImplantRidgeMorphometryCard";
import { AudioControlsCard } from "../../settings/hardware/audio/AudioControlsCard";
import { AudioHeaderAndTelemetry } from "../../settings/hardware/audio/AudioHeaderAndTelemetry";
import { AudioSignalsMatrix } from "../../settings/hardware/audio/AudioSignalsMatrix";
import { DoctorForm043TemplatesSection } from "../../settings/doctor/DoctorForm043TemplatesSection";
import { DoctorDiaryPlaygroundBar } from "../../settings/doctor/templates/DoctorDiaryPlaygroundBar";
import { DoctorDiaryTemplateChips } from "../../settings/doctor/templates/DoctorDiaryTemplateChips";
import { DoctorMaterialsSearchHeader } from "../../settings/doctor/materials/DoctorMaterialsSearchHeader";
import { STATUTORY_DIARY_TEMPLATES } from "../../settings/doctor/statutoryDiaryTemplates";
import { DoctorMaterialsCatalogSection } from "../../settings/doctor/DoctorMaterialsCatalogSection";
import { DoctorMaterialsGrid } from "../../settings/doctor/materials/DoctorMaterialsGrid";
import { DoctorMaterialsLiveSnippetCard } from "../../settings/doctor/materials/DoctorMaterialsLiveSnippetCard";
import { VisitRecommendationsSection } from "../../visit/summaryModal/VisitRecommendationsSection";

describe("Red Team Inquisition: Human Clinical Language (Part 3: Protocols, Templates, Imaging)", () => {
	it("11. MedicalRecordStudioModal renders clinical Russian UI without bureaucratic 'Форма 043/у'", () => {
		const prevDoc = (globalThis as { document?: unknown }).document;
		(globalThis as { document?: unknown }).document = undefined;
		let html = "";
		try {
			html = renderToStaticMarkup(
				React.createElement(MedicalRecordStudioModal, {
					isOpen: true,
					onClose: () => {},
				}),
			);
		} finally {
			(globalThis as { document?: unknown }).document = prevDoc;
		}
		assert.equal(html.includes("Форма 043/у"), false);
		assert.equal(html.includes("(Subjective)"), false);
		assert.equal(html.includes("(Status localis)"), false);
		assert.ok(html.includes("Обзор и печать A4"));
		assert.ok(html.includes("1. Паспортная часть"));
		assert.ok(html.includes("4. Дневники визитов"));
	});

	it("12. Doctor Templates & Materials Catalog render human labels without 043/у bloat", () => {
		const tplHtml = renderToStaticMarkup(
			React.createElement(DoctorForm043TemplatesSection),
		);
		assert.equal(tplHtml.includes("Тестовый диагноз МКБ-10:"), false);
		assert.equal(tplHtml.includes("Умная подстановка тегов"), false);
		assert.ok(tplHtml.includes("Пример диагноза"));
		assert.ok(tplHtml.includes('value="K02.1 Кариес дентина"'), "Must use Latin K02.1, not Cyrillic К02.1");
		assert.equal(tplHtml.includes("К02.1"), false, "Must not contain Cyrillic К in ICD-10 code");
		assert.equal(/OptiBond|Estelite|Ultra-Etch|Ультракаин|Септанест|Sanctuary|Tor VM|Nic Tone|AirFlow/i.test(tplHtml), false, "Live diary preview must not render commercial brands");
		assert.equal(tplHtml.includes("Жалобы: Жалобы"), false, "Must not duplicate Жалобы: prefix in preview");
		assert.equal(tplHtml.includes("гелем травильный гель"), false, "Must not produce tautology 'гелем травильный гель'");
		assert.equal(tplHtml.includes("материалом светоотверждаемый композит"), false, "Must not produce broken case 'материалом светоотверждаемый композит'");
		assert.equal(tplHtml.includes("[зуб]"), false, "Preview should render sample tooth example instead of raw [зуб]");
		for (const tpl of STATUTORY_DIARY_TEMPLATES) {
			assert.equal(/^Жалобы/i.test(tpl.complaintTemplate), false, `Template ${tpl.id} must not repeat 'Жалобы' prefix`);
			assert.equal(tpl.treatmentTemplate.includes("Изоляция ретрактором:"), false, `Template ${tpl.id} must use neutral 'Изоляция:'`);
			assert.equal(tpl.treatmentTemplate.includes("Пломбирование материалом"), false, `Template ${tpl.id} must use neutral 'Пломбирование:'`);
			assert.equal(tpl.treatmentTemplate.includes("35 Н·см"), false, `Template ${tpl.id} must not hardcode phantom torque 35 Н·см`);
		}
		assert.equal(tplHtml.includes("dnt-cc-btn--primary"), false, "Template selector chips must not render primary CTA");

		const audioHtml = renderToStaticMarkup(
			React.createElement(AudioHeaderAndTelemetry, { soundEnabled: true, volume: 0.7 }),
		);
		assert.equal(audioHtml.includes("0 KB Памяти"), false);
		assert.equal(audioHtml.includes("DSP Активен"), false);
		assert.equal(audioHtml.includes("4.5–6 кГц"), false);
		assert.ok(audioHtml.includes("Громкость 70%"));

		const audioMatrixHtml = renderToStaticMarkup(
			React.createElement(AudioSignalsMatrix, { activeSignal: null, onTestSignal: () => {} }),
		);
		assert.equal(/ADSR|0 ms|Готов к синтезу|GS1 DataMatrix|ОФД|в памяти браузера|шелест|мс/i.test(audioMatrixHtml), false);
		assert.ok(audioMatrixHtml.includes("Короткие звуки интерфейса"));
		assert.ok(audioMatrixHtml.includes("Готов"));

		const audioControlsHtml = renderToStaticMarkup(
			React.createElement(AudioControlsCard, {
				soundEnabled: true,
				volume: 0.7,
				hapticsEnabled: false,
				lastSignal: null,
				activeSignal: null,
				onToggleSound: () => {},
				onVolumeChange: () => {},
				onToggleHaptics: () => {},
			}),
		);
		assert.equal(audioControlsHtml.includes("Монитор аудио-сигналов в режиме ожидания событий"), false);
		assert.ok(audioControlsHtml.includes("Сигналы включены, событий пока нет"));

		const playgroundHtml = renderToStaticMarkup(
			React.createElement(DoctorDiaryPlaygroundBar, {
				testTooth: "16",
				onToothChange: () => {},
				testDiagnosis: "K02.1 Кариес дентина",
				onDiagnosisChange: () => {},
				activeSpecialtyFilter: "all",
				onSpecialtyFilterChange: () => {},
			}),
		);
		assert.equal(playgroundHtml.includes('aria-pressed="true"'), true);
		assert.equal(playgroundHtml.includes("dnt-cc-btn--primary"), false, "Selected preset tooth must not render primary CTA");
		assert.equal(playgroundHtml.includes("bg-[var(--primary)] text-white"), false);
		assert.ok(playgroundHtml.includes("flex-wrap"), "Preset teeth row must wrap on 390px mobile");

		const chipsHtml = renderToStaticMarkup(
			React.createElement(DoctorDiaryTemplateChips, {
				templates: STATUTORY_DIARY_TEMPLATES,
				selectedTemplateId: "caries_restoration",
				onSelectTemplate: () => {},
			}),
		);
		assert.equal(chipsHtml.includes("dnt-cc-btn--primary"), false, "Selected template chip must use secondary style");
		assert.ok(chipsHtml.includes("whitespace-normal"), "Template chips must wrap cleanly on mobile without ellipsis");

		const matHeaderHtml = renderToStaticMarkup(
			React.createElement(DoctorMaterialsSearchHeader, { searchQuery: "", onSearchChange: () => {} }),
		);
		assert.equal(/Filtek|Asteria|Kerr/i.test(matHeaderHtml), false);
		assert.equal(matHeaderHtml.includes("90% рынка"), false, "Header must not contain marketing '90% рынка'");
		assert.ok(matHeaderHtml.includes("Клинические материалы и изоляция"));
		assert.ok(matHeaderHtml.includes('placeholder="Поиск материала"'));

		const matGridHtml = renderToStaticMarkup(
			React.createElement(DoctorMaterialsGrid, {
				materials: [
					{
						id: "ultra_etch",
						key: "ultra_etch",
						name: "Травильный гель 35% (тиксотропный)",
						title: "Травильный гель 35%",
						manufacturer: "США",
						description: "Описание материала",
						popularityRank: 1,
						isFavoriteDefault: true,
						category: "Тиксотропный 35%",
					},
				],
				isSelected: () => true,
				onSelect: () => {},
			}),
		);
		assert.ok(matGridHtml.includes("whitespace-normal"), "Material cards must use multiline DenteButton");
		assert.equal(matGridHtml.includes("max-md:h-11"), false, "Material cards must not clamp height to 44px on mobile");
		assert.equal(matGridHtml.includes('class="truncate"'), false, "Material cards must not wrap block content in .truncate");
		assert.equal(matGridHtml.includes("Любимый в ЕМК"), false, "Use 'Выбран для медкарты' instead of ЕМК typo");
		assert.ok(matGridHtml.includes("Травильный гель 35% (тиксотропный)"));

		const matHtml = renderToStaticMarkup(
			React.createElement(DoctorMaterialsCatalogSection),
		);
		const snippetHtml = renderToStaticMarkup(
			React.createElement(DoctorMaterialsLiveSnippetCard, {
				liveSoapSnippet: "Реставрация: нанокомпозит",
				onCopy: () => {},
			}),
		);
		assert.equal(matHtml.includes("(Форма 043/у)"), false);
		assert.ok(
			snippetHtml.includes("Автоматический фрагмент протокола для медкарты с вашими материалами"),
		);
		assert.ok(snippetHtml.includes("shrink-0"), "Snippet icon and copy button must not shrink");
		assert.ok(snippetHtml.includes("flex-col items-start gap-2.5 sm:flex-row"), "Snippet header must stack cleanly on mobile");
		assert.ok(
			snippetHtml.includes("Скопировать готовый текст для медкарты"),
		);
	});

	it("13. ImplantActionButtons & ImplantRidgeMorphometryCard render human clinical wording instead of 043/у", () => {
		const btnsHtml = renderToStaticMarkup(
			React.createElement(ImplantActionButtons, {
				handleExportToPlan: () => {},
				handleExportToEmr: () => {},
			}),
		);
		assert.ok(btnsHtml.includes("В медкарту"));
		assert.equal(btnsHtml.includes("В медкарту 043/у"), false);

		const morphHtml = renderToStaticMarkup(
			React.createElement(ImplantRidgeMorphometryCard, {
				ridgeWidths: { w2: 6.2, w4: 7.4, w6: 8.8, h: 12.5, isAdequate: true, isDetected: true },
				selectedDiameterMm: 4.0,
				selectedLengthMm: 10.0,
				edentulousTooth: 26,
				setEdentulousTooth: () => {},
				isEditing043: false,
				setIsEditing043: () => {},
				edited043Text: "",
				setEdited043Text: () => {},
				edentulousData: {
					toothFdi: 26,
					width2mm: 6.2,
					width4mm: 7.4,
					width6mm: 8.8,
					heightMm: 12.5,
				} as never,
				resolvedPatient: "Иванов И.И.",
				handleExportToEmr: () => {},
			}),
		);
		assert.equal(morphHtml.includes("Текст 043/у"), false);
		assert.equal(morphHtml.includes("В 043/у"), false);
		assert.ok(morphHtml.includes("Текст протокола"));
		assert.ok(morphHtml.includes("В медкарту"));

		const morphEditingHtml = renderToStaticMarkup(
			React.createElement(ImplantRidgeMorphometryCard, {
				ridgeWidths: { w2: 6.2, w4: 7.4, w6: 8.8, h: 12.5, isAdequate: true, isDetected: true },
				selectedDiameterMm: 4.0,
				selectedLengthMm: 10.0,
				edentulousTooth: 26,
				setEdentulousTooth: () => {},
				isEditing043: true,
				setIsEditing043: () => {},
				edited043Text: "Протокол гребня",
				setEdited043Text: () => {},
				edentulousData: {
					toothFdi: 26,
					width2mm: 6.2,
					width4mm: 7.4,
					width6mm: 8.8,
					heightMm: 12.5,
				} as never,
				resolvedPatient: "Иванов И.И.",
			}),
		);
		assert.equal(morphEditingHtml.includes("Редактирование протокола 043/у"), false);
		assert.ok(morphEditingHtml.includes("Редактирование протокола (Иванов И.И.)"));
	});

	it("14. VisitRecommendationsSection renders humanized diary synthesis copy", () => {
		const recHtml = renderToStaticMarkup(
			React.createElement(VisitRecommendationsSection, {
				diary: {
					complaints: "",
					objectiveStatus: "",
					diagnosisIcd10: "K02.1",
					statusLocalis: "",
					treatmentPlan: "",
				} as never,
				abnormalTeeth: [],
				onScheduleNextStage: () => {},
				onOpenProtocolGenerator: () => {},
				onOpenMemoModal: () => {},
			}),
		);
		assert.equal(recHtml.includes("1-Click Синтез дневника по МКБ-10 и формуле"), false);
		assert.ok(recHtml.includes("Заполнение дневника по диагнозу и формуле"));
	});

	it("15. RecordHeaderMoreMenu renders clean export menu trigger without raw 'СЭМД ЕГИСЗ'", () => {
		const menuHtml = renderToStaticMarkup(
			React.createElement(RecordHeaderMoreMenu, {
				copiedToast: false,
				onExportXml: () => {},
				onExportJson: () => {},
				onCopyText: () => {},
			}),
		);
		assert.ok(menuHtml.includes('data-testid="btn-emr-more-actions"'));
		assert.equal(menuHtml.includes("СЭМД ЕГИСЗ"), false);
	});
});
