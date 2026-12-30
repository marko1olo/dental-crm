import React from "react";
import { Sparkles, Vibrate, Volume2, VolumeX } from "lucide-react";
import { DenteCheckbox, DenteSlider } from "../../../ui";
import type { ProceduralSignalEvent, ProceduralSignalType } from "../../../../services/audio/clinicalProceduralAudio.js";
import { SIGNAL_LABELS } from "./audioConstants.js";

interface Props {
	soundEnabled: boolean;
	volume: number;
	hapticsEnabled: boolean;
	lastSignal: ProceduralSignalEvent | null;
	activeSignal: ProceduralSignalType | null;
	onToggleSound: (enabled: boolean) => void;
	onVolumeChange: (volume: number) => void;
	onToggleHaptics: (enabled: boolean) => void;
}

export const AudioControlsCard: React.FC<Props> = ({
	soundEnabled,
	volume,
	hapticsEnabled,
	lastSignal,
	activeSignal,
	onToggleSound,
	onVolumeChange,
	onToggleHaptics,
}) => {
	const activeInfo = activeSignal ? SIGNAL_LABELS[activeSignal] : null;
	const lastInfo = lastSignal ? SIGNAL_LABELS[lastSignal.signal] : null;

	return (
		<div className="p-4 rounded-xl bg-[var(--paper)] border border-[var(--line)] space-y-4">
			<div className="flex items-center justify-between flex-wrap gap-4">
				<div className="flex items-center gap-4 flex-wrap">
					<DenteCheckbox
						checked={soundEnabled}
						onCheckedChange={onToggleSound}
						data-testid="hw-audio-sound-enabled-toggle"
						label={
							<span className="inline-flex items-center gap-1.5">
								{soundEnabled ? (
									<Volume2 size={16} className="text-[var(--teal-text)]" />
								) : (
									<VolumeX size={16} className="text-[var(--muted)]" />
								)}
								<span className="text-xs font-bold text-[var(--ink)]">Звуковые сигналы интерфейса</span>
							</span>
						}
					/>

					<DenteCheckbox
						checked={hapticsEnabled}
						onCheckedChange={onToggleHaptics}
						data-testid="hw-audio-haptics-enabled-toggle"
						label={
							<span className="inline-flex items-center gap-1.5">
								<Vibrate size={16} className="text-amber-500" />
								<span className="text-xs font-bold text-[var(--ink)]">Тактильная вибрация</span>
							</span>
						}
					/>
				</div>

				<div className="flex items-center gap-3 min-w-[200px]">
					<span className="text-xs text-[var(--muted)] shrink-0">Громкость:</span>
					<DenteSlider
						min={0}
						max={1}
						step={0.05}
						value={volume}
						disabled={!soundEnabled}
						onChange={onVolumeChange}
						showValueBadge={false}
						ariaLabel="Громкость звуковых сигналов"
						testId="hw-audio-volume-slider"
						className="w-full"
					/>
					<span className="text-xs font-mono font-bold text-[var(--ink)] w-9 text-right shrink-0">
						{Math.round(volume * 100)}%
					</span>
				</div>
			</div>

			<div
				className={`p-2.5 rounded-lg border transition-all flex items-center justify-between gap-3 ${
					activeSignal
						? "bg-teal-50 dark:bg-teal-950/40 border-teal-400 text-teal-900 dark:text-teal-200"
						: "bg-[var(--paper-soft)] border-[var(--line)] text-[var(--muted)]"
				}`}
				data-testid="hw-audio-live-monitor"
			>
				<div className="flex items-center gap-2 min-w-0">
					<Sparkles size={15} className={activeSignal ? "text-[var(--teal-text)] animate-spin" : "text-[var(--muted)]"} />
					<span className="text-xs font-medium break-words">
						{activeInfo
							? `Звучит сигнал: ${activeInfo.title}`
							: lastInfo
								? `Последний сигнал: ${lastInfo.title} (${new Date(lastSignal?.timestamp || 0).toLocaleTimeString()})`
								: soundEnabled
									? "Сигналы включены, событий пока нет"
									: "Звуковые сигналы выключены"}
					</span>
				</div>
				<div className="flex items-center gap-1 shrink-0">
					<span className={`w-2 h-2 rounded-full ${activeSignal ? "bg-[var(--teal)] animate-ping" : "bg-slate-300 dark:bg-slate-700"}`} />
					<span className="text-[11px] font-mono">{activeSignal ? "Идёт сигнал" : "Ожидание"}</span>
				</div>
			</div>
		</div>
	);
};
