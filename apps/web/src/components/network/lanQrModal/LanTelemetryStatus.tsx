import React from "react";
import { RefreshCw, Smartphone } from "lucide-react";
import { DenteButton } from "../../ui";

export interface LanTelemetryStatusProps {
	readonly pingMs: number | null;
	readonly showPing?: boolean | undefined;
	readonly connectedPeersCount: number;
	readonly formattedTime: string;
	readonly isRefreshing: boolean;
	readonly onRefresh: () => void;
}

export const LanTelemetryStatus: React.FC<LanTelemetryStatusProps> = ({
	pingMs,
	showPing = true,
	connectedPeersCount,
	formattedTime,
	isRefreshing,
	onRefresh,
}) => {
	return (
		<div className="flex flex-wrap items-center justify-center gap-2.5 sm:gap-3.5 text-xs">
			<div className="flex items-center gap-1.5 text-[var(--ok-fg)] font-medium">
				<span className="w-2 h-2 rounded-full bg-[var(--ok-fg)] animate-pulse" />
				<span>LAN готов</span>
			</div>

			{showPing && pingMs !== null && (
				<div className="flex items-center gap-1 text-[var(--muted)]">
					<span>Пинг:</span>
					<span className="font-mono font-semibold text-[var(--ok-fg)]">
						{`${pingMs} мс`}
					</span>
				</div>
			)}

			<div className="flex items-center gap-1 text-[var(--muted)]">
				<Smartphone className="w-3.5 h-3.5 text-[var(--primary-text)] shrink-0" />
				<span>Подключено:</span>
				<span className="font-mono font-semibold text-[var(--ink)]">
					{connectedPeersCount}
				</span>
			</div>

			<div className="text-[var(--muted)] flex items-center gap-1">
				<span>QR активен:</span>
				<span className="font-mono text-[var(--ink)] font-medium">
					{formattedTime}
				</span>
			</div>

			<DenteButton
				variant="ghost"
				size="sm"
				onClick={onRefresh}
				data-testid="lan-qr-refresh-btn"
				title="Обновить QR-код"
				aria-label="Обновить QR-код"
				className="min-h-[44px] min-w-[44px] sm:min-h-[32px] sm:min-w-[32px] px-2"
				leftIcon={
					<RefreshCw
						className={`w-4 h-4 shrink-0 ${
							isRefreshing ? "animate-spin text-[var(--primary-text)]" : "text-current"
						}`}
					/>
				}
			/>
		</div>
	);
};
