/**
 * StudioTiersAndStagesTab.tsx — Вкладка 3 тарифов и клинических этапов в студии планов лечения.
 * Мандаты 8b, 8al: Десктопная сетка + Apple HIG Segmented Control для смартфонов (390x844).
 * Мандат 8e: Автономия врача — скидки до 100%, кнопки никогда не disabled, 0 блокировок.
 * Мандат 8x: Чистый клинический язык без канцелярита («Варианты и тарифы», «Этапы и стоимость»).
 */

import React, { useMemo, useState } from "react";
import type {
	StaffRole,
	Synthesize3TierPlanResponse,
	TreatmentPlanTierVariant,
} from "@dental/shared";
import { formatPlural } from "@dental/shared/intl";
import { Check, Sparkles, Calendar, ChevronDown, ChevronUp, Plus, Trash2, FileText, Receipt, Box, Filter } from "lucide-react";
import { WheelerToothArch } from "../../odontogram/WheelerToothArch";
import { createDefaultAdultTeethData, type ToothData as OdontogramToothData } from "../../odontogram/ToothChart";
import type {
	TreatmentPlanTier,
	TreatmentPlanTierId,
	TreatmentPlanItem,
	TreatmentPlanStage,
	TreatmentPlanStageStatus,
} from "../treatmentPlanTypes";
import { formatRubles } from "../treatmentPlanTypes";
import { TreatmentPlanStageStatusMenu } from "../TreatmentPlanStageStatusMenu";
import type {
	SavedTreatmentPlanOption,
	ServerTreatmentPlanStatus,
} from "../studioModules/useStudioPlanLifecycle";
import { isMicroConsumable } from "../treatmentPlanConsumables";
import { ThreeTierComparisonPanel, ThreeTierQuickSynthesizerBar } from "../threeTier";
import {
	StageMaterialsAccordionItem,
	useStageMaterialEconomicsAccess,
} from "../StageMaterialsAccordionSection";
import type { InventoryItemLookup } from "../materialEngine/inventoryMatching";
import { dispatchOpenLabOrderForStage } from "../../visit/visitPlanStageHandoffEvents";
import { DenteBadge } from "../../ui/DenteBadge";
import { DenteButton } from "../../ui/DenteButton";
import { DenteInput } from "../../ui/DenteInput";
import { DenteSelect } from "../../ui/DenteSelect";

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
	readonly teethData?: readonly OdontogramToothData[] | undefined;
	readonly synthesized3TierPlan?: Synthesize3TierPlanResponse | null | undefined;
	readonly isHydratingPlans?: boolean | undefined;
	readonly highlightedTooth?: number | null | undefined;
	readonly onHighlightTooth?: ((toothNumber: number | null) => void) | undefined;
	readonly onApplySynthesizedPlan?: ((result: Synthesize3TierPlanResponse) => void) | undefined;
	readonly onSelectSynthesizedVariant?: ((variant: TreatmentPlanTierVariant) => void) | undefined;
	readonly installmentMonths?: 3 | 6 | 12 | 24 | undefined;
	readonly onChangeInstallmentMonths?: ((months: 3 | 6 | 12 | 24) => void) | undefined;
	readonly planStatus?: ServerTreatmentPlanStatus | undefined;
	readonly onUpdatePlanStatus?: ((status: ServerTreatmentPlanStatus) => void) | undefined;
	readonly savedPlansList?: readonly SavedTreatmentPlanOption[] | undefined;
	readonly onSelectSavedPlanById?: ((planId: string) => void) | undefined;
	readonly onUpdateStageStatus?: ((stage: TreatmentPlanStage, status: TreatmentPlanStageStatus) => void) | undefined;
	readonly userRole?: StaffRole | undefined;
	readonly clinicMode?: string | null | undefined;
	readonly canViewMaterialsEconomics?: boolean | undefined;
	readonly inventoryItems?: readonly InventoryItemLookup[] | undefined;
	readonly initialMaterialsExpanded?: boolean | undefined;
}

const formatStagesCount = (count: number): string =>
	formatPlural("ru-RU", Math.max(0, Math.round(count)), {
		one: "{count} этап",
		few: "{count} этапа",
		many: "{count} этапов",
		other: "{count} этапов",
	});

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
	teethData,
	synthesized3TierPlan = null,
	isHydratingPlans = false,
	highlightedTooth = null,
	onHighlightTooth,
	onApplySynthesizedPlan,
	onSelectSynthesizedVariant,
	installmentMonths,
	onChangeInstallmentMonths,
	planStatus = "Draft",
	onUpdatePlanStatus,
	savedPlansList = [],
	onSelectSavedPlanById,
	onUpdateStageStatus,
	userRole,
	clinicMode,
	canViewMaterialsEconomics,
	inventoryItems,
	initialMaterialsExpanded = false,
}) => {
	const {
		hasPnlAccess: canViewMaterialsCost,
		effectiveInventoryItems,
	} = useStageMaterialEconomicsAccess({
		userRole,
		clinicMode,
		canViewMaterialsEconomics,
		inventoryItems,
	});
	const sanitizedActiveTitle = activeTier.title.replace(/^[^a-zA-Zа-яА-Я0-9]+/, "");
	const [addingToStageId, setAddingToStageId] = useState<string | null>(null);
	const [openStatusMenuStageKey, setOpenStatusMenuStageKey] = useState<string | null>(null);
	const [newItemName, setNewItemName] = useState<string>("");
	const [newItemPriceRub, setNewItemPriceRub] = useState<number>(0);
	const [newItemTooth, setNewItemTooth] = useState<string>("");
	const [isToothFilterExpanded, setIsToothFilterExpanded] = useState<boolean>(
		() => highlightedTooth !== null,
	);
	const [isSynthesizerOpen, setIsSynthesizerOpen] = useState<boolean>(false);

	const effectiveArchTeeth = useMemo<readonly OdontogramToothData[]>(() => {
		const base = createDefaultAdultTeethData();
		const byTooth = new Map<number, OdontogramToothData>(base.map((t) => [t.toothNumber, t]));
		if (teethData) {
			for (const t of teethData) {
				byTooth.set(t.toothNumber, t);
			}
		}
		for (const stg of activeTier.stages) {
			for (const item of stg.items || []) {
				if (item.toothNumber && !byTooth.has(item.toothNumber)) {
					byTooth.set(item.toothNumber, { toothNumber: item.toothNumber, state: "Caries" });
				} else if (item.toothNumber) {
					const existing = byTooth.get(item.toothNumber);
					if (existing && existing.state === "Healthy") {
						byTooth.set(item.toothNumber, { ...existing, state: "Caries" });
					}
				}
			}
		}
		return Array.from(byTooth.values());
	}, [teethData, activeTier.stages]);

	const planTeethSet = useMemo(() => {
		const set = new Set<number>(selectedTeeth);
		for (const stg of activeTier.stages) {
			for (const item of stg.items || []) {
				if (item.toothNumber) set.add(item.toothNumber);
			}
		}
		return set;
	}, [selectedTeeth, activeTier.stages]);

	const displayedStages = useMemo(() => {
		if (highlightedTooth === null) return activeTier.stages;
		return activeTier.stages.filter((stg) =>
			(stg.items || []).some((it) => it.toothNumber === highlightedTooth),
		);
	}, [activeTier.stages, highlightedTooth]);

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

	const hasAnyStageItems = activeTier.stages.some((stg) => (stg.items?.length ?? 0) > 0);
	const hasAnyPlanPrice =
		activeTier.totalRub > 0 ||
		computedTiers.some((t) => (t.totalKopecks ?? 0) > 0 || t.totalRub > 0);
	const hasPlanContent = hasAnyStageItems || hasAnyPlanPrice || Boolean(synthesized3TierPlan);
	const showToothFilterBar =
		hasPlanContent ||
		highlightedTooth !== null ||
		effectiveArchTeeth.some((t) => t.state !== "Healthy");

	const renderToothFilterSection = () => (
		<section
			className="rounded-xl border border-[var(--line)] bg-[var(--paper-soft)]/70 px-2.5 py-0.5 sm:py-1 space-y-0.5"
			data-testid="studio-odontogram-tooth-filter"
		>
			<div className="flex flex-wrap items-center justify-between gap-2">
				<div className="flex items-center gap-2 min-w-0">
					<Filter className="w-3.5 h-3.5 text-[var(--primary-text)] shrink-0" />
					<span className="text-xs font-semibold text-[var(--ink)]">
						<span className="hidden sm:inline">Фильтр сметы по зубу</span>
						<span className="sm:hidden">Фильтр по зубу</span>
					</span>
					{highlightedTooth !== null ? (
						<DenteBadge tone="accent">Зуб №{highlightedTooth}</DenteBadge>
					) : (
						<span className="text-xs text-[var(--ink-muted)] hidden sm:inline">
							Нажмите на зуб — оставим только его процедуры
						</span>
					)}
				</div>
				<div className="flex items-center gap-1.5 shrink-0">
					{highlightedTooth !== null && (
						<DenteButton
							type="button"
							variant="secondary"
							size="sm"
							data-testid="btn-studio-clear-tooth-filter"
							onClick={() => onHighlightTooth?.(null)}
						>
							Показать все
						</DenteButton>
					)}
					{onApplySynthesizedPlan && hasPlanContent && (
						<DenteButton
							type="button"
							variant="secondary"
							size="sm"
							data-testid="btn-studio-toggle-synthesizer"
							onClick={() => setIsSynthesizerOpen((prev) => !prev)}
							leftIcon={<Sparkles className="w-3.5 h-3.5 text-[var(--primary-text)] shrink-0" />}
						>
							Подбор
						</DenteButton>
					)}
					<DenteButton
						type="button"
						variant="ghost"
						size="sm"
						data-testid="btn-studio-toggle-tooth-filter"
						onClick={() => setIsToothFilterExpanded((prev) => !prev)}
						leftIcon={
							isToothFilterExpanded ? (
								<ChevronUp className="w-3.5 h-3.5 shrink-0" />
							) : (
								<ChevronDown className="w-3.5 h-3.5 shrink-0" />
							)
						}
					>
						<span className="hidden sm:inline">
							{isToothFilterExpanded ? "Скрыть формулу" : "Зубная формула"}
						</span>
						<span className="sm:hidden">
							{isToothFilterExpanded ? "Скрыть" : "Формула"}
						</span>
					</DenteButton>
				</div>
			</div>
			{isToothFilterExpanded && (
				<WheelerToothArch
					teethData={effectiveArchTeeth}
					selectedTeeth={
						highlightedTooth !== null
							? [highlightedTooth]
							: Array.from(planTeethSet)
					}
					mode="compact_preview"
					renderMode="raster3d"
					zoom={0.27}
					showHistoryChronicleOnSelect={false}
					hideRenderModeSwitcher={true}
					hidePerspectiveSwitcher={true}
					onToothClick={(_, num) => {
						if (num && onHighlightTooth) {
							onHighlightTooth(highlightedTooth === num ? null : num);
						}
					}}
				/>
			)}
		</section>
	);

	return (
		<div className={hasPlanContent ? "space-y-1" : "space-y-1 max-sm:space-y-0.5 sm:space-y-2.5"} data-testid="studio-tiers-stages-tab">
			{/* Компактный фильтр сметы по зубной формуле Wheeler (сверху при заполненном плане или выбранном зубе) */}
			{(hasPlanContent || highlightedTooth !== null) && renderToothFilterSection()}

			{/* 3-тарифный презентер вариантов плана */}
			{hasPlanContent && (
				<ThreeTierComparisonPanel
					data={synthesized3TierPlan}
					tiers={computedTiers}
					selectedTierId={selectedTierId}
					highlightedTooth={highlightedTooth}
					onHighlightTooth={onHighlightTooth}
					onSelectTier={onSelectTierId}
					onSelectVariant={onSelectSynthesizedVariant}
					onOpenCatalogPicker={onAddCustomStage ?? onResetToCanonical}
					hideMobileThumbBar={true}
					installmentMonths={installmentMonths}
					onChangeInstallmentMonths={onChangeInstallmentMonths}
				/>
			)}

			{/* Быстрый подбор 3 вариантов по прейскуранту и снимку (на пустом плане — сразу сверху!) */}
			{!isHydratingPlans && onApplySynthesizedPlan && (isSynthesizerOpen || !hasPlanContent) && (
				<ThreeTierQuickSynthesizerBar
					patientId={patientId}
					selectedTeeth={selectedTeeth}
					highlightedTooth={highlightedTooth}
					onHighlightTooth={onHighlightTooth}
					onSynthesized={onApplySynthesizedPlan}
					hasResult={Boolean(synthesized3TierPlan)}
					defaultCollapsed={false}
				/>
			)}

			{/* Типовые сметы (для пустого плана — сразу под быстрым подбором, без обрыва справа на 390px) */}
			{!isHydratingPlans && !hasPlanContent && (
				<div
					className="flex flex-wrap items-center gap-1 sm:gap-1.5 text-xs"
					data-testid="empty-plan-preset-chips"
				>
					<span className="text-[var(--muted)] font-medium shrink-0 flex items-center gap-1 mr-0.5 sm:mr-1">
						<Sparkles className="w-3.5 h-3.5 text-[var(--primary-text)] shrink-0" />
						<span className="hidden sm:inline">Типовые сметы:</span>
						<span className="sm:hidden">Сметы:</span>
					</span>
					{[
						{ label: "Кариес", code: "K02" },
						{ label: "Пульпит", code: "K04" },
						{ label: "Имплантация", code: "K08" },
					].map((p) => (
						<DenteButton
							key={p.code}
							variant="secondary"
							size="sm"
							onClick={() => onSelectDiagnosisPreset(p.code)}
							className="shrink-0 max-md:min-h-[44px] max-md:!px-2.5"
						>
							{p.label}
						</DenteButton>
					))}
					<DenteButton
						variant="secondary"
						size="sm"
						onClick={onResetToCanonical}
						className="shrink-0 max-md:min-h-[44px] max-md:!px-2.5"
					>
						Полный комплекс
					</DenteButton>
				</div>
			)}

			{/* На пустом плане одонтограмма остаётся доступной по раскрытию, не съедая первый экран */}
			{!hasPlanContent && highlightedTooth === null && showToothFilterBar && renderToothFilterSection()}

			{/* Клинические этапы лечения и процедуры FDI 11–48 (в Экспресс-режиме этапы уже встроены в карточки тарифов выше) */}
			{isHydratingPlans && activeTier.stages.length === 0 ? (
				<div
					className="p-6 rounded-2xl border border-[var(--line)] bg-[var(--paper-soft)] space-y-3 animate-pulse"
					data-testid="treatment-plan-hydrating-skeleton"
					aria-label="Загружаем план лечения"
				>
					<div className="h-4 w-48 rounded bg-[var(--line)]/60" />
					<div className="grid grid-cols-1 md:grid-cols-3 gap-3">
						<div className="h-28 rounded-xl bg-[var(--line)]/40" />
						<div className="h-28 rounded-xl bg-[var(--line)]/40" />
						<div className="h-28 rounded-xl bg-[var(--line)]/40" />
					</div>
				</div>
			) : (!isExpressMode || !hasPlanContent) && (
			<div className={hasPlanContent ? "space-y-2.5" : "space-y-1 sm:space-y-2.5"}>
				<div className={`${!hasPlanContent ? "hidden sm:flex" : "flex"} items-center justify-between flex-wrap gap-2`}>
					<h4 className="text-xs sm:text-sm font-semibold text-[var(--muted)] m-0">
						{!hasPlanContent
							? `Состав плана «${sanitizedActiveTitle}» · пока пусто`
							: isExpressMode
								? `Состав плана «${sanitizedActiveTitle}»`
								: `Этапы и процедуры плана «${sanitizedActiveTitle}»`}
					</h4>
					<div className="flex flex-wrap items-center gap-2">
						{hasPlanContent && savedPlansList.length > 1 && onSelectSavedPlanById && (
							<div className="min-w-[200px] max-w-full sm:min-w-[256px] sm:w-auto sm:max-w-[380px]">
								<DenteSelect
									ariaLabel="Сохранённые планы лечения"
									placeholder={sanitizedActiveTitle ? `План: ${sanitizedActiveTitle}` : "Новый план лечения"}
									testId="select-saved-treatment-plan"
									value={
										savedPlansList.some((p) => p.id === treatmentPlanId)
											? (treatmentPlanId ?? "")
											: (savedPlansList[0]?.id ?? "")
									}
									onChange={(val) => {
										if (val) onSelectSavedPlanById(val);
									}}
									options={savedPlansList.map((p) => ({
										value: p.id,
										label: p.name,
									}))}
								/>
							</div>
						)}
						{hasPlanContent && treatmentPlanId && onUpdatePlanStatus && (
							<div className="min-w-[150px] max-w-full sm:w-44">
								<DenteSelect
									ariaLabel="Статус плана лечения"
									placeholder="Статус плана"
									testId="select-treatment-plan-status"
									value={planStatus}
									onChange={(val) => {
										if (
											val === "Draft" ||
											val === "Active" ||
											val === "Approved" ||
											val === "Completed" ||
											val === "Rejected"
										) {
											onUpdatePlanStatus(val);
										}
									}}
									options={[
										{ value: "Draft", label: "Черновик" },
										{ value: "Active", label: "В работе" },
										{ value: "Approved", label: "Утверждён" },
										{ value: "Completed", label: "Завершён" },
										{ value: "Rejected", label: "Отклонён" },
									]}
								/>
							</div>
						)}
						{hasPlanContent && (
							<span className="text-xs text-[var(--muted)] font-medium">
								{`${formatStagesCount(displayedStages.length)} · Итого ${formatRubles(activeTier.totalRub)}`}
							</span>
						)}
					</div>
				</div>

				{!hasPlanContent ? (
					<div
						className="tp-empty-plan-card px-2.5 py-1.5 max-sm:py-1 sm:px-4 sm:py-3 rounded-xl border border-dashed border-[var(--line-strong,#94a3b8)] bg-[var(--paper-soft)]/60 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-1 sm:gap-2.5"
						data-testid="treatment-plan-empty-state"
					>
						<div className="flex items-center gap-2.5 min-w-0">
							<div className="hidden sm:flex w-8 h-8 rounded-lg bg-[var(--primary-soft)] text-[var(--primary-text)] items-center justify-center shrink-0">
								<FileText className="w-4 h-4" />
							</div>
							<div className="min-w-0">
								<h4 className="text-sm font-semibold text-[var(--ink)] m-0 leading-tight">В плане пока нет процедур</h4>
								<p className="hidden sm:block text-xs text-[var(--muted)] m-0 leading-snug">
									Опишите лечение выше, чтобы рассчитать 3 варианта, или добавьте процедуры вручную
								</p>
							</div>
						</div>
						<div className="flex flex-wrap items-center gap-1 sm:gap-2 shrink-0">
							<DenteButton
								variant="secondary"
								size="sm"
								onClick={() => {
									if (onGenerateFromTeeth) {
										onGenerateFromTeeth();
									} else {
										onSelectDiagnosisPreset("K02");
									}
								}}
								className="shrink-0 max-md:min-h-[44px] max-md:!px-2"
								data-testid="btn-generate-from-formula"
								leftIcon={<Sparkles className="w-3.5 h-3.5 text-[var(--primary-text)] shrink-0" />}
							>
								<span className="max-sm:hidden">Из зубной формулы</span>
								<span className="sm:hidden">Из формулы</span>
							</DenteButton>

							<DenteButton
								variant="secondary"
								size="sm"
								onClick={onResetToCanonical}
								className="shrink-0 max-md:min-h-[44px] max-md:!px-2"
								data-testid="btn-canonical-protocol"
								leftIcon={<Check className="w-3.5 h-3.5 text-[var(--primary-text)] shrink-0" />}
							>
								Полный курс
							</DenteButton>

							<DenteButton
								variant="secondary"
								size="sm"
								onClick={() => {
									if (onAddCustomStage) {
										onAddCustomStage();
									} else {
										onResetToCanonical();
									}
								}}
								className="shrink-0 max-md:min-h-[44px] max-md:!px-2"
								data-testid="btn-add-procedure-empty"
								leftIcon={<Plus className="w-3.5 h-3.5 text-[var(--ink-muted)] shrink-0" />}
							>
								Добавить процедуру
							</DenteButton>
						</div>
					</div>
				) : displayedStages.length === 0 && highlightedTooth !== null ? (
					<div
						className="rounded-xl border border-[var(--line)] bg-[var(--paper-soft)] p-4 text-center space-y-2"
						data-testid="studio-tooth-filter-empty"
					>
						<div className="text-xs font-medium text-[var(--ink)]">
							По зубу №{highlightedTooth} процедур в текущем плане нет
						</div>
						<DenteButton
							type="button"
							variant="secondary"
							size="sm"
							onClick={() => onHighlightTooth?.(null)}
						>
							Показать весь план
						</DenteButton>
					</div>
				) : (
					<div className="space-y-2.5">
						{displayedStages.map((stage) => {
							const stageKey = stage.id || `stage-${stage.stageNumber}`;
							const isExpanded = Boolean(highlightedTooth !== null || (stage.id && expandedStageId === stage.id));
							const isAddingToThis = addingToStageId === stage.id;

							return (
								<div key={stageKey} className="tp-stage-card rounded-2xl border border-[var(--line)] bg-[var(--paper)] overflow-visible shadow-xs">
									<div className="flex flex-wrap items-center justify-between gap-2 p-3 sm:p-4">
										<DenteButton
											variant="ghost"
											size="lg"
											onClick={() => stage.id && onToggleExpandStage(stage.id)}
											className="tp-stage-header-btn !flex-1 !min-w-[200px] sm:!min-w-0 !h-auto !p-0 !rounded-none !justify-start text-left"
										>
											<div className="flex items-center gap-3 min-w-0">
												<div className="tp-stage-badge w-7 h-7 rounded-lg bg-[var(--primary-soft)] text-[var(--primary-text)] font-black text-xs flex items-center justify-center shrink-0">
													{stage.stageNumber}
												</div>
												<div className="min-w-0 text-left">
													<div className="text-xs sm:text-sm font-bold text-[var(--ink)] truncate">{stage.title}</div>
													<div className="text-[11px] text-[var(--ink-muted)] line-clamp-2 leading-tight font-normal">{stage.subtitle}</div>
												</div>
											</div>
										</DenteButton>

										<div className="flex items-center gap-2.5 shrink-0">
											{onUpdateStageStatus && (
												<TreatmentPlanStageStatusMenu
													stage={stage}
													currentStatus={stage.status || "draft"}
													isStatusMenuOpen={openStatusMenuStageKey === stageKey}
													setIsStatusMenuOpen={(next) => {
														setOpenStatusMenuStageKey((prev) => {
															const resolved = typeof next === "function" ? next(prev === stageKey) : next;
															return resolved ? stageKey : null;
														});
													}}
													onSelectStatus={(newStatus, e) => {
														e?.stopPropagation();
														setOpenStatusMenuStageKey(null);
														onUpdateStageStatus(stage, newStatus);
													}}
												/>
											)}
											<div className="text-right">
												<div className="text-xs sm:text-sm font-black text-[var(--ink)]">{formatRubles(stage.totalRub)}</div>
												<div className="text-[10px] text-[var(--ink-muted)] flex items-center gap-1 justify-end font-normal">
													<Calendar className="w-3 h-3" />
													{formatPlural("ru-RU", Math.max(0, Math.round(stage.estimatedVisits || 0)), {
														one: "{count} визит",
														few: "{count} визита",
														many: "{count} визитов",
														other: "{count} визитов",
													})}{" "}
													· {stage.estimatedWeeks} нед.
												</div>
											</div>
											<DenteButton
												type="button"
												variant="ghost"
												size="sm"
												onClick={() => stage.id && onToggleExpandStage(stage.id)}
												aria-label={isExpanded ? "Свернуть этап" : "Развернуть этап"}
												className="!px-1"
												leftIcon={isExpanded ? <ChevronUp className="w-4 h-4 text-[var(--ink-muted)]" /> : <ChevronDown className="w-4 h-4 text-[var(--ink-muted)]" />}
											/>
										</div>
									</div>

									{/* Состав процедур этапа */}
									{isExpanded && (() => {
										const stageId = stage.id;
										const rawItems = stage.items || [];
										const toothScopedItems =
											highlightedTooth !== null
												? rawItems.filter((item) => item.toothNumber === highlightedTooth)
												: rawItems;
										const cleanItems = hideMicroConsumablesForPatient
											? toothScopedItems.filter((item) => !isMicroConsumable(item))
											: toothScopedItems;
										const itemsToRender =
											hideMicroConsumablesForPatient && cleanItems.length > 0
												? cleanItems
												: toothScopedItems;
										const hiddenMicroCount = toothScopedItems.length - itemsToRender.length;

										return (
											<div className="px-3 sm:px-4 pb-3 pt-1 border-t border-[var(--line)] bg-[var(--paper-soft)] space-y-2">
												{itemsToRender.map((item) => (
													<div key={item.id} className="flex items-center justify-between gap-2 py-1.5 border-b border-[var(--line-subtle)] last:border-0 text-xs">
														<div className="flex items-center gap-2 min-w-0">
															{item.toothNumber && (
																<span className="font-bold text-[var(--primary-text)] bg-[var(--primary-soft)] px-1.5 py-0.5 rounded text-[11px] shrink-0">
																	№{item.toothNumber}
																</span>
															)}
															<span className="text-[var(--ink)] max-sm:whitespace-normal max-sm:break-words sm:line-clamp-2 leading-snug">{item.name}</span>
														</div>
														<div className="flex items-center gap-2 shrink-0">
															<span className="font-bold text-[var(--ink)]">{formatRubles(item.priceRub)}</span>
															{!isExpressMode && onRemoveItemFromStage && stageId && (
																<DenteButton
																	variant="ghost"
																	size="sm"
																	onClick={() => onRemoveItemFromStage(stageId, item.id)}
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
														<Sparkles className="w-3.5 h-3.5 text-[var(--primary-text)] shrink-0" />
														<span>Сопутствующие микро-расходники ({hiddenMicroCount} поз.) включены в стоимость процедур</span>
													</div>
												)}

												{/* Инлайн добавление процедуры в экспертном режиме */}
												{!isExpressMode && onAddItemToStage && stageId && (
													<div className="pt-2">
														{isAddingToThis ? (
															<div className="p-2.5 rounded-xl bg-[var(--paper)] border border-[var(--line)] space-y-2 text-xs">
																<div className="font-bold text-[var(--ink)]">Добавление процедуры в этап:</div>
																<div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
																	<DenteInput
																		type="text"
																		placeholder="Название процедуры"
																		value={newItemName}
																		onChange={(e) => setNewItemName(e.target.value)}
																		containerClassName="sm:col-span-2"
																		className="text-xs"
																	/>
																	<div className="flex items-center gap-1.5">
																		<DenteInput
																			type="number"
																			placeholder="Зуб №"
																			value={newItemTooth}
																			onChange={(e) => setNewItemTooth(e.target.value)}
																			containerClassName="!w-20 shrink-0"
																			className="text-xs"
																		/>
																		<DenteInput
																			type="number"
																			step="100"
																			placeholder="Цена ₽"
																			value={newItemPriceRub}
																			onChange={(e) => setNewItemPriceRub(Number(e.target.value))}
																			containerClassName="!w-28 shrink-0"
																			className="text-xs font-bold"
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
																		onClick={() => handleAddCustomProcedure(stageId)}
																		className="text-[var(--primary-text)]"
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
																className="text-[var(--primary-text)]"
																leftIcon={<Plus className="w-3.5 h-3.5" />}
															>
																Добавить процедуру в этап
															</DenteButton>
														)}
													</div>
												)}
												{canViewMaterialsCost && (
													<StageMaterialsAccordionItem
														stage={stage}
														inventoryItems={effectiveInventoryItems}
														flushInsidePaddedCard
														initialExpanded={initialMaterialsExpanded}
													/>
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
														leftIcon={<Box className="w-3.5 h-3.5 text-[var(--primary-text)]" />}
													>
														+ Наряд в ЗТЛ
													</DenteButton>

													{onGenerateStageInvoice && (
														<DenteButton
															variant="secondary"
															size="md"
															onClick={() => onGenerateStageInvoice(stage)}
															className="max-md:min-h-[44px] text-[var(--primary-text)]"
															title="Выставить счёт на этот этап в кассу"
															data-testid={`btn-invoice-stage-${stage.stageNumber}`}
															leftIcon={<Receipt className="w-3.5 h-3.5" />}
														>
															Выставить счёт на этап ({formatRubles(stage.totalRub)})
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
