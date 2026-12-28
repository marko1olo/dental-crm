import { and, asc, desc, eq } from "drizzle-orm";
import {
	type ResolvedImplantInstallationInput,
	formatKopecksToRubles,
	kopecksToRubles,
	parseStrictFiniteNumber,
	parseStrictRublesToKopecks,
} from "@dental/shared";
import { inventoryItems, inventoryTransactions } from "../../db/schema.js";
import { fefoStockService } from "../../services/inventory/fefoStockService.js";
import type { DbExecutor } from "../../services/treatmentConsumables/types.js";
import { CANONICAL_IMPLANT_WAREHOUSE_SEEDS } from "./implantWarehouseSeeds.js";
import { isDemoShowcaseMode } from "../../security/bypass.js";

type InstallationInput = ResolvedImplantInstallationInput;

const BRAND_SYNONYMS: Record<string, readonly string[]> = {
	nobel_biocare: ["nobel biocare", "nobel", "nobelactive", "parallel cc", "replace select", "nobelparallel"],
	straumann: ["straumann", "blx", "roxolid", "slactive", "bone level"],
	astra_tech: ["astra tech", "astra", "osseospeed", "tx profile", "astratech"],
	osstem: ["osstem", "tsiii", "ts iii", "ts-iii", "osstem implant", "hiossen"],
	dentium: ["dentium", "superline", "simpleline", "implantium"],
	anyridge: ["anyridge", "megagen", "anyone"],
	megagen: ["megagen", "anyridge", "anyone"],
	neodent: ["neodent", "grand morse", "helix"],
	ankylos: ["ankylos", "tissuecare", "dentsply"],
	hiossen: ["hiossen", "etiii", "osstem"],
	mis: ["mis", "c1", "v3", "seven"],
	bicon: ["bicon", "short implant"],
	alpha_bio: ["alpha bio", "alpha-bio", "spi", "ice", "neobiotech"],
};

export function matchesImplantBrand(itemName: string, inputBrand: string): boolean {
	const lowerItem = itemName.toLowerCase();
	const cleanItem = lowerItem.replace(/[\s_-]+/g, "");
	const normBrandKey = inputBrand.toLowerCase().trim().replace(/[\s-]+/g, "_");
	const cleanInputBrand = normBrandKey.replace(/[\s_-]+/g, "");

	if (cleanItem.includes(cleanInputBrand) || lowerItem.includes(inputBrand.toLowerCase())) {
		return true;
	}

	const synonyms = BRAND_SYNONYMS[normBrandKey] ?? [];
	for (const syn of synonyms) {
		const cleanSyn = syn.replace(/[\s_-]+/g, "");
		if (lowerItem.includes(syn) || cleanItem.includes(cleanSyn)) {
			return true;
		}
	}
	return false;
}

function toSafeNonNegativeKopecksBigInt(value: bigint | number | null | undefined, fieldName: string): bigint | null {
	if (value === null || value === undefined) return null;
	if (typeof value === "bigint") {
		if (value < 0n) {
			throw Object.assign(new Error(`INVALID_INVENTORY_PRICE: отрицательное значение ${fieldName}.`), {
				statusCode: 422,
			});
		}
		return value;
	}
	if (typeof value === "number") {
		if (!Number.isFinite(value) || !Number.isInteger(value) || !Number.isSafeInteger(value) || value < 0) {
			throw Object.assign(new Error(`INVALID_INVENTORY_PRICE: некорректное значение ${fieldName}.`), {
				statusCode: 422,
			});
		}
		return BigInt(value);
	}
	return null;
}

export function resolveInventoryItemUnitCostKopecks(invItem: {
	unitCostKopecks?: bigint | number | null;
	pricePerUnitKopecks?: bigint | number | null;
	pricePerUnit?: string | null;
}): bigint {
	const unitKop = toSafeNonNegativeKopecksBigInt(invItem.unitCostKopecks, "unitCostKopecks");
	if (unitKop !== null && unitKop > 0n) {
		return unitKop;
	}
	const priceKop = toSafeNonNegativeKopecksBigInt(invItem.pricePerUnitKopecks, "pricePerUnitKopecks");
	if (priceKop !== null && priceKop > 0n) {
		return priceKop;
	}
	const rawLegacy = typeof invItem.pricePerUnit === "string" ? invItem.pricePerUnit.trim() : "";
	if (rawLegacy.length > 0) {
		const parsedLegacy = parseStrictRublesToKopecks(rawLegacy);
		if (parsedLegacy === null || parsedLegacy < 0) {
			throw Object.assign(
				new Error("INVALID_INVENTORY_PRICE: некорректная строка price_per_unit в карточке склада."),
				{ statusCode: 422 },
			);
		}
		return BigInt(parsedLegacy);
	}
	return unitKop ?? priceKop ?? 0n;
}

export async function deductImplantScrew(
	tx: DbExecutor,
	orgId: string,
	userId: string | null,
	input: InstallationInput,
) {
	const targetItemId = input.inventoryItemId || input.catalogItemId;
	let invItem = targetItemId
		? (
				await tx
					.select()
					.from(inventoryItems)
					.where(and(eq(inventoryItems.id, targetItemId), eq(inventoryItems.organizationId, orgId)))
					.orderBy(asc(inventoryItems.id))
					.for("update")
					.limit(1)
			)[0]
		: null;

	if (!invItem) {
		// Поиск в существующей номенклатуре организации по бренду и размерам (детерминированный порядок против 40P01)
		const orgItems = await tx
			.select()
			.from(inventoryItems)
			.where(
				and(
					eq(inventoryItems.organizationId, orgId),
					eq(inventoryItems.category, "Имплантология"),
				),
			)
			.orderBy(asc(inventoryItems.id))
			.for("update");

		const foundInOrg = orgItems.find((item) => {
			const brandMatch = matchesImplantBrand(item.name, input.implantBrand);
			const lowerName = item.name.toLowerCase();
			const diamMatch = lowerName.includes(String(input.implantDiameterMm));
			const lenMatch = lowerName.includes(String(input.implantLengthMm));
			return brandMatch && (diamMatch || lenMatch);
		});

		if (foundInOrg) {
			invItem = foundInOrg;
		}
	}

	if (!invItem) {
		// Мандат S07-D1: в проде НЕЛЬЗЯ фабриковать складскую карточку из
		// seed-данных — выдуманные цена/LOT/срок годности попадают в списание,
		// счёт, гарантийный паспорт и SHA-256 integrity меддокумента.
		// Разрешено только в замкнутом демо-контуре (DENTE_DEMO_SHOWCASE).
		if (!isDemoShowcaseMode()) {
			throw Object.assign(
				new Error(
					"IMPLANT_NOT_IN_STOCK: номенклатурная карточка имплантата не найдена в складе клиники. Списание и медицинские документы не создаются без реальной позиции склада (прослеживаемость МИД).",
				),
				{ statusCode: 422 },
			);
		}
		const exactBrandSeed =
			CANONICAL_IMPLANT_WAREHOUSE_SEEDS.find((s) => {
				const brandMatch = matchesImplantBrand(s.name, input.implantBrand);
				const lowerName = s.name.toLowerCase();
				const diamMatch = lowerName.includes(String(input.implantDiameterMm));
				const lenMatch = lowerName.includes(String(input.implantLengthMm));
				return brandMatch && (diamMatch || lenMatch);
			}) ||
			CANONICAL_IMPLANT_WAREHOUSE_SEEDS.find((s) => matchesImplantBrand(s.name, input.implantBrand));

		const itemName = exactBrandSeed
			? exactBrandSeed.name
			: `Имплантат ${input.implantBrand} Ø${input.implantDiameterMm}x${input.implantLengthMm}мм`;

		// Демо-карточка не подставляет чужую цену Osstem/Straumann для неизвестного бренда.
		const defaultCostKopecks = exactBrandSeed ? exactBrandSeed.unitCostKopecks : 0n;
		const defaultLot = input.lotNumber || exactBrandSeed?.lotNumber || "";
		const defaultExp = input.expirationDate || exactBrandSeed?.expirationDate || null;
		const defaultSku = exactBrandSeed?.sku ?? null;
		const defaultBarcode = exactBrandSeed?.barcode ?? null;

		const [created] = await tx
			.insert(inventoryItems)
			.values({
				organizationId: orgId,
				name: itemName,
				category: "Имплантология",
				unit: "шт.",
				stockQuantity: "0",
				currentQty: "0",
				criticalThreshold: null,
				pricePerUnit: defaultCostKopecks > 0n ? formatKopecksToRubles(defaultCostKopecks) : null,
				unitCostKopecks: defaultCostKopecks,
				pricePerUnitKopecks: defaultCostKopecks,
				sku: defaultSku,
				barcode: defaultBarcode,
				lotNumber: defaultLot,
				expirationDate: defaultExp,
			})
			.returning();
		if (!created) {
			throw new Error("INVENTORY_INSERT_FAILED: Не удалось создать номенклатурную карточку имплантата.");
		}
		invItem = created;
	}

	const initialLotNumber = input.lotNumber || invItem.lotNumber || "";
	const effectiveSerialNumber =
		input.serialNumber ||
		(invItem.barcode && invItem.barcode.includes("SN-") ? invItem.barcode.split("SN-")[1] : "") ||
		"";
	const rawStock = invItem.currentQty ?? invItem.stockQuantity;
	const parsedStock =
		rawStock === null || rawStock === undefined || String(rawStock).trim() === ""
			? 0
			: parseStrictFiniteNumber(rawStock);
	if (parsedStock === null) {
		throw Object.assign(
			new Error("INVALID_INVENTORY_STOCK: некорректный остаток в карточке склада."),
			{ statusCode: 422 },
		);
	}
	const currentStock = parsedStock;
	const newStock = Number((currentStock - 1).toFixed(4));
	const implantUnitCostKopecks = resolveInventoryItemUnitCostKopecks(invItem);
	const implantUnitCostRub = kopecksToRubles(implantUnitCostKopecks);

	const fefoResult = await fefoStockService.deductFefo(tx, {
		organizationId: orgId,
		inventoryItemId: invItem.id,
		requiredQty: 1,
		visitId: input.visitId ?? null,
		userId,
		allowOverdraft: true,
		transactionType: "auto_deduct",
		metadata: {
			source: "implant_screw",
			toothNumberFdi: input.toothNumberFdi,
			implantBrand: input.implantBrand,
		},
		notes: `Имплантат ${input.implantBrand} Ø${input.implantDiameterMm}x${input.implantLengthMm}мм (LOT: ${initialLotNumber}) зуба FDI #${input.toothNumberFdi}`,
	});

	const effectiveLotNumber = input.lotNumber || fefoResult.batchesUsed[0]?.batchNumber || initialLotNumber;

	const resolvedTxId = fefoResult.transactionIds?.[0];
	const implantTx = resolvedTxId
		? { id: resolvedTxId }
		: (
				await tx
					.select({ id: inventoryTransactions.id })
					.from(inventoryTransactions)
					.where(
						and(
							eq(inventoryTransactions.organizationId, orgId),
							eq(inventoryTransactions.inventoryItemId, invItem.id),
						),
					)
					.orderBy(desc(inventoryTransactions.createdAt))
					.limit(1)
			)[0];

	return {
		invItem,
		implantTx,
		currentStock,
		newStock,
		isOverdraft: fefoResult.isOverdraft,
		implantUnitCostRub,
		implantUnitCostKopecks: implantUnitCostKopecks.toString(),
		implantUnitCostKopecksBigInt: implantUnitCostKopecks,
		effectiveLotNumber,
		effectiveSerialNumber,
	};
}
