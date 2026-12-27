/**
 * bundleWriteoffService.ts — Layer 3: 1-click clinical shift and visit bundle write-offs.
 * Decomposed in accordance with Mandate 8b (<= 120 lines SSOT).
 */

import type { DbExecutor } from "./types.js";
import { executeUnifiedStockDeduction } from "./unifiedStockDeductionEngine.js";
import {
	getShiftBundleDefinitions,
	SHIFT_BUNDLE_NAMES,
	type ShiftBundleType,
} from "./bundleWriteoff/shiftBundlePresets.js";
import {
	getVisitBundleDefinitions,
	type QuickWriteoffVisitBundleType,
	VISIT_BUNDLE_NAMES,
} from "./bundleWriteoff/visitBundlePresets.js";

export type { QuickWriteoffVisitBundleType, ShiftBundleType };

export async function quickWriteoffShiftBundle(
	tx: DbExecutor,
	params: {
		organizationId: string;
		bundleType?: ShiftBundleType | undefined;
		userId?: string | null | undefined;
		visitId?: string | null | undefined;
		notes?: string | null | undefined;
		idempotencyKey?: string | null | undefined;
	},
) {
	const bundleType = params.bundleType || "therapy";
	const items = getShiftBundleDefinitions(bundleType);
	const bundleNameRu = SHIFT_BUNDLE_NAMES[bundleType] || "Терапия";

	return executeUnifiedStockDeduction(tx, {
		organizationId: params.organizationId,
		items,
		transactionType: "nurse_shift_bundle",
		userId: params.userId,
		visitId: params.visitId,
		notes: params.notes,
		idempotencyKey: params.idempotencyKey,
		reasonPrefix: `Списание стандартного комплекта смены «${bundleNameRu}»`,
		successMessageTemplate: (count) =>
			`Списание стандартного комплекта смены «${bundleNameRu}» выполнено (${count} поз.).`,
	});
}

export async function quickWriteoffVisitBundle(
	tx: DbExecutor,
	params: {
		organizationId: string;
		visitType?: QuickWriteoffVisitBundleType | undefined;
		quantityMultiplier?: number | undefined;
		userId?: string | null | undefined;
		visitId?: string | null | undefined;
		notes?: string | null | undefined;
		idempotencyKey?: string | null | undefined;
	},
) {
	const visitType = params.visitType || "therapy";
	const multiplier =
		params.quantityMultiplier !== undefined && Number.isFinite(params.quantityMultiplier) && params.quantityMultiplier > 0
			? params.quantityMultiplier
			: 1;
	const items = getVisitBundleDefinitions(visitType).map((item) => ({
		...item,
		qty: Number((item.qty * multiplier).toFixed(4)),
	}));
	const visitNameRu = VISIT_BUNDLE_NAMES[visitType] || "Терапевтический приём";
	const multSuffix = multiplier !== 1 ? ` ×${multiplier}` : "";

	return executeUnifiedStockDeduction(tx, {
		organizationId: params.organizationId,
		items,
		transactionType: "nurse_visit_bundle",
		visitId: params.visitId,
		userId: params.userId,
		notes: params.notes,
		idempotencyKey: params.idempotencyKey,
		reasonPrefix: `Списание клинического набора «${visitNameRu}»${multSuffix}`,
		successMessageTemplate: (count) =>
			`Клинический набор «${visitNameRu}»${multSuffix} списан (${count} поз.).`,
	});
}

export function resolveOrthopedicVisitType(protocolId: string): QuickWriteoffVisitBundleType {
	const tokens = new Set(
		protocolId
			.toLowerCase()
			.split(/[^a-zа-яё0-9]+/iu)
			.filter(Boolean),
	);
	if (candidatesMatch(tokens, ["impression", "impressions", "scan", "scans", "opticscan", "оттиск", "скан"])) {
		return "orthopedics_impression";
	}
	if (candidatesMatch(tokens, ["temp", "temporary", "provisional", "luxatemp", "protemp", "временная", "временной"])) {
		return "orthopedics_temporary";
	}
	if (candidatesMatch(tokens, ["cement", "cementation", "permanent", "fixation", "цемент", "фиксация"])) {
		return "orthopedics_cementation";
	}
	return "orthopedics_prep";
}

function candidatesMatch(tokens: Set<string>, candidates: readonly string[]): boolean {
	return candidates.some((c) => tokens.has(c));
}

export async function quickWriteoffOrthopedicProtocol(
	tx: DbExecutor,
	params: {
		organizationId: string;
		protocolId: string;
		userId?: string | null | undefined;
		visitId?: string | null | undefined;
		toothNumber?: string | number | null | undefined;
		notes?: string | null | undefined;
		idempotencyKey?: string | null | undefined;
	},
) {
	const { protocolId, toothNumber, notes } = params;
	const visitType = resolveOrthopedicVisitType(protocolId);

	const toothSuffix = toothNumber ? ` (зуб ${toothNumber})` : "";
	const combinedNotes = notes
		? `${notes}${toothSuffix}`
		: `Списание материалов по ортопедическому протоколу [${protocolId}]${toothSuffix}`;

	return quickWriteoffVisitBundle(tx, {
		organizationId: params.organizationId,
		visitType,
		userId: params.userId,
		visitId: params.visitId,
		notes: combinedNotes,
		idempotencyKey: params.idempotencyKey,
	});
}
