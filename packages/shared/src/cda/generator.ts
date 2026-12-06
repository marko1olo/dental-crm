/**
 * ═══════════════════════════════════════════════════════════════════════════
 * UNIFIED EGISZ REMD CDA R2 XML GENERATOR (МИНЗДРАВ РФ)
 * Central routing and generation facade for SEMD 101, 104, and 043-1u.
 * ═══════════════════════════════════════════════════════════════════════════
 */

import { canonicalizeCdaXml } from "./c14n.js";
import { isPlainRecord } from "../apiClient/httpClient.js";
import { generateSemd101Xml } from "./generator101.js";
import { generateSemd104Xml } from "./generator104.js";
import { generateSemd043_1uXml } from "./generator043_1u.js";
import {
	cdaSemd101Schema,
	cdaSemd104Schema,
	cdaSemd043_1uSchema,
} from "./schemas.js";

export const generateSemd043uXml = generateSemd101Xml;
export const generateSemd103Xml = generateSemd101Xml;
export const generateSemd108Xml = generateSemd101Xml;
export const generateSemd109Xml = generateSemd043_1uXml;
export { generateSemd043_1uXml };
export { generateSemd105Xml, type CdaSemd105Params } from "../egisz/cdaSemd105Generator.js";
import type {
	CdaGenerationResult,
	SemdDocKind,
} from "./types.js";
import { validateCdaParams } from "./validator.js";

/**
 * Universal generator for Russian EGISZ REMD CDA Release 2 XML documents.
 * Validates input parameters against statutory rules, produces valid HL7 CDA R2 XML,
 * and canonicalizes it for digital signing (ГОСТ Р 34.10-2012 / УКЭП).
 */
export function generateCdaXml(params: unknown): CdaGenerationResult {
	const validation = validateCdaParams(params);
	if (!validation.valid) {
		return {
			success: false,
			errors: validation.errors,
			issues: validation.issues,
		};
	}

	const rawKind = isPlainRecord(params) && typeof params.docKind === "string" ? params.docKind : "101";
	let xml = "";
	let docType: SemdDocKind = "101";

	if (rawKind === "104") {
		const parsed = cdaSemd104Schema.parse(params);
		xml = generateSemd104Xml(parsed);
		docType = parsed.docKind;
	} else if (
		rawKind === "043-1u" ||
		rawKind === "0431u" ||
		rawKind === "109"
	) {
		const parsed = cdaSemd043_1uSchema.parse(params);
		xml = generateSemd043_1uXml(parsed);
		docType = parsed.docKind;
	} else {
		const parsed = cdaSemd101Schema.parse(params);
		xml = generateSemd101Xml(parsed);
		docType = parsed.docKind;
	}

	const canonicalXml = canonicalizeCdaXml(xml);

	return {
		success: true,
		xml,
		canonicalXml,
		docType,
	};
}
