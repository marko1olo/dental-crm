/**
 * ShiftSberPosSection.tsx — Проверка статуса и отмена операции на физическом
 * банковском терминале Сбербанка (fetchPosOrderStatus, voidPosOrder).
 *
 * Монтируется внутри ShiftSberbankGatewayTab -> CashRegisterShiftReconciliationPanel
 * (строго 0px для не-соло врача, Мандат 8n).
 */

import React, { useEffect, useRef, useState } from "react";
import { CreditCard, Search } from "lucide-react";
import type { WorldCurrencyCode } from "@dental/shared";
import { useClinicLocale } from "../../../../i18n/ClinicLocaleContext.js";
import { formatMinorDisplayMoney } from "../../../../i18n/formatDisplayMoney.js";
import { resolveActiveOfflineOrgScope } from "../../../../lib/orgScope.js";
import {
	sberbankTerminal,
	type PendingSberPosSettlement,
	type SberPosOrderStatusDto,
} from "../../../../services/hardware/sberbankTerminal.js";
import { showToast } from "../../../GlobalToast.js";
import { DenteBadge } from "../../../ui/DenteBadge.js";
import { DenteButton } from "../../../ui/DenteButton.js";
import { DenteInlineConfirm } from "../../../ui/DenteInlineConfirm.js";
import { DenteInput } from "../../../ui/DenteInput.js";
import { DenteStatusBanner } from "../../../ui/DenteStatusBanner.js";

function mapPosTerminalStatus(status: string): {
	readonly label: string;
	readonly tone: "success" | "warning" | "danger" | "neutral";
} {
	switch (status.toUpperCase()) {
		case "SETTLED":
		case "PAID":
		case "SUCCESS":
			return { label: "Оплачена", tone: "success" };
		case "WAITING_FOR_CARD":
		case "AUTHORIZED":
		case "PENDING":
			return { label: "Ожидает завершения", tone: "warning" };
		case "REVERSED":
		case "REFUNDED":
			return { label: "Отменена", tone: "neutral" };
		case "FAILED":
			return { label: "Отклонена", tone: "danger" };
		default:
			return { label: status || "Неизвестно", tone: "neutral" };
	}
}

export interface ShiftSberPosSectionProps {
	readonly organizationId?: string | undefined;
	readonly currencyCode?: WorldCurrencyCode | undefined;
	readonly locale?: string | undefined;
}

export const ShiftSberPosSection: React.FC<ShiftSberPosSectionProps> = ({
	organizationId,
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
	const moneyOpts = {
		currencyCode: effectiveCurrency,
		...(effectiveLocale !== undefined ? { locale: effectiveLocale } : {}),
	};
	const activeOrgId = resolveActiveOfflineOrgScope(organizationId);
	const [posOrderId, setPosOrderId] = useState("");
	const [voidReason, setVoidReason] = useState("");
	const [posStatus, setPosStatus] = useState<SberPosOrderStatusDto | null>(null);
	const [pendingSettlement, setPendingSettlement] = useState<PendingSberPosSettlement | null>(
		() => sberbankTerminal.getPendingSettlement(activeOrgId),
	);
	const [ambiguousWarning, setAmbiguousWarning] = useState<string | null>(null);
	const [isCheckingPos, setIsCheckingPos] = useState(false);
	const [isRetryingSettlement, setIsRetryingSettlement] = useState(false);
	const [isVoidingPos, setIsVoidingPos] = useState(false);
	const [errorMessage, setErrorMessage] = useState<string | null>(null);
	const [infoMessage, setInfoMessage] = useState<string | null>(null);
	const statusAbortRef = useRef<AbortController | null>(null);

	useEffect(() => {
		setPendingSettlement(sberbankTerminal.getPendingSettlement(activeOrgId));
		if (typeof window === "undefined") return;
		const handleStorage = (event: StorageEvent) => {
			if (
				!event.key ||
				event.key === "dente_organization_id" ||
				event.key.startsWith("dente_pending_sber_pos_settlement_v1")
			) {
				setPendingSettlement(sberbankTerminal.getPendingSettlement(organizationId));
			}
		};
		window.addEventListener("storage", handleStorage);
		return () => {
			window.removeEventListener("storage", handleStorage);
		};
	}, [activeOrgId, organizationId]);

	useEffect(() => {
		return sberbankTerminal.subscribeStatus((status, message, meta) => {
			if (
				status === "communication_error" &&
				(meta?.ambiguous === true || meta?.requiresReconciliation === true)
			) {
				setAmbiguousWarning(
					message.trim() ||
						"Ответ терминала не получен — проверьте чек перед повтором",
				);
				return;
			}
			if (status === "ready" || status === "success") {
				setAmbiguousWarning(null);
			}
		});
	}, []);

	useEffect(() => {
		return () => {
			statusAbortRef.current?.abort();
		};
	}, []);

	const handleCheckPosStatus = async () => {
		setErrorMessage(null);
		setInfoMessage(null);
		const trimmed = posOrderId.trim();
		if (!trimmed) {
			setErrorMessage("Введите номер операции терминала, чтобы проверить её статус.");
			return;
		}
		statusAbortRef.current?.abort();
		const controller = new AbortController();
		statusAbortRef.current = controller;
		setIsCheckingPos(true);
		try {
			const dto = await sberbankTerminal.fetchPosOrderStatus(trimmed, {
				signal: controller.signal,
			});
			if (controller.signal.aborted) return;
			setPosStatus(dto);
		} catch (err: unknown) {
			if (controller.signal.aborted) return;
			if (err instanceof DOMException && err.name === "AbortError") return;
			const msg =
				err instanceof Error && err.message.trim()
					? err.message
					: "Не удалось проверить операцию на терминале. Повторите попытку.";
			setPosStatus(null);
			setErrorMessage(msg);
		} finally {
			if (!controller.signal.aborted) {
				setIsCheckingPos(false);
			}
		}
	};

	const handleVoidPosOrder = async () => {
		setErrorMessage(null);
		setInfoMessage(null);
		const trimmed = posOrderId.trim();
		if (!trimmed) {
			setErrorMessage("Введите номер операции терминала, чтобы оформить отмену.");
			return;
		}
		setIsVoidingPos(true);
		try {
			const trimmedReason = voidReason.trim();
			const res = await sberbankTerminal.voidPosOrder({
				orderId: trimmed,
				...(trimmedReason ? { reason: trimmedReason } : {}),
			});
			const msg =
				res.message && res.message.trim()
					? res.message
					: "Операция отменена в учёте.";
			setInfoMessage(msg);
			setPosStatus((prev) =>
				prev && prev.orderId === res.orderId
					? { ...prev, status: res.status }
					: prev,
			);
			setVoidReason("");
			showToast(msg, "success");
		} catch (err: unknown) {
			const msg =
				err instanceof Error && err.message.trim()
					? err.message
					: "Не удалось отменить операцию терминала. Повторите попытку.";
			setErrorMessage(msg);
			showToast(msg, "error");
		} finally {
			setIsVoidingPos(false);
		}
	};

	const handleRetryPendingSettlement = async () => {
		setErrorMessage(null);
		setInfoMessage(null);
		setIsRetryingSettlement(true);
		try {
			const res = await sberbankTerminal.retryPendingSettlement(activeOrgId);
			if (res.ok) {
				setPendingSettlement(null);
				setPosOrderId(res.orderId);
				const msg = `Оплата ${formatMinorDisplayMoney(res.amountKopecks, moneyOpts)} записана в кассу (код ${res.rrn}).`;
				setInfoMessage(msg);
				showToast(msg, "success");
			} else {
				setPendingSettlement(sberbankTerminal.getPendingSettlement(activeOrgId));
				setErrorMessage(res.message);
				showToast(res.message, "error");
			}
		} finally {
			setIsRetryingSettlement(false);
		}
	};

	const badge = posStatus ? mapPosTerminalStatus(posStatus.status) : null;

	return (
		<div
			className="p-3 rounded-xl bg-[var(--paper)] border border-[var(--line)] space-y-2.5"
			data-testid="shift-sber-pos-section"
		>
			<div className="font-semibold text-[var(--ink)] flex items-center gap-1.5">
				<CreditCard className="w-3.5 h-3.5 text-[var(--primary-text)] shrink-0" />
				<span>Операции на физическом терминале</span>
			</div>

			{pendingSettlement ? (
				<div
					className="p-2.5 rounded-lg bg-[var(--warn-bg)] border border-[var(--warn-fg)]/20 space-y-2"
					data-testid="sber-pos-pending-settlement-banner"
				>
					<div className="text-xs text-[var(--ink)]">
						<span>
							Оплата {formatMinorDisplayMoney(pendingSettlement.amountKopecks, moneyOpts)} списана на терминале (код{" "}
							<span className="font-mono">{pendingSettlement.originalRrn}</span>), но не записана в кассу.
						</span>
					</div>
					<div className="flex justify-end">
						<DenteButton
							type="button"
							variant="secondary"
							size="sm"
							loading={isRetryingSettlement}
							onClick={() => void handleRetryPendingSettlement()}
							data-testid="btn-retry-sber-pos-settlement"
							className="max-md:min-h-[44px]"
						>
							Повторить сверку
						</DenteButton>
					</div>
				</div>
			) : null}

			{ambiguousWarning ? (
				<div data-testid="sber-pos-ambiguous-warning">
					<DenteStatusBanner
						tone="warning"
						message={ambiguousWarning}
						actionLabel="Скрыть"
						onAction={() => setAmbiguousWarning(null)}
					/>
				</div>
			) : null}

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

			<div className="flex flex-col sm:flex-row items-stretch sm:items-end gap-2">
				<DenteInput
					type="text"
					label="Номер операции терминала"
					value={posOrderId}
					onChange={(e) => setPosOrderId(e.target.value)}
					placeholder="Номер операции из чека"
					data-testid="input-sber-pos-order-id"
					containerClassName="flex-1"
					className="font-mono text-xs max-md:min-h-[44px]"
				/>
				<DenteButton
					type="button"
					variant="secondary"
					size="sm"
					loading={isCheckingPos}
					onClick={() => void handleCheckPosStatus()}
					leftIcon={<Search className="w-3.5 h-3.5 shrink-0" />}
					data-testid="btn-check-sber-pos-status"
					className="max-md:min-h-[44px] shrink-0"
				>
					Проверить статус
				</DenteButton>
			</div>

			{posStatus && badge ? (
				<div
					className="p-2.5 rounded-lg bg-[var(--paper-soft)] border border-[var(--line)] flex flex-wrap items-center justify-between gap-2"
					data-testid="sber-pos-status-report"
				>
					<div className="flex flex-wrap items-center gap-2">
						<span className="text-[var(--ink-muted)]">Терминал:</span>
						<DenteBadge tone={badge.tone}>{badge.label}</DenteBadge>
						<span className="font-mono text-[11px] text-[var(--ink-muted)]">
							{posStatus.orderId}
						</span>
					</div>
					<span className="dente-money font-semibold text-[var(--ink)]">
						<span>{formatMinorDisplayMoney(posStatus.amountKopecks, moneyOpts)}</span>
					</span>
				</div>
			) : null}

			<div className="flex flex-col sm:flex-row items-stretch sm:items-end justify-between gap-2 pt-1 border-t border-[var(--line-subtle)]">
				<DenteInput
					type="text"
					label="Причина отмены (необязательно)"
					value={voidReason}
					onChange={(e) => setVoidReason(e.target.value)}
					placeholder="Например: ошибка суммы"
					data-testid="input-sber-pos-void-reason"
					containerClassName="flex-1"
					className="text-xs max-md:min-h-[44px]"
				/>
				<DenteInlineConfirm
					triggerLabel="Отменить операцию"
					confirmLabel="Отменить в учёте"
					question="Отменить оплату в учёте? Проверьте, что операция отменена и на физическом терминале."
					variant="destructive-ghost"
					size="sm"
					loading={isVoidingPos}
					onConfirm={() => void handleVoidPosOrder()}
					testId="btn-void-sber-pos-order"
					className="max-md:min-h-[44px] w-full sm:w-auto justify-center shrink-0"
				/>
			</div>
		</div>
	);
};
