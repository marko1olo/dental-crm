import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
	renderDoctorShiftStatementHtml,
	type DoctorShiftStatementHtmlParams,
} from "../doctorShiftClose/renderDoctorShiftStatementHtml";

function baseParams(
	overrides: Partial<DoctorShiftStatementHtmlParams> = {},
): DoctorShiftStatementHtmlParams {
	return {
		doctorFullName: "Иванов Алексей Петрович",
		doctorSpecialtyRu: "Стоматолог-терапевт",
		clinicName: "ООО «Дента Клиник»",
		todayLabel: "22 декабря 2026 г.",
		shiftStats: {
			totalAppointments: 6,
			completedCount: 5,
			inProgressCount: 1,
			totalRevenueRub: 45000,
			doctorCommissionPct: 25,
			estimatedDoctorPayoutRub: 11250,
		},
		cashRub: 10000,
		cardRub: 25000,
		sbpRub: 10000,
		depositRub: 0,
		effectiveTotalCashRub: 45000,
		emrSigned: 5,
		countedCashRub: 10000,
		cashDifferenceRub: 0,
		isCashBalanced: true,
		cashboxName: "Касса №1",
		fiscalDocNumber: "Без фискализации",
		compensationModel: "piece_rate",
		calculatedPayoutRub: 11250,
		labDeductionsRub: 0,
		...overrides,
	};
}

describe("renderDoctorShiftStatementHtml", () => {
	it("does not fabricate FD/FPD/FN numbers when fiscal attributes are absent", () => {
		const html = renderDoctorShiftStatementHtml(baseParams());

		assert.equal(html.includes("00042"), false);
		assert.equal(html.includes("3829104812"), false);
		assert.equal(html.includes("996044030"), false);
		assert.ok(html.includes("Фискальный документ не привязан"));
		assert.equal(html.includes("54-ФЗ"), false);
		assert.equal(html.includes("ФФД 1.2"), false);
		assert.ok(html.includes("Электронных карт заверено ПЭП"));
	});

	it("renders real fiscal attributes and escapes HTML special characters", () => {
		const html = renderDoctorShiftStatementHtml(
			baseParams({
				doctorFullName: "<script>alert(1)</script>",
				clinicName: 'Клиника "А&Б"',
				fiscalDocumentNumber: "12345",
				fiscalSign: "9876543210",
				fiscalDriveNumber: "777000111<b>",
			}),
		);

		assert.ok(html.includes("ФД: 12345 • ФПД: 9876543210 • ФН: 777000111&lt;b&gt;"));
		assert.equal(html.includes("<script>alert(1)</script>"), false);
		assert.ok(html.includes("&lt;script&gt;alert(1)&lt;/script&gt;"));
		assert.ok(html.includes("Клиника &quot;А&amp;Б&quot;"));
		assert.equal(html.includes("Фискальный документ не привязан"), false);
	});
});
