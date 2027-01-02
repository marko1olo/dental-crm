import assert from "node:assert/strict";
import { describe, it } from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { HygieneStudioModal } from "../components/hygiene/HygieneStudioModal";
import { HygieneStudioOhisSection } from "../components/hygiene/HygieneStudioOhisSection";
import { HygieneStudioProtocolSection } from "../components/hygiene/HygieneStudioProtocolSection";
import { HygieneStudioFooter } from "../components/hygiene/HygieneStudioFooter";
import {
	CLEANING_PROTOCOLS,
	UNMEASURED_OHI_S_STATE,
	commitHygieneVisitProtocol,
	computeMeasuredOhiSOrNull,
	createIdealOhiSTeethScores,
} from "../components/hygiene/hygieneCatalogData";
import { onClinicEvent } from "../lib/clinicEventBus";
import { findButtonTags } from "./helpers/htmlButtonAssertions.js";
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
	it("1. HygieneStudioModal: unmeasured OHI-S, null default protocol (no preselected 5 500 ₽), no duplicate Норма, unified 2-button mobile secondary row, no '100% автономия' or A16.07.051 copy-paste", () => {
		const modalHtml = renderToStaticMarkup(
			<HygieneStudioModal isOpen={true} onClose={() => {}} patientName="Иванова Мария" />,
		);

		assert.ok(modalHtml.includes("· не измерено"), "Unmeasured OHI-S must render calm '· не измерено'");
		assert.equal(modalHtml.includes("✓ Норма (0.0)"), false, "Must NOT render contradictory green ✓ Норма (0.0) when unmeasured");
		assert.ok(modalHtml.includes("Отметить норму"), "Must show neutral action 'Отметить норму'");
		assert.equal(modalHtml.includes("Норма (0,0)"), false, "Must NOT duplicate 'Норма (0,0)' preset chip alongside 'Отметить норму'");
		assert.equal(modalHtml.includes("hygiene-preset-ideal"), false, "Ideal preset chip must be removed to avoid duplicate norm buttons");
		assert.equal(modalHtml.includes("ring-2 ring-[var(--primary)]"), false, "Must NOT pre-highlight 5 500 ₽ protocol card before doctor selects");
		assert.equal(modalHtml.includes("Материалы по протоколу"), false, "Materials summary stays hidden until doctor selects a procedure");
		assert.equal(modalHtml.includes("Зафиксировать"), false, "Must replace bureaucratic 'Зафиксировать' with 'Сохранить протокол'");
		assert.equal(modalHtml.includes("Пакетное списание"), false, "Must replace bureaucratic 'Пакетное списание'");
		assert.ok(modalHtml.includes("Сохранить протокол"));
		assert.ok(modalHtml.includes("Печать памятки"));
		assert.ok(modalHtml.includes("Копировать текст"));
		const footerHtml = renderToStaticMarkup(
			<HygieneStudioFooter
				onClose={() => {}}
				handlePrint={() => {}}
				handleCopyMemo={() => {}}
				handleCommit={() => {}}
				isSubmitting={false}
			/>,
		);
		const footerButtons = findButtonTags(footerHtml);
		assert.equal(footerButtons.length, 4, "Footer renders 2 shared secondary + shared Cancel + 1 primary CTA");
		assert.equal((footerHtml.match(/>Отмена</g) ?? []).length, 1, "Cancel must NOT be duplicated");
		const cancelIdx = footerHtml.indexOf(">Отмена<");
		assert.ok(cancelIdx >= 0, "Cancel button must render on both desktop and mobile");
		assert.equal(
			footerHtml.slice(Math.max(0, cancelIdx - 240), cancelIdx).includes("hidden sm:inline-flex"),
			false,
			"Cancel button must remain visible on mobile alongside primary CTA",
		);
		const invoiceEvents: unknown[] = [];
		const unsubInv = onClinicEvent("billing:add-services-to-invoice", (detail) => invoiceEvents.push(detail));
		const soapEvents: unknown[] = [];
		const unsubSoap = onClinicEvent("soap:apply-protocol", (detail) => soapEvents.push(detail));
		try {
			void commitHygieneVisitProtocol({
				ohiS: UNMEASURED_OHI_S_STATE,
				protocol: null,
			});
			assert.equal(invoiceEvents.length, 0, "Unselected protocol (null) must NOT silently charge 5 500 ₽ service");
			assert.equal(soapEvents.length, 1, "SOAP note must still be saved when protocol is unselected");
		} finally {
			unsubInv();
			unsubSoap();
		}
		assert.equal(
			modalHtml.includes('data-testid="hygiene-ohis-tooth-matrix"'),
			false,
			"Detailed 6-tooth 48-button matrix must be collapsed by default",
		);
		assert.ok(modalHtml.includes('data-testid="hygiene-toggle-tooth-matrix-btn"'), "Must provide expand toggle for tooth matrix");
		assert.equal(modalHtml.includes("100% автономия"), false, "Must purge internal dev jargon '100% автономия'");
		assert.equal(modalHtml.includes("A16.07.051"), false, "Must not show copy-pasted service code A16.07.051 on protocol cards");
		assert.equal(modalHtml.includes("Удовл."), false, "Must not truncate 'Удовлетворительно'");
		assert.ok(
			modalHtml.includes("Лёгкий") && modalHtml.includes("Средний") && modalHtml.includes("Выраженный"),
			"Must show non-duplicate compact single-line OHI-S levels without duplicating Хорошая/Норма",
		);
		assert.equal(modalHtml.includes("Удовлетворительно (1,8)"), false, "Must not show hardcoded point estimate (1,8) on preset chip");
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

		const nullProtocolHtml = renderToStaticMarkup(
			<HygieneStudioProtocolSection
				selectedProtocol={null}
				setSelectedProtocol={() => {}}
			/>,
		);
		assert.equal(nullProtocolHtml.includes("ring-2 ring-[var(--primary)]"), false, "Unselected state must not highlight any procedure");
		assert.equal(nullProtocolHtml.includes("Материалы по протоколу"), false);

		const protocolHtml = renderToStaticMarkup(
			<HygieneStudioProtocolSection
				selectedProtocol={CLEANING_PROTOCOLS[0]}
				setSelectedProtocol={() => {}}
			/>,
		);
		assert.equal(protocolHtml.includes("Код: A16.07.051"), false);
		assert.equal(protocolHtml.includes("100% автономия"), false);
		assert.ok(protocolHtml.includes("Материалы по протоколу"), "Selected protocol displays consumables");
		assert.ok(protocolHtml.includes("Спишутся при сохранении"));
		assert.ok(protocolHtml.includes("расходник"), "Protocol card must show consumables count instead of repeated code");
	});

	it("2. PatientRecallsHubModal: non-collapsed 'Все срочные', no zero badges, no ellipsis, no dangling bullet, solid Primary CTA on first card, unified tabs & ё", () => {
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
			assert.equal(preset.labelFull, preset.labelShort, `Preset ${preset.id} must use unified single label`);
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
		assert.ok(recallHtml.includes("Профосмотры и гигиена"));
		assert.ok(recallHtml.includes("Обзвон"));
		assert.ok(recallHtml.includes("Плановые осмотры"));
		assert.ok(recallHtml.includes('data-testid="recalls-mobile-view-toggle"'));
		assert.equal(recallHtml.includes("Очередь звонков"), false);
		assert.equal(recallHtml.includes("Список обзвона"), false);
		assert.equal(recallHtml.includes("recall-tab-label-short"), false, "Must unify desktop and mobile tab labels");
		assert.equal(recallHtml.includes("recall-preset-label-short"), false, "Must not render duplicate responsive preset spans");
		assert.equal(recallHtml.includes("recall-patient-card__divider"), false, "Must not render dangling bullet divider spans");
		assert.equal(recallHtml.includes("..."), false, "Must not leak ellipsis in placeholders/labels");
		assert.equal(recallHtml.includes(">0<"), false, "Must hide zero count badges on filter chips");
		assert.ok(recallHtml.includes("bg-[var(--primary)]"), "First card must render solid Primary CTA");
		assert.equal(recallHtml.includes("(6м)"), false);
		assert.equal(recallHtml.includes("(1г)"), false);
		assert.equal(recallHtml.includes("(1м)"), false);
		assert.equal(recallHtml.includes("(3м)"), false);
	});

	it("3. TelephonyStudioModal: honest ATS status (no fake online from WS), no contradictory empty details, real 'Позвонить' + mobile Primary CTA, label + clean placeholder, no ellipsis", () => {
		setRuntimeDemoMode(false);
		const emptyHtml = renderToStaticMarkup(
			<TelephonyStudioModal isOpen={true} onClose={() => {}} />,
		);

		assert.ok(emptyHtml.includes('data-testid="telephony-empty-connect-ats-btn"'), "Empty disconnected journal must expose single Connect ATS Primary CTA");
		assert.ok(emptyHtml.includes('data-testid="telephony-dialpad-ats-notice"'), "Disconnected empty studio must explain dialing is unavailable instead of fake active keypad");
		assert.equal(emptyHtml.includes('data-testid="telephony-mobile-connect-ats-btn"'), false, "Must NOT duplicate Connect ATS CTA in mobile footer");
		assert.equal(emptyHtml.includes('data-testid="telephony-secondary-book-btn"'), false, "Must NOT show non-contextual Book button on empty disconnected journal");
		assert.equal(emptyHtml.includes("появится здесь автоматически"), false, "Must NOT promise automatic dialpad text repetition when disconnected");
		assert.ok(emptyHtml.includes("Набор из журнала и карты откроется сразу после подключения АТС."));
		assert.ok(emptyHtml.includes("Подключите АТС, чтобы принимать звонки и звонить из карты пациента."));
		assert.ok(emptyHtml.includes("Подключить АТС"));
		assert.ok(emptyHtml.includes("АТС не подключена"), "Must NOT lie about ATS connected when only local WS exists");
		assert.equal(emptyHtml.includes("онлайн — АТС подключена"), false);
		assert.equal(emptyHtml.includes("Сохранить заметку звонка"), false, "Must NOT display hanging note save CTA when journal is empty");
		assert.equal(emptyHtml.includes("Выберите звонок из списка для просмотра деталей"), false, "Must NOT contradict empty journal with select-call box");
		assert.ok(emptyHtml.includes("Пока нет звонков"), "Empty journal must read 'Пока нет звонков'");
		assert.equal(emptyHtml.includes('placeholder="Номер телефона"'), false, "Dialpad placeholder must show sample phone format instead of repeating label");
		assert.ok(emptyHtml.includes("Поиск по номеру или имени"), "Search placeholder must avoid ФИО and ellipsis");
		assert.equal(emptyHtml.includes("Поиск по номеру или ФИО..."), false);
		assert.ok(emptyHtml.includes('role="tablist"'), "Journal filters must render as segmented tablist");
	});

	it("4. OrthodonticsStudioModal: 'Динамика', mobile status parity 'Нет расчёта ТРГ', gender-agreed appliance name, clean arch labels without (ВЧ)/(НЧ), no duplicate footer status", () => {
		const orthoHtml = renderToStaticMarkup(
			<OrthodonticsStudioModal isOpen={true} onClose={() => {}} patientId="demo-patient" />,
		);

		assert.ok(orthoHtml.includes('data-testid="ortho-mobile-tab-select"'), "Mobile must render compact DenteSelect tab picker");
		assert.ok(orthoHtml.includes("Динамика"), "Must use Russian term 'Динамика'");
		assert.equal(orthoHtml.includes("Таймлапс"), false, "Must remove anglicism 'Таймлапс' from studio modal");
		assert.ok(orthoHtml.includes("Нет расчёта\u00A0ТРГ") || orthoHtml.includes("Нет расчёта ТРГ"), "Must show clinical TRG status on both desktop and mobile");
		assert.equal(orthoHtml.includes("ТРГ не заполнена"), false);
		assert.ok(orthoHtml.includes("Скопировать на нижнюю"), "Copy upper archwire button must use clear Russian phrasing");
		assert.equal(orthoHtml.includes("Перенести на нижнюю челюсть"), false);
		assert.equal(orthoHtml.includes("Скопировать на НЧ"), false);
		assert.equal(orthoHtml.includes("0.014 круг"), false);
		assert.ok(orthoHtml.includes("0.014&quot; (круглая)") || orthoHtml.includes('0.014" (круглая)'));
		assert.ok(orthoHtml.includes("Самолигирующая брекет-система (.022)"));
		const footerChunk = orthoHtml.split('<footer class="ortho-footer">')[1] ?? "";
		assert.ok(footerChunk.length > 0, "Orthodontics footer must render");
		assert.equal(footerChunk.includes("Первичный этап"), false, "Footer must not duplicate 'Первичный этап' from header");
		assert.ok(footerChunk.includes('Дуги: верхняя 0.014&quot;') || footerChunk.includes('Дуги: верхняя 0.014"'), "Footer must include inch mark on round archwire size");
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
		assert.ok(archHtml.includes('data-testid="btn-arch-view-options"') && archHtml.includes("Вид"), "Arch view options popover consolidates perspective/3D/gingiva cleanly");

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
