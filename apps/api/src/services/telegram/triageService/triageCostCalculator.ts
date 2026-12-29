/**
 * triageCostCalculator.ts
 *
 * Layer 2: Domain price calculation engine for dental triage.
 * Pure functions calculating turnkey budgets and warranty tiers.
 */

import {
	MAX_SAFE_RUB_ABS,
	formatKopecksWholeRubRu,
	rublesToKopecks,
} from "@dental/shared";
import {
	findCariesPreset,
	findCrownPreset,
	findImplantPreset,
	findResolvedCrownPreset,
	findResolvedImplantPreset,
	findWhiteningPreset,
} from "./presets.js";
import type {
	CariesPreset,
	CrownTypePreset,
	ImplantSystemPreset,
	ResolvedCrownTypePreset,
	ResolvedImplantSystemPreset,
	TriageLivePriceOverrides,
	WhiteningPreset,
} from "./types.js";

export const PRICE_ON_REQUEST_LABEL = "Уточняется по прайсу клиники";

export function formatRubles(amount: number): string {
	if (
		!Number.isFinite(amount) ||
		Object.is(amount, -0) ||
		Math.abs(amount) > MAX_SAFE_RUB_ABS
	) {
		return formatKopecksWholeRubRu(0);
	}
	return formatKopecksWholeRubRu(rublesToKopecks(amount));
}

export function formatNullableRubles(amount: number | null | undefined): string {
	if (amount === null || amount === undefined || !Number.isFinite(amount) || amount <= 0) {
		return PRICE_ON_REQUEST_LABEL;
	}
	return formatRubles(amount);
}

export type ImplantBudgetResult = {
	implant: ImplantSystemPreset;
	crown: CrownTypePreset;
	surgicalRub: number;
	orthopedicRub: number;
	totalRub: number;
	warrantyYears: number | string;
};

export type ResolvedImplantBudgetResult = {
	implant: ResolvedImplantSystemPreset;
	crown: ResolvedCrownTypePreset;
	surgicalRub: number | null;
	orthopedicRub: number | null;
	totalRub: number | null;
	warrantyYears: number | string;
};

export function calculateImplantBudget(
	implantCode: string,
	crownCode: string,
): ImplantBudgetResult {
	const implant = findImplantPreset(implantCode);
	const crown = findCrownPreset(crownCode);
	const surgicalRub = implant.priceRub;
	const orthopedicRub = crown.priceRub;
	const totalRub = surgicalRub + orthopedicRub;

	return {
		implant,
		crown,
		surgicalRub,
		orthopedicRub,
		totalRub,
		warrantyYears: implant.warrantyYears,
	};
}

export function calculateResolvedImplantBudget(
	implantCode: string,
	crownCode: string,
	overrides?: TriageLivePriceOverrides,
): ResolvedImplantBudgetResult {
	const implant = findResolvedImplantPreset(implantCode, overrides);
	const crown = findResolvedCrownPreset(crownCode, overrides);
	const surgicalRub = implant.priceRub;
	const orthopedicRub = crown.priceRub;
	const totalRub =
		surgicalRub !== null && orthopedicRub !== null
			? surgicalRub + orthopedicRub
			: null;

	return {
		implant,
		crown,
		surgicalRub,
		orthopedicRub,
		totalRub,
		warrantyYears: implant.warrantyYears,
	};
}

export function getCrownOption(code: string): CrownTypePreset {
	return findCrownPreset(code);
}

export function getCariesOption(code: string): CariesPreset | undefined {
	return findCariesPreset(code);
}

export function getWhiteningOption(code: string): WhiteningPreset | undefined {
	return findWhiteningPreset(code);
}
