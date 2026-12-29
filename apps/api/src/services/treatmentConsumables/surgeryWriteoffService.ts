/**
 * surgeryWriteoffService.ts — Layer 3: 1-click surgical procedure write-offs.
 * Decomposed in accordance with Mandate 8b (<= 120 lines SSOT).
 */

import type { DbExecutor } from "./types.js";
import { readClinicMaterialStack } from "../settings/clinicMaterialStackService.js";
import { executeUnifiedStockDeduction } from "./unifiedStockDeductionEngine.js";
import {
	buildSurgeryMaterials,
	type BuildSurgeryMaterialsOptions,
} from "./surgeryWriteoff/surgeryMaterialBuilder.js";

export interface QuickWriteoffSurgeryParams extends BuildSurgeryMaterialsOptions {
	organizationId: string;
	clinicId?: string | null | undefined;
	operationTitle?: string | undefined;
	toothNumber?: string | number | undefined;
	visitId?: string | null | undefined;
	userId?: string | null | undefined;
	notes?: string | null | undefined;
	idempotencyKey?: string | null | undefined;
}

export async function quickWriteoffSurgery(tx: DbExecutor, params: QuickWriteoffSurgeryParams) {
	const {
		organizationId,
		clinicId,
		category = "extraction",
		operationTitle,
		toothNumber,
		visitId,
		userId,
		notes,
		idempotencyKey,
	} = params;

	const opTitle =
		operationTitle ||
		(category === "extraction"
			? "Удаление зуба"
			: category === "sinus_gbr"
				? "Синус-лифтинг и НКР"
				: category === "implant"
					? "Дентальная имплантация"
					: "Хирургическая операция");

	const clinicStack =
		!params.sutureMaterial || !params.graft || !params.membrane || !params.implantBrand
			? await readClinicMaterialStack(tx, organizationId, clinicId)
			: null;
	const resolvedImplantBrand =
		params.implantBrand ??
		clinicStack?.implants?.optimum ??
		clinicStack?.implants?.economy ??
		clinicStack?.implants?.premium ??
		undefined;
	const resolvedSutureMaterial = params.sutureMaterial ?? clinicStack?.sutures ?? undefined;
	const resolvedGraft = params.graft ?? clinicStack?.boneGraft ?? undefined;
	const resolvedMembrane = params.membrane ?? clinicStack?.barrierMembrane ?? undefined;

	const toothSuffix = toothNumber ? ` (зуб FDI #${toothNumber})` : "";
	const items = buildSurgeryMaterials({
		...params,
		...(resolvedImplantBrand !== undefined ? { implantBrand: resolvedImplantBrand } : {}),
		...(resolvedSutureMaterial !== undefined ? { sutureMaterial: resolvedSutureMaterial } : {}),
		...(resolvedGraft !== undefined ? { graft: resolvedGraft } : {}),
		...(resolvedMembrane !== undefined ? { membrane: resolvedMembrane } : {}),
	});

	return executeUnifiedStockDeduction(tx, {
		organizationId,
		items,
		transactionType: "surgery_quick_writeoff",
		visitId,
		userId,
		notes,
		idempotencyKey,
		reasonPrefix: `Списание материалов хирургического протокола «${opTitle}»${toothSuffix}`,
		successMessageTemplate: (count, hasOverdraft) =>
			`Материалы операции «${opTitle}»${toothSuffix} (${count} поз.) списаны со склада${
				hasOverdraft ? " (остаток ушёл в минус)" : ""
			}.`,
	});
}
