import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
	getFefoTrafficLight,
	validateBatchForClinicalUse,
} from "../fefoTrafficLight.js";
import {
	executeAutoVisitBomDeduction,
	performAutoVisitBomDeduction,
} from "../autoBomDeductionEngine.js";
import { validateDeductionBalances } from "../deductionModules/bomDeductionValidator.js";

// Mandate 8d Zero Emoji Detector
const FORBIDDEN_EMOJI_REGEX =
	/[\u{1F300}-\u{1F64F}\u{1F680}-\u{1F6FF}\u{2600}-\u{26FF}\u{2700}-\u{27BF}\u{1F900}-\u{1F9FF}\u{1FA70}-\u{1FAFF}]/u;

describe("Mandate 8d Strict Zero-Emoji Compliance", () => {
	it("ноль эмодзи в живом акте автосписания BOM и уведомлениях о дефиците", async () => {
		const bomResult = executeAutoVisitBomDeduction({
			visitId: "VIS-ZERO-EMOJI-001",
			patientId: "PAT-ZERO-EMOJI-001",
			doctorId: "DOC-ZERO-EMOJI-001",
			patientFullName: "Тестовый Пациент",
			doctorFullName: "Дежурный Врач",
			visitDate: "2026-05-15",
			renderedServices: [
				{
					serviceCode: "B01.003.004.005",
					serviceTitle: "Инфильтрационная анестезия",
					quantity: 1,
					toothNumber: 16,
				},
			],
			currentStockMap: {
				"mat-anes-art-100k": 0,
				"mat-anes-needle-30g": 5,
			},
			allowOverdraft: true,
		});

		assert.ok(bomResult.statutoryActText.includes("АКТ СПИСАНИЯ РАСХОДНЫХ МАТЕРИАЛОВ"));
		assert.equal(
			FORBIDDEN_EMOJI_REGEX.test(bomResult.statutoryActText),
			false,
			"Акт списания материалов не должен содержать эмодзи!",
		);

		const validation = validateDeductionBalances(bomResult.items, {
			visitId: "VIS-ZERO-EMOJI-001",
			visitNumber: "V-001",
			totalCostPriceRub: bomResult.totalCostPriceRub,
		});
		assert.equal(validation.hasOverdraft, true);
		assert.equal(FORBIDDEN_EMOJI_REGEX.test(validation.toastMessage), false);
		assert.equal(FORBIDDEN_EMOJI_REGEX.test(validation.overdraftNotice), false);
		assert.equal(FORBIDDEN_EMOJI_REGEX.test(validation.procurementBadge), false);

		let capturedToast = "";
		const orchestrated = await performAutoVisitBomDeduction({
			visitId: "VIS-ZERO-EMOJI-002",
			patientId: "PAT-ZERO-EMOJI-002",
			doctorId: "DOC-ZERO-EMOJI-002",
			renderedServices: [{ serviceCode: "B01.003.004.005", quantity: 1 }],
			currentStockMap: { "mat-anes-art-100k": 10, "mat-anes-needle-30g": 10 },
			fetchFn: Object.assign(
				async (): Promise<Response> => new Response(JSON.stringify({ ok: true }), { status: 200 }),
				{ preconnect: () => {} },
			),
			onToast: (msg) => {
				capturedToast = msg;
			},
		});

		assert.equal(FORBIDDEN_EMOJI_REGEX.test(orchestrated.statutoryActText), false);
		assert.equal(FORBIDDEN_EMOJI_REGEX.test(capturedToast), false);
	});

	it("ноль эмодзи в системных предупреждениях и FEFO-метках (просрочка, скоро, норма, без срока)", () => {
		const expiredBatch = {
			batchNumber: "SYNTH-EXP-001",
			expiryDate: "2026-01-01",
			stockQuantity: 10,
		};
		const val = validateBatchForClinicalUse(expiredBatch, new Date("2026-05-01"));
		assert.equal(val.isExpired, true);
		assert.equal(
			FORBIDDEN_EMOJI_REGEX.test(val.alertMessage || ""),
			false,
			"Предупреждение о просрочке не должно содержать эмодзи!",
		);

		for (const dateInput of ["2026-01-01", "2026-05-10", "2027-05-01", null]) {
			const traffic = getFefoTrafficLight(dateInput, new Date("2026-05-01"));
			assert.equal(
				FORBIDDEN_EMOJI_REGEX.test(traffic.label),
				false,
				`Метка светофора FEFO (${String(dateInput)}) не должна содержать эмодзи!`,
			);
			assert.equal(
				FORBIDDEN_EMOJI_REGEX.test(traffic.badgeText),
				false,
				`Текст бейджа FEFO (${String(dateInput)}) не должен содержать эмодзи!`,
			);
			assert.equal(
				FORBIDDEN_EMOJI_REGEX.test(traffic.tooltip || ""),
				false,
				`Подсказка светофора FEFO (${String(dateInput)}) не должна содержать эмодзи!`,
			);
		}
	});
});
