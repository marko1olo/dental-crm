/**
 * balanceModules/advanceHelpers.ts — Shared kopecks resolution helpers for advance operations.
 */

import { parseStrictRublesToKopecks } from "@dental/shared";
import { requireSafeKopecksNumber } from "../../../core/safeJson.js";

export function resolveSafeKopecks(
	kopecksVal: number | bigint | null | undefined,
	rubVal: number | string | null | undefined,
): number {
	const kop = requireSafeKopecksNumber(kopecksVal, "advance.kopecksVal");
	if (rubVal === null || rubVal === undefined) return kop;
	if (typeof rubVal === "string" && rubVal.trim() === "") return kop;
	const rubKop = parseStrictRublesToKopecks(rubVal);
	if (rubKop === null) {
		throw new RangeError(`advance.rubVal is not a valid ruble amount: ${String(rubVal)}`);
	}
	return kop !== 0 || rubKop === 0 ? kop : rubKop;
}
