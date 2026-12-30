import { Timer } from "lucide-react";
import React from "react";
import { DenteButton } from "../../../ui";

interface ClinicSlotAndSanitaryBlockProps {
	currentDuration: number;
	currentBuffer: number;
	onApplyDuration: (mins: number) => void;
	onApplyBuffer: (mins: number) => void;
}

const DURATION_PRESETS = [15, 30, 45, 60] as const;
const BUFFER_PRESETS = [
	{ val: 0, label: "Без буфера (0 мин)" },
	{ val: 10, label: "10 мин" },
	{ val: 15, label: "15 мин" },
] as const;

export function ClinicSlotAndSanitaryBlock({
	currentDuration,
	currentBuffer,
	onApplyDuration,
	onApplyBuffer,
}: ClinicSlotAndSanitaryBlockProps) {
	return (
		<div className="pt-3 border-t border-[var(--line)] grid grid-cols-1 sm:grid-cols-2 gap-4">
			<div className="space-y-1.5">
				<div className="flex items-center justify-between">
					<span className="text-xs font-bold text-[var(--ink)] flex items-center gap-1">
						<Timer size={14} className="text-[var(--primary-text)]" />
						Длительность визита по умолчанию:
					</span>
					<span className="text-xs font-mono font-bold text-[var(--primary-text)]">
						{currentDuration} мин
					</span>
				</div>
				<div className="flex flex-wrap items-center gap-1.5">
					{DURATION_PRESETS.map((mins) => (
						<DenteButton
							key={mins}
							type="button"
							size="sm"
							variant="secondary"
							aria-pressed={currentDuration === mins}
							onClick={() => onApplyDuration(mins)}
							className={`flex-1 min-w-[74px] text-xs font-semibold ${currentDuration === mins ? "border-[var(--primary)] bg-[var(--primary-soft)] text-[var(--primary-text)] hover:bg-[var(--primary-soft)]" : "text-[var(--ink-muted)]"}`}
						>
							{mins} мин
						</DenteButton>
					))}
				</div>
				<p className="text-[11px] text-[var(--ink-muted)] m-0">
					Базовый слот в расписании при создании новой записи пациента
				</p>
			</div>

			<div className="space-y-1.5">
				<div className="flex items-center justify-between">
					<span className="text-xs font-bold text-[var(--ink)] flex items-center gap-1">
						<Timer size={14} className="text-[var(--primary-text)]" />
						Технологический интервал между приёмами:
					</span>
					<span className="text-xs font-mono font-bold text-[var(--primary-text)]">
						{currentBuffer > 0 ? `+${currentBuffer} мин` : "0 мин"}
					</span>
				</div>
				<div className="flex flex-wrap items-center gap-1.5">
					{BUFFER_PRESETS.map((item) => (
						<DenteButton
							key={item.val}
							type="button"
							size="sm"
							multiline={true}
							variant="secondary"
							aria-pressed={currentBuffer === item.val}
							onClick={() => onApplyBuffer(item.val)}
							className={`flex-1 min-w-[84px] text-xs font-semibold justify-center text-center ${currentBuffer === item.val ? "border-[var(--primary)] bg-[var(--primary-soft)] text-[var(--primary-text)] hover:bg-[var(--primary-soft)]" : "text-[var(--ink-muted)]"}`}
						>
							{item.label}
						</DenteButton>
					))}
				</div>
				<p className="text-[11px] text-[var(--ink-muted)] m-0">
					Пауза между визитами — администратор всё равно сможет записать пациента вплотную.
				</p>
			</div>
		</div>
	);
}
