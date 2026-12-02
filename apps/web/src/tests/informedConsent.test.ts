import assert from "node:assert/strict";
import test from "node:test";
import {
	CONSENT_ANESTHESIA,
	CONSENT_HYGIENE_BLEACHING,
	CONSENT_ORTHODONTICS,
	CONSENT_ORTHOPEDICS,
	CONSENT_PEDIATRIC,
	CONSENT_PERSONAL_DATA,
	CONSENT_SURGERY_IMPLANT,
	CONSENT_TEMPLATES,
	CONSENT_THERAPY,
	type ConsentSubstitutionContext,
	type ConsentTemplateKey,
	getAllConsentTemplates,
	getConsentTemplate,
	getMissingRequiredPlaceholders,
	renderConsentTemplate,
	substitutePlaceholders,
} from "../components/consents/consentTemplates.js";
import {
	calculateBoundingBox,
	calculatePointDistance,
	calculatePointVelocity,
	calculateStrokeWidth,
	computeMidpoint,
	exportSignatureToSvg,
	generateConsentIntegrityHash,
	generateSha256,
	isSignatureEmpty,
	type SignaturePoint,
	type SignatureStroke,
	simplifyStrokePoints,
	smoothStrokeToBezierCurves,
} from "../components/consents/signaturePadMath.js";
import {
	buildAddendumConsentSummary,
	cleanPrintableConsentText,
	detectConsentScopeMismatch,
	sanitizeConsentContext,
	sanitizeConsentFieldValue,
	STATUTORY_CONSENT_KEY_LABELS,
} from "../components/consents/consentSummaryHelper.js";
import { detectRequiredVisitConsents } from "../components/consents/consentSsotEngine.js";

test("Informed Consents Library: all 9 statutory Russian dental consent templates integrity (323-FZ & 152-FZ & 1051n)", () => {
	const templates = getAllConsentTemplates();
	assert.equal(templates.length, 9, "Must contain exactly 9 statutory consent templates (including 1051n and pediatric)");

	const expectedKeys: ConsentTemplateKey[] = [
		"CONSENT_THERAPY",
		"CONSENT_SURGERY_IMPLANT",
		"CONSENT_ORTHODONTICS",
		"CONSENT_ORTHOPEDICS",
		"CONSENT_HYGIENE_BLEACHING",
		"CONSENT_ANESTHESIA",
		"CONSENT_PERSONAL_DATA",
		"CONSENT_INSPECTION_1051N",
		"CONSENT_PEDIATRIC",
	];

	for (const key of expectedKeys) {
		const tpl = getConsentTemplate(key);
		assert.ok(tpl, `Template ${key} must exist`);
		assert.equal(tpl.key, key);
		assert.ok(tpl.title.length > 10, `Title must be descriptive for ${key}`);
		assert.ok(tpl.statutoryBasis.length > 5, `Statutory basis must be defined for ${key}`);
		assert.ok(tpl.sections.length >= 3, `Must contain at least 3 sections for ${key}`);
		assert.ok(tpl.mandatoryPlaceholders.length >= 4, `Must specify mandatory placeholders for ${key}`);
	}

	// 1. Терапия (CONSENT_THERAPY)
	assert.ok(CONSENT_THERAPY.statutoryBasis.includes("323-ФЗ"));
	assert.ok(CONSENT_THERAPY.sections.some((s) => s.content.includes("коффердам") || s.bullets?.some((b) => b.includes("коффердам"))));
	assert.ok(CONSENT_THERAPY.sections.some((s) => s.bullets?.some((b) => b.includes("постпломбировочных болей"))));
	assert.ok(CONSENT_THERAPY.sections.some((s) => s.bullets?.some((b) => b.includes("ИРОПЗ"))));

	// 2. Хирургия и имплантация (CONSENT_SURGERY_IMPLANT)
	assert.ok(CONSENT_SURGERY_IMPLANT.sections.some((s) => s.bullets?.some((b) => b.includes("IAN") || b.includes("нижнеальвеолярного нерва"))));
	assert.ok(CONSENT_SURGERY_IMPLANT.sections.some((s) => s.bullets?.some((b) => b.includes("синус-лифтинг") || b.includes("Шнайдера"))));
	assert.ok(CONSENT_SURGERY_IMPLANT.sections.some((s) => s.bullets?.some((b) => b.includes("отторжения") || b.includes("дезинтеграции"))));

	// 3. Ортодонтия (CONSENT_ORTHODONTICS)
	assert.ok(CONSENT_ORTHODONTICS.sections.some((s) => s.bullets?.some((b) => b.includes("деминерализации эмали"))));
	assert.ok(CONSENT_ORTHODONTICS.sections.some((s) => s.bullets?.some((b) => b.includes("резорбции"))));
	assert.ok(CONSENT_ORTHODONTICS.sections.some((s) => s.content.includes("ретенционный") || s.title.includes("Ретенционный")));

	// 4. Ортопедия (CONSENT_ORTHOPEDICS)
	assert.ok(CONSENT_ORTHOPEDICS.sections.some((s) => s.bullets?.some((b) => b.includes("препарировании") || b.includes("депульпирования"))));
	assert.ok(CONSENT_ORTHOPEDICS.sections.some((s) => s.bullets?.some((b) => b.includes("бруксизме") || b.includes("скола"))));
	assert.ok(CONSENT_ORTHOPEDICS.sections.some((s) => s.bullets?.some((b) => b.includes("рецессия") && b.includes("десны"))));

	// 5. Гигиена и отбеливание (CONSENT_HYGIENE_BLEACHING)
	assert.ok(CONSENT_HYGIENE_BLEACHING.sections.some((s) => s.bullets?.some((b) => b.includes("гиперестезия") || b.includes("чувствительность"))));
	assert.ok(CONSENT_HYGIENE_BLEACHING.sections.some((s) => s.bullets?.some((b) => b.includes("белой (прозрачной) диеты"))));

	// 6. Местная анестезия (CONSENT_ANESTHESIA)
	assert.ok(CONSENT_ANESTHESIA.sections.some((s) => s.bullets?.some((b) => b.includes("онемения"))));
	assert.ok(CONSENT_ANESTHESIA.sections.some((s) => s.bullets?.some((b) => b.includes("гематомы") || b.includes("эпинефрина") || b.includes("тризм"))));

	// 7. Персональные данные (CONSENT_PERSONAL_DATA)
	assert.ok(CONSENT_PERSONAL_DATA.statutoryBasis.includes("152-ФЗ"));
	assert.ok(CONSENT_PERSONAL_DATA.sections.some((s) => s.content.includes("ЕГИСЗ") || s.content.includes("ФРЭМД")));
	assert.ok(CONSENT_PERSONAL_DATA.sections.some((s) => s.content.includes("25 лет") && s.content.includes("медицинской карты")));

	// 8. Педиатрия (CONSENT_PEDIATRIC) — несовершеннолетние до 15 лет (1051н, ст. 20 323-ФЗ)
	assert.ok(CONSENT_PEDIATRIC.statutoryBasis.includes("1051н"));
	assert.ok(CONSENT_PEDIATRIC.statutoryBasis.includes("323-ФЗ"));
	assert.equal(CONSENT_PEDIATRIC.category, "pediatric");
	assert.ok(
		CONSENT_PEDIATRIC.sections.some((s) =>
			s.bullets?.some((b) => b.includes("прикусывания") || b.includes("прикусывать")),
		),
		"Must warn about post-anesthesia lip/cheek biting",
	);
	assert.ok(
		CONSENT_PEDIATRIC.sections.some((s) =>
			s.content.includes("законным представителем") || s.content.includes("законного представителя"),
		),
		"Must include legal representative role",
	);
});

test("Informed Consents Engine: dynamic placeholder substitution & missing keys validation", () => {
	const context: ConsentSubstitutionContext = {
		patientName: "Иванов Иван Иванович",
		birthDate: "15.04.1988",
		passport: "4510 123456 выдан ОВД Тверского р-на г. Москвы",
		doctorName: "Петрова Анна Сергеевна",
		clinicName: "ООО «Стоматологическая клиника ДЕНТЕ»",
		clinicLegalName: "ООО «ДЕНТЕ»",
		diagnosisIcd: "K02.1 Кариес дентина",
		toothNumbers: "2.6, 2.7",
		date: "22.08.2026",
	};

	const rawTemplate = "Пациент {{PATIENT_NAME}}, Д.Р. {{BIRTH_DATE}}, паспорт {{PASSPORT}}, клиника {{CLINIC_NAME}}, врач {{DOCTOR_NAME}}, зубы {{TOOTH_NUMBERS}}, диагноз {{DIAGNOSIS_ICD}}, дата {{DATE}}.";
	const rendered = substitutePlaceholders(rawTemplate, context);

	assert.ok(rendered.includes("Иванов Иван Иванович"));
	assert.ok(rendered.includes("15.04.1988"));
	assert.ok(rendered.includes("4510 123456"));
	assert.ok(rendered.includes("Петрова Анна Сергеевна"));
	assert.ok(rendered.includes("2.6, 2.7"));
	assert.ok(rendered.includes("K02.1 Кариес дентина"));
	assert.ok(rendered.includes("22.08.2026"));
	assert.ok(!rendered.includes("{{"));

	// Полный рендеринг согласия
	const renderedDoc = renderConsentTemplate(CONSENT_THERAPY, context);
	assert.ok(renderedDoc.title.includes("Информированное добровольное согласие"));
	assert.ok(renderedDoc.fullTextContent.includes("Иванов Иван Иванович"));
	assert.ok(renderedDoc.fullTextContent.includes("2.6, 2.7"));
	assert.ok(renderedDoc.renderedSections.length >= 3);

	// Проверка отсутствующих обязательных полей
	const emptyContext: ConsentSubstitutionContext = {};
	const missing = getMissingRequiredPlaceholders(CONSENT_THERAPY, emptyContext);
	assert.ok(missing.includes("Ф.И.О. пациента"));
	assert.ok(missing.includes("Дата рождения пациента"));
	assert.ok(missing.includes("Ф.И.О. лечащего врача"));
});

test("Informed Consents Engine: minor patient (<15 years) legal representative preamble substitution (Order 1051n)", () => {
	const minorContext: ConsentSubstitutionContext = {
		patientName: "Смирнов Алексей Дмитриевич",
		birthDate: "10.05.2018",
		passport: "св-во о рождении VII-МЮ № 654321",
		patientAgeYears: 8,
		guardianName: "Смирнова Елена Викторовна",
		guardianRelation: "мать",
		guardianDocument: "паспорт 4515 987654 выдан ТП №1 УФМС Москвы",
		doctorName: "Кузнецова Ольга Ивановна",
		clinicName: "ООО «Стоматологическая клиника ДЕНТЕ»",
		diagnosisIcd: "K02.1 Кариес дентина временного зуба",
		toothNumbers: "54, 55",
		date: "25.08.2026",
	};

	const rendered = renderConsentTemplate(CONSENT_THERAPY, minorContext);
	const preamble = rendered.renderedSections[0]?.content || "";

	assert.ok(
		preamble.includes("Смирнова Елена Викторовна"),
		"Preamble must include guardian name for minor < 15 years",
	);
	assert.ok(
		preamble.includes("законного представителя") || preamble.includes("законным представителем"),
		"Preamble must state representation",
	);
	assert.ok(
		preamble.includes("Смирнов Алексей Дмитриевич"),
		"Preamble must include child name",
	);

	// Also render CONSENT_PEDIATRIC
	const renderedPed = renderConsentTemplate(CONSENT_PEDIATRIC, minorContext);
	assert.ok(renderedPed.fullTextContent.includes("Смирнова Елена Викторовна"));
	assert.ok(renderedPed.fullTextContent.includes("Смирнов Алексей Дмитриевич"));
	assert.ok(renderedPed.fullTextContent.includes("прикусывания"));
});

test("Digital Touch-Signature Math: geometric and curve smoothing algorithms", () => {
	const p1: SignaturePoint = { x: 10, y: 10, time: 1000 };
	const p2: SignaturePoint = { x: 40, y: 50, time: 1050 };

	// Расстояние: sqrt(30^2 + 40^2) = 50
	const dist = calculatePointDistance(p1, p2);
	assert.equal(dist, 50);

	// Скорость: 50 px / 50 ms = 1.0 px/ms
	const velocity = calculatePointVelocity(p1, p2);
	assert.equal(velocity, 1.0);

	// Средняя точка: (25, 30)
	const mid = computeMidpoint(p1, p2);
	assert.equal(mid.x, 25);
	assert.equal(mid.y, 30);

	// Толщина штриха при разной скорости
	const fastWidth = calculateStrokeWidth(4.0, undefined, { minWidth: 1.0, maxWidth: 4.0 });
	const slowWidth = calculateStrokeWidth(0.1, undefined, { minWidth: 1.0, maxWidth: 4.0 });
	assert.ok(fastWidth < slowWidth, "Fast strokes must be thinner than slow strokes");

	// Сглаживание кривыми Безье
	const points: SignaturePoint[] = [
		{ x: 0, y: 0, time: 100 },
		{ x: 10, y: 20, time: 150 },
		{ x: 30, y: 25, time: 200 },
		{ x: 50, y: 10, time: 250 },
	];

	const curves = smoothStrokeToBezierCurves(points);
	assert.ok(curves.length > 0, "Must generate Bezier curve segments");
	assert.ok(curves[0]?.startPoint);
	assert.ok(curves[0]?.control1);
	assert.ok(curves[0]?.endPoint);

	// Упрощение точек (Ramer-Douglas-Peucker)
	const collinearPoints: SignaturePoint[] = [
		{ x: 0, y: 0, time: 100 },
		{ x: 10, y: 10, time: 110 },
		{ x: 20, y: 20, time: 120 },
		{ x: 30, y: 30, time: 130 },
	];
	const simplified = simplifyStrokePoints(collinearPoints, 1.0);
	assert.equal(simplified.length, 2, "Collinear points must be simplified to start and end");

	// Bounding Box
	const stroke1: SignatureStroke = {
		points: [
			{ x: 50, y: 60, time: 1 },
			{ x: 150, y: 200, time: 2 },
		],
	};
	const bounds = calculateBoundingBox([stroke1]);
	assert.equal(bounds.minX, 50);
	assert.equal(bounds.minY, 60);
	assert.equal(bounds.maxX, 150);
	assert.equal(bounds.maxY, 200);
	assert.equal(bounds.width, 100);
	assert.equal(bounds.height, 140);

	// Проверка пустой подписи
	assert.equal(isSignatureEmpty([]), true);
	assert.equal(isSignatureEmpty([{ points: [{ x: 1, y: 1, time: 1 }] }], 4), true);
	assert.equal(
		isSignatureEmpty(
			[
				{
					points: [
						{ x: 1, y: 1, time: 1 },
						{ x: 2, y: 2, time: 2 },
						{ x: 3, y: 3, time: 3 },
						{ x: 4, y: 4, time: 4 },
						{ x: 5, y: 5, time: 5 },
					],
				},
			],
			4,
		),
		false,
	);
});

test("Digital Touch-Signature Math: cryptographic SHA-256 standard test vectors & Cyrillic hashing", () => {
	// Стандартные тестовые векторы FIPS 180-4
	assert.equal(
		generateSha256(""),
		"e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855",
	);
	assert.equal(
		generateSha256("abc"),
		"ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad",
	);
	assert.equal(
		generateSha256("The quick brown fox jumps over the lazy dog"),
		"d7a8fbb307d7809469ca9abcb0082e4f8d5651e46d3cdb762d02d0bf37c9e592",
	);

	// Тестирование кириллицы (UTF-8 многобайтовое кодирование)
	const cyrillicHash = generateSha256("Информированное добровольное согласие 323-ФЗ");
	assert.equal(typeof cyrillicHash, "string");
	assert.equal(cyrillicHash.length, 64);
});

test("Digital Touch-Signature Math: tamper-evident cryptographic consent integrity hash", () => {
	const documentText = "Я, Иванов И.И., даю согласие на лечение зуба 1.6 в клинике ДЕНТЕ.";
	const patientInfo = {
		name: "Иванов Иван Иванович",
		passportOrBirth: "4510 123456",
		phone: "+79991234567",
	};
	const timestamp = "2026-08-22T10:00:00.000Z";
	const strokes: SignatureStroke[] = [
		{
			points: [
				{ x: 10, y: 15, time: 1000 },
				{ x: 20, y: 25, time: 1050 },
				{ x: 35, y: 40, time: 1100 },
			],
		},
	];

	const original = generateConsentIntegrityHash({
		documentText,
		patientInfo,
		timestamp,
		strokes,
		verificationMethod: "tablet_stylus",
	});

	assert.equal(original.hash.length, 64);

	// 1. Детерминированность: повторный запуск с теми же параметрами дает тот же хеш
	const identical = generateConsentIntegrityHash({
		documentText,
		patientInfo,
		timestamp,
		strokes,
		verificationMethod: "tablet_stylus",
	});
	assert.equal(original.hash, identical.hash);

	// 2. Фальсификация текста документа (даже 1 символ)
	const alteredText = generateConsentIntegrityHash({
		documentText: documentText + " (исправлено)",
		patientInfo,
		timestamp,
		strokes,
		verificationMethod: "tablet_stylus",
	});
	assert.notEqual(original.hash, alteredText.hash);

	// 3. Фальсификация данных пациента
	const alteredPatient = generateConsentIntegrityHash({
		documentText,
		patientInfo: { ...patientInfo, name: "Иванов Иван Петрович" },
		timestamp,
		strokes,
		verificationMethod: "tablet_stylus",
	});
	assert.notEqual(original.hash, alteredPatient.hash);

	// 4. Фальсификация вектора подписи (изменение 1 координаты)
	const alteredStrokes: SignatureStroke[] = [
		{
			points: [
				{ x: 10.1, y: 15, time: 1000 },
				{ x: 20, y: 25, time: 1050 },
				{ x: 35, y: 40, time: 1100 },
			],
		},
	];
	const alteredSig = generateConsentIntegrityHash({
		documentText,
		patientInfo,
		timestamp,
		strokes: alteredStrokes,
		verificationMethod: "tablet_stylus",
	});
	assert.notEqual(original.hash, alteredSig.hash);
});

test("Digital Touch-Signature Math: SVG vector export with Bezier curves", () => {
	const strokes: SignatureStroke[] = [
		{
			points: [
				{ x: 10, y: 10, time: 100 },
				{ x: 30, y: 40, time: 150 },
				{ x: 60, y: 20, time: 200 },
			],
			color: "#0f172a",
		},
	];

	const svg = exportSignatureToSvg(strokes, 200, 100, { backgroundColor: "#ffffff" });
	assert.ok(svg.startsWith("<svg"));
	assert.ok(svg.includes('xmlns="http://www.w3.org/2000/svg"'));
	assert.ok(svg.includes('fill="#ffffff"'));
	assert.ok(svg.includes("<path"));
	assert.ok(svg.includes("Q"));
	assert.ok(svg.endsWith("</svg>"));
});

test("InformedConsentTemplates: statutory templates contract verification", () => {
	const keys = Object.keys(CONSENT_TEMPLATES);
	const allTemplates = getAllConsentTemplates();
	assert.equal(keys.length, 24);
	assert.equal(allTemplates.length, 9);
	assert.equal(keys.includes("CONSENT_PERSONAL_DATA"), true);
	assert.equal(keys.includes("CONSENT_THERAPY"), true);
	assert.equal(keys.includes("CONSENT_SURGERY_IMPLANT"), true);

	const pdTemplate = CONSENT_TEMPLATES.CONSENT_PERSONAL_DATA;
	assert.ok(pdTemplate);
	const pdRendered = renderConsentTemplate(pdTemplate, {
		patientName: "Соколова Мария Петровна",
		clinicName: "ООО «ДентЭкспресс»",
		doctorName: "Сидоров В.В.",
		date: "15.05.2026",
	});
	assert.equal(pdRendered.fullTextContent.includes("Соколова Мария Петровна"), true);
	assert.equal(pdRendered.fullTextContent.includes("Согласие на обработку персональных данных"), true);
	assert.equal(pdRendered.statutoryBasis.includes("152-ФЗ"), true);
});

test("Informed Consents Dynamic Scope Invalidation: detects scope mismatch when therapy is signed and surgery/orthopedics added", () => {
	// 1. Пациент подписал только терапевтическое согласие (CONSENT_THERAPY)
	const signedKeys = ["CONSENT_THERAPY", "CONSENT_PERSONAL_DATA"];

	// 2. Врач добавляет хирургические манипуляции (удаление, имплантат, синус-лифтинг)
	const surgicalProcedures = [
		"Лечение кариеса 1.6",
		"Удаление зуба 2.8 сложное с разъединением корней",
		"Установка дентального имплантата Dentium 3.6",
		"Открытый синус-лифтинг в области 2.6",
	];

	const surgeryMismatch = detectConsentScopeMismatch({
		signedConsentKeys: signedKeys,
		additionalProcedures: surgicalProcedures,
	});
	assert.equal(surgeryMismatch.hasMismatch, true, "Must detect scope mismatch when surgery is added to therapy consent");
	assert.ok(surgeryMismatch.uncoveredTemplateKeys.includes("CONSENT_SURGERY_IMPLANT"));
	assert.equal(surgeryMismatch.mismatchedItems.length, 1);
	assert.equal(surgeryMismatch.mismatchedItems[0]?.domainKey, "CONSENT_SURGERY_IMPLANT");
	assert.ok(surgeryMismatch.warningTitle.includes("Внимание: добавлены процедуры, не покрытые текущим согласием на лечение"));
	assert.equal(surgeryMismatch.suggestedActionLabel, "Сформировать доп. согласие на новые процедуры");

	// 3. Врач добавляет ортопедические манипуляции (коронки, слепки, препарирование)
	const orthoProcedures = [
		"Лечение пульпита 1.5",
		"Препарирование зуба под металлокерамическую коронку 1.6",
		"Снятие анатомического слепка",
	];
	const orthoMismatch = detectConsentScopeMismatch({
		signedConsentKeys: signedKeys,
		additionalProcedures: orthoProcedures,
	});
	assert.equal(orthoMismatch.hasMismatch, true, "Must detect mismatch for orthopedics");
	assert.ok(orthoMismatch.uncoveredTemplateKeys.includes("CONSENT_ORTHOPEDICS"));
	assert.equal(orthoMismatch.mismatchedItems[0]?.domainKey, "CONSENT_ORTHOPEDICS");

	// 4. Пациент имеет только терапевтические процедуры — несоответствия нет
	const pureTherapyProcedures = [
		"Профессиональная гигиена полости рта",
		"Лечение кариеса дентина 1.1",
		"Наложение изолирующей системы коффердам",
	];
	const noMismatch = detectConsentScopeMismatch({
		signedConsentKeys: signedKeys,
		additionalProcedures: pureTherapyProcedures,
	});
	assert.equal(noMismatch.hasMismatch, false, "Must not report mismatch when all procedures are covered");
	assert.equal(noMismatch.mismatchedItems.length, 0);

	// 5. Все согласия подписаны — несоответствия нет даже для хирургии
	const allSigned = ["CONSENT_THERAPY", "CONSENT_SURGERY_IMPLANT", "CONSENT_ORTHOPEDICS"];
	const coveredSurgery = detectConsentScopeMismatch({
		signedConsentKeys: allSigned,
		additionalProcedures: surgicalProcedures,
	});
	assert.equal(coveredSurgery.hasMismatch, false, "Surgery is covered by CONSENT_SURGERY_IMPLANT");
});

test("Informed Consents Dynamic Scope Invalidation: buildAddendumConsentSummary generates legal memo without emoji", () => {
	const signedKeys = ["CONSENT_THERAPY"];
	const procedures = ["Операция удаления ретинированного зуба 3.8", "Имплантация Nobel Biocare 4.6"];
	const mismatch = detectConsentScopeMismatch({
		signedConsentKeys: signedKeys,
		additionalProcedures: procedures,
	});

	assert.equal(mismatch.hasMismatch, true);
	const memo = buildAddendumConsentSummary({
		patientName: "Петров П.П.",
		doctorName: "Кузнецов А.В.",
		clinicName: "ООО «Стоматологическая клиника ДЕНТЕ»",
		uncoveredTemplateKeys: mismatch.uncoveredTemplateKeys,
		toothNumbers: "3.8, 4.6",
	});

	// Проверяем юридическую чистоту и отсутствие эмодзи/мусора
	assert.ok(memo.includes("ДОПОЛНИТЕЛЬНОЕ ИНФОРМИРОВАННОЕ ДОБРОВОЛЬНОЕ СОГЛАСИЕ"));
	assert.ok(memo.includes("По клиническим показаниям"));
	assert.ok(memo.includes("Петров П.П."));
	assert.ok(memo.includes("Кузнецов А.В."));
	assert.ok(memo.includes("3.8, 4.6"));
	assert.ok(memo.includes("Врачебная автономия сохранена"));
	assert.ok(!/[🚨⚠️❌💡🔥🦷📌]/.test(memo), "Must NOT contain emojis in official legal document text");
});

test("Informed Consents Clean Print & Sanitation: eliminates systemic garbage, null/undefined, and raw English keys", () => {
	// 1. cleanPrintableConsentText
	const dirtyText = "Услуга: id: 804n-undefined. План: null, зуб: undefined, сумма: NaN руб. Данные: [object Object], код: therapy_general, хирургия: surgery_implant.";
	const cleaned = cleanPrintableConsentText(dirtyText);

	assert.ok(!cleaned.includes("id: 804n-undefined"), "Must scrub 'id: 804n-undefined'");
	assert.ok(!cleaned.includes("null"), "Must scrub 'null'");
	assert.ok(!cleaned.includes("undefined"), "Must scrub 'undefined'");
	assert.ok(!cleaned.includes("NaN"), "Must scrub 'NaN'");
	assert.ok(!cleaned.includes("[object Object]"), "Must scrub '[object Object]'");
	assert.ok(cleaned.includes("Терапевтическое лечение"), "Must translate therapy_general");
	assert.ok(cleaned.includes("Хирургическое вмешательство и имплантация"), "Must translate surgery_implant");

	// 2. sanitizeConsentFieldValue
	assert.equal(sanitizeConsentFieldValue("id: 804n-undefined"), "По клиническим показаниям");
	assert.equal(sanitizeConsentFieldValue("null"), "—");
	assert.equal(sanitizeConsentFieldValue("undefined"), "—");
	assert.equal(sanitizeConsentFieldValue("NaN"), "—");
	assert.equal(sanitizeConsentFieldValue("[object Object]"), "—");
	assert.equal(sanitizeConsentFieldValue("therapy_general"), "Терапевтическое лечение (кариес, пульпит, периодонтит)");
	assert.equal(sanitizeConsentFieldValue("  Зуб 1.6  "), "Зуб 1.6");

	// 3. sanitizeConsentContext
	const dirtyContext: ConsentSubstitutionContext = {
		patientName: "Иванов И.И.",
		diagnosisIcd: "id: 804n-undefined K02.1",
		toothNumbers: "null",
		clinicName: "undefined",
		doctorName: "Петров П.П.",
	};
	const sanitized = sanitizeConsentContext(dirtyContext);
	assert.equal(sanitized.patientName, "Иванов И.И.");
	assert.ok(!sanitized.diagnosisIcd?.includes("undefined"));
	assert.ok(!sanitized.diagnosisIcd?.includes("804n-undefined"));
	assert.notEqual(sanitized.toothNumbers, "null");
	assert.notEqual(sanitized.clinicName, "undefined");
	assert.equal(sanitized.doctorName, "Петров П.П.");

	// 4. STATUTORY_CONSENT_KEY_LABELS dictionary completeness
	assert.ok(STATUTORY_CONSENT_KEY_LABELS.therapy);
	assert.ok(STATUTORY_CONSENT_KEY_LABELS.surgery);
	assert.ok(STATUTORY_CONSENT_KEY_LABELS.orthopedics);
	assert.ok(STATUTORY_CONSENT_KEY_LABELS.orthodontics);
	assert.ok(STATUTORY_CONSENT_KEY_LABELS.hygiene);
});

test("Informed Consents SSOT Engine: detectRequiredVisitConsents emits semantic CONSENT_PRIMARY_INSPECTION flag (Mandate 8x/8ap)", () => {
	const flags = detectRequiredVisitConsents({
		textContext: "Лечение кариеса 1.6",
		hasInspectionSigned: false,
	});
	assert.equal(flags.CONSENT_PRIMARY_INSPECTION, true, "Must include semantic CONSENT_PRIMARY_INSPECTION flag");
	assert.equal(flags.CONSENT_INSPECTION_1051N, true, "Must preserve backward compatibility alias");
	assert.equal(flags.CONSENT_THERAPY, true);

	const flagsSigned = detectRequiredVisitConsents({
		textContext: "Лечение кариеса 1.6",
		hasInspectionSigned: true,
	});
	assert.equal(flagsSigned.CONSENT_PRIMARY_INSPECTION, undefined);
	assert.equal(flagsSigned.CONSENT_INSPECTION_1051N, undefined);
});

