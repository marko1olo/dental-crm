import assert from "node:assert/strict";
import { describe, it } from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { ManagerialPnlReport, StaffProfileExtended } from "@dental/shared";
import { normalizeServiceCategoryRu } from "../components/analytics/analyticsCatalogData";
import { ExecutiveAnalyticsStudioFooter } from "../components/analytics/studio/ExecutiveAnalyticsStudioFooter";
import { ExecutiveAnalyticsStudioHeader } from "../components/analytics/studio/ExecutiveAnalyticsStudioHeader";
import { ExecutiveAnalyticsKpiGrid, formatRuPercent } from "../components/analytics/studio/ExecutiveAnalyticsKpiGrid";
import { createEmptyAnalyticsState } from "../components/analytics/analyticsCatalogData";
import { sanitizeClinicalEvidenceItemTitle } from "../features/medlegal/medlegalCopyHelpers";
import {
	formatHoursRu,
	formatReconciliationDiscrepancyMessage,
	PnlActionFooter,
	PnlIndirectCostsSection,
} from "../components/finance/pnl/dashboardModules/index";
import { MaterialBomHeaderStats } from "../components/inventory/bomModules/MaterialBomHeaderStats";
import { MaterialBomListTable } from "../components/inventory/bomModules/MaterialBomListTable";
import { MaterialBomStatsCards } from "../components/inventory/bomModules/MaterialBomStatsCards";
import { DoctorPayrollStudioModal } from "../components/payroll/DoctorPayrollStudioModal";
import { PayrollSummaryTable } from "../components/payroll/PayrollSummaryTable";
import type {
	DoctorPayrollSummary,
	PayrollDoctorProfile,
} from "../components/payroll/payrollCatalogData";
import { StaffMemberCardActions } from "../components/settings/staff/StaffMemberCardActions";
import { buildOffboardingToastMessage } from "../components/settings/staff/security/staffOffboardingHelpers";
import { DenteDateInput, formatIsoDateKeyRu } from "../components/ui/DenteDateInput";
import { MedLegalRisksTab } from "../features/medlegal/studio/MedLegalRisksTab";
import { MedLegalShieldStudio } from "../features/medlegal/studio/MedLegalShieldStudio";

const UUID_RE = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i;

function normalizeSpaces(html: string): string {
	return html.replace(/<!--.*?-->/g, "").replace(/\u00a0/g, " ").replace(/\s+/g, " ");
}

const SAMPLE_STAFF_MEMBER: StaffProfileExtended = {
	id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
	organizationId: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
	fullName: "Волков Алексей Сергеевич",
	role: "doctor",
	specialties: ["general"],
	phone: "+79991234567",
	email: "volkov@clinic.ru",
	active: true,
	color: "#0d9488",
	assignedBranches: [],
	assignedCabinetRooms: [],
	assignedChairIds: [],
	priceCategory: "standard",
	baseSalaryRub: 0,
	baseSalaryKopecks: 0,
	commissionPct: 25,
	materialCostDeductionPct: 0,
	labCostDeductionPct: 0,
	canSignMedicalRecords: true,
	canManageMoney: false,
	canManageImports: false,
	hasPinCode: false,
	hasPassword: true,
	passwordEntropyBits: 60,
	isSessionActive: false,
	createdAt: "2026-12-01T00:00:00.000Z",
	updatedAt: "2026-12-01T00:00:00.000Z",
};

const SAMPLE_DOCTOR: PayrollDoctorProfile = {
	id: "doc-1",
	name: "Д-р Соколова Елена",
	initials: "СЕ",
	specialtyId: "therapy",
	specialtyTitleRu: "Стоматолог-терапевт",
	commissionPercent: 25,
	payoutModel: "percentage",
	motivationScheme: "net_percentage",
	defaultShiftRateKop: 0,
	minGuaranteeMonthlyKop: 0,
	taxRegime: "employee",
};

describe("Flash Visual 5-Block Fixer Regression & Negative Suite (6G)", () => {
	it("1. PnlActionFooter renders formatted rubles and human shift label with 0 UUIDs and 0 raw kopecks", () => {
		const rawUuid = "01a2a4f8-42cd-759b-9499-e127c84c1029";
		const discrepancy = {
			code: "CLOSED_SHIFT_MUTATED_AFTER_CLOSE" as const,
			severity: "critical" as const,
			entityType: "cash_box_shift",
			entityId: rawUuid,
			expectedKopecks: 2_350_000,
			actualKopecks: 0,
			deltaKopecks: -2_350_000,
			message: `Баланс закрытой смены ${rawUuid} (0 коп.) не сходится с открытием и операциями (2350000 коп.).`,
			details: {
				shiftNumber: 7,
				openedAt: "2026-12-26T06:00:00.000Z",
				cashBoxName: "Основная касса",
				actualKopecks: 0,
				expectedKopecks: 2_350_000,
			},
		};

		const formattedMsg = formatReconciliationDiscrepancyMessage(discrepancy, "Europe/Moscow");
		const cleanMsg = normalizeSpaces(formattedMsg);
		assert.equal(UUID_RE.test(cleanMsg), false, `UUID leaked into message: ${cleanMsg}`);
		assert.equal(/коп/i.test(cleanMsg), false, `Raw kopecks leaked into message: ${cleanMsg}`);
		assert.ok(cleanMsg.includes("№7"), `Expected human shift number: ${cleanMsg}`);
		assert.ok(cleanMsg.includes("26.12.2026"), `Expected Russian date in clinicTimezone: ${cleanMsg}`);
		assert.ok(cleanMsg.includes("23 500 ₽"), `Expected formatted rubles 23 500 ₽: ${cleanMsg}`);

		const html = normalizeSpaces(
			renderToStaticMarkup(
				React.createElement(PnlActionFooter, {
					report: null,
					onOpenQuickExpense: () => {},
					initialIntegrityReport: {
						ok: false,
						organizationId: "org-1",
						checkedAt: "2026-12-26T10:00:00.000Z",
						checksExecuted: ["closed_shifts_immutability"],
						discrepancies: [discrepancy],
					},
				}),
			),
		);
		assert.equal(UUID_RE.test(html), false, "UUID must never render in PnlActionFooter DOM");
		assert.equal(/\d+\s*коп/i.test(html), false, "Raw kopecks must never render in PnlActionFooter DOM");
		assert.ok(html.includes("23 500 ₽"), "Must render formatted rubles in reconciliation banner");
		assert.ok(html.includes("№7"), "Must render shift number in reconciliation banner");
		assert.ok(html.includes('data-testid="pnl-export-menu-btn"'), "Must collapse export actions into popover menu");
	});

	it("2. P&L hours formatter eliminates JS float tail (349.90000000000003 -> 349,9 ч) and prosthetics maps to Ортопедия", () => {
		assert.equal(formatHoursRu(349.90000000000003), "349,9");
		assert.equal(formatHoursRu(120.00000000001), "120");
		assert.equal(formatHoursRu(Number.NaN), "0");
		assert.equal(formatHoursRu(-0), "0");

		assert.equal(normalizeServiceCategoryRu("prosthetics"), "Ортопедия");
		assert.equal(normalizeServiceCategoryRu("PROSTHETICS"), "Ортопедия");
		assert.equal(normalizeServiceCategoryRu("therapy"), "Терапия");
		assert.equal(normalizeServiceCategoryRu("surgery"), "Хирургия");
		assert.equal(normalizeServiceCategoryRu("orthodontics"), "Ортодонтия");
		assert.equal(normalizeServiceCategoryRu("hygiene"), "Гигиена");
		assert.equal(normalizeServiceCategoryRu("implantation"), "Имплантация");
		assert.equal(normalizeServiceCategoryRu("periodontology"), "Пародонтология");
		assert.equal(normalizeServiceCategoryRu("diagnostics"), "Диагностика");

		const report: ManagerialPnlReport = {
			period: { from: "2026-12-01", to: "2026-12-31" },
			clinicName: "Тест",
			grossRevenueRub: 100000,
			departmentRevenue: [],
			cashBoxRevenue: [],
			directLabCostRub: 0,
			directMaterialsCostRub: 0,
			directDoctorPieceRateRub: 0,
			totalCogsRub: 0,
			grossProfitRub: 100000,
			grossMarginPct: 100,
			adminStaffPayrollRub: 0,
			statutoryExpenses: [],
			totalOpexRub: 0,
			ebitdaRub: 100000,
			ebitdaMarginPct: 100,
			taxesRub: 0,
			netProfitRub: 100000,
			netMarginPct: 100,
			isProfitable: true,
			totalExpensesRub: 0,
			breakEven: {
				fixedCostsRub: 0,
				variableCostsRub: 0,
				contributionMarginRub: 100000,
				contributionMarginRatio: 1,
				breakEvenRevenueRub: 0,
				breakEvenVisitsCount: 0,
				marginOfSafetyRub: 100000,
				marginOfSafetyPct: 100,
				isBreakEvenReached: true,
			},
			chairEconomics: {
				activeChairsCount: 2,
				totalOperatingHours: 480.00000000000006,
				totalOccupiedHours: 349.90000000000003,
				chairOccupancyRatePct: 72.9,
				costPerAvailableChairHourRub: 100,
				costPerOccupiedChairHourRub: 137,
				revenuePerChairRub: 50000,
				profitPerChairRub: 50000,
				chairs: [],
			},
		};

		const indirectHtml = normalizeSpaces(
			renderToStaticMarkup(React.createElement(PnlIndirectCostsSection, { report })),
		);
		assert.ok(indirectHtml.includes("Отработано: 349,9 ч"), `Expected clean 349,9 ч: ${indirectHtml}`);
		assert.equal(indirectHtml.includes("349.900000"), false, "Float tail must never leak into P&L UI");

		// ExecutiveAnalyticsStudioHeader wraps desktop segmented inside hidden sm:flex so it never duplicates on 390px
		const headerHtml = renderToStaticMarkup(
			React.createElement(ExecutiveAnalyticsStudioHeader, {
				titleId: "exec-title",
				period: "month",
				onPeriodChange: () => {},
				onClose: () => {},
			}),
		);
		assert.ok(headerHtml.includes('class="hidden sm:flex"'), "Desktop period bar must be isolated in hidden sm:flex wrapper");

		// ExecutiveAnalyticsStudioFooter uses compact mobile PDF label so it never clips as "Скачать PD..."
		const footerHtml = renderToStaticMarkup(
			React.createElement(ExecutiveAnalyticsStudioFooter, {
				isLoading: false,
				exportSuccess: false,
				onRefresh: () => {},
				onPrint: () => {},
				onExport: () => {},
				onExportPdf: () => {},
			}),
		);
		assert.ok(
			footerHtml.includes('aria-label="Скачать управленческий отчёт в PDF"') &&
				/<span[^>]*class="sm:hidden"[^>]*>PDF<\/span>/.test(footerHtml),
			"Mobile PDF button must use short non-clipping PDF label with accessible aria-label",
		);
		assert.ok(footerHtml.includes("Данные из кассы актуальны"));
		assert.ok(footerHtml.includes('aria-label="Скачать отчёт"'));
		assert.ok(/<span[^>]*class="sm:hidden"[^>]*>Отчёт<\/span>/.test(footerHtml));

		// KPI grid: Russian decimal comma (66,9%) and calm neutral badge for 0% rebooking (no red alarm)
		assert.equal(formatRuPercent(66.9), "66,9%");
		assert.equal(formatRuPercent(0), "0%");
		const kpiHtml = renderToStaticMarkup(
			React.createElement(ExecutiveAnalyticsKpiGrid, {
				data: {
					...createEmptyAnalyticsState("month"),
					chairOccupancyPercent: 66.9,
					rebookingRatePercent: 0,
					rebookingStatus: "critical",
				},
			}),
		);
		assert.ok(kpiHtml.includes("66,9%"), "Chair occupancy must use Russian decimal comma");
		assert.equal(
			kpiHtml.replace(/style="[^"]*"/g, "").includes("66.9%"),
			false,
			"Chair occupancy visible text must not emit dot decimal",
		);
		assert.equal(
			kpiHtml.includes("studio-badge-norm-overload"),
			false,
			"0% rebooking must render calm neutral badge instead of red alarm",
		);
	});

	it("3. MaterialBomsSettingsPanel KPI grid has CSS grid + separated vertical elements and 0 duplicate seed CTA", () => {
		const stats = {
			totalServices: 0,
			totalRules: 0,
			avgCostFormatted: "0 ₽",
			totalDeficitServices: 0,
		};
		const statsHtml = renderToStaticMarkup(
			React.createElement(MaterialBomStatsCards, { stats }),
		);
		assert.ok(statsHtml.includes("grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3"));
		assert.ok(statsHtml.includes("flex flex-col gap-1"));
		assert.ok(statsHtml.includes("dente-money"));
		assert.equal(
			statsHtml.includes("Охвачено услуг0с настроенными"),
			false,
			"KPI text must be split into block elements, never mashed together",
		);

		const headerHtml = renderToStaticMarkup(
			React.createElement(MaterialBomHeaderStats, {
				isLoading: false,
				isSeeding: false,
				stats,
				searchQuery: "",
				selectedCategory: "all",
				onRefresh: () => {},
				onSeedDefaults: () => {},
				onOpenAddModal: () => {},
				onSearchChange: () => {},
				onCategoryChange: () => {},
			}),
		);
		const emptyListHtml = renderToStaticMarkup(
			React.createElement(MaterialBomListTable, {
				groupedServices: [],
				warehouseItems: [],
				isLoading: false,
				searchQuery: "",
				isSeeding: false,
				onSeedDefaults: () => {},
				onAddMaterialToService: () => {},
				onEditRule: () => {},
				onDeleteRule: () => {},
			}),
		);
		const combinedZeroHtml = headerHtml + emptyListHtml;
		const seedMatches = combinedZeroHtml.match(/Загрузить типовые нормы/g) ?? [];
		assert.equal(
			seedMatches.length,
			1,
			`Expected strictly 1 'Загрузить типовые нормы' button when empty, got ${seedMatches.length}`,
		);
	});

	it("4. DoctorPayrollStudioModal blocks approving empty 0 RUB payroll, hides 0 RUB ZTL/Mat noise, and keeps rose-400 dark deductions", () => {
		const prevDoc = (globalThis as { document?: unknown }).document;
		(globalThis as { document?: unknown }).document = undefined;
		try {
			const emptyPayrollHtml = normalizeSpaces(
				renderToStaticMarkup(
					React.createElement(DoctorPayrollStudioModal, {
						isOpen: true,
						onClose: () => {},
						doctorsList: [],
						orders: [],
					}),
				),
			);
			assert.ok(emptyPayrollHtml.includes("Обновить расчёт"), "Empty 0 RUB payroll must offer 'Обновить расчёт'");
			assert.equal(
				emptyPayrollHtml.includes("Утвердить ведомости клиники"),
				false,
				"Empty 0 RUB payroll must NOT show 'Утвердить ведомости клиники'",
			);
			assert.ok(
				emptyPayrollHtml.includes("payroll-studio-kpi-grid--six"),
				"Summary KPI grid must use balanced 6-column/2x3 grid class",
			);
		} finally {
			(globalThis as { document?: unknown }).document = prevDoc;
		}

		// Zero deductions (0 RUB ZTL / Mat) must produce 0px noise on mobile card
		const zeroDeductionsSummary: DoctorPayrollSummary = {
			doctorId: SAMPLE_DOCTOR.id,
			doctorName: SAMPLE_DOCTOR.name,
			schemeType: "net_percentage",
			totalGrossKopecks: 1_500_000,
			totalLabCostKopecks: 0,
			totalMaterialCostKopecks: 0,
			totalNetBaseKopecks: 1_500_000,
			doctorAccruedKopecks: 375_000,
			chairRentalKopecks: 0,
			advanceKopecks: 0,
			ndfl13TaxKopecks: 0,
			payoutKopecks: 375_000,
			payoutStatus: "accrued",
			servicesCount: 2,
			minimumGuaranteeApplied: false,
		};
		const zeroHtml = normalizeSpaces(
			renderToStaticMarkup(
				React.createElement(PayrollSummaryTable, {
					rows: [{ doctor: SAMPLE_DOCTOR, summary: zeroDeductionsSummary }],
					hasOrders: true,
					onSelectDoctorDetails: () => {},
				}),
			),
		);
		assert.equal(zeroHtml.includes("ЗТЛ: −"), false, "Zero ZTL must not render noisy 'ЗТЛ: − 0 ₽'");
		assert.equal(zeroHtml.includes("Мат.: −"), false, "Zero materials must not render noisy 'Мат.: − 0 ₽'");

		// Positive deductions must use rose-600 dark:text-rose-400
		const withDeductionsSummary: DoctorPayrollSummary = {
			...zeroDeductionsSummary,
			totalLabCostKopecks: 3_730_000,
			totalMaterialCostKopecks: 5_478_500,
		};
		const deductHtml = renderToStaticMarkup(
			React.createElement(PayrollSummaryTable, {
				rows: [{ doctor: SAMPLE_DOCTOR, summary: withDeductionsSummary }],
				hasOrders: true,
				onSelectDoctorDetails: () => {},
			}),
		);
		assert.ok(deductHtml.includes("dark:text-rose-400"), "Negative deductions must preserve dark:text-rose-400");
		assert.ok(deductHtml.includes("ЗТЛ: −"), "Non-zero ZTL deduction must render");
		assert.ok(deductHtml.includes("Мат.: −"), "Non-zero materials deduction must render");
	});

	it("5. StaffOffboarding toast capitalizes sentence, StaffMemberCardActions uses neutral Secondary, and DateInput/MedLegal render Russian dates & mobile select", () => {
		const toast = buildOffboardingToastMessage(
			{
				futureAppointmentsCount: 0,
				futureDoctorAppointmentsCount: 0,
				futureAssistantAppointmentsCount: 0,
				activeTreatmentPlansCount: 1,
				activeInstallmentContractsCount: 0,
				activeInstallmentRemainingKopecks: "0",
				activeOrthoCoursesCount: 0,
				orthoUnearnedAdvanceKopecks: "0",
				openLabOrdersCount: 0,
				openLabOrdersCostKopecks: "0",
				unpaidPayrollStatementsCount: 0,
				unpaidPayrollPayoutKopecks: "0",
				payrollDebtCarryOverKopecks: "0",
				pendingPayrollClawbacksCount: 0,
				pendingPayrollClawbacksKopecks: "0",
				telegramUnlinkedCount: 0,
				sessionsRevokedCount: 0,
			},
			"Иванов И.И.",
		);
		assert.equal(
			toast.message,
			"Сотрудник «Иванов И.И.» отключён. Остались незакрытые дела (планов: 1).",
		);
		assert.equal(toast.message.includes("отключён. остались"), false);

		const actionsHtml = renderToStaticMarkup(
			React.createElement(StaffMemberCardActions, {
				member: SAMPLE_STAFF_MEMBER,
				onOpenProfile: () => {},
				onStartEdit: () => {},
			}),
		);
		assert.equal(
			actionsHtml.includes("bg-[var(--primary-soft)]"),
			false,
			"Card button must be neutral Secondary without teal fill carnival",
		);
		assert.ok(
			actionsHtml.includes("max-md:min-h-[44px] max-md:min-w-[44px]"),
			"MoreVertical button must be >= 44x44px on mobile",
		);

		assert.equal(formatIsoDateKeyRu("2026-12-26"), "26.12.2026");
		assert.equal(formatIsoDateKeyRu(""), null);

		const dateHtml = renderToStaticMarkup(
			React.createElement(DenteDateInput, {
				label: "Дата",
				value: "2026-12-26",
				onChange: () => {},
			}),
		);
		assert.ok(dateHtml.includes("26.12.2026"), "DenteDateInput must render Russian DD.MM.YYYY overlay");

		const emptyDateHtml = renderToStaticMarkup(
			React.createElement(DenteDateInput, {
				label: "Дата",
				value: "",
				onChange: () => {},
			}),
		);
		assert.ok(emptyDateHtml.includes("ДД.ММ.ГГГГ"), "Empty DenteDateInput must render Russian placeholder ДД.ММ.ГГГГ");

		const medLegalHtml = renderToStaticMarkup(
			React.createElement(MedLegalShieldStudio, {
				userRole: "owner",
				clinicMode: "small_clinic",
			}),
		);
		assert.ok(
			medLegalHtml.includes('class="hidden md:block"') &&
				medLegalHtml.includes('role="tablist"'),
			"MedLegalShieldStudio must render DenteSegmented tablist inside hidden md:block wrapper",
		);
		assert.ok(
			medLegalHtml.includes('data-testid="medlegal-mobile-tab-select"'),
			"MedLegalShieldStudio must render compact 44px DenteSelect on mobile (<768px)",
		);
		for (const [fullLabel, shortLabel] of [
			["Риски смены", "Риски"],
			["Сейф и копии", "Сейф"],
			["Налоги и очереди", "Налоги"],
			["Защита данных", "Данные"],
		] as const) {
			assert.ok(
				medLegalHtml.includes(`aria-label="${fullLabel}"`),
				`MedLegalShieldStudio tab must expose full aria-label="${fullLabel}"`,
			);
			assert.ok(
				medLegalHtml.includes(`<span aria-hidden="true" class="lg:hidden">${shortLabel}</span>`),
				`MedLegalShieldStudio must render compact mobile shortLabel "${shortLabel}"`,
			);
		}
		assert.ok(
			medLegalHtml.includes("<span>Гарантии</span>"),
			"MedLegalShieldStudio warranties tab must use consistent 'Гарантии' on desktop and mobile",
		);
		assert.equal(
			sanitizeClinicalEvidenceItemTitle("Договор платных медуслуг или согласованная смета"),
			"Договор на лечение или согласованная смета",
		);

		const risksHtml = renderToStaticMarkup(
			React.createElement(MedLegalRisksTab, { clinicTimezone: "Europe/Moscow" }),
		);
		assert.ok(
			risksHtml.includes('data-testid="dente-date-ru-display"'),
			"MedLegalRisksTab must use DenteDateInput with Russian DD.MM.YYYY display",
		);
		assert.ok(risksHtml.includes("Проверка документов за смену"));
		assert.ok(risksHtml.includes("Полнота карты"));
	});
});
