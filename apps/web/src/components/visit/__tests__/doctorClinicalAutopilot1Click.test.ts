import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
	AUTOPILOT_CARIES_K021,
	AUTOPILOT_PULPITIS_K040,
	AUTOPILOT_HYGIENE_AIRFLOW,
	AUTOPILOT_EXTRACTION_K045,
	AUTOPILOT_NORM_HEALTHY,
	DOCTOR_1CLICK_AUTOPILOT_PRESETS,
	DOCTOR_AUTOPILOT_PRESETS_MAP,
	build1ClickCariesPreset,
	build1ClickPulpitisPreset,
	build1ClickHygienePreset,
	build1ClickExtractionPreset,
	build1ClickNormPreset,
	apply1ClickClinicalAutopilot,
	CLINICAL_SOAP_PRESETS,
} from "../clinicalSoapPresets";

describe("Doctor Clinical Autopilot 1-Click Protocol Invariants (Mandate 8e, 8n, Order 804n, Order 1051n)", () => {
	describe("1. Complete Catalog of 1-Click Autopilot Presets", () => {
		it("provides all core presets in DOCTOR_1CLICK_AUTOPILOT_PRESETS", () => {
			assert.ok(DOCTOR_1CLICK_AUTOPILOT_PRESETS.length >= 5);
			const ids = DOCTOR_1CLICK_AUTOPILOT_PRESETS.map((p) => p.id);
			for (const expectedId of [
				"autopilot_caries_k021",
				"autopilot_pulpitis_k040",
				"autopilot_hygiene_airflow",
				"autopilot_extraction_k045",
				"autopilot_norm_healthy",
			]) {
				assert.ok(ids.includes(expectedId), `Must include ${expectedId}`);
			}
		});

		it("maps preset IDs and legacy aliases correctly in DOCTOR_AUTOPILOT_PRESETS_MAP", () => {
			assert.equal(DOCTOR_AUTOPILOT_PRESETS_MAP.autopilot_caries_k021?.icd10, "K02.1");
			assert.equal(DOCTOR_AUTOPILOT_PRESETS_MAP.caries_k021?.id, "autopilot_caries_k021");
			assert.equal(DOCTOR_AUTOPILOT_PRESETS_MAP.caries_medium?.id, "autopilot_caries_k021");

			assert.equal(DOCTOR_AUTOPILOT_PRESETS_MAP.autopilot_pulpitis_k040?.icd10, "K04.0");
			assert.equal(DOCTOR_AUTOPILOT_PRESETS_MAP.pulpitis_k040?.id, "autopilot_pulpitis_k040");
			assert.equal(DOCTOR_AUTOPILOT_PRESETS_MAP.pulpitis_acute?.id, "autopilot_pulpitis_k040");

			assert.equal(DOCTOR_AUTOPILOT_PRESETS_MAP.autopilot_hygiene_airflow?.icd10, "K03.6");
			assert.equal(DOCTOR_AUTOPILOT_PRESETS_MAP.hygiene_airflow?.id, "autopilot_hygiene_airflow");
			assert.equal(DOCTOR_AUTOPILOT_PRESETS_MAP.hygiene_complex?.id, "autopilot_hygiene_airflow");

			assert.equal(DOCTOR_AUTOPILOT_PRESETS_MAP.autopilot_extraction_k045?.icd10, "K04.5");
			assert.equal(DOCTOR_AUTOPILOT_PRESETS_MAP.extraction_k045?.id, "autopilot_extraction_k045");
			assert.equal(DOCTOR_AUTOPILOT_PRESETS_MAP.surgery_extraction_simple?.id, "autopilot_extraction_k011");

			assert.equal(DOCTOR_AUTOPILOT_PRESETS_MAP.autopilot_norm_healthy?.icd10, "Z01.2");
			assert.equal(DOCTOR_AUTOPILOT_PRESETS_MAP.norm_healthy?.id, "autopilot_norm_healthy");
		});

		it("enforces zero cartoon emojis across all preset titles and badges (Mandate 8d pt 7)", () => {
			const emojiRegex = /[\u{1F300}-\u{1F9FF}\u{2600}-\u{26FF}\u{2700}-\u{27BF}]/u;
			for (const preset of DOCTOR_1CLICK_AUTOPILOT_PRESETS) {
				assert.strictEqual(
					emojiRegex.test(preset.title),
					false,
					`Preset ${preset.id} title contains cartoon emoji`,
				);
				assert.strictEqual(
					emojiRegex.test(preset.shortBadge),
					false,
					`Preset ${preset.id} badge contains cartoon emoji`,
				);
				assert.strictEqual(
					emojiRegex.test(preset.treatmentDescription),
					false,
					`Preset ${preset.id} treatmentDescription contains cartoon emoji`,
				);
			}
		});
	});

	describe("2. Preset 1: «Кариес (K02.1)»", () => {
		it("contains complete clinical data per Order 804n, 1051n and Star guidelines", () => {
			assert.equal(AUTOPILOT_CARIES_K021.icd10, "K02.1");
			assert.equal(AUTOPILOT_CARIES_K021.surfaces, "O/MOD");
			assert.equal(AUTOPILOT_CARIES_K021.is1ClickAutopilot, true);

			// Probing, percussion, cold test
			assert.ok(AUTOPILOT_CARIES_K021.statusLocalis.includes("Зондирование"));
			assert.ok(AUTOPILOT_CARIES_K021.statusLocalis.includes("Перкуссия безболезненна"));
			assert.ok(AUTOPILOT_CARIES_K021.statusLocalis.includes("Холодовая проба"));

			// Anesthesia: Articaine 1:200 000 1.7 ml
			assert.equal(AUTOPILOT_CARIES_K021.anesthetic?.drugKey, "ultracain_ds");
			assert.equal(AUTOPILOT_CARIES_K021.anesthetic?.volumeMl, 1.7);
			assert.ok(AUTOPILOT_CARIES_K021.anesthetic?.drugName.includes("1:200 000"));

			// Generic clinical material classes (no commercial brands)
			const desc = AUTOPILOT_CARIES_K021.treatmentDescription;
			assert.ok(desc.includes("стеклоиономерный цемент"));
			assert.ok(desc.includes("наногибридным фотополимерным композитом"));
			assert.ok(desc.includes("силиконовыми полирами") && desc.includes("полировочной пастой"));

			// Statutory Order 804n Code A16.07.002.010
			assert.equal(AUTOPILOT_CARIES_K021.service804n?.code804n, "A16.07.002.010");
			assert.ok(AUTOPILOT_CARIES_K021.service804n?.title.includes("II, III класса"));

			// IDS (Informed Consent)
			assert.ok(
				AUTOPILOT_CARIES_K021.informedConsent?.includes("ИДС") ||
					AUTOPILOT_CARIES_K021.informedConsent?.includes("1051н"),
			);
			assert.ok(
				AUTOPILOT_CARIES_K021.anamnesis.includes("ИДС") ||
					AUTOPILOT_CARIES_K021.anamnesis.includes("1051н"),
			);

			// Material BOM deductions use generic classes
			const materials = AUTOPILOT_CARIES_K021.materialsToDeduct ?? [];
			assert.ok(materials.some((m) => m.name.includes("наногибридный")));
			assert.ok(materials.some((m) => m.name.includes("стеклоиономерная")));
			assert.ok(materials.some((m) => m.name.includes("Адгезивная система")));
			assert.ok(materials.some((m) => m.name.includes("Полировочные головки")));
		});

		it("supports dynamic customization of tooth and surfaces via build1ClickCariesPreset", () => {
			const custom = build1ClickCariesPreset(25, "MOD");
			assert.equal(custom.defaultTooth, 25);
			assert.equal(custom.surfaces, "MOD");
			assert.ok(custom.statusLocalis.startsWith("Зуб 25: "));
			assert.ok(custom.statusLocalis.includes("поверхностях MOD"));
			assert.ok(custom.service804n?.title.includes("(поверхности MOD) (Зуб 25)"));
		});
	});

	describe("3. Preset 2: «Пульпит / Эндодонтия (K04.0)»", () => {
		it("verifies Ni-Ti files, NaOCl 3%, EDTA 17%, calcium hydroxide without brands", () => {
			assert.equal(AUTOPILOT_PULPITIS_K040.icd10, "K04.0");
			const desc = AUTOPILOT_PULPITIS_K040.treatmentDescription;

			assert.ok(desc.includes("Ni-Ti файлами"));
			assert.ok(desc.includes("NaOCl 3%") && desc.includes("ЭДТА 17%"));
			assert.ok(desc.includes("гидроксида кальция"));

			// 804n statutory codes: mechanical/medicament canal prep + temporary filling
			assert.equal(AUTOPILOT_PULPITIS_K040.service804n?.code804n, "A16.07.030.001");
			assert.ok(
				AUTOPILOT_PULPITIS_K040.additionalServices804n?.some(
					(s) => s.code804n === "A16.07.030.003",
				),
			);
			assert.equal(
				AUTOPILOT_PULPITIS_K040.additionalServices804n?.some(
					(s) => s.code804n === "A16.07.008.002",
				),
				false,
			);

			// Material deduction
			const materials = AUTOPILOT_PULPITIS_K040.materialsToDeduct ?? [];
			assert.ok(materials.some((m) => m.name.includes("гидроксида кальция")));
			assert.ok(materials.some((m) => m.name.includes("NaOCl 3%")));
			assert.ok(materials.some((m) => m.name.includes("ЭДТА 17%")));
			assert.ok(materials.some((m) => m.name.includes("Ni-Ti файл")));
		});
	});

	describe("4. Preset 3: «Профгигиена / УЗ-скейлинг и полировка глицином»", () => {
		it("verifies ultrasonic scaling, glycine air polishing, low-abrasion paste, and fluoride varnish without brands", () => {
			assert.equal(AUTOPILOT_HYGIENE_AIRFLOW.icd10, "K03.6");
			const desc = AUTOPILOT_HYGIENE_AIRFLOW.treatmentDescription.toLowerCase();

			// Ultrasonic scaling
			assert.ok(desc.includes("ультразвуковой скейлинг"));

			// Glycine air-abrasive polishing
			assert.ok(desc.includes("воздушно-абразивная") && desc.includes("глицина"));

			// Low-abrasion polishing paste
			assert.ok(desc.includes("полировочной пастой"));

			// Fluoride varnish 5% NaF
			assert.ok(desc.includes("фторлака") && desc.includes("5% naf"));

			// 804n statutory code A16.07.051
			assert.equal(AUTOPILOT_HYGIENE_AIRFLOW.service804n?.code804n, "A16.07.051");

			// Materials
			const materials = AUTOPILOT_HYGIENE_AIRFLOW.materialsToDeduct ?? [];
			assert.ok(materials.some((m) => m.name.toLowerCase().includes("глициновый порошок")));
			assert.ok(materials.some((m) => m.name.toLowerCase().includes("полировочная паста")));
			assert.ok(materials.some((m) => m.name.toLowerCase().includes("фторлак")));
		});
	});

	describe("5. Preset 4: «Удаление зуба (K04.5)»", () => {
		it("verifies anesthesia, elevator, forceps, collagen sponge hemostasis, post-op memo", () => {
			assert.equal(AUTOPILOT_EXTRACTION_K045.icd10, "K04.5");
			const desc = AUTOPILOT_EXTRACTION_K045.treatmentDescription;

			// Infiltration / conduction anesthesia
			assert.ok(desc.includes("проводниковая") && desc.includes("анестезия"));

			// Elevator & Forceps
			assert.ok(desc.includes("элеватор"));
			assert.ok(desc.includes("щипцы") || desc.includes("щипцов"));

			// Generic collagen hemostatic sponge
			assert.ok(desc.includes("коллагеновая губка"));

			// Post-op care memo
			assert.ok(AUTOPILOT_EXTRACTION_K045.postOpMemo);
			assert.ok(AUTOPILOT_EXTRACTION_K045.postOpMemo?.includes("Памятка по уходу"));

			// 804n statutory code A16.07.001.002 (permanent tooth extraction, not deciduous .001)
			assert.equal(AUTOPILOT_EXTRACTION_K045.service804n?.code804n, "A16.07.001.002");
			assert.notEqual(AUTOPILOT_EXTRACTION_K045.service804n?.code804n, "A16.07.001.001");

			// Materials
			const materials = AUTOPILOT_EXTRACTION_K045.materialsToDeduct ?? [];
			assert.ok(materials.some((m) => m.name.includes("коллагеновая губка")));
			assert.ok(materials.some((m) => m.category === "suture"));
		});
	});

	describe("6. Preset 5: «1-клик Физиологическая норма (Z01.2)»", () => {
		it("provides full Form 043/u somatic norm where doctor only touches pathologies", () => {
			assert.equal(AUTOPILOT_NORM_HEALTHY.icd10, "Z01.2");
			assert.ok(AUTOPILOT_NORM_HEALTHY.anamnesis.includes("Соматически здоров"));
			assert.ok(AUTOPILOT_NORM_HEALTHY.statusLocalis.includes("Слизистая оболочка"));
			assert.ok(AUTOPILOT_NORM_HEALTHY.statusLocalis.includes("бледно-розового цвета"));
			assert.ok(AUTOPILOT_NORM_HEALTHY.statusLocalis.includes("ВНЧС"));
		});
	});

	describe("7. Execution Engine: apply1ClickClinicalAutopilot", () => {
		it("executes clean_replace mode properly and formats diary state", () => {
			const res = apply1ClickClinicalAutopilot("autopilot_caries_k021", {
				toothNumber: 36,
				surfaces: "MOD",
				mode: "clean_replace",
			});

			assert.equal(res.toothNumber, 36);
			assert.equal(res.diary.diagnosisTooth, "36");
			assert.equal(res.diary.diagnosisIcd10, "K02.1");
			assert.ok(res.diary.statusLocalis.includes("Зуб 36: "));
			assert.ok(res.diary.statusLocalis.includes("поверхностях MOD"));

			// Treatment description includes IDS, anesthesia, description, 804n bill, materials, recommendations
			assert.ok(res.diary.treatmentDescription.includes("[ИДС]:"));
			assert.ok(res.diary.treatmentDescription.toLowerCase().includes("артикаин 4% с эпинефрином 1:200 000"));
			assert.ok(res.diary.treatmentDescription.includes("A16.07.002.010"));
			assert.ok(res.diary.treatmentDescription.includes("Списание со склада"));
			assert.ok(res.diary.treatmentDescription.includes("[Рекомендации]:"));
		});

		it("executes smart_append mode properly without overwriting existing diary data", () => {
			const existingDiary = {
				anamnesis: "Пациент ранее жаловался на чувствительность десен.",
				statusLocalis: "Зуб 11 интактен.",
				diagnosisIcd10: "K00.0",
				diagnosisTooth: "11",
				treatmentDescription: "Проведена консультация.",
				complications: "Нет",
				comorbidities: "Сахарный диабет 2 типа",
			};

			const res = apply1ClickClinicalAutopilot("autopilot_pulpitis_k040", {
				toothNumber: 46,
				currentDiary: existingDiary,
				mode: "smart_append",
			});

			assert.ok(res.diary.anamnesis.includes("Пациент ранее жаловался"));
			assert.ok(res.diary.anamnesis.includes("острые приступообразные"));
			assert.ok(res.diary.statusLocalis.includes("Зуб 11 интактен."));
			assert.ok(res.diary.statusLocalis.includes("Зуб 46: "));
			assert.ok(res.diary.treatmentDescription.includes("Проведена консультация."));
			assert.ok(res.diary.treatmentDescription.includes("машинными Ni-Ti файлами"));
			assert.equal(res.diary.comorbidities, "Сахарный диабет 2 типа");
		});

		it("returns correct warehouse BOM materials and 804n service bill line", () => {
			const res = apply1ClickClinicalAutopilot("autopilot_extraction_k045", {
				toothNumber: 48,
			});
			assert.equal(res.service804n?.code804n, "A16.07.001.002");
			assert.notEqual(res.service804n?.code804n, "A16.07.001.001");
			assert.ok(res.materials.length >= 4);
			assert.ok(res.postOpMemo);
		});
	});

	describe("8. Doctor Autonomy & Mandate 8e Compliance", () => {
		it("guarantees caries_medium matches 1-click clinical autopilot specifications", () => {
			const preset = CLINICAL_SOAP_PRESETS.find((p) => p.id === "caries_medium");
			assert.ok(preset);
			assert.ok(preset.treatmentDescription.includes("стеклоиономерный цемент"));
			assert.ok(preset.treatmentDescription.includes("наногибридным композитом"));
			assert.ok(
				preset.service804n?.code804n === "A16.07.002.001" || preset.service804n?.code804n === "A16.07.002.010",
				"Код услуги должен соответствовать восстановлению зуба фотополимером",
			);
		});

		it("guarantees pulpitis_visit1 matches Ni-Ti files, NaOCl 3%, EDTA 17%, calcium hydroxide", () => {
			const preset = CLINICAL_SOAP_PRESETS.find((p) => p.id === "pulpitis_visit1");
			assert.ok(preset);
			assert.ok(preset.treatmentDescription.includes("(Ni-Ti) файлами"));
			assert.ok(preset.treatmentDescription.includes("NaOCl 3%"));
			assert.ok(preset.treatmentDescription.includes("гидроксида кальция"));
		});

		it("guarantees surgery_extraction_simple matches extraction mandate", () => {
			const preset = CLINICAL_SOAP_PRESETS.find((p) => p.id === "surgery_extraction_simple");
			assert.ok(preset);
			assert.ok(preset.treatmentDescription.includes("элеватор"));
			assert.ok(preset.treatmentDescription.includes("коллагеновой губки"));
			assert.equal(preset.service804n?.code804n, "A16.07.001.002");
			assert.notEqual(preset.service804n?.code804n, "A16.07.001.001");
		});

		it("guarantees hygiene_complex matches hygiene mandate without trade brands", () => {
			const preset = CLINICAL_SOAP_PRESETS.find((p) => p.id === "hygiene_complex");
			assert.ok(preset);
			assert.ok(preset.treatmentDescription.includes("Ультразвуковой скейлинг"));
			assert.ok(preset.treatmentDescription.includes("полировочной пастой"));
			assert.ok(preset.treatmentDescription.toLowerCase().includes("фторлак"));
			assert.equal(preset.service804n?.code804n, "A16.07.051");
		});
	});

	describe("9. Negative Guard: zero commercial brands or Sol. Articaini in AUTOPILOT_* and CANONICAL_SOAP_TEMPLATES", () => {
		it("forbids trade brands and Sol. Articaini across all autopilot presets and canonical templates", async () => {
			const { CANONICAL_SOAP_TEMPLATES } = await import("../presets/canonicalTemplates");
			const { HYGIENE_STATUTORY_PRESETS, HYGIENE_BASELINE_SERVICES } = await import(
				"../../catalog/pricelist/presets/hygienePresets"
			);
			const forbidden = [
				"Vitrebond",
				"Filtek",
				"Estelite",
				"OptiBond",
				"ProTaper",
				"Reciproc",
				"Osstem",
				"Straumann",
				"Bio-Oss",
				"Bio-Gide",
				"Prolene",
				"Викрил",
				"Каласепт",
				"Sol. Articaini",
				"Philips ZOOM",
				"Beyond Polus",
				"Tiefenfluorid",
				"Air-Flow",
				"Piezon",
				"Cleanic",
				"Clinpro",
				"Bifluorid",
				"RelyX",
				"Variolink",
				"Vector Paro",
				"Fissurit",
				"Saforide",
				"Pulpotec",
				"ProRoot",
				"NuSmile",
			];
			const allAutopilot = Object.values(DOCTOR_AUTOPILOT_PRESETS_MAP);
			for (const preset of allAutopilot) {
				const haystack = JSON.stringify(preset);
				for (const brand of forbidden) {
					assert.equal(
						haystack.includes(brand),
						false,
						`Autopilot preset "${preset.id}" must not contain forbidden brand "${brand}"`,
					);
				}
			}
			for (const [key, tpl] of Object.entries(CANONICAL_SOAP_TEMPLATES)) {
				const haystack = JSON.stringify(tpl);
				for (const brand of forbidden) {
					assert.equal(
						haystack.includes(brand),
						false,
						`Canonical template "${key}" must not contain forbidden brand "${brand}"`,
					);
				}
			}
			const hygieneForbidden = [...forbidden, "Air-Flow", "air-flow", "air flow"];
			for (const svc of [...HYGIENE_STATUTORY_PRESETS, ...HYGIENE_BASELINE_SERVICES]) {
				const haystack = JSON.stringify(svc);
				for (const brand of hygieneForbidden) {
					assert.equal(
						haystack.includes(brand),
						false,
						`Hygiene pricelist preset "${svc.id}" must not contain forbidden brand "${brand}"`,
					);
				}
			}
		});
	});
});
