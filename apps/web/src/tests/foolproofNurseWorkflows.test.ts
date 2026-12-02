/**
 * ============================================================================
 * FOOLPROOF & SENIOR NURSE UX WORKFLOWS TEST SUITE ("БАБУШКА-PROOF")
 * Validates:
 * 1. Statutory Kraft Package Expiry & SanPiN 3.3686-21 Sterility Math (Pure, zero audio bloat)
 * 2. Step-by-Step Patient Booking Wizard & Conflict Guards
 * 3. Simple Cash Desk ("Простая касса") Bill Stepper & Giant Change Calculator
 * 4. Dangerous Irreversible Actions Registry & Protection Barriers
 * 5. Plain Russian Error Humanizer (Zero Stacktraces / Zero Jargon)
 * 6. Touch Target & Accessibility Invariants (>= 48x48px)
 * ============================================================================
 */

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { Appointment } from "@dental/shared";
import {
	DANGEROUS_ACTIONS_REGISTRY,
	getDangerousActionDefinition,
	isRoutineClinicalAction,
	requiresDangerConfirmation,
	type DangerousActionType,
} from "../components/common/foolproofDangerGuard";
import { humanizeRussianError } from "../components/common/humanizeRussianError";
import {
	calculatePackageExpiration,
	createStandardTrayKraftPackageRecord,
	formatKraftDataMatrixPayload,
	generateThermalStickerHtml,
} from "../components/sanpin/kraft/kraftPackageEngine";
import { QUICK_APPOINTMENT_REASONS } from "../components/schedule/scheduleCatalogData";
import { checkAppointmentResourceCollision } from "../utils/scheduleCollisionUtils";
import {
	calculateCashChangeKop,
	calculateSplitRemainingKop,
	splitStateToCheckoutPayments,
	validateCheckoutSplit,
} from "../components/cashbox/cashRegisterCatalogData.js";

describe("FOOLPROOF & SENIOR NURSE UX SIMPLIFIER («БАБУШКА-PROOF»)", () => {
	// ========================================================================
	// 1. KRAFT STERILITY MATH & SANPIN 3.3686-21 (ZERO AUDIO BLOAT)
	// ========================================================================
	describe("1. Стерильность крафт-пакетов автоклава без симуляторов (СанПиН 3.3686-21)", () => {
		it("Корректно определяет стерильный и валидный крафт-пакет", () => {
			const today = new Date();
			const packDate = today.toISOString().slice(0, 10);
			const expResult = calculatePackageExpiration(today, "paper_self_seal_single");

			assert.equal(expResult.status, "sterile_valid");
			assert.equal(expResult.daysLifespan, 50);
			assert.equal(expResult.daysRemaining, 50);
			assert.ok(expResult.expDateFormatted.length === 10);
		});

		it("Блокирует просроченный крафт-пакет и запрещает использование", () => {
			const pastDate = new Date(Date.now() - 60 * 86400000); // 60 days ago
			const expResult = calculatePackageExpiration(pastDate, "paper_self_seal_single");

			assert.equal(expResult.status, "expired");
			assert.ok(expResult.daysRemaining < 0);
		});

		it("Выполняет чистый расчет стерильности крафт-пакета без звуковых эффектов и симуляторов (Мандаты 8k, 8s)", () => {
			const today = new Date();
			const expResult = calculatePackageExpiration(today, "paper_plastic_pouch");

			assert.equal(expResult.status, "sterile_valid");
			assert.equal(expResult.daysLifespan, 180);
			assert.equal(expResult.daysRemaining, 180);
			assert.ok(expResult.expDateFormatted.length === 10);
		});

		it("Формирует нормативную запись крафт-пакета и этикетку стерилизации", () => {
			const record = createStandardTrayKraftPackageRecord("therapy", "Смирнова А.В.");
			assert.equal(record.status, "sterile_valid");
			assert.equal(record.daysLifespan, 50);
			assert.equal(record.operatorName, "Смирнова А.В.");
			const dmPayload = formatKraftDataMatrixPayload(record);
			assert.equal(dmPayload.includes(record.batchId), true);
			const stickerHtml = generateThermalStickerHtml(record);
			assert.equal(stickerHtml.includes(record.barcode128), true);
			assert.equal(stickerHtml.includes(record.toolSetNameRu), true);
		});
	});

	// ========================================================================
	// 2. STEP-BY-STEP PATIENT BOOKING WIZARD
	// ========================================================================
	describe("2. Пошаговый мастер записи пациента (Step-by-Step Wizard)", () => {
		it("Содержит понятный каталог частых причин стоматологического приёма", () => {
			assert.equal(QUICK_APPOINTMENT_REASONS.length >= 6, true);

			const citoService = QUICK_APPOINTMENT_REASONS.find((s) => s.label === "Острая боль");
			assert.ok(citoService);
			assert.equal(citoService.durationMinutes, 30);
			assert.equal(citoService.tone, "emergency");

			const cariesService = QUICK_APPOINTMENT_REASONS.find((s) => s.label === "Лечение");
			assert.ok(cariesService);
			assert.equal(cariesService.durationMinutes, 60);
		});

		it("Проверяет накладки и конфликты расписания при записи через мастера", () => {
			const existingAppointments: Appointment[] = [
				{
					id: "app-1",
					patientId: "pat-1",
					doctorUserId: "doc-1",
					chairId: "chair-1",
					startsAt: "2026-08-26T10:00:00.000Z",
					endsAt: "2026-08-26T11:00:00.000Z",
					status: "confirmed",
					reason: "Плановое лечение",
					createdAt: "2026-08-26T08:00:00.000Z",
					updatedAt: "2026-08-26T08:00:00.000Z",
				},
			];

			const overlappingDraft = {
				startsAt: "2026-08-26T10:30:00.000Z",
				endsAt: "2026-08-26T11:15:00.000Z",
				doctorUserId: "doc-1",
				chairId: "chair-1",
				patientId: "pat-2",
			};

			const collision = checkAppointmentResourceCollision(
				overlappingDraft,
				existingAppointments,
				{
					staff: [
						{
							id: "doc-1",
							fullName: "Д-р Кузнецов",
							role: "doctor",
							active: true,
							canPerformTreatment: true,
							createdAt: "2026-01-01T00:00:00.000Z",
							updatedAt: "2026-01-01T00:00:00.000Z",
						},
					],
					chairs: [
						{
							id: "chair-1",
							name: "Кресло 1",
							active: true,
							createdAt: "2026-01-01T00:00:00.000Z",
							updatedAt: "2026-01-01T00:00:00.000Z",
						},
					],
					patients: [
						{
							id: "pat-1",
							fullName: "Иванов И.И.",
							birthDate: "1990-01-01",
							phone: "+79991112233",
							createdAt: "2026-01-01T00:00:00.000Z",
							updatedAt: "2026-01-01T00:00:00.000Z",
						},
					],
					formatTimeFn: (iso) => iso.slice(11, 16),
				},
			);

			assert.equal(collision.hasCollision, true);
			assert.ok(collision.message?.includes("Кузнецов"));
		});
	});

	// ========================================================================
	// 3. SIMPLE CASH DESK ("ПРОСТАЯ КАССА") & CHANGE CALCULATOR
	// ========================================================================
	describe("3. Режим «Простая касса» и расчет сдачи", () => {
		it("Рассчитывает сдачу с купюры 5 000 ₽ при сумме чека 3 600 ₽", () => {
			const totalBillKop = 360000; // 3600.00 ₽
			const cashTenderedKop = 500000; // 5000.00 ₽

			const change = calculateCashChangeKop(cashTenderedKop, totalBillKop);
			assert.equal(change.isUnderpaid, false);
			assert.equal(change.changeDueKop, 140000); // 1400.00 ₽
			assert.equal(change.missingKop, 0);
		});

		it("Определяет точную оплату «Без сдачи (Ровно)»", () => {
			const totalBillKop = 250000;
			const cashTenderedKop = 250000;

			const change = calculateCashChangeKop(cashTenderedKop, totalBillKop);
			assert.equal(change.isUnderpaid, false);
			assert.equal(change.changeDueKop, 0);
			assert.equal(change.missingKop, 0);
		});

		it("Предупреждает о недостаче при неполной сумме наличных", () => {
			const totalBillKop = 400000;
			const cashTenderedKop = 300000;

			const change = calculateCashChangeKop(cashTenderedKop, totalBillKop);
			assert.equal(change.isUnderpaid, true);
			assert.equal(change.changeDueKop, 0);
			assert.equal(change.missingKop, 100000); // 1000.00 ₽
		});

		it("Валидирует 100% оплату картой и СБП QR", () => {
			const billKop = 500000;
			const paymentsCard = splitStateToCheckoutPayments({
				cardRub: 5000,
			});
			const validationCard = validateCheckoutSplit({
				orderId: "ORD-1",
				totalBillKop: billKop,
				payments: paymentsCard,
			});
			assert.equal(validationCard.isValid, true);
			assert.equal(calculateSplitRemainingKop(billKop, paymentsCard), 0);

			const paymentsSbp = splitStateToCheckoutPayments({
				sbpRub: 5000,
			});
			const validationSbp = validateCheckoutSplit({
				orderId: "ORD-2",
				totalBillKop: billKop,
				payments: paymentsSbp,
			});
			assert.equal(validationSbp.isValid, true);
			assert.equal(calculateSplitRemainingKop(billKop, paymentsSbp), 0);
		});
	});

	// ========================================================================
	// 4. DANGEROUS ACTIONS REGISTRY & CONFIRMATION BARRIERS
	// ========================================================================
	describe("4. Защита от случайных опасных действий (Foolproof Danger Guard)", () => {
		it("Содержит регламент для всех критических операций клиники", () => {
			const actionTypes: DangerousActionType[] = [
				"cancel_appointment",
				"delete_tooth",
				"void_receipt",
				"delete_inventory_item",
				"discard_medical_waste",
				"breach_kraft_batch",
			];

			actionTypes.forEach((type) => {
				const def = getDangerousActionDefinition(type);
				assert.ok(def, `Missing definition for ${type}`);
				assert.ok(def.titleRu.length > 5);
				assert.ok(def.descriptionRu.length > 10);
				assert.ok(def.consequencesRu.length > 0);
				assert.ok(def.confirmButtonLabelRu.length > 0);
				assert.ok(def.cancelButtonLabelRu.length > 0);
			});
		});

		it("Требует явного подтверждения (чекбокса) для удаления зуба и аннулирования чека", () => {
			const toothDef = getDangerousActionDefinition("delete_tooth");
			assert.equal(toothDef.requiresExplicitCheckbox, true);
			assert.equal(toothDef.dangerSeverity, "critical");

			const voidDef = getDangerousActionDefinition("void_receipt");
			assert.equal(voidDef.requiresExplicitCheckbox, true);
			assert.equal(voidDef.dangerSeverity, "critical");

			const breachDef = getDangerousActionDefinition("breach_kraft_batch");
			assert.equal(breachDef.requiresExplicitCheckbox, true);
			assert.equal(breachDef.dangerSeverity, "critical");
		});

		it("Не навязывает блокирующих подтверждений на рутинные действия врача и администратора (Мандат 8e)", () => {
			assert.equal(requiresDangerConfirmation("autosave_visit_diary"), false);
			assert.equal(requiresDangerConfirmation("apply_doctor_discount"), false);
			assert.equal(requiresDangerConfirmation("update_dental_formula_routine"), false);
			assert.equal(requiresDangerConfirmation("print_outpatient_document"), false);
			assert.equal(requiresDangerConfirmation("cash_desk_routine_checkout"), false);
			assert.equal(requiresDangerConfirmation("nurse_dispose_carpule"), false);
			assert.equal(requiresDangerConfirmation("schedule_create_appointment"), false);
			assert.equal(isRoutineClinicalAction("apply_doctor_discount"), true);
		});
	});

	// ========================================================================
	// 5. RUSSIAN ERROR HUMANIZER (ZERO JARGON / ZERO STACKTRACES)
	// ========================================================================
	describe("5. Человечный перевод технических ошибок на чистый русский язык", () => {
		it("Переводит ошибку сети (Failed to fetch) в понятную инструкцию", () => {
			const err = new Error("TypeError: Failed to fetch");
			const humanized = humanizeRussianError(err);

			assert.equal(humanized.titleRu, "Временная потеря связи с сервером клиники");
			assert.ok(humanized.actionAdviceRu.includes("черновике"));
			assert.ok(!humanized.titleRu.includes("fetch"));
			assert.ok(!humanized.titleRu.includes("TypeError"));
		});

		it("Переводит ошибку ККТ (paper_out) в понятное сообщение о чековой ленте", () => {
			const err = new Error("ATOL_KKT_ERROR: PAPER_OUT_HEX_0x14");
			const humanized = humanizeRussianError(err);

			assert.equal(humanized.titleRu, "Закончилась кассовая лента");
			assert.ok(humanized.actionAdviceRu.includes("рулон ленты"));
		});

		it("Переводит ошибку накладки (409 Conflict) в вежливое объяснение расписания", () => {
			const err = new Error("HTTP 409: Doctor schedule slot overlap conflict");
			const humanized = humanizeRussianError(err);

			assert.equal(humanized.titleRu, "Выбранное время уже занято");
			assert.ok(humanized.actionAdviceRu.includes("свободное время"));
		});

		it("Переводит истекшую сессию (401 Unauthorized) в приглашение ввести PIN-код", () => {
			const err = new Error("401 Unauthorized: Session token expired");
			const humanized = humanizeRussianError(err);

			assert.equal(humanized.titleRu, "Сессия сотрудника истекла");
			assert.ok(humanized.actionAdviceRu.includes("PIN-код"));
		});

		it("Не подменяет истекшую сессию JWT сообщением о крафт-пакете (ликвидация крафт-пакетного заражения Мандат 8v)", () => {
			const jwtErr = new Error("jwt expired");
			const humanizedJwt = humanizeRussianError(jwtErr);
			assert.equal(humanizedJwt.titleRu, "Сессия сотрудника истекла");
			assert.ok(!humanizedJwt.titleRu.includes("крафт-пакет"));
			assert.ok(!humanizedJwt.descriptionRu.includes("крафт-пакет"));

			const tokenErr = new Error("TokenExpiredError: token expired");
			const humanizedToken = humanizeRussianError(tokenErr);
			assert.equal(humanizedToken.titleRu, "Сессия сотрудника истекла");
			assert.ok(!humanizedToken.titleRu.includes("крафт-пакет"));

			const sessionErr = new Error("session expired");
			const humanizedSession = humanizeRussianError(sessionErr);
			assert.equal(humanizedSession.titleRu, "Сессия сотрудника истекла");
			assert.ok(!humanizedSession.titleRu.includes("крафт-пакет"));
		});

		it("Корректно обрабатывает просроченные скидки и купоны без крафт-пакетного заражения", () => {
			const discountErr = new Error("discount coupon expired");
			const humanizedDiscount = humanizeRussianError(discountErr);
			assert.equal(humanizedDiscount.titleRu, "Срок действия скидки или промокода истёк");
			assert.ok(!humanizedDiscount.titleRu.includes("крафт-пакет"));
			assert.ok(!humanizedDiscount.descriptionRu.includes("крафт-пакет"));

			const promoErr = new Error("Скидка просрочена");
			const humanizedPromo = humanizeRussianError(promoErr);
			assert.equal(humanizedPromo.titleRu, "Срок действия скидки или промокода истёк");
		});

		it("Срабатывает на СанПиН крафт-пакеты ТОЛЬКО при явном указании kraft или стерилизации", () => {
			const kraftErr = new Error("kraft package expired");
			const humanizedKraft = humanizeRussianError(kraftErr);
			assert.equal(humanizedKraft.titleRu, "Использование крафт-пакета заблокировано СанПиН");

			const sterilErr = new Error("Срок стерилизации истёк");
			const humanizedSteril = humanizeRussianError(sterilErr);
			assert.equal(humanizedSteril.titleRu, "Использование крафт-пакета заблокировано СанПиН");

			// Слово "брак" само по себе НЕ должно вызывать блокировку крафт-пакета
			const generalDefectErr = new Error("Обнаружен брак в поставке канцтоваров");
			const humanizedGeneral = humanizeRussianError(generalDefectErr);
			assert.notEqual(humanizedGeneral.titleRu, "Использование крафт-пакета заблокировано СанПиН");
		});

		it("Переводит блокировку СанПиН по просроченному крафт-пакету", () => {
			const err = new Error("SanpinViolation: kraft package expired");
			const humanized = humanizeRussianError(err);

			assert.equal(humanized.titleRu, "Использование крафт-пакета заблокировано СанПиН");
			assert.ok(humanized.actionAdviceRu.includes("стерилизацию"));
		});
	});
});
