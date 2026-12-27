/**
 * ============================================================================
 * SANPIN AUTOCLAVE JOURNAL & EQUIPMENT DOSSIER TEST SUITE (POST-DDL-0357)
 * Verifies live autoclave records, equipment fleet rendering, XSS escaping,
 * statutory empty states, and absence of dropped simulator journals/brands.
 * ============================================================================
 */

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
	exportSanpinConsolidatedArchiveToCsv,
	generateSanpinConsolidatedInspectionHtml,
	type AutoclaveCycleRecord,
	type ConsolidatedSanpinJournalData,
} from "@dental/shared";

describe("SanPiN Autoclave Journal & Equipment Dossier (post-DDL-0357)", () => {
	const mockClinicLegal = {
		name: "ООО Стоматология ДЕНТЕ",
		licenseNumber: "ЛО-77-01-018920",
		address: "г. Москва, ул. Клиническая, д. 10",
		chiefDoctor: "Иванов И.И.",
		headNurse: "Петрова А.В.",
		ogrn: "1027700123456",
		inn: "7701234567",
		volumeNumber: 1,
	};

	const baseFleet: NonNullable<ConsolidatedSanpinJournalData["sterilizerEquipments"]> = [
		{
			id: "ster-01",
			name: "Паровой стерилизатор №1",
			brandModel: "Класс B, 22 л",
			serialNumber: "SN-2026-AUT-001",
			deviceType: "steam_autoclave",
			deviceClass: "B",
			chamberVolumeLiters: 22,
			locationRoom: "Стерилизационная",
			verificationExpiryDate: "2026-12-10",
			status: "active",
		},
	];

	describe("1. Empty State Handling (Zero Fake Mocks & Zero Dropped Simulator Sections)", () => {
		it("renders empty cycle notice and sterilizer fleet without dropped simulator registers or brands", () => {
			const emptyData: ConsolidatedSanpinJournalData = {
				clinicInfo: mockClinicLegal,
				periodLabelRu: "с 01.09.2026 по 04.09.2026",
				totalPagesCount: 3,
				form257Records: [],
				sterilizerEquipments: baseFleet,
			};

			const html = generateSanpinConsolidatedInspectionHtml(emptyData);

			// Real clinic legal info and period
			assert.ok(html.includes("ООО Стоматология ДЕНТЕ"));
			assert.ok(html.includes("ЛО-77-01-018920"));
			assert.ok(html.includes("с 01.09.2026 по 04.09.2026"));

			// Real sterilizer fleet rendered even when logs are empty
			assert.ok(html.includes("Паровой стерилизатор №1"));
			assert.ok(html.includes("SN-2026-AUT-001"));
			assert.ok(html.includes("Стерилизационная"));
			assert.ok(html.includes("В работе"));

			// Empty autoclave cycles notice
			assert.ok(html.includes("Записи циклов за период отсутствуют"));

			// Zero hardcoded mock IDs, brands, or dropped DDL-0357 simulator journals
			for (const forbidden of [
				"PSO-20260822-0101",
				"F257-20260822-01",
				"clean-01",
				"temp-01",
				"Melag",
				"Дезар",
				"ЦСО",
				"предстерилизационной очистки",
				"бактерицидн",
				"генеральных уборок",
				"температурного режима",
			]) {
				assert.equal(
					html.toLowerCase().includes(forbidden.toLowerCase()),
					false,
					`HTML must not emit "${forbidden}" after DDL 0357`,
				);
			}
		});

		it("exports empty autoclave notice and sterilizer fleet to UTF-8 BOM CSV without simulator sections", () => {
			const emptyData: ConsolidatedSanpinJournalData = {
				clinicInfo: mockClinicLegal,
				periodLabelRu: "с 01.09.2026 по 04.09.2026",
				totalPagesCount: 3,
				form257Records: [],
				sterilizerEquipments: baseFleet,
			};

			const csv = exportSanpinConsolidatedArchiveToCsv(emptyData);

			assert.ok(csv.startsWith("\uFEFF"));
			assert.ok(csv.includes("Журнал автоклавирования и оборудования стерилизации"));
			assert.ok(csv.includes("Паровой стерилизатор №1"));
			assert.ok(csv.includes("SN-2026-AUT-001"));
			assert.ok(csv.includes("Записи циклов стерилизации отсутствуют"));

			for (const forbidden of [
				"PSO-20260822-0101",
				"F257-20260822-01",
				"Дезар",
				"БАКТЕРИЦИД",
				"ГЕНЕРАЛЬНЫХ УБОРОК",
				"ПРЕДСТЕРИЛИЗАЦИОННОЙ",
				"ТЕМПЕРАТУРНОГО РЕЖИМА",
			]) {
				assert.equal(csv.includes(forbidden), false, `CSV must not emit "${forbidden}" after DDL 0357`);
			}
		});
	});

	describe("2. Populated Autoclave Cycles & XSS Safety", () => {
		it("renders passed and rejected autoclave cycles and escapes untrusted payloads in HTML", () => {
			const records: AutoclaveCycleRecord[] = [
				{
					id: "cyc-pass-1",
					date: "2026-09-02",
					cycleNumber: 1,
					sterilizerId: "ster-01",
					sterilizerCode: "АВТ-1",
					sterilizerBrandModel: "Класс B, 22 л",
					sterilizerSerialNumber: "SN-2026-AUT-001",
					regimeId: "steam_134_5min",
					regimeNameRu: "134°C / 5 мин",
					targetTemperatureCelsius: 134,
					targetPressureBar: 2.1,
					targetExposureMinutes: 5,
					actualTemperatureCelsius: 135,
					actualPressureBar: 2.1,
					actualExposureMinutes: 5,
					itemsDescriptionRu: "Наборы терапевтические",
					packsCount: 12,
					packagingType: "kraft_pouch",
					packagingNameRu: "Крафт-пакет",
					shelfLifeDays: 50,
					chamberPoints: [],
					areAllPointsPassed: true,
					chemicalIndicatorNameRu: "Химический индикатор класса 4",
					isCyclePassed: true,
					status: "sterile_passed",
					operatorStaffFullName: "Петрова А.В.",
					operatorStaffPosition: "Старшая медсестра",
					isHeadNurseVerified: true,
					digitalStampHash: "abc123",
					createdAt: "2026-09-02T08:00:00Z",
				},
				{
					id: "cyc-fail-2",
					date: "2026-09-02",
					cycleNumber: 2,
					sterilizerId: "ster-01",
					sterilizerCode: "АВТ-1",
					sterilizerBrandModel: "Класс B, 22 л",
					sterilizerSerialNumber: "SN-2026-AUT-001",
					regimeId: "steam_134_5min",
					regimeNameRu: "134°C / 5 мин",
					targetTemperatureCelsius: 134,
					targetPressureBar: 2.1,
					targetExposureMinutes: 5,
					actualTemperatureCelsius: 129,
					actualPressureBar: 1.7,
					actualExposureMinutes: 3,
					itemsDescriptionRu: "<script>alert(1)</script> Наборы хирургические",
					packsCount: 4,
					packagingType: "kraft_pouch",
					packagingNameRu: "Крафт-пакет",
					shelfLifeDays: 50,
					chamberPoints: [],
					areAllPointsPassed: false,
					chemicalIndicatorNameRu: "Химический индикатор класса 4",
					isCyclePassed: false,
					status: "rejected_defect",
					rejectionReason: "Недогрев камеры",
					operatorStaffFullName: "Петрова А.В.",
					operatorStaffPosition: "Старшая медсестра",
					isHeadNurseVerified: false,
					digitalStampHash: "def456",
					createdAt: "2026-09-02T11:00:00Z",
				},
			];

			const data: ConsolidatedSanpinJournalData = {
				clinicInfo: mockClinicLegal,
				dateRange: { from: "2026-09-01", to: "2026-09-04" },
				form257Records: records,
				sterilizerEquipments: baseFleet,
			};

			const html = generateSanpinConsolidatedInspectionHtml(data);
			assert.ok(html.includes("с 2026-09-01 по 2026-09-04"));
			assert.ok(html.includes("Наборы терапевтические"));
			assert.ok(html.includes("Пройден"));
			assert.ok(html.includes("Брак"));
			assert.ok(html.includes("Недогрев камеры"));
			assert.equal(html.includes("<script>alert(1)</script>"), false);
			assert.ok(html.includes("&lt;script&gt;alert(1)&lt;/script&gt;"));

			const csv = exportSanpinConsolidatedArchiveToCsv(data);
			assert.ok(csv.includes("Пройден"));
			assert.ok(csv.includes("Брак"));
			assert.ok(csv.includes("Недогрев камеры"));
			assert.equal(csv.includes("Записи циклов стерилизации отсутствуют"), false);
		});
	});
});
