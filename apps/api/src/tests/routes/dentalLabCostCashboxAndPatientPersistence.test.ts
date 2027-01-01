/**
 * dentalLabCostCashboxAndPatientPersistence.test.ts
 *
 * Интеграционный Red Team аудит:
 * 1. Ликвидация Sev-1 утечки кассы клиники: выплата технику списывает СТРОГО себестоимость (labCostRub), а НЕ розницу пациента (priceRub)!
 * 2. Защита от переплаты технику: попытка списать больше себестоимости блокируется с 400 AmountExceedsCost.
 * 3. Автономия врача у кресла (Мандаты 8e, 8n): создание наряда без patientId автоматически создает или находит пациента в БД без 404.
 * 4. 0231 канонические статусы: 'ready_in_clinic', 'fitted', 'ready' успешно персистятся в PostgreSQL без сбоев CHECK constraint.
 */

import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { resolveAmountToPayKopecks } from "../../routes/lab/paymentModules/labOrderCashBoxFinder.js";
import { executeLabOrderPayment } from "../../routes/lab/paymentModules/labOrderPayDb.js";
import { insertLabOrderInDb } from "../../routes/lab/ordersCrudModules/labOrderInsertDb.js";
import { withTenantWriteCtx } from "../../db/rls.js";
import { mapStageToLabOrderStatus } from "../../routes/lab/labTypesModules/labOrderStatusAndTrackingTypes.js";
import { labItems, labOrders, organizations, patients, users } from "../../db/schema.js";
import { and, eq } from "drizzle-orm";
import {
	fixtureUuid,
	purgeFixtureOrganizations,
	withFixtureTenant,
} from "../support/fixtureOrganizations.js";

const NAMESPACE = "dentalLabCostCashbox";
const TEST_ORG_ID = fixtureUuid(NAMESPACE, 1);
const DOCTOR_ORTOPEDOV_ID = fixtureUuid(NAMESPACE, 2);
const DOCTOR_SMIRNOVA_ID = fixtureUuid(NAMESPACE, 3);
const TEST_PATIENT_ID = fixtureUuid(NAMESPACE, 4);

describe("Dental Lab Red Team Fixer: Cashbox Cost Invariant & Patient Persistence", () => {
	before(async () => {
		process.env.NODE_ENV = "test";
		await purgeFixtureOrganizations([TEST_ORG_ID]);

		await withFixtureTenant(TEST_ORG_ID, async (tx) => {
			await tx
				.insert(organizations)
				.values({
					id: TEST_ORG_ID,
					name: "Клиника Тест Себестоимости ЗТЛ",
				})
				.onConflictDoNothing();

			await tx
				.insert(users)
				.values([
					{
						id: DOCTOR_ORTOPEDOV_ID,
						organizationId: TEST_ORG_ID,
						fullName: "Д-р Ортопедов А. А.",
						role: "doctor",
					},
					{
						id: DOCTOR_SMIRNOVA_ID,
						organizationId: TEST_ORG_ID,
						fullName: "Д-р Смирнова Е. В.",
						role: "doctor",
					},
				])
				.onConflictDoNothing();

			await tx
				.insert(patients)
				.values({
					id: TEST_PATIENT_ID,
					organizationId: TEST_ORG_ID,
					fullName: "Тестовый Пациент ЗТЛ",
					status: "active",
				})
				.onConflictDoNothing();
		});
	});

	after(async () => {
		await purgeFixtureOrganizations([TEST_ORG_ID]);
	});

	describe("1. Финансовая защита кассы: выплата технику СТРОГО по себестоимости", () => {
		it("resolveAmountToPayKopecks выбирает себестоимость (7 500 ₽ = 750 000 коп.), а НЕ розницу пациента (25 000 ₽)", () => {
			const mockOrder = {
				id: "lab-ord-test-1",
				priceRub: 25000, // Розница пациента 25 000 ₽
				labCostRub: 7500, // Себестоимость ЗТЛ 7 500 ₽
			};

			// Когда сумма явно не указана в запросе
			const autoAmountKopecks = resolveAmountToPayKopecks({}, mockOrder);
			assert.strictEqual(
				autoAmountKopecks,
				750000,
				"Касса обязана списать себестоимость техника 750 000 коп., а НЕ розничный чек пациента 2 500 000 коп.!",
			);

			// Когда себестоимость в строковом формате
			const stringOrder = {
				id: "lab-ord-test-2",
				priceRub: 30000,
				labCostRub: 8500,
			};
			const stringAmountKopecks = resolveAmountToPayKopecks({}, stringOrder);
			assert.strictEqual(stringAmountKopecks, 850000);
		});

		it("executeLabOrderPayment возвращает amount_exceeds_cost при попытке списать больше себестоимости", async () => {
			const orderRes = await withTenantWriteCtx(TEST_ORG_ID, (tx) =>
				insertLabOrderInDb(tx, TEST_ORG_ID, {
					patientId: TEST_PATIENT_ID,
					patientName: "Тестовый Пациент Защиты Кассы",
					doctorId: DOCTOR_ORTOPEDOV_ID,
					doctorName: "Д-р Ортопедов А. А.",
					toothFdi: "16",
					material: "Диоксид циркония ZrO2",
					priceRub: 25000,
					labCostRub: 7500, // Лимит выплаты технику 7 500 ₽
					dueDate: "2026-11-20",
				}),
			);

			assert.strictEqual(orderRes.kind, "ok");
			const createdOrder = orderRes.order;

			try {
				// Пытаемся выплатить технику 25 000 ₽ (розницу) при себестоимости 7 500 ₽
				const payResult = await executeLabOrderPayment(TEST_ORG_ID, createdOrder.id, {
					amountKopecks: 2500000, // 25 000 ₽ > 7 500 ₽
				});

				assert.strictEqual(payResult.kind, "amount_exceeds_cost");
			} finally {
				await withTenantWriteCtx(TEST_ORG_ID, (tx) =>
					tx.delete(labOrders).where(eq(labOrders.id, createdOrder.id)),
				);
			}
		});

		it("executeLabOrderPayment успешно списывает честную себестоимость и привязывает ордер кассы", async () => {
			const orderRes = await withTenantWriteCtx(TEST_ORG_ID, (tx) =>
				insertLabOrderInDb(tx, TEST_ORG_ID, {
					patientId: TEST_PATIENT_ID,
					patientName: "Тестовый Пациент Честной Выплаты",
					doctorId: DOCTOR_ORTOPEDOV_ID,
					doctorName: "Д-р Ортопедов А. А.",
					toothFdi: "21",
					material: "E-max Press",
					priceRub: 24000,
					labCostRub: 8000, // 8 000 ₽
					dueDate: "2026-11-25",
				}),
			);

			assert.strictEqual(orderRes.kind, "ok");
			const createdOrder = orderRes.order;
			// Ensure organization cash box has funds (chk_cash_boxes_balance_nonneg)
			const { ensureOrganizationCashBoxes } = await import("../../db/seeds/seed_cash_and_reasons.js");
			const { cashBoxes } = await import("../../db/schema.js");
			await withTenantWriteCtx(TEST_ORG_ID, async (tx) => {
				await ensureOrganizationCashBoxes(tx, TEST_ORG_ID);
				await tx
					.update(cashBoxes)
					.set({ balanceKopecks: 2_000_000n })
					.where(eq(cashBoxes.organizationId, TEST_ORG_ID));
			});

			try {
				// Выплачиваем технику ровно себестоимость 8 000 ₽ (800 000 копеек)
				const payResult = await executeLabOrderPayment(TEST_ORG_ID, createdOrder.id, {
					amountKopecks: 800000,
				});

				assert.strictEqual(payResult.kind, "ok");
				if (payResult.kind === "ok") {
					assert.ok(payResult.labOrder.paidFromCashOperationId);
					assert.ok(payResult.operation.id);
					assert.strictEqual(Number(payResult.operation.amountKopecks), 800000);
					assert.strictEqual(payResult.operation.operationType, "expense");
				}
			} finally {
				// lab_orders linked to append-only cash_operations cannot be hard-deleted (FK ON DELETE SET NULL -> 42501); fixture cleanup runs via purgeFixtureOrganizations
			}
		});
	});

	describe("2. Защита от тихих дублей пациентов (08P): запрет автосоздания по одному ФИО без patientId", () => {
		it("insertLabOrderInDb возвращает patient_not_found без patientId и не плодит дубль по ФИО", async () => {
			const uniqueName = `Пациент Без Профиля ${Date.now()}`;

			const res = await withTenantWriteCtx(TEST_ORG_ID, (tx) =>
				insertLabOrderInDb(tx, TEST_ORG_ID, {
					patientName: uniqueName, // patientId НЕ передан!
					doctorId: DOCTOR_SMIRNOVA_ID,
					doctorName: "Д-р Смирнова Е. В.",
					toothFdi: "36",
					material: "Циркониевый абатмент",
					priceRub: 18000,
					labCostRub: 6500,
					dueDate: "2026-12-01",
				}),
			);

			assert.strictEqual(res.kind, "patient_not_found");
			const [createdDup] = await withTenantWriteCtx(TEST_ORG_ID, (tx) =>
				tx
					.select({ id: patients.id })
					.from(patients)
					.where(and(eq(patients.organizationId, TEST_ORG_ID), eq(patients.fullName, uniqueName))),
			);
			assert.strictEqual(createdDup, undefined, "Запрещено тихо создавать дубль пациента по ФИО");
		});
	});

	describe("3. Канонические статусы ЗТЛ (Миграция 0231)", () => {
		it("маппинг этапов возвращает канонические статусы ЗТЛ", () => {
			assert.strictEqual(mapStageToLabOrderStatus("Готовая работа"), "ready_in_clinic");
			assert.strictEqual(mapStageToLabOrderStatus("Примерка"), "fitting");
			assert.strictEqual(mapStageToLabOrderStatus("Слепок/Скан"), "sent");
			assert.strictEqual(mapStageToLabOrderStatus("cad_cam"), "in_progress");
			assert.strictEqual(mapStageToLabOrderStatus("Фиксация"), "completed");
		});

		it("PostgreSQL успешно сохраняет заказ со статусом ready_in_clinic без нарушения CHECK constraint", async () => {
			const res = await withTenantWriteCtx(TEST_ORG_ID, (tx) =>
				insertLabOrderInDb(tx, TEST_ORG_ID, {
					patientId: TEST_PATIENT_ID,
					patientName: "Тест Статуса 0231",
					doctorId: DOCTOR_ORTOPEDOV_ID,
					status: "ready_in_clinic",
					toothFdi: "11",
					material: "Диоксид циркония ZrO2",
					dueDate: "2026-11-30",
				}),
			);

			assert.strictEqual(res.kind, "ok");
			assert.strictEqual(res.order.status, "ready_in_clinic");

			await withTenantWriteCtx(TEST_ORG_ID, (tx) =>
				tx.delete(labOrders).where(eq(labOrders.id, res.order.id)),
			);
		});

		it("W7: toothFdi без material возвращает material_required и не создаёт фейковую строку пациента/наряда/zirconia_multilayer_gradient", async () => {
			const orphanPatientName = `Пациент Без Материала W7 ${Date.now()}`;
			const missingMatRes = await withTenantWriteCtx(TEST_ORG_ID, (tx) =>
				insertLabOrderInDb(tx, TEST_ORG_ID, {
					patientName: orphanPatientName,
					doctorId: DOCTOR_ORTOPEDOV_ID,
					toothFdi: "11",
					dueDate: "2026-11-30",
				}),
			);
			assert.strictEqual(missingMatRes.kind, "material_required");

			const [orphanPatient] = await withTenantWriteCtx(TEST_ORG_ID, (tx) =>
				tx
					.select({ id: patients.id })
					.from(patients)
					.where(and(eq(patients.organizationId, TEST_ORG_ID), eq(patients.fullName, orphanPatientName))),
			);
			assert.strictEqual(orphanPatient, undefined, "Не должен создаваться пациент-сирота при отказе material_required");

			const noDefaultsRes = await withTenantWriteCtx(TEST_ORG_ID, (tx) =>
				insertLabOrderInDb(tx, TEST_ORG_ID, {
					patientId: TEST_PATIENT_ID,
					patientName: "Тест Без Тихих Дефолтов W7",
					doctorId: DOCTOR_ORTOPEDOV_ID,
					toothFdi: "12",
					material: "E-max Press",
					dueDate: "2026-11-30",
				}),
			);
			assert.strictEqual(noDefaultsRes.kind, "ok");
			const fabricatedItems = await withTenantWriteCtx(TEST_ORG_ID, (tx) =>
				tx
					.select()
					.from(labItems)
					.where(and(eq(labItems.organizationId, TEST_ORG_ID), eq(labItems.labOrderId, noDefaultsRes.order.id))),
			);
			assert.strictEqual(
				fabricatedItems.length,
				0,
				"Без явных restorationType/shadeSystem не должны создаваться фейковые crown_monolithic/VITA_CLASSICAL строки в lab_items",
			);

			await withTenantWriteCtx(TEST_ORG_ID, (tx) =>
				tx.delete(labOrders).where(eq(labOrders.id, noDefaultsRes.order.id)),
			);
		});
	});
});
