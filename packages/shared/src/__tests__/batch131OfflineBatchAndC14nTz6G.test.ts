/**
 * Batch131 — Shared offline fiscal batch timezone, expense/expense_return Tag 1054,
 * CDA R2 C14N timezone formatting & neutral *.example placeholders.
 */

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
	buildFnsQrString,
	processOfflineFiscalBatch,
	type OfflineQueueFiscalItem,
} from "../fiscal/offlineBatch/index.js";
import { generateZReportTape } from "../fiscal/offlineBatch/zReportExtractor.js";
import { formatHl7DateTime, formatRuDate } from "../cda/c14n.js";
import { REPRESENTATIVE_DOCUMENT_TEMPLATE_VARIABLES } from "../documents/templateVariables/representativeVariables.js";
import { buildEscPosHardwareTestPatternBuffer } from "../hardware/escpos/receiptFormatter.js";

describe("Batch131 — offlineBatch TZ & Tag 1054, CDA C14N TZ, neutral *.example defaults", () => {
	const MIDNIGHT_ISO = "2026-12-31T22:30:00.000Z";

	it("1. buildFnsQrString maps FFD 1.2 Tag 1054 (1..4) and formats midnight across 3 timezones", () => {
		const base = {
			issuedAtIso: MIDNIGHT_ISO,
			totalRubFormatted: "2500.00",
			fnSerial: "7380440700123456",
			fiscalDocNumber: 77,
			fiscalSign: "9876543210",
		};

		assert.equal(
			buildFnsQrString({ ...base, operationType: "income", timeZone: "UTC" }),
			"t=20261231T2230&s=2500.00&fn=7380440700123456&i=77&fp=9876543210&n=1",
		);
		assert.equal(
			buildFnsQrString({ ...base, operationType: "income_return", timeZone: "Europe/Samara" }),
			"t=20270101T0230&s=2500.00&fn=7380440700123456&i=77&fp=9876543210&n=2",
		);
		assert.equal(
			buildFnsQrString({ ...base, operationType: "expense", timeZone: "Asia/Vladivostok" }),
			"t=20270101T0830&s=2500.00&fn=7380440700123456&i=77&fp=9876543210&n=3",
		);
		assert.equal(
			buildFnsQrString({ ...base, operationType: "expense_return", timeZone: "UTC" }),
			"t=20261231T2230&s=2500.00&fn=7380440700123456&i=77&fp=9876543210&n=4",
		);
	});

	it("2. processOfflineFiscalBatch propagates clinicTimezone into both FNS QR and Z-report tape", () => {
		const items: readonly OfflineQueueFiscalItem[] = [
			{
				id: "b131-tz-1",
				patientId: "pat-1",
				timestampIso: MIDNIGHT_ISO,
				operationType: "expense",
				items: [{ name: "Выплата поставщику", priceRub: 1200, quantity: 1 }],
				tenders: { cashRub: 1200 },
			},
			{
				id: "b131-tz-2",
				patientId: "pat-2",
				timestampIso: "2027-01-01T00:15:00.000Z",
				operationType: "expense_return",
				items: [{ name: "Возврат поставщику", priceRub: 300, quantity: 1 }],
				tenders: { cashRub: 300 },
			},
		];

		const resSamara = processOfflineFiscalBatch(items, {
			fnSerial: "7380440700123456",
			clinicTimezone: "Europe/Samara",
		});
		const resUtc = processOfflineFiscalBatch(items, {
			fnSerial: "7380440700123456",
			clinicTimezone: "UTC",
		});
		const resVlad = processOfflineFiscalBatch(items, {
			fnSerial: "7380440700123456",
			clinicTimezone: "Asia/Vladivostok",
		});

		assert.ok(resUtc.processedReceipts[0]?.fnsQrString.includes("t=20261231T2230"));
		assert.ok(resUtc.processedReceipts[0]?.fnsQrString.endsWith("&n=3"));
		assert.ok(resUtc.processedReceipts[1]?.fnsQrString.endsWith("&n=4"));
		assert.ok(resUtc.shifts[0]?.zReport.zReportTapeText58mm.includes("31.12.2026 22:30"));

		assert.ok(resSamara.processedReceipts[0]?.fnsQrString.includes("t=20270101T0230"));
		assert.ok(resSamara.shifts[0]?.zReport.zReportTapeText80mm.includes("01.01.2027 02:30"));
		assert.ok(resSamara.shifts[0]?.zReport.zReportTapeText80mm.includes("01.01.2027 04:15"));

		assert.ok(resVlad.processedReceipts[0]?.fnsQrString.includes("t=20270101T0830"));
		assert.ok(resVlad.shifts[0]?.zReport.zReportTapeText58mm.includes("01.01.2027 08:30"));

		// Direct generateZReportTape honors explicit clinicTimezone (and falls back to MSK when omitted)
		const baseReport = resSamara.shifts[0]?.zReport;
		assert.ok(baseReport);
		const mskTape = generateZReportTape(baseReport, {}, "58mm");
		assert.ok(mskTape.includes("01.01.2027 01:30"));
	});

	it("3. formatHl7DateTime and formatRuDate respect explicit timeZone at New Year midnight", () => {
		assert.equal(formatHl7DateTime(MIDNIGHT_ISO, true, "UTC"), "20261231223000+0000");
		assert.equal(formatHl7DateTime(MIDNIGHT_ISO, true, "Europe/Samara"), "20270101023000+0400");
		assert.equal(formatHl7DateTime(MIDNIGHT_ISO, true, "Asia/Vladivostok"), "20270101083000+1000");
		// Date-only (birthTime) follows the clinic calendar date
		assert.equal(formatHl7DateTime(MIDNIGHT_ISO, false, "UTC"), "20261231");
		assert.equal(formatHl7DateTime(MIDNIGHT_ISO, false, "Europe/Samara"), "20270101");
		assert.equal(formatHl7DateTime(MIDNIGHT_ISO, false, "Asia/Vladivostok"), "20270101");
		// Default (undefined / invalid) resolves to Europe/Moscow (+03:00)
		assert.equal(formatHl7DateTime(MIDNIGHT_ISO, true), "20270101013000+0300");
		assert.equal(formatHl7DateTime(MIDNIGHT_ISO, true, "Invalid/Zone"), "20270101013000+0300");

		assert.equal(formatRuDate(MIDNIGHT_ISO, "UTC"), "31.12.2026");
		assert.equal(formatRuDate(MIDNIGHT_ISO, "Europe/Samara"), "01.01.2027");
		assert.equal(formatRuDate(MIDNIGHT_ISO, "Asia/Vladivostok"), "01.01.2027");
		assert.equal(formatRuDate(MIDNIGHT_ISO), "01.01.2027");
		assert.equal(formatRuDate(null), "");
	});

	it("4. representativeVariables & receiptFormatter use neutral *.example domains", () => {
		const emailVar = REPRESENTATIVE_DOCUMENT_TEMPLATE_VARIABLES.find(
			(v) => v.token === "Представитель.Email",
		);
		assert.ok(emailVar);
		assert.equal(emailVar.exampleValue, "representative@clinic.example");
		assert.equal(emailVar.exampleValue.includes("dente-clinic.ru"), false);

		const bytes = buildEscPosHardwareTestPatternBuffer({ paperWidthMm: 58 });
		const latin1 = Buffer.from(bytes).toString("latin1");
		assert.ok(latin1.includes("https://clinic.example/hardware/test"));
		assert.equal(latin1.includes("dente.clinic/hardware/test"), false);
	});
});
