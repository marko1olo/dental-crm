/**
 * securityRbac.test.ts — Тесты гранулярной ролевой матрицы RBAC, 152-ФЗ маскирования и сдельной мотивации врача.
 */

import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
	GRANULAR_STAFF_ROLES,
	type GranularStaffRole,
	ROLE_REGISTRY,
	ROLE_METADATA_REGISTRY,
	GRANULAR_ROLE_MATRIX,
	normalizeStaffRole,
	normalizeStaffRoleToCanonical,
	hasPermission,
	canViewFinancialReports,
	canViewAllDoctorPayrolls,
	canViewOwnPayroll,
	canAccessFullPatientPii,
	canSignMedicalRecords,
	canManageStaffAuthority,
	canViewManagementNotes,
	canEditManagementNotes,
	getAccessLevelBadge,
	normalizeStaffRoleStrict,
	maskRussianPhone,
	maskRussianPassport,
	maskRussianSnils,
	maskRussianOmsPolicy,
	maskEmailAddress,
	maskResidentialAddress,
	formatInitialsOnly,
	sanitizePatientRecordForViewer,
	calculateExactPercentageKopecks,
	calculateDoctorPieceRatePayout,
	formatKopecksToRublesDisplay,
	parseRublesToKopecks,
} from "../security/index.js";

describe("Enterprise RBAC & Granular Access Matrix", () => {
	it("contains all canonical clinical and administrative roles", () => {
		assert.strictEqual(GRANULAR_STAFF_ROLES.length, 12);
		const expectedRoles: GranularStaffRole[] = [
			"owner",
			"head_doctor",
			"doctor",
			"assistant",
			"senior_nurse",
			"senior_admin",
			"registrar",
			"accountant",
			"curator",
			"call_center_operator",
			"marketer",
			"dental_technician",
		];
		for (const r of expectedRoles) {
			assert.ok(GRANULAR_STAFF_ROLES.includes(r), `Role ${r} must be in GRANULAR_STAFF_ROLES`);
			assert.ok(ROLE_METADATA_REGISTRY[r], `Role ${r} must have metadata`);
			assert.strictEqual(ROLE_METADATA_REGISTRY[r].title, ROLE_REGISTRY[r].labelRu);
			assert.strictEqual(ROLE_METADATA_REGISTRY[r].shortTitle, ROLE_REGISTRY[r].shortLabelRu);
			assert.strictEqual(ROLE_METADATA_REGISTRY[r].category, ROLE_REGISTRY[r].category);
			assert.ok(GRANULAR_ROLE_MATRIX[r], `Role ${r} must have permission matrix`);
		}
	});

	it("normalizes legacy and alias role strings properly", () => {
		assert.strictEqual(normalizeStaffRole("owner"), "owner");
		assert.strictEqual(normalizeStaffRole("Director"), "owner");
		assert.strictEqual(normalizeStaffRole("admin"), null);
		assert.strictEqual(normalizeStaffRole("system_admin"), null);
		assert.strictEqual(normalizeStaffRole("head_doctor"), "head_doctor");
		assert.strictEqual(normalizeStaffRole("chief_medical_officer"), "head_doctor");
		assert.strictEqual(normalizeStaffRole("doctor"), "doctor");
		assert.strictEqual(normalizeStaffRole("therapist"), "doctor");
		assert.strictEqual(normalizeStaffRole("radiologist"), "doctor");
		assert.strictEqual(normalizeStaffRole("dentist"), "doctor");
		assert.strictEqual(normalizeStaffRole("assistant"), "assistant");
		assert.strictEqual(normalizeStaffRole("senior_nurse"), "senior_nurse");
		assert.strictEqual(normalizeStaffRole("nurse"), "senior_nurse");
		assert.strictEqual(normalizeStaffRole("senior_admin"), "senior_admin");
		assert.strictEqual(normalizeStaffRole("manager"), "senior_admin");
		assert.strictEqual(normalizeStaffRole("registrar"), "registrar");
		assert.strictEqual(normalizeStaffRole("administrator"), "registrar");
		assert.strictEqual(normalizeStaffRole("accountant"), "accountant");
		assert.strictEqual(normalizeStaffRole("financier"), "accountant");
		assert.strictEqual(normalizeStaffRole("curator"), "curator");
		assert.strictEqual(normalizeStaffRole("treatment_coordinator"), "curator");
		assert.strictEqual(normalizeStaffRole("call_center_operator"), "call_center_operator");
		assert.strictEqual(normalizeStaffRole("network_callcenter"), "call_center_operator");
		assert.strictEqual(normalizeStaffRole("marketer"), "marketer");
		assert.strictEqual(normalizeStaffRole("dental_technician"), "dental_technician");
		assert.strictEqual(normalizeStaffRole("lab_technician"), "dental_technician");
		/*
		 * Fail-closed: ни normalizeStaffRole, ни normalizeStaffRoleStrict больше
		 * не маппят незнакомую/пустую роль на registrar (с полным ПДн-доступом)
		 * и не повышают admin/system_admin/chief/sanitary до owner или assistant.
		 */
		assert.strictEqual(normalizeStaffRole("unknown_role"), null);
		assert.strictEqual(normalizeStaffRole(""), null);
		assert.strictEqual(normalizeStaffRole(null), null);
		assert.strictEqual(normalizeStaffRole("superadmin"), null);
		assert.strictEqual(normalizeStaffRole("chief"), null);
		assert.strictEqual(normalizeStaffRole("sanitary"), null);
		assert.strictEqual(normalizeStaffRole("chief_doctor"), "head_doctor");
		assert.strictEqual(normalizeStaffRole("nurse"), "senior_nurse");
		assert.strictEqual(normalizeStaffRoleStrict("unknown_role"), null);
		assert.strictEqual(normalizeStaffRoleStrict("admin"), null);
		assert.strictEqual(normalizeStaffRoleStrict("owner"), "owner");
		assert.strictEqual(normalizeStaffRoleStrict(null), null);
		assert.strictEqual(normalizeStaffRoleStrict(""), null);
		assert.strictEqual(normalizeStaffRoleToCanonical("admin"), "unknown");
		assert.strictEqual(normalizeStaffRoleToCanonical("system_admin"), "unknown");
		assert.strictEqual(normalizeStaffRoleToCanonical("chief"), "unknown");
		assert.strictEqual(normalizeStaffRoleToCanonical("sanitary"), "unknown");
		assert.strictEqual(normalizeStaffRoleToCanonical("director"), "owner");
	});

	it("S14-3: unknown role gets NO PII access (fail-closed, not registrar)", () => {
		// Прежде unknown_role нормализовался в registrar, чья строка матрицы
		// содержит patients.pii_full: "full" — испорченная запись сотрудника
		// видела неэкранированные телефоны, СНИЛС и паспорта пациентов.
		assert.strictEqual(canAccessFullPatientPii("unknown_role"), false);
		assert.strictEqual(canAccessFullPatientPii("totally_bogus_role"), false);
		assert.strictEqual(canAccessFullPatientPii(""), false);
		assert.strictEqual(canAccessFullPatientPii(null), false);
		assert.strictEqual(canAccessFullPatientPii(undefined), false);

		// Маскирование обязано отработать: карточка не проходит насквозь.
		const patient = {
			id: "p1",
			fullName: "Иванов Иван Иванович",
			phone: "+7 912 345-67-89",
			passport: "4510 123456",
			snils: "112-233-445 95",
		};
		const masked = sanitizePatientRecordForViewer(patient, "unknown_role");
		assert.notEqual(masked.phone, patient.phone, "телефон не замаскирован для неизвестной роли");
		assert.notEqual(masked.passport, patient.passport, "паспорт не замаскирован для неизвестной роли");
		assert.notEqual(masked.snils, patient.snils, "СНИЛС не замаскирован для неизвестной роли");

		// Известная роль с полным ПДн-доступом не маскируется — контрольная.
		const ownerView = sanitizePatientRecordForViewer(patient, "owner");
		assert.equal(ownerView.phone, patient.phone);
	});

	it("strictly isolates clinic P&L financial reports from clinicians and assistants", () => {
		// Owner, Head Doctor, and Accountant CAN view clinic financial reports
		assert.strictEqual(canViewFinancialReports("owner"), true);
		assert.strictEqual(canViewFinancialReports("head_doctor"), true);
		assert.strictEqual(canViewFinancialReports("accountant"), true);

		// Doctor, Assistant, Nurse, Registrar, Senior Admin, Curator, Call Center, Marketer, Lab Tech CANNOT view P&L/margins
		assert.strictEqual(canViewFinancialReports("doctor"), false);
		assert.strictEqual(canViewFinancialReports("assistant"), false);
		assert.strictEqual(canViewFinancialReports("senior_nurse"), false);
		assert.strictEqual(canViewFinancialReports("senior_admin"), false);
		assert.strictEqual(canViewFinancialReports("registrar"), false);
		assert.strictEqual(canViewFinancialReports("curator"), false);
		assert.strictEqual(canViewFinancialReports("call_center_operator"), false);
		assert.strictEqual(canViewFinancialReports("marketer"), false);
		assert.strictEqual(canViewFinancialReports("dental_technician"), false);
	});

	it("grants solo doctor financial/cashier autonomy only in isSoloDoctor mode", () => {
		assert.strictEqual(hasPermission("doctor", "finance.cashier_operations", "full"), false);
		assert.strictEqual(hasPermission("doctor", "settings.clinic_manage", "read"), false);
		assert.strictEqual(hasPermission("doctor", "inventory.warehouse_manage", "full"), false);
		assert.strictEqual(hasPermission("doctor", "communications.send_messages", "full"), false);
		assert.strictEqual(hasPermission("doctor", "finance.cashier_operations", "full", { isSoloDoctor: true }), true);
		assert.strictEqual(hasPermission("doctor", "settings.clinic_manage", "read", { isSoloDoctor: true }), true);
		assert.strictEqual(hasPermission("doctor", "inventory.warehouse_manage", "full", { isSoloDoctor: true }), true);
		assert.strictEqual(hasPermission("doctor", "inventory.sanpin_journals", "full", { isSoloDoctor: true }), true);
		assert.strictEqual(hasPermission("doctor", "communications.send_messages", "full", { isSoloDoctor: true }), true);
		assert.strictEqual(hasPermission("doctor", "egisz.send_records", "full", { isSoloDoctor: true }), true);
		assert.strictEqual(hasPermission("curator", "clinical.treatment_plans.manage", "read"), true);
		assert.strictEqual(hasPermission("curator", "clinical.treatment_plans.manage", "full"), false);
		assert.strictEqual(hasPermission("curator", "patients.manage", "full"), true);
		assert.strictEqual(hasPermission("call_center_operator", "clinical.records.view", "read"), false);
		assert.strictEqual(hasPermission("call_center_operator", "schedule.manage", "full"), true);
		assert.strictEqual(hasPermission("marketer", "finance.cashier_operations", "read"), false);
		assert.strictEqual(hasPermission("dental_technician", "patients.pii_full", "read"), false);
	});

	it("strictly isolates global salary ledgers to Owner and Accountant", () => {
		assert.strictEqual(canViewAllDoctorPayrolls("owner"), true);
		assert.strictEqual(canViewAllDoctorPayrolls("accountant"), true);
		assert.strictEqual(canViewAllDoctorPayrolls("head_doctor"), true);

		assert.strictEqual(canViewAllDoctorPayrolls("doctor"), false);
		assert.strictEqual(canViewAllDoctorPayrolls("assistant"), false);
		assert.strictEqual(canViewAllDoctorPayrolls("senior_nurse"), false);
		assert.strictEqual(canViewAllDoctorPayrolls("senior_admin"), false);
		assert.strictEqual(canViewAllDoctorPayrolls("registrar"), false);
		assert.strictEqual(canViewAllDoctorPayrolls("curator"), false);
	});

	it("permits clinicians to view their own piece-rate earnings only", () => {
		assert.strictEqual(canViewOwnPayroll("doctor"), true);
		assert.strictEqual(canViewOwnPayroll("head_doctor"), true);
		assert.strictEqual(canViewOwnPayroll("owner"), true);
		assert.strictEqual(canViewOwnPayroll("assistant"), true);
		assert.strictEqual(canViewOwnPayroll("curator"), true);
	});

	it("verifies medical documentation signing authority", () => {
		assert.strictEqual(canSignMedicalRecords("owner"), true);
		assert.strictEqual(canSignMedicalRecords("head_doctor"), true);
		assert.strictEqual(canSignMedicalRecords("doctor"), true);

		assert.strictEqual(canSignMedicalRecords("assistant"), false);
		assert.strictEqual(canSignMedicalRecords("senior_nurse"), false);
		assert.strictEqual(canSignMedicalRecords("senior_admin"), false);
		assert.strictEqual(canSignMedicalRecords("registrar"), false);
		assert.strictEqual(canSignMedicalRecords("accountant"), false);
		assert.strictEqual(canSignMedicalRecords("curator"), false);
	});

	it("returns visual access level badges correctly", () => {
		const fullBadge = getAccessLevelBadge("full");
		assert.strictEqual(fullBadge.label, "Полный доступ");
		assert.ok(fullBadge.colorClass.includes("emerald"));

		const readBadge = getAccessLevelBadge("read");
		assert.strictEqual(readBadge.label, "Чтение");
		assert.ok(readBadge.colorClass.includes("sky"));

		const ownBadge = getAccessLevelBadge("own");
		assert.strictEqual(ownBadge.label, "Только свои");
		assert.ok(ownBadge.colorClass.includes("amber"));

		const noneBadge = getAccessLevelBadge("none");
		assert.strictEqual(noneBadge.label, "Заблокировано");
		assert.ok(noneBadge.colorClass.includes("slate"));
	});

	it("enforces fail-closed resolveRoleStrict in canViewManagementNotes and canEditManagementNotes", () => {
		for (const allowed of ["owner", "  OWNER  ", "director", "head_doctor", "chief_doctor", "chief_medical_officer"]) {
			assert.strictEqual(canViewManagementNotes(allowed), true);
			assert.strictEqual(canEditManagementNotes(allowed), true);
		}
		for (const denied of ["admin", "system_admin", "doctor", "senior_admin", "superadmin", "unknown", "", null, undefined, "__proto__"]) {
			assert.strictEqual(canViewManagementNotes(denied), false);
			assert.strictEqual(canEditManagementNotes(denied), false);
		}
	});

	it("isolates system.secrets.read/write and system.it_admin even when isSoloDoctor is true", () => {
		assert.strictEqual(hasPermission("owner", "system.secrets.read", "full"), true);
		assert.strictEqual(hasPermission("owner", "system.secrets.write", "full"), true);
		assert.strictEqual(hasPermission("owner", "system.it_admin", "full"), true);
		assert.strictEqual(hasPermission("director", "system.secrets.write", "full"), true);
		assert.strictEqual(hasPermission("head_doctor", "system.it_admin", "full"), true);
		assert.strictEqual(hasPermission("head_doctor", "system.secrets.read", "read"), false);
		assert.strictEqual(hasPermission("head_doctor", "system.secrets.write", "read"), false);

		for (const deniedRole of [
			"doctor",
			"registrar",
			"admin",
			"accountant",
			"senior_admin",
			"assistant",
			"senior_nurse",
			"curator",
			"call_center_operator",
			"marketer",
			"dental_technician",
		]) {
			assert.strictEqual(hasPermission(deniedRole, "system.secrets.read", "read"), false, `${deniedRole} must not read secrets`);
			assert.strictEqual(hasPermission(deniedRole, "system.secrets.write", "read"), false, `${deniedRole} must not write secrets`);
			assert.strictEqual(hasPermission(deniedRole, "system.it_admin", "read"), false, `${deniedRole} must not hold system.it_admin`);
		}

		// Solo doctor autonomy must NOT bypass secrets vault / IT admin boundaries
		assert.strictEqual(hasPermission("doctor", "system.secrets.write", "read", { isSoloDoctor: true }), false);
		assert.strictEqual(hasPermission("doctor", "system.secrets.read", "read", { isSoloDoctor: true }), false);
		assert.strictEqual(hasPermission("doctor", "system.it_admin", "read", { isSoloDoctor: true }), false);
		assert.strictEqual(hasPermission("owner", "system.secrets.write", "full", { isSoloDoctor: true }), true);
	});
});

describe("152-ФЗ Personal Data Masking Engine", () => {
	it("masks Russian phone numbers accurately", () => {
		assert.strictEqual(maskRussianPhone("+7 (916) 123-45-67"), "+7 (916) •••-••-67");
		assert.strictEqual(maskRussianPhone("89161234567"), "+7 (916) •••-••-67");
		assert.strictEqual(maskRussianPhone("79998887766"), "+7 (999) •••-••-66");
		assert.strictEqual(maskRussianPhone(""), "");
		assert.strictEqual(maskRussianPhone(null), "");
	});

	it("masks Russian passport series and numbers", () => {
		assert.strictEqual(maskRussianPassport("45 12 789456"), "45 •• ••••••");
		assert.strictEqual(maskRussianPassport("4512789456"), "45 •• ••••••");
		assert.strictEqual(maskRussianPassport(""), "");
	});

	it("masks SNILS while preserving check digits", () => {
		assert.strictEqual(maskRussianSnils("123-456-789 01"), "•••-•••-••• 01");
		assert.strictEqual(maskRussianSnils("12345678901"), "•••-•••-••• 01");
	});

	it("masks OMS policy", () => {
		assert.strictEqual(maskRussianOmsPolicy("1234567890123456"), "1234 •••• •••• 3456");
	});

	it("masks email addresses", () => {
		assert.strictEqual(maskEmailAddress("ivanov.doctor@example.com"), "i•••••••r@example.com");
		assert.strictEqual(maskEmailAddress("ab@test.ru"), "a•@test.ru");
	});

	it("masks residential address keeping region/city", () => {
		assert.strictEqual(
			maskResidentialAddress("г. Москва, ул. Тверская, д. 12, кв. 4"),
			"г. Москва, [ул. и дом скрыты 152-ФЗ]",
		);
		assert.strictEqual(
			maskResidentialAddress("Московская область, г. Красногорск, ул. Ленина, 5"),
			"Московская область, [ул. и дом скрыты 152-ФЗ]",
		);
	});

	it("formats initials only", () => {
		assert.strictEqual(formatInitialsOnly("Иванов Иван Иванович"), "Иванов И. И.");
		assert.strictEqual(formatInitialsOnly("Петрова Анна"), "Петрова А.");
		assert.strictEqual(formatInitialsOnly("Сидоров"), "Сидоров");
	});

	it("sanitizes patient record conditionally based on viewer role", () => {
		const rawPatient = {
			id: "pat-101",
			fullName: "Иванов Иван Иванович",
			phone: "+7 (916) 123-45-67",
			email: "ivanov@example.com",
			passport: "45 12 789456",
			snils: "123-456-789 01",
			address: "г. Москва, ул. Тверская, д. 12",
		};

		// Doctor has full PII access (to treat patient and check health history)
		const doctorView = sanitizePatientRecordForViewer(rawPatient, "doctor");
		assert.strictEqual(doctorView.phone, "+7 (916) 123-45-67");
		assert.strictEqual(doctorView.passport, "45 12 789456");

		// Assistant has masked PII access per 152-ФЗ
		const assistantView = sanitizePatientRecordForViewer(rawPatient, "assistant");
		assert.strictEqual(assistantView.phone, "+7 (916) •••-••-67");
		assert.strictEqual(assistantView.passport, "45 •• ••••••");
		assert.strictEqual(assistantView.snils, "•••-•••-••• 01");
		assert.strictEqual(assistantView.address, "г. Москва, [ул. и дом скрыты 152-ФЗ]");

		// Assistant with explicit grant can see unmasked
		const grantedAssistantView = sanitizePatientRecordForViewer(rawPatient, "assistant", true);
		assert.strictEqual(grantedAssistantView.phone, "+7 (916) 123-45-67");
	});
});

describe("Doctor Piece-Rate & Motivation Calculator (Strict Integer Kopecks)", () => {
	it("calculates exact percentage in kopecks with zero rounding drift", () => {
		// 100,000 rubles = 10,000,000 kopecks * 25% = 2,500,000 kopecks (25,000 rubles)
		assert.strictEqual(calculateExactPercentageKopecks(10_000_000, 25), 2_500_000);

		// 1500 rubles 55 kopecks = 150,055 kopecks * 33.33%
		const expected = Math.round((150055 * 3333) / 10000);
		assert.strictEqual(calculateExactPercentageKopecks(150055, 33.33), expected);
	});

	it("computes comprehensive doctor piece-rate payout with lab and material deductions", () => {
		const result = calculateDoctorPieceRatePayout({
			therapyRevenueKopecks: 500_000_00, // 500,000.00 ₽
			therapyRatePct: 25, // 25% = 125,000.00 ₽ (12,500,000 kopecks)

			orthopedicsRevenueKopecks: 800_000_00, // 800,000.00 ₽
			orthopedicsRatePct: 20, // 20% = 160,000.00 ₽ (16,000,000 kopecks)

			surgeryRevenueKopecks: 200_000_00, // 200,000.00 ₽
			surgeryRatePct: 30, // 30% = 60,000.00 ₽ (6,000,000 kopecks)

			hygieneRevenueKopecks: 100_000_00, // 100,000.00 ₽
			hygieneRatePct: 30, // 30% = 30,000.00 ₽ (3,000,000 kopecks)

			labOrdersCostKopecks: 150_000_00, // 150,000.00 ₽ ЗТЛ
			labDeductionPct: 100, // 100% ЗТЛ удержание = -150,000.00 ₽ (-15,000,000 kopecks)

			materialCostKopecks: 50_000_00, // 50,000.00 ₽ расходники
			materialDeductionPct: 10, // 10% удержание материалов = -5,000.00 ₽ (-500,000 kopecks)

			baseShiftSalaryKopecks: 20_000_00, // 20,000.00 ₽ оклад за смены (2,000,000 kopecks)
		});

		assert.strictEqual(result.totalRevenueKopecks, 1_600_000_00);
		assert.strictEqual(result.accruedTherapyKopecks, 125_000_00);
		assert.strictEqual(result.accruedOrthopedicsKopecks, 160_000_00);
		assert.strictEqual(result.accruedSurgeryKopecks, 60_000_00);
		assert.strictEqual(result.accruedHygieneKopecks, 30_000_00);
		assert.strictEqual(result.grossAccruedCommissionKopecks, 375_000_00);

		assert.strictEqual(result.withheldLabKopecks, 150_000_00);
		assert.strictEqual(result.withheldMaterialKopecks, 5_000_00);
		assert.strictEqual(result.totalDeductionsKopecks, 155_000_00);

		// Net payout: 375,000 (accrued) + 20,000 (base) - 155,000 (deductions) = 240,000.00 ₽ (24,000,000 kopecks)
		assert.strictEqual(result.netPayoutKopecks, 240_000_00);
		assert.strictEqual(result.baseShiftSalaryKopecks, 20_000_00);

		// Clinic Margin: 1,600,000 - 240,000 = 1,360,000 (85.00%)
		assert.strictEqual(result.clinicMarginPct, 85);
	});

	it("formats kopecks into Russian currency string cleanly", () => {
		assert.strictEqual(formatKopecksToRublesDisplay(125050), "1 250,50 ₽");
		assert.strictEqual(formatKopecksToRublesDisplay(100000000), "1 000 000,00 ₽");
		assert.strictEqual(formatKopecksToRublesDisplay(0), "0,00 ₽");
		assert.strictEqual(formatKopecksToRublesDisplay(-5000), "−50,00 ₽");
	});

	it("parses user input into integer kopecks safely", () => {
		assert.strictEqual(parseRublesToKopecks("1 250,50"), 125050);
		assert.strictEqual(parseRublesToKopecks("1250.50"), 125050);
		assert.strictEqual(parseRublesToKopecks("500"), 50000);
		assert.strictEqual(parseRublesToKopecks(250.75), 25075);
		assert.strictEqual(parseRublesToKopecks(""), 0);
		assert.strictEqual(parseRublesToKopecks(null), 0);
	});
});
