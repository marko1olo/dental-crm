/**
 * apps/web/src/components/settings/__tests__/deepClinicalMigrationAndAudit.test.ts
 *
 * Unit tests for:
 * 1. Deep Clinical Settings: anesthetic dosage calculation and ICD-10 protocol templates.
 * 2. Migration Wizard: CSV/TSV parser, +7 phone normalization, auto-column mapping, and deduplication.
 * 3. Settings Audit Tab: staff audit row normalization, diff comparison, and multi-criteria filtering.
 */

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
	CLINICAL_V2_KEYS,
	DEFAULT_CLINICAL_AUTONOMY_SETTINGS,
	DEFAULT_ICD10_PROTOCOL_TEMPLATES,
	NETWORK_CLINIC_CLINICAL_PRESET,
	SOLO_DOCTOR_CLINICAL_PRESET,
	STANDARD_CLINIC_CLINICAL_PRESET,
	applyClinicalScalePreset,
	hydrateClinicalSettingsFromResolved,
	mapClinicalSettingsToBatchItems,
} from "../../../features/settings-onboarding/sections/clinical/clinicalSettingsPresets";
import {
	autoDetectColumnMappings,
	buildMigrationPreviewAndDeduplication,
	normalizeRussianPhone,
	parseCsvOrTsvText,
} from "../migrationModules/migrationWizardTypes";
import {
	filterStaffAuditRows,
	normalizeAuditRow,
} from "../auditModules/AuditLogFilterBar";

describe("Deep Clinical Settings Modules (PG18 Settings v2)", () => {
	it("enforces soft negative stock across all clinical presets (Mandate 8v)", () => {
		assert.strictEqual(SOLO_DOCTOR_CLINICAL_PRESET.allowSoftNegativeStock, true);
		assert.strictEqual(STANDARD_CLINIC_CLINICAL_PRESET.allowSoftNegativeStock, true);
		assert.strictEqual(NETWORK_CLINIC_CLINICAL_PRESET.allowSoftNegativeStock, true);
		assert.strictEqual(applyClinicalScalePreset("network").allowSoftNegativeStock, true);
	});

	it("maps and hydrates clinical settings cleanly to settings_v2 batch payload", () => {
		const items = mapClinicalSettingsToBatchItems(DEFAULT_CLINICAL_AUTONOMY_SETTINGS);
		assert.strictEqual(items.some((item) => item.key === CLINICAL_V2_KEYS.allowSoftNegativeStock), true);
		assert.strictEqual(items.some((item) => item.key === CLINICAL_V2_KEYS.autofillSoapNormalByDefault), true);

		const hydrated = hydrateClinicalSettingsFromResolved({
			[CLINICAL_V2_KEYS.maxDoctorDiscountPercent]: { value: 75 },
			[CLINICAL_V2_KEYS.requireThermalTests]: { value: true },
		});
		assert.strictEqual(hydrated.maxDoctorDiscountPercent, 75);
		assert.strictEqual(hydrated.requireThermalTests, true);
	});

	it("provides valid ICD-10 templates with warranty periods and physiological norm snippets", () => {
		assert.ok(DEFAULT_ICD10_PROTOCOL_TEMPLATES.length >= 4);
		const caries = DEFAULT_ICD10_PROTOCOL_TEMPLATES.find((t) => t.code === "K02.1");
		assert.notStrictEqual(caries, undefined);
		assert.ok(caries?.diagnosisTitle.includes("Кариес"));
		assert.ok(caries?.physiologicalNormSnippet);
		assert.strictEqual(caries?.defaultWarrantyMonths, 12);
	});
});

describe("Migration Wizard Parsing & Deduplication Modules", () => {
	it("normalizes Russian phone numbers in various formats to standard +7XXXXXXXXXX", () => {
		assert.deepStrictEqual(normalizeRussianPhone("8 (999) 123-45-67"), {
			normalized: "+79991234567",
			formatted: "+7 (999) 123-45-67",
			valid: true,
		});

		assert.deepStrictEqual(normalizeRussianPhone("+7 916 555 44 33"), {
			normalized: "+79165554433",
			formatted: "+7 (916) 555-44-33",
			valid: true,
		});

		assert.deepStrictEqual(normalizeRussianPhone("9031112233"), {
			normalized: "+79031112233",
			formatted: "+7 (903) 111-22-33",
			valid: true,
		});

		assert.deepStrictEqual(normalizeRussianPhone("12345"), {
			normalized: "+12345",
			formatted: "12345",
			valid: false,
		});
	});

	it("honestly parses CSV and TSV text with auto-detected delimiters and stripped BOM", () => {
		const csvData = `\uFEFFФИО;Телефон;Баланс;Последний визит
Иванов Иван Иванович;+7 (999) 111-22-33;1500;2026-03-15
Петров Петр Петрович;8 (916) 222-33-44;-500;2026-04-01`;

		const parsed = parseCsvOrTsvText(csvData);
		assert.strictEqual(parsed.delimiter, ";");
		assert.deepStrictEqual(parsed.headers, ["ФИО", "Телефон", "Баланс", "Последний визит"]);
		assert.strictEqual(parsed.rows.length, 2);
		assert.strictEqual(parsed.rows[0]?.[0], "Иванов Иван Иванович");
		assert.strictEqual(parsed.rows[1]?.[2], "-500");

		const tsvData = "Name\tPhone\tNote\nSmirnov\t+79001234567\tAllergy";
		const parsedTsv = parseCsvOrTsvText(tsvData);
		assert.strictEqual(parsedTsv.delimiter, "\t");
		assert.deepStrictEqual(parsedTsv.headers, ["Name", "Phone", "Note"]);
		assert.strictEqual(parsedTsv.rows.length, 1);
	});

	it("automatically detects column targets based on Russian and English keywords", () => {
		const headers = ["ФИО Пациента", "Мобильный телефон", "Текущий баланс", "Дата последнего приема", "Аллергии"];
		const mapping = autoDetectColumnMappings(headers);

		assert.strictEqual(mapping["ФИО Пациента"], "fullName");
		assert.strictEqual(mapping["Мобильный телефон"], "phone");
		assert.strictEqual(mapping["Текущий баланс"], "balance");
		assert.strictEqual(mapping["Дата последнего приема"], "lastVisitDate");
		assert.strictEqual(mapping["Аллергии"], "notes");
	});

	it("detects phone duplicates and calculates deduplication report accurately", () => {
		const headers = ["ФИО", "Телефон", "Баланс"];
		const mapping = autoDetectColumnMappings(headers);
		const rows = [
			["Сидорова Анна", "+7 (999) 111-22-33", "2000"],
			["Сидорова А. В.", "8 (999) 111-22-33", "500"], // duplicate phone
			["Козлов Игорь", "+7 (905) 999-88-77", "-1500"], // debt
			["", "+7 (911) 222-33-44", "0"], // invalid no name
		];

		const result = buildMigrationPreviewAndDeduplication(rows, headers, mapping);
		assert.strictEqual(result.records.length, 4);
		assert.strictEqual(result.report.totalRows, 4);
		assert.strictEqual(result.report.readyCount, 2);
		assert.strictEqual(result.report.duplicateCount, 1);
		assert.strictEqual(result.report.invalidCount, 1);
		assert.strictEqual(result.report.totalPositiveBalanceRub, 2000);
		assert.strictEqual(result.report.totalDebtBalanceRub, 1500);

		assert.strictEqual(result.records[1]?.isDuplicatePhone, true);
		assert.strictEqual(result.records[1]?.duplicateOfRowIndex, 1);
		assert.strictEqual(result.records[3]?.validationStatus, "invalid");
	});
});

describe("Audit Journal Filtering & Normalization Modules", () => {
	const rawRecords = [
		{
			id: "evt-1",
			actionType: "appointment_delete",
			actorName: "Доктор Смирнов",
			actorRole: "doctor",
			createdAt: "2026-10-10T10:00:00Z",
			details: {
				reason: "Пациент отказался от приёма",
				ipAddress: "192.168.1.101",
				oldState: { appointmentId: "app-100", status: "booked" },
				newState: { appointmentId: "app-100", status: "deleted" },
			},
		},
		{
			id: "evt-2",
			actionType: "discount_apply",
			actorName: "Администратор Елена",
			actorRole: "admin",
			createdAt: "2026-10-10T11:00:00Z",
			details: {
				discountPercent: 15,
				amountKopecks: 450000,
				reason: "Скидка пенсионеру",
			},
		},
		{
			id: "evt-3",
			actionType: "payment_refund",
			actorName: "Кассир Ольга",
			actorRole: "cashier",
			createdAt: "2026-10-10T12:00:00Z",
			details: {
				amountKopecks: 1200000,
				reason: "Возврат чека по эквайрингу",
			},
		},
	];

	it("normalizes raw audit events into structured StaffAuditRow format with diffs", () => {
		const normalized = rawRecords.map(normalizeAuditRow);
		assert.strictEqual(normalized[0]?.actionType, "appointment_delete");
		assert.strictEqual(normalized[0]?.actorName, "Доктор Смирнов");
		assert.strictEqual(normalized[0]?.ipAddress, "192.168.1.101");
		assert.deepStrictEqual(normalized[0]?.oldState, { appointmentId: "app-100", status: "booked" });
		assert.deepStrictEqual(normalized[0]?.newState, { appointmentId: "app-100", status: "deleted" });

		assert.strictEqual(normalized[1]?.discountPercent, 15);
		assert.strictEqual(normalized[2]?.amountKopecks, 1200000);
	});

	it("filters audit rows by operation type and search query correctly", () => {
		const rows = rawRecords.map(normalizeAuditRow);

		// Filter by operation type: appointment_delete
		const deleteOps = filterStaffAuditRows(rows, {
			searchQuery: "",
			actionCategory: "all",
			operationFilter: "appointment_delete",
		});
		assert.strictEqual(deleteOps.length, 1);
		assert.strictEqual(deleteOps[0]?.id, "evt-1");

		// Filter by search query
		const searchRefund = filterStaffAuditRows(rows, {
			searchQuery: "эквайринг",
			actionCategory: "all",
		});
		assert.strictEqual(searchRefund.length, 1);
		assert.strictEqual(searchRefund[0]?.id, "evt-3");

		// Filter by actor
		const adminOps = filterStaffAuditRows(rows, {
			searchQuery: "",
			actionCategory: "all",
			actorFilter: "Администратор Елена",
		});
		assert.strictEqual(adminOps.length, 1);
		assert.strictEqual(adminOps[0]?.id, "evt-2");
	});
});
