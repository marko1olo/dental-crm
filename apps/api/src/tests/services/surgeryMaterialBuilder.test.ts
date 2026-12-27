import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { resolveOrthopedicVisitType } from "../../services/treatmentConsumables/bundleWriteoffService.js";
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

	it("deducts allograft when graft is 'SureOss'", () => {
		const materials = buildSurgeryMaterials({
			category: "sinus_gbr",
			graft: "SureOss (Аллографт)",
			membrane: "Без мембраны",
		});

		const allograft = materials.find((m) => m.defaultName.includes("Костный аллографт"));
		assert.ok(allograft, "Allograft must be deducted");
		assert.equal(allograft?.defaultCost, "8900.00");

		const membrane = materials.find((m) => m.defaultName.includes("Мембрана"));
		assert.equal(membrane, undefined, "Membrane must NOT be deducted when 'Без мембраны'");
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

	it("deducts pericardial membrane when selected", () => {
		const materials = buildSurgeryMaterials({
			category: "sinus_gbr",
			graft: "Bio-Oss 0.5г",
			membrane: "Jason мембрана",
			hasPins: true,
		});

		const pericardial = materials.find((m) => m.defaultName.includes("перикардиальная"));
		assert.ok(pericardial, "Pericardial membrane must be deducted");
		assert.equal(pericardial?.defaultCost, "11200.00");

		const pins = materials.find((m) => m.defaultName.includes("Пины титановые"));
		assert.ok(pins, "Pins should be present when hasPins is true");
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
});
