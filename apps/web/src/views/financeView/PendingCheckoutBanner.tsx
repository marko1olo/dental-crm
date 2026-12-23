import React from "react";
import { rublesToKopecks } from "@dental/shared";
import { DenteButton, DenteMoney } from "../../components/ui";
import type { PendingCheckout, PendingCheckoutService } from "./types.js";

export interface PendingCheckoutBannerProps {
	readonly pendingCheckout: PendingCheckout;
	readonly onResetPendingCheckout: () => void;
	readonly onOpenSplitPayment?: (() => void) | undefined;
	readonly money: (value: number | null) => string;
}

export function PendingCheckoutBanner({
	pendingCheckout,
	onResetPendingCheckout,
	onOpenSplitPayment,
}: PendingCheckoutBannerProps): React.JSX.Element {
	const patientLabel = pendingCheckout.patientName?.trim() || "";
	const list = (pendingCheckout.services || [])
		.map((s: PendingCheckoutService) => s.name || s.title)
		.filter(Boolean);
	const count = list.length;
	const serviceText =
		count === 0
			? "Консультация и обследование"
			: count === 1
				? list[0]
				: `${count} ${count >= 2 && count <= 4 ? "услуги" : "услуг"}`;

	return (
		<div
			className="clinical-checkout-handoff-banner rounded-xl border border-[var(--primary)]/40 bg-[var(--paper-soft)] px-2.5 py-1.5 text-xs flex flex-wrap items-center justify-between gap-x-2 gap-y-1 mb-1.5 sm:mb-2 shadow-xs animate-in fade-in"
			data-testid="clinical-checkout-handoff-banner"
		>
			<div className="flex items-start sm:items-center gap-2 min-w-0 flex-1 basis-[200px]">
				<div className="w-2.5 h-2.5 rounded-full bg-[var(--ok-fg)] animate-pulse shrink-0 mt-1 sm:mt-0" />
				<div className="flex flex-wrap items-baseline gap-x-1.5 gap-y-0.5 min-w-0">
					<span className="font-bold text-[var(--ink)] break-words">
						{patientLabel ? `Счёт (${patientLabel}):` : "Счёт по приёму:"}
					</span>
					<span className="text-[var(--ink-muted)] font-medium break-words min-w-0">{serviceText}</span>
				</div>
			</div>
			<div className="flex items-center gap-2 shrink-0">
				<DenteMoney
					kopecks={rublesToKopecks(pendingCheckout.totalDueRub ?? 0)}
					size="sm"
					emphasize="positive"
					className="font-extrabold text-[var(--primary)]"
				/>
				{onOpenSplitPayment && (
					<DenteButton
						variant="secondary"
						size="sm"
						onClick={onOpenSplitPayment}
						clinicalAutonomy
						data-testid="btn-pay-pending-checkout"
					>
						Оплатить в кассе
					</DenteButton>
				)}
				<DenteButton
					variant="destructive-ghost"
					size="sm"
					onClick={onResetPendingCheckout}
					clinicalAutonomy
				>
					Сбросить
				</DenteButton>
			</div>
		</div>
	);
}
