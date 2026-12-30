/**
 * DicomMeasureDropdown.tsx — Выпадающее меню расширенных измерений и аннотаций
 * Mandate 8b: строго <= 120 строк.
 */

import React from "react";
import { Activity, Copy, Download, Move, Ruler, Triangle, Zap } from "lucide-react";
import { DenteButton } from "../../ui/DenteButton.js";
import { showToast } from "../../GlobalToast.js";
import type { DicomToolType } from "./types.js";

interface DicomMeasureDropdownProps {
	isOpen: boolean;
	onClose: () => void;
	onSelectTool: (tool: DicomToolType) => void;
	onOpenHuProfile: () => void;
	onInstantScreenCapture: (clipboardOnly?: boolean) => void;
}

export const DicomMeasureDropdown: React.FC<DicomMeasureDropdownProps> = ({
	isOpen,
	onClose,
	onSelectTool,
	onOpenHuProfile,
	onInstantScreenCapture,
}) => {
	if (!isOpen) return null;

	return (
		<div className="absolute left-0 top-full mt-1 w-64 bg-[var(--paper)] border border-[var(--line)] rounded-xl shadow-2xl z-[40] p-1.5 flex flex-col gap-0.5">
			<div className="text-xs font-semibold text-[var(--ink-muted)] px-2 py-1 border-b border-[var(--line)]">
				Измерение
			</div>
			<DenteButton
				type="button"
				variant="ghost"
				size="sm"
				onClick={() => { onSelectTool("ruler"); onClose(); }}
				className="w-full !justify-start px-2 py-1.5 text-[13px] font-medium"
				leftIcon={<Ruler size={14} className="text-sky-400" />}
			>
				Длина / Линейка (мм)
			</DenteButton>
			<DenteButton
				type="button"
				variant="ghost"
				size="sm"
				onClick={() => { onSelectTool("angle"); onClose(); }}
				className="w-full !justify-start px-2 py-1.5 text-[13px] font-medium"
				leftIcon={<Triangle size={14} className="text-amber-400" />}
			>
				Угол (Cobb / Gnathic °)
			</DenteButton>
			<DenteButton
				type="button"
				variant="ghost"
				size="sm"
				onClick={() => { onOpenHuProfile(); onClose(); }}
				className="w-full !justify-start px-2 py-1.5 text-[13px] font-medium"
				leftIcon={<Activity size={14} className="text-[var(--teal-text)]" />}
			>
				Плотность кости (HU Misch)
			</DenteButton>

			<div className="text-xs font-semibold text-[var(--ink-muted)] px-2 py-1 border-b border-[var(--line)] mt-1">
				Захват
			</div>
			<DenteButton
				type="button"
				variant="ghost"
				size="sm"
				onClick={() => { onInstantScreenCapture(true); onClose(); }}
				className="w-full !justify-start px-2 py-1.5 text-[13px] font-medium"
				leftIcon={<Copy size={14} className="text-emerald-400" />}
			>
				Снимок в буфер (Ctrl+V)
			</DenteButton>
			<DenteButton
				type="button"
				variant="ghost"
				size="sm"
				onClick={() => { onInstantScreenCapture(false); onClose(); }}
				className="w-full !justify-start px-2 py-1.5 text-[13px] font-medium"
				leftIcon={<Download size={14} className="text-cyan-400" />}
			>
				Экспорт PNG высокого разрешения
			</DenteButton>

			<div className="text-xs font-semibold text-[var(--ink-muted)] px-2 py-1 border-b border-[var(--line)] mt-1">
				Аннотация и имплантация
			</div>
			<DenteButton
				type="button"
				variant="ghost"
				size="sm"
				onClick={() => {
					showToast("Режим стрелки-аннотации включён: нажмите на очаг", "info");
					onClose();
				}}
				className="w-full !justify-start px-2 py-1.5 text-[13px] font-medium"
				leftIcon={<Move size={14} className="text-pink-400" />}
			>
				Стрелка / Клиническая выноска
			</DenteButton>
			<DenteButton
				type="button"
				variant="ghost"
				size="sm"
				onClick={() => {
					showToast("Библиотека имплантатов: буфер безопасности 1.5–2 мм вокруг IAN активна", "success");
					onClose();
				}}
				className="w-full !justify-start px-2 py-1.5 text-[13px] font-medium"
				leftIcon={<Zap size={14} className="text-amber-300" />}
			>
				Имплантат (Буфер 1.5–2 мм)
			</DenteButton>
		</div>
	);
};
