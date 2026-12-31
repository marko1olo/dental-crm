/**
 * apps/web/src/components/billing/sbp/SbpQrStateBanners.tsx
 *
 * Success, expired and failure state displays for SbpDynamicQrCard.
 */

import React from "react";
import { CheckCircle2, Clock, Loader2, RefreshCw, WifiOff } from "lucide-react";
import { rublesToKopecks } from "@dental/shared";
import { DenteBadge, DenteButton, DenteMoney } from "../../ui";

interface SbpQrPaidBannerProps {
	readonly sumRub: number;
}

export const SbpQrPaidBanner: React.FC<SbpQrPaidBannerProps> = ({ sumRub }) => {
	return (
		<div className="p-4 rounded-xl border border-[var(--ok-fg)]/40 bg-[var(--ok-bg)] flex items-center justify-between gap-3 animate-in zoom-in-95 duration-150">
			<div className="flex items-center gap-2.5">
				<div className="w-9 h-9 rounded-full bg-[var(--ok-fg)] text-white flex items-center justify-center shrink-0">
					<CheckCircle2 size={20} />
				</div>
				<div>
					<div className="text-sm font-bold text-[var(--ink)]">Оплата по СБП принята</div>
					<div className="text-xs text-[var(--ink-muted)] font-sans tabular-nums flex items-center gap-1">
						<span>Сумма:</span>
						<DenteMoney kopecks={rublesToKopecks(sumRub)} size="xs" />
					</div>
				</div>
			</div>
			<span data-testid="btn-sbp-paid-badge">
				<DenteBadge tone="success">Оплачено</DenteBadge>
			</span>
		</div>
	);
};

interface SbpQrExpiredBannerProps {
	readonly onRefresh: () => void;
}

export const SbpQrExpiredBanner: React.FC<SbpQrExpiredBannerProps> = ({ onRefresh }) => {
	return (
		<div className="p-4 rounded-xl border border-[var(--warning)]/30 bg-[var(--warn-bg)] flex flex-col items-center justify-center gap-3 text-center">
			<div className="w-10 h-10 rounded-full bg-[var(--warn-bg)] text-[var(--warn-fg)] flex items-center justify-center">
				<Clock size={20} />
			</div>
			<div>
				<div className="text-sm font-bold text-[var(--ink)]">Время действия QR-кода истекло</div>
				<span className="text-xs text-[var(--ink-muted)]">Сформируйте новый код для пациента</span>
			</div>
			<DenteButton
				variant="primary"
				size="md"
				onClick={onRefresh}
				clinicalAutonomy
				data-testid="btn-sbp-refresh"
				leftIcon={<RefreshCw className="w-3.5 h-3.5" />}
			>
				Сформировать новый QR
			</DenteButton>
		</div>
	);
};

interface SbpQrUnavailableBannerProps {
	readonly messageRu: string;
	readonly onRefresh: () => void;
}

export const SbpQrUnavailableBanner: React.FC<SbpQrUnavailableBannerProps> = ({
	messageRu,
	onRefresh,
}) => {
	return (
		<div className="p-4 rounded-xl border border-[var(--danger)]/30 bg-[var(--bad-bg)] flex flex-col items-center justify-center gap-3 text-center">
			<div className="w-10 h-10 rounded-full bg-[var(--bad-bg)] text-[var(--bad-fg)] flex items-center justify-center">
				<WifiOff size={20} />
			</div>
			<div>
				<div className="text-sm font-bold text-[var(--ink)]">QR-код сейчас не сформирован</div>
				<span className="text-xs text-[var(--ink-muted)]">{messageRu}</span>
			</div>
			<DenteButton
				variant="secondary"
				size="md"
				onClick={onRefresh}
				clinicalAutonomy
				data-testid="btn-sbp-retry"
				leftIcon={<RefreshCw className="w-3.5 h-3.5" />}
			>
				Повторить попытку
			</DenteButton>
		</div>
	);
};

interface SbpQrLoadingStateProps {
	readonly sumRub: number;
}

export const SbpQrLoadingState: React.FC<SbpQrLoadingStateProps> = ({ sumRub }) => {
	return (
		<div className="flex flex-col sm:flex-row items-center gap-4" data-testid="sbp-qr-loading">
			<div
				className="shrink-0 rounded-xl border border-[var(--line)] bg-[var(--paper-soft)] flex items-center justify-center"
				style={{ width: "176px", height: "176px" }}
			>
				<Loader2 size={28} className="animate-spin text-[var(--ink-muted)]" />
			</div>
			<div className="flex-1 space-y-1 min-w-0 text-center sm:text-left">
				<div className="text-[11px] font-bold text-[var(--ink-muted)]">Сумма к оплате</div>
				<div
					className="text-3xl font-extrabold font-sans tabular-nums text-[var(--ink)] tracking-tight"
					data-testid="sbp-display-amount"
				>
					<DenteMoney kopecks={rublesToKopecks(sumRub)} size="hero" align="left" />
				</div>
				<div className="text-xs text-[var(--ink-muted)]">Запрашиваем платёжный код у банка</div>
			</div>
		</div>
	);
};
