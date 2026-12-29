import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { buildPresenterTiersFromTeeth } from "../catalogPresets/presetTeethGenerator.js";
import { INTACT_PREVENTION_TIERS } from "../catalogPresets/presetCanonicalTiers.js";

describe("presetTeethGenerator 804n code honesty", () => {
	it("uses photopolymer code A16.07.002.010 (not cement A16.07.002.001) in optimum tier caries item", () => {
		const tiers = buildPresenterTiersFromTeeth([
			{ number: 24, toothNumber: 24, state: "caries" },
		]);
		const optimum = tiers.find((t) => t.tierId === "optimum");
		assert.ok(optimum, "Optimum tier must exist");
		const allItems = optimum.stages.flatMap((s) => s.items);
		const cariesItem = allItems.find((it) => it.toothNumber === 24);
		assert.ok(cariesItem, "Caries item for tooth 24 must exist");
		assert.equal(cariesItem.code804n, "A16.07.002.010");
		assert.notEqual(cariesItem.code804n, "A16.07.002.001");
		assert.ok(cariesItem.name.includes("нанокомпозитом световой полимеризации"));
	});

	it("returns intact prevention tiers when no pathologies are present", () => {
		assert.equal(buildPresenterTiersFromTeeth([]), INTACT_PREVENTION_TIERS);
		assert.equal(
			buildPresenterTiersFromTeeth([{ number: 16, toothNumber: 16, state: "healthy" }]),
			INTACT_PREVENTION_TIERS,
		);
	});

	it("maps cast core inlay to A16.07.033, pin build-up to A16.07.031, and ceramic inlay to A16.07.003 (no bogus A16.07.003.001)", () => {
		const tiers = buildPresenterTiersFromTeeth([
			{ number: 24, toothNumber: 24, state: "caries" },
			{ number: 16, toothNumber: 16, state: "pulpitis" },
		]);
		const econ = tiers.find((t) => t.tierId === "economy")!.stages.flatMap((s) => s.items);
		const opt = tiers.find((t) => t.tierId === "optimum")!.stages.flatMap((s) => s.items);
		const prem = tiers.find((t) => t.tierId === "premium")!.stages.flatMap((s) => s.items);

		assert.equal(econ.find((i) => i.id === "dyn-ec-core-16")?.code804n, "A16.07.033");
		assert.equal(opt.find((i) => i.id === "dyn-std-core-16")?.code804n, "A16.07.031");
		assert.equal(prem.find((i) => i.id === "dyn-pr-core-16")?.code804n, "A16.07.031");
		assert.equal(prem.find((i) => i.id === "dyn-pr-c-24")?.code804n, "A16.07.003");
		for (const item of [...econ, ...opt, ...prem]) {
			assert.notEqual(item.code804n, "A16.07.003.001", `Bogus subcode on ${item.id}`);
		}
	});
});
