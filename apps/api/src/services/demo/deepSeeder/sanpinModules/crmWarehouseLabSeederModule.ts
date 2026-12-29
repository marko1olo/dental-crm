/**
 * crmWarehouseLabSeederModule.ts — ZTL Dental Lab Orders, FEFO Warehouse Inventory, and CRM Leads (Layer 2).
 */

import { rublesToKopecks } from "@dental/shared";
import { and, asc, eq, ilike, inArray, isNull, or, sql } from "drizzle-orm";
import {
	branchStockTransferItems,
	crmLeads,
	inventoryItems,
	inventorySupplierInvoiceItems,
	inventoryTransactions,
	labItems,
	labOrderEvents,
	labOrders,
	mdlpItems,
	patientImplantPassports,
	patients,
	procedureTechCardItems,
	purchaseOrderItems,
	stockBatches,
	supplierSkuMappings,
	treatmentConsumables,
	users,
	warehouses,
} from "../../../../db/schema.js";
import {
	type DbTx,
	DEMO_LAB_ORDER_1_ID,
	DEMO_SHOWCASE_ORG_ID,
	DEMO_WAREHOUSE_ID,
} from "../types.js";

/**
 * Засевает наряд-заказы в зуботехническую лабораторию (ЗТЛ), спецификацию изделий и трекинг-события.
 */
export async function seedLabOrders(
	tx: DbTx,
	organizationId: string,
	p1Id: string,
	orthopedistUserId: string,
): Promise<string | undefined> {
	const isCanonicalDemoOrg = organizationId === DEMO_SHOWCASE_ORG_ID;

	const doctorRows = await tx
		.select({ id: users.id, fullName: users.fullName })
		.from(users)
		.where(and(eq(users.organizationId, organizationId), inArray(users.id, [orthopedistUserId])));
	const orthopedistName = doctorRows[0]?.fullName ?? null;

	const demoOrder1Material = "Диоксид циркония";
	const demoOrder1Notes =
		"Одиночная анатомическая коронка из диоксида циркония на зуб 11. Культя витальная, оттенок культи ND2. Высокая прозрачность режущего края.";
	const demoOrder2Material = "Пресс-керамика (мостовидный протез)";
	const demoOrder3Material = "Коронка из диоксида циркония на титановом основании (винтовая фиксация)";
	const demoOrder3Notes =
		"Имплантат 4,5 × 10 мм, шахта винта по центру жевательной фиссуры.";
	const orgTokenSlug = isCanonicalDemoOrg ? organizationId.slice(0, 8) : organizationId;
	const demoOrder1Token = `ztl-token-${orgTokenSlug}-p1`;
	const demoOrder2Token = `ztl-token-${orgTokenSlug}-p2`;
	const demoOrder3Token = `ztl-token-${orgTokenSlug}-p3`;

	const [createdLabOrder] = await tx
		.insert(labOrders)
		.values({
			...(isCanonicalDemoOrg ? { id: DEMO_LAB_ORDER_1_ID } : {}),
			organizationId,
			orderNumber: "ЗТЛ-000001",
			patientId: p1Id,
			doctorId: orthopedistUserId,
			doctorName: orthopedistName,
			secureToken: demoOrder1Token,
			toothFdi: "11",
			material: demoOrder1Material,
			colorVita: "A2",
			status: "in_progress",
			dueDate: new Date(Date.now() + 3 * 24 * 60 * 60 * 1000),
			clinicalNotes: demoOrder1Notes,
			labComments: "3D CAD-моделирование утверждено. Каркас отфрезерован, передан на синтеризацию.",
			priceKopecks: 1450000n,
			labCostKopecks: 480000n,
			isLockedInstalled: false,
			sentAt: new Date(Date.now() - 24 * 60 * 60 * 1000),
		})
		.onConflictDoNothing()
		.returning({ id: labOrders.id });

	const targetLabOrderId =
		createdLabOrder?.id ?? (isCanonicalDemoOrg ? DEMO_LAB_ORDER_1_ID : undefined);

	if (targetLabOrderId) {
		const existingItems = await tx
			.select({ id: labItems.id })
			.from(labItems)
			.where(eq(labItems.labOrderId, targetLabOrderId))
			.limit(1);

		if (existingItems.length === 0) {
			await tx
				.insert(labItems)
				.values({
					organizationId,
					labOrderId: targetLabOrderId,
					toothFdi: 11,
					restorationType: "crown_monolithic",
					material: "zirconia_multilayer_gradient",
					shadeSystem: "VITA_CLASSICAL",
					shadeFinal: "A2",
					shadeStump: "ND2",
					translucencyLevel: "HT",
					cementGapMicrons: 30,
					priceKopecks: 1450000n,
				})
				.onConflictDoNothing();
		}

		const existingEvents = await tx
			.select({ id: labOrderEvents.id })
			.from(labOrderEvents)
			.where(eq(labOrderEvents.labOrderId, targetLabOrderId))
			.limit(1);

		if (existingEvents.length === 0) {
			await tx
				.insert(labOrderEvents)
				.values([
					{
						organizationId,
						labOrderId: targetLabOrderId,
						milestone: "impression_received",
						actorType: "dental_lab",
						actorName: "Зуботехническая лаборатория (дежурный техник)",
						notes: "Интраоральный скан STL принят в работу, краевое прилегание четкое.",
					},
					{
						organizationId,
						labOrderId: targetLabOrderId,
						milestone: "cad_design_ready",
						actorType: "dental_lab",
						actorName: "Зуботехническая лаборатория",
						notes: "Виртуальное моделирование окклюзии в CAD завершено.",
					},
					{
						organizationId,
						labOrderId: targetLabOrderId,
						milestone: "milling_in_progress",
						actorType: "dental_lab",
						actorName: "Фрезерный центр CAD/CAM",
						notes: "Фрезерование многослойного диска из диоксида циркония.",
					},
				])
				.onConflictDoNothing();
		}
	}

	// Дополнительные демо-наряды ЗТЛ (ready и completed), чтобы витрина ЗТЛ содержала полный цикл статусов в БД
	const existingOrdersCount = await tx
		.select({ id: labOrders.id })
		.from(labOrders)
		.where(eq(labOrders.organizationId, organizationId))
		.limit(5);

	if (existingOrdersCount.length < 3) {
		const orgPatients = await tx
			.select({ id: patients.id })
			.from(patients)
			.where(eq(patients.organizationId, organizationId))
			.limit(4);
		const p2Id = orgPatients[2]?.id ?? p1Id;
		const p3Id = orgPatients[3]?.id ?? p1Id;

		await tx
			.insert(labOrders)
			.values([
				{
					organizationId,
					orderNumber: "ЗТЛ-000002",
					patientId: p2Id,
					doctorId: orthopedistUserId,
					doctorName: orthopedistName,
					secureToken: demoOrder2Token,
					toothFdi: "24, 25, 26",
					material: demoOrder2Material,
					colorVita: "A1",
					status: "received",
					dueDate: new Date(Date.now() + 1 * 24 * 60 * 60 * 1000),
					clinicalNotes: "Мостовидный протез 24–26 с опорой на 24, 26. Уступ круговой 0.8 мм, окклюзия по 1 классу.",
					labComments: "Глазурование и полировка завершены, работа прошла ОТК и готова к курьерской доставке в клинику.",
					priceKopecks: 2850000n,
					labCostKopecks: 920000n,
					isLockedInstalled: false,
					sentAt: new Date(Date.now() - 4 * 24 * 60 * 60 * 1000),
				},
				{
					organizationId,
					orderNumber: "ЗТЛ-000003",
					patientId: p3Id,
					doctorId: orthopedistUserId,
					doctorName: orthopedistName,
					secureToken: demoOrder3Token,
					toothFdi: "36",
					material: demoOrder3Material,
					colorVita: "A3",
					status: "completed",
					dueDate: new Date(Date.now() - 1 * 24 * 60 * 60 * 1000),
					clinicalNotes: demoOrder3Notes,
					labComments: "Передано в клинику с индивидуальным абатментом и динамометрическим винтом.",
					priceKopecks: 1900000n,
					labCostKopecks: 640000n,
					isLockedInstalled: true,
					installedAt: new Date(Date.now() - 12 * 60 * 60 * 1000),
					sentAt: new Date(Date.now() - 6 * 24 * 60 * 60 * 1000),
					completedAt: new Date(Date.now() - 12 * 60 * 60 * 1000),
				},
			])
			.onConflictDoNothing();
	}

	if (isCanonicalDemoOrg) {
		const canonicalBackfills = [
			{ token: demoOrder1Token, orderNumber: "ЗТЛ-000001", material: demoOrder1Material, clinicalNotes: demoOrder1Notes },
			{ token: demoOrder2Token, orderNumber: "ЗТЛ-000002", material: demoOrder2Material, clinicalNotes: null },
			{ token: demoOrder3Token, orderNumber: "ЗТЛ-000003", material: demoOrder3Material, clinicalNotes: demoOrder3Notes },
		];
		for (const item of canonicalBackfills) {
			await tx
				.update(labOrders)
				.set({ orderNumber: item.orderNumber })
				.where(
					and(
						eq(labOrders.organizationId, organizationId),
						eq(labOrders.secureToken, item.token),
						isNull(labOrders.orderNumber),
					),
				);
			await tx
				.update(labOrders)
				.set({
					material: item.material,
					...(item.clinicalNotes ? { clinicalNotes: item.clinicalNotes } : {}),
				})
				.where(
					and(
						eq(labOrders.organizationId, organizationId),
						eq(labOrders.secureToken, item.token),
						or(
							ilike(labOrders.material, "%ZrO2%"),
							ilike(labOrders.material, "%Prettau%"),
							ilike(labOrders.material, "%e.max%"),
							ilike(labOrders.clinicalNotes, "%Prettau%"),
							ilike(labOrders.clinicalNotes, "%Osstem%"),
						),
					),
				);
		}
	}

	return targetLabOrderId;
}

const LEGACY_INVENTORY_NAME_MAP: ReadonlyArray<{
	readonly legacyName: string;
	readonly canonicalName: string;
}> = [
	{
		legacyName: "Артикаин 4% с эпинефрином 1:200 000 (INPUL 1.7 мл, карпулы)",
		canonicalName: "Артикаин 4% с эпинефрином 1:200 000 (карпулы 1,7 мл)",
	},
	{
		legacyName: "Наногибридный композит Ceram.x Spectra ST A2 (шприц 3 г)",
		canonicalName: "Наногибридный композит A2 (шприц 3 г)",
	},
	{
		legacyName: "Адгезивная система OptiBond FL (набор 8 мл)",
		canonicalName: "Адгезивная система IV поколения (набор 8 мл)",
	},
	{
		legacyName: "Шовный материал Vicryl 4-0 с иглой 16 мм",
		canonicalName: "Шовный материал рассасывающийся 4-0 с иглой 16 мм",
	},
	{
		legacyName: "Дентальный имплантат Straumann BLX 4.5 x 10 мм Roxolid",
		canonicalName: "Дентальный имплантат 4,5 × 10 мм (Ti-Zr сплав)",
	},
	{
		legacyName: "Индикаторы стерилизации 5 класс интегратор (Винар МедИС / ИнТест)",
		canonicalName: "Химические индикаторы стерилизации 5 класса",
	},
	{
		legacyName: "Иглы стоматологические карпульные 0.3 x 25 мм",
		canonicalName: "Иглы стоматологические карпульные 0,3 × 25 мм",
	},
];

async function reparentAndDeleteDuplicateInventoryItem(
	tx: DbTx,
	organizationId: string,
	canonicalId: string,
	duplicateId: string,
): Promise<void> {
	// Re-point every FK & alias column referencing inventory_items.id inside the same TX
	await tx
		.update(stockBatches)
		.set({ inventoryItemId: canonicalId })
		.where(and(eq(stockBatches.organizationId, organizationId), eq(stockBatches.inventoryItemId, duplicateId)));
	await tx
		.update(inventoryTransactions)
		.set({ inventoryItemId: canonicalId })
		.where(and(eq(inventoryTransactions.organizationId, organizationId), eq(inventoryTransactions.inventoryItemId, duplicateId)));
	await tx
		.update(inventoryTransactions)
		.set({ itemId: canonicalId })
		.where(and(eq(inventoryTransactions.organizationId, organizationId), eq(inventoryTransactions.itemId, duplicateId)));
	await tx
		.update(inventorySupplierInvoiceItems)
		.set({ inventoryItemId: canonicalId })
		.where(eq(inventorySupplierInvoiceItems.inventoryItemId, duplicateId));
	await tx
		.update(mdlpItems)
		.set({ inventoryItemId: canonicalId })
		.where(and(eq(mdlpItems.organizationId, organizationId), eq(mdlpItems.inventoryItemId, duplicateId)));
	await tx
		.update(patientImplantPassports)
		.set({ stockItemId: canonicalId })
		.where(and(eq(patientImplantPassports.organizationId, organizationId), eq(patientImplantPassports.stockItemId, duplicateId)));
	await tx
		.update(procedureTechCardItems)
		.set({ inventoryItemId: canonicalId })
		.where(eq(procedureTechCardItems.inventoryItemId, duplicateId));
	await tx
		.update(procedureTechCardItems)
		.set({ alternativeInventoryItemId: canonicalId })
		.where(eq(procedureTechCardItems.alternativeInventoryItemId, duplicateId));
	await tx
		.update(purchaseOrderItems)
		.set({ inventoryItemId: canonicalId })
		.where(and(eq(purchaseOrderItems.organizationId, organizationId), eq(purchaseOrderItems.inventoryItemId, duplicateId)));
	await tx
		.update(branchStockTransferItems)
		.set({ inventoryItemId: canonicalId })
		.where(eq(branchStockTransferItems.inventoryItemId, duplicateId));
	await tx
		.update(supplierSkuMappings)
		.set({ inventoryItemId: canonicalId })
		.where(and(eq(supplierSkuMappings.organizationId, organizationId), eq(supplierSkuMappings.inventoryItemId, duplicateId)));
	await tx
		.update(treatmentConsumables)
		.set({ inventoryItemId: canonicalId })
		.where(and(eq(treatmentConsumables.organizationId, organizationId), eq(treatmentConsumables.inventoryItemId, duplicateId)));
	await tx
		.delete(inventoryItems)
		.where(and(eq(inventoryItems.organizationId, organizationId), eq(inventoryItems.id, duplicateId)));
}

/**
 * Засевает основной склад клиники, номенклатуру материалов и партии партионного учета (FEFO).
 * Идемпотентна при повторных вызовах (в т.ч. на неканонических организациях):
 * переиспользует существующий склад MAIN, мигрирует старые брендовые названия и дедуплицирует клоны.
 */
export async function seedWarehouseAndInventory(
	tx: DbTx,
	organizationId: string,
): Promise<string | undefined> {
	const isCanonicalDemoOrg = organizationId === DEMO_SHOWCASE_ORG_ID;

	await tx.execute(
		sql`SELECT pg_advisory_xact_lock(hashtextextended(${`${organizationId}:demo_warehouse_seed`}, 0))`,
	);

	// 1. Идемпотентный поиск или создание основного склада MAIN
	const [existingMainWarehouse] = await tx
		.select({ id: warehouses.id })
		.from(warehouses)
		.where(and(eq(warehouses.organizationId, organizationId), eq(warehouses.code, "MAIN")))
		.orderBy(asc(warehouses.createdAt), asc(warehouses.id))
		.limit(1);

	let warehouseId: string | null = existingMainWarehouse?.id ?? null;
	if (!warehouseId) {
		const [createdWarehouse] = await tx
			.insert(warehouses)
			.values({
				...(isCanonicalDemoOrg ? { id: DEMO_WAREHOUSE_ID } : {}),
				organizationId,
				name: "Основной склад клиники",
				code: "MAIN",
				isDefault: true,
				status: "active",
			})
			.onConflictDoNothing()
			.returning({ id: warehouses.id });
		warehouseId = createdWarehouse?.id ?? (isCanonicalDemoOrg ? DEMO_WAREHOUSE_ID : null);
	}

	// 2. Миграция старых брендовых названий и дедупликация с сохранением FK-ссылок
	for (const { legacyName, canonicalName } of LEGACY_INVENTORY_NAME_MAP) {
		const matchingRows = await tx
			.select({ id: inventoryItems.id, name: inventoryItems.name })
			.from(inventoryItems)
			.where(
				and(
					eq(inventoryItems.organizationId, organizationId),
					or(eq(inventoryItems.name, canonicalName), eq(inventoryItems.name, legacyName)),
				),
			)
			.orderBy(asc(inventoryItems.createdAt), asc(inventoryItems.id));

		if (matchingRows.length === 0) continue;

		const canonicalRow =
			matchingRows.find((r) => r.name === canonicalName) ?? matchingRows[0];
		if (!canonicalRow) continue;

		if (canonicalRow.name !== canonicalName) {
			await tx
				.update(inventoryItems)
				.set({ name: canonicalName, updatedAt: new Date() })
				.where(and(eq(inventoryItems.organizationId, organizationId), eq(inventoryItems.id, canonicalRow.id)));
		}

		for (const dup of matchingRows) {
			if (dup.id === canonicalRow.id) continue;
			await reparentAndDeleteDuplicateInventoryItem(tx, organizationId, canonicalRow.id, dup.id);
		}
	}

	const demoItemsToInsert = [
		{
			organizationId,
			name: "Артикаин 4% с эпинефрином 1:200 000 (карпулы 1,7 мл)",
			category: "anesthesia",
			unit: "карп",
			currentQty: "50.000",
			stockQuantity: "50.000",
			minQty: "10.000",
			pricePerUnit: "120.00",
			unitCostRub: "120.00",
			lotNumber: "ART-2026-01",
			expirationDate: "2028-12-31",
			batchNumber: "ART-2026-01",
			batchQty: "50.000",
		},
		{
			organizationId,
			name: "Наногибридный композит A2 (шприц 3 г)",
			category: "material",
			unit: "шпр",
			currentQty: "10.000",
			stockQuantity: "10.000",
			minQty: "2.000",
			pricePerUnit: "3500.00",
			unitCostRub: "3500.00",
			lotNumber: "CXS-9842",
			expirationDate: "2027-10-15",
			batchNumber: "CXS-9842",
			batchQty: "10.000",
		},
		{
			organizationId,
			name: "Иглы стоматологические карпульные 0,3 × 25 мм",
			category: "material",
			unit: "шт",
			currentQty: "100.000",
			stockQuantity: "100.000",
			minQty: "20.000",
			pricePerUnit: "15.00",
			unitCostRub: "15.00",
			lotNumber: "NDL-441",
			expirationDate: "2029-01-01",
			batchNumber: "NDL-441",
			batchQty: "100.000",
		},
		{
			organizationId,
			name: "Адгезивная система IV поколения (набор 8 мл)",
			category: "material",
			unit: "уп",
			currentQty: "5.000",
			stockQuantity: "5.000",
			minQty: "1.000",
			pricePerUnit: "6800.00",
			unitCostRub: "6800.00",
			lotNumber: "OBF-772",
			expirationDate: "2027-06-30",
			batchNumber: "OBF-772",
			batchQty: "5.000",
		},
		{
			organizationId,
			name: "Шовный материал рассасывающийся 4-0 с иглой 16 мм",
			category: "material",
			unit: "шт",
			currentQty: "20.000",
			stockQuantity: "20.000",
			minQty: "5.000",
			pricePerUnit: "380.00",
			unitCostRub: "380.00",
			lotNumber: "VCR-2026",
			expirationDate: "2028-05-30",
			batchNumber: "VCR-2026",
			batchQty: "20.000",
		},
		{
			organizationId,
			name: "Дентальный имплантат 4,5 × 10 мм (Ti-Zr сплав)",
			category: "implant",
			unit: "шт",
			currentQty: "4.000",
			stockQuantity: "4.000",
			minQty: "1.000",
			pricePerUnit: "24500.00",
			unitCostRub: "24500.00",
			lotNumber: "STR-8812",
			expirationDate: "2030-01-01",
			batchNumber: "STR-8812",
			batchQty: "4.000",
		},
	];

	for (const itemData of demoItemsToInsert) {
		const [existingItem] = await tx
			.select({ id: inventoryItems.id })
			.from(inventoryItems)
			.where(and(eq(inventoryItems.organizationId, organizationId), eq(inventoryItems.name, itemData.name)))
			.orderBy(asc(inventoryItems.createdAt), asc(inventoryItems.id))
			.limit(1);

		let targetItemId = existingItem?.id ?? null;
		if (!targetItemId) {
			const [createdItem] = await tx
				.insert(inventoryItems)
				.values({
					organizationId,
					name: itemData.name,
					category: itemData.category,
					unit: itemData.unit,
					currentQty: itemData.currentQty,
					stockQuantity: itemData.stockQuantity,
					minQty: itemData.minQty,
					pricePerUnit: itemData.pricePerUnit,
					unitCostKopecks: BigInt(rublesToKopecks(Number(itemData.unitCostRub))),
					pricePerUnitKopecks: BigInt(rublesToKopecks(Number(itemData.pricePerUnit))),
					lotNumber: itemData.lotNumber,
					expirationDate: itemData.expirationDate,
				})
				.onConflictDoNothing()
				.returning({ id: inventoryItems.id });
			targetItemId = createdItem?.id ?? null;
		}

		if (targetItemId && warehouseId) {
			const [existingBatch] = await tx
				.select({ id: stockBatches.id })
				.from(stockBatches)
				.where(
					and(
						eq(stockBatches.organizationId, organizationId),
						eq(stockBatches.warehouseId, warehouseId),
						eq(stockBatches.inventoryItemId, targetItemId),
						eq(stockBatches.batchNumber, itemData.batchNumber),
					),
				)
				.limit(1);

			if (!existingBatch) {
				await tx
					.insert(stockBatches)
					.values({
						organizationId,
						warehouseId,
						inventoryItemId: targetItemId,
						batchNumber: itemData.batchNumber,
						expirationDate: itemData.expirationDate,
						initialQty: itemData.batchQty,
						remainingQty: itemData.batchQty,
						purchasePricePerUnit: itemData.unitCostRub,
						status: "active",
					})
					.onConflictDoNothing();
			}
		}
	}

	return warehouseId ?? undefined;
}

/**
 * Засевает демо-лиды и входящие заявки CRM с источниками и ожидаемой выручкой.
 */
export async function seedCrmLeads(
	tx: DbTx,
	organizationId: string,
): Promise<Array<{ id: string }>> {
	const demoLeadsToInsert = [
		{
			organizationId,
			name: "Ковалев Роман Викторович",
			patientName: "Ковалев Роман Викторович",
			phone: "+7 (905) 123-45-67",
			source: "Яндекс.Директ (Имплантация)",
			status: "new",
			expectedRevenue: "180000.00",
			priority: "high",
			clinicalTags: ["all-on-4", "имплантация"],
			notes: "Интересуется тотальной реабилитацией All-on-4. Запрос на консультацию хирурга.",
		},
		{
			organizationId,
			name: "Васильева Ольга Николаевна",
			patientName: "Васильева Ольга Николаевна",
			phone: "+7 (916) 987-65-43",
			source: "Яндекс.Карты",
			status: "contacted",
			expectedRevenue: "12000.00",
			priority: "normal",
			clinicalTags: ["терапия", "гигиена"],
			notes: "Звонила по поводу профгигиены и осмотра терапевта.",
		},
		{
			organizationId,
			name: "Попов Михаил Андреевич",
			patientName: "Попов Михаил Андреевич",
			phone: "+7 (926) 345-67-89",
			source: "Рекомендация пациента",
			status: "consultation_scheduled",
			expectedRevenue: "45000.00",
			priority: "normal",
			clinicalTags: ["ортопедия", "цирконий"],
			notes: "Записан на консультацию к ортопеду по протезированию передних зубов.",
		},
		{
			organizationId,
			name: "Федорова Татьяна Сергеевна",
			patientName: "Федорова Татьяна Сергеевна",
			phone: "+7 (903) 765-43-21",
			source: "Telegram-бот",
			status: "converted",
			expectedRevenue: "210000.00",
			priority: "high",
			clinicalTags: ["ортодонтия", "элайнеры"],
			notes: "Заключен договор на ортодонтическое лечение элайнерами.",
		},
	];

	const insertedLeads = await tx
		.insert(crmLeads)
		.values(demoLeadsToInsert)
		.onConflictDoNothing()
		.returning({ id: crmLeads.id });

	return insertedLeads;
}
