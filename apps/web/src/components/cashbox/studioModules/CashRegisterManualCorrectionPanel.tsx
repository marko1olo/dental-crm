/**
 * apps/web/src/components/cashbox/studioModules/CashRegisterManualCorrectionPanel.tsx
 *
 * Manual fiscal correction receipt and retry-fiscalize controls inside CashRegisterFiscalSagaPanel.
 * Uses integer kopecks from @dental/shared, clinical Russian UI without regulatory codes,
 * and secondary controls only (never competes with modal footer Primary CTA).
 */

import React, { useState } from "react";
import { ChevronDown, ChevronUp, FileCheck2, RotateCcw } from "lucide-react";
import {
	formatKopecksToRub,
	generateUuidV7,
	rublesToKopecks,
	todayDateKeyInTimeZone,
} from "@dental/shared";
import {
	createFiscalCorrectionReceiptApi,
	createFiscalPrescriptionCorrectionReceiptApi,
	createFiscalSelfCorrectionReceiptApi,
	retryTransactionFiscalizeApi,
} from "../../../services/cashboxApi.js";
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
	readonly onCompleted?: (() => void) | undefined;
}

function parseRublesInputToKopecks(raw: string): number {
	const normalized = raw.replace(/\s+/g, "").replace(",", ".").trim();
	if (!normalized) return 0;
	const value = Number(normalized);
	if (!Number.isFinite(value) || value <= 0) return 0;
	return rublesToKopecks(value);
}

export const CashRegisterManualCorrectionPanel: React.FC<CashRegisterManualCorrectionPanelProps> = ({
	correctionBasis,
	onCorrectionBasisChange,
	cashierFullName = "Кассир",
	defaultPatientId,
	onCompleted,
}) => {
	const [isExpanded, setIsExpanded] = useState(false);
	const [mode, setMode] = useState<ManualCorrectionMode>(correctionBasis);
	const [amountRubInput, setAmountRubInput] = useState("");
	const [paymentMethod, setPaymentMethod] = useState<CorrectionPaymentMethod>("card");
	const [descriptionInput, setDescriptionInput] = useState("Коррекция расчёта за стоматологические услуги");
	const [docNumberInput, setDocNumberInput] = useState("");
	const [docDateInput, setDocDateInput] = useState(() => todayDateKeyInTimeZone());
	const [retryTxIdInput, setRetryTxIdInput] = useState("");
	const [isSubmittingCorrection, setIsSubmittingCorrection] = useState(false);
	const [isRetryingTx, setIsRetryingTx] = useState(false);
	const [feedbackError, setFeedbackError] = useState<string | null>(null);
	const [feedbackInfo, setFeedbackInfo] = useState<string | null>(null);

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
		const totalKopecks = parseRublesInputToKopecks(amountRubInput);
		if (totalKopecks <= 0) {
			setFeedbackError("Укажите сумму чека коррекции больше 0 ₽.");
			return;
		}
		if (effectiveMode === "fns_prescription") {
			if (!docNumberInput.trim()) {
				setFeedbackError("Укажите номер документа-основания для чека по предписанию.");
				return;
			}
			if (!/^\d{4}-\d{2}-\d{2}$/.test(docDateInput.trim())) {
				setFeedbackError("Укажите дату предписания в формате ГГГГ-ММ-ДД.");
				return;
			}
		}

		const clientMutationId = generateUuidV7();
		const patientId =
			defaultPatientId && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(defaultPatientId)
				? defaultPatientId
				: "01945000-0000-7000-8000-000000000000";

		const payload: Record<string, unknown> = {
			patientId,
			clientMutationId,
			operationType: "income",
			taxationSystem: "usn_income",
			cashierFullName: cashierFullName.trim() || "Кассир",
			totalKopecks,
			cashKopecks: paymentMethod === "cash" ? totalKopecks : 0,
			electronicCardKopecks: paymentMethod === "card" ? totalKopecks : 0,
			sbpKopecks: paymentMethod === "sbp" ? totalKopecks : 0,
			prepaidKopecks: 0,
			creditKopecks: 0,
			isCorrection: true,
			correctionType: effectiveMode === "fns_prescription" ? "by_instruction" : "self_initiated",
			correctionDocDate: docDateInput.trim() || todayDateKeyInTimeZone(),
			correctionDocNumber: docNumberInput.trim() || "АКТ-КОРРЕКЦИИ",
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
			const formatted = formatKopecksToRub(totalKopecks);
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
							<FileCheck2 className="w-3.5 h-3.5 text-[var(--primary)] shrink-0" />
							<span>Чек коррекции</span>
						</div>
						<div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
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
							<DenteInput
								type="number"
								min="0"
								step="0.01"
								value={amountRubInput}
								onChange={(e) => setAmountRubInput(e.target.value)}
								placeholder="Сумма, ₽"
								aria-label="Сумма чека коррекции в рублях"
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
								className="max-md:min-h-[44px]"
							>
								Сформировать чек коррекции
							</DenteButton>
						</div>
					</div>

					<div className="pt-2 border-t border-[var(--line-subtle)] space-y-2">
						<div className="font-semibold text-[var(--ink)] flex items-center gap-1.5">
							<RotateCcw className="w-3.5 h-3.5 text-[var(--primary)] shrink-0" />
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
								className="max-md:min-h-[44px] shrink-0"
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
