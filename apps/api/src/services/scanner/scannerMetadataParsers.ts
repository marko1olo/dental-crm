/**
 * apps/api/src/services/scanner/scannerMetadataParsers.ts
 *
 * Multi-vendor Metadata Parser: 3Shape XML (.xml, .3ox, .3px),
 * Medit Link JSON, Runyes, Shining 3D, and generic DentalProject manifests.
 */

import path from "node:path";
import {
	isValidScanFdiToothNumber,
	matrix4x4Schema,
	type Matrix4x4,
} from "@dental/shared";
import { createApiLogger, safeLogError } from "../../observability/logger.js";

const scannerParserLogger = createApiLogger("scannerMetadataParsers");

export interface ExtractedMetadata {
	patientName?: string | undefined;
	fdiTeeth: number[];
	implantTeeth: number[];
	materialsPlanned: Record<string, string>;
	vitaShade?: string | undefined;
	matrix?: Matrix4x4 | undefined;
	scannerModel?: string | undefined;
}

const MAX_METADATA_BYTES = 2 * 1024 * 1024;
const FORBIDDEN_OBJECT_KEYS = new Set(["__proto__", "constructor", "prototype"]);

export function parseMetadataContent(fileName: string, content: Buffer): ExtractedMetadata {
	const metadata: ExtractedMetadata = {
		fdiTeeth: [],
		implantTeeth: [],
		materialsPlanned: {},
	};
	if (content.length > MAX_METADATA_BYTES) {
		scannerParserLogger.warn(
			{ fileName, sizeBytes: content.length, maxBytes: MAX_METADATA_BYTES },
			"[scannerMetadataParsers] Metadata file exceeds 2 MiB limit; skipped safely",
		);
		return metadata;
	}
	const text = content.toString("utf8");
	const ext = path.extname(fileName).toLowerCase();

	if (ext === ".json") {
		try {
			const rawParsed: unknown = JSON.parse(text);
			if (!rawParsed || typeof rawParsed !== "object" || Array.isArray(rawParsed)) {
				return metadata;
			}
			const readStr = (key: string): string | undefined => {
				const v = Reflect.get(rawParsed, key);
				return typeof v === "string" ? v : undefined;
			};

			// Patient Name
			const pName =
				readStr("patientName") ?? readStr("PatientName") ?? readStr("patient_name");
			if (pName !== undefined) {
				metadata.patientName = pName.trim();
			}

			// Model / Vendor
			const model = readStr("scannerModel") ?? readStr("deviceModel");
			if (model !== undefined) {
				metadata.scannerModel = model;
			}

			// Teeth
			const rawTeeth =
				Reflect.get(rawParsed, "teeth") ??
				Reflect.get(rawParsed, "preparationTeeth") ??
				Reflect.get(rawParsed, "toothNumbers");
			if (Array.isArray(rawTeeth)) {
				for (const t of rawTeeth) {
					const num = typeof t === "number" ? t : Number.parseInt(String(t), 10);
					if (isValidScanFdiToothNumber(num) && !metadata.fdiTeeth.includes(num)) {
						metadata.fdiTeeth.push(num);
					}
				}
			}

			// Implants
			const rawImplants =
				Reflect.get(rawParsed, "implants") ?? Reflect.get(rawParsed, "implantTeeth");
			if (Array.isArray(rawImplants)) {
				for (const t of rawImplants) {
					const num = typeof t === "number" ? t : Number.parseInt(String(t), 10);
					if (isValidScanFdiToothNumber(num) && !metadata.implantTeeth.includes(num)) {
						metadata.implantTeeth.push(num);
					}
				}
			}

			// Materials
			const rawMaterials = Reflect.get(rawParsed, "materials");
			if (rawMaterials && typeof rawMaterials === "object" && !Array.isArray(rawMaterials)) {
				for (const [k, v] of Object.entries(rawMaterials)) {
					if (FORBIDDEN_OBJECT_KEYS.has(k)) continue;
					if (typeof v === "string") {
						metadata.materialsPlanned[k] = v;
					}
				}
			}

			// Vita Shade
			const shade = readStr("vitaShade") ?? readStr("shade");
			if (shade !== undefined) {
				metadata.vitaShade = shade;
			}

			// Occlusion Matrix (4x4)
			const rawMatrix =
				Reflect.get(rawParsed, "occlusionMatrix") ??
				Reflect.get(rawParsed, "transformationMatrix") ??
				Reflect.get(rawParsed, "matrix");
			const matrixResult = matrix4x4Schema.safeParse(rawMatrix);
			if (matrixResult.success) {
				metadata.matrix = matrixResult.data;
			}
		} catch (err: unknown) {
			scannerParserLogger.warn(
				{ err: safeLogError(err), fileName },
				"[scannerMetadataParsers] Malformed JSON metadata ignored safely",
			);
		}
	} else if (ext === ".xml" || ext === ".3ox" || ext === ".3px") {
		// 3Shape XML parsing
		const nameMatch = text.match(/<PatientName>([^<]+)<\/PatientName>/i) ||
			text.match(/<Patient[^>]*Name="([^"]+)"/i) ||
			text.match(/<Name>([^<]+)<\/Name>/i);
		if (nameMatch?.[1]) {
			metadata.patientName = nameMatch[1].trim();
		}

		// FDI Teeth in XML
		const toothMatches = text.matchAll(/<(?:Tooth|FDI|ToothNumber)[^>]*>(\d{2})<\/(?:Tooth|FDI|ToothNumber)>/gi);
		for (const m of toothMatches) {
			const candidate = Number.parseInt(m[1] ?? "", 10);
			if (isValidScanFdiToothNumber(candidate) && !metadata.fdiTeeth.includes(candidate)) {
				metadata.fdiTeeth.push(candidate);
			}
		}

		// Vita Shade
		const shadeMatch = text.match(/<(?:Shade|VitaShade|Color)[^>]*>([^<]+)<\/(?:Shade|VitaShade|Color)>/i);
		if (shadeMatch?.[1]) {
			metadata.vitaShade = shadeMatch[1].trim();
		}

		// Matrix 4x4
		const matrixMatch = text.match(/<Matrix>([^<]+)<\/Matrix>/i);
		if (matrixMatch?.[1]) {
			const nums = matrixMatch[1].trim().split(/[\s,]+/).map(Number);
			const matrixResult = matrix4x4Schema.safeParse(nums);
			if (matrixResult.success) {
				metadata.matrix = matrixResult.data;
			}
		}
	}

	return metadata;
}
