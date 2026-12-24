/**
 * payrollAndSettingsStrictParsing6G.test.ts — 6Г мутационный тест строгого парсинга чисел и денег
 * (ЗП IDENT, настройки сдельной оплаты/ДМС/миграции, депозиты, предоплаты планов, расписание).
 *
 * Тест ГАРАНТИРОВАННО УМИРАЕТ при возврате `Number(x) || 0` / `parseFloat(x) || 0` / `parseInt(x, 10) || 0`
 * или фантомных фолбэков (`"Пациент"`, `"16"`, `"Без имени"`).
 */

import assert from "node:assert/strict";
import { afterEach, describe, it } from "node:test";
import type { Appointment } from "@dental/shared";
import {
	calculateAdministratorStaffPayroll,
	calculateAssistantStaffPayroll,
	calculateDoctorStaffPayroll,
	type AdministratorStaffPayrollInput,
	type AssistantStaffPayrollInput,
	type DoctorStaffPayrollInput,
} from "../components/payroll/staffPayrollEngine";
import {
	executeDepositOperationRequest,
	fetchDepositOperationsHistory,
} from "../components/patients/tabs/finance/useDepositOperations";
import type { PatientGeneralInfo } from "../components/patients/tabs/PatientGeneralInfoTab";
import { resolveBadgesPart3 } from "../components/schedule/clinicalBadges/clinicalBadgeRulesPart3";
import {
	formatSlotRange,
	parseTimeToMinutes,
} from "../components/schedule/scheduleCatalogData";
import { parseStrictPercentDraft } from "../components/settings/StrictNumericDraftInput";
import { buildContextFromDoctorPreferences } from "../components/settings/doctor/diaryTemplateTags";
import {
	clampPct,
	parseStrictContractPercent,
} from "../components/settings/insuranceModules/insuranceContractsTypes";
import { buildMigrationPreviewAndDeduplication } from "../components/settings/migrationModules/migrationWizardTypes";
import { calculatePrepaymentDiscountKopecks } from "../components/treatment-plans/pricingEngine/pricingStagedAndPrepayment";
import { parseNonNegativeRublesDraft } from "../utils/strictNumberParsing";

function decodeJsonInput<T>(payload: Record<string, unknown>): T {
	return JSON.parse(JSON.stringify(payload));
}

const originalFetch = globalThis.fetch;

describe("6G Strict Parsing: Payroll IDENT, Settings, Deposits, Plans & Schedule", () => {
	afterEach(() => {
		globalThis.fetch = originalFetch;
	});

	it("1. staffPayrollEngine: парсит пробелы, NBSP и запятые в ЗП врача без тихого обнуления", () => {
		const doctorInput = decodeJsonInput<DoctorStaffPayrollInput>({
			employeeId: "doc-strict-1",
			employeeTabNumber: "101",
			employeeFullName: "Соколова Елена Владимировна",
			specialtyId: "therapist",
			periodStartIso: "2026-10-01",
			periodEndIso: "2026-10-31",
			comprehensivePlansCount: "2",
			comprehensivePlanBonusPerUnitKop: "500 000",
			manualAdjustmentKop: "1\u00A0250,50",
			daysWorked: "1 5",
			hoursWorked: "99,5",
			services: [
				{
					id: "svc-1",
					dateIso: "2026-10-10",
					patientName: "Иванов И.И.",
					medicalCardNumber: "1001",
					serviceNameRu: "Лечение кариеса",
					category: "therapy",
					grossRevenueKop: "1\u00A0500\u00A0000",
					actuallyPaidGrossKop: "1 500 000",
					labCostKop: "0",
					materialCostKop: "150 000",
				},
			],
		});

		const res = calculateDoctorStaffPayroll(doctorInput);
		// При Number("1 500 000") || 0 totalGrossRevenueKop обнулился бы в 0!
		assert.equal(res.totalGrossRevenueKop, 1500000);
		assert.equal(res.totalMaterialDeductionsKop, 150000);
		assert.equal(res.totalNetBaseKop, 1350000);
		assert.equal(res.earnedBaseCommissionKop, 405000); // 30% от 1 350 000
		assert.equal(res.comprehensivePlansCount, 2);
		assert.equal(res.comprehensivePlanBonusKop, 1000000);
		assert.equal(res.manualAdjustmentKop, 1251);
		assert.equal(res.daysWorked, 15);
		assert.equal(res.hoursWorked, 99.5);
		assert.equal(res.grossPayoutBeforeTaxKop, 1406251);
	});

	it("2. staffPayrollEngine: не рождает NaN при битых значениях из API ('abc', NaN, Infinity)", () => {
		const corruptedDoctor = decodeJsonInput<DoctorStaffPayrollInput>({
			employeeId: "doc-corrupt",
			employeeTabNumber: "102",
			employeeFullName: "Морозов Дмитрий",
			specialtyId: "therapist",
			periodStartIso: "2026-10-01",
			periodEndIso: "2026-10-31",
			comprehensivePlansCount: "abc",
			manualAdjustmentKop: "broken",
			daysWorked: "NaN",
			hoursWorked: "Infinity",
			services: [
				{
					id: "svc-bad",
					dateIso: "2026-10-11",
					patientName: "Петров П.П.",
					medicalCardNumber: "1002",
					serviceNameRu: "Осмотр",
					category: "therapy",
					grossRevenueKop: "not-a-number",
					labCostKop: "bad",
					materialCostKop: "bad",
				},
			],
		});

		const res = calculateDoctorStaffPayroll(corruptedDoctor);
		assert.ok(Number.isFinite(res.totalGrossRevenueKop));
		assert.ok(Number.isFinite(res.grossPayoutBeforeTaxKop));
		assert.ok(Number.isFinite(res.daysWorked));
		assert.ok(Number.isFinite(res.hoursWorked));
		assert.equal(res.totalGrossRevenueKop, 0);
		assert.equal(res.grossPayoutBeforeTaxKop, 0);
	});

	it("3. staffPayrollEngine: строго парсит смены ассистента и выручку администратора со строковыми пробелами и запятой", () => {
		const assistantInput = decodeJsonInput<AssistantStaffPayrollInput>({
			employeeId: "asst-strict-1",
			employeeTabNumber: "201",
			employeeFullName: "Иванова Екатерина",
			category: "first",
			periodStartIso: "2026-10-01",
			periodEndIso: "2026-10-31",
			manualAdjustmentKop: "15 000",
			shifts: [
				{
					id: "sh-1",
					dateIso: "2026-10-05",
					shiftType: "overtime",
					hoursWorked: "12,5",
					isSterilizationShift: false,
					radiographsTakenCount: "1 0",
					surgeriesAssistedCount: "2",
				},
			],
		});

		const asstRes = calculateAssistantStaffPayroll(assistantInput);
		assert.equal(asstRes.totalHoursWorked, 12.5);
		assert.equal(asstRes.totalRadiographsCount, 10);
		assert.equal(asstRes.totalSurgeriesCount, 2);
		assert.equal(asstRes.manualAdjustmentKop, 15000);
		assert.ok(asstRes.baseShiftsPayoutKop > 0);
		assert.ok(asstRes.grossPayoutBeforeTaxKop > 1000000);

		const adminInput = decodeJsonInput<AdministratorStaffPayrollInput>({
			employeeId: "adm-strict-1",
			employeeTabNumber: "301",
			employeeFullName: "Смирнова Анна",
			periodStartIso: "2026-10-01",
			periodEndIso: "2026-10-31",
			shiftsWorked: "1 0",
			clinicCashRevenueKop: "50\u00A0000\u00A0000",
			primaryLeadsCount: "40",
			convertedLeadsCount: "32",
			manualAdjustmentKop: "20 000",
		});

		const admRes = calculateAdministratorStaffPayroll(adminInput);
		assert.equal(admRes.shiftsWorked, 10);
		assert.equal(admRes.clinicCashRevenueKop, 50000000);
		assert.equal(admRes.cashRevenueCommissionKop, 500000); // 1% от 50 000 000
		assert.equal(admRes.conversionRatePercent, 80);
		assert.equal(admRes.leadConversionBonusKop, 1000000);
		assert.equal(admRes.grossPayoutBeforeTaxKop, 4520000);
	});

	it("4. pricingStagedAndPrepayment: точный расчёт предоплаты из строк с пробелами и запятой", () => {
		const fromKop = calculatePrepaymentDiscountKopecks("1 500 000", 10, true);
		assert.equal(fromKop.totalKopecks, 1500000);
		assert.equal(fromKop.discountKopecks, 150000);
		assert.equal(fromKop.finalPriceKopecks, 1350000);

		const fromRub = calculatePrepaymentDiscountKopecks("1\u00A0250,50", 10, false);
		assert.equal(fromRub.totalKopecks, 125050);
		assert.equal(fromRub.discountKopecks, 12505);
		assert.equal(fromRub.finalPriceKopecks, 112545);

		const broken = calculatePrepaymentDiscountKopecks("abc", 10, true);
		assert.equal(broken.totalKopecks, 0);
		assert.equal(broken.finalPriceKopecks, 0);
	});

	it("5. useDepositOperations: парсит строковые amountRub с пробелами/NBSP и не шлёт фантомного 'Пациент'", async () => {
		const patientWithBlankName: PatientGeneralInfo = {
			id: "pat-strict-1",
			fullName: "",
			phone: "+79001112233",
			familyGroupId: "fam-strict-1",
		};

		globalThis.fetch = (async (input) => {
			const url = typeof input === "string" ? input : input.toString();
			if (url.includes("/api/billing/payments")) {
				return new Response(
					JSON.stringify({
						data: [
							{ id: "p-space", amountRub: "15 000", method: "card", status: "paid" },
							{ id: "p-nbsp", amountRub: "1\u00A0250,50", method: "sbp", status: "paid" },
						],
					}),
					{ status: 200 },
				);
			}
			return new Response(
				JSON.stringify({
					data: [
						{ id: "f-space", operationType: "topup", amountRub: "25 000,25", method: "card" },
					],
				}),
				{ status: 200 },
			);
		}) as typeof fetch;

		const history = await fetchDepositOperationsHistory(patientWithBlankName);
		const famRec = history.records.find((r) => r.id === "f-space");
		const paySpace = history.records.find((r) => r.id === "p-space");
		const payNbsp = history.records.find((r) => r.id === "p-nbsp");
		assert.equal(famRec?.amountKopecks, 2500025);
		assert.equal(paySpace?.amountKopecks, 1500000);
		assert.equal(payNbsp?.amountKopecks, 125050);

		let capturedReason = "";
		globalThis.fetch = (async (_input, init) => {
			const body = JSON.parse(String(init?.body ?? "{}")) as { reasonText?: string };
			capturedReason = body.reasonText ?? "";
			return new Response(JSON.stringify({ ok: true }), { status: 200 });
		}) as typeof fetch;

		await executeDepositOperationRequest({
			patient: patientWithBlankName,
			amount: 500,
			mode: "charge",
			target: "personal",
			method: "card",
		});
		assert.equal(capturedReason, "Списание аванса с лицевого счёта");
		assert.equal(capturedReason.includes("Пациент"), false);
	});

	it("6. Настройки сделки, ДМС, миграции и шаблонов: строгий парсинг без обнуления и 0 фантомных дефолтов", () => {
		// Рубли и проценты сделки
		assert.deepEqual(parseNonNegativeRublesDraft("15 000"), {
			kind: "valid",
			kopecks: 1500000n,
			rubles: 15000,
		});
		assert.deepEqual(parseNonNegativeRublesDraft("1\u00A0250,50"), {
			kind: "valid",
			kopecks: 125050n,
			rubles: 1250.5,
		});
		assert.deepEqual(parseNonNegativeRublesDraft("abc"), { kind: "invalid" });
		assert.deepEqual(parseNonNegativeRublesDraft("-50"), { kind: "invalid" });
		assert.deepEqual(parseNonNegativeRublesDraft("   "), { kind: "empty" });

		assert.deepEqual(parseStrictPercentDraft("12,5"), { kind: "valid", percent: 12.5 });
		assert.deepEqual(parseStrictPercentDraft("abc"), { kind: "invalid" });
		assert.deepEqual(parseStrictPercentDraft("-5"), { kind: "invalid" });
		assert.deepEqual(parseStrictPercentDraft("105"), { kind: "invalid" });
		assert.deepEqual(parseStrictPercentDraft(""), { kind: "empty" });

		// ДМС проценты: запятая не режется как в parseFloat("12,5") === 12
		assert.deepEqual(parseStrictContractPercent("12,5"), { kind: "valid", value: 12.5 });
		assert.deepEqual(parseStrictContractPercent("abc"), { kind: "invalid" });
		assert.equal(clampPct("12,5"), 12.5);
		assert.equal(clampPct("1 00"), 100);

		// Миграция CSV: баланс с пробелом/запятой и пустое ФИО без "Без имени"
		const migration = buildMigrationPreviewAndDeduplication(
			[
				["Иванов Иван", "+79991112233", "15 000,50 ₽"],
				["", "+79994445566", "-1\u00A0250,50"],
			],
			["ФИО", "Телефон", "Баланс"],
			{ ФИО: "fullName", Телефон: "phone", Баланс: "balance" },
		);
		assert.equal(migration.records[0]?.balanceRub, 15000.5);
		assert.equal(migration.records[1]?.balanceRub, -1250.5);
		assert.equal(migration.records[1]?.fullName, "");
		assert.equal(migration.records[1]?.validationStatus, "invalid");

		// Шаблоны дневника: без фантомного зуба "16"
		const ctxWithoutTooth = buildContextFromDoctorPreferences({}, {});
		assert.equal(ctxWithoutTooth.tooth, undefined);
	});

	it("7. Расписание и бейджи: строгое время и строковая скидка с запятой", () => {
		assert.equal(parseTimeToMinutes("09:30"), 570);
		assert.equal(parseTimeToMinutes("14:45"), 885);
		assert.equal(parseTimeToMinutes("bad:xx"), 0);

		const slotLabel = formatSlotRange("2026-10-20T09:30", 45);
		assert.equal(slotLabel, "20.10.2026 · 09:30 – 10:15 (45 мин)");

		const apptWithCommaDiscount = decodeJsonInput<Appointment>({
			id: "appt-1",
			patientId: "p-1",
			startsAt: "2026-10-20T09:30:00Z",
			endsAt: "2026-10-20T10:00:00Z",
			status: "planned",
			discountPercent: "12,5",
		});
		const badges = resolveBadgesPart3(apptWithCommaDiscount, { discountPercent: 0 });
		const discountBadge = badges.find((b) => b.id === "discount");
		assert.equal(discountBadge?.labelRu, "-12.5%");
	});
});
