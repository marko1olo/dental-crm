import {
	kopecksToRubles,
	multiplyKopecksFractional,
	parseStrictFiniteNumber,
	parseStrictRublesToKopecks,
	toExactKopecks,
} from "@dental/shared";
import { and, eq, sql } from "drizzle-orm";
import { toSafeKopecksNumber } from "../../core/safeJson.js";
import { withTenantReadCtx, withTenantWriteCtx, type TenantDb } from "../rls.js";
import * as schema from "../schema.js";
import {
	selectOwnedServiceCatalogRow,
	useInMemory,
} from "./pricelistReadQueries.js";
import {
	ServiceCatalogItemNotFoundError,
	ServiceCatalogStorageDisabledError,
} from "./pricelistWriteMutations.js";

export interface ServiceBomItemPayload {
	readonly id?: string | undefined;
	readonly inventoryItemId: string;
	readonly materialName?: string | undefined;
	readonly quantity: number;
	readonly unit?: string | undefined;
	readonly isMdlpRequired?: boolean | undefined;
	readonly notes?: string | null | undefined;
	readonly costRub?: number | undefined;
	readonly costKopecks?: string | undefined;
	readonly isSafeExactRub?: boolean | undefined;
}

export interface ServiceBomDetails {
	readonly serviceId: string;
	readonly techCardId?: string | undefined;
	readonly title: string;
	readonly status: string;
	readonly description?: string | null | undefined;
	readonly items: ServiceBomItemPayload[];
	readonly totalMaterialsCostRub: number | null;
	readonly totalMaterialsCostKopecks: string;
	readonly isSafeExactRub: boolean;
}

export interface UpsertServiceBomInput {
	title?: string | undefined;
	description?: string | null | undefined;
	status?: "active" | "draft" | "archived" | string | undefined;
	items: Array<{
		inventoryItemId: string;
		quantity: number;
		unit?: string | undefined;
		isMdlpRequired?: boolean | undefined;
		notes?: string | null | undefined;
	}>;
}

const MAX_SAFE_KOPECKS_BIGINT = BigInt(Number.MAX_SAFE_INTEGER);
const MIN_SAFE_KOPECKS_BIGINT = BigInt(Number.MIN_SAFE_INTEGER);

function isSafeExactKopecks(kopecks: bigint): boolean {
	return kopecks >= MIN_SAFE_KOPECKS_BIGINT && kopecks <= MAX_SAFE_KOPECKS_BIGINT;
}

function buildBomLineCostFields(lineCostKopecks: bigint): {
	readonly costRub?: number | undefined;
	readonly costKopecks: string;
	readonly isSafeExactRub: boolean;
} {
	const safe = isSafeExactKopecks(lineCostKopecks);
	return {
		...(safe ? { costRub: kopecksToRubles(lineCostKopecks) } : {}),
		costKopecks: lineCostKopecks.toString(),
		isSafeExactRub: safe,
	};
}

function buildBomTotalCostFields(
	totalCostKopecks: bigint,
	items: readonly ServiceBomItemPayload[],
): {
	readonly totalMaterialsCostRub: number | null;
	readonly totalMaterialsCostKopecks: string;
	readonly isSafeExactRub: boolean;
} {
	const allItemsExact = items.every((item) => item.isSafeExactRub !== false);
	const safe = isSafeExactKopecks(totalCostKopecks);
	return {
		totalMaterialsCostRub: safe ? kopecksToRubles(totalCostKopecks) : null,
		totalMaterialsCostKopecks: totalCostKopecks.toString(),
		isSafeExactRub: safe && allItemsExact,
	};
}

function parseStrictPositiveQuantity(value: unknown, field: string): number {
	const parsed = parseStrictFiniteNumber(value);
	if (parsed === null || parsed <= 0) {
		throw new RangeError(
			`Invalid ${field} value (must be finite number > 0): ${String(value)}`,
		);
	}
	return parsed;
}

function computeLineCostKopecksBigInt(
	unitCostKopecks: bigint,
	quantity: number,
	rawQuantity?: string | number | null | undefined,
): bigint {
	if (unitCostKopecks === 0n) return 0n;
	if (Number.isInteger(quantity)) {
		return unitCostKopecks * BigInt(quantity);
	}
	const qtyText =
		typeof rawQuantity === "string"
			? rawQuantity.trim().replace(",", ".")
			: quantity.toString();
	const match = /^(\d+)(?:\.(\d+))?$/.exec(qtyText);
	if (match) {
		const wholeStr = match[1] ?? "0";
		const fracStr = match[2] ?? "";
		const scale = 10n ** BigInt(fracStr.length);
		const scaledQty = BigInt(`${wholeStr}${fracStr}`);
		return (unitCostKopecks * scaledQty + scale / 2n) / scale;
	}
	return BigInt(multiplyKopecksFractional(toExactKopecks(unitCostKopecks), quantity));
}

function resolveInventoryUnitCostKopecks(inv: {
	pricePerUnit?: string | number | null | undefined;
	pricePerUnitKopecks?: bigint | number | null | undefined;
	unitCostKopecks?: bigint | number | null | undefined;
}): bigint {
	if (inv.pricePerUnitKopecks !== null && inv.pricePerUnitKopecks !== undefined) {
		const priceKopecks = toSafeKopecksNumber(inv.pricePerUnitKopecks, Number.NaN);
		if (!Number.isFinite(priceKopecks)) {
			throw new RangeError(`Invalid pricePerUnitKopecks value: ${String(inv.pricePerUnitKopecks)}`);
		}
		if (priceKopecks > 0) {
			return BigInt(priceKopecks);
		}
	}
	if (inv.unitCostKopecks !== null && inv.unitCostKopecks !== undefined) {
		const unitKopecks = toSafeKopecksNumber(inv.unitCostKopecks, Number.NaN);
		if (!Number.isFinite(unitKopecks)) {
			throw new RangeError(`Invalid unitCostKopecks value: ${String(inv.unitCostKopecks)}`);
		}
		if (unitKopecks > 0) {
			return BigInt(unitKopecks);
		}
	}
	return BigInt(parseStrictRublesToKopecks(inv.pricePerUnit) ?? 0);
}

export async function getServiceBomFromDb(
	organizationId: string,
	serviceId: string,
	externalTx?: TenantDb,
): Promise<ServiceBomDetails | null> {
	if (useInMemory()) return null;
	const runQuery = async (tx: TenantDb) => {
		const service = await selectOwnedServiceCatalogRow(
			organizationId,
			serviceId,
			tx,
		);
		if (!service) return null;

		const [techCard] = await tx
			.select()
			.from(schema.procedureTechCards)
			.where(
				and(
					eq(schema.procedureTechCards.organizationId, organizationId),
					eq(schema.procedureTechCards.serviceId, serviceId),
				),
			)
			.limit(1);

		if (techCard) {
			const cardItems = await tx
				.select({
					id: schema.procedureTechCardItems.id,
					inventoryItemId: schema.procedureTechCardItems.inventoryItemId,
					quantity: schema.procedureTechCardItems.quantity,
					unit: schema.procedureTechCardItems.unit,
					isMdlpRequired: schema.procedureTechCardItems.isMdlpRequired,
					notes: schema.procedureTechCardItems.notes,
					itemName: schema.inventoryItems.name,
					pricePerUnit: schema.inventoryItems.pricePerUnit,
					pricePerUnitKopecks: schema.inventoryItems.pricePerUnitKopecks,
					unitCostKopecks: schema.inventoryItems.unitCostKopecks,
				})
				.from(schema.procedureTechCardItems)
				.leftJoin(
					schema.inventoryItems,
					and(
						eq(
							schema.procedureTechCardItems.inventoryItemId,
							schema.inventoryItems.id,
						),
						eq(schema.inventoryItems.organizationId, organizationId),
					),
				)
				.where(eq(schema.procedureTechCardItems.techCardId, techCard.id));

			let totalCostKopecks = 0n;
			const items: ServiceBomItemPayload[] = cardItems.map((ci) => {
				const qty = parseStrictPositiveQuantity(
					ci.quantity,
					"procedureTechCardItems.quantity",
				);
				const unitCostKopecks = resolveInventoryUnitCostKopecks(ci);
				const lineCostKopecks = computeLineCostKopecksBigInt(
					unitCostKopecks,
					qty,
					ci.quantity,
				);
				totalCostKopecks += lineCostKopecks;
				return {
					id: ci.id,
					inventoryItemId: ci.inventoryItemId,
					materialName: ci.itemName || undefined,
					quantity: qty,
					unit: ci.unit,
					isMdlpRequired: ci.isMdlpRequired,
					notes: ci.notes,
					...buildBomLineCostFields(lineCostKopecks),
				};
			});

			return {
				serviceId,
				techCardId: techCard.id,
				title: techCard.title,
				status: techCard.status,
				description: techCard.description,
				items,
				...buildBomTotalCostFields(totalCostKopecks, items),
			};
		}

		const rules = await tx
			.select({
				id: schema.procedureMaterialRules.id,
				inventoryItemId: schema.procedureMaterialRules.inventoryItemId,
				materialItemId: schema.procedureMaterialRules.materialItemId,
				materialName: schema.procedureMaterialRules.materialName,
				quantityToDeduct: schema.procedureMaterialRules.quantityToDeduct,
				requiredQty: schema.procedureMaterialRules.requiredQty,
				unit: schema.procedureMaterialRules.unit,
				isMdlpRequired: schema.procedureMaterialRules.isMdlpRequired,
				itemName: schema.inventoryItems.name,
				pricePerUnit: schema.inventoryItems.pricePerUnit,
				pricePerUnitKopecks: schema.inventoryItems.pricePerUnitKopecks,
				unitCostKopecks: schema.inventoryItems.unitCostKopecks,
			})
			.from(schema.procedureMaterialRules)
			.leftJoin(
				schema.inventoryItems,
				and(
					eq(
						schema.inventoryItems.id,
						sql`COALESCE(${schema.procedureMaterialRules.inventoryItemId}, ${schema.procedureMaterialRules.materialItemId})`,
					),
					eq(schema.inventoryItems.organizationId, organizationId),
				),
			)
			.where(
				and(
					eq(schema.procedureMaterialRules.organizationId, organizationId),
					eq(schema.procedureMaterialRules.serviceId, serviceId),
				),
			);

		let rulesTotalCostKopecks = 0n;
		const items: ServiceBomItemPayload[] = rules.map((r) => {
			const hasDeductQty =
				r.quantityToDeduct !== null &&
				r.quantityToDeduct !== undefined &&
				String(r.quantityToDeduct).trim().length > 0;
			const rawQty = hasDeductQty ? r.quantityToDeduct : r.requiredQty;
			const qty = parseStrictPositiveQuantity(
				rawQty,
				"procedureMaterialRules.quantity",
			);
			const unitCostKopecks = resolveInventoryUnitCostKopecks(r);
			const lineCostKopecks = computeLineCostKopecksBigInt(
				unitCostKopecks,
				qty,
				rawQty,
			);
			rulesTotalCostKopecks += lineCostKopecks;
			return {
				id: r.id,
				inventoryItemId: r.inventoryItemId || r.materialItemId || serviceId,
				materialName: r.materialName || r.itemName || undefined,
				quantity: qty,
				unit: r.unit || "шт",
				isMdlpRequired: Boolean(r.isMdlpRequired),
				...buildBomLineCostFields(lineCostKopecks),
			};
		});

		return {
			serviceId,
			title: `Техкарта: ${service.title}`,
			status: items.length > 0 ? "active" : "draft",
			description:
				items.length > 0
					? "Автоматическая спецификация по правилам списания"
					: null,
			items,
			...buildBomTotalCostFields(rulesTotalCostKopecks, items),
		};
	};
	return externalTx ? await runQuery(externalTx) : await withTenantReadCtx(organizationId, runQuery);
}

export async function upsertServiceBomInDb(
	organizationId: string,
	serviceId: string,
	input: UpsertServiceBomInput,
	externalTx?: TenantDb | undefined,
): Promise<ServiceBomDetails> {
	if (useInMemory()) throw new ServiceCatalogStorageDisabledError();

	const runUpsert = async (tx: TenantDb): Promise<ServiceBomDetails> => {
		const service = await selectOwnedServiceCatalogRow(
			organizationId,
			serviceId,
			tx,
		);
		if (!service) throw new ServiceCatalogItemNotFoundError();

		let [techCard] = await tx
			.select()
			.from(schema.procedureTechCards)
			.where(
				and(
					eq(schema.procedureTechCards.organizationId, organizationId),
					eq(schema.procedureTechCards.serviceId, serviceId),
				),
			)
			.limit(1);

		const title = input.title?.trim() || `Техкарта: ${service.title}`;
		const status = input.status || "active";
		const description =
			input.description !== undefined
				? input.description
				: (techCard?.description ?? null);

		if (techCard) {
			const [updated] = await tx
				.update(schema.procedureTechCards)
				.set({
					title,
					status,
					description,
					updatedAt: new Date(),
				})
				.where(
					and(
						eq(schema.procedureTechCards.id, techCard.id),
						eq(schema.procedureTechCards.organizationId, organizationId),
					),
				)
				.returning();
			if (!updated) {
				throw new Error(
					`Не удалось обновить технологическую карту для услуги: ${serviceId}`,
				);
			}
			techCard = updated;
			await tx
				.delete(schema.procedureTechCardItems)
				.where(eq(schema.procedureTechCardItems.techCardId, techCard.id));
		} else {
			const [inserted] = await tx
				.insert(schema.procedureTechCards)
				.values({
					organizationId,
					serviceId,
					serviceCode: service.code,
					title,
					status,
					description,
				})
				.returning();
			if (!inserted) {
				throw new Error(
					`Не удалось создать технологическую карту для услуги: ${serviceId}`,
				);
			}
			techCard = inserted;
		}

		let totalCostKopecks = 0n;
		const insertedItems: ServiceBomItemPayload[] = [];

		for (const item of input.items) {
			const qty = parseStrictPositiveQuantity(
				item.quantity,
				"upsertServiceBomInDb.items.quantity",
			);
			const unit = item.unit || "шт";
			const isMdlpRequired = Boolean(item.isMdlpRequired);
			const notes = item.notes || null;

			const [insertedItem] = await tx
				.insert(schema.procedureTechCardItems)
				.values({
					techCardId: techCard.id,
					inventoryItemId: item.inventoryItemId,
					quantity: String(qty),
					unit,
					isMdlpRequired,
					notes,
				})
				.returning();

			if (!insertedItem) {
				continue;
			}

			const [inv] = await tx
				.select({
					pricePerUnit: schema.inventoryItems.pricePerUnit,
					pricePerUnitKopecks: schema.inventoryItems.pricePerUnitKopecks,
					unitCostKopecks: schema.inventoryItems.unitCostKopecks,
					name: schema.inventoryItems.name,
				})
				.from(schema.inventoryItems)
				.where(
					and(
						eq(schema.inventoryItems.id, item.inventoryItemId),
						eq(schema.inventoryItems.organizationId, organizationId),
					),
				)
				.limit(1);

			const unitKopecks = inv ? resolveInventoryUnitCostKopecks(inv) : 0n;
			const lineCostKopecks = computeLineCostKopecksBigInt(
				unitKopecks,
				qty,
				qty,
			);
			totalCostKopecks += lineCostKopecks;

			insertedItems.push({
				id: insertedItem.id,
				inventoryItemId: item.inventoryItemId,
				...(inv?.name ? { materialName: inv.name } : {}),
				quantity: qty,
				unit,
				isMdlpRequired,
				notes,
				...buildBomLineCostFields(lineCostKopecks),
			});
		}

		await tx
			.update(schema.serviceCatalogItems)
			.set({
				materialsCostKopecks: totalCostKopecks,
			})
			.where(
				and(
					eq(schema.serviceCatalogItems.id, serviceId),
					eq(schema.serviceCatalogItems.organizationId, organizationId),
				),
			);

		return {
			serviceId,
			techCardId: techCard.id,
			title: techCard.title,
			status: techCard.status,
			description: techCard.description,
			items: insertedItems,
			...buildBomTotalCostFields(totalCostKopecks, insertedItems),
		};
	};
	return externalTx ? await runUpsert(externalTx) : await withTenantWriteCtx(organizationId, runUpsert);
}
