import type React from "react";
import { lazy, Suspense, useEffect, useState } from "react";
import { Lock } from "lucide-react";
import { OverlayLoadingFallback } from "../../../../app/orchestratorModules/OverlayLoadingFallback";
import {
	fetchFinanceReconciliationIntegrity,
	type LedgerIntegrityReport,
} from "../../../../lib/managerialPnlApi";
import { clientLogger } from "../../../../services/logging/clientLogger";
import { useEffectiveClinicTimezone } from "../../../../lib/effectiveClinicTimezone";
import { useAppStore } from "../../../../store/appStore";
import { useSettingsStore } from "../../../../store/settingsStore";
import { DenteEmptyState, DenteStatusBanner } from "../../../ui";
import { useManagerialPnl } from "../useManagerialPnl";
import { canAccessManagerialPnl, type ManagerialPnlReportPayload } from "./pnlRevenueModel";
import { PnlHeader } from "./PnlHeader";
import { PnlSummaryCards } from "./PnlSummaryCards";
import { PnlRevenueSection } from "./PnlRevenueSection";
import { PnlDirectCostsSection } from "./PnlDirectCostsSection";
import { PnlIndirectCostsSection } from "./PnlIndirectCostsSection";
import { PnlExpensesJournalSection } from "./PnlExpensesJournalSection";
import { PnlMobileCards } from "./PnlMobileCards";
import { PnlActionFooter } from "./PnlActionFooter";
import { PnlModalContainer } from "./PnlModalContainer";

const QuickExpenseModal = lazy(() =>
	import("../../QuickExpenseModal").then((m) => ({
		default: m.QuickExpenseModal,
	})),
);

export interface ManagerialPnlDashboardModalProps {
	readonly isOpen: boolean;
	readonly onClose: () => void;
	readonly workspaceRole?: string | undefined;
	readonly clinicMode?: string | undefined;
}

export const PnlPayrollDegradedBanner: React.FC<{ readonly onRetry: () => void }> = ({ onRetry }) => (
	<div data-testid="pnl-payroll-degraded-banner" className="mb-3">
		<DenteStatusBanner
			tone="warning"
			message="Не удалось загрузить расходы на оплату труда — прибыль показана без них"
			detail="Остальные доходы и расходы актуальны. Нажмите «Повторить», чтобы пересчитать."
			actionLabel="Повторить"
			onAction={onRetry}
		/>
	</div>
);

export const ManagerialPnlModalAssembler: React.FC<ManagerialPnlDashboardModalProps> = ({
	isOpen,
	onClose,
	workspaceRole,
	clinicMode: clinicModeProp,
}) => {
	const [isQuickExpenseOpen, setIsQuickExpenseOpen] = useState<boolean>(false);
	const [journalRefreshKey, setJournalRefreshKey] = useState<number>(0);
	const [integrityReport, setIntegrityReport] = useState<LedgerIntegrityReport | null>(null);
	const storeRole = useAppStore((s) => s.selectedWorkspaceRole);
	const clinicTimezone = useEffectiveClinicTimezone();
	const storeClinicMode = useSettingsStore((s) => s.clinicMode);
	const selectedWorkspaceRole = workspaceRole ?? storeRole;
	const clinicMode = clinicModeProp ?? storeClinicMode;
	const canAccessPnl = canAccessManagerialPnl(selectedWorkspaceRole, clinicMode);

	useEffect(() => {
		if (!isOpen || !canAccessPnl || typeof window === "undefined") {
			setIntegrityReport(null);
			return;
		}
		const controller = new AbortController();
		let cancelled = false;
		void fetchFinanceReconciliationIntegrity({ signal: controller.signal })
			.then((res) => {
				if (!cancelled && !controller.signal.aborted) {
					setIntegrityReport(res);
				}
			})
			.catch((err: unknown) => {
				if (cancelled || controller.signal.aborted || (err instanceof DOMException && err.name === "AbortError")) {
					return;
				}
				clientLogger.warn("[ManagerialPnlModalAssembler] Не удалось проверить сверку учёта", err, {
					module: "FinancePnl",
				});
			});
		return () => {
			cancelled = true;
			controller.abort();
		};
	}, [isOpen, canAccessPnl, journalRefreshKey]);

	const { report: rawReport, loading, periodPreset, setPeriodPreset, reload: loadPnl, dates } =
		useManagerialPnl({ enabled: isOpen && canAccessPnl });
	const report: ManagerialPnlReportPayload | null = rawReport;

	const restrictedNode = !canAccessPnl ? (
		<div data-testid="pnl-rbac-restricted">
			<DenteEmptyState
				icon={<Lock className="w-10 h-10" strokeWidth={1.75} />}
				title="Раздел закрыт по правам доступа"
				description="Управленческий отчёт о прибыли и расходах клиники доступен владельцу, главному врачу и бухгалтеру."
			/>
		</div>
	) : null;

	return (
		<>
			<PnlModalContainer
				isOpen={isOpen}
				onClose={onClose}
				loading={canAccessPnl ? loading : false}
				hasReport={canAccessPnl ? Boolean(report) : true}
				header={
					<PnlHeader
						periodPreset={periodPreset}
						onSetPeriodPreset={setPeriodPreset}
						onRefresh={() => {
							if (canAccessPnl) void loadPnl();
						}}
						onClose={onClose}
						loading={canAccessPnl ? loading : false}
						cashBoxCount={canAccessPnl ? report?.cashBoxRevenue.length : undefined}
						expenseCount={canAccessPnl ? report?.statutoryExpenses.length : undefined}
					/>
				}
				kpiCards={canAccessPnl && report ? <PnlSummaryCards report={report} /> : undefined}
				desktopContent={
					!canAccessPnl ? (
						restrictedNode
					) : report ? (
						<>
							{report.payrollDegraded === true && (
								<PnlPayrollDegradedBanner onRetry={() => void loadPnl()} />
							)}
							<PnlRevenueSection report={report} />
							<PnlDirectCostsSection report={report} />
							<PnlIndirectCostsSection report={report} />
							<PnlExpensesJournalSection
								fromDate={dates.from}
								toDate={dates.to}
								revenueRub={report.grossRevenueRub}
								refreshKey={journalRefreshKey}
								onExpenseDeleted={() => void loadPnl()}
							/>
						</>
					) : null
				}
				mobileContent={
					!canAccessPnl ? (
						restrictedNode
					) : report ? (
						<>
							{report.payrollDegraded === true && (
								<PnlPayrollDegradedBanner onRetry={() => void loadPnl()} />
							)}
							<PnlMobileCards report={report} onClose={onClose} />
							<PnlExpensesJournalSection
								fromDate={dates.from}
								toDate={dates.to}
								revenueRub={report.grossRevenueRub}
								refreshKey={journalRefreshKey}
								onExpenseDeleted={() => void loadPnl()}
							/>
						</>
					) : null
				}
				footer={
					canAccessPnl ? (
						<PnlActionFooter
							report={report}
							onOpenQuickExpense={() => setIsQuickExpenseOpen(true)}
							periodLabel={periodPreset}
							initialIntegrityReport={integrityReport}
							clinicTimezone={clinicTimezone}
						/>
					) : undefined
				}
			/>

			{canAccessPnl && isQuickExpenseOpen && (
				<Suspense fallback={<OverlayLoadingFallback label="Открытие расхода…" />}>
					<QuickExpenseModal
						isOpen={isQuickExpenseOpen}
						onClose={() => setIsQuickExpenseOpen(false)}
						onSuccess={() => {
							void loadPnl();
							setJournalRefreshKey((prev) => prev + 1);
						}}
					/>
				</Suspense>
			)}
		</>
	);
};
