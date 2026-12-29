/**
 * DENTE CRM — Mobile Patient Finance Tab (Финансы и счета)
 * (Apple HIG & Anti-Desktop-Squeeze Mandate)
 *
 * Layer 4: Patient Balance Hero Card, Invoices List, POS Tender Trigger.
 */

import { formatKopecksHumanRu, formatShortEntityCode, kopecksToRubles, rublesToKopecks, type Patient } from "@dental/shared";
import { DEFAULT_CLINIC_TIMEZONE, formatInClinicTz, isValidIanaTimeZone } from "@dental/shared/time/clinicTime";
import { Wallet } from "lucide-react";
import React, { useMemo, useState } from "react";
import { resolveClinicMode } from "../../../lib/clinicCapabilities";
import { useAppStore } from "../../../store/appStore";
import { usePatientStore } from "../../../store/patientStore";
import { useSettingsStore } from "../../../store/settingsStore";
import { getFilteredAppViews } from "../../../utils/routeUtils";
import { parseStrictRublesInput } from "../../../utils/strictNumberParsing";
import { showToast } from "../../GlobalToast";
import { DenteButton } from "../../ui";
import { FamilyBalanceCard } from "../tabs/finance/FamilyBalanceCard";
import { PatientOpenInvoicesCard } from "../tabs/finance/PatientOpenInvoicesCard";
import { MobilePatientFamilySection } from "./MobilePatientFamilySection";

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
	clinicTimezone?: string | null | undefined;
	onSelectPatient?: ((patientId: string) => void) | undefined;
	onOpenCashier?: (() => void) | undefined;
	onOpenTaxCertificate?: (() => void) | undefined;
	onOpenFamilyTaxCertificate?: (() => void) | undefined;
}

function formatInvoiceStatus(status: string | null | undefined): { label: string; isPaid: boolean } {
	switch ((status ?? "").toLowerCase()) {
		case "paid":
			return { label: "Оплачен", isPaid: true };
		case "refunded":
			return { label: "Возврат", isPaid: false };
		case "partially_paid":
		case "partial":
			return { label: "Частично оплачен", isPaid: false };
		case "draft":
			return { label: "Черновик", isPaid: false };
		case "cancelled":
			return { label: "Отменён", isPaid: false };
		default:
			return { label: "К оплате", isPaid: false };
	}
}

export const MobilePatientFinanceTab: React.FC<MobilePatientFinanceTabProps> = ({
	patient,
	patientInvoices,
	balanceRub,
	money,
	clinicTimezone,
	onSelectPatient,
	onOpenCashier,
	onOpenTaxCertificate,
	onOpenFamilyTaxCertificate,
}) => {
	const fullName = patient.fullName?.trim() ?? "";
	const selectedWorkspaceRole = useAppStore((s) => s.selectedWorkspaceRole);
	const dashboardMode = useAppStore((s) => s.dashboard?.clinicSettings?.profile?.mode);
	const dashboardTimezone = useAppStore((s) => s.dashboard?.clinicSettings?.profile?.timezone);
	const storeClinicMode = useSettingsStore((s) => s.clinicMode);
	const effectiveClinicMode = resolveClinicMode(dashboardMode) ?? storeClinicMode;
	const resolvedTimezoneRaw = clinicTimezone ?? dashboardTimezone;
	const resolvedTimezone =
		typeof resolvedTimezoneRaw === "string" && isValidIanaTimeZone(resolvedTimezoneRaw.trim())
			? resolvedTimezoneRaw.trim()
			: DEFAULT_CLINIC_TIMEZONE;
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
	const [invoiceSummary, setInvoiceSummary] = useState<{ total: number; open: number } | null>(null);
	const handleInvoicesLoaded = React.useCallback((total: number, open: number) => {
		setInvoiceSummary({ total, open });
	}, []);
	const hasOpenApiInvoices = (invoiceSummary?.open ?? 0) > 0;

	const handleOpenCashier = () => {
		if (onOpenCashier) {
			onOpenCashier();
			return;
		}
		usePatientStore.getState().setSelectedPatientId(patient.id);
		useAppStore.getState().setCurrentView("finance");
		showToast(fullName ? `Переход в кассу для ${fullName}` : "Переход в кассу", "info");
	};

	const formattedBalance = `${balanceRub > 0 ? "+" : ""}${formatKopecksHumanRu(rublesToKopecks(balanceRub))}`;
	const showEmptyHistory =
		patientInvoices.length === 0 &&
		(invoiceSummary === null || invoiceSummary.total === 0) &&
		balanceRub >= 0;

	return (
		<div className="flex flex-col gap-2 pb-[calc(128px+env(safe-area-inset-bottom))]" data-testid="mobile-panel-finance">
			{/* Balance Hero Card */}
			<div className="p-2.5 rounded-2xl bg-[var(--paper)] border border-[var(--line)] shadow-2xs flex flex-col gap-1">
				<span className="text-xs font-medium text-[var(--muted)]">
					Текущий баланс
				</span>
				<div className="flex items-baseline justify-between gap-2">
					<span
						className={`dente-money text-xl font-bold font-sans tabular-nums ${
							balanceRub > 0
								? "text-[var(--success-ink)]"
								: balanceRub < 0
									? "text-[var(--danger-ink)]"
									: "text-[var(--ink)]"
						}`}
						data-testid="mobile-patient-balance-value"
					>
						{formattedBalance}
					</span>
					<span className="text-xs text-[var(--muted)] font-medium">
						{balanceRub > 0 ? "Аванс" : balanceRub < 0 ? "Задолженность" : "Без долга"}
					</span>
				</div>

				{canOpenFinance && !hasOpenApiInvoices && !(invoiceSummary === null && balanceRub < 0) && (
					<div className="pt-0.5 flex gap-2">
						<DenteButton
							type="button"
							variant="primary"
							onClick={handleOpenCashier}
							className="flex-1 min-h-[44px] h-11 px-4 rounded-xl font-medium text-sm gap-2 shadow-xs"
							data-testid="mobile-btn-open-cashier"
							leftIcon={<Wallet size={16} className="shrink-0" aria-hidden="true" />}
						>
							<span>Касса и оплата</span>
						</DenteButton>
					</div>
				)}
			</div>

			{/* Open Invoices from live API (same SSOT card as desktop; primary CTA when open invoices exist) */}
			<PatientOpenInvoicesCard
				patientId={patient.id}
				personalBalanceRub={balanceRub}
				canCashierOperate={canOpenFinance}
				ctaVariant="primary"
				onOpenCashbox={handleOpenCashier}
				onInvoicesLoaded={handleInvoicesLoaded}
			/>

			{onSelectPatient ? (
				<MobilePatientFamilySection
					patient={patient}
					balanceRub={balanceRub}
					money={money}
					onSelectPatient={onSelectPatient}
					onOpenFamilyTaxCertificate={onOpenFamilyTaxCertificate ?? onOpenTaxCertificate}
				/>
			) : (
				<FamilyBalanceCard
					familyGroupName={familyGroupName}
					familyBalance={familyBalance}
					onOpenFamilyTaxCertificate={onOpenFamilyTaxCertificate ?? onOpenTaxCertificate}
				/>
			)}

			{/* Invoices List (legacy dashboard snapshot; never lies when API has invoices or debt) */}
			{(patientInvoices.length > 0 || showEmptyHistory) && (
				<div className="flex flex-col gap-1">
					<h3 className="text-xs font-semibold text-[var(--muted)] m-0">
						{patientInvoices.length > 0
							? `История счетов и платежей (${patientInvoices.length})`
							: "История счетов и платежей"}
					</h3>

					{showEmptyHistory ? (
						<div className="py-2 px-3 text-center rounded-2xl bg-[var(--paper)] border border-[var(--line)] text-xs text-[var(--muted)] leading-snug">
							Счетов и оплат пока нет — они появятся после приёма или пополнения аванса в кассе.
						</div>
					) : (
						patientInvoices.map((inv) => {
							const createdDate = inv.createdAt ? new Date(inv.createdAt) : null;
							const dateLabel =
								createdDate && !Number.isNaN(createdDate.getTime())
									? formatInClinicTz(createdDate, resolvedTimezone, "DD.MM.YYYY")
									: "—";
							const statusInfo = formatInvoiceStatus(inv.status);
							return (
								<div
									key={inv.id}
									className="p-3 rounded-xl bg-[var(--paper)] border border-[var(--line)] flex items-center justify-between text-xs"
								>
									<div>
										<div className="font-bold text-[var(--ink)]">Счёт № {inv.number || formatShortEntityCode(inv.id, 8)}</div>
										<div className="text-xs text-[var(--muted)]">
											{dateLabel}
										</div>
									</div>
									<div className="text-right">
										<div className="dente-money font-sans tabular-nums whitespace-nowrap font-bold text-[var(--ink)]">{money(parseStrictRublesInput(inv.totalAmountRub ?? inv.totalRub ?? inv.amount) ?? 0)}</div>
										<span
											className={`text-xs px-1.5 py-0.5 rounded font-semibold ${
												statusInfo.isPaid
													? "bg-[var(--success-soft)] text-[var(--success-ink)]"
													: "bg-[var(--warning-soft)] text-[var(--warning-ink)]"
											}`}
										>
											{statusInfo.label}
										</span>
									</div>
								</div>
							);
						})
					)}
				</div>
			)}
		</div>
	);
};
