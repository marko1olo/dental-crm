/**
 * apps/web/src/components/shift/studio/ShiftDrawerActions.tsx
 *
 * Cashier drawer reconciliation, encashment parameters, and X/Z-report actions.
 * Compliant with Mandates 8e, 8n, 8am (0 disabled buttons, non-blocking flow).
 */

import React from "react";
import {
	AlertTriangle,
	ArrowDownToLine,
	Banknote,
	CheckCircle2,
	CreditCard,
	Download,
	Printer,
	RefreshCw,
} from "lucide-react";
import { RU_MONEY_MINUS, type WorldCurrencyCode } from "@dental/shared";
import { useClinicLocale } from "../../../i18n/ClinicLocaleContext";
import {
	formatMinorDisplayMoney,
	getCurrencyInputMeta,
} from "../../../i18n/formatDisplayMoney";
import { DenteButton, DenteCheckbox } from "../../ui";
import { StrictNumericDraftInput } from "../../settings/StrictNumericDraftInput";

export interface ShiftDrawerActionsProps {
	readonly expectedCashInDrawerKop: number;
	readonly countedCashRub: number;
	readonly setCountedCashRub: (val: number) => void;
	readonly cashDiscrepancyKop: number;
	readonly isCashMatched: boolean;
	readonly cardRevenueKop: number;
	readonly isTerminalReconciled: boolean;
	readonly setIsTerminalReconciled: (val: boolean) => void;
	readonly encashmentOption: "full" | "retain_change";
	readonly setEncashmentOption: (val: "full" | "retain_change") => void;
	readonly retainedChangeRub: number;
	readonly setRetainedChangeRub: (val: number) => void;
	readonly printZReport: boolean;
	readonly setPrintZReport: (val: boolean) => void;
	readonly onPrintXReport?: () => void;
	readonly onExportJournal?: () => void;
	readonly currencyCode?: WorldCurrencyCode | undefined;
	readonly locale?: string | undefined;
}

export const ShiftDrawerActions: React.FC<ShiftDrawerActionsProps> = ({
	expectedCashInDrawerKop,
	countedCashRub,
	setCountedCashRub,
	cashDiscrepancyKop,
	isCashMatched,
	cardRevenueKop,
	isTerminalReconciled,
	setIsTerminalReconciled,
	encashmentOption,
	setEncashmentOption,
	retainedChangeRub,
	setRetainedChangeRub,
	printZReport,
	setPrintZReport,
	onPrintXReport,
	onExportJournal,
	currencyCode,
	locale,
}) => {
	const clinicLocale = useClinicLocale();
	const effectiveCurrency = currencyCode ?? clinicLocale.currencyCode;
	const effectiveLocale = locale ?? (currencyCode ? undefined : clinicLocale.staffUiLocale);
	const inputMeta = getCurrencyInputMeta(effectiveCurrency);
	const fmtMinor = (kop: number): string =>
		formatMinorDisplayMoney(kop, {
			currencyCode: effectiveCurrency,
			locale: effectiveLocale,
			trimWholeFraction: true,
		});
	return (
		<div className="space-y-4">
			{/* Cash Reconciliation */}
			<div className="shift-card space-y-3">
				<div className="flex items-center justify-between text-xs sm:text-sm font-semibold text-[var(--ink)]">
					<span className="flex items-center gap-1.5">
						<Banknote className="w-4 h-4 text-[var(--primary-text)]" />
						Сверка фактической наличности
					</span>
					<span className="text-xs text-[var(--muted)]">
						В ящике должно быть:{" "}
						<b>{fmtMinor(expectedCashInDrawerKop)}</b>
					</span>
				</div>

				<div className="flex items-center gap-3">
					<StrictNumericDraftInput
						containerClassName="flex-1 min-w-0"
						label={`Фактическая наличность в кассе (${inputMeta.symbol})`}
						mode="rubles"
						currencyCode={effectiveCurrency}
						value={countedCashRub}
						onValidChange={setCountedCashRub}
						placeholder={inputMeta.placeholder}
						className="font-bold"
					/>

					<div className="pt-5 shrink-0">
						{isCashMatched ? (
							<span className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-[var(--ok-bg)] border border-[var(--ok-fg)]/30 text-[var(--ok-fg)] text-xs font-semibold">
								<CheckCircle2 className="w-4 h-4 text-current shrink-0" aria-hidden="true" />
								Сходится ✓
							</span>
						) : (
							<span className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-[var(--warn-bg)] border border-[var(--warn-border)] text-[var(--warn-fg)] text-xs font-semibold">
								<AlertTriangle className="w-4 h-4 text-current shrink-0" aria-hidden="true" />
								{cashDiscrepancyKop > 0
									? `+${fmtMinor(cashDiscrepancyKop)}`
									: cashDiscrepancyKop < 0
										? `${RU_MONEY_MINUS}${fmtMinor(Math.abs(cashDiscrepancyKop))}`
										: fmtMinor(0)}
							</span>
						)}
					</div>
				</div>

				{/* Terminal Reconciliation */}
				<div className="pt-2 border-t border-[var(--line-subtle)] flex items-center justify-between">
					<span className="text-xs text-[var(--ink)] flex items-center gap-1.5">
						<CreditCard className="w-3.5 h-3.5 text-[var(--info-fg)] shrink-0" aria-hidden="true" />
						Сверка терминала эквайринга ({fmtMinor(cardRevenueKop)})
					</span>
					<DenteButton
						type="button"
						variant="secondary"
						size="sm"
						onClick={() => setIsTerminalReconciled(!isTerminalReconciled)}
						className={
							isTerminalReconciled
								? "!border-[var(--primary)] !bg-[var(--teal-surface)] !text-[var(--primary-text)]"
								: ""
						}
						leftIcon={<CheckCircle2 className="w-3.5 h-3.5 shrink-0" />}
					>
						<span>{isTerminalReconciled ? "Терминал сверен ✓" : "Подтвердить сверку"}</span>
					</DenteButton>
				</div>
			</div>

			{/* Encashment Options */}
			<div className="shift-card space-y-2.5">
				<span className="text-xs font-semibold text-[var(--ink)] flex items-center gap-1.5">
					<ArrowDownToLine className="w-4 h-4 text-[var(--primary-text)]" />
					Инкассация наличной выручки
				</span>

				<div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs">
					<DenteButton
						type="button"
						variant="secondary"
						onClick={() => setEncashmentOption("retain_change")}
						className={`!min-h-[44px] !h-auto !p-2.5 !rounded-xl !flex-col !items-start !justify-center !text-left ${
							encashmentOption === "retain_change"
								? "!border-[var(--primary)] !bg-[var(--teal-surface)] !text-[var(--primary-text)]"
								: ""
						}`}
					>
						<span>Оставить размен на утро</span>
						<span className="text-[11px] font-normal opacity-80">
							Инкассировать только прибыль
						</span>
					</DenteButton>

					<DenteButton
						type="button"
						variant="secondary"
						onClick={() => setEncashmentOption("full")}
						className={`!min-h-[44px] !h-auto !p-2.5 !rounded-xl !flex-col !items-start !justify-center !text-left ${
							encashmentOption === "full"
								? "!border-[var(--primary)] !bg-[var(--teal-surface)] !text-[var(--primary-text)]"
								: ""
						}`}
					>
						<span>Полная инкассация в сейф</span>
						<span className="text-[11px] font-normal opacity-80">
							Изъять всю наличность
						</span>
					</DenteButton>
				</div>

				{encashmentOption === "retain_change" && (
					<div className="flex items-center gap-2 pt-1">
						<span className="text-xs text-[var(--muted)] shrink-0">
							Сумма размена:
						</span>
						<StrictNumericDraftInput
							mode="rubles"
							currencyCode={effectiveCurrency}
							value={retainedChangeRub}
							onValidChange={setRetainedChangeRub}
							aria-label={`Сумма размена на утро (${inputMeta.symbol})`}
							placeholder={inputMeta.placeholder}
							containerClassName="w-28 shrink-0"
							className="font-bold"
						/>
						<span className="text-xs text-[var(--ink)]">{inputMeta.symbol}</span>
					</div>
				)}
			</div>

			{/* Interim X-Report, Export & Paper Z-Report Actions */}
			<div className="shift-card space-y-3">
				<div className="flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-2">
					<div className="flex items-center gap-2">
						<DenteButton
							type="button"
							variant="secondary"
							onClick={onPrintXReport || (() => window.print())}
							title="Печать промежуточного X-отчёта без гашения"
							leftIcon={<Printer className="w-4 h-4 text-[var(--primary-text)] shrink-0" />}
						>
							<span>Промежуточный X-отчёт</span>
						</DenteButton>

						<DenteButton
							type="button"
							variant="secondary"
							onClick={onExportJournal || (() => window.print())}
							title="Экспорт ведомости смены"
							leftIcon={<Download className="w-4 h-4 shrink-0" />}
						>
							<span>Экспорт</span>
						</DenteButton>
					</div>

					<DenteCheckbox
						label="Печать бумажного Z-отчёта"
						checked={printZReport}
						onCheckedChange={setPrintZReport}
					/>
				</div>
			</div>
		</div>
	);
};

export default ShiftDrawerActions;
