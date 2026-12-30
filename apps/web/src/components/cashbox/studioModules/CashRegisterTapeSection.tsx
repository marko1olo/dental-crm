/**
 * apps/web/src/components/cashbox/studioModules/CashRegisterTapeSection.tsx
 *
 * Dedicated Cash Register Tape View Section for CashRegisterStudioModal.
 * Displays monospace formatted 54-FZ thermal paper receipt logs.
 */

import React, { useMemo, useState } from "react";
import { AlertTriangle, Check, ChevronDown, ChevronUp, Copy, QrCode, RotateCcw } from "lucide-react";
import { formatKopecksToRub, rublesToKopecks } from "@dental/shared";
import {
	refundSbpQrPaymentApi,
	verifySbpPayloadApi,
} from "../../../services/cashboxApi.js";
import { showToast } from "../../GlobalToast.js";
import { DenteButton } from "../../ui/DenteButton.js";
import { DenteInlineConfirm } from "../../ui/DenteInlineConfirm.js";
import { DenteInput } from "../../ui/DenteInput.js";
import { DenteStatusBanner } from "../../ui/DenteStatusBanner.js";
import { toKopecksBigInt, type FiscalTapeOperationItem } from "../cashRegisterCatalogData.js";

export interface CashRegisterTapeSectionProps {
	readonly tapeText: string;
	readonly isCopied: boolean;
	readonly onCopyTape: () => void;
	readonly operationsError?: string | null | undefined;
	readonly onRetryOperations?: (() => void) | undefined;
	readonly recentOperations?: readonly FiscalTapeOperationItem[] | undefined;
}

export const CashRegisterTapeSection: React.FC<CashRegisterTapeSectionProps> = ({
	tapeText,
	isCopied,
	onCopyTape,
	operationsError,
	onRetryOperations,
	recentOperations = [],
}) => {
	const [isSbpPanelOpen, setIsSbpPanelOpen] = useState(false);
	const [sbpPayloadUrl, setSbpPayloadUrl] = useState("");
	const [sbpQrId, setSbpQrId] = useState("");
	const [sbpRefundAmountRub, setSbpRefundAmountRub] = useState("");
	const [sbpRefundReason, setSbpRefundReason] = useState("Возврат оплаты пациенту по СБП");
	const [isVerifyingSbp, setIsVerifyingSbp] = useState(false);
	const [isRefundingSbp, setIsRefundingSbp] = useState(false);
	const [sbpFeedback, setSbpFeedback] = useState<{
		readonly tone: "warning" | "info";
		readonly message: string;
	} | null>(null);

	const sbpOperations = useMemo(
		() =>
			recentOperations.filter((op) => {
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
		const normalizedAmount = sbpRefundAmountRub.replace(/\s+/g, "").replace(",", ".").trim();
		let refundAmountKopecks: number | undefined;
		if (normalizedAmount) {
			const parsedNum = Number(normalizedAmount);
			if (!Number.isFinite(parsedNum) || parsedNum <= 0) {
				setSbpFeedback({ tone: "warning", message: "Сумма частичного возврата должна быть больше 0 ₽." });
				return;
			}
			refundAmountKopecks = rublesToKopecks(parsedNum);
		}

		setIsRefundingSbp(true);
		setSbpFeedback(null);
		try {
			await refundSbpQrPaymentApi(trimmedId, {
				...(refundAmountKopecks !== undefined ? { refundAmountKopecks } : {}),
				...(sbpRefundReason.trim() ? { reason: sbpRefundReason.trim() } : {}),
			});
			const amountLabel =
				refundAmountKopecks !== undefined
					? formatKopecksToRub(refundAmountKopecks)
					: "полную сумму";
			const okText = `Возврат СБП (${amountLabel}) проведён.`;
			setSbpFeedback({ tone: "info", message: okText });
			showToast(okText, "success");
			setSbpRefundAmountRub("");
			onRetryOperations?.();
		} catch (err: unknown) {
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
									const opId = op.id ?? `sbp-op-${idx}`;
									const kop = toKopecksBigInt(op.amountKopecks, op.amountRub);
									return (
										<DenteButton
											key={opId}
											type="button"
											variant="secondary"
											size="sm"
											onClick={() => {
												if (op.id) setSbpQrId(op.id);
											}}
											className="dente-money text-xs font-sans tabular-nums"
										>
											{formatKopecksToRub(kop)}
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
							className="max-[769px]:min-h-[44px] max-[769px]:h-11 shrink-0"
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
							type="number"
							min="0"
							step="0.01"
							value={sbpRefundAmountRub}
							onChange={(e) => setSbpRefundAmountRub(e.target.value)}
							placeholder="Сумма возврата, ₽ (пусто = вся)"
							aria-label="Сумма возврата СБП в рублях"
							data-testid="input-sbp-refund-amount"
							className="font-sans tabular-nums text-xs"
						/>
						<DenteInput
							type="text"
							value={sbpRefundReason}
							onChange={(e) => setSbpRefundReason(e.target.value)}
							placeholder="Причина возврата"
							aria-label="Причина возврата по СБП"
							data-testid="input-sbp-refund-reason"
							className="text-xs"
						/>
					</div>

					<div className="flex justify-end">
						<DenteInlineConfirm
							triggerLabel="Оформить возврат СБП"
							confirmLabel="Вернуть по СБП"
							question="Провести возврат платежа по СБП и сформировать чек возврата?"
							variant="destructive"
							loading={isRefundingSbp}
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
