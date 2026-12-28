import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
	CLINIC_MATERIAL_STACK_SETTING_KEY,
	EMPTY_CLINIC_MATERIAL_STACK,
	clinicMaterialStackSchema,
	formatEffectiveMaterialStackHint,
	getSettingDefinition,
	resolveEffectiveMaterialStack,
} from "../index.js";

describe("ClinicMaterialStack shared SSOT (@dental/shared/settings)", () => {
	it("registers clinical.materials.clinic_material_stack in SETTINGS_REGISTRY with org+branch scopes and empty neutral default", () => {
		const def = getSettingDefinition(CLINIC_MATERIAL_STACK_SETTING_KEY);
		assert.ok(def, "Expected setting definition in SETTINGS_REGISTRY");
		assert.deepEqual(def.allowedScopes, ["org", "branch"]);
		assert.equal(def.readPermission, "clinical.read");
		assert.equal(def.writePermission, "settings.write");
		assert.equal(def.minRole, "head_doctor");
		assert.equal(def.isSecret, false);
		assert.deepEqual(def.defaultValue, EMPTY_CLINIC_MATERIAL_STACK);
		assert.equal(def.schema.safeParse({}).success, true);
		assert.equal(
			clinicMaterialStackSchema.safeParse({ unexpectedField: "nope" }).success,
			false,
		);
		assert.equal(
			clinicMaterialStackSchema.safeParse({ implants: { extra: "nope" } }).success,
			false,
		);
		assert.equal(
			clinicMaterialStackSchema.safeParse({ customNotes: "x".repeat(201) }).success,
			false,
		);
	});

	it("returns all-null vendor-neutral stack and empty AI hint when clinic and doctor settings are empty", () => {
		const resolved = resolveEffectiveMaterialStack({
			doctorStyle: null,
			branchStack: EMPTY_CLINIC_MATERIAL_STACK,
			orgStack: {},
		});
		assert.equal(resolved.hasAnyValue, false);
		assert.equal(resolved.primarySource, null);
		assert.deepEqual(resolved.implants, {
			economy: null,
			optimum: null,
			premium: null,
			catalogSkuIds: [],
			sources: {
				economy: null,
				optimum: null,
				premium: null,
				catalogSkuIds: null,
			},
		});
		assert.equal(resolved.sutures, null);
		assert.equal(resolved.boneGraft, null);
		assert.equal(resolved.barrierMembrane, null);
		assert.equal(resolved.composite, null);
		assert.equal(resolved.adhesive, null);
		assert.equal(resolved.anesthesia, null);
		assert.equal(resolved.ceramicsLab, null);
		assert.equal(resolved.endoFilesAndSealer, null);
		assert.equal(resolved.hygieneMethod, null);
		assert.equal(resolved.customNotes, null);
		assert.equal(formatEffectiveMaterialStackHint(resolved), "");
	});

	it("enforces field-by-field priority: doctorStyle -> branchStack -> orgStack without dropping non-overridden fields", () => {
		const resolved = resolveEffectiveMaterialStack({
			orgStack: {
				implants: {
					economy: "Система Эконом Орг",
					optimum: "Система Оптимум Орг",
					premium: "Система Премиум Орг",
					catalogSkuIds: ["sku-org-1"],
				},
				sutures: "Монофиламент 5-0",
				boneGraft: "Ксенографт Орг",
				barrierMembrane: "Коллагеновая мембрана Орг",
				composite: "Композит Орг",
				adhesive: "Адгезив Орг",
				anesthesia: "Артикаин 1:100 000",
				ceramicsLab: "Диоксид циркония Орг",
				endoFilesAndSealer: "Никель-титановые файлы Орг",
				hygieneMethod: "Ультразвук + порошкоструй",
				customNotes: "Примечание сети",
			},
			branchStack: {
				implants: {
					optimum: "Система Оптимум Филиал",
					premium: "Система Премиум Филиал",
					catalogSkuIds: ["sku-branch-1", "sku-branch-1"],
				},
				boneGraft: "Ксенографт Филиал",
				ceramicsLab: "Литиево-дисиликатная керамика Филиал",
				customNotes: "Примечание филиала",
			},
			doctorStyle: {
				preferredImplantSystem: "Личная система врача",
				preferredCompositeBrand: "Личный композит врача",
				preferredAnesthesiaCode: "Мепивакаин 3%",
				defaultMaterials: {
					crown: "Цирконий врача",
					sutures: "hidden",
					adhesive: "Личный адгезив врача",
				},
			},
		});

		assert.equal(resolved.hasAnyValue, true);
		assert.equal(resolved.primarySource, "doctor");
		// economy inherited from org
		assert.equal(resolved.implants.economy, "Система Эконом Орг");
		assert.equal(resolved.implants.sources.economy, "org");
		// optimum overridden by doctor over branch over org
		assert.equal(resolved.implants.optimum, "Личная система врача");
		assert.equal(resolved.implants.sources.optimum, "doctor");
		// premium overridden by branch over org
		assert.equal(resolved.implants.premium, "Система Премиум Филиал");
		assert.equal(resolved.implants.sources.premium, "branch");
		// catalogSkuIds deduplicated from branch
		assert.deepEqual(resolved.implants.catalogSkuIds, ["sku-branch-1"]);
		assert.equal(resolved.implants.sources.catalogSkuIds, "branch");
		// 'hidden' doctor marker must not shadow org sutures
		assert.equal(resolved.sutures, "Монофиламент 5-0");
		assert.equal(resolved.fieldSources.sutures, "org");
		assert.equal(resolved.boneGraft, "Ксенографт Филиал");
		assert.equal(resolved.fieldSources.boneGraft, "branch");
		assert.equal(resolved.barrierMembrane, "Коллагеновая мембрана Орг");
		assert.equal(resolved.composite, "Личный композит врача");
		assert.equal(resolved.adhesive, "Личный адгезив врача");
		assert.equal(resolved.anesthesia, "Мепивакаин 3%");
		assert.equal(resolved.ceramicsLab, "Цирконий врача");
		assert.equal(resolved.endoFilesAndSealer, "Никель-титановые файлы Орг");
		assert.equal(resolved.hygieneMethod, "Ультразвук + порошкоструй");
		assert.equal(resolved.customNotes, "Примечание филиала");

		const hint = formatEffectiveMaterialStackHint(resolved, 220);
		assert.ok(hint.length <= 220);
		assert.ok(hint.startsWith("Рабочий стек материалов (приоритет врача и клиники): "));
		assert.equal(hint.endsWith("..."), true);
	});
});
