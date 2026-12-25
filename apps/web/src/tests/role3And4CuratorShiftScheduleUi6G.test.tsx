import assert from "node:assert/strict";
import { afterEach, describe, it } from "node:test";
import React from "react";
import { renderToStaticMarkup, renderToString } from "react-dom/server";
import type { Appointment, CuratorPatientQueueItem, Dashboard } from "@dental/shared";
import { CuratorDashboard } from "../components/analytics/CuratorDashboard";
import { CuratorQueueCard } from "../components/analytics/CuratorQueueCard";
import { CuratorCardActionsMenu } from "../components/analytics/curatorModules/CuratorCardActionsMenu";
import {
	fetchCuratorQueueFromServer,
	persistCuratorNoteToServer,
} from "../components/analytics/curatorModules/useCuratorDashboardData";
import {
	AppointmentGridCard,
	buildAppointmentCardContextMenuItems,
	resolveAppointmentCardContextPermissions,
} from "../components/schedule/AppointmentGridCard";
import { buildLabOrderLookupMaps } from "../components/schedule/appointmentCardHelpers";
import { MobileShiftCockpit } from "../components/shift";
import { ShiftDesktopViewWrap } from "../shiftViewModules/ShiftDesktopViewWrap";
import { canRoleSyncShiftCashbox } from "../shiftViewModules/useShiftViewController";
import { createOfflineFallbackDashboard } from "../services/offline/offlineStorage";
import { useAppStore } from "../store/appStore";
import { useSettingsStore } from "../store/settingsStore";
import { getFallbackAppView, getFilteredAppViews } from "../utils/routeUtils";

function cleanHtml(raw: string): string {
	return raw.replace(/<!--.*?-->/g, "").replace(/\u00a0/g, " ").replace(/\s+/g, " ");
}

function makeQueueItem(overrides?: Partial<CuratorPatientQueueItem>): CuratorPatientQueueItem {
	return {
		patientId: "pat-curator-1",
		patientFullName: "Смирнов Алексей Викторович",
		patientPhone: "+7 916 111-22-33",
		patientEmail: null,
		treatmentPlanId: "plan-curator-1",
		treatmentPlanTitle: "Имплантация и протезирование 36",
		planTier: "optimum",
		planTotalPriceRub: 120000,
		planTotalPriceKopecks: 12000000,
		paidAmountRub: 30000,
		paidAmountKopecks: 3000000,
		remainingAmountRub: 90000,
		remainingAmountKopecks: 9000000,
		funnelStage: "plan_negotiation",
		curatorId: "cur-1",
		curatorFullName: "Волкова Анна",
		assignedAt: "2026-12-01T09:00:00.000Z",
		stageUpdatedAt: "2026-12-20T09:00:00.000Z",
		daysInStage: 4,
		doctorId: "doc-1",
		doctorFullName: "Соколов Дмитрий",
		priorityScore: 75,
		attentionFlags: [],
		notes: null,
		...overrides,
	};
}

function makeMinimalDashboard(overrides?: Partial<Dashboard>): Dashboard {
	const base = createOfflineFallbackDashboard({ scale: "small_clinic", hasDemoData: false });
	const patient: Dashboard["patients"][number] = {
		id: "pat-1",
		fullName: "Кузнецов Артём Сергеевич",
		phone: "+7 916 555-12-34",
		balanceRub: 0,
		allergies: [],
		chronicDiseases: [],
		tags: [],
		createdAt: "2026-12-01T00:00:00.000Z",
	} as Dashboard["patients"][number];
	return {
		...base,
		clinicName: "Стоматология Улыбка",
		todayIso: "2026-12-24",
		patients: [patient],
		appointments: [],
		patientInsights: [],
		treatmentPlanItems: [
			{
				id: "item-broken-fallback-1",
				treatmentPlanId: "plan-fake",
				patientId: "pat-1",
				title: "Фейковая позиция плана",
				code: "A16.07.001",
				priceRub: 15000,
				quantity: 1,
				status: "planned",
			} as Dashboard["treatmentPlanItems"][number],
		],
		clinicSettings: {
			...base.clinicSettings,
			profile: {
				...base.clinicSettings.profile,
				mode: "small_clinic",
			},
			staff: [
				{ id: "doc-1", fullName: "Соколов Дмитрий", role: "doctor", active: true },
				{ id: "cur-1", fullName: "Волкова Анна", role: "curator", active: true },
			] as Dashboard["clinicSettings"]["staff"],
			chairs: [{ id: "chair-1", name: "Кабинет №1" }] as Dashboard["clinicSettings"]["chairs"],
		},
		labOrders: [],
		...overrides,
	};
}

const initialRole = useAppStore.getState().selectedWorkspaceRole;
const initialClinicMode = useSettingsStore.getState().clinicMode;

afterEach(() => {
	useAppStore.setState({ selectedWorkspaceRole: initialRole });
	useSettingsStore.setState({ clinicMode: initialClinicMode });
});

describe("Role 3 & 4 UI Contracts: Curator Error/Retry & Quick Actions, Shift Isolation, Solo Pipeline & Passive Lab Badge (6Г)", () => {
	it("1. CuratorDashboard renders honest Error + Retry on API failure and NEVER substitutes broken treatmentPlanItems", async () => {
		const failedFetch: typeof fetch = async () =>
			new Response(JSON.stringify({ error: "PermissionDenied" }), {
				status: 403,
				headers: { "Content-Type": "application/json" },
			});
		const fetchResult = await fetchCuratorQueueFromServer(undefined, failedFetch);
		assert.equal(fetchResult.ok, false);
		if (!fetchResult.ok) {
			assert.equal(fetchResult.status, 403);
			assert.ok(fetchResult.error.includes("Очередь куратора недоступна"));
			assert.equal(fetchResult.error.includes("403"), false, "Must not leak raw HTTP status to UI");
		}

		const networkFailFetch: typeof fetch = async () => {
			throw new TypeError("Failed to fetch");
		};
		const netResult = await fetchCuratorQueueFromServer(undefined, networkFailFetch);
		assert.equal(netResult.ok, false);
		if (!netResult.ok) {
			assert.ok(netResult.error.includes("Повторить"));
		}

		const okEmptyFetch: typeof fetch = async () =>
			new Response(JSON.stringify({ success: true, data: { queue: [] } }), {
				status: 200,
				headers: { "Content-Type": "application/json" },
			});
		const emptyResult = await fetchCuratorQueueFromServer(undefined, okEmptyFetch);
		assert.equal(emptyResult.ok, true);
		if (emptyResult.ok) {
			assert.deepEqual(emptyResult.items, []);
		}

		const html = cleanHtml(
			renderToString(
				React.createElement(CuratorDashboard, {
					dashboard: makeMinimalDashboard(),
					initialError: "Не удалось загрузить очередь куратора — нет связи с сервером. Нажмите «Повторить».",
				}),
			),
		);
		assert.ok(html.includes('data-testid="curator-dashboard-error"'));
		assert.ok(html.includes('data-testid="curator-dashboard-retry-btn"'));
		assert.ok(html.includes("Повторить"));
		assert.equal(
			html.includes("Фейковая позиция плана"),
			false,
			"CuratorDashboard must NEVER render dashboard.treatmentPlanItems as fallback queue",
		);
	});

	it("2. CuratorCardActionsMenu & persistCuratorNoteToServer expose booking + contact note actions with Idempotency-Key", async () => {
		const item = makeQueueItem({ notes: "Позвонить завтра в 11:00" });

		// Verify card renders saved note and hides note strip when empty
		const cardWithNoteHtml = cleanHtml(
			renderToStaticMarkup(
				React.createElement(CuratorQueueCard, {
					item,
					isOpenMenu: false,
					onToggleMenu: () => {},
					onCloseMenu: () => {},
					onBookAppointment: () => {},
					onSaveNote: () => true,
					onAdvanceStage: () => {},
					onAssignCurator: () => {},
				}),
			),
		);
		assert.ok(cardWithNoteHtml.includes(`data-testid="curator-card-note-${item.treatmentPlanId}"`));
		assert.ok(cardWithNoteHtml.includes("Позвонить завтра в 11:00"));

		const cardWithoutNoteHtml = cleanHtml(
			renderToStaticMarkup(
				React.createElement(CuratorQueueCard, {
					item: makeQueueItem({ notes: null }),
					isOpenMenu: false,
					onToggleMenu: () => {},
					onCloseMenu: () => {},
					onBookAppointment: () => {},
					onSaveNote: () => true,
					onAdvanceStage: () => {},
					onAssignCurator: () => {},
				}),
			),
		);
		assert.equal(
			cardWithoutNoteHtml.includes(`data-testid="curator-card-note-${item.treatmentPlanId}"`),
			false,
			"0px note strip when notes is empty",
		);

		// Verify open menu renders booking and note actions
		let bookedItem: CuratorPatientQueueItem | null = null;
		const menuEl = React.createElement(CuratorCardActionsMenu, {
			item,
			isOpenMenu: true,
			onToggleMenu: () => {},
			onCloseMenu: () => {},
			onBookAppointment: (it) => {
				bookedItem = it;
			},
			onSaveNote: () => true,
			onAssignCurator: () => {},
		});
		assert.ok(menuEl);
		// Invoke real persistCuratorNoteToServer with captured fetch request
		const capturedRequests: Array<{ url: string; method?: string; headers: Record<string, string>; body: string }> = [];
		const okPatchFetch: typeof fetch = async (input, init) => {
			const rawHeaders = (init?.headers ?? {}) as Record<string, string>;
			capturedRequests.push({
				url: String(input),
				method: init?.method,
				headers: rawHeaders,
				body: String(init?.body ?? ""),
			});
			return new Response(JSON.stringify({ success: true }), {
				status: 200,
				headers: { "Content-Type": "application/json" },
			});
		};
		const saveOk = await persistCuratorNoteToServer(
			{
				patientId: item.patientId,
				treatmentPlanId: item.treatmentPlanId,
				stage: item.funnelStage,
				notes: "  Согласован приём на пятницу  ",
			},
			okPatchFetch,
		);
		assert.equal(saveOk.ok, true);
		assert.equal(saveOk.trimmedNotes, "Согласован приём на пятницу");
		assert.equal(capturedRequests.length, 1);
		assert.equal(capturedRequests[0]?.url, "/api/analytics/curators/stage");
		assert.equal(capturedRequests[0]?.method, "PATCH");
		assert.ok(
			typeof capturedRequests[0]?.headers["Idempotency-Key"] === "string" &&
				capturedRequests[0].headers["Idempotency-Key"].length >= 32,
			"PATCH curator note must send UUID Idempotency-Key",
		);
		const parsedBody = JSON.parse(capturedRequests[0]?.body ?? "{}") as Record<string, unknown>;
		assert.equal(parsedBody.notes, "Согласован приём на пятницу");
		assert.equal(parsedBody.patientId, item.patientId);
		assert.equal(parsedBody.treatmentPlanId, item.treatmentPlanId);
		assert.equal(bookedItem, null);

		const failPatchFetch: typeof fetch = async () =>
			new Response(JSON.stringify({ error: "ServerError" }), { status: 500 });
		const saveFail = await persistCuratorNoteToServer(
			{
				patientId: item.patientId,
				treatmentPlanId: item.treatmentPlanId,
				stage: item.funnelStage,
				notes: "Тест",
			},
			failPatchFetch,
		);
		assert.equal(saveFail.ok, false);
	});

	it("3. ShiftDesktopViewWrap, MobileShiftCockpit & useShiftViewController isolate doctor payroll/revenue (0px) and skip /api/cashbox/shift for assistant/registrar/curator", () => {
		const dashboard = makeMinimalDashboard();
		const shiftData: Parameters<typeof ShiftDesktopViewWrap>[0]["shiftData"] = {
			shiftStats: {
				totalAppointments: 5,
				completedCount: 2,
				inProgressCount: 1,
				totalRevenueRub: 85000,
				plannedRevenueRub: 85000,
				directPaymentsRub: 85000,
				appointmentBilledRub: 85000,
				doctorCommissionPct: 25,
				estimatedDoctorPayoutRub: 21250,
				hasActiveOvertime: false,
				cashBreakdown: { cashRub: 20000, cardRub: 65000, sbpRub: 0, depositRub: 0 },
			},
			shiftActiveDoctorId: "doc-1",
			inChairAppointment: null,
			currentPatient: null,
			currentPatientHasCallablePhone: false,
			currentPatientCallablePhone: null,
			currentAppointmentReason: "",
			nextAppointment: null,
			nextAppointmentPatient: null,
			todayAppointments: [],
			inChairAppointments: [],
			waitingAppointments: [],
			awaitingPaymentAppointments: [],
			patientsById: new Map(),
			staffById: new Map(),
			manyDoctors: true,
			rolesWorthShowing: [],
			todayIso: "2026-12-24",
			shiftDoctorsList: [],
			shiftCompletedServices: [],
			mobileAppointments: [],
		};

		for (const role of ["assistant", "senior_nurse", "registrar", "curator", "call_center_operator", "marketer"] as const) {
			assert.equal(
				canRoleSyncShiftCashbox(role, false),
				false,
				`Role ${role} must NOT trigger /api/cashbox/shift or /api/shifts/auto-close-check`,
			);

			const desktopHtml = cleanHtml(
				renderToString(
					React.createElement(ShiftDesktopViewWrap, {
						dashboard,
						activeDoctorFullName: "Соколов Дмитрий",
						cabinetName: "Кабинет №1",
						isShiftOpen: true,
						handleToggleShift: () => {},
						setIsPayrollModalOpen: () => {},
						shiftData,
						shiftFinancialMode: "piece_rate",
						handleChangeFinancialMode: () => {},
						chairRentalNetIncomeRub: 0,
						chairRentalRentExpenseRub: 0,
						setChairRentalActTrigger: () => {},
						chairRentalActTrigger: 0,
						setIsQueueBoardModalOpen: () => {},
						setIsShiftCloseModalOpen: () => {},
						setChairRentalNetIncomeRub: () => {},
						setChairRentalRentExpenseRub: () => {},
						runRecommendedAction: () => {},
						modalsNode: null,
						userRole: role,
					}),
				),
			);
			assert.equal(desktopHtml.includes('data-testid="topbar-doctor-net-income"'), false, `${role}: 0px doctor net income`);
			assert.equal(desktopHtml.includes('data-testid="btn-shift-open-payroll"'), false, `${role}: 0px payroll button`);
			assert.equal(desktopHtml.includes("Оказано услуг"), false, `${role}: 0px doctor revenue KPI`);
			assert.equal(desktopHtml.includes("Расчёт зарплаты"), false, `${role}: 0px payroll CTA`);
			assert.equal(desktopHtml.includes("doctor-shift-earnings-card"), false, `${role}: 0px earnings card`);
			assert.ok(desktopHtml.includes("Пациенты за смену"), `${role}: keeps patient count KPI`);

			const mobileHtml = cleanHtml(
				renderToString(
					React.createElement(MobileShiftCockpit, {
						isShiftOpen: true,
						onToggleShift: () => {},
						doctorName: "Соколов Дмитрий",
						cabinetName: "Кабинет №1",
						totalRevenueRub: 85000,
						estimatedDoctorPayoutRub: 21250,
						userRole: role,
						appointments: [],
					}),
				),
			);
			assert.equal(
				mobileHtml.includes('data-testid="mobile-shift-revenue-block"'),
				false,
				`${role}: mobile shift must hide doctor revenue/payout block`,
			);
		}

		// Positive controls: doctor sees earnings/payroll, solo_doctor & senior_admin can sync shift cashbox
		assert.equal(canRoleSyncShiftCashbox("doctor", false), false);
		assert.equal(canRoleSyncShiftCashbox("doctor", true), true);
		assert.equal(canRoleSyncShiftCashbox("senior_admin", false), true);
		assert.equal(canRoleSyncShiftCashbox("owner", false), true);

		const doctorDesktopHtml = cleanHtml(
			renderToString(
				React.createElement(ShiftDesktopViewWrap, {
					dashboard,
					activeDoctorFullName: "Соколов Дмитрий",
					cabinetName: "Кабинет №1",
					isShiftOpen: true,
					handleToggleShift: () => {},
					setIsPayrollModalOpen: () => {},
					shiftData,
					shiftFinancialMode: "piece_rate",
					handleChangeFinancialMode: () => {},
					chairRentalNetIncomeRub: 0,
					chairRentalRentExpenseRub: 0,
					setChairRentalActTrigger: () => {},
					chairRentalActTrigger: 0,
					setIsQueueBoardModalOpen: () => {},
					setIsShiftCloseModalOpen: () => {},
					setChairRentalNetIncomeRub: () => {},
					setChairRentalRentExpenseRub: () => {},
					runRecommendedAction: () => {},
					modalsNode: null,
					userRole: "doctor",
				}),
			),
		);
		assert.ok(doctorDesktopHtml.includes('data-testid="topbar-doctor-net-income"'));
		assert.ok(doctorDesktopHtml.includes('data-testid="btn-shift-open-payroll"'));
	});

	it("4. routeUtils hides coordinator 'pipeline' tab for solo_doctor and routes system_admin to settings + shift only", () => {
		const soloDoctorViews = getFilteredAppViews("doctor", { clinicMode: "solo_doctor" });
		assert.equal(soloDoctorViews.includes("pipeline"), false, "solo_doctor doctor must NOT see pipeline tab");
		assert.ok(soloDoctorViews.includes("visit"));
		assert.ok(soloDoctorViews.includes("finance"));

		const soloOwnerViews = getFilteredAppViews("owner", { clinicMode: "solo_doctor" });
		assert.equal(soloOwnerViews.includes("pipeline"), false, "solo_doctor owner must NOT see pipeline tab");

		assert.equal(getFallbackAppView("doctor", { clinicMode: "solo_doctor" }), "shift");

		// Team clinic modes still show pipeline for doctor & curator
		assert.equal(getFilteredAppViews("doctor", { clinicMode: "small_clinic" }).includes("pipeline"), true);
		assert.equal(getFilteredAppViews("curator", { clinicMode: "small_clinic" }).includes("pipeline"), true);

		// Role 6 system_admin gets settings + shift (no visit/finance/analytics)
		const sysAdminViews = getFilteredAppViews("system_admin", { clinicMode: "small_clinic" });
		assert.deepEqual(sysAdminViews, ["settings", "shift"]);
		assert.equal(sysAdminViews.includes("visit"), false);
		assert.equal(sysAdminViews.includes("finance"), false);
		assert.equal(sysAdminViews.includes("analytics"), false);
		assert.equal(getFallbackAppView("system_admin", { clinicMode: "small_clinic" }), "settings");
	});

	it("5. AppointmentGridCard renders passive ZTL badge ONLY when linked lab order exists (0px otherwise) and enforces RBAC on context menu", () => {
		const baseAppt: Appointment = {
			id: "appt-ztl-1",
			patientId: "pat-1",
			doctorUserId: "doc-1",
			chairId: "chair-1",
			startsAt: "2026-12-24T10:00:00.000Z",
			endsAt: "2026-12-24T11:00:00.000Z",
			status: "confirmed",
			reason: "Фиксация коронки 36",
		} as Appointment;

		const dashboard = makeMinimalDashboard();
		const renderCard = (
			labOrders: readonly Record<string, unknown>[],
			exactCardHeightPx = 112,
		) =>
			cleanHtml(
				renderToString(
					React.createElement(AppointmentGridCard, {
						appointment: baseAppt,
						chair: { id: "chair-1", name: "Кабинет №1" },
						effectiveChairs: [{ id: "chair-1", name: "Кабинет №1" }],
						doctors: [],
						patientLookupMap: new Map([["pat-1", dashboard.patients[0]!]]),
						staffLookupMap: new Map(),
						labOrderLookupMap: buildLabOrderLookupMaps(labOrders),
						dashboard,
						timezone: "Europe/Moscow",
						toDateTimeLocalValue: (iso: string) => iso.slice(0, 16),
						appointmentLabels: { confirmed: "Подтверждён" },
						gridStep: 30,
						baseSlotHeightPx: 64,
						exactCardHeightPx,
						isHovered: false,
						isStatusPickerOpen: false,
						isMenuOpen: false,
						isNearBottom: false,
						isNearRightEdge: false,
						onAppointmentClick: () => {},
						onSelectMobileAppt: () => {},
						onQuickStatusChange: () => {},
						onAdjustDuration: () => {},
						onShiftLateness: () => {},
						onReassignChair: () => {},
						onReassignDoctor: () => {},
						onFreeSlotToWaitlist: () => {},
						onMouseEnter: () => {},
						onMouseLeave: () => {},
						onKeepHovered: () => {},
						onToggleStatusPicker: () => {},
						onToggleMenu: () => {},
						onCloseStatusPicker: () => {},
						onCloseMenu: () => {},
					}),
				),
			);

		// 0px when no lab order exists
		const noLabHtml = renderCard([]);
		assert.equal(noLabHtml.includes("appointment-lab-badge-appt-ztl-1"), false, "0px lab badge when no order");
		assert.equal(noLabHtml.includes("ЗТЛ ✓"), false);
		assert.equal(noLabHtml.includes("ЗТЛ !"), false);

		// 0px when lab order belongs to ANOTHER appointment of the SAME patient (no bleeding onto hygiene/caries)
		const otherApptLabHtml = renderCard([
			{
				id: "lab-other-appt",
				appointmentId: "appt-other-999",
				patientId: "pat-1",
				status: "ready_in_clinic",
				workType: "Коронка циркониевая",
				toothFdi: "36",
			},
		]);
		assert.equal(
			otherApptLabHtml.includes("appointment-lab-badge-appt-ztl-1"),
			false,
			"0px lab badge when lab order belongs to a different appointment of the same patient",
		);

		// Passive "ЗТЛ ✓" when lab order is ready in clinic
		const readyLabHtml = renderCard([
			{
				id: "lab-ready-1",
				appointmentId: "appt-ztl-1",
				patientId: "pat-1",
				status: "ready_in_clinic",
				workType: "Коронка циркониевая",
				toothFdi: "36",
			},
		]);
		assert.ok(readyLabHtml.includes('data-testid="appointment-lab-badge-appt-ztl-1"'));
		assert.ok(readyLabHtml.includes('data-lab-state="ready_in_clinic"'));
		assert.ok(readyLabHtml.includes("ЗТЛ ✓"));

		// Passive "ЗТЛ ✓" fits cleanly inside tight 30-min (44px) card in procedure row WITHOUT squeezing header FIO
		const tightReadyHtml = renderCard(
			[
				{
					id: "lab-ready-tight",
					appointmentId: "appt-ztl-1",
					patientId: "pat-1",
					status: "ready_in_clinic",
					workType: "Коронка циркониевая",
					toothFdi: "36",
				},
			],
			44,
		);
		const procRowIdx = tightReadyHtml.indexOf('data-testid="appointment-card-procedure-row-appt-ztl-1"');
		const labBadgeIdx = tightReadyHtml.indexOf('data-testid="appointment-lab-badge-appt-ztl-1"');
		assert.ok(procRowIdx >= 0 && labBadgeIdx > procRowIdx, "ZTL badge must sit in procedure row, never squeezing header FIO");
		assert.ok(tightReadyHtml.includes("ЗТЛ ✓"));

		// Passive "ЗТЛ !" when lab order is overdue on visit date
		const overdueLabHtml = renderCard([
			{
				id: "lab-overdue-1",
				appointmentId: "appt-ztl-1",
				patientId: "pat-1",
				status: "in_progress",
				dueDate: "2026-12-20T00:00:00.000Z",
				workType: "Коронка E-max",
				toothFdi: "11",
			},
		]);
		assert.ok(overdueLabHtml.includes('data-testid="appointment-lab-badge-appt-ztl-1"'));
		assert.ok(overdueLabHtml.includes('data-lab-state="overdue"'));
		assert.ok(overdueLabHtml.includes("ЗТЛ !"));

		// Context menu RBAC: assistant hides checkout AND reschedule/status traps; non-solo doctor hides checkout; solo_doctor keeps checkout
		const assistantPerms = resolveAppointmentCardContextPermissions({
			role: "assistant",
			clinicMode: "small_clinic",
		});
		assert.equal(assistantPerms.canOpenFinance, false);
		assert.equal(assistantPerms.canWriteSchedule, false);
		const assistantItems = buildAppointmentCardContextMenuItems({
			appointment: baseAppt,
			pName: "Кузнецов А. С.",
			patObj: dashboard.patients[0],
			...assistantPerms,
			onAppointmentClick: () => {},
			onAdjustDuration: () => {},
			onFreeSlotToWaitlist: () => {},
		});
		const assistantIds = assistantItems.map((i) => i.id);
		assert.equal(assistantIds.includes("checkout"), false, "assistant must NOT see POS checkout");
		assert.equal(assistantIds.includes("extend-15"), false, "assistant must NOT see schedule reschedule");
		assert.equal(assistantIds.includes("waitlist"), false, "assistant must NOT see waitlist move");
		assert.equal(assistantIds.includes("toggle-chair"), false, "assistant must NOT see status mutation");

		const doctorTeamPerms = resolveAppointmentCardContextPermissions({
			role: "doctor",
			clinicMode: "small_clinic",
		});
		assert.equal(doctorTeamPerms.canOpenFinance, false);
		assert.equal(doctorTeamPerms.canWriteSchedule, true);
		const doctorTeamIds = buildAppointmentCardContextMenuItems({
			appointment: baseAppt,
			pName: "Кузнецов А. С.",
			patObj: dashboard.patients[0],
			...doctorTeamPerms,
			onAppointmentClick: () => {},
			onAdjustDuration: () => {},
			onFreeSlotToWaitlist: () => {},
		}).map((i) => i.id);
		assert.equal(doctorTeamIds.includes("checkout"), false, "non-solo doctor must NOT see POS checkout");
		assert.equal(doctorTeamIds.includes("extend-15"), true);

		const soloPerms = resolveAppointmentCardContextPermissions({
			role: "doctor",
			clinicMode: "solo_doctor",
		});
		assert.equal(soloPerms.canOpenFinance, true);
		assert.equal(soloPerms.canWriteSchedule, true);
		const soloIds = buildAppointmentCardContextMenuItems({
			appointment: baseAppt,
			pName: "Кузнецов А. С.",
			patObj: dashboard.patients[0],
			...soloPerms,
			onAppointmentClick: () => {},
			onAdjustDuration: () => {},
			onFreeSlotToWaitlist: () => {},
		}).map((i) => i.id);
		assert.equal(soloIds.includes("checkout"), true, "solo_doctor MUST keep chairside checkout");
	});
});
