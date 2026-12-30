import React, { useMemo } from "react";
import { Minus, Plus } from "lucide-react";
import { DenteButton, DenteSegmented, DenteSelect } from "../../../ui";
import {
	PANO_CROSS_COUNT_PRESETS,
	PANO_CROSS_OFFSET_STEP_MM,
	PANO_CROSS_STEP_PRESETS_MM,
	PANO_CROSS_THICK_PRESETS_MM,
	PANO_CROSS_WIDTH_PRESETS_MM,
	clampCrossSectionOffsetMm,
	formatArcPositionRu,
	type PanoCrossSectionSeriesConfig,
} from "./cbctCrossSectionSeriesMath";

const STEP_OPTIONS = PANO_CROSS_STEP_PRESETS_MM.map((step) => ({
	value: String(step),
	label: `${step} мм`,
	title: `Шаг между соседними срезами: ${step} мм`,
	testId: `cbct-pano-panel-step-${step}`,
}));

const COUNT_OPTIONS = PANO_CROSS_COUNT_PRESETS.map((count) => ({
	value: String(count),
	label: `${count} срезов`,
}));

const THICK_OPTIONS = PANO_CROSS_THICK_PRESETS_MM.map((thick) => ({
	value: String(thick),
	label: thick === 0 ? "Тонкий (0 мм)" : `Толщина ${thick} мм`,
}));

const WIDTH_OPTIONS = PANO_CROSS_WIDTH_PRESETS_MM.map((width) => ({
	value: String(width),
	label: `Ширина ${width} мм`,
}));

function formatSignedMmRu(value: number): string {
	const safe = Math.abs(value) < 0.05 ? 0 : value;
	return `${safe > 0 ? "+" : ""}${safe.toFixed(1).replace(".", ",")} мм`;
}

export interface CbctPanoramicCurveSlicesTabProps {
	readonly config: PanoCrossSectionSeriesConfig;
	readonly onChangeConfig: (next: PanoCrossSectionSeriesConfig) => void;
	readonly arcPositionsMm: readonly number[];
}

export const CbctPanoramicCurveSlicesTab: React.FC<CbctPanoramicCurveSlicesTabProps> = ({
	config,
	onChangeConfig,
	arcPositionsMm,
}) => {
	const widthOptions = useMemo(() => {
		const raw = String(config.crossWidthMm);
		if (WIDTH_OPTIONS.some((o) => o.value === raw)) return WIDTH_OPTIONS;
		if (!Number.isFinite(config.crossWidthMm) || config.crossWidthMm <= 0) return WIDTH_OPTIONS;
		return [...WIDTH_OPTIONS, { value: raw, label: `Ширина ${config.crossWidthMm} мм` }].sort(
			(a, b) => Number(a.value) - Number(b.value),
		);
	}, [config.crossWidthMm]);

	const centerPosIndex = Math.floor((arcPositionsMm.length - 1) / 2);

	return (
		<section className="p-2.5 flex flex-col gap-2.5" data-testid="cbct-pano-slices-panel">
			<div className="flex flex-col gap-1">
				<span className="text-xs font-medium text-[var(--ink-2)]">Шаг срезов</span>
				<DenteSegmented
					size="sm"
					fullWidth
					ariaLabel="Шаг между поперечными срезами"
					value={String(config.crossStepMm)}
					onChange={(raw) => {
						const parsed = Number(raw);
						if (!Number.isFinite(parsed) || parsed <= 0) return;
						onChangeConfig({ ...config, crossStepMm: parsed });
					}}
					options={STEP_OPTIONS}
				/>
			</div>
			<div className="flex flex-col gap-1">
				<span className="text-xs font-medium text-[var(--ink-2)]">Число срезов</span>
				<DenteSelect
					ariaLabel="Число поперечных срезов"
					testId="cbct-pano-panel-count-select"
					value={String(config.crossCount)}
					onChange={(raw) => {
						const parsed = Number(raw);
						if (!Number.isFinite(parsed) || parsed < 1) return;
						onChangeConfig({ ...config, crossCount: Math.floor(parsed) });
					}}
					options={COUNT_OPTIONS}
				/>
			</div>
			<div className="flex flex-col gap-1">
				<span className="text-xs font-medium text-[var(--ink-2)]">Толщина среза</span>
				<DenteSelect
					ariaLabel="Толщина поперечного среза"
					testId="cbct-pano-panel-thick-select"
					value={String(config.crossThickMm)}
					onChange={(raw) => {
						const parsed = Number(raw);
						if (!Number.isFinite(parsed) || parsed < 0) return;
						onChangeConfig({ ...config, crossThickMm: parsed });
					}}
					options={THICK_OPTIONS}
				/>
			</div>
			<div className="flex flex-col gap-1">
				<span className="text-xs font-medium text-[var(--ink-2)]">Ширина окна</span>
				<DenteSelect
					ariaLabel="Ширина окна поперечного среза"
					testId="cbct-pano-panel-width-select"
					value={String(config.crossWidthMm)}
					onChange={(raw) => {
						const parsed = Number(raw);
						if (!Number.isFinite(parsed) || parsed <= 0) return;
						onChangeConfig({ ...config, crossWidthMm: parsed });
					}}
					options={widthOptions}
				/>
			</div>
			<div className="flex flex-col gap-1">
				<span className="text-xs font-medium text-[var(--ink-2)]">Смещение дуги</span>
				<div
					className="inline-flex items-center justify-between gap-1 rounded-lg border border-[var(--line)] bg-[var(--paper-soft)] p-0.5"
					role="group"
					aria-label="Смещение дуги"
				>
					<DenteButton
						type="button"
						variant="ghost"
						size="sm"
						aria-label="Сместить дугу назад"
						onClick={() =>
							onChangeConfig({
								...config,
								offsetMm: clampCrossSectionOffsetMm(config.offsetMm - PANO_CROSS_OFFSET_STEP_MM),
							})
						}
						className="h-7 min-h-[28px] w-7 min-w-[28px] px-0 max-md:h-11 max-md:min-h-[44px] max-md:w-11 max-md:min-w-[44px]"
						leftIcon={<Minus className="w-3.5 h-3.5 shrink-0" />}
					/>
					<DenteButton
						type="button"
						variant="ghost"
						size="sm"
						aria-label="Сбросить смещение дуги"
						onClick={() => onChangeConfig({ ...config, offsetMm: 0 })}
						className="flex-1 h-7 min-h-[28px] max-md:h-11 max-md:min-h-[44px] font-mono tabular-nums text-xs text-[var(--ink)]"
					>
						{formatSignedMmRu(config.offsetMm)}
					</DenteButton>
					<DenteButton
						type="button"
						variant="ghost"
						size="sm"
						aria-label="Сместить дугу вперёд"
						onClick={() =>
							onChangeConfig({
								...config,
								offsetMm: clampCrossSectionOffsetMm(config.offsetMm + PANO_CROSS_OFFSET_STEP_MM),
							})
						}
						className="h-7 min-h-[28px] w-7 min-w-[28px] px-0 max-md:h-11 max-md:min-h-[44px] max-md:w-11 max-md:min-w-[44px]"
						leftIcon={<Plus className="w-3.5 h-3.5 shrink-0" />}
					/>
				</div>
			</div>
			<div className="flex flex-col gap-1" data-testid="cbct-pano-panel-positions">
				<span className="text-xs font-medium text-[var(--ink-2)]">Позиции, мм</span>
				{arcPositionsMm.length > 0 ? (
					<div className="flex flex-wrap gap-1 font-mono tabular-nums text-[11px]">
						{arcPositionsMm.map((pos, idx) => (
							<span
								key={`${idx}-${pos}`}
								className={[
									"px-1.5 py-0.5 rounded border",
									idx === centerPosIndex
										? "bg-[rgba(94,234,212,0.16)] text-[var(--palette-teal-200)] border-[rgba(94,234,212,0.45)] font-semibold"
										: "bg-[var(--paper-soft)] text-[var(--ink-muted)] border-[var(--line)]",
								].join(" ")}
							>
								{formatArcPositionRu(pos)}
							</span>
						))}
					</div>
				) : (
					<span className="text-[11px] text-[var(--ink-muted)]">
						Постройте дугу для расчёта позиций.
					</span>
				)}
			</div>
		</section>
	);
};
