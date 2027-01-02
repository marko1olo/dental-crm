import assert from "node:assert/strict";
import { describe, it } from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
	createTestAppointment,
	createTestChair,
	createTestDashboard,
	createTestPatient,
	createTestStaffMember,
} from "../components/schedule/__tests__/scheduleTestFixtures";
import { ScheduleViewBody } from "../components/schedule/view/ScheduleViewBody";
import { ScheduleGrid } from "../components/schedule/ScheduleGrid";
import { DateNavigator } from "../components/schedule/toolbarModules/DateNavigator";
import { ClinicalErrorBoundary } from "../components/common/ClinicalErrorBoundary";
import { RoleWelcomeSheet } from "../features/settings-onboarding/onboarding/RoleWelcomeSheet";
import { PatientIdentitySection } from "../components/patients/tabs/generalInfo/PatientIdentitySection";
import { PatientInsuranceSection } from "../components/patients/tabs/generalInfo/PatientInsuranceSection";
import { PatientTagsMarketingSection } from "../components/patients/tabs/generalInfo/PatientTagsMarketingSection";
import { PatientDemographicsBasicCard } from "../components/patients/tabs/generalInfo/PatientDemographicsBasicCard";
import { PatientCardModal } from "../components/patients/PatientCardModal";
import { DEMO_PATIENT_CATALOG } from "../components/patients/patientCatalogData";
import { WhatsappStatusHeader } from "../components/patients/whatsapp/WhatsappStatusHeader";
import { WhatsappTemplatePicker } from "../components/patients/whatsapp/WhatsappTemplatePicker";
import { InsurancePolicySection } from "../components/patients/familyWidget/InsurancePolicySection";
import { PatientFirstScreenOdontogramCard } from "../components/patients/details/PatientFirstScreenOdontogramCard";
import { MobilePatientsGroupedList } from "../components/patients/mobile/MobilePatientsGroupedList";
import { WorkspaceTopBarActions, WorkspaceTopBarProfileMenu } from "../workspaceShellModules/topBarModules/WorkspaceTopBarActions";
import { WorkspaceSidebar } from "../workspaceShellModules/WorkspaceSidebar";
import { SidebarClinicControlPillView } from "../components/headerModules/headerStatus/SidebarClinicControlPillView";
import { AppLogicProvider } from "../contexts/AppLogicContext";
import { ProgressiveSetupChecklistWidget } from "../features/settings-onboarding/onboarding/ProgressiveSetupChecklistWidget";
import { formatShiftHeaderLabel } from "../components/schedule/grid/scheduleAppointmentTrackModules/AppointmentTrackGridLines";
import { ScheduleCurrentTimeIndicator, shouldHideTimeAxisLabel } from "../components/schedule/grid/ScheduleCurrentTimeIndicator";
import { ScheduleMobileTimelineRow } from "../components/schedule/mobile/ScheduleMobileTimelineRow";
import { PatientWhatsappSendPanel } from "../components/patients/PatientWhatsappSendPanel";
import { PatientTopHeaderIdentity } from "../components/patients/header/PatientTopHeaderIdentity";
import { DEFAULT_SOMATIC_HEALTHY_NORM } from "../components/patients/safetyMath";
import { useTranslation } from "../i18n";

const appointmentLabels = {
	planned: "Запланирован",
	confirmed: "Подтверждён",
	arrived: "Прибыл",
	in_treatment: "В кресле",
	completed: "Завершён",
	cancelled: "Отменён",
	no_show: "Не явился",
} as const;

function countOccurrences(haystack: string, needle: string): number {
	if (!needle) return 0;
	let count = 0;
	let pos = 0;
	while ((pos = haystack.indexOf(needle, pos)) !== -1) {
		count += 1;
		pos += needle.length;
	}
	return count;
}

describe("Batch523 waveA_r2 Visual & P0 Runtime Fixes (6G Live SUT)", () => {
	it("1. Mobile ScheduleViewBody renders cleanly without ReferenceError when matchMedia is mobile", () => {
		const originalWindow = Reflect.get(globalThis, "window");
		const originalMatchMedia = originalWindow?.matchMedia;
		const hadWindow = "window" in globalThis;
		const selectedDoctors: Array<string | null> = [];

		const mobileMatchMedia = (query: string) => ({
			matches: query.includes("max-width: 768px") || query.includes("max-width: 767"),
			media: query,
			onchange: null,
			addListener: () => {},
			removeListener: () => {},
			addEventListener: () => {},
			removeEventListener: () => {},
			dispatchEvent: () => false,
		});

		const stubWindow = hadWindow && originalWindow ? originalWindow : { innerWidth: 390 };
		Reflect.set(stubWindow, "innerWidth", 390);
		Reflect.set(stubWindow, "matchMedia", mobileMatchMedia);
		if (!hadWindow) {
			Reflect.set(globalThis, "window", stubWindow);
		}

		try {
			const dashboard = createTestDashboard({
				patients: [createTestPatient({ id: "pat-mob-1", fullName: "Тестовый Пациент" })],
				appointments: [
					createTestAppointment({
						id: "appt-mob-1",
						patientId: "pat-mob-1",
						chairId: "chair-1",
						doctorUserId: "doc-1",
						startsAt: "2027-01-01T09:00:00.000Z",
						endsAt: "2027-01-01T10:00:00.000Z",
						status: "planned",
					}),
				],
				clinicSettings: {
					chairs: [createTestChair({ id: "chair-1", name: "Кабинет 1", active: true })],
					staff: [
						createTestStaffMember({ id: "doc-1", fullName: "Орлов Алексей", role: "doctor", active: true }),
						createTestStaffMember({ id: "doc-2", fullName: "Соколова Анна", role: "doctor", active: true }),
					],
					profile: { mode: "small_clinic", timezone: "Europe/Moscow" },
				},
			});

			const html = renderToStaticMarkup(
				<ScheduleViewBody
					scheduleViewMode="grid"
					dashboard={dashboard}
					scheduleDateFilter="2027-01-01"
					clinicToday="2027-01-01"
					todayScheduleDate={() => "2027-01-01"}
					scheduleGridStep={30}
					setScheduleGridStep={() => {}}
					computedChairDoctorAssignments={{}}
					savedDoctorShifts={[]}
					handleAddChairFromSchedule={async () => {}}
					handleAddDoctorFromSchedule={async () => {}}
					handleEditChairFromSchedule={() => {}}
					handleOpenWaitlistForSlot={() => {}}
					setIsRosterModalOpen={() => {}}
					setScheduleChairFilterId={() => {}}
					scheduleChairFilterId={null}
					scheduleDoctorFilterId={null}
					setScheduleDoctorFilterId={(id) => {
						selectedDoctors.push(id);
					}}
					setQuickBookingSlot={() => {}}
					setQuickBookingOpen={() => {}}
					setModalAppointment={() => {}}
					updateAppointmentScheduleDraft={() => {}}
					saveAppointmentSchedule={async () => true}
					patientName={(pts, id) => pts.find((p) => p.id === id)?.fullName ?? "—"}
					formatTime={(iso) => iso.slice(11, 16)}
					toDateTimeLocalValue={(iso) => iso.slice(0, 16)}
					fromDateTimeLocalValue={(val) => `${val}:00.000Z`}
					appointmentLabels={appointmentLabels}
					showToast={() => {}}
					setEditingChairData={() => {}}
					setIsQuickAddChairOpen={() => {}}
					visibleDayGroups={[]}
					visibleScheduleSuggestions={[]}
					appointmentReadinessById={new Map()}
					appointmentScheduleDrafts={{}}
					appointmentScheduleSaveStates={{}}
					appointmentScheduleErrors={{}}
					appointmentScheduleDirtyIds={new Set()}
					editingAppointmentId={null}
					appointmentScheduleDraftFromAppointment={() => ({
						patientId: "",
						doctorUserId: "",
						chairId: "",
						startsAt: "",
						endsAt: "",
						status: "planned",
						reason: "",
						comment: "",
					})}
					appointmentDraftMissingSteps={() => []}
					activeVisitLockedAppointmentStatuses={new Set()}
					openScheduleSuggestion={() => {}}
					openAppointmentEditor={() => {}}
					repeatAppointment={() => {}}
					copyAppointmentToBuffer={() => {}}
					closeAppointmentEditor={() => {}}
					normalizedAppointmentStatus={() => "planned"}
					useManualSelects={false}
					stepScheduleDay={() => {}}
					activeScheduleFilterCount={0}
					resetScheduleFilters={() => {}}
					setScheduleDateFilter={() => {}}
				/>,
			);

			assert.ok(html.includes('data-testid="schedule-mobile-agenda-view"'), "Mobile ScheduleViewBody must mount ScheduleMobileAgendaView without crashing");
			assert.equal(html.includes("setScheduleDoctorFilterId is not defined"), false);
			assert.equal(selectedDoctors.length, 0);
		} finally {
			if (!hadWindow) {
				Reflect.deleteProperty(globalThis, "window");
			} else if (originalMatchMedia !== undefined) {
				Reflect.set(originalWindow, "matchMedia", originalMatchMedia);
			} else {
				Reflect.deleteProperty(originalWindow, "matchMedia");
			}
		}
	});

	it("2. ClinicalErrorBoundary shows clean mobile-safe Russian error copy without leaking raw JS outside details", () => {
		const refError = new ReferenceError("setScheduleDoctorFilterId is not defined");
		const prodBoundary = new ClinicalErrorBoundary({
			workspaceName: "Расписание",
			workspaceKey: "schedule",
			showDevDetails: false,
			children: <div>ok</div>,
		});
		prodBoundary.state = {
			...prodBoundary.state,
			...ClinicalErrorBoundary.getDerivedStateFromError(refError),
			occurredAt: new Date("2027-01-01T10:00:00.000Z"),
		};
		const prodHtml = renderToStaticMarkup(prodBoundary.render() as React.ReactElement);
		assert.ok(prodHtml.includes("Не удалось открыть «Расписание»"));
		assert.ok(prodHtml.includes("При отображении раздела произошёл сбой."));
		assert.equal(prodHtml.includes("Все данные и черновик остались в браузере."), false);
		assert.ok(prodHtml.includes("Повторить"));
		assert.equal(prodHtml.includes("Восстановить черновик"), false, "Non-visit boundary without onRecoverDraft must not show a fake draft recovery button");
		assert.equal(prodHtml.includes("Временная изоляция сбоя"), false);
		assert.equal(prodHtml.includes("setScheduleDoctorFilterId is not defined"), false, "Production ErrorBoundary must never render raw JS error message");
		assert.ok(prodHtml.includes("overflow-hidden"), "Card must constrain width on 390px");
		assert.ok(prodHtml.includes("w-full sm:w-auto"), "Buttons must stack cleanly at full width on 390px");

		const visitBoundary = new ClinicalErrorBoundary({
			workspaceName: "Медкарта приёма",
			workspaceKey: "visit",
			showDevDetails: false,
			children: <div>ok</div>,
		});
		visitBoundary.state = {
			...visitBoundary.state,
			...ClinicalErrorBoundary.getDerivedStateFromError(new Error("Draft test")),
			occurredAt: new Date("2027-01-01T10:00:00.000Z"),
		};
		const visitHtml = renderToStaticMarkup(visitBoundary.render() as React.ReactElement);
		assert.ok(visitHtml.includes("Восстановить черновик"), "Visit boundary shows compact draft recovery button");
		assert.equal(visitHtml.includes("Восстановить черновик из локального кэша"), false);

		const devBoundary = new ClinicalErrorBoundary({
			workspaceName: "Расписание",
			workspaceKey: "schedule",
			showDevDetails: true,
			children: <div>ok</div>,
		});
		devBoundary.state = {
			...devBoundary.state,
			...ClinicalErrorBoundary.getDerivedStateFromError(refError),
			occurredAt: new Date("2027-01-01T10:00:00.000Z"),
		};
		const devHtml = renderToStaticMarkup(devBoundary.render() as React.ReactElement);
		assert.ok(devHtml.includes("<details"), "Dev diagnostics must live inside collapsed details");
		const outsideDetails = devHtml.replace(/<details[\s\S]*?<\/details>/g, "");
		assert.equal(
			outsideDetails.includes("setScheduleDoctorFilterId is not defined"),
			false,
			"Raw JS error message must never be shown directly outside collapsed details",
		);
	});

	it("3. RoleWelcomeSheet shows honest checklist progress (no fake green checkmarks), clean copy, and Secondary before Primary on mobile", () => {
		const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
		const html = renderToStaticMarkup(
			<QueryClientProvider client={client}>
				<RoleWelcomeSheet
					open={true}
					onClose={() => {}}
					role="owner"
					checklistOverride={{
						clinicId: "00000000-0000-4000-8000-000000000001",
						onboardingCompleted: false,
						clinicMode: "small_clinic",
						completionPercent: 80,
						items: [
							{ key: "clinic_profile", title: "Реквизиты", completed: true, href: "/settings/clinic", required: true },
							{ key: "chairs_schedule", title: "Кресла", completed: true, href: "/settings/chairs", required: true },
							{ key: "pricelist", title: "Прейскурант", completed: true, href: "/settings/pricelist", required: true },
							{ key: "team_invites", title: "Команда", completed: true, href: "/settings/staff", required: false },
							{ key: "first_patient", title: "Пациент", completed: false, href: "/patients", required: false },
						],
					}}
				/>
			</QueryClientProvider>,
		);

		assert.ok(html.includes("Быстрый старт: руководитель и главврач") || html.includes("Быстрый старт: владелец"));
		assert.ok(html.includes("7 шагов запуска клиники"));
		assert.ok(html.includes("Запуск: 4 из 5"));
		assert.ok(html.includes("Прейскурант, кресла и команда"));
		assert.equal(html.includes("Прайс-лист"), false);
		assert.equal(html.includes("от ролей"), false);
		assert.ok(html.includes("от тех, кому она не нужна"));
		assert.ok(html.includes("Попробовать на тестовой карте"));
		assert.equal(html.includes("Открыть учебную карточку"), false);
		assert.equal(html.includes("flex-col-reverse"), false, "Mobile footer must not place Primary CTA above Secondary");

		const checkCount = countOccurrences(html, 'data-testid="role-welcome-step-check-');
		const numCount = countOccurrences(html, 'data-testid="role-welcome-step-num-');
		assert.equal(checkCount, 3, "Only steps backed by completed checklist items get checkmarks");
		assert.equal(numCount, 4, "Uncompleted steps must show neutral numbers instead of fake checkmarks");
		assert.ok(html.includes('data-testid="role-welcome-step-owner_revenue_load" data-step-completed="false"'));
		assert.ok(html.includes('data-testid="role-welcome-step-owner_pricelist_team" data-step-completed="true"'));
	});

	it("4. DateNavigator suppresses invisible RU overlay to prevent X-Ray collision with short human date", () => {
		const html = renderToStaticMarkup(
			<DateNavigator
				formattedCurrentDate="01.01.2027"
				currentDateIso="2027-01-01"
				todayIso="2027-01-01"
				isToday={true}
				onStepDay={() => {}}
				onSetDate={() => {}}
			/>,
		);
		assert.ok(html.includes("1 янв, пт"));
		assert.equal(html.includes('data-testid="dente-date-ru-display"'), false, "Hidden date overlay text must not overlap short human date");
	});

	it("5. ScheduleGrid hides squeezed time-corner step selector when hideToolbar=true and extends slots for 23:00 appointments", () => {
		const lateAppt = createTestAppointment({
			id: "appt-late",
			startsAt: "2027-01-01T23:00:00.000Z",
			endsAt: "2027-01-01T23:30:00.000Z",
			chairId: "chair-1",
			doctorUserId: "doc-1",
			patientId: "pat-1",
			status: "planned",
		});
		const dashboard = createTestDashboard({
			patients: [createTestPatient({ id: "pat-1", fullName: "Поздний Пациент" })],
			appointments: [lateAppt],
			clinicSettings: {
				chairs: [createTestChair({ id: "chair-1", name: "Кабинет 1", active: true })],
				staff: [createTestStaffMember({ id: "doc-1", fullName: "Орлов Алексей", role: "doctor", active: true })],
				profile: { mode: "small_clinic", timezone: "UTC" },
			},
		});

		const html = renderToStaticMarkup(
			<ScheduleGrid
				dashboard={dashboard}
				hideToolbar={true}
				dateKey="2027-01-01"
				appointments={[lateAppt]}
				onSlotClick={() => {}}
				onAppointmentClick={() => {}}
				patientName={() => "Поздний Пациент"}
				formatTime={(iso) => iso.slice(11, 16)}
				toDateTimeLocalValue={(iso) => iso.slice(0, 16)}
				appointmentLabels={appointmentLabels}
				gridStepMinutes={30}
			/>,
		);

		assert.equal(html.includes('data-testid="schedule-grid-step-selector"'), false, "Toolbar owns step selector when hideToolbar=true");
		assert.ok(html.includes(">Время<"), "Time axis corner renders calm label");
		assert.ok(html.includes('data-testid="schedule-time-label-2300"'), "Late 23:00 appointment must extend visible grid hours");
		assert.ok(html.includes("Поздний Пациент"), "Late 23:00 appointment card must render inside grid");
	});

	it("6. PatientCard accordions use multiline full-width rows with single summary node and clean Russian labels", () => {
		const passportHtml = renderToStaticMarkup(
			<PatientIdentitySection isOpen={false} onToggle={() => {}} summary="Не заполнено" addressesMatchState={true} setAddressesMatchState={() => {}} />,
		);
		const insuranceHtml = renderToStaticMarkup(
			<PatientInsuranceSection isOpen={false} onToggle={() => {}} summary="Не заполнено" />,
		);
		const notesHtml = renderToStaticMarkup(
			<PatientTagsMarketingSection isOpen={false} onToggle={() => {}} summary="Заметок нет" onToggleServiceTag={() => {}} onAppendDoctorTag={() => {}} />,
		);

		for (const html of [passportHtml, insuranceHtml, notesHtml]) {
			assert.equal(html.includes("[&amp;>span.truncate]"), false);
			assert.equal(html.includes("[&>span.truncate]"), false);
			assert.ok(html.includes("w-full min-w-0 whitespace-normal text-left"), "DenteButton multiline must stretch row full width");
		}
		assert.equal(countOccurrences(passportHtml, "Не заполнено"), 1, "Summary must appear once (no duplicate mobile/desktop text)");
		assert.equal(countOccurrences(insuranceHtml, "Не заполнено"), 1, "Insurance summary must appear once");
		assert.equal(passportHtml.includes("Не заполненно"), false);

		const basicHtml = renderToStaticMarkup(
			<PatientDemographicsBasicCard
				currentProfile={DEFAULT_SOMATIC_HEALTHY_NORM}
				onToggleAllergy={() => {}}
			/>,
		);
		assert.ok(basicHtml.includes("Основные данные"));
		assert.ok(basicHtml.includes("Здоровье и аллергии"));
		assert.equal(basicHtml.includes("Основные сведения пациента"), false);
		assert.equal(basicHtml.includes("Экспресс-соматика и аллергии:"), false);
		assert.equal(basicHtml.includes("Физиологическая норма"), false, "Healthy norm must not show noisy green badge in compact mode");

		const modalHtml = renderToStaticMarkup(
			<PatientCardModal isOpen={true} onClose={() => {}} mode="view" patient={DEMO_PATIENT_CATALOG[0]} />,
		);
		assert.ok(modalHtml.includes("Медкарта"));
		assert.equal(modalHtml.includes(">ЭМК<"), false);
		assert.equal(modalHtml.includes("Тел: "), false);
		assert.equal(modalHtml.includes("Защита персональных данных"), false);
	});

	it("7. PatientsView panels eliminate WA/TG slang, duplicate policy labels, norm noise, and bare TopBar +", () => {
		const waHtml = renderToStaticMarkup(
			<WhatsappStatusHeader
				phoneHint="+79164421890"
				nameHint="Пациент"
				error={null}
				lastOk={null}
				channel="whatsapp"
				onChannelChange={() => {}}
			/>,
		);
		assert.ok(waHtml.includes(">WhatsApp<"));
		assert.ok(waHtml.includes(">Telegram<"));
		assert.ok(waHtml.includes(">MAX<"));
		assert.equal(waHtml.includes(">WA<"), false);
		assert.equal(waHtml.includes(">TG<"), false);

		const tplHtml = renderToStaticMarkup(
			<WhatsappTemplatePicker hasUpcomingAppointment={true} onApplyTemplate={() => {}} />,
		);
		assert.ok(tplHtml.includes("Смета готова"));
		assert.equal(tplHtml.includes("Сметы готовы"), false);
		assert.ok(tplHtml.includes('data-testid="patient-whatsapp-extra-templates"'));

		const policyHtml = renderToStaticMarkup(<InsurancePolicySection />);
		assert.ok(policyHtml.includes("Полис не добавлен"));
		assert.equal(policyHtml.includes("Не указан"), false);
		assert.equal(policyHtml.includes("Нет полиса ДМС / ОМС"), false);
		assert.ok(policyHtml.includes("Можно принимать по гарантийному письму ДМС"));

		const odoHtml = renderToStaticMarkup(
			<PatientFirstScreenOdontogramCard patientId="pat-healthy-odo" />,
		);
		assert.equal(odoHtml.includes("Физиологическая норма"), false);

		const mobListHtml = renderToStaticMarkup(
			<MobilePatientsGroupedList
				patients={[createTestPatient({ id: "p-1", fullName: "Тест Один", phone: "+79991112233", balanceRub: 0 })]}
				selectedPatientId={null}
				onSelectPatient={() => {}}
				onCreatePatient={() => {}}
				onOpenTactileSearch={() => {}}
				query=""
				onQueryChange={() => {}}
				onClearQuery={() => {}}
				money={(v) => `${v} ₽`}
			/>,
		);
		assert.equal(mobListHtml.includes("mobile-grouped-inset-card pb-3"), false);

		const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
		const topActionsHtml = renderToStaticMarkup(
			<QueryClientProvider client={client}>
				<WorkspaceTopBarActions
					effectiveView="patients"
					onGoToSchedule={() => {}}
					onGoToDictation={() => {}}
					showDoctorVisitShortcut={false}
					selectedWorkspaceRole="owner"
					showAdministrationTopActions={true}
					onOpenLanQr={() => {}}
					onLockSession={() => {}}
				/>
			</QueryClientProvider>,
		);
		assert.ok(topActionsHtml.includes("lucide-calendar-plus"), "Patients TopBar booking button uses CalendarPlus instead of bare +");
	});

	it("8. Foundation shell: SidebarClinicControlPillView & WorkspaceSidebar eliminate broken span.truncate and TopBar calms utility icons", () => {
		const pillHtml = renderToStaticMarkup(
			<SidebarClinicControlPillView
				isOpen={false}
				onToggleOpen={() => {}}
				status={{
					isOnline: true,
					isReconnecting: false,
					connectionLabel: "Клиника онлайн",
					syncLatencyMs: 12,
					isSyncing: false,
					pendingMutationCount: 0,
					l2PatientSnapshotsCount: 5,
					isShiftOpen: true,
					formattedShiftTime: "09:00",
					activeCall: null,
					agentState: "online",
					agentStateLabel: "В сети",
				}}
			/>,
		);
		assert.equal(pillHtml.includes("span.truncate"), false, "Must not use broken DenteButton [&>span.truncate] selector");
		assert.ok(pillHtml.includes("[&amp;&gt;span]:justify-between") || pillHtml.includes("[&>span]:justify-between"));
		assert.ok(pillHtml.includes("shrink-0 flex-nowrap"), "Shield + chevron badges must stay on row 1");
		assert.equal(pillHtml.includes("<div"), false, "Must not nest invalid <div> inside DenteButton <span>");

		const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
		const sidebarHtml = renderToStaticMarkup(
			<QueryClientProvider client={client}>
				<WorkspaceSidebar
					currentView="schedule"
					role="owner"
					collapsed={false}
					onToggleCollapsed={() => {}}
					onLockSession={() => {}}
					onOpenTabletHandoff={() => {}}
				/>
			</QueryClientProvider>,
		);
		assert.equal(sidebarHtml.includes("span.truncate"), false, "Expanded sidebar footer buttons must not rely on removed .truncate class");

		const topActionsHtml = renderToStaticMarkup(
			<QueryClientProvider client={client}>
				<WorkspaceTopBarActions
					effectiveView="schedule"
					onGoToSchedule={() => {}}
					onGoToDictation={() => {}}
					showDoctorVisitShortcut={false}
					selectedWorkspaceRole="owner"
					showAdministrationTopActions={true}
					onOpenLanQr={() => {}}
					onLockSession={() => {}}
				/>
			</QueryClientProvider>,
		);
		assert.equal(topActionsHtml.includes("topbar-sound-mute-btn"), false, "Sound mute button must move out of always-on TopBar row into Profile menu");
		assert.ok(topActionsHtml.includes("min-[1560px]:inline"), "Secondary TopBar labels collapse calmly below 1560px");

		function ProfileMenuProbe() {
			const { t } = useTranslation("nav");
			return (
				<WorkspaceTopBarProfileMenu
					effectiveView="schedule"
					selectedWorkspaceRole="owner"
					showAdministrationTopActions={true}
					onOpenMobileControl={() => {}}
					onOpenLanQr={() => {}}
					onOpenQuickSwitch={() => {}}
					isSoundEnabled={true}
					onToggleSound={() => {}}
					onClose={() => {}}
					t={t}
				/>
			);
		}
		const menuHtml = renderToStaticMarkup(<ProfileMenuProbe />);
		assert.ok(menuHtml.includes('data-testid="topbar-sound-mute-btn"'), "Sound mute toggle remains accessible in Profile menu");
	});

	it("9. waveA_r3 polish: sidebar compact labels, single help icon, dynamic shift headers, >=11px clock pill, spaced initials, PatientsView compact desktop, PatientCardModal norm gating", async () => {
		const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
		const checklistHtml = renderToStaticMarkup(
			<QueryClientProvider client={client}>
				<ProgressiveSetupChecklistWidget
					role="owner"
					variant="sidebar"
					forceVisible={true}
					initialChecklist={{
						onboardingCompleted: false,
						completionPercent: 60,
						items: [
							{ key: "k1", title: "1", completed: true, href: "settings" },
							{ key: "k2", title: "2", completed: true, href: "settings" },
							{ key: "k3", title: "3", completed: true, href: "settings" },
							{ key: "k4", title: "4", completed: false, href: "settings" },
							{ key: "k5", title: "5", completed: false, href: "settings" },
						],
					}}
				/>
			</QueryClientProvider>,
		);
		assert.ok(checklistHtml.includes("Настройка: 3 из 5"));
		assert.equal(checklistHtml.includes("Запуск 3/5"), false);

		const sidebarHtml = renderToStaticMarkup(
			<QueryClientProvider client={client}>
				<WorkspaceSidebar
					currentView="schedule"
					role="owner"
					collapsed={false}
					onToggleCollapsed={() => {}}
					onLockSession={() => {}}
					onOpenTabletHandoff={() => {}}
				/>
			</QueryClientProvider>,
		);
		assert.ok(sidebarHtml.includes(">Планшет<") || sidebarHtml.includes("Планшет"));
		assert.equal(sidebarHtml.includes(">Планшет пациенту<"), false);

		const topActionsHtml = renderToStaticMarkup(
			<QueryClientProvider client={client}>
				<WorkspaceTopBarActions
					effectiveView="schedule"
					onGoToSchedule={() => {}}
					onGoToDictation={() => {}}
					showDoctorVisitShortcut={false}
					selectedWorkspaceRole="owner"
					showAdministrationTopActions={true}
					onOpenLanQr={() => {}}
					onLockSession={() => {}}
				/>
			</QueryClientProvider>,
		);
		assert.ok(topActionsHtml.includes("lucide-shield-alert"), "SOS button uses distinct ShieldAlert icon");
		assert.equal(topActionsHtml.includes("lucide-circle-alert"), false, "SOS button must not mimic help circle icon");

		assert.equal(
			formatShiftHeaderLabel(["00:00", "00:30", "13:30"], 30, "morning"),
			"Ночь и утро, 00:00–14:00",
		);
		assert.equal(
			formatShiftHeaderLabel(["08:00", "08:30", "13:30"], 30, "morning"),
			"Утро, 08:00–14:00",
		);
		assert.equal(
			formatShiftHeaderLabel(["14:00", "14:30", "19:30"], 30, "evening"),
			"Вечер, 14:00–20:00",
		);

		const clockHtml = renderToStaticMarkup(
			<ScheduleCurrentTimeIndicator
				timeSlots={["00:00", "00:30", "01:00"]}
				gridStep={30}
				dateKey="2027-01-01"
				timezone="UTC"
				baseSlotHeightPx={42}
				timeInfoOverride={{ isToday: true, currentTotalMinutes: 48, timeFormatted: "00:48" }}
			/>,
		);
		assert.ok(clockHtml.includes("text-[11px]"), "Clock pill must be >=11px");
		assert.ok(clockHtml.includes("leading-[1.18]"), "Clock pill line-height must be >=1.15");
		assert.equal(shouldHideTimeAxisLabel("01:00", 48, 30, 42), true, "01:00 label hides so 00:48 pill never overlaps");

		const mobileRowHtml = renderToStaticMarkup(
			<ScheduleMobileTimelineRow
				item={{
					type: "appointment",
					startsAtLocal: "10:00",
					endsAtLocal: "11:00",
					durationMinutes: 60,
					appointment: createTestAppointment({
						id: "appt-mob-fio",
						patientId: "pat-mob-fio",
						doctorUserId: "doc-mob-fio",
						chairId: "chair-1",
						startsAt: "2027-01-01T10:00:00.000Z",
						endsAt: "2027-01-01T11:00:00.000Z",
					}),
				}}
				effectiveDateKey="2027-01-01"
				selectedDoctorId={null}
				selectedChairId={null}
				dashboard={createTestDashboard({
					patients: [createTestPatient({ id: "pat-mob-fio", fullName: "Смирнова Екатерина Васильевна", phone: "+79164421890" })],
					clinicSettings: {
						chairs: [createTestChair({ id: "chair-1", name: "Кабинет 1", active: true })],
						staff: [createTestStaffMember({ id: "doc-mob-fio", fullName: "Орлов Алексей Викторович", role: "doctor", active: true })],
						profile: { mode: "small_clinic", timezone: "UTC" },
					},
				})}
				patientName={(pts, id) => pts.find((p) => p.id === id)?.fullName ?? "Пациент"}
				appointmentLabels={appointmentLabels}
				onSelectMobileAppt={() => {}}
			/>,
		);
		assert.ok(mobileRowHtml.includes("Смирнова Е. В."), "Short patient initials must match doctor spacing");
		assert.ok(mobileRowHtml.includes("Орлов А. В."), "Short doctor initials must keep spacing");
		assert.equal(mobileRowHtml.includes("Смирнова Е.В."), false);

		const odoHtml = renderToStaticMarkup(<PatientFirstScreenOdontogramCard patientId="pat-r3-odo" />);
		assert.ok(odoHtml.includes("Открыть формулу"));

		const sendPanelHtml = renderToStaticMarkup(
			<AppLogicProvider value={{ dashboard: createTestDashboard() }}>
				<PatientWhatsappSendPanel patientId="pat-r3-msg" patientPhone="+79164421890" patientName="Тест Пациент" />
			</AppLogicProvider>,
		);
		assert.ok(sendPanelHtml.includes('placeholder="Напишите сообщение или выберите шаблон выше"'));
		assert.ok(sendPanelHtml.includes('rows="2"'));

		const identityHtml = renderToStaticMarkup(
			<PatientTopHeaderIdentity
				patientId="pat-r3-id"
				fullName="Соколова Анна"
				initials="СА"
				birthDateStr="01.01.1990"
				phone="+7 (916)  442-18-90"
				cardNumber="№ 10"
			/>,
		);
		assert.ok(identityHtml.includes("font-sans tabular-nums"), "Phone must use proportional tabular numerals");
		assert.equal(identityHtml.includes("  442"), false, "Phone must not render double spaces");

		const generalModalHtml = renderToStaticMarkup(
			<PatientCardModal isOpen={true} onClose={() => {}} mode="view" initialTab="general" patient={DEMO_PATIENT_CATALOG[0]} />,
		);
		assert.equal(generalModalHtml.includes('data-testid="btn-somatic-healthy-norm"'), false, "Norm CTA must be hidden on non-clinical general tab");
		const generalTabTag = generalModalHtml.match(/<button\b[^>]*data-testid="tab-patient-general"[^>]*>/)?.[0] ?? "";
		assert.ok(generalTabTag.includes('title="Паспорт"'), `Expected tab-patient-general title="Паспорт", got: ${generalTabTag}`);
		assert.equal(generalTabTag.includes("Основные данные"), false);
		const mobileTabBarHtml = generalModalHtml.slice(0, generalModalHtml.indexOf('data-testid="patient-studio-detail-view"'));
		assert.equal(mobileTabBarHtml.includes("Основные данные"), false, "Tab bar & mobile dropdown must not contain 'Основные данные'");
		assert.ok(generalModalHtml.includes("Лаборатория"));
		assert.equal(generalModalHtml.includes("Лаборатория (ЗТЛ)"), false);
		assert.ok(generalModalHtml.includes("max-sm:w-11 max-sm:min-w-[44px] max-sm:px-0"), "Mobile More button must be compact 44x44 square");
		assert.equal(generalModalHtml.includes(">Карта пациента<"), false, "Idle footer must omit redundant Карта пациента label");
		assert.ok(generalModalHtml.includes('data-testid="patient-card-save-status"'), "Save status anchor stays mounted");

		const anamnesisModalHtml = renderToStaticMarkup(
			<PatientCardModal isOpen={true} onClose={() => {}} mode="view" initialTab="anamnesis" patient={DEMO_PATIENT_CATALOG[0]} />,
		);
		assert.ok(anamnesisModalHtml.includes('data-testid="btn-somatic-healthy-norm"'), "Norm CTA must render on clinical anamnesis tab");

		const insHtml = renderToStaticMarkup(
			<PatientInsuranceSection isOpen={false} onToggle={() => {}} summary="Не заполнено" />,
		);
		assert.ok(insHtml.includes("СНИЛС для налогового вычета"));
		assert.equal(insHtml.includes("СНИЛС для налогового вычета 13%"), false);
		assert.equal(insHtml.includes("ДМС и СНИЛС (вычет 13%)"), false);

		const basicRepHtml = renderToStaticMarkup(
			<PatientDemographicsBasicCard currentProfile={DEFAULT_SOMATIC_HEALTHY_NORM} onToggleAllergy={() => {}} />,
		);
		assert.ok(basicRepHtml.includes("Представитель или член семьи"));
		assert.equal(basicRepHtml.includes("Законный представитель / Член семьи"), false);

		// Day 1 empty clinic + late 23:00 slot sanity for split-day labels
		assert.equal(
			formatShiftHeaderLabel([], 30, "morning"),
			"Утро, 08:00–14:00",
		);
		assert.equal(
			formatShiftHeaderLabel(["20:00", "20:30", "21:00", "21:30"], 30, "evening"),
			"Вечер, 20:00–22:00",
		);
		// SSOT phone formatter collapses double spaces without mangling international E.164
		const { formatPhoneDisplay: ssotFormatPhoneDisplay } = await import("@dental/shared");
		assert.equal(ssotFormatPhoneDisplay("+7 (916)  442-18-90"), "+7 (916) 442-18-90");
		assert.equal(ssotFormatPhoneDisplay("+998901234567"), "+998901234567");
		assert.equal(ssotFormatPhoneDisplay("+49 30  1234567"), "+49 30 1234567");
		assert.equal(ssotFormatPhoneDisplay("+1  212 555 0100"), "+1 (212) 555-01-00");
		// Clinical formula and perio tabs must still expose Norm CTA
		for (const clinicalTab of ["formula", "perio", "radiology"] as const) {
			const tabHtml = renderToStaticMarkup(
				<PatientCardModal isOpen={true} onClose={() => {}} mode="view" initialTab={clinicalTab} patient={DEMO_PATIENT_CATALOG[0]} />,
			);
			assert.ok(tabHtml.includes('data-testid="btn-somatic-healthy-norm"'), `Norm CTA must stay on ${clinicalTab}`);
		}
		for (const nonClinicalTab of ["visits", "finance", "documents", "family", "labOrders"] as const) {
			const tabHtml = renderToStaticMarkup(
				<PatientCardModal isOpen={true} onClose={() => {}} mode="view" initialTab={nonClinicalTab} patient={DEMO_PATIENT_CATALOG[0]} />,
			);
			assert.equal(tabHtml.includes('data-testid="btn-somatic-healthy-norm"'), false, `Norm CTA must be hidden on ${nonClinicalTab}`);
		}
		assert.ok(generalModalHtml.includes('aria-labelledby="') || generalModalHtml.includes('aria-label="'), "Dialog must keep accessible name after clearing idle footer label");
	});
});
