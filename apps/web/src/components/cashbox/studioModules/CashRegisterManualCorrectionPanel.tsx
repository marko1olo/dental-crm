/**
 * apps/web/src/components/cashbox/studioModules/CashRegisterManualCorrectionPanel.tsx
 *
 * Manual fiscal correction receipt and retry-fiscalize controls inside CashRegisterFiscalSagaPanel.
 * Uses integer kopecks from @dental/shared, clinical Russian UI without regulatory codes,
 * and secondary controls only (never competes with modal footer Primary CTA).
 */

import React, { useEffect, useState } from "react";
import { ChevronDown, ChevronUp, FileCheck2, RotateCcw } from "lucide-react";
import {
	type Ffd12TaxationSystem,
	generateUuidV7,
	todayDateKeyInTimeZone,
	type WorldCurrencyCode,
} from "@dental/shared";
import { useClinicLocale } from "../../../i18n/ClinicLocaleContext.js";
import {
	formatMinorDisplayMoney,
	getCurrencyInputMeta,
	parseNonNegativeMajorDraft,
} from "../../../i18n/formatDisplayMoney.js";
import { requireSafeKopecksNumber } from "../../../utils/strictNumberParsing.js";
import {
	createFiscalCorrectionReceiptApi,
	createFiscalPrescriptionCorrectionReceiptApi,
	createFiscalSelfCorrectionReceiptApi,
	retryTransactionFiscalizeApi,
} from "../../../services/cashboxApi.js";
import { clientLogger } from "../../../services/logging/clientLogger.js";
import {
	createFiscalAuthHeaders,
	fetchClinicFiscal,
} from "../../settings/clinic/taxationModules/fiscalApiService.js";
import { showToast } from "../../GlobalToast.js";
import { DenteButton } from "../../ui/DenteButton.js";
import { DenteDateInput } from "../../ui/DenteDateInput.js";
import { DenteInput } from "../../ui/DenteInput.js";
import { DenteSelect } from "../../ui/DenteSelect.js";
import { DenteStatusBanner } from "../../ui/DenteStatusBanner.js";

export type ManualCorrectionMode = "self_detected" | "fns_prescription" | "unified";
type CorrectionPaymentMethod = "cash" | "card" | "sbp";

export interface CashRegisterManualCorrectionPanelProps {
	readonly correctionBasis: "self_detected" | "fns_prescription";
	readonly onCorrectionBasisChange: (basis: "self_detected" | "fns_prescription") => void;
	readonly cashierFullName?: string | undefined;
	readonly defaultPatientId?: string | undefined;
	readonly taxationSystem?: Ffd12TaxationSystem | undefined;
	readonly onCompleted?: (() => void) | undefined;
	readonly currencyCode?: WorldCurrencyCode | undefined;
	readonly locale?: string | undefined;
}

const TAXATION_SYSTEM_OPTIONS: readonly { value: Ffd12TaxationSystem; label: string }[] = [
	{ value: "usn_income", label: "УСН Доходы" },
	{ value: "usn_income_expense", label: "УСН Доходы − Расходы" },
	{ value: "osn", label: "ОСН" },
	{ value: "psn", label: "Патент (ПСН)" },
	{ value: "esxn", label: "ЕСХН" },
];

function isFfd12TaxationSystem(value: string): value is Ffd12TaxationSystem {
	return (
		value === "osn" ||
		value === "usn_income" ||
		value === "usn_income_expense" ||
		value === "esxn" ||
		value === "psn"
	);
}

function parseRublesInputToKopecks(
	raw: string,
	currencyCode?: WorldCurrencyCode | undefined,
): number {
	const parsed = parseNonNegativeMajorDraft(raw, currencyCode);
	if (parsed.kind !== "valid" || parsed.minorUnits <= 0n) return 0;
	return requireSafeKopecksNumber(parsed.minorUnits, "totalKopecks");
}

export const CashRegisterManualCorrectionPanel: React.FC<CashRegisterManualCorrectionPanelProps> = ({
	correctionBasis,
	onCorrectionBasisChange,
	cashierFullName = "",
	defaultPatientId,
	taxationSystem: taxationSystemProp,
	onCompleted,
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
	const zeroLabel = formatMinorDisplayMoney(0n, { ...moneyOpts, trimWholeFraction: true });
	const [isExpanded, setIsExpanded] = useState(false);
	const [mode, setMode] = useState<ManualCorrectionMode>(correctionBasis);
	const [amountRubInput, setAmountRubInput] = useState("");
	const [paymentMethod, setPaymentMethod] = useState<CorrectionPaymentMethod>("card");
	const [selectedTaxationSystem, setSelectedTaxationSystem] = useState<Ffd12TaxationSystem | "">(
		taxationSystemProp ?? "",
	);
	const [taxationLoadWarning, setTaxationLoadWarning] = useState<string | null>(null);
	const [descriptionInput, setDescriptionInput] = useState("Коррекция расчёта за стоматологические услуги");
	const [docNumberInput, setDocNumberInput] = useState("");
	const [docDateInput, setDocDateInput] = useState(() => todayDateKeyInTimeZone());
	const [retryTxIdInput, setRetryTxIdInput] = useState("");
	const [isSubmittingCorrection, setIsSubmittingCorrection] = useState(false);
	const [isRetryingTx, setIsRetryingTx] = useState(false);
	const [feedbackError, setFeedbackError] = useState<string | null>(null);
	const [feedbackInfo, setFeedbackInfo] = useState<string | null>(null);

	useEffect(() => {
		if (taxationSystemProp) {
			setSelectedTaxationSystem(taxationSystemProp);
			setTaxationLoadWarning(null);
			return;
		}
		if (!isExpanded || selectedTaxationSystem) return;
		let cancelled = false;
		void fetchClinicFiscal(createFiscalAuthHeaders(null))
			.then((fiscal) => {
				if (cancelled) return;
				if (isFfd12TaxationSystem(fiscal.taxationSystem)) {
					setSelectedTaxationSystem(fiscal.taxationSystem);
					setTaxationLoadWarning(null);
				}
			})
			.catch((err: unknown) => {
				if (cancelled) return;
				clientLogger.warn("[CashRegisterManualCorrectionPanel] Failed to load clinic taxation system", err, {
					module: "CashRegisterManualCorrectionPanel",
				});
				setTaxationLoadWarning("Не удалось загрузить систему налогообложения клиники — выберите её вручную.");
			});
		return () => {
			cancelled = true;
		};
	}, [isExpanded, selectedTaxationSystem, taxationSystemProp]);

	const effectiveMode: ManualCorrectionMode =
		mode === "unified" ? "unified" : correctionBasis;

	const handleModeChange = (next: string) => {
		if (next === "self_detected" || next === "fns_prescription") {
			setMode(next);
			onCorrectionBasisChange(next);
		} else if (next === "unified") {
			setMode("unified");
		}
	};

	const handleSubmitCorrection = async () => {
		setFeedbackError(null);
		setFeedbackInfo(null);
		const totalKopecks = parseRublesInputToKopecks(amountRubInput, effectiveCurrency);
		if (totalKopecks <= 0) {
			setFeedbackError(`Укажите сумму чека коррекции больше ${zeroLabel}.`);
			return;
		}
		if (effectiveMode === "fns_prescription") {
			if (!docNumberInput.trim()) {
				setFeedbackError("Укажите номер документа-основания для чека по предписанию.");
				return;
			}
			if (!/^\d{4}-\d{2}-\d{2}$/.test(docDateInput.trim())) {
				setFeedbackError("Выберите дату предписания в календаре.");
				return;
			}
		}

		const trimmedPatientId = defaultPatientId?.trim() ?? "";
		if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(trimmedPatientId)) {
			setFeedbackError("Выберите пациента для формирования чека коррекции.");
			return;
		}
		if (!selectedTaxationSystem) {
			setFeedbackError("Выберите систему налогообложения клиники.");
			return;
		}

		const clientMutationId = generateUuidV7();
		const trimmedDocNumber = docNumberInput.trim();

		const trimmedCashierName = cashierFullName.trim();

		const payload: Record<string, unknown> = {
			patientId: trimmedPatientId,
			clientMutationId,
			operationType: "income",
			taxationSystem: selectedTaxationSystem,
			...(trimmedCashierName ? { cashierFullName: trimmedCashierName } : {}),
			totalKopecks,
			cashKopecks: paymentMethod === "cash" ? totalKopecks : 0,
			electronicCardKopecks: paymentMethod === "card" ? totalKopecks : 0,
			sbpKopecks: paymentMethod === "sbp" ? totalKopecks : 0,
			prepaidKopecks: 0,
			creditKopecks: 0,
			isCorrection: true,
			correctionType: effectiveMode === "fns_prescription" ? "by_instruction" : "self_initiated",
			correctionDocDate: docDateInput.trim() || todayDateKeyInTimeZone(),
			...(trimmedDocNumber ? { correctionDocNumber: trimmedDocNumber } : {}),
			correctionDescription: descriptionInput.trim() || "Коррекция расчёта за услуги",
			items: [
				{
					name: descriptionInput.trim() || "Стоматологические услуги (коррекция)",
					priceKopecks: totalKopecks,
					quantity: 1,
					amountKopecks: totalKopecks,
					subject: "service",
					method: "full_payment",
					vatRate: "vat_none",
					measure: "piece",
				},
			],
		};

		setIsSubmittingCorrection(true);
		try {
			if (effectiveMode === "fns_prescription") {
				await createFiscalPrescriptionCorrectionReceiptApi(payload, { idempotencyKey: clientMutationId });
			} else if (effectiveMode === "unified") {
				await createFiscalCorrectionReceiptApi(payload, { idempotencyKey: clientMutationId });
			} else {
				await createFiscalSelfCorrectionReceiptApi(payload, { idempotencyKey: clientMutationId });
			}
			const formatted = formatMinorDisplayMoney(totalKopecks, moneyOpts);
			setFeedbackInfo(`Чек коррекции на ${formatted} отправлен на кассу.`);
			showToast(`Чек коррекции на ${formatted} сформирован`, "success");
			setAmountRubInput("");
			onCompleted?.();
		} catch (err: unknown) {
			const msg = err instanceof Error ? err.message : "Не удалось сформировать чек коррекции. Повторите попытку.";
			setFeedbackError(msg);
			showToast(msg, "error");
		} finally {
			setIsSubmittingCorrection(false);
		}
	};

	const handleRetryTransaction = async () => {
		setFeedbackError(null);
		setFeedbackInfo(null);
		const txId = retryTxIdInput.trim();
		if (!txId) {
			setFeedbackError("Введите номер платежа для повторной печати чека.");
			return;
		}
		setIsRetryingTx(true);
		try {
			await retryTransactionFiscalizeApi(txId);
			setFeedbackInfo("Повторная отправка чека на кассу поставлена в очередь.");
			showToast("Чек отправлен на повторную печать", "success");
			setRetryTxIdInput("");
			onCompleted?.();
		} catch (err: unknown) {
			const msg = err instanceof Error ? err.message : "Не удалось повторить печать чека. Проверьте номер платежа.";
			setFeedbackError(msg);
			showToast(msg, "error");
		} finally {
			setIsRetryingTx(false);
		}
	};

	return (
		<div className="pt-1 border-t border-[var(--line-subtle)]" data-testid="cashbox-manual-correction-panel">
			<div className="flex flex-wrap items-center justify-between gap-2">
				<span className="text-xs text-[var(--ink-muted)]">
					Ручной чек коррекции и повтор печати по платежу
				</span>
				<DenteButton
					type="button"
					variant="ghost"
					size="sm"
					onClick={() => setIsExpanded((prev) => !prev)}
					data-testid="btn-toggle-manual-correction"
					rightIcon={isExpanded ? <ChevronUp className="w-3.5 h-3.5 shrink-0" /> : <ChevronDown className="w-3.5 h-3.5 shrink-0" />}
				>
					{isExpanded ? "Скрыть форму" : "Коррекция и повтор чека"}
				</DenteButton>
			</div>

			{isExpanded && (
				<div className="mt-2 p-3 rounded-xl bg-[var(--paper)] border border-[var(--line)] space-y-3 text-xs">
					{feedbackError && (
						<DenteStatusBanner
							tone="warning"
							message={feedbackError}
							actionLabel="Скрыть"
							onAction={() => setFeedbackError(null)}
						/>
					)}
					{feedbackInfo && (
						<DenteStatusBanner
							tone="info"
							message={feedbackInfo}
							actionLabel="Скрыть"
							onAction={() => setFeedbackInfo(null)}
						/>
					)}

					<div className="space-y-2">
						<div className="font-semibold text-[var(--ink)] flex items-center gap-1.5">
							<FileCheck2 className="w-3.5 h-3.5 text-[var(--primary-text)] shrink-0" />
							<span>Чек коррекции</span>
						</div>
						{taxationLoadWarning && (
							<DenteStatusBanner tone="info" message={taxationLoadWarning} />
						)}
						<div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2">
							<DenteSelect
								ariaLabel="Тип коррекции чека"
								testId="select-manual-correction-mode"
								value={effectiveMode}
								onChange={handleModeChange}
								options={[
									{ value: "self_detected", label: "Обнаружено клиникой" },
									{ value: "fns_prescription", label: "По предписанию налоговой" },
									{ value: "unified", label: "Общий чек коррекции" },
								]}
							/>
							<DenteSelect
								ariaLabel="Способ оплаты коррекции"
								testId="select-manual-correction-method"
								value={paymentMethod}
								onChange={(val) => {
									if (val === "cash" || val === "card" || val === "sbp") {
										setPaymentMethod(val);
									}
								}}
								options={[
									{ value: "card", label: "Карта / терминал" },
									{ value: "cash", label: "Наличные" },
									{ value: "sbp", label: "СБП" },
								]}
							/>
							<DenteSelect
								ariaLabel="Система налогообложения клиники"
								testId="select-manual-correction-taxation"
								value={selectedTaxationSystem}
								placeholder="Система налогообложения"
								onChange={(val) => {
									if (isFfd12TaxationSystem(val)) {
										setSelectedTaxationSystem(val);
										setTaxationLoadWarning(null);
									}
								}}
								options={[...TAXATION_SYSTEM_OPTIONS]}
							/>
							<DenteInput
								type="number"
								min="0"
								step={inputMeta.step}
								inputMode={inputMeta.inputMode}
								value={amountRubInput}
								onChange={(e) => setAmountRubInput(e.target.value)}
								placeholder={`Сумма, ${inputMeta.symbol}`}
								aria-label={`Сумма чека коррекции (${inputMeta.symbol})`}
								data-testid="input-manual-correction-amount"
								className="font-mono tabular-nums text-xs"
							/>
						</div>

						<div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
							<DenteInput
								type="text"
								value={descriptionInput}
								onChange={(e) => setDescriptionInput(e.target.value)}
								placeholder="Основание коррекции"
								aria-label="Описание коррекции"
								data-testid="input-manual-correction-desc"
								className="text-xs"
							/>
							<div className="grid grid-cols-2 gap-2">
								<DenteInput
									type="text"
									value={docNumberInput}
									onChange={(e) => setDocNumberInput(e.target.value)}
									placeholder={effectiveMode === "fns_prescription" ? "№ предписания" : "№ акта (опц.)"}
									aria-label="Номер документа коррекции"
									data-testid="input-manual-correction-doc-number"
									className="text-xs"
								/>
								<DenteDateInput
									mode="date"
									value={docDateInput}
									onChange={setDocDateInput}
									aria-label="Дата документа коррекции"
									data-testid="input-manual-correction-doc-date"
									className="text-xs"
								/>
							</div>
						</div>

						<div className="flex justify-end">
							<DenteButton
								type="button"
								variant="secondary"
								size="sm"
								loading={isSubmittingCorrection}
								onClick={() => void handleSubmitCorrection()}
								data-testid="btn-submit-manual-correction"
								className="max-[769px]:min-h-[44px] max-[769px]:h-11"
							>
								Сформировать чек коррекции
							</DenteButton>
						</div>
					</div>

					<div className="pt-2 border-t border-[var(--line-subtle)] space-y-2">
						<div className="font-semibold text-[var(--ink)] flex items-center gap-1.5">
							<RotateCcw className="w-3.5 h-3.5 text-[var(--primary-text)] shrink-0" />
							<span>Повторная печать чека по платежу</span>
						</div>
						<div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2">
							<DenteInput
								type="text"
								value={retryTxIdInput}
								onChange={(e) => setRetryTxIdInput(e.target.value)}
								placeholder="Номер платежа из ленты операций"
								aria-label="Номер платежа для повторной печати чека"
								data-testid="input-retry-fiscalize-tx-id"
								containerClassName="flex-1"
								className="font-mono text-xs"
							/>
							<DenteButton
								type="button"
								variant="secondary"
								size="sm"
								loading={isRetryingTx}
								onClick={() => void handleRetryTransaction()}
								data-testid="btn-submit-retry-fiscalize"
								className="max-[769px]:min-h-[44px] max-[769px]:h-11 shrink-0"
							>
								Повторить печать чека
							</DenteButton>
						</div>
					</div>
				</div>
			)}
		</div>
	);
};
