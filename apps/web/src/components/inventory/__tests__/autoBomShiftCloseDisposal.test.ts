import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { isPlainRecord } from "../../../lib/apiResponseHandler.js";
import {
	executeShiftCloseClassBWasteDisposal,
	formatShiftCloseClassBWasteActHtml,
} from "../autoBomDeductionEngine.js";

const EMOJI_REGEX = /[\u{1F300}-\u{1F64F}\u{1F680}-\u{1F6FF}\u{2600}-\u{26FF}\u{2700}-\u{27BF}\u{1F900}-\u{1F9FF}\u{1FA70}-\u{1FAFF}]/u;

describe("BOM Deduction: Shift Close Class B Disposal", () => {
	it("формирует регламентный акт без эмодзи с пломбой и единоличным подтверждением", async () => {
		let postedPayload: unknown = null;
		const mockFetch: typeof fetch = Object.assign(
			async (_url: string | URL | Request, init?: RequestInit): Promise<Response> => {
				postedPayload = JSON.parse(typeof init?.body === "string" ? init.body : "{}");
				return new Response(JSON.stringify({ ok: true }), { status: 200 });
			},
			{ preconnect: () => {} },
		);

		let capturedToast = "";
		const result = await executeShiftCloseClassBWasteDisposal({
			accumulatedCarpulesCount: 12,
			accumulatedNeedlesCount: 12,
			accumulatedSharpsCount: 2,
			contaminatedItemsCount: 15,
			responsibleStaffName: "Иванова М. С.",
			responsibleStaffPosition: "Старшая медсестра",
			clinicName: "Стоматология «DENTE»",
			fetchFn: mockFetch,
			onToast: (msg) => {
				capturedToast = msg;
			},
		});

		assert.equal(result.success, true);
		assert.equal(result.totalCarpulesCount, 12);
		assert.equal(result.totalSharpsCount, 14);
		assert.equal(result.singlePersonApproval, true);
		assert.ok(result.sealNumber.startsWith("ПЛ-Б-"));
		assert.ok(result.barcode.startsWith("WASTE-CLASS_B-DENT-"));
		assert.ok(capturedToast.includes("отходов Класса Б"));

		assert.ok(result.actHtml.includes("АКТ НАКОПЛЕНИЯ И ПЕРЕДАЧИ МЕДИЦИНСКИХ ОТХОДОВ КЛАССА Б"));
		assert.ok(result.actHtml.includes("СанПиН 2.1.3684-21"));
		assert.ok(result.actHtml.includes("Ответственное лицо:"));
		assert.ok(!result.actHtml.includes("комиссии из 3 человек"));
		assert.ok(!EMOJI_REGEX.test(result.actHtml));

		assert.ok(isPlainRecord(postedPayload));
		assert.equal(postedPayload.wasteClass, "class_B");
		assert.equal(postedPayload.responsibleStaffName, undefined);
		assert.ok(typeof postedPayload.notes === "string" && postedPayload.notes.includes("Иванова М. С."));
		assert.ok(typeof postedPayload.wasteDescription === "string" && postedPayload.wasteDescription.length > 0);
		assert.ok(typeof postedPayload.disinfectantUsed === "string" && postedPayload.disinfectantUsed.length > 0);
	});

	it("formatShiftCloseClassBWasteActHtml генерирует строгий документ без эмодзи", () => {
		const html = formatShiftCloseClassBWasteActHtml(
			"АКТ-ОТХОД-001",
			"2026-09-25",
			"ПЛ-Б-2026-01234",
			"WASTE-CLASS_B-DENT-20260925-1234",
			10,
			10,
			0,
			0.35,
			0.15,
			0.2,
			"Петрова А. В.",
			"Медицинская сестра",
		);
		assert.ok(html.includes("ПЛ-Б-2026-01234"));
		assert.ok(!EMOJI_REGEX.test(html));
	});
});
