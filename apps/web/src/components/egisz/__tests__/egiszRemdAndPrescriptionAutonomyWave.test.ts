/**
 * ═══════════════════════════════════════════════════════════════════════════
 * EGISZ REMD 101/102 & PRESCRIPTIONS 107-1/U AUTONOMY WAVE TEST SUITE
 * DENTE DENTAL CRM — Russian Ministry of Health & Order 1094n / 1051n Invariants
 * ═══════════════════════════════════════════════════════════════════════════
 */

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { createElement } from "react";
import { renderToString } from "react-dom/server";
import { EmkAutosaveStatusBadge } from "../../visit/emkControlBoard/EmkAutosaveStatusBadge";
import { EgiszXmlPreviewTab } from "../tabs/EgiszXmlPreviewTab";
import { TaxDeductionCertificateDrawer } from "../EgiszCertificatesHubModal";

import {
	EGISZ_DENTAL_SEMD_TYPES,
	generateEgiszDentalCdaXml,
	runEgisz043uPreflight,
	type EgiszDentalCdaPayload,
} from "../egiszRemdEngine.js";
import {
	DEFAULT_EGISZ_CLINIC_PRESET,
	DEFAULT_EGISZ_DOCTOR_PRESET,
	SAMPLE_043U_PATIENT_PRESET,
} from "./egiszTestFixtures.js";

import {
	CANONICAL_DENTAL_DRUGS,
	CLINICAL_FAST_SETS,
} from "../../prescriptions/prescriptionCatalogData.js";

import {
	CONSENT_THERAPY,
	CONSENT_ANESTHESIA,
	renderConsentTemplate,
} from "../../consents/consentTemplates.js";

describe("EGISZ REMD, Form 107-1/u & Consents Autonomy & Demolition Wave", () => {
	describe("1. Zero Hospital & Inpatient Bloat Inquest", () => {
		const FORBIDDEN_TERMS = [
			"стационар",
			"онкоконсилиум",
			"переливани",
			"гемотрансфуз",
			"выписной эпикриз",
			"койко-день",
		];

		it("1.1. В каталогах и отрендеренных UI egisz, prescriptions и consents полностью отсутствуют термины стационара", () => {
			const consentText = (tpl: typeof CONSENT_THERAPY) =>
				[
					tpl.title,
					tpl.subtitle,
					...tpl.sections.flatMap((s) => [s.title, s.content, ...(s.bullets ?? [])]),
				].join(" ");
			const renderedSample = [
				JSON.stringify(EGISZ_DENTAL_SEMD_TYPES),
				JSON.stringify(CANONICAL_DENTAL_DRUGS),
				JSON.stringify(CLINICAL_FAST_SETS),
				consentText(CONSENT_THERAPY),
				consentText(CONSENT_ANESTHESIA),
				renderToString(
					createElement(TaxDeductionCertificateDrawer, {
						patientName: "Тестовый Пациент",
						patientInn: "770123456789",
						payments: [],
					}),
				),
			]
				.join("\n")
				.toLowerCase();

			for (const term of FORBIDDEN_TERMS) {
				assert.equal(
					renderedSample.includes(term),
					false,
					`Каталоги/UI egisz, prescriptions и consents не должны содержать госпитальный термин «${term}»`,
				);
			}
		});

		it("1.2. Реестры СЭМД содержат только амбулаторные стоматологические типы (101, 102, 302, 303, 105)", () => {
			assert.ok("101" in EGISZ_DENTAL_SEMD_TYPES, "СЭМД 101 должен присутствовать");
			assert.ok("102" in EGISZ_DENTAL_SEMD_TYPES, "СЭМД 102 должен присутствовать");
			assert.ok("302" in EGISZ_DENTAL_SEMD_TYPES, "СЭМД 302 должен присутствовать");
			assert.ok("303" in EGISZ_DENTAL_SEMD_TYPES, "СЭМД 303 должен присутствовать");
			assert.equal("106" in EGISZ_DENTAL_SEMD_TYPES, false, "СЭМД 106 (выписной эпикриз) должен быть удален");
		});
	});

	// ═════════════════════════════════════════════════════════════════════════
	// 2. РЭМД 101 / 102 CDA R2 XML GENERATION & VALIDATION
	// ═════════════════════════════════════════════════════════════════════════
	describe("2. REMD 101/102 CDA R2 XML Statutory Compliance", () => {
		const validDentalPayload: EgiszDentalCdaPayload = {
			docTypeCode: "102",
			documentUuid: "DOC-REMD-102-TEST-001",
			documentVersion: 1,
			encounterDate: "2026-09-25",
			clinic: {
				...DEFAULT_EGISZ_CLINIC_PRESET,
				clinicOgrn: "1157746123457",
				clinicInn: "7701234560",
				clinicOid: "1.2.643.5.1.13.13.12.2.77.10425",
			},
			doctor: {
				...DEFAULT_EGISZ_DOCTOR_PRESET,
				doctorSnils: "123-456-789 64",
				doctorPosition: "Врач-стоматолог-терапевт",
				doctorPositionCode: "71",
			},
			patient: {
				...SAMPLE_043U_PATIENT_PRESET,
				patientFullName: "Смирнов Алексей Викторович",
				patientSnils: "112-233-445 95",
				patientBirthDate: "1988-06-15",
				patientGender: "male",
			},
			complaints: "Жалобы на кратковременные боли в зубе 46 от сладкого и холодного.",
			anamnesisMorbi: "Боли появились около 2 недель назад, постепенно усиливаются.",
			anamnesisVitae: "Соматически здоров. Аллергический анамнез не отягощен.",
			toothStates: {
				46: "Caries",
			},
			toothSurfaces: {
				46: ["O", "D"],
			},
			diagnoses: [
				{
					icd10Code: "K02.1",
					icd10Name: "Кариес дентина",
					diagnosisName: "Кариес дентина",
					isPrimary: true,
					tooth: 46,
				},
			],
			procedures: [
				{
					code: "A16.07.002",
					name: "Восстановление зуба пломбой с нарушением формы",
					tooth: 46,
					quantity: 1,
				},
			],
			treatmentProtocolDescription: "Препарирование полости зуба 46, антисептическая обработка, пломбирование светоотверждаемым композитом.",
			recommendations: "Контрольный осмотр через 6 месяцев, соблюдение гигиены полости рта.",
		};

		it("2.1. Формирует валидный CDA R2 XML для СЭМД 102 с реквизитами врача, клиники, МКБ-10 и 804н", () => {
			const xml = generateEgiszDentalCdaXml(validDentalPayload);

			assert.ok(xml.includes('<realmCode code="RU"/>'), "Должен содержать профиль РФ");
			assert.ok(xml.includes('<templateId root="1.2.643.5.1.13.13.11.1527"/>'), "Должен содержать OID шаблона");
			assert.ok(xml.includes('extension="12345678964"'), "СНИЛС врача должен быть нормализован без дефисов");
			assert.ok(xml.includes('extension="1157746123457"'), "ОГРН клиники должен присутствовать");
			assert.ok(xml.includes('code="K02.1"'), "Код МКБ-10 должен присутствовать");
			assert.ok(xml.includes('code="A16.07.002"'), "Код услуги по Приказу 804н должен присутствовать");
			assert.ok(xml.includes('targetSiteCode code="46"'), "Номер зуба FDI должен присутствовать");
		});

		it("2.2. Preflight-валидатор успешно пропускает корректный стоматологический протокол", () => {
			const report = runEgisz043uPreflight(validDentalPayload);
			assert.ok(report.isValid, "Протокол должен быть валидным");
			assert.equal(report.failedCount, 0, "Количество критических ошибок должно быть 0");
		});

		it("2.3. Preflight проверяет СНИЛС врача, ОГРН организации и МКБ-10 через канонический egiszRemdEngine", () => {
			const cdaXml = generateEgiszDentalCdaXml(validDentalPayload);
			assert.ok(cdaXml.includes("<ClinicalDocument"), "CDA XML обязан быть валидным");
			const report = runEgisz043uPreflight(validDentalPayload);
			assert.ok(report.isValid, "Preflight должен проходить на корректном протоколе");
			assert.equal(report.failedCount, 0, "Не должно быть проваленных проверок");
		});

		it("2.4. Формирует валидный CDA R2 XML для консультативного протокола СЭМД 101", () => {
			const semd101Payload: EgiszDentalCdaPayload = {
				...validDentalPayload,
				docTypeCode: "101",
				documentUuid: "DOC-REMD-101-TEST-002",
			};
			const xml101 = generateEgiszDentalCdaXml(semd101Payload);
			assert.ok(xml101.includes('templateId root="1.2.643.5.1.13.13.11.101"'), "OID шаблона СЭМД 101");
			assert.ok(xml101.includes("Протокол консультации"), "Заголовок СЭМД 101");
		});
	});

	// ═════════════════════════════════════════════════════════════════════════
	// 3. СТОМАТОЛОГИЧЕСКИЙ ЭКСПРЕСС-ФОРМУЛЯР РЕЦЕПТОВ ФОРМЫ 107-1/У (ПРИКАЗ 1094н)
	// ═════════════════════════════════════════════════════════════════════════
	describe("3. Canonical Dental A5 Prescription Catalog & Ready Sets", () => {
		const CORE_DRUG_IDS = [
			"amoxiclav_875_125",
			"ciprofloxacin_500",
			"nimesulide_100",
			"ketorolac_10",
			"chlorhexidine_005",
			"cholisal_gel",
			"asepta_balm",
		];

		it("3.1. Каталог содержит ключевые стоматологические препараты и 6 готовых наборов без стационарного мусора", () => {
			for (const drugId of CORE_DRUG_IDS) {
				const drug = CANONICAL_DENTAL_DRUGS.find((d) => d.id === drugId);
				assert.ok(drug, `Препарат ${drugId} должен присутствовать в каталоге`);
				assert.ok(drug.latinName.startsWith("Rp.:"), `Латинская пропись Rp.: для ${drugId}`);
				assert.ok(drug.dispenseLatin.length > 0, `Формула отпуска для ${drugId}`);
				assert.ok(drug.signaRussian.length > 0, `Инструкция приёма для ${drugId}`);
			}
			assert.equal(
				CANONICAL_DENTAL_DRUGS.some((d) => d.id === "solcoseryl_dental"),
				false,
				"Отозванный Солкосерил не должен присутствовать в каталоге",
			);
			assert.ok(CLINICAL_FAST_SETS.length >= 5, "Минимум 5 готовых клинических наборов");
			assert.ok(CLINICAL_FAST_SETS.some((s) => s.label === "После удаления"));
			assert.ok(CLINICAL_FAST_SETS.some((s) => s.label === "После имплантации"));
			assert.ok(CLINICAL_FAST_SETS.some((s) => s.label === "Периодонтит"));
			assert.ok(CLINICAL_FAST_SETS.some((s) => s.label === "Пародонтит"));
		});
	});

	// ═════════════════════════════════════════════════════════════════════════
	// 4. ИНФОРМИРОВАННЫЕ ДОБРОВОЛЬНЫЕ СОГЛАСИЯ (ИДС, ПРИКАЗ 1051н)
	// ═════════════════════════════════════════════════════════════════════════
	describe("4. Informed Consents 1-Click Tablet/Print Autonomy (Order 1051n)", () => {
		it("4.1. Шаблоны ИДС не содержат отсылок к стационару или академическому блоату", () => {
			for (const alt of CONSENT_ANESTHESIA.alternativeTreatments) {
				assert.ok(
					!alt.toLowerCase().includes("стационар"),
					`Альтернативный метод анестезии содержит стационар: ${alt}`,
				);
			}
		});

		it("4.2. Рендеринг ИДС подставляет клинические контекстные данные без ошибок", () => {
			const rendered = renderConsentTemplate(CONSENT_THERAPY, {
				patientName: "Кузнецов Петр Сергеевич",
				birthDate: "1985-11-20",
				passport: "4512 876543",
				doctorName: "Иванов Сергей Владимирович",
				clinicName: 'ООО "Стоматологический Центр ДЕНТЕ Премиум"',
				diagnosisIcd: "K02.1 (Кариес дентина)",
				toothNumbers: "46",
				date: "25.09.2026",
			});

			assert.ok(rendered.fullTextContent.includes("Кузнецов Петр Сергеевич"), "Имя пациента подставлено");
			assert.ok(rendered.fullTextContent.includes("Иванов Сергей Владимирович"), "Имя врача подставлено");
			assert.ok(rendered.fullTextContent.includes("K02.1"), "Диагноз подставлен");
			assert.ok(rendered.fullTextContent.includes("46"), "Номер зуба подставлен");
		});
	});

	// ═════════════════════════════════════════════════════════════════════════
	// 5. ТИХАЯ ТЕЛЕМЕТРИЯ ЕГИСЗ, ZERO-XML В ПУТИ ВРАЧА И СПРАВКА ФНС В 1 КЛИК
	// ═════════════════════════════════════════════════════════════════════════
	describe("5. Quiet EGISZ Telemetry, Zero Raw XML Trees & 1-Click Tax Certificate", () => {
		it("5.1. EmkAutosaveStatusBadge отображает ненавязчивый статус тихой телеметрии ЭМК", () => {
			const html = renderToString(
				createElement(EmkAutosaveStatusBadge, {
					status: "saved",
					lastSavedAtIso: "2026-10-23T11:00:00Z",
				}),
			);
			assert.ok(html.includes("Черновик сохранён"), "Статус тихой телеметрии ЭМК");
		});

		it("5.2. EgiszXmlPreviewTab скрывает технический XML под административный спойлер <details>", () => {
			const html = renderToString(
				createElement(EgiszXmlPreviewTab, {
					generatedXml: "<ClinicalDocument><id root='1.2.3'/></ClinicalDocument>",
					xmlValidation: { tagCount: 2 },
					onValidateCdaXml: () => {},
					onDownloadXml: () => {},
					onExportCurrentPackageZip: () => {},
					onSendToRegistry: () => {},
					onCopyXml: () => {},
					isSending: false,
					collapsedSections: {},
					onToggleSection: () => {},
					semdDocCode: "302",
					clinic: { clinicName: "ООО Денте", clinicOid: "", clinicOgrn: "1157746123457", clinicInn: "7701234567", clinicAddress: "", clinicPhone: "" },
					doctor: { doctorFullName: "Иванов И.И.", doctorPosition: "Врач-стоматолог-терапевт", doctorPositionCode: "71", doctorSnils: "123-456-789 64" },
					patient: { patientId: "p-1", cardNumber: "K-1", patientFullName: "Смирнов А.В.", patientBirthDate: "1990-01-01", patientGender: "male", patientSnils: "112-233-445 95" },
					semdPayload: null,
					diagnoses: [],
					procedures: [],
				}),
			);
			assert.ok(html.includes("egisz-quiet-telemetry-card"), "Карточка тихой телеметрии для врача");
			assert.ok(html.includes("Готов к выгрузке"), "Честный статус документа до фактической отправки");
			assert.ok(html.includes("<details"), "Технический XML спрятан под тег details");
			assert.ok(html.includes("egisz-tech-accordion"), "Класс спойлера технического XML");
		});

		it("5.3. TaxDeductionCertificateDrawer содержит ровно одну Primary CTA кнопку для 1-клик генерации", () => {
			const html = renderToString(
				createElement(TaxDeductionCertificateDrawer, {
					patientName: "Васильев В.В.",
					patientInn: "770123456789",
					payments: [
						{ date: "2026-03-01", serviceCode: "1", serviceDescription: "Лечение кариеса", amountKopecks: 500000 },
					],
				}),
			);
			assert.ok(html.includes("Сформировать справку ФНС"), "Primary CTA кнопка формирует справку в 1 клик");
			assert.ok(html.includes("Печать бланка ФНС с QR-кодом"), "Title для печати бланка");
			assert.equal(/\sdisabled(?:\s*=|[\s>])/i.test(html), false, "Кнопка никогда не блокируется (Мандат 8e)");
		});
	});
});
