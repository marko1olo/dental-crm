/**
 * StageMaterialsAccordionSection.tsx — RBAC-защищённая обёртка для монтирования
 * TreatmentPlanStageMaterialsAccordion в живых экранах планов лечения (TreatmentPlansTab, StudioTiersAndStagesTab).
 *
 * Мандат 8n: использует единый SSOT canAccessManagerialPnl (analytics.pnl).
 * doctor (в многокресельной клинике), registrar, curator -> 0px в DOM и 0 сетевых запросов склада.
 * owner, manager, accountant, head_doctor (и solo_doctor / one_chair) -> живая себестоимость и остатки.
 * Мандат 8v/8aa: тихое списание в минус без блокировки приёма; 0px шума, если по этапу нет норм расхода.
 */

import React, { useEffect, useMemo, useRef, useState } from "react";
import { rublesToKopecks, toExactKopecks, type StaffRole } from "@dental/shared";
import { canAccessManagerialPnl } from "../finance/pnl/dashboardModules/pnlRevenueModel";
import { useAppStore } from "../../store/appStore";
import { useSettingsStore } from "../../store/settingsStore";
import { useInventoryStore, type InventoryStockItem } from "../../store/inventoryStore";
import { calculateStageMaterialRequirements } from "./materialEngine/stageMaterialCalculations";
import type { InventoryItemLookup } from "./materialEngine/inventoryMatching";
import { TreatmentPlanStageMaterialsAccordion } from "./TreatmentPlanStageMaterialsAccordion";
import type { StageMaterialCostSummary, TreatmentPlanStage } from "./types";

export function canViewStageMaterialEconomics(
	role: string | null | undefined,
	clinicMode: string | null | undefined,
	explicitOverride?: boolean | undefined,
): boolean {
	if (explicitOverride !== undefined) return explicitOverride;
	return canAccessManagerialPnl(role, clinicMode);
}

/**
 * Адаптирует позиции useInventoryStore в формат движка норм расхода.
 * Позиции с нулевой/некорректной unitCostRub оставляются без unitCostKopecks,
 * чтобы движок не маскировал отсутствующую закупочную цену под бесплатные 0,00 ₽.
 */
export function adaptInventoryStoreItemsToLookup(
	items: readonly InventoryStockItem[],
): readonly InventoryItemLookup[] {
	return items.map((item) => {
		const hasExplicitKopecks =
			typeof item.unitCostKopecks === "number" &&
			Number.isSafeInteger(item.unitCostKopecks) &&
			item.unitCostKopecks >= 0;
		const hasRubFallback =
			!hasExplicitKopecks &&
			typeof item.unitCostRub === "number" &&
			Number.isFinite(item.unitCostRub) &&
			item.unitCostRub > 0;
		const resolvedUnitCostKopecks = hasExplicitKopecks
			? item.unitCostKopecks
			: hasRubFallback
				? rublesToKopecks(item.unitCostRub)
				: undefined;
		return {
			id: item.id,
			name: item.name,
			stockQuantity: item.stockQuantity,
			criticalThreshold: item.criticalThreshold,
			...(resolvedUnitCostKopecks !== undefined
				? { unitCostKopecks: resolvedUnitCostKopecks }
				: {}),
			...(item.sku ? { sku: item.sku } : {}),
			...(item.barcode ? { barcode: item.barcode } : {}),
			...(item.lotNumber ? { lotNumber: item.lotNumber } : {}),
			...(item.expirationDate ? { expirationDate: item.expirationDate } : {}),
		};
	});
}

/**
 * Подставляет serviceCode как code804n, если этап пришёл из threeTierMapper без поля code804n.
 * Сохраняет явный 0 в totalKopecks (не откатывается к устаревшему totalRub).
 */
export function normalizeStageForMaterialCalculations(
	stage: TreatmentPlanStage,
): TreatmentPlanStage {
	const hasFiniteKopecks =
		(typeof stage.totalKopecks === "bigint") ||
		(typeof stage.totalKopecks === "number" && Number.isFinite(stage.totalKopecks));
	const resolvedTotalKopecks = hasFiniteKopecks
		? toExactKopecks(stage.totalKopecks)
		: rublesToKopecks(Number.isFinite(stage.totalRub) ? stage.totalRub : 0);

	return {
		...stage,
		totalKopecks: resolvedTotalKopecks,
		items: stage.items.map((item) => {
			const trimmedCode = item.code804n?.trim() ?? "";
			const fallbackServiceCode = item.serviceCode?.trim() ?? "";
			if (trimmedCode || !fallbackServiceCode) {
				return item;
			}
			return {
				...item,
				code804n: fallbackServiceCode,
			};
		}),
	};
}

export function computeStageMaterialSummary(
	stage: TreatmentPlanStage,
	inventoryItems?: readonly InventoryItemLookup[] | undefined,
): StageMaterialCostSummary {
	const normalizedStage = normalizeStageForMaterialCalculations(stage);
	return calculateStageMaterialRequirements(normalizedStage, inventoryItems);
}

export interface StageMaterialEconomicsAccessParams {
	readonly userRole?: StaffRole | undefined;
	readonly clinicMode?: string | null | undefined;
	readonly canViewMaterialsEconomics?: boolean | undefined;
	readonly inventoryItems?: readonly InventoryItemLookup[] | undefined;
}

export interface StageMaterialEconomicsAccessResult {
	readonly hasPnlAccess: boolean;
	readonly effectiveInventoryItems: readonly InventoryItemLookup[] | undefined;
}

/**
 * Единая точка RBAC-проверки и однократной фоновой загрузки остатков склада (без retry-шторма).
 * Вызывается один раз на экран/вкладку, а не внутри цикла этапов.
 */
export function useStageMaterialEconomicsAccess(
	params: StageMaterialEconomicsAccessParams,
): StageMaterialEconomicsAccessResult {
	const storeRole = useAppStore((s) => s.selectedWorkspaceRole);
	const storeDashboardMode = useAppStore(
		(s) => s.dashboard?.clinicSettings?.profile?.mode ?? null,
	);
	const storeSettingsMode = useSettingsStore((s) => s.clinicMode);
	const organizationId = useAppStore(
		(s) => s.dashboard?.clinicSettings?.profile?.organizationId ?? null,
	);
	const storeInventoryItems = useInventoryStore((s) => s.items);
	const lastFetchedOrgId = useInventoryStore((s) => s.lastFetchedOrgId);
	const isInventoryLoading = useInventoryStore((s) => s.isLoading);

	const effectiveRole = params.userRole ?? storeRole;
	const effectiveClinicMode =
		params.clinicMode !== undefined
			? params.clinicMode
			: (storeDashboardMode ?? storeSettingsMode);
	const hasPnlAccess = canViewStageMaterialEconomics(
		effectiveRole,
		effectiveClinicMode,
		params.canViewMaterialsEconomics,
	);

	const attemptedOrgIdRef = useRef<string | null>(null);
	useEffect(() => {
		if (!hasPnlAccess || params.inventoryItems !== undefined || typeof window === "undefined") {
			return;
		}
		if (!organizationId || lastFetchedOrgId === organizationId || isInventoryLoading) {
			return;
		}
		if (attemptedOrgIdRef.current === organizationId) {
			return;
		}
		attemptedOrgIdRef.current = organizationId;
		void useInventoryStore.getState().fetchItems(organizationId);
	}, [hasPnlAccess, params.inventoryItems, organizationId, lastFetchedOrgId, isInventoryLoading]);

	const effectiveInventoryItems = useMemo<readonly InventoryItemLookup[] | undefined>(() => {
		if (!hasPnlAccess) return undefined;
		if (params.inventoryItems !== undefined) return params.inventoryItems;
		if (storeInventoryItems.length === 0) return undefined;
		return adaptInventoryStoreItemsToLookup(storeInventoryItems);
	}, [hasPnlAccess, params.inventoryItems, storeInventoryItems]);

	return { hasPnlAccess, effectiveInventoryItems };
}

export interface StageMaterialsAccordionItemProps {
	readonly stage: TreatmentPlanStage;
	readonly inventoryItems?: readonly InventoryItemLookup[] | undefined;
	readonly flushInsidePaddedCard?: boolean | undefined;
	readonly showStageHeading?: boolean | undefined;
	readonly initialExpanded?: boolean | undefined;
}

export const StageMaterialsAccordionItem: React.FC<StageMaterialsAccordionItemProps> = ({
	stage,
	inventoryItems,
	flushInsidePaddedCard = false,
	showStageHeading = false,
	initialExpanded = false,
}) => {
	const [showMaterials, setShowMaterials] = useState<boolean>(initialExpanded);
	const materialSummary = useMemo(
		() => computeStageMaterialSummary(stage, inventoryItems),
		[stage, inventoryItems],
	);

	if (materialSummary.items.length === 0) {
		return null;
	}

	const wrapperClass = flushInsidePaddedCard
		? "-mx-3 sm:-mx-4 px-[1.125rem] overflow-x-clip"
		: "overflow-x-clip";

	return (
		<div
			className={wrapperClass}
			data-testid={`stage-materials-economics-${stage.stageNumber}`}
		>
			{showStageHeading && (
				<div className="pt-2 text-xs font-semibold text-[var(--ink-muted)] truncate">
					{stage.title}
				</div>
			)}
			<TreatmentPlanStageMaterialsAccordion
				showMaterials={showMaterials}
				setShowMaterials={setShowMaterials}
				presentationMaterials={materialSummary.items}
				materialSummary={materialSummary}
			/>
		</div>
	);
};

export interface StageMaterialsSummarySectionProps {
	readonly stages: readonly TreatmentPlanStage[];
	readonly userRole?: StaffRole | undefined;
	readonly clinicMode?: string | null | undefined;
	readonly canViewMaterialsEconomics?: boolean | undefined;
	readonly inventoryItems?: readonly InventoryItemLookup[] | undefined;
	readonly initialExpanded?: boolean | undefined;
}

export const StageMaterialsSummarySection: React.FC<StageMaterialsSummarySectionProps> = ({
	stages,
	userRole,
	clinicMode,
	canViewMaterialsEconomics,
	inventoryItems,
	initialExpanded = false,
}) => {
	const { hasPnlAccess, effectiveInventoryItems } = useStageMaterialEconomicsAccess({
		userRole,
		clinicMode,
		canViewMaterialsEconomics,
		inventoryItems,
	});

	const stageSummaries = useMemo(() => {
		if (!hasPnlAccess || stages.length === 0) return [];
		return stages
			.map((stage) => ({
				stage,
				summary: computeStageMaterialSummary(stage, effectiveInventoryItems),
			}))
			.filter((entry) => entry.summary.items.length > 0);
	}, [hasPnlAccess, stages, effectiveInventoryItems]);

	if (!hasPnlAccess || stageSummaries.length === 0) {
		return null;
	}

	return (
		<section
			className="rounded-2xl border border-[var(--line)] bg-[var(--paper)] px-[1.125rem] py-2 overflow-x-clip"
			data-testid="treatment-plan-materials-economics-section"
			aria-label="Расход материалов и себестоимость по этапам"
		>
			{stageSummaries.map(({ stage }, idx) => (
				<StageMaterialsAccordionItem
					key={stage.id || `stage-mat-${stage.stageNumber}-${idx}`}
					stage={stage}
					inventoryItems={effectiveInventoryItems}
					showStageHeading={true}
					initialExpanded={initialExpanded}
				/>
			))}
		</section>
	);
};
