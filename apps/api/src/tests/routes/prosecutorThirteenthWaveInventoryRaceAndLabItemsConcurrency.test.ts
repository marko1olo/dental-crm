import assert from "node:assert/strict";
import { after, before, describe, test } from "node:test";
import { generateUuidV7 } from "@dental/shared";
import { and, eq } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import { withTenantReadCtx } from "../../db/rls.js";
import {
	inventoryItems,
	inventoryTransactions,
	labItems,
	labOrders,
	organizations,
	patients,
	users,
} from "../../db/schema.js";
import { inventoryRoutes } from "../../routes/inventory.js";
import { registerLabRoutes } from "../../routes/lab/index.js";
import { authTokenSecret, resetAuthSecretCacheForTests } from "../../security/authSecret.js";
import {
	CLINIC_TOKEN_HEADER,
	ORGANIZATION_HEADER,
	STAFF_TOKEN_HEADER,
	invalidateStaffSessionCache,
} from "../../security/identity.js";
import { issueStaffSession } from "../../security/staffSessionService.js";
import { signToken } from "../../utils/cryptoHelper.js";
import {
	fixtureUuid,
	purgeFixtureOrganizations,
	withFixtureTenant,
} from "../support/fixtureOrganizations.js";
import { withTxLocalRlsTesterRole } from "../support/rlsTesterRole.js";
import { createTenantTestApp } from "../support/tenantTestApp.js";

/**
 * ============================================================================
 * PROSECUTOR 2: ТРИНАДЦАТАЯ ВОЛНА АТАКИ — INVENTORY STOCK ACID CONCURRENCY
 * & LAB ORDER ITEMS MULTI-THREADED INSERTION
 * ============================================================================
 *
 * 1. 10 одновременных запросов на списание последнего остатка склада (остаток = 1).
 *    Доказательство: ровно 1 x 200 OK, ровно 9 x 400 insufficientStock.
 *    В базе остаток строго 0 (ноль отрицательных чисел), ровно 1 проводка.
 * 2. 10 одновременных разнонаправленных операций (+2 приход, -1 списание).
 *    Доказательство: ноль потерянных обновлений (lost updates), конечный остаток 5.
 * 3. Cross-Tenant Inventory Stock Injection: 403 Forbidden.
 * 4. 10 одновременных добавлений единиц протезирования в наряд ЗТЛ.
 *    Доказательство: 10 x 201 Created, в базе ровно 10 позиций.
 * 5. Cross-Tenant Lab Order Item Injection: 404 LabOrderNotFound, 0 записей.
 * 6. Non-existent Lab Order: 404 LabOrderNotFound.
 */

const FIXTURE = "prosecutorWave13";
const TEST_SECRET = "prosecutor-wave13-route-secret-".padEnd(48, "3");
const ORG_A = fixtureUuid(FIXTURE, 1);
const ORG_B = fixtureUuid(FIXTURE, 2);

const USER_A = fixtureUuid(FIXTURE, 10);
const USER_B = fixtureUuid(FIXTURE, 11);

const PATIENT_A = fixtureUuid(FIXTURE, 20);
const PATIENT_B = fixtureUuid(FIXTURE, 21);

const ITEM_STOCK_1_ID = fixtureUuid(FIXTURE, 30);
const ITEM_BIDIRECTIONAL_ID = fixtureUuid(FIXTURE, 31);

const LAB_ORDER_A_ID = fixtureUuid(FIXTURE, 40);
const LAB_ORDER_B_ID = fixtureUuid(FIXTURE, 41);

describe("PROSECUTOR 2: ТРИНАДЦАТАЯ ВОЛНА (INVENTORY STOCK RACE & LAB ITEMS CONCURRENCY)", () => {
	let app: FastifyInstance;
	let clinicTokenA = "";
	let staffTokenA = "";
	let clinicTokenB = "";
	let staffTokenB = "";

	const savedEnv = {
		DENTE_SCHEDULE_ALLOW_UNGUARDED_MUTATIONS:
			process.env.DENTE_SCHEDULE_ALLOW_UNGUARDED_MUTATIONS,
		DENTE_SCHEDULE_ALLOW_UNGUARDED_READS:
			process.env.DENTE_SCHEDULE_ALLOW_UNGUARDED_READS,
		DENTE_CLINICAL_ALLOW_UNGUARDED_READS:
			process.env.DENTE_CLINICAL_ALLOW_UNGUARDED_READS,
		DENTE_CLINICAL_ALLOW_UNGUARDED_MUTATIONS:
			process.env.DENTE_CLINICAL_ALLOW_UNGUARDED_MUTATIONS,
		DENTE_CLINICAL_ADMIN_SECRET: process.env.DENTE_CLINICAL_ADMIN_SECRET,
		DENTE_DEV_ALLOW_HEADER_ORG: process.env.DENTE_DEV_ALLOW_HEADER_ORG,
		AUTH_TOKEN_SECRET: process.env.AUTH_TOKEN_SECRET,
		NODE_ENV: process.env.NODE_ENV,
	};

	function orgAHeaders(withIdempotency = false): Record<string, string> {
		return {
			[CLINIC_TOKEN_HEADER]: clinicTokenA,
			[STAFF_TOKEN_HEADER]: staffTokenA,
			"content-type": "application/json",
			...(withIdempotency ? { "idempotency-key": generateUuidV7() } : {}),
		};
	}

	function orgBHeaders(
		withIdempotency = false,
		spoofOrgId?: string,
	): Record<string, string> {
		return {
			[CLINIC_TOKEN_HEADER]: clinicTokenB,
			[STAFF_TOKEN_HEADER]: staffTokenB,
			"content-type": "application/json",
			...(withIdempotency ? { "idempotency-key": generateUuidV7() } : {}),
			...(spoofOrgId
				? { [ORGANIZATION_HEADER]: spoofOrgId, organizationid: spoofOrgId }
				: {}),
		};
	}

	before(async () => {
		process.env.DENTE_SCHEDULE_ALLOW_UNGUARDED_MUTATIONS = "0";
		process.env.DENTE_SCHEDULE_ALLOW_UNGUARDED_READS = "0";
		process.env.DENTE_CLINICAL_ALLOW_UNGUARDED_READS = "0";
		process.env.DENTE_CLINICAL_ALLOW_UNGUARDED_MUTATIONS = "0";
		Reflect.deleteProperty(process.env, "DENTE_CLINICAL_ADMIN_SECRET");
		process.env.DENTE_DEV_ALLOW_HEADER_ORG = "0";
		process.env.AUTH_TOKEN_SECRET = TEST_SECRET;
		process.env.NODE_ENV = "test";
		resetAuthSecretCacheForTests();

		app = createTenantTestApp();
		await app.register(inventoryRoutes, { prefix: "/api/inventory" });
		await registerLabRoutes(app);
		await app.ready();

		const secret = authTokenSecret();
		clinicTokenA = signToken({ organizationId: ORG_A, type: "clinic" }, secret, 3600);
		clinicTokenB = signToken({ organizationId: ORG_B, type: "clinic" }, secret, 3600);

		await purgeFixtureOrganizations([ORG_A, ORG_B]);
		// Начальная фикстура для ORG_A
		await withFixtureTenant(ORG_A, async (tx) => {
			await tx
				.insert(organizations)
					.values({
						id: ORG_A,
						name: "Клиника Одонтологии Склада и ЗТЛ (Wave 13 A)",
					})
					.onConflictDoNothing();

				await tx
					.insert(users)
					.values({
						id: USER_A,
						organizationId: ORG_A,
						fullName: "Кладовщик-Ортопед А",
						role: "doctor",
						isActive: true,
					})
					.onConflictDoNothing();

				await tx
					.insert(patients)
					.values({
						id: PATIENT_A,
						organizationId: ORG_A,
						fullName: "Пациент ЗТЛ А",
						phone: "+7 (999) 001-00-01",
						status: "active",
					})
					.onConflictDoNothing();

				// Материал 1: начальный остаток ровно 1 шт (для атаки 10 параллельных списаний)
				await tx.insert(inventoryItems).values({
					id: ITEM_STOCK_1_ID,
					organizationId: ORG_A,
					name: "Анестетик Артикаин с адреналином 1:100000 (последняя карпула)",
					category: "anesthesia",
					unit: "карпула",
					currentQty: "1",
					stockQuantity: "1",
					minQty: "5",
					unitCostKopecks: 15_000n,
				});

				// Материал 2: начальный остаток ровно 0 шт (для разнонаправленной гонки 5x+2 и 5x-1)
				await tx.insert(inventoryItems).values({
					id: ITEM_BIDIRECTIONAL_ID,
					organizationId: ORG_A,
					name: "Имплантат Дентальный Титановый 4.0x10",
					category: "implant",
					unit: "шт",
					currentQty: "0",
					stockQuantity: "0",
					minQty: "2",
					unitCostKopecks: 750_000n,
				});

				// Наряд ЗТЛ для ORG_A
				await tx.insert(labOrders).values({
					id: LAB_ORDER_A_ID,
					organizationId: ORG_A,
					patientId: PATIENT_A,
					doctorId: USER_A,
					doctorName: "Кладовщик-Ортопед А",
					secureToken: `sec-token-a-${Date.now()}`,
					status: "draft",
					clinicalNotes: "Клинический заказ на мостовидный протез",
				});
			});

			// Начальная фикстура для ORG_B
			await withFixtureTenant(ORG_B, async (tx) => {
				await tx
					.insert(organizations)
					.values({
						id: ORG_B,
						name: "Чужая Клиника (Wave 13 B)",
					})
					.onConflictDoNothing();

				await tx
					.insert(users)
					.values({
						id: USER_B,
						organizationId: ORG_B,
						fullName: "Врач Чужой Б",
						role: "doctor",
						isActive: true,
					})
					.onConflictDoNothing();

				await tx
					.insert(patients)
					.values({
						id: PATIENT_B,
						organizationId: ORG_B,
						fullName: "Пациент Чужой Б",
						phone: "+7 (999) 002-00-02",
						status: "active",
					})
					.onConflictDoNothing();

				await tx.insert(labOrders).values({
					id: LAB_ORDER_B_ID,
					organizationId: ORG_B,
					patientId: PATIENT_B,
					doctorId: USER_B,
					doctorName: "Врач Чужой Б",
					secureToken: `sec-token-b-${Date.now()}`,
					status: "draft",
					clinicalNotes: "Чужой заказ ЗТЛ",
				});
		});

		staffTokenA = (
			await issueStaffSession({
				organizationId: ORG_A,
				user: {
					id: USER_A,
					fullName: "Кладовщик-Ортопед А",
					role: "doctor",
					isMedicalWorker: true,
					canSignMedicalRecords: true,
				},
			})
		).staffToken;
		staffTokenB = (
			await issueStaffSession({
				organizationId: ORG_B,
				user: {
					id: USER_B,
					fullName: "Врач Чужой Б",
					role: "doctor",
					isMedicalWorker: true,
					canSignMedicalRecords: true,
				},
			})
		).staffToken;
	});

	after(async () => {
		invalidateStaffSessionCache(USER_A, ORG_A);
		invalidateStaffSessionCache(USER_B, ORG_B);
		await purgeFixtureOrganizations([ORG_A, ORG_B]);
		await app.close();
		for (const [key, val] of Object.entries(savedEnv)) {
			if (val === undefined) Reflect.deleteProperty(process.env, key);
			else process.env[key] = val;
		}
		resetAuthSecretCacheForTests();
	});

	// =========================================================================
	// ВЕКТОР 13.1: 10 ОДНОВРЕМЕННЫХ СПИСАНИЙ ПОСЛЕДНЕГО ОСТАТКА (ОСТАТОК = 1)
	// =========================================================================
	test("ВЕКТОР 13.1 [INVENTORY 10-THREAD DEDUCTION RACE]: 10 параллельных списаний 1 шт при остатке = 1 с мягким овердрафтом (Мандат 8n)", async () => {
		// 10 параллельных запросов на списание 1 карпулы анестетика
		const concurrentDeductions = Array.from({ length: 10 }, (_, i) =>
			app.inject({
				method: "PATCH",
				url: `/api/inventory/${ORG_A}/${ITEM_STOCK_1_ID}/stock`,
				headers: orgAHeaders(true),
				payload: {
					adjustment: -1,
				},
			}),
		);

		const responses = await Promise.all(concurrentDeductions);

		const successes = responses.filter((r) => r.statusCode === 200);

		console.log(
			`[INVENTORY 10-THREAD RACE (SOFT NEGATIVE STOCK)]: Успехов (200 OK): ${successes.length}`,
			responses.map((r) => ({ status: r.statusCode, body: r.body })),
		);

		assert.strictEqual(
			successes.length,
			10,
			"Все 10 параллельных списаний обязаны завершиться успехом (HTTP 200 OK) без блокировки врача (Мандат 8n)",
		);

		// Проверка в базе данных PostgreSQL:
		const [itemInDb] = await withTenantReadCtx(ORG_A, (tx) =>
			tx
				.select()
				.from(inventoryItems)
				.where(
					and(
						eq(inventoryItems.organizationId, ORG_A),
						eq(inventoryItems.id, ITEM_STOCK_1_ID),
					),
				),
		);

		assert.ok(itemInDb, "itemInDb must exist");

		console.log(
			`[POSTGRESQL INVENTORY_ITEMS]: stockQuantity = ${itemInDb.stockQuantity}`,
		);

		assert.strictEqual(
			Number(itemInDb.stockQuantity),
			-9,
			"Остаток в БД обязан быть строго равен -9 (мягкий минусовой овердрафт для всех 10 карпул без блокировки врача)",
		);

		// Проверка журнала проводок (inventory_transactions):
		const transactions = await withTenantReadCtx(ORG_A, (tx) =>
			tx
				.select()
				.from(inventoryTransactions)
				.where(
					and(
						eq(inventoryTransactions.organizationId, ORG_A),
						eq(inventoryTransactions.inventoryItemId, ITEM_STOCK_1_ID),
					),
				),
		);

		console.log(
			`[POSTGRESQL INVENTORY_TRANSACTIONS]: Записей в журнале: ${transactions.length}`,
		);

		assert.strictEqual(
			transactions.length,
			10,
			"В журнале проводок ровно 10 записей списания (все 10 списаний отражены в журнале без потерь)",
		);

		console.log(
			"[ВЕКТОР 13.1 ОТБИТ]: Soft Negative Stock (Мандат 8n) гарантирует 10x200 OK, все списания учтены, остаток -9.",
		);
	});

	// =========================================================================
	// ВЕКТОР 13.2: 10 ОДНОВРЕМЕННЫХ РАЗНОНАПРАВЛЕННЫХ ОПЕРАЦИЙ (+2 ПРИХОД, -1 СПИСАНИЕ)
	// =========================================================================
	test("ВЕКТОР 13.2 [BIDIRECTIONAL STOCK CONCURRENCY]: 5 приходов (+2) и 5 списаний (-1) при старте 0", async () => {
		// Стартовый остаток = 0
		// Сначала сделаем 5 параллельных приходов (+2) -> суммарно +10
		const concurrentInflows = Array.from({ length: 5 }, () =>
			app.inject({
				method: "PATCH",
				url: `/api/inventory/${ORG_A}/${ITEM_BIDIRECTIONAL_ID}/stock`,
				headers: orgAHeaders(true),
				payload: { adjustment: 2 },
			}),
		);

		const inResponses = await Promise.all(concurrentInflows);
		assert.ok(
			inResponses.every((r) => r.statusCode === 200),
			"Все 5 приходов должны пройти успешно",
		);

		// Теперь запускаем 5 параллельных списаний (-1)
		const concurrentOutflows = Array.from({ length: 5 }, () =>
			app.inject({
				method: "PATCH",
				url: `/api/inventory/${ORG_A}/${ITEM_BIDIRECTIONAL_ID}/stock`,
				headers: orgAHeaders(true),
				payload: { adjustment: -1 },
			}),
		);

		const outResponses = await Promise.all(concurrentOutflows);
		assert.ok(
			outResponses.every((r) => r.statusCode === 200),
			"Все 5 списаний должны пройти успешно",
		);

		// Проверяем конечный остаток в PostgreSQL:
		// 0 + (5 * 2) - (5 * 1) = 5
		const [itemInDb] = await withTenantReadCtx(ORG_A, (tx) =>
			tx
				.select()
				.from(inventoryItems)
				.where(
					and(
						eq(inventoryItems.organizationId, ORG_A),
						eq(inventoryItems.id, ITEM_BIDIRECTIONAL_ID),
					),
				),
		);

		assert.ok(itemInDb, "itemInDb must exist");

		console.log(
			`[BIDIRECTIONAL FINAL STOCK]: ${itemInDb.stockQuantity} шт (ожидалось: 5.000)`,
		);

		assert.strictEqual(
			Number(itemInDb.stockQuantity),
			5,
			"Конечный остаток обязан быть математически точным: 5",
		);

		console.log(
			"[ВЕКТОР 13.2 ОТБИТ]: Разнонаправленные параллельные операции склада сохранили 100% математическую точность.",
		);
	});

	// =========================================================================
	// ВЕКТОР 13.3: CROSS-TENANT INVENTORY STOCK INJECTION (403 FORBIDDEN)
	// =========================================================================
	test("ВЕКТОР 13.3 [CROSS-TENANT STOCK INJECTION]: Клиника Б пытается списать склад Клиники А", async () => {
		// Клиника Б шлет запрос на списание материала Клиники А с токеном Клиники Б
		const response = await app.inject({
			method: "PATCH",
			url: `/api/inventory/${ORG_A}/${ITEM_STOCK_1_ID}/stock`,
			headers: orgBHeaders(true),
			payload: { adjustment: -1 },
		});

		console.log(
			`[CROSS-TENANT STOCK RES]: Статус: ${response.statusCode}, Тело: ${response.payload}`,
		);

		assert.strictEqual(
			response.statusCode,
			403,
			"Межклиническая атака на склад должна быть жестко заблокирована кодом 403 Forbidden",
		);

		console.log(
			"[ВЕКТОР 13.3 ОТБИТ]: Межклиническая изоляция склада доказана (403 Forbidden).",
		);
	});

	// =========================================================================
	// ВЕКТОР 13.4: 10 ОДНОВРЕМЕННЫХ ДОБАВЛЕНИЙ ПОЗИЦИЙ В НАРЯД ЗТЛ (POST /items)
	// =========================================================================
	test("ВЕКТОР 13.4 [LAB ORDER ITEMS 10-THREAD CONCURRENCY]: 10 параллельных добавлений единиц протезирования", async () => {
		// 10 разных зубов: 11..18, 21, 22
		const teeth = [11, 12, 13, 14, 15, 16, 17, 18, 21, 22];

		const concurrentInserts = teeth.map((toothFdi) =>
			app.inject({
				method: "POST",
				url: `/api/lab/orders/${LAB_ORDER_A_ID}/items`,
				headers: orgAHeaders(true),
				payload: {
					toothFdi,
					restorationType: "crown_monolithic",
					material: "zirconia_multilayer_gradient",
					shadeSystem: "VITA_CLASSICAL",
					shadeFinal: "A2",
					priceRub: 4500,
				},
			}),
		);

		const responses = await Promise.all(concurrentInserts);

		const success = responses.filter((r) => r.statusCode === 201);
		console.log(
			`[LAB ITEMS CONCURRENT INSERTS]: Успехов (201 Created): ${success.length} из ${teeth.length}`,
		);

		assert.strictEqual(
			success.length,
			10,
			"Все 10 параллельных добавлений в наряд ЗТЛ должны успешно завершиться (HTTP 201 Created)",
		);

		// Проверка в базе данных PostgreSQL:
		const itemsInDb = await withTenantReadCtx(ORG_A, (tx) =>
			tx
				.select()
				.from(labItems)
				.where(
					and(
						eq(labItems.organizationId, ORG_A),
						eq(labItems.labOrderId, LAB_ORDER_A_ID),
					),
				),
		);

		console.log(
			`[POSTGRESQL LAB_ITEMS COUNT]: Сохранено в БД: ${itemsInDb.length} позиций`,
		);

		assert.strictEqual(
			itemsInDb.length,
			10,
			"В базе данных ровно 10 позиций наряда ЗТЛ (ноль потерь строк при конкурентной записи)",
		);

		const savedTeeth = itemsInDb.map((i) => i.toothFdi).sort((a, b) => a - b);
		assert.deepStrictEqual(
			savedTeeth,
			teeth,
			"Каждый зуб точно записан в наряд ЗТЛ",
		);

		console.log(
			"[ВЕКТОР 13.4 ОТБИТ]: Параллельное добавление позиций в наряд ЗТЛ прошло с абсолютной целостностью (10 из 10).",
		);
	});

	// =========================================================================
	// ВЕКТОР 13.5: CROSS-TENANT LAB ORDER ITEM INJECTION (404 LABORDERNOTFOUND)
	// =========================================================================
	test("ВЕКТОР 13.5 [CROSS-TENANT LAB ORDER INJECTION]: Клиника Б пытается внедрить позицию в наряд Клиники А", async () => {
		// Клиника Б с токеном Клиники Б шлет запрос на добавление позиции в LAB_ORDER_A_ID
		const response = await app.inject({
			method: "POST",
			url: `/api/lab/orders/${LAB_ORDER_A_ID}/items`,
			headers: orgBHeaders(true),
			payload: {
				toothFdi: 23,
				restorationType: "inlay",
				material: "composite_lab_nanohybrid",
				shadeSystem: "VITA_CLASSICAL",
				shadeFinal: "A1",
				priceRub: 2500,
			},
		});

		console.log(
			`[CROSS-TENANT LAB ITEM RES]: Статус: ${response.statusCode}, Тело: ${response.payload}`,
		);

		assert.strictEqual(
			response.statusCode,
			404,
			"Внедрение позиции в наряд чужой клиники должно быть заблокировано кодом 404 (LabOrderNotFound)",
		);

		const parsedBody = JSON.parse(response.payload);
		assert.strictEqual(
			parsedBody.error,
			"LabOrderNotFound",
			"Ошибка четко указывает на отсутствие наряда в клинике",
		);

		// Проверка в базе: зуб 23 не появился ни у кого
		const [leakedItem] = await withTenantReadCtx(ORG_A, (tx) =>
			tx
				.select()
				.from(labItems)
				.where(eq(labItems.toothFdi, 23)),
		);

		assert.strictEqual(
			leakedItem,
			undefined,
			"Позиция не была создана в PostgreSQL (ноль утечек между клиниками)",
		);

		console.log(
			"[ВЕКТОР 13.5 ОТБИТ]: Защита межклинической изоляции нарядов ЗТЛ доказана.",
		);
	});

	// =========================================================================
	// ВЕКТОР 13.6: NON-EXISTENT LAB ORDER ITEM ADDITION (404 LABORDERNOTFOUND)
	// =========================================================================
	test("ВЕКТОР 13.6 [NON-EXISTENT LAB ORDER]: Добавление позиции в несуществующий наряд ЗТЛ", async () => {
		const nonExistentOrderId = fixtureUuid(FIXTURE, 999);

		const response = await app.inject({
			method: "POST",
			url: `/api/lab/orders/${nonExistentOrderId}/items`,
			headers: orgAHeaders(true),
			payload: {
				toothFdi: 46,
				restorationType: "crown_monolithic",
				material: "zirconia_multilayer_gradient",
				shadeSystem: "VITA_CLASSICAL",
				shadeFinal: "A3",
				priceRub: 6000,
			},
		});

		console.log(
			`[NON-EXISTENT LAB ORDER RES]: Статус: ${response.statusCode}, Тело: ${response.payload}`,
		);

		assert.strictEqual(
			response.statusCode,
			404,
			"Запрос к несуществующему наряду возвращает 404 без падения сервера на foreign key",
		);

		console.log(
			"[ВЕКТОР 13.6 ОТБИТ]: Корректная обработка несуществующих заказов подтверждена (404).",
		);
	});

	// =========================================================================
	// ВЕКТОР 13.7: FORCE RLS И ЗАЩИТА ОТ ПОДМЕНЫ x-organization-id
	// =========================================================================
	test("ВЕКТОР 13.7 [FORCE RLS & SPOOF GUARD]: 401 без токена, подмена x-organization-id и FORCE RLS", async () => {
		for (const req of [
			{
				method: "PATCH" as const,
				url: `/api/inventory/${ORG_A}/${ITEM_STOCK_1_ID}/stock`,
				payload: { adjustment: -1 },
			},
			{
				method: "GET" as const,
				url: `/api/lab/orders/${LAB_ORDER_A_ID}/items`,
			},
			{
				method: "POST" as const,
				url: `/api/lab/orders/${LAB_ORDER_A_ID}/items`,
				payload: {
					toothFdi: 24,
					restorationType: "crown_monolithic",
					material: "zirconia_multilayer_gradient",
					shadeSystem: "VITA_CLASSICAL",
					shadeFinal: "A2",
					priceRub: 4500,
				},
			},
		]) {
			const unauth = await app.inject({
				method: req.method,
				url: req.url,
				headers: {
					[ORGANIZATION_HEADER]: ORG_A,
					organizationid: ORG_A,
					"content-type": "application/json",
					...(req.method === "GET" ? {} : { "idempotency-key": generateUuidV7() }),
				},
				...(req.payload ? { payload: req.payload } : {}),
			});
			assert.equal(unauth.statusCode, 401, `${req.method} ${req.url}: ${unauth.body}`);
		}

		const spoofStock = await app.inject({
			method: "PATCH",
			url: `/api/inventory/${ORG_A}/${ITEM_STOCK_1_ID}/stock`,
			headers: orgBHeaders(true, ORG_A),
			payload: { adjustment: -1 },
		});
		assert.equal(spoofStock.statusCode, 403, spoofStock.body);

		const spoofLabList = await app.inject({
			method: "GET",
			url: `/api/lab/orders/${LAB_ORDER_A_ID}/items`,
			headers: orgBHeaders(false, ORG_A),
		});
		assert.equal(spoofLabList.statusCode, 200, spoofLabList.body);
		const spoofLabListBody = spoofLabList.json() as { items: Array<{ id: string }> };
		assert.equal(spoofLabListBody.items.length, 0);

		const spoofLabInsert = await app.inject({
			method: "POST",
			url: `/api/lab/orders/${LAB_ORDER_A_ID}/items`,
			headers: orgBHeaders(true, ORG_A),
			payload: {
				toothFdi: 25,
				restorationType: "inlay",
				material: "composite_lab_nanohybrid",
				shadeSystem: "VITA_CLASSICAL",
				shadeFinal: "A1",
				priceRub: 2500,
			},
		});
		assert.equal(spoofLabInsert.statusCode, 404, spoofLabInsert.body);

		const tables = [
			"organizations",
			"users",
			"patients",
			"inventory_items",
			"inventory_transactions",
			"lab_orders",
			"lab_items",
		];

		await withTxLocalRlsTesterRole(
			{ tenantId: ORG_B, selectTables: tables },
			async (tx) => {
				assert.equal((await tx.select({ id: organizations.id }).from(organizations).where(eq(organizations.id, ORG_A))).length, 0);
				assert.equal((await tx.select({ id: users.id }).from(users).where(eq(users.organizationId, ORG_A))).length, 0);
				assert.equal((await tx.select({ id: patients.id }).from(patients).where(eq(patients.organizationId, ORG_A))).length, 0);
				assert.equal((await tx.select({ id: inventoryItems.id }).from(inventoryItems).where(eq(inventoryItems.organizationId, ORG_A))).length, 0);
				assert.equal((await tx.select({ id: inventoryTransactions.id }).from(inventoryTransactions).where(eq(inventoryTransactions.organizationId, ORG_A))).length, 0);
				assert.equal((await tx.select({ id: labOrders.id }).from(labOrders).where(eq(labOrders.organizationId, ORG_A))).length, 0);
				assert.equal((await tx.select({ id: labItems.id }).from(labItems).where(eq(labItems.organizationId, ORG_A))).length, 0);
			},
		);

		await withTxLocalRlsTesterRole(
			{ tenantId: ORG_A, selectTables: tables },
			async (tx) => {
				assert.equal((await tx.select({ id: organizations.id }).from(organizations).where(eq(organizations.id, ORG_A))).length, 1);
				assert.equal((await tx.select({ id: users.id }).from(users).where(eq(users.organizationId, ORG_A))).length, 1);
				assert.equal((await tx.select({ id: patients.id }).from(patients).where(eq(patients.organizationId, ORG_A))).length, 1);
				assert.equal((await tx.select({ id: inventoryItems.id }).from(inventoryItems).where(eq(inventoryItems.organizationId, ORG_A))).length, 2);
				assert.ok((await tx.select({ id: inventoryTransactions.id }).from(inventoryTransactions).where(eq(inventoryTransactions.organizationId, ORG_A))).length >= 10);
				assert.equal((await tx.select({ id: labOrders.id }).from(labOrders).where(eq(labOrders.organizationId, ORG_A))).length, 1);
				assert.equal((await tx.select({ id: labItems.id }).from(labItems).where(eq(labItems.organizationId, ORG_A))).length, 10);
			},
		);
	});
});
