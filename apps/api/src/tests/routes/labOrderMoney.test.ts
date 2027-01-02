/**
 * СТОРОЖ ДЕНЕГ ЗАКАЗА ЗТЛ.
 *
 * Цена заказа лаборатории пишется в `lab_orders.price_rub` (`numeric(12,2)`).
 * Раньше схема принимала голый `z.number()`: 1500.505 проходил валидацию и
 * либо молча обрезался драйвером, либо ложился как «почти копейка». Теперь
 * `nonNegativeMoneyRubSchema` режет подкопеечные суммы на входе (400).
 *
 * Проверки: отказ на 1500.505; принятие 1500.50 с записью до копейки;
 * отсутствие строки после отказа.
 */
import assert from "node:assert/strict";
import { after, before, describe, test } from "node:test";
import { sql } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import { db } from "../../db/client.js";
import { withSuperuserBypass } from "../../db/rls.js";
import { labItems, organizations, patientImplantInstallations, patients, users } from "../../db/schema.js";
import { registerLabRoutes } from "../../routes/lab/index.js";
import { executeLabOrderMarkInstalled } from "../../routes/lab/paymentModules/labOrderMarkInstalledDb.js";
import { buildWarrantyPassportSnapshotInTx } from "../../routes/lab/pipelineModules/warrantyPassportHandler.js";
import { registerReadCertificateRoutes } from "../../routes/warranty/readCertificateRoutes.js";
import { authTokenSecret } from "../../security/authSecret.js";
import { signToken } from "../../utils/cryptoHelper.js";
import {
	fixtureUuid,
	purgeFixtureOrganizations,
	withFixtureTenant,
} from "../support/fixtureOrganizations.js";
import { createTenantTestApp } from "../support/tenantTestApp.js";

const NAMESPACE = "labOrderMoney";
const ORGANIZATION_ID = fixtureUuid(NAMESPACE, 1);
const DOCTOR_ID = fixtureUuid(NAMESPACE, 2);
const PATIENT_ID = fixtureUuid(NAMESPACE, 3);

describe("цена заказа ЗТЛ — деньги с точностью до копейки", { concurrency: 1 }, () => {
	let app: FastifyInstance;
	let staffToken = "";

	async function createOrder(body: Record<string, unknown>) {
		const response = await app.inject({
			method: "POST",
			url: "/api/lab/orders",
			headers: {
				"x-dente-clinic-token": staffToken,
				"x-dente-staff-token": staffToken,
			},
			payload: body,
		});
		let json: Record<string, unknown> = {};
		try {
			json = JSON.parse(response.body) as Record<string, unknown>;
		} catch {
			json = {};
		}
		return { statusCode: response.statusCode, json, body: response.body };
	}

	before(async () => {
		process.env.NODE_ENV = "test";
		await purgeFixtureOrganizations([ORGANIZATION_ID]);

		/*
		 * Сев под тенант-контекстом: у `users` и `patients` в WITH CHECK стоит только
		 * `organization_id = current_tenant`, без дизъюнкта обхода, поэтому вставка
		 * без контекста отвергается кодом 42501.
		 */
		await withFixtureTenant(ORGANIZATION_ID, async () => {
			await db
				.insert(organizations)
				.values({
					id: ORGANIZATION_ID,
					name: "Клиника сторожа денег ЗТЛ",
				})
				.onConflictDoNothing();
			await db
				.insert(users)
				.values({
					id: DOCTOR_ID,
					organizationId: ORGANIZATION_ID,
					fullName: "Врач сторожа денег ЗТЛ",
					role: "doctor",
				})
				.onConflictDoNothing();
			await db
				.insert(patients)
				.values({
					id: PATIENT_ID,
					organizationId: ORGANIZATION_ID,
					fullName: "Пациент заказа ЗТЛ",
					status: "active",
				})
				.onConflictDoNothing();
		});

		staffToken = signToken(
			{ organizationId: ORGANIZATION_ID, userId: DOCTOR_ID, role: "doctor" },
			authTokenSecret(),
		);

		// Оба хука изоляции боевого server.ts: без обёртки `withTenantReadCtx`/`withTenantWriteCtx` маршрут
		// заказов ЗТЛ не видит ни пациента, ни врача своей же клиники.
		app = createTenantTestApp();
		await registerLabRoutes(app);
		registerReadCertificateRoutes(app);
		await app.ready();
	});

	after(async () => {
		await app?.close();
		await purgeFixtureOrganizations([ORGANIZATION_ID]);
	});

	test("сумма мельче копейки отклоняется на входе (400)", async () => {
		const refused = await createOrder({
			patientId: PATIENT_ID,
			doctorId: DOCTOR_ID,
			toothFdi: "16",
			material: "ZrO2",
			priceRub: 1500.505,
		});
		assert.equal(
			refused.statusCode,
			400,
			`подкопеечная цена дала HTTP ${refused.statusCode}: ${refused.body}`,
		);
		assert.equal(
			refused.json.error,
			"ValidationError",
			`ожидали ValidationError, получили ${String(refused.json.error)}`,
		);

		/*
		 * Сверка тоже под тенант-контекстом: SELECT без него не ошибается, а молча
		 * отдаёт ноль строк — проверка «отклонённый заказ не записался» зеленела бы,
		 * даже если бы заказ на самом деле лёг в базу.
		 */
		const count = await withFixtureTenant(ORGANIZATION_ID, async (tx) =>
			tx.execute<{ n: number }>(sql`
				select count(*)::int as n from lab_orders
				 where organization_id = ${ORGANIZATION_ID}::uuid
				   and patient_id = ${PATIENT_ID}::uuid
			`),
		);
		assert.equal(
			count.rows[0]?.n,
			0,
			"отклонённый заказ ЗТЛ всё равно записался",
		);
	});

	test("цена с копейками принимается и лежит в базе до копейки", async () => {
		const saved = await createOrder({
			patientId: PATIENT_ID,
			doctorId: DOCTOR_ID,
			toothFdi: "26",
			material: "Дисиликат лития",
			priceRub: 1500.5,
		});
		assert.equal(
                        saved.statusCode,
                        201,
			`маршрут не сохранил заказ: ${saved.body}`,
		);
		assert.ok(saved.json.id, "маршрут не вернул id заказа");

		const row = await withFixtureTenant(ORGANIZATION_ID, async (tx) =>
			tx.execute<{ price_kopecks: string }>(sql`
				select price_kopecks::text as price_kopecks from lab_orders
				 where id = ${String(saved.json.id)}::uuid
			`),
		);
		assert.equal(
			Number(row.rows[0]?.price_kopecks),
			150050,
			`в базе ${row.rows[0]?.price_kopecks} вместо 150050 копеек`,
		);
		assert.equal(saved.json.priceRub, 1500.5);
	});

	test("SEV-1: заказ ЗТЛ с patientPriceKopecks сохраняет точную цену для пациента в price_kopecks (не 0 ₽)", async () => {
		const created = await createOrder({
			patientId: PATIENT_ID,
			doctorId: DOCTOR_ID,
			toothFdi: "14",
			material: "ZrO2",
			patientPriceKopecks: 2450000,
			labCostKopecks: 800000,
		});

		assert.equal(created.statusCode, 201, `маршрут не создал заказ: ${created.body}`);
		assert.ok(created.json.id, "маршрут не вернул id заказа");
		const orderId = String(created.json.id);

		const row = await withFixtureTenant(ORGANIZATION_ID, async (tx) =>
			tx.execute<{ price_kopecks: string; lab_cost_kopecks: string }>(sql`
				select price_kopecks::text as price_kopecks, lab_cost_kopecks::text as lab_cost_kopecks from lab_orders
				 where id = ${orderId}::uuid
			`),
		);
		assert.equal(
			Number(row.rows[0]?.price_kopecks),
			2450000,
			`в базе ${row.rows[0]?.price_kopecks} вместо 2450000 копеек (цена не должна сбрасываться в 0 ₽)`,
		);
		assert.equal(
			Number(row.rows[0]?.lab_cost_kopecks),
			800000,
			`в базе себестоимость ${row.rows[0]?.lab_cost_kopecks} вместо 800000 копеек`,
		);

		const putResponse = await app.inject({
			method: "PUT",
			url: `/api/lab/orders/${orderId}`,
			headers: {
				"x-dente-clinic-token": staffToken,
				"x-dente-staff-token": staffToken,
			},
			payload: {
				patientPriceKopecks: 2900000,
			},
		});
		assert.equal(putResponse.statusCode, 200, `PUT вернул ${putResponse.statusCode}: ${putResponse.body}`);

		const updatedRow = await withFixtureTenant(ORGANIZATION_ID, async (tx) =>
			tx.execute<{ price_kopecks: string }>(sql`
				select price_kopecks::text as price_kopecks from lab_orders
				 where id = ${orderId}::uuid
			`),
		);
		assert.equal(
			Number(updatedRow.rows[0]?.price_kopecks),
			2900000,
			"в базе price_kopecks синхронизирован с копейками (2900000)",
		);
		const putJson = JSON.parse(putResponse.body) as { priceRub?: number; priceKopecks?: number };
		assert.equal(putJson.priceKopecks, 2900000);
		assert.equal(putJson.priceRub, 29000);
	});

	test("отрицательная цена отклоняется", async () => {
		const refused = await createOrder({
			patientId: PATIENT_ID,
			priceRub: -1,
		});
		assert.equal(
			refused.statusCode,
			400,
			`отрицательная цена дала HTTP ${refused.statusCode}: ${refused.body}`,
		);
	});

	test("PUT наряд с isLockedInstalled=true блокируется (409 locked_installed), при гарантии разблокируется", async () => {
		// 1. Создаем наряд
		const created = await createOrder({
			patientId: PATIENT_ID,
			doctorId: DOCTOR_ID,
			toothFdi: "11",
			material: "ZrO2 Multi",
			priceRub: 25000,
		});
		assert.equal(created.statusCode, 201);
		const orderId = String(created.json.id);

		// 2. Имитируем фиксацию во рту (isLockedInstalled = true, status = 'completed')
		await withFixtureTenant(ORGANIZATION_ID, async (tx) => {
			await tx.execute(sql`
				update lab_orders
				   set is_locked_installed = true,
				       status = 'completed'
				 where id = ${orderId}::uuid
			`);
		});

		// 3. Пытаемся перезаписать через PUT без гарантии -> отказ 409 locked_installed
		const putBlocked = await app.inject({
			method: "PUT",
			url: `/api/lab/orders/${orderId}`,
			headers: {
				"x-dente-clinic-token": staffToken,
				"x-dente-staff-token": staffToken,
			},
			payload: {
				clinicalNotes: "Попытка перезаписи установленного наряда",
				priceRub: 30000,
			},
		});

		assert.equal(putBlocked.statusCode, 409, `Ожидали 409, получили ${putBlocked.statusCode}`);
		const blockedJson = JSON.parse(putBlocked.body) as { error?: string };
		assert.equal(blockedJson.error, "locked_installed");

		// 4. Оформляем гарантийную рекламацию / переделку через PUT с stage='warranty_rework' и isWarranty=true
		const putWarranty = await app.inject({
			method: "PUT",
			url: `/api/lab/orders/${orderId}`,
			headers: {
				"x-dente-clinic-token": staffToken,
				"x-dente-staff-token": staffToken,
			},
			payload: {
				stage: "warranty_rework",
				isWarranty: true,
				clinicalNotes: "Гарантийная доработка окклюзии",
			},
		});

		assert.equal(putWarranty.statusCode, 200, `Гарантийный PUT вернул ${putWarranty.statusCode}: ${putWarranty.body}`);

		// 5. Проверяем в БД: исходный наряд остаётся completed & is_locked_installed = true (выручка сохранена),
		//    а для гарантийной переделки создан сателлитный наряд-переделка со статусом refitting!
		const checkRow = await withFixtureTenant(ORGANIZATION_ID, async (tx) => {
			return tx.execute<{ is_locked_installed: boolean; status: string; price_kopecks: string }>(sql`
				select is_locked_installed, status, price_kopecks::text
				  from lab_orders
				 where id = ${orderId}::uuid
			`);
		});
		assert.equal(checkRow.rows[0]?.is_locked_installed, true, "Исходный наряд должен оставаться заблокированным (is_locked_installed = true)");
		assert.equal(checkRow.rows[0]?.status, "completed", "Исходный наряд должен оставаться completed");
		assert.equal(checkRow.rows[0]?.price_kopecks, "2500000", "Исходная выручка 25 000 ₽ должна сохраниться");

		const putWarrantyJson = JSON.parse(putWarranty.body) as {
			satelliteOrder?: { id: string; status: string; parentLabOrderId: string; priceKopecks: number; isLockedInstalled: boolean };
		};
		assert.ok(putWarrantyJson.satelliteOrder?.id, "Гарантийный PUT на completed наряд обязан создать сателлитный наряд");
		assert.equal(putWarrantyJson.satelliteOrder.status, "refitting");
		assert.equal(putWarrantyJson.satelliteOrder.parentLabOrderId, orderId);
		assert.equal(putWarrantyJson.satelliteOrder.isLockedInstalled, false);
		assert.equal(putWarrantyJson.satelliteOrder.priceKopecks, 0);
	});

	test("PATCH наряда с isLockedInstalled=true разрешен для клинических заметок врача (Мандат 8e Автономия)", async () => {
		// 1. Создаем наряд
		const created = await createOrder({
			patientId: PATIENT_ID,
			doctorId: DOCTOR_ID,
			toothFdi: "21",
			material: "Прессованная стеклокерамика",
			priceRub: 18000,
		});
		assert.equal(created.statusCode, 201);
		const orderId = String(created.json.id);

		// 2. Имитируем фиксацию во рту (isLockedInstalled = true, status = 'completed')
		await withFixtureTenant(ORGANIZATION_ID, async (tx) => {
			await tx.execute(sql`
				update lab_orders
				   set is_locked_installed = true,
				       status = 'completed'
				 where id = ${orderId}::uuid
			`);
		});

		// 3. Врач вносит клинические правки фиксации через PATCH (Мандат 8e: автономия врача без 409 блокировок)
		const patchResponse = await app.inject({
			method: "PATCH",
			url: `/api/lab/orders/${orderId}`,
			headers: {
				"x-dente-clinic-token": staffToken,
				"x-dente-staff-token": staffToken,
			},
			payload: {
				clinicalNotes: "Фиксация на цемент Variolink Esthetic DC, краевое прилегание идеальное, окклюзия в норме",
				labComments: "Отличная анатомия фиссур от техника",
			},
		});

		assert.equal(
			patchResponse.statusCode,
			200,
			`Ожидали 200 OK для клинических заметок врача, получили ${patchResponse.statusCode}: ${patchResponse.body}`,
		);
		const patchJson = JSON.parse(patchResponse.body) as {
			success: boolean;
			order: { clinicalNotes?: string; labComments?: string };
		};
		assert.equal(patchJson.success, true);
		assert.ok(patchJson.order.clinicalNotes?.includes("Variolink Esthetic DC"));
		assert.ok(patchJson.order.labComments?.includes("Отличная анатомия"));
	});

	test("гарантийный паспорт наряда возвращает динамическое имя лаборатории из БД, а не хардкод", async () => {
		// 1. Создаем наряд с конкретным именем лаборатории
		const created = await createOrder({
			patientId: PATIENT_ID,
			doctorId: DOCTOR_ID,
			toothFdi: "16",
			material: "ZrO2 Prettau",
			priceRub: 22000,
		});
		assert.equal(created.statusCode, 201);
		const orderId = String(created.json.id);

		// 2. Устанавливаем лабораторию и завершаем наряд в БД
		await withFixtureTenant(ORGANIZATION_ID, async (tx) => {
			await tx.execute(sql`
				update lab_orders
				   set laboratory_name = 'Лаборатория Престиж-Дент CAD/CAM',
				       status = 'completed',
				       completed_at = now()
				 where id = ${orderId}::uuid
			`);
		});

		// 3. Запрашиваем гарантийный паспорт
		const passportRes = await app.inject({
			method: "GET",
			url: `/api/lab/orders/${orderId}/warranty-passport`,
			headers: {
				"x-dente-clinic-token": staffToken,
				"x-dente-staff-token": staffToken,
			},
		});

		assert.equal(passportRes.statusCode, 200, `Паспорт вернул ${passportRes.statusCode}: ${passportRes.body}`);
		const passportJson = JSON.parse(passportRes.body) as {
			success: boolean;
			passport: { technicianLabName: string };
		};
		assert.equal(passportJson.success, true);
		assert.equal(passportJson.passport.technicianLabName, "Лаборатория Престиж-Дент CAD/CAM");
		assert.notEqual(passportJson.passport.technicianLabName, "Цифровая зуботехническая лаборатория CAD/CAM");
	});

	test("Мандат 8e: гарантийный паспорт наряда доступен в режиме черновика (isDraft=true) для незавершенных нарядов без 409 ошибки", async () => {
		// 1. Создаем наряд со статусом in_progress (в производстве)
		const created = await createOrder({
			patientId: PATIENT_ID,
			doctorId: DOCTOR_ID,
			toothFdi: "24",
			material: "Прессованная стеклокерамика",
			priceRub: 21000,
			status: "in_progress",
		});
		assert.equal(created.statusCode, 201);
		const orderId = String(created.json.id);

		// 2. Врач запрашивает паспорт до завершения (например, для согласования с пациентом)
		const passportRes = await app.inject({
			method: "GET",
			url: `/api/lab/orders/${orderId}/warranty-passport`,
			headers: {
				"x-dente-clinic-token": staffToken,
				"x-dente-staff-token": staffToken,
			},
		});

		assert.equal(
			passportRes.statusCode,
			200,
			`Паспорт для незавершенного наряда должен вернуть 200 OK (Мандат 8e), а не 409: ${passportRes.body}`,
		);
		const passportJson = JSON.parse(passportRes.body) as {
			success: boolean;
			passport: { isDraft?: boolean; draftNotice?: string };
		};
		assert.equal(passportJson.success, true);
		assert.equal(passportJson.passport.isDraft, true, "Паспорт незавершенного наряда должен быть с флагом isDraft=true");
		assert.ok(
			passportJson.passport.draftNotice?.includes("ЧЕРНОВИК"),
			"Паспорт должен содержать пометку о черновике",
		);
	});

	test("Паритет контракта PATCH и PUT: in_progress->cancelled, idempotent cancelled, запрет warranty/reopen/bogus и блокировка completed", async () => {
		const authHeaders = {
			"x-dente-clinic-token": staffToken,
			"x-dente-staff-token": staffToken,
		};

		// 1. Both PATCH and PUT allow cancelling in_progress orders and set cancelled_at
		const orderForPatchCancel = await createOrder({
			patientId: PATIENT_ID,
			doctorId: DOCTOR_ID,
			toothFdi: "14",
			material: "Диоксид циркония",
			priceRub: 15000,
			status: "in_progress",
		});
		const orderForPutCancel = await createOrder({
			patientId: PATIENT_ID,
			doctorId: DOCTOR_ID,
			toothFdi: "15",
			material: "Диоксид циркония",
			priceRub: 16000,
			status: "in_progress",
		});
		assert.equal(orderForPatchCancel.statusCode, 201);
		assert.equal(orderForPutCancel.statusCode, 201);
		const patchCancelId = String(orderForPatchCancel.json.id);
		const putCancelId = String(orderForPutCancel.json.id);

		const patchCancelRes = await app.inject({
			method: "PATCH",
			url: `/api/lab/orders/${patchCancelId}`,
			headers: authHeaders,
			payload: { status: "cancelled" },
		});
		const putCancelRes = await app.inject({
			method: "PUT",
			url: `/api/lab/orders/${putCancelId}`,
			headers: authHeaders,
			payload: { status: "cancelled" },
		});
		assert.equal(patchCancelRes.statusCode, 200, patchCancelRes.body);
		assert.equal(putCancelRes.statusCode, 200, putCancelRes.body);

		// 2. Both PATCH and PUT treat cancelled -> cancelled idempotently (200)
		assert.equal(
			(await app.inject({
				method: "PATCH",
				url: `/api/lab/orders/${patchCancelId}`,
				headers: authHeaders,
				payload: { status: "cancelled" },
			})).statusCode,
			200,
		);
		assert.equal(
			(await app.inject({
				method: "PUT",
				url: `/api/lab/orders/${putCancelId}`,
				headers: authHeaders,
				payload: { status: "cancelled" },
			})).statusCode,
			200,
		);

		// 3. Both PATCH and PUT block reopen, stage jump, and warranty on cancelled orders (409)
		for (const payload of [
			{ status: "sent" },
			{ stage: "cad_modeling" },
			{ isWarranty: true },
		]) {
			const pRes = await app.inject({
				method: "PATCH",
				url: `/api/lab/orders/${patchCancelId}`,
				headers: authHeaders,
				payload,
			});
			const uRes = await app.inject({
				method: "PUT",
				url: `/api/lab/orders/${putCancelId}`,
				headers: authHeaders,
				payload,
			});
			assert.equal(pRes.statusCode, 409, `PATCH cancelled ${JSON.stringify(payload)} must be 409, got ${pRes.statusCode}`);
			assert.equal(uRes.statusCode, 409, `PUT cancelled ${JSON.stringify(payload)} must be 409, got ${uRes.statusCode}`);
		}

		const dbCancelled = await withFixtureTenant(ORGANIZATION_ID, async (tx) =>
			tx.execute<{ status: string; is_warranty: boolean; price_kopecks: string; cancelled_at: Date | null }>(sql`
				select status, is_warranty, price_kopecks::text, cancelled_at
				  from lab_orders
				 where id = ${putCancelId}::uuid
			`),
		);
		assert.equal(dbCancelled.rows[0]?.status, "cancelled");
		assert.equal(dbCancelled.rows[0]?.is_warranty, false, "PUT warranty on cancelled order must not flip is_warranty");
		assert.equal(dbCancelled.rows[0]?.price_kopecks, "1600000", "PUT warranty on cancelled order must preserve price_kopecks");
		assert.ok(dbCancelled.rows[0]?.cancelled_at, "cancelled_at must be stamped");

		// 4. Both PATCH and PUT reject bogus status (409) without silently rewriting status
		const activeOrder = await createOrder({
			patientId: PATIENT_ID,
			doctorId: DOCTOR_ID,
			toothFdi: "25",
			material: "Диоксид циркония",
			priceRub: 17000,
			status: "in_progress",
		});
		const activeId = String(activeOrder.json.id);
		assert.equal(
			(await app.inject({
				method: "PATCH",
				url: `/api/lab/orders/${activeId}`,
				headers: authHeaders,
				payload: { status: "bogus_status" },
			})).statusCode,
			409,
		);
		assert.equal(
			(await app.inject({
				method: "PUT",
				url: `/api/lab/orders/${activeId}`,
				headers: authHeaders,
				payload: { status: "bogus_status" },
			})).statusCode,
			409,
		);

		// 5. PUT transition to completed locks is_locked_installed = true (parity with PATCH)
		const completeRes = await app.inject({
			method: "PUT",
			url: `/api/lab/orders/${activeId}`,
			headers: authHeaders,
			payload: { status: "completed" },
		});
		assert.equal(completeRes.statusCode, 200, completeRes.body);
		const dbCompleted = await withFixtureTenant(ORGANIZATION_ID, async (tx) =>
			tx.execute<{ status: string; is_locked_installed: boolean; installed_at: Date | null }>(sql`
				select status, is_locked_installed, installed_at
				  from lab_orders
				 where id = ${activeId}::uuid
			`),
		);
		assert.equal(dbCompleted.rows[0]?.status, "completed");
		assert.equal(dbCompleted.rows[0]?.is_locked_installed, true, "PUT completed must lock is_locked_installed");
		assert.ok(dbCompleted.rows[0]?.installed_at, "PUT completed must stamp installed_at");

		const blockedAfterComplete = await app.inject({
			method: "PUT",
			url: `/api/lab/orders/${activeId}`,
			headers: authHeaders,
			payload: { status: "cancelled" },
		});
		assert.equal(blockedAfterComplete.statusCode, 409);
	});

	test("executeLabOrderMarkInstalled и публичный реестр гарантий отдают null вместо выдуманных лаборатории и партии", async () => {
		const createdInstalled = await createOrder({
			patientId: PATIENT_ID,
			doctorId: DOCTOR_ID,
			toothFdi: "36",
			material: "ZrO2",
			priceRub: 19000,
			status: "ready_in_clinic",
		});
		assert.equal(createdInstalled.statusCode, 201, createdInstalled.body);
		const installedOrderId = String(createdInstalled.json.id);

		await withFixtureTenant(ORGANIZATION_ID, async (tx) => {
			await tx.execute(sql`
				update lab_orders
				   set laboratory_name = null
				 where id = ${installedOrderId}::uuid
			`);
		});

		const markRes = await executeLabOrderMarkInstalled(ORGANIZATION_ID, installedOrderId, {});
		assert.equal(markRes.kind, "ok");

		const eventRows = await withFixtureTenant(ORGANIZATION_ID, async (tx) =>
			tx.execute<{ actor_name: string; actor_id: string | null }>(sql`
				select actor_name, actor_id
				  from lab_order_events
				 where organization_id = ${ORGANIZATION_ID}::uuid
				   and lab_order_id = ${installedOrderId}::uuid
				   and milestone = 'installed'
			`),
		);
		assert.equal(eventRows.rows[0]?.actor_id, DOCTOR_ID);
		assert.equal(eventRows.rows[0]?.actor_name, "Врач сторожа денег ЗТЛ");
		assert.notEqual(eventRows.rows[0]?.actor_name, "Врач-ортопед");

		const certRow = await withFixtureTenant(ORGANIZATION_ID, async (tx) =>
			tx.execute<{ certificate_number: string; items_json: Array<{ laboratoryName?: string | null }> }>(sql`
				select certificate_number, items_json
				  from warranty_certificates
				 where organization_id = ${ORGANIZATION_ID}::uuid
				   and notes like ${`%${installedOrderId}%`}
				 limit 1
			`),
		);
		assert.ok(certRow.rows[0], "Сертификат должен создаться при установке наряда");
		assert.equal(certRow.rows[0].items_json[0]?.laboratoryName, null);

		const createdUninstalled = await createOrder({
			patientId: PATIENT_ID,
			doctorId: DOCTOR_ID,
			toothFdi: "46",
			material: "E.max",
			priceRub: 21000,
			status: "completed",
		});
		assert.equal(createdUninstalled.statusCode, 201, createdUninstalled.body);
		const uninstalledOrderId = String(createdUninstalled.json.id);

		await withFixtureTenant(ORGANIZATION_ID, async (tx) => {
			await tx.execute(sql`
				update lab_orders
				   set laboratory_name = null
				 where id = ${uninstalledOrderId}::uuid
			`);
		});

		const labWarrantyRes = await app.inject({
			method: "GET",
			url: `/api/public/warranty/${uninstalledOrderId}`,
		});
		assert.equal(labWarrantyRes.statusCode, 200, labWarrantyRes.body);
		const labWarrantyJson = JSON.parse(labWarrantyRes.body) as {
			certificate: { items: Array<{ manufacturer?: string | null }> };
		};
		assert.equal(labWarrantyJson.certificate.items[0]?.manufacturer, null);

		const implantId = fixtureUuid(NAMESPACE, 99);
		await withFixtureTenant(ORGANIZATION_ID, async (tx) => {
			await tx
				.insert(patientImplantInstallations)
				.values({
					id: implantId,
					organizationId: ORGANIZATION_ID,
					patientId: PATIENT_ID,
					surgeonDoctorId: DOCTOR_ID,
					toothNumberFdi: 36,
					implantBrand: "TestImplant",
					implantDiameterMm: "4.00",
					implantLengthMm: "10.00",
					lotNumber: null,
					finalInsertionTorqueNcm: "35.00",
				})
				.onConflictDoNothing();
		});

		const passportCode = `IMP-PASSPORT-36-${implantId.slice(0, 8).toUpperCase()}`;
		const implantWarrantyRes = await app.inject({
			method: "GET",
			url: `/api/public/warranty/${passportCode}`,
		});
		assert.equal(implantWarrantyRes.statusCode, 200, implantWarrantyRes.body);
		const implantWarrantyJson = JSON.parse(implantWarrantyRes.body) as {
			certificate: { items: Array<{ lotNumber?: string | null }> };
		};
		assert.equal(implantWarrantyJson.certificate.items[0]?.lotNumber, null);

		// Покрываем также ветку items.length > 0 (lab_items) для обеих функций
		const createdInstalledWithItems = await createOrder({
			patientId: PATIENT_ID,
			doctorId: DOCTOR_ID,
			toothFdi: "16",
			material: "ZrO2",
			priceRub: 23000,
			status: "ready_in_clinic",
		});
		assert.equal(createdInstalledWithItems.statusCode, 201, createdInstalledWithItems.body);
		const installedWithItemsId = String(createdInstalledWithItems.json.id);

		await withFixtureTenant(ORGANIZATION_ID, async (tx) => {
			await tx.execute(sql`
				update lab_orders
				   set laboratory_name = null
				 where id = ${installedWithItemsId}::uuid
			`);
			await tx.insert(labItems).values({
				organizationId: ORGANIZATION_ID,
				labOrderId: installedWithItemsId,
				toothFdi: 16,
				restorationType: "crown_monolithic",
				material: "ZrO2",
			});
		});

		const markWithItemsRes = await executeLabOrderMarkInstalled(ORGANIZATION_ID, installedWithItemsId, {});
		assert.equal(markWithItemsRes.kind, "ok");

		const certWithItemsRow = await withFixtureTenant(ORGANIZATION_ID, async (tx) =>
			tx.execute<{ items_json: Array<{ laboratoryName?: string | null }> }>(sql`
				select items_json
				  from warranty_certificates
				 where organization_id = ${ORGANIZATION_ID}::uuid
				   and notes like ${`%${installedWithItemsId}%`}
				 limit 1
			`),
		);
		assert.ok(certWithItemsRow.rows[0]);
		assert.equal(certWithItemsRow.rows[0].items_json[0]?.laboratoryName, null);

		const createdUninstalledWithItems = await createOrder({
			patientId: PATIENT_ID,
			doctorId: DOCTOR_ID,
			toothFdi: "26",
			material: "E.max",
			priceRub: 24000,
			status: "completed",
		});
		assert.equal(createdUninstalledWithItems.statusCode, 201, createdUninstalledWithItems.body);
		const uninstalledWithItemsId = String(createdUninstalledWithItems.json.id);

		await withFixtureTenant(ORGANIZATION_ID, async (tx) => {
			await tx.execute(sql`
				update lab_orders
				   set laboratory_name = null
				 where id = ${uninstalledWithItemsId}::uuid
			`);
			await tx.insert(labItems).values({
				organizationId: ORGANIZATION_ID,
				labOrderId: uninstalledWithItemsId,
				toothFdi: 26,
				restorationType: "crown_monolithic",
				material: "E.max",
			});
		});

		const labWarrantyWithItemsRes = await app.inject({
			method: "GET",
			url: `/api/public/warranty/${uninstalledWithItemsId}`,
		});
		assert.equal(labWarrantyWithItemsRes.statusCode, 200, labWarrantyWithItemsRes.body);
		const labWarrantyWithItemsJson = JSON.parse(labWarrantyWithItemsRes.body) as {
			certificate: { items: Array<{ manufacturer?: string | null }> };
		};
		assert.equal(labWarrantyWithItemsJson.certificate.items[0]?.manufacturer, null);

		const passportSnapNoItems = await withFixtureTenant(ORGANIZATION_ID, (tx) =>
			buildWarrantyPassportSnapshotInTx(tx, ORGANIZATION_ID, uninstalledOrderId),
		);
		assert.equal(passportSnapNoItems.kind, "ok");
		assert.equal(passportSnapNoItems.itemsPayload[0]?.laboratoryName, null);
		assert.equal(passportSnapNoItems.passport.technicianLabName, null);
		assert.notEqual(
			passportSnapNoItems.passport.technicianLabName,
			"Цифровая зуботехническая лаборатория CAD/CAM",
		);

		const passportSnapWithItems = await withFixtureTenant(ORGANIZATION_ID, (tx) =>
			buildWarrantyPassportSnapshotInTx(tx, ORGANIZATION_ID, uninstalledWithItemsId),
		);
		assert.equal(passportSnapWithItems.kind, "ok");
		assert.equal(passportSnapWithItems.itemsPayload[0]?.laboratoryName, null);
		assert.equal(passportSnapWithItems.passport.technicianLabName, null);

		const nullLabPassportRes = await app.inject({
			method: "GET",
			url: `/api/lab/orders/${uninstalledOrderId}/warranty-passport`,
			headers: {
				"x-dente-clinic-token": staffToken,
				"x-dente-staff-token": staffToken,
			},
		});
		assert.equal(nullLabPassportRes.statusCode, 200, nullLabPassportRes.body);
		const nullLabPassportJson = JSON.parse(nullLabPassportRes.body) as {
			passport: { technicianLabName: string | null };
		};
		assert.equal(nullLabPassportJson.passport.technicianLabName, null);
		assert.notEqual(
			nullLabPassportJson.passport.technicianLabName,
			"Цифровая зуботехническая лаборатория CAD/CAM",
		);
	});
});
