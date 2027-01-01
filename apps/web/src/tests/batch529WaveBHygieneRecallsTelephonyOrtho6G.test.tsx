import assert from "node:assert/strict";
import { describe, it } from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { HygieneStudioModal } from "../components/hygiene/HygieneStudioModal";
import { HygieneStudioOhisSection } from "../components/hygiene/HygieneStudioOhisSection";
import { HygieneStudioProtocolSection } from "../components/hygiene/HygieneStudioProtocolSection";
import {
	CLEANING_PROTOCOLS,
	UNMEASURED_OHI_S_STATE,
	computeMeasuredOhiSOrNull,
	createIdealOhiSTeethScores,
} from "../components/hygiene/hygieneCatalogData";
import { PatientRecallsHubModal } from "../components/recalls/PatientRecallsHubModal";
import { formatHumanRecallBadge } from "../components/recalls/recallHumanBadge";
import { RECALL_CYCLE_PRESETS } from "../components/recalls/recallsCatalogData";
import { TelephonyStudioModal } from "../components/telephony/TelephonyStudioModal";
import { OrthodonticsStudioModal } from "../components/orthodontics/OrthodonticsStudioModal";
import { CommunicationsChannelFilterBar } from "../components/communications/communicationsViewModules/CommunicationsChannelFilterBar";
import { CommunicationsConversationsList } from "../components/communications/communicationsViewModules/CommunicationsConversationsList";
import { MessengerHeaderBar } from "../components/communications/mobileMessenger/MessengerHeaderBar";
import { DialogsFeedView } from "../components/communications/mobileMessenger/DialogsFeedView";
import { MobileChairsideVisitWorkspace } from "../components/visit/MobileChairsideVisitWorkspace";
import { WheelerToothArch } from "../components/odontogram/WheelerToothArch";
import { OdontogramQuickTextInput } from "../components/odontogram/OdontogramQuickTextInput";
import { OdontogramStampPalette } from "../components/odontogram/OdontogramStampPalette";
import { setRuntimeDemoMode } from "../lib/demoMode";
import { documentLabels, staffRoleLabels } from "../workspaceUiLabels";

describe("Batch529 — waveB_r2 VisualQA P0/P1 Repair Verification", () => {
	it("1. HygieneStudioModal: unmeasured OHI-S shows 'Не измерено' without false green 'Норма (0.0)', hides 52-button matrix by default, removes '100% автономия' and copy-pasted A16.07.051", () => {
		const modalHtml = renderToStaticMarkup(
			<HygieneStudioModal isOpen={true} onClose={() => {}} patientName="Иванова Мария" />,
		);

		assert.ok(modalHtml.includes("Не измерено"), "Unmeasured OHI-S must render calm 'Не измерено'");
		assert.equal(modalHtml.includes("✓ Норма (0.0)"), false, "Must NOT render contradictory green ✓ Норма (0.0) when unmeasured");
		assert.ok(modalHtml.includes("Отметить норму"), "Must show neutral action 'Отметить норму'");
		assert.equal(
			modalHtml.includes('data-testid="hygiene-ohis-tooth-matrix"'),
			false,
			"Detailed 6-tooth 48-button matrix must be collapsed by default",
		);
		assert.ok(modalHtml.includes('data-testid="hygiene-toggle-tooth-matrix-btn"'), "Must provide expand toggle for tooth matrix");
		assert.equal(modalHtml.includes("100% автономия"), false, "Must purge internal dev jargon '100% автономия'");
		assert.ok(modalHtml.includes("Спишутся при сохранении"), "Must explain consumable deduction in plain Russian");
		assert.equal(modalHtml.includes("A16.07.051"), false, "Must not show copy-pasted service code A16.07.051 on protocol cards");
		assert.equal(modalHtml.includes("Удовл."), false, "Must not truncate 'Удовлетворительно'");
		assert.ok(modalHtml.includes("Удовлетворительно (1,8)"), "Must display full Russian label with decimal comma");
		assert.equal(modalHtml.includes("✓ Зафиксировать"), false, "Primary CTA must not duplicate check glyph as text");

		const measuredIdeal = computeMeasuredOhiSOrNull(createIdealOhiSTeethScores());
		const measuredHtml = renderToStaticMarkup(
			<HygieneStudioOhisSection
				ohisTeeth={createIdealOhiSTeethScores()}
				setOhisTeeth={() => {}}
				selectedOhiS={measuredIdeal}
			/>,
		);
		assert.ok(measuredHtml.includes("OHI-S: 0,0"), "Measured ideal OHI-S must display decimal comma 0,0");
		assert.ok(measuredHtml.includes("Норма (0,0)"), "Measured ideal state shows Норма (0,0)");
		assert.equal(measuredHtml.includes("Отметить норму"), false);

		const unmeasuredSectionHtml = renderToStaticMarkup(
			<HygieneStudioOhisSection
				ohisTeeth={{}}
				setOhisTeeth={() => {}}
				selectedOhiS={UNMEASURED_OHI_S_STATE}
			/>,
		);
		assert.equal(unmeasuredSectionHtml.includes("bg-[var(--ok-bg)]"), false, "Unmeasured button must not wear green success badge styling");

		const protocolHtml = renderToStaticMarkup(
			<HygieneStudioProtocolSection
				selectedProtocol={CLEANING_PROTOCOLS[0]}
				setSelectedProtocol={() => {}}
			/>,
		);
		assert.equal(protocolHtml.includes("Код: A16.07.051"), false);
		assert.equal(protocolHtml.includes("100% автономия"), false);
		assert.ok(protocolHtml.includes("расходник"), "Protocol card must show consumables count instead of repeated code");
	});

	it("2. PatientRecallsHubModal: mobile filters collapsed behind 'Фильтры', proper ё in 'Срок подошёл', readable preset periods without (6м)/(1г)/(1м)/(3м)", () => {
		const dueBadge = formatHumanRecallBadge({
			urgencyStatus: "due_now",
			daysOverdue: 0,
			dueDate: "2026-07-01",
		});
		assert.equal(dueBadge.badgeText, "Срок подошёл");
		const completedBadge = formatHumanRecallBadge({
			urgencyStatus: "completed",
			daysOverdue: 0,
			dueDate: "2026-07-01",
			status: "completed",
		});
		assert.equal(completedBadge.badgeText, "Визит завершён");

		for (const preset of RECALL_CYCLE_PRESETS) {
			assert.equal(/\(\d+[мг]\)/.test(preset.labelShort), false, `Abbreviation stuck without space in ${preset.labelShort}`);
		}

		const recallHtml = renderToStaticMarkup(
			<PatientRecallsHubModal
				isOpen={true}
				initialCandidates={[
					{
						id: "rec-1",
						patientId: "pat-1",
						fullName: "Волкова Анна Сергеевна",
						phone: "+7 (916) 442-18-90",
						cycleType: "standard_prophylaxis",
						lastVisitDate: "2026-01-01",
						dueDate: "2026-07-01",
						daysOverdue: 0,
						urgencyStatus: "due_now",
						status: "due_now",
						attendingDoctorId: "doc-1",
						attendingDoctorName: "Соколов А. В.",
						historicalRevenueRub: 12000,
						visitsCount: 2,
						clinicalNotes: "Плановая гигиена",
					},
				]}
			/>,
		);
		assert.ok(recallHtml.includes('data-testid="recalls-mobile-filters-toggle"'), "Mobile must render collapsible Filters button");
		assert.ok(recallHtml.includes("Фильтры"), "Mobile button must be labeled 'Фильтры'");
		assert.ok(recallHtml.includes("Срок подошёл"), "Badge must spell 'Срок подошёл' with ё");
		assert.equal(recallHtml.includes("Плановые осмотры, профессиональная гигиена и контроль лечения"), false, "Subtitle must not duplicate title");
		assert.equal(recallHtml.includes("(6м)"), false);
		assert.equal(recallHtml.includes("(1г)"), false);
		assert.equal(recallHtml.includes("(1м)"), false);
		assert.equal(recallHtml.includes("(3м)"), false);
	});

	it("3. TelephonyStudioModal: real 'Позвонить' button, full-width phone input without truncated +7 placeholder, no hanging note save CTA on empty journal, honest 'Звонков пока нет'", () => {
		setRuntimeDemoMode(false);
		const emptyHtml = renderToStaticMarkup(
			<TelephonyStudioModal isOpen={true} onClose={() => {}} />,
		);

		assert.ok(emptyHtml.includes('data-testid="telephony-dialpad-call-btn"'), "Dialpad must expose real call button");
		assert.ok(emptyHtml.includes("Позвонить"), "Call button must read Позвонить");
		assert.equal(emptyHtml.includes("Сохранить заметку звонка"), false, "Must NOT display hanging note save CTA when journal is empty");
		assert.equal(emptyHtml.includes("Журнал звонков пуст"), false, "Must replace stiff copy with 'Звонков пока нет'");
		assert.ok(emptyHtml.includes("Звонков пока нет"), "Empty journal must read 'Звонков пока нет'");
		assert.equal(emptyHtml.includes("Например: +7 999 123-45-67"), false, "Must not use truncated +7 placeholder");
		assert.ok(emptyHtml.includes("Введите номер телефона"), "Dialpad input must use clear unclipped placeholder");
		assert.equal(emptyHtml.includes("вкладку «Набор»"), false, "Must not tell desktop users to switch to non-existent 'Набор' tab");
		assert.ok(emptyHtml.includes('role="tablist"'), "Journal filters must render as segmented tablist");
	});

	it("4. OrthodonticsStudioModal: 'Динамика' instead of 'Таймлапс', mobile DenteSelect prevents 'Биометрия' clipping, no duplicate footer status", () => {
		const orthoHtml = renderToStaticMarkup(
			<OrthodonticsStudioModal isOpen={true} onClose={() => {}} patientId="demo-patient" />,
		);

		assert.ok(orthoHtml.includes('data-testid="ortho-mobile-tab-select"'), "Mobile must render compact DenteSelect tab picker");
		assert.ok(orthoHtml.includes("Динамика"), "Must use Russian term 'Динамика'");
		assert.equal(orthoHtml.includes("Таймлапс"), false, "Must remove anglicism 'Таймлапс' from studio modal");
		const footerChunk = orthoHtml.split('<footer class="ortho-footer">')[1] ?? "";
		assert.ok(footerChunk.length > 0, "Orthodontics footer must render");
		assert.equal(footerChunk.includes("Первичный этап"), false, "Footer must not duplicate 'Первичный этап' from header");
		assert.ok(footerChunk.includes("Дуги: ВЧ"), "Footer must show concise archwire summary instead of duplicated stage");
	});

	it("5. Communications & Mobile Visit & Odontogram polish: 'Чат клиники', 'Шаблоны сообщений', hidden channel strip on empty dialogs, step-scoped dictation chips, single back button, h-9 apply button, 'Диагнозы и услуги'", () => {
		const filterBarHtml = renderToStaticMarkup(
			<CommunicationsChannelFilterBar
				activeSection="tasks"
				onSelectSection={() => {}}
				onOpenRecallsHub={() => {}}
				onOpenOmnichannelHub={() => {}}
				onGoToSchedule={() => {}}
				isMoreMenuOpen={false}
				onToggleMoreMenu={() => {}}
				onCloseMoreMenu={() => {}}
			/>,
		);
		assert.ok(filterBarHtml.includes("Чат клиники"));
		assert.equal(filterBarHtml.includes("Интерком"), false);

		const emptyCommsHtml = renderToStaticMarkup(
			<CommunicationsConversationsList
				dashboard={{ patients: [], appointments: [], communicationTasks: [], communicationEvents: [] } as never}
				clinicMode="solo_doctor"
				tasksSlice={{ visibleItems: [], totalCount: 0, hasMore: false }}
				onShowMoreTasks={() => {}}
				journal={{ phase: "empty", items: [] } as never}
				journalSlice={{ visibleItems: [], totalCount: 0, hasMore: false }}
				onShowMoreJournal={() => {}}
				communicationSummaryHasNumbers={false}
				communicationChannelLabels={{} as never}
				communicationDocumentTaskActionLabels={{}}
				communicationIntentLabels={{} as never}
				communicationPriorityLabels={{} as never}
				communicationSavingTaskId={null}
				communicationStatusLabels={{} as never}
				completeCommunicationTask={() => {}}
				documentKindsForCommunicationTask={() => []}
				documentLabels={documentLabels}
				formatDateTime={(v) => v}
				onGoToSchedule={() => {}}
				openCommunicationTaskDocumentWorkflow={() => {}}
				staffRoleLabels={staffRoleLabels}
				communicationNoteDescriptionId="note-desc"
			/>,
		);
		assert.ok(emptyCommsHtml.includes("Шаблоны сообщений"));
		assert.equal(emptyCommsHtml.includes("Открыть пульт отправки и шаблонов"), false);

		const mobileBarHtml = renderToStaticMarkup(
			<MessengerHeaderBar
				activeSection="dialogs"
				setActiveSection={() => {}}
				dialogsCount={0}
				tasksCount={0}
				eventsCount={0}
				isSearchOpen={false}
				setIsSearchOpen={() => {}}
			/>,
		);
		assert.ok(mobileBarHtml.includes("Чаты"), "Mobile segmented tab must provide short non-wrapping label 'Чаты'");
		assert.ok(mobileBarHtml.includes("Уведомления"));

		const emptyDialogsHtml = renderToStaticMarkup(
			<DialogsFeedView
				isSearchOpen={false}
				searchQuery=""
				setSearchQuery={() => {}}
				channelFilter="all"
				setChannelFilter={() => {}}
				filteredDialogs={[]}
				onSelectDialog={() => {}}
			/>,
		);
		assert.equal(emptyDialogsHtml.includes("mobile-channels-filter-strip"), false, "Channel filter strip must hide when there are no dialogs");

		const visitStep1Html = renderToStaticMarkup(
			<MobileChairsideVisitWorkspace
				activePatient={{ id: "pat-1", fullName: "Тестова Анна", phone: "+7 (916) 000-11-22" }}
				initialStep="complaints"
				visitNoteForm={{}}
				updateVisitNoteField={() => {}}
				onClose={() => {}}
			/>,
		);
		assert.ok(visitStep1Html.includes("Боль при накусывании"), "Complaints step must show complaints-specific chips");
		assert.equal(visitStep1Html.includes("Анестезия 1,7 мл"), false, "Complaints step must NOT show treatment chip 'Анестезия 1,7 мл'");
		assert.equal(visitStep1Html.includes("Композитная пломба"), false, "Complaints step must NOT show treatment chip 'Композитная пломба'");
		assert.equal(visitStep1Html.includes('data-testid="mobile-chairside-workspace-close-btn"'), false, "Mobile visit header must keep single back navigation button without duplicate X");

		const archHtml = renderToStaticMarkup(
			<WheelerToothArch teethData={[]} hideRenderModeSwitcher={false} />,
		);
		assert.ok(archHtml.includes("gap-1.5") && archHtml.includes("Десна"), "Gingiva indicator dot must have gap-1.5 spacing");

		const quickInputHtml = renderToStaticMarkup(
			<OdontogramQuickTextInput onApplyBatch={() => {}} />,
		);
		assert.ok(quickInputHtml.includes("h-9 min-h-[36px]"), "Desktop apply button must match input height h-9 (36px)");

		const stampHtml = renderToStaticMarkup(
			<OdontogramStampPalette
				activeStampTool={null}
				setActiveStampTool={() => {}}
				handleQuickTriggerState={() => {}}
				compact
			/>,
		);
		assert.ok(stampHtml.includes("Диагнозы и услуги"));
		assert.equal(stampHtml.includes("Классификатор ("), false);
		const quickChipPos = stampHtml.indexOf("quick-trigger-caries-btn");
		const moreBtnPos = stampHtml.indexOf("toggle-all-quick-stamps-btn");
		if (quickChipPos >= 0 && moreBtnPos >= 0) {
			assert.ok(moreBtnPos > quickChipPos, "'Ещё (+N)' button must sit at the end of quick statuses row");
		}
	});
});
