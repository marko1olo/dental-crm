/**
 * ReconciliationModal.tsx — Модальное окно подтверждения сверки начислений с бухгалтерией.
 */

import React from "react";
import { FileSpreadsheet } from "lucide-react";
import { rublesToKopecks } from "@dental/shared";
import { DenteButton, DenteMoney, ResponsiveModalSurface } from "../../ui";
import type { EarningsDataState } from "./types.js";

export interface ReconciliationModalProps {
	readonly isOpen: boolean;
	readonly selectedDate: string;
	readonly data: EarningsDataState | null;
	readonly embeddedInModal?: boolean | undefined;
	readonly onClose: () => void;
	readonly onConfirm: () => void;
}

export function formatRuDate(dateStr: string): string {
	const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(dateStr.trim());
	if (!match) return dateStr;
	return `${match[3]}.${match[2]}.${match[1]}`;
}

export const ReconciliationBody: React.FC<{
	readonly selectedDate: string;
	readonly data: EarningsDataState | null;
}> = ({ selectedDate, data }) => {
	const grossKop =
		data?.summary.totalGrossRevenueKop ??
		rublesToKopecks(data?.summary.totalGrossRevenueRub ?? 0);
	const labKop =
		data?.summary.totalLabDeductionsKop ??
		rublesToKopecks(data?.summary.totalLabDeductionsRub ?? 0);
	const earnedKop =
		data?.summary.totalDoctorEarnedKop ??
		rublesToKopecks(data?.summary.totalDoctorEarnedRub ?? 0);
	const refundClawbackKop = data?.summary.totalRefundClawbackKop ?? 0;
	const ndflBreakdown =
		data?.summary.ndflBreakdownByRateKop ?? data?.ndflBreakdownByRateKop;
	const hasProgressiveRates =
		data?.summary.isProgressiveTaxApplied === true ||
		(ndflBreakdown?.rate15Kop ?? 0) +
			(ndflBreakdown?.rate18Kop ?? 0) +
			(ndflBreakdown?.rate20Kop ?? 0) +
			(ndflBreakdown?.rate22Kop ?? 0) >
			0;
	const ndflTaxKop = data?.summary.ndflTaxKop ?? 0;
	const chairRentalKop = data?.summary.chairRentalKop ?? 0;
	const priorDebtDeductedKop = data?.summary.priorDebtDeductedKop ?? 0;
	const netPayoutKop = data?.summary.netPayoutToDoctorKop;
	const showNetPayoutRow =
		typeof netPayoutKop === "number" &&
		Number.isFinite(netPayoutKop) &&
		netPayoutKop !== earnedKop;
	const formattedDate = formatRuDate(selectedDate);

	return (
		<div className="text-sm leading-relaxed text-[var(--ink-muted)] space-y-4">
			<div>
				Зафиксировать расчёт за смену{" "}
				<strong className="text-[var(--ink)]">{formattedDate}</strong>?
			</div>
			<div className="p-3.5 rounded-xl bg-[var(--paper-soft)] border border-[var(--line)] space-y-2">
				<div className="flex justify-between py-0.5">
					<span>Выручка:</span>
					<DenteMoney kopecks={grossKop} size="sm" />
				</div>
				<div className="flex justify-between py-0.5">
					<span>Вычет ЗТЛ:</span>
					<DenteMoney
						kopecks={-labKop}
						size="sm"
						emphasize={labKop > 0 ? "debt" : "default"}
					/>
				</div>
				{data?.summary.payoutModel === "chair_rental" && chairRentalKop > 0 ? (
					<div className="flex justify-between py-0.5">
						<span>Аренда кресла:</span>
						<DenteMoney kopecks={-chairRentalKop} size="sm" emphasize="muted" />
					</div>
				) : null}
				{refundClawbackKop > 0 ? (
					<div className="flex justify-between py-0.5">
						<span>Удержано по возвратам:</span>
						<DenteMoney
							kopecks={-refundClawbackKop}
							size="sm"
							emphasize="debt"
						/>
					</div>
				) : null}
				{hasProgressiveRates && ndflTaxKop > 0 ? (
					<div className="flex justify-between py-0.5">
						<span>НДФЛ (прогрессивная шкала):</span>
						<DenteMoney kopecks={-ndflTaxKop} size="sm" emphasize="muted" />
					</div>
				) : null}
				{priorDebtDeductedKop > 0 ? (
					<div className="flex justify-between py-0.5">
						<span>Удержан долг прошлых смен:</span>
						<DenteMoney
							kopecks={-priorDebtDeductedKop}
							size="sm"
							emphasize="debt"
						/>
					</div>
				) : null}
				<div className="flex justify-between items-center py-1 text-base border-t border-[var(--line)] mt-1 pt-2.5">
					<span className="font-semibold text-[var(--ink)]">
						К начислению:
					</span>
					<DenteMoney
						kopecks={earnedKop}
						size="md"
						emphasize="positive"
						className="font-bold"
					/>
				</div>
				{showNetPayoutRow ? (
					<div className="flex justify-between items-center py-0.5 text-sm">
						<span className="font-medium text-[var(--ink)]">
							К выплате на руки:
						</span>
						<DenteMoney
							kopecks={netPayoutKop}
							size="sm"
							emphasize="positive"
							className="font-semibold"
						/>
					</div>
				) : null}
			</div>
			<p className="text-xs">
				Контрольная сумма передаётся в реестр начислений расчётного отдела.
			</p>
		</div>
	);
};

export const ReconciliationFooter: React.FC<{
	readonly onClose: () => void;
	readonly onConfirm: () => void;
}> = ({ onClose, onConfirm }) => (
	<div className="flex flex-col-reverse sm:flex-row sm:items-center sm:justify-end gap-2 sm:gap-3 w-full">
		<DenteButton
			variant="secondary"
			size="md"
			onClick={onClose}
			clinicalAutonomy
			data-testid="dpr-cancel-reconciliation-btn"
			className="w-full sm:w-auto"
		>
			Отмена
		</DenteButton>
		<DenteButton
			variant="primary"
			size="md"
			onClick={onConfirm}
			clinicalAutonomy
			data-testid="dpr-confirm-reconciliation-btn"
			className="w-full sm:w-auto"
			leftIcon={<FileSpreadsheet className="w-4 h-4" />}
		>
			Подтвердить сверку
		</DenteButton>
	</div>
);

export const ReconciliationModal: React.FC<ReconciliationModalProps> = ({
	isOpen,
	selectedDate,
	data,
	onClose,
	onConfirm,
}) => {
	if (!isOpen) return null;

	const formattedDate = formatRuDate(selectedDate);

	return (
		<ResponsiveModalSurface
			open={isOpen}
			onClose={onClose}
			title="Сверка сдельной оплаты"
			mobileTitle="Сверка оплаты"
			subtitle={`Смена ${formattedDate}`}
			size="sm"
			mobilePresentation="bottom-sheet"
			testId="dpr-reconciliation-modal"
			footer={<ReconciliationFooter onClose={onClose} onConfirm={onConfirm} />}
		>
			<ReconciliationBody selectedDate={selectedDate} data={data} />
		</ResponsiveModalSurface>
	);
};
