/**
 * CbctLesionVolumeCard.tsx — Compact collapsible 3D periapical lesion volume card
 * mounted in CBCT endo sidebar. Collapsed by default for zero first-layer noise.
 * Resets cleanly whenever `patientId` or `volume?.id` changes.
 */

import React, { useEffect, useState } from "react";
import { ChevronDown, Ruler, Trash2 } from "lucide-react";
import { DenteButton } from "../../ui";
import type { CbctVoxelVolume, Point3D } from "../cbctMprMath";
import {
	segmentLesionAtWorldMm,
	type LesionSegmentationResult,
} from "./cbctLesionVolume3D";

export interface CbctLesionVolumeCardProps {
	readonly volume: CbctVoxelVolume | null;
	readonly crosshairMm?: Point3D | null | undefined;
	readonly patientId?: string | null | undefined;
	readonly result?: LesionSegmentationResult | null | undefined;
	readonly onChangeResult?: ((next: LesionSegmentationResult | null) => void) | undefined;
}

function formatRuFixed(value: number, digits: number): string {
	const safe = Object.is(value, -0) ? 0 : value;
	return safe.toFixed(digits).replace(".", ",");
}

export const CbctLesionVolumeCard: React.FC<CbctLesionVolumeCardProps> = ({
	volume,
	crosshairMm,
	patientId,
	result: controlledResult,
	onChangeResult,
}) => {
	const [internalResult, setInternalResult] = useState<LesionSegmentationResult | null>(null);
	const isControlled = controlledResult !== undefined && onChangeResult !== undefined;
	const result = isControlled ? controlledResult : internalResult;
	const setResult = (next: LesionSegmentationResult | null) => {
		if (onChangeResult) onChangeResult(next);
		if (!isControlled) setInternalResult(next);
	};
	const volumeKey = volume?.id ?? "";
	const prevScopeKeyRef = React.useRef(`${patientId ?? ""}|${volumeKey}`);

	useEffect(() => {
		const nextScopeKey = `${patientId ?? ""}|${volumeKey}`;
		if (prevScopeKeyRef.current !== nextScopeKey) {
			prevScopeKeyRef.current = nextScopeKey;
			if (onChangeResult) onChangeResult(null);
			setInternalResult(null);
		}
	}, [patientId, volumeKey, onChangeResult]);

	const handleMeasure = () => {
		const target = crosshairMm ?? { x: 0, y: 0, z: 0 };
		setResult(segmentLesionAtWorldMm(volume, target));
	};

	return (
		<details
			className="group rounded-lg border border-[var(--line)] bg-[var(--paper)] overflow-hidden"
			data-testid="cbct-lesion-volume-card"
		>
			<summary className="flex items-center justify-between px-2.5 py-2 max-md:min-h-[44px] cursor-pointer select-none bg-[var(--paper-soft)]/70 hover:bg-[var(--paper-soft)] text-xs font-medium text-[var(--ink)] list-none">
				<span className="inline-flex items-center gap-1.5 min-w-0">
					<Ruler className="w-3.5 h-3.5 text-[var(--palette-teal-200)] shrink-0" />
					<span className="truncate">Объём очага</span>
				</span>
				<ChevronDown className="w-3.5 h-3.5 text-[var(--ink-muted)] group-open:rotate-180 transition-transform shrink-0" />
			</summary>

			<div className="p-2.5 border-t border-[var(--line)] flex flex-col gap-2 text-xs">
				<p className="m-0 text-[11px] text-[var(--ink-muted)] leading-snug">
					Наведите перекрестие в центр тёмного участка у апекса и запустите расчёт объёма.
				</p>

				<div className="flex items-center gap-1.5">
					<DenteButton
						type="button"
						variant="secondary"
						size="sm"
						onClick={handleMeasure}
						className="flex-1 h-8 max-md:min-h-[44px] text-xs"
						data-testid="cbct-lesion-measure-btn"
					>
						<span>Измерить объём очага</span>
					</DenteButton>
					{result && (
						<DenteButton
							type="button"
							variant="ghost"
							size="sm"
							onClick={() => setResult(null)}
							className="h-8 max-md:min-h-[44px] px-2 text-xs shrink-0"
							aria-label="Очистить результат расчёта объёма очага"
							data-testid="cbct-lesion-clear-btn"
							leftIcon={<Trash2 className="w-3.5 h-3.5 shrink-0 text-current" />}
						/>
					)}
				</div>

				{result && !result.ok && (
					<div
						className="rounded-lg border border-[var(--warning-line)] bg-[var(--warning-soft)] px-2.5 py-2 text-[11px] text-[var(--warning-ink)] leading-snug"
						role="status"
						data-testid="cbct-lesion-error"
					>
						{result.reasonRu}
					</div>
				)}

				{result && result.ok && (
					<div
						className="rounded-lg border border-[var(--line)] bg-[var(--paper-soft)] p-2.5 flex flex-col gap-1.5 text-[11px]"
						data-testid="cbct-lesion-result"
					>
						<div className="flex items-baseline justify-between gap-2">
							<span className="text-[var(--ink-muted)]">Объём</span>
							<span className="font-mono font-semibold text-[var(--ink)] tabular-nums text-right">
								{formatRuFixed(result.volumeMm3, 1)} мм³ ({formatRuFixed(result.volumeCm3, 3)} см³)
							</span>
						</div>
						<div className="flex items-baseline justify-between gap-2">
							<span className="text-[var(--ink-muted)]">Экв. диаметр</span>
							<span className="font-mono text-[var(--ink)] tabular-nums text-right">
								Ø {formatRuFixed(result.equivalentDiameterMm, 1)} мм
							</span>
						</div>
						{result.orientedSizesMm && (
							<div
								className="flex items-baseline justify-between gap-2"
								data-testid="cbct-lesion-oriented-sizes"
							>
								<span className="text-[var(--ink-muted)]">Размеры по осям</span>
								<span className="font-mono text-[var(--ink)] tabular-nums text-right">
									{formatRuFixed(result.orientedSizesMm[0], 1)} × {formatRuFixed(result.orientedSizesMm[1], 1)} × {formatRuFixed(result.orientedSizesMm[2], 1)} мм
								</span>
							</div>
						)}
						<div className="flex items-baseline justify-between gap-2">
							<span className="text-[var(--ink-muted)]">Средняя плотность</span>
							<span className="font-mono text-[var(--ink)] tabular-nums text-right">
								{result.meanHU} HU
							</span>
						</div>
						<div className="text-[11px] text-[var(--ink)] pt-1 border-t border-[var(--line)] break-words">
							{result.classificationLabel}
						</div>
						{result.warningRu && (
							<div
								className="rounded border border-[var(--warning-line)] bg-[var(--warning-soft)] px-2 py-1 text-[11px] text-[var(--warning-ink)] leading-snug"
								role="status"
								data-testid="cbct-lesion-warning"
							>
								{result.warningRu}
							</div>
						)}
					</div>
				)}
			</div>
		</details>
	);
};
