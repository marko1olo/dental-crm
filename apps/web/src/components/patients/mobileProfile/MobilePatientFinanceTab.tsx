/**
 * DENTE CRM — Mobile Patient Finance Tab (Финансы и счета)
 * (Apple HIG & Anti-Desktop-Squeeze Mandate)
 *
 * Layer 4: Patient Balance Hero Card, Invoices List, POS Tender Trigger.
 */

import { kopecksToRubles, type Patient } from "@dental/shared";
import { Receipt } from "lucide-react";
import React, { useMemo } from "react";
import { resolveClinicMode } from "../../../lib/clinicCapabilities";
import { useAppStore } from "../../../store/appStore";
import { usePatientStore } from "../../../store/patientStore";
import { useSettingsStore } from "../../../store/settingsStore";
import { getFilteredAppViews } from "../../../utils/routeUtils";
import { parseStrictRublesInput } from "../../../utils/strictNumberParsing";
import { showToast } from "../../GlobalToast";
import { DenteButton } from "../../ui";
import { FamilyBalanceCard } from "../tabs/finance/FamilyBalanceCard";

export interface MobilePatientFinancePatient extends Patient {
	familyBalanceKopecks?: number | undefined;
	familyBalanceRub?: number | string | undefined;
	familyGroupName?: string | null | undefined;
	familyGroup?: { totalBalanceRub?: number | undefined } | null | undefined;
}

export interface MobilePatientFinanceInvoiceItem {
	id: string;
	number?: string | null | undefined;
	createdAt?: string | null | undefined;
	totalAmountRub?: number | null | undefined;
	totalRub?: number | null | undefined;
	amount?: number | null | undefined;
	status?: string | null | undefined;
}

export interface MobilePatientFinanceTabProps {
	patient: Patient | MobilePatientFinancePatient;
	patientInvoices: readonly MobilePatientFinanceInvoiceItem[];
	balanceRub: number;
	money: (amountRub: number) => string;
	onOpenCashier?: (() => void) | undefined;
	onOpenTaxCertificate?: (() => void) | undefined;
	onOpenFamilyTaxCertificate?: (() => void) | undefined;
}

export const MobilePatientFinanceTab: React.FC<MobilePatientFinanceTabProps> = ({
	patient,
	patientInvoices,
	balanceRub,
	money,
	onOpenCashier,
	onOpenTaxCertificate,
	onOpenFamilyTaxCertificate,
}) => {
	const fullName = patient.fullName?.trim() ?? "";
	const selectedWorkspaceRole = useAppStore((s) => s.selectedWorkspaceRole);
	const dashboardMode = useAppStore((s) => s.dashboard?.clinicSettings?.profile?.mode);
	const storeClinicMode = useSettingsStore((s) => s.clinicMode);
	const effectiveClinicMode = resolveClinicMode(dashboardMode) ?? storeClinicMode;
	const canOpenFinance = getFilteredAppViews(selectedWorkspaceRole, {
		clinicMode: effectiveClinicMode,
	}).includes("finance");

	const familyBalance = useMemo(() => {
		const p: Partial<MobilePatientFinancePatient> = patient;
		if (typeof p.familyBalanceKopecks === "number") {
			return kopecksToRubles(p.familyBalanceKopecks);
		}
		if (typeof p.familyBalanceRub === "number") {
			return p.familyBalanceRub;
		}
		if (typeof p.familyBalanceRub === "string") {
			return parseStrictRublesInput(p.familyBalanceRub) ?? 0;
		}
		if (typeof p.familyGroup?.totalBalanceRub === "number") {
			return p.familyGroup.totalBalanceRub;
		}
		return 0;
	}, [patient]);

	const fp: Partial<MobilePatientFinancePatient> = patient;
	const familyGroupName = fp.familyGroupName;

	const handleOpenCashier = () => {
		if (onOpenCashier) {
			onOpenCashier();
			return;
		}
		usePatientStore.getState().setSelectedPatientId(patient.id);
		useAppStore.getState().setCurrentView("finance");
		showToast(fullName ? `Переход в кассу для ${fullName}` : "Переход в кассу", "info");
	};

	return (
		<div className="flex flex-col gap-3" data-testid="mobile-panel-finance">
			{/* Balance Hero Card */}
			<div className="p-4 rounded-2xl bg-[var(--paper)] border border-[var(--line)] shadow-2xs flex flex-col gap-2">
				<span className="text-xs font-semibold text-[var(--muted)]">
					Текущий баланс пациента:
				</span>
				<div className="flex items-baseline justify-between">
					<span
						className={`text-2xl font-black font-mono ${
							balanceRub > 0
								? "text-[var(--success-ink)]"
								: balanceRub < 0
									? "text-[var(--danger-ink)]"
									: "text-[var(--ink)]"
						}`}
						data-testid="mobile-patient-balance-value"
					>
						{balanceRub > 0 ? `+${money(balanceRub)}` : money(balanceRub)}
					</span>
					<span className="text-xs text-[var(--muted)] font-medium">
						{balanceRub > 0 ? "Аванс / Депозит" : balanceRub < 0 ? "Задолженность" : "Оплачено полностью"}
					</span>
				</div>

				{canOpenFinance && (
					<div className="pt-2 flex gap-2">
						<DenteButton
							type="button"
							variant="primary"
							onClick={handleOpenCashier}
							className="flex-1 min-h-[44px] h-11 px-4 rounded-xl font-medium text-sm gap-2 shadow-xs"
							data-testid="mobile-btn-open-cashier"
							leftIcon={<Receipt size={16} className="shrink-0" />}
						>
							<span>Касса и оплата</span>
						</DenteButton>
					</div>
				)}
			</div>

			{/* Family Balance Card (Мандат 8aw, 8al — Симметрия Десктопа и Мобильных) */}
			<FamilyBalanceCard
				familyGroupName={familyGroupName}
				familyBalance={familyBalance}
				onOpenFamilyTaxCertificate={onOpenFamilyTaxCertificate ?? onOpenTaxCertificate}
			/>

			{/* Invoices List */}
			<div className="flex flex-col gap-2">
				<h3 className="text-xs font-bold text-[var(--muted)] m-0">
					История счетов и платежей ({patientInvoices.length})
				</h3>

				{patientInvoices.length === 0 ? (
					<div className="p-6 text-center rounded-2xl bg-[var(--paper)] border border-[var(--line)] text-xs text-[var(--muted)]">
						У пациента нет выставленных счетов. Все оказанные услуги закрыты.
					</div>
				) : (
					patientInvoices.map((inv) => (
						<div
							key={inv.id}
							className="p-3 rounded-xl bg-[var(--paper)] border border-[var(--line)] flex items-center justify-between text-xs"
						>
							<div>
								<div className="font-bold text-[var(--ink)]">Счёт № {inv.number || inv.id?.slice(0, 8)}</div>
								<div className="text-[11px] text-[var(--muted)]">
									{new Date(inv.createdAt || Date.now()).toLocaleDateString("ru-RU")}
								</div>
							</div>
							<div className="text-right">
								<div className="font-mono font-bold text-[var(--ink)]">{money(parseStrictRublesInput(inv.totalAmountRub ?? inv.totalRub ?? inv.amount) ?? 0)}</div>
								<span className="text-[10px] px-1.5 py-0.2 rounded bg-[var(--success-soft)] text-[var(--success-ink)] font-bold">
									Оплачен
								</span>
							</div>
						</div>
					))
				)}
			</div>
		</div>
	);
};
