import React from "react";
import {
	getCurrencySpec,
	majorToMinorUnits,
	type WorldCurrencyCode,
} from "@dental/shared";
import { CheckCircle2, ShieldCheck, Wallet } from "lucide-react";
import { useClinicLocale } from "../../../i18n/ClinicLocaleContext";
import {
	formatMajorDisplayMoney,
	formatMinorDisplayMoney,
	getCurrencyInputMeta,
} from "../../../i18n/formatDisplayMoney";
import { DenteButton, DenteCheckbox } from "../../ui";
import { StrictNumericDraftInput } from "../../settings/StrictNumericDraftInput";

function toExactMinor(amount: number, currencyCode: WorldCurrencyCode): bigint {
	if (!Number.isFinite(amount)) return 0n;
	const spec = getCurrencySpec(currencyCode);
	const fixed = amount.toFixed(spec.minorUnitDigits);
	const normalized = /^-0(?:\.0+)?$/.test(fixed) ? "0" : fixed;
	return majorToMinorUnits(normalized, currencyCode);
}

export interface DoctorShiftCloseReconciliationCardProps {
	readonly cashRub: number;
	readonly countedCashRub: number;
	readonly onSetCountedCashRub: (rub: number) => void;
	readonly cashboxName: string;
	readonly printZReport: boolean;
	readonly onSetPrintZReport: (val: boolean) => void;
	readonly printShiftSummary: boolean;
	readonly onSetPrintShiftSummary: (val: boolean) => void;
	readonly onExecuteEncashment?: (() => void) | undefined;
	readonly isEncashmentDone?: boolean | undefined;
	readonly currencyCode?: WorldCurrencyCode | undefined;
	readonly locale?: string | undefined;
}

export const DoctorShiftCloseReconciliationCard: React.FC<DoctorShiftCloseReconciliationCardProps> = ({
	cashRub,
	countedCashRub,
	onSetCountedCashRub,
	cashboxName,
	printZReport,
	onSetPrintZReport,
	printShiftSummary,
	onSetPrintShiftSummary,
	onExecuteEncashment,
	isEncashmentDone,
	currencyCode,
	locale,
}) => {
	const clinicLocale = useClinicLocale();
	const effectiveCurrency = currencyCode ?? clinicLocale.currencyCode;
	const effectiveLocale = locale ?? (currencyCode ? undefined : clinicLocale.staffUiLocale);
	const inputMeta = getCurrencyInputMeta(effectiveCurrency);
	const money = (amount: number): string =>
		formatMajorDisplayMoney(amount, {
			currencyCode: effectiveCurrency,
			locale: effectiveLocale,
			trimWholeFraction: true,
		});
	const zeroMoneyLabel = money(0);
	const cashDifferenceMinor =
		toExactMinor(countedCashRub, effectiveCurrency) - toExactMinor(cashRub, effectiveCurrency);
	const isCashBalanced = cashDifferenceMinor === 0n;
	const absDiffMinor = cashDifferenceMinor < 0n ? -cashDifferenceMinor : cashDifferenceMinor;
	const absDiffLabel = formatMinorDisplayMoney(absDiffMinor, {
		currencyCode: effectiveCurrency,
		locale: effectiveLocale,
		trimWholeFraction: true,
	});
	const encashmentTargetRub = countedCashRub > 0 ? countedCashRub : cashRub;

	return (
		<div className="border border-[var(--line)] rounded-xl p-3 sm:p-3.5 bg-[var(--paper)] shadow-xs space-y-2.5">
			<div className="flex items-center justify-between">
				<span className="text-xs font-semibold text-[var(--ink)] flex items-center gap-1.5">
					<ShieldCheck className="w-4 h-4 text-[var(--ok-fg)] shrink-0" aria-hidden="true" />
					Сверка кассы и фискальный Z-отчёт
				</span>
				<span className="text-[11px] font-mono text-[var(--muted)] truncate max-w-[200px]" title={cashboxName}>
					{cashboxName}
				</span>
			</div>
			<p className="text-[11px] text-[var(--muted)] leading-tight">
				Физический пересчет денежного ящика выполняет кассир/администратор. Для врача касса автоматически сверена по чекам приёма.
			</p>

			<div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs">
				<div className="p-2.5 rounded-lg bg-[var(--paper-soft)] border border-[var(--line)]">
					<div className="text-[11px] text-[var(--muted)]">Учетная наличность (по чекам)</div>
					<div className="dente-money font-sans tabular-nums text-left text-base font-bold text-[var(--ink)]">{money(cashRub)}</div>
				</div>
				<div className="p-2.5 rounded-lg bg-[var(--paper-soft)] border border-[var(--line)] flex flex-col justify-between">
					<div className="flex items-center justify-between">
						<label htmlFor="counted-cash-input" className="text-[11px] text-[var(--muted)]">Факт в денежном ящике</label>
						{!isCashBalanced && (
							<DenteButton
								type="button"
								variant="ghost"
								size="sm"
								onClick={() => onSetCountedCashRub(cashRub)}
								className="text-[var(--primary-text)]"
							>
								Сверено ({zeroMoneyLabel})
							</DenteButton>
						)}
					</div>
					<div className="flex items-center gap-1.5 mt-1">
						<StrictNumericDraftInput
							id="counted-cash-input"
							mode="rubles"
							currencyCode={effectiveCurrency}
							value={countedCashRub}
							onValidChange={onSetCountedCashRub}
							placeholder={inputMeta.placeholder}
							className="font-bold"
							aria-label="Фактическая наличность в кассе"
						/>
						<span className="text-xs font-bold text-[var(--muted)]">{inputMeta.symbol}</span>
					</div>
				</div>
			</div>

			<div
				className={`p-2.5 rounded-lg text-xs flex flex-col gap-1 font-semibold border ${
					isCashBalanced
						? "bg-[var(--success-soft)] text-[var(--success-ink)] border-[var(--success-line)]"
						: "bg-[var(--warn-bg)] text-[var(--warn-fg)] border-[var(--warn-border)]"
				}`}
				data-testid="shift-cash-discrepancy-status"
			>
				<div className="flex items-center justify-between">
					<div className="flex items-center gap-1.5">
						<CheckCircle2 className="w-4 h-4 text-current shrink-0" aria-hidden="true" />
						<span>{isCashBalanced ? `Сверено без расхождений (${zeroMoneyLabel}):` : "Расхождение кассы:"}</span>
					</div>
					<span className="dente-money font-sans tabular-nums">
						{isCashBalanced ? `Касса сходится (${zeroMoneyLabel})` : `${absDiffLabel} (${cashDifferenceMinor > 0n ? "излишек" : "недостача"})`}
					</span>
				</div>
				{!isCashBalanced && (
					<p className="text-[11px] font-normal text-[var(--warn-fg)] mt-0.5">
						Мягкая толерантность: разница автоматически запишется в журнал аудита и Z-отчет. Закрытие смены не блокируется.
					</p>
				)}
			</div>

			{/* Encashment Action Button */}
			{onExecuteEncashment && (
				<div className="pt-1 flex items-center justify-between gap-2 flex-wrap">
					<DenteButton
						type="button"
						variant="secondary"
						size="sm"
						onClick={onExecuteEncashment}
						className={isEncashmentDone ? "!bg-[var(--teal-surface)] !text-[var(--primary-text)] !border-[var(--primary)]/30" : ""}
						title="Сформировать чистый акт передачи денег владельцу клиники или банку"
						data-testid="btn-modal-encashment"
						leftIcon={<Wallet className="w-3.5 h-3.5 text-[var(--primary-text)] shrink-0" />}
					>
						<span>
							{isEncashmentDone
								? "✓ Выручка инкассирована (акт сформирован)"
								: `Инкассировать выручку (${money(encashmentTargetRub)})`}
						</span>
					</DenteButton>
					<span className="text-[11px] text-[var(--muted)]">
						Акт передачи выручки в сейф / банк
					</span>
				</div>
			)}

			<div className="pt-2 border-t border-[var(--line)] flex flex-wrap gap-4 text-xs">
				<DenteCheckbox
					label="Снять Z-отчёт с закрытием смены"
					checked={printZReport}
					onCheckedChange={onSetPrintZReport}
				/>
				<DenteCheckbox
					label="Сформировать сводку смены врача"
					checked={printShiftSummary}
					onCheckedChange={onSetPrintShiftSummary}
				/>
			</div>
		</div>
	);
};
