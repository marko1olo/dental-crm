/**
 * apps/web/src/components/visit/billing/VisitBillingActionsFooter.tsx
 * Bottom action buttons: Save calculation, Print estimate, DMS letter, Pay/Close checkout.
 * Compliant with Mandate 8b (<= 120 lines).
 */

import React from "react";
import { hasPermission, type ClinicMode, type StaffRole, type WorldCurrencyCode } from "@dental/shared";
import { Check, Printer, ShieldCheck, CreditCard } from "lucide-react";
import { useWorkspaceProfile } from "../../../hooks/useWorkspaceProfile.js";
import { useClinicLocale } from "../../../i18n/ClinicLocaleContext";
import { formatMajorDisplayMoney } from "../../../i18n/formatDisplayMoney";
import { resolveClinicMode } from "../../../lib/clinicCapabilities.js";
import { useAppStore } from "../../../store/appStore.js";
import { useSettingsStore } from "../../../store/settingsStore.js";
import type { VisitBillingTotals } from "../visitBillingTypes.js";
import { DenteButton } from "../../ui";

export interface VisitBillingActionsFooterProps {
	isSaving: boolean;
	totals: VisitBillingTotals;
	readOnly?: boolean | undefined;
	effectiveDmsCoverage: number;
	effectiveDmsNumber?: string | undefined;
	effectiveDmsInsurer?: string | undefined;
	onSave: () => void;
	onPrintEstimate: () => void;
	onOpenDmsModal: () => void;
	onOpenPaymentModal: () => void;
	userRole?: StaffRole | string | undefined;
	clinicMode?: ClinicMode | string | null | undefined;
	currencyCode?: WorldCurrencyCode | undefined;
	locale?: string | undefined;
}

export const VisitBillingActionsFooter: React.FC<VisitBillingActionsFooterProps> = ({
	isSaving,
	totals,
	readOnly = false,
	effectiveDmsCoverage,
	effectiveDmsNumber,
	effectiveDmsInsurer,
	onSave,
	onPrintEstimate,
	onOpenDmsModal,
	onOpenPaymentModal,
	userRole,
	clinicMode,
	currencyCode,
	locale,
}) => {
	const clinicLocale = useClinicLocale();
	const effectiveCurrency = currencyCode ?? clinicLocale.currencyCode;
	const effectiveLocale = locale ?? (currencyCode ? undefined : clinicLocale.staffUiLocale);
	const moneyOpts = {
		currencyCode: effectiveCurrency,
		locale: effectiveLocale,
		trimWholeFraction: true,
	};
	const zeroLabel = formatMajorDisplayMoney(0, moneyOpts);
	const totalDueLabel = formatMajorDisplayMoney(totals.totalDueRub, moneyOpts);
	const dmsCoverageLabel = formatMajorDisplayMoney(effectiveDmsCoverage, moneyOpts);
	const flags = useWorkspaceProfile();
	const selectedWorkspaceRole = useAppStore((s) => s.selectedWorkspaceRole);
	const clinicModeFromDashboard = useAppStore((s) => s.dashboard?.clinicSettings?.profile?.mode);
	const storeClinicMode = useSettingsStore((s) => s.clinicMode);
	const effectiveRole = userRole ?? selectedWorkspaceRole;
	const effectiveClinicMode =
		resolveClinicMode(clinicMode ?? clinicModeFromDashboard) ?? storeClinicMode;
	const isSoloDoctor = effectiveClinicMode === "solo_doctor";
	const canAcceptPayment =
		isSoloDoctor ||
		hasPermission(effectiveRole, "finance.cashier_operations", "full", { isSoloDoctor });
	const showDmsAttach = !readOnly && (Boolean(flags?.hasInsuranceCoPay) || effectiveDmsCoverage > 0);

	return (
		<div className="flex items-center justify-between flex-wrap gap-2 pt-2 border-t border-[var(--line)]">
			<div className="flex items-center gap-2">
				<DenteButton
					type="button"
					variant="secondary"
					size="md"
					onClick={onSave}
					title={isSaving ? "Идет сохранение расчёта визита..." : "Сохранить позиции услуг и цены визита"}
					className="rounded-xl font-bold"
					data-testid="btn-save-visit-billing"
					leftIcon={<Check className="w-3.5 h-3.5 shrink-0 text-emerald-600" />}
				>
					<span>{isSaving ? "Сохранение..." : "Сохранить расчёт"}</span>
				</DenteButton>

				<DenteButton
					type="button"
					variant="secondary"
					size="md"
					onClick={onPrintEstimate}
					title="Распечатать смету оказанных стоматологических услуг"
					className="rounded-xl font-bold"
					data-testid="btn-print-visit-billing-estimate"
					leftIcon={<Printer className="w-3.5 h-3.5 shrink-0 text-[var(--teal-text)]" />}
				>
					<span>Печать сметы</span>
				</DenteButton>
			</div>

			<div className="flex items-center gap-2 flex-wrap">
				{effectiveDmsCoverage > 0 ? (
					<DenteButton
						type="button"
						variant="secondary"
						size="md"
						onClick={onOpenDmsModal}
						className="rounded-xl bg-[var(--teal-surface)] border-[var(--teal-border)] text-[var(--teal-text)] shadow-2xs hover:bg-[var(--teal-soft)]"
						data-testid="badge-visit-dms-coverage"
						title={`Гарантийное письмо № ${effectiveDmsNumber || ""} (${effectiveDmsInsurer || ""}) — нажмите для просмотра или изменения`}
						leftIcon={<ShieldCheck className="w-3.5 h-3.5 text-[var(--teal-text)] shrink-0" />}
					>
						<span>ДМС: {effectiveDmsInsurer || "ГП"} ({dmsCoverageLabel})</span>
					</DenteButton>
				) : showDmsAttach ? (
					<DenteButton
						type="button"
						variant="secondary"
						size="md"
						onClick={onOpenDmsModal}
						className="rounded-xl font-bold"
						data-testid="btn-attach-visit-dms"
						title="Прикрепить или согласовать гарантийное письмо ДМС для пациента без перезагрузки визита"
						leftIcon={<ShieldCheck className="w-3.5 h-3.5 shrink-0 text-[var(--teal-text)]" />}
					>
						<span>+ ДМС / Полис</span>
					</DenteButton>
				) : null}

				<DenteButton
					type="button"
					variant="primary"
					size="md"
					onClick={canAcceptPayment ? onOpenPaymentModal : onSave}
					title={
						totals.isWarranty100
							? `Закрыть визит по гарантии (${zeroLabel})`
							: canAcceptPayment
								? `Перейти к оплате ${totalDueLabel} в кассу`
								: `Сохранить расчёт (${totalDueLabel}) и передать счёт администратору в кассу`
					}
					className={`px-5 rounded-xl font-bold shadow-sm ${totals.isWarranty100 ? "bg-emerald-600 hover:bg-emerald-700" : ""}`}
					data-testid="btn-open-payment-modal"
					data-tour="cashier-pay"
				>
					{totals.isWarranty100 ? (
						<><ShieldCheck className="w-4 h-4 shrink-0" /><span>Закрыть по гарантии ({zeroLabel})</span></>
					) : canAcceptPayment ? (
						<><CreditCard className="w-4 h-4 shrink-0" /><span>Оплатить в кассу ({totalDueLabel})</span></>
					) : (
						<><CreditCard className="w-4 h-4 shrink-0" /><span>Передать в кассу ({totalDueLabel})</span></>
					)}
				</DenteButton>
			</div>
		</div>
	);
};
