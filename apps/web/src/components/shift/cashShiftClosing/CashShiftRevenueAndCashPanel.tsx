import React from "react";
import {
	AlertTriangle,
	ArrowDownToLine,
	Banknote,
	CheckCircle2,
	CreditCard,
	Printer,
	QrCode,
	Wallet,
} from "lucide-react";
import { RU_MONEY_MINUS, type WorldCurrencyCode } from "@dental/shared";
import { useClinicLocale } from "../../../i18n/ClinicLocaleContext";
import {
	formatMajorDisplayMoney,
	getCurrencyInputMeta,
} from "../../../i18n/formatDisplayMoney";
import { DenteButton, DenteSwitch } from "../../ui";
import { StrictNumericDraftInput } from "../../settings/StrictNumericDraftInput";
import type { AcquiringReconciliationReport } from "../acquiringReconciliation.js";

export interface CashShiftRevenueAndCashPanelProps {
	readonly hasOpenShift: boolean | undefined;
	readonly netRevenueRub: number;
	readonly initialChangeFundRub: number;
	readonly totalReturnRub: number;
	readonly totalInsuranceRub: number;
	readonly totalCashRevenue: number;
	readonly totalCardRevenue: number;
	readonly totalSbpRevenue: number;
	readonly totalAdvanceOffset: number;
	readonly expectedCashInDrawer: number;
	readonly countedCashRub: number;
	readonly onCountedCashChange: (val: number) => void;
	readonly isCashMatched: boolean;
	readonly discrepancyRub: number;
	readonly isTerminalReconciled: boolean;
	readonly onToggleTerminalReconciled: () => void;
	readonly hasRealAcquiringData: boolean;
	readonly acquiringReport: AcquiringReconciliationReport;
	readonly encashmentOption: "full" | "retain_change";
	readonly onEncashmentOptionChange: (opt: "full" | "retain_change") => void;
	readonly changeFundRetainRub: number;
	readonly onChangeFundRetainChange: (val: number) => void;
	readonly printZReport: boolean;
	readonly onPrintZReportChange: (checked: boolean) => void;
	readonly currencyCode?: WorldCurrencyCode | undefined;
	readonly locale?: string | undefined;
}

export const CashShiftRevenueAndCashPanel: React.FC<CashShiftRevenueAndCashPanelProps> = ({
	hasOpenShift,
	netRevenueRub,
	initialChangeFundRub,
	totalReturnRub,
	totalInsuranceRub,
	totalCashRevenue,
	totalCardRevenue,
	totalSbpRevenue,
	totalAdvanceOffset,
	expectedCashInDrawer,
	countedCashRub,
	onCountedCashChange,
	isCashMatched,
	discrepancyRub,
	isTerminalReconciled,
	onToggleTerminalReconciled,
	hasRealAcquiringData,
	acquiringReport,
	encashmentOption,
	onEncashmentOptionChange,
	changeFundRetainRub,
	onChangeFundRetainChange,
	printZReport,
	onPrintZReportChange,
	currencyCode,
	locale,
}) => {
	const clinicLocale = useClinicLocale();
	const effectiveCurrency = currencyCode ?? clinicLocale.currencyCode;
	const effectiveLocale = locale ?? (currencyCode ? undefined : clinicLocale.staffUiLocale);
	const inputMeta = getCurrencyInputMeta(effectiveCurrency);
	const fmtRub = (value: number): string =>
		formatMajorDisplayMoney(value, {
			currencyCode: effectiveCurrency,
			locale: effectiveLocale,
			trimWholeFraction: true,
		});
	const fmtExact = (value: number): string =>
		formatMajorDisplayMoney(value, {
			currencyCode: effectiveCurrency,
			locale: effectiveLocale,
		});
	return (
	<>
		{hasOpenShift === false && (
			<div className="p-3 rounded-xl border border-[var(--warning)]/40 bg-[var(--warning-soft)] text-xs text-[var(--warning-ink,var(--warning))] flex items-center gap-2">
				<AlertTriangle className="w-4 h-4 shrink-0" />
				<span>Активная кассовая смена на сервере не открыта. Отображены данные нулевой смены.</span>
			</div>
		)}

		{/* Total Shift Revenue Hero Display */}
		<div className="p-4 rounded-xl bg-[var(--paper-soft)] border border-[var(--line)] flex flex-col items-center justify-center text-center gap-1">
			<span className="text-xs font-medium text-[var(--ink-muted)]">
				Итоговая выручка смены
			</span>
			<span
				className="dente-money text-[32px] font-semibold font-sans text-[var(--ink)] tracking-tight tabular-nums leading-none"
				data-testid="shift-closing-net-revenue"
			>
				{fmtRub(netRevenueRub)}
			</span>
			<span className="text-xs text-[var(--ink-muted)] mt-1 font-sans tabular-nums tracking-tight">
				Разменный фонд на начало: {fmtRub(initialChangeFundRub)}
				{(totalReturnRub > 0 || totalInsuranceRub > 0) &&
					` • Возвраты: ${RU_MONEY_MINUS}${fmtRub(totalReturnRub)} • ДМС: ${fmtRub(totalInsuranceRub)}`}
			</span>
		</div>

		{/* 4 Tenders Revenue Grid */}
		<div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
			<div className="p-2.5 rounded-xl border border-[var(--line)] bg-[var(--paper)] flex flex-col gap-1">
				<div className="flex items-center gap-1.5 text-xs text-[var(--ink-muted)]">
					<Banknote className="w-3.5 h-3.5 shrink-0 text-[var(--primary-text)]" />
					<span>Наличные</span>
				</div>
				<span className="dente-money text-sm font-medium font-sans tracking-tight text-right tabular-nums text-[var(--ink)]">
					{fmtRub(totalCashRevenue)}
				</span>
			</div>

			<div className="p-2.5 rounded-xl border border-[var(--line)] bg-[var(--paper)] flex flex-col gap-1">
				<div className="flex items-center gap-1.5 text-xs text-[var(--ink-muted)]">
					<CreditCard className="w-3.5 h-3.5 shrink-0 text-[var(--primary-text)]" />
					<span>Безнал / карта</span>
				</div>
				<span className="dente-money text-sm font-medium font-sans tracking-tight text-right tabular-nums text-[var(--ink)]">
					{fmtRub(totalCardRevenue)}
				</span>
			</div>

			<div className="p-2.5 rounded-xl border border-[var(--line)] bg-[var(--paper)] flex flex-col gap-1">
				<div className="flex items-center gap-1.5 text-xs text-[var(--ink-muted)]">
					<QrCode className="w-3.5 h-3.5 shrink-0 text-[var(--primary-text)]" />
					<span>QR СБП</span>
				</div>
				<span className="dente-money text-sm font-medium font-sans tracking-tight text-right tabular-nums text-[var(--ink)]">
					{fmtRub(totalSbpRevenue)}
				</span>
			</div>

			<div className="p-2.5 rounded-xl border border-[var(--line)] bg-[var(--paper)] flex flex-col gap-1">
				<div className="flex items-center gap-1.5 text-xs text-[var(--ink-muted)]">
					<Wallet className="w-3.5 h-3.5 shrink-0 text-[var(--primary-text)]" />
					<span>Зачёт аванса</span>
				</div>
				<span className="dente-money text-sm font-medium font-sans tracking-tight text-right tabular-nums text-[var(--ink)]">
					{fmtRub(totalAdvanceOffset)}
				</span>
			</div>
		</div>

		{/* Physical Cash Reconciliation Section */}
		<div className="p-4 rounded-xl border border-[var(--line)] space-y-3 bg-[var(--paper)]">
			<div className="flex items-center justify-between text-xs sm:text-sm font-semibold text-[var(--ink)]">
				<span className="flex items-center gap-1.5">
					<Banknote className="w-4 h-4 shrink-0 text-[var(--primary-text)]" />
					Сверка фактической наличности
				</span>
				<span className="text-xs text-[var(--ink-muted)] font-sans tabular-nums tracking-tight">
					В ящике должно быть: <b>{fmtRub(expectedCashInDrawer)}</b>
				</span>
			</div>

			<div className="flex items-center gap-3">
				<StrictNumericDraftInput
					containerClassName="flex-1 min-w-0"
					label={`Фактическая наличность в кассе (${inputMeta.symbol})`}
					mode="rubles"
					currencyCode={effectiveCurrency}
					value={countedCashRub}
					onValidChange={onCountedCashChange}
					placeholder={inputMeta.placeholder}
					className="font-sans font-medium tabular-nums tracking-tight"
				/>

				<div className="pt-5 shrink-0">
					{isCashMatched ? (
						<span className="h-6 px-2 rounded-full bg-[var(--success-soft)] border border-[var(--success-line)] text-[var(--success-ink)] text-xs font-medium inline-flex items-center gap-1 shrink-0">
							<CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
							Сходится
						</span>
					) : (
						<span className="h-6 px-2 rounded-full bg-[var(--warning-soft)] border border-[var(--warning)]/30 text-[var(--warning-ink,var(--warning))] text-xs font-medium inline-flex items-center gap-1 shrink-0 font-sans tabular-nums">
							<AlertTriangle className="w-3.5 h-3.5 shrink-0" />
							{discrepancyRub > 0
								? `+${fmtRub(discrepancyRub)}`
								: discrepancyRub < 0
									? `${RU_MONEY_MINUS}${fmtRub(Math.abs(discrepancyRub))}`
									: fmtRub(0)}
						</span>
					)}
				</div>
			</div>

			{/* Acquiring Terminal Reconciliation Checkbox & Engine */}
			<div className="pt-2 border-t border-[var(--line)] space-y-2">
				<div className="flex items-center justify-between gap-2">
					<span className="text-xs text-[var(--ink)] flex items-center gap-1.5 font-medium">
						<CreditCard className="w-3.5 h-3.5 shrink-0 text-[var(--primary-text)]" />
						Сверка терминала эквайринга ({fmtRub(totalCardRevenue)})
					</span>
					<DenteButton
						type="button"
						variant="secondary"
						size="sm"
						onClick={onToggleTerminalReconciled}
						className={
							isTerminalReconciled
								? "!border-[var(--primary)] !bg-[var(--teal-soft)] !text-[var(--primary-text)]"
								: ""
						}
						leftIcon={<CheckCircle2 className="w-3.5 h-3.5 shrink-0" />}
					>
						<span>{isTerminalReconciled ? "Терминал сверен" : "Подтвердить сверку"}</span>
					</DenteButton>
				</div>
				<div className="flex items-center justify-between text-xs px-2.5 py-1.5 rounded-lg bg-[var(--paper-soft)] border border-[var(--line)]">
					<span className="text-[var(--ink-muted)]">
						Сверка эквайринга с фискальными данными:{" "}
						<strong className="dente-money font-sans tabular-nums text-[var(--ink)]">
							{hasRealAcquiringData
								? fmtRub(acquiringReport.totalTerminalRub)
								: fmtRub(totalCardRevenue)}
						</strong>
					</span>
					<span
						className={`font-medium ${
							!hasRealAcquiringData
								? "text-[var(--ink-muted)]"
								: acquiringReport.isExactMatch
									? "text-[var(--success-ink)]"
									: "text-[var(--warning-ink,var(--warning))]"
						}`}
					>
						{!hasRealAcquiringData
							? "Ожидает выгрузки терминала"
							: acquiringReport.isExactMatch
								? "100% совпадение с чеками"
								: `Разница: ${fmtExact(acquiringReport.totalDiffRub)}`}
					</span>
				</div>
			</div>
		</div>

		{/* Revenue Encashment / Withdrawal Options */}
		<div className="p-4 rounded-xl border border-[var(--line)] space-y-2.5 bg-[var(--paper)]">
			<span className="text-xs font-semibold text-[var(--ink)] flex items-center gap-1.5">
				<ArrowDownToLine className="w-4 h-4 shrink-0 text-[var(--primary-text)]" />
				Инкассация наличной выручки
			</span>

			<div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs">
				<DenteButton
					type="button"
					variant="secondary"
					onClick={() => onEncashmentOptionChange("retain_change")}
					className={`!min-h-[52px] !h-auto !p-3 !rounded-xl !justify-start !text-left ${
						encashmentOption === "retain_change"
							? "!border-[var(--primary)] !bg-[var(--teal-soft)] !text-[var(--primary-text)]"
							: ""
					}`}
				>
					<div className="flex flex-col items-start gap-0.5 text-left whitespace-normal w-full">
						<span className="font-semibold">Оставить размен на утро</span>
						<span className="text-xs font-normal opacity-80">Инкассировать только прибыль</span>
					</div>
				</DenteButton>

				<DenteButton
					type="button"
					variant="secondary"
					onClick={() => onEncashmentOptionChange("full")}
					className={`!min-h-[52px] !h-auto !p-3 !rounded-xl !justify-start !text-left ${
						encashmentOption === "full"
							? "!border-[var(--primary)] !bg-[var(--teal-soft)] !text-[var(--primary-text)]"
							: ""
					}`}
				>
					<div className="flex flex-col items-start gap-0.5 text-left whitespace-normal w-full">
						<span className="font-semibold">Полная инкассация в сейф</span>
						<span className="text-xs font-normal opacity-80">Изъять всю наличность</span>
					</div>
				</DenteButton>
			</div>

			{encashmentOption === "retain_change" && (
				<div className="flex items-center gap-2 pt-1">
					<span className="text-xs text-[var(--ink-muted)] shrink-0">Сумма размена:</span>
					<StrictNumericDraftInput
						mode="rubles"
						currencyCode={effectiveCurrency}
						value={changeFundRetainRub}
						onValidChange={onChangeFundRetainChange}
						aria-label={`Сумма размена на утро (${inputMeta.symbol})`}
						placeholder={inputMeta.placeholder}
						containerClassName="w-28 shrink-0"
						className="font-sans font-medium tabular-nums tracking-tight"
					/>
					<span className="text-xs text-[var(--ink)]">{inputMeta.symbol}</span>
				</div>
			)}
		</div>

		{/* Print Z-Report Toggle */}
		<div className="flex items-center justify-between p-3 rounded-xl border border-[var(--line)]">
			<span className="text-xs sm:text-sm font-medium text-[var(--ink)] flex items-center gap-2">
				<Printer className="w-4 h-4 shrink-0 text-[var(--primary-text)]" />
				Печать бумажного Z-отчёта на кассовом аппарате
			</span>
			<DenteSwitch
				checked={printZReport}
				onCheckedChange={onPrintZReportChange}
				ariaLabel="Печать бумажного Z-отчёта на кассовом аппарате"
			/>
		</div>
	</>
	);
};
