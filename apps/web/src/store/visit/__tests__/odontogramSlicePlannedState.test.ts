/**
 * S33 P1-1 — регресс-тест: штамп «план имплантации» при закрытии визита
 * не превращается в Caries (клинический подлог в tooth_states/tooth_state_history).
 *
 * Красный до фикса: mapVisitUiStateToToothDataState("planned") === "Caries".
 * Зелёный после: "planned" -> "Planned_Implant", "watch" -> "Healthy" (без диагноза).
 */
import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { mapVisitUiStateToToothDataState } from "../odontogramSlice.js";

describe("mapVisitUiStateToToothDataState (S33 P1-1)", () => {
	it("planned -> Planned_Implant (не Caries)", () => {
		assert.equal(mapVisitUiStateToToothDataState("planned"), "Planned_Implant");
	});

	it("watch -> Healthy (наблюдение — не диагноз)", () => {
		assert.equal(mapVisitUiStateToToothDataState("watch"), "Healthy");
	});

	it("клинические маппинги не тронуты", () => {
		assert.equal(mapVisitUiStateToToothDataState("caries"), "Caries");
		assert.equal(mapVisitUiStateToToothDataState("done"), "Filled");
		assert.equal(mapVisitUiStateToToothDataState("crown"), "Crown");
		assert.equal(mapVisitUiStateToToothDataState("missing"), "Missing");
		assert.equal(mapVisitUiStateToToothDataState("pulpitis"), "Pulpitis");
		assert.equal(mapVisitUiStateToToothDataState("treatment"), "Pulpitis");
		assert.equal(mapVisitUiStateToToothDataState("idle"), "Healthy");
	});
});
