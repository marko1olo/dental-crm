import {
	DENTE_REPRESENTATIVE_RELATIONSHIP_CATALOG,
	FNS_IDENTITY_DOC_TYPES,
	REPRESENTATIVE_RELATIONSHIP_CATALOG,
	isStatutoryLegalRepresentative,
	mapFnsCodeToUiDocType,
} from "@dental/shared";
import type { IdentityDocType } from "./types";

export {
	DENTE_REPRESENTATIVE_RELATIONSHIP_CATALOG,
	REPRESENTATIVE_RELATIONSHIP_CATALOG,
	isStatutoryLegalRepresentative,
};

export const IDENTITY_DOCUMENT_TYPES: Array<{
	readonly code: IdentityDocType;
	readonly fnsCode: string;
	readonly labelRu: string;
}> = FNS_IDENTITY_DOC_TYPES.map((dt) => ({
	code: mapFnsCodeToUiDocType(dt.code) ?? "other",
	fnsCode: dt.code,
	labelRu: dt.label,
}));

export const REGISTRY_SERVICE_TAGS = [
	"Сложный пациент",
	"Всегда опаздывает",
	"Только утренние часы",
	"Только вечерние часы",
	"Звонить за 2 часа",
	"VIP-пациент",
	"Тревожный / Дентофобия",
	"Строго без задержек",
] as const;

export const DOCTOR_CLINICAL_TAGS = [
	"Дентофобия (страх бормашины)",
	"Выраженный рвотный рефлекс",
	"Аллергическая настороженность",
	"Особенности прикуса / ВНЧС",
	"Беременность / Лактация",
	"Бруксизм",
	"Атипичная реакция на анестезию",
] as const;

export const POPULAR_DMS_COMPANIES = [
	"СОГАЗ",
	"Ингосстрах",
	"АльфаСтрахование",
	"РЕСО-Гарантия",
	"ВСК",
	"Согласие",
	"Ренессанс Страхование",
] as const;
