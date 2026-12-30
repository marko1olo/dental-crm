/**
 * packages/shared/src/__tests__/batch120DentalProtocolsDeBrandAndOrtho804n6G.test.ts
 * Batch120 6G regression suite:
 * - Zero commercial trademarks in doctor-facing DENTAL_PROTOCOLS text while preserving clinical parameters
 * - Fixed Order 804n codes in BRACES_FIXATION_DIAGNOSIS_BUNDLE (A16.07.048*, never removable A16.07.047*)
 * - Day-1 fail-closed pricing invariant for BRACES_FIXATION_DIAGNOSIS_BUNDLE (0 / requiresManualPricing in prod)
 * - Clean search tags vs neutral expanded clinical text for hygiene snippet `гиг`
 */

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
	DENTAL_PROTOCOLS,
	dentalProtocolDefinitionSchema,
	findProtocolsByIcd10,
	findProtocolsByNomenclatura,
	searchProtocols,
} from "../ai/dentalProtocols.js";
import {
	ALL_DIAGNOSIS_BUNDLES,
	BRACES_FIXATION_DIAGNOSIS_BUNDLE,
	createCustomizedBundle,
	getDiagnosisBundleByIcd10,
	getDiagnosisBundleByToothState,
	resolveServicePriceAgainstCatalog,
} from "../clinical/bundles/index.js";
import { DEFAULT_CLINICAL_SNIPPETS } from "../clinical/stenographer/defaultClinicalSnippets.js";
import { ORDER_804N_CODE_RE } from "../pricelist/order804n/order804nCodeValidation.js";

const COMMERCIAL_BRAND_RE =
	/\b(Endo-Z|Start-X|ProTaper|BioRoot|AH Plus|Monobond|Variolink|Osstell|SLActive|Piezon|Airflow|Air-Flow|AirFlow|EDDY|EMS|GBT|Guided Biofilm Therapy|Straumann|Nobel|Estelite|Filtek|Ultracain|Septanest|Dentsply|Satelec|Komet|Kerr|Ivoclar|Voco|Tokuyama|3M|E\.max)\b|SLA\/SLActive/i;

function collectProtocolText(protocol: (typeof DENTAL_PROTOCOLS)[number]): string {
	return [
		protocol.titleRu,
		protocol.indicationRu,
		...protocol.contraindicationsRu,
		protocol.clinicalStandardsBasisRu,
		...protocol.equipmentAndInstruments,
		...protocol.materialsAndMedications,
		...protocol.steps.flatMap((step) => [
			step.phaseNameRu,
			step.actionRu,
			...(step.clinicalParameters?.instruments ?? []),
			...(step.clinicalParameters?.materials ?? []),
			...(step.safetyWarningsRu ?? []),
		]),
		...protocol.criticalSafetyRulesRu,
		...protocol.postOpRecommendationsRu,
	].join("\n");
}

describe("Batch120: Dental protocols de-branding & ortho Order 804n alignment", () => {
	it("1. All doctor-facing DENTAL_PROTOCOLS fields contain zero commercial trademarks and pass Zod schema", () => {
		assert.ok(DENTAL_PROTOCOLS.length >= 6);
		for (const proto of DENTAL_PROTOCOLS) {
			const parsed = dentalProtocolDefinitionSchema.safeParse(proto);
			assert.equal(parsed.success, true, `Schema failed for ${proto.id}: ${parsed.error?.message}`);
			const text = collectProtocolText(proto);
			const match = COMMERCIAL_BRAND_RE.exec(text);
			assert.equal(
				match,
				null,
				`Protocol ${proto.id} leaked trademark "${match?.[0] ?? ""}" in doctor-facing text`,
			);
		}
	});

	it("2. Neutralized protocols preserve exact clinical parameters, doses, and safety warnings", () => {
		const endoPrep = findProtocolsByNomenclatura("A16.07.030")[0];
		assert.ok(endoPrep);
		assert.ok(endoPrep.equipmentAndInstruments.some((s) => s.includes("раскрытия и очистки устьев")));
		const step1 = endoPrep.steps.find((s) => s.stepNumber === 1);
		assert.ok(step1?.actionRu.includes("безопасным торцом"));
		assert.deepEqual(step1?.clinicalParameters?.instruments, [
			"Алмазный бор с безопасным торцом",
			"Ультразвуковая насадка для раскрытия устьев",
		]);
		const step3 = endoPrep.steps.find((s) => s.stepNumber === 3);
		assert.ok(step3?.actionRu.includes("ротационным устьевиком"));
		assert.ok(step3?.actionRu.includes("торк 5.0 Н·см, 300 RPM"));
		assert.ok(step3?.actionRu.includes(".04"));
		assert.ok(step3?.actionRu.includes(".06"));
		assert.ok(step3?.actionRu.includes("искривлённых"));
		const step4 = endoPrep.steps.find((s) => s.stepNumber === 4);
		assert.ok(step4?.actionRu.includes("звуковой (30 сек)"));
		assert.ok(step4?.actionRu.includes("PUI, 3 цикла по 20 сек"));
		assert.equal(step4?.clinicalParameters?.concentrationPercent, 5.25);
		assert.equal(step4?.clinicalParameters?.exposureSeconds, 60);
		assert.ok(step4?.safetyWarningsRu?.some((w) => w.includes("парахлоранилин")));

		const endoObt = findProtocolsByNomenclatura("A16.07.008")[0];
		assert.ok(endoObt);
		assert.ok(endoObt.materialsAndMedications.includes("Биокерамический силер на основе силикатов кальция"));
		assert.ok(endoObt.steps.some((s) => s.actionRu.includes("Tug-back")));

		const veneers = findProtocolsByNomenclatura("A16.07.003")[0];
		assert.ok(veneers);
		assert.ok(veneers.materialsAndMedications.includes("Силановый праймер"));
		assert.ok(veneers.materialsAndMedications.includes("Светоотверждаемый композитный цемент для виниров"));
		assert.ok(veneers.steps.some((s) => s.clinicalParameters?.concentrationPercent === 9.5));
		assert.ok(veneers.steps.some((s) => s.clinicalParameters?.exposureSeconds === 40));

		const implant = findProtocolsByNomenclatura("A16.07.054")[0];
		assert.ok(implant);
		assert.ok(implant.equipmentAndInstruments.some((s) => s.includes("частотно-резонансного анализа") && s.includes("ISQ")));
		assert.equal(collectProtocolText(implant).includes("магнитного резонанса"), false);
		assert.ok(implant.materialsAndMedications.some((s) => s.includes("микрошероховатой гидрофильной поверхностью")));
		assert.ok(implant.steps.some((s) => s.clinicalParameters?.rpm === 800));
		assert.ok(implant.steps.some((s) => s.clinicalParameters?.torqueNcm === 35));
		assert.ok(implant.steps.some((s) => s.safetyWarningsRu?.some((w) => w.includes("47°C"))));

		const hygiene = findProtocolsByIcd10("K05.3")[0];
		assert.ok(hygiene);
		assert.equal(hygiene.titleRu.includes("GBT"), false);
		assert.ok(hygiene.equipmentAndInstruments.some((s) => s.includes("тонкая пьезоэлектрическая насадка")));
		assert.ok(hygiene.equipmentAndInstruments.some((s) => s.includes("Gracey 1/2, 7/8, 11/12, 13/14")));
		assert.ok(hygiene.materialsAndMedications.some((s) => s.includes("14 мкм")));
		const hygStep2 = hygiene.steps.find((s) => s.stepNumber === 2);
		assert.ok(hygStep2?.phaseNameRu.includes("воздушно-абразивная полировка"));
		assert.deepEqual(hygStep2?.clinicalParameters?.instruments, [
			"Насадка для воздушно-абразивной полировки с порошком эритритола 14 мкм",
		]);
		const hygStep3 = hygiene.steps.find((s) => s.stepNumber === 3);
		assert.ok(hygStep3?.actionRu.includes("тонкой пьезоэлектрической насадкой"));
		assert.deepEqual(hygStep3?.clinicalParameters?.instruments, ["Тонкая пьезоэлектрическая насадка"]);
		assert.ok(hygiene.criticalSafetyRulesRu.includes("Обязательное предварительное антисептическое полоскание перед процедурой для снижения бактериального аэрозоля."));
	});

	it("3. searchProtocols matches neutral terms and returns empty for purged trademarks", () => {
		assert.ok(searchProtocols("устьев").some((p) => p.id === "proto-endo-instrumentation-irrigation"));
		assert.ok(searchProtocols("силикатов кальция").some((p) => p.id === "proto-endo-obturation"));
		assert.ok(searchProtocols("силановый праймер").some((p) => p.id === "proto-ortho-veneers-emax"));
		assert.ok(searchProtocols("частотно-резонансного").some((p) => p.id === "proto-surgery-implant-placement"));
		assert.ok(searchProtocols("тонкая пьезоэлектрическая").some((p) => p.id === "proto-perio-gbt-curettage"));
		assert.ok(searchProtocols("эритритол").some((p) => p.id === "proto-perio-gbt-curettage"));

		for (const purgedBrand of [
			"Endo-Z",
			"Start-X",
			"ProTaper",
			"BioRoot",
			"AH Plus",
			"Monobond",
			"Variolink",
			"Osstell",
			"SLActive",
			"Piezon",
			"Airflow",
			"EDDY",
		]) {
			assert.deepEqual(
				searchProtocols(purgedBrand),
				[],
				`Purged trademark "${purgedBrand}" must not remain searchable in DENTAL_PROTOCOLS`,
			);
		}
	});

	it("4. Russian spelling and grammar typos in DENTAL_PROTOCOLS are cleaned", () => {
		const combined = DENTAL_PROTOCOLS.map(collectProtocolText).join("\n");
		for (const typo of [
			"искривленных",
			"неагрессивным кончиком",
			"полинг",
			"предварительная антисептическая полоскание",
			"магнитного резонанса",
			"сверлами",
			"Формирующие сверла",
			"неподвижной пленки",
			"дает пожелтение за счет",
			"биопленк",
			"налета",
			"щетки",
		]) {
			assert.equal(combined.includes(typo), false, `Found unpolished spelling/grammar fragment: "${typo}"`);
		}
	});

	it("5. BRACES_FIXATION_DIAGNOSIS_BUNDLE uses Order 804n A16.07.048* bracket codes and never removable A16.07.047*", () => {
		assert.equal(getDiagnosisBundleByToothState("Orthodontic"), BRACES_FIXATION_DIAGNOSIS_BUNDLE);
		assert.equal(getDiagnosisBundleByIcd10("K07.2"), BRACES_FIXATION_DIAGNOSIS_BUNDLE);
		assert.ok(ALL_DIAGNOSIS_BUNDLES.includes(BRACES_FIXATION_DIAGNOSIS_BUNDLE));

		const byId = new Map(BRACES_FIXATION_DIAGNOSIS_BUNDLE.services.map((s) => [s.id, s]));
		const prep = byId.get("braces_prep");
		const bonding = byId.get("braces_bonding");
		const archwire = byId.get("braces_archwire");
		assert.ok(prep && bonding && archwire);

		assert.equal(prep.serviceCode, "A16.07.048.001");
		assert.equal(bonding.serviceCode, "A16.07.048");
		assert.equal(archwire.serviceCode, "A16.07.048.002");
		assert.ok(bonding.title.includes("несъёмного"));

		const uniqueCodes = new Set<string>();
		let sumKopecks = 0;
		for (const svc of BRACES_FIXATION_DIAGNOSIS_BUNDLE.services) {
			assert.ok(ORDER_804N_CODE_RE.test(svc.serviceCode), `Invalid 804n code: ${svc.serviceCode}`);
			assert.equal(svc.serviceCode.startsWith("A16.07.047"), false, "Braces must not use removable appliance code A16.07.047");
			assert.equal(svc.serviceCode.startsWith("A16.07.048"), true, "Braces bundle services must use parent A16.07.048");
			assert.equal(svc.serviceCode, svc.code804n);
			assert.equal(svc.nomenclatureCode, svc.code804n);
			uniqueCodes.add(svc.serviceCode);
			sumKopecks += svc.defaultPriceKopecks;
			assert.equal(svc.defaultPriceKopecks, svc.defaultPriceRub * 100);
		}
		assert.equal(uniqueCodes.size, BRACES_FIXATION_DIAGNOSIS_BUNDLE.services.length);
		assert.equal(sumKopecks, BRACES_FIXATION_DIAGNOSIS_BUNDLE.defaultTotalPriceKopecks);
		assert.equal(
			BRACES_FIXATION_DIAGNOSIS_BUNDLE.defaultTotalPriceKopecks,
			BRACES_FIXATION_DIAGNOSIS_BUNDLE.defaultTotalPriceRub * 100,
		);
	});

	it("6. BRACES_FIXATION_DIAGNOSIS_BUNDLE fails closed to manual pricing on Day 1 and matches catalog A16.07.048*", () => {
		const day1 = createCustomizedBundle(BRACES_FIXATION_DIAGNOSIS_BUNDLE, {});
		assert.equal(day1.totalKopecks, 0);
		assert.equal(day1.totalRub, 0);
		assert.equal(day1.checkedCount, 3);
		assert.ok(
			day1.items.every(
				(it) => it.fromCatalog === false && it.isDraft === true && it.requiresManualPricing === true && it.priceKopecks === 0,
			),
		);

		const demo = createCustomizedBundle(BRACES_FIXATION_DIAGNOSIS_BUNDLE, { isDemoMode: true });
		assert.equal(demo.totalKopecks, 4500000);
		assert.equal(demo.totalRub, 45000);

		const liveCatalog = [
			{ id: "cat-braces", code: "A16.07.048", title: "Брекет-система (1 челюсть)", priceKopecks: 4200000n, active: true },
		];
		const partial = createCustomizedBundle(BRACES_FIXATION_DIAGNOSIS_BUNDLE, { catalog: liveCatalog });
		assert.equal(partial.totalKopecks, 4200000);
		const bondingItem = partial.items.find((i) => i.serviceId === "braces_bonding");
		const prepItem = partial.items.find((i) => i.serviceId === "braces_prep");
		assert.equal(bondingItem?.fromCatalog, true);
		assert.equal(bondingItem?.priceId, "cat-braces");
		assert.equal(bondingItem?.requiresManualPricing, false);
		assert.equal(prepItem?.fromCatalog, false);
		assert.equal(prepItem?.requiresManualPricing, true);
		assert.equal(prepItem?.priceKopecks, 0);

		// Ensures old removable code A16.07.047 in a clinic catalog never accidentally matches braces bonding
		const bondingSvc = BRACES_FIXATION_DIAGNOSIS_BUNDLE.services.find((s) => s.id === "braces_bonding");
		assert.ok(bondingSvc);
		const noRemovableLeak = resolveServicePriceAgainstCatalog(bondingSvc, [
			{ id: "cat-plate", code: "A16.07.047", title: "Пластинка съёмная", priceKopecks: 1500000n, active: true },
		]);
		assert.equal(noRemovableLeak.fromCatalog, false);
		assert.equal(noRemovableLeak.priceKopecks, 0);
		assert.equal(noRemovableLeak.requiresManualPricing, true);
	});

	it("7. Hygiene snippet `гиг` keeps search tags for doctor discovery with brand-free expanded text", () => {
		const hygieneSnippet = DEFAULT_CLINICAL_SNIPPETS.find((s) => s.key === "гиг");
		assert.ok(hygieneSnippet);
		assert.ok(hygieneSnippet.tags?.includes("piezon"));
		assert.ok(hygieneSnippet.tags?.includes("air-flow"));
		assert.equal(COMMERCIAL_BRAND_RE.test(hygieneSnippet.text), false);
	});
});
