/**
 * sbpAndReceiptGeneration.test.ts — SBP dynamic QR payload & receipt generation.
 * Mandate 8b: <= 120 lines.
 */
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { parseKopecks } from "@dental/shared";
import { generateFiscalReceipt54Fz, generateSbpPaymentQr } from "../../fiscalReceiptEngine.js";
import type { TreatmentPlanItem } from "../../../treatment-plans/types/index.js";

describe("Fiscal Receipt Engine — SBP QR & Receipt Generation", () => {
	it("generates valid NSPK SBP dynamic QR payload with CRC16 checksum", () => {
		const sbp = generateSbpPaymentQr({
			amountKopecks: parseKopecks(40000),
			orderNumber: "CHK-2026-99123",
			bankMemberId: "100000000111",
		});
		assert.ok(sbp.payloadUrl.startsWith("https://qr.nspk.ru/CHK202699123?type=02&bank=100000000111&sum=4000000&cur=RUB&crc="));
		assert.equal(sbp.crc16.length, 4);
		assert.ok(/^[0-9A-F]{4}$/.test(sbp.crc16));
	});

	it("generates full fiscal receipt with real KKT requisites, OFD verification url and FTS QR string", () => {
		const items: TreatmentPlanItem[] = [
			{
				id: "1",
				toothNumber: 16,
				code804n: "A16.07.002.001",
				name: "Кариес",
				category: "therapy",
				unitPriceRub: 4000,
				priceRub: 4000,
				discountRub: 0,
				quantity: 1,
				stageKind: "stage_1_therapy",
			},
		];
		const receipt = generateFiscalReceipt54Fz({
			items,
			splitPayment: { cardRub: 4000 },
			patientId: "pat-1",
			patientName: "Иванов Иван",
			customerContact: "+7 (999) 111-22-33",
			cashierFullName: "Сидорова А. П.",
			clinicLegalName: "ООО «ДЕНТЕ»",
			fnSerial: "7284440500112233",
			fiscalDocumentNumber: "4812",
			fiscalSign: "3141592653",
			now: new Date("2026-12-25T10:15:00.000Z"),
			clinicTimezone: "Europe/Moscow",
		});

		assert.equal(receipt.totalRub, 4000);
		assert.equal(receipt.totalKopecks, 400000);
		assert.equal(receipt.operationType, "income");
		assert.equal(receipt.operationTypeName, "Приход");
		assert.ok(receipt.receiptNumber.startsWith("CHK-"));
		assert.equal(receipt.fnSerial, "7284440500112233");
		assert.equal(receipt.fiscalDocumentNumber, "4812");
		assert.equal(receipt.fiscalSign, "3141592653");
		assert.equal(receipt.isFiscalized, true);
		assert.equal(receipt.isNonFiscalPreview, false);
		assert.equal(
			receipt.ofdUrl,
			"https://ofd.ru/check?fn=7284440500112233&fd=4812&fpd=3141592653&s=4000.00&n=1",
		);
		assert.equal(
			receipt.qrString,
			"t=20261225T1315&s=4000.00&fn=7284440500112233&i=4812&fp=3141592653&n=1",
		);
		assert.equal(receipt.payments.cardRub, 4000);
		assert.equal(receipt.payments.isFullyAllocated, true);
	});

	it("returns honest non-fiscal preview without fabricating FN/FD/FPD, OFD url or fake cashier", () => {
		const items: TreatmentPlanItem[] = [
			{
				id: "2",
				toothNumber: 26,
				code804n: "A16.07.002.001",
				name: "Пломбирование",
				category: "therapy",
				unitPriceRub: 5500,
				priceRub: 5500,
				discountRub: 0,
				quantity: 1,
				stageKind: "stage_1_therapy",
			},
		];
		const preview = generateFiscalReceipt54Fz({
			items,
			splitPayment: { cardRub: 5500 },
			patientId: "pat-2",
			patientName: "Петрова Анна",
			customerContact: "+7 (999) 222-33-44",
		});

		assert.equal(preview.fnSerial, "");
		assert.equal(preview.fiscalDocumentNumber, "");
		assert.equal(preview.fiscalSign, "");
		assert.equal(preview.ofdUrl, "");
		assert.equal(preview.qrString, undefined);
		assert.equal(preview.cashierFullName, "");
		assert.equal(preview.isFiscalized, false);
		assert.equal(preview.isNonFiscalPreview, true);
		const serialized = JSON.stringify(preview);
		assert.equal(serialized.includes("9960440301234567"), false);
		assert.equal(serialized.includes("Кассир-администратор"), false);

		// Partial KKT requisites must also stay non-fiscal preview (never fabricate missing FPD/FD)
		const partial = generateFiscalReceipt54Fz({
			items,
			splitPayment: { cardRub: 5500 },
			patientId: "pat-2",
			patientName: "Петрова Анна",
			customerContact: "+7 (999) 222-33-44",
			fnSerial: "7284440500112233",
		});
		assert.equal(partial.fnSerial, "");
		assert.equal(partial.fiscalDocumentNumber, "");
		assert.equal(partial.fiscalSign, "");
		assert.equal(partial.ofdUrl, "");
		assert.equal(partial.isFiscalized, false);
		assert.equal(partial.isNonFiscalPreview, true);
	});
});
