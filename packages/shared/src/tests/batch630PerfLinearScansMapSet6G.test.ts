import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
	findComponentKnowledge,
	findTroubleshooting,
} from "../knowledge/knowledgeSearchEngine.js";
import { findPreventiveInspectionCandidates } from "../schedule/preventiveInspectionEngine.js";
import { calculateClassBWasteFromItems } from "../warehouse/autoVisitBomEngine.js";

describe("Batch630: A59-19 linear_scan_in_loop Map/Set/Bitmask Parity & Edge Cases", () => {
	it("knowledgeSearchEngine keeps e/yo normalization, selector/hotkey matching, Unicode queries, and deterministic tie order", () => {
		const yo = findComponentKnowledge("приём", { limit: 14, minRelevance: 1 });
		const ye = findComponentKnowledge("прием", { limit: 14, minRelevance: 1 });
		assert.deepStrictEqual(
			yo.map((r) => ({ id: r.component.id, score: r.score, matchedTerms: r.matchedTerms })),
			ye.map((r) => ({ id: r.component.id, score: r.score, matchedTerms: r.matchedTerms })),
		);
		assert.ok(yo.length > 0);

		const trYo = findTroubleshooting("остаток ушёл в минус", 10);
		const trYe = findTroubleshooting("остаток ушел в минус", 10);
		assert.deepStrictEqual(trYo, trYe);
		assert.equal(trYo[0]?.componentId, "warehouse_fefo");

		// Ties must preserve deterministic registry order (top score=95 across visit_diary..dental_lab_orders).
		const tieRun = findTroubleshooting("при", 40);
		assert.ok(tieRun.length >= 6);
		const firstTieScore = tieRun[0]?.score;
		const tiedAtTop = tieRun.filter((r) => r.score === firstTieScore);
		assert.ok(tiedAtTop.length >= 6);
		assert.equal(tiedAtTop[0]?.componentId, "visit_diary");
		assert.equal(tiedAtTop[tiedAtTop.length - 1]?.componentId, "dental_lab_orders");
		for (let i = 1; i < tieRun.length; i += 1) {
			assert.ok((tieRun[i - 1]?.score ?? 0) >= (tieRun[i]?.score ?? 0));
		}

		// Single-char, empty, punctuation, non-matching Unicode (Kazakh/German/Arabic), and selector lookups.
		assert.deepStrictEqual(findComponentKnowledge(""), []);
		assert.deepStrictEqual(findComponentKnowledge("!@#$%"), []);
		assert.deepStrictEqual(findComponentKnowledge("қңäößالعربية"), []);
		assert.deepStrictEqual(findTroubleshooting("қңäößالعربية"), []);
		assert.deepStrictEqual(findTroubleshooting("касса", 0), []);
		const shortHit = findComponentKnowledge("а", { limit: 5 });
		assert.ok(Array.isArray(shortHit));

		const bySel = findComponentKnowledge('[data-tour="cashier-pay"]');
		assert.equal(bySel[0]?.component.id, "kkt_cashier");
		const byHk = findComponentKnowledge("Shift+N");
		assert.ok(byHk.some((r) => r.component.id === "odontogram_arch" || r.component.id === "visit_diary"));
	});

	it("calculateClassBWasteFromItems preserves fractional 0.25 quantities, sharps precedence, NaN/negative guards, and input immutability", () => {
		const fixedDate = new Date("2026-09-25T12:00:00Z");
		const empty = calculateClassBWasteFromItems([], fixedDate);
		assert.equal(empty.totalUnits, 0);
		assert.equal(empty.estimatedWeightKg, 0);
		assert.equal(empty.packagingRecommended, "yellow_bag");

		const input = [
			{ itemName: "Артикаин 4% (карпула)", category: "anesthetic", unit: "карпула", deductedQty: 0.25 },
			{ itemName: "Игла с категорией anesthetic", category: "anesthetic", unit: "карпула", deductedQty: 1.5 },
			{ itemName: "Бор алмазный шаровидный", unit: "шт.", deductedQty: 0 },
			{ itemName: "Бор ", unit: "шт.", deductedQty: 2 },
			{ itemName: "Диск шлифовальный", unit: "шт.", deductedQty: 0.75 },
			{ itemName: "Перчатки нитриловые", unit: "пар", deductedQty: 1 },
			{ itemName: "Невалидный NaN", unit: "шт.", deductedQty: Number.NaN },
			{ itemName: "Отрицательный", unit: "карп.", deductedQty: -2 },
		];
		const inputCopy = structuredClone(input);

		const res = calculateClassBWasteFromItems(input, fixedDate);
		assert.deepStrictEqual(input, inputCopy, "Input array must remain unmutated");
		assert.equal(res.carpulesCount, 0.25);
		assert.equal(res.sharpsCount, 4.25);
		assert.equal(res.contaminatedItemsCount, 1);
		assert.equal(res.totalUnits, 5.5);
		assert.equal(res.estimatedWeightKg, null);
		assert.equal(res.packagingRecommended, "yellow_container_sharps");
		assert.equal(res.items[1]?.isSharps, true);
		assert.equal(res.items[1]?.isCarpule, false);
		assert.equal(res.items[6]?.isCarpule, false);
		assert.equal(res.items[7]?.isCarpule, true);
	});

	it("findPreventiveInspectionCandidates honors Europe/Moscow midnight boundary, tie-breaks (first wins on equal ms), cancelled/no_show exclusion, and scale", () => {
		const patients = [
			{ id: "p1", fullName: "Иванов Пётр Сергеевич", phone: "+79991112233" },
			{ id: "p2", fullName: "Будущий Сегодня" },
			{ id: "p3", fullName: "Отменённый" },
			{ id: "p4", fullName: "Коронка Пациент" },
			{ id: "p5", fullName: "Ортодонт Пациент" },
		];
		const appointments = [
			// Exact tie on startsAt ms: first entry must win (< not <=).
			{ id: "a1", patientId: "p1", doctorUserId: "d1", status: "completed", startsAt: "2026-06-01T21:30:00Z", reason: "Имплантация" },
			{ id: "a2", patientId: "p1", doctorUserId: "d2", status: "completed", startsAt: "2026-06-01T21:30:00Z", reason: "Гигиена" },
			// 2026-12-30T21:05:00Z is 2026-12-31 00:05 in Europe/Moscow (same local day as 22:30Z).
			{ id: "a3", patientId: "p2", status: "completed", startsAt: "2026-06-15T10:00:00Z", reason: "Гигиена" },
			{ id: "a4", patientId: "p2", status: "booked", startsAt: "2026-12-30T21:05:00Z" },
			// Cancelled/no_show future bookings must NOT suppress candidate.
			{ id: "a5", patientId: "p3", status: "completed", startsAt: "2026-06-15T10:00:00Z", reason: "Гигиена" },
			{ id: "a6", patientId: "p3", status: "cancelled", startsAt: "2027-01-10T10:00:00Z" },
			{ id: "a7", patientId: "p3", status: "no_show", startsAt: "2027-01-11T10:00:00Z" },
			{ id: "a8", patientId: "p4", status: "completed", startsAt: "2026-06-10T10:00:00Z", notes: "Винир и мост" },
			{ id: "a9", patientId: "p5", status: "completed", startsAt: "2026-06-10T10:00:00Z", comment: "Брекеты активация" },
			// Invalid date entry must be safely skipped without throwing.
			{ id: "a-bad", patientId: "p5", status: "booked", startsAt: "not-a-date" },
		];
		const doctors = [
			{ id: "d1", fullName: "Доктор Один" },
			{ id: "d2", fullName: "Доктор Два" },
		];
		const patientsSnapshot = structuredClone(patients);
		const apptsSnapshot = structuredClone(appointments);

		const res = findPreventiveInspectionCandidates({
			patients,
			appointments,
			doctors,
			referenceDate: "2026-12-30T22:30:00Z",
			clinicName: "Альфа-Стом",
		});
		assert.deepStrictEqual(patients, patientsSnapshot);
		assert.deepStrictEqual(appointments, apptsSnapshot);

		assert.deepStrictEqual(
			res.map((c) => c.patientId),
			["p1", "p4", "p5", "p3"],
		);
		assert.equal(res[0]?.category, "implant_warranty");
		assert.equal(res[0]?.lastDoctorId, "d1");
		assert.equal(res[0]?.lastDoctorName, "Доктор Один");
		assert.equal(res[0]?.lastVisitDate, "2026-06-02");
		assert.equal(res[1]?.category, "orthopedic_warranty");
		assert.equal(res[2]?.category, "ortho_retention");
		assert.equal(res[3]?.category, "hygiene_6m");

		// Scale check: 2000 patients / 5000 appointments must complete cleanly with valid sorting.
		const manyPatients = Array.from({ length: 2000 }, (_, i) => ({ id: `mp-${i}`, fullName: `Пациент ${i}` }));
		const manyAppts = Array.from({ length: 5000 }, (_, i) => ({
			id: `ma-${i}`,
			patientId: `mp-${i % 2000}`,
			status: i % 7 === 0 ? "cancelled" : "completed",
			startsAt: new Date(Date.UTC(2026, 5, 1 + (i % 200), 10, 0)).toISOString(),
			reason: i % 4 === 0 ? "имплант" : i % 4 === 1 ? "коронка" : "гигиена",
		}));
		const scaleRes = findPreventiveInspectionCandidates({
			patients: manyPatients,
			appointments: manyAppts,
			referenceDate: "2026-12-30T10:00:00Z",
		});
		assert.ok(scaleRes.length > 0);
		assert.ok(scaleRes.length <= 2000);
	});
});
