import assert from "node:assert/strict";
import { describe, it } from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import {
	ACQUIRING_GATEWAY_OPTIONS,
	AcquiringGatewayControlPanel,
	formatAcquiringStatusRu,
} from "../components/billing/AcquiringGatewayControlPanel.js";
import { ReceiptPrintFiscalFooter } from "../components/finance/receiptPrintModules/ReceiptPrintFiscalFooter.js";
import { OrthopedicPassportHeader } from "../components/orthopedics/passport/OrthopedicPassportHeader.js";
import { RadiologyReferralPreviewPane } from "../components/radiology/radiologyReferral/RadiologyReferralPreviewPane.js";
import {
	CLOUD_KKT_OPTIONS,
	CloudKktSection,
	formatCloudKktStatusRu,
} from "../components/settings/hardware/kkt/CloudKktSection.js";
import { ActQrVerificationStamp } from "../components/treatment-plans/actSignatures/ActQrVerificationStamp.js";

const SAMPLE_SVG = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><rect width="24" height="24" fill="#ffffff"/><path d="M2 2h4v4H2z" fill="#000000"/></svg>';

describe("Theme QR preservation, Cloud KKT 7 providers & Sberbank acquiring (6G)", () => {
	it("4 QR components preserve white background with >=8px quiet zone (p-2) and dark ink", () => {
		const receiptHtml = renderToStaticMarkup(
			React.createElement(ReceiptPrintFiscalFooter, {
				receipt: {
					fnSerial: "9999078900001234",
					fiscalDocumentNumber: "101",
					fiscalSign: "1234567890",
					taxationSystemName: "УСН Доходы",
					taxDeductionCategory: "1",
					isWarrantyZeroAct: false,
					ofdUrl: "https://ofd.example/check",
				} as Parameters<typeof ReceiptPrintFiscalFooter>[0]["receipt"],
				fnsQrSvg: SAMPLE_SVG,
			}),
		);
		assert.match(receiptHtml, /data-preserve-white="true"[^>]*data-testid="fns-fiscal-qr-svg"/);
		assert.ok(receiptHtml.includes("p-2 bg-white dark:bg-white text-black"));

		const passportHtml = renderToStaticMarkup(
			React.createElement(OrthopedicPassportHeader, {
				clinicName: "Клиника Тест",
				passportNumber: "OP-2026-001",
				issueDate: "26.12.2026",
				batchLot: "LOT-42",
				toothFdi: "11",
			}),
		);
		assert.match(passportHtml, /data-preserve-white="true"[^>]*data-testid="passport-qr-code"/);
		assert.ok(passportHtml.includes("p-2 bg-white dark:bg-white text-black"));

		const radiologyHtml = renderToStaticMarkup(
			React.createElement(RadiologyReferralPreviewPane, {
				activeTab: "preview",
				referralNumber: "REF-1",
				clinic: "Клиника Тест",
				license: "ЛО-77",
				phone: "+7 495 000-00-00",
				currentPartner: {
					id: "p1",
					nameRu: "Центр КТ",
					address: "г. Москва",
					phone: "+7 495 000-00-01",
				} as Parameters<typeof RadiologyReferralPreviewPane>[0]["currentPartner"],
				barcodeSvg: SAMPLE_SVG,
				qrCodeSvg: SAMPLE_SVG,
				patientFullName: "Иванов И.И.",
				patientBirth: "01.01.1990",
				patientCard: "К-1",
				docName: "Петров П.П.",
				currentFov: {
					id: "f1",
					labelRu: "8×8",
					voxelMm: 0.2,
					descriptionRu: "Челюсти",
					doseUSv: 45,
				} as Parameters<typeof RadiologyReferralPreviewPane>[0]["currentFov"],
				currentGoal: {
					id: "g1",
					labelRu: "Имплантация",
					descriptionRu: "Оценка кости",
				} as Parameters<typeof RadiologyReferralPreviewPane>[0]["currentGoal"],
				targetTeethDisplay: "36",
				diagnosisIcd10: "K08.1",
				isPregnancyExcluded: true,
				hasMetallicArtifacts: false,
				onCopyText: () => {},
			}),
		);
		assert.match(radiologyHtml, /p-2 bg-white dark:bg-white text-black[^"]*" data-preserve-white="true"/);

		const actHtml = renderToStaticMarkup(
			React.createElement(ActQrVerificationStamp, {
				actData: {
					actNumber: "ACT-1",
					actDate: "26.12.2026",
					status: "signed",
					isUkepSigned: false,
					signingMethod: "paper",
				} as Parameters<typeof ActQrVerificationStamp>[0]["actData"],
				palette: {
					softBg: "#f8fafc",
					accentBorder: "#cbd5e1",
					primaryDark: "#0f766e",
				} as Parameters<typeof ActQrVerificationStamp>[0]["palette"],
				verificationHash: "abc123",
			}),
		);
		assert.match(actHtml, /bg-white dark:bg-white text-black p-2[^>]*data-preserve-white="true"/);
	});

	it("CloudKktSection renders all 7 providers with honest Evotor note and AcquiringGatewayControlPanel includes Sberbank", () => {
		assert.deepEqual(
			CLOUD_KKT_OPTIONS.map((o) => o.label),
			[
				"CloudKassir",
				"КОМТЕТ Касса",
				"МодульКасса",
				"LIFE PAY",
				"OFD.ru Ferma",
				"OrangeData",
				"Эвотор Облако (история и предзаказ)",
			],
		);
		assert.equal(formatCloudKktStatusRu("printed"), "Напечатан");
		assert.equal(formatCloudKktStatusRu("pending"), "В очереди / ждёт оплаты");
		assert.equal(formatCloudKktStatusRu("failed"), "Ошибка");

		const defaultCloudHtml = renderToStaticMarkup(React.createElement(CloudKktSection));
		assert.equal(defaultCloudHtml.includes("CloudKassir"), true);
		assert.equal(defaultCloudHtml.includes("evotor-cloud-honesty-note"), false);
		assert.equal(defaultCloudHtml.includes("Отправить тестовый чек"), true);

		const evotorHtml = renderToStaticMarkup(
			React.createElement(CloudKktSection, { defaultProvider: "evotor_cloud" }),
		);
		assert.equal(evotorHtml.includes("Эвотор Облако (история и предзаказ)"), true);
		assert.equal(evotorHtml.includes("evotor-cloud-honesty-note"), true);
		assert.equal(evotorHtml.includes("История / предзаказ, не прямая печать чека"), true);
		assert.equal(evotorHtml.includes("Отправить предзаказ"), true);
		assert.equal(evotorHtml.includes("evotor_cloud"), false);
		assert.equal(evotorHtml.includes("ofd_ru_ferma"), false);

		assert.deepEqual(
			ACQUIRING_GATEWAY_OPTIONS.map((o) => o.label),
			["Т-Банк", "ЮKassa", "Альфа-Банк", "Точка Банк", "Сбербанк"],
		);
		assert.equal(formatAcquiringStatusRu("paid"), "Оплачено");
		assert.equal(formatAcquiringStatusRu("refunded"), "Возвращено");

		const acqHtml = renderToStaticMarkup(
			React.createElement(AcquiringGatewayControlPanel, {
				initialBankProvider: "sberbank",
			}),
		);
		assert.equal(acqHtml.includes("Сбербанк"), true);
	});
});
