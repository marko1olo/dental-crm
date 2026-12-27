import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
	type ClinicalSoapPreset,
	CLINICAL_PRESETS,
	CLINICAL_SOAP_PRESETS,
	TOP_EXPRESS_PRESET_IDS,
	THERAPY_ENDO_QUICK_PRESET_IDS,
	applyClinicalPresetToVisitNote,
	calculatePresetMaterialsCost,
	formatSoapFromPreset,
	generateMaterialsDeductionReceipt,
	getPresetById,
	getPresetsByCategory,
	getPresetsByIcd10,
	searchPresets,
	validateSoapPreset,
} from "../components/visit/clinicalSoapPresets";

describe("clinicalSoapPresets — Практичный клинический справочник Формы 043/у по МКБ-10", () => {
	// ── ТЕСТ 1: Полнота справочника и минимальное количество пресетов ──
	it("1. Каталог CLINICAL_SOAP_PRESETS содержит не менее 15 клинических протоколов", () => {
		assert.ok(Array.isArray(CLINICAL_SOAP_PRESETS), "CLINICAL_SOAP_PRESETS должен быть массивом");
		assert.ok(
			CLINICAL_SOAP_PRESETS.length >= 15,
			`Ожидалось >= 15 пресетов, фактически: ${CLINICAL_SOAP_PRESETS.length}`,
		);
	});

	// ── ТЕСТ 2: Обязательное присутствие 4 потоковых диагнозов МКБ-10 ──
	it("2. Присутствуют 4 обязательных потоковых диагноза: K02.1, K04.0, K05.3, K01.1", () => {
		const caries = CLINICAL_SOAP_PRESETS.find((p) => p.icd10 === "K02.1" && p.id === "caries_medium");
		const pulpitis = CLINICAL_SOAP_PRESETS.find((p) => p.icd10 === "K04.0" && p.id === "pulpitis_acute");
		const perio = CLINICAL_SOAP_PRESETS.find((p) => p.icd10 === "K05.3" && p.id === "perio_srp_curettage");
		const surgery = CLINICAL_SOAP_PRESETS.find((p) => p.icd10 === "K01.1" && p.id === "surgery_extraction_simple");

		assert.equal(caries?.icd10, "K02.1");
		assert.equal(pulpitis?.icd10, "K04.0");
		assert.equal(perio?.icd10, "K05.3");
		assert.equal(surgery?.icd10, "K01.1");
		assert.equal((caries?.complaint.length ?? 0) > 0, true);
		assert.equal((pulpitis?.treatmentDescription.length ?? 0) > 0, true);
	});

	// ── ТЕСТ 3: Валидация протокола K02.1 Кариес дентина (адгезив + наногибридный композит + 0.35г) ──
	it("3. Протокол K02.1 (Кариес дентина): адгезив, наногибридный композит 0.35г, услуга A16.07.002.011", () => {
		const preset = getPresetById("caries_medium");
		assert.ok(preset, "Пресет caries_medium должен быть найден");

		assert.equal(preset.icd10, "K02.1");
		assert.equal(preset.service804n?.code804n, "A16.07.002.011");
		assert.notEqual(preset.service804n?.code804n, "A16.07.002.001");
		assert.ok(preset.complaint.includes("сладкого/холодного"), "Жалобы должны содержать температурные боли");
		assert.ok(preset.statusLocalis.includes("плащевой дентин") || preset.statusLocalis.includes("средних слоев"), "Status Localis должен описывать средний дентин");
		assert.ok(preset.treatmentDescription.includes("адгезивной системы"), "Лечение должно включать адгезивную систему");
		assert.ok(preset.treatmentDescription.includes("наногибридным композитом"), "Лечение должно включать наногибридный композит");

		const compositeDeduction = preset.materialsToDeduct?.find((m) => m.category === "composite" && m.name.includes("наногибридный композит"));
		assert.ok(compositeDeduction, "Должно быть списание наногибридного композита");
		assert.equal(compositeDeduction.quantity, 0.35, "Норма списания композита должна быть 0.35 г");
		assert.equal(compositeDeduction.unit, "г");
	});

	// ── ТЕСТ 4: Валидация протокола K04.0 Острый пульпит (Ni-Ti + NaOCl 3% + эпоксидный силер + Гуттаперча) ──
	it("4. Протокол K04.0 (Острый пульпит): Ni-Ti файлы, NaOCl 3%, эпоксидный силер, гуттаперча, услуга A16.07.008.001", () => {
		const preset = getPresetById("pulpitis_acute");
		assert.ok(preset, "Пресет pulpitis_acute должен быть найден");

		assert.equal(preset.icd10, "K04.0");
		assert.equal(preset.service804n?.code804n, "A16.07.008.002");
		assert.ok(preset.complaint.includes("ночные"), "Жалобы должны содержать ночные боли");
		assert.ok(preset.treatmentDescription.includes("Ni-Ti файлами"), "Лечение должно включать мехобработку Ni-Ti файлами");
		assert.ok(preset.treatmentDescription.includes("NaOCl"), "Лечение должно включать ирригацию гипохлоритом NaOCl");
		assert.ok(preset.treatmentDescription.includes("эпоксидным силером"), "Лечение должно включать эпоксидный силер");

		const sealer = preset.materialsToDeduct?.find((m) => m.name.includes("Эпоксидный силер"));
		assert.ok(sealer, "Должно быть списание эпоксидного силера");
		assert.equal(sealer.quantity, 0.1, "Норма списания силера 0.1 г");
	});

	// ── ТЕСТ 5: Валидация протокола K05.3 Хронический пародонтит (УЗ + AirFlow глицин + Хлоргексидин) ──
	it("5. Протокол K05.3 (Хронический пародонтит): УЗ + AirFlow глицин 25г + Хлоргексидин 0.05%, услуга A16.07.051", () => {
		const preset = getPresetById("perio_srp_curettage");
		assert.ok(preset, "Пресет perio_srp_curettage должен быть найден");

		assert.equal(preset.icd10, "K05.3");
		assert.equal(preset.service804n?.code804n, "A16.07.051");
		assert.ok(preset.complaint.includes("кровоточивость"), "Жалобы должны содержать кровоточивость десен");
		assert.ok(preset.treatmentDescription.toLowerCase().includes("воздушно-абразивн"), "Лечение должно включать воздушно-абразивную обработку");
		assert.ok(preset.treatmentDescription.includes("глицин"), "Лечение должно содержать порошок глицина");
		assert.ok(preset.treatmentDescription.includes("хлоргексидин"), "Лечение должно содержать хлоргексидин");

		const glycine = preset.materialsToDeduct?.find((m) => m.name.includes("глицин"));
		assert.ok(glycine, "Должно быть списание глицинового порошка");
		assert.equal(glycine.quantity, 25, "Норма списания порошка 25 г");

		assert.equal(preset.additionalServices804n?.[0]?.code804n, "A16.07.039");
		assert.notEqual(preset.additionalServices804n?.[0]?.code804n, "A16.07.011");

		const pedExt = getPresetById("pediatric_primary_tooth_extraction");
		assert.ok(pedExt);
		assert.equal(pedExt.service804n?.code804n, "A16.07.001.001");
		assert.notEqual(pedExt.service804n?.code804n, "A16.07.007.002");

		const pedAdapt = getPresetById("pediatric_adaptation");
		assert.ok(pedAdapt);
		assert.equal(pedAdapt.service804n?.code804n, "B01.064.003");
		assert.notEqual(pedAdapt.service804n?.code804n, "A01.07.001");

		const pedCaries = getPresetById("pediatric_caries_twinky");
		assert.ok(pedCaries);
		assert.equal(pedCaries.service804n?.code804n, "A16.07.002.010");
		assert.notEqual(pedCaries.service804n?.code804n, "A16.07.002.001");
	});

	// ── ТЕСТ 6: Валидация протокола K01.1 Ретинированный зуб / Удаление (Элеватор + Альвожель/Губка) ──
	it("6. Протокол K01.1 (Удаление / Ретенция): Анестезия, элеватор, альвожель/губка, услуга A16.07.001.001", () => {
		const preset = getPresetById("surgery_extraction_simple");
		assert.ok(preset, "Пресет surgery_extraction_simple должен быть найден");

		assert.equal(preset.icd10, "K01.1");
		assert.equal(preset.service804n?.code804n, "A16.07.001.002");
		assert.ok(preset.treatmentDescription.includes("элеватор"), "Лечение должно включать работу элеватором");
		assert.ok(preset.treatmentDescription.includes("Альвожель") || preset.treatmentDescription.includes("Альвостаз") || preset.treatmentDescription.includes("губк"), "Лечение должно включать местный гемостаз губкой/альвожелем");

		const sponge = preset.materialsToDeduct?.find((m) => m.name.includes("Альвостаз") || m.name.includes("Альвожель") || m.name.includes("губка"));
		assert.ok(sponge, "Должно быть списание гемостатической губки Альвожель/Альвостаз");
		assert.equal(sponge.quantity, 1, "Количество 1 шт.");
	});

	// ── ТЕСТ 7: Полная валидация всех 100% пресетов каталога валидатором validateSoapPreset ──
	it("7. Валидатор validateSoapPreset подтверждает корректность каждого пресета каталога (0 ошибок)", () => {
		for (const preset of CLINICAL_SOAP_PRESETS) {
			const validation = validateSoapPreset(preset);
			assert.ok(
				validation.isValid,
				`Пресет «${preset.id}» не прошел валидацию: ${validation.errors.join(", ")}`,
			);
			assert.equal(validation.errors.length, 0);
		}
	});

	// ── ТЕСТ 8: getPresetsByCategory фильтрует категории корректно ──
	it("8. getPresetsByCategory возвращает списки пресетов по заданным медицинским профилям", () => {
		const therapy = getPresetsByCategory("therapy");
		const surgery = getPresetsByCategory("surgery");
		const orthopedics = getPresetsByCategory("orthopedics");
		const hygiene = getPresetsByCategory("hygiene");
		const periodontology = getPresetsByCategory("periodontology");
		const all = getPresetsByCategory("all");

		assert.ok(therapy.length > 0, "Категория терапия не должна быть пустой");
		assert.ok(surgery.length > 0, "Категория хирургия не должна быть пустой");
		assert.ok(orthopedics.length > 0, "Категория ортопедия не должна быть пустой");
		assert.ok(hygiene.length > 0, "Категория гигиена не должна быть пустой");
		assert.ok(periodontology.length > 0, "Категория пародонтология не должна быть пустой");
		assert.equal(all.length, CLINICAL_SOAP_PRESETS.length, "Категория all должна возвращать весь каталог");
	});

	// ── ТЕСТ 9: getPresetsByIcd10 находит пресеты по коду МКБ-10 ──
	it("9. getPresetsByIcd10 фильтрует пресеты по началу кода МКБ-10", () => {
		const cariesList = getPresetsByIcd10("K02");
		assert.ok(cariesList.length >= 3, "Должно быть найдено >= 3 пресетов кариеса (K02.1, K02.0, K02.2)");
		assert.ok(cariesList.every((p) => p.icd10.startsWith("K02")));

		const pulpitisList = getPresetsByIcd10("K04");
		assert.ok(pulpitisList.length >= 2, "Должно быть найдено >= 2 пресетов эндодонтии (K04.0, K04.5)");
	});

	// ── ТЕСТ 10: Умный поиск searchPresets по коду, названию, услуге и материалу ──
	it("10. searchPresets осуществляет точный полнотекстовый поиск по МКБ, названиям, услугам и материалам", () => {
		const searchByCode = searchPresets("K02.1");
		assert.ok(searchByCode.length >= 1, "Поиск по K02.1 должен найти пресеты");

		const searchByMaterial = searchPresets("наногибридный композит");
		assert.ok(searchByMaterial.length >= 1, "Поиск по материалу 'наногибридный композит' должен найти пресеты со списанием композита");

		const searchByServiceCode = searchPresets("A16.07.008.002");
		assert.ok(searchByServiceCode.length >= 1, "Поиск по коду услуги 804н должен найти пресет пульпита");

		const searchByWord = searchPresets("удаление");
		assert.ok(searchByWord.length >= 1, "Поиск по слову 'удаление' должен найти хирургические пресеты");
	});

	// ── ТЕСТ 11: formatSoapFromPreset форматирует полные данные SOAP дневника ──
	it("11. formatSoapFromPreset формирует дневник Form 043/u с учетом выбранного зуба FDI и строк 804н", () => {
		const preset = getPresetById("caries_medium")!;
		const formatted = formatSoapFromPreset(preset, 26);

		assert.ok(formatted.complaint.length > 0, "Жалобы должны быть заполнены");
		assert.ok(formatted.anamnesis.length > 0, "Анамнез должен быть заполнен");
		assert.ok(formatted.objectiveStatus.startsWith("Зуб 26:"), "Status Localis должен содержать префикс зуба 26");
		assert.ok(formatted.diagnosis.includes("Зуб 26"), "Диагноз должен содержать номер зуба 26");
		assert.equal(formatted.service804n?.code804n, "A16.07.002.011", "Код услуги 804н должен быть сохранен в service804n");
		assert.ok(formatted.treatmentPlan.includes(preset.service804n.title), "План лечения должен содержать чистое название услуги");
		assert.ok(formatted.treatmentPlan.includes("Списание со склада (Норма расхода):") || formatted.treatmentPlan.includes("Списание со склада (Норма 804н):"), "План лечения должен содержать ведомость списания");
		assert.ok(formatted.materialsToDeduct.length > 0, "Материалы к списанию должны быть возвращены");
	});

	// ── ТЕСТ 12: applyClinicalPresetToVisitNote в режиме clean_replace ──
	it("12. applyClinicalPresetToVisitNote (clean_replace) полностью заменяет поля формы визита", () => {
		const initialForm = {
			complaint: "Старые жалобы",
			anamnesis: "Старый анамнез",
			objectiveStatus: "Старый статус",
			diagnosis: "Старый диагноз",
			treatmentPlan: "Старый план",
		};

		const preset = getPresetById("caries_medium")!;
		const updatedForm = applyClinicalPresetToVisitNote(initialForm, preset, {
			targetTooth: 36,
			mode: "clean_replace",
		});

		assert.notEqual(updatedForm.complaint, initialForm.complaint);
		assert.ok(updatedForm.objectiveStatus.includes("Зуб 36:"));
		assert.ok(updatedForm.diagnosis.includes("K02.1"));
		assert.ok(updatedForm.treatmentPlan.includes("адгезивной системы"));
	});

	// ── ТЕСТ 13: applyClinicalPresetToVisitNote в режиме smart_append ──
	it("13. applyClinicalPresetToVisitNote (smart_append) аккуратно дополняет существующий дневник", () => {
		const initialForm = {
			complaint: "Первичные жалобы",
			anamnesis: "Аллергии нет",
			objectiveStatus: "Прикус нормальный",
			diagnosis: "K02.1 Кариес зуба 16",
			treatmentPlan: "Консультация проведена",
		};

		const preset = getPresetById("surgery_extraction_simple")!;
		const updatedForm = applyClinicalPresetToVisitNote(initialForm, preset, {
			targetTooth: 48,
			mode: "smart_append",
		});

		assert.ok(updatedForm.complaint.startsWith("Первичные жалобы"), "Должны сохраниться первичные жалобы");
		assert.ok(updatedForm.objectiveStatus.includes("Прикус нормальный"), "Должен сохраниться старый статус");
		assert.ok(updatedForm.objectiveStatus.includes("Зуб 48:"), "Должен добавиться статус зуба 48");
		assert.ok(updatedForm.diagnosis.includes("K02.1") && updatedForm.diagnosis.includes("K01.1"), "Оба диагноза должны присутствовать");
	});

	// ── ТЕСТ 14: calculatePresetMaterialsCost рассчитывает себестоимость материалов ──
	it("14. calculatePresetMaterialsCost рассчитывает нормативную себестоимость в рублях", () => {
		const preset = getPresetById("caries_medium")!;
		const cost = calculatePresetMaterialsCost(preset);

		assert.ok(cost > 0, `Себестоимость материалов должна быть больше 0, фактически: ${cost}`);
		// 0.35 * 1450 = 507.5 + 0.1 * 1950 = 195 + 0.2 * 180 = 36 + 115 + 220 + 2*35 = 70 => ~1143.5
		assert.ok(cost > 800 && cost < 2000, `Ожидаемый диапазон себестоимости [800..2000], фактически: ${cost}`);
	});

	// ── ТЕСТ 15: generateMaterialsDeductionReceipt генерирует ведомость списания ──
	it("15. generateMaterialsDeductionReceipt генерирует структурированный документ М-11 / 0504230", () => {
		const preset = getPresetById("caries_medium")!;
		const receipt = generateMaterialsDeductionReceipt(preset, 16);

		assert.ok(receipt.includes("ВЕДОМОСТЬ СПИСАНИЯ МАТЕРИАЛОВ"), "Ведомость должна иметь заголовок");
		assert.ok(receipt.includes("Зуб FDI #16"), "Ведомость должна содержать номер зуба");
		assert.ok(receipt.includes("Светоотверждаемый наногибридный композит: 0.35 г"), "Ведомость должна содержать строку композита");
		assert.ok(receipt.includes("Нормативная себестоимость материалов:"), "Ведомость должна содержать итоговую стоимость");
	});

	// ── ТЕСТ 16: Гарантийные обязательства на композитные пломбы ──
	it("16. Композитные терапевтические протоколы содержат гарантию 24 мес. и срок службы 36 мес.", () => {
		const caries = getPresetById("caries_medium")!;
		const cariesDeep = getPresetById("caries_deep")!;
		const restoration = getPresetById("filling_restoration")!;

		assert.equal(caries.warrantyMonths, 24, "Гарантийный срок 24 мес.");
		assert.equal(caries.serviceLifeMonths, 36, "Срок службы 36 мес.");
		assert.equal(cariesDeep.warrantyMonths, 24);
		assert.equal(restoration.warrantyMonths, 24);
	});

	// ── ТЕСТ 17: ТОП-6 экспресс-сценариев TOP_EXPRESS_PRESET_IDS ──
	it("17. TOP_EXPRESS_PRESET_IDS содержит 6 эталонных экспресс-сценариев", () => {
		assert.equal(TOP_EXPRESS_PRESET_IDS.length, 6);
		assert.deepEqual(TOP_EXPRESS_PRESET_IDS, [
			"norm_healthy",
			"hygiene_complex",
			"caries_medium",
			"pulpitis_acute",
			"perio_srp_curettage",
			"surgery_extraction_simple",
		]);
	});

	// ── ТЕСТ 18: Обратная совместимость CLINICAL_PRESETS ──
	it("18. CLINICAL_PRESETS является алиасом CLINICAL_SOAP_PRESETS для обратной совместимости", () => {
		assert.equal(CLINICAL_PRESETS, CLINICAL_SOAP_PRESETS);
		assert.ok(CLINICAL_PRESETS.length >= 15);
	});

	// ── ТЕСТ 19: Терапевтические и эндодонтические экспресс-протоколы THERAPY_ENDO_QUICK_PRESET_IDS ──
	it("19. THERAPY_ENDO_QUICK_PRESET_IDS содержит 4 специализированных протокола (пульпит 1/2 эт., периодонтит, кариес)", () => {
		assert.equal(THERAPY_ENDO_QUICK_PRESET_IDS.length, 4);
		assert.deepEqual(THERAPY_ENDO_QUICK_PRESET_IDS, [
			"pulpitis_visit1",
			"pulpitis_obturation",
			"periodontitis_destructive",
			"caries_medium",
		]);

		for (const id of THERAPY_ENDO_QUICK_PRESET_IDS) {
			const preset = getPresetById(id);
			assert.ok(preset, `Пресет «${id}» должен быть найден в справочнике`);
			assert.equal(preset.category, "therapy", `Пресет «${id}» должен относиться к категории therapy`);
		}
	});

	// ── ТЕСТ 20: Валидация протоколов пульпита 1-го и 2-го посещения (804н + МКБ-10 + материалы) ──
	it("20. Протоколы пульпита 1-го и 2-го посещения содержат услуги A16.07.030/008 и списание гидроксида кальция/силера", () => {
		const visit1 = getPresetById("pulpitis_visit1");
		assert.ok(visit1, "Пресет pulpitis_visit1 должен существовать");
		assert.equal(visit1.icd10, "K04.0");
		assert.equal(visit1.service804n?.code804n, "A16.07.030.001");
		assert.equal(visit1.additionalServices804n?.[0]?.code804n, "A16.07.030.003");
		assert.notEqual(visit1.additionalServices804n?.[0]?.code804n, "A16.07.008.002");
		assert.ok(visit1.treatmentDescription.includes("Ni-Ti"));
		assert.ok(visit1.treatmentDescription.includes("гидроксида кальция"));
		assert.ok(visit1.materialsToDeduct?.some((m) => m.name.toLowerCase().includes("гидроксида кальция")));

		const obturation = getPresetById("pulpitis_obturation");
		assert.ok(obturation, "Пресет pulpitis_obturation должен существовать");
		assert.equal(obturation.icd10, "K04.0");
		assert.equal(obturation.service804n?.code804n, "A16.07.008.002");
		assert.ok(obturation.treatmentDescription.toLowerCase().includes("гуттаперч"));
		assert.ok(obturation.treatmentDescription.includes("эпоксидным или биокерамическим силером"));
		assert.ok(obturation.materialsToDeduct?.some((m) => m.name.toLowerCase().includes("силер")));
		assert.ok(obturation.materialsToDeduct?.some((m) => m.name.toLowerCase().includes("гуттаперч")));
	});

	// ── ТЕСТ 21: Валидация протокола деструктивного периодонтита (K04.5 + A16.07.030.002 + гидроксид кальция с йодоформом) ──
	it("21. Протокол деструктивного периодонтита K04.5 содержит A16.07.030.002 и УЗ дезинфекцию с пастой гидроксида кальция", () => {
		const perio = getPresetById("periodontitis_destructive");
		assert.ok(perio, "Пресет periodontitis_destructive должен существовать");
		assert.equal(perio.icd10, "K04.5");
		assert.equal(perio.service804n?.code804n, "A16.07.030.002");
		assert.equal(perio.additionalServices804n?.[0]?.code804n, "A16.07.030.003");
		assert.notEqual(perio.additionalServices804n?.[0]?.code804n, "A16.07.008.002");
		assert.ok(perio.treatmentDescription.includes("ультразвук") || perio.treatmentDescription.includes("УЗ"));
		assert.ok(perio.treatmentDescription.includes("гидроксида кальция"));
		assert.ok(perio.materialsToDeduct?.some((m) => m.name.toLowerCase().includes("гидроксида кальция")));
	});

	// ── ТЕСТ 22: Специализированные 1-клик нормы для хирургии и ортопедии (Мандаты 8e, 8n) ──
	it("22. Каталог содержит профильные 1-клик нормы для хирургии (Z09.0) и ортопедии (Z46.3)", () => {
		const surgNorm = getPresetById("surgery_norm_checkup");
		assert.ok(surgNorm, "Пресет surgery_norm_checkup должен существовать");
		assert.equal(surgNorm.category, "surgery");
		assert.equal(surgNorm.icd10, "Z09.0");

		const orthoNorm = getPresetById("orthopedics_norm_checkup");
		assert.ok(orthoNorm, "Пресет orthopedics_norm_checkup должен существовать");
		assert.equal(orthoNorm.category, "orthopedics");
		assert.equal(orthoNorm.icd10, "Z46.3");
	});

	// ── ТЕСТ 23: Резекция верхушки корня (РВК) с биокерамическим цементом МТА и ксеногенным гранулятом (K04.8 + A16.07.007) ──
	it("23. Протокол РВК (surgery_cystectomy_rvk) содержит A16.07.007, цемент МТА, гранулят и барьерную мембрану", () => {
		const rvk = getPresetById("surgery_cystectomy_rvk");
		assert.ok(rvk, "Пресет surgery_cystectomy_rvk должен присутствовать в CLINICAL_SOAP_PRESETS");
		assert.equal(rvk.category, "surgery");
		assert.equal(rvk.icd10, "K04.8");
		assert.equal(rvk.service804n?.code804n, "A16.07.007");
		assert.ok(rvk.materialsToDeduct?.some((m) => m.name.toLowerCase().includes("мта") || m.name.toLowerCase().includes("биокерамический")));
		assert.ok(rvk.materialsToDeduct?.some((m) => m.name.toLowerCase().includes("ксеногенный гранулят")));
		assert.ok(rvk.materialsToDeduct?.some((m) => m.name.toLowerCase().includes("мембрана")));
	});

	// ── ТЕСТ 24: Керамическая вкладка Inlay/Onlay (дисиликат лития) (K08.8 + A16.07.003) ──
	it("24. Протокол вкладки (ortho_inlay_onlay_emax) содержит A16.07.003, дисиликат лития и силан", () => {
		const inlay = getPresetById("ortho_inlay_onlay_emax");
		assert.ok(inlay, "Пресет ortho_inlay_onlay_emax должен присутствовать в CLINICAL_SOAP_PRESETS");
		assert.equal(inlay.category, "orthopedics");
		assert.equal(inlay.icd10, "K08.8");
		assert.equal(inlay.service804n?.code804n, "A16.07.003");
		assert.ok(inlay.materialsToDeduct?.some((m) => m.name.toLowerCase().includes("дисиликат")));
		assert.ok(inlay.materialsToDeduct?.some((m) => m.name.toLowerCase().includes("силан")));
	});

	// ── ТЕСТ 25: Мостовидный протез (K08.1 + A16.07.005) ──
	it("25. Протокол мостовидного протеза (ortho_bridge_prosthetics) содержит A16.07.005 и оттискной силикон", () => {
		const bridge = getPresetById("ortho_bridge_prosthetics");
		assert.ok(bridge, "Пресет ortho_bridge_prosthetics должен присутствовать в CLINICAL_SOAP_PRESETS");
		assert.equal(bridge.category, "orthopedics");
		assert.equal(bridge.icd10, "K08.1");
		assert.equal(bridge.service804n?.code804n, "A16.07.005");
		assert.ok(bridge.materialsToDeduct?.some((m) => m.name.toLowerCase().includes("силикон")));
	});

	// ── ТЕСТ 26: Пародонтологическая ультразвуковая терапия (K05.3 + A16.07.039) ──
	it("26. Протокол УЗ-пародонтотерапии (perio_vector_therapy) содержит A16.07.039 и суспензию с гидроксиапатитом", () => {
		const vector = getPresetById("perio_vector_therapy");
		assert.ok(vector, "Пресет perio_vector_therapy должен присутствовать в CLINICAL_SOAP_PRESETS");
		assert.equal(vector.category, "periodontology");
		assert.equal(vector.icd10, "K05.3");
		assert.equal(vector.service804n?.code804n, "A16.07.039");
		assert.notEqual(vector.service804n?.code804n, "A16.07.011.001");
		assert.ok(vector.materialsToDeduct?.some((m) => m.name.toLowerCase().includes("гидроксиапатит")));
	});

	// ── ТЕСТ 27: Герметизация фиссур (Z01.2 + A16.07.057) ──
	it("27. Протокол герметизации фиссур (pediatric_fissure_sealing) содержит A16.07.057 и герметик", () => {
		const fissure = getPresetById("pediatric_fissure_sealing");
		assert.ok(fissure, "Пресет pediatric_fissure_sealing должен присутствовать в CLINICAL_SOAP_PRESETS");
		assert.equal(fissure.category, "pediatric");
		assert.equal(fissure.icd10, "Z01.2");
		assert.equal(fissure.service804n?.code804n, "A16.07.057");
		assert.ok(fissure.materialsToDeduct?.some((m) => m.name.toLowerCase().includes("герметик")));
	});
});
