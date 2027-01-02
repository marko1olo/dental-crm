import { z } from "zod";
import { sterilizerPackagingTypeSchema } from "@dental/shared";
import { isPlainRecord } from "../../../../lib/safeHttpJson.js";

export function normalizeSterilizationBody(raw: unknown): Record<string, unknown> {
	if (!isPlainRecord(raw)) return {};
	const body: Record<string, unknown> = { ...raw };

	if (body.sterilizerType) {
		const st = String(body.sterilizerType).toLowerCase();
		if (st.includes("autoclave") || st.includes("steam")) {
			body.sterilizerType = "autoclave_steam";
		} else if (st.includes("dry") || st.includes("gp")) {
			body.sterilizerType = "dry_heat";
		} else if (st.includes("plasma")) {
			body.sterilizerType = "plasma";
		} else if (st.includes("gas") || st.includes("eo")) {
			body.sterilizerType = "gas_eo";
		}
	}

	if (body.packagingType !== undefined && body.packagingType !== null) {
		if (typeof body.packagingType === "string") {
			const pt = body.packagingType.trim().toLowerCase();
			if (pt === "") {
				body.packagingType = null;
			} else if (pt === "kraft_pouch" || pt === "kraft_bag" || pt === "kraft_heat_sealed") {
				body.packagingType = "kraft_heat_sealed";
			} else if (pt === "kraft_self_seal" || pt === "kraft_self_adhesive") {
				body.packagingType = "kraft_self_adhesive";
			} else if (
				pt === "laminated_heat_sealed" ||
				pt === "kraft_bag_combined" ||
				pt.includes("laminat") ||
				pt.includes("kombin")
			) {
				body.packagingType = "laminated_heat_sealed";
			} else if (pt.includes("casset") || pt.includes("kasset") || pt === "metal_cassette") {
				body.packagingType = "metal_cassette";
			} else if (pt === "other") {
				body.packagingType = "other";
			} else {
				// Leave unknown values untouched so Zod fails closed with 400 instead of silently forcing kraft_heat_sealed or hitting PG18 23514.
				body.packagingType = pt;
			}
		}
	}

	if (body.temperatureCelsius === undefined && body.actualTemperature !== undefined) {
		body.temperatureCelsius = Number(body.actualTemperature);
	}
	if (body.pressureBar === undefined && body.actualPressure !== undefined) {
		body.pressureBar = Number(body.actualPressure);
	}
	if (body.durationMin === undefined && body.actualDuration !== undefined) {
		body.durationMin = Number(body.actualDuration);
	}
	if (body.indicatorType) {
		const ind = String(body.indicatorType).toLowerCase();
		if (ind.includes("4")) body.indicatorType = "class4_multivariable";
		else if (ind.includes("5")) body.indicatorType = "class5_integrating";
		else if (ind.includes("6")) body.indicatorType = "class6_emulating";
		else if (ind.includes("bio")) body.indicatorType = "biological";
		else if (ind.includes("bowie")) body.indicatorType = "bowie_dick";
		else body.indicatorType = "class5_integrating";
	} else {
		body.indicatorType = "class5_integrating";
	}
	if (typeof body.operatorId === "string") {
		const uuidRe = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
		if (!uuidRe.test(body.operatorId)) {
			delete body.operatorId;
		}
	}
	return body;
}

export const packagingTypeSchema = sterilizerPackagingTypeSchema.optional().nullable();

export const indicatorTypeSchema = z
	.enum([
		"class4_multivariable",
		"class5_integrating",
		"class6_emulating",
		"biological",
		"bowie_dick",
		"helix",
	])
	.optional()
	.nullable();

export const cycleModeSchema = z
	.enum([
		"B",
		"S",
		"N",
		"dry_heat_180",
		"dry_heat_160",
		"plasma_vh2o2",
		"ethylene_oxide",
	])
	.optional()
	.nullable();
