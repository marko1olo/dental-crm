import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { calculateDoctorRebookingRecordPercent } from "@dental/shared";

/**
 * R30 MC-2: колонка «Повторная запись (%)» врача.
 * ДО фикса сервер не отдаёт rebookingPercent вовсе — фронт читал несуществующее
 * поле (readNumProp ?? 0) и колонка всегда была 0. ПОСЛЕ — честная доля
 * повторных визитов (факт повторной записи по appointments).
 */
describe("calculateDoctorRebookingRecordPercent (R30 MC-2)", () => {
	it("врач с 2 повторными визитами из 3 приёмов получает честные 67%, а не 0%", () => {
		assert.equal(calculateDoctorRebookingRecordPercent(2, 3), 67);
	});

	it("без повторных визитов — 0%", () => {
		assert.equal(calculateDoctorRebookingRecordPercent(0, 3), 0);
	});

	it("все визиты повторные — 100%", () => {
		assert.equal(calculateDoctorRebookingRecordPercent(3, 3), 100);
	});

	it("нет визитов — 0% без деления на ноль", () => {
		assert.equal(calculateDoctorRebookingRecordPercent(0, 0), 0);
		assert.equal(calculateDoctorRebookingRecordPercent(5, 0), 0);
	});

	it("результат ограничен диапазоном 0..100 и округляется", () => {
		assert.equal(calculateDoctorRebookingRecordPercent(1, 3), 33);
		assert.equal(calculateDoctorRebookingRecordPercent(2, 6), 33);
		assert.equal(calculateDoctorRebookingRecordPercent(1, 7), 14);
	});
});
