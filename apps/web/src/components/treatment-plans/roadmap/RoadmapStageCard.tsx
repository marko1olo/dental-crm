import React, { useMemo, useState } from "react";
import type { StaffRole } from "@dental/shared";
import { toExactKopecks } from "@dental/shared";
import { useAppStore } from "../../../store/appStore";
import { calculateStageMaterialRequirements } from "../materialEngine/stageMaterialCalculations.js";
import type { InventoryItemLookup } from "../materialEngine/inventoryMatching.js";
import { TreatmentPlanStageMaterialsAccordion } from "../TreatmentPlanStageMaterialsAccordion.js";
import type { TreatmentPlanStage } from "../types.js";
import { RoadmapStageClinicalDetails } from "./card/RoadmapStageClinicalDetails.js";
import { RoadmapStageFooter } from "./card/RoadmapStageFooter.js";
import { RoadmapStageHeader } from "./card/RoadmapStageHeader.js";
import { RoadmapStageProceduresTable } from "./card/RoadmapStageProceduresTable.js";
import { useRoadmapStageHandoff } from "./card/useRoadmapStageHandoff.js";
import type { RoadmapStageData } from "./types.js";

const PNL_ALLOWED_ROLES: ReadonlySet<StaffRole> = new Set([
	"owner",
	"manager",
	"head_doctor",
	"accountant",
]);

export interface RoadmapStageCardProps {
	stage: RoadmapStageData;
	isExpanded: boolean;
	onToggle: () => void;
	planId?: string | undefined;
	effectivePlanNumber?: string | undefined;
	patientId?: string | undefined;
	effectivePatientName: string;
	todayRu?: string | undefined;
	userRole?: StaffRole | undefined;
	canViewMaterialsEconomics?: boolean | undefined;
	inventoryItems?: readonly InventoryItemLookup[] | undefined;
	onBookStage?: ((stage: RoadmapStageData) => void) | undefined;
	onSelectStage?: ((stage: RoadmapStageData) => void) | undefined;
	onBookStageSlot?: ((stageNumber: number, stage: RoadmapStageData) => void) | undefined;
	onSendStageToVisit?: ((stage: RoadmapStageData) => void) | undefined;
	onSendStageToInvoice?: ((stage: RoadmapStageData) => void) | undefined;
}

export const RoadmapStageCard: React.FC<RoadmapStageCardProps> = ({
	stage,
	isExpanded,
	onToggle,
	planId,
	effectivePlanNumber,
	patientId,
	effectivePatientName,
	todayRu,
	userRole,
	canViewMaterialsEconomics,
	inventoryItems,
	onBookStage,
	onSelectStage,
	onBookStageSlot,
	onSendStageToVisit,
	onSendStageToInvoice,
}) => {
	const [showMaterials, setShowMaterials] = useState(false);
	const storeRole = useAppStore((s) => s.selectedWorkspaceRole);
	const effectiveRole = userRole ?? storeRole;
	const hasPnlAccess =
		canViewMaterialsEconomics !== undefined
			? canViewMaterialsEconomics
			: PNL_ALLOWED_ROLES.has(effectiveRole);

	const { handleSendStageToVisit, handleSendStageToInvoice, handleBookStage } = useRoadmapStageHandoff({
		stage,
		patientId,
		effectivePatientName,
		planId,
		effectivePlanNumber,
		onSendStageToVisit,
		onSendStageToInvoice,
		onBookStage,
		onSelectStage,
		onBookStageSlot,
	});

	const materialSummary = useMemo(() => {
		if (!hasPnlAccess) return null;
		const planStage: TreatmentPlanStage = {
			stageNumber: stage.stageNumber,
			stageKind: stage.stageKind,
			title: stage.titleRu,
			subtitle: stage.subtitleRu,
			clinicalGoal: stage.patientGoalRu,
			totalRub: stage.totalRub,
			totalKopecks: toExactKopecks(stage.totalKopecks),
			estimatedVisits: stage.estimatedVisitsCount,
			estimatedWeeks: 1,
			items: stage.procedures.map((proc) => ({
				id: proc.id,
				...(proc.serviceCode !== undefined ? { serviceCode: proc.serviceCode } : {}),
				...(proc.code804n !== undefined ? { code804n: proc.code804n } : {}),
				name: proc.medicalTitleRu || proc.patientFriendlyTitleRu,
				category: stage.stageKind,
				unitPriceRub: proc.priceRub,
				priceRub: proc.priceRub * proc.quantity,
				discountRub: 0,
				quantity: proc.quantity,
				stageKind: stage.stageKind,
				...(typeof proc.toothNumber === "number" ? { toothNumber: proc.toothNumber } : {}),
			})),
		};
		return calculateStageMaterialRequirements(planStage, inventoryItems);
	}, [hasPnlAccess, inventoryItems, stage]);

	return (
		<div className={`roadmap-stage-card ${stage.status}`} data-testid={`roadmap-stage-${stage.stageNumber}`}>
			<RoadmapStageHeader stage={stage} isExpanded={isExpanded} onToggle={onToggle} />
			<RoadmapStageClinicalDetails stage={stage} />
			{isExpanded && <RoadmapStageProceduresTable stage={stage} />}
			{hasPnlAccess && materialSummary && materialSummary.items.length > 0 && (
				<TreatmentPlanStageMaterialsAccordion
					showMaterials={showMaterials}
					setShowMaterials={setShowMaterials}
					presentationMaterials={materialSummary.items}
					materialSummary={materialSummary}
				/>
			)}
			<RoadmapStageFooter
				stage={stage}
				todayRu={todayRu}
				onSendStageToVisit={handleSendStageToVisit}
				onSendStageToInvoice={handleSendStageToInvoice}
				onBookStage={handleBookStage}
			/>
		</div>
	);
};

export default RoadmapStageCard;
