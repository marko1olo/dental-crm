import { createHash, randomUUID } from "node:crypto";
import {
	buildFnsKnd1151156Xml,
	calculateNdflRefundEstimateKopecks,
	cleanDigits,
	computeKnd1151156MedicalBaseFromAllocations,
	encodeFnsXmlWindows1251,
	findUnencodableWindows1251Chars,
	isNonMedicalGood,
	parseFio,
	preflightValidatePayload,
	resolveValidIanaTimeZone,
	todayDateKeyInTimeZone,
	validateFnsNdflXmlStructure,
	type ExportTksZipBody,
	type FnsIdentityDocument,
	type FnsKinshipCode,
	type FnsTaxPayload,
	type IssueTaxCorrectionBody,
	type TaxBatchPrepareBody,
	type TaxFinancingKind,
	type TaxSubmissionChannel,
	type TaxSubmissionsListQuery,
} from "@dental/shared";
import { and, asc, desc, eq, inArray } from "drizzle-orm";
import yazl from "yazl";
import { executeSignDetachedGost } from "../../crypto/cryptoProCliEngine.js";
import { recordAuditEventInDb } from "../../db/auditQuery.js";
import { type TenantDb, withTenantReadCtx, withTenantWriteCtx } from "../../db/rls.js";
import {
	clinicEncryptedSecrets,
	familyGroups,
	installmentContracts,
	patientRelationships,
	patients,
	paymentFiscalLineAllocations,
	payments,
	serviceCatalogItems,
	taxDeductionSubmissions,
	taxSubmissionPaymentLinks,
	treatmentItems,
	type TaxDeductionSubmissionRow,
} from "../../db/schema.js";
import { getClinicSettingsFromDb } from "../../db/settingsQuery.js";
import { outboundCircuitBreakerRegistry } from "../../lib/outboundCircuitBreaker.js";
import { isPlainRecord } from "../../lib/safeHttpJson.js";
import { createApiLogger, safeLogError } from "../../observability/logger.js";
import { configuredTaxOfficeCode } from "../../routes/documents/sharedDocUtils/taxCertificateEngine.js";
import { enqueueMessage } from "../communications/dispatcher.js";
import { resolveOperationalVaultSecret } from "../settings/clinicSecretVaultService.js";
import { MedLegalDomainError } from "./signingEngine/types.js";

const taxLogger = createApiLogger("taxDeductionBatchService");

const TERMINAL_RETIRED_TAX_STATUSES = new Set([
	"superseded_by_correction",
	"cancelled_999",
]);

function getCalendarYearInTimezone(date: Date, timeZone: string): number {
	try {
		const yearStr = new Intl.DateTimeFormat("en-CA", {
			timeZone,
			year: "numeric",
		}).format(date);
		const parsed = Number.parseInt(yearStr, 10);
		if (Number.isFinite(parsed) && parsed >= 1970 && parsed <= 2100) {
			return parsed;
		}
	} catch (err) {
		taxLogger.warn({ err: safeLogError(err), timeZone }, "Invalid clinic timezone fallback to UTC year");
	}
	return date.getUTCFullYear();
}

function parseIdentityDocString(raw: string | null | undefined): FnsIdentityDocument | undefined {
	if (!raw) return undefined;
	const trimmed = raw.trim();
	if (!trimmed) return undefined;
	return {
		docTypeCode: "21",
		seriesAndNumber: trimmed,
	};
}

function resolveFinancingKind(
	explicitKind: TaxFinancingKind | undefined,
	payment: { method: string; installmentContractId: string | null; note: string | null },
): TaxFinancingKind {
	if (explicitKind) return explicitKind;
	if (payment.installmentContractId) return "clinic_internal_installment";
	if (payment.method === "credit" || payment.method === "installment") {
		const noteLower = (payment.note ?? "").toLowerCase();
		if (noteLower.includes("субсид") || noteLower.includes("0-0-")) {
			return "bank_subsidized_installment";
		}
		return "bank_pos_credit";
	}
	return "direct_cash_card_sbp";
}

function splitPaymentDeductionKopecks(payment: {
	amountKopecks: number;
	taxDeductionCode: string | null;
	fiscalReceipt: unknown;
}): { code1Kopecks: number; code2Kopecks: number } {
	const rawAmount = Math.max(0, Math.trunc(payment.amountKopecks));
	if (rawAmount === 0) return { code1Kopecks: 0, code2Kopecks: 0 };

	const receiptRecord = isPlainRecord(payment.fiscalReceipt)
		? payment.fiscalReceipt
		: null;
	const rawItems = receiptRecord && Array.isArray(receiptRecord.items)
		? receiptRecord.items
		: [];

	if (rawItems.length > 0) {
		let code1 = 0;
		let code2 = 0;
		let matchedAny = false;
		let skippedNonMedical = false;
		for (const item of rawItems) {
			if (!isPlainRecord(item)) continue;
			const lineKop =
				typeof item.amountKopecks === "number"
					? Math.max(0, Math.trunc(item.amountKopecks))
					: 0;
			if (lineKop <= 0) continue;

			const explicitDeductible =
				typeof item.isMedicalTaxDeductible === "boolean"
					? item.isMedicalTaxDeductible
					: undefined;
			const subject =
				typeof item.subject === "string"
					? item.subject
					: typeof item.paymentSubject === "string"
						? item.paymentSubject
						: undefined;
			const category =
				typeof item.fiscalCategory === "string" ? item.fiscalCategory : undefined;
			const itemName = typeof item.name === "string" ? item.name : undefined;
			const nonMedical =
				explicitDeductible === false ||
				category === "retail_goods" ||
				category === "marked_goods" ||
				category === "advance_deposit" ||
				subject === "commodity" ||
				subject === "goods_with_marking" ||
				subject === "goods_without_marking" ||
				isNonMedicalGood(itemName, category);

			if (nonMedical) {
				skippedNonMedical = true;
				continue;
			}

			const itemCode =
				typeof item.taxDeductionCode === "string"
					? item.taxDeductionCode
					: payment.taxDeductionCode;
			if (
				itemCode === "2" ||
				itemCode === "02" ||
				itemCode === "code_2_expensive_treatment"
			) {
				code2 += lineKop;
				matchedAny = true;
			} else if (
				itemCode === "1" ||
				itemCode === "01" ||
				itemCode === "code_1_standard"
			) {
				code1 += lineKop;
				matchedAny = true;
			}
		}
		if (matchedAny || skippedNonMedical) {
			return { code1Kopecks: code1, code2Kopecks: code2 };
		}
	}

	if (
		payment.taxDeductionCode === "2" ||
		payment.taxDeductionCode === "code_2_expensive_treatment"
	) {
		return { code1Kopecks: 0, code2Kopecks: rawAmount };
	}
	return { code1Kopecks: rawAmount, code2Kopecks: 0 };
}

function buildFnsPayloadForSubmission(params: {
	certificateNumber: string;
	issuedDateIso: string;
	taxYear: number;
	taxInspectionCode: string;
	certificateKind: "1" | "2" | "3";
	correctionNumber: number;
	clinicProfile: Awaited<ReturnType<typeof getClinicSettingsFromDb>>["profile"];
	payerFullName: string;
	payerInn: string | null;
	payerBirthDate: string;
	payerIdentityDocument: string | null;
	patientKinshipCode: FnsKinshipCode;
	patientFullName: string;
	patientBirthDate: string;
	patientInn: string | null;
	patientIdentityDocument: string | null;
	code1Kopecks: number;
	code2Kopecks: number;
}): FnsTaxPayload {
	const clinicInn = cleanDigits(params.clinicProfile.inn);
	const clinicDirector =
		params.clinicProfile.signatoryName?.trim() ||
		params.clinicProfile.legalName?.trim() ||
		params.clinicProfile.clinicName?.trim() ||
		"Руководитель клиники";
	const clinicName =
		params.clinicProfile.legalName?.trim() ||
		params.clinicProfile.clinicName?.trim() ||
		"Стоматологическая клиника";

	return {
		documentNumber: cleanDigits(params.certificateNumber) || "1",
		documentDate: params.issuedDateIso,
		taxYear: params.taxYear,
		taxInspectionCode: params.taxInspectionCode,
		certificateKind: params.certificateKind,
		correctionNumber: params.correctionNumber,
		filePrefix: "UT_SVOPLMEDUSL",
		clinic: {
			inn: clinicInn,
			kpp: params.clinicProfile.kpp ? cleanDigits(params.clinicProfile.kpp) : undefined,
			ogrn: cleanDigits(params.clinicProfile.ogrn),
			name: clinicName,
			isIndividualEntrepreneur: clinicInn.length === 12,
			ipFullName: clinicInn.length === 12 ? parseFio(clinicDirector) : undefined,
			directorName: clinicDirector,
			license: params.clinicProfile.medicalLicenseNumber
				? {
						number: params.clinicProfile.medicalLicenseNumber,
						date: params.clinicProfile.medicalLicenseIssuedAt ?? "",
					}
				: undefined,
		},
		payer: {
			fullName: parseFio(params.payerFullName),
			inn: params.payerInn ?? undefined,
			birthDate: params.payerBirthDate,
			identityDocument: parseIdentityDocString(params.payerIdentityDocument),
		},
		patient: {
			patientKinshipCode: params.patientKinshipCode,
			fullName:
				params.patientKinshipCode !== "1"
					? parseFio(params.patientFullName)
					: undefined,
			birthDate:
				params.patientKinshipCode !== "1" ? params.patientBirthDate : undefined,
			inn:
				params.patientKinshipCode !== "1"
					? params.patientInn ?? undefined
					: undefined,
			identityDocument:
				params.patientKinshipCode !== "1"
					? parseIdentityDocString(params.patientIdentityDocument)
					: undefined,
		},
		expenses: {
			code1AmountKopecks: params.code1Kopecks,
			code2AmountKopecks: params.code2Kopecks,
		},
		signatory: {
			signatoryRole: "1",
			fullName: parseFio(clinicDirector),
		},
	};
}

function buildValidatedTaxXml(params: {
	payload: FnsTaxPayload;
	xmlEncoding: "windows-1251" | "UTF-8";
}): { fileName: string; xmlContent: string; xmlBytes: Buffer; xmlSha256: string } {
	const preflightIssues = preflightValidatePayload(params.payload);
	const preflightErrors = preflightIssues.filter((i) => i.severity === "error");
	if (preflightErrors.length > 0) {
		throw new MedLegalDomainError(
			409,
			"TaxPayloadPreflightFailed",
			preflightErrors.map((e) => `${e.field}: ${e.message}`).join("; "),
			{ issues: preflightErrors },
		);
	}

	const xmlResult = buildFnsKnd1151156Xml(params.payload, undefined, {
		encoding: params.xmlEncoding,
	});
	const xsdResult = validateFnsNdflXmlStructure(xmlResult.xmlContent);
	if (!xsdResult.isValid) {
		throw new MedLegalDomainError(
			409,
			"TaxXmlXsdValidationFailed",
			`XML КНД 1184043 5.01 не прошёл валидацию XSD: ${xsdResult.errors.join("; ")}`,
			{ errors: xsdResult.errors },
		);
	}

	if (params.xmlEncoding === "windows-1251") {
		const badChars = findUnencodableWindows1251Chars(xmlResult.xmlContent);
		if (badChars.length > 0) {
			throw new MedLegalDomainError(
				409,
				"TaxXmlWindows1251EncodingError",
				`XML содержит символы вне кодировки Windows-1251: ${badChars.join(", ")}`,
				{ badChars },
			);
		}
	}

	const xmlBytes =
		params.xmlEncoding === "windows-1251"
			? Buffer.from(encodeFnsXmlWindows1251(xmlResult.xmlContent))
			: Buffer.from(xmlResult.xmlContent, "utf-8");
	const xmlSha256 = createHash("sha256").update(xmlBytes).digest("hex");

	return {
		fileName: xmlResult.fileName,
		xmlContent: xmlResult.xmlContent,
		xmlBytes,
		xmlSha256,
	};
}

function getPgErrorCode(err: unknown): string | undefined {
	if (typeof err === "object" && err !== null) {
		if ("code" in err) {
			const code = Reflect.get(err, "code");
			if (typeof code === "string") return code;
		}
		if ("cause" in err) {
			const cause = Reflect.get(err, "cause");
			if (typeof cause === "object" && cause !== null && "code" in cause) {
				const causeCode = Reflect.get(cause, "code");
				if (typeof causeCode === "string") return causeCode;
			}
		}
	}
	return undefined;
}

export async function listTaxDeductionSubmissionsInTx(
	tx: TenantDb,
	organizationId: string,
	query: TaxSubmissionsListQuery,
): Promise<TaxDeductionSubmissionRow[]> {
	const conditions = [eq(taxDeductionSubmissions.organizationId, organizationId)];
	if (query.taxYear !== undefined) {
		conditions.push(eq(taxDeductionSubmissions.taxYear, query.taxYear));
	}
	if (query.patientId !== undefined) {
		conditions.push(eq(taxDeductionSubmissions.patientId, query.patientId));
	}
	if (query.status !== undefined) {
		conditions.push(eq(taxDeductionSubmissions.submissionStatus, query.status));
	}
	return tx
		.select()
		.from(taxDeductionSubmissions)
		.where(and(...conditions))
		.orderBy(desc(taxDeductionSubmissions.createdAt), desc(taxDeductionSubmissions.id))
		.limit(query.limit);
}

export interface PreparedTaxBatchResult {
	taxYear: number;
	xmlEncoding: "windows-1251" | "UTF-8";
	submissions: Array<{
		submission: TaxDeductionSubmissionRow;
		xmlFileName: string;
		xmlSha256: string;
		ndflEstimate: ReturnType<typeof calculateNdflRefundEstimateKopecks>;
		xmlPreviewUtf8: string;
	}>;
}

export async function prepareTaxDeductionBatchInTx(
	tx: TenantDb,
	organizationId: string,
	actorUserId: string | null,
	body: TaxBatchPrepareBody,
): Promise<PreparedTaxBatchResult> {
	const settings = await getClinicSettingsFromDb(organizationId, tx);
	const taxOfficeCode = cleanDigits(
		body.taxOfficeCode ?? configuredTaxOfficeCode() ?? "",
	);
	if (taxOfficeCode.length !== 4) {
		throw new MedLegalDomainError(
			409,
			"TaxOfficeCodeMissing",
			"Укажите 4-значный код ИФНС (настройка DENTE_TAX_OFFICE_CODE или параметр taxOfficeCode).",
		);
	}

	const clinicInn = cleanDigits(settings.profile.inn);
	if (clinicInn.length !== 10 && clinicInn.length !== 12) {
		throw new MedLegalDomainError(
			409,
			"ClinicTaxRequisitesIncomplete",
			"Для формирования справок ФНС заполните корректный ИНН клиники (10 или 12 цифр).",
		);
	}
	const clinicOgrn = cleanDigits(settings.profile.ogrn);
	if (clinicOgrn.length !== 13 && clinicOgrn.length !== 15) {
		throw new MedLegalDomainError(
			409,
			"ClinicTaxRequisitesIncomplete",
			"Для формирования справок ФНС заполните корректный ОГРН / ОГРНИП клиники.",
		);
	}

	const timeZone = resolveValidIanaTimeZone(settings.profile.timezone);
	const results: PreparedTaxBatchResult["submissions"] = [];
	const issuedDateIso = todayDateKeyInTimeZone(timeZone, new Date());

	for (const item of body.items) {
		const [patient] = await tx
			.select()
			.from(patients)
			.where(
				and(
					eq(patients.organizationId, organizationId),
					eq(patients.id, item.patientId),
				),
			)
			.limit(1);
		if (!patient) {
			throw new MedLegalDomainError(
				404,
				"PatientNotFound",
				`Пациент ${item.patientId} не найден.`,
			);
		}

		const sortedPaymentIds = [...new Set(item.paymentIds)].sort();
		const lockedPayments = await tx
			.select()
			.from(payments)
			.where(
				and(
					eq(payments.organizationId, organizationId),
					eq(payments.patientId, item.patientId),
					inArray(payments.id, sortedPaymentIds),
				),
			)
			.orderBy(asc(payments.id))
			.for("update");

		if (lockedPayments.length !== sortedPaymentIds.length) {
			throw new MedLegalDomainError(
				404,
				"TaxPaymentsNotFound",
				"Часть указанных платежей не найдена или не принадлежит пациенту.",
			);
		}

		const installmentIds = lockedPayments
			.map((p) => p.installmentContractId)
			.filter((v): v is string => typeof v === "string" && v.length > 0);
		const contractFinMap = new Map<string, string>();
		if (installmentIds.length > 0) {
			const contracts = await tx
				.select({
					id: installmentContracts.id,
					notes: installmentContracts.notes,
				})
				.from(installmentContracts)
				.where(
					and(
						eq(installmentContracts.organizationId, organizationId),
						inArray(installmentContracts.id, installmentIds),
					),
				);
			for (const c of contracts) {
				const notesLower = (c.notes ?? "").toLowerCase();
				if (notesLower.includes("банк") || notesLower.includes("pos")) {
					contractFinMap.set(c.id, "bank_pos_credit");
				} else {
					contractFinMap.set(c.id, "clinic_internal_installment");
				}
			}
		}

		let code1Total = 0;
		let code2Total = 0;
		const paymentAllocations: Array<{
			paymentId: string;
			financingKind: TaxFinancingKind;
			code1Kopecks: number;
			code2Kopecks: number;
			paidYear: number;
		}> = [];

		const lockedPaymentIds = lockedPayments.map((p) => p.id);
		const fiscalLineAllocs =
			lockedPaymentIds.length > 0
				? await tx
						.select()
						.from(paymentFiscalLineAllocations)
						.where(
							and(
								eq(paymentFiscalLineAllocations.organizationId, organizationId),
								inArray(paymentFiscalLineAllocations.paymentId, lockedPaymentIds),
							),
						)
				: [];
		const allocsByPaymentId = new Map<string, typeof fiscalLineAllocs>();
		for (const row of fiscalLineAllocs) {
			const bucket = allocsByPaymentId.get(row.paymentId) ?? [];
			bucket.push(row);
			allocsByPaymentId.set(row.paymentId, bucket);
		}

		for (const p of lockedPayments) {
			if (p.status !== "paid" || p.amountKopecks <= 0) {
				throw new MedLegalDomainError(
					409,
					"TaxPaymentInvalidStatus",
					`Платёж ${p.id} имеет статус ${p.status} и сумму ${p.amountKopecks} коп. — включение в справку ФНС запрещено.`,
				);
			}
			const contractHint = p.installmentContractId
				? contractFinMap.get(p.installmentContractId)
				: undefined;
			const effectiveExplicitKind: TaxFinancingKind | undefined =
				item.financingKind ??
				(contractHint === "bank_pos_credit" ||
				contractHint === "bank_subsidized_installment" ||
				contractHint === "clinic_internal_installment"
					? contractHint
					: undefined);

			const financingKind = resolveFinancingKind(effectiveExplicitKind, p);
			const paidYear = getCalendarYearInTimezone(new Date(p.paidAt), timeZone);

			if (
				(financingKind === "bank_pos_credit" ||
					financingKind === "bank_subsidized_installment") &&
				paidYear !== body.taxYear
			) {
				throw new MedLegalDomainError(
					409,
					"TaxYearCreditAttributionMismatch",
					`Кредитный платёж / банковская рассрочка ${p.id} перечислена банком клинике в ${paidYear} году и 100% относится к вычету за ${paidYear} год, а не за ${body.taxYear}.`,
				);
			}
			if (
				financingKind === "clinic_internal_installment" &&
				paidYear !== body.taxYear
			) {
				throw new MedLegalDomainError(
					409,
					"TaxYearInstallmentMismatch",
					`Внутренний платёж рассрочки ${p.id} фактически проведён в ${paidYear} году и не может попасть в справку за ${body.taxYear} год.`,
				);
			}
			if (financingKind === "direct_cash_card_sbp" && paidYear !== body.taxYear) {
				throw new MedLegalDomainError(
					409,
					"TaxYearPaymentMismatch",
					`Платёж ${p.id} проведён в ${paidYear} году и не относится к ${body.taxYear} году.`,
				);
			}

			const storedAllocs = allocsByPaymentId.get(p.id);
			let code1Kopecks = 0;
			let code2Kopecks = 0;
			if (storedAllocs && storedAllocs.length > 0) {
				const kndSplit = computeKnd1151156MedicalBaseFromAllocations(storedAllocs);
				code1Kopecks = kndSplit.standardCode01Kopecks;
				code2Kopecks = kndSplit.expensiveCode02Kopecks;
			} else {
				const legacySplit = splitPaymentDeductionKopecks(p);
				code1Kopecks = legacySplit.code1Kopecks;
				code2Kopecks = legacySplit.code2Kopecks;
			}
			code1Total += code1Kopecks;
			code2Total += code2Kopecks;
			paymentAllocations.push({
				paymentId: p.id,
				financingKind,
				code1Kopecks,
				code2Kopecks,
				paidYear,
			});
		}

		const firstP = lockedPayments[0];
		const adminProfile = isPlainRecord(patient.administrativeProfile)
			? patient.administrativeProfile
			: null;

		let familyPayerPatient: typeof patient | null = null;
		let inferredKinshipFromFamily: FnsKinshipCode | null = null;
		const shouldCheckFamilyHead =
			Boolean(patient.familyGroupId) &&
			(firstP?.method === "family_wallet" ||
				(!item.payerInn &&
					!firstP?.payerInn &&
					!(adminProfile && typeof adminProfile.taxpayerInn === "string" && adminProfile.taxpayerInn)));

		if (shouldCheckFamilyHead && patient.familyGroupId) {
			const [fg] = await tx
				.select({
					headPatientId: familyGroups.headPatientId,
					primaryPatientId: familyGroups.primaryPatientId,
				})
				.from(familyGroups)
				.where(
					and(
						eq(familyGroups.organizationId, organizationId),
						eq(familyGroups.id, patient.familyGroupId),
					),
				)
				.limit(1);
			const headId = fg?.headPatientId ?? fg?.primaryPatientId ?? null;
			if (headId && headId !== patient.id) {
				const [headRow] = await tx
					.select()
					.from(patients)
					.where(
						and(
							eq(patients.organizationId, organizationId),
							eq(patients.id, headId),
						),
					)
					.limit(1);
				if (headRow) {
					familyPayerPatient = headRow;
					const [rel] = await tx
						.select({ relationshipType: patientRelationships.relationshipType })
						.from(patientRelationships)
						.where(
							and(
								eq(patientRelationships.organizationId, organizationId),
								eq(patientRelationships.patientId, patient.id),
								eq(patientRelationships.relatedPatientId, headRow.id),
							),
						)
						.limit(1);
					const relType = (rel?.relationshipType ?? "").toLowerCase();
					if (relType.includes("spouse") || relType.includes("супруг")) {
						inferredKinshipFromFamily = "2";
					} else if (relType.includes("parent") || relType.includes("родит")) {
						inferredKinshipFromFamily = "3";
					} else if (relType.includes("child") || relType.includes("ребен")) {
						inferredKinshipFromFamily = "4";
					} else {
						inferredKinshipFromFamily = "5";
					}
				}
			}
		}

		const familyPayerAdmin =
			familyPayerPatient && isPlainRecord(familyPayerPatient.administrativeProfile)
				? familyPayerPatient.administrativeProfile
				: null;

		const resolvedPayerFullName =
			item.payerFullName ??
			firstP?.payerFullName ??
			familyPayerPatient?.fullName ??
			patient.fullName;
		const resolvedPayerInn =
			item.payerInn ??
			firstP?.payerInn ??
			(familyPayerAdmin && typeof familyPayerAdmin.taxpayerInn === "string"
				? familyPayerAdmin.taxpayerInn
				: null) ??
			(adminProfile && typeof adminProfile.taxpayerInn === "string"
				? adminProfile.taxpayerInn
				: null);
		const resolvedPayerBirthDate =
			item.payerBirthDate ??
			firstP?.payerBirthDate ??
			familyPayerPatient?.birthDate ??
			patient.birthDate ??
			"1985-01-01";
		const resolvedPayerIdentity =
			item.payerIdentityDocument ??
			firstP?.payerIdentityDocument ??
			(familyPayerAdmin && typeof familyPayerAdmin.identityDocument === "string"
				? familyPayerAdmin.identityDocument
				: null) ??
			(adminProfile && typeof adminProfile.identityDocument === "string"
				? adminProfile.identityDocument
				: null);
		const resolvedKinshipCode: FnsKinshipCode =
			item.patientKinshipCode !== "1"
				? item.patientKinshipCode
				: inferredKinshipFromFamily ?? "1";
		const certNumber =
			item.certificateNumber ??
			`${body.taxYear}-${randomUUID().replace(/\D/g, "").slice(0, 6) || "100001"}`;

		const fnsPayload = buildFnsPayloadForSubmission({
			certificateNumber: certNumber,
			issuedDateIso,
			taxYear: body.taxYear,
			taxInspectionCode: taxOfficeCode,
			certificateKind: "1",
			correctionNumber: 0,
			clinicProfile: settings.profile,
			payerFullName: resolvedPayerFullName,
			payerInn: resolvedPayerInn,
			payerBirthDate: resolvedPayerBirthDate,
			payerIdentityDocument: resolvedPayerIdentity,
			patientKinshipCode: resolvedKinshipCode,
			patientFullName: patient.fullName,
			patientBirthDate: patient.birthDate ?? resolvedPayerBirthDate,
			patientInn:
				adminProfile && typeof adminProfile.taxpayerInn === "string"
					? adminProfile.taxpayerInn
					: null,
			patientIdentityDocument:
				adminProfile && typeof adminProfile.identityDocument === "string"
					? adminProfile.identityDocument
					: null,
			code1Kopecks: code1Total,
			code2Kopecks: code2Total,
		});

		const builtXml = buildValidatedTaxXml({
			payload: fnsPayload,
			xmlEncoding: body.xmlEncoding,
		});

		const ndflEstimate = calculateNdflRefundEstimateKopecks({
			code1Kopecks: code1Total,
			code2Kopecks: code2Total,
			taxYear: body.taxYear,
			taxpayerAnnualIncomeKopecks: item.taxpayerAnnualIncomeKopecks,
		});

		const [insertedSubmission] = await tx
			.insert(taxDeductionSubmissions)
			.values({
				organizationId,
				patientId: item.patientId,
				taxYear: body.taxYear,
				certificateNumber: certNumber,
				correctionNumber: 0,
				payerFullName: resolvedPayerFullName,
				payerInn: resolvedPayerInn,
				patientKinshipCode: resolvedKinshipCode,
				code1Kopecks: code1Total,
				code2Kopecks: code2Total,
				xmlEncoding: body.xmlEncoding,
				xmlFileName: builtXml.fileName,
				xmlSha256: builtXml.xmlSha256,
				submissionChannel: body.submissionChannel,
				submissionStatus: "validated",
				calculationBasisJson: {
					taxYear: body.taxYear,
					taxOfficeCode,
					payerBirthDate: resolvedPayerBirthDate,
					payerIdentityDocument: resolvedPayerIdentity,
					annualIncomeKopecks: item.taxpayerAnnualIncomeKopecks ?? null,
					ndflEstimate: {
						appliedRatePercent: ndflEstimate.appliedRatePercent,
						totalRefundKopecks: ndflEstimate.totalRefundKopecks,
						code1EligibleKopecks: ndflEstimate.code1EligibleKopecks,
						code2EligibleKopecks: ndflEstimate.code2EligibleKopecks,
					},
					allocations: paymentAllocations,
				},
				createdByUserId: actorUserId,
			})
			.returning();

		if (!insertedSubmission) {
			throw new MedLegalDomainError(
				500,
				"TaxSubmissionInsertFailed",
				"Не удалось сохранить пакет налогового вычета.",
			);
		}

		try {
			await tx.insert(taxSubmissionPaymentLinks).values(
				paymentAllocations.map((alloc) => ({
					organizationId,
					submissionId: insertedSubmission.id,
					paymentId: alloc.paymentId,
					taxYear: body.taxYear,
					financingKind: alloc.financingKind,
					allocatedCode1Kopecks: alloc.code1Kopecks,
					allocatedCode2Kopecks: alloc.code2Kopecks,
					isActive: true,
				})),
			);
		} catch (err) {
			if (getPgErrorCode(err) === "23505") {
				throw new MedLegalDomainError(
					409,
					"TaxPaymentAlreadyAllocated",
					"Один из чеков уже включён в активную справку ФНС за этот налоговый год (нарушение уникальности uq_tax_payment_active_per_year).",
					{ pgCode: "23505" },
				);
			}
			throw err;
		}

		await recordAuditEventInDb(
			organizationId,
			{
				entityType: "tax_deduction_submission",
				entityId: insertedSubmission.id,
				action: "TAX_DEDUCTION_BATCH_PREPARED",
				reason: `КНД 1151156 (${body.taxYear}): Код 1=${code1Total} коп., Код 2=${code2Total} коп., ставка НДФЛ ${ndflEstimate.appliedRatePercent}%`,
				actorUserId,
			},
			tx,
		);

		results.push({
			submission: insertedSubmission,
			xmlFileName: builtXml.fileName,
			xmlSha256: builtXml.xmlSha256,
			ndflEstimate,
			xmlPreviewUtf8: builtXml.xmlContent,
		});
	}

	return {
		taxYear: body.taxYear,
		xmlEncoding: body.xmlEncoding,
		submissions: results,
	};
}

async function createCorrectionSubmissionFromLockedTx(params: {
	tx: TenantDb;
	organizationId: string;
	original: TaxDeductionSubmissionRow;
	actorUserId: string | null;
	refundTriggerPaymentId: string | null;
	newCode1Kopecks: number;
	newCode2Kopecks: number;
	remainingLinks: Array<{
		paymentId: string;
		financingKind: string;
		allocatedCode1Kopecks: number;
		allocatedCode2Kopecks: number;
	}>;
	forceCancel999: boolean;
	reason: string;
}): Promise<TaxDeductionSubmissionRow> {
	const { tx, organizationId, original } = params;
	const isZeroedCancellation =
		params.forceCancel999 ||
		(params.newCode1Kopecks <= 0 && params.newCode2Kopecks <= 0);
	const nextCode1 = isZeroedCancellation ? 0 : Math.max(0, params.newCode1Kopecks);
	const nextCode2 = isZeroedCancellation ? 0 : Math.max(0, params.newCode2Kopecks);
	const nextCorrectionNumber = isZeroedCancellation
		? 999
		: Math.min(998, Math.max(1, original.correctionNumber + 1));
	const certificateKind: "2" | "3" = isZeroedCancellation ? "3" : "2";

	// CRITICAL TRANSITION ORDER: deactivate superseded links BEFORE inserting new active links
	await tx
		.update(taxSubmissionPaymentLinks)
		.set({ isActive: false })
		.where(
			and(
				eq(taxSubmissionPaymentLinks.organizationId, organizationId),
				eq(taxSubmissionPaymentLinks.submissionId, original.id),
				eq(taxSubmissionPaymentLinks.isActive, true),
			),
		);

	await tx
		.update(taxDeductionSubmissions)
		.set({
			submissionStatus: "superseded_by_correction",
			refundTriggerPaymentId:
				params.refundTriggerPaymentId ?? original.refundTriggerPaymentId,
			updatedAt: new Date(),
		})
		.where(
			and(
				eq(taxDeductionSubmissions.organizationId, organizationId),
				eq(taxDeductionSubmissions.id, original.id),
			),
		);

	const settings = await getClinicSettingsFromDb(organizationId, tx);
	const [patient] = await tx
		.select()
		.from(patients)
		.where(
			and(
				eq(patients.organizationId, organizationId),
				eq(patients.id, original.patientId),
			),
		)
		.limit(1);

	const prevBasis = isPlainRecord(original.calculationBasisJson)
		? original.calculationBasisJson
		: {};
	const taxOfficeCode =
		typeof prevBasis.taxOfficeCode === "string" &&
		cleanDigits(prevBasis.taxOfficeCode).length === 4
			? cleanDigits(prevBasis.taxOfficeCode)
			: cleanDigits(configuredTaxOfficeCode() ?? "7700") || "7700";

	let xmlFileName = original.xmlFileName;
	let xmlSha256 = original.xmlSha256;
	const xmlEncoding: "windows-1251" | "UTF-8" =
		original.xmlEncoding === "UTF-8" ? "UTF-8" : "windows-1251";

	if (patient && cleanDigits(settings.profile.inn).length >= 10 && cleanDigits(settings.profile.ogrn).length >= 13) {
		const adminProfile = isPlainRecord(patient.administrativeProfile)
			? patient.administrativeProfile
			: null;
		const payerBirthDate =
			typeof prevBasis.payerBirthDate === "string" && prevBasis.payerBirthDate
				? prevBasis.payerBirthDate
				: patient.birthDate ?? "1985-01-01";
		const payerIdentityDocument =
			typeof prevBasis.payerIdentityDocument === "string"
				? prevBasis.payerIdentityDocument
				: adminProfile && typeof adminProfile.identityDocument === "string"
					? adminProfile.identityDocument
					: null;
		const kinship: FnsKinshipCode =
			original.patientKinshipCode === "2" ||
			original.patientKinshipCode === "3" ||
			original.patientKinshipCode === "4" ||
			original.patientKinshipCode === "5"
				? original.patientKinshipCode
				: "1";

		const issuedDateIso = todayDateKeyInTimeZone(
			resolveValidIanaTimeZone(settings.profile.timezone),
			new Date(),
		);
		const payload = buildFnsPayloadForSubmission({
			certificateNumber: original.certificateNumber,
			issuedDateIso,
			taxYear: original.taxYear,
			taxInspectionCode: taxOfficeCode,
			certificateKind,
			correctionNumber: nextCorrectionNumber,
			clinicProfile: settings.profile,
			payerFullName: original.payerFullName,
			payerInn: original.payerInn,
			payerBirthDate,
			payerIdentityDocument,
			patientKinshipCode: kinship,
			patientFullName: patient.fullName,
			patientBirthDate: patient.birthDate ?? payerBirthDate,
			patientInn:
				adminProfile && typeof adminProfile.taxpayerInn === "string"
					? adminProfile.taxpayerInn
					: null,
			patientIdentityDocument:
				adminProfile && typeof adminProfile.identityDocument === "string"
					? adminProfile.identityDocument
					: null,
			code1Kopecks: nextCode1,
			code2Kopecks: nextCode2,
		});
		const built = buildValidatedTaxXml({ payload, xmlEncoding });
		xmlFileName = built.fileName;
		xmlSha256 = built.xmlSha256;
	}

	const [correctionRow] = await tx
		.insert(taxDeductionSubmissions)
		.values({
			organizationId,
			documentId: original.documentId,
			patientId: original.patientId,
			taxYear: original.taxYear,
			certificateNumber: original.certificateNumber,
			correctionNumber: nextCorrectionNumber,
			payerFullName: original.payerFullName,
			payerInn: original.payerInn,
			patientKinshipCode: original.patientKinshipCode,
			code1Kopecks: nextCode1,
			code2Kopecks: nextCode2,
			xmlEncoding,
			xmlFileName,
			xmlSha256,
			submissionChannel: original.submissionChannel,
			submissionStatus: isZeroedCancellation
				? "cancelled_999"
				: "correction_required_after_refund",
			supersedesSubmissionId: original.id,
			refundTriggerPaymentId: params.refundTriggerPaymentId,
			calculationBasisJson: {
				...prevBasis,
				correctionReason: params.reason,
				previousCode1Kopecks: original.code1Kopecks,
				previousCode2Kopecks: original.code2Kopecks,
				correctedFromSubmissionId: original.id,
			},
			createdByUserId: params.actorUserId,
		})
		.returning();

	if (!correctionRow) {
		throw new MedLegalDomainError(
			500,
			"TaxCorrectionInsertFailed",
			"Не удалось создать корректирующую справку ФНС.",
		);
	}

	const activeLinksToInsert = isZeroedCancellation
		? []
		: params.remainingLinks.filter(
				(l) => l.allocatedCode1Kopecks > 0 || l.allocatedCode2Kopecks > 0,
			);

	if (activeLinksToInsert.length > 0) {
		await tx.insert(taxSubmissionPaymentLinks).values(
			activeLinksToInsert.map((l) => ({
				organizationId,
				submissionId: correctionRow.id,
				paymentId: l.paymentId,
				taxYear: original.taxYear,
				financingKind: l.financingKind,
				allocatedCode1Kopecks: l.allocatedCode1Kopecks,
				allocatedCode2Kopecks: l.allocatedCode2Kopecks,
				isActive: true,
			})),
		);
	}

	await recordAuditEventInDb(
		organizationId,
		{
			entityType: "tax_deduction_submission",
			entityId: correctionRow.id,
			action: isZeroedCancellation
				? "TAX_CANCELLATION_999_ISSUED"
				: "TAX_CORRECTION_ISSUED",
			reason: `${params.reason} (НомКорр=${nextCorrectionNumber}, Код1=${nextCode1} коп., Код2=${nextCode2} коп.)`,
			actorUserId: params.actorUserId,
		},
		tx,
	);

	return correctionRow;
}

export async function issueTaxCorrectionInTx(
	tx: TenantDb,
	organizationId: string,
	submissionId: string,
	actorUserId: string | null,
	body: IssueTaxCorrectionBody,
): Promise<TaxDeductionSubmissionRow> {
	const [original] = await tx
		.select()
		.from(taxDeductionSubmissions)
		.where(
			and(
				eq(taxDeductionSubmissions.organizationId, organizationId),
				eq(taxDeductionSubmissions.id, submissionId),
			),
		)
		.orderBy(asc(taxDeductionSubmissions.id))
		.for("update");

	if (!original) {
		throw new MedLegalDomainError(
			404,
			"TaxSubmissionNotFound",
			"Налоговая справка не найдена.",
		);
	}
	if (TERMINAL_RETIRED_TAX_STATUSES.has(original.submissionStatus)) {
		throw new MedLegalDomainError(
			409,
			"TaxSubmissionAlreadySuperseded",
			"Корректировка невозможна: справка уже заменена следующей корректировкой или аннулирована (999).",
		);
	}

	const links = await tx
		.select()
		.from(taxSubmissionPaymentLinks)
		.where(
			and(
				eq(taxSubmissionPaymentLinks.organizationId, organizationId),
				eq(taxSubmissionPaymentLinks.submissionId, original.id),
				eq(taxSubmissionPaymentLinks.isActive, true),
			),
		)
		.orderBy(asc(taxSubmissionPaymentLinks.id))
		.for("update");

	const deduct1 = Math.max(0, body.refundedCode1Kopecks ?? 0);
	const deduct2 = Math.max(0, body.refundedCode2Kopecks ?? 0);
	const newCode1 = Math.max(0, original.code1Kopecks - deduct1);
	const newCode2 = Math.max(0, original.code2Kopecks - deduct2);

	const remainingLinks = links.map((l) => {
		if (
			body.refundTriggerPaymentId &&
			l.paymentId === body.refundTriggerPaymentId
		) {
			return {
				paymentId: l.paymentId,
				financingKind: l.financingKind,
				allocatedCode1Kopecks: Math.max(0, l.allocatedCode1Kopecks - deduct1),
				allocatedCode2Kopecks: Math.max(0, l.allocatedCode2Kopecks - deduct2),
			};
		}
		return {
			paymentId: l.paymentId,
			financingKind: l.financingKind,
			allocatedCode1Kopecks: l.allocatedCode1Kopecks,
			allocatedCode2Kopecks: l.allocatedCode2Kopecks,
		};
	});

	return createCorrectionSubmissionFromLockedTx({
		tx,
		organizationId,
		original,
		actorUserId,
		refundTriggerPaymentId: body.refundTriggerPaymentId ?? null,
		newCode1Kopecks: newCode1,
		newCode2Kopecks: newCode2,
		remainingLinks,
		forceCancel999: body.forceCancel999,
		reason: body.reason ?? "Ручной выпуск корректировки ФНС КНД 1151156",
	});
}

export async function onPaymentRefundedForTaxInTx(
	tx: TenantDb,
	input: {
		organizationId: string;
		originalPaymentId: string;
		refundPaymentId: string;
		refundAmountKopecks: number;
		refundedItemIds?: readonly string[] | undefined;
		actorUserId?: string | null | undefined;
		reason?: string | undefined;
	},
): Promise<{ affectedSubmissionIds: string[]; issuedCorrectionIds: string[] }> {
	if (input.refundAmountKopecks <= 0) {
		return { affectedSubmissionIds: [], issuedCorrectionIds: [] };
	}

	const activeLinks = await tx
		.select()
		.from(taxSubmissionPaymentLinks)
		.where(
			and(
				eq(taxSubmissionPaymentLinks.organizationId, input.organizationId),
				eq(taxSubmissionPaymentLinks.paymentId, input.originalPaymentId),
				eq(taxSubmissionPaymentLinks.isActive, true),
			),
		)
		.orderBy(asc(taxSubmissionPaymentLinks.id))
		.for("update");

	if (activeLinks.length === 0) {
		return { affectedSubmissionIds: [], issuedCorrectionIds: [] };
	}

	// Item-scoped refund attribution when refundedItemIds provided
	let itemCode1RefundKop: number | null = null;
	let itemCode2RefundKop: number | null = null;
	let hasExplicitItemBreakdown = false;

	if (input.refundedItemIds && input.refundedItemIds.length > 0) {
		const targetItemIds = [...new Set(input.refundedItemIds)];
		const sellReturnRows = await tx
			.select()
			.from(paymentFiscalLineAllocations)
			.where(
				and(
					eq(paymentFiscalLineAllocations.organizationId, input.organizationId),
					eq(paymentFiscalLineAllocations.paymentId, input.refundPaymentId),
					eq(paymentFiscalLineAllocations.receiptRole, "sell_return"),
				),
			);

		const pflaRefundRows =
			sellReturnRows.length > 0
				? sellReturnRows
				: await tx
						.select()
						.from(paymentFiscalLineAllocations)
						.where(
							and(
								eq(paymentFiscalLineAllocations.organizationId, input.organizationId),
								eq(paymentFiscalLineAllocations.paymentId, input.originalPaymentId),
								inArray(paymentFiscalLineAllocations.invoiceItemId, targetItemIds),
							),
						);

		if (pflaRefundRows.length > 0) {
			let c1 = 0;
			let c2 = 0;
			let nonMed = 0;
			for (const row of pflaRefundRows) {
				const cumulativeRefunded =
					row.refundedCashKopecks +
					row.refundedCardKopecks +
					row.refundedSbpKopecks +
					row.refundedAdvanceKopecks +
					row.refundedCreditKopecks;
				const lineKop =
					row.receiptRole === "sell_return"
						? Math.max(0, row.lineNetKopecks)
						: Math.max(
								0,
								cumulativeRefunded > 0 ? cumulativeRefunded : row.lineNetKopecks,
							);
				if (
					!row.isMedicalTaxDeductible ||
					row.fiscalCategory === "retail_goods" ||
					row.fiscalCategory === "marked_goods" ||
					row.fiscalCategory === "advance_deposit"
				) {
					nonMed += lineKop;
				} else if (
					row.taxDeductionCode === "02" ||
					row.taxDeductionCode === "2" ||
					row.taxDeductionCode === "code_2_expensive_treatment"
				) {
					c2 += lineKop;
				} else {
					c1 += lineKop;
				}
			}
			if (c1 + c2 + nonMed > 0) {
				hasExplicitItemBreakdown = true;
				itemCode1RefundKop = c1;
				itemCode2RefundKop = c2;
			}
		}

		if (!hasExplicitItemBreakdown) {
			const [origPayment] = await tx
				.select({
					fiscalReceipt: payments.fiscalReceipt,
					taxDeductionCode: payments.taxDeductionCode,
				})
				.from(payments)
				.where(
					and(
						eq(payments.organizationId, input.organizationId),
						eq(payments.id, input.originalPaymentId),
					),
				)
				.limit(1);

			let c1 = 0;
			let c2 = 0;
			let nonMed = 0;

			const tiRows = await tx
				.select({
					id: treatmentItems.id,
					priceKopecks: treatmentItems.priceKopecks,
					unitPriceKopecks: treatmentItems.unitPriceKopecks,
					discountKopecks: treatmentItems.discountKopecks,
					quantity: treatmentItems.quantity,
					taxDeductible: serviceCatalogItems.taxDeductible,
					isMedicalTaxDeductible: serviceCatalogItems.isMedicalTaxDeductible,
					taxDeductionCode: serviceCatalogItems.taxDeductionCode,
					isDecree458Expensive: serviceCatalogItems.isDecree458Expensive,
				})
				.from(treatmentItems)
				.leftJoin(
					serviceCatalogItems,
					eq(treatmentItems.serviceId, serviceCatalogItems.id),
				)
				.where(
					and(
						eq(treatmentItems.organizationId, input.organizationId),
						inArray(treatmentItems.id, targetItemIds),
					),
				);
			for (const row of tiRows) {
				const qtyNum = Number(row.quantity ?? 1);
				const qtySafe = Number.isFinite(qtyNum) && qtyNum > 0 ? qtyNum : 1;
				const lineRaw =
					row.priceKopecks > 0
						? row.priceKopecks
						: Math.max(
								0,
								Math.round(row.unitPriceKopecks * qtySafe) - row.discountKopecks,
							);
				const lineKop = Math.max(0, Math.trunc(lineRaw));
				if (lineKop <= 0) continue;
				if (row.taxDeductible === false || row.isMedicalTaxDeductible === false) {
					nonMed += lineKop;
				} else if (row.taxDeductionCode === "2" || row.isDecree458Expensive) {
					c2 += lineKop;
				} else if (
					row.taxDeductionCode === "1" ||
					origPayment?.taxDeductionCode !== "2"
				) {
					c1 += lineKop;
				} else {
					c2 += lineKop;
				}
			}

			if (
				c1 + c2 + nonMed === 0 &&
				origPayment?.fiscalReceipt?.calculationSubject === "commodity"
			) {
				nonMed = Math.max(0, Math.trunc(input.refundAmountKopecks));
			}

			if (c1 + c2 + nonMed > 0) {
				hasExplicitItemBreakdown = true;
				itemCode1RefundKop = c1;
				itemCode2RefundKop = c2;
			}
		}
	}

	const submissionIds = [...new Set(activeLinks.map((l) => l.submissionId))];
	const submissions = await tx
		.select()
		.from(taxDeductionSubmissions)
		.where(
			and(
				eq(taxDeductionSubmissions.organizationId, input.organizationId),
				inArray(taxDeductionSubmissions.id, submissionIds),
			),
		)
		.orderBy(asc(taxDeductionSubmissions.id))
		.for("update");

	const affectedSubmissionIds: string[] = [];
	const issuedCorrectionIds: string[] = [];

	for (const original of submissions) {
		if (TERMINAL_RETIRED_TAX_STATUSES.has(original.submissionStatus)) {
			continue;
		}

		const allLinks = await tx
			.select()
			.from(taxSubmissionPaymentLinks)
			.where(
				and(
					eq(taxSubmissionPaymentLinks.organizationId, input.organizationId),
					eq(taxSubmissionPaymentLinks.submissionId, original.id),
					eq(taxSubmissionPaymentLinks.isActive, true),
				),
			)
			.orderBy(asc(taxSubmissionPaymentLinks.id))
			.for("update");

		let deduct1Total = 0;
		let deduct2Total = 0;
		const remainingLinks = allLinks.map((link) => {
			if (link.paymentId !== input.originalPaymentId) {
				return {
					paymentId: link.paymentId,
					financingKind: link.financingKind,
					allocatedCode1Kopecks: link.allocatedCode1Kopecks,
					allocatedCode2Kopecks: link.allocatedCode2Kopecks,
				};
			}
			const linkTotal =
				link.allocatedCode1Kopecks + link.allocatedCode2Kopecks;
			const cappedRefund = Math.min(linkTotal, Math.trunc(input.refundAmountKopecks));
			if (linkTotal <= 0 || cappedRefund <= 0) {
				return {
					paymentId: link.paymentId,
					financingKind: link.financingKind,
					allocatedCode1Kopecks: link.allocatedCode1Kopecks,
					allocatedCode2Kopecks: link.allocatedCode2Kopecks,
				};
			}

			let c1Deduct = 0;
			let c2Deduct = 0;
			if (
				hasExplicitItemBreakdown &&
				itemCode1RefundKop !== null &&
				itemCode2RefundKop !== null
			) {
				c1Deduct = Math.min(
					link.allocatedCode1Kopecks,
					cappedRefund,
					itemCode1RefundKop,
				);
				c2Deduct = Math.min(
					link.allocatedCode2Kopecks,
					Math.max(0, cappedRefund - c1Deduct),
					itemCode2RefundKop,
				);
			} else {
				c1Deduct = Number(
					(BigInt(cappedRefund) * BigInt(link.allocatedCode1Kopecks)) /
						BigInt(linkTotal),
				);
				c2Deduct = Math.min(
					link.allocatedCode2Kopecks,
					cappedRefund - c1Deduct,
				);
			}

			deduct1Total += c1Deduct;
			deduct2Total += c2Deduct;
			return {
				paymentId: link.paymentId,
				financingKind: link.financingKind,
				allocatedCode1Kopecks: Math.max(0, link.allocatedCode1Kopecks - c1Deduct),
				allocatedCode2Kopecks: Math.max(0, link.allocatedCode2Kopecks - c2Deduct),
			};
		});

		if (deduct1Total === 0 && deduct2Total === 0) {
			continue;
		}
		affectedSubmissionIds.push(original.id);

		const correction = await createCorrectionSubmissionFromLockedTx({
			tx,
			organizationId: input.organizationId,
			original,
			actorUserId: input.actorUserId ?? null,
			refundTriggerPaymentId: input.refundPaymentId,
			newCode1Kopecks: Math.max(0, original.code1Kopecks - deduct1Total),
			newCode2Kopecks: Math.max(0, original.code2Kopecks - deduct2Total),
			remainingLinks,
			forceCancel999: false,
			reason:
				input.reason ??
				`Автоматическая корректировка КНД 1151156 при кассовом возврате по платежу ${input.originalPaymentId}`,
		});
		issuedCorrectionIds.push(correction.id);
	}

	return { affectedSubmissionIds, issuedCorrectionIds };
}

function packZipBuffers(
	entries: Array<{ name: string; content: Buffer }>,
): Promise<Buffer> {
	return new Promise((resolve, reject) => {
		const zip = new yazl.ZipFile();
		const chunks: Buffer[] = [];
		zip.outputStream.on("data", (chunk: Buffer) => chunks.push(chunk));
		zip.outputStream.on("error", (err: Error) => reject(err));
		zip.outputStream.on("end", () => resolve(Buffer.concat(chunks)));
		for (const entry of entries) {
			zip.addBuffer(entry.content, entry.name);
		}
		zip.end();
	});
}

export async function exportTaxSubmissionTksZipOffTx(
	organizationId: string,
	submissionId: string,
	actorUserId: string | null,
	body: ExportTksZipBody,
): Promise<{
	submission: TaxDeductionSubmissionRow;
	zipBuffer: Buffer;
	xmlFileName: string;
	xmlSha256: string;
	tksChannel: TaxSubmissionChannel;
	tksReceiptId: string | null;
	signatureAttached: boolean;
}> {
	const readSnap = await withTenantReadCtx(organizationId, async (tx) => {
		const [sub] = await tx
			.select()
			.from(taxDeductionSubmissions)
			.where(
				and(
					eq(taxDeductionSubmissions.organizationId, organizationId),
					eq(taxDeductionSubmissions.id, submissionId),
				),
			)
			.limit(1);
		if (!sub) {
			throw new MedLegalDomainError(
				404,
				"TaxSubmissionNotFound",
				"Налоговый пакет КНД 1151156 не найден.",
			);
		}

		const [patient] = await tx
			.select()
			.from(patients)
			.where(
				and(
					eq(patients.organizationId, organizationId),
					eq(patients.id, sub.patientId),
				),
			)
			.limit(1);
		if (!patient) {
			throw new MedLegalDomainError(404, "PatientNotFound", "Пациент не найден.");
		}

		const settings = await getClinicSettingsFromDb(organizationId, tx);
		const channelRaw = body.submissionChannel ?? sub.submissionChannel;
		const tksChannel: TaxSubmissionChannel =
			channelRaw === "tks_kontur" ||
			channelRaw === "tks_saby" ||
			channelRaw === "tks_astral" ||
			channelRaw === "lk_ul_manual"
				? channelRaw
				: "paper_and_xml_zip";

		const tksSecretKey =
			tksChannel === "tks_kontur" ||
			tksChannel === "tks_saby" ||
			tksChannel === "tks_astral"
				? `${tksChannel}_api_token`
				: null;
		const tksSecret = tksSecretKey
			? await resolveOperationalVaultSecret(organizationId, tksSecretKey, { tx })
			: null;
		const [tksEndpointRow] = tksSecretKey
			? await tx
					.select({ allowedEgressHosts: clinicEncryptedSecrets.allowedEgressHosts })
					.from(clinicEncryptedSecrets)
					.where(
						and(
							eq(clinicEncryptedSecrets.organizationId, organizationId),
							eq(clinicEncryptedSecrets.secretKey, tksSecretKey),
						),
					)
					.limit(1)
			: [];

		return { sub, patient, settings, tksChannel, tksSecret, tksEndpointRow };
	});

	const { sub, patient, settings, tksChannel, tksSecret } = readSnap;
	const basis = isPlainRecord(sub.calculationBasisJson)
		? sub.calculationBasisJson
		: {};
	const adminProfile = isPlainRecord(patient.administrativeProfile)
		? patient.administrativeProfile
		: null;
	const taxOfficeCode =
		typeof basis.taxOfficeCode === "string" &&
		cleanDigits(basis.taxOfficeCode).length === 4
			? cleanDigits(basis.taxOfficeCode)
			: cleanDigits(configuredTaxOfficeCode() ?? "");

	const certificateKind: "1" | "2" | "3" =
		sub.correctionNumber >= 999
			? "3"
			: sub.correctionNumber > 0
				? "2"
				: "1";
	const kinship: FnsKinshipCode =
		sub.patientKinshipCode === "2" ||
		sub.patientKinshipCode === "3" ||
		sub.patientKinshipCode === "4" ||
		sub.patientKinshipCode === "5"
			? sub.patientKinshipCode
			: "1";
	const payerBirthDate =
		typeof basis.payerBirthDate === "string" && basis.payerBirthDate
			? basis.payerBirthDate
			: patient.birthDate ?? "1985-01-01";
	const payerIdentityDocument =
		typeof basis.payerIdentityDocument === "string"
			? basis.payerIdentityDocument
			: adminProfile && typeof adminProfile.identityDocument === "string"
				? adminProfile.identityDocument
				: null;

	const xmlEncoding: "windows-1251" | "UTF-8" =
		sub.xmlEncoding === "UTF-8" ? "UTF-8" : "windows-1251";
	const issuedDateIso = todayDateKeyInTimeZone(
		resolveValidIanaTimeZone(settings.profile.timezone),
		new Date(),
	);
	const payload = buildFnsPayloadForSubmission({
		certificateNumber: sub.certificateNumber,
		issuedDateIso,
		taxYear: sub.taxYear,
		taxInspectionCode: taxOfficeCode,
		certificateKind,
		correctionNumber: sub.correctionNumber,
		clinicProfile: settings.profile,
		payerFullName: sub.payerFullName,
		payerInn: sub.payerInn,
		payerBirthDate,
		payerIdentityDocument,
		patientKinshipCode: kinship,
		patientFullName: patient.fullName,
		patientBirthDate: patient.birthDate ?? payerBirthDate,
		patientInn:
			adminProfile && typeof adminProfile.taxpayerInn === "string"
				? adminProfile.taxpayerInn
				: null,
		patientIdentityDocument:
			adminProfile && typeof adminProfile.identityDocument === "string"
				? adminProfile.identityDocument
				: null,
		code1Kopecks: sub.code1Kopecks,
		code2Kopecks: sub.code2Kopecks,
	});

	const builtXml = buildValidatedTaxXml({ payload, xmlEncoding });

	let signatureBase64 = body.moSignaturePkcs7?.trim() || sub.moSignaturePkcs7?.trim() || null;
	if (!signatureBase64 && body.certThumbprint) {
		const signResult = await executeSignDetachedGost(
			builtXml.xmlBytes,
			body.certThumbprint,
		);
		if (!signResult.success) {
			throw new MedLegalDomainError(
				502,
				"CryptoProCliSignFailed",
				`КриптоПро CSP отклонил подписание: ${signResult.message}`,
			);
		}
		signatureBase64 = signResult.signatureBase64;
	}

	let tksReceiptId: string | null = sub.fnsReceiptId ?? null;
	if (
		tksChannel === "tks_kontur" ||
		tksChannel === "tks_saby" ||
		tksChannel === "tks_astral"
	) {
		if (!tksSecret) {
			throw new MedLegalDomainError(
				409,
				"TksChannelNotConfigured",
				`Оператор ЭДО/ТКС (${tksChannel}) не настроен в сейфе ключей клиники. Выберите выгрузку ZIP или сохраните токен ${tksChannel}_api_token.`,
			);
		}
		if (!signatureBase64) {
			throw new MedLegalDomainError(
				409,
				"TksSignatureRequired",
				"Для автоматической отправки через ТКС/ЭДО требуется откреплённая УКЭП МО (.sig).",
			);
		}
		const endpointHost = tksSecret.allowedEgressHosts[0];
		if (!endpointHost) {
			throw new MedLegalDomainError(
				409,
				"TksEndpointNotConfigured",
				`В сейфе секретов для ${tksChannel} не указан разрешённый хост шлюза ТКС.`,
			);
		}
		const uploadUrl = `https://${endpointHost}/v1/fns/knd1151156/submit`;
		const resp = await outboundCircuitBreakerRegistry.fetchWithCircuit(
			`tks_${tksChannel}`,
			uploadUrl,
			{
				method: "POST",
				headers: {
					"Content-Type": "application/json",
					Authorization: `Bearer ${tksSecret.plaintext}`,
				},
				body: JSON.stringify({
					fileName: `${builtXml.fileName}.xml`,
					xmlBase64: builtXml.xmlBytes.toString("base64"),
					signaturePkcs7Base64: signatureBase64,
					sha256: builtXml.xmlSha256,
				}),
			},
			{ requestTimeoutMs: 12_000 },
		);
		if (!resp.ok) {
			const errText = await resp.text();
			throw new MedLegalDomainError(
				502,
				"TksGatewayRejected",
				`Шлюз ТКС ${tksChannel} вернул HTTP ${resp.status}: ${errText.slice(0, 300)}`,
			);
		}
		const jsonRaw: unknown = await resp.json();
		if (isPlainRecord(jsonRaw) && typeof jsonRaw.receiptId === "string") {
			tksReceiptId = jsonRaw.receiptId;
		} else {
			tksReceiptId = `TKS-${builtXml.xmlSha256.slice(0, 12)}`;
		}
	}

	const entries: Array<{ name: string; content: Buffer }> = [
		{ name: `${builtXml.fileName}.xml`, content: builtXml.xmlBytes },
		{
			name: "manifest.json",
			content: Buffer.from(
				JSON.stringify(
					{
						knd: "1184043",
						printForm: "1151156",
						xsdVersion: "5.01",
						encoding: xmlEncoding,
						taxYear: sub.taxYear,
						correctionNumber: sub.correctionNumber,
						xmlFileName: `${builtXml.fileName}.xml`,
						xmlSha256: builtXml.xmlSha256,
						signatureFileName: signatureBase64
							? `${builtXml.fileName}.xml.sig`
							: null,
						tksChannel,
						tksReceiptId,
						generatedAt: new Date().toISOString(),
					},
					null,
					2,
				),
				"utf-8",
			),
		},
	];
	if (signatureBase64) {
		entries.push({
			name: `${builtXml.fileName}.xml.sig`,
			content: Buffer.from(signatureBase64, "base64"),
		});
	}

	const zipBuffer = await packZipBuffers(entries);

	const updatedSubmission = await withTenantWriteCtx(organizationId, async (tx) => {
		const [updated] = await tx
			.update(taxDeductionSubmissions)
			.set({
				submissionChannel: tksChannel,
				submissionStatus: signatureBase64 ? "exported_or_sent" : "validated",
				moSignaturePkcs7: signatureBase64,
				xmlFileName: builtXml.fileName,
				xmlSha256: builtXml.xmlSha256,
				fnsReceiptId: tksReceiptId,
				submittedAt: new Date(),
				updatedAt: new Date(),
			})
			.where(
				and(
					eq(taxDeductionSubmissions.organizationId, organizationId),
					eq(taxDeductionSubmissions.id, sub.id),
				),
			)
			.returning();

		if (!updated) {
			throw new MedLegalDomainError(404, "TaxSubmissionNotFound", "Справка не найдена.");
		}

		await recordAuditEventInDb(
			organizationId,
			{
				entityType: "tax_deduction_submission",
				entityId: updated.id,
				action: "TAX_PACKAGE_EXPORTED",
				reason: `Канал=${tksChannel}, файл=${builtXml.fileName}.xml, УКЭП=${signatureBase64 ? "да" : "нет"}`,
				actorUserId,
			},
			tx,
		);

		if (body.notifyPatient && (patient.phone || patient.email)) {
			const channel = patient.phone ? "sms" : "email";
			const recipient = patient.phone ?? patient.email ?? "";
			if (recipient) {
				await enqueueMessage(
					{
						organizationId,
						patientId: patient.id,
						channel,
						intent: "document_ready",
						scope: "service",
						recipientAddress: recipient,
						subject: `Справка ФНС КНД 1151156 за ${sub.taxYear} год`,
						body: `Ваша справка об оплате медицинских услуг за ${sub.taxYear} год (№ ${sub.certificateNumber}) готова и оформлена в клинике.`,
						dedupeKey: `tax-sub-ready-${updated.id}-corr-${updated.correctionNumber}`,
					},
					tx,
				);
			}
		}

		return updated;
	});

	return {
		submission: updatedSubmission,
		zipBuffer,
		xmlFileName: builtXml.fileName,
		xmlSha256: builtXml.xmlSha256,
		tksChannel,
		tksReceiptId,
		signatureAttached: Boolean(signatureBase64),
	};
}
