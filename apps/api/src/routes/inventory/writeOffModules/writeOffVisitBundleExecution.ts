/**
 * writeOffVisitBundleExecution.ts — Списание пакетов приёма и визитов (Мандат 8b, <= 110L).
 * Реализует 1-клик списание у кресла и СанПиН 3.3686-21.
 */

import {
	TreatmentConsumablesService,
	type QuickWriteoffVisitBundleType,
} from "../../../services/treatmentConsumablesService.js";
import type { UnifiedStockDeductionResult } from "../../../services/treatmentConsumables/unifiedStockDeductionTypes.js";
import type { DatabaseTransaction } from "./writeOffValidation.js";

export { handleDeductVisitRequest } from "./writeOffAuditTrail.js";

export interface QuickPackageWriteOffParams {
	organizationId: string;
	packageId?: string | undefined;
	quantityMultiplier?: number | undefined;
	effectiveUserId: string | null;
	visitId?: string | null | undefined;
	notes?: string | null | undefined;
	idempotencyKey?: string | null | undefined;
}

export async function executeQuickPackageWriteOff(
	tx: DatabaseTransaction,
	params: QuickPackageWriteOffParams,
): Promise<UnifiedStockDeductionResult> {
	const { organizationId, packageId = "anesthesia", quantityMultiplier = 1, effectiveUserId, visitId = null, notes = null, idempotencyKey } = params;
	const multiplier = Math.max(1, quantityMultiplier);

	if (packageId === "anesthesia") {
		return TreatmentConsumablesService.quickWriteoffCarpules(tx, {
			organizationId, carpulesCount: multiplier, userId: effectiveUserId, visitId, notes: notes ?? `Списание анестезии x${multiplier}`, idempotencyKey,
		});
	}
	if (packageId === "sterilization_kit") {
		return TreatmentConsumablesService.quickWriteoffSterilizationKit(tx, {
			organizationId, count: multiplier, userId: effectiveUserId, visitId, notes: notes ?? `Списание расходников стерилизации x${multiplier}`, idempotencyKey,
		});
	}
	if (packageId === "surgery" || packageId === "implant" || packageId === "sinus_gbr" || packageId === "implant_gbr") {
		const vType: QuickWriteoffVisitBundleType = packageId === "implant_gbr" ? "sinus_gbr" : packageId;
		return TreatmentConsumablesService.quickWriteoffVisitBundle(tx, {
			organizationId, visitType: vType, quantityMultiplier: multiplier, userId: effectiveUserId, visitId, notes: notes ?? `Списание хирургического пакета (${packageId}) x${multiplier}`, idempotencyKey,
		});
	}
	if (packageId.startsWith("orthopedics_")) {
		const vType: QuickWriteoffVisitBundleType =
			packageId === "orthopedics_prep" ||
			packageId === "orthopedics_impression" ||
			packageId === "orthopedics_temporary" ||
			packageId === "orthopedics_cementation"
				? packageId
				: "orthopedics_prep";
		return TreatmentConsumablesService.quickWriteoffVisitBundle(tx, {
			organizationId, visitType: vType, quantityMultiplier: multiplier, userId: effectiveUserId, visitId, notes: notes ?? `Списание ортопедического пакета (${packageId}) x${multiplier}`, idempotencyKey,
		});
	}
	return TreatmentConsumablesService.quickWriteoffVisitBundle(tx, {
		organizationId, visitType: "therapy", quantityMultiplier: multiplier, userId: effectiveUserId, visitId, notes: notes ?? `Списание пакета приёма (${packageId}) x${multiplier}`, idempotencyKey,
	});
}
