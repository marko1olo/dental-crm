import type {
	CommitEdoUpdBodyInput,
	ParsedEdoUpdLine,
	ParsedEdoUpdResult,
} from "@dental/shared";
import { and, asc, eq, inArray, isNotNull, or, sql } from "drizzle-orm";
import { z } from "zod";
import { omniLlmGateway } from "../../ai/omniGateway.js";
import type { TenantDb } from "../../db/client.js";
import type { TenantTxRunner } from "../../core/routeFactories.js";
import { onTenantTxCommit } from "../../db/rls.js";
import {
	clinics,
	inventoryItems,
	inventorySuppliers,
	inventoryTransactions,
	purchaseOrderItems,
	purchaseOrders,
	stockBatches,
	supplierSkuMappings,
} from "../../db/schema.js";
import { createApiLogger, safeLogError } from "../../observability/logger.js";
import { logAndCountRejection } from "../../observability/detachedPromise.js";
import {
	buildReceiptTransaction,
	flushInventoryTransactions,
} from "../inventory/fefoModules/auditLogging.js";
import { validateAndNormalizeBatch } from "../inventory/fefoModules/batchValidationAndLabeling.js";
import { resolveDeficitOnReceipt } from "../inventory/fefoModules/softOverdraftHandler.js";
import type { RawSaxUpdDocument } from "./edoUpdSaxParser.js";
import { SupplyEdoDomainError } from "./supplyEdoErrors.js";
import {
	enqueueVisitUnitMarginRecompute,
	recomputeVisitUnitEconomics,
} from "./unitEconomicsMaterializer.js";

const logger = createApiLogger("edoMatcherAndCommitService");
const PG_TRGM_AUTO_MATCH_THRESHOLD = 0.55;
const PG_TRGM_CANDIDATE_THRESHOLD = 0.25;
const MAX_INLINE_RECOMPUTE_VISITS = 20;

const llmBatchMatchSchema = z.object({
	matches: z
		.array(
			z.object({
				lineNumber: z.number().int().positive(),
				inventoryItemId: z.string().uuid().nullable(),
				packMultiplier: z.number().positive().max(100000).default(1),
				confidence: z.number().min(0).max(1).default(0.75),
			}),
		)
		.default([]),
});

interface CatalogSnapshotItem {
	id: string;
	name: string;
	sku: string | null;
	unit: string | null;
}

interface TrgmCandidateRow {
	id: string;
	name: string;
	sku: string | null;
	score: number;
}

function inferPackMultiplierFromText(itemName: string, unitName: string | null): number {
	const packMatch = /(?:№|уп\.?\s*|x\s*|×\s*|по\s+)(\d{1,4})\s*(?:шт|карп|табл|капс|ампул|игл|фл|пач)?/i.exec(
		itemName,
	);
	if (packMatch?.[1]) {
		const n = Number.parseInt(packMatch[1], 10);
		if (Number.isFinite(n) && n > 1 && n <= 10000) {
			const normalizedUnit = (unitName ?? "").toLowerCase();
			if (
				!normalizedUnit ||
				normalizedUnit.includes("уп") ||
				normalizedUnit.includes("кор") ||
				normalizedUnit.includes("пач") ||
				normalizedUnit.includes("шт")
			) {
				return n;
			}
		}
	}
	return 1;
}

export async function matchAndEnrichEdoUpd(params: {
	organizationId: string;
	parsedDoc: RawSaxUpdDocument;
	runReadTx: TenantTxRunner;
	supplierId?: string | undefined;
	useLlmFallback?: boolean | undefined;
}): Promise<ParsedEdoUpdResult> {
	const { organizationId, parsedDoc, supplierId, useLlmFallback = true, runReadTx } = params;

	const dbData = await runReadTx(async (tx) => {
		let matchedSupplier: typeof inventorySuppliers.$inferSelect | undefined;
		if (supplierId) {
			const [byId] = await tx
				.select()
				.from(inventorySuppliers)
				.where(
					and(
						eq(inventorySuppliers.organizationId, organizationId),
						eq(inventorySuppliers.id, supplierId),
					),
				)
				.limit(1);
			matchedSupplier = byId;
		} else if (parsedDoc.supplierInn) {
			const [byInn] = await tx
				.select()
				.from(inventorySuppliers)
				.where(
					and(
						eq(inventorySuppliers.organizationId, organizationId),
						eq(inventorySuppliers.inn, parsedDoc.supplierInn),
					),
				)
				.limit(1);
			matchedSupplier = byInn;
		}

		const skuMappingMap = new Map<string, typeof supplierSkuMappings.$inferSelect>();
		if (matchedSupplier) {
			const mappings = await tx
				.select()
				.from(supplierSkuMappings)
				.where(
					and(
						eq(supplierSkuMappings.organizationId, organizationId),
						eq(supplierSkuMappings.supplierId, matchedSupplier.id),
					),
				);
			for (const m of mappings) {
				skuMappingMap.set(m.supplierSku.trim().toLowerCase(), m);
			}
		}

		const catalogRows = await tx
			.select({
				id: inventoryItems.id,
				name: inventoryItems.name,
				sku: inventoryItems.sku,
				unit: inventoryItems.unit,
			})
			.from(inventoryItems)
			.where(eq(inventoryItems.organizationId, organizationId))
			.orderBy(asc(inventoryItems.name))
			.limit(150);

		const catalogById = new Map(catalogRows.map((c) => [c.id, c]));
		const trgmByLine = new Map<number, TrgmCandidateRow[]>();

		for (const line of parsedDoc.lines) {
			const exact = skuMappingMap.get(line.supplierSku.trim().toLowerCase());
			if (exact) continue;

			const trgmRes = await tx.execute<{
				id: string;
				name: string;
				sku: string | null;
				score: number;
			}>(sql`
				SELECT id, name, sku, similarity(lower(name), lower(${line.supplierItemName}))::float8 AS score
				FROM inventory_items
				WHERE organization_id = ${organizationId}::uuid
					AND similarity(lower(name), lower(${line.supplierItemName})) >= ${PG_TRGM_CANDIDATE_THRESHOLD}
				ORDER BY score DESC, name ASC
				LIMIT 3
			`);
			trgmByLine.set(
				line.lineNumber,
				trgmRes.rows.map((r) => ({
					id: r.id,
					name: r.name,
					sku: r.sku,
					score: Number(r.score),
				})),
			);
		}

		return {
			matchedSupplier,
			skuMappingMap,
			catalogRows,
			catalogById,
			trgmByLine,
		};
	});

	const enrichedLines: ParsedEdoUpdLine[] = [];
	const unmatchedForLlm: Array<{
		lineNumber: number;
		supplierItemName: string;
		unitName: string | null;
	}> = [];

	for (const line of parsedDoc.lines) {
		const exactMapping = dbData.skuMappingMap.get(line.supplierSku.trim().toLowerCase());
		const inferredMultiplier = inferPackMultiplierFromText(
			line.supplierItemName,
			line.unitName,
		);

		if (exactMapping) {
			const mappedItem = dbData.catalogById.get(exactMapping.inventoryItemId);
			const packMultiplier =
				exactMapping.packMultiplier > 0 ? exactMapping.packMultiplier : inferredMultiplier;
			const computedBaseUnits = Math.max(1, Math.round(line.docQuantity * packMultiplier));
			const unitBaseCostKopecks = Math.round(
				line.lineTotalWithVatKopecks / computedBaseUnits,
			);
			enrichedLines.push({
				...line,
				match: {
					strategy: "exact_sku",
					confidence: 1,
					inventoryItemId: exactMapping.inventoryItemId,
					inventoryItemName: mappedItem?.name ?? line.supplierItemName,
					packMultiplier,
					computedBaseUnits,
					unitBaseCostKopecks,
					candidates: mappedItem
						? [
								{
									inventoryItemId: mappedItem.id,
									inventoryItemName: mappedItem.name,
									sku: mappedItem.sku,
									score: 1,
								},
							]
						: [],
				},
			});
			continue;
		}

		const trgmCandidates = dbData.trgmByLine.get(line.lineNumber) ?? [];
		const topTrgm = trgmCandidates[0];
		if (topTrgm && topTrgm.score >= PG_TRGM_AUTO_MATCH_THRESHOLD) {
			const computedBaseUnits = Math.max(1, Math.round(line.docQuantity * inferredMultiplier));
			const unitBaseCostKopecks = Math.round(
				line.lineTotalWithVatKopecks / computedBaseUnits,
			);
			enrichedLines.push({
				...line,
				match: {
					strategy: "pg_trgm",
					confidence: Number(topTrgm.score.toFixed(3)),
					inventoryItemId: topTrgm.id,
					inventoryItemName: topTrgm.name,
					packMultiplier: inferredMultiplier,
					computedBaseUnits,
					unitBaseCostKopecks,
					candidates: trgmCandidates.map((c) => ({
						inventoryItemId: c.id,
						inventoryItemName: c.name,
						sku: c.sku,
						score: Number(c.score.toFixed(3)),
					})),
				},
			});
			continue;
		}

		unmatchedForLlm.push({
			lineNumber: line.lineNumber,
			supplierItemName: line.supplierItemName,
			unitName: line.unitName,
		});
		const computedBaseUnits = Math.max(1, Math.round(line.docQuantity * inferredMultiplier));
		enrichedLines.push({
			...line,
			match: {
				strategy: "unmatched",
				confidence: topTrgm ? Number(topTrgm.score.toFixed(3)) : 0,
				inventoryItemId: null,
				inventoryItemName: null,
				packMultiplier: inferredMultiplier,
				computedBaseUnits,
				unitBaseCostKopecks: Math.round(
					line.lineTotalWithVatKopecks / computedBaseUnits,
				),
				candidates: trgmCandidates.map((c) => ({
					inventoryItemId: c.id,
					inventoryItemName: c.name,
					sku: c.sku,
					score: Number(c.score.toFixed(3)),
				})),
			},
		});
	}

	// Zero-PII LLM Fallback (СТРОГО вне PG-транзакции и только названия номенклатуры!)
	if (useLlmFallback && unmatchedForLlm.length > 0 && dbData.catalogRows.length > 0) {
		const catalogSnippet: CatalogSnapshotItem[] = dbData.catalogRows.slice(0, 80);
		try {
			const llmRes = await omniLlmGateway.generateStructuredJson(
				llmBatchMatchSchema,
				[
					{
						role: "user",
						content: JSON.stringify({
							task: "Сопоставь строки товарной накладной стоматологических расходников с каталогом клиники. Используй только названия материалов.",
							lines: unmatchedForLlm,
							catalog: catalogSnippet,
						}),
					},
				],
				{
					organizationId,
					feature: "supply_edo_sku_match",
					temperature: 0,
					system:
						"Ты ассистент склада стоматологической клиники. Верни JSON соответствий позиций накладной позициям каталога и packMultiplier (число базовых единиц в упаковке). Не придумывай несуществующие UUID.",
				},
			);

			const parsedMatches = llmBatchMatchSchema.parse(llmRes.data);
			const llmByLine = new Map(parsedMatches.matches.map((m) => [m.lineNumber, m]));

			for (const enriched of enrichedLines) {
				if (enriched.match.strategy !== "unmatched") continue;
				const suggestion = llmByLine.get(enriched.lineNumber);
				if (!suggestion?.inventoryItemId) continue;
				const catalogItem = dbData.catalogById.get(suggestion.inventoryItemId);
				if (!catalogItem) continue;

				const packMultiplier =
					suggestion.packMultiplier > 0
						? suggestion.packMultiplier
						: enriched.match.packMultiplier;
				const computedBaseUnits = Math.max(
					1,
					Math.round(enriched.docQuantity * packMultiplier),
				);
				enriched.match = {
					strategy: "llm_zero_pii",
					confidence: suggestion.confidence,
					inventoryItemId: catalogItem.id,
					inventoryItemName: catalogItem.name,
					packMultiplier,
					computedBaseUnits,
					unitBaseCostKopecks: Math.round(
						enriched.lineTotalWithVatKopecks / computedBaseUnits,
					),
					candidates: [
						{
							inventoryItemId: catalogItem.id,
							inventoryItemName: catalogItem.name,
							sku: catalogItem.sku,
							score: suggestion.confidence,
						},
						...enriched.match.candidates,
					],
				};
			}
		} catch (llmErr: unknown) {
			logger.warn(
				{ err: safeLogError(llmErr), organizationId, unmatchedCount: unmatchedForLlm.length },
				"Zero-PII LLM SKU fallback unavailable, keeping unmatched lines for manual mapping",
			);
		}
	}

	const unmatchedCount = enrichedLines.filter(
		(l) => l.match.inventoryItemId === null,
	).length;

	return {
		formatVersion: parsedDoc.formatVersion,
		fileId: parsedDoc.fileId,
		updNumber: parsedDoc.updNumber,
		updDate: parsedDoc.updDate,
		edoXmlSha256: parsedDoc.edoXmlSha256,
		supplier: {
			matchedSupplierId: dbData.matchedSupplier?.id ?? null,
			matchedSupplierName: dbData.matchedSupplier?.name ?? null,
			name: parsedDoc.supplierName,
			inn: parsedDoc.supplierInn,
			kpp: parsedDoc.supplierKpp,
		},
		totalWithVatKopecks: parsedDoc.totalWithVatKopecks,
		totalVatKopecks: parsedDoc.totalVatKopecks,
		lines: enrichedLines,
		unmatchedCount,
	};
}

export async function commitEdoUpd(
	tx: TenantDb,
	organizationId: string,
	actorUserId: string | null,
	input: CommitEdoUpdBodyInput,
): Promise<{
	purchaseOrderId: string;
	supplierId: string;
	receivedLinesCount: number;
	totalBaseUnitsAdded: number;
	clearedOverdraftVisitsCount: number;
	impactedVisitIds: string[];
}> {
	const [duplicatePo] = await tx
		.select({ id: purchaseOrders.id })
		.from(purchaseOrders)
		.where(
			and(
				eq(purchaseOrders.organizationId, organizationId),
				eq(purchaseOrders.edoXmlSha256, input.edoXmlSha256),
				eq(purchaseOrders.status, "received"),
			),
		)
		.limit(1);

	if (duplicatePo) {
		throw new SupplyEdoDomainError(
			409,
			"DuplicateEdoUpd",
			`УПД №${input.edoUpdNumber} (SHA-256) уже проведён на склад.`,
		);
	}

	let supplierRow: typeof inventorySuppliers.$inferSelect | undefined;
	if (input.supplierId) {
		const [byId] = await tx
			.select()
			.from(inventorySuppliers)
			.where(
				and(
					eq(inventorySuppliers.organizationId, organizationId),
					eq(inventorySuppliers.id, input.supplierId),
				),
			)
			.orderBy(asc(inventorySuppliers.id))
			.for("update")
			.limit(1);
		supplierRow = byId;
	} else if (input.supplierInn) {
		const [byInn] = await tx
			.select()
			.from(inventorySuppliers)
			.where(
				and(
					eq(inventorySuppliers.organizationId, organizationId),
					eq(inventorySuppliers.inn, input.supplierInn),
				),
			)
			.orderBy(asc(inventorySuppliers.id))
			.for("update")
			.limit(1);
		supplierRow = byInn;
	}

	if (!supplierRow) {
		const [createdSupplier] = await tx
			.insert(inventorySuppliers)
			.values({
				organizationId,
				name: input.supplierName ?? "Поставщик (из УПД)",
				inn: input.supplierInn ?? null,
				kpp: input.supplierKpp ?? null,
				edoOperator: "diadoc",
			})
			.returning();
		if (!createdSupplier) {
			throw new SupplyEdoDomainError(500, "SupplierCreateFailed", "Не удалось создать карточку поставщика.");
		}
		supplierRow = createdSupplier;
	}

	let clinicId = input.clinicId ?? null;
	if (!clinicId) {
		const [firstClinic] = await tx
			.select({ id: clinics.id })
			.from(clinics)
			.where(eq(clinics.organizationId, organizationId))
			.orderBy(asc(clinics.createdAt))
			.limit(1);
		clinicId = firstClinic?.id ?? null;
	}

	const uniqueItemIds = Array.from(
		new Set(input.lines.map((l) => l.inventoryItemId)),
	).sort();
	const lockedItems = await tx
		.select()
		.from(inventoryItems)
		.where(
			and(
				eq(inventoryItems.organizationId, organizationId),
				inArray(inventoryItems.id, uniqueItemIds),
			),
		)
		.orderBy(asc(inventoryItems.id))
		.for("update");

	const itemById = new Map(lockedItems.map((i) => [i.id, i]));
	for (const reqId of uniqueItemIds) {
		if (!itemById.has(reqId)) {
			throw new SupplyEdoDomainError(
				404,
				"InventoryItemNotFound",
				`Складская позиция ${reqId} не найдена.`,
			);
		}
	}

	let totalOrderKopecks = 0;
	let totalBaseUnitsAdded = 0;
	const impactedVisitIdsSet = new Set<string>();
	const poItemInserts: Array<typeof purchaseOrderItems.$inferInsert> = [];

	for (const line of input.lines) {
		const invItem = itemById.get(line.inventoryItemId);
		if (!invItem) continue;

		const baseUnitsAdded = Math.max(
			1,
			Math.round(line.docQuantity * line.packMultiplier),
		);
		const unitBaseCostKopecks = Math.round(
			line.lineTotalWithVatKopecks / baseUnitsAdded,
		);
		totalOrderKopecks += line.lineTotalWithVatKopecks;
		totalBaseUnitsAdded += baseUnitsAdded;

		const batchMeta = validateAndNormalizeBatch({
			rawBatchNumber: line.batchNumber ?? null,
			rawExpirationDate: line.expiryDate ?? null,
			rawBarcode: line.gtin ?? line.kizCodes?.[0] ?? null,
		});

		const currentStock = Number(invItem.stockQuantity ?? invItem.currentQty ?? 0);
		const { deficit, remainingInBatch, isDepletedByDeficit, newStock } =
			resolveDeficitOnReceipt(currentStock, baseUnitsAdded);

		const [createdBatch] = await tx
			.insert(stockBatches)
			.values({
				organizationId,
				warehouseId: null,
				inventoryItemId: invItem.id,
				batchNumber: batchMeta.batchNumber,
				expirationDate: batchMeta.expirationDate,
				manufactureDate: batchMeta.manufactureDate ?? null,
				initialQty: String(baseUnitsAdded),
				remainingQty: String(remainingInBatch),
				purchasePricePerUnitKopecks: BigInt(unitBaseCostKopecks),
				status: isDepletedByDeficit ? "depleted" : "active",
				barcode: batchMeta.barcode,
			})
			.returning();

		if (!createdBatch) {
			throw new SupplyEdoDomainError(500, "StockBatchInsertFailed", "Не удалось оприходовать партию.");
		}

		const shouldUpdateExp =
			!invItem.expirationDate || batchMeta.expirationDate < invItem.expirationDate;

		const [updatedInvItem] = await tx
			.update(inventoryItems)
			.set({
				stockQuantity: String(newStock),
				currentQty: String(newStock),
				lotNumber: shouldUpdateExp ? batchMeta.batchNumber : invItem.lotNumber,
				expirationDate: shouldUpdateExp
					? batchMeta.expirationDate
					: invItem.expirationDate,
				unitCostKopecks: BigInt(unitBaseCostKopecks),
				pricePerUnitKopecks: BigInt(unitBaseCostKopecks),
				updatedAt: new Date(),
			})
			.where(
				and(
					eq(inventoryItems.organizationId, organizationId),
					eq(inventoryItems.id, invItem.id),
				),
			)
			.returning();

		if (updatedInvItem) {
			itemById.set(invItem.id, updatedInvItem);
		}

		const receiptTx = buildReceiptTransaction({
			organizationId,
			itemId: invItem.id,
			batchId: createdBatch.id,
			quantity: baseUnitsAdded,
			unitCostKopecks: unitBaseCostKopecks,
			userId: actorUserId,
			notes: `Приход по ЭДО УПД №${input.edoUpdNumber} от ${input.edoUpdDate} (${line.supplierItemName})`,
			closedDeficit: deficit,
		});
		receiptTx.metadata = {
			source: "edo_upd_commit",
			edoUpdNumber: input.edoUpdNumber,
			edoUpdDate: input.edoUpdDate,
			edoXmlSha256: input.edoXmlSha256,
			packMultiplier: line.packMultiplier,
			docQuantity: line.docQuantity,
			...(line.gtin ? { gtin: line.gtin } : {}),
			...(line.kizCodes?.length ? { kizCodes: line.kizCodes } : {}),
		};
		await flushInventoryTransactions(tx, [receiptTx]);

		// Закрываем Soft Negative Stock (8aa) на ранних списаниях с нулевой/овердрафтной себестоимостью
		const overdraftTxs = await tx
			.select({
				id: inventoryTransactions.id,
				visitId: inventoryTransactions.visitId,
				unitCostKopecks: inventoryTransactions.unitCostKopecks,
			})
			.from(inventoryTransactions)
			.where(
				and(
					eq(inventoryTransactions.organizationId, organizationId),
					or(
						eq(inventoryTransactions.inventoryItemId, invItem.id),
						eq(inventoryTransactions.itemId, invItem.id),
					),
					isNotNull(inventoryTransactions.visitId),
					or(
						eq(inventoryTransactions.isOverdraft, true),
						eq(inventoryTransactions.unitCostKopecks, 0n),
					),
				),
			)
			.orderBy(asc(inventoryTransactions.id))
			.for("update");

		if (overdraftTxs.length > 0) {
			const txIdsToUpdate: string[] = [];
			for (const ov of overdraftTxs) {
				txIdsToUpdate.push(ov.id);
				if (ov.visitId) impactedVisitIdsSet.add(ov.visitId);
			}
			await tx
				.update(inventoryTransactions)
				.set({
					unitCostKopecks: BigInt(unitBaseCostKopecks),
					isOverdraft: false,
				})
				.where(
					and(
						eq(inventoryTransactions.organizationId, organizationId),
						inArray(inventoryTransactions.id, txIdsToUpdate),
					),
				);
		}

		if (line.saveSkuMapping !== false) {
			await tx
				.insert(supplierSkuMappings)
				.values({
					organizationId,
					supplierId: supplierRow.id,
					supplierSku: line.supplierSku,
					supplierItemName: line.supplierItemName,
					inventoryItemId: invItem.id,
					packMultiplier: line.packMultiplier,
					lastUnitCostKopecks: BigInt(unitBaseCostKopecks),
					lastMatchedAt: new Date(),
				})
				.onConflictDoUpdate({
					target: [
						supplierSkuMappings.organizationId,
						supplierSkuMappings.supplierId,
						supplierSkuMappings.supplierSku,
					],
					set: {
						supplierItemName: line.supplierItemName,
						inventoryItemId: invItem.id,
						packMultiplier: line.packMultiplier,
						lastUnitCostKopecks: BigInt(unitBaseCostKopecks),
						lastMatchedAt: new Date(),
						updatedAt: new Date(),
					},
				});
		}

		poItemInserts.push({
			organizationId,
			purchaseOrderId: input.purchaseOrderId ?? "00000000-0000-0000-0000-000000000000",
			inventoryItemId: invItem.id,
			supplierSku: line.supplierSku,
			itemTitle: line.supplierItemName,
			orderedPacks: line.docQuantity,
			packMultiplier: line.packMultiplier,
			orderedBaseUnits: baseUnitsAdded,
			receivedBaseUnits: baseUnitsAdded,
			unitCostKopecks: BigInt(unitBaseCostKopecks),
			lineTotalKopecks: BigInt(line.lineTotalWithVatKopecks),
		});
	}

	let finalPurchaseOrderId = input.purchaseOrderId ?? null;
	if (finalPurchaseOrderId) {
		const [existingPo] = await tx
			.select()
			.from(purchaseOrders)
			.where(
				and(
					eq(purchaseOrders.organizationId, organizationId),
					eq(purchaseOrders.id, finalPurchaseOrderId),
				),
			)
			.orderBy(asc(purchaseOrders.id))
			.for("update")
			.limit(1);

		if (!existingPo) {
			throw new SupplyEdoDomainError(404, "PurchaseOrderNotFound", "Заказ поставщику не найден.");
		}

		await tx
			.update(purchaseOrders)
			.set({
				status: "received",
				totalKopecks: BigInt(totalOrderKopecks),
				edoUpdNumber: input.edoUpdNumber,
				edoUpdDate: input.edoUpdDate,
				edoXmlSha256: input.edoXmlSha256,
				receivedAt: new Date(),
				updatedAt: new Date(),
			})
			.where(
				and(
					eq(purchaseOrders.organizationId, organizationId),
					eq(purchaseOrders.id, finalPurchaseOrderId),
				),
			);
	} else {
		const [createdPo] = await tx
			.insert(purchaseOrders)
			.values({
				organizationId,
				clinicId,
				supplierId: supplierRow.id,
				orderNumber: `УПД-${input.edoUpdNumber}`,
				status: "received",
				totalKopecks: BigInt(totalOrderKopecks),
				edoUpdNumber: input.edoUpdNumber,
				edoUpdDate: input.edoUpdDate,
				edoXmlSha256: input.edoXmlSha256,
				notes: input.notes ?? null,
				createdByUserId: actorUserId,
				receivedAt: new Date(),
			})
			.returning();

		if (!createdPo) {
			throw new SupplyEdoDomainError(500, "PurchaseOrderCreateFailed", "Не удалось создать заказ по УПД.");
		}
		finalPurchaseOrderId = createdPo.id;
		for (const itemRow of poItemInserts) {
			itemRow.purchaseOrderId = createdPo.id;
		}
		if (poItemInserts.length > 0) {
			await tx.insert(purchaseOrderItems).values(poItemInserts);
		}
	}

	const impactedVisitIds = Array.from(impactedVisitIdsSet);
	const inlineVisits = impactedVisitIds.slice(0, MAX_INLINE_RECOMPUTE_VISITS);
	const queuedVisits = impactedVisitIds.slice(MAX_INLINE_RECOMPUTE_VISITS);

	for (const visitId of inlineVisits) {
		await recomputeVisitUnitEconomics(tx, organizationId, visitId);
	}

	if (queuedVisits.length > 0) {
		onTenantTxCommit(() => {
			for (const visitId of queuedVisits) {
				// F26: пересчёт маржинальности — фоновая задача: catch+лог+метрика.
				void enqueueVisitUnitMarginRecompute(
					organizationId,
					visitId,
					`upd_commit:${input.edoUpdNumber}`,
				).catch(
					logAndCountRejection(
						logger,
						"Visit unit margin recompute enqueue failed after UPD commit",
						{ organizationId, visitId },
					),
				);
			}
		});
	}

	return {
		purchaseOrderId: finalPurchaseOrderId,
		supplierId: supplierRow.id,
		receivedLinesCount: input.lines.length,
		totalBaseUnitsAdded,
		clearedOverdraftVisitsCount: impactedVisitIds.length,
		impactedVisitIds,
	};
}
