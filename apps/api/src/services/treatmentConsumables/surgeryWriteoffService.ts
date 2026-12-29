/**
 * surgeryWriteoffService.ts — Layer 3: 1-click surgical procedure write-offs.
 * Decomposed in accordance with Mandate 8b (<= 120 lines SSOT).
 */

import { isValidUuid } from "@dental/shared";
import { and, eq } from "drizzle-orm";
import { appointments, chairs, visits } from "../../db/schema.js";
import type { DbExecutor } from "./types.js";
import { readClinicMaterialStack } from "../settings/clinicMaterialStackService.js";
import { executeUnifiedStockDeduction } from "./unifiedStockDeductionEngine.js";
import {
	buildSurgeryMaterials,
	type BuildSurgeryMaterialsOptions,
} from "./surgeryWriteoff/surgeryMaterialBuilder.js";

/**
 * Resolves the real branch clinicId from a visit via `visits -> appointments -> chairs.clinicId`
 * strictly within `organizationId`. Returns `null` when visit/appointment/chair is absent.
 */
export async function resolveVisitBranchClinicId(
	tx: DbExecutor,
	organizationId: string,
	visitId: string | null | undefined,
): Promise<string | null> {
	if (typeof visitId !== "string" || !isValidUuid(visitId)) return null;
	const [row] = await tx
		.select({ clinicId: chairs.clinicId })
		.from(visits)
		.leftJoin(
			appointments,
			and(
				eq(appointments.id, visits.appointmentId),
				eq(appointments.organizationId, organizationId),
			),
		)
		.leftJoin(
			chairs,
			and(
				eq(chairs.id, appointments.chairId),
				eq(chairs.organizationId, organizationId),
			),
		)
		.where(and(eq(visits.id, visitId), eq(visits.organizationId, organizationId)))
		.limit(1);
	return row?.clinicId ?? null;
}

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
