/**
 * packages/shared/src/finance/__tests__/doctorShiftEarnings6G.test.ts
 * 6G Live SUT — C4/S17-02: смена врача в клиник-таймзоне, а не в UTC-компоненте ISO.
 *
 * Дефект (до фикса): движок достаёт день смены и день приёма из UTC-компонент
 * (split("T")[0] / toISOString().slice(0,10)). Ночные приёмы (00:30 локального
 * 2026-03-01 во Владивостоке = 2026-02-28T14:30Z) выпадают из денег смены.
 *
 * Сценарии приёмки:
 * A. Asia/Vladivostok (UTC+10): приём 2026-03-01 00:30 локально → деньги смены 2026-03-01.
 * B. Europe/Kaliningrad (UTC+2): приём 23:30 локального 2026-02-28 → смена 2026-02-28,
 *    НЕ UTC-следующий день; зеркальный красный кейс — приём 00:30 локального 2026-03-01.
 * C. Дефолт «сегодня» без shiftDateIso — в клиник-таймзоне, не в UTC.
 * D. Обратная совместимость: без timeZone прежнее поведение не меняется.
 */

import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
	calculateChairsideShiftEarnings,
	type CalculateChairsideShiftEarningsInput,
} from "../doctorShiftEarnings.js";
import type { DoctorShiftAppointment, DoctorShiftServiceItem } from "../../doctor-portal/doctorShiftEngine.js";

function makeService(overrides: Partial<DoctorShiftServiceItem> = {}): DoctorShiftServiceItem {
	return {
		id: "srv-6g-1",
		code804n: "A16.07.002",
		nameRu: "Пломбирование зуба композитом светового отверждения",
		category: "therapy",
		quantity: 1,
		unitPriceKop: 600000,
		totalCostKop: 600000,
		discountKop: 0,
		finalRevenueKop: 600000,
		directLabZtlCostKop: 0,
		directMaterialCostKop: 60000,
		commissionPercent: 25,
		...overrides,
	};
}

function makeAppointment(
	startsAtIso: string,
	overrides: Partial<DoctorShiftAppointment> = {},
): DoctorShiftAppointment {
	return {
		id: "apt-6g-1",
		patientId: "pat-6g-1",
		patientFullName: "Волкова Анна Сергеевна",
		cardNumber: "043/у-2026/701",
		doctorId: "doc-6g",
		doctorFullName: "Д-р Смирнов Алексей Петрович",
		startsAtIso,
		endsAtIso: startsAtIso.replace("T14:", "T15:").replace("T21:", "T22:").replace("T17:", "T18:"),
		status: "completed",
		services: [makeService()],
		emrCard043uStatus: "signed",
		...overrides,
	};
}

function calculate(
	appointments: readonly DoctorShiftAppointment[],
	overrides: Partial<CalculateChairsideShiftEarningsInput> = {},
) {
	return calculateChairsideShiftEarnings({
		appointments,
		doctorId: "doc-6g",
		defaultCommissionPercent: 25,
		...overrides,
	});
}

describe("Doctor Shift Earnings 6G — смена в клиник-таймзоне (C4 / S17-02)", () => {
	it("A. Asia/Vladivostok: приём 2026-03-01 00:30 локально (= 2026-02-28T14:30Z) попадает в деньги смены 2026-03-01", () => {
		// 00:30 локального 1 марта во Владивостоке (UTC+10) хранится как UTC-момент 28 февраля 14:30.
		// Дефектный движок достаёт UTC-день "2026-02-28" и выкидывает приём из смены 2026-03-01.
		const nightAppointment = makeAppointment("2026-02-28T14:30:00.000Z");

		const result = calculate([nightAppointment], {
			shiftDateIso: "2026-03-01",
			timeZone: "Asia/Vladivostok",
		});

		assert.equal(result.shiftDateIso, "2026-03-01", "Смена остаётся 2026-03-01");
		assert.equal(result.patientsCompletedCount, 1, "Ночной приём обязален попасть в смену");
		assert.equal(result.patientsTotalCount, 1, "Единственный приём смены учтён");
		assert.equal(
			result.totalEarnedPayoutKop,
			135000,
			"(600000 - 60000) * 25% = 135000 коп начислено за ночной приём",
		);
		assert.equal(result.grossRevenueKop, 600000, "Gross ночного приёма в деньгах смены");
	});

	it("B1. Europe/Kaliningrad: приём 23:30 локального 2026-02-28 (= 2026-02-28T21:30Z) — смена 2026-02-28, не UTC-следующий день", () => {
		const lateEveningAppointment = makeAppointment("2026-02-28T21:30:00.000Z");

		const shiftFeb28 = calculate([lateEveningAppointment], {
			shiftDateIso: "2026-02-28",
			timeZone: "Europe/Kaliningrad",
		});
		assert.equal(shiftFeb28.patientsCompletedCount, 1, "Вечерний приём в смене 2026-02-28");
		assert.equal(shiftFeb28.shiftDateIso, "2026-02-28");
		assert.equal(shiftFeb28.totalEarnedPayoutKop, 135000);

		// Защита от оверкоррекции: тот же приём НЕ должен попасть в смену следующего дня.
		const shiftMar01 = calculate([lateEveningAppointment], {
			shiftDateIso: "2026-03-01",
			timeZone: "Europe/Kaliningrad",
		});
		assert.equal(shiftMar01.patientsCompletedCount, 0, "Приём не переезжает в UTC-следующий день");
		assert.equal(shiftMar01.totalEarnedPayoutKop, 0);
	});

	it("B2. Europe/Kaliningrad: приём 2026-03-01 00:30 локально (= 2026-02-28T22:30Z) попадает в смену 2026-03-01", () => {
		// Зеркало сценария A для UTC+2: UTC-день 2026-02-28, клиник-день 2026-03-01.
		const nightAppointment = makeAppointment("2026-02-28T22:30:00.000Z");

		const result = calculate([nightAppointment], {
			shiftDateIso: "2026-03-01",
			timeZone: "Europe/Kaliningrad",
		});

		assert.equal(result.patientsCompletedCount, 1, "Ночной приём обязален попасть в смену 2026-03-01");
		assert.equal(result.totalEarnedPayoutKop, 135000);
	});

	it("C. Дефолт «сегодня» без shiftDateIso берётся в клиник-таймзоне: 2026-12-16T15:00Z = 01:00 17-го во Владивостоке", () => {
		// 2026-12-16T15:00Z = 2026-12-17T01:00 локально (UTC+10).
		// Дефектный fallback даёт UTC-день "2026-12-16" вместо "2026-12-17".
		const earlyMorningAppointment = makeAppointment("2026-12-16T17:30:00.000Z"); // 03:30 локального 17-го

		const result = calculate([earlyMorningAppointment], {
			timeZone: "Asia/Vladivostok",
			now: new Date("2026-12-16T15:00:00.000Z"),
		});

		assert.equal(result.shiftDateIso, "2026-12-17", "«Сегодня» по Владивостоку — 17-е");
		assert.equal(result.patientsCompletedCount, 1, "Приём 03:30 локального 17-го в деньгах смены");
		assert.equal(result.totalEarnedPayoutKop, 135000);
	});

	it("D. Обратная совместимость: без timeZone прежнее UTC-поведение не меняется", () => {
		const dayAppointment = makeAppointment("2026-03-01T09:00:00.000Z");
		const otherDayAppointment = makeAppointment("2026-03-02T09:00:00.000Z", {
			id: "apt-6g-2",
			patientId: "pat-6g-2",
		});

		const result = calculate([dayAppointment, otherDayAppointment], {
			shiftDateIso: "2026-03-01",
		});

		assert.equal(result.patientsCompletedCount, 1, "Без timeZone фильтр по UTC-дню как раньше");
		assert.equal(result.totalEarnedPayoutKop, 135000);
	});

	it("E. Date-only shiftDateIso с timeZone не сдвигается: канонический ключ дня остаётся тем же", () => {
		const middayAppointment = makeAppointment("2026-03-01T02:00:00.000Z"); // 12:00 локального 01.03 во Владивостоке

		const result = calculate([middayAppointment], {
			shiftDateIso: "2026-03-01",
			timeZone: "Asia/Vladivostok",
		});

		assert.equal(result.shiftDateIso, "2026-03-01", "Date-only ключ не сдвигается таймзоной");
		assert.equal(result.patientsCompletedCount, 1);
	});
});
