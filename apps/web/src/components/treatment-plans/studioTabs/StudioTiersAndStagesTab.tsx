/**
 * StudioTiersAndStagesTab.tsx — Вкладка 3 тарифов и клинических этапов в студии планов лечения.
 * Мандаты 8b, 8al: Десктопная сетка + Apple HIG Segmented Control для смартфонов (390x844).
 * Мандат 8e: Автономия врача — скидки до 100%, кнопки никогда не disabled, 0 блокировок.
 * Мандат 8x: Чистый клинический язык без канцелярита («Варианты и тарифы», «Этапы и стоимость»).
 */

import React, { useState } from "react";
import type {
	Synthesize3TierPlanResponse,
	ThreeTierId,
	TreatmentPlanTierVariant,
} from "@dental/shared";
import { Check, Sparkles, Calendar, ChevronDown, ChevronUp, Plus, Trash2, FileText, Receipt, Box } from "lucide-react";
import type { TreatmentPlanTier, TreatmentPlanTierId, TreatmentPlanItem, TreatmentPlanStage } from "../treatmentPlanTypes";
import { formatRubles } from "../treatmentPlanTypes";
import { isMicroConsumable } from "../treatmentPlanConsumables";
import { TreatmentPlan3TierComparison } from "../TreatmentPlan3TierComparison";
import {
	ThreeTierComparisonPanel,
	ThreeTierQuickSynthesizerBar,
} from "../../treatmentPlan/threeTier";
import { dispatchOpenLabOrderForStage } from "../../visit/visitPlanStageHandoffEvents";
import { DenteButton } from "../../ui/DenteButton";

export interface StudioTiersAndStagesTabProps {
	readonly computedTiers: readonly TreatmentPlanTier[];
	readonly activeTier: TreatmentPlanTier;
	readonly selectedTierId: TreatmentPlanTierId;
	readonly onSelectTierId: (id: TreatmentPlanTierId) => void;
	readonly expandedStageId: string | null;
	readonly onToggleExpandStage: (id: string) => void;
	readonly onSelectDiagnosisPreset: (diagCode: string) => void;
	readonly onResetToCanonical: () => void;
	readonly isExpressMode?: boolean;
	readonly hideMicroConsumablesForPatient?: boolean;
	readonly onAddItemToStage?: (stageId: string, item: TreatmentPlanItem) => void;
	readonly onRemoveItemFromStage?: (stageId: string, itemId: string) => void;
	readonly onGenerateStageInvoice?: ((stage: TreatmentPlanStage) => void) | undefined;
	readonly onGenerateFromTeeth?: () => void;
	readonly onAddCustomStage?: () => void;
	readonly patientId?: string | undefined;
	readonly patientName?: string | undefined;
	readonly patientPhone?: string | undefined;
	readonly treatmentPlanId?: string | undefined;
	readonly onOpenLabOrderForStage?: ((stage: TreatmentPlanStage) => void) | undefined;
	readonly selectedTeeth?: readonly number[] | undefined;
	readonly synthesized3TierPlan?: Synthesize3TierPlanResponse | null | undefined;
	readonly highlightedTooth?: number | null | undefined;
	readonly onHighlightTooth?: ((toothNumber: number | null) => void) | undefined;
	readonly onApplySynthesizedPlan?: ((result: Synthesize3TierPlanResponse) => void) | undefined;
	readonly onSelectSynthesizedVariant?: ((variant: TreatmentPlanTierVariant) => void) | undefined;
}

const formatStagesCount = (count: number): string => {
	const mod10 = count % 10;
	const mod100 = count % 100;
	if (mod100 >= 11 && mod100 <= 19) return `${count} этапов`;
	if (mod10 === 1) return `${count} этап`;
	if (mod10 >= 2 && mod10 <= 4) return `${count} этапа`;
	return `${count} этапов`;
};

export const StudioTiersAndStagesTab: React.FC<StudioTiersAndStagesTabProps> = ({
	computedTiers,
	activeTier,
	selectedTierId,
	onSelectTierId,
	expandedStageId,
	onToggleExpandStage,
	onSelectDiagnosisPreset,
	onResetToCanonical,
	isExpressMode = false,
	hideMicroConsumablesForPatient = true,
	onAddItemToStage,
	onRemoveItemFromStage,
	onGenerateStageInvoice,
	onGenerateFromTeeth,
	onAddCustomStage,
	patientId,
	patientName,
	patientPhone,
	treatmentPlanId,
	onOpenLabOrderForStage,
	selectedTeeth = [],
	synthesized3TierPlan = null,
	highlightedTooth = null,
	onHighlightTooth,
	onApplySynthesizedPlan,
	onSelectSynthesizedVariant,
}) => {
	const sanitizedActiveTitle = activeTier.title.replace(/^[^a-zA-Zа-яА-Я0-9]+/, "");
	const [addingToStageId, setAddingToStageId] = useState<string | null>(null);
	const [newItemName, setNewItemName] = useState<string>("");
	const [newItemPriceRub, setNewItemPriceRub] = useState<number>(3500);
	const [newItemTooth, setNewItemTooth] = useState<string>("");

	const handleAddCustomProcedure = (stageId: string) => {
		if (!newItemName.trim()) return;
		if (onAddItemToStage) {
			const newItem: TreatmentPlanItem = {
				id: `item-custom-${Date.now()}`,
				name: newItemName.trim(),
				priceRub: newItemPriceRub,
				unitPriceRub: newItemPriceRub,
				discountRub: 0,
				quantity: 1,
				toothNumber: newItemTooth ? Number(newItemTooth) : undefined,
				stageKind: "stage_custom",
				isCompleted: false,
			};
			onAddItemToStage(stageId, newItem);
		}
		setNewItemName("");
		setAddingToStageId(null);
	};

	return (
		<div className="space-y-3" data-testid="studio-tiers-stages-tab">
			{/* Типовые сметы (скрыты выше при активном 3-тарифном подборе, чтобы карточки сразу помещались на экран) */}
			{!synthesized3TierPlan && (
				<div className="flex flex-col sm:flex-row sm:items-center gap-2 text-xs pb-1">
					<span className="text-[var(--muted)] font-medium shrink-0 flex items-center gap-1">
						<Sparkles className="w-3.5 h-3.5 text-[var(--primary)]" />
						Типовые сметы:
					</span>
					<div className="grid grid-cols-2 sm:flex sm:items-center gap-1.5 w-full sm:w-auto">
						{[
							{ label: "Кариес (K02)", code: "K02" },
							{ label: "Пульпит (K04)", code: "K04" },
							{ label: "Имплантация (K08)", code: "K08" },
						].map((p) => (
							<DenteButton
								key={p.code}
								variant="secondary"
								size="md"
								onClick={() => onSelectDiagnosisPreset(p.code)}
								className="max-md:min-h-[44px]"
							>
								{p.label}
							</DenteButton>
						))}
						<DenteButton
							variant="secondary"
							size="md"
							onClick={onResetToCanonical}
							className="max-md:min-h-[44px]"
						>
							Полный комплекс
						</DenteButton>
					</div>
				</div>
			)}

			{/* Быстрый подбор 3 вариантов по прейскуранту и снимку (Волна V6) */}
			{onApplySynthesizedPlan && (
				<ThreeTierQuickSynthesizerBar
					patientId={patientId}
					selectedTeeth={selectedTeeth}
					highlightedTooth={highlightedTooth}
					onHighlightTooth={onHighlightTooth}
					onSynthesized={onApplySynthesizedPlan}
					hasResult={Boolean(synthesized3TierPlan)}
				/>
			)}

			{/* Канонический 3-тарифный презентер или синтезированное сравнение */}
			{synthesized3TierPlan && onSelectSynthesizedVariant ? (
				<ThreeTierComparisonPanel
					data={synthesized3TierPlan}
					selectedTierId={
						selectedTierId === "economy" || selectedTierId === "premium"
							? selectedTierId
							: ("optimum" satisfies ThreeTierId)
					}
					highlightedTooth={highlightedTooth}
					onHighlightTooth={onHighlightTooth}
					onSelectTier={onSelectSynthesizedVariant}
				/>
			) : (
				<TreatmentPlan3TierComparison
					tiers={computedTiers}
					selectedTierId={selectedTierId}
					planId={treatmentPlanId ?? null}
					patientPhone={patientPhone ?? null}
					onSelectTier={(tier) => onSelectTierId(tier.tierId)}
					hideMobileThumbBar={true}
				/>
			)}

			{/* Клинические этапы лечения и процедуры FDI 11–48 (в Экспресс-режиме после синтеза 3 вариантов этапы уже встроены в карточки выше) */}
			{(!synthesized3TierPlan || !isExpressMode) && (
			<div className="space-y-3">
				<div className="flex items-center justify-between flex-wrap gap-2">
					<h4 className="text-xs sm:text-sm font-bold tracking-wider text-[var(--muted)] m-0">
						{isExpressMode ? "Краткая структура выбранного плана:" : "Клинические этапы и процедуры плана:"} «{sanitizedActiveTitle}»
					</h4>
					<span className="text-xs text-[var(--muted)] font-medium">
						{formatStagesCount(activeTier.stages.length)} · Итого {formatRubles(activeTier.totalRub)}
					</span>
				</div>

				{activeTier.stages.length === 0 ? (
					<div
						className="tp-empty-plan-card p-4 sm:p-5 rounded-2xl border-2 border-dashed border-[var(--line-strong,#94a3b8)] bg-[var(--paper-soft)] text-center space-y-3"
						data-testid="treatment-plan-empty-state"
					>
						<div className="w-12 h-12 rounded-2xl bg-[var(--primary-soft)] text-[var(--primary)] flex items-center justify-center mx-auto">
							<FileText className="w-6 h-6" />
						</div>
						<div className="space-y-1">
							<h4 className="text-base font-bold text-[var(--ink)] m-0">План лечения ещё не сформирован</h4>
							<p className="text-xs text-[var(--muted)] max-w-md mx-auto m-0 leading-relaxed">
								Выберите вариант формирования плана для быстрого старта или добавьте клинические этапы вручную
							</p>
						</div>
						<div className="flex flex-wrap items-center justify-center gap-3 pt-2">
							<DenteButton
								variant="secondary"
								size="md"
								onClick={() => {
									if (onGenerateFromTeeth) {
										onGenerateFromTeeth();
									} else {
										onSelectDiagnosisPreset("K02");
									}
								}}
								className="max-md:min-h-[44px] !border-[var(--primary)] !text-[var(--primary)]"
								data-testid="btn-generate-from-formula"
								leftIcon={<Sparkles className="w-4 h-4" />}
							>
								Сформировать из зубной формулы
							</DenteButton>

							<DenteButton
								variant="secondary"
								size="md"
								onClick={onResetToCanonical}
								className="max-md:min-h-[44px]"
								data-testid="btn-canonical-protocol"
								leftIcon={<Check className="w-4 h-4 text-[var(--primary)]" />}
							>
								Полный клинический протокол
							</DenteButton>

							<DenteButton
								variant="secondary"
								size="md"
								onClick={() => {
									if (onAddCustomStage) {
										onAddCustomStage();
									} else {
										onResetToCanonical();
									}
								}}
								className="max-md:min-h-[44px]"
								data-testid="btn-add-procedure-empty"
								leftIcon={<Plus className="w-4 h-4 text-[var(--ink-muted)]" />}
							>
								Добавить процедуру
							</DenteButton>
						</div>
					</div>
				) : (
					<div className="space-y-2.5">
						{activeTier.stages.map((stage) => {
							const stageKey = stage.id || `stage-${stage.stageNumber}`;
							const isExpanded = Boolean(stage.id && expandedStageId === stage.id);
							const isAddingToThis = addingToStageId === stage.id;

							return (
								<div key={stageKey} className="tp-stage-card rounded-2xl border border-[var(--line)] bg-[var(--paper)] overflow-hidden shadow-xs">
									<DenteButton
										variant="ghost"
										size="lg"
										onClick={() => stage.id && onToggleExpandStage(stage.id)}
										className="tp-stage-header-btn !w-full !min-h-[52px] !h-auto !p-3 sm:!p-4 !rounded-none !justify-between text-left"
									>
										<div className="flex items-center gap-3 min-w-0">
											<div className="tp-stage-badge w-7 h-7 rounded-lg bg-[var(--primary-soft)] text-[var(--primary)] font-black text-xs flex items-center justify-center shrink-0">
												{stage.stageNumber}
											</div>
											<div className="min-w-0 text-left">
												<div className="text-xs sm:text-sm font-bold text-[var(--ink)] truncate">{stage.title}</div>
												<div className="text-[11px] text-[var(--ink-muted)] line-clamp-2 leading-tight font-normal">{stage.subtitle}</div>
											</div>
										</div>

										<div className="flex items-center gap-3 shrink-0">
											<div className="text-right">
												<div className="text-xs sm:text-sm font-black text-[var(--ink)]">{formatRubles(stage.totalRub)}</div>
												<div className="text-[10px] text-[var(--ink-muted)] flex items-center gap-1 justify-end font-normal">
													<Calendar className="w-3 h-3" />
													{stage.estimatedVisits} визит · {stage.estimatedWeeks} нед.
												</div>
											</div>
											{isExpanded ? <ChevronUp className="w-4 h-4 text-[var(--ink-muted)]" /> : <ChevronDown className="w-4 h-4 text-[var(--ink-muted)]" />}
										</div>
									</DenteButton>

									{/* Состав процедур этапа */}
									{isExpanded && (() => {
										const rawItems = stage.items || [];
										const cleanItems = hideMicroConsumablesForPatient ? rawItems.filter((item) => !isMicroConsumable(item)) : rawItems;
										const itemsToRender = hideMicroConsumablesForPatient && cleanItems.length > 0 ? cleanItems : rawItems;
										const hiddenMicroCount = rawItems.length - itemsToRender.length;

										return (
											<div className="px-3 sm:px-4 pb-3 pt-1 border-t border-[var(--line)] bg-[var(--paper-soft)] space-y-2">
												{itemsToRender.map((item) => (
													<div key={item.id} className="flex items-center justify-between gap-2 py-1.5 border-b border-[var(--line-subtle)] last:border-0 text-xs">
														<div className="flex items-center gap-2 min-w-0">
															{item.toothNumber && (
																<span className="font-bold text-[var(--primary)] bg-[var(--primary-soft)] px-1.5 py-0.5 rounded text-[10px] shrink-0">
																	№{item.toothNumber}
																</span>
															)}
															<span className="text-[var(--ink)] line-clamp-2 leading-snug">{item.name}</span>
														</div>
														<div className="flex items-center gap-2 shrink-0">
															<span className="font-bold text-[var(--ink)]">{formatRubles(item.priceRub)}</span>
															{!isExpressMode && onRemoveItemFromStage && stage.id && (
																<DenteButton
																	variant="ghost"
																	size="sm"
																	onClick={() => onRemoveItemFromStage(stage.id!, item.id)}
																	className="!h-7 !w-7 !px-0 hover:!text-rose-600"
																	title="Удалить услугу из этапа"
																	aria-label="Удалить услугу из этапа"
																	leftIcon={<Trash2 className="w-3.5 h-3.5" />}
																/>
															)}
														</div>
													</div>
												))}

												{hiddenMicroCount > 0 && (
													<div className="px-2.5 py-1.5 rounded-lg bg-[var(--paper)] border border-[var(--line-subtle)] text-[11px] text-[var(--ink-muted)] flex items-center gap-1.5">
														<Sparkles className="w-3.5 h-3.5 text-[var(--primary)] shrink-0" />
														<span>Сопутствующие микро-расходники ({hiddenMicroCount} поз.) включены в стоимость процедур</span>
													</div>
												)}

												{/* Инлайн добавление процедуры в экспертном режиме */}
												{!isExpressMode && onAddItemToStage && stage.id && (
													<div className="pt-2">
														{isAddingToThis ? (
															<div className="p-2.5 rounded-xl bg-[var(--paper)] border border-[var(--line)] space-y-2 text-xs">
																<div className="font-bold text-[var(--ink)]">Добавление процедуры в этап:</div>
																<div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
																	<input
																		type="text"
																		placeholder="Название процедуры"
																		value={newItemName}
																		onChange={(e) => setNewItemName(e.target.value)}
																		className="sm:col-span-2 px-2.5 py-1.5 rounded-lg border border-[var(--line)] bg-[var(--paper)] text-[var(--ink)] text-xs"
																	/>
																	<div className="flex items-center gap-1.5">
																		<input
																			type="number"
																			placeholder="Зуб №"
																			value={newItemTooth}
																			onChange={(e) => setNewItemTooth(e.target.value)}
																			className="w-16 px-2 py-1.5 rounded-lg border border-[var(--line)] bg-[var(--paper)] text-[var(--ink)] text-xs"
																		/>
																		<input
																			type="number"
																			step="100"
																			placeholder="Цена ₽"
																			value={newItemPriceRub}
																			onChange={(e) => setNewItemPriceRub(Number(e.target.value))}
																			className="w-24 px-2 py-1.5 rounded-lg border border-[var(--line)] bg-[var(--paper)] text-[var(--ink)] text-xs font-bold"
																		/>
																	</div>
																</div>
																<div className="flex justify-end gap-2 pt-1">
																	<DenteButton variant="secondary" size="sm" onClick={() => setAddingToStageId(null)}>
																		Отмена
																	</DenteButton>
																	<DenteButton
																		variant="secondary"
																		size="sm"
																		onClick={() => handleAddCustomProcedure(stage.id!)}
																		className="!border-[var(--primary)]/30 !bg-[var(--primary-soft)] !text-[var(--primary)]"
																	>
																		Добавить
																	</DenteButton>
																</div>
															</div>
														) : (
															<DenteButton
																variant="ghost"
																size="sm"
																onClick={() => setAddingToStageId(stage.id || null)}
																className="!text-[var(--primary)]"
																leftIcon={<Plus className="w-3.5 h-3.5" />}
															>
																Добавить процедуру в этап
															</DenteButton>
														)}
													</div>
												)}
												{/* Действия с этапом: Наряд в ЗТЛ (Мандат 8aq, TASK-LAB-05) и Счет на этап */}
												<div className="pt-2 flex flex-wrap items-center justify-end gap-2">
													<DenteButton
														variant="secondary"
														size="md"
														onClick={() => {
															const stagePlanItems = stage.items.map((it) => ({
																id: it.id,
																name: it.name,
																title: it.name,
																nameRu: it.name,
																priceRub: it.priceRub,
																unitPriceRub: it.unitPriceRub,
																toothNumber: it.toothNumber,
																quantity: it.quantity,
																discountRub: it.discountRub,
															}));
															onOpenLabOrderForStage?.(stage);
															dispatchOpenLabOrderForStage(
																{
																	title: stage.title,
																	stageNumber: stage.stageNumber,
																	items: stagePlanItems,
																},
																stagePlanItems,
																treatmentPlanId,
																{ id: patientId, fullName: patientName },
															);
														}}
														className="max-md:min-h-[44px]"
														title="Создать заказ-наряд в зуботехническую лабораторию для процедур этого этапа"
														data-testid={`btn-lab-order-stage-${stage.stageNumber}`}
														leftIcon={<Box className="w-3.5 h-3.5 text-[var(--primary)]" />}
													>
														+ Наряд в ЗТЛ
													</DenteButton>

													{onGenerateStageInvoice && (
														<DenteButton
															variant="secondary"
															size="md"
															onClick={() => onGenerateStageInvoice(stage)}
															className="max-md:min-h-[44px] !border-[var(--primary)]/40 !bg-[var(--primary-soft)] !text-[var(--primary)]"
															title="Выставить счет на этот этап в кассу"
															data-testid={`btn-invoice-stage-${stage.stageNumber}`}
															leftIcon={<Receipt className="w-3.5 h-3.5" />}
														>
															Выставить счет на этап ({formatRubles(stage.totalRub)})
														</DenteButton>
													)}
												</div>
											</div>
										);
									})()}
								</div>
							);
						})}
					</div>
				)}
			</div>
			)}
		</div>
	);
};

export default StudioTiersAndStagesTab;
