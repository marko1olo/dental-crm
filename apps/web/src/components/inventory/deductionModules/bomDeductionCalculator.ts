/**
 * bomDeductionCalculator.ts — BOM Deduction Calculation Facade.
 * Реэкспортирует нормализацию услуг, карту остатков кабинета и shared BOM-движок.
 */

export * from "./bomServicesNormalization.js";
export {
	type AutoVisitBomDeductionInput,
	type AutoVisitBomDeductionResult,
	calculateClassBWasteWeightKg,
	calculateAutoVisitConsumables,
	executeAutoVisitBomDeduction,
	roundQuantity,
} from "@dental/shared";
