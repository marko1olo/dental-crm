import { parseStrictFiniteNumber, rubToKopecks } from "@dental/shared";
import { and, asc, eq } from "drizzle-orm";
import { requireSafeKopecksNumber } from "../../../core/safeJson.js";
import { cashBoxes } from "../../../db/schema.js";
import { ensureOrganizationCashBoxes, type DbExecutor } from "../../../db/seeds/seed_cash_and_reasons.js";
import type { LabOrderPayInput } from "./labOrderPayDb.js";

const STRICT_INT_KOPECKS_RE = /^-?\d+$/;

export function parseStrictKopecksBigInt(
	raw: number | string | bigint | null | undefined,
): bigint | null {
	if (raw === null || raw === undefined) return null;
	if (typeof raw === "bigint") return raw;
	if (typeof raw === "number") {
		if (!Number.isSafeInteger(raw)) return null;
		return BigInt(raw);
	}
	if (typeof raw === "string") {
		const trimmed = raw.trim();
		if (!STRICT_INT_KOPECKS_RE.test(trimmed)) return null;
		return BigInt(trimmed);
	}
	return null;
}

export function resolveAmountToPayKopecksBigInt(
	input: LabOrderPayInput,
	order: {
		labCostRub?: number | null;
		priceRub?: number | null;
		labCostKopecks?: number | string | bigint | null;
		priceKopecks?: number | string | bigint | null;
	},
): bigint | null {
	if (input.amountKopecks !== undefined) {
		return parseStrictKopecksBigInt(input.amountKopecks);
	}
	if (input.amountRub !== undefined) {
		const parsedRub = parseStrictFiniteNumber(input.amountRub);
		if (parsedRub === null) return null;
		return BigInt(rubToKopecks(parsedRub));
	}
	// Себестоимость работы техника ЗТЛ в копейках (Мандаты 8bm, 8e, 8n) — розница пациента priceKopecks/priceRub неприкосновенна!
	if (order.labCostKopecks != null) {
		const parsedCost = parseStrictKopecksBigInt(order.labCostKopecks);
		if (parsedCost !== null && parsedCost > 0n) {
			return parsedCost;
		}
		if (parsedCost === null) return null;
	}
	if (order.labCostRub !== null && order.labCostRub !== undefined) {
		const parsedRub = parseStrictFiniteNumber(order.labCostRub);
		if (parsedRub === null) return null;
		if (parsedRub > 0) {
			return BigInt(rubToKopecks(parsedRub));
		}
	}
	return 0n;
}

const MIN_SAFE_BIGINT = BigInt(Number.MIN_SAFE_INTEGER);
const MAX_SAFE_BIGINT = BigInt(Number.MAX_SAFE_INTEGER);

export function resolveAmountToPayKopecks(
	input: LabOrderPayInput,
	order: {
		labCostRub?: number | null;
		priceRub?: number | null;
		labCostKopecks?: number | string | bigint | null;
		priceKopecks?: number | string | bigint | null;
	},
): number {
	const bigAmount = resolveAmountToPayKopecksBigInt(input, order);
	if (bigAmount === null || bigAmount < MIN_SAFE_BIGINT || bigAmount > MAX_SAFE_BIGINT) return 0;
	return requireSafeKopecksNumber(bigAmount, "amountKopecks");
}

export async function resolveTargetCashBox(
	tx: DbExecutor,
	orgId: string,
	cashBoxId?: string,
): Promise<typeof cashBoxes.$inferSelect | undefined> {
	await ensureOrganizationCashBoxes(tx, orgId);

	if (cashBoxId) {
		const [b] = await tx
			.select()
			.from(cashBoxes)
			.where(and(eq(cashBoxes.id, cashBoxId), eq(cashBoxes.organizationId, orgId)))
			.orderBy(asc(cashBoxes.id))
			.for("update")
			.limit(1);
		return b;
	}

	const [accountBox] = await tx
		.select()
		.from(cashBoxes)
		.where(and(eq(cashBoxes.organizationId, orgId), eq(cashBoxes.type, "account")))
		.orderBy(asc(cashBoxes.id))
		.for("update")
		.limit(1);
	if (accountBox) return accountBox;

	const [fallbackBox] = await tx
		.select()
		.from(cashBoxes)
		.where(eq(cashBoxes.organizationId, orgId))
		.orderBy(asc(cashBoxes.createdAt), asc(cashBoxes.id))
		.for("update")
		.limit(1);
	return fallbackBox;
}
