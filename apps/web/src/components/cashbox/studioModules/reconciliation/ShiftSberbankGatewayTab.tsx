/**
 * ShiftSberbankGatewayTab.tsx — Создание онлайн-оплаты Сбербанка, проверка статуса заказа
 * и безопасная сверка/отмена (createSberbankPaymentApi, fetchSberbankOrderStatusApi,
 * cancelOrReconcileSberbankPaymentApi).
 */

import React, { useEffect, useMemo, useRef, useState } from "react";
import { Copy, CreditCard, ExternalLink, Search } from "lucide-react";
import { formatKopecksToRub } from "@dental/shared";
import {
	cancelOrReconcileSberbankPaymentApi,
	createSberbankPaymentApi,
	fetchSberbankOrderStatusApi,
} from "../../../../services/cashboxApi.js";
import { parseNonNegativeRublesDraft, parseStrictKopecksBigInt } from "../../../../utils/strictNumberParsing.js";
import { showToast } from "../../../GlobalToast.js";
import { copyToClinicClipboard } from "../../../ui/CopyableValue.js";
import { DenteBadge } from "../../../ui/DenteBadge.js";
import { DenteButton } from "../../../ui/DenteButton.js";
import { DenteCheckbox } from "../../../ui/DenteCheckbox.js";
import { DenteInlineConfirm } from "../../../ui/DenteInlineConfirm.js";
import { DenteInput } from "../../../ui/DenteInput.js";
import { DenteStatusBanner } from "../../../ui/DenteStatusBanner.js";
import { isValidUuidString } from "./shiftReconciliationHelpers.js";

export interface ShiftSberbankGatewayTabProps {
	readonly defaultPatientId?: string | undefined;
	readonly defaultVisitId?: string | undefined;
	readonly defaultInvoiceId?: string | undefined;
}

function mapSberStatusLabel(status: string): {
	readonly label: string;
	readonly tone: "success" | "warning" | "danger" | "neutral";
} {
	switch (status.toLowerCase()) {
		case "paid":
		case "success":
			return { label: "Оплачен", tone: "success" };
		case "pending":
		case "approved":
			return { label: "Ожидает подтверждения", tone: "warning" };
		case "reversed":
		case "refunded":
			return { label: "Отменён / возвращён", tone: "neutral" };
		case "failed":
			return { label: "Отклонён банком", tone: "danger" };
		default:
			return { label: status || "Неизвестно", tone: "neutral" };
	}
}

export const ShiftSberbankGatewayTab: React.FC<ShiftSberbankGatewayTabProps> = ({
	defaultPatientId,
	defaultVisitId,
	defaultInvoiceId,
}) => {
	const [patientIdInput, setPatientIdInput] = useState(
		defaultPatientId && isValidUuidString(defaultPatientId) ? defaultPatientId : "",
	);
	const [amountInput, setAmountInput] = useState("");
	const [orderIdInput, setOrderIdInput] = useState("");
	const [forceReverse, setForceReverse] = useState(false);

	const [createdPayment, setCreatedPayment] = useState<{
		readonly orderId: string;
		readonly formUrl: string;
	} | null>(null);
	const [statusReport, setStatusReport] = useState<{
		readonly status: string;
		readonly recordedStatus: string;
		readonly amountKopecks: bigint | null;
	} | null>(null);

	const [isCreating, setIsCreating] = useState(false);
	const [isChecking, setIsChecking] = useState(false);
	const [isReconciling, setIsReconciling] = useState(false);
	const [errorMessage, setErrorMessage] = useState<string | null>(null);
	const [infoMessage, setInfoMessage] = useState<string | null>(null);
	const statusAbortRef = useRef<AbortController | null>(null);

	useEffect(() => {
		return () => {
			statusAbortRef.current?.abort();
		};
	}, []);

	const parsedAmount = useMemo(() => parseNonNegativeRublesDraft(amountInput), [amountInput]);

	const handleCreatePayment = async () => {
		setErrorMessage(null);
		setInfoMessage(null);
		const cleanPatientId = patientIdInput.trim();
		if (!isValidUuidString(cleanPatientId)) {
			setErrorMessage("Укажите карточку пациента для создания платёжной ссылки Сбербанка.");
			return;
		}
		if (parsedAmount.kind !== "valid" || parsedAmount.kopecks <= 0n) {
			setErrorMessage("Введите сумму оплаты больше 0 ₽, например 5 500.");
			return;
		}
		setIsCreating(true);
		try {
			const res = await createSberbankPaymentApi({
				patientId: cleanPatientId,
				amountKopecks: Number(parsedAmount.kopecks),
				...(defaultVisitId && isValidUuidString(defaultVisitId) ? { visitId: defaultVisitId } : {}),
				...(defaultInvoiceId && isValidUuidString(defaultInvoiceId)
					? { invoiceId: defaultInvoiceId }
					: {}),
			});
			const nextOrderId = typeof res.orderId === "string" ? res.orderId : "";
			const nextFormUrl = typeof res.formUrl === "string" ? res.formUrl : "";
			if (nextOrderId) {
				setOrderIdInput(nextOrderId);
			}
			if (nextOrderId && nextFormUrl) {
				setCreatedPayment({ orderId: nextOrderId, formUrl: nextFormUrl });
			}
			setInfoMessage("Платёжная ссылка Сбербанка создана.");
			showToast("Платёжная ссылка Сбербанка готова", "success");
		} catch (err: unknown) {
			const msg =
				err instanceof Error && err.message.trim()
					? err.message
					: "Не удалось создать платёж в Сбербанке. Повторите попытку.";
			setErrorMessage(msg);
			showToast(msg, "error");
		} finally {
			setIsCreating(false);
		}
	};

	const handleCheckStatus = async () => {
		setErrorMessage(null);
		setInfoMessage(null);
		const trimmedOrderId = orderIdInput.trim();
		if (!trimmedOrderId) {
			setErrorMessage("Введите номер заказа Сбербанка для проверки статуса.");
			return;
		}
		statusAbortRef.current?.abort();
		const controller = new AbortController();
		statusAbortRef.current = controller;
		setIsChecking(true);
		try {
			const res = await fetchSberbankOrderStatusApi(trimmedOrderId, {
				signal: controller.signal,
			});
			if (controller.signal.aborted) return;
			const statusStr = typeof res.status === "string" ? res.status : "unknown";
			const recordedStr = typeof res.recordedStatus === "string" ? res.recordedStatus : statusStr;
			const rawAmount = res.amount;
			const amountKopecks =
				typeof rawAmount === "number" || typeof rawAmount === "string" || typeof rawAmount === "bigint"
					? parseStrictKopecksBigInt(rawAmount)
					: null;
			setStatusReport({
				status: statusStr,
				recordedStatus: recordedStr,
				amountKopecks,
			});
		} catch (err: unknown) {
			if (controller.signal.aborted) return;
			if (err instanceof DOMException && err.name === "AbortError") return;
			const msg =
				err instanceof Error && err.message.trim()
					? err.message
					: "Не удалось получить статус заказа в Сбербанке. Повторите попытку.";
			setErrorMessage(msg);
		} finally {
			if (!controller.signal.aborted) {
				setIsChecking(false);
			}
		}
	};

	const handleCancelOrReconcile = async () => {
		setErrorMessage(null);
		setInfoMessage(null);
		const trimmedOrderId = orderIdInput.trim();
		if (!trimmedOrderId) {
			setErrorMessage("Введите номер заказа Сбербанка для сверки или отмены.");
			return;
		}
		setIsReconciling(true);
		try {
			const res = await cancelOrReconcileSberbankPaymentApi({
				orderId: trimmedOrderId,
				forceReverse,
			});
			const message =
				typeof res.message === "string" && res.message.trim()
					? res.message
					: "Статус заказа Сбербанка сверен.";
			setInfoMessage(message);
			showToast(message, "success");
			const nextStatus = typeof res.status === "string" ? res.status : null;
			if (nextStatus) {
				setStatusReport((prev) => ({
					status: nextStatus,
					recordedStatus: nextStatus,
					amountKopecks: prev?.amountKopecks ?? null,
				}));
			}
		} catch (err: unknown) {
			const msg =
				err instanceof Error && err.message.trim()
					? err.message
					: "Не удалось сверить или отменить заказ Сбербанка. Повторите попытку.";
			setErrorMessage(msg);
			showToast(msg, "error");
		} finally {
			setIsReconciling(false);
		}
	};

	const handleCopyFormUrl = () => {
		if (!createdPayment?.formUrl) return;
		void copyToClinicClipboard(createdPayment.formUrl).then((ok) => {
			showToast(
				ok ? "Ссылка на оплату скопирована" : "Не удалось скопировать ссылку",
				ok ? "info" : "error",
			);
		});
	};

	const statusBadge = statusReport ? mapSberStatusLabel(statusReport.status) : null;

	return (
		<div className="space-y-3 text-xs" data-testid="shift-sberbank-gateway-tab">
			{errorMessage ? (
				<DenteStatusBanner
					tone="warning"
					message={errorMessage}
					actionLabel="Скрыть"
					onAction={() => setErrorMessage(null)}
				/>
			) : null}
			{infoMessage ? (
				<DenteStatusBanner
					tone="info"
					message={infoMessage}
					actionLabel="Скрыть"
					onAction={() => setInfoMessage(null)}
				/>
			) : null}

			<div className="p-3 rounded-xl bg-[var(--paper)] border border-[var(--line)] space-y-2.5">
				<div className="font-semibold text-[var(--ink)] flex items-center gap-1.5">
					<CreditCard className="w-3.5 h-3.5 text-[var(--primary)] shrink-0" />
					<span>Онлайн-оплата через Сбербанк</span>
				</div>

				<div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
					<DenteInput
						type="text"
						label="Карта пациента"
						value={patientIdInput}
						onChange={(e) => setPatientIdInput(e.target.value)}
						placeholder="Номер карты пациента"
						data-testid="input-sberbank-patient-id"
						className="font-mono text-xs max-md:min-h-[44px]"
					/>
					<DenteInput
						type="text"
						inputMode="decimal"
						label="Сумма оплаты, ₽"
						value={amountInput}
						onChange={(e) => setAmountInput(e.target.value)}
						error={
							parsedAmount.kind === "invalid"
								? "Введите сумму цифрами, например 5 500"
								: undefined
						}
						placeholder="Например 5 500"
						data-testid="input-sberbank-amount"
						className="font-mono tabular-nums text-xs max-md:min-h-[44px]"
					/>
				</div>

				<div className="flex justify-end">
					<DenteButton
						type="button"
						variant="secondary"
						size="sm"
						loading={isCreating}
						onClick={() => void handleCreatePayment()}
						data-testid="btn-create-sberbank-payment"
						className="max-md:min-h-[44px] w-full sm:w-auto"
					>
						Создать платёж Сбербанка
					</DenteButton>
				</div>

				{createdPayment ? (
					<div
						className="p-2.5 rounded-lg bg-[var(--paper-soft)] border border-[var(--line)] flex flex-wrap items-center justify-between gap-2"
						data-testid="sberbank-created-payment-box"
					>
						<div className="min-w-0 space-y-0.5">
							<div className="font-semibold text-[var(--ink)]">
								Заказ: <span className="font-mono">{createdPayment.orderId}</span>
							</div>
							<a
								href={createdPayment.formUrl}
								target="_blank"
								rel="noopener noreferrer"
								className="inline-flex items-center gap-1 text-[var(--primary)] hover:underline break-all"
							>
								<span>Открыть платёжную форму</span>
								<ExternalLink className="w-3 h-3 shrink-0" />
							</a>
						</div>
						<DenteButton
							type="button"
							variant="ghost"
							size="sm"
							onClick={handleCopyFormUrl}
							leftIcon={<Copy className="w-3.5 h-3.5 shrink-0" />}
							className="max-md:min-h-[44px]"
						>
							Копировать ссылку
						</DenteButton>
					</div>
				) : null}
			</div>

			<div className="p-3 rounded-xl bg-[var(--paper)] border border-[var(--line)] space-y-2.5">
				<div className="font-semibold text-[var(--ink)]">
					Проверка статуса и отмена зависшего заказа
				</div>

				<div className="flex flex-col sm:flex-row items-stretch sm:items-end gap-2">
					<DenteInput
						type="text"
						label="Номер заказа банка"
						value={orderIdInput}
						onChange={(e) => setOrderIdInput(e.target.value)}
						placeholder="Вставьте номер заказа"
						data-testid="input-sberbank-order-id"
						containerClassName="flex-1"
						className="font-mono text-xs max-md:min-h-[44px]"
					/>
					<DenteButton
						type="button"
						variant="secondary"
						size="sm"
						loading={isChecking}
						onClick={() => void handleCheckStatus()}
						leftIcon={<Search className="w-3.5 h-3.5 shrink-0" />}
						data-testid="btn-check-sberbank-status"
						className="max-md:min-h-[44px] shrink-0"
					>
						Проверить статус
					</DenteButton>
				</div>

				{statusReport && statusBadge ? (
					<div
						className="p-2.5 rounded-lg bg-[var(--paper-soft)] border border-[var(--line)] flex flex-wrap items-center justify-between gap-2"
						data-testid="sberbank-status-report"
					>
						<div className="flex flex-wrap items-center gap-2">
							<span className="text-[var(--ink-muted)]">Банк:</span>
							<DenteBadge tone={statusBadge.tone}>{statusBadge.label}</DenteBadge>
						</div>
						{statusReport.amountKopecks !== null ? (
							<span className="dente-money font-semibold text-[var(--ink)]">
								{formatKopecksToRub(statusReport.amountKopecks)}
							</span>
						) : null}
					</div>
				) : null}

				<div className="flex flex-wrap items-center justify-between gap-2 pt-1 border-t border-[var(--line-subtle)]">
					<DenteCheckbox
						checked={forceReverse}
						onCheckedChange={(checked) => setForceReverse(Boolean(checked))}
						label="Принудительная отмена при зависании"
					/>
					<DenteInlineConfirm
						triggerLabel="Сверить или отменить"
						confirmLabel="Выполнить сверку"
						question="Проверить оплату в банке и отменить незавершённый платёж?"
						variant="destructive-ghost"
						size="sm"
						loading={isReconciling}
						onConfirm={() => void handleCancelOrReconcile()}
						testId="btn-cancel-reconcile-sberbank"
						className="max-md:min-h-[44px]"
					/>
				</div>
			</div>
		</div>
	);
};
