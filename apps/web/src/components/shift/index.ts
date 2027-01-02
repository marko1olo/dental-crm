/**
 * apps/web/src/components/shift/index.ts
 *
 * Implements Mandate 8s (Law of Single Indivisible Authority) & SSOT:
 * Unifies doctor shift control bar, ShiftStudioModal,
 * and canonical cash register shift closing & Z-report views.
 */

// Canonical SSOT Cash Shift Closing, Journal & Fiscal Z-Report
export {
	ShiftStudioModal,
	type ShiftStudioModalProps,
} from "./ShiftStudioModal";
export * from "./shiftCatalogData";

// Re-exports for Cash Shift Closing & Journal SSOT
export {
	CashShiftClosingModal,
	type CashShiftClosingModalProps,
	type ZReportData,
} from "./CashShiftClosingModal";
export {
	CashShiftJournalView,
	type CashShiftJournalViewProps,
	type CashShiftItem,
} from "./CashShiftJournalView";

export type { ShiftCalloutProps } from "./ShiftCallout";
export { ShiftCallout } from "./ShiftCallout";
export type {
	DoctorShiftControlBarProps,
	DoctorShiftStats,
} from "./DoctorShiftControlBar";
export { DoctorShiftControlBar, DoctorShiftHeaderBar } from "./DoctorShiftControlBar";

export type {
	DoctorShiftCashSummary,
	DoctorShiftEmrSummary,
} from "./doctorShiftClose/doctorShiftCloseTypes";

export type { DoctorShiftCashSectionProps } from "./DoctorShiftCashSection";
export { DoctorShiftCashSection } from "./DoctorShiftCashSection";

export type { DoctorShiftVisitsKpiSectionProps } from "./DoctorShiftVisitsKpiSection";
export { DoctorShiftVisitsKpiSection } from "./DoctorShiftVisitsKpiSection";

export type { ShiftIntelligenceSectionProps } from "./ShiftIntelligenceSection";
export { ShiftIntelligenceSection } from "./ShiftIntelligenceSection";

export type { DoctorShiftHeroCardProps } from "./DoctorShiftHeroCard";
export { DoctorShiftHeroCard } from "./DoctorShiftHeroCard";

export type { ShiftTodoListSectionProps } from "./ShiftTodoListSection";
export { ShiftTodoListSection } from "./ShiftTodoListSection";

export {
	ShiftOpsAlertsCard,
	ShiftOpsAlertsSection,
	useClinicalOpsAlertsFeed,
	type ShiftOpsAlertsCardProps,
	type ShiftOpsAlertsSectionProps,
} from "./opsAlerts";

export type { PatientCockpitFeatureGridProps } from "./PatientCockpitFeatureGrid";
export { PatientCockpitFeatureGrid } from "./PatientCockpitFeatureGrid";

export type { DoctorShiftSummaryCardProps } from "./DoctorShiftSummaryCard";
export { DoctorShiftSummaryCard } from "./DoctorShiftSummaryCard";

export {
	useDoctorShiftData,
	useShiftRealtimeTelemetry,
	useShiftFinancialSummary,
	formatClockTime,
	type UseDoctorShiftDataOptions,
} from "./useDoctorShiftData";
export { printEncashmentStatement, type PrintEncashmentOptions } from "./shiftPrintStatements";
export {
	printDoctorShiftStatement,
	type PrintDoctorShiftStatementParams,
} from "./printDoctorShiftStatement";
export {
	renderDoctorShiftStatementHtml,
	type DoctorShiftStatementHtmlParams,
} from "./renderDoctorShiftStatementHtml";
export {
	calculateDoctorShiftPayoutKopecks,
	resolveConfiguredCommissionPct,
	type DoctorShiftPayoutCalculationInput,
} from "./doctorShiftPayout";

export * from "../doctor-portal";
export {
	DoctorMobileShiftModal as DoctorShiftModal,
	type DoctorMobileShiftModalProps as DoctorShiftModalProps,
} from "../doctor-portal";

export {
	MobileShiftCockpit,
	type MobileShiftCockpitProps,
	type MobileShiftConsumableItem,
	type MobileShiftAppointmentSummary,
} from "./MobileShiftCockpit";

export {
	DoctorShiftEarningsCard,
	isDoctorEarningsRoleVisible,
	type DoctorShiftEarningsCardProps,
} from "./cashSection/DoctorShiftEarningsCard";
export {
	buildDoctor30dSparklineStats,
	type DoctorEarningsTimeseriesPoint,
} from "./cashSection/useDoctorShiftEarnings30d";
