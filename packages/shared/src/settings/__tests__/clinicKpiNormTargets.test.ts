import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
	CLINIC_KPI_DEFAULT_NORM_RANGE,
	CLINIC_KPI_TARGET_PRESET_KEYS,
	classifyClinicKpiStatus,
	getSettingDefinition,
	resolveClinicKpiTargetCorridor,
	SETTINGS_BY_KEY,
} from "../../index.js";

describe("Clinic KPI Target Norm Corridor Presets (@dental/shared/settings)", () => {
	it("registers all clinic.kpi.* settings in SETTINGS_REGISTRY with [65, 85] defaults and strict validation", () => {
		const expectedKeys = [
			"clinic.kpi.chair_occupancy_norm_range",
			"clinic.kpi.rebooking_norm_range",
			"clinic.kpi.plan_execution_norm_range",
		] as const;

		for (const key of expectedKeys) {
			const def = getSettingDefinition(key);
			assert.ok(def, `Missing setting ${key} in SETTINGS_REGISTRY`);
			assert.equal(SETTINGS_BY_KEY.has(key), true);
			assert.deepEqual(def.defaultValue, [65, 85]);
			assert.equal(def.schema.safeParse([65, 85]).success, true);
			assert.equal(def.schema.safeParse([85, 65]).success, false, `Reversed bounds must fail for ${key}`);
			assert.equal(def.schema.safeParse([-5, 85]).success, false, `Negative bound must fail for ${key}`);
			assert.equal(def.schema.safeParse([65, 105]).success, false, `Over-100 bound must fail for ${key}`);
		}

		const bundleDef = getSettingDefinition("clinic.kpi.target_norm_presets");
		assert.ok(bundleDef, "Missing clinic.kpi.target_norm_presets");
		assert.deepEqual(bundleDef.defaultValue, {
			chair_occupancy: [65, 85],
			rebooking: [65, 85],
			plan_execution: [65, 85],
		});
		assert.equal(
			bundleDef.schema.safeParse({
				chair_occupancy: [70, 90],
				rebooking: [60, 80],
				plan_execution: [75, 95],
				extraField: true,
			}).success,
			false,
		);
	});

	it("resolveClinicKpiTargetCorridor defaults uniformly to 65–85% across all 3 KPI presets", () => {
		for (const presetKey of CLINIC_KPI_TARGET_PRESET_KEYS) {
			const corridor = resolveClinicKpiTargetCorridor(presetKey);
			assert.equal(corridor.presetKey, presetKey);
			assert.equal(corridor.minPct, CLINIC_KPI_DEFAULT_NORM_RANGE[0]);
			assert.equal(corridor.maxPct, CLINIC_KPI_DEFAULT_NORM_RANGE[1]);
			assert.deepEqual(corridor.range, [65, 85]);
			assert.equal(corridor.labelRu, "Целевая норма: 65–85%");
			assert.equal(corridor.shortLabelRu, "Норма 65–85%");
		}
	});

	it("resolves overrides from /api/settings/v2/resolved envelope, flat record, bundle preset, and Map with priority", () => {
		// 1. Resolved envelope from SettingsV2
		const resolvedEnvelope = {
			resolved: {
				"clinic.kpi.chair_occupancy_norm_range": {
					key: "clinic.kpi.chair_occupancy_norm_range",
					value: [70, 90],
					effectiveScope: "branch",
					effectiveScopeId: "branch-1",
					valueVersion: 3,
					updatedAt: "2026-12-08T08:00:00Z",
				},
				"clinic.kpi.target_norm_presets": {
					key: "clinic.kpi.target_norm_presets",
					value: {
						chair_occupancy: [60, 80],
						rebooking: [72, 88],
						plan_execution: [68, 84],
					},
					effectiveScope: "org",
					effectiveScopeId: "org-1",
					valueVersion: 1,
					updatedAt: "2026-12-08T08:00:00Z",
				},
			},
		};

		// Direct key beats bundle preset
		const chairCorridor = resolveClinicKpiTargetCorridor("chair_occupancy", resolvedEnvelope);
		assert.deepEqual(chairCorridor.range, [70, 90]);
		assert.equal(chairCorridor.labelRu, "Целевая норма: 70–90%");

		// Rebooking & plan_execution fall back to target_norm_presets bundle
		const rebookingCorridor = resolveClinicKpiTargetCorridor("rebooking", resolvedEnvelope);
		assert.deepEqual(rebookingCorridor.range, [72, 88]);
		assert.equal(rebookingCorridor.shortLabelRu, "Норма 72–88%");

		const planCorridor = resolveClinicKpiTargetCorridor("plan_execution", resolvedEnvelope);
		assert.deepEqual(planCorridor.range, [68, 84]);

		// 2. Map overrides with object { minPct, maxPct }
		const mapOverrides = new Map<string, unknown>([
			["clinic.kpi.rebooking_norm_range", { minPct: 62, maxPct: 79 }],
		]);
		const fromMap = resolveClinicKpiTargetCorridor("rebooking", mapOverrides);
		assert.deepEqual(fromMap.range, [62, 79]);

		// 3. Invalid override (min > max or NaN) safely falls back to [65, 85]
		const corruptedOverrides = {
			"clinic.kpi.chair_occupancy_norm_range": [95, 50],
			"clinic.kpi.plan_execution_norm_range": [Number.NaN, 85],
		};
		assert.deepEqual(resolveClinicKpiTargetCorridor("chair_occupancy", corruptedOverrides).range, [65, 85]);
		assert.deepEqual(resolveClinicKpiTargetCorridor("plan_execution", corruptedOverrides).range, [65, 85]);
	});

	it("classifyClinicKpiStatus handles boundary transitions (<65%, 65..85%, >85%)", () => {
		const corridor = resolveClinicKpiTargetCorridor("chair_occupancy");
		assert.equal(classifyClinicKpiStatus(64.9, corridor), "below_norm");
		assert.equal(classifyClinicKpiStatus(65, corridor), "within_norm");
		assert.equal(classifyClinicKpiStatus(75, corridor), "within_norm");
		assert.equal(classifyClinicKpiStatus(85, corridor), "within_norm");
		assert.equal(classifyClinicKpiStatus(85.1, corridor), "above_norm");
		assert.equal(classifyClinicKpiStatus(Number.NaN, corridor), "below_norm");
	});
});
