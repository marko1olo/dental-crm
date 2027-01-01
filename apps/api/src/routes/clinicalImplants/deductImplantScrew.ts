import { and, asc, desc, eq, inArray } from "drizzle-orm";
import {
	type ResolvedImplantInstallationInput,
	formatKopecksToRubles,
	isDemoOrganizationId,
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

export interface DeductImplantScrewResult {
	invItem: typeof inventoryItems.$inferSelect;
	implantTx: { id: string } | undefined;
	currentStock: number;
	newStock: number;
	isOverdraft: boolean;
	implantUnitCostRub: number;
	implantUnitCostKopecks: string;
	implantUnitCostKopecksBigInt: bigint;
	effectiveLotNumber: string;
	effectiveSerialNumber: string;
}

interface AllocationBucket {
	batchNumber: string | null;
	txId: string | undefined;
	remaining: number;
	isOverdraft: boolean;
}

function resolveItemFromOrgList(
	orgItems: ReadonlyArray<typeof inventoryItems.$inferSelect>,
	input: InstallationInput,
): typeof inventoryItems.$inferSelect | undefined {
	return orgItems.find((item) => {
		const brandMatch = matchesImplantBrand(item.name, input.implantBrand);
		const lowerName = item.name.toLowerCase();
		const diamMatch = lowerName.includes(String(input.implantDiameterMm));
		const lenMatch = lowerName.includes(String(input.implantLengthMm));
		return brandMatch && (diamMatch || lenMatch);
	});
}

function resolveDemoImplantSeedPayload(input: InstallationInput) {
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

	// Демо-карточка не подставляет чужую цену для неизвестного бренда.
	const defaultCostKopecks = exactBrandSeed ? exactBrandSeed.unitCostKopecks : 0n;
	return {
		itemName,
		defaultCostKopecks,
		defaultLot: input.lotNumber || exactBrandSeed?.lotNumber || "",
		defaultExp: input.expirationDate || exactBrandSeed?.expirationDate || null,
		defaultSku: exactBrandSeed?.sku ?? null,
		defaultBarcode: exactBrandSeed?.barcode ?? null,
	};
}

function parseInventoryStockStrict(invItem: typeof inventoryItems.$inferSelect): number {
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
	return parsedStock;
}

export async function deductImplantScrewsBatch(
	tx: DbExecutor,
	orgId: string,
	userId: string | null,
	inputs: ReadonlyArray<InstallationInput>,
	options?: { clinicTz?: string | null | undefined },
): Promise<DeductImplantScrewResult[]> {
	if (inputs.length === 0) return [];

	const explicitItemIds = Array.from(
		new Set(
			inputs
				.map((item) => item.inventoryItemId || item.catalogItemId)
				.filter((id): id is string => Boolean(id)),
		),
	).sort();

	const lockedById = new Map<string, typeof inventoryItems.$inferSelect>();
	if (explicitItemIds.length > 0) {
		const lockedRows = await tx
			.select()
			.from(inventoryItems)
			.where(
				and(
					eq(inventoryItems.organizationId, orgId),
					inArray(inventoryItems.id, explicitItemIds),
				),
			)
			.orderBy(asc(inventoryItems.id))
			.for("update");
		for (const row of lockedRows) {
			lockedById.set(row.id, row);
		}
	}

	const needsOrgScan = inputs.some((input) => {
		const targetItemId = input.inventoryItemId || input.catalogItemId;
		return !targetItemId || !lockedById.has(targetItemId);
	});
	const orgImplantItems = needsOrgScan
		? await tx
				.select()
				.from(inventoryItems)
				.where(
					and(
						eq(inventoryItems.organizationId, orgId),
						eq(inventoryItems.category, "Имплантология"),
					),
				)
				.orderBy(asc(inventoryItems.id))
				.for("update")
		: [];
	for (const row of orgImplantItems) {
		lockedById.set(row.id, row);
	}

	const demoCreatedByName = new Map<string, typeof inventoryItems.$inferSelect>();
	const resolvedItems: Array<typeof inventoryItems.$inferSelect> = [];

	for (const input of inputs) {
		const targetItemId = input.inventoryItemId || input.catalogItemId;
		let invItem = targetItemId ? (lockedById.get(targetItemId) ?? null) : null;
		if (!invItem && orgImplantItems.length > 0) {
			invItem = resolveItemFromOrgList(orgImplantItems, input) ?? null;
		}
		if (!invItem) {
			// Мандат S07-D1: в проде НЕЛЬЗЯ фабриковать складскую карточку из
			// seed-данных — выдуманные цена/LOT/срок годности попадают в списание,
			// счёт, гарантийный паспорт и SHA-256 integrity меддокумента.
			// Разрешено только в замкнутом демо-контуре (DENTE_DEMO_SHOWCASE + демо-организация).
			if (!(isDemoShowcaseMode() && isDemoOrganizationId(orgId))) {
				throw Object.assign(
					new Error(
						"IMPLANT_NOT_IN_STOCK: номенклатурная карточка имплантата не найдена в складе клиники. Списание и медицинские документы не создаются без реальной позиции склада (прослеживаемость МИД).",
					),
					{ statusCode: 422 },
				);
			}
			const seedPayload = resolveDemoImplantSeedPayload(input);
			const existingDemoItem = demoCreatedByName.get(seedPayload.itemName);
			if (existingDemoItem) {
				invItem = existingDemoItem;
			} else {
				const [created] = await tx
					.insert(inventoryItems)
					.values({
						organizationId: orgId,
						name: seedPayload.itemName,
						category: "Имплантология",
						unit: "шт.",
						stockQuantity: "0",
						currentQty: "0",
						criticalThreshold: null,
						pricePerUnit:
							seedPayload.defaultCostKopecks > 0n
								? formatKopecksToRubles(seedPayload.defaultCostKopecks)
								: null,
						unitCostKopecks: seedPayload.defaultCostKopecks,
						pricePerUnitKopecks: seedPayload.defaultCostKopecks,
						sku: seedPayload.defaultSku,
						barcode: seedPayload.defaultBarcode,
						lotNumber: seedPayload.defaultLot,
						expirationDate: seedPayload.defaultExp,
					})
					.returning();
				if (!created) {
					throw new Error("INVENTORY_INSERT_FAILED: Не удалось создать номенклатурную карточку имплантата.");
				}
				invItem = created;
				lockedById.set(created.id, created);
				demoCreatedByName.set(seedPayload.itemName, created);
			}
		}
		resolvedItems.push(invItem);
	}

	const groupsByItemId = new Map<
		string,
		{
			invItem: typeof inventoryItems.$inferSelect;
			entries: Array<{ index: number; input: InstallationInput }>;
		}
	>();
	for (let idx = 0; idx < inputs.length; idx++) {
		const input = inputs[idx];
		const invItem = resolvedItems[idx];
		if (!input || !invItem) continue;
		const existing = groupsByItemId.get(invItem.id);
		if (existing) {
			existing.entries.push({ index: idx, input });
		} else {
			groupsByItemId.set(invItem.id, { invItem, entries: [{ index: idx, input }] });
		}
	}

	const sortedGroups = Array.from(groupsByItemId.values()).sort((a, b) =>
		a.invItem.id.localeCompare(b.invItem.id),
	);
	const results = new Array<DeductImplantScrewResult>(inputs.length);

	for (const group of sortedGroups) {
		const { invItem, entries } = group;
		const firstEntry = entries[0];
		if (!firstEntry) continue;

		// Проверяем остаток и цену ДО списания, чтобы отказ 422 не изменял склад.
		const currentStock = parseInventoryStockStrict(invItem);
		const implantUnitCostKopecks = resolveInventoryItemUnitCostKopecks(invItem);
		const implantUnitCostRub = kopecksToRubles(implantUnitCostKopecks);

		const uniqueLots = Array.from(
			new Set(
				entries
					.map((e) => e.input.lotNumber || invItem.lotNumber || "")
					.filter((lot) => lot.length > 0),
			),
		);
		const noteLotLabel = uniqueLots.join(", ");
		const teethNumbers = entries.map((e) => e.input.toothNumberFdi);
		const batchMetadata: Record<string, unknown> =
			entries.length === 1
				? {
						source: "implant_screw",
						toothNumberFdi: firstEntry.input.toothNumberFdi,
						implantBrand: firstEntry.input.implantBrand,
					}
				: {
						source: "implant_screw",
						toothNumberFdi: firstEntry.input.toothNumberFdi,
						toothNumbersFdi: teethNumbers,
						implantBrand: firstEntry.input.implantBrand,
						quantity: entries.length,
					};
		const batchNotes =
			entries.length === 1
				? `Имплантат ${firstEntry.input.implantBrand} Ø${firstEntry.input.implantDiameterMm}x${firstEntry.input.implantLengthMm}мм (LOT: ${firstEntry.input.lotNumber || invItem.lotNumber || ""}) зуба FDI #${firstEntry.input.toothNumberFdi}`
				: `Имплантат ${firstEntry.input.implantBrand} Ø${firstEntry.input.implantDiameterMm}x${firstEntry.input.implantLengthMm}мм ×${entries.length} (LOT: ${noteLotLabel}) зубы FDI #${teethNumbers.join(", #")}`;

		const fefoResult = await fefoStockService.deductFefo(tx, {
			organizationId: orgId,
			inventoryItemId: invItem.id,
			requiredQty: entries.length,
			visitId: firstEntry.input.visitId ?? null,
			userId,
			allowOverdraft: true,
			transactionType: "auto_deduct",
			metadata: batchMetadata,
			notes: batchNotes,
			prelockedItem: invItem,
			...(options?.clinicTz !== undefined ? { clinicTimeZone: options.clinicTz } : {}),
		});

		// Распределяем партии FEFO, остаток без партии и дефицит по каждому имплантату строго в порядке списания.
		const buckets: AllocationBucket[] = [];
		let txIdx = 0;
		for (const usage of fefoResult.batchesUsed) {
			buckets.push({
				batchNumber: usage.batchNumber,
				txId: fefoResult.transactionIds?.[txIdx++],
				remaining: usage.quantityDeducted,
				isOverdraft: false,
			});
		}
		const batchedQty = fefoResult.batchesUsed.reduce((sum, u) => sum + u.quantityDeducted, 0);
		const unbatchedQty = Math.max(
			0,
			Number((fefoResult.requiredQty - batchedQty - fefoResult.deficitQty).toFixed(3)),
		);
		const remainingTxSlots = (fefoResult.transactionIds?.length ?? 0) - txIdx;
		const expectedOverdraftTx = fefoResult.deficitQty > 0 ? 1 : 0;
		if (remainingTxSlots - expectedOverdraftTx > 0 && unbatchedQty > 0) {
			buckets.push({
				batchNumber: null,
				txId: fefoResult.transactionIds?.[txIdx++],
				remaining: unbatchedQty,
				isOverdraft: false,
			});
		}
		if (fefoResult.deficitQty > 0) {
			buckets.push({
				batchNumber: null,
				txId: fefoResult.transactionIds?.[txIdx++],
				remaining: fefoResult.deficitQty,
				isOverdraft: true,
			});
		}

		let fallbackTx: { id: string } | undefined;
		let fallbackLoaded = false;
		let bucketIdx = 0;

		for (let i = 0; i < entries.length; i++) {
			const entry = entries[i];
			if (!entry) continue;
			const input = entry.input;

			let unitRemaining = 1;
			let chosenBatchNumber: string | null = null;
			let chosenTxId: string | undefined;
			let chosenOverdraft = false;
			while (unitRemaining > 1e-6 && bucketIdx < buckets.length) {
				const bucket = buckets[bucketIdx];
				if (!bucket || bucket.remaining <= 1e-6) {
					bucketIdx++;
					continue;
				}
				if (chosenTxId === undefined) chosenTxId = bucket.txId;
				if (chosenBatchNumber === null && bucket.batchNumber) {
					chosenBatchNumber = bucket.batchNumber;
				}
				if (bucket.isOverdraft) chosenOverdraft = true;
				const take = Math.min(unitRemaining, bucket.remaining);
				bucket.remaining = Number((bucket.remaining - take).toFixed(3));
				unitRemaining = Number((unitRemaining - take).toFixed(3));
				if (bucket.remaining <= 1e-6) bucketIdx++;
			}

			const toothCurrentStock = Number((currentStock - i).toFixed(4));
			const toothNewStock = Number((currentStock - i - 1).toFixed(4));
			const toothIsOverdraft =
				entries.length === 1
					? fefoResult.isOverdraft
					: chosenOverdraft || toothNewStock < 0;

			const initialLotNumber = input.lotNumber || invItem.lotNumber || "";
			const effectiveLotNumber = input.lotNumber || chosenBatchNumber || initialLotNumber;
			const effectiveSerialNumber =
				input.serialNumber ||
				(invItem.barcode && invItem.barcode.includes("SN-")
					? (invItem.barcode.split("SN-")[1] ?? "")
					: "") ||
				"";

			let implantTx: { id: string } | undefined = chosenTxId ? { id: chosenTxId } : undefined;
			if (!implantTx) {
				if (!fallbackLoaded) {
					fallbackLoaded = true;
					fallbackTx = (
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
				}
				implantTx = fallbackTx;
			}

			results[entry.index] = {
				invItem,
				implantTx,
				currentStock: toothCurrentStock,
				newStock: toothNewStock,
				isOverdraft: toothIsOverdraft,
				implantUnitCostRub,
				implantUnitCostKopecks: implantUnitCostKopecks.toString(),
				implantUnitCostKopecksBigInt: implantUnitCostKopecks,
				effectiveLotNumber,
				effectiveSerialNumber,
			};
		}
	}

	return results;
}

export async function deductImplantScrew(
	tx: DbExecutor,
	orgId: string,
	userId: string | null,
	input: InstallationInput,
	options?: { clinicTz?: string | null | undefined },
): Promise<DeductImplantScrewResult> {
	const [result] = await deductImplantScrewsBatch(tx, orgId, userId, [input], options);
	if (!result) {
		throw new Error("IMPLANT_DEDUCTION_EMPTY: Не удалось списать имплантат со склада.");
	}
	return result;
}
