/**
 * packages/shared/src/emr/recordPrint/recordPrint.test.ts
 *
 * Перенос D3 / S21-1: контракт печатной цепи ЭМК 043/у из @dental/shared.
 * Репродюцирующий тест был написан ДО переноса: до него импорт @dental/shared
 * не экспортировал generateMedicalRecordPrintHtml — тест падал (RED),
 * после переноса цепи в packages/shared/src/emr/recordPrint — зелёный.
 */
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
	generateMedicalRecordPrintHtml,
	renderFdiFormulaTableHtml,
	formatPatientAge,
	escapeHtml,
	type MedicalRecordData,
} from "../../index.js";

function buildRecordData(): MedicalRecordData {
	return {
		formNumber: "МК-001",
		formOrderName: "Медицинская документация стоматологической клиники",
		clinic: {
			clinicName: "Клиника ДЕНТЕ",
			clinicLegalName: "ООО «ДЕНТЕ СТОМАТОЛОГИЯ»",
			clinicAddress: "г. Москва, ул. Арбат, д. 24",
			clinicPhone: "+7 (495) 123-45-67",
			clinicOgrn: "1157746123456",
			clinicInn: "7704123456",
			clinicKpp: "770401001",
			licenseNumber: "ЛО-77-01-019876",
			licenseDate: "10.02.2024",
			licenseIssuer: "Департамент здравоохранения г. Москвы",
			chiefDoctorFullName: "Прохоров К. И.",
		},
		passport: {
			medicalCardNumber: "МК-2026-0042",
			cardOpenedDate: "2026-09-01",
			patientFullName: "Волкова Елена Сергеевна",
			patientBirthDate: "1992-04-18",
			patientSex: "female",
			patientPhone: "+79031234567",
			patientEmail: "volkova@example.com",
			patientAddressRegistration: "г. Москва, ул. Лесная, д. 15, кв. 8",
			patientAddressResidence: "г. Москва, ул. Лесная, д. 15, кв. 8",
			patientIdentityDocument: "Паспорт гражданина РФ 45 14 № 123456",
			patientSnils: "123-456-789 00",
			patientInsurancePolicy: "—",
			patientInsuranceCompany: "—",
			patientPrivilegeCategory: "—",
			primaryDiagnosisText: "К02.1 Кариес дентина зуба 36 [МКБ-10: К02.1]",
			primaryDiagnosisIcd10: "K02.1",
			attendingDoctorFullName: "Д-р Смирнов К. И.",
			attendingDoctorSpecialty: "Врач-стоматолог-терапевт",
			attendingDoctorSnils: "123-456-789 00",
		},
		anamnesis: {
			chiefComplaint: "Жалобы на кратковременную боль от сладкого и холодного в области зуба 36.",
			historyOfPresentIllness: "Боль впервые появилась 2 недели назад, усиливалась при приёме холодных напитков.",
			medicalHistoryVitae: "Соматически здорова, хронические заболевания отрицает.",
			allergologicalHistory: "Аллергологический анамнез не отягощен. Аллергию на анестетики отрицает.",
			concomitantSomaticDiseases: "Не выявлено.",
			currentSystemicMedications: "Лекарственные препараты на постоянной основе не принимает.",
			pastDentalInterventions: "Ранее проводилась санация зубов 16, 26, 46.",
			pregnancyLactationStatus: "Не применимо",
			occupationalHazardsAndHabits: "Вредные привычки отрицает",
		},
		dentalStatus: {
			odontogramTeeth: [
				{ toothNumber: 36, statusCode: "caries_media", surfaces: ["occlusal"], mobility: "none", furcationInvolvement: "none" },
			],
			dmftIndex: {
				decayed: 1,
				filled: 0,
				missing: 0,
				totalDmft: 1,
				decayedSurfaces: 1,
				filledSurfaces: 0,
				totalDmfs: 1,
				deciduousDecayed: 0,
				deciduousFilled: 0,
				deciduousExtracted: 0,
				totalDft: 0,
				intensityLevel: "very_low",
			},
			cpitnIndex: {
				sextant18_14: "0_healthy",
				sextant13_23: "0_healthy",
				sextant24_28: "0_healthy",
				sextant48_44: "0_healthy",
				sextant43_33: "0_healthy",
				sextant34_38: "0_healthy",
				treatmentNeedCategory: "0_none",
			},
			hygieneIndexOhiS: {
				debrisScore: 0.4,
				calculusScore: 0.2,
				totalScore: 0.6,
				ratingText: "Хороший уровень гигиены",
			},
			biteType: "orthognathic",
			biteDescription: "Прикус ортогнатический.",
			oralMucosaStatus: {
				color: "pale_pink_normal",
				moisture: "normal",
				pathologicalElements: null,
				gingivalPapillae: "normal_pointed",
				bleedingPBI: "grade_0",
				tongueStatus: "Язык чистый, влажный",
				regionalLymphNodes: "Лимфоузлы не пальпируются",
				tmjFunction: "Без патологии",
			},
			xrayFindingsDescription: "Без патологии",
			xrayRadiationDoseMsv: 0.02,
		},
		visitDiaries: [
			{
				id: "diary-01",
				entryDate: "2026-09-01",
				entryTime: "11:30",
				toothNumber: "36",
				subjectiveComplaints: "Боль от термических раздражителей в зубе 36.",
				objectiveStatusLocalis: "Зуб 36: глубокая кариозная полость дентина на жевательной поверхности.",
				assessmentDiagnosisText: "К02.1 Кариес дентина зуба 36",
				assessmentIcd10Code: "K02.1",
				procedureProtocol: "Обезболивание Артикаин 1:200 000 — 1.7 мл. Препарирование, пломба Filtek Ultimate.",
				doctorFullName: "Д-р Смирнов К. И.",
				doctorSpecialty: "Врач-стоматолог-терапевт",
			},
		],
		generalTreatmentPlan: "Терапевтическая санация кариеса зуба 36",
		epicrisis: {
			treatmentSummary: "Клиническая санация полости рта завершена успешно.",
			treatmentOutcome: "complete_cure",
			treatmentOutcomeLabel: "Полное выздоровление",
			dispensaryGroup: "D_I_healthy",
			dispensaryGroupLabel: "Д-I (Здоровые)",
			plannedRecallIntervalMonths: 6,
			preventivePlanRecommendations: "Рекомендован осмотр через 6 мес.",
			dateCompleted: "2026-09-01",
			headOfDepartmentFullName: "Прохоров К. И.",
			attendingDoctorFullName: "Д-р Смирнов К. И.",
		},
	};
}

describe("Печатная цепь ЭМК 043/у из @dental/shared (D3 / S21-1)", () => {
	it("generateMedicalRecordPrintHtml строит бланк с водяными знаками ЧЕРНОВИК/ПОДПИСАНО", () => {
		const data = buildRecordData();
		const draft = generateMedicalRecordPrintHtml(data, { isDraft: true, isLocked: false });
		assert.ok(draft.includes('<div class="watermark-draft" aria-hidden="true">ЧЕРНОВИК</div>'));
		assert.ok(!draft.includes("ПОДПИСАНО ВРАЧОМ"));
		assert.ok(draft.includes("01.09.2026"), "Дата заведения карты обязана печататься в формате ДД.ММ.ГГГГ");
		assert.ok(draft.includes("(18.04.1992)"), "Дата рождения пациента обязана печататься в формате ДД.ММ.ГГГГ");
		assert.equal(draft.includes("2026-09-01"), false);
		assert.equal(draft.includes("1992-04-18"), false);

		const withNextVisit = buildRecordData();
		const firstDiary = withNextVisit.visitDiaries[0];
		assert.ok(firstDiary);
		firstDiary.nextVisitDate = "2027-02-20";
		const withNextHtml = generateMedicalRecordPrintHtml(withNextVisit, { isDraft: true, isLocked: false });
		assert.ok(withNextHtml.includes("20.02.2027"));
		assert.equal(withNextHtml.includes("2027-02-20"), false);

		const manualData = buildRecordData();
		manualData.passport.cardOpenedDate = "сентябрь 2026 <script>x</script>";
		manualData.passport.patientBirthDate = "1992";
		const manualHtml = generateMedicalRecordPrintHtml(manualData, { isDraft: true, isLocked: false });
		assert.ok(manualHtml.includes("сентябрь 2026 &lt;script&gt;x&lt;/script&gt;"));
		assert.ok(manualHtml.includes("(1992)"));
		assert.equal(manualHtml.includes("01.01.1992"), false);

		const signed = generateMedicalRecordPrintHtml(data, { isDraft: false, isLocked: true });
		assert.ok(signed.includes("ПОДПИСАНО ВРАЧОМ"));
		assert.ok(!signed.includes('<div class="watermark-draft" aria-hidden="true">ЧЕРНОВИК</div>'));

		// P0 63-FZ / 323-FZ: includeUkepStamp=true without real ukepSignature must NEVER forge a certificate
		assert.equal(signed.includes("00E103503"), false, "Фейковый серийный номер УКЭП запрещён");
		assert.equal(signed.includes("ИнфоТеКС"), false, "Фейковый УЦ ИнфоТеКС запрещён");
		assert.equal(signed.includes("Федеральное казначейство РФ"), false, "Фейковый УЦ запрещён");
		assert.equal(/Документ подписан усиленной квалифицированной/i.test(signed), false);
		assert.ok(signed.includes("Электронная подпись не прикреплена"));

		// Incomplete ukepSignature (blank issuer) also refuses to print fake/partial signature
		const partialSig = generateMedicalRecordPrintHtml(data, {
			isDraft: false,
			isLocked: true,
			includeUkepStamp: true,
			ukepSignature: {
				certSerial: "CERT-TEST-1",
				ownerFullName: "Врач Тест",
				validFromDisplay: "2026-02-01",
				validToDisplay: "2027-02-01",
				issuerName: "   ",
			},
		});
		assert.equal(/Документ подписан усиленной квалифицированной/i.test(partialSig), false);
		assert.ok(partialSig.includes("Электронная подпись не прикреплена"));

		// Real ukepSignature renders formatted dates and escapes XSS
		const withRealSig = generateMedicalRecordPrintHtml(data, {
			isDraft: false,
			isLocked: true,
			includeUkepStamp: true,
			ukepSignature: {
				certSerial: "CERT-<script>1</script>",
				ownerFullName: "Смирнов К. И.",
				validFromDisplay: "2026-02-01",
				validToDisplay: "2027-02-01",
				issuerName: "УЦ <img src=x>",
			},
		});
		assert.ok(withRealSig.includes("Документ подписан усиленной квалифицированной электронной подписью (УКЭП)"));
		assert.ok(withRealSig.includes("CERT-&lt;script&gt;1&lt;/script&gt;"));
		assert.ok(withRealSig.includes("УЦ &lt;img src=x&gt;"));
		assert.equal(withRealSig.includes("<script>1</script>"), false);
		assert.equal(withRealSig.includes("<img src=x>"), false);
		assert.ok(withRealSig.includes("01.02.2026"));
		assert.ok(withRealSig.includes("01.02.2027"));
		assert.equal(withRealSig.includes("2026-02-01"), false);
	});

	it("бланк экранирует пользовательские данные (паспорт с апострофом не ломает разметку)", () => {
		const data = buildRecordData();
		data.passport.patientFullName = "О'Коннор Валерий Иркульевич";
		data.passport.primaryDiagnosisText = "<script>alert('pwned')</script> К02.1";
		const html = generateMedicalRecordPrintHtml(data, { isDraft: false, isLocked: true });
		assert.ok(!html.includes("<script>alert"), "сырой <script> в бланке запрещён");
		assert.ok(html.includes("О&#39;Коннор"), "апостроф экранируется каноном");
	});

	it("renderFdiFormulaTableHtml рендерит формулу FDI", () => {
		const html = renderFdiFormulaTableHtml(buildRecordData().dentalStatus.odontogramTeeth);
		assert.ok(html.includes("36"));
	});

	it("formatPatientAge считает возраст с русским склонением для YYYY-MM-DD и DD.MM.YYYY без NaN", () => {
		assert.equal(formatPatientAge("1992-04-18", "2026-09-01"), "34 года");
		assert.equal(formatPatientAge("1992-04-18", "20.08.2026"), "34 года");
		assert.equal(formatPatientAge("18.04.1992", "20.08.2026"), "34 года");
		assert.equal(formatPatientAge("29.02.2000", "28.02.2026"), "25 лет");
		assert.equal(formatPatientAge("2026-08-20", "2026-09-01"), "менее 1 месяца");
		assert.equal(formatPatientAge("2026-06-01", "2026-09-01"), "3 месяца");
		assert.equal(formatPatientAge("2026-01-01", "2026-09-01"), "8 месяцев");
		assert.equal(formatPatientAge("2027-01-01", "2026-09-01"), "0 лет");
		assert.equal(formatPatientAge(""), "Возраст не указан");
		assert.equal(formatPatientAge("32.13.2020", "2026-09-01"), "Возраст не указан");
		assert.equal(formatPatientAge("2023-02-29", "2026-09-01"), "Возраст не указан");
		assert.equal(formatPatientAge("1992-04-18", "bad-ref-date").includes("NaN"), false);
		assert.equal(formatPatientAge("20.08.2026", "32.13.2026").includes("NaN"), false);
	});

	it("escapeHtml — канон strings.ts: апостроф, контрольные символы, кириллица", () => {
		assert.equal(escapeHtml("О'Брайен"), "О&#39;Брайен");
		assert.equal(escapeHtml('a"b&c<d>e'), "a&quot;b&amp;c&lt;d&gt;e");
		assert.equal(escapeHtml("Привет, Ёлка!"), "Привет, Ёлка!", "кириллица сохраняется");
		// Канон вырезает [\x00-\x08\x0B\x0C\x0E-\x1F\x7F]: BEL (0x07) и ESC (0x1B)
		// исчезают, обычный текст остаётся. Табуляция 0x09 в класс не входит.
		assert.equal(escapeHtml("a\u0007b\u001bc"), "abc", "контрольные символы вырезаются каноном");
		assert.equal(escapeHtml("a\tb"), "a\tb", "табуляция сохраняется");
		assert.equal(escapeHtml(null), "");
		assert.equal(escapeHtml(undefined), "");
		assert.equal(escapeHtml(42), "42", "числа строкализуются");
	});
});
