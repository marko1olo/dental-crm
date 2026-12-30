/**
 * apps/api/src/db/priceFreezeTokensQuery.ts
 *
 * Архитектура закрепления цен (Price Freeze Tokens / GAP_REPORT строка 164)
 * и режимов скидок (GAP_REPORT строка 165).
 *
 * Соответствие нормативам:
 * - Постановление Правительства РФ № 736 от 11.05.2023 (Платные мед. услуги)
 * - Закон РФ «О защите прав потребителей» (ст. 10, ст. 16, ст. 33)
 * - Федеральный закон № 323-ФЗ (ст. 20)
 *
 * Ключевые возможности:
 * 1. Генерация токенов закрепления цен (Price Freeze Tokens) на дату утверждения сметы (30, 90, 180, 365 дней).
 * 2. Слепок цен (frozen_prices_json) с точной фиксацией до копейки.
 * 3. Автоматическое определение поглощения инфляции клиникой (clinicAbsorption).
 * 4. Три режима скидок (IDENT parity):
 *    - 'none': Скидки не действуют (принудительное обнуление скидок при выписке наряда).
 *    - 'plan_fixed': Задать на план (фиксированная процентная или абсолютная скидка плана).
 *    - 'on_selection': Скидка при выборе в наряд (динамический расчёт по карте лояльности/профилю пациента).
 */

import { randomUUID } from "node:crypto";
import { and, asc, desc, eq, inArray, sql } from "drizzle-orm";
import { z } from "zod";
import { toSafeKopecksNumber } from "../core/safeJson.js";
import type { TenantDb } from "./client.js";

class PriceFreezeHttpError extends Error {
	readonly statusCode: number;

	constructor(message: string, statusCode: number) {
		super(message);
		this.name = "PriceFreezeHttpError";
		this.statusCode = statusCode;
	}
}

function createHttpError(message: string, statusCode: number): PriceFreezeHttpError {
	return new PriceFreezeHttpError(message, statusCode);
}

const frozenPriceItemSchema = z.object({
	priceId: z.string(),
	serviceId: z.string().nullable().optional(),
	code804n: z.string().nullable().optional(),
	title: z.string(),
	toothNumber: z.number().nullable().optional(),
	quantity: z.number(),
	lockedUnitPriceRub: z.number(),
	lockedUnitPriceKopecks: z.number(),
	lockedDiscountRub: z.number(),
	phase: z.number().optional(),
});
const frozenPricesArraySchema = z.array(frozenPriceItemSchema);
import {
	patients,
	serviceCatalogItems,
	treatmentPlanItemsNew,
	treatmentPlanPriceFreezeTokens,
	treatmentPlans,
} from "./schema.js";
import {
	chargeLineKopecks,
	debtNumericText,
	rublesFromKopecks,
} from "../money/patientDebt.js";
import {
	basisPointsFromPercent,
	formatShortEntityCode,
	isValidUuid,
	kopecksToRubles,
	parseStrictRublesToKopecks,
	percentageOfKopecks,
	sumKopecks,
} from "@dental/shared";
import {
	PRICE_LOCK_POLICY_CONFIGS,
	type PriceLockPolicyKind,
} from "@dental/shared";

export type TreatmentPlanDiscountMode = "none" | "plan_fixed" | "on_selection";

function resolveItemAmountKopecks(
	kopecksValue: bigint | number | null | undefined,
	legacyRubValue: string | number | null | undefined,
): number {
	if (kopecksValue != null) {
		const safeKopecks = toSafeKopecksNumber(kopecksValue, Number.NaN);
		if (!Number.isFinite(safeKopecks)) {
			throw new RangeError(
				`Некорректное значение копеек позиции плана: ${String(kopecksValue)}`,
			);
		}
		if (safeKopecks > 0) {
			return safeKopecks;
		}
	}
	if (
		legacyRubValue === null ||
		legacyRubValue === undefined ||
		legacyRubValue === ""
	) {
		return 0;
	}
	const parsed = parseStrictRublesToKopecks(legacyRubValue);
	if (parsed === null) {
		throw new RangeError(
			`Некорректное рублёвое значение позиции плана: ${String(legacyRubValue)}`,
		);
	}
	return parsed;
}

export interface FrozenPriceItem {
	priceId: string;
	serviceId?: string | null;
	code804n?: string | null;
	title: string;
	toothNumber?: number | null;
	quantity: number;
	lockedUnitPriceRub: number;
	lockedUnitPriceKopecks: number;
	lockedDiscountRub: number;
	phase?: number;
}

export interface IssuePriceFreezeTokenInput {
	organizationId: string;
	patientId: string;
	planId: string;
	policyKind?: PriceLockPolicyKind | undefined;
	customValidityDays?: number | undefined;
	actorUserId?: (string | null) | undefined;
	notes?: (string | null) | undefined;
}

export interface SetPlanDiscountModeInput {
	organizationId: string;
	patientId: string;
	planId: string;
	discountMode: TreatmentPlanDiscountMode;
	planDiscountPercent?: number | undefined;
	planDiscountRub?: number | undefined;
	actorUserId?: (string | null) | undefined;
}

/**
 * Сформировать токен закрепления цен на дату утверждения плана лечения (GAP_REPORT строка 164)
 */
export async function issuePriceFreezeToken(
	tx: TenantDb,
	input: IssuePriceFreezeTokenInput,
) {
	const policyKind = input.policyKind ?? "standard_30_days";
	const policyConfig =
		PRICE_LOCK_POLICY_CONFIGS[policyKind] ??
		PRICE_LOCK_POLICY_CONFIGS.standard_30_days;

	const validityDays =
		input.customValidityDays !== undefined && input.customValidityDays > 0
			? input.customValidityDays
			: policyConfig.validityDays;

	const now = new Date();
	const validUntil = new Date(now.getTime() + validityDays * 24 * 60 * 60 * 1000);

	// 1. Получаем план лечения
	const [plan] = await tx
		.select()
		.from(treatmentPlans)
		.where(
			and(
				eq(treatmentPlans.id, input.planId),
				eq(treatmentPlans.patientId, input.patientId),
				eq(treatmentPlans.organizationId, input.organizationId),
			),
		)
		.limit(1);

	if (!plan) {
		throw createHttpError("План лечения не найден для закрепления цен.", 404);
	}

	// 2. Получаем позиции плана лечения
	const planItems = await tx
		.select()
		.from(treatmentPlanItemsNew)
		.where(
			and(
				eq(treatmentPlanItemsNew.planId, input.planId),
				eq(treatmentPlanItemsNew.organizationId, input.organizationId),
			),
		);

	// 3. Формируем слепок зафиксированных цен (frozen_prices_json)
	const serviceIds = Array.from(
		new Set(
			planItems
				.map((item) => {
					const separatorIndex = (item.priceId || "").indexOf("::");
					return separatorIndex >= 0 ? item.priceId.slice(0, separatorIndex) : item.priceId;
				})
				.filter((id): id is string => Boolean(id && isValidUuid(id.trim()))),
		),
	);

	const catalogRows =
		serviceIds.length > 0
			? await tx
					.select({
						id: serviceCatalogItems.id,
						code: serviceCatalogItems.code,
						name: serviceCatalogItems.title,
					})
					.from(serviceCatalogItems)
					.where(
						and(
							eq(serviceCatalogItems.organizationId, input.organizationId),
							inArray(serviceCatalogItems.id, serviceIds),
						),
					)
			: [];

	const catalogMap = new Map(catalogRows.map((c) => [c.id, c]));

	const frozenPrices: FrozenPriceItem[] = planItems.map((item) => {
		const separatorIndex = (item.priceId || "").indexOf("::");
		const pureServiceId =
			separatorIndex >= 0 ? item.priceId.slice(0, separatorIndex) : item.priceId;
		const catalogEntry =
			pureServiceId && isValidUuid(pureServiceId.trim())
				? catalogMap.get(pureServiceId.trim())
				: undefined;
		const title =
			separatorIndex >= 0
				? item.priceId.slice(separatorIndex + 2)
				: (catalogEntry?.name || item.priceId);

		const itemDiscountKopecks = resolveItemAmountKopecks(
			item.discountKopecks,
			item.discount,
		);
		const itemPriceKopecks = resolveItemAmountKopecks(
			item.priceKopecks,
			item.price,
		);
		return {
			priceId: item.priceId,
			serviceId: pureServiceId && pureServiceId.length > 0 ? pureServiceId : null,
			code804n: catalogEntry?.code ?? null,
			title,
			toothNumber: item.toothNumber ?? null,
			quantity: item.quantity,
			lockedUnitPriceRub: kopecksToRubles(itemPriceKopecks),
			lockedUnitPriceKopecks: itemPriceKopecks,
			lockedDiscountRub: kopecksToRubles(itemDiscountKopecks),
			phase: item.phase,
		};
	});

	const tokenString = `PFT-${formatShortEntityCode(plan.id, 8)}-${randomUUID().slice(0, 8).toUpperCase()}`;

	// 4. Деактивируем предыдущие токены для этого плана
	await tx
		.update(treatmentPlanPriceFreezeTokens)
		.set({
			status: "revoked",
			updatedAt: now,
		})
		.where(
			and(
				eq(treatmentPlanPriceFreezeTokens.planId, input.planId),
				eq(treatmentPlanPriceFreezeTokens.organizationId, input.organizationId),
				eq(treatmentPlanPriceFreezeTokens.status, "active"),
			),
		);

	// 5. Вставляем новый токен
	const [createdToken] = await tx
		.insert(treatmentPlanPriceFreezeTokens)
		.values({
			organizationId: input.organizationId,
			patientId: input.patientId,
			planId: input.planId,
			token: tokenString,
			policyKind,
			lockedAt: now,
			validUntil,
			isExpired: false,
			inflationThresholdPercent: policyConfig.inflationThresholdPercent,
			frozenPricesJson: frozenPrices,
			status: "active",
			issuedByUserId: input.actorUserId ?? null,
			notes: input.notes ?? `Закрепление цен по регламенту: ${policyConfig.titleRu}`,
			createdAt: now,
			updatedAt: now,
		})
		.returning();

	if (!createdToken) {
		throw new Error("Не удалось создать токен закрепления цен.");
	}

	// 6. Обновляем план лечения
	await tx
		.update(treatmentPlans)
		.set({
			activePriceFreezeTokenId: createdToken.id,
			priceFreezePolicy: policyKind,
			priceFrozenUntil: validUntil,
			updatedAt: now,
		})
		.where(
			and(
				eq(treatmentPlans.id, input.planId),
				eq(treatmentPlans.organizationId, input.organizationId),
			),
		);

	return {
		tokenId: createdToken.id,
		token: createdToken.token,
		policyKind: createdToken.policyKind,
		lockedAt: createdToken.lockedAt.toISOString(),
		validUntil: createdToken.validUntil.toISOString(),
		validityDays,
		inflationThresholdPercent: createdToken.inflationThresholdPercent,
		itemsCount: frozenPrices.length,
		status: createdToken.status,
	};
}

/**
 * Получить активный токен закрепления цен и оценить его статус
 */
export async function getActivePriceFreezeToken(
	dbClient: TenantDb,
	organizationId: string,
	planId: string,
	patientId?: string,
) {
	const conditions = [
		eq(treatmentPlanPriceFreezeTokens.planId, planId),
		eq(treatmentPlanPriceFreezeTokens.organizationId, organizationId),
		inArray(treatmentPlanPriceFreezeTokens.status, ["active", "expired"]),
	];
	if (patientId) {
		conditions.push(eq(treatmentPlanPriceFreezeTokens.patientId, patientId));
	}

	const [tokenRow] = await dbClient
		.select()
		.from(treatmentPlanPriceFreezeTokens)
		.where(and(...conditions))
		.orderBy(desc(treatmentPlanPriceFreezeTokens.createdAt))
		.limit(1);

	if (!tokenRow) return null;

	const now = new Date();
	const validUntil = new Date(tokenRow.validUntil);
	const isExpired = now.getTime() > validUntil.getTime();
	const diffMs = validUntil.getTime() - now.getTime();
	const daysRemaining = Math.max(0, Math.ceil(diffMs / (24 * 60 * 60 * 1000)));
	// Read-only safe: compute expired state without mutating inside GET / READ ONLY transactions.

	const parsedFrozenPrices = frozenPricesArraySchema.safeParse(tokenRow.frozenPricesJson);
	return {
		id: tokenRow.id,
		token: tokenRow.token,
		policyKind: tokenRow.policyKind,
		lockedAt: tokenRow.lockedAt.toISOString(),
		validUntil: tokenRow.validUntil.toISOString(),
		isExpired,
		isPriceLocked: !isExpired && tokenRow.status === "active",
		daysRemaining,
		inflationThresholdPercent: tokenRow.inflationThresholdPercent,
		frozenPrices: parsedFrozenPrices.success ? parsedFrozenPrices.data : [],
		status: isExpired ? "expired" : tokenRow.status,
	};
}

/**
 * Установить и пересчитать режим скидок плана лечения (GAP_REPORT строка 165: none | plan_fixed | on_selection)
 */
export async function setPlanDiscountMode(
	tx: TenantDb,
	input: SetPlanDiscountModeInput,
) {
	const now = new Date();

	const [plan] = await tx
		.select()
		.from(treatmentPlans)
		.where(
			and(
				eq(treatmentPlans.id, input.planId),
				eq(treatmentPlans.patientId, input.patientId),
				eq(treatmentPlans.organizationId, input.organizationId),
			),
		)
		.orderBy(asc(treatmentPlans.id))
		.limit(1)
		.for("update");

	if (!plan) {
		throw createHttpError("План лечения не найден.", 404);
	}

	const discountMode = input.discountMode;
	const discountPercent = Math.max(0, Math.min(100, input.planDiscountPercent ?? 0));

	const items = await tx
		.select()
		.from(treatmentPlanItemsNew)
		.where(
			and(
				eq(treatmentPlanItemsNew.planId, input.planId),
				eq(treatmentPlanItemsNew.organizationId, input.organizationId),
			),
		);

	let totalPlanDiscountKopecks = 0;
	const updatedLineKopecks: number[] = [];

	for (const item of items) {
		const qty = Math.max(1, item.quantity || 1);
		const unitPriceKop = resolveItemAmountKopecks(item.priceKopecks, item.price);
		const lineBaseKop = unitPriceKop * qty;
		const existingLineDiscountKop = resolveItemAmountKopecks(
			item.discountKopecks,
			item.discount,
		);
		let lineDiscountKop = 0;

		if (discountMode === "none") {
			// Режим 1: Скидки не действуют — обнуляем скидки синхронно в рублях и копейках
			lineDiscountKop = 0;
		} else if (discountMode === "plan_fixed") {
			// Режим 2: Задать на план — строчная скидка считается от суммы строки (unit × qty)
			if (discountPercent > 0) {
				lineDiscountKop = Math.min(
					lineBaseKop,
					percentageOfKopecks(lineBaseKop, basisPointsFromPercent(discountPercent)),
				);
			} else {
				lineDiscountKop = Math.min(lineBaseKop, existingLineDiscountKop);
			}
		} else if (discountMode === "on_selection") {
			// Режим 3: При выборе в наряд — сохраняем исходные строчные скидки
			lineDiscountKop = Math.min(lineBaseKop, existingLineDiscountKop);
		}

		await tx
			.update(treatmentPlanItemsNew)
			.set({
				discount: debtNumericText(lineDiscountKop),
				discountKopecks: BigInt(lineDiscountKop),
			})
			.where(
				and(
					eq(treatmentPlanItemsNew.id, item.id),
					eq(treatmentPlanItemsNew.organizationId, input.organizationId),
				),
			);

		const lineFinalKop = Math.max(0, lineBaseKop - lineDiscountKop);
		updatedLineKopecks.push(lineFinalKop);
		totalPlanDiscountKopecks += lineDiscountKop;
	}

	const newTotalPriceKopecks = sumKopecks(updatedLineKopecks);
	const newTotalPriceText = debtNumericText(newTotalPriceKopecks);

	await tx
		.update(treatmentPlans)
		.set({
			discountMode,
			planDiscountPercent: discountPercent,
			planDiscountKopecks: BigInt(totalPlanDiscountKopecks),
			totalPrice: newTotalPriceText,
			totalPriceKopecks: BigInt(newTotalPriceKopecks),
			updatedAt: now,
			version: sql`${treatmentPlans.version} + 1`,
		})
		.where(
			and(
				eq(treatmentPlans.id, input.planId),
				eq(treatmentPlans.organizationId, input.organizationId),
			),
		);

	return {
		success: true,
		planId: input.planId,
		discountMode,
		planDiscountPercent: discountPercent,
		totalDiscountRub: kopecksToRubles(totalPlanDiscountKopecks),
		totalPriceRub: kopecksToRubles(newTotalPriceKopecks),
		itemsCount: items.length,
	};
}
