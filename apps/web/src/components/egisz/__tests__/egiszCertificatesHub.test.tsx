import { describe, it, afterEach } from "node:test";
import assert from "node:assert/strict";
import { createElement } from "react";
import { renderToString } from "react-dom/server";
import { EgiszCertificatesHubModal, TaxDeductionCertificateDrawer } from "../EgiszCertificatesHubModal";
import { EgiszBackgroundQueueTable } from "../EgiszBackgroundQueueTable";
import { MedicalRecordExtractDrawer } from "../MedicalRecordExtractDrawer";
import {
	generateMedicalRecordExtractPrintHtml,
	type MedicalRecordExtractPayload,
} from "../egiszRemdPrintTemplates";
import type { RemdDocumentRecord } from "../egiszJournalData";
import { setRuntimeDemoMode } from "../../../lib/demoMode.js";
import { DmsStudioModal } from "../../insurance/DmsStudioModal.js";

describe("EGISZ & Official Certificates Hub Decomposition (Mandates 8e, 8n & Apple HIG)", () => {
	afterEach(() => {
		setRuntimeDemoMode(null);
	});

	it("1.1 Decomposed hub modules render closed and open surfaces cleanly", () => {
		const closedHtml = renderToString(
			createElement(EgiszCertificatesHubModal, {
				isOpen: false,
				onClose: () => {},
				patientName: "Смирнова Елена Васильевна",
			}),
		);
		assert.equal(closedHtml, "");

		const openHtml = renderToString(
			createElement(EgiszCertificatesHubModal, {
				isOpen: true,
				onClose: () => {},
				patientName: "Смирнова Елена Васильевна",
			}),
		);
		assert.equal(openHtml.includes("ЕГИСЗ и официальные справки"), true);
	});

	it("1.2 Zero Cartoon Emojis Audit across rendered EGISZ drawers and print HTML (Mandate 8d pt 7)", () => {
		const emojiRegex = /[\u{1F300}-\u{1F6FF}\u{1F900}-\u{1F9FF}\u{2600}-\u{26FF}\u{2700}-\u{27BF}]/u;
		const hubHtml = renderToString(
			createElement(EgiszCertificatesHubModal, {
				isOpen: true,
				onClose: () => {},
				patientName: "Тестов И.И.",
			}),
		);
		const queueHtml = renderToString(createElement(EgiszBackgroundQueueTable, { records: [] }));
		const extractHtml = renderToString(
			createElement(MedicalRecordExtractDrawer, {
				patientName: "Тестов И.И.",
				doctorName: "Врач А.В.",
				clinicName: "ООО «ДЕНТЕ»",
			}),
		);
		const printHtml = generateMedicalRecordExtractPrintHtml({
			clinicName: "ООО «ДЕНТЕ»",
			patientFullName: "Тестов И.И.",
			extractType: "sanitation",
			doctorFullName: "Врач А.В.",
			conclusionText: "Санирован.",
		});

		for (const html of [hubHtml, queueHtml, extractHtml, printHtml]) {
			assert.equal(emojiRegex.test(html), false, "Rendered EGISZ output must contain zero cartoon emojis");
		}
	});

	it("1.3 Doctor Autonomy (Mandate 8e): zero disabled buttons rendered in EGISZ components", () => {
		const hubHtml = renderToString(
			createElement(EgiszCertificatesHubModal, {
				isOpen: true,
				onClose: () => {},
				patientName: "Тестов И.И.",
			}),
		);
		const extractHtml = renderToString(
			createElement(MedicalRecordExtractDrawer, {
				patientName: "Тестов И.И.",
				doctorName: "Врач А.В.",
				clinicName: "ООО «ДЕНТЕ»",
			}),
		);
		assert.equal(/disabled\s*=|disabled[\s>]/i.test(hubHtml), false);
		assert.equal(/disabled\s*=|disabled[\s>]/i.test(extractHtml), false);
	});

	it("2.1 EgiszCertificatesHubModal renders 3 statutory sections (Queue, Tax Deduction, Extracts)", () => {
		const html = renderToString(
			createElement(EgiszCertificatesHubModal, {
				isOpen: true,
				onClose: () => {},
				patientName: "Смирнова Елена Васильевна",
			}),
		);
		assert.ok(html.includes("ЕГИСЗ и официальные справки"));
		assert.ok(html.includes("Фоновый журнал"));
		assert.ok(html.includes("Справка для налогового вычета"));
		assert.ok(html.includes("Выписки и справки"));
		assert.ok(html.includes('data-dente-modal-surface="true"'), "Must render ResponsiveModalSurface with mobile bottom sheet handle");
	});

	it("2.2 EgiszBackgroundQueueTable renders badges for sent, error and queued records", () => {
		const records = [
			{ id: "1", docTitle: "СЭМД 105", patientFullName: "Иванов И.И.", status: "accepted_by_egisz" as const, createdAt: "2026-10-15T10:00:00Z" },
			{ id: "2", docTitle: "СЭМД 303", patientFullName: "Петров П.П.", status: "error" as const, createdAt: "2026-10-15T11:00:00Z" },
			{ id: "3", docTitle: "СЭМД 102", patientFullName: "Сидоров С.С.", status: "draft" as const, createdAt: "2026-10-15T12:00:00Z" },
		];
		const html = renderToString(
			createElement(EgiszBackgroundQueueTable, {
				records: records as unknown as readonly RemdDocumentRecord[],
				onRetryRecord: () => {},
				onDownloadZip: () => {},
			}),
		);
		assert.ok(html.includes("Отправлен"));
		assert.ok(html.includes("Ошибка"));
		assert.ok(html.includes("В очереди"));
		assert.ok(html.includes("Повторить"), "Must render retry button for failed/queued documents");
		assert.ok(html.includes("ZIP"), "Must render ZIP download button");
	});

	it("2.3 EgiszBackgroundQueueTable renders honest empty state when records array is empty", () => {
		const html = renderToString(
			createElement(EgiszBackgroundQueueTable, { records: [] }),
		);
		assert.ok(html.includes("Фоновая очередь чиста"));
		assert.ok(html.includes("egisz-empty-box"));
	});

	it("3.1 TaxDeductionCertificateDrawer calculates exact totals and renders payments without 54-FZ jargon", () => {
		const payments = [
			{ date: "2026-02-14", serviceCode: "1" as const, serviceDescription: "Лечение кариеса", amountKopecks: 1500000 },
			{ date: "2026-06-10", serviceCode: "2" as const, serviceDescription: "Имплантация", amountKopecks: 3500000 },
		];
		const html = renderToString(
			createElement(TaxDeductionCertificateDrawer, {
				patientName: "Кузнецов А.А.",
				patientInn: "770199887766",
				payments,
			}),
		);
		assert.ok(
			html.includes("50") && html.includes("000,00"),
			"Total sum 50 000,00 Rubles must be calculated exactly",
		);
		assert.ok(html.includes("Оплачено за медицинские услуги"), "Clean Russian heading without 54-FZ jargon");
		assert.ok(!html.includes("по чекам 54-ФЗ"), "Must not contain raw 54-FZ jargon in client UI");
		assert.ok(html.includes("Печать бланка ФНС с QR-кодом"));
		assert.ok(html.includes("Кузнецов А.А."));
		assert.ok(html.includes("770199887766"));
	});

	it("3.2 TaxDeductionCertificateDrawer in production mode renders honest empty state without leaks (Mandate 8wy)", () => {
		setRuntimeDemoMode(false);
		const html = renderToString(
			createElement(TaxDeductionCertificateDrawer, {
				patientName: "Боевой Пациент",
				patientInn: "770100000000",
			}),
		);
		assert.ok(html.includes("Нет зарегистрированных оплат за выбранный период"), "Must show honest empty state in prod");
		assert.ok(html.includes("0,00") && html.includes("₽"), "Amount must be 0,00 ₽ when no payments exist");
		assert.ok(!html.includes("97\u00A0500"), "Must NOT leak demo 97 500 ₽ preset payments into production");
		assert.ok(!html.includes("Брекет-система"), "Must NOT contain fake sample services in production");
	});

	it("3.3 TaxDeductionCertificateDrawer keeps empty payments when none passed (zero demo sample leakage)", () => {
		setRuntimeDemoMode(true);
		const html = renderToString(
			createElement(TaxDeductionCertificateDrawer, {
				patientName: "Демо Пациент",
			}),
		);
		assert.ok(html.includes("Нет зарегистрированных оплат за выбранный период"));
	});

	it("3.4 EgiszCertificatesHubModal in production mode isolates tax deduction from demo leaks", () => {
		setRuntimeDemoMode(false);
		const html = renderToString(
			createElement(EgiszCertificatesHubModal, {
				isOpen: true,
				onClose: () => {},
				initialSection: "tax_deduction",
				patientName: "Боевой Пациент",
			}),
		);
		assert.ok(html.includes("Нет зарегистрированных оплат за выбранный период"), "Modal in prod must show empty payments state");
		assert.ok(!html.includes("97500.00"), "Modal in prod must NOT leak demo 97 500 ₽ preset");
	});

	it("4.1 MedicalRecordExtractDrawer renders statutory options and print button", () => {
		const html = renderToString(
			createElement(MedicalRecordExtractDrawer, {
				patientName: "Федорова М.С.",
				doctorName: "Д-р Васильев",
				clinicName: "ООО «ДЕНТЕ»",
			}),
		);
		assert.ok(html.includes("Справка о санации"));
		assert.ok(html.includes("Санаторно-курортная карта"));
		assert.ok(html.includes("Выписка из медицинской карты"), "Must use clean clinical language without 043/u order number");
		assert.ok(html.includes("Распечатать официальный бланк"));
	});

	it("4.1b MedicalRecordExtractDrawer defaults to empty doctor/clinic instead of phantom Иванов И.И.", () => {
		const html = renderToString(
			createElement(MedicalRecordExtractDrawer, {
				patientName: "Федорова М.С.",
			}),
		);
		assert.equal(html.includes("Иванов И.И."), false, "Must never fall back to phantom doctor name");
		assert.ok(html.includes("Наименование клиники не указано"));
	});

	it("4.1c MedicalRecordExtractDrawer starts empty without phantom K02.1 or sanitation conclusion", () => {
		const html = renderToString(
			createElement(MedicalRecordExtractDrawer, {
				patientName: "Федорова М.С.",
				doctorName: "Врач А.В.",
				clinicName: "ООО «ДЕНТЕ»",
			}),
		);
		assert.equal(html.includes("K02.1"), false, "Must never prefill phantom K02.1 diagnosis");
		assert.equal(html.includes("Полость рта санирована"), false, "Must never prefill phantom sanitation claim");
		assert.equal(html.includes("Противопоказаний к санаторно-курортному лечению нет"), false);
	});

	it("4.2 generateMedicalRecordExtractPrintHtml produces valid statutory HTML without emojis", () => {
		const payload: MedicalRecordExtractPayload = {
			clinicName: "ООО «ДЕНТЕ СТОМАТОЛОГИЯ»",
			patientFullName: "Алексеев Алексей Алексеевич",
			extractType: "sanitation",
			doctorFullName: "Смирнов В.В.",
			conclusionText: "Полость рта санирована. Очагов инфекции нет.",
		};
		const html = generateMedicalRecordExtractPrintHtml(payload);
		assert.ok(html.includes("СПРАВКА О САНАЦИИ ПОЛОСТИ РТА"));
		assert.ok(html.includes("Алексеев Алексей Алексеевич"));
		assert.ok(html.includes("Смирнов В.В."));
		assert.ok(html.includes("ООО «ДЕНТЕ СТОМАТОЛОГИЯ»"));
	});

	it("4.2b generateMedicalRecordExtractPrintHtml leaves empty/blank clinical fields honest without fabricated diagnosis", () => {
		const blankHtml = generateMedicalRecordExtractPrintHtml({
			clinicName: "ООО «ДЕНТЕ»",
			patientFullName: "Соколова И.В.",
			extractType: "clinical_extract",
			doctorFullName: "Врач А.В.",
			diagnosisText: "   ",
			conclusionText: "",
		});
		assert.ok(blankHtml.includes("ФОРМА 043/У"), "Statutory extract heading must remain intact");
		assert.equal(blankHtml.includes("K02.1"), false, "Must never fabricate K02.1 diagnosis when empty");
		assert.equal(blankHtml.includes("Полость рта санирована"), false, "Must never fabricate sanitation conclusion when empty");
		assert.equal(blankHtml.includes("Плановый осмотр стоматолога 1 раз в 6 месяцев"), false, "Must never fabricate recommendations when empty");
		assert.ok(blankHtml.includes("Не указан"));
		assert.ok(blankHtml.includes("Не указано"));
		assert.ok(blankHtml.includes("Не указаны"));

		const filledHtml = generateMedicalRecordExtractPrintHtml({
			clinicName: "ООО «ДЕНТЕ»",
			patientFullName: "Соколова И.В.",
			extractType: "sanatorium",
			doctorFullName: "Врач А.В.",
			diagnosisText: "K08.1 <script>alert(1)</script>",
			conclusionText: "Санация завершена 12.12.2026.",
			recommendationsText: "Осмотр через 12 месяцев.",
		});
		assert.ok(filledHtml.includes("ФОРМА 072/У"));
		assert.ok(filledHtml.includes("K08.1 &lt;script&gt;alert(1)&lt;/script&gt;"));
		assert.ok(filledHtml.includes("Санация завершена 12.12.2026."));
		assert.ok(filledHtml.includes("Осмотр через 12 месяцев."));
	});

	it("5.1 DmsStudioModal in production mode renders honest empty state without leaks (Mandate 8wy)", () => {
		setRuntimeDemoMode(false);
		const html = renderToString(
			createElement(DmsStudioModal, { isOpen: true }),
		);
		assert.ok(html.includes("Нет услуг в счёте текущего визита для распределения ДМС"), "Must render honest empty state notice in production");
		assert.ok(html.includes("0,00\u00A0₽"), "Amounts must be 0,00 ₽ when no bill items exist");
		assert.ok(!html.includes("22 250"), "Must NOT calculate total of 22 250 ₽ from demo items in prod");
	});

	it("5.2 DmsStudioModal in demo mode uses sample bill items (Mandate 8wy)", () => {
		setRuntimeDemoMode(true);
		const html = renderToString(
			createElement(DmsStudioModal, { isOpen: true }),
		);
		assert.ok(!html.includes("Нет услуг в счёте текущего визита для распределения ДМС"), "Demo mode must not show empty notice");
		assert.ok(html.includes("Страховая") && html.includes("Пациент"));
	});
});
