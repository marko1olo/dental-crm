import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { mapRawApiOrderToWorkflowOrder } from "../dentalLabApiMapper";
import { isOrderOverdue, type DentalLabOrderEntry } from "../dentalLabCatalogData";
import { createDentalLabOrder } from "../dentalLabWorkflowModel";
import { generateDentalLabOrderA4PrintBlank, exportDentalLabOrdersToCsv } from "../dentalLabWorkflowExport";
import {
	createChiefDoctorOverride,
	createDoctorClinicalOverride,
} from "../financialGateModules/dentalLabFinancialGateOverrides";
import { formatMobileDeadlineAndTimer } from "../mobile/mobileLabTimelineHelpers";
import { processPartialDeliveryAndRework } from "../orderEngine/labPartialDeliveryEngine";
import { calculateZtlWageFinancials } from "../orderEngine/labWageEngine";
import { getLabApiBaseUrl, resolveOrderDueDate } from "../orderHelpers/dentalLabOrderMappers";
import { isLabOrderOverdueByClinicDate } from "../orderEngine/labDateUtils";
import { getStratificationPreset } from "../shades/shadeStratificationPresets";

describe("dentalLab — Zero phantom fallbacks & clinicTimezone midnight boundary (6G)", () => {
	it("mapRawApiOrderToWorkflowOrder и resolveOrderDueDate не режут ISO timestamp по UTC", () => {
		const midnightUtcTs = "2026-12-25T22:30:00.000Z";
		const mskOrder = mapRawApiOrderToWorkflowOrder(
			{
				id: "ord-tz-1",
				patientId: "pat-1",
				createdAt: midnightUtcTs,
				dueDate: midnightUtcTs,
				fittingDate: "2026-12-30",
			},
			0,
			undefined,
			undefined,
			undefined,
			"Europe/Moscow",
		);
		assert.equal(mskOrder.orderDateIso, "2026-12-26");
		assert.equal(mskOrder.expectedLabDateIso, "2026-12-26");
		assert.equal(mskOrder.fittingDate, "2026-12-30");

		const nyOrder = mapRawApiOrderToWorkflowOrder(
			{
				id: "ord-tz-2",
				patientId: "pat-1",
				createdAt: midnightUtcTs,
				dueDate: midnightUtcTs,
			},
			1,
			undefined,
			undefined,
			undefined,
			"America/New_York",
		);
		assert.equal(nyOrder.orderDateIso, "2026-12-25");
		assert.equal(nyOrder.expectedLabDateIso, "2026-12-25");

		const samaraOrder = mapRawApiOrderToWorkflowOrder(
			{
				id: "ord-tz-3",
				patientId: "pat-1",
				createdAt: "2026-12-25T20:30:00.000Z", // 2026-12-26 00:30 UTC+4, 2026-12-25 23:30 MSK
				dueDate: "2026-12-25T20:30:00.000Z",
			},
			2,
			undefined,
			undefined,
			undefined,
			"Europe/Samara",
		);
		assert.equal(samaraOrder.orderDateIso, "2026-12-26");
		assert.equal(samaraOrder.expectedLabDateIso, "2026-12-26");

		const vladivostokOrder = mapRawApiOrderToWorkflowOrder(
			{
				id: "ord-tz-4",
				patientId: "pat-1",
				createdAt: "2026-12-25T14:30:00.000Z", // 2026-12-26 00:30 UTC+10, 2026-12-25 17:30 MSK
				dueDate: "2026-12-25T14:30:00.000Z",
			},
			3,
			undefined,
			undefined,
			undefined,
			"Asia/Vladivostok",
		);
		assert.equal(vladivostokOrder.orderDateIso, "2026-12-26");
		assert.equal(vladivostokOrder.expectedLabDateIso, "2026-12-26");

		assert.equal(resolveOrderDueDate({ patientId: "pat-1", dueDate: midnightUtcTs }, "Europe/Moscow"), "2026-12-26");
		assert.equal(resolveOrderDueDate({ patientId: "pat-1", dueDate: "2026-12-25T14:30:00.000Z" }, "Asia/Vladivostok"), "2026-12-26");
		assert.equal(resolveOrderDueDate({ patientId: "pat-1", dueDate: "2026-12-25T20:30:00.000Z" }, "Europe/Samara"), "2026-12-26");
		assert.equal(resolveOrderDueDate({ patientId: "pat-1", dueDate: midnightUtcTs }, "America/New_York"), "2026-12-25");
		assert.equal(resolveOrderDueDate({ patientId: "pat-1", dueDate: "2026-12-25" }, "America/New_York"), "2026-12-25");
	});

	it("isLabOrderOverdueByClinicDate и isOrderOverdue учитывают календарный день клиники, а не UTC Date.now()", () => {
		const lateUtc = new Date("2026-12-25T22:30:00.000Z"); // 2026-12-26 01:30 MSK, 2026-12-25 17:30 NY
		const sameDayAfternoonMsk = new Date("2026-12-25T15:00:00.000Z"); // 2026-12-25 18:00 MSK

		assert.equal(
			isLabOrderOverdueByClinicDate({ dueDate: "2026-12-25", status: "in_progress" }, "Europe/Moscow", sameDayAfternoonMsk),
			false,
			"Наряд со сроком сегодня в 18:00 МСК не должен считаться просроченным",
		);
		assert.equal(
			isLabOrderOverdueByClinicDate({ dueDate: "2026-12-25", status: "in_progress" }, "Europe/Moscow", lateUtc),
			true,
		);
		assert.equal(
			isLabOrderOverdueByClinicDate({ dueDate: "2026-12-25", status: "in_progress" }, "America/New_York", lateUtc),
			false,
		);
		assert.equal(
			isLabOrderOverdueByClinicDate({ dueDate: "2026-12-20", status: "completed" }, "Europe/Moscow", lateUtc),
			false,
		);

		const entry: DentalLabOrderEntry = {
			id: "ord-1",
			patientName: "Пациент",
			doctorName: "Врач",
			teeth: [21],
			materialId: "zirconia_multilayer",
			shadeCode: "A2",
			stage: "in_production",
			labCostKopecks: 750000,
			patientPriceKopecks: 2400000,
			laboratoryName: "Лаб",
			createdAt: "2026-12-20",
			dueDate: "2026-12-25",
		};
		assert.equal(isOrderOverdue(entry, "Europe/Moscow", sameDayAfternoonMsk), false);
		assert.equal(isOrderOverdue(entry, "Europe/Moscow", lateUtc), true);
		assert.equal(isOrderOverdue(entry, "America/New_York", lateUtc), false);
		assert.equal(isOrderOverdue({ ...entry, stage: "in_clinic" }, "Europe/Moscow", lateUtc), false);
	});

	it("getLabApiBaseUrl не подставляет dev-сервер http://127.0.0.1:5173 вне браузерного origin", () => {
		const resolved = getLabApiBaseUrl();
		assert.equal(resolved, "");
		assert.equal(resolved.includes("127.0.0.1:5173"), false);
	});

	it("processPartialDeliveryAndRework не подставляет фантомный зуб 16 при пустом toothFdi", () => {
		const res = processPartialDeliveryAndRework({
			order: {
				id: "ord-partial-1",
				patientId: "pat-1",
				patientPriceKopecks: 4000000,
				labCostKopecks: 1200000,
			},
			readyTeeth: [21, 99],
			reworkTeeth: [22, "bad"],
			reworkReason: "Коррекция контакта",
			liabilityType: "lab_defect",
		});

		assert.deepEqual(res.deliveredOrder.selectedTeeth, [21]);
		assert.deepEqual(res.reworkOrder.selectedTeeth, [22]);
		assert.equal(res.deliveredOrder.patientPriceKopecks, 2000000);
		assert.equal(res.deliveredOrder.labCostKopecks, 600000);
		assert.equal(res.reworkOrder.patientPriceKopecks, 0);
		assert.equal(res.reworkOrder.labCostKopecks, 0);
		assert.equal(res.deliveredOrder.toothFdi, "21");
		assert.equal(res.deliveredOrder.clinicalNotes?.includes("16"), false);
	});

	it("createDentalLabOrder не подставляет фантомную клинику DENTE и выдуманную лабораторию", () => {
		const order = createDentalLabOrder({
			patientId: "pat-9",
			patientName: "Тестовый Пациент",
			doctorId: "doc-9",
			doctorName: "Д-р Соколова М. И.",
			workTypeId: "crown_zirconia",
			selectedTeeth: [26],
		});

		assert.equal(order.clinicName, "");
		assert.equal(order.labName, "");
		const html = generateDentalLabOrderA4PrintBlank(order);
		assert.equal(html.includes("Стоматологическая клиника DENTE"), false);
		assert.equal(html.includes("Центральная зуботехническая лаборатория"), false);
		assert.equal(html.includes("«»"), false);
	});

	it("getStratificationPreset не подставляет фантомный A2 при пустом оттенке", () => {
		assert.deepEqual(getStratificationPreset("", "natural"), {
			cervical: "",
			body: "",
			incisal: "",
		});
		assert.deepEqual(getStratificationPreset("   ", "monochrome"), {
			cervical: "",
			body: "",
			incisal: "",
		});
		assert.deepEqual(getStratificationPreset("A2", "natural"), {
			cervical: "A3",
			body: "A2",
			incisal: "A1",
		});
	});

	it("formatMobileDeadlineAndTimer не галлюцинирует время 14:00 и учитывает clinicTimezone", () => {
		const ref = new Date("2026-12-25T22:30:00.000Z"); // 2026-12-26 MSK, 2026-12-25 NY
		const msk = formatMobileDeadlineAndTimer(
			{ patientId: "p-1", dueDate: "2026-12-26", status: "in_progress" },
			"Europe/Moscow",
			ref,
		);
		assert.equal(msk.text, "Сдача: Сегодня");
		assert.equal(msk.text.includes("14:00"), false);

		const ny = formatMobileDeadlineAndTimer(
			{ patientId: "p-1", dueDate: "2026-12-26", status: "in_progress" },
			"America/New_York",
			ref,
		);
		assert.equal(ny.text, "Сдача: Завтра");
		assert.equal(ny.text.includes("14:00"), false);
	});

	it("calculateZtlWageFinancials не подставляет фантомные 24 000 ₽ / 7 500 ₽ при отсутствии цен", () => {
		const fin = calculateZtlWageFinancials({ unitsCount: 2 });
		assert.equal(fin.patientPriceKopecks, 0);
		assert.equal(fin.ztlCostKopecks, 0);
		assert.equal(fin.doctorWageKopecks, 0);
		assert.equal(fin.clinicMarginKopecks, 0);
		assert.equal(fin.isBalanced, true);
	});

	it("createDoctorClinicalOverride и createChiefDoctorOverride не подставляют фантомного актёра", () => {
		const docOv = createDoctorClinicalOverride("   ");
		const chiefOv = createChiefDoctorOverride("");
		assert.equal(docOv.doctorName, "");
		assert.equal(chiefOv.doctorName, "");
		assert.equal(docOv.authorized, true);
		assert.equal(chiefOv.authorized, true);
	});

	it("generateDentalLabOrderA4PrintBlank и exportDentalLabOrdersToCsv защищены от XSS и CSV Formula Injection", () => {
		const hostileOrder = createDentalLabOrder({
			patientId: "pat-sec",
			patientName: '=CMD|" /C calc"!A0 <script>alert(1)</script>',
			doctorId: "doc-sec",
			doctorName: "Д-р <b>Тест</b>",
			clinicName: "<img src=x onerror=alert(2)>",
			labName: "+1+1;Лаб",
			workTypeId: "crown_zirconia",
			selectedTeeth: [21],
		});

		const html = generateDentalLabOrderA4PrintBlank(hostileOrder);
		assert.equal(html.includes("<script>alert(1)</script>"), false);
		assert.equal(html.includes("<img src=x onerror=alert(2)>"), false);
		assert.ok(html.includes("&lt;script&gt;alert(1)&lt;/script&gt;"));
		assert.ok(html.includes("&lt;img src=x onerror=alert(2)&gt;"));

		const csv = exportDentalLabOrdersToCsv([hostileOrder]);
		assert.ok(csv.includes("'=CMD"), "CSV формулы должны нейтрализоваться через SSOT escapeCsvCell");
		assert.ok(csv.includes("'+1+1;Лаб"), "CSV значения с '+' и разделителем должны экранироваться");
	});
});
