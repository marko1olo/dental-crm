/**
 * CbctCrossSectionSeriesToolbar.tsx — Компактная 1-строчная панель серии поперечных
 * срезов панорамной дуги КЛКТ (шаг, число срезов, толщина, ширина, смещение и позиции в мм).
 *
 * Strict TypeScript: без `any`, без `!`, без тихих `catch`.
 * Клинический русский язык (sentence case, без дев-жаргона и бюрократических шифров).
 */

import React, { useMemo } from "react";
import { Minus, Plus, Ruler } from "lucide-react";
import { DenteButton, DenteSegmented, DenteSelect } from "../../../ui";
import {
	PANO_CROSS_COUNT_PRESETS,
	PANO_CROSS_OFFSET_STEP_MM,
	PANO_CROSS_STEP_PRESETS_MM,
	PANO_CROSS_THICK_PRESETS_MM,
	PANO_CROSS_WIDTH_PRESETS_MM,
	clampCrossSectionOffsetMm,
	computeCrossSectionArcPositionsMm,
	formatArcPositionRu,
	type PanoCrossSectionSeriesConfig,
} from "./cbctCrossSectionSeriesMath";

export interface CbctCrossSectionSeriesToolbarProps {
	readonly config: PanoCrossSectionSeriesConfig;
	readonly onChangeConfig: (next: PanoCrossSectionSeriesConfig) => void;
	readonly centerArcMm: number;
	readonly totalArcLengthMm: number;
	readonly className?: string | undefined;
}

const STEP_SEGMENT_OPTIONS = PANO_CROSS_STEP_PRESETS_MM.map((step) => ({
	value: String(step),
	label: `${step} мм`,
	title: `Шаг между соседними срезами: ${step} мм`,
	testId: `cbct-cross-series-step-${step}`,
}));

const COUNT_SELECT_OPTIONS = PANO_CROSS_COUNT_PRESETS.map((count) => ({
	value: String(count),
	label: `${count} срезов`,
}));

const THICK_SELECT_OPTIONS = PANO_CROSS_THICK_PRESETS_MM.map((thick) => ({
	value: String(thick),
	label: thick === 0 ? "Тонкий (0 мм)" : `Толщина ${thick} мм`,
}));

const WIDTH_SELECT_OPTIONS = PANO_CROSS_WIDTH_PRESETS_MM.map((width) => ({
	value: String(width),
	label: `Ширина ${width} мм`,
}));

function formatOffsetLabelRu(offsetMm: number): string {
	const safe = Math.abs(offsetMm) < 0.05 ? 0 : offsetMm;
	const prefix = safe > 0 ? "+" : "";
	const text = Number.isInteger(safe) ? String(safe) : safe.toFixed(1).replace(".", ",");
	return `${prefix}${text} мм`;
}

export const CbctCrossSectionSeriesToolbar: React.FC<CbctCrossSectionSeriesToolbarProps> = ({
	config,
	onChangeConfig,
	centerArcMm,
	totalArcLengthMm,
	className = "",
}) => {
	const widthSelectOptions = useMemo(() => {
		const rawValue = String(config.crossWidthMm);
		if (WIDTH_SELECT_OPTIONS.some((opt) => opt.value === rawValue)) {
			return WIDTH_SELECT_OPTIONS;
		}
		if (!Number.isFinite(config.crossWidthMm) || config.crossWidthMm <= 0) {
			return WIDTH_SELECT_OPTIONS;
		}
		return [
			...WIDTH_SELECT_OPTIONS,
			{ value: rawValue, label: `Ширина ${config.crossWidthMm} мм` },
		].sort((a, b) => Number(a.value) - Number(b.value));
	}, [config.crossWidthMm]);

	const arcPositionsMm = useMemo(
		() => computeCrossSectionArcPositionsMm(centerArcMm, totalArcLengthMm, config),
		[centerArcMm, totalArcLengthMm, config],
	);

	const centerIndex = Math.floor((arcPositionsMm.length - 1) / 2);

	const handleStepChange = (raw: string) => {
		const parsed = Number(raw);
		if (!Number.isFinite(parsed) || parsed <= 0) return;
		onChangeConfig({ ...config, crossStepMm: parsed });
	};

	const handleCountChange = (raw: string) => {
		const parsed = Number(raw);
		if (!Number.isFinite(parsed) || parsed < 1) return;
		onChangeConfig({ ...config, crossCount: Math.floor(parsed) });
	};

	const handleThickChange = (raw: string) => {
		const parsed = Number(raw);
		if (!Number.isFinite(parsed) || parsed < 0) return;
		onChangeConfig({ ...config, crossThickMm: parsed });
	};

	const handleWidthChange = (raw: string) => {
		const parsed = Number(raw);
		if (!Number.isFinite(parsed) || parsed <= 0) return;
		onChangeConfig({ ...config, crossWidthMm: parsed });
	};

	const handleOffsetDelta = (deltaMm: number) => {
		const nextOffset = clampCrossSectionOffsetMm(config.offsetMm + deltaMm);
		onChangeConfig({ ...config, offsetMm: nextOffset });
	};

	const handleOffsetReset = () => {
		onChangeConfig({ ...config, offsetMm: 0 });
	};

	return (
		<div
			className={[
				"shrink-0 flex flex-wrap xl:flex-nowrap items-center justify-between gap-1.5 px-2 py-1",
				"rounded-md border border-[var(--line)] bg-[var(--paper-strong)] text-xs text-[var(--ink-muted)]",
				className,
			]
				.filter(Boolean)
				.join(" ")}
			data-testid="cbct-cross-section-series-toolbar"
		>
			<div className="flex flex-wrap items-center gap-1.5 min-w-0">
				<div className="flex items-center gap-1 shrink-0">
					<Ruler className="w-3.5 h-3.5 text-[var(--palette-teal-200)] shrink-0" aria-hidden="true" />
					<span className="font-medium text-[var(--ink)] text-[11px] whitespace-nowrap">
						Серия срезов
					</span>
				</div>

				<DenteSegmented
					size="sm"
					ariaLabel="Шаг между поперечными срезами"
					value={String(config.crossStepMm)}
					onChange={handleStepChange}
					options={STEP_SEGMENT_OPTIONS}
					className="p-0.5 rounded-lg"
				/>

				<div className="w-auto min-w-[108px] shrink-0" data-testid="cbct-cross-series-count">
					<DenteSelect
						ariaLabel="Число поперечных срезов"
						testId="cbct-cross-series-count-select"
						value={String(config.crossCount)}
						onChange={handleCountChange}
						options={COUNT_SELECT_OPTIONS}
						className="[&>button]:h-7 [&>button]:min-h-[28px] max-md:[&>button]:min-h-[44px] max-md:[&>button]:h-11 [&>button]:px-2 [&>button]:text-[11px] [&>button]:whitespace-nowrap"
					/>
				</div>

				<div className="w-auto min-w-[140px] shrink-0" data-testid="cbct-cross-series-thick">
					<DenteSelect
						ariaLabel="Толщина поперечного среза"
						testId="cbct-cross-series-thick-select"
						value={String(config.crossThickMm)}
						onChange={handleThickChange}
						options={THICK_SELECT_OPTIONS}
						className="[&>button]:h-7 [&>button]:min-h-[28px] max-md:[&>button]:min-h-[44px] max-md:[&>button]:h-11 [&>button]:px-2 [&>button]:text-[11px] [&>button]:whitespace-nowrap"
					/>
				</div>

				<div className="w-auto min-w-[136px] shrink-0" data-testid="cbct-cross-series-width">
					<DenteSelect
						ariaLabel="Ширина окна поперечного среза"
						testId="cbct-cross-series-width-select"
						value={String(config.crossWidthMm)}
						onChange={handleWidthChange}
						options={widthSelectOptions}
						className="[&>button]:h-7 [&>button]:min-h-[28px] max-md:[&>button]:min-h-[44px] max-md:[&>button]:h-11 [&>button]:px-2 [&>button]:text-[11px] [&>button]:whitespace-nowrap"
					/>
				</div>

				<div
					className="inline-flex items-center gap-0.5 rounded-lg border border-[var(--line)] bg-[var(--paper-soft)] p-0.5 shrink-0"
					role="group"
					aria-label="Смещение дуги"
					data-testid="cbct-cross-series-offset"
				>
					<DenteButton
						variant="ghost"
						size="sm"
						onClick={() => handleOffsetDelta(-PANO_CROSS_OFFSET_STEP_MM)}
						aria-label="Сместить дугу назад"
						title="Сместить дугу на 0,5 мм внутрь"
						data-testid="cbct-cross-series-offset-dec"
						className="h-7 min-h-[28px] w-7 min-w-[28px] px-0 max-md:h-11 max-md:min-h-[44px] max-md:w-11 max-md:min-w-[44px] rounded-md"
						leftIcon={<Minus className="w-3.5 h-3.5 shrink-0" />}
					/>
					<DenteButton
						variant="ghost"
						size="sm"
						onClick={handleOffsetReset}
						title="Сбросить смещение дуги к нулю"
						aria-label="Сбросить смещение дуги"
						data-testid="cbct-cross-series-offset-value"
						className="h-7 min-h-[28px] px-2 max-md:h-11 max-md:min-h-[44px] rounded-md font-mono tabular-nums text-[11px] text-[var(--ink)]"
					>
						{formatOffsetLabelRu(config.offsetMm)}
					</DenteButton>
					<DenteButton
						variant="ghost"
						size="sm"
						onClick={() => handleOffsetDelta(PANO_CROSS_OFFSET_STEP_MM)}
						aria-label="Сместить дугу вперёд"
						title="Сместить дугу на 0,5 мм наружу"
						data-testid="cbct-cross-series-offset-inc"
						className="h-7 min-h-[28px] w-7 min-w-[28px] px-0 max-md:h-11 max-md:min-h-[44px] max-md:w-11 max-md:min-w-[44px] rounded-md"
						leftIcon={<Plus className="w-3.5 h-3.5 shrink-0" />}
					/>
				</div>
			</div>

			{arcPositionsMm.length > 0 && (
				<div
					className="flex items-center gap-1 min-w-0 overflow-x-auto text-[11px] font-mono tabular-nums"
					aria-label="Позиции срезов вдоль дуги в миллиметрах"
					data-testid="cbct-cross-series-positions"
				>
					<span className="font-sans text-[var(--ink-muted)] whitespace-nowrap shrink-0">
						Позиции, мм:
					</span>
					{arcPositionsMm.map((pos, idx) => {
						const isCenter = idx === centerIndex;
						return (
							<span
								key={`${idx}-${pos}`}
								className={[
									"px-1.5 py-0.5 rounded whitespace-nowrap shrink-0",
									isCenter
										? "bg-[rgba(94,234,212,0.16)] text-[var(--palette-teal-200)] font-semibold border border-[rgba(94,234,212,0.45)]"
										: "bg-[var(--paper-soft)] text-[var(--ink-muted)] border border-[var(--line)]",
								].join(" ")}
							>
								{formatArcPositionRu(pos)}
							</span>
						);
					})}
				</div>
			)}
		</div>
	);
};
