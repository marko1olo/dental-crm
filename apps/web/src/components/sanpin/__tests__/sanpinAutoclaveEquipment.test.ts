import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
	POPULAR_STERILIZER_BRAND_PRESETS,
	createSterilizerEquipmentDtoSchema,
	sterilizerDeviceClassSchema,
	sterilizerEquipmentStatusSchema,
	type SterilizerEquipment,
} from "@dental/shared";
import type { ClinicAutoclaveDeviceItem as ClinicAutoclaveDevice } from "../sanpinCatalogData";

describe("SanPiN 3.3686-21 — Clinic Sterilizer Equipment Fleet Management", () => {
	it("provides brand-neutral sterilizer class profiles without foreign vendor lock-in", () => {
		assert.ok(POPULAR_STERILIZER_BRAND_PRESETS.length >= 7);

		const classB22 = POPULAR_STERILIZER_BRAND_PRESETS.find((p) => p.id === "autoclave_class_b_22");
		assert.ok(classB22);
		assert.equal(classB22.deviceClass, "autoclave_class_b");
		assert.equal(classB22.chamberVolumeLiters, 22);

		const classB24 = POPULAR_STERILIZER_BRAND_PRESETS.find((p) => p.id === "autoclave_class_b_24");
		assert.ok(classB24);
		assert.equal(classB24.chamberVolumeLiters, 24);

		const classS6 = POPULAR_STERILIZER_BRAND_PRESETS.find((p) => p.id === "autoclave_class_s_6");
		assert.ok(classS6);
		assert.equal(classS6.deviceClass, "autoclave_class_s");
		assert.equal(classS6.chamberVolumeLiters, 6);

		const air20 = POPULAR_STERILIZER_BRAND_PRESETS.find((p) => p.id === "air_sterilizer_20");
		assert.ok(air20);
		assert.equal(air20.deviceClass, "dry_heat_air");
		assert.equal(air20.deviceType, "dry_heat");
		assert.equal(air20.chamberVolumeLiters, 20);

		const serialized = JSON.stringify(POPULAR_STERILIZER_BRAND_PRESETS);
		for (const forbidden of ["Melag", "Euronda", "W&H", "Dentsply", "Tau Clave", "DGM", "ЦСО"]) {
			assert.equal(serialized.includes(forbidden), false, `Presets must not leak vendor/bureaucratic string "${forbidden}"`);
		}
	});

	it("validates createSterilizerEquipmentDtoSchema against Zod contract", () => {
		const validDto = {
			name: "Автоклав класса B (№1)",
			brandModel: "Паровой автоклав класса B, 22 л",
			serialNumber: "AK-2026-8812",
			inventoryNumber: "ИНВ-00412",
			deviceType: "autoclave_steam" as const,
			deviceClass: "autoclave_class_b" as const,
			chamberVolumeLiters: 22,
			locationRoom: "Стерилизационная",
			verificationExpiryDate: "2027-08-31",
			lastMaintenanceDate: "2026-08-31",
			nextMaintenanceDate: "2027-02-28",
			commissioningDate: "2026-08-31",
			status: "active" as const,
			notes: "Введен в эксплуатацию по СанПиН 3.3686-21",
		};

		const parsed = createSterilizerEquipmentDtoSchema.parse(validDto);
		assert.equal(parsed.name, "Автоклав класса B (№1)");
		assert.equal(parsed.chamberVolumeLiters, 22);
		assert.equal(parsed.status, "active");
	});

	it("validates sterilizer lifecycle statuses: active, in_maintenance, decommissioned", () => {
		assert.equal(sterilizerEquipmentStatusSchema.parse("active"), "active");
		assert.equal(sterilizerEquipmentStatusSchema.parse("in_maintenance"), "in_maintenance");
		assert.equal(sterilizerEquipmentStatusSchema.parse("decommissioned"), "decommissioned");
		assert.throws(() => sterilizerEquipmentStatusSchema.parse("broken_unknown"));
	});

	it("verifies autoclave fleet supports Class B, S, N, Dry Heat and Plasma according to SanPiN 3.3686-21", () => {
		const supportedClasses = sterilizerDeviceClassSchema.options;
		assert.ok(supportedClasses.includes("autoclave_class_b"));
		assert.ok(supportedClasses.includes("autoclave_class_s"));
		assert.ok(supportedClasses.includes("autoclave_class_n"));
		assert.ok(supportedClasses.includes("dry_heat_air"));
		assert.ok(supportedClasses.includes("plasma"));
	});
});
