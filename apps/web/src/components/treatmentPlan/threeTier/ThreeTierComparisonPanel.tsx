import React, { useMemo, useState } from "react";
import { AlertTriangle, Calendar, Check, ChevronDown, ChevronUp, Eye, ShieldCheck } from "lucide-react";
import type {
	Synthesize3TierPlanResponse,
	ThreeTierId,
	TreatmentPlanTierVariant,
} from "@dental/shared";
import { DenteBadge } from "../../ui/DenteBadge";
import { DenteButton } from "../../ui/DenteButton";
import { DenteMoney } from "../../ui/DenteMoney";
import { DenteSegmented, type DenteSegmentedOption } from "../../ui/DenteSegmented";

export interface ThreeTierComparisonPanelProps {
	readonly data: Synthesize3TierPlanResponse;
	readonly selectedTierId: ThreeTierId;
	readonly highlightedTooth?: number | null | undefined;
	readonly onHighlightTooth?: ((toothNumber: number | null) => void) | undefined;
	readonly onSelectTier: (variant: TreatmentPlanTierVariant) => void;
	readonly primaryActionAllowed?: boolean | undefined;
	readonly className?: string | undefined;
}

const MOBILE_TIER_OPTIONS: readonly DenteSegmentedOption<ThreeTierId>[] = [
	{ value: "economy", label: "Эконом", testId: "v6-mobile-tier-economy" },
	{ value: "optimum", label: "★ Оптимум", testId: "v6-mobile-tier-optimum" },
	{ value: "premium", label: "Премиум", testId: "v6-mobile-tier-premium" },
];

export const ThreeTierComparisonPanel: React.FC<
	ThreeTierComparisonPanelProps
> = ({
	data,
	selectedTierId,
	highlightedTooth = null,
	onHighlightTooth,
	onSelectTier,
	primaryActionAllowed = false,
	className = "",
}) => {
	const [highlightedFindingId, setHighlightedFindingId] = useState<string | null>(
		null,
	);
	const [expandedDetails, setExpandedDetails] = useState(false);

	const activeMobileVariant = useMemo(
		() =>
			data.tiers.find((t) => t.tierId === selectedTierId) ?? data.tiers[1],
		[data.tiers, selectedTierId],
	);

	const handleToggleTooth = (tooth: number) => {
		const next = highlightedTooth === tooth ? null : tooth;
		setHighlightedFindingId(null);
		onHighlightTooth?.(next);
	};

	const renderTierCard = (variant: TreatmentPlanTierVariant) => {
		const isSelected = variant.tierId === selectedTierId;
		const isHighlightMatch =
			highlightedTooth !== null &&
			variant.highlightedTeeth.includes(highlightedTooth);

		return (
			<article
				key={variant.tierId}
				data-testid={`v6-tier-card-${variant.tierId}`}
				className={`flex flex-col justify-between rounded-2xl border p-2.5 sm:p-4 transition-colors bg-[var(--paper)] ${
					isSelected
						? "border-[var(--primary)] ring-1 ring-[var(--primary)]/30"
						: isHighlightMatch
							? "border-[var(--primary)]/60"
							: "border-[var(--line)]"
				}`}
			>
				<div className="space-y-1.5 sm:space-y-3">
					<div className="flex items-start justify-between gap-2">
						<div>
							<h4 className="text-sm sm:text-base font-semibold text-[var(--ink)] m-0">
								{variant.labelRu}
							</h4>
							<p className="hidden sm:block text-xs text-[var(--ink-muted)] mt-0.5 m-0">
								{variant.materialFocusRu}
							</p>
						</div>
						{variant.isRecommended && (
							<DenteBadge tone="accent">Рекомендовано</DenteBadge>
						)}
					</div>

					<div className="rounded-xl border border-[var(--line)] bg-[var(--paper-soft)] p-2 sm:p-3 space-y-0.5 sm:space-y-1">
						<div className="flex items-baseline justify-between gap-2">
							<span className="text-xs text-[var(--ink-muted)]">Итого по смете</span>
							<DenteMoney
								kopecks={variant.totalKopecks}
								size="md"
								className="text-lg font-bold text-[var(--ink)]"
							/>
						</div>
						<div className="flex items-center justify-between gap-2 text-xs text-[var(--ink-2)]">
							<span>Рассрочка {variant.installmentMonths} мес.</span>
							<span className="inline-flex items-baseline gap-1">
								<DenteMoney kopecks={variant.monthlyInstallmentKopecks} size="xs" />
								<span>/ мес</span>
							</span>
						</div>
						<div className="flex items-center justify-between gap-2 text-xs text-[var(--ok-fg)]">
							<span>Вычет 13% НДФЛ</span>
							<DenteMoney
								kopecks={variant.ndfl13DeductionKopecks}
								size="xs"
								emphasize="positive"
							/>
						</div>
					</div>

					<div className="flex flex-wrap items-center gap-2 sm:gap-3 text-[11px] sm:text-xs text-[var(--ink-muted)]">
						<span className="inline-flex items-center gap-1">
							<Calendar className="w-3.5 h-3.5 shrink-0" />
							Визитов: {variant.visitCount} · ~{variant.totalDurationDays} дн.
						</span>
						<span className="inline-flex items-center gap-1">
							<ShieldCheck className="w-3.5 h-3.5 shrink-0" />
							Гарантия {variant.warrantyMonths} мес.
						</span>
					</div>

					<div className="space-y-1 border-t border-[var(--line)] pt-1.5 sm:pt-2">
						{variant.stages.length === 0 ? (
							<p className="text-xs text-[var(--ink-muted)] m-0">
								В активном прейскуранте не найдены подходящие позиции для этого варианта.
							</p>
						) : (
							<>
								<div className={`${expandedDetails ? "block" : "hidden md:block"} space-y-1`}>
									{variant.stages.map((stage) => {
										const stageMatchesHighlight = stage.items.some(
											(item) =>
												(highlightedTooth !== null &&
													item.toothNumber === highlightedTooth) ||
												(highlightedFindingId !== null &&
													item.sourceVisionFindingId === highlightedFindingId),
										);
										return (
											<div
												key={stage.stageOrder}
												className={`rounded-lg px-2 py-1 text-xs transition-colors ${
													stageMatchesHighlight
														? "bg-[var(--teal-surface)] text-[var(--ink)] ring-1 ring-[var(--primary)]/40"
														: "bg-[var(--paper-soft)]/50 text-[var(--ink-2)]"
												}`}
											>
												<div className="flex items-center justify-between gap-2 font-medium">
													<span className="min-w-0 leading-snug">
														{stage.stageOrder}. {stage.specialtyRu} ({stage.items.length})
													</span>
													<DenteMoney
														kopecks={stage.subtotalKopecks}
														size="xs"
														className="shrink-0"
													/>
												</div>

												{(expandedDetails || stageMatchesHighlight) && (
													<ul className="mt-1 space-y-1 m-0 p-0 list-none border-t border-[var(--line)]/60 pt-1">
														{stage.items.map((item, idx) => {
															const isItemHighlighted =
																(highlightedTooth !== null &&
																	item.toothNumber === highlightedTooth) ||
																(highlightedFindingId !== null &&
																	item.sourceVisionFindingId ===
																		highlightedFindingId);
															return (
																<li
																	key={`${item.serviceCatalogItemId}-${item.toothNumber ?? "arch"}-${idx}`}
																	className={`flex items-start justify-between gap-2 rounded px-1.5 py-0.5 text-[11px] ${
																		isItemHighlighted
																			? "bg-[var(--paper)] font-medium text-[var(--ink)]"
																			: "text-[var(--ink-muted)]"
																	}`}
																>
																	<div className="flex flex-col gap-0.5 min-w-0">
																		<span className="leading-snug break-words text-[var(--ink-2)]">
																			{item.title}
																		</span>
																		{item.toothNumber !== null && (
																			<span className="text-[11px] leading-tight text-[var(--accent-text)] font-semibold">
																				Зуб {item.toothNumber}
																				{item.surfaces.length > 0
																					? ` · ${item.surfaces.join("")}`
																					: ""}
																			</span>
																		)}
																	</div>
																	<DenteMoney
																		kopecks={item.totalKopecks}
																		size="xs"
																		className="shrink-0"
																	/>
																</li>
															);
														})}
													</ul>
												)}
											</div>
										);
									})}
								</div>

								<button
									type="button"
									onClick={() => setExpandedDetails((prev) => !prev)}
									className="inline-flex items-center gap-1 text-xs font-medium text-[var(--accent-text)] hover:underline cursor-pointer bg-transparent border-0 p-0 min-h-[28px] max-md:min-h-[44px]"
								>
									{expandedDetails ? (
										<ChevronUp className="w-3.5 h-3.5 shrink-0" />
									) : (
										<ChevronDown className="w-3.5 h-3.5 shrink-0" />
									)}
									<span>
										{expandedDetails ? "Скрыть состав этапов" : `Подробнее (${variant.stages.length} эт.)`}
									</span>
								</button>
							</>
						)}
					</div>
				</div>

				<div className="pt-1.5 sm:pt-3 mt-1.5 sm:mt-3 border-t border-[var(--line)]">
					<DenteButton
						variant={primaryActionAllowed && isSelected ? "primary" : "secondary"}
						size="md"
						fullWidth
						onClick={() => onSelectTier(variant)}
						className="max-md:min-h-[44px]"
						data-testid={`v6-select-tier-${variant.tierId}`}
					>
						{isSelected && <Check className="w-4 h-4 shrink-0" />}
						<span>{isSelected ? "Вариант выбран" : "Применить этот вариант"}</span>
					</DenteButton>
				</div>
			</article>
		);
	};

	return (
		<section className={`space-y-2 sm:space-y-3 ${className}`} data-testid="three-tier-comparison-panel">
			{(data.extractedTeeth.length > 0 ||
				data.visionReferences.length > 0 ||
				data.styleNoteRu) && (
				<div className="flex flex-wrap items-center justify-between gap-1.5">
					<div className="flex flex-wrap items-center gap-1.5">
						{data.extractedTeeth.map((tooth) => {
							const active = highlightedTooth === tooth;
							return (
								<button
									key={tooth}
									type="button"
									onClick={() => handleToggleTooth(tooth)}
									className={`max-md:min-h-[44px] h-8 px-2.5 rounded-full text-xs font-medium border transition-colors cursor-pointer ${
										active
											? "bg-[var(--teal-surface)] text-[var(--accent-text)] border-[var(--primary)]"
											: "bg-[var(--paper-soft)] text-[var(--ink-2)] border-[var(--line)] hover:border-[var(--primary)]/50"
									}`}
								>
									Зуб {tooth}
								</button>
							);
						})}

						{data.visionReferences.map((ref, idx) => {
							const isRefActive =
								highlightedFindingId === ref.findingId ||
								(ref.toothNumber !== null &&
									highlightedTooth === ref.toothNumber);
							return (
								<button
									key={`${ref.findingId}-${ref.toothNumber ?? idx}`}
									type="button"
									onClick={() => {
										setHighlightedFindingId(
											highlightedFindingId === ref.findingId
												? null
												: ref.findingId,
										);
										if (ref.toothNumber !== null) {
											onHighlightTooth?.(ref.toothNumber);
										}
									}}
									className={`inline-flex items-center gap-1 max-md:min-h-[44px] h-8 px-2.5 rounded-full text-xs border transition-colors cursor-pointer ${
										isRefActive
											? "bg-[var(--teal-surface)] text-[var(--accent-text)] border-[var(--primary)]"
											: "bg-[var(--paper-soft)] text-[var(--ink-muted)] border-[var(--line)]"
									}`}
								>
									<Eye className="w-3.5 h-3.5 shrink-0" />
									<span>
										{ref.toothNumber !== null
											? `Снимок ${ref.toothNumber}: `
											: "Снимок: "}
										{ref.findingLabelRu}
									</span>
								</button>
							);
						})}
					</div>

					{data.styleNoteRu && (
						<span className="text-xs text-[var(--ink-muted)]">
							{data.styleNoteRu}
						</span>
					)}
				</div>
			)}

			{/* Мобильный переключатель для узких экранов: одна активная карточка */}
			<div className="md:hidden space-y-2">
				<DenteSegmented
					options={MOBILE_TIER_OPTIONS}
					value={selectedTierId}
					onChange={(nextId) => {
						const match = data.tiers.find((t) => t.tierId === nextId);
						if (match) onSelectTier(match);
					}}
					fullWidth
					ariaLabel="Выбор варианта плана лечения"
				/>
				{renderTierCard(activeMobileVariant)}
			</div>

			{/* Десктоп: 3 варианта рядом (Эконом / ★ Оптимум / Премиум) */}
			<div className="hidden md:grid md:grid-cols-3 gap-3 items-stretch">
				{data.tiers.map((variant) => renderTierCard(variant))}
			</div>

			{data.unmatchedRecommendations.length > 0 && (
				<div
					className="rounded-xl border border-[var(--warn-fg)]/25 bg-[var(--warn-bg)] px-3.5 py-2.5 text-xs text-[var(--warn-fg)] space-y-1"
					data-testid="three-tier-unmatched-warning"
				>
					<div className="flex items-center gap-1.5 font-semibold">
						<AlertTriangle className="w-4 h-4 shrink-0" />
						<span>Не найдено в активном прейскуранте клиники:</span>
					</div>
					<ul className="m-0 pl-5 space-y-0.5">
						{data.unmatchedRecommendations.map((u, idx) => (
							<li key={`${u.intentKey}-${u.toothNumber ?? idx}`}>
								{u.recommendationRu}
								{u.toothNumber !== null ? ` (зуб ${u.toothNumber})` : ""} —{" "}
								{u.reasonRu}
							</li>
						))}
					</ul>
				</div>
			)}
		</section>
	);
};
