import assert from "node:assert";
import { describe, test } from "node:test";
import {
	// 1. Форма 043/у
	fullForm043uPayloadSchema,
	calculateDmftFromOdontogram,
	renderForm043uHtml,
	PERMANENT_FDI_TEETH,
	DECIDUOUS_FDI_TEETH,

	// 2. Рецепты 107-1/у и 148-1/у-88
	form107_1uPayloadSchema,
	form148_1u88PayloadSchema,
	renderForm107_1uHtml,
	renderForm148_1u88Html,
	generateForm107_1uPayload,
	generateForm148_1u88Payload,
	DENTAL_PRESCRIPTION_DRUG_CATALOG,
	CONTROLLED_DRUG_PRESETS,
	DENTAL_DRUG_INTERACTION_RULES,
	DENTAL_DRUG_DOSAGE_LIMITS,
	evaluatePrescriptionPharmacologicalSafety,

	// 3. ИДС и Отказ 1051н
	informedConsent1051nPayloadSchema,
	generateStatutoryConsent1051nPayload,
	renderInformedConsent1051nHtml,
	generateStatutoryRefusal1051nPayload,
	generateMedicalInterventionRefusal1051nHtml,
	generateMedicalInterventionRefusal1051nText,
	renderMedicalInterventionRefusal1051nHtml,

	// 4. Договор 736 и Акт 804н
	paidServiceContract736PayloadSchema,
	renderPaidServiceContract736Html,
	actOfCompletedWorksPayloadSchema,
	renderActOfCompletedWorksHtml,

	// Реквизиты
	DEFAULT_CLINIC_LICENSE_NUMBER,
	resolveClinicLicense,
	formatClinicLicenseLine,
	generateInformedConsent1051nText,
	generateInformedConsent1051nHtml,
} from "../index.js";

const TEST_CLINIC_LICENSE_NUMBER = "ЛО41-TEST-00/00000001";

describe("Унифицированные медицинские бланки Минздрава РФ (834н, 1094н, 1051н, 804н, ПП РФ 736)", () => {
	const MOCK_CLINIC = {
		legalName: 'ООО "Денте Клиник"',
		fullName: 'ООО "Денте Клиник"',
		address: "г. Москва, ул. Стоматологов, д. 10",
		ogrn: "1234567890123",
		inn: "7701234567",
		phone: "+7 (495) 123-45-67",
		medicalLicenseNumber: TEST_CLINIC_LICENSE_NUMBER,
	};

	const MOCK_PATIENT = {
		fullName: "Иванов Иван Иванович",
		birthDate: "1990-05-15",
		passport: "Паспорт РФ 4510 № 123456, выдан ТП № 1 ОУФМС г. Москвы 20.05.2010",
		address: "г. Москва, Проспект Мира, д. 25, кв. 14",
		phone: "+7 (999) 111-22-33",
		snils: "123-456-789 00",
		medicalCardNumber: "К-2026/043",
	};

	const MOCK_DOCTOR = {
		fullName: "Смирнова Анна Сергеевна",
		specialty: "Врач-стоматолог-терапевт",
	};

	// ─── 1. ФОРМА № 043/у (ПРИКАЗ МЗ РФ № 834н / 804н) ───────────────────────
	describe("1. Форма № 043/у — Медицинская карта стоматологического больного", () => {
		test("валидирует постоянную (32 зуба) и временную (20 зубов) зубную формулу FDI", () => {
			assert.strictEqual(PERMANENT_FDI_TEETH.length, 32);
			assert.strictEqual(DECIDUOUS_FDI_TEETH.length, 20);
			assert.ok(PERMANENT_FDI_TEETH.includes(11));
			assert.ok(PERMANENT_FDI_TEETH.includes(48));
			assert.ok(DECIDUOUS_FDI_TEETH.includes(51));
			assert.ok(DECIDUOUS_FDI_TEETH.includes(85));
		});

		test("рассчитывает индекс интенсивности кариеса КПУ / DMFT", () => {
			const teethMap: Record<number, any> = {
				16: { toothNumber: 16, statusCode: "caries_media" },
				15: { toothNumber: 15, statusCode: "pulpitis_acute" },
				14: { toothNumber: 14, statusCode: "filled_satisfactory" },
				11: { toothNumber: 11, statusCode: "healthy" },
				26: { toothNumber: 26, statusCode: "extracted_absent" },
				36: { toothNumber: 36, statusCode: "periodontitis_chronic" },
				46: { toothNumber: 46, statusCode: "filled_defective" },
			};

			const dmft = calculateDmftFromOdontogram(teethMap);
			assert.strictEqual(dmft.decayed, 3, "3 кариозных/пульпитных/периодонтитных зуба");
			assert.strictEqual(dmft.filled, 2, "2 пломбированных зуба");
			assert.strictEqual(dmft.missing, 1, "1 удаленный зуб");
			assert.strictEqual(dmft.totalDmft, 6, "Суммарный КПУ = 6");
		});

		test("рендерит эталонный HTML Формы № 043/у с лицензией, одонтограммой и дневником Формы 043/у", () => {
			const payload = {
				organization: {
					fullName: MOCK_CLINIC.legalName,
					address: MOCK_CLINIC.address,
					ogrn: MOCK_CLINIC.ogrn,
					inn: MOCK_CLINIC.inn,
					medicalLicenseNumber: TEST_CLINIC_LICENSE_NUMBER,
				},
				patient: {
					fullName: MOCK_PATIENT.fullName,
					birthDate: MOCK_PATIENT.birthDate,
					gender: "male",
					phone: MOCK_PATIENT.phone,
					address: MOCK_PATIENT.address,
					snils: MOCK_PATIENT.snils,
					medicalCardNumber: MOCK_PATIENT.medicalCardNumber,
				},
				cardRegistrationDate: "2026-08-25",
				primaryDiagnosisIcd10: "K02.1",
				primaryDiagnosisDetailed: "Кариес дентина зуба 1.6",
				concomitantDiseases: "Хронический гастрит в стадии ремиссии",
				biteType: "Ортогнатический",
				hygieneIndexOhiS: "1.2 (удовлетворительная)",
				odontogram: {
					16: { toothNumber: 16, statusCode: "caries_media", surfaces: ["occlusal"] },
					11: { toothNumber: 11, statusCode: "healthy", surfaces: [] },
				},
				diaries: [
					{
						visitDate: "2026-08-25",
						visitTime: "10:00",
						doctorFullName: MOCK_DOCTOR.fullName,
						doctorSpecialty: MOCK_DOCTOR.specialty,
						toothFdi: 16,
						subjectiveComplaints: "Кратковременные боли от холодного и сладкого в области зуба 1.6",
						objectiveStatus: "Кариозная полость средней глубины на окклюзионной поверхности, зондирование слабо болезненно",
						clinicalDiagnosisIcd10: "K02.1 Кариес дентина",
						treatmentProtocol804n: "A16.07.002.001 Препарирование и наложение пломбы светового отверждения Filtek Ultimate",
						usedMaterials: "Анестезия Артикаин 1:100000 1.7 мл, Filtek Ultimate A2/A3, бонд Single Bond Universal",
						homeCareRecommendations: "Щадящая жевательная нагрузка, контрольный осмотр через 6 месяцев",
					},
				],
			};

			const html = renderForm043uHtml(payload);
			assert.ok(html.includes("043/у"), "Содержит код формы 043/у");
			assert.ok(html.includes(TEST_CLINIC_LICENSE_NUMBER), "Содержит явный номер лицензии клиники");
			assert.ok(html.includes(MOCK_PATIENT.fullName), "Содержит ФИО пациента");
			assert.ok(html.includes("М.П."), "Содержит место печати М.П.");
			assert.ok(html.includes("A16.07.002.001"), "Содержит код номенклатуры 804н в дневнике");
			assert.ok(html.includes("4. Дневники клинического приёма"), "Содержит официальный заголовок дневников");
			assert.ok(!html.includes("4. Дневники клинического приёма (SOAP)"), "Не содержит западного акронима SOAP в официальном бланке 043/у");
		});

		test("рендерит честный пустой стейт дневников без синтетических галлюцинаций зуба 1.6 (DEF-EMR-02)", () => {
			const payload = {
				organization: {
					fullName: MOCK_CLINIC.legalName,
					address: MOCK_CLINIC.address,
					ogrn: MOCK_CLINIC.ogrn,
					inn: MOCK_CLINIC.inn,
					medicalLicenseNumber: TEST_CLINIC_LICENSE_NUMBER,
				},
				patient: {
					fullName: MOCK_PATIENT.fullName,
					birthDate: MOCK_PATIENT.birthDate,
					gender: "male",
					phone: MOCK_PATIENT.phone,
					address: MOCK_PATIENT.address,
					snils: MOCK_PATIENT.snils,
					medicalCardNumber: MOCK_PATIENT.medicalCardNumber,
				},
				diaries: [],
			};

			const html = renderForm043uHtml(payload);
			assert.ok(html.includes("Записи дневников клинического приёма отсутствуют (приём в процессе оформления)."));
			assert.ok(!html.includes("Кариозная полость в пределах дентина на зубе 1.6"), "Ноль мок-галлюцинаций зуба 1.6");
		});
	});

	// ─── 2. РЕЦЕПТУРНЫЕ БЛАНКИ 107-1/у и 148-1/у-88 (ПРИКАЗ МЗ РФ № 1094н) ────
	describe("2. Рецептурные бланки № 107-1/у и № 148-1/у-88 (Приказ № 1094н)", () => {
		test("валидирует структуру и дозировки рецепта 107-1/у с генератором", () => {
			const payload = generateForm107_1uPayload({
				clinic: MOCK_CLINIC,
				patient: MOCK_PATIENT,
				doctor: MOCK_DOCTOR,
				diagnosisIcd10: "K04.4",
				drugIds: ["amoxiclav_875_125", "nimesulide_100"],
				validityDays: "60",
			});

			const parsed = form107_1uPayloadSchema.parse(payload);
			assert.strictEqual(parsed.items.length, 2);
			assert.strictEqual(parsed.validityDays, "60");

			const html = renderForm107_1uHtml(parsed);
			assert.ok(html.includes("107-1/у"), "Содержит название формы 107-1/у");
			assert.ok(html.includes("Rp.:"), "Содержит сигнатуру Rp");
			assert.ok(html.includes("<svg"), "Содержит встроенный векторный SVG QR-код");
			assert.ok(html.includes("QR для аптеки"), "Содержит метку QR для аптеки");
			assert.ok(html.includes("Для"), "Содержит штамп Для рецептов");
			assert.ok(html.includes("М.П."), "Содержит место личной печати врача М.П.");
		});

		test("валидирует бланк строгой отчетности № 148-1/у-88 (ПКУ) с QR-кодом", () => {
			const payload = generateForm148_1u88Payload({
				clinic: MOCK_CLINIC,
				patient: MOCK_PATIENT,
				doctor: MOCK_DOCTOR,
				diagnosisIcd10: "K08.1",
				headOfDepartmentFullName: "Петров Петр Петрович",
			});

			const parsed = form148_1u88PayloadSchema.parse(payload);
			assert.strictEqual(parsed.formNumber, "148-1/у-88");
			assert.strictEqual(parsed.validityDays, "15");

			const html = renderForm148_1u88Html(parsed);
			assert.ok(html.includes("148-1/у-88"), "Содержит заголовок 148-1/у-88");
			assert.ok(html.includes("15 дней"), "Содержит срок действия 15 дней для ПКУ");
			assert.ok(html.includes("<svg"), "Содержит векторный SVG QR-код");
			assert.ok(html.includes("СПЕЦ."), "Содержит специальную печать");
		});

		test("проверяет фармакологическую безопасность и межлекарственные взаимодействия", () => {
			assert.ok(DENTAL_PRESCRIPTION_DRUG_CATALOG.length >= 10, "Каталог содержит >= 10 препаратов");
			assert.ok(Array.isArray(CONTROLLED_DRUG_PRESETS), "ПКУ каталог доступен");
			assert.ok(DENTAL_DRUG_INTERACTION_RULES.length >= 3, "База взаимодействий содержит правила проверки");

			const safetyReport = evaluatePrescriptionPharmacologicalSafety({
				drugIds: ["nimesulide_100", "amoxiclav_875_125"],
				patientAgeYears: 30,
			});
			assert.strictEqual(safetyReport.isSafe, true);
			assert.strictEqual(safetyReport.hasContraindications, false);
		});
	});

	// ─── 3. ИНФОРМИРОВАННОЕ ДОБРОВОЛЬНОЕ СОГЛАСИЕ (ПРИКАЗ МЗ РФ № 1051н) ─────
	describe("3. Информированное добровольное согласие (ИДС, Приказ № 1051н)", () => {
		const procedures = [
			{ type: "local_anesthesia" as const, name: "Анестезия" },
			{ type: "therapy_endo_restoration" as const, name: "Терапия и эндодонтия" },
			{ type: "surgery_extraction" as const, name: "Хирургия и удаление зубов" },
			{ type: "implantation_bone_graft" as const, name: "Имплантация и костная пластика" },
		];

		for (const proc of procedures) {
			test(`генерирует и валидирует ИДС для процедуры: ${proc.name}`, () => {
				const payload = generateStatutoryConsent1051nPayload({
					consentType: proc.type,
					patient: MOCK_PATIENT,
					doctor: MOCK_DOCTOR,
					clinic: MOCK_CLINIC,
				});

				const validated = informedConsent1051nPayloadSchema.parse(payload);
				assert.strictEqual(validated.consentType, proc.type);
				assert.ok(validated.explainedRisks.length >= 2, "Содержит перечень рисков");
				assert.ok(validated.alternatives.length >= 1, "Содержит альтернативы");
				assert.ok(validated.aftercareRequirements.length >= 1, "Содержит правила режима");
				assert.strictEqual(validated.confirmedVoluntary, true);

				const html = renderInformedConsent1051nHtml(validated);
				assert.ok(html.includes("1051н"), "Содержит ссылку на Приказ Минздрава № 1051н");
				assert.ok(html.includes("323-ФЗ"), "Содержит ссылку на 323-ФЗ ст. 20");
				assert.ok(html.includes(TEST_CLINIC_LICENSE_NUMBER), "Содержит номер лицензии");
				assert.ok(html.includes(MOCK_PATIENT.fullName), "Содержит ФИО пациента");
				assert.ok(html.includes("М.П."), "Содержит место печати М.П.");
			});
		}

		test("генерирует и рендерит официальный бланк Отказа от медицинского вмешательства (1051н, Приложение № 2)", () => {
			const refusalPayload = generateStatutoryRefusal1051nPayload({
				presetKey: "caries_endo_refusal",
				patient: MOCK_PATIENT,
				doctor: MOCK_DOCTOR,
				clinic: MOCK_CLINIC,
				toothNumbers: "2.6, 2.7",
				patientReason: "Страх перед процедурой",
			});

			assert.strictEqual(refusalPayload.patientUnderstandsConsequences, true);
			assert.strictEqual(refusalPayload.secondOpinionOffered, true);
			assert.strictEqual(refusalPayload.emergencyCareExplained, true);
			assert.ok(refusalPayload.explainedRisks.length >= 3, "Содержит риски осложнений");
			assert.ok(refusalPayload.alternativesOffered.length >= 2, "Содержит альтернативы");
			assert.ok(refusalPayload.urgentWarningSigns.length >= 2, "Содержит тревожные признаки");

			const text = generateMedicalInterventionRefusal1051nText({
				...refusalPayload,
				clinicName: MOCK_CLINIC.legalName,
				clinicLicense: TEST_CLINIC_LICENSE_NUMBER,
			});
			assert.ok(text.includes("ОТКАЗ ОТ МЕДИЦИНСКОГО ВМЕШАТЕЛЬСТВА"), "Заголовок отказа");
			assert.ok(text.includes("1051н, Приложение № 2"), "Нормативное основание Приказ 1051н");
			assert.ok(text.includes("ч. 3 ст. 20"), "Ссылка на ч. 3 ст. 20 323-ФЗ");
			assert.ok(text.includes(MOCK_PATIENT.fullName), "ФИО пациента в тексте");

			const html = generateMedicalInterventionRefusal1051nHtml({
				...refusalPayload,
				clinicName: MOCK_CLINIC.legalName,
				clinicLicense: TEST_CLINIC_LICENSE_NUMBER,
				status: "completed",
			});
			assert.ok(html.includes("Отказ от медицинского вмешательства"), "Заголовок в HTML");
			assert.ok(html.includes("Приложение № 2"), "Приложение № 2 в HTML");
			assert.ok(html.includes("ПОДПИСАНО ВРАЧОМ / ПАЦИЕНТОМ"), "Штамп статуса");
			assert.ok(html.includes("М.П."), "Круглая печать клиники");
			assert.ok(html.includes("Страх перед процедурой"), "Причина пациента");
			assert.ok(!html.includes("🦷"), "Ноль эмодзи в официальном документе");
		});

		test("генерирует отказ по всем 5 клиническим стоматологическим специальностям", () => {
			const specialties = [
				"caries_endo_refusal",
				"surgery_extraction_refusal",
				"prosthetics_implant_refusal",
				"anesthesia_refusal",
				"orthodontics_refusal",
			] as const;

			for (const spec of specialties) {
				const payload = generateStatutoryRefusal1051nPayload({
					presetKey: spec,
					patient: MOCK_PATIENT,
					doctor: MOCK_DOCTOR,
					clinic: MOCK_CLINIC,
				});
				assert.ok(payload.refusedIntervention.length > 5, `Спецификация вмешательства для ${spec}`);
				assert.ok(payload.explainedRisks.length >= 3, `Риски осложнений для ${spec}`);
				assert.ok(payload.alternativesOffered.length >= 2, `Альтернативы для ${spec}`);
				assert.ok(payload.urgentWarningSigns.length >= 1, `Тревожные признаки для ${spec}`);
			}
		});
		test("не подставляет чужую московскую лицензию или название при пустом профиле клиники", () => {
			assert.strictEqual(DEFAULT_CLINIC_LICENSE_NUMBER, "");
			assert.deepStrictEqual(resolveClinicLicense(), {
				medicalLicenseNumber: "",
				medicalLicenseDate: "",
				medicalLicenseIssuer: "",
			});
			assert.strictEqual(formatClinicLicenseLine(), "________________");
			assert.strictEqual(
				formatClinicLicenseLine({
					medicalLicenseNumber: "ЛО41-99999-01/12345678",
					medicalLicenseDate: "01.03.2025",
				}),
				"№ ЛО41-99999-01/12345678 от 01.03.2025 г.",
			);

			const consentText = generateInformedConsent1051nText({ patientFullName: "Тестов Тест" });
			const consentHtml = generateInformedConsent1051nHtml({ patientFullName: "Тестов Тест" });
			const fullConsentHtml = renderInformedConsent1051nHtml({
				patientFullName: "Тестов Тест",
				explainedRisks: ["Риск"],
			});
			const refusalText = generateMedicalInterventionRefusal1051nText({ patientFullName: "Тестов Тест" });
			const refusalHtml = generateMedicalInterventionRefusal1051nHtml({ patientFullName: "Тестов Тест" });
			const contractHtml = renderPaidServiceContract736Html({ contractNumber: "ДОГ-ПУСТОЙ" });
			const actHtml = renderActOfCompletedWorksHtml({ actNumber: "АКТ-ПУСТОЙ", items: [] });
			const cardHtml = renderForm043uHtml({ patient: { fullName: "Тестов Тест" }, diaries: [] });

			for (const [label, doc] of [
				["consentText", consentText],
				["consentHtml", consentHtml],
				["fullConsentHtml", fullConsentHtml],
				["refusalText", refusalText],
				["refusalHtml", refusalHtml],
				["contractHtml", contractHtml],
				["actHtml", actHtml],
				["cardHtml", cardHtml],
			] as const) {
				assert.ok(doc.includes("________________"), `${label} must render blank underline when license is absent`);
				for (const forbidden of [
					"ЛО41-01137-77",
					"00368421",
					"1234567890123",
					"Денте Клиник",
					"dente-clinic.ru",
					"Департамент здравоохранения города Москвы",
					"ДЕНТЕ МЕДИКАЛ ГРУПП",
					"в лице ООО «»",
					"ОГРН: , ИНН:",
					"ОГРН:  |",
					"ИНН:  |",
					"№  от",
					"от  г.",
				]) {
					assert.strictEqual(doc.includes(forbidden), false, `${label} must not leak "${forbidden}"`);
				}
			}

			const emptyConsentPayload = generateStatutoryConsent1051nPayload({
				consentType: "general_primary",
				patient: { fullName: "Тестов Тест", birthDate: "1990-01-01" },
				doctor: { fullName: "Врач Тест" },
			});
			assert.strictEqual(emptyConsentPayload.clinicLegalName, "");
			assert.strictEqual(emptyConsentPayload.medicalLicenseNumber, "");
			const emptyRefusalPayload = generateStatutoryRefusal1051nPayload({
				patient: { fullName: "Тестов Тест", birthDate: "1990-01-01" },
				doctor: { fullName: "Врач Тест" },
			});
			assert.strictEqual(emptyRefusalPayload.clinicLegalName, "");
			assert.strictEqual(emptyRefusalPayload.medicalLicenseNumber, "");
			const parsedConsentSchema = informedConsent1051nPayloadSchema.parse({
				patientFullName: "Тестов Тест",
				patientBirthDate: "1990-01-01",
				diagnosisOrIndication: "K02.1",
				interventionName: "Осмотр",
				explainedRisks: ["Риск"],
				alternatives: ["Отказ"],
				aftercareRequirements: ["Гигиена"],
			});
			assert.strictEqual(parsedConsentSchema.clinicLegalName, "");
		});
	});

	// ─── 4. ДОГОВОР НА ПЛАТНЫЕ УСЛУГИ (ПП РФ № 736) И АКТ (804н) ──────────────
	describe("4. Договор на платные медицинские услуги (ПП РФ № 736) и Акт (804н)", () => {
		test("валидирует и рендерит Договор по ПП РФ № 736 с уведомлением об ОМС", () => {
			const contractPayload = {
				contractNumber: "ДОГ-2026/043",
				contractDate: "2026-08-25",
				clinicLegalName: MOCK_CLINIC.legalName,
				clinicAddress: MOCK_CLINIC.address,
				clinicOgrn: MOCK_CLINIC.ogrn,
				clinicInn: MOCK_CLINIC.inn,
				medicalLicenseNumber: TEST_CLINIC_LICENSE_NUMBER,
				patientFullName: MOCK_PATIENT.fullName,
				patientBirthDate: MOCK_PATIENT.birthDate,
				patientPassport: MOCK_PATIENT.passport,
				patientAddress: MOCK_PATIENT.address,
				patientPhone: MOCK_PATIENT.phone,
				patientSnils: MOCK_PATIENT.snils,
				serviceScope: "Терапевтическое лечение кариеса и профессиональная гигиена полости рта",
				estimatedTotalRub: 14500,
				doctorFullName: MOCK_DOCTOR.fullName,
			};

			const parsed = paidServiceContract736PayloadSchema.parse(contractPayload);
			assert.strictEqual(parsed.contractNumber, "ДОГ-2026/043");

			const html = renderPaidServiceContract736Html(parsed);
			assert.ok(html.includes("ПП РФ № 736"), "Содержит ссылку на Постановление Правительства РФ № 736");
			assert.ok(html.includes("УВЕДОМЛЕНИЕ О ГОСГАРАНТИЯХ"), "Содержит обязательное уведомление о госгарантиях ОМС");
			assert.ok(html.includes("14 500,00 руб."), "Содержит форматированную сумму");
			assert.ok(html.includes("Четырнадцать тысяч пятьсот рублей 00 копеек"), "Содержит сумму прописью");
			assert.ok(html.includes("М.П."), "Содержит место печати М.П.");
		});

		test("валидирует и рендерит Акт выполненных работ по Номенклатуре 804н со спецификацией", () => {
			const actPayload = {
				actNumber: "АКТ-2026/043",
				actDate: "2026-08-25",
				contractNumber: "ДОГ-2026/043",
				contractDate: "2026-08-25",
				clinicLegalName: MOCK_CLINIC.legalName,
				clinicAddress: MOCK_CLINIC.address,
				clinicOgrn: MOCK_CLINIC.ogrn,
				clinicInn: MOCK_CLINIC.inn,
				medicalLicenseNumber: TEST_CLINIC_LICENSE_NUMBER,
				customerFullName: MOCK_PATIENT.fullName,
				customerPassport: MOCK_PATIENT.passport,
				patientFullName: MOCK_PATIENT.fullName,
				attendingDoctorFullName: MOCK_DOCTOR.fullName,
				attendingDoctorSpecialty: MOCK_DOCTOR.specialty,
				items: [
					{
						code804n: "A16.07.002.001",
						serviceName: "Наложение пломбы из фотополимерного композита при лечении среднего кариеса",
						toothNumber: 16,
						quantity: 1,
						unitPriceRub: 6500,
						totalRub: 6500,
					},
					{
						code804n: "A16.07.051",
						serviceName: "Профессиональная гигиена полости рта и удаление зубных отложений (Air-Flow + УЗ)",
						toothNumber: null,
						quantity: 1,
						unitPriceRub: 8000,
						totalRub: 8000,
					},
				],
				totalAmountRub: 14500,
				warrantyPeriodMonths: 12,
				warrantyTermsText: "12 месяцев на пломбу зуба 16 при явке на профилактический осмотр через 6 месяцев",
			};

			const parsed = actOfCompletedWorksPayloadSchema.parse(actPayload);
			assert.strictEqual(parsed.items.length, 2);

			const html = renderActOfCompletedWorksHtml(parsed);
			assert.ok(html.includes("804н"), "Содержит ссылку на Номенклатуру МЗ РФ № 804н");
			assert.ok(html.includes("A16.07.002.001"), "Содержит код услуги 804н");
			assert.ok(html.includes("A16.07.051"), "Содержит код профгигиены 804н");
			assert.ok(html.includes("претензий по объему, качеству и срокам оказания медицинских услуг не имеет"), "Содержит формулировку об отсутствии претензий");
			assert.ok(html.includes("Четырнадцать тысяч пятьсот рублей 00 копеек"), "Содержит сумму прописью");
			assert.ok(html.includes("М.П."), "Содержит место печати М.П.");
		});
	});
});
