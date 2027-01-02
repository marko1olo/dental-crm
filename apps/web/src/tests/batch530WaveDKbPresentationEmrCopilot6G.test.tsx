import assert from "node:assert/strict";
import { describe, it } from "node:test";
import path from "node:path";
import { pathToFileURL } from "node:url";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { DEFAULT_MEDICAL_CARD_DATA } from "../components/emr/medicalCardCatalogData";
import { generateMedicalRecordPrintHtml } from "../components/emr/clinicalDiaryMath";
import { KnowledgeBaseHubModal } from "../components/knowledge/KnowledgeBaseHubModal";
import { getKnowledgeArticleById, ILLUSTRATED_KB_ARTICLES } from "../components/help/knowledgeArticlesData";
import { ROLE_ONBOARDING_TRACKS, RoleOnboardingPanel } from "../components/onboarding";
import { PatientPresentationStandaloneView } from "../components/photography/PatientPresentationStandaloneView";
import { MedicalRecordStudioModal } from "../components/emr/MedicalRecordStudioModal";
import { validateMedicalRecordCompleteness } from "../components/emr/math/recordMathValidation";
import { RecordPassportTab } from "../components/emr/record/tabs/RecordPassportTab";
import { CopilotStudioModal } from "../components/copilot/CopilotStudioModal";
import { setRuntimeDemoMode } from "../lib/demoMode";
import { findButtonTags, hasDisabledAttrOnTag } from "./helpers/htmlButtonAssertions.js";

const REPO_ROOT = path.resolve(import.meta.dirname, "../../../..");

function extractSidebarSlice(html: string): string {
	const start = html.indexOf('data-testid="kb-sidebar"');
	const end = html.indexOf("</aside>", start);
	assert.ok(start >= 0 && end > start, "Expected kb-sidebar aside in KnowledgeBaseHubModal");
	return html.slice(start, end);
}

const PRIMARY_BTN_RE = /\bbg-\[var\(--primary\)\]/;

function isPrimaryButtonTag(tag: string): boolean {
	return tag.includes("dente-btn-primary") || PRIMARY_BTN_RE.test(tag);
}

describe("Batch530 — Wave D r2 repair verification (059 KB, 076 Presentation, 034 EMR, 049 Copilot)", () => {
	it("059 KB: single Primary CTA on quick_start, zero duplicate dismiss X, zero sidebar kbd noise, clean Russian copy & synced hotkeys", () => {
		const hubHtml = renderToStaticMarkup(
			React.createElement(KnowledgeBaseHubModal, {
				isOpen: true,
				onClose: () => {},
				initialTab: "quick_start",
			}),
		);

		const primaryButtons = findButtonTags(hubHtml).filter(isPrimaryButtonTag);
		assert.equal(
			primaryButtons.length,
			1,
			`KB quick_start must have exactly 1 Primary CTA, found ${primaryButtons.length}: ${primaryButtons.join(" | ")}`,
		);
		assert.ok(
			primaryButtons[0]?.includes("role-onboarding-next-step-cta"),
			"The single Primary CTA on quick_start must belong to the active collapsed onboarding step",
		);
		assert.equal(hasDisabledAttrOnTag(primaryButtons[0] ?? ""), false);

		const goToSectionTag =
			findButtonTags(hubHtml).find((tag) =>
				tag.includes('data-testid="kb-go-to-section-quick_start"'),
			) ?? "";
		assert.ok(goToSectionTag.length > 0);
		assert.equal(
			isPrimaryButtonTag(goToSectionTag),
			false,
			"kb-go-to-section-quick_start must step down to secondary when onboarding owns the Primary CTA",
		);

		assert.equal(
			hubHtml.includes('data-testid="role-onboarding-dismiss-btn"'),
			false,
			"KB modal must hide duplicate role-onboarding dismiss X next to Collapse",
		);

		const sidebarHtml = extractSidebarSlice(hubHtml);
		assert.equal(
			sidebarHtml.includes("<kbd"),
			false,
			"KB sidebar must not clutter layer 1 with hotkey <kbd> badges",
		);

		const visibleText = hubHtml.replace(/<[^>]+>/g, " ");
		for (const banned of [
			"аннотированными экранами",
			"срочный приём Cito",
			"Cito",
			"Darkroom",
			"MODBL",
			"Уже знаю",
			"Подсказки снова",
		]) {
			assert.equal(
				visibleText.includes(banned),
				false,
				`KB hub must not leak banned term: ${banned}`,
			);
		}
		assert.ok(visibleText.includes("Пошаговые инструкции со схемами экранов"));
		assert.ok(visibleText.includes("Ресепшен"));
		assert.ok(visibleText.includes("Заявки и маркетинг"));
		assert.equal(visibleText.includes("Лиды и маркетинг"), false);
		assert.ok(visibleText.includes("Смешанная оплата, возврат и справка 13%"));
		assert.equal(visibleText.includes("Сплит, возврат и справка 13%"), false);
		assert.ok(visibleText.includes("База знаний DENTE"));
		assert.ok(visibleText.includes("Выбор нескольких зубов и три тарифа"));
		assert.equal(visibleText.includes("Мультивыбор зубов и три тарифа"), false);
		assert.ok(hubHtml.includes('data-testid="role-onboarding-mobile-toggle-btn"'));
		assert.ok(hubHtml.includes('data-testid="role-onboarding-desktop-toggle-btn"'));
		assert.ok(hubHtml.includes('data-testid="role-onboarding-next-step-strip"'));
		assert.ok(hubHtml.includes("Показать шаги"));
		assert.ok(hubHtml.includes("Все шаги"));
		assert.ok(hubHtml.includes("hidden md:flex") || hubHtml.includes("md:hidden"));
		assert.equal(hubHtml.includes("Нажимайте на цифры ① ② ③"), false);
		assert.ok(hubHtml.includes("Нажимайте на цифры 1, 2, 3 на схеме"));
		assert.ok(hubHtml.includes("За минуту покажем, как переключать разделы"));
		assert.equal(hubHtml.includes("Помогает сориентироваться в программе за минуту"), false);
		const ownerTrackText = JSON.stringify(ROLE_ONBOARDING_TRACKS.owner);
		assert.ok(ownerTrackText.includes("автосохранение зашифрованной копии базы"));
		assert.equal(ownerTrackText.includes("автоматическое сохранение шифрованной резервной копии"), false);
		assert.equal(hubHtml.includes("автоматическое сохранение шифрованной резервной копии"), false);
		assert.equal(
			ILLUSTRATED_KB_ARTICLES.some((a) => a.roleLabels.includes("Администратор") || a.roleLabels.includes("Руководитель")),
			false,
			"KB article roleLabels must match the filter labels (Ресепшен / Владелец)",
		);
		assert.equal(ROLE_ONBOARDING_TRACKS.admin.roleLabel, "Ресепшен");
		assert.equal(ROLE_ONBOARDING_TRACKS.owner.roleLabel, "Владелец");
		assert.equal(hubHtml.includes('data-testid="kb-mobile-more-menu"'), false);
		const footerStart = hubHtml.indexOf("modal-footer");
		const footerSlice = footerStart >= 0 ? hubHtml.slice(footerStart) : "";
		assert.ok(footerSlice.length > 0, "Expected KB modal-footer");
		assert.equal(footerSlice.includes("<kbd"), false, "KB modal footer must drop redundant Esc kbd badge");
		assert.ok(visibleText.includes("Показать подсказки"));
		assert.ok(visibleText.includes("Практика"));
		assert.equal(visibleText.includes("Открыть тренажёр"), false);
		assert.equal(hubHtml.includes("role-onboarding-open-"), false, "Collapsed KB onboarding must not mount step list buttons in SSR HTML");
		assert.ok(hubHtml.includes('data-testid="kb-sidebar-group-start_clinical"'));
		assert.ok(hubHtml.includes('data-testid="kb-sidebar-group-assistant_system"'));
		assert.equal(hubHtml.includes('data-testid="role-onboarding-toggle-btn"'), false);
		assert.equal(visibleText.includes("Отметить изученным"), false);
		assert.equal(visibleText.includes("тихое списание"), false);
		assert.equal(visibleText.includes("Освоение программы для управления клиникой"), false);

		const soloHtml = renderToStaticMarkup(
			React.createElement(RoleOnboardingPanel, {
				role: "doctor",
				clinicMode: "solo_doctor",
				forceVisible: true,
				frameless: true,
				showDismissButton: false,
			}),
		);
		const soloPrimaries = findButtonTags(soloHtml).filter(isPrimaryButtonTag);
		assert.equal(soloPrimaries.length, 1);
		assert.ok(soloHtml.includes("Начать шаг"));
		assert.ok(soloHtml.includes("Отметить пройденным"));
		assert.ok(soloPrimaries[0] === undefined || soloHtml.slice(soloHtml.indexOf("role-onboarding-open-"), soloHtml.indexOf("role-onboarding-open-") + 200).length > 0);
		const startStepStart = soloHtml.indexOf("lucide-play");
		assert.ok(startStepStart >= 0, "Начать шаг must render Play icon, not Eye");
		assert.equal(soloHtml.slice(soloHtml.indexOf("<button", soloHtml.indexOf(soloPrimaries[0] ?? "")), soloHtml.indexOf("</button>", soloHtml.indexOf(soloPrimaries[0] ?? ""))).includes("lucide-eye"), false, "Начать шаг button must not render Eye icon");

		const medicalRecordArticle = getKnowledgeArticleById("medical_record");
		assert.equal(medicalRecordArticle.hotkeys?.[0], "Shift+N");

		const allKbCatalogText = JSON.stringify({
			articles: ILLUSTRATED_KB_ARTICLES,
			tracks: ROLE_ONBOARDING_TRACKS,
		});
		for (const banned of ["Cito", "Darkroom", "MODBL"]) {
			assert.equal(
				allKbCatalogText.includes(banned),
				false,
				`KB/onboarding catalogs must not contain '${banned}'`,
			);
		}
	});

	it("076 Presentation: empty state hides live badge/sub-bar and exposes Primary CTA; populated state shows concise single-line tabs; screen-targets.mjs waitFor matches", async () => {
		const emptyHtml = renderToStaticMarkup(
			React.createElement(PatientPresentationStandaloneView, {
				initialClinicName: "Клиника Дента",
			}),
		);
		assert.ok(emptyHtml.includes('data-testid="patient-presentation-view"'));
		assert.ok(emptyHtml.includes('data-testid="presentation-empty-state"'));
		assert.equal(emptyHtml.includes("В эфире"), false, "Empty state must not show green 'В эфире'");
		assert.equal(emptyHtml.includes("По вертикали"), false, "Empty state must hide curtain sub-bar");
		assert.equal(emptyHtml.includes('role="tablist"'), false, "Empty state must hide comparison mode tabs");
		assert.equal(emptyHtml.includes("Нет снимков"), false, "Empty state must not duplicate status badge in header");
		assert.ok(emptyHtml.includes("Снимков для показа пока нет"));
		assert.equal(emptyHtml.includes("Фотографий для показа ещё нет"), false);
		assert.ok(emptyHtml.includes("Подойдут файлы с компьютера или съёмка с камеры телефона."));
		assert.equal(emptyHtml.includes("hidden sm:flex h-72"), false, "Both empty presentation slots must show on mobile");
		assert.ok(emptyHtml.includes("grid grid-cols-2"));
		assert.ok(emptyHtml.includes("max-w-[660px]"));
		assert.ok(emptyHtml.includes("После лечения"));
		assert.ok(
			emptyHtml.includes(
				"Добавьте кадры «до» и «после» в фотопротокол — они сразу появятся здесь для сравнения.",
			),
		);
		const namedEmptyHtml = renderToStaticMarkup(
			React.createElement(PatientPresentationStandaloneView, {
				initialClinicName: "Клиника Дента",
				initialPatientName: "Тестова Мария Петровна",
			}),
		);
		assert.ok(namedEmptyHtml.includes("Тестова Мария Петровна"), "Header must show patient name");
		const emptyCtaTag =
			findButtonTags(emptyHtml).find((tag) =>
				tag.includes('data-testid="btn-presentation-open-photo-protocol"'),
			) ?? "";
		assert.ok(emptyCtaTag.length > 0, "Empty state must expose Primary CTA btn-presentation-open-photo-protocol");
		assert.ok(isPrimaryButtonTag(emptyCtaTag));
		assert.equal(hasDisabledAttrOnTag(emptyCtaTag), false);
		assert.ok(emptyHtml.includes("Открыть фотопротокол"));

		const populatedHtml = renderToStaticMarkup(
			React.createElement(PatientPresentationStandaloneView, {
				initialClinicName: "Клиника Дента",
				initialBeforeImageUrl: "data:image/svg+xml,%3Csvg%20xmlns='http://www.w3.org/2000/svg'%3E%3C/svg%3E",
				initialAfterImageUrl: "data:image/svg+xml,%3Csvg%20xmlns='http://www.w3.org/2000/svg'%3E%3C/svg%3E",
			}),
		);
		assert.ok(populatedHtml.includes("В эфире"));
		assert.ok(populatedHtml.includes("Сравнение до и после"));
		assert.equal(
			populatedHtml.includes("Интерактивное сопоставление клинических результатов"),
			false,
		);
		assert.equal(populatedHtml.includes("Шторка До / После"), false);
		assert.ok(populatedHtml.includes(">Шторка<"));
		assert.ok(populatedHtml.includes(">Бок о бок<"));
		assert.ok(populatedHtml.includes(">Наложение<"));

		const screenTargetsUrl = pathToFileURL(
			path.join(REPO_ROOT, ".agents/skills/visual-audit-pipeline/scripts/screen-targets.mjs"),
		).href;
		const mod = await import(screenTargetsUrl);
		const target076 = mod.SCREEN_TARGETS.find((t: { id?: string }) => t.id === "076");
		assert.ok(target076, "screen-targets.mjs must define target 076");
		assert.equal(target076.waitFor, "[data-testid='patient-presentation-view']");
		assert.ok(
			target076.files.some((f: string) => f.includes("PatientPresentationStandaloneView.tsx")),
			"target 076 files must reference PatientPresentationStandaloneView.tsx",
		);
	});

	it("034 EMR: formats phone via SSOT, removes Latin/bracket duplicates, enlarges arch SVG labels, keeps Russian validation labels & mobile/dark-mode controls", () => {
		const sampleRecord = {
			...DEFAULT_MEDICAL_CARD_DATA,
			passport: {
				...DEFAULT_MEDICAL_CARD_DATA.passport,
				patientPhone: "+79164421890",
				patientFullName: "Тестова Мария Петровна",
			},
		};
		const printHtml = generateMedicalRecordPrintHtml(sampleRecord, {
			isDraft: true,
			isLocked: false,
			status: "draft",
		});

		assert.ok(printHtml.includes("+7 (916) 442-18-90"), "Phone must be formatted via SSOT");
		assert.equal(printHtml.includes("+79164421890"), false, "Raw unformatted phone must not appear");
		assert.ok(printHtml.includes("Черновик · приём открыт"));
		assert.ok(printHtml.includes('font-size="11.5"'), "Arch jaw labels must be >=11px");
		assert.ok(printHtml.includes("Верхняя челюсть · 18–28"));
		assert.ok(printHtml.includes("Нижняя челюсть · 48–38"));
		for (const banned of [
			"(Anamnesis vitae et morbi)",
			"(Morbi)",
			"(Vitae)",
			"(Maxilla 18–28)",
			"(Mandible 48–38)",
			"Пациент (ФИО):",
			"Документ (Паспорт):",
			"Эпикриз",
			"Черновик (приём не закрыт)",
		]) {
			assert.equal(printHtml.includes(banned), false, `EMR print HTML must not include '${banned}'`);
		}

		const passportTabHtml = renderToStaticMarkup(
			React.createElement(RecordPassportTab, {
				formData: sampleRecord,
				ageText: "34 года",
			}),
		);
		assert.ok(passportTabHtml.includes("+7 (916) 442-18-90"));

		const validation = validateMedicalRecordCompleteness({
			...DEFAULT_MEDICAL_CARD_DATA,
			anamnesis: {
				...DEFAULT_MEDICAL_CARD_DATA.anamnesis,
				historyOfPresentIllness: "",
				medicalHistoryVitae: "",
			},
			epicrisis: {
				...DEFAULT_MEDICAL_CARD_DATA.epicrisis,
				treatmentSummary: "",
			},
		});
		const labels = validation.missingFields.map((m) => m.label);
		assert.ok(labels.includes("Анамнез заболевания"));
		assert.ok(labels.includes("Анамнез жизни"));
		assert.ok(labels.includes("Итоги лечения"));
		assert.equal(labels.some((l) => /Anamnesis|Эпикриз/i.test(l)), false);

		const modalHtml = renderToStaticMarkup(
			React.createElement(MedicalRecordStudioModal, {
				isOpen: true,
				onClose: () => {},
				visitId: "01960000-0000-7000-8000-000000000001",
				patientId: "01960000-0000-7000-8000-000000000002",
				initialData: sampleRecord,
			}),
		);
		assert.ok(modalHtml.includes("Проверить"));
		assert.equal(modalHtml.includes("Проверка ЭМК"), false);
		assert.ok(modalHtml.includes("5. Итоги и наблюдение"));
		assert.ok(modalHtml.includes("Заполнено "));
		assert.ok(modalHtml.includes("emr-a4-screen-soft-dark"));
		assert.ok(modalHtml.includes('data-testid="btn-emr-toggle-paper-tone"'));
		assert.ok(modalHtml.includes('data-testid="btn-emr-toggle-paper-tone-mobile"'));
		assert.ok(modalHtml.includes('data-testid="btn-emr-mobile-print-card"'));
		assert.ok(modalHtml.includes("emr-mobile-tab-select-wrap flex md:hidden"));
		assert.ok(modalHtml.includes(">Обзор<"), "Mobile select must use concise 'Обзор' label to avoid ellipsis");
		assert.ok(modalHtml.includes("Норма"));
		assert.ok(modalHtml.includes("Сохранить и подписать"));
		const saveBtnTag =
			findButtonTags(modalHtml).find((tag) => tag.includes('data-testid="btn-emr-save-card"')) ?? "";
		assert.ok(saveBtnTag.length > 0);
		assert.equal(hasDisabledAttrOnTag(saveBtnTag), false);
	});

	it("049 Copilot: single tabs segmented row, mode toggle inside telemetry bar, clean agent ready copy & paren-free starters", () => {
		setRuntimeDemoMode(false);
		const html = renderToStaticMarkup(
			React.createElement(CopilotStudioModal, {
				isOpen: true,
				onClose: () => {},
				initialTab: "dialog",
				initialMessages: [],
				patientName: "Тестов А. В.",
			}),
		);

		assert.ok(html.includes("Готов помочь с приёмом"));
		assert.ok(html.includes("Ассистент DENTE"), "Heading must render 'Ассистент DENTE'");
		assert.equal(html.includes("Ассистент ДЕНТА"), false, "Legacy Cyrillic heading must be replaced with 'Ассистент DENTE'");
		assert.equal(html.includes("Ассистент DENTEАссистент"), false, "Heading must never glue duplicate responsive spans");
		assert.ok(html.includes('placeholder="Спросите или продиктуйте задачу"'));
		assert.equal(html.includes('placeholder="Запрос или голос"'), false);
		assert.ok(html.includes("copilot-studio-header-divider"));
		assert.ok(html.includes("copilot-mode-segmented"));
		assert.equal(html.includes("Ассистент готов к задаче"), false);
		assert.ok(html.includes("Задайте вопрос, продиктуйте ход приёма или выберите сценарий:"));
		assert.equal(html.includes("Начните диалог с ассистентом"), false);
		assert.ok(html.includes("Полная норма: все зубы здоровы"));
		assert.ok(html.includes("Протокол: кариес дентина"));
		assert.ok(html.includes("Профгигиена: ультразвук и чистка"));
		assert.equal(html.includes("copilot-mobile-context-strip"), false);

		const telemetryIdx = html.indexOf('data-testid="copilot-context-telemetry-bar"');
		const modeToggleIdx = html.indexOf('data-testid="denta-interaction-mode-toggle"');
		const tabsWrapIdx = html.indexOf("copilot-tabs-segmented-wrapper");
		assert.ok(telemetryIdx >= 0, "Expected copilot-context-telemetry-bar");
		assert.ok(modeToggleIdx > telemetryIdx, "Mode toggle must render inside telemetry bar");
		assert.ok(tabsWrapIdx > modeToggleIdx, "Mode toggle must live above the single tabs row");

		assert.ok(html.includes("pt-2.5 pb-1"), "Mobile drag handle must have generous top spacing");
		assert.ok(html.includes("max-md:pb-[max(20px,"), "Mobile composer must reserve space above Home Bar");
		assert.ok(html.includes("copilot-tabs-segmented"));
		const historyBtnTag =
			findButtonTags(html).find((tag) => tag.includes('data-testid="copilot-history-trigger"')) ?? "";
		assert.ok(historyBtnTag.length > 0);
		assert.ok(html.includes(">История<"));
	});
});
