/**
 * apps/web/src/components/cashbox/studioModules/CashRegisterTapeSection.tsx
 *
 * Dedicated Cash Register Tape View Section for CashRegisterStudioModal.
 * Displays monospace formatted 54-FZ thermal paper receipt logs.
 */

import React, { useMemo, useState } from "react";
import { AlertTriangle, Check, ChevronDown, ChevronUp, Copy, QrCode, RotateCcw } from "lucide-react";
import { formatInClinicTz, majorToMinorUnits, type WorldCurrencyCode } from "@dental/shared";
import { useClinicLocale } from "../../../i18n/ClinicLocaleContext.js";
import {
	formatMinorDisplayMoney,
	getCurrencyInputMeta,
	parseNonNegativeMajorDraft,
} from "../../../i18n/formatDisplayMoney.js";
import { getErrorStatus, HttpResponseError } from "../../../lib/apiResponseHandler.js";
import { useEffectiveClinicTimezone } from "../../../lib/effectiveClinicTimezone.js";
import {
	refundSbpQrPaymentApi,
	verifySbpPayloadApi,
} from "../../../services/cashboxApi.js";
import { showToast } from "../../GlobalToast.js";
import { DenteButton } from "../../ui/DenteButton.js";
import { DenteCheckbox } from "../../ui/DenteCheckbox.js";
import { DenteInlineConfirm } from "../../ui/DenteInlineConfirm.js";
import { DenteInput } from "../../ui/DenteInput.js";
import { DenteStatusBanner } from "../../ui/DenteStatusBanner.js";
import { parseStrictKopecksBigInt, requireSafeKopecksNumber } from "../../../utils/strictNumberParsing.js";
import { clientLogger } from "../../../services/logging/clientLogger.js";
import { rublesToKopecks, type FiscalTapeOperationItem } from "../cashRegisterCatalogData.js";

export type SbpRefundPayloadBuildResult =
	| { readonly ok: true; readonly payload: Record<string, unknown>; readonly refundAmountKopecks?: number | undefined }
	| { readonly ok: false; readonly message: string };

/**
 * Validates cashier SBP refund inputs with strict ruble parsing (rejects "1e5", >2 decimals, <=0)
 * and builds the DTO matching `sbpRefundBodySchema` on `POST /api/sbp/qr/:id/refund`.
 */
export function buildSbpRefundRequestPayload(input: {
	readonly amountRub: string;
	readonly reason: string;
	readonly manualConfirmation: boolean;
	readonly manualBankDocumentNumber: string;
	readonly currencyCode?: WorldCurrencyCode | undefined;
	readonly locale?: string | undefined;
}): SbpRefundPayloadBuildResult {
	const inputMeta = getCurrencyInputMeta(input.currencyCode);
	const zeroLabel = formatMinorDisplayMoney(0n, {
		currencyCode: inputMeta.currencyCode,
		...(input.locale !== undefined ? { locale: input.locale } : {}),
		trimWholeFraction: true,
	});
	const trimmedAmount = input.amountRub.trim();
	let refundAmountKopecks: number | undefined;
	if (trimmedAmount) {
		const parsed = parseNonNegativeMajorDraft(trimmedAmount, input.currencyCode);
		if (parsed.kind !== "valid" || parsed.minorUnits <= 0n) {
			const precisionHint =
				inputMeta.minorUnitDigits === 0
					? ", целое число"
					: inputMeta.minorUnitDigits === 3
						? ", до трёх знаков после запятой"
						: ", до двух знаков после запятой";
			return {
				ok: false,
				message: `Укажите сумму больше ${zeroLabel} цифрами${precisionHint}. Например, ${inputMeta.example}.`,
			};
		}
		refundAmountKopecks = requireSafeKopecksNumber(parsed.minorUnits, "refundAmountKopecks");
	}
	const trimmedDoc = input.manualBankDocumentNumber.trim();
	if (input.manualConfirmation && !trimmedDoc) {
		return {
			ok: false,
			message: "Укажите номер документа из банковской выписки.",
		};
	}
	const trimmedReason = input.reason.trim();
	return {
		ok: true,
		refundAmountKopecks,
		payload: {
			...(refundAmountKopecks !== undefined ? { refundAmountKopecks } : {}),
			...(trimmedReason ? { reason: trimmedReason } : {}),
			...(input.manualConfirmation
				? {
						manualConfirmation: true,
						manualBankDocumentNumber: trimmedDoc,
					}
				: {}),
		},
	};
}

export function isSbpNotConfiguredError(err: unknown): boolean {
	if (getErrorStatus(err) === 501) return true;
	return err instanceof HttpResponseError && err.code === "SbpNotConfiguredError";
}

export interface CashRegisterTapeSectionProps {
	readonly tapeText: string;
	readonly isCopied: boolean;
	readonly onCopyTape: () => void;
	readonly operationsError?: string | null | undefined;
	readonly onRetryOperations?: (() => void) | undefined;
	readonly recentOperations?: readonly FiscalTapeOperationItem[] | undefined;
	readonly currencyCode?: WorldCurrencyCode | undefined;
	readonly locale?: string | undefined;
}

export const CashRegisterTapeSection: React.FC<CashRegisterTapeSectionProps> = ({
	tapeText,
	isCopied,
	onCopyTape,
	operationsError,
	onRetryOperations,
	recentOperations = [],
	currencyCode,
	locale,
}) => {
	const clinicTimezone = useEffectiveClinicTimezone();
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
	const [isSbpPanelOpen, setIsSbpPanelOpen] = useState(false);
	const [sbpPayloadUrl, setSbpPayloadUrl] = useState("");
	const [sbpQrId, setSbpQrId] = useState("");
	const [sbpRefundAmountRub, setSbpRefundAmountRub] = useState("");
	const [sbpRefundReason, setSbpRefundReason] = useState("Возврат оплаты пациенту по СБП");
	const [isManualRefundOpen, setIsManualRefundOpen] = useState(false);
	const [manualConfirmation, setManualConfirmation] = useState(false);
	const [manualBankDocumentNumber, setManualBankDocumentNumber] = useState("");
	const [isVerifyingSbp, setIsVerifyingSbp] = useState(false);
	const [isRefundingSbp, setIsRefundingSbp] = useState(false);
	const [sbpFeedback, setSbpFeedback] = useState<{
		readonly tone: "warning" | "info";
		readonly message: string;
	} | null>(null);

	const sbpOperations = useMemo(
		() =>
			recentOperations.filter((op) => {
				if (op.sbpOperationId) return true;
				const reason = (op.reasonText ?? "").toLowerCase();
				return reason.includes("сбп") || reason.includes("sbp") || reason.includes("qr");
			}),
		[recentOperations],
	);

	const handleVerifySbpPayload = async () => {
		const trimmedUrl = sbpPayloadUrl.trim();
		if (!trimmedUrl) {
			setSbpFeedback({ tone: "warning", message: "Вставьте ссылку СБП для проверки контрольной суммы." });
			return;
		}
		setIsVerifyingSbp(true);
		setSbpFeedback(null);
		try {
			const res = await verifySbpPayloadApi({ payloadUrl: trimmedUrl });
			const isValid = res.isValid === true || res.valid === true;
			const detectedId =
				typeof res.operationId === "string"
					? res.operationId
					: typeof res.qrId === "string"
						? res.qrId
						: undefined;
			if (detectedId) setSbpQrId(detectedId);
			setSbpFeedback({
				tone: isValid ? "info" : "warning",
				message: isValid
					? "Ссылка СБП прошла проверку контрольной суммы."
					: "Ссылка СБП не прошла проверку — сверьте реквизиты перед операцией.",
			});
		} catch (err: unknown) {
			const msg = err instanceof Error ? err.message : "Не удалось проверить ссылку СБП.";
			setSbpFeedback({ tone: "warning", message: msg });
		} finally {
			setIsVerifyingSbp(false);
		}
	};

	const handleRefundSbp = async () => {
		const trimmedId = sbpQrId.trim();
		if (!trimmedId) {
			setSbpFeedback({ tone: "warning", message: "Укажите номер операции СБП для возврата." });
			return;
		}
		const built = buildSbpRefundRequestPayload({
			amountRub: sbpRefundAmountRub,
			reason: sbpRefundReason,
			manualConfirmation,
			manualBankDocumentNumber,
			currencyCode: effectiveCurrency,
			locale: effectiveLocale,
		});
		if (!built.ok) {
			setSbpFeedback({ tone: "warning", message: built.message });
			return;
		}

		setIsRefundingSbp(true);
		setSbpFeedback(null);
		try {
			await refundSbpQrPaymentApi(trimmedId, built.payload);
			const amountLabel =
				built.refundAmountKopecks !== undefined
					? formatMinorDisplayMoney(built.refundAmountKopecks, moneyOpts)
					: "полную сумму";
			const trimmedDoc = manualBankDocumentNumber.trim();
			const okText = manualConfirmation
				? `Возврат СБП на ${amountLabel} записан по документу № ${trimmedDoc}.`
				: `Возврат СБП на ${amountLabel} проведён.`;
			setSbpFeedback({ tone: "info", message: okText });
			showToast(okText, "success");
			setSbpRefundAmountRub("");
			setManualConfirmation(false);
			setManualBankDocumentNumber("");
			setIsManualRefundOpen(false);
			onRetryOperations?.();
		} catch (err: unknown) {
			if (isSbpNotConfiguredError(err)) {
				setIsManualRefundOpen(true);
				const calmMsg =
					"Автоматический возврат через банк не подключён. Если деньги уже вернули по банковской выписке, отметьте подтверждение и укажите номер документа.";
				setSbpFeedback({ tone: "warning", message: calmMsg });
				showToast(calmMsg, "warning");
				return;
			}
			const msg = err instanceof Error ? err.message : "Не удалось провести возврат по СБП.";
			setSbpFeedback({ tone: "warning", message: msg });
			showToast(msg, "error");
		} finally {
			setIsRefundingSbp(false);
		}
	};

	return (
		<div className="space-y-2.5">
			{operationsError && (
				<div
					className="p-2.5 rounded-xl border border-[var(--danger)]/40 bg-[var(--danger-soft)] text-xs text-[var(--danger)] flex flex-wrap items-center justify-between gap-2"
					role="alert"
					data-testid="cash-operations-load-error"
				>
					<div className="flex items-center gap-2 min-w-0">
						<AlertTriangle className="w-4 h-4 shrink-0" />
						<span>{operationsError}</span>
					</div>
					{onRetryOperations && (
						<DenteButton type="button" variant="secondary" size="sm" onClick={onRetryOperations}>
							Повторить
						</DenteButton>
					)}
				</div>
			)}
			<div className="flex flex-wrap items-center justify-between gap-2">
				<span className="text-xs font-semibold text-[var(--muted)]">
					Контрольная лента операций
				</span>
				<div className="flex items-center gap-1.5">
					<DenteButton
						type="button"
						variant="secondary"
						size="sm"
						onClick={() => setIsSbpPanelOpen((prev) => !prev)}
						data-testid="btn-toggle-sbp-refund-panel"
						leftIcon={<RotateCcw className="w-3.5 h-3.5 shrink-0" />}
						rightIcon={isSbpPanelOpen ? <ChevronUp className="w-3.5 h-3.5 shrink-0" /> : <ChevronDown className="w-3.5 h-3.5 shrink-0" />}
					>
						Возврат СБП
					</DenteButton>
					<DenteButton
						variant="secondary"
						size="sm"
						onClick={onCopyTape}
						leftIcon={isCopied ? <Check className="w-3.5 h-3.5 text-[var(--success-ink)]" /> : <Copy className="w-3.5 h-3.5" />}
						className="text-xs font-medium"
					>
						{isCopied ? "Скопировано" : "Копировать"}
					</DenteButton>
				</div>
			</div>
			{isSbpPanelOpen && (
				<div
					className="p-3 rounded-xl bg-[var(--paper-soft)] border border-[var(--line)] space-y-2.5 text-xs"
					data-testid="cashbox-sbp-refund-panel"
				>
					<div className="font-semibold text-[var(--ink)] flex items-center gap-1.5">
						<QrCode className="w-4 h-4 text-[var(--primary-text)] shrink-0" />
						<span>Возврат и проверка платежа СБП</span>
					</div>

					{sbpFeedback && (
						<DenteStatusBanner
							tone={sbpFeedback.tone}
							message={sbpFeedback.message}
							actionLabel="Скрыть"
							onAction={() => setSbpFeedback(null)}
						/>
					)}

					{sbpOperations.length > 0 && (
						<div className="space-y-1">
							<div className="text-xs text-[var(--ink-muted)]">Недавние операции СБП в смене:</div>
							<div className="flex flex-wrap gap-1.5">
								{sbpOperations.slice(0, 4).map((op, idx) => {
									const chipKey = op.id ?? op.sbpOperationId ?? `sbp-op-${idx}`;
									const kop = (() => {
										if (op.amountKopecks !== undefined && op.amountKopecks !== null) {
											const parsed = parseStrictKopecksBigInt(op.amountKopecks);
											if (parsed === null) {
												clientLogger.warn(
													"[CashRegisterTapeSection] Invalid SBP operation kopecks",
													{ opId: chipKey, value: String(op.amountKopecks) },
													{ module: "Cashbox" },
												);
												return null;
											}
											return parsed > 0n ? parsed : 0n;
										}
										if (typeof op.amountRub === "number" && Number.isFinite(op.amountRub)) {
											if (op.amountRub <= 0) return 0n;
											if (effectiveCurrency !== "RUB") {
												try {
													return majorToMinorUnits(op.amountRub, effectiveCurrency);
												} catch (err: unknown) {
													clientLogger.warn(
														"[CashRegisterTapeSection] Invalid legacy SBP major amount for currency",
														{
															opId: chipKey,
															currencyCode: effectiveCurrency,
															value: String(op.amountRub),
															error: err instanceof Error ? err.message : String(err),
														},
														{ module: "Cashbox" },
													);
													return null;
												}
											}
											return BigInt(rublesToKopecks(op.amountRub));
										}
										return 0n;
									})();
									const amountLabel = kop === null ? "—" : formatMinorDisplayMoney(kop, moneyOpts);
									const timeLabel = (() => {
										if (!op.createdAt) return "";
										const dt = new Date(op.createdAt);
										if (Number.isNaN(dt.getTime())) return "";
										return formatInClinicTz(dt, clinicTimezone, "HH:mm");
									})();
									const hasCanonicalSbpId = Boolean(op.sbpOperationId?.trim());
									return (
										<DenteButton
											key={chipKey}
											type="button"
											variant="secondary"
											size="sm"
											onClick={() => {
												if (op.sbpOperationId?.trim()) {
													setSbpQrId(op.sbpOperationId.trim());
													setSbpFeedback(null);
												} else {
													setSbpFeedback({
														tone: "warning",
														message:
															"У этой операции нет номера СБП — введите его вручную из чека или банковской выписки.",
													});
												}
											}}
											className="dente-money text-xs font-sans tabular-nums max-md:min-h-[44px]"
											title={
												hasCanonicalSbpId
													? `Выбрать операцию СБП ${op.sbpOperationId}`
													: "Номер операции СБП не сохранён — потребуется ручной ввод"
											}
										>
											{timeLabel ? `${timeLabel} · ${amountLabel}` : amountLabel}
										</DenteButton>
									);
								})}
							</div>
						</div>
					)}

					<div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2">
						<DenteInput
							type="text"
							value={sbpPayloadUrl}
							onChange={(e) => setSbpPayloadUrl(e.target.value)}
							placeholder="Ссылка СБП (https://qr.nspk.ru/...)"
							aria-label="Ссылка QR-кода СБП для проверки"
							data-testid="input-sbp-verify-url"
							containerClassName="flex-1"
							className="text-xs"
						/>
						<DenteButton
							type="button"
							variant="secondary"
							size="sm"
							loading={isVerifyingSbp}
							onClick={() => void handleVerifySbpPayload()}
							data-testid="btn-verify-sbp-payload"
							className="max-md:min-h-[44px] max-md:h-11 shrink-0"
						>
							Проверить ссылку СБП
						</DenteButton>
					</div>

					<div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
						<DenteInput
							type="text"
							value={sbpQrId}
							onChange={(e) => setSbpQrId(e.target.value)}
							placeholder="Номер операции СБП"
							aria-label="Номер операции СБП для возврата"
							data-testid="input-sbp-refund-qr-id"
							className="font-mono text-xs"
						/>
						<DenteInput
							type="text"
							inputMode={inputMeta.inputMode}
							value={sbpRefundAmountRub}
							onChange={(e) => setSbpRefundAmountRub(e.target.value)}
							placeholder={`Сумма возврата, ${inputMeta.symbol} (пусто = вся)`}
							aria-label={`Сумма возврата СБП (${inputMeta.symbol})`}
							data-testid="input-sbp-refund-amount"
							className="font-sans tabular-nums text-xs max-md:min-h-[44px]"
						/>
						<DenteInput
							type="text"
							maxLength={240}
							value={sbpRefundReason}
							onChange={(e) => setSbpRefundReason(e.target.value)}
							placeholder="Причина возврата"
							aria-label="Причина возврата по СБП"
							data-testid="input-sbp-refund-reason"
							className="text-xs max-md:min-h-[44px]"
						/>
					</div>

					<div className="space-y-2">
						<DenteButton
							type="button"
							variant="ghost"
							size="sm"
							onClick={() => setIsManualRefundOpen((prev) => !prev)}
							data-testid="btn-toggle-sbp-manual-refund"
							className="text-xs text-[var(--ink-muted)] hover:text-[var(--ink)] max-md:min-h-[44px] max-md:h-11 px-2"
						>
							{isManualRefundOpen
								? "Скрыть ручной возврат по банку"
								: "Подтвердить ручной возврат по банку"}
						</DenteButton>

						{isManualRefundOpen && (
							<div
								className="p-2.5 rounded-lg border border-[var(--line)] bg-[var(--paper)] space-y-2.5"
								data-testid="sbp-manual-refund-section"
							>
								<DenteCheckbox
									checked={manualConfirmation}
									onCheckedChange={(checked) => setManualConfirmation(checked)}
									label="Деньги уже вернули пациенту через банк"
									description="Запишем возврат по банковской выписке и подготовим чек возврата."
									data-testid="checkbox-sbp-manual-confirmation"
								/>
								<DenteInput
									type="text"
									maxLength={128}
									value={manualBankDocumentNumber}
									onChange={(e) => setManualBankDocumentNumber(e.target.value)}
									label="Номер банковского документа"
									placeholder="Например, ПП-2026-1042"
									aria-label="Номер банковского документа"
									data-testid="input-sbp-manual-bank-doc"
									className="text-xs max-md:min-h-[44px]"
								/>
							</div>
						)}
					</div>

					<div className="flex justify-end">
						<DenteInlineConfirm
							triggerLabel="Оформить возврат СБП"
							confirmLabel="Вернуть по СБП"
							question={
								manualConfirmation && manualBankDocumentNumber.trim()
									? `Записать возврат по документу № ${manualBankDocumentNumber.trim()} и сформировать чек возврата?`
									: "Провести возврат платежа по СБП и сформировать чек возврата?"
							}
							variant="destructive"
							loading={isRefundingSbp}
							className="w-full sm:w-auto max-md:min-h-[44px]"
							onConfirm={() => void handleRefundSbp()}
						/>
					</div>
				</div>
			)}

			<div className="p-3.5 rounded-xl bg-[var(--paper-soft)] border border-[var(--line)] overflow-x-auto overflow-y-auto max-h-48">
				<pre className="m-0 font-mono text-xs text-[var(--ink)] whitespace-pre-wrap break-all leading-relaxed">
					{tapeText}
				</pre>
			</div>
		</div>
	);
};
