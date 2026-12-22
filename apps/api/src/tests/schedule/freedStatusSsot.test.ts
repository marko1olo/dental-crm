import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { FREED_APPOINTMENT_STATUSES } from "../../routes/appointmentErrors.js";
import * as slotCoordinatorHelpers from "../../routes/integrations/aggregators/slotCoordinatorModules/slotCoordinatorHelpers.js";

/**
 * Досье S16 / F1 (P1): два независимых стека расчёта свободных слотов
 * (публичный сайт ↔ агрегаторы) обязаны потреблять ОДИН канонический список
 * «освобождающих» статусов. Дрейф двух литералов = агрегатор отдаёт занятые/
 * свободные слоты иначе, чем сайт клиники.
 */
describe("FREED_APPOINTMENT_STATUSES SSOT (S16-F1)", () => {
	it("агрегаторный стек потребляет каноническую ссылку, а не свою копию литерала", () => {
		const aggregatorStatuses = (
			slotCoordinatorHelpers as { FREED_STATUSES?: readonly string[] }
		).FREED_STATUSES;
		assert.ok(aggregatorStatuses, "агрегаторный хелпер экспортирует список статусов");
		assert.ok(
			Object.is(aggregatorStatuses, FREED_APPOINTMENT_STATUSES),
			"FREED_STATUSES обязан быть реэкспортом канонического FREED_APPOINTMENT_STATUSES (одна ссылка, ноль дрейфа)",
		);
	});

	it("канонический список не пуст и содержит статусы, освобождающие слот", () => {
		assert.ok(FREED_APPOINTMENT_STATUSES.length > 0);
		assert.ok(FREED_APPOINTMENT_STATUSES.includes("cancelled"));
		assert.ok(FREED_APPOINTMENT_STATUSES.includes("no_show"));
	});
});
