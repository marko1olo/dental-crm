/**
 * odontogramSyncAndEstimatorGuards6G.test.ts — 6G boundary validation tests
 * for demined odontogram IndexedDB/WS record guards and kopecks estimator contracts.
 */

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
	parseToothDataRecord,
	parseToothStateValue,
} from "../syncModules/odontogramIndexedDbSync";
import { estimatorContractFrom } from "../treatmentEstimatorMoney";
import {
	formatSurfacesText,
	planItemFromServer,
} from "../treatmentEstimatorCatalogMatching";
import { estimatorStagesBreakdown } from "../treatmentEstimatorStagesAndConflicts";
import { toothDataToGate0Flags } from "../gate0/gate0ToothFlagsConverter";
import { toothHistoryEventFromServer } from "../toothHistoryEvents";

describe("Odontogram Sync Guards & Estimator Kopeck Contracts (6G)", () => {
	it("parseToothStateValue and parseToothDataRecord reject corrupted entries and sanitize valid ones", () => {
		assert.equal(parseToothStateValue("caries"), "Caries");
		assert.equal(parseToothStateValue("Planned_Implant"), "Planned_Implant");
		assert.equal(parseToothStateValue("NotARealState"), null);
		assert.equal(parseToothStateValue(42), null);

		assert.equal(parseToothDataRecord(null), null);
		assert.equal(parseToothDataRecord({ toothNumber: Number.NaN, state: "Caries" }), null);
		assert.equal(parseToothDataRecord({ toothNumber: 16, state: "GhostState" }), null);

		const parsed = parseToothDataRecord({
			toothNumber: 46,
			state: "pulpitis",
			surfaces: ["M", 123, "O", null],
			notes: "Боль при накусывании",
			hasSecondaryCaries: true,
		});
		assert.ok(parsed);
		assert.equal(parsed.toothNumber, 46);
		assert.equal(parsed.state, "Pulpitis");
		assert.deepEqual(parsed.surfaces, ["M", "O"]);
		assert.equal(parsed.notes, "Боль при накусывании");
		assert.equal(parsed.hasSecondaryCaries, true);
	});

	it("estimatorContractFrom clamps invalid percentages and planItemFromServer handles malformed rows", () => {
		assert.equal(estimatorContractFrom(null), null);
		assert.equal(estimatorContractFrom("corrupted"), null);

		const contract = estimatorContractFrom({
			coverageTherapyPct: 80,
			coverageOrthoPct: 140,
			coverageHygienePct: -10,
			coverageSurgeryPct: Number.NaN,
		});
		assert.deepEqual(contract, {
			coverageTherapyPct: 80,
			coverageOrthoPct: 0,
			coverageHygienePct: 0,
			coverageSurgeryPct: 0,
		});

		assert.equal(planItemFromServer(null), null);
		assert.equal(planItemFromServer({ price: 5000 }), null);
		const item = planItemFromServer({
			name: "Лечение кариеса",
			priceId: "svc-1",
			price: 4500,
			quantity: 2,
			discount: 500,
			toothNumber: 36,
			phase: 1,
		});
		assert.ok(item);
		assert.equal(item.price, 4500);
		assert.equal(item.toothNumber, 36);

		const stages = estimatorStagesBreakdown([item], contract);
		const therapy = stages.find((s) => s.stageId === "stage_1_therapy");
		assert.ok(therapy);
		assert.equal(therapy.grossKopecks, 850000);
		assert.equal(therapy.payableKopecks, 130000);
		assert.equal(therapy.dmsCoveredKopecks, 720000);
	});

	it("formatSurfacesText, toothHistoryEventFromServer, and toothDataToGate0Flags guard unknown runtime inputs", () => {
		assert.equal(
			formatSurfacesText(["M", { code: "O" }, { label: "undefined" }, null, "[object Object]"]),
			"M, O",
		);

		const unknownEvt = toothHistoryEventFromServer({
			type: "future_unknown_kind",
			date: "2026-05-01T10:00:00Z",
			description: "Осмотр",
		});
		assert.ok(unknownEvt);
		assert.equal(unknownEvt.kind, null);

		const invalidEvt = toothHistoryEventFromServer({ type: "diary", date: "not-a-date", description: "  " });
		assert.equal(invalidEvt, null);

		const flags = toothDataToGate0Flags({
			toothNumber: 46,
			state: "Caries",
			surfaces: ["M", "O"],
			mobility: 2,
			furcation: 1,
			clinicalData: {
				cariesType: "class2_mo",
				periapicalCondition: "invalid_value",
				canalCondition: "invalid_canal",
			},
		});
		assert.equal(flags.caries, true);
		assert.equal(flags.cariesType, "class2_mo");
		assert.equal(flags.mobility, 2);
		assert.equal(flags.furcation, 1);
		assert.equal(flags.periapicalCondition, "none");
	});
});
