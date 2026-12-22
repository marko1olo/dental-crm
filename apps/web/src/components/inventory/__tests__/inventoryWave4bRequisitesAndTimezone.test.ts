import { afterEach, describe, it } from "node:test";
import assert from "node:assert/strict";
import { rublesToKopecks } from "@dental/shared";
import { useAppStore } from "../../../store/appStore.js";
import { enableDemoShowcaseMode, setRuntimeDemoMode } from "../../../utils/demoModeEngine.js";
import {
	calculateDaysUntilExpiration,
	calculateFefoStatus,
	CANONICAL_DENTAL_SUPPLIERS,
	createDraftAcceptanceWaybill,
	createSampleDentalWaybill,
	generateAcceptanceWaybillHtml,
	getCanonicalDentalSuppliers,
} from "../acceptanceWaybillsEngine.js";
import { generateAuditWriteoffActFromInventory } from "../audit/warehouseAuditValidation.js";
import type { WarehouseInventoryAuditDocument } from "../audit/warehouseAuditTypes.js";
import {
	generateInventoryAuditStatementHtml,
	generateInventoryDiscrepancyStatementHtml,
	generateWarehouseWriteoffActHtml,
} from "../warehouseInventoryPrintForms.js";
import { getInventoryClinicTodayYmd, shiftInventoryCalendarDay } from "../clinicDateHelpers.js";
import { executeShiftCloseClassBWasteDisposal } from "../deductionModules/classBWasteExecution.js";
import { createSupplierPurchaseOrderFromLines } from "../inventorySupplierOrders.js";
import { handlePackageWriteOff } from "../packageWriteoff/packageWriteoffExecution.js";
import { generateDisposalActHtml } from "../writeoff/printForms/printDisposalAct.js";
import { generateMaterialWaybillHtml } from "../writeoff/printForms/printMaterialWaybill.js";
import { generateMaterialWriteoffActHtml } from "../writeoff/printForms/printMaterialWriteoffAct.js";
import { createQuickVisitWriteoffDocument } from "../writeoff/clinicalWriteoffQuickDocuments.js";

const initialStoreState = useAppStore.getState();

afterEach(() => {
	setRuntimeDemoMode(null);
	useAppStore.setState(initialStoreState, true);
});

describe("Wave 4B: Inventory print requisites integrity & clinic timezone", () => {
	it("не подставляет выдуманный ИНН 7701987654 и шаблонное название на накладной без реквизитов", () => {
		setRuntimeDemoMode(false);
		const waybill = createSampleDentalWaybill();
		const html = generateAcceptanceWaybillHtml(waybill);

		assert.ok(!html.includes("7701987654"), "Печать не должна содержать фейковый ИНН 7701987654");
		assert.ok(!html.includes("770101001"), "Печать не должна содержать фейковый КПП 770101001");
		assert.ok(!html.includes("Стоматологическая клиника DENTE"));
		assert.ok(html.includes("___________ (не указан)"));
		assert.ok(html.includes("Наименование клиники не указано"));
	});

	it("подставляет реальные реквизиты клиники из store и экранирует HTML в печати", () => {
		setRuntimeDemoMode(false);
		useAppStore.setState({
			clinicProfileDraft: {
				organizationId: "11111111-1111-4111-8111-111111111111",
				clinicName: "Улыбка Твери",
				legalName: 'ИП Сидоркина <script>alert(1)</script>',
				inn: "695001234567",
				kpp: "",
				ogrn: "320695200012345",
				address: "г. Тверь, ул. Советская, д. 12",
				phone: "+7 (4822) 11-22-33",
				timezone: "Europe/Moscow",
				updatedAt: "2026-12-20T10:00:00.000Z",
			},
		});

		const waybill = {
			...createSampleDentalWaybill(),
			supplier: {
				id: "sup-1",
				name: 'ООО "МедСнаб" <b>XSS</b>',
				inn: "7709998877",
				isPreferred: false,
			},
		};
		const html = generateAcceptanceWaybillHtml(waybill);

		assert.ok(!html.includes("7701987654"));
		assert.ok(!html.includes("<script>alert(1)</script>"));
		assert.ok(html.includes("695001234567"));
		assert.ok(html.includes("320695200012345"));
		assert.ok(html.includes("г. Тверь, ул. Советская, д. 12"));
		assert.ok(html.includes("+7 (4822) 11-22-33"));
		assert.ok(html.includes("&lt;script&gt;alert(1)&lt;/script&gt;"));
		assert.ok(html.includes("&lt;b&gt;XSS&lt;/b&gt;"));
	});

	it("не подставляет фейковые реквизиты 7704456789/DENTE в печатные формы списания вне демо-режима", () => {
		setRuntimeDemoMode(false);
		const doc = createQuickVisitWriteoffDocument({
			doctorFullName: "Колесова Е.А.",
			procedureCode: "C01",
			procedureName: "Лечение кариеса",
			visitType: "therapy",
		});

		for (const html of [
			generateMaterialWriteoffActHtml(doc),
			generateMaterialWaybillHtml(doc),
			generateDisposalActHtml(doc),
		]) {
			assert.ok(!html.includes("7704456789"));
			assert.ok(!html.includes("770401001"));
			assert.ok(!html.includes("Стоматологическая клиника DENTE"));
			assert.ok(!html.includes("Стоматологическая клиника ДЕНТЕ"));
		}
	});

	it("изолирует демо-поставщиков и фейковый ИНН 7701234567/7700000000 вне демо-режима", () => {
		setRuntimeDemoMode(false);
		assert.deepEqual(getCanonicalDentalSuppliers(), []);
		assert.equal(CANONICAL_DENTAL_SUPPLIERS.length, 0);

		const prodDraft = createDraftAcceptanceWaybill();
		assert.equal(prodDraft.supplier.inn, "");
		assert.equal(prodDraft.supplier.name, "");

		enableDemoShowcaseMode();
		assert.ok(getCanonicalDentalSuppliers().length >= 5);
		assert.equal(getCanonicalDentalSuppliers()[0]?.inn, "7701234567");
	});

	it("корректно вычисляет дату и FEFO-статус на границе года в UTC, Europe/Moscow и Asia/Vladivostok", () => {
		const dec31LateUtc = "2026-12-31T21:30:00.000Z";
		const dec31AfternoonUtc = "2026-12-31T16:30:00.000Z";

		assert.equal(getInventoryClinicTodayYmd("UTC", dec31LateUtc), "2026-12-31");
		assert.equal(getInventoryClinicTodayYmd("Europe/Moscow", dec31LateUtc), "2027-01-01");
		assert.equal(getInventoryClinicTodayYmd("Asia/Vladivostok", dec31LateUtc), "2027-01-01");

		assert.equal(getInventoryClinicTodayYmd("Europe/Moscow", dec31AfternoonUtc), "2026-12-31");
		assert.equal(getInventoryClinicTodayYmd("Asia/Vladivostok", dec31AfternoonUtc), "2027-01-01");
		assert.equal(shiftInventoryCalendarDay("2026-12-31", 1), "2027-01-01");

		// Партия со сроком до 2027-01-01:
		// В 2026-12-31T21:30Z в Москве и Владивостоке уже 2027-01-01 (0 дней -> expired), в UTC ещё 1 день (critical).
		assert.equal(calculateDaysUntilExpiration("2027-01-01", dec31LateUtc, "UTC"), 1);
		assert.equal(calculateFefoStatus("2027-01-01", dec31LateUtc, "UTC").fefoStatus, "critical");

		assert.equal(calculateDaysUntilExpiration("2027-01-01", dec31LateUtc, "Europe/Moscow"), 0);
		assert.equal(calculateFefoStatus("2027-01-01", dec31LateUtc, "Europe/Moscow").fefoStatus, "expired");

		// В 2026-12-31T16:30Z во Владивостоке (+10) уже 2027-01-01, а в Москве (+3) ещё 2026-12-31:
		assert.equal(calculateDaysUntilExpiration("2027-01-01", dec31AfternoonUtc, "Asia/Vladivostok"), 0);
		assert.equal(calculateDaysUntilExpiration("2027-01-01", dec31AfternoonUtc, "Europe/Moscow"), 1);
	});

	it("уважает таймзону клиники при закрытии смены класса Б, пакетном списании, заказе поставщику и акте инвентаризации", async () => {
		const dec31Late = new Date("2026-12-31T21:30:00.000Z");
		const dec31Afternoon = new Date("2026-12-31T16:30:00.000Z");

		const wasteMsk = await executeShiftCloseClassBWasteDisposal({
			clinicTimezone: "Europe/Moscow",
			now: dec31Late,
			responsibleStaffName: "Иванова И.И.",
			accumulatedCarpulesCount: 4,
			accumulatedNeedlesCount: 4,
		});
		assert.equal(wasteMsk.actDate, "2027-01-01");
		assert.ok(wasteMsk.actNumber.includes("20270101"));

		const wasteUtc = await executeShiftCloseClassBWasteDisposal({
			clinicTimezone: "UTC",
			now: dec31Late,
			responsibleStaffName: "Иванова И.И.",
			accumulatedCarpulesCount: 4,
			accumulatedNeedlesCount: 4,
		});
		assert.equal(wasteUtc.actDate, "2026-12-31");

		const pkgVladivostok = await handlePackageWriteOff({
			packageId: "PKG-CARIES",
			clinicTimezone: "Asia/Vladivostok",
			now: dec31Afternoon,
			allowSoftOverdraft: true,
		});
		assert.equal(pkgVladivostok.success, true);
		assert.ok(pkgVladivostok.actNumber.includes("20270101"));

		const pkgMoscow = await handlePackageWriteOff({
			packageId: "PKG-CARIES",
			clinicTimezone: "Europe/Moscow",
			now: dec31Afternoon,
			allowSoftOverdraft: true,
		});
		assert.equal(pkgMoscow.success, true);
		assert.ok(pkgMoscow.actNumber.includes("20261231"));

		const order = createSupplierPurchaseOrderFromLines(
			[
				{
					inventoryItemId: "item-1",
					sku: "SKU-1",
					name: "Перчатки смотровые",
					category: "Расходные",
					unit: "упак",
					standardQuantity: 2,
					actualQuantity: 2,
					unitCostKopecks: rublesToKopecks(500),
					currentStockBefore: 1,
					remainingStockAfter: -1,
					criticalThreshold: 3,
					overdraftWarning: true,
				},
			],
			"ИП Сидоркина О.В.",
			2,
			{ clinicTimezone: "Europe/Moscow", now: dec31Late },
		);
		assert.ok(order);
		assert.equal(order.orderDate, "2027-01-01");
		assert.equal(order.orderNumber, "ПО-20270101-001");

		const emptyDateAuditDoc: WarehouseInventoryAuditDocument = {
			id: "audit-1",
			documentNumber: "АКТ-ИНВ-1",
			orderNumber: "",
			orderDate: "2026-12-31",
			auditStartDate: "2026-12-31",
			auditEndDate: "2026-12-31",
			auditDate: "",
			branchId: "br-1",
			branchNameRu: "Клиника",
			warehouseNameRu: "Склад",
			molFullName: "Смирнова А.В.",
			molPosition: "Старшая медсестра",
			status: "reconciliation",
			commission: [],
			items: [],
			organizationNameRu: "ИП Сидоркина О.В.",
			organizationOkpo: "",
			organizationInn: "695001234567",
		};
		const writeoffAct = generateAuditWriteoffActFromInventory(
			emptyDateAuditDoc,
			undefined,
			"Asia/Vladivostok",
		);
		assert.equal(writeoffAct.actDate, getInventoryClinicTodayYmd("Asia/Vladivostok"));
	});

	it("экранирует XSS и форматирует ISO-даты в таймзоне клиники во всех формах инвентаризации и накладных", () => {
		setRuntimeDemoMode(false);
		useAppStore.setState({
			clinicProfileDraft: {
				organizationId: "11111111-1111-4111-8111-111111111111",
				clinicName: "Улыбка",
				legalName: 'ООО <script>alert(1)</script>',
				inn: "695001234567",
				kpp: "",
				ogrn: "",
				address: "",
				phone: "",
				timezone: "Europe/Moscow",
				updatedAt: "2026-12-20T10:00:00.000Z",
			},
		});

		const xssScript = '"><script>alert(1)</script>';
		const xssImg = '<img src=x onerror=alert(1)>';
		const auditDoc: WarehouseInventoryAuditDocument = {
			id: "audit-xss",
			documentNumber: `DOC-${xssScript}`,
			orderNumber: `ORD-${xssImg}`,
			orderDate: "2026-12-31T21:30:00.000Z",
			auditStartDate: "2026-12-31",
			auditEndDate: "2026-12-31",
			auditDate: "2026-12-31T21:30:00.000Z",
			branchId: "br-xss",
			branchNameRu: `Филиал ${xssImg}`,
			warehouseNameRu: `Склад ${xssScript}`,
			molFullName: `Смирнова ${xssScript}`,
			molPosition: `МОЛ ${xssImg}`,
			status: "reconciliation",
			commission: [],
			items: [
				{
					itemId: "item-xss",
					sku: `SKU-${xssScript}`,
					nameRu: `Материал ${xssImg}`,
					category: "Расходные",
					unitRu: `шт${xssScript}`,
					okeiCode: "796",
					batchNumber: `LOT-${xssImg}`,
					expiryDate: "2026-12-31T21:30:00.000Z",
					bookQuantity: 5,
					actualQuantity: 3,
					unitCostKopecks: rublesToKopecks(100),
					discrepancyType: "shortage",
					discrepancyQuantity: -2,
					bookTotalKopecks: rublesToKopecks(500),
					actualTotalKopecks: rublesToKopecks(300),
					discrepancyCostKopecks: rublesToKopecks(-200),
					fefoStatus: "expired",
					daysUntilExpiration: 0,
					isWriteoffRequired: true,
				},
			],
			organizationNameRu: "",
			organizationInn: `INN-${xssScript}`,
		};

		const writeoffAct = {
			...generateAuditWriteoffActFromInventory(auditDoc, `Причина ${xssScript}`, "Europe/Moscow"),
			items: [
				{
					itemId: "item-xss",
					sku: `SKU-${xssScript}`,
					nameRu: `Материал ${xssImg}`,
					unitRu: `шт${xssScript}`,
					okeiCode: "796",
					batchNumber: `LOT-${xssImg}`,
					expiryDate: "2026-12-31T21:30:00.000Z",
					quantity: 2,
					unitCostKopecks: rublesToKopecks(100),
					totalCostKopecks: rublesToKopecks(200),
					totalCostRubles: 200,
					defectDescriptionRu: `Брак ${xssImg}`,
				},
			],
		};

		const quickDoc = {
			...createQuickVisitWriteoffDocument({
				doctorFullName: `Врач ${xssScript}`,
				doctorSpecialty: `Спец ${xssImg}`,
				cabinetNameRu: `Кабинет ${xssScript}`,
				patientName: `Пациент ${xssImg}`,
				actDate: "2026-12-31T21:30:00.000Z",
				notes: `Заметка ${xssScript}`,
			}),
			actNumber: `АКТ-${xssScript}`,
			lines: createQuickVisitWriteoffDocument().lines.slice(0, 1).map((line) => ({
				...line,
				nameRu: `Пломба ${xssImg}`,
				sku: `SKU-${xssScript}`,
				unit: "шт",
				lotNumber: `LOT-${xssImg}`,
				serialNumber: `SN-${xssScript}`,
				expirationDate: "2026-12-31T21:30:00.000Z",
				discrepancyNotes: `Причина ${xssScript}`,
			})),
		};

		for (const html of [
			generateWarehouseWriteoffActHtml(writeoffAct),
			generateInventoryAuditStatementHtml(auditDoc),
			generateInventoryDiscrepancyStatementHtml(auditDoc),
		]) {
			assert.ok(!html.includes(xssScript), "raw \"><script> leaked in inventory audit print HTML");
			assert.ok(!html.includes(xssImg), "raw <img onerror> leaked in inventory audit print HTML");
			assert.ok(html.includes("&quot;&gt;&lt;script&gt;alert(1)&lt;/script&gt;"));
			assert.ok(html.includes("&lt;img src=x onerror=alert(1)&gt;"));
			assert.ok(html.includes("01.01.2027"), "ISO timestamp must format in clinic timezone Europe/Moscow");
			assert.ok(!html.includes("Стоматологическая клиника DENTE"));
			assert.ok(!html.includes("ООО «ДЕНТЕ»"));
			assert.ok(html.includes("Наименование клиники не указано"));
		}

		for (const html of [
			generateMaterialWaybillHtml(quickDoc),
			generateMaterialWriteoffActHtml(quickDoc),
			generateDisposalActHtml(quickDoc),
		]) {
			assert.ok(!html.includes(xssScript), "raw \"><script> leaked in writeoff print HTML");
			assert.ok(!html.includes(xssImg), "raw <img onerror> leaked in writeoff print HTML");
			assert.ok(html.includes("&quot;&gt;&lt;script&gt;alert(1)&lt;/script&gt;"));
			assert.ok(html.includes("&lt;img src=x onerror=alert(1)&gt;"));
			assert.ok(html.includes("01.01.2027"), "ISO timestamp must format in clinic timezone Europe/Moscow");
			assert.ok(!html.includes("ООО «ДЕНТЕ»"));
		}
	});
});
