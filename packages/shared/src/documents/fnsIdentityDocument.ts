/**
 * FNS identity document type codes SSOT (Order EA-7-11/824@, KND 1151156 / 1184043).
 * Eliminates divergent regex heuristics and silent "21" fallbacks across UI, API, and XML.
 */

export const FNS_IDENTITY_DOC_TYPES = [
	{ code: "21", label: "Паспорт гражданина Российской Федерации" },
	{ code: "03", label: "Свидетельство о рождении" },
	{ code: "07", label: "Военный билет" },
	{ code: "10", label: "Паспорт иностранного гражданина" },
	{ code: "12", label: "Вид на жительство в Российской Федерации" },
	{ code: "14", label: "Временное удостоверение личности гражданина РФ" },
	{ code: "91", label: "Иные документы, признаваемые в РФ" },
] as const;

export type FnsIdentityDocCode = (typeof FNS_IDENTITY_DOC_TYPES)[number]["code"];

export const FNS_IDENTITY_DOC_TYPE_CODES = [
	"21",
	"03",
	"07",
	"10",
	"12",
	"14",
	"91",
] as const satisfies readonly FnsIdentityDocCode[];

export const VALID_FNS_IDENTITY_DOC_CODES: ReadonlySet<string> = new Set<string>(
	FNS_IDENTITY_DOC_TYPE_CODES,
);

export type UiIdentityDocType =
	| "passport_rf"
	| "birth_certificate"
	| "military_id"
	| "foreign_passport"
	| "residence_permit"
	| "temporary_id"
	| "other";

const UI_DOC_TYPE_TO_FNS_CODE: Readonly<Record<UiIdentityDocType, FnsIdentityDocCode>> = {
	passport_rf: "21",
	birth_certificate: "03",
	military_id: "07",
	foreign_passport: "10",
	residence_permit: "12",
	temporary_id: "14",
	other: "91",
};

const FNS_CODE_TO_UI_DOC_TYPE: Readonly<Record<FnsIdentityDocCode, UiIdentityDocType>> = {
	"21": "passport_rf",
	"03": "birth_certificate",
	"07": "military_id",
	"10": "foreign_passport",
	"12": "residence_permit",
	"14": "temporary_id",
	"91": "other",
};

export function isValidFnsIdentityDocTypeCode(
	value: string | null | undefined,
): value is FnsIdentityDocCode {
	if (typeof value !== "string") return false;
	return VALID_FNS_IDENTITY_DOC_CODES.has(value.trim());
}

export function mapUiDocTypeToFnsCode(
	docType: string | null | undefined,
): FnsIdentityDocCode | null {
	if (typeof docType !== "string") return null;
	const trimmed = docType.trim();
	if (isValidFnsIdentityDocTypeCode(trimmed)) return trimmed;
	switch (trimmed) {
		case "passport_rf":
		case "birth_certificate":
		case "military_id":
		case "foreign_passport":
		case "residence_permit":
		case "temporary_id":
		case "other":
			return UI_DOC_TYPE_TO_FNS_CODE[trimmed];
		default:
			return null;
	}
}

export function mapFnsCodeToUiDocType(
	code: string | null | undefined,
): UiIdentityDocType | null {
	if (typeof code !== "string") return null;
	const trimmed = code.trim();
	if (!isValidFnsIdentityDocTypeCode(trimmed)) return null;
	return FNS_CODE_TO_UI_DOC_TYPE[trimmed];
}

export const DEFAULT_IDENTITY_DOC_TYPE_KEYS = [
	"identityDocumentType",
	"identityDocTypeCode",
	"docTypeCode",
] as const;

export function readExplicitIdentityDocTypeCode(
	source: unknown,
	keys: readonly string[] = DEFAULT_IDENTITY_DOC_TYPE_KEYS,
): string | undefined {
	if (typeof source !== "object" || source === null || Array.isArray(source)) {
		return undefined;
	}
	for (const key of keys) {
		const rawVal: unknown = Reflect.get(source, key);
		if (typeof rawVal === "string") {
			const trimmed = rawVal.trim();
			if (trimmed) return trimmed;
		}
	}
	return undefined;
}

export interface ResolvedFnsIdentityDoc {
	readonly docTypeCode: FnsIdentityDocCode;
	readonly seriesAndNumber: string;
}

export type ResolveFnsIdentityDocResult =
	| { readonly ok: true; readonly doc: ResolvedFnsIdentityDoc | undefined }
	| { readonly ok: false; readonly error: string };

/**
 * Single source of truth for resolving an FNS identity document code (`КодВидДок`).
 * - Accepts explicit codes strictly from `FNS_IDENTITY_DOC_TYPE_CODES` (`21/03/07/10/12/14/91`).
 * - Infers code from unambiguous document wording or RU passport pattern (`4510   123456`, `45 10 123456`, `4510123456`).
 * - Fails closed on ambiguous text or invalid explicit codes (never falls back to `"21"`).
 */
export function resolveFnsIdentityDocTypeCode(
	raw?: string | null | undefined,
	explicitDocTypeCode?: string | null | undefined,
): ResolveFnsIdentityDocResult {
	const cleanCode =
		typeof explicitDocTypeCode === "string" ? explicitDocTypeCode.trim() : "";
	if (cleanCode && !isValidFnsIdentityDocTypeCode(cleanCode)) {
		return {
			ok: false,
			error: `Неподдерживаемый код вида документа (${cleanCode}) для справки КНД 1151156. Укажите допустимый код ФНС (21, 03, 07, 10, 12, 14 или 91).`,
		};
	}

	const clean = typeof raw === "string" ? raw.trim() : "";
	if (!clean) return { ok: true, doc: undefined };

	if (cleanCode && isValidFnsIdentityDocTypeCode(cleanCode)) {
		return {
			ok: true,
			doc: {
				docTypeCode: cleanCode,
				seriesAndNumber: clean,
			},
		};
	}

	const lower = clean.toLocaleLowerCase("ru-RU").replaceAll("ё", "е");
	if (
		/(?:паспорт\s+иностран|иностранн\p{L}*\s+паспорт|зарубежн\p{L}*\s+паспорт|загран\p{L}*\s*паспорт|foreign\s+passport)/iu.test(
			lower,
		)
	) {
		return { ok: true, doc: { docTypeCode: "10", seriesAndNumber: clean } };
	}
	if (/(?:вид\s+на\s+жительство|(?<![\p{L}\d])внж(?![\p{L}\d]))/iu.test(lower)) {
		return { ok: true, doc: { docTypeCode: "12", seriesAndNumber: clean } };
	}
	if (/(?:свидетельств\p{L}*\s+о\s+рождени)/iu.test(lower)) {
		return { ok: true, doc: { docTypeCode: "03", seriesAndNumber: clean } };
	}
	if (/(?:военн\p{L}*\s+билет)/iu.test(lower)) {
		return { ok: true, doc: { docTypeCode: "07", seriesAndNumber: clean } };
	}
	if (/(?:временн\p{L}*\s+удостоверени)/iu.test(lower)) {
		return { ok: true, doc: { docTypeCode: "14", seriesAndNumber: clean } };
	}
	// Matches RU passport with optional/multiple spaces: "4510123456", "4510 123456", "4510   123456", "45 10 123456"
	if (
		/(?:паспорт\s+(?:гражданина\s+)?(?:рф|росси)|^паспорт\s+\d{2}\s*\d{2}\s*\d{6}(?:\D|$)|^\d{2}\s*\d{2}\s*\d{6}$)/iu.test(
			lower,
		)
	) {
		return { ok: true, doc: { docTypeCode: "21", seriesAndNumber: clean } };
	}

	return {
		ok: false,
		error: `Не удалось однозначно определить вид документа личности («${clean}») для XML КНД 1151156. Укажите тип документа явно (21, 03, 07, 10, 12, 14 или 91).`,
	};
}
