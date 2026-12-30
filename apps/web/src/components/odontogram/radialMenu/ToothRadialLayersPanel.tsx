import React from "react";
import {
	getQuadrantForTooth,
	isSupernumeraryToothNumber,
	PRIMARY_TO_PERMANENT_SUCCESSOR_MAP,
	type ToothConcurrentLayer,
} from "@dental/shared";
import { Layers, Plus, X } from "lucide-react";
import { DenteButton, DenteSegmented } from "../../ui";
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
					<Layers className="w-3.5 h-3.5 text-[var(--primary-text)] shrink-0" />
					<span>Слои зуба</span>
				</span>
				<DenteSegmented
					size="sm"
					ariaLabel="Режим наложения диагноза"
					value={layerMode}
					onChange={onLayerModeChange}
					options={[
						{
							value: "stack",
							label: "Добавить слой",
							testId: "radial-layer-mode-stack",
						},
						{
							value: "replace",
							label: "Заменить",
							testId: "radial-layer-mode-replace",
						},
					]}
				/>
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
									<DenteButton
										type="button"
										variant="destructive-ghost"
										size="sm"
										onClick={() => onRemoveLayer(toothNumber, layer.id)}
										aria-label={`Удалить слой ${label}`}
										data-testid={`radial-remove-layer-${layer.id}`}
										leftIcon={<X className="w-4 h-4 shrink-0" />}
									/>
								)}
							</span>
						);
					})}
				</div>
			)}

			{(successorFdi !== undefined || canAddSupernumerary) && (onToggleDualPair || onAddSupernumerary) && (
				<div className="flex items-center gap-1.5 flex-wrap pt-0.5">
					{successorFdi !== undefined && onToggleDualPair && (
						<DenteButton
							type="button"
							variant="secondary"
							size="sm"
							onClick={() => onToggleDualPair(toothNumber, successorFdi)}
							data-testid={`radial-add-dual-pair-${toothNumber}`}
							leftIcon={
								<Plus className="w-4 h-4 text-[var(--primary-text)] shrink-0" />
							}
						>
							Постоянный в пару ({toothNumber}+{successorFdi})
						</DenteButton>
					)}
					{canAddSupernumerary && onAddSupernumerary && (
						<DenteButton
							type="button"
							variant="secondary"
							size="sm"
							onClick={() => onAddSupernumerary(toothNumber, "mesial")}
							data-testid={`radial-add-supernumerary-${toothNumber}`}
							leftIcon={
								<Plus className="w-4 h-4 text-[var(--primary-text)] shrink-0" />
							}
						>
							Сверхкомплектный зуб
						</DenteButton>
					)}
				</div>
			)}
		</div>
	);
};
