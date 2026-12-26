import assert from "node:assert/strict";
import { describe, it } from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { parseSafetyProfileFromText } from "../safetyMath.js";
import { extractAllergy } from "../mobile/patientFormatters.js";
import {
	useMobilePatientSafetyAlerts,
	type PatientWithSafetyFields,
} from "../mobileProfile/useMobilePatientSafetyAlerts.js";
import { extractPriceFromLine } from "../../catalog/pricelist/servicePricelist/unstructuredPriceLineExtractor.js";
import { extractTeethList, parseTeethInput } from "../../schedule/appointmentCard/nameFormatters.js";
import { detectUnbilledConsumables } from "../../odontogram/treatmentEstimatorReconciler.js";
import { describeImagingIoErrorRu } from "../../radiology/mpr/cbctHumanErrorMessages.js";
import { migrationHumanTextReplacements } from "../../settings/helpers/migrationHumanTextReplacements.js";
import { extractFdiToothFromText } from "../../visit/clinicalCatalog/clinicalProtocolsPatches.js";
import { splitIntoClinicalClauses } from "../../voice/clinicalCommands/registry/splitIntoClinicalClauses.js";
import { sanitizeClinicalEvidenceItemTitle } from "../../../features/medlegal/medlegalCopyHelpers.js";
import { normalizeMessengerOverviewChannel } from "../../../features/revenue-autopilot/revenueAutopilotContracts.js";
import { splitSingleParagraphAnamnesis } from "../../../lib/protocols/protocolMerge.js";
import { parsePriceDictationLocal } from "../../../lib/smartPriceParser.js";
import { extractEndoCanalMeasurements } from "../../../services/voice/dentalGrammar/grammarModules/endoGrammar.js";
import { extractPerioVoiceMeasurements } from "../../../services/voice/dentalGrammar/grammarModules/perioGrammar.js";
import { splitSpeechClauses } from "../../../services/voice/dentalGrammar/grammarModules/speechClausesParser.js";

describe("Cyrillic Unicode word boundaries — apps/web (6G)", () => {
	it("somaticTextParser: выделяет фразу аллергии и не теряет кастомные аллергены", () => {
		const profile = parseSafetyProfileFromText("Аллергия на хлоргексидин. Гипертония");
		assert.equal(profile.customAllergyNotes, "хлоргексидин");
		assert.equal(profile.customChronicNotes, "Гипертония");
		assert.equal(profile.hasHypertension, true);

		const neg = parseSafetyProfileFromText("Аллергийный ринит в прошлом, жалоб нет");
		assert.equal(neg.customAllergyNotes, undefined);
	});

	it("unstructuredPriceLineExtractor: ловит цену с ₽/руб/р в середине строки", () => {
		assert.equal(extractPriceFromLine("Кариес 3500 ₽ за зуб").priceRub, 3500);
		assert.equal(extractPriceFromLine("Кариес 4200 руб за зуб").priceRub, 4200);
		assert.equal(extractPriceFromLine("Кариес 1800 р за зуб").priceRub, 1800);
		assert.equal(extractPriceFromLine("Услуга 15 раз повторить").priceRub, 0);
	});

	it("nameFormatters & clinicalProtocolsPatches: зубы с кириллическими границами", () => {
		assert.deepEqual(parseTeethInput("зубы 24 25"), ["24", "25"]);
		assert.deepEqual(parseTeethInput("зуб 16, FDI 36"), ["16", "36"]);
		assert.equal(extractFdiToothFromText("кариес 36 зуб"), 36);
		assert.equal(extractFdiToothFromText("кариес 116 зуб"), null);
	});

	it("migrationHumanTextReplacements, medlegalCopyHelpers & revenueAutopilotContracts", () => {
		const uidSeries = migrationHumanTextReplacements.find(([re]) => re.source.includes("UID серии"));
		assert.ok(uidSeries);
		assert.equal("UID серии 123".replace(uidSeries[0], uidSeries[1]), "код серии 123");
		assert.equal("UID серииный 123".replace(uidSeries[0], uidSeries[1]), "UID серииный 123");

		assert.equal(sanitizeClinicalEvidenceItemTitle("Подпись ПЭП и ПДн"), "Подпись электронной подписи и персональных данных");
		assert.equal(sanitizeClinicalEvidenceItemTitle("ПЭПы"), "ПЭПы");

		const ch = normalizeMessengerOverviewChannel({
			id: "tg_bot",
			channel: "telegram",
			status: "configured",
			details: "Нужны токены бота",
		});
		assert.equal(ch.subtitle, "Нужны ключ доступа бота");
		const negCh = normalizeMessengerOverviewChannel({
			id: "tg_bot",
			channel: "telegram",
			status: "configured",
			details: "микротокен",
		});
		assert.equal(negCh.subtitle, "микротокен");
	});

	it("splitIntoClinicalClauses & speechClausesParser: режут по 'затем'/'далее', не ломая 'затемнение'", () => {
		assert.deepEqual(splitIntoClinicalClauses("Кариес 16 затем пульпит 36"), ["Кариес 16", "пульпит 36"]);
		assert.deepEqual(splitIntoClinicalClauses("На снимке затемнение корня"), ["На снимке затемнение корня"]);
		assert.deepEqual(splitSpeechClauses("Кариес 16 далее пломба"), ["Кариес 16", "пломба"]);
	});

	it("protocolMerge: распознаёт односложный анамнез со словоформами", () => {
		assert.deepEqual(splitSingleParagraphAnamnesis("Хронический гастрит"), { complaint: "", anamnesis: "Хронический гастрит" });
		assert.deepEqual(splitSingleParagraphAnamnesis("Аллергия на латекс"), { complaint: "", anamnesis: "Аллергия на латекс" });
		assert.deepEqual(splitSingleParagraphAnamnesis("Нездоровый блеск эмали"), { complaint: "Нездоровый блеск эмали", anamnesis: "" });
	});

	it("smartPriceParser & perioGrammar: кириллические единицы и степень подвижности", () => {
		assert.equal(parsePriceDictationLocal("осмотр 5 тр").price, 5000);
		assert.equal(parsePriceDictationLocal("гигиена 3500 р").price, 3500);
		assert.equal(parsePriceDictationLocal("осмотр 5 три").price, null);

		const perio = extractPerioVoiceMeasurements("зуб 36 подвижность ст 2");
		assert.equal(perio.length, 1);
		assert.equal(perio[0]?.mobility, 2);
		const perioNeg = extractPerioVoiceMeasurements("зуб 36 подвижность старая");
		assert.equal(perioNeg[0]?.mobility, undefined);
	});

	it("patientFormatters & useMobilePatientSafetyAlerts: полные формы 'аллергическая/аллергический', защита от 'неаллергический' и 'без аллергии'", () => {
		assert.equal(extractAllergy("Аллергическая реакция на лидокаин"), "реакция на лидокаин");
		assert.equal(extractAllergy("Аллергический шок на пенициллин"), "шок на пенициллин");
		assert.equal(extractAllergy("Аллергические реакции: отрицает"), null);
		assert.equal(extractAllergy("неаллергический ринит"), null);
		assert.equal(extractAllergy("без аллергии на лидокаин"), null);
		assert.equal(extractAllergy("без  аллергии на лидокаин"), null);
		assert.equal(extractAllergy("обезболивание, аллергия на латекс"), "латекс");

		const readHookAllergy = (allergies: string): string => {
			let observed = "";
			const patient: PatientWithSafetyFields = {
				id: "pat-allergy-u",
				organizationId: "org-1",
				status: "active",
				fullName: "Тестовый Пациент",
				phone: "+79001112233",
				birthDate: "1990-01-01",
				gender: "male",
				administrativeProfile: null,
				email: null,
				notes: null,
				allergies,
				balanceRub: 0,
				balanceKopecks: 0,
				createdAt: "2026-01-01T00:00:00.000Z",
				updatedAt: "2026-01-01T00:00:00.000Z",
			};
			const Probe = () => {
				observed = useMobilePatientSafetyAlerts(patient).allergyText;
				return null;
			};
			renderToStaticMarkup(React.createElement(Probe));
			return observed;
		};

		const allergicText = readHookAllergy("Аллергическая реакция на лидокаин");
		assert.ok(allergicText.includes("лидокаин"), `got "${allergicText}"`);
		assert.equal(allergicText.startsWith("ая "), false, `broken suffix leaked: "${allergicText}"`);
		assert.equal(readHookAllergy("Аллергия на лидокаин отрицает"), "");
		assert.equal(readHookAllergy("без аллергии на лидокаин"), "");
		assert.equal(readHookAllergy("неаллергический ринит"), "");
		assert.equal(readHookAllergy("Лидокаин"), "Лидокаин");
	});

	it("nameFormatters, endoGrammar, treatmentEstimatorReconciler & cbctHumanErrorMessages: /u кириллические окончания и границы", () => {
		assert.deepEqual(extractTeethList({ reason: "Установка имплантата 4.1" }), []);
		assert.deepEqual(extractTeethList({ reason: "Имплантация 3.5" }), []);
		assert.deepEqual(extractTeethList({ reason: "Удаление зуба 36, имплантат 4.2" }), ["36"]);

		const mb2 = extractEndoCanalMeasurements("канал медиально-щечный 2 длина 21 мм");
		assert.equal(mb2.length, 1);
		assert.equal(mb2[0]?.canalName, "MB2");
		assert.equal(mb2[0]?.workingLengthMm, 21);

		const rec = detectUnbilledConsumables(
			"Под инфильтрационной анестезией, изоляция рабочего поля, оценка прицельного снимка",
			[],
			[],
		);
		assert.deepEqual(
			rec.unbilledItems.map((i) => i.type).sort(),
			["anesthesia", "isolation", "radiology"],
		);

		assert.equal(describeImagingIoErrorRu(new Error("Операция отменена пользователем")).code, "ABORTED");
		assert.equal(describeImagingIoErrorRu(new Error("Загрузка отменено")).code, "ABORTED");
		assert.equal(describeImagingIoErrorRu(new Error("неотменено")).code, "UNKNOWN_IO_ERROR");
	});
});
