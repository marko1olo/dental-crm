import type { FastifyBaseLogger } from "fastify";
import { and, asc, eq, ilike, or, sql } from "drizzle-orm";
import { isDemoOrganizationId, kopecksToRubles, rublesToKopecks } from "@dental/shared";
import { withTenantReadCtx, type TenantDb } from "../../db/rls.js";
import { inventoryItems, serviceCatalogItems } from "../../db/schema.js";
import { escapeLikePattern } from "../../lib/sqlLike.js";
import { isDemoShowcaseMode } from "../../security/bypass.js";

export interface ResolvedOrthoServicePrice {
	serviceId?: string | undefined;
	serviceCode: string;
	serviceName: string;
	priceKopecks: bigint | null;
	amountKopecks: bigint | null;
	priceRub: number | null;
	isPricelistMatch: boolean;
	requiresManualPricing: boolean;
}

export function isOrthoDemoPricingAllowed(organizationId: string): boolean {
	return isDemoShowcaseMode() && isDemoOrganizationId(organizationId);
}

function toPositiveBigIntKopecks(raw: bigint | number | null | undefined): bigint | null {
	if (typeof raw === "bigint") {
		return raw > 0n ? raw : null;
	}
	if (typeof raw === "number" && Number.isFinite(raw) && raw > 0) {
		return BigInt(Math.round(raw));
	}
	return null;
}

function resolveServicePriceKopecks(
	found: { priceKopecks?: bigint | number | null },
	fallbackPriceRub: number,
	isDemo: boolean,
	fallbackPriceKopecks?: bigint | number | undefined,
): bigint | null {
	const catalogKop = toPositiveBigIntKopecks(found.priceKopecks);
	if (catalogKop !== null) {
		return catalogKop;
	}
	if (isDemo) {
		return fallbackPriceKopecks !== undefined
			? BigInt(fallbackPriceKopecks)
			: BigInt(rublesToKopecks(fallbackPriceRub));
	}
	return null;
}

function resolveInventoryCostKopecks(found: {
	unitCostKopecks?: bigint | number | null;
	pricePerUnitKopecks?: bigint | number | null;
}): bigint {
	const unitKop = toPositiveBigIntKopecks(found.unitCostKopecks);
	if (unitKop !== null) {
		return unitKop;
	}
	const priceKop = toPositiveBigIntKopecks(found.pricePerUnitKopecks);
	if (priceKop !== null) {
		return priceKop;
	}
	return 0n;
}

/**
 * DEF-ORTHO-02 / DEF-ORTHO-SEV3-01 / Мандат 8bm:
 * Динамический выбор цен процедур ортодонтии из прейскуранта клиники
 * в целочисленных копейках (BIGINT). Фолбэк на fallbackPriceRub допускается
 * только при двойном демо-замке (isDemoShowcaseMode && isDemoOrganizationId).
 */
export async function resolveOrthoServicePrice(params: {
	organizationId: string;
	serviceCode: string;
	defaultServiceName: string;
	fallbackPriceKopecks?: bigint | number | undefined;
	fallbackPriceRub?: number | undefined;
	tx?: TenantDb | undefined;
	logger?: FastifyBaseLogger | undefined;
}): Promise<ResolvedOrthoServicePrice> {
	const {
		organizationId,
		serviceCode,
		defaultServiceName,
		fallbackPriceKopecks,
		fallbackPriceRub = 0,
		tx,
		logger,
	} = params;

	const isDemo = isOrthoDemoPricingAllowed(organizationId);
	const defaultKopecks: bigint | null = isDemo
		? fallbackPriceKopecks !== undefined
			? BigInt(fallbackPriceKopecks)
			: BigInt(rublesToKopecks(fallbackPriceRub))
		: null;

	const normalizedCode = serviceCode.trim().toUpperCase();
	if (!normalizedCode) {
		return {
			serviceCode,
			serviceName: defaultServiceName,
			priceKopecks: defaultKopecks,
			amountKopecks: defaultKopecks,
			priceRub: defaultKopecks !== null ? kopecksToRubles(defaultKopecks) : null,
			isPricelistMatch: false,
			requiresManualPricing: defaultKopecks === null,
		};
	}

	try {
		const normalizedCodeExpr = sql`upper(btrim(${serviceCatalogItems.code}))`;
		const normalizedOrder804nExpr = sql`upper(btrim(${serviceCatalogItems.order804nCode}))`;
		const runQuery = async (client: TenantDb) =>
			client
				.select({
					id: serviceCatalogItems.id,
					code: serviceCatalogItems.code,
					order804nCode: serviceCatalogItems.order804nCode,
					title: serviceCatalogItems.title,
					priceKopecks: serviceCatalogItems.priceKopecks,
					isActive: serviceCatalogItems.isActive,
				})
				.from(serviceCatalogItems)
				.where(
					and(
						eq(serviceCatalogItems.organizationId, organizationId),
						eq(serviceCatalogItems.isActive, true),
						or(
							eq(normalizedCodeExpr, normalizedCode),
							eq(normalizedOrder804nExpr, normalizedCode),
						),
					),
				)
				.orderBy(
					sql`case when ${serviceCatalogItems.priceKopecks} > 0 then 0 else 1 end asc`,
					sql`case when ${normalizedCodeExpr} = ${normalizedCode} then 0 else 1 end asc`,
					asc(serviceCatalogItems.code),
					asc(serviceCatalogItems.id),
				)
				.limit(1);

		const [found] = tx ? await runQuery(tx) : await withTenantReadCtx(organizationId, runQuery);

		if (found) {
			const priceKopecks = resolveServicePriceKopecks(
				found,
				fallbackPriceRub,
				isDemo,
				fallbackPriceKopecks,
			);
			const matchedCode = found.order804nCode || found.code || serviceCode;
			const matchedName = found.title || defaultServiceName;

			if (priceKopecks !== null) {
				return {
					serviceId: found.id,
					serviceCode: matchedCode,
					serviceName: matchedName,
					priceKopecks,
					amountKopecks: priceKopecks,
					priceRub: kopecksToRubles(priceKopecks),
					isPricelistMatch: true,
					requiresManualPricing: false,
				};
			}

			return {
				serviceId: found.id,
				serviceCode: matchedCode,
				serviceName: matchedName,
				priceKopecks: null,
				amountKopecks: null,
				priceRub: null,
				isPricelistMatch: false,
				requiresManualPricing: true,
			};
		}
	} catch (err) {
		if (logger) {
			logger.warn({ err, organizationId, serviceCode }, "[OrthoPricelistResolver] Warning searching service catalog");
		}
	}

	return {
		serviceCode,
		serviceName: defaultServiceName,
		priceKopecks: defaultKopecks,
		amountKopecks: defaultKopecks,
		priceRub: defaultKopecks !== null ? kopecksToRubles(defaultKopecks) : null,
		isPricelistMatch: false,
		requiresManualPricing: defaultKopecks === null,
	};
}

export interface ResolvedOrthoMaterialCost {
	unitCostKopecks: bigint;
	amountKopecks: bigint;
	unitCostRub: number;
	isInventoryMatch: boolean;
}

/**
 * DEF-ORTHO-02 / DEF-ORTHO-SEV3-01 / Мандат 8bm:
 * Динамический выбор стоимости материала ортодонтии из складских остатков клиники
 * с расчетом в копейках unitCostKopecks (BIGINT). Фолбэк допускается только
 * в демо-витрине (isDemoShowcaseMode && isDemoOrganizationId).
 */
export async function resolveOrthoMaterialCost(params: {
	organizationId: string;
	itemNamePattern: string;
	fallbackCostKopecks?: bigint | number | undefined;
	fallbackCostRub?: number | undefined;
	tx?: TenantDb | undefined;
	logger?: FastifyBaseLogger | undefined;
}): Promise<ResolvedOrthoMaterialCost> {
	const {
		organizationId,
		itemNamePattern,
		fallbackCostKopecks,
		fallbackCostRub = 0,
		tx,
		logger,
	} = params;

	const isDemo = isOrthoDemoPricingAllowed(organizationId);
	const defaultKopecks = isDemo
		? fallbackCostKopecks !== undefined
			? BigInt(fallbackCostKopecks)
			: BigInt(rublesToKopecks(fallbackCostRub))
		: 0n;

	const trimmedPattern = itemNamePattern.trim();
	if (!trimmedPattern) {
		return {
			unitCostKopecks: defaultKopecks,
			amountKopecks: defaultKopecks,
			unitCostRub: kopecksToRubles(defaultKopecks),
			isInventoryMatch: false,
		};
	}

	try {
		const escapedPattern = escapeLikePattern(trimmedPattern);
		const runQuery = async (client: TenantDb) =>
			client
				.select({
					id: inventoryItems.id,
					unitCostKopecks: inventoryItems.unitCostKopecks,
					pricePerUnitKopecks: inventoryItems.pricePerUnitKopecks,
				})
				.from(inventoryItems)
				.where(
					and(
						eq(inventoryItems.organizationId, organizationId),
						ilike(inventoryItems.name, `%${escapedPattern}%`),
					),
				)
				.orderBy(
					sql`case when coalesce(${inventoryItems.unitCostKopecks}, 0) > 0 or coalesce(${inventoryItems.pricePerUnitKopecks}, 0) > 0 then 0 else 1 end asc`,
					asc(inventoryItems.id),
				)
				.limit(1);

		const [found] = tx ? await runQuery(tx) : await withTenantReadCtx(organizationId, runQuery);

		if (found) {
			const kopecks = resolveInventoryCostKopecks(found);
			if (kopecks > 0n) {
				return {
					unitCostKopecks: kopecks,
					amountKopecks: kopecks,
					unitCostRub: kopecksToRubles(kopecks),
					isInventoryMatch: true,
				};
			}
		}
	} catch (err) {
		if (logger) {
			logger.warn({ err, organizationId, itemNamePattern }, "[OrthoPricelistResolver] Warning searching inventory cost");
		}
	}

	return {
		unitCostKopecks: defaultKopecks,
		amountKopecks: defaultKopecks,
		unitCostRub: kopecksToRubles(defaultKopecks),
		isInventoryMatch: false,
	};
}
