/**
 * PatientFinanceTab.tsx — Канонический фасад финансового блока карточки пациента.
 * Декомпозирован по Мандату 8b (Layer 5: Тонкий фасад <= 120 строк).
 */

import { hasPermission, kopecksToRubles } from "@dental/shared";
import React, { useMemo } from "react";
import { resolveClinicMode } from "../../../lib/clinicCapabilities";
import { useAppStore } from "../../../store/appStore";
import { useSettingsStore } from "../../../store/settingsStore";
import type { PatientFinanceTabProps } from "./finance/types";
import {
	DepositOperationsHistoryPanel,
	FamilyBalanceCard,
	PatientOpenInvoicesCard,
	PersonalBalanceCard,
	QuickDepositOperationsPanel,
	useDepositOperations,
} from "./finance";

export type { DepositOperationRecord, PatientFinanceTabProps } from "./finance/types";

export const PatientFinanceTab: React.FC<PatientFinanceTabProps> = React.memo(
	function PatientFinanceTab({
		patient,
		onUpdateBalance,
		onNavigateToVisit: _onNavigateToVisit,
		onNewAppointment,
		onOpenTaxCertificate,
		onOpenFamilyTaxCertificate: _onOpenFamilyTaxCertificate,
		onOpenCashbox,
		disabled = false,
	}) {
		const selectedWorkspaceRole = useAppStore((s) => s.selectedWorkspaceRole);
		const dashboardMode = useAppStore((s) => s.dashboard?.clinicSettings?.profile?.mode);
		const storeClinicMode = useSettingsStore((s) => s.clinicMode);
		const effectiveClinicMode = resolveClinicMode(dashboardMode) ?? storeClinicMode;
		const canCashierOperate = hasPermission(
			selectedWorkspaceRole,
			"finance.cashier_operations",
			"full",
			{ isSoloDoctor: effectiveClinicMode === "solo_doctor" },
		);

		const initialPersonalBalance = useMemo(() => {
			if (typeof patient?.balanceKopecks === "number") {
				return kopecksToRubles(patient.balanceKopecks);
			}
			if (typeof patient?.patientBalanceRub === "number") {
				return patient.patientBalanceRub;
			}
			if (typeof patient?.balanceRub === "number") {
				return patient.balanceRub;
			}
			return 0;
		}, [patient?.patientBalanceRub, patient?.balanceRub, patient?.balanceKopecks]);

		const initialFamilyBalance = useMemo(() => {
			if (typeof patient?.familyBalanceKopecks === "number") {
				return kopecksToRubles(patient.familyBalanceKopecks);
			}
			if (typeof patient?.familyBalanceRub === "number") {
				return Number(patient.familyBalanceRub);
			}
			if (typeof patient?.familyGroup?.totalBalanceRub === "number") {
				return patient.familyGroup.totalBalanceRub;
			}
			return 0;
		}, [patient?.familyBalanceRub, patient?.familyGroup?.totalBalanceRub, patient?.familyBalanceKopecks]);

		const {
			personalBalance,
			familyBalance,
			operationsLog,
			historyError,
			isSubmitting,
			executeOperation,
			reloadHistory,
		} = useDepositOperations(
			patient,
			initialPersonalBalance,
			initialFamilyBalance,
			onUpdateBalance,
			disabled,
		);

		return (
			<div
				className="patient-finance-tab flex flex-col gap-2.5 pb-4 text-[var(--ink)]"
				data-testid="patient-finance-tab"
			>
				{/* 1. БЛОК ГЛАВНЫХ БАЛАНСОВ (Личный депозит и общий семейный аванс) */}
				<div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
					<PersonalBalanceCard
						fullName={patient?.fullName}
						personalBalance={personalBalance}
					/>
					<FamilyBalanceCard
						familyGroupName={patient?.familyGroupName}
						familyBalance={familyBalance}
					/>
				</div>

				{/* 1.5. ОТКРЫТЫЕ СЧЕТА К ОПЛАТЕ (0px шума при отсутствии счетов) */}
				<PatientOpenInvoicesCard
					patientId={patient?.id}
					personalBalanceRub={personalBalance}
					canCashierOperate={canCashierOperate}
					onOpenCashbox={onOpenCashbox}
				/>

				{/* 2. ПАНЕЛЬ БЫСТРЫХ ОПЕРАЦИЙ (Пополнение, списание, пресеты, СБП QR) */}
				{canCashierOperate ? (
					<QuickDepositOperationsPanel
						personalBalance={personalBalance}
						disabled={disabled}
						isSubmitting={isSubmitting}
						onExecute={executeOperation}
					/>
				) : null}

				{/* 3. ЖУРНАЛ ОПЕРАЦИЙ ПО ДЕПОЗИТУ (Хронология, справка для вычета 13%, визит) */}
				<DepositOperationsHistoryPanel
					operationsLog={operationsLog}
					historyError={historyError}
					onRetryHistory={() => void reloadHistory()}
					patientId={patient?.id}
					onOpenTaxCertificate={onOpenTaxCertificate}
					onNewAppointment={onNewAppointment}
				/>
			</div>
		);
	},
);

export default PatientFinanceTab;
