import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { resolveOrthopedicVisitType } from "../../services/treatmentConsumables/bundleWriteoffService.js";
import { getOrthopedicsVisitDefinitions } from "../../services/treatmentConsumables/bundleWriteoff/orthopedicsBundlePresets.js";
import { getVisitBundleDefinitions, VISIT_BUNDLE_NAMES } from "../../services/treatmentConsumables/bundleWriteoff/visitBundlePresets.js";
import { getShiftBundleDefinitions } from "../../services/treatmentConsumables/bundleWriteoff/shiftBundlePresets.js";
import { buildSurgeryMaterials } from "../../services/treatmentConsumables/surgeryWriteoff/surgeryMaterialBuilder.js";

describe("surgeryMaterialBuilder — Precision Graft & Membrane Deduction", () => {
	it("does NOT deduct barrier membrane when membrane is 'none' or 'Без мембраны'", () => {
		const materials = buildSurgeryMaterials({
			category: "sinus_gbr",
			graft: "Bio-Oss 0.5г",
			membrane: "none",
		});

		const membrane = materials.find((m) => m.category === "Костная пластика" && (m.patterns ?? []).includes("bio-gide"));
		assert.equal(membrane, undefined, "Barrier membrane must NOT be deducted when membrane is 'none'");

		const graft = materials.find((m) => m.defaultName.includes("Остеопластический костный материал"));
		assert.ok(graft, "Base bone graft should be present");
	});

	it("does NOT deduct membrane for closed sinus lift when membrane is not specified", () => {
		const materials = buildSurgeryMaterials({
			category: "sinus_gbr",
			protocolId: "surgery_sinus_lift_closed",
			graft: "Bio-Oss 0.5г",
		});

		const membrane = materials.find((m) => m.defaultName.includes("Мембрана"));
		assert.equal(membrane, undefined, "Membrane should not be deducted for closed sinus lift by default");
	});

	it("deducts xenograft granules when graft is 'Cerabone 0.5 г'", () => {
		const materials = buildSurgeryMaterials({
			category: "sinus_gbr",
			graft: "Cerabone 0.5 г (Ксенографт)",
			membrane: "Bio-Gide 25x25 мм",
		});

		const xenograft = materials.find((m) => m.defaultName.includes("ксеногенный гранулят"));
		assert.ok(xenograft, "Xenograft must be deducted");
		assert.equal(xenograft?.defaultCost, "7800.00");

		const baseGraft = materials.find((m) => m.defaultName.includes("Остеопластический костный материал"));
		assert.equal(baseGraft, undefined, "Base graft must NOT be deducted when xenograft is chosen");
	});

	it("deducts allograft when graft is 'Костный аллографт' or 'Аллогенный костный матрикс' without misrouting to xenograft", () => {
		const materials = buildSurgeryMaterials({
			category: "sinus_gbr",
			graft: "Костный аллографт 0.5 см³",
			membrane: "Без мембраны",
		});

		const allograft = materials.find((m) => m.defaultName.includes("Костный аллографт"));
		assert.ok(allograft, "Allograft must be deducted");
		assert.equal(allograft?.defaultCost, "8900.00");

		const xenograft = materials.find((m) => m.defaultName.includes("ксеногенный гранулят"));
		assert.equal(xenograft, undefined, "Allograft must NOT misroute to xenograft");

		const membrane = materials.find((m) => m.defaultName.includes("Мембрана"));
		assert.equal(membrane, undefined, "Membrane must NOT be deducted when 'Без мембраны'");

		const allogenic = buildSurgeryMaterials({
			category: "sinus_gbr",
			graft: "Аллогенный костный матрикс",
			membrane: "none",
		});
		assert.equal(
			allogenic.find((m) => m.defaultName.includes("Костный аллографт"))?.defaultCost,
			"8900.00",
		);
	});

	it("deducts bone scraper when graft is 'Аутокость'", () => {
		const materials = buildSurgeryMaterials({
			category: "sinus_gbr",
			graft: "Аутокость (костный скребок)",
			membrane: "none",
		});

		const scraper = materials.find((m) => m.defaultName.includes("костный скребок"));
		assert.equal(scraper?.category, "Хирургические инструменты");
		assert.equal(scraper?.qty, 1);
		assert.equal(scraper?.defaultCost, "3200.00");
	});

	it("deducts pericardial and PTFE membranes by generic clinical synonyms and keeps fallback for arbitrary user strings", () => {
		const materials = buildSurgeryMaterials({
			category: "sinus_gbr",
			graft: "Остеопластический костный материал 0.5 г",
			membrane: "Перикардиальная мембрана 15×20 мм",
			hasPins: true,
		});

		const pericardial = materials.find((m) => m.defaultName.includes("перикардиальная"));
		assert.ok(pericardial, "Pericardial membrane must be deducted");
		assert.equal(pericardial?.defaultCost, "11200.00");

		const pins = materials.find((m) => m.defaultName.includes("Пины титановые"));
		assert.ok(pins, "Pins should be present when hasPins is true");

		const ptfe = buildSurgeryMaterials({
			category: "sinus_gbr",
			graft: "Ксеногенный гранулят 0.5 г",
			membrane: "Мембрана ПТФЭ нерезорбируемая",
		});
		assert.equal(
			ptfe.find((m) => m.defaultName.includes("PTFE"))?.defaultCost,
			"9500.00",
		);

		const customUserStrings = buildSurgeryMaterials({
			category: "sinus_gbr",
			graft: "Пользовательский материал 0.5 г",
			membrane: "Пользовательская мембрана",
		});
		assert.equal(
			customUserStrings.find((m) => m.defaultName.includes("Остеопластический костный материал"))?.defaultCost,
			"12500.00",
		);
		assert.equal(
			customUserStrings.find((m) => m.defaultName.includes("Мембрана коллагеновая резорбируемая"))?.defaultCost,
			"14500.00",
		);

		const genericBoneAndMembrane = buildSurgeryMaterials({
			category: "sinus_gbr",
			graft: "Костнозамещающий материал 0.5 г",
			membrane: "Мембрана коллагеновая 20×30 мм",
		});
		assert.equal(
			genericBoneAndMembrane.find((m) => m.defaultName.includes("Остеопластический костный материал"))?.defaultCost,
			"12500.00",
		);
		assert.equal(
			genericBoneAndMembrane.find((m) => m.defaultName.includes("Мембрана коллагеновая резорбируемая"))?.defaultCost,
			"14500.00",
		);

		const ptfeShort = buildSurgeryMaterials({
			category: "sinus_gbr",
			graft: "Ксенографт 0.5 г",
			membrane: "PTFE мембрана",
		});
		assert.equal(
			ptfeShort.find((m) => m.defaultName.includes("PTFE"))?.defaultCost,
			"9500.00",
		);

		// Negatives: soft tissue / mucosa descriptions without graft/membrane options must NOT falsely deduct graft or membrane
		const softTissueNegative = buildSurgeryMaterials({
			category: "extraction",
			protocolId: "костная пластика альвеолярного отростка",
			hemostatics: ["мембрана слизистая", "шовный материал", "пластика мягких тканей"],
		});
		assert.equal(
			softTissueNegative.find((m) => m.category === "Костная пластика"),
			undefined,
			"Non-graft extraction/soft-tissue procedure must NOT deduct bone graft or barrier membrane",
		);
		assert.equal(
			softTissueNegative.find((m) => m.defaultName.includes("Мембрана")),
			undefined,
			"'мембрана слизистая' in hemostatics must NOT deduct barrier membrane",
		);

		const mucosalMembraneNegative = buildSurgeryMaterials({
			category: "sinus_gbr",
			graft: "Ксенографт 0.5 г",
			membrane: "мембрана слизистая",
		});
		assert.equal(
			mucosalMembraneNegative.find((m) => m.defaultName.includes("перикардиальная")),
			undefined,
			"'мембрана слизистая' must NOT match pericardial membrane",
		);
		assert.equal(
			mucosalMembraneNegative.find((m) => m.defaultName.includes("PTFE")),
			undefined,
			"'мембрана слизистая' must NOT match PTFE membrane",
		);
	});

	it("deducts polypropylene 6-0 suture and blade #15C for mucogingival perio surgery (CTG)", () => {
		const materials = buildSurgeryMaterials({
			category: "perio_surgery",
			protocolId: "surgery_mucogingival_ctg",
			sutureMaterial: "Полипропилен 6-0",
		});

		const suture = materials.find((m) => m.defaultName.includes("полипропилен 6-0"));
		assert.equal(suture?.category, "Шовный материал");
		assert.equal(suture?.defaultCost, "450.00");

		const blade = materials.find((m) => m.defaultName.includes("#15C"));
		assert.equal(blade?.category, "Хирургические инструменты");
		assert.equal(blade?.defaultCost, "150.00");
	});

	it("deducts rubber drainage strip for emergency periostotomy", () => {
		const materials = buildSurgeryMaterials({
			category: "emergency",
			protocolId: "surgery_periostotomy",
		});

		const drainage = materials.find((m) => m.defaultName.includes("Резиновый ленточный выпускник"));
		assert.equal(drainage?.category, "Хирургические материалы");
		assert.equal(drainage?.qty, 1);
		assert.equal(drainage?.defaultCost, "90.00");
	});

	it("does NOT deduct sutures or antiseptic socket dressing for simple forceps extraction with tampons", () => {
		const materials = buildSurgeryMaterials({
			category: "extraction",
			protocolId: "surgery_extraction_simple",
			hemostatics: ["tampon"],
		});

		const suture = materials.find((m) => m.category === "Шовный материал");
		assert.equal(suture, undefined, "Simple extraction without suture options must NOT deduct suture");

		const dressing = materials.find((m) => m.defaultName.includes("Антисептический компресс"));
		assert.equal(dressing, undefined, "Tampon hemostasis must NOT deduct antiseptic socket dressing");

		const tampon = materials.find((m) => m.defaultName.includes("Марлевые тампоны"));
		assert.ok(tampon, "Sterile tampons must be deducted");
	});

	it("deducts collagen cone and sutures for socket preservation", () => {
		const materials = buildSurgeryMaterials({
			category: "extraction",
			protocolId: "surgery_socket_preservation",
		});

		const cone = materials.find((m) => m.defaultName.includes("Коллагеновый конус"));
		assert.ok(cone, "Collagen cone must be deducted for socket preservation");
		assert.equal(cone?.defaultCost, "1600.00");

		const suture = materials.find((m) => m.category === "Шовный материал");
		assert.ok(suture, "Suture must be deducted for socket preservation");
	});

	it("deducts antiseptic dressing for alveolitis curettage", () => {
		const materials = buildSurgeryMaterials({
			category: "emergency",
			protocolId: "surgery_alveolitis_curettage",
		});

		const dressing = materials.find((m) => m.defaultName.includes("Антисептический компресс для лунки"));
		assert.ok(dressing, "Antiseptic socket dressing must be deducted for alveolitis curettage");
		assert.equal(dressing?.defaultCost, "280.00");
	});

	it("uses generic implant default name when implantBrand is omitted", () => {
		const materials = buildSurgeryMaterials({
			category: "implant",
		});
		const implant = materials.find((m) => m.category === "Имплантология" && m.defaultName.includes("имплантат"));
		assert.ok(implant);
		assert.equal(implant?.defaultName, "Дентальный имплантат титановый");
	});

	it("guards against false substring matches in surgery hemostatics and protocol IDs", () => {
		const extractionFalseSubstrings = buildSurgeryMaterials({
			category: "extraction",
			protocolId: "surgery_extraction_simple",
			hemostatics: ["silicone", "дешевый тампон", "распаста"],
		});
		assert.equal(
			extractionFalseSubstrings.find((m) => m.defaultName.includes("Коллагеновый конус")),
			undefined,
			"'silicone' must NOT match 'cone'",
		);
		assert.equal(
			extractionFalseSubstrings.find((m) => m.category === "Шовный материал"),
			undefined,
			"'дешевый' must NOT match 'шов'",
		);
		assert.equal(
			extractionFalseSubstrings.find((m) => m.defaultName.includes("Антисептический компресс")),
			undefined,
			"'распаста' must NOT match 'паста'",
		);
		assert.ok(
			extractionFalseSubstrings.find((m) => m.defaultName.includes("Марлевые тампоны")),
			"Real word 'тампон' must still match",
		);

		const perioFalseCafe = buildSurgeryMaterials({
			category: "perio_surgery",
			protocolId: "surgery_cafe_demo",
		});
		assert.equal(
			perioFalseCafe.find((m) => m.defaultName.includes("#15C")),
			undefined,
			"'cafe' must NOT match 'caf' token",
		);
	});

	it("resolveOrthopedicVisitType uses token boundaries instead of naive includes", () => {
		assert.equal(resolveOrthopedicVisitType("ortho_template_prep"), "orthopedics_prep");
		assert.equal(resolveOrthopedicVisitType("ortho_attempt_01"), "orthopedics_prep");
		assert.equal(resolveOrthopedicVisitType("ortho_scanner_check"), "orthopedics_prep");
		assert.equal(resolveOrthopedicVisitType("ortho_placement_prep"), "orthopedics_prep");
		assert.equal(resolveOrthopedicVisitType("ortho_temp_crown"), "orthopedics_temporary");
		assert.equal(resolveOrthopedicVisitType("ortho_impression_silicone"), "orthopedics_impression");
		assert.equal(resolveOrthopedicVisitType("ortho_scan_arch"), "orthopedics_impression");
		assert.equal(resolveOrthopedicVisitType("ortho_cement_crown"), "orthopedics_cementation");
	});

	it("orthopedics, visit and shift presets contain zero commercial brand names", () => {
		const brandRe = /Ultrapak|Express XT|Luxatemp|Protemp|Temp-Bond|Elite HD|Hydrogum|Futar|Sof-Lex|RelyX|Panavia|Fuji|Monobond|CoJet|Liquid Strip|Oxyguard|OptraGate|Cleanic|Detartrine|Bifluorid|Fluor Protector|PROPHYflex|Prolene|Vicryl|Викрил|Пролен/i;
		const orthoTypes = ["orthopedics_prep", "orthopedics_impression", "orthopedics_temporary", "orthopedics_cementation"] as const;
		for (const t of orthoTypes) {
			for (const item of getOrthopedicsVisitDefinitions(t)) {
				assert.equal(brandRe.test(item.defaultName), false, `Brand leaked in ${t}: ${item.defaultName}`);
			}
			assert.equal(brandRe.test(VISIT_BUNDLE_NAMES[t]), false, `Brand leaked in VISIT_BUNDLE_NAMES.${t}`);
		}
		for (const t of ["therapy", "surgery", "implant", "sinus_gbr", "hygiene"] as const) {
			for (const item of getVisitBundleDefinitions(t)) {
				assert.equal(brandRe.test(item.defaultName), false, `Brand leaked in visit preset ${t}: ${item.defaultName}`);
			}
		}
		for (const t of ["therapy", "orthopedics", "surgery"] as const) {
			for (const item of getShiftBundleDefinitions(t)) {
				assert.equal(brandRe.test(item.defaultName), false, `Brand leaked in shift preset ${t}: ${item.defaultName}`);
			}
		}
	});
});
