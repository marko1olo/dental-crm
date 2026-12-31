/**
 * apps/web/src/components/billing/sbp/SbpQrControls.tsx
 *
 * Action buttons for the SBP card: manual confirm (single Primary CTA),
 * status check and copy link (secondary). Amount stays the visual anchor.
 */

import React from "react";
import { Check, Copy, RefreshCw } from "lucide-react";
import { rublesToKopecks } from "@dental/shared";
import { DenteButton, DenteMoney } from "../../ui";

interface SbpQrControlsProps {
	readonly sumRub: number;
	readonly sbpCheckMessage: string | null;
	readonly isCheckingSbp: boolean;
	readonly isCopied: boolean;
	readonly hideManualConfirm: boolean;
	readonly onManualConfirm: () => void;
	readonly onPollStatus: () => void;
	readonly onCopyLink: () => void;
}

export const SbpQrControls: React.FC<SbpQrControlsProps> = ({
	sumRub,
	sbpCheckMessage,
	isCheckingSbp,
	isCopied,
	hideManualConfirm,
	onManualConfirm,
	onPollStatus,
	onCopyLink,
}) => {
	return (
		<div className="flex-1 flex flex-col justify-between gap-3 text-center sm:text-left min-w-0">
			<div className="space-y-1">
				<div className="text-[11px] font-bold text-[var(--ink-muted)]">Сумма к оплате</div>
				<div
					className="text-3xl font-extrabold font-sans tabular-nums text-[var(--ink)] tracking-tight"
					data-testid="sbp-display-amount"
				>
					<DenteMoney kopecks={rublesToKopecks(sumRub)} size="hero" align="left" />
				</div>
				<div className="text-[11px] text-[var(--ink-muted)] leading-tight">
					Пациент сканирует код камерой или приложением любого банка
				</div>
			</div>

			{sbpCheckMessage && (
				<div className="text-[11px] font-medium text-[var(--ink-muted)]">{sbpCheckMessage}</div>
			)}

			<div className="flex flex-col sm:flex-row flex-wrap items-center gap-2 pt-1">
				<DenteButton
					variant="primary"
					size="md"
					onClick={onPollStatus}
					clinicalAutonomy
					loading={isCheckingSbp}
					className="w-full sm:flex-1 max-md:min-h-[44px]"
					data-testid="btn-check-sbp-status"
					title="Проверить поступление денег от банка. Быстрая проверка — клавишей Enter"
					leftIcon={<RefreshCw className={`w-3.5 h-3.5 ${isCheckingSbp ? "animate-spin" : ""}`} />}
				>
					<span>{isCheckingSbp ? "Проверяем оплату" : "Проверить оплату"}</span>
					<kbd className="hidden md:inline-block ml-1 px-1 py-0.5 text-[9px] font-sans bg-black/25 rounded border border-white/30">
						Enter
					</kbd>
				</DenteButton>

				{!hideManualConfirm && (
					<DenteButton
						variant="secondary"
						size="md"
						onClick={onManualConfirm}
						clinicalAutonomy
						className="w-full sm:w-auto max-md:min-h-[44px]"
						data-testid="btn-confirm-sbp-payment"
						title="Отметить оплату вручную, если деньги уже видны в приложении банка"
						leftIcon={<Check className="w-4 h-4" />}
					>
						Подтвердить вручную
					</DenteButton>
				)}

				<DenteButton
					variant="secondary"
					size="md"
					onClick={onCopyLink}
					clinicalAutonomy
					className="w-full sm:w-auto max-md:min-h-[44px]"
					data-testid="btn-copy-sbp-link"
					title="Скопировать ссылку СБП"
					leftIcon={
						isCopied ? (
							<Check className="w-3.5 h-3.5 text-[var(--ok-fg)]" />
						) : (
							<Copy className="w-3.5 h-3.5 text-[var(--ink-muted)]" />
						)
					}
				>
					{isCopied ? "Скопировано" : "Ссылка СБП"}
				</DenteButton>
			</div>
		</div>
	);
};
