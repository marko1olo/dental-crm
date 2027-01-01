/**
 * apps/web/src/components/cashbox/studioModules/CashRegisterShiftSection.tsx
 *
 * Dedicated Cash Register Shift Management & Z-report Section for CashRegisterStudioModal.
 * Governed by Mandates 8e, 8n, 8am, 8bm (BigInt integer accounting in kopecks).
 */

import React, { useCallback, useState } from "react";
import { AlertTriangle, FileBarChart2, Settings2, ShieldCheck } from "lucide-react";
import type { WorldCurrencyCode } from "@dental/shared";
import { useIsMobile } from "../../../hooks/useIsMobile.js";
import { useClinicLocale } from "../../../i18n/ClinicLocaleContext.js";
import {
	formatMinorDisplayMoney,
	getCurrencyInputMeta,
	parseNonNegativeMajorDraft,
} from "../../../i18n/formatDisplayMoney.js";
import {
	fetchCashBoxesRawRequest,
	fetchFiscalXReportApi,
	updateCashBoxApi,
	type FiscalXReportResponse,
} from "../../../services/cashboxApi.js";
import { isPlainRecord, unwrapApiEnvelope } from "../../../lib/apiResponseHandler.js";
import { showToast } from "../../GlobalToast.js";
import { DenteButton } from "../../ui/DenteButton.js";
import { DenteCheckbox } from "../../ui/DenteCheckbox.js";
import { DenteInput } from "../../ui/DenteInput.js";
import { DenteSelect } from "../../ui/DenteSelect.js";
import { DenteStatusBanner } from "../../ui/DenteStatusBanner.js";
import { CashRegisterFiscalSagaPanel } from "./CashRegisterFiscalSagaPanel.js";
import { CashRegisterShiftReconciliationPanel } from "./CashRegisterShiftReconciliationPanel.js";
import {
	OFD_UNCONFIGURED_LABEL,
	KKT_UNCONFIGURED_LABEL,
	formatMinorUnitsForInput,
} from "../cashRegisterCatalogData.js";

export interface CashRegisterShiftSectionProps {
	readonly shiftNumber?: number | undefined;
	readonly kktRegNumber?: string | undefined;
	readonly ofdName?: string | undefined;
	readonly cashierFullName?: string | undefined;
	readonly isShiftActive: boolean;
	readonly isSubmitting: boolean;
	readonly calculatedNetRevenueKopecks: bigint;
	readonly initialCashDrawerKopecks: bigint;
	readonly initialCardSumKopecks: bigint;
	readonly initialSbpSumKopecks: bigint;
	readonly initialAdvanceSumKopecks: bigint;
	readonly countedCashInput: string;
	readonly setCountedCashInput: (val: string) => void;
	readonly onToggleShift: () => void;
	readonly clinicId?: string | undefined;
	readonly patientId?: string | undefined;
	readonly patientName?: string | undefined;
	readonly visitId?: string | undefined;
	readonly invoiceId?: string | undefined;
	readonly shiftId?: string | undefined;
	readonly userRole?: string | null | undefined;
	readonly fiscalMetaError?: string | null | undefined;
	readonly onRetryFiscalMeta?: (() => void) | undefined;
	readonly currencyCode?: WorldCurrencyCode | undefined;
	readonly locale?: string | undefined;
}

interface EditableCashBoxItem {
	readonly id: string;
	readonly name: string;
	readonly kkmModel: string;
	readonly kkmSerialNumber: string;
	readonly kkmActive: boolean;
}

function parseEditableCashBoxes(unwrapped: unknown): EditableCashBoxItem[] {
	const list = Array.isArray(unwrapped)
		? unwrapped
		: isPlainRecord(unwrapped) && Array.isArray(unwrapped.items)
			? unwrapped.items
			: [];
	const items: EditableCashBoxItem[] = [];
	for (const entry of list) {
		if (!isPlainRecord(entry) || typeof entry.id !== "string") continue;
		items.push({
			id: entry.id,
			name: typeof entry.name === "string" ? entry.name : "Основная касса",
			kkmModel: typeof entry.kkmModel === "string" ? entry.kkmModel : "",
			kkmSerialNumber: typeof entry.kkmSerialNumber === "string" ? entry.kkmSerialNumber : "",
			kkmActive: Boolean(entry.kkmActive),
		});
	}
	return items;
}

export const CashRegisterShiftSection: React.FC<CashRegisterShiftSectionProps> = ({
	shiftNumber = 1,
	kktRegNumber = KKT_UNCONFIGURED_LABEL,
	ofdName = OFD_UNCONFIGURED_LABEL,
	cashierFullName = "",
	isShiftActive,
	calculatedNetRevenueKopecks,
	initialCashDrawerKopecks,
	initialCardSumKopecks,
	initialSbpSumKopecks,
	initialAdvanceSumKopecks,
	countedCashInput,
	setCountedCashInput,
	clinicId,
	patientId,
	patientName,
	visitId,
	invoiceId,
	shiftId,
	userRole,
	fiscalMetaError,
	onRetryFiscalMeta,
	currencyCode,
	locale,
}) => {
	const clinicLocale = useClinicLocale();
	const effectiveCurrency = currencyCode ?? clinicLocale.currencyCode;
	const effectiveLocale =
		locale ??
		(currencyCode !== undefined && currencyCode !== clinicLocale.currencyCode
			? undefined
			: clinicLocale.staffUiLocale);
	const inputMeta = getCurrencyInputMeta(effectiveCurrency);
	const moneyOpts = {
		currencyCode: effectiveCurrency,
		...(effectiveLocale !== undefined ? { locale: effectiveLocale } : {}),
	};
	const fmtMoney = (minorUnits: bigint | number) => formatMinorDisplayMoney(minorUnits, moneyOpts);
	const exampleHint = effectiveCurrency === "RUB" ? "15 000" : inputMeta.example;
	const isCompactScreen = useIsMobile(640);
	const trimmedCashierName = cashierFullName.trim();
	const countedCashParsed = parseNonNegativeMajorDraft(countedCashInput, effectiveCurrency);
	const isCountedCashInvalid = countedCashParsed.kind === "invalid";
	const isCountedCashEmpty = countedCashParsed.kind === "empty";
	const parsedCountedKopecks =
		countedCashParsed.kind === "valid" ? countedCashParsed.minorUnits : 0n;
	const drawerDiffKopecks =
		isCountedCashInvalid || isCountedCashEmpty
			? null
			: parsedCountedKopecks - initialCashDrawerKopecks;
	const absDrawerDiffKopecks =
		drawerDiffKopecks === null
			? 0n
			: drawerDiffKopecks < 0n
				? -drawerDiffKopecks
				: drawerDiffKopecks;

	const [xReportSnapshot, setXReportSnapshot] = useState<FiscalXReportResponse | null>(null);
	const [isLoadingXReport, setIsLoadingXReport] = useState(false);
	const [xReportError, setXReportError] = useState<string | null>(null);

	const [isBoxEditorOpen, setIsBoxEditorOpen] = useState(false);
	const [cashBoxes, setCashBoxes] = useState<readonly EditableCashBoxItem[]>([]);
	const [selectedBoxId, setSelectedBoxId] = useState("");
	const [boxNameInput, setBoxNameInput] = useState("");
	const [boxModelInput, setBoxModelInput] = useState("");
	const [boxSerialInput, setBoxSerialInput] = useState("");
	const [boxActiveInput, setBoxActiveInput] = useState(false);
	const [isLoadingBoxes, setIsLoadingBoxes] = useState(false);
	const [isSavingBox, setIsSavingBox] = useState(false);
	const [boxEditorError, setBoxEditorError] = useState<string | null>(null);

	const handleLoadXReportSnapshot = useCallback(async () => {
		setIsLoadingXReport(true);
		setXReportError(null);
		try {
			const report = await fetchFiscalXReportApi({
				...(trimmedCashierName ? { cashierFullName: trimmedCashierName } : {}),
				shiftNumber,
			});
			setXReportSnapshot(report);
		} catch (err: unknown) {
			const msg = err instanceof Error ? err.message : "Не удалось загрузить сводку X-отчёта.";
			setXReportError(msg);
		} finally {
			setIsLoadingXReport(false);
		}
	}, [trimmedCashierName, shiftNumber]);

	const selectCashBoxForEdit = useCallback((box: EditableCashBoxItem) => {
		setSelectedBoxId(box.id);
		setBoxNameInput(box.name);
		setBoxModelInput(box.kkmModel);
		setBoxSerialInput(box.kkmSerialNumber);
		setBoxActiveInput(box.kkmActive);
	}, []);

	const handleToggleBoxEditor = useCallback(async () => {
		const nextOpen = !isBoxEditorOpen;
		setIsBoxEditorOpen(nextOpen);
		if (!nextOpen || typeof fetch !== "function") return;
		setIsLoadingBoxes(true);
		setBoxEditorError(null);
		try {
			const res = await fetchCashBoxesRawRequest();
			if (!res.ok) {
				throw new Error("Не удалось загрузить список кассовых ящиков.");
			}
			const raw: unknown = await res.json();
			const unwrapped = unwrapApiEnvelope(raw);
			const parsed = parseEditableCashBoxes(unwrapped);
			setCashBoxes(parsed);
			const first = parsed[0];
			if (first) selectCashBoxForEdit(first);
		} catch (err: unknown) {
			const msg = err instanceof Error ? err.message : "Не удалось загрузить кассовые ящики.";
			setBoxEditorError(msg);
		} finally {
			setIsLoadingBoxes(false);
		}
	}, [isBoxEditorOpen, selectCashBoxForEdit]);

	const handleSaveCashBox = useCallback(async () => {
		if (!selectedBoxId) {
			setBoxEditorError("Выберите кассовый ящик для сохранения параметров.");
			return;
		}
		if (!boxNameInput.trim()) {
			setBoxEditorError("Укажите название кассового ящика.");
			return;
		}
		setIsSavingBox(true);
		setBoxEditorError(null);
		try {
			await updateCashBoxApi(selectedBoxId, {
				name: boxNameInput.trim(),
				kkmModel: boxModelInput.trim() || null,
				kkmSerialNumber: boxSerialInput.trim() || null,
				kkmActive: boxActiveInput,
			});
			setCashBoxes((prev) =>
				prev.map((box) =>
					box.id === selectedBoxId
						? {
							...box,
							name: boxNameInput.trim(),
							kkmModel: boxModelInput.trim(),
							kkmSerialNumber: boxSerialInput.trim(),
							kkmActive: boxActiveInput,
						}
						: box,
				),
			);
			showToast("Параметры кассового ящика сохранены", "success");
			onRetryFiscalMeta?.();
		} catch (err: unknown) {
			const msg = err instanceof Error ? err.message : "Не удалось сохранить параметры кассы.";
			setBoxEditorError(msg);
			showToast(msg, "error");
		} finally {
			setIsSavingBox(false);
		}
	}, [selectedBoxId, boxNameInput, boxModelInput, boxSerialInput, boxActiveInput, onRetryFiscalMeta]);

	return (
		<div className="space-y-1.5 sm:space-y-3 pb-6">
			{fiscalMetaError && (
				<div
					className="p-2.5 rounded-xl border border-[var(--danger)]/40 bg-[var(--danger-soft)] text-xs text-[var(--danger)] flex flex-wrap items-center justify-between gap-2"
					role="alert"
					data-testid="fiscal-meta-load-error"
				>
					<div className="flex items-center gap-2 min-w-0">
						<AlertTriangle className="w-4 h-4 shrink-0" />
						<span>{fiscalMetaError}</span>
					</div>
					{onRetryFiscalMeta && (
						<DenteButton type="button" variant="secondary" size="sm" onClick={onRetryFiscalMeta}>
							Повторить
						</DenteButton>
					)}
				</div>
			)}
			<div className="py-1.5 px-2.5 sm:p-3.5 rounded-xl bg-[var(--paper-soft)] border border-[var(--line)] space-y-2">
				<div className="flex flex-wrap items-center justify-between gap-2">
					<div>
						<div className="text-xs font-semibold text-[var(--ink-muted)]">Кассовая смена</div>
						<div className="text-base sm:text-xl font-semibold text-[var(--ink)] tracking-tight">Смена №{shiftNumber}</div>
						<div className="text-xs text-[var(--ink-muted)]" data-testid="shift-kkt-ofd-status">
							{kktRegNumber === KKT_UNCONFIGURED_LABEL && ofdName === OFD_UNCONFIGURED_LABEL
								? `Локальная касса · ${OFD_UNCONFIGURED_LABEL}`
								: `Касса: ${kktRegNumber} · ОФД: ${ofdName}`}
						</div>
					</div>
					<div className="flex flex-col items-end gap-1.5">
						{trimmedCashierName ? (
							<div className="text-right">
								<div className="text-xs text-[var(--ink-muted)]">Кассир:</div>
								<div className="text-sm font-semibold text-[var(--ink)]">{trimmedCashierName}</div>
							</div>
						) : null}
						<div className="flex flex-wrap items-center gap-1.5">
							<DenteButton
								type="button"
								variant="ghost"
								size="sm"
								loading={isLoadingXReport}
								onClick={() => void handleLoadXReportSnapshot()}
								data-testid="btn-fetch-x-report-summary"
								className="max-[769px]:min-h-[44px] max-[769px]:h-11"
								leftIcon={<FileBarChart2 className="w-3.5 h-3.5 shrink-0" />}
							>
								Сводка X-отчёта
							</DenteButton>
							<DenteButton
								type="button"
								variant="secondary"
								size="sm"
								loading={isLoadingBoxes}
								onClick={() => void handleToggleBoxEditor()}
								data-testid="btn-toggle-cashbox-settings"
								className="max-[769px]:min-h-[44px] max-[769px]:h-11"
								leftIcon={<Settings2 className="w-3.5 h-3.5 shrink-0" />}
							>
								Параметры кассы
							</DenteButton>
						</div>
					</div>
				</div>

				{xReportError && (
					<DenteStatusBanner
						tone="warning"
						message={xReportError}
						actionLabel="Повторить"
						onAction={() => void handleLoadXReportSnapshot()}
					/>
				)}

				{xReportSnapshot && (
					<div
						className="p-2.5 rounded-lg bg-[var(--paper)] border border-[var(--line)] grid grid-cols-2 sm:grid-cols-4 gap-2 text-xs"
						data-testid="shift-x-report-snapshot"
					>
						<div>
							<div className="text-[11px] text-[var(--ink-muted)]">В ящике (X-отчёт)</div>
							<div className="dente-money font-sans tabular-nums font-semibold text-[var(--ink)]">
								{fmtMoney(BigInt(xReportSnapshot.totalCashInDrawerKopecks))}
							</div>
						</div>
						<div>
							<div className="text-[11px] text-[var(--ink-muted)]">Приход</div>
							<div className="dente-money font-sans tabular-nums font-semibold text-[var(--success-ink)]">
								{fmtMoney(BigInt(xReportSnapshot.totalIncomeKopecks))}
							</div>
						</div>
						<div>
							<div className="text-[11px] text-[var(--ink-muted)]">Расход</div>
							<div className="dente-money font-sans tabular-nums font-semibold text-[var(--ink)]">
								{fmtMoney(BigInt(xReportSnapshot.totalExpenseKopecks))}
							</div>
						</div>
						<div>
							<div className="text-[11px] text-[var(--ink-muted)]">Открытых смен</div>
							<div className="font-mono tabular-nums font-semibold text-[var(--ink)]">
								{xReportSnapshot.openShiftsCount} из {xReportSnapshot.boxesCount}
							</div>
						</div>
					</div>
				)}

				{isBoxEditorOpen && (
					<div
						className="p-3 rounded-lg bg-[var(--paper)] border border-[var(--line)] space-y-2.5 text-xs"
						data-testid="shift-cashbox-settings-panel"
					>
						{boxEditorError && (
							<DenteStatusBanner
								tone="warning"
								message={boxEditorError}
								actionLabel="Скрыть"
								onAction={() => setBoxEditorError(null)}
							/>
						)}
						{cashBoxes.length > 0 && (
							<DenteSelect
								ariaLabel="Кассовый ящик"
								testId="select-cashbox-to-edit"
								value={selectedBoxId}
								onChange={(id) => {
									const found = cashBoxes.find((b) => b.id === id);
									if (found) selectCashBoxForEdit(found);
								}}
								options={cashBoxes.map((b) => ({ value: b.id, label: b.name }))}
							/>
						)}
						<div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
							<DenteInput
								type="text"
								value={boxNameInput}
								onChange={(e) => setBoxNameInput(e.target.value)}
								placeholder="Название кассы"
								aria-label="Название кассового ящика"
								data-testid="input-cashbox-name"
								className="text-xs"
							/>
							<DenteInput
								type="text"
								value={boxModelInput}
								onChange={(e) => setBoxModelInput(e.target.value)}
								placeholder="Модель кассы (АТОЛ, Штрих)"
								aria-label="Модель кассового аппарата"
								data-testid="input-cashbox-model"
								className="text-xs"
							/>
							<DenteInput
								type="text"
								value={boxSerialInput}
								onChange={(e) => setBoxSerialInput(e.target.value)}
								placeholder="Заводской номер"
								aria-label="Заводской номер кассового аппарата"
								data-testid="input-cashbox-serial"
								className="font-mono text-xs"
							/>
						</div>
						<div className="flex flex-wrap items-center justify-between gap-2">
							<DenteCheckbox
								checked={boxActiveInput}
								onCheckedChange={(checked) => setBoxActiveInput(Boolean(checked))}
								label="Аппарат подключён и активен"
							/>
							<DenteButton
								type="button"
								variant="secondary"
								size="sm"
								loading={isSavingBox}
								onClick={() => void handleSaveCashBox()}
								data-testid="btn-save-cashbox-settings"
								className="max-[769px]:min-h-[44px] max-[769px]:h-11"
							>
								Сохранить параметры
							</DenteButton>
						</div>
					</div>
				)}
			</div>

			{!isShiftActive ? (
				<div className="p-6 rounded-xl bg-[var(--paper-soft)] border border-[var(--line)] text-center space-y-2">
					<div className="w-12 h-12 mx-auto rounded-full bg-[var(--teal-soft)] text-[var(--primary-text)] flex items-center justify-center">
						<ShieldCheck className="w-6 h-6" />
					</div>
					<div className="text-base font-semibold text-[var(--ink)]">Кассовая смена закрыта</div>
					<p className="text-xs text-[var(--ink-muted)] max-w-sm mx-auto">
						Для начала фискализации чеков, приёма оплат и расчётов с пациентами откройте смену.
					</p>
				</div>
			) : (
				<>
					<div className="space-y-1.5">
						<div className="flex items-center justify-between">
							<span className="text-xs font-semibold text-[var(--ink-muted)]">
								Выручка смены:
							</span>
							<span
								className="dente-money text-xl sm:text-2xl font-bold font-sans tabular-nums tracking-tight text-right text-[var(--ink)]"
								data-testid="shift-closing-net-revenue"
							>
								{fmtMoney(calculatedNetRevenueKopecks)}
							</span>
						</div>
						<div className="grid grid-cols-2 sm:grid-cols-4 gap-1.5 sm:gap-2">
							<div
								className="py-1.5 px-2.5 sm:p-2.5 rounded-xl bg-[var(--paper)] border border-[var(--line)]"
								data-testid="kpi-cash-in-drawer"
							>
								<div className="text-xs text-[var(--ink-muted)]">Наличные</div>
								<div className="dente-money text-sm sm:text-base font-semibold font-sans tabular-nums text-[var(--ink)]">
									{fmtMoney(initialCashDrawerKopecks)}
								</div>
							</div>
							<div
								className="py-1.5 px-2.5 sm:p-2.5 rounded-xl bg-[var(--paper)] border border-[var(--line)]"
								data-testid="kpi-electronic"
							>
								<div className="text-xs text-[var(--ink-muted)]">Безнал / карта</div>
								<div className="dente-money text-sm sm:text-base font-semibold font-sans tabular-nums text-[var(--ink)]">
									{fmtMoney(initialCardSumKopecks)}
								</div>
							</div>
							<div
								className="py-1.5 px-2.5 sm:p-2.5 rounded-xl bg-[var(--paper)] border border-[var(--line)]"
								data-testid="kpi-net-revenue"
							>
								<div className="text-xs text-[var(--ink-muted)]">QR СБП</div>
								<div className="dente-money text-sm sm:text-base font-semibold font-sans tabular-nums text-[var(--ink)]">
									{fmtMoney(initialSbpSumKopecks)}
								</div>
							</div>
							<div
								className="py-1.5 px-2.5 sm:p-2.5 rounded-xl bg-[var(--paper)] border border-[var(--line)]"
								data-testid="kpi-advance-offset"
							>
								<div className="text-xs text-[var(--ink-muted)]">Зачёт аванса</div>
								<div className="dente-money text-sm sm:text-base font-semibold font-sans tabular-nums text-[var(--ink)]">
									{fmtMoney(initialAdvanceSumKopecks)}
								</div>
							</div>
						</div>
					</div>

					<div className="py-1.5 px-2.5 sm:p-3.5 rounded-xl bg-[var(--paper-soft)] border border-[var(--line)] space-y-1.5 sm:space-y-2">
						<div className="flex flex-wrap items-center justify-between gap-2">
							<span className="text-xs font-bold text-[var(--ink)]">Сверка наличности</span>
							<span className="text-xs text-[var(--ink-muted)] font-sans tabular-nums whitespace-nowrap">
								В ящике: {fmtMoney(initialCashDrawerKopecks)}
							</span>
						</div>
						<div className="flex flex-wrap items-center gap-2">
							<DenteInput
								type="text"
								inputMode={inputMeta.inputMode}
								data-testid="input-actual-drawer-cash"
								value={countedCashInput}
								error={isCountedCashInvalid ? `Введите сумму цифрами, например ${exampleHint}` : undefined}
								onChange={(e) => setCountedCashInput(e.target.value)}
								containerClassName="flex-1 min-w-[96px] sm:flex-none sm:w-36"
								className="font-sans tabular-nums text-sm font-bold"
								placeholder="Факт"
								aria-label="Фактическая наличность в ящике"
							/>
							<DenteButton
								variant="secondary"
								size="md"
								data-testid="btn-match-drawer-cash"
								onClick={() => setCountedCashInput(formatMinorUnitsForInput(initialCashDrawerKopecks, effectiveCurrency))}
								className="px-3 max-[769px]:min-h-[44px] max-[769px]:h-11 rounded-xl text-xs font-semibold shrink-0"
							>
								{isCompactScreen ? "Совпадает" : "Совпадает с кассой"}
							</DenteButton>
							{isCountedCashInvalid ? (
								<span className="text-[var(--danger-ink)] text-xs font-medium shrink-0">
									Проверьте сумму
								</span>
							) : isCountedCashEmpty ? (
								<span className="text-[var(--ink-muted)] text-xs font-medium shrink-0">
									Ещё не пересчитано
								</span>
							) : drawerDiffKopecks === 0n ? (
								<span className="text-[var(--success-ink)] text-xs font-bold shrink-0">Сходится ✓</span>
							) : (
								<span className="text-[var(--warning-ink)] text-xs font-medium font-sans tabular-nums shrink-0">
									Расхождение: {drawerDiffKopecks < 0n ? "-" : "+"}{fmtMoney(absDrawerDiffKopecks)}
								</span>
							)}
						</div>
					</div>
				</>
			)}

			<CashRegisterFiscalSagaPanel
				isShiftActive={isShiftActive}
				clinicId={clinicId}
				cashierFullName={trimmedCashierName || undefined}
				patientId={patientId}
			/>

			<CashRegisterShiftReconciliationPanel
				shiftId={shiftId}
				initialCashDrawerKopecks={initialCashDrawerKopecks}
				patientId={patientId}
				patientName={patientName}
				visitId={visitId}
				invoiceId={invoiceId}
				userRole={userRole}
			/>
		</div>
	);
};
