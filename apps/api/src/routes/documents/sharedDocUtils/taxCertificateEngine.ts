import { createHash } from "node:crypto";
import type {
	ClinicProfile,
	GeneratedDocument,
	Patient,
	Payment,
	TaxPaymentSnapshot,
	TaxXmlSourceSnapshot,
	FnsIdentityDocument,
	FnsKinshipCode,
	FnsTaxPayload,
} from "@dental/shared";
import {
	buildFnsKnd1151156Xml as sharedBuildFnsKnd1151156Xml,
	cleanDigits,
	generateFnsFileNameAndId as sharedGenerateFnsFileNameAndId,
	isNonMedicalGood,
	kopecksToNumericString,
	parseFio,
	parseKopecks,
	preflightValidatePayload,
	resolveTaxDeductionCategoryShared,
	sumKopecks,
	validateFnsNdflXmlStructure,
	FNS_ORDER_824_NAME,
	FNS_XSD_VERSION_501,
	KND_1151156,
	KND_1184043,
} from "@dental/shared";
import { repairMojibakeText } from "../../../text/repairMojibake.js";
import { requireSafeKopecksNumber } from "../../../core/safeJson.js";
import { getDocumentsByPatientId } from "../../../db/documentQuery.js";
import type { TenantDb } from "../../../db/rls.js";
import {
	isRetailOrNonMedicalPayment,
	paymentIdsForTaxDocument,
	receiptKeysForTaxDocument,
	taxDocumentDuplicateSensitive,
	taxPaymentSnapshotTotalRub,
	taxPaymentsForDocumentScope,
} from "../../../documents/taxPaymentSnapshot.js";
import {
	normalizeTaxApplicationRelationship,
	normalizedDocumentChainValue,
	type TaxCertificateAnnualTaxpayerScope,
} from "./types.js";

export function normalizedTaxpayerInn(
	value: string | null | undefined,
): string {
	return (value ?? "").replace(/\D+/g, "");
}

function paymentAnnualTaxpayerScope(
	payment: Payment,
): TaxCertificateAnnualTaxpayerScope {
	const relationship =
		normalizeTaxApplicationRelationship(payment.payerRelationship) ??
		normalizedDocumentChainValue(payment.payerRelationship);
	return {
		inn: normalizedTaxpayerInn(payment.payerInn),
		identityKey: [
			normalizedDocumentChainValue(payment.payerFullName),
			normalizedDocumentChainValue(payment.payerBirthDate),
			normalizedDocumentChainValue(payment.payerIdentityDocument),
			relationship,
		].join("|"),
	};
}

function annualTaxpayerScopesForDocument(
	document: GeneratedDocument,
	payments: readonly Payment[] = [],
): TaxCertificateAnnualTaxpayerScope[] {
	const scopes = new Map<string, TaxCertificateAnnualTaxpayerScope>();
	const addScope = (scope: TaxCertificateAnnualTaxpayerScope) => {
		const key = scope.inn
			? `inn:${scope.inn}`
			: `identity:${scope.identityKey}`;
		if (scope.inn || scope.identityKey.replace(/\|/g, ""))
			scopes.set(key, scope);
	};

	for (const payment of taxPaymentsForDocumentScope(document, payments)) {
		addScope(paymentAnnualTaxpayerScope(payment));
	}

	const documentInn =
		normalizedTaxpayerInn(document.taxPayerInn) ||
		normalizedTaxpayerInn(document.taxPaymentSnapshot?.taxPayerInn);
	if (documentInn) {
		addScope({ inn: documentInn, identityKey: "" });
	}

	return [...scopes.values()];
}

function annualTaxpayerScopesOverlap(
	left: readonly TaxCertificateAnnualTaxpayerScope[],
	right: readonly TaxCertificateAnnualTaxpayerScope[],
): boolean {
	for (const leftScope of left) {
		for (const rightScope of right) {
			if (leftScope.inn && rightScope.inn && leftScope.inn === rightScope.inn)
				return true;
			if (
				leftScope.identityKey &&
				rightScope.identityKey &&
				leftScope.identityKey === rightScope.identityKey
			)
				return true;
		}
	}
	return false;
}

export async function findIssuedDuplicateTaxCertificate(
	document: GeneratedDocument,
	payments: readonly Payment[],
	tx?: TenantDb | undefined,
): Promise<GeneratedDocument | null> {
	const allDocuments = await getDocumentsByPatientId(
		document.organizationId,
		document.patientId,
		tx,
	);
	if (!taxDocumentDuplicateSensitive(document.kind) || !document.taxYear)
		return null;
	const targetAnnualScopes = annualTaxpayerScopesForDocument(document, payments);
	const targetReceiptKeys = receiptKeysForTaxDocument(document, payments);
	const targetPaymentIds = paymentIdsForTaxDocument(document, payments);
	if (
		!targetAnnualScopes.length &&
		!targetReceiptKeys.size &&
		!targetPaymentIds.size
	)
		return null;

	for (const candidate of allDocuments) {
		if (candidate.patientId !== document.patientId) continue;
		if (candidate.taxYear !== document.taxYear) continue;
		if (candidate.status !== "issued") continue;
		if (candidate.kind !== document.kind) continue;
		if (candidate.organizationId !== document.organizationId) continue;
		if (candidate.id === document.id) continue;

		const candidateAnnualScopes = annualTaxpayerScopesForDocument(candidate, payments);
		if (annualTaxpayerScopesOverlap(targetAnnualScopes, candidateAnnualScopes))
			return candidate;

		const candidateReceiptKeys = receiptKeysForTaxDocument(candidate, payments);
		let hasReceiptKey = false;
		for (const key of candidateReceiptKeys) {
			if (targetReceiptKeys.has(key)) {
				hasReceiptKey = true;
				break;
			}
		}
		if (hasReceiptKey) return candidate;

		const candidatePaymentIds = paymentIdsForTaxDocument(candidate, payments);
		let hasPaymentId = false;
		for (const id of candidatePaymentIds) {
			if (targetPaymentIds.has(id)) {
				hasPaymentId = true;
				break;
			}
		}
		if (hasPaymentId) return candidate;
	}

	return null;
}

export function taxSnapshotDocument(
	document: GeneratedDocument,
	snapshot: TaxPaymentSnapshot | null,
): GeneratedDocument {
	if (!snapshot) return document;
	return {
		...document,
		totalAmountRub: taxPaymentSnapshotTotalRub(snapshot),
		taxPaymentSnapshot: snapshot,
	};
}

function cloneSnapshotValue<T>(value: T): T {
	return structuredClone(value);
}

export function taxXmlSourceSnapshotSha256(
	snapshot: TaxXmlSourceSnapshot | null | undefined,
): string | null {
	if (!snapshot) return null;
	return createHash("sha256")
		.update(JSON.stringify(snapshot), "utf8")
		.digest("hex");
}

export function taxXmlSourceSnapshotForIssue(
	document: GeneratedDocument,
	patient: Patient,
	snapshot: TaxPaymentSnapshot | null,
	issuedAt: string,
	clinicProfile?: ClinicProfile | null,
	resolvedClinicTimeZone?: string | null,
): TaxXmlSourceSnapshot | null {
	if (document.kind !== "tax_deduction_certificate" || !snapshot) return null;
	if (!clinicProfile) return null;
	const profile = cloneSnapshotValue(clinicProfile);
	const resolvedTz = resolvedClinicTimeZone?.trim();
	if (resolvedTz && !profile.timezone?.trim()) {
		profile.timezone = resolvedTz;
	}
	return {
		createdAt: issuedAt,
		patient: cloneSnapshotValue(patient),
		clinicProfile: profile,
		payments: snapshot.payments.map((payment) => cloneSnapshotValue(payment)),
	};
}

export function frozenTaxXmlPatient(
	document: GeneratedDocument,
	fallbackPatient: Patient,
): Patient {
	return document.taxXmlSourceSnapshot?.patient ?? fallbackPatient;
}

export function frozenTaxXmlClinicProfile(
	document: GeneratedDocument,
	fallbackClinicProfile: ClinicProfile,
): ClinicProfile {
	return document.taxXmlSourceSnapshot?.clinicProfile ?? fallbackClinicProfile;
}

export function frozenTaxXmlPayments(
	document: GeneratedDocument,
	fallbackPayments: Payment[],
): Payment[] {
	return document.taxXmlSourceSnapshot?.payments ?? fallbackPayments;
}

export function configuredTaxOfficeCode(): string | null {
	return (
		process.env.DENTE_FNS_TAX_OFFICE_CODE?.trim() ||
		process.env.FNS_TAX_OFFICE_CODE?.trim() ||
		null
	);
}

/**
 * Единый источник истины для кода ИФНС (4 цифры):
 * explicitCode -> clinic_settings_v2['clinic.legal.tax_office_code'] -> env DENTE_FNS_TAX_OFFICE_CODE / FNS_TAX_OFFICE_CODE.
 * Без молчаливых фолбэков "7700"/"7701"/"0000" или inn.slice(0,4).
 */
export async function resolveEffectiveTaxOfficeCode(
	organizationId: string,
	tx: import("../../../db/rls.js").TenantDb,
	explicitCode?: string | null | undefined,
): Promise<string | null> {
	const cleanExplicit = cleanDigits(explicitCode ?? "");
	if (cleanExplicit.length === 4) {
		return cleanExplicit;
	}
	const { resolveEffectiveSettings } = await import(
		"../../../services/settings/clinicSettingsEngine.js"
	);
	const settings = await resolveEffectiveSettings(organizationId, {
		keys: ["clinic.legal.tax_office_code"],
		tx,
	});
	const rawDbValue = settings["clinic.legal.tax_office_code"]?.value;
	if (typeof rawDbValue === "string") {
		const cleanDb = cleanDigits(rawDbValue);
		if (cleanDb.length === 4) {
			return cleanDb;
		}
	}
	const envCode = cleanDigits(configuredTaxOfficeCode() ?? "");
	return envCode.length === 4 ? envCode : null;
}


export type Knd1151156XmlContext = {
	clinicProfile: ClinicProfile;
	payments: Payment[];
	taxOfficeCode: string | null;
	encoding?: "UTF-8" | "windows-1251" | undefined;
	certificateKind?: "1" | "2" | "3" | undefined;
	correctionNumber?: number | undefined;
	signatoryRole?: "1" | "2" | undefined;
	powerOfAttorneyNumber?: string | null | undefined;
};

export type Knd1151156XmlResult =
	| { ok: true; fileName: string; xml: string; warnings: string[] }
	| { ok: false; statusCode: 409; error: string };

export const KND_1151156_PRINT_FORM_CODE = KND_1151156;
export const FNS_MEDICAL_EXPENSE_XML_KND = KND_1184043;
export const FNS_MEDICAL_EXPENSE_XML_VERSION = FNS_XSD_VERSION_501;
export const FNS_MEDICAL_EXPENSE_ORDER = FNS_ORDER_824_NAME;

export { preflightValidatePayload };

export function buildFnsKnd1151156Xml(
	payload: FnsTaxPayload,
	customUuid?: string,
) {
	return sharedBuildFnsKnd1151156Xml(
		{
			...payload,
			filePrefix: payload.filePrefix || "UT_SVOPLMEDUSL",
		},
		customUuid,
	);
}

export function generateFnsFileNameAndId(
	taxOfficeCode: string,
	senderInn: string,
	senderKpp: string | undefined | null,
	dateStr: string,
	customUuid?: string,
	filePrefix: string = "UT_SVOPLMEDUSL",
): { fileName: string; fileId: string; uuid: string } {
	return sharedGenerateFnsFileNameAndId(
		taxOfficeCode,
		senderInn,
		senderKpp,
		dateStr,
		customUuid,
		filePrefix,
	);
}

interface TaxReceiptLineItem {
	name?: string | undefined;
	amountRub?: number | undefined;
	amountKopecks?: number | bigint | undefined;
	code804n?: string | undefined;
	category?: string | undefined;
}

function readOptionalStringProp(obj: object, key: string): string | null | undefined {
	const value: unknown = Reflect.get(obj, key);
	if (typeof value === "string" || value === null || value === undefined) return value;
	return undefined;
}

function readOptionalBigIntKopecks(
	obj: object,
	kopecksKey: string,
	rubKey?: string,
	fallbackKey?: string,
): bigint | undefined {
	const rawKopecks: unknown = Reflect.get(obj, kopecksKey);
	if (typeof rawKopecks === "bigint") return rawKopecks;
	if (typeof rawKopecks === "number" && Number.isFinite(rawKopecks)) {
		return BigInt(Math.round(rawKopecks));
	}
	if (rubKey) {
		const rawRub: unknown = Reflect.get(obj, rubKey);
		if (typeof rawRub === "number" || typeof rawRub === "string") {
			return BigInt(parseKopecks(rawRub));
		}
	}
	if (fallbackKey) {
		const rawFallback: unknown = Reflect.get(obj, fallbackKey);
		if (typeof rawFallback === "number" || typeof rawFallback === "string") {
			return BigInt(parseKopecks(rawFallback));
		}
	}
	return undefined;
}

function parseTaxReceiptLineItems(raw: unknown): TaxReceiptLineItem[] {
	if (!Array.isArray(raw)) return [];
	const items: TaxReceiptLineItem[] = [];
	for (const entry of raw) {
		if (typeof entry !== "object" || entry === null) continue;
		const name: unknown = Reflect.get(entry, "name");
		const amountRub: unknown = Reflect.get(entry, "amountRub");
		const amountKopecks: unknown = Reflect.get(entry, "amountKopecks");
		const code804n: unknown = Reflect.get(entry, "code804n");
		const category: unknown = Reflect.get(entry, "category");
		items.push({
			name: typeof name === "string" ? name : undefined,
			amountRub: typeof amountRub === "number" ? amountRub : undefined,
			amountKopecks:
				typeof amountKopecks === "bigint" || typeof amountKopecks === "number"
					? amountKopecks
					: undefined,
			code804n: typeof code804n === "string" ? code804n : undefined,
			category: typeof category === "string" ? category : undefined,
		});
	}
	return items;
}

function readTaxPaymentItems(payment: Payment): TaxReceiptLineItem[] {
	const directItems = parseTaxReceiptLineItems(Reflect.get(payment, "items"));
	if (directItems.length > 0) return directItems;
	const receipt: unknown = Reflect.get(payment, "fiscalReceipt");
	if (typeof receipt === "object" && receipt !== null) {
		return parseTaxReceiptLineItems(Reflect.get(receipt, "items"));
	}
	return [];
}

function cleanString(str?: string | null): string | undefined {
	if (!str) return undefined;
	const trimmed = repairMojibakeText(str).trim();
	return trimmed.length > 0 ? trimmed : undefined;
}

function compactDocumentNumber(doc: GeneratedDocument): string {
	const rawNum = Reflect.get(doc, "number");
	const rawDocNum = Reflect.get(doc, "documentNumber");
	const candidate =
		typeof rawNum === "string"
			? rawNum
			: typeof rawDocNum === "string"
				? rawDocNum
				: doc.id;
	const raw = cleanDigits(candidate);
	return raw.length > 0 ? raw : "1";
}

function mapRelationshipToKinshipCode(relationship?: string | null): FnsKinshipCode {
	if (!relationship) return "1";
	const norm = relationship.trim().toLowerCase();
	if (["self", "patient", "пациент", "сам пациент", "сама пациентка", "1"].includes(norm)) {
		return "1";
	}
	if (["spouse", "супруг", "супруга", "муж", "жена", "2"].includes(norm)) {
		return "2";
	}
	if (["parent", "родитель", "мать", "отец", "3"].includes(norm)) {
		return "3";
	}
	if (["child", "ребенок", "сын", "дочь", "подопечный", "4"].includes(norm)) {
		return "4";
	}
	if (["ward", "брат", "сестра", "5"].includes(norm)) {
		return "5";
	}
	return "1";
}

const VALID_FNS_IDENTITY_DOC_CODES: ReadonlySet<string> = new Set([
	"21",
	"03",
	"07",
	"10",
	"12",
	"14",
	"91",
]);

type ParsedIdentityDocResult =
	| { ok: true; doc: FnsIdentityDocument | undefined }
	| { ok: false; error: string };

function readExplicitIdentityDocTypeCode(
	source: object | null | undefined,
	keys: readonly string[],
): string | undefined {
	if (!source) return undefined;
	for (const key of keys) {
		const value = cleanString(readOptionalStringProp(source, key));
		if (value) return value;
	}
	return undefined;
}

function parseIdentityDoc(
	raw?: string | null,
	explicitDocTypeCode?: string | null,
): ParsedIdentityDocResult {
	const cleanCode = cleanString(explicitDocTypeCode);
	if (cleanCode && !VALID_FNS_IDENTITY_DOC_CODES.has(cleanCode)) {
		return {
			ok: false,
			error: `Неподдерживаемый код вида документа (${cleanCode}) для справки КНД 1151156. Укажите допустимый код ФНС (21, 03, 07, 10, 12, 14 или 91).`,
		};
	}
	const clean = cleanString(raw);
	if (!clean) return { ok: true, doc: undefined };
	if (cleanCode) {
		return {
			ok: true,
			doc: {
				docTypeCode: cleanCode,
				seriesAndNumber: clean,
			},
		};
	}

	const lower = clean.toLocaleLowerCase("ru-RU").replace(/ё/g, "е");
	if (/(?:паспорт\s+иностран|иностранн\p{L}*\s+паспорт|зарубежн\p{L}*\s+паспорт|foreign\s+passport)/iu.test(lower)) {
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
	if (
		/(?:паспорт\s+(?:гражданина\s+)?(?:рф|росси)|^паспорт\s+\d{2}\s*\d{2}\s*\d{6}(?:\D|$)|^\d{4}\s+\d{6}$|^\d{2}\s+\d{2}\s+\d{6}$)/iu.test(
			lower,
		)
	) {
		return { ok: true, doc: { docTypeCode: "21", seriesAndNumber: clean } };
	}

	return {
		ok: false,
		error: `Не удалось однозначно определить вид документа личности («${clean}») для XML КНД 1151156. Укажите тип документа явно (например, «Паспорт РФ», «Паспорт иностранного гражданина», «Свидетельство о рождении» или «ВНЖ»).`,
	};
}

type ResolvedSignatoryRoleResult =
	| { ok: true; role: "1" | "2" }
	| { ok: false; error: string };

function resolveFnsSignatoryRole(
	clinicProfile: ClinicProfile,
	contextSignatoryRole?: "1" | "2" | null | undefined,
): ResolvedSignatoryRoleResult {
	const rawExplicit =
		contextSignatoryRole ??
		readOptionalStringProp(clinicProfile, "signatoryRole") ??
		readOptionalStringProp(clinicProfile, "signerType");
	if (rawExplicit !== undefined && rawExplicit !== null && rawExplicit.trim() !== "") {
		const trimmed = rawExplicit.trim();
		if (trimmed === "1" || trimmed === "2") {
			return { ok: true, role: trimmed };
		}
		return {
			ok: false,
			error: `Некорректный признак подписанта (${trimmed}) для XML КНД 1151156. Укажите 1 (руководитель) или 2 (уполномоченный представитель).`,
		};
	}

	const titleRaw = cleanString(clinicProfile.signatoryTitle);
	if (!titleRaw) {
		return {
			ok: false,
			error:
				"Для XML КНД 1151156 укажите должность подписанта в настройках организации (например, «Главный врач», «Генеральный директор» или «Представитель по доверенности»).",
		};
	}

	const normalizedTitle = titleRaw.toLocaleLowerCase("ru-RU").replace(/ё/g, "е");
	if (
		/(?:представител|доверенност|уполномочен|бухгалтер|администратор|заместител|и\.?\s*о\.?|врио|менеджер|секретар|кассир|директор\s+по\s+|начальник|руководител\p{L}*\s+отдела)/iu.test(
			normalizedTitle,
		)
	) {
		return { ok: true, role: "2" };
	}
	if (
		/(?:генеральн\p{L}*\s+директор|(?<![\p{L}\d])директор(?![\p{L}\d])|руководител|главн\p{L}*\s+врач|главврач|индивидуальн\p{L}*\s+предпринимател|(?<![\p{L}\d])ип(?![\p{L}\d])|собственник|владелец|управляющ)/iu.test(
			normalizedTitle,
		)
	) {
		return { ok: true, role: "1" };
	}
	return {
		ok: false,
		error: `Не удалось однозначно определить признак подписанта по должности «${titleRaw}» для XML КНД 1151156. Укажите должность руководителя или представителя по доверенности.`,
	};
}

export function buildKnd1151156Xml(
	document: GeneratedDocument,
	patient: Patient,
	context: Knd1151156XmlContext,
): Knd1151156XmlResult {
	if (document.kind !== "tax_deduction_certificate") {
		return {
			ok: false,
			statusCode: 409,
			error: "XML КНД 1151156 доступен только для справки об оплате медицинских услуг с 2024 года.",
		};
	}
	if (!document.taxYear || document.taxYear < 2024) {
		return {
			ok: false,
			statusCode: 409,
			error: "XML КНД 1151156 требует налоговый год 2024 или позже.",
		};
	}

	const cleanTaxOffice = cleanDigits(context.taxOfficeCode);
	if (cleanTaxOffice.length !== 4) {
		return {
			ok: false,
			statusCode: 409,
			error: "Для XML КНД 1151156 укажите в серверных настройках 4-значный код налогового органа.",
		};
	}

	if (!document.issuedAt) {
		return {
			ok: false,
			statusCode: 409,
			error:
				"У документа нет даты выдачи, а в XML для налоговой она обязательна: по ней налоговая " +
				"относит расход к году вычета. Выдайте документ — дата появится при выдаче — и повторите " +
				"выгрузку. Подставить сегодняшнее число нельзя: пациент получил бы отказ из-за чужого года.",
		};
	}

	const clinicProfile = context.clinicProfile;

	const clinicInn = cleanDigits(clinicProfile.inn);
	if (clinicInn.length !== 10 && clinicInn.length !== 12) {
		return {
			ok: false,
			statusCode: 409,
			error:
				"Для XML-выгрузки по форме КНД 1151156 нужен корректный ИНН клиники (10 знаков для юрлица или 12 знаков для ИП).",
		};
	}

	const scopedPayments = taxPaymentsForDocumentScope(
		document,
		context.payments,
		[],
		context.clinicProfile?.timezone,
	);
	if (!scopedPayments.length) {
		return {
			ok: false,
			statusCode: 409,
			error:
				"Для XML-выгрузки по форме КНД 1151156 нужен хотя бы один оплаченный платеж за указанный налоговый год.",
		};
	}

	const invalidCodePayment = scopedPayments.find(
		(p) => p.taxDeductionCode && p.taxDeductionCode !== "1" && p.taxDeductionCode !== "2",
	);
	if (invalidCodePayment) {
		return {
			ok: false,
			statusCode: 409,
			error:
				"Для XML КНД 1151156 каждый платеж должен иметь код услуги 1 или 2.",
		};
	}

	// Проверка единого плательщика по ВСЕМ выбранным чекам
	const firstPayment = scopedPayments[0];
	if (!firstPayment) {
		return {
			ok: false,
			statusCode: 409,
			error: "Список платежей пуст.",
		};
	}

	const resolveEffectivePayer = (p: Payment) => {
		const selfPayer =
			!p.payerFullName ||
			p.payerRelationship === "self" ||
			p.payerRelationship === "patient";
		return {
			selfPayer,
			fullName: normalizedDocumentChainValue(
				cleanString(p.payerFullName) || cleanString(patient.fullName),
			),
			inn: normalizedTaxpayerInn(
				cleanString(p.payerInn) ||
					(selfPayer && p.payerInn === undefined
						? cleanString(patient.administrativeProfile?.taxpayerInn)
						: undefined),
			),
			birthDate: normalizedDocumentChainValue(
				cleanString(p.payerBirthDate) || cleanString(patient.birthDate),
			),
			identityDoc: normalizedDocumentChainValue(
				cleanString(p.payerIdentityDocument) ||
					(selfPayer && p.payerIdentityDocument === undefined
						? cleanString(patient.administrativeProfile?.identityDocument)
						: undefined),
			),
			kinship: mapRelationshipToKinshipCode(p.payerRelationship),
		};
	};

	const firstEffective = resolveEffectivePayer(firstPayment);
	for (const paymentItem of scopedPayments.slice(1)) {
		const curr = resolveEffectivePayer(paymentItem);
		const innMismatch =
			curr.inn && firstEffective.inn && curr.inn !== firstEffective.inn;
		const identityMismatch =
			curr.identityDoc &&
			firstEffective.identityDoc &&
			curr.identityDoc !== firstEffective.identityDoc;
		if (
			curr.kinship !== firstEffective.kinship ||
			curr.fullName !== firstEffective.fullName ||
			curr.birthDate !== firstEffective.birthDate ||
			Boolean(innMismatch) ||
			Boolean(identityMismatch)
		) {
			return {
				ok: false,
				statusCode: 409,
				error:
					"Налоговый документ не может смешивать платежи разных налогоплательщиков. Разделите чеки по разным справкам.",
			};
		}
	}

	const isSelfPayer = firstEffective.selfPayer;

	const payerFullNameStr = cleanString(firstPayment.payerFullName) || cleanString(patient.fullName);
	if (!payerFullNameStr) {
		return {
			ok: false,
			statusCode: 409,
			error: "Не указано ФИО налогоплательщика. Формирование официальной справки ФНС невозможно.",
		};
	}
	const payerFio = parseFio(payerFullNameStr);
	const payerInn = cleanString(firstPayment.payerInn) || (isSelfPayer && firstPayment.payerInn === undefined ? cleanString(patient.administrativeProfile?.taxpayerInn) : undefined);
	const payerBirthDate = cleanString(firstPayment.payerBirthDate) || cleanString(patient.birthDate);
	if (!payerBirthDate) {
		return {
			ok: false,
			statusCode: 409,
			error: "Не указана дата рождения налогоплательщика. Поле обязательно для формата ФНС КНД 1151156.",
		};
	}
	const payerIdentityRaw =
		firstPayment.payerIdentityDocument !== undefined
			? firstPayment.payerIdentityDocument
			: isSelfPayer
				? patient.administrativeProfile?.identityDocument
				: undefined;
	const payerIdentityDocType =
		readExplicitIdentityDocTypeCode(firstPayment, [
			"payerIdentityDocumentType",
			"payerIdentityDocTypeCode",
			"payerDocTypeCode",
		]) ??
		(isSelfPayer && firstPayment.payerIdentityDocument === undefined
			? readExplicitIdentityDocTypeCode(patient.administrativeProfile, [
					"identityDocumentType",
					"identityDocTypeCode",
					"docTypeCode",
				])
			: undefined);
	const payerIdentityParsed = parseIdentityDoc(payerIdentityRaw, payerIdentityDocType);
	if (!payerIdentityParsed.ok) {
		return {
			ok: false,
			statusCode: 409,
			error: payerIdentityParsed.error,
		};
	}
	const payerIdentity = payerIdentityParsed.doc;
	if (!payerInn && !payerIdentity) {
		return {
			ok: false,
			statusCode: 409,
			error:
				"Для XML КНД 1151156 нужны ФИО, дата рождения и 12-значный ИНН либо документ личности налогоплательщика с датой выдачи.",
		};
	}

	const kinshipCode = mapRelationshipToKinshipCode(firstPayment.payerRelationship);

	const patientFullNameStr = cleanString(patient.fullName);
	if (!patientFullNameStr) {
		return {
			ok: false,
			statusCode: 409,
			error: "Не указано ФИО пациента. Формирование официальной справки ФНС невозможно.",
		};
	}
	const patientFio = parseFio(patientFullNameStr);
	const patientBirthDate = cleanString(patient.birthDate);
	if (!patientBirthDate) {
		return {
			ok: false,
			statusCode: 409,
			error: "Не указана дата рождения пациента. Поле обязательно для формата ФНС КНД 1151156.",
		};
	}
	const patientInn = cleanString(patient.administrativeProfile?.taxpayerInn);
	const patientIdentityDocType = readExplicitIdentityDocTypeCode(
		patient.administrativeProfile,
		["identityDocumentType", "identityDocTypeCode", "docTypeCode"],
	);
	const patientIdentityParsed = parseIdentityDoc(
		patient.administrativeProfile?.identityDocument,
		patientIdentityDocType,
	);
	if (!isSelfPayer && !patientIdentityParsed.ok) {
		return {
			ok: false,
			statusCode: 409,
			error: patientIdentityParsed.error,
		};
	}
	const patientIdentity = patientIdentityParsed.ok ? patientIdentityParsed.doc : undefined;

	if (!isSelfPayer && !patientInn && !patientIdentity) {
		return {
			ok: false,
			statusCode: 409,
			error:
				"Если налогоплательщик и пациент разные, для XML КНД 1151156 нужны ФИО, дата рождения и 12-значный ИНН либо документ личности пациента с датой выдачи.",
		};
	}

	// Точный подсчет в BIGINT копейках с поддержкой смешанных чеков (DOC-07 Fix + W09 BigInt)
	let code1KopecksBi = 0n;
	let code2KopecksBi = 0n;

	for (const p of scopedPayments) {
		if (isRetailOrNonMedicalPayment(p)) continue;

		const rawAmountKopBi =
			readOptionalBigIntKopecks(p, "amountKopecks", "amountRub", "amount") ?? 0n;

		const c1ExplicitBi = readOptionalBigIntKopecks(
			p,
			"code1AmountKopecks",
			"code1AmountRub",
		);
		const c2ExplicitBi = readOptionalBigIntKopecks(
			p,
			"code2AmountKopecks",
			"code2AmountRub",
		);
		const items = readTaxPaymentItems(p);

		if (rawAmountKopBi <= 0n) continue;

		if (c1ExplicitBi !== undefined || c2ExplicitBi !== undefined) {
			const c1Raw = c1ExplicitBi !== undefined && c1ExplicitBi > 0n ? c1ExplicitBi : 0n;
			const c2Raw = c2ExplicitBi !== undefined && c2ExplicitBi > 0n ? c2ExplicitBi : 0n;
			if (c1ExplicitBi !== undefined && c2ExplicitBi !== undefined) {
				const explicitSum = c1Raw + c2Raw;
				if (explicitSum > rawAmountKopBi && explicitSum > 0n) {
					const scaled2 =
						c1Raw === 0n
							? rawAmountKopBi
							: (c2Raw * rawAmountKopBi) / explicitSum;
					const scaled1 = c1Raw > 0n ? rawAmountKopBi - scaled2 : 0n;
					code1KopecksBi += scaled1;
					code2KopecksBi += scaled2;
				} else {
					code1KopecksBi += c1Raw;
					code2KopecksBi += c2Raw;
				}
			} else if (c1ExplicitBi !== undefined) {
				const capped1 = c1Raw < rawAmountKopBi ? c1Raw : rawAmountKopBi;
				code1KopecksBi += capped1;
				code2KopecksBi += rawAmountKopBi > capped1 ? rawAmountKopBi - capped1 : 0n;
			} else {
				const capped2 = c2Raw < rawAmountKopBi ? c2Raw : rawAmountKopBi;
				code2KopecksBi += capped2;
				code1KopecksBi += rawAmountKopBi > capped2 ? rawAmountKopBi - capped2 : 0n;
			}
		} else if (items.length > 0) {
			let medCode1Kop = 0n;
			let medCode2Kop = 0n;
			for (const it of items) {
				if (isNonMedicalGood(it.name, it.category)) continue;
				const itKop =
					typeof it.amountKopecks === "bigint"
						? it.amountKopecks
						: typeof it.amountKopecks === "number"
							? BigInt(Math.round(it.amountKopecks))
							: it.amountRub != null
								? BigInt(parseKopecks(it.amountRub))
								: 0n;
				if (itKop <= 0n) continue;
				const isCode2 =
					it.category === "2" ||
					(it.category !== "1" &&
						resolveTaxDeductionCategoryShared(it.code804n, it.name) === "2");
				if (isCode2) {
					medCode2Kop += itKop;
				} else {
					medCode1Kop += itKop;
				}
			}
			const medTotalKop = medCode1Kop + medCode2Kop;
			if (medTotalKop > rawAmountKopBi && medTotalKop > 0n) {
				const scaled2 =
					medCode1Kop === 0n
						? rawAmountKopBi
						: (medCode2Kop * rawAmountKopBi) / medTotalKop;
				const scaled1 = medCode1Kop > 0n ? rawAmountKopBi - scaled2 : 0n;
				code1KopecksBi += scaled1;
				code2KopecksBi += scaled2;
			} else {
				code1KopecksBi += medCode1Kop;
				code2KopecksBi += medCode2Kop;
			}
		} else if (
			p.taxDeductionCode === "2" ||
			(!p.taxDeductionCode &&
				resolveTaxDeductionCategoryShared(
					readOptionalStringProp(p, "code804n") ?? undefined,
					readOptionalStringProp(p, "serviceName") ?? undefined,
				) === "2")
		) {
			code2KopecksBi += rawAmountKopBi;
		} else {
			code1KopecksBi += rawAmountKopBi;
		}
	}

	const code1Kopecks = requireSafeKopecksNumber(code1KopecksBi, "taxCertificate.code1Kopecks");
	const code2Kopecks = requireSafeKopecksNumber(code2KopecksBi, "taxCertificate.code2Kopecks");

	if (code1KopecksBi + code2KopecksBi <= 0n) {
		return {
			ok: false,
			statusCode: 409,
			error:
				"После исключения сопутствующих нелечебных товаров и возвратов сумма медицинских расходов равна нулю.",
		};
	}

	const clinicKpp = cleanDigits(clinicProfile.kpp) || undefined;
	const clinicOgrn = cleanDigits(clinicProfile.ogrn) || undefined;
	if (!clinicOgrn || (clinicOgrn.length !== 13 && clinicOgrn.length !== 15)) {
		return {
			ok: false,
			statusCode: 409,
			error: "Для XML КНД 1151156 укажите корректный ОГРН клиники (13 знаков для юрлица или 15 знаков для ИП) в настройках организации.",
		};
	}

	const clinicLegalName = cleanString(clinicProfile.legalName) || cleanString(clinicProfile.clinicName);
	if (!clinicLegalName) {
		return {
			ok: false,
			statusCode: 409,
			error: "Для XML КНД 1151156 укажите наименование клиники в настройках организации.",
		};
	}

	const clinicDirector =
		cleanString(clinicProfile.signatoryName) ||
		cleanString(readOptionalStringProp(clinicProfile, "directorName"));
	if (!clinicDirector) {
		return {
			ok: false,
			statusCode: 409,
			error: "Для XML КНД 1151156 укажите ФИО руководителя / подписанта клиники в настройках организации.",
		};
	}

	const clinicLicenseNumber =
		cleanString(readOptionalStringProp(clinicProfile, "licenseNumber")) ||
		cleanString(clinicProfile.medicalLicenseNumber);
	const clinicLicenseDate =
		cleanString(readOptionalStringProp(clinicProfile, "licenseDate")) ||
		cleanString(clinicProfile.medicalLicenseIssuedAt);
	const clinicSignatorySnils = cleanString(
		readOptionalStringProp(clinicProfile, "signatorySnils"),
	);
	const firstPaymentPayerSnils = cleanString(
		readOptionalStringProp(firstPayment, "payerSnils"),
	);

	const certificateKind = context.certificateKind ?? "1";
	const correctionNumber =
		context.correctionNumber ?? (certificateKind === "1" ? 0 : 1);
	const encoding = context.encoding ?? "UTF-8";

	const signatoryRoleResult = resolveFnsSignatoryRole(
		clinicProfile,
		context.signatoryRole,
	);
	if (!signatoryRoleResult.ok) {
		return {
			ok: false,
			statusCode: 409,
			error: signatoryRoleResult.error,
		};
	}
	const signatoryPowerOfAttorney =
		cleanString(context.powerOfAttorneyNumber) ||
		cleanString(readOptionalStringProp(clinicProfile, "powerOfAttorneyNumber"));

	const payload: FnsTaxPayload = {
		documentNumber: compactDocumentNumber(document),
		documentDate: document.issuedAt,
		taxYear: document.taxYear,
		taxInspectionCode: cleanTaxOffice,
		certificateKind,
		correctionNumber,
		clinic: {
			inn: clinicInn,
			kpp: clinicKpp,
			ogrn: clinicOgrn || "",
			name: clinicLegalName,
			isIndividualEntrepreneur: clinicInn.length === 12,
			ipFullName:
				clinicInn.length === 12
					? parseFio(clinicDirector || clinicLegalName)
					: undefined,
			directorName: clinicDirector,
			directorSnils: clinicSignatorySnils,
			license: clinicLicenseNumber
				? {
						number: clinicLicenseNumber,
						date: clinicLicenseDate || "",
					}
				: undefined,
		},
		payer: {
			fullName: payerFio,
			inn: payerInn,
			birthDate: payerBirthDate,
			identityDocument: payerIdentity,
			snils: firstPaymentPayerSnils,
		},
		patient: {
			patientKinshipCode: kinshipCode,
			fullName: kinshipCode !== "1" ? patientFio : undefined,
			birthDate: kinshipCode !== "1" ? patientBirthDate : undefined,
			inn: kinshipCode !== "1" ? patientInn : undefined,
			identityDocument: kinshipCode !== "1" ? patientIdentity : undefined,
		},
		expenses: {
			code1AmountKopecks: code1Kopecks,
			code2AmountKopecks: code2Kopecks,
		},
		signatory: {
			signatoryRole: signatoryRoleResult.role,
			fullName: parseFio(clinicDirector),
			snils: clinicSignatorySnils,
			...(signatoryRoleResult.role === "2" && signatoryPowerOfAttorney
				? { powerOfAttorneyNumber: signatoryPowerOfAttorney }
				: {}),
		},
	};

	// Предварительная валидация через канонический валидатор shared
	const preflightIssues = preflightValidatePayload(payload);
	const preflightWarnings = preflightIssues
		.filter((issue) => issue.severity === "warning")
		.map((issue) => `[Предупреждение ФНС]: ${issue.field} — ${issue.message}`);

	const xmlResult = sharedBuildFnsKnd1151156Xml(payload, undefined, {
		encoding,
	});
	const structureValidation = validateFnsNdflXmlStructure(xmlResult.xmlContent);

	if (!structureValidation.isValid) {
		return {
			ok: false,
			statusCode: 409,
			error: `XML КНД 1151156 не прошел валидацию схемы UT_SVOPLMEDUSL 5.01: ${structureValidation.errors.join("; ")}`,
		};
	}

	return {
		ok: true,
		fileName: xmlResult.fileName,
		xml: xmlResult.xmlContent,
		warnings: [
			`Внутренняя структурная предпроверка DENTE пройдена: корень <Файл>, КНД ${FNS_MEDICAL_EXPENSE_XML_KND}, ВерсФорм ${FNS_MEDICAL_EXPENSE_XML_VERSION}, Код 1: ${kopecksToNumericString(code1Kopecks)} руб., Код 2: ${kopecksToNumericString(code2Kopecks)} руб.`,
			`XML собран в строгом соответствии с приказом ФНС РФ № ${FNS_MEDICAL_EXPENSE_ORDER} (XSD UT_SVOPLMEDUSL 5.01).`,
			...preflightWarnings,
		],
	};
}
