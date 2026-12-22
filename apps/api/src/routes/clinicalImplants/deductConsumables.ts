import { and, asc, eq, ilike, or } from "drizzle-orm";
import {
	type ResolvedImplantInstallationInput,
	kopecksToRubles,
	rublesToKopecks,
} from "@dental/shared";
import { inventoryItems } from "../../db/schema.js";
import type { DbExecutor } from "../../services/treatmentConsumables/types.js";
import { escapeLikePattern } from "../../services/treatmentConsumables/unifiedItemResolver.js";
import { fefoStockService } from "../../services/inventory/fefoStockService.js";
import { CANONICAL_BIOMATERIAL_SEEDS } from "./implantBiomaterialSeeds.js";
import { isDemoShowcaseMode } from "../../security/bypass.js";

type InstallationInput = ResolvedImplantInstallationInput;

export interface DeductedMaterial {
	name: string;
	lotNumber: string | null;
	unitCostRub: number;
	unitCostKopecks: string;
	quantity: number;
	isOverdraft: boolean;
}

interface DeductConsumableItemParams {
	targetItemId?: string | null | undefined;
	materialName: string;
	fallbackKeywords: readonly string[];
	category: string;
	toothNumberFdi: number;
	visitId?: string | null | undefined;
	notesPrefix: string;
}

function resolveInventoryUnitCostKopecks(item: {
	unitCostKopecks?: bigint | number | null;
	pricePerUnitKopecks?: bigint | number | null;
	pricePerUnit?: string | null;
}): bigint {
	const unitKop = Number(item.unitCostKopecks ?? 0);
	if (Number.isFinite(unitKop) && unitKop > 0) {
		return BigInt(Math.round(unitKop));
	}
	const priceKop = Number(item.pricePerUnitKopecks ?? 0);
	if (Number.isFinite(priceKop) && priceKop > 0) {
		return BigInt(Math.round(priceKop));
	}
	const legacyRub = Number(item.pricePerUnit || 0);
	return BigInt(rublesToKopecks(Number.isFinite(legacyRub) ? legacyRub : 0));
}

async function deductSingleConsumable(
	tx: DbExecutor,
	orgId: string,
	userId: string | null,
	params: DeductConsumableItemParams,
): Promise<DeductedMaterial | null> {
	let item: typeof inventoryItems.$inferSelect | undefined = undefined;

	if (params.targetItemId) {
		const [foundById] = await tx
			.select()
			.from(inventoryItems)
			.where(and(eq(inventoryItems.id, params.targetItemId), eq(inventoryItems.organizationId, orgId)))
			.orderBy(asc(inventoryItems.id))
			.for("update")
			.limit(1);
		if (!foundById) {
			throw Object.assign(
				new Error(
					`MATERIAL_NOT_FOUND: позиция склада ${params.targetItemId} не найдена в текущей клинике.`,
				),
				{ statusCode: 404 },
			);
		}
		item = foundById;
	}

	if (!item) {
		const cleanName = params.materialName.trim();
		const nameFilters = [
			...(cleanName.length > 0 ? [ilike(inventoryItems.name, `%${escapeLikePattern(cleanName)}%`)] : []),
			...params.fallbackKeywords.map((kw) => ilike(inventoryItems.name, `%${escapeLikePattern(kw)}%`)),
		];
		if (nameFilters.length > 0) {
			const [foundByName] = await tx
				.select()
				.from(inventoryItems)
				.where(and(eq(inventoryItems.organizationId, orgId), or(...nameFilters)))
				.orderBy(asc(inventoryItems.id))
				.for("update")
				.limit(1);
			item = foundByName;
		}
	}

	if (!item) {
		// Мандат S07-D1 (досье S07): в проде НЕЛЬЗЯ фабриковать карточку
		// расходника из seed-данных — выдуманная цена/LOT/срок попадают в
		// списание и счёт. Только замкнутый демо-контур (DENTE_DEMO_SHOWCASE).
		if (!isDemoShowcaseMode()) {
			throw Object.assign(
				new Error(
					`MATERIAL_NOT_IN_STOCK: номенклатурная карточка материала «${params.materialName}» не найдена в складе клиники. Списание не создаётся без реальной позиции склада.`,
				),
				{ statusCode: 422 },
			);
		}
		// Автосоздание номенклатурной карточки в организации (Мандаты 8e, 8n, 8v)
		const matchedSeed = CANONICAL_BIOMATERIAL_SEEDS.find((s) => {
			const lowerSeed = s.name.toLowerCase();
			return (
				lowerSeed.includes(params.materialName.toLowerCase()) ||
				params.fallbackKeywords.some((kw) => lowerSeed.includes(kw.toLowerCase()))
			);
		});

		const defaultName = matchedSeed?.name ?? params.materialName;
		const defaultCostRub = matchedSeed?.unitCostRub ?? "0.00";
		const defaultCostKopecks =
			matchedSeed?.unitCostKopecks ?? BigInt(rublesToKopecks(Number(defaultCostRub)));
		const defaultUnit = matchedSeed?.unit ?? "шт.";
		const defaultSku = matchedSeed?.sku ?? null;
		const defaultBarcode = matchedSeed?.barcode ?? null;
		const defaultLot = matchedSeed?.lotNumber ?? "";
		const defaultExp = matchedSeed?.expirationDate ?? null;

		const [created] = await tx
			.insert(inventoryItems)
			.values({
				organizationId: orgId,
				name: defaultName,
				category: params.category,
				unit: defaultUnit,
				stockQuantity: "0",
				currentQty: "0",
				criticalThreshold: "2",
				pricePerUnit: defaultCostRub,
				unitCostKopecks: defaultCostKopecks,
				pricePerUnitKopecks: defaultCostKopecks,
				sku: defaultSku,
				barcode: defaultBarcode,
				lotNumber: defaultLot,
				expirationDate: defaultExp,
			})
			.returning();

		if (!created) {
			throw new Error(`INVENTORY_INSERT_FAILED: Не удалось создать номенклатурную карточку материала «${params.materialName}».`);
		}
		item = created;
	}

	// Списание через канонический сервис FEFO с партионным учетом и мягким овердрафтом
	const fefoResult = await fefoStockService.deductFefo(tx, {
		organizationId: orgId,
		inventoryItemId: item.id,
		requiredQty: 1,
		visitId: params.visitId ?? null,
		userId,
		allowOverdraft: true,
		transactionType: "treatment_consumable",
		notes: `${params.notesPrefix} зуба FDI #${params.toothNumberFdi}`,
	});

	const costKopecks = resolveInventoryUnitCostKopecks(item);
	const costRub = kopecksToRubles(costKopecks);
	const lotNumber = fefoResult.batchesUsed[0]?.batchNumber ?? item.lotNumber ?? null;

	return {
		name: item.name,
		lotNumber,
		unitCostRub: costRub,
		unitCostKopecks: costKopecks.toString(),
		quantity: 1,
		isOverdraft: fefoResult.isOverdraft,
	};
}

export async function deductConsumables(
	tx: DbExecutor,
	orgId: string,
	userId: string | null,
	input: InstallationInput,
) {
	const deductedMaterials: DeductedMaterial[] = [];
	let consumablesCostTotalKopecks = 0n;

	// 1. Графт
	if (input.boneGraftMaterial || input.boneGraftItemId) {
		const graftName = input.boneGraftMaterial || "Костный графт (ксенографт, 0.5 г)";
		const result = await deductSingleConsumable(tx, orgId, userId, {
			targetItemId: input.boneGraftItemId,
			materialName: graftName,
			fallbackKeywords: ["ксенографт", "графт", "костн"],
			category: "Хирургия",
			toothNumberFdi: input.toothNumberFdi,
			visitId: input.visitId ?? null,
			notesPrefix: "Списание графта",
		});
		if (result) {
			deductedMaterials.push(result);
			consumablesCostTotalKopecks += BigInt(result.unitCostKopecks);
		}
	}

	// 2. Мембрана
	if (input.membraneUsed || input.membraneItemId) {
		const memName = input.membraneUsed || "Коллагеновая барьерная мембрана (16×22 мм)";
		const result = await deductSingleConsumable(tx, orgId, userId, {
			targetItemId: input.membraneItemId,
			materialName: memName,
			fallbackKeywords: ["коллаген", "мембран"],
			category: "Хирургия",
			toothNumberFdi: input.toothNumberFdi,
			visitId: input.visitId ?? null,
			notesPrefix: "Списание мембраны",
		});
		if (result) {
			deductedMaterials.push(result);
			consumablesCostTotalKopecks += BigInt(result.unitCostKopecks);
		}
	}

	// 3. Шовный материал (только если врач указал шовный материал или выбран айтем)
	if (input.sutureMaterial || input.sutureItemId) {
		const sutureName = input.sutureMaterial || "Шовный материал полиглактин 4-0";
		const result = await deductSingleConsumable(tx, orgId, userId, {
			targetItemId: input.sutureItemId,
			materialName: sutureName,
			fallbackKeywords: ["полиглактин", "монофиламент", "шовн"],
			category: "Расходные материалы",
			toothNumberFdi: input.toothNumberFdi,
			visitId: input.visitId ?? null,
			notesPrefix: "Списание швов",
		});
		if (result) {
			deductedMaterials.push(result);
			consumablesCostTotalKopecks += BigInt(result.unitCostKopecks);
		}
	}

	const consumablesCostTotal = kopecksToRubles(consumablesCostTotalKopecks);
	return {
		deductedMaterials,
		consumablesCostTotal,
		consumablesCostTotalKopecks: consumablesCostTotalKopecks.toString(),
		consumablesCostTotalKopecksBigInt: consumablesCostTotalKopecks,
	};
}
