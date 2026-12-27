/**
 * surgeryExtractionAndMemo.test.ts — Тесты клинических пресетов экстракции и памятки пациенту (Мандаты 8e, 8k, 8x).
 */

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
	EXTRACTION_804N_CODES,
	EXTRACTION_COMPLEXITY_OPTIONS,
	SURGICAL_HEMOSTASIS_OPTIONS,
	buildStandardExtractionProtocolText,
	buildPostExtractionMemoText,
	buildPostImplantMemoText,
	buildPostSinusGbrMemoText,
	buildPostPeriostotomyMemoText,
	buildSurgicalPostOpMemoText,
	SURGICAL_OPERATION_NORMS,
} from "../surgeryCatalogData";

describe("Surgery Extraction Presets & Post-Op Patient Memo", () => {
	it("1. Mandate 8e: 804n Extraction codes & 1-click complexity presets", () => {
		assert.equal(EXTRACTION_804N_CODES.SIMPLE, "A16.07.001");
		assert.equal(EXTRACTION_804N_CODES.ATRAUMATIC, "A16.07.001.002");
		assert.equal(EXTRACTION_804N_CODES.COMPLEX_SEPARATION, "A16.07.001.003");
		assert.equal(EXTRACTION_804N_CODES.IMPACTED_DYSTOPIC, "A16.07.024");
		assert.equal(EXTRACTION_804N_CODES.CURETTAGE, "A16.07.013");
		assert.equal(EXTRACTION_804N_CODES.SUTURE_VICRYL, "A16.07.097");
		assert.equal(EXTRACTION_804N_CODES.ANESTHESIA_INFILTRATION, "B01.003.004.005");
		assert.equal(EXTRACTION_804N_CODES.ANESTHESIA_CONDUCTION, "B01.003.004.002");
		assert.notEqual(EXTRACTION_804N_CODES.ANESTHESIA_INFILTRATION, "A11.07.015");
		assert.notEqual(EXTRACTION_804N_CODES.ANESTHESIA_CONDUCTION, "A11.07.016");
		assert.notEqual(EXTRACTION_804N_CODES.ATRAUMATIC, "A16.07.001.001");

		assert.equal(EXTRACTION_COMPLEXITY_OPTIONS.length, 6);
		assert.ok(EXTRACTION_COMPLEXITY_OPTIONS.find((o) => o.id === "simple"));
		assert.ok(EXTRACTION_COMPLEXITY_OPTIONS.find((o) => o.id === "atraumatic"));
		assert.ok(EXTRACTION_COMPLEXITY_OPTIONS.find((o) => o.id === "complex"));
		assert.ok(EXTRACTION_COMPLEXITY_OPTIONS.find((o) => o.id === "impacted_dystopic"));
		assert.ok(EXTRACTION_COMPLEXITY_OPTIONS.find((o) => o.id === "socket_preservation"));
		assert.ok(EXTRACTION_COMPLEXITY_OPTIONS.find((o) => o.id === "alveolitis"));
	});

	it("2. Mandate 8e: 1-click hemostasis options & protocol generation", () => {
		const hemoIds = SURGICAL_HEMOSTASIS_OPTIONS.map((h) => h.id);
		assert.ok(hemoIds.includes("alvogyl"));
		assert.ok(hemoIds.includes("hemostatic_sponge"));
		assert.ok(hemoIds.includes("vicryl_suture"));
		assert.ok(hemoIds.includes("tampon"));

		const text = buildStandardExtractionProtocolText({
			toothFdi: 36,
			complexity: "simple",
			hemostasis: ["alvogyl", "tampon"],
		});
		assert.ok(text.includes("зуба FDI #36"));
		assert.ok(text.includes("антисептический йодоформный компресс"));
		assert.ok(text.includes("давящий марлевый тампон на 20 минут"));
	});

	it("3. Mandate 8k & dente-editorial-copy: extraction patient post-op memo has calm structure, timelines, red flags, 0 CAPS-screaming, 0 emojis", () => {
		const memo = buildPostExtractionMemoText({
			patientName: "Сидорова Анна",
			toothFdi: 38,
			doctorName: "Др. Иванов",
			complexity: "complex",
			hasSutures: true,
			sutureRemovalDays: 8,
			clinicPhone: "+7 (495) 123-45-67",
		});

		assert.ok(memo.includes("Сидорова Анна"));
		assert.ok(memo.includes("удаления зуба (зуб #38)"));
		assert.ok(memo.includes("20 минут"), "Must keep exact tampon removal time");
		assert.ok(memo.includes("15 минут"), "Must keep cold compress duration");
		assert.ok(memo.includes("кровяной сгусток"), "Must explain why active rinsing is forbidden");
		assert.ok(memo.includes("через 8 дней"), "Must keep dynamic suture removal days");
		assert.ok(memo.includes("38 °C"), "Must keep fever red flag");
		assert.ok(memo.includes("+7 (495) 123-45-67"));

		// Editorial copy hygiene: zero bureaucratic/hostile phrasing or ALL-CAPS shouting
		for (const bannedCi of ["Уважаемый", "Уважаемая", "категорически", "в противном случае"]) {
			assert.equal(memo.toLowerCase().includes(bannedCi.toLowerCase()), false, `Extraction memo must not contain "${bannedCi}"`);
		}
		for (const bannedCaps of ["ПАМЯТКА ПАЦИЕНТУ", "МАРЛЕВЫЙ ТАМПОН", "НЕ ПОЛОСКАТЬ"]) {
			assert.equal(memo.includes(bannedCaps), false, `Extraction memo must not shout in ALL-CAPS "${bannedCaps}"`);
		}

		const emojiRegex = /[\u{1F300}-\u{1F9FF}\u{2600}-\u{26FF}\u{2700}-\u{27BF}\u{1F1E6}-\u{1F1FF}]/u;
		assert.equal(emojiRegex.test(memo), false, "Post-op memo must strictly have zero emojis");
	});

	it("4. Mandate 8i: Outpatient Domain Sovereignty free of hospital bloat", () => {
		const forbidden = ["лапаротом", "полостн", "трансфузи", "интубаци", "общий наркоз", "паллиатив", "стационар"];
		for (const norm of SURGICAL_OPERATION_NORMS) {
			const full = `${norm.title} ${norm.standardProtocolTextRu} ${norm.anesthesiaDefaultRu}`.toLowerCase();
			for (const word of forbidden) {
				assert.equal(full.includes(word), false, `Forbidden word ${word} in ${norm.id}`);
			}
		}
	});

	it("5. Zero emojis in all surgical protocol texts (Deadly Sin #7)", () => {
		const emojiRegex = /[\u{1F300}-\u{1F9FF}\u{2600}-\u{26FF}\u{2700}-\u{27BF}\u{1F1E6}-\u{1F1FF}]/u;
		for (const norm of SURGICAL_OPERATION_NORMS) {
			assert.equal(emojiRegex.test(norm.standardProtocolTextRu), false);
			assert.equal(emojiRegex.test(norm.title), false);
			assert.equal(emojiRegex.test(norm.postOpRecommendationsRu), false);
		}
	});

	it("6. All 4 post-op memos follow patient_docs_and_comms editorial structure (timelines, why, red flags, 0 CAPS/bureaucracy/emojis)", () => {
		const emojiRegex = /[\u{1F300}-\u{1F9FF}\u{2600}-\u{26FF}\u{2700}-\u{27BF}\u{1F1E6}-\u{1F1FF}]/u;
		const bannedPatterns = [
			/уважаем/i,
			/категорически/i,
			/в противном случае/i,
			/ПАМЯТКА ПАЦИЕНТУ/,
			/КАТЕГОРИЧЕСКИ ЗАПРЕЩЕНО/,
			/АНТИСЕПТИЧЕСКИЙ РЕЖИМ/,
			/НЕ ГРЕТЬ ЩЕКУ/,
			/строго соблюдайте/i,
		];

		// Implant Memo (fdm & plug variants)
		const implantMemo = buildPostImplantMemoText({
			patientName: "Васильев Олег",
			toothFdi: 46,
			doctorName: "Д-р Воронов",
			implantBrand: "Osstem",
			capType: "fdm",
			clinicPhone: "+7 (495) 000-00-01",
		});
		const implantPlugMemo = buildPostImplantMemoText({
			toothFdi: 36,
			capType: "plug",
		});
		assert.ok(implantMemo.includes("установки имплантата"));
		assert.ok(implantMemo.includes("хлоргексидин 0.05%") || implantMemo.includes("0.05% хлоргексидин"));
		assert.ok(implantMemo.includes("10–14 дней"));
		assert.ok(implantMemo.includes("формирователь десны"));
		assert.ok(implantPlugMemo.includes("винт-заглушка"));
		assert.ok(implantMemo.includes("Когда срочно позвонить"));

		// Sinus Lift Memo
		const sinusMemo = buildPostSinusGbrMemoText({
			patientName: "Морозова Елена",
			toothFdi: 16,
			doctorName: "Д-р Воронов",
		});
		assert.ok(sinusMemo.includes("синус-лифтинга"));
		assert.ok(sinusMemo.includes("14 дней"));
		assert.ok(sinusMemo.includes("Не сморкайтесь"));
		assert.ok(sinusMemo.includes("перепад давления"));
		assert.ok(sinusMemo.includes("Когда срочно позвонить"));

		// Periostotomy Memo
		const perioMemo = buildPostPeriostotomyMemoText({
			patientName: "Григорьев Артем",
			toothFdi: 36,
			doctorName: "Д-р Воронов",
		});
		assert.ok(perioMemo.includes("периостотомии"));
		assert.ok(perioMemo.includes("дренаж"));
		assert.ok(perioMemo.includes("Не грейте щёку"));
		assert.ok(perioMemo.includes("глотать"));
		assert.ok(perioMemo.includes("Когда срочно позвонить"));

		for (const [label, text] of [
			["implant", implantMemo],
			["implant-plug", implantPlugMemo],
			["sinus", sinusMemo],
			["periostotomy", perioMemo],
		] as const) {
			assert.equal(emojiRegex.test(text), false, `${label}: zero emojis`);
			assert.ok(text.includes("Можно и нужно"), `${label}: must include Можно и нужно section`);
			assert.ok(text.includes("Нельзя"), `${label}: must include Нельзя section`);
			assert.ok(text.includes("Что нормально"), `${label}: must include Что нормально section`);
			for (const rx of bannedPatterns) {
				assert.equal(rx.test(text), false, `${label}: forbidden pattern ${rx} matched`);
			}
		}

		// Universal dispatcher
		const dispatchMemo = buildSurgicalPostOpMemoText("implant", { toothFdi: 36 });
		assert.ok(dispatchMemo.includes("установки имплантата"));
	});
});
