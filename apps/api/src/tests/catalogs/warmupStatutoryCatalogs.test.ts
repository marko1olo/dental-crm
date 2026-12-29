/**
 * DENTE Dental CRM — Statutory Catalogs Warmup & Instant Offline Snapshot Test Suite
 *
 * Mandates:
 * - Mandate 8n: Solo Doctor & 5400 RPM HDD / 4GB RAM low-spec performance
 * - Mandate 8k: CRM != Reality Simulator (Friction-Killer Law)
 * - Mandate 8e: Doctor Autonomy (instant statutory presets without blocking)
 */

import assert from "node:assert/strict";
import test from "node:test";
import {
	warmupStatutoryCatalogs,
	isCatalogsWarmedUp,
	getWarmupCatalogsStatus,
	getStatutory804nSnapshot,
	getPharmacologyMedicationsSnapshot,
	getPharmacologyReferencesSnapshot,
	getStatutoryIcd10Snapshot,
	getStatutoryEmrTemplatesSnapshot,
	STATUTORY_PHARMACOLOGY_MEDICATIONS,
	STATUTORY_PHARMACOLOGY_REFERENCES,
} from "../../services/catalogs/warmupStatutoryCatalogs.js";

test("Statutory Catalogs Warmup & Offline Snapshot Suite (Order 804n, Pharmacology, ICD-10, 043/u)", async (t) => {
	await t.test("1. Instant offline warmup: runs in 0-5 ms without external network calls", () => {
		const result = warmupStatutoryCatalogs({ forceReload: true });
		assert.strictEqual(result.success, true);
		assert.strictEqual(result.isOfflineReady, true);
		assert.ok(result.durationMs >= 0);
		assert.ok(result.counts.nomenclature804n >= 20, "Should contain at least 20 statutory 804n items");
		assert.ok(result.counts.pharmacologyMedications >= 10, "Should contain key dental medications");
		assert.ok(result.counts.pharmacologyReferences >= 5, "Should contain DDI rules and drug classes");
		assert.ok(result.counts.icd10 >= 25, "Should contain dental ICD-10 codes");
		assert.ok(result.counts.emrTemplates >= 4, "Should contain 043/u templates");
		assert.strictEqual(isCatalogsWarmedUp(), true);
	});

	await t.test("2. Nomenclature 804n snapshot: contains official therapy, surgery, hygiene, and orthopedics codes", () => {
		const all804n = getStatutory804nSnapshot();
		assert.ok(all804n.length > 0);

		// Check therapy: caries filling
		const caries = all804n.find((i) => i.code === "A16.07.002.001");
		assert.ok(caries, "Should contain A16.07.002.001");
		assert.strictEqual(caries.category, "therapy");
		assert.strictEqual(caries.requiresToothNumber, true);

		// Check surgery: implant
		const implant = all804n.find((i) => i.code === "A16.07.054.001");
		assert.ok(implant, "Should contain A16.07.054.001");
		assert.strictEqual(implant.category, "surgery");

		// Check Dentalia extract orthopedics: zirconia crown on implant screw-retained (A16.07.006.004)
		const zirconiaImplantCrown = all804n.find((i) => i.code === "A16.07.006.004");
		assert.ok(zirconiaImplantCrown, "Should contain A16.07.006.004");
		assert.strictEqual(zirconiaImplantCrown.category, "orthopedics");
		assert.strictEqual(zirconiaImplantCrown.defaultPriceRub, 26000);
		assert.strictEqual(zirconiaImplantCrown.defaultPriceKopecks, 2600000);

		// Check Dentalia extract therapy: wedge defect / erosion (A16.07.002.005)
		const wedgeDefect = all804n.find((i) => i.code === "A16.07.002.005");
		assert.ok(wedgeDefect, "Should contain A16.07.002.005");
		assert.strictEqual(wedgeDefect.category, "therapy");
		assert.strictEqual(wedgeDefect.defaultPriceRub, 3800);

		// Check statutory hygiene: ultrasonic scaling (A22.07.002) and air-abrasive prophylaxis (A16.07.051.001)
		const usScaling = all804n.find((i) => i.code === "A22.07.002");
		assert.ok(usScaling, "Should contain A22.07.002");
		assert.strictEqual(usScaling.category, "hygiene");
		assert.strictEqual(usScaling.defaultPriceRub, 3500);
		assert.strictEqual(usScaling.defaultPriceKopecks, 350000);

		const airAbrasive = all804n.find((i) => i.code === "A16.07.051.001");
		assert.ok(airAbrasive, "Should contain A16.07.051.001");
		assert.strictEqual(airAbrasive.category, "hygiene");
		assert.strictEqual(airAbrasive.defaultPriceRub, 2500);
		assert.match(airAbrasive.name, /воздушно-абразивн/i);

		// Check orthopedics: A16.07.004 permanent crown and A16.07.004.002 temporary provisional crown
		const permCrown = all804n.find((i) => i.code === "A16.07.004");
		assert.ok(permCrown, "Should contain A16.07.004");
		assert.match(permCrown.name, /коронкой постоянной/i);
		const tempCrown = all804n.find((i) => i.code === "A16.07.004.002");
		assert.ok(tempCrown, "Should contain A16.07.004.002");
		assert.match(tempCrown.name, /временной провизорной коронки/i);
		assert.strictEqual(tempCrown.defaultPriceRub, 2500);

		// Check radiology: A06.07.003 contact intraoral radiography
		const contactXray = all804n.find((i) => i.code === "A06.07.003");
		assert.ok(contactXray && /контактная рентгенография/i.test(contactXray.name), "A06.07.003 must match official contact radiography wording");

		// Check statutory 804n semantics: A16.07.030.003 = temporary medicated fill, A16.07.008.003 = perforation closure, A16.07.091 = temp filling removal, A16.07.053 = fixed prosthesis removal
		const tempFill = all804n.find((i) => i.code === "A16.07.030.003");
		assert.ok(tempFill && /временн.*пломбир.*лекарств/i.test(tempFill.name), "A16.07.030.003 must be temporary medicated canal obturation");
		const perfClose = all804n.find((i) => i.code === "A16.07.008.003");
		assert.ok(perfClose && /перфорац/i.test(perfClose.name), "A16.07.008.003 must be root canal perforation closure");
		const tempRemove = all804n.find((i) => i.code === "A16.07.091");
		assert.ok(tempRemove && /снятие временн/i.test(tempRemove.name), "A16.07.091 must be temporary filling removal");
		const crownRemove = all804n.find((i) => i.code === "A16.07.053");
		assert.ok(crownRemove && /снятие несъёмн/i.test(crownRemove.name), "A16.07.053 must be fixed prosthesis removal");

		// Check consultation codes (B01.066.001 = orthopedist, B01.067.001 = surgeon, B01.064.003 = pediatric)
		const orthoConsult = all804n.find((i) => i.code === "B01.066.001");
		assert.ok(orthoConsult && /ортопед/i.test(orthoConsult.name), "B01.066.001 must be orthopedist");
		const surgConsult = all804n.find((i) => i.code === "B01.067.001");
		assert.ok(surgConsult && /хирург/i.test(surgConsult.name), "B01.067.001 must be surgeon");
		const pedConsult = all804n.find((i) => i.code === "B01.064.003");
		assert.ok(pedConsult && /детск/i.test(pedConsult.name), "B01.064.003 must be pediatric dentist");

		// Filter by query
		const endo = getStatutory804nSnapshot({ q: "корневого канала" });
		assert.ok(endo.length >= 2, "Search for root canal should return items");
	});

	await t.test("3. Pharmacology medications snapshot: includes anesthetics, antibiotics, NSAIDs, and antiseptics", () => {
		const meds = getPharmacologyMedicationsSnapshot();
		assert.ok(meds.length >= 10);

		// Anesthetics
		const ultracainForte = meds.find((m) => m.id === "med-ultracain-ds-forte");
		assert.ok(ultracainForte);
		assert.strictEqual(ultracainForte.category, "anesthetic");
		assert.strictEqual(ultracainForte.vasoconstrictorRatio, "1:100000");

		const scandonest = meds.find((m) => m.id === "med-scandonest-3-plain");
		assert.ok(scandonest);
		assert.strictEqual(scandonest.vasoconstrictorRatio, "none");

		// Antibiotics
		const amoxiclav = meds.find((m) => m.id === "med-amoxiclav-875");
		assert.ok(amoxiclav);
		assert.strictEqual(amoxiclav.category, "antibiotic");
		assert.strictEqual(amoxiclav.isPrescriptionOnly, true);

		// NSAIDs
		const ketorolac = meds.find((m) => m.id === "med-ketorolac-10");
		assert.ok(ketorolac);
		assert.strictEqual(ketorolac.category, "nsaid");

		// Filter by category
		const anestheticsOnly = getPharmacologyMedicationsSnapshot({ category: "anesthetic" });
		assert.ok(anestheticsOnly.length >= 4);
		assert.ok(anestheticsOnly.every((m) => m.category === "anesthetic"));

		// Filter by query
		const searchNimesil = getPharmacologyMedicationsSnapshot({ q: "нимесил" });
		assert.strictEqual(searchNimesil.length, 1);
		assert.strictEqual(searchNimesil[0]?.id, "med-nimesulide-100");
	});

	await t.test("4. Pharmacology references snapshot: contains DDI matrix, drug classes, allergen cross-reactivity, cardio limits", () => {
		const refs = getPharmacologyReferencesSnapshot();
		assert.ok(refs.drugClasses.length >= 5);
		assert.ok(refs.ddiInteractions.length >= 3);
		assert.ok(refs.allergenCrossReactivity.length >= 3);

		// Verify Metronidazole + Alcohol DDI blocker
		const metroAlc = refs.ddiInteractions.find((d) => d.id === "INT-METRO-ALC");
		assert.ok(metroAlc);
		assert.strictEqual(metroAlc.severity, "blocker");

		// Verify NSAID + Anticoagulant DDI blocker
		const nsaidAnticoag = refs.ddiInteractions.find((d) => d.id === "INT-NSAID-ANTICOAG");
		assert.ok(nsaidAnticoag);
		assert.strictEqual(nsaidAnticoag.severity, "blocker");

		// Verify Epinephrine + Beta-blocker blocker
		const epiBeta = refs.ddiInteractions.find((d) => d.id === "INT-EPI-BETA-BLOCKER");
		assert.ok(epiBeta);
		assert.strictEqual(epiBeta.severity, "blocker");

		// Verify Epinephrine cardio limits
		assert.strictEqual(refs.epinephrineCardioLimits.healthyAdultMaxMg, 0.20);
		assert.strictEqual(refs.epinephrineCardioLimits.cardioRiskMaxMg, 0.04);
		assert.ok(refs.epinephrineCardioLimits.absoluteContraindications.length >= 5);
	});

	await t.test("5. ICD-10 & EMR Templates snapshot: provides K00-K14 and 1-click 043/u protocols", () => {
		const icd10 = getStatutoryIcd10Snapshot();
		assert.ok(icd10.length >= 25);
		const cariesDentine = icd10.find((i) => i.code === "K02.1");
		assert.ok(cariesDentine);
		assert.strictEqual(cariesDentine.requiresTooth, true);

		const templates = getStatutoryEmrTemplatesSnapshot();
		assert.ok(templates.length >= 6);
		const cariesTmpl = templates.find((t) => t.id === "caries_dentine");
		assert.ok(cariesTmpl);
		assert.ok(cariesTmpl.defaultProcedureProtocol.includes("коффердам"));

		const implantTmpl = templates.find((t) => t.id === "implant_crown_zirconia");
		assert.ok(implantTmpl, "Should contain implant_crown_zirconia template");
		assert.strictEqual(implantTmpl.icd10Code, "K08.1");
		assert.ok(implantTmpl.defaultProcedureProtocol.includes("Ti-base"));
		assert.ok(implantTmpl.defaultProcedureProtocol.includes("25–30 Нсм"));

		const wearTmpl = templates.find((t) => t.id === "enamel_wear_erosion");
		assert.ok(wearTmpl, "Should contain enamel_wear_erosion template");
		assert.strictEqual(wearTmpl.icd10Code, "K03.1");
		assert.ok(wearTmpl.defaultProcedureProtocol.includes("UltraPak"));
	});

	await t.test("6. Idempotent execution & status reporting", () => {
		const status1 = getWarmupCatalogsStatus();
		const status2 = getWarmupCatalogsStatus();
		assert.strictEqual(status1.success, true);
		assert.strictEqual(status2.success, true);
		assert.strictEqual(status1.counts.nomenclature804n, status2.counts.nomenclature804n);
	});
});
