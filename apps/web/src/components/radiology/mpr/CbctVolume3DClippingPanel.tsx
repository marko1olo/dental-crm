/**
 * DENTE CRM — CBCT 3D Volume Clipping Box Panel
 * Standards: Vatech Ez3D-i / Planmeca Romexis 6.x
 *
 * Provides anatomical clipping planes for maxillofacial skull volume:
 * - Cervical spine clipping (Z-min)
 * - Occipital bone clipping (Y-max)
 * - Coronal facial resection (X-max)
 */

import React from "react";
import { Scissors } from "lucide-react";
import type { Volume3DClippingBox } from "./cbctVolume3DMath";
import { DenteButton, DenteSlider } from "../../ui";

export interface CbctVolume3DClippingPanelProps {
	readonly clipping: Volume3DClippingBox;
	readonly onClipChange: (axis: "xMin" | "xMax" | "yMin" | "yMax" | "zMin" | "zMax", val: number) => void;
	readonly onResetClipping: () => void;
	readonly onQuickClipSpine: () => void;
	readonly onQuickClipOcciput: () => void;
	readonly onStartInteraction?: () => void;
	readonly onEndInteraction?: () => void;
}

export const CbctVolume3DClippingPanel: React.FC<CbctVolume3DClippingPanelProps> = ({
	clipping,
	onClipChange,
	onResetClipping,
	onQuickClipSpine,
	onQuickClipOcciput,
	onStartInteraction,
	onEndInteraction,
}) => {
	return (
		<div
			className="absolute top-12 right-2 z-30 bg-[var(--paper-strong)]/95 backdrop-blur-md p-2.5 rounded-xl border border-[var(--line)] shadow-xl text-[11px] w-64 flex flex-col gap-2.5 select-none pointer-events-auto"
			data-testid="cbct-clipping-box-panel"
		>
			<div className="flex items-center justify-between pb-1 border-b border-[var(--line)]">
				<span className="font-semibold text-[var(--ink)] flex items-center gap-1 text-[11px]">
					<Scissors className="w-3 h-3 text-[var(--palette-teal-200)]" />
					Отсечение 3D черепа
				</span>
				<DenteButton
					type="button"
					variant="ghost"
					size="sm"
					onClick={onResetClipping}
					title="Сбросить все срезы черепа"
					className="h-auto px-1 py-0 text-[10px] text-[var(--ink-muted)] hover:text-[var(--palette-teal-200)] underline"
					data-testid="cbct-btn-reset-clipping"
				>
					Сброс срезов
				</DenteButton>
			</div>

			{/* Quick Preset Buttons */}
			<div className="flex items-center gap-1.5">
				<DenteButton
					type="button"
					variant="ghost"
					size="sm"
					onClick={onQuickClipSpine}
					title="Срез позвонков: срез шейного отдела позвоночника"
					className={`flex-1 h-auto px-1.5 py-1 rounded-md text-[10px] font-medium border text-center ${
						clipping.clipMin[2] >= 0.2
							? "bg-[rgba(94,234,212,0.16)] text-[var(--palette-teal-200)] border-[rgba(94,234,212,0.55)] font-semibold"
							: "bg-[var(--paper-soft)] text-[var(--ink-muted)] border-[var(--line)] hover:bg-[var(--paper)] hover:text-[var(--ink)]"
					}`}
					data-testid="cbct-btn-clip-spine"
				>
					Срез позвонков
				</DenteButton>
				<DenteButton
					type="button"
					variant="ghost"
					size="sm"
					onClick={onQuickClipOcciput}
					title="Срез затылка: отсечение затылочной кости"
					className={`flex-1 h-auto px-1.5 py-1 rounded-md text-[10px] font-medium border text-center ${
						clipping.clipMax[1] <= 0.8
							? "bg-[rgba(94,234,212,0.16)] text-[var(--palette-teal-200)] border-[rgba(94,234,212,0.55)] font-semibold"
							: "bg-[var(--paper-soft)] text-[var(--ink-muted)] border-[var(--line)] hover:bg-[var(--paper)] hover:text-[var(--ink)]"
					}`}
					data-testid="cbct-btn-clip-occiput"
				>
					Срез затылка
				</DenteButton>
			</div>

			<div
				onPointerDown={onStartInteraction}
				onPointerUp={onEndInteraction}
			>
				<DenteSlider
					label="Срез позвонков (Z-min)"
					min={0}
					max={70}
					step={1}
					value={Math.round(clipping.clipMin[2] * 100)}
					unit="%"
					onChange={(val) => onClipChange("zMin", val * 0.01)}
					testId="cbct-clip-slider-z-min"
					ariaLabel="Срез позвонков (Z-min)"
				/>
			</div>

			<div
				onPointerDown={onStartInteraction}
				onPointerUp={onEndInteraction}
			>
				<DenteSlider
					label="Срез затылка (Y-max)"
					min={30}
					max={100}
					step={1}
					value={Math.round(clipping.clipMax[1] * 100)}
					unit="%"
					onChange={(val) => onClipChange("yMax", val * 0.01)}
					testId="cbct-clip-slider-y-max"
					ariaLabel="Срез затылка (Y-max)"
				/>
			</div>

			<div
				onPointerDown={onStartInteraction}
				onPointerUp={onEndInteraction}
			>
				<DenteSlider
					label="Корональный срез (X)"
					min={20}
					max={100}
					step={1}
					value={Math.round(clipping.clipMax[0] * 100)}
					unit="%"
					onChange={(val) => onClipChange("xMax", val * 0.01)}
					testId="cbct-clip-slider-x"
					ariaLabel="Корональный срез (X)"
				/>
			</div>
		</div>
	);
};

export default CbctVolume3DClippingPanel;
