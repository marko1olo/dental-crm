import React from "react";
import type { WorldCurrencyCode } from "@dental/shared";
import { useClinicLocale } from "../../../i18n/ClinicLocaleContext.js";
import {
	formatMinorDisplayMoney,
	parseNonNegativeMajorDraft,
} from "../../../i18n/formatDisplayMoney.js";
import type { ProcedureRuleModalState } from "../MaterialBomsRuleModal.js";
import type { MaterialBomWarehouseItem } from "./materialBomTypes.js";
import { DenteSelect } from "../../ui/index.js";

function formatWarehouseItemCostSuffix(
	rawCost: string | number | null | undefined,
	currencyCode: WorldCurrencyCode,
	locale: string,
): string {
	if (rawCost === null || rawCost === undefined) return "цена не указана";
	const parsed = parseNonNegativeMajorDraft(String(rawCost), currencyCode);
	if (parsed.kind !== "valid") return "цена не указана";
	return formatMinorDisplayMoney(parsed.minorUnits, {
		currencyCode,
		locale,
		trimWholeFraction: true,
	});
}

export interface MaterialBomsFormSelectsProps {
	readonly modalState: ProcedureRuleModalState;
	readonly availableServices: readonly { id: string; code?: string | null; title: string }[];
	readonly warehouseItems: readonly MaterialBomWarehouseItem[];
	readonly onChangeModalState: (next: ProcedureRuleModalState) => void;
	readonly serviceError?: string | undefined;
	readonly inventoryItemError?: string | undefined;
	readonly currencyCode?: WorldCurrencyCode | undefined;
	readonly locale?: string | undefined;
}

export const MaterialBomsFormSelects: React.FC<MaterialBomsFormSelectsProps> = ({
	modalState,
	availableServices,
	warehouseItems,
	onChangeModalState,
	serviceError,
	inventoryItemError,
	currencyCode,
	locale,
}) => {
	const clinicLocale = useClinicLocale();
	const effectiveCurrency = currencyCode ?? clinicLocale.currencyCode;
	const effectiveLocale = locale ?? (currencyCode ? undefined : clinicLocale.staffUiLocale);
	return (
		<>
			<div className="material-boms-form-group">
				<label className="material-boms-form-label">Услуга прейскуранта *</label>
				<DenteSelect
					testId="material-bom-service-select"
					error={serviceError}
					options={availableServices.map((s) => ({
						value: s.id,
						label: `${s.code ? `[${s.code}] ` : ""}${s.title}`,
					}))}
					placeholder="Выберите услугу из прейскуранта"
					value={modalState.serviceId}
					onChange={(serviceId) =>
						onChangeModalState({ ...modalState, serviceId })
					}
				/>
			</div>

			<div className="material-boms-form-group">
				<label className="material-boms-form-label">Складской материал *</label>
				<DenteSelect
					testId="material-bom-item-select"
					error={inventoryItemError}
					options={warehouseItems.map((it) => ({
						value: it.id,
						label: `${it.name} (остаток: ${it.stockQuantity} ${it.unit || "шт."}, ${formatWarehouseItemCostSuffix(it.unitCostRub, effectiveCurrency, effectiveLocale)})`,
					}))}
					placeholder="Выберите материал на складе"
					value={modalState.inventoryItemId}
					onChange={(inventoryItemId) =>
						onChangeModalState({
							...modalState,
							inventoryItemId,
						})
					}
				/>
			</div>
		</>
	);
};

export default MaterialBomsFormSelects;
