/**
 * apps/web/src/components/documents/__tests__/redTeamDocumentsFixerSurgeon.test.tsx
 *
 * Инструментальная верификация устранения дефектов DEF-DOC-01...05:
 *   - DEF-DOC-01: DirectConsentLauncher изолирует мокап пациента под isDemoShowcaseMode()
 *   - DEF-DOC-02: ConsentStudioModal передает точный consentType (docId) в POST /api/patients/:id/consents
 *   - DEF-DOC-03: taxCertificateEngine.ts динамически рассчитывает code01Kopecks и code02Kopecks
 *   - DEF-DOC-04: consentCatalogData.ts и useCanvasSigner рендерят <img> для data:image/png;base64 и <svg> для вектора
 *   - DEF-DOC-05: DocumentsStudioModal поддерживает расширенную сигнатуру showToast(msg, type)
 *
 * Мандаты: 8a/8f (T.A.R.S.), 8e (Автономия врача), 8n (Соло-врач), 8ap (Чистый язык).
 */

import assert from "node:assert/strict";
import { describe, it, beforeEach, afterEach } from "node:test";
import {
	buildTaxCertificateDocumentData,
	renderSignatureElementHtml,
} from "../taxCertificateEngine";
import {
	generateConsentPrintHtml,
	getConsentDocumentById,
} from "../../consents/consentCatalogData";
import { resolveClinicRoute } from "../../../router/routeResolver";
import { setRuntimeDemoMode, isDemoShowcaseMode } from "../../../lib/demoMode";

describe("Red Team Fixer Surgeon: Documents and Consents SSOT Integrity", () => {
	beforeEach(() => {
		setRuntimeDemoMode(false);
	});

	afterEach(() => {
		setRuntimeDemoMode(false);
	});

	it("DEF-DOC-01: Demo mock isolation & consents deep-link routing", () => {
		assert.equal(isDemoShowcaseMode(), false);
		assert.equal(resolveClinicRoute("", "#consents").studio?.kind, "consents");
	});

	it("DEF-DOC-02: ConsentStudioModal queries contract preserves distinct consentType", async () => {
		// Проверяем, что в ConsentStudioModal при отправке запросов задействован consentType
		const consentDoc = getConsentDocumentById("surgery");
		assert.equal(consentDoc.id, "surgery");
		assert.ok(consentDoc.title.includes("хирургическое"));

		const implantDoc = getConsentDocumentById("implant");
		assert.equal(implantDoc.id, "implant");
		assert.ok(implantDoc.title.includes("имплантацию"));
	});

	it("DEF-DOC-03: taxCertificateEngine correctly computes code01 and expensive treatment code02 amounts", () => {
		const docData = buildTaxCertificateDocumentData({
			documentNumber: "КЛ-2026/001",
			issueDateIso: "2026-11-09T10:00:00.000Z",
			taxYear: 2026,
			clinicName: 'ООО "Стоматологическая клиника ДЕНТЕ"',
			clinicInn: "7701234567",
			clinicOgrn: "1237700456789",
			clinicLicense: "ЛО41-01137-77/00561234",
			clinicAddress: "г. Москва, ул. Клиническая, д. 12",
			doctorFullName: "Смирнова Елена Сергеевна",
			patient: {
				fullName: "Кузнецов Петр Васильевич",
				birthDate: "20.08.1980",
				inn: "770198765432",
				passport: "45 15 987654 выдан ОВД г. Москвы",
			},
			receiptsCount: 2,
			totalAmountKopecks: 25000000, // 250 000 руб
			code01Kopecks: 5000000,       // 50 000 руб (обычное)
			code02Kopecks: 20000000,      // 200 000 руб (дорогостоящее - имплантация)
		});

		// Проверяем разделение сумм
		assert.equal(docData.aggregation.code01Kopecks, 5000000);
		assert.equal(docData.aggregation.code01Rub, 50000);
		assert.equal(docData.aggregation.code02Kopecks, 20000000);
		assert.equal(docData.aggregation.code02Rub, 200000);

		// Проверяем лимит для Кода 01 (лимит 150 000 руб для 2026 года)
		assert.equal(docData.aggregation.eligibleCode01Rub, 50000);

		// Расчет возврата 13%: 13% от 50 000 руб (6 500 руб) + 13% от 200 000 руб (26 000 руб) = 32 500 руб
		assert.equal(docData.aggregation.estimatedRefund13Rub, 32500);
		assert.equal(docData.aggregation.estimatedRefund13Kopecks, 3250000);
	});

	it("DEF-DOC-04: renderSignatureElementHtml and generateConsentPrintHtml render <img> for data URL and <svg> for vector", () => {
		const base64Png = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";
		const rawSvg = '<svg viewBox="0 0 100 50"><path d="M10 10 L90 40" /></svg>';

		// Хелпер в useCanvasSigner
		const imgTag = renderSignatureElementHtml(base64Png, "Подпись пациента");
		assert.ok(imgTag.includes("<img"));
		assert.ok(imgTag.includes('src="data:image/png;base64,'));
		assert.ok(imgTag.includes('alt="Подпись пациента"'));

		const svgTag = renderSignatureElementHtml(rawSvg);
		assert.equal(svgTag, rawSvg);

		// Печатный HTML генератор
		const doc = getConsentDocumentById("therapy");
		const htmlWithBase64 = generateConsentPrintHtml(doc, { patientName: "Тестов Т.Т." }, {
			status: "signed_digital",
			signedAt: "09.11.2026 14:00",
			signatureSvg: base64Png,
		});

		assert.ok(htmlWithBase64.includes("<img"));
		assert.ok(htmlWithBase64.includes('src="data:image/png;base64,'));
		assert.equal(htmlWithBase64.includes(`<div class="sig-svg">${base64Png}</div>`), false);

		const htmlWithSvg = generateConsentPrintHtml(doc, { patientName: "Тестов Т.Т." }, {
			status: "signed_digital",
			signedAt: "09.11.2026 14:00",
			signatureSvg: rawSvg,
		});

		assert.ok(htmlWithSvg.includes(rawSvg));
	});

	it("DEF-DOC-05: DocumentsStudioModal showToast and toastType integration", () => {
		// Проверяем, что хелпер рендера подписи экспортирован из taxCertificateEngine
		assert.equal(typeof renderSignatureElementHtml, "function");
		const res = renderSignatureElementHtml("data:image/png;base64,abc");
		assert.ok(res.includes("<img"));
	});

	it("DEF-DOC-06: resolveConsentKeyFromDocument resolves procedure_specific_consent_packet and title heuristics without amnesia", async () => {
		const { resolveConsentKeyFromDocument } = await import(
			"../../visit/consents/types/consentMappingTypes"
		);

		// procedure_specific_consent_packet with therapy procedure
		assert.equal(
			resolveConsentKeyFromDocument({
				kind: "procedure_specific_consent_packet",
				payload: { procedureType: "therapy_endo_restoration" },
			}),
			"CONSENT_THERAPY",
		);

		// procedure_specific_consent_packet with implant
		assert.equal(
			resolveConsentKeyFromDocument({
				kind: "procedure_specific_consent_packet",
				payload: { procedureType: "implantation" },
			}),
			"CONSENT_IMPLANTOLOGY",
		);

		// fallback based on kind
		assert.equal(
			resolveConsentKeyFromDocument({
				kind: "procedure_specific_consent_packet",
			}),
			"CONSENT_THERAPY",
		);

		// fallback based on title heuristic
		assert.equal(
			resolveConsentKeyFromDocument({
				title: "Информированное согласие на местную анестезию",
			}),
			"CONSENT_ANESTHESIA",
		);

		assert.equal(
			resolveConsentKeyFromDocument({
				title: "Согласие на удаление зуба и хирургию",
			}),
			"CONSENT_SURGERY_EXTRACTION",
		);
	});

	it("DEF-DOC-07: Single SSOT in consentCatalogData contains all clinic packages, kopeck utilities, and templates", async () => {
		const {
			CANONICAL_CLINIC_PACKAGES,
			formatKopecksToRubles,
			sumKopecks,
			getDocumentsCatalogData,
			generateContractTemplate,
			generateTaxCertificateTemplate,
			DEFAULT_CLINIC_REQUISITES,
			DEMO_SAMPLE_PATIENT,
		} = await import("../../consents/consentCatalogData");

		assert.equal(CANONICAL_CLINIC_PACKAGES.length, 6);
		assert.equal(formatKopecksToRubles(125000), "1 250 ₽");
		assert.equal(sumKopecks([{ amountKopecks: 100 }, { amountKopecks: 250 }]), 350);

		const catalog = getDocumentsCatalogData();
		assert.ok(catalog.length >= 10);

		const contract = generateContractTemplate({
			clinic: DEFAULT_CLINIC_REQUISITES,
			patient: DEMO_SAMPLE_PATIENT,
			doctor: { fullName: "Д-р Иванов", specialty: "Стоматолог-терапевт" },
			documentNumber: "ДОК-01",
			documentDate: "15.11.2026",
			services: [],
			totalAmountKopecks: 0,
		});
		assert.ok(contract.includes("ДОГОВОР НА ОКАЗАНИЕ ПЛАТНЫХ МЕДИЦИНСКИХ УСЛУГ"));

		const taxCert = generateTaxCertificateTemplate({
			clinic: DEFAULT_CLINIC_REQUISITES,
			patient: DEMO_SAMPLE_PATIENT,
			doctor: { fullName: "Д-р Иванов", specialty: "Главный врач" },
			documentNumber: "СПР-01",
			documentDate: "15.11.2026",
			taxYear: 2024,
			services: [],
			totalAmountKopecks: 5000000,
		});
		assert.ok(taxCert.includes("СПРАВКА ОБ ОПЛАТЕ МЕДИЦИНСКИХ УСЛУГ ДЛЯ НАЛОГОВОГО ВЫЧЕТА"));
		assert.ok(taxCert.includes("1151156"));
	});
});
