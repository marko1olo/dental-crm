import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { renderForm043Diary, type SoapNoteStructure } from "../soapDiaryRenderer.js";

function buildBaseSoap(
	overrides?: Partial<Omit<SoapNoteStructure, "form043Text">>,
): Omit<SoapNoteStructure, "form043Text"> {
	return {
		specialty: "therapy",
		toothNumber: 36,
		subjective: {
			complaints: [],
			anamnesis: "",
		},
		objective: {
			rawObjectiveText: "",
		},
		assessment: {
			icd10Code: "K02.1",
			diagnosisTitleRu: "Кариес дентина",
			toothNumber: 36,
			isToothSpecific: true,
			validationStatus: "valid",
		},
		plan: {
			procedures: ["Препарирование и пломбирование"],
			materials: [],
			homeCareRecommendations: [],
		},
		...overrides,
	};
}

describe("soapDiaryRenderer (Batch83: no fabricated clinical/allergy defaults)", () => {
	it("1. renders em-dash instead of fabricated allergy, complaint, or mucosa presumptions when empty", () => {
		const rendered = renderForm043Diary(buildBaseSoap());
		assert.match(rendered, /• Жалобы: —/);
		assert.match(rendered, /• Анамнез: —/);
		assert.match(rendered, /• Объективный статус: —/);
		assert.equal(rendered.includes("аллергоанамнез спокойный"), false);
		assert.equal(rendered.includes("Без особенностей"), false);
		assert.equal(rendered.includes("Активных жалоб не предъявляет"), false);
		assert.equal(rendered.includes("Слизистая оболочка бледно-розовая"), false);
	});

	it("2. treats whitespace-only anamnesis, complaints, and rawObjectiveText as empty", () => {
		const rendered = renderForm043Diary(
			buildBaseSoap({
				subjective: { complaints: ["   ", ""], anamnesis: "  \t  " },
				objective: { rawObjectiveText: "   " },
			}),
		);
		assert.match(rendered, /• Жалобы: —/);
		assert.match(rendered, /• Анамнез: —/);
		assert.match(rendered, /• Объективный статус: —/);
		assert.equal(rendered.includes("аллергоанамнез спокойный"), false);
	});

	it("3. preserves explicit doctor-entered complaints, anamnesis, and objective exam verbatim", () => {
		const rendered = renderForm043Diary(
			buildBaseSoap({
				subjective: {
					complaints: ["Боль от холодного", "Застревание пищи"],
					anamnesis: "Аллергия на новокаин в анамнезе со слов пациента",
				},
				objective: {
					rawObjectiveText: "На жевательной поверхности зуба 36 кариозная полость",
					percussion: "negative",
					coldTest: "positive",
				},
			}),
		);
		assert.match(rendered, /• Жалобы: Боль от холодного; Застревание пищи/);
		assert.match(rendered, /• Анамнез: Аллергия на новокаин в анамнезе со слов пациента/);
		assert.match(rendered, /• Объективный статус: На жевательной поверхности зуба 36 кариозная полость/);
		assert.match(rendered, /• Перкуссия: безболезненная \(-\)/);
		assert.match(rendered, /• Холодовая проба: кратковременная реакция \(\+\)/);
	});

	it("4. omits fabricated 1.7 ml volume and technique when anesthesia drug is given alone", () => {
		const bare = renderForm043Diary(
			buildBaseSoap({
				plan: {
					anesthesia: { drug: "Артикаин" },
					procedures: [],
					materials: [],
					homeCareRecommendations: [],
				},
			}),
		);
		assert.ok(bare.includes("• Анестезия: Артикаин"));
		assert.equal(bare.includes("1.7 мл"), false);
		assert.equal(bare.includes("инфильтрационная"), false);

		const explicit = renderForm043Diary(
			buildBaseSoap({
				plan: {
					anesthesia: { drug: "Артикаин", technique: "проводниковая", volumeMl: 3.4 },
					procedures: [],
					materials: [],
					homeCareRecommendations: [],
				},
			}),
		);
		assert.ok(explicit.includes("• Анестезия: проводниковая (Артикаин, 3.4 мл)"));
	});
});
