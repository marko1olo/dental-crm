import type { ToothData } from "../../../odontogram/ToothChart";
import type { InventoryItemLookup } from "../../treatmentPlanMaterialEngine";

export const teethSampleOverdraft: ToothData[] = [
	{ toothNumber: 16, state: "Caries" },
	{ toothNumber: 26, state: "Caries" },
];

export const zeroStockInventorySample: InventoryItemLookup[] = [
	{
		id: "inv-anes-zero",
		name: "Анестетик артикаиновый 4% с эпинефрином 1:100 000",
		stockQuantity: 0,
		unitCostKopecks: 22000,
	},
	{
		id: "inv-comp-low",
		name: "Нанокомпозит светоотверждаемый",
		stockQuantity: 0.1,
		unitCostKopecks: 140000,
	},
];
