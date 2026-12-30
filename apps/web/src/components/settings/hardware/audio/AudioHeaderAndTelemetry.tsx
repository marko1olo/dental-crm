import React from "react";
import { Mic, Volume2 } from "lucide-react";

interface AudioHeaderAndTelemetryProps {
	readonly soundEnabled?: boolean | undefined;
	readonly volume?: number | undefined;
}

export const AudioHeaderAndTelemetry: React.FC<AudioHeaderAndTelemetryProps> = ({
	soundEnabled,
	volume,
}) => {
	const hasLiveState = soundEnabled !== undefined;
	const statusLabel = !soundEnabled
		? "Звук выключен"
		: `Громкость ${Math.round((volume ?? 0) * 100)}%`;

	return (
		<div className="flex items-center justify-between flex-wrap gap-3 pb-3 border-b border-[var(--line)]">
			<div className="flex items-center gap-3">
				<div className="w-9 h-9 rounded-xl bg-[var(--teal-surface)] text-[var(--teal-text)] flex items-center justify-center shrink-0">
					<Mic size={18} />
				</div>
				<div>
					<h3 className="text-sm font-bold text-[var(--ink)] m-0">Звуковые сигналы клиники</h3>
					<p className="text-xs text-[var(--muted)] m-0">
						Короткие встроенные сигналы для сканера, кассы, автосохранения и стоп-факторов
					</p>
				</div>
			</div>
			{hasLiveState ? (
				<span
					className="inline-flex items-center gap-1.5 text-xs font-medium px-2.5 py-1 rounded-full bg-[var(--paper)] text-[var(--ink)] border border-[var(--line)] shrink-0"
					data-testid="hw-audio-live-status"
				>
					<Volume2 size={13} className={soundEnabled ? "text-[var(--teal-text)]" : "text-[var(--muted)]"} />
					{statusLabel}
				</span>
			) : null}
		</div>
	);
};
