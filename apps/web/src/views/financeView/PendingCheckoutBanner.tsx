import React from "react";
import { AlertTriangle, RefreshCw } from "lucide-react";
import { rublesToKopecks } from "@dental/shared";
import { DenteButton, DenteMoney } from "../../components/ui";
import type { PendingCheckout, PendingCheckoutService } from "./types.js";
import { getPendingCheckoutKey } from "./hooks/useFinancePendingCheckoutAndPayment.js";

export interface PendingCheckoutBannerProps {
	readonly pendingCheckout?: PendingCheckout | null | undefined;
	readonly pendingQueue?: readonly PendingCheckout[] | undefined;
	readonly onResetPendingCheckout: () => void;
	readonly onOpenSplitPayment?: (() => void) | undefined;
	readonly onPayCheckoutItem?: ((item: PendingCheckout) => void) | undefined;
	readonly queueError?: string | null | undefined;
	readonly onRetryQueue?: (() => void) | undefined;
	readonly isLoadingQueue?: boolean | undefined;
	readonly money: (value: number | null) => string;
}

function formatCheckoutServicesSummary(services: readonly PendingCheckoutService[] | undefined): string {
	const list = (services || [])
		.map((s: PendingCheckoutService) => s.name || s.title)
		.filter((val): val is string => Boolean(val && val.trim().length > 0));
	const count = list.length;
	if (count === 0) return "Консультация и обследование";
	if (count === 1) return list[0] ?? "Приём стоматолога";
	return `${count} ${count >= 2 && count <= 4 ? "услуги" : "услуг"}`;
}

export function PendingCheckoutBanner({
	pendingCheckout,
	pendingQueue,
	onResetPendingCheckout,
	onOpenSplitPayment,
	onPayCheckoutItem,
	queueError,
	onRetryQueue,
	isLoadingQueue = false,
}: PendingCheckoutBannerProps): React.JSX.Element | null {
	const items: readonly PendingCheckout[] =
		pendingQueue !== undefined
			? pendingQueue
			: pendingCheckout
				? [pendingCheckout]
				: [];

	if (items.length === 0 && !queueError) {
		return null;
	}

	if (items.length === 0 && queueError) {
		return (
			<div
				className="rounded-xl border border-[var(--warning-line,var(--line))] bg-[var(--paper-soft)] px-3 py-1.5 text-xs flex flex-wrap items-center justify-between gap-2 mb-1"
				role="alert"
				data-testid="pending-checkout-queue-error"
			>
				<div className="flex items-center gap-2 min-w-0 flex-1">
					<AlertTriangle className="w-4 h-4 text-[var(--warning-ink)] shrink-0" />
					<span className="text-[var(--ink)] font-medium break-words">{queueError}</span>
				</div>
				{onRetryQueue && (
					<DenteButton
						variant="secondary"
						size="sm"
						loading={isLoadingQueue}
						onClick={onRetryQueue}
						className="max-[769px]:min-h-[44px] max-[769px]:h-11"
						leftIcon={<RefreshCw className="w-3.5 h-3.5 shrink-0" />}
						data-testid="btn-retry-pending-queue"
					>
						Повторить
					</DenteButton>
				)}
			</div>
		);
	}

	const handlePayItem = (item: PendingCheckout) => {
		if (onPayCheckoutItem) {
			onPayCheckoutItem(item);
			return;
		}
		onOpenSplitPayment?.();
	};

	const canPay = Boolean(onPayCheckoutItem || onOpenSplitPayment);

	if (items.length === 1) {
		const single = items[0];
		if (!single) return null;
		const patientLabel = single.patientName?.trim() || "";
		const serviceText = formatCheckoutServicesSummary(single.services);
		const dueKopecks =
			single.totalDueKopecks !== undefined
				? single.totalDueKopecks
				: rublesToKopecks(single.totalDueRub ?? 0);

		return (
			<div
				className="clinical-checkout-handoff-banner rounded-xl border border-[var(--primary)]/40 bg-[var(--paper-soft)] px-3 py-1 text-xs flex flex-wrap items-center justify-between gap-x-2.5 gap-y-1 mb-1 shadow-xs"
				data-testid="clinical-checkout-handoff-banner"
				data-invoice-id={single.invoiceId ?? ""}
			>
				<div className="flex items-start sm:items-center gap-2 min-w-0 flex-1 basis-[200px]">
					<span className="w-2 h-2 rounded-full bg-[var(--ok-fg)] shrink-0 mt-1.5 sm:mt-0" aria-hidden="true" />
					<div className="flex flex-col sm:flex-row sm:flex-wrap sm:items-baseline sm:gap-x-1.5 gap-y-0.5 min-w-0">
						<span className="font-semibold text-[var(--ink)] break-words">
							{patientLabel ? `Ждёт оплаты · ${patientLabel}` : "Ждёт оплаты"}
						</span>
						<span className="hidden sm:inline text-[var(--ink-muted)]" aria-hidden="true">·</span>
						<span className="text-[var(--ink-muted)] font-normal break-words min-w-0">
							{serviceText}
						</span>
					</div>
				</div>
				<div className="flex items-center justify-between sm:justify-end gap-2 w-full sm:w-auto shrink-0">
					<DenteMoney
						kopecks={dueKopecks}
						size="sm"
						emphasize="default"
						className="font-bold text-[var(--primary)]"
					/>
					{canPay && (
						<DenteButton
							variant="secondary"
							size="sm"
							onClick={() => handlePayItem(single)}
							clinicalAutonomy
							className="max-[769px]:min-h-[44px] max-[769px]:h-11"
							data-testid="btn-pay-pending-checkout"
							data-invoice-id={single.invoiceId ?? ""}
						>
							Принять оплату
						</DenteButton>
					)}
					{single.source !== "server" && (
						<DenteButton
							variant="destructive-ghost"
							size="sm"
							onClick={onResetPendingCheckout}
							clinicalAutonomy
							className="max-[769px]:min-h-[44px] max-[769px]:h-11"
							data-testid="btn-reset-pending-checkout"
						>
							Сбросить
						</DenteButton>
					)}
				</div>
			</div>
		);
	}

	return (
		<div
			className="clinical-checkout-handoff-banner rounded-xl border border-[var(--primary)]/40 bg-[var(--paper-soft)] px-2.5 py-1.5 text-xs mb-1 shadow-xs space-y-1"
			data-testid="clinical-checkout-handoff-banner"
		>
			<div className="flex flex-wrap items-center justify-between gap-2">
				<div className="flex items-center gap-2 min-w-0">
					<span className="w-2 h-2 rounded-full bg-[var(--ok-fg)] shrink-0" aria-hidden="true" />
					<span className="font-semibold text-[var(--ink)]">
						Ждут оплаты ({items.length})
					</span>
				</div>
				<div className="flex items-center gap-1.5 shrink-0">
					{queueError && onRetryQueue && (
						<DenteButton
							variant="ghost"
							size="sm"
							loading={isLoadingQueue}
							onClick={onRetryQueue}
							className="max-[769px]:min-h-[44px] max-[769px]:h-11"
							leftIcon={<RefreshCw className="w-3.5 h-3.5 shrink-0" />}
							data-testid="btn-retry-pending-queue"
						>
							Обновить
						</DenteButton>
					)}
					{items.some((item) => item.source !== "server") && (
						<DenteButton
							variant="destructive-ghost"
							size="sm"
							onClick={onResetPendingCheckout}
							clinicalAutonomy
							className="max-[769px]:min-h-[44px] max-[769px]:h-11"
							data-testid="btn-reset-pending-checkout"
						>
							Сбросить
						</DenteButton>
					)}
				</div>
			</div>

			<div className={items.length > 3 ? "space-y-1 max-h-40 overflow-y-auto pr-0.5" : "space-y-1"}>
				{items.map((item, idx) => {
					const patientLabel = item.patientName?.trim() || "";
					const serviceText = formatCheckoutServicesSummary(item.services);
					const dueKopecks =
						item.totalDueKopecks !== undefined
							? item.totalDueKopecks
							: rublesToKopecks(item.totalDueRub ?? 0);
					const itemKey = getPendingCheckoutKey(item);

					return (
						<div
							key={itemKey}
							className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 rounded-lg border border-[var(--line-subtle)] bg-[var(--paper)] px-2.5 py-1"
							data-testid="pending-checkout-queue-row"
							data-invoice-id={item.invoiceId ?? ""}
						>
							<div className="flex flex-col sm:flex-row sm:flex-wrap sm:items-baseline sm:gap-x-1.5 gap-y-0.5 min-w-0 flex-1 basis-[180px]">
								<span className="font-semibold text-[var(--ink)] break-words">
									{patientLabel || "Счёт по приёму"}
								</span>
								<span className="hidden sm:inline text-[var(--ink-muted)]" aria-hidden="true">·</span>
								<span className="text-[var(--ink-muted)] font-normal break-words min-w-0">
									{serviceText}
								</span>
							</div>
							<div className="flex items-center justify-between sm:justify-end gap-2 w-full sm:w-auto shrink-0">
								<DenteMoney
									kopecks={dueKopecks}
									size="sm"
									emphasize="default"
									className="font-bold text-[var(--primary)]"
								/>
								{canPay && (
									<DenteButton
										variant="secondary"
										size="sm"
										onClick={() => handlePayItem(item)}
										clinicalAutonomy
										className="max-[769px]:min-h-[44px] max-[769px]:h-11"
										data-testid={idx === 0 ? "btn-pay-pending-checkout" : `btn-pay-pending-invoice-${item.invoiceId ?? item.patientId}`}
										data-invoice-id={item.invoiceId ?? ""}
									>
										Принять оплату
									</DenteButton>
								)}
							</div>
						</div>
					);
				})}
			</div>
		</div>
	);
}
