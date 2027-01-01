import assert from "node:assert/strict";
import { describe, it } from "node:test";
import React from "react";
import { renderToStaticMarkup, renderToString } from "react-dom/server";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { staffRoleSchema, type ClinicMode, type StaffRole } from "@dental/shared";
import { getFilteredAppViews, type AppView } from "../utils/routeUtils";
import { visibleStaffRoles } from "../lib/clinicCapabilities";
import { roleFocusOrder } from "../constants/onboardingConstants";
import { useAppStore } from "../store/appStore";
import { useSettingsStore } from "../store/settingsStore";
import { DoctorShiftCashSection } from "../components/shift/DoctorShiftCashSection";
import { DoctorShiftCashChannelsGrid } from "../components/shift/cashSection/DoctorShiftCashChannelsGrid";
import { ShiftKpiMetricStrip } from "../components/shift/controlBarModules/ShiftKpiMetricStrip";
import { MobileShiftHeroCard } from "../components/shift/mobileCockpit/MobileShiftHeroCard";
import { DoctorShiftVisitsKpiSection } from "../components/shift/DoctorShiftVisitsKpiSection";
import { ShiftTodoListSection } from "../components/shift/ShiftTodoListSection";
import { FinanceTabsNavBar } from "../views/financeView/FinanceTabsNavBar";
import { VisitBillingActionsFooter } from "../components/visit/billing/VisitBillingActionsFooter";
import { PatientCockpitFeatureGrid } from "../components/shift/PatientCockpitFeatureGrid";

function cleanHtml(raw: string): string {
	return raw.replace(/<!--.*?-->/g, "").replace(/\u00a0/g, " ").replace(/\s+/g, " ");
}

const ALL_MODES: readonly ClinicMode[] = [
	"solo_doctor",
	"one_chair",
	"small_clinic",
	"network_clinic",
];

describe("F13: 16 Roles × 4 Clinic Modes Matrix & DoctorShift Cash/Hardcode Purge", () => {
	it("enforces strict role-by-mode view access across all 16 StaffRole values × 4 ClinicMode values", () => {
		const roles: readonly StaffRole[] = staffRoleSchema.options;
		assert.equal(roles.length, 16);

		for (const mode of ALL_MODES) {
			for (const role of roles) {
				const views: readonly AppView[] = getFilteredAppViews(role, { clinicMode: mode });
				assert.ok(views.length > 0, `${mode}/${role} must have >= 1 view`);

				if (role === "registrar") {
					assert.equal(views.includes("scanner"), false, `${mode}/registrar must NEVER see sterilization scanner`);
					assert.equal(views.includes("analytics"), false, `${mode}/registrar must NEVER see P&L analytics`);
					assert.equal(views.includes("shift"), true, `${mode}/registrar must see shift`);
				}
				if (role === "doctor" && mode !== "solo_doctor") {
					assert.equal(views.includes("inventory"), false, `${mode}/doctor must NEVER see warehouse inventory`);
					assert.equal(views.includes("settings"), false, `${mode}/doctor must NEVER see clinic settings`);
					assert.equal(views.includes("scanner"), false, `${mode}/doctor must NEVER see sterilization scanner`);
				}
				if (role === "doctor" && mode === "solo_doctor") {
					assert.equal(views.includes("finance"), true, "solo_doctor must keep chairside finance");
					assert.equal(views.includes("analytics"), true, "solo_doctor must keep own analytics");
					assert.equal(views.includes("settings"), true, "solo_doctor must keep own clinic settings");
				}
				if (role === "senior_admin") {
					assert.equal(views.includes("shift"), true, `${mode}/senior_admin must have shift`);
					assert.equal(views.includes("analytics"), false, `${mode}/senior_admin must NEVER have P&L`);
				}
				if (role === "call_center_operator") {
					assert.deepEqual(views, ["shift", "leads", "schedule", "communications", "patients"]);
				}
				if (role === "marketer") {
					assert.deepEqual(views, ["marketing", "leads", "analytics"]);
				}
				if (role === "dental_technician") {
					assert.deepEqual(views, ["lab"]);
				}
				if (role === "system_admin") {
					assert.deepEqual(views, ["settings", "shift"]);
				}
				if (role === "admin") {
					assert.equal(views.includes("analytics"), false, `${mode}/admin must NEVER have P&L`);
				}
				if (role === "curator") {
					assert.equal(views.includes("finance"), false, "curator must NOT see cashbox");
					assert.equal(views.includes("analytics"), false, "curator must NOT see P&L");
				}
			}

			const rolesInMode = visibleStaffRoles(roleFocusOrder, mode);
			if (mode === "solo_doctor") {
				assert.deepEqual(rolesInMode, ["doctor", "owner"]);
			} else if (mode === "small_clinic" || mode === "network_clinic") {
				assert.ok(rolesInMode.includes("call_center_operator"));
				assert.ok(rolesInMode.includes("marketer"));
				assert.ok(rolesInMode.includes("dental_technician"));
				assert.ok(rolesInMode.includes("curator"));
			}
		}
	});

	it("DoctorShiftCashSection hides cashbox, POS, SBP 0.4%, deposits and encashment from doctor AND owner on DoctorShift", () => {
		for (const role of ["doctor", "solo_doctor", "head_doctor", "owner"] as const) {
			const html = cleanHtml(
				renderToString(
					React.createElement(DoctorShiftCashSection, {
						totalRevenueRub: 45000,
						doctorCommissionPct: null,
						estimatedDoctorPayoutRub: 0,
						doctorFullName: "Д-р Лечащий врач",
						userRole: role,
						completedPatientsCount: 2,
						totalAppointmentsCount: 3,
					}),
				),
			);
			assert.ok(html.includes("doctor-shift-earnings-card"), `${role} must see personal earnings card`);
			assert.equal(html.includes("Касса смены и инкассация"), false, `${role} must NEVER see safe encashment on DoctorShift`);
			assert.equal(html.includes("Наличные в кассе"), false, `${role} must NEVER see cash drawer`);
			assert.equal(html.includes("POS-эквайринг"), false, `${role} must NEVER see POS acquiring`);
			assert.equal(html.includes("Комиссия 0.4%"), false, `${role} must NEVER see hardcoded 0.4%`);
			assert.equal(html.includes("Списание депозитов"), false, `${role} must NEVER see deposits`);
			assert.equal(html.includes("30%"), false, `${role} must NEVER see fabricated 30%`);
		}

		for (const nonDoctorRole of ["registrar", "assistant", "senior_nurse", "curator", "call_center_operator", "marketer", "dental_technician"] as const) {
			const emptyHtml = renderToStaticMarkup(
				React.createElement(DoctorShiftCashSection, {
					totalRevenueRub: 0,
					doctorCommissionPct: null,
					estimatedDoctorPayoutRub: 0,
					userRole: nonDoctorRole,
				}),
			);
			assert.equal(emptyHtml, "", `DoctorShiftCashSection must render 0px for ${nonDoctorRole}`);
		}
	});

	it("DoctorShiftCashChannelsGrid, ShiftKpiMetricStrip, and MobileShiftHeroCard have ZERO hardcoded 0.4% or 30% fallbacks", () => {
		const gridHtml = cleanHtml(
			renderToStaticMarkup(
				React.createElement(DoctorShiftCashChannelsGrid, {
					cashRub: 1000,
					cardRub: 2000,
					sbpRub: 500,
					depositRub: 0,
				}),
			),
		);
		assert.equal(gridHtml.includes("0.4%"), false, "Channels grid must NOT hardcode 0.4%");
		assert.ok(gridHtml.includes("Быстрый перевод по QR"));

		const kpiHtml = cleanHtml(
			renderToStaticMarkup(
				React.createElement(ShiftKpiMetricStrip, {
					shiftStats: {
						totalAppointments: 0,
						completedCount: 0,
						inProgressCount: 0,
						totalRevenueRub: 0,
						doctorCommissionPct: null,
						estimatedDoctorPayoutRub: 0,
						hasActiveOvertime: false,
					},
					isChairRental: false,
					chairRentalNetIncomeRub: 0,
					chairRentalRentExpenseRub: 0,
					onOpenPayrollModal: () => {},
				}),
			),
		);
		assert.ok(kpiHtml.includes("Ваш гонорар"));
		assert.equal(kpiHtml.includes("30%"), false, "KPI strip must NOT fabricate 30%");
		assert.equal(kpiHtml.includes("Оказано услуг (касса)"), false, "KPI strip must NOT label doctor output as cashbox");

		const mobileHtml = cleanHtml(
			renderToStaticMarkup(
				React.createElement(MobileShiftHeroCard, {
					userRole: "owner",
				}),
			),
		);
		assert.equal(mobileHtml.includes("42 500"), false, "Mobile hero must NOT have 42500 demo stub");
		assert.equal(mobileHtml.includes("15 000"), false, "Mobile hero must NOT have 15000 demo stub");
		assert.equal(mobileHtml.includes("30%"), false, "Mobile hero must NOT have 30% stub");
		assert.equal(mobileHtml.includes("mobile-shift-channels-grid"), false, "Owner on DoctorShift mobile must NOT see cash channels grid");
	});

	it("DoctorShiftVisitsKpiSection collapses duplicate empty state and hides Оплата (0) tab for non-cashier doctors", () => {
		const emptyDocHtml = cleanHtml(
			renderToStaticMarkup(
				React.createElement(DoctorShiftVisitsKpiSection, {
					todayAppointments: [],
					inChairAppointments: [],
					waitingAppointments: [],
					awaitingPaymentAppointments: [],
					patientsById: new Map(),
					staffById: new Map(),
					canOpenCashier: false,
				}),
			),
		);
		assert.equal(emptyDocHtml.includes("На сегодня записей нет"), false, "Must NOT duplicate empty state below DoctorShiftEmptyChairHero");
		assert.equal(emptyDocHtml.includes("Оплата (0)"), false, "Doctor must NOT see Оплата (0) filter tab");

		const doneVisit = {
			id: "appt-1",
			patientId: "pat-1",
			startsAt: "2026-12-07T09:00:00.000Z",
			endsAt: "2026-12-07T10:00:00.000Z",
			status: "completed",
			reason: "Осмотр",
		};
		const docWithVisitsHtml = cleanHtml(
			renderToStaticMarkup(
				React.createElement(DoctorShiftVisitsKpiSection, {
					todayAppointments: [doneVisit],
					inChairAppointments: [],
					waitingAppointments: [],
					awaitingPaymentAppointments: [doneVisit],
					patientsById: new Map([["pat-1", { id: "pat-1", fullName: "Иванов И. И." }]]),
					staffById: new Map(),
					canOpenCashier: false,
				}),
			),
		);
		assert.equal(docWithVisitsHtml.includes("Оплата ("), false, "Non-cashier doctor must NOT see Оплата tab");
		assert.equal(docWithVisitsHtml.includes("На кассу"), false, "Non-cashier doctor must NOT see На кассу button");
		assert.ok(docWithVisitsHtml.includes("Медкарта"));
	});

	it("ShiftTodoListSection cleanly renders empty state without manager audit spam", () => {
		const todoHtml = cleanHtml(
			renderToStaticMarkup(
				React.createElement(ShiftTodoListSection, {
					visibleRecommendedActions: [],
					patientsById: new Map(),
					onRunRecommendedAction: () => {},
				}),
			),
		);
		assert.equal(todoHtml.includes("Импортов: 0"), false);
		assert.equal(todoHtml.includes("Донастроить режим клиники"), false);
		assert.equal(todoHtml, "", "Mandate 8ba/08P: empty shift todo list renders 0px noise (null)");
	});

	it("Cross-screen isolation: FinanceTabsNavBar hides Зарплата врачей from registrar, VisitBillingActionsFooter adapts for doctor, PatientCockpitFeatureGrid hides Оплаты", () => {
		const prevRole = useAppStore.getState().selectedWorkspaceRole;
		const prevMode = useSettingsStore.getState().clinicMode;
		const qc = new QueryClient();
		try {
			useSettingsStore.setState({ clinicMode: "small_clinic" });
			useAppStore.setState({ selectedWorkspaceRole: "registrar" });
			const regFinanceHtml = cleanHtml(
				renderToString(
					React.createElement(
						QueryClientProvider,
						{ client: qc },
						React.createElement(FinanceTabsNavBar, {
							activeTab: "cashbox",
							onSelectTab: () => {},
							userRole: "registrar",
						}),
					),
				),
			);
			assert.equal(regFinanceHtml.includes("tab-doctor-payroll"), false, "Registrar must NOT see Зарплата врачей tab");

			const ownerFinanceHtml = cleanHtml(
				renderToString(
					React.createElement(
						QueryClientProvider,
						{ client: qc },
						React.createElement(FinanceTabsNavBar, {
							activeTab: "cashbox",
							onSelectTab: () => {},
							userRole: "owner",
						}),
					),
				),
			);
			assert.ok(ownerFinanceHtml.includes("tab-doctor-payroll"), "Owner MUST see Зарплата врачей tab");

			const docVisitFooterHtml = cleanHtml(
				renderToStaticMarkup(
					React.createElement(VisitBillingActionsFooter, {
						isSaving: false,
						totals: { subtotalRub: 5000, totalDiscountRub: 0, totalDueRub: 5000, isWarranty100: false, effectiveDmsCoverageRub: 0, itemsCount: 1 },
						effectiveDmsCoverage: 0,
						onSave: () => {},
						onPrintEstimate: () => {},
						onOpenDmsModal: () => {},
						onOpenPaymentModal: () => {},
						userRole: "doctor",
						clinicMode: "small_clinic",
					}),
				),
			);
			assert.ok(docVisitFooterHtml.includes("Передать в кассу"), "Non-solo doctor must send bill to cashier instead of taking payment");
			assert.equal(docVisitFooterHtml.includes("Оплатить в кассу"), false);

			const soloVisitFooterHtml = cleanHtml(
				renderToStaticMarkup(
					React.createElement(VisitBillingActionsFooter, {
						isSaving: false,
						totals: { subtotalRub: 5000, totalDiscountRub: 0, totalDueRub: 5000, isWarranty100: false, effectiveDmsCoverageRub: 0, itemsCount: 1 },
						effectiveDmsCoverage: 0,
						onSave: () => {},
						onPrintEstimate: () => {},
						onOpenDmsModal: () => {},
						onOpenPaymentModal: () => {},
						userRole: "doctor",
						clinicMode: "solo_doctor",
					}),
				),
			);
			assert.ok(soloVisitFooterHtml.includes("Оплатить в кассу"), "Solo doctor keeps chairside payment CTA");

			const docCockpitGridHtml = cleanHtml(
				renderToStaticMarkup(
					React.createElement(PatientCockpitFeatureGrid, {
						activeUsableDocuments: [],
						activeCommunicationTasks: [],
						activeImagingStudies: [],
						userRole: "doctor",
						clinicMode: "small_clinic",
					}),
				),
			);
			assert.equal(docCockpitGridHtml.includes("Оплаты"), false, "Non-solo doctor PatientCockpitFeatureGrid must hide Оплаты tile");
		} finally {
			useAppStore.setState({ selectedWorkspaceRole: prevRole });
			useSettingsStore.setState({ clinicMode: prevMode });
		}
	});
});
