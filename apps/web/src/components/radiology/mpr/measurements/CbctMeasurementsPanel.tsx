/**
 * CbctMeasurementsPanel.tsx — Единая панель реестра 3D-замеров КЛКТ в правом инспекторе.
 * Примитивы: DenteButton, DenteSegmented, DenteSelect (0 сырых button/select, 0 disabled CTA).
 */

import React, { useMemo, useState } from "react";
import { Eye, EyeOff, Printer, Ruler, Trash2 } from "lucide-react";
import type { CbctVoxelVolume, Point3D } from "../../cbctMprMath";
import { DenteButton, DenteSegmented, DenteSelect } from "../../../ui";
import { CbctLesionVolumeCard } from "../CbctLesionVolumeCard";
import type { LesionSegmentationResult } from "../cbctLesionVolume3D";
import {
	filterCbctMeasurements,
	type CbctMeasurementFilterMode,
	type CbctMeasurementKind,
	type CbctMeasurementPlane,
	type CbctRegistryEntry,
} from "./cbctMeasurementRegistryAdapter";

const FDI_TEETH_OPTIONS = [
	{ value: "", label: "Без зуба" },
	...[
		18, 17, 16, 15, 14, 13, 12, 11,
		21, 22, 23, 24, 25, 26, 27, 28,
		48, 47, 46, 45, 44, 43, 42, 41,
		31, 32, 33, 34, 35, 36, 37, 38,
	].map((fdi) => ({ value: String(fdi), label: `#${fdi}` })),
];

export interface CbctMeasurementsPanelProps {
	readonly entries: readonly CbctRegistryEntry[];
	readonly volume: CbctVoxelVolume | null;
	readonly crosshairMm?: Point3D | null | undefined;
	readonly patientId?: string | null | undefined;
	readonly currentPlane?: CbctMeasurementPlane | null | undefined;
	readonly activeToothFdi?: string | number | null | undefined;
	readonly selectedEntryId?: string | null | undefined;
	readonly lesionResult?: LesionSegmentationResult | null | undefined;
	readonly onChangeLesionResult?: ((next: LesionSegmentationResult | null) => void) | undefined;
	readonly onJumpToMeasurement?: ((anchorMm: Point3D, plane: CbctMeasurementPlane | null) => void) | undefined;
	readonly onToggleVisibility?: ((kind: CbctMeasurementKind, sourceId: string) => void) | undefined;
	readonly onChangeToothFdi?: ((kind: CbctMeasurementKind, sourceId: string, fdiTooth: string | null) => void) | undefined;
	readonly onDeleteMeasurement?: ((kind: CbctMeasurementKind, sourceId: string) => void) | undefined;
	readonly onSaveToEmr?: (() => void) | undefined;
	readonly onPrintProtocolA4?: (() => void) | undefined;
	readonly initialFilter?: CbctMeasurementFilterMode | undefined;
	readonly hideFooterActions?: boolean | undefined;
}

export const CbctMeasurementsPanel: React.FC<CbctMeasurementsPanelProps> = ({
	entries,
	volume,
	crosshairMm,
	patientId,
	currentPlane,
	activeToothFdi,
	selectedEntryId,
	lesionResult,
	onChangeLesionResult,
	onJumpToMeasurement,
	onToggleVisibility,
	onChangeToothFdi,
	onDeleteMeasurement,
	onSaveToEmr,
	onPrintProtocolA4,
	initialFilter = "all",
	hideFooterActions = false,
}) => {
	const [filterMode, setFilterMode] = useState<CbctMeasurementFilterMode>(initialFilter);

	const filteredEntries = useMemo(
		() =>
			filterCbctMeasurements(entries, filterMode, {
				currentPlane,
				activeToothFdi,
			}),
		[entries, filterMode, currentPlane, activeToothFdi],
	);

	return (
		<div className="flex flex-col gap-3" data-testid="cbct-measurements-panel">
			{entries.length > 0 ? (
				<DenteSegmented<CbctMeasurementFilterMode>
					size="sm"
					fullWidth={true}
					ariaLabel="Фильтр замеров"
					value={filterMode}
					onChange={setFilterMode}
					options={[
						{
							value: "all",
							label: "Все",
							count: entries.length,
							testId: "cbct-measurements-filter-all",
						},
						{
							value: "current_plane",
							label: "Плоскость",
							title: "Текущая плоскость",
							testId: "cbct-measurements-filter-plane",
						},
						{
							value: "by_tooth",
							label: "По зубу",
							title: "Замеры с выбранным зубом",
							testId: "cbct-measurements-filter-tooth",
						},
					]}
				/>
			) : null}

			{filteredEntries.length === 0 ? (
				<div
					className="rounded-xl bg-[var(--paper-soft)]/60 px-4 py-6 text-center flex flex-col items-center gap-2.5"
					data-testid="cbct-measurements-empty-state"
				>
					<Ruler className="w-5 h-5 text-[var(--ink-muted)] shrink-0" />
					<p className="m-0 text-xs text-[var(--ink-muted)] leading-relaxed max-w-[240px]">
						{entries.length === 0
							? "Пока нет замеров. Выберите линейку, угол или плотность кости слева."
							: "В этом фильтре замеров нет. Переключите на «Все», чтобы увидеть полный список."}
					</p>
				</div>
			) : (
				<div
					className="flex flex-col divide-y divide-[var(--line)] rounded-xl bg-[var(--paper)]/70"
					data-testid="cbct-measurements-list"
				>
					{filteredEntries.map((entry) => {
						const isSelected = selectedEntryId === entry.sourceId || selectedEntryId === entry.id;
						const canJump = Boolean(entry.anchorMm && onJumpToMeasurement);
						return (
							<div
								key={entry.id}
								data-testid={`cbct-measurement-card-${entry.kind}`}
								className={[
									"px-3 py-2.5 flex flex-col gap-1.5 min-h-[48px] transition-colors",
									isSelected ? "bg-[rgba(94,234,212,0.12)]" : "",
									!entry.isVisible ? "opacity-60" : "",
								]
									.filter(Boolean)
									.join(" ")}
							>
								<DenteButton
									type="button"
									variant="ghost"
									size="sm"
									onClick={() => {
										if (entry.anchorMm && onJumpToMeasurement) {
											onJumpToMeasurement(entry.anchorMm, entry.plane);
										}
									}}
									data-testid={`cbct-measurement-jump-${entry.sourceId}`}
									className={[
										"w-full h-auto min-h-[36px] max-md:min-h-[44px] px-0 py-0.5 justify-between items-start text-left rounded-lg hover:bg-transparent",
										canJump ? "cursor-pointer" : "cursor-default",
									].join(" ")}
								>
									<span className="min-w-0 flex-1 flex flex-col gap-0.5 text-left">
										<span className="text-xs font-medium text-[var(--ink)] break-words">
											{entry.label}
										</span>
										<span className="text-[11px] text-[var(--ink-muted)] break-words">
											{entry.locationLabelRu}
											{entry.secondaryMetaLabel ? ` · ${entry.secondaryMetaLabel}` : ""}
										</span>
									</span>
									<span className="font-mono tabular-nums text-xs font-semibold text-[var(--ink)] shrink-0 pl-2 text-right">
										{entry.primaryValueLabel}
									</span>
								</DenteButton>

								{(entry.supportsToothBinding || entry.supportsVisibilityToggle || entry.removable) && (
									<div className="flex items-center justify-between gap-2 pt-0.5">
										{entry.supportsToothBinding && onChangeToothFdi ? (
											<div className="w-28 min-w-0">
												<DenteSelect
													ariaLabel="Зуб для замера"
													testId={`cbct-measurement-tooth-${entry.sourceId}`}
													value={entry.toothFdi ?? ""}
													placeholder="Без зуба"
													options={FDI_TEETH_OPTIONS}
													onChange={(val) => {
														onChangeToothFdi(entry.kind, entry.sourceId, val || null);
													}}
													className="[&>button]:h-7 [&>button]:min-h-[28px] max-md:[&>button]:min-h-[44px] max-md:[&>button]:h-11 [&>button]:px-2 [&>button]:text-[11px] [&>button]:bg-transparent [&>button]:border-transparent hover:[&>button]:bg-[var(--paper-soft)]"
												/>
											</div>
										) : (
											<span className="text-[11px] text-[var(--ink-muted)]">
												{entry.toothFdi ? `Зуб #${entry.toothFdi}` : entry.kindLabelRu}
											</span>
										)}

										<div className="flex items-center gap-0.5 shrink-0">
											{entry.supportsVisibilityToggle && onToggleVisibility ? (
												<DenteButton
													type="button"
													variant="ghost"
													size="sm"
													onClick={() => onToggleVisibility(entry.kind, entry.sourceId)}
													aria-label={entry.isVisible ? "Скрыть замер на срезах" : "Показать замер на срезах"}
													title={entry.isVisible ? "Скрыть на срезах" : "Показать на срезах"}
													data-testid={`cbct-measurement-toggle-vis-${entry.sourceId}`}
													className="h-7 w-7 min-w-[28px] max-md:h-11 max-md:w-11 max-md:min-h-[44px] max-md:min-w-[44px] px-0 shrink-0 text-[var(--ink-muted)] hover:text-[var(--ink)]"
													leftIcon={
														entry.isVisible ? (
															<Eye className="w-3.5 h-3.5 shrink-0 text-current" />
														) : (
															<EyeOff className="w-3.5 h-3.5 shrink-0 text-current" />
														)
													}
												/>
											) : null}

											{entry.removable && onDeleteMeasurement ? (
												<DenteButton
													type="button"
													variant="ghost"
													size="sm"
													onClick={() => onDeleteMeasurement(entry.kind, entry.sourceId)}
													aria-label="Удалить замер"
													title="Удалить замер"
													data-testid={`cbct-measurement-delete-${entry.sourceId}`}
													className="h-7 w-7 min-w-[28px] max-md:h-11 max-md:w-11 max-md:min-h-[44px] max-md:min-w-[44px] px-0 shrink-0 text-[var(--ink-muted)] hover:text-[var(--danger)]"
													leftIcon={<Trash2 className="w-3.5 h-3.5 shrink-0 text-current" />}
												/>
											) : null}
										</div>
									</div>
								)}
							</div>
						);
					})}
				</div>
			)}

			<CbctLesionVolumeCard
				volume={volume}
				crosshairMm={crosshairMm}
				patientId={patientId}
				result={lesionResult}
				onChangeResult={onChangeLesionResult}
			/>

			{!hideFooterActions ? (
				<div className="flex items-center gap-2 pt-2 border-t border-[var(--line)]">
					<DenteButton
						type="button"
						variant="primary"
						size="sm"
						onClick={onSaveToEmr}
						className="flex-1 h-9 max-md:min-h-[44px]"
						data-testid="cbct-measurements-primary-save-btn"
					>
						<span>Сохранить в карту</span>
					</DenteButton>
					<DenteButton
						type="button"
						variant="secondary"
						size="sm"
						onClick={onPrintProtocolA4}
						className="h-9 max-md:min-h-[44px] px-3 gap-1.5 shrink-0"
						data-testid="cbct-measurements-protocol-a4-btn"
						leftIcon={<Printer className="w-4 h-4 shrink-0 text-current" />}
					>
						<span>Отчёт А4</span>
					</DenteButton>
				</div>
			) : null}
		</div>
	);
};

export default CbctMeasurementsPanel;
