import React from "react";
import {
	getQuadrantForTooth,
	isSupernumeraryToothNumber,
	PRIMARY_TO_PERMANENT_SUCCESSOR_MAP,
	type ToothConcurrentLayer,
} from "@dental/shared";
import { Layers, Plus, X } from "lucide-react";
import { TOOTH_STATE_LABELS, type ToothState } from "../ToothChart";

export interface ToothRadialLayersPanelProps {
	readonly toothNumber: number;
	readonly layerMode: "stack" | "replace";
	readonly onLayerModeChange: (mode: "stack" | "replace") => void;
	readonly concurrentLayers?: readonly ToothConcurrentLayer[] | undefined;
	readonly onRemoveLayer?: ((toothNumber: number, layerId: string) => void) | undefined;
	readonly onAddSupernumerary?: ((anchorTooth: number, position?: "mesial" | "distal") => void) | undefined;
	readonly onToggleDualPair?: ((primaryTooth: number, permanentTooth: number) => void) | undefined;
	readonly isMobile?: boolean | undefined;
}

export function resolveNextIso3950ToothNumber(
	anchorTooth: number,
	existingToothNumbers: readonly number[],
): number {
	const existing = new Set(existingToothNumbers);
	const quad = isSupernumeraryToothNumber(anchorTooth) ? 1 : getQuadrantForTooth(anchorTooth);
	const normalizedQuad = quad >= 5 ? quad - 4 : quad;
	const pos = anchorTooth % 10;
	const preferredDigit = pos >= 1 && pos <= 8 ? pos : 1;
	const preferred = normalizedQuad * 100 + 90 + preferredDigit;
	if (!existing.has(preferred)) return preferred;
	for (let d = 1; d <= 8; d++) {
		const cand = normalizedQuad * 100 + 90 + d;
		if (!existing.has(cand)) return cand;
	}
	return preferred;
}

function formatLayerLabel(layer: ToothConcurrentLayer): string {
	const stateKey = layer.state as ToothState;
	return layer.labelRu || TOOTH_STATE_LABELS[stateKey] || layer.state;
}

export const ToothRadialLayersPanel: React.FC<ToothRadialLayersPanelProps> = ({
	toothNumber,
	layerMode,
	onLayerModeChange,
	concurrentLayers = [],
	onRemoveLayer,
	onAddSupernumerary,
	onToggleDualPair,
	isMobile = false,
}) => {
	const successorFdi = PRIMARY_TO_PERMANENT_SUCCESSOR_MAP[toothNumber];
	const canAddSupernumerary = !isSupernumeraryToothNumber(toothNumber);

	return (
		<div
			className="flex flex-col gap-1.5 px-2.5 py-2 rounded-xl bg-[var(--paper-soft)] border border-[var(--line)]"
			data-testid="radial-layers-panel"
		>
			<div className="flex items-center justify-between gap-2 flex-wrap">
				<span className="inline-flex items-center gap-1 text-[11px] font-semibold text-[var(--ink-muted)]">
					<Layers className="w-3.5 h-3.5 text-[var(--primary)] shrink-0" />
					<span>Слои зуба</span>
				</span>
				<div
					role="tablist"
					aria-label="Режим наложения диагноза"
					className="inline-flex items-center p-0.5 rounded-lg bg-[var(--paper)] border border-[var(--line)]"
				>
					<button
						type="button"
						role="tab"
						aria-selected={layerMode === "stack"}
						data-testid="radial-layer-mode-stack"
						onClick={() => onLayerModeChange("stack")}
						className={`px-2 py-0.5 rounded-md text-[11px] font-medium transition-colors cursor-pointer ${
							isMobile ? "min-h-[36px]" : "min-h-[24px]"
						} ${
							layerMode === "stack"
								? "bg-[var(--primary)] text-white shadow-2xs"
								: "text-[var(--ink-muted)] hover:text-[var(--ink)]"
						}`}
					>
						Добавить слой
					</button>
					<button
						type="button"
						role="tab"
						aria-selected={layerMode === "replace"}
						data-testid="radial-layer-mode-replace"
						onClick={() => onLayerModeChange("replace")}
						className={`px-2 py-0.5 rounded-md text-[11px] font-medium transition-colors cursor-pointer ${
							isMobile ? "min-h-[36px]" : "min-h-[24px]"
						} ${
							layerMode === "replace"
								? "bg-[var(--primary)] text-white shadow-2xs"
								: "text-[var(--ink-muted)] hover:text-[var(--ink)]"
						}`}
					>
						Заменить
					</button>
				</div>
			</div>

			{concurrentLayers.length > 0 && (
				<div
					className="flex items-center gap-1.5 flex-wrap"
					data-testid="radial-active-layers-list"
				>
					{concurrentLayers.map((layer) => {
						const label = formatLayerLabel(layer);
						const surfText = layer.surfaces && layer.surfaces.length > 0 ? ` (${layer.surfaces.join("")})` : "";
						return (
							<span
								key={layer.id}
								data-testid={`radial-layer-chip-${layer.id}`}
								className="inline-flex items-center gap-1 pl-2 pr-1 py-0.5 rounded-lg bg-[var(--paper)] border border-[var(--line)] text-[11px] font-medium text-[var(--ink)]"
							>
								{layer.colorHex && (
									<span
										className="w-2 h-2 rounded-full shrink-0 border border-black/15"
										style={{ backgroundColor: layer.colorHex }}
										aria-hidden="true"
									/>
								)}
								<span>{label}{surfText}</span>
								{onRemoveLayer && (
									<button
										type="button"
										onClick={() => onRemoveLayer(toothNumber, layer.id)}
										aria-label={`Удалить слой ${label}`}
										data-testid={`radial-remove-layer-${layer.id}`}
										className={`!bg-transparent !border-0 !p-0 inline-flex items-center justify-center rounded-md text-[var(--ink-muted)] hover:!text-rose-500 hover:!bg-rose-500/10 cursor-pointer transition-colors ${
											isMobile ? "w-7 h-7" : "w-5 h-5"
										}`}
									>
										<X className="w-3 h-3" />
									</button>
								)}
							</span>
						);
					})}
				</div>
			)}

			{(successorFdi !== undefined || canAddSupernumerary) && (onToggleDualPair || onAddSupernumerary) && (
				<div className="flex items-center gap-1.5 flex-wrap pt-0.5">
					{successorFdi !== undefined && onToggleDualPair && (
						<button
							type="button"
							onClick={() => onToggleDualPair(toothNumber, successorFdi)}
							data-testid={`radial-add-dual-pair-${toothNumber}`}
							className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-lg bg-[var(--paper)] border border-[var(--line)] text-[11px] font-medium text-[var(--ink)] hover:border-[var(--primary)] cursor-pointer transition-colors ${
								isMobile ? "min-h-[38px]" : "min-h-[26px]"
							}`}
						>
							<Plus className="w-3 h-3 text-[var(--primary)] shrink-0" />
							<span>Постоянный в пару ({toothNumber}+{successorFdi})</span>
						</button>
					)}
					{canAddSupernumerary && onAddSupernumerary && (
						<button
							type="button"
							onClick={() => onAddSupernumerary(toothNumber, "mesial")}
							data-testid={`radial-add-supernumerary-${toothNumber}`}
							className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-lg bg-[var(--paper)] border border-[var(--line)] text-[11px] font-medium text-[var(--ink)] hover:border-[var(--primary)] cursor-pointer transition-colors ${
								isMobile ? "min-h-[38px]" : "min-h-[26px]"
							}`}
						>
							<Plus className="w-3 h-3 text-[var(--primary)] shrink-0" />
							<span>Сверхкомплектный зуб</span>
						</button>
					)}
				</div>
			)}
		</div>
	);
};
