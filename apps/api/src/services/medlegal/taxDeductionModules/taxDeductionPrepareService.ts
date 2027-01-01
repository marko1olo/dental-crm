import { randomUUID } from "node:crypto";
import {
	calculateNdflRefundEstimateKopecks,
	cleanDigits,
	computeKnd1151156MedicalBaseFromAllocations,
	isDmsInsurancePayment,
	resolveValidIanaTimeZone,
	todayDateKeyInTimeZone,
	type TaxBatchPrepareBody,
	type TaxFinancingKind,
} from "@dental/shared";
import { recordAuditEventInDb } from "../../../db/auditQuery.js";
import type { TenantDb } from "../../../db/rls.js";
import { getClinicSettingsFromDb } from "../../../db/settingsQuery.js";
import { isPlainRecord } from "../../../lib/safeHttpJson.js";
import { createApiLogger, safeLogError } from "../../../observability/logger.js";
import { resolveEffectiveTaxOfficeCode } from "../../../routes/documents/sharedDocUtils/taxCertificateEngine.js";
import { MedLegalDomainError } from "../signingEngine/types.js";
import {
	getCalendarYearInTimezone,
	isReturnOrRefundedReceipt,
	resolveFinancingKind,
	splitPaymentDeductionKopecks,
} from "./taxDeductionCalculator.pure.js";
import {
	parseIdentityDocString,
	readExplicitIdentityDocTypeCode,
	resolvePayerAndKinshipPure,
} from "./taxDeductionPayer.pure.js";
import {
	findPatientForTaxInTx,
	insertPreparedSubmissionWithLinksInTx,
	loadFiscalLineAllocationsByPaymentIdsInTx,
	loadInstallmentContractHintsInTx,
	lockPaymentsForTaxBatchInTx,
	resolveFamilyHeadAndRelationshipInTx,
} from "./taxDeductionRepo.js";
import type {
	PreparedTaxBatchResult,
	TaxAllocationEntry,
} from "./taxDeductionTypes.js";
import {
	buildFnsPayloadForSubmission,
	buildValidatedTaxXml,
} from "./taxDeductionXmlBuilder.pure.js";

const taxLogger = createApiLogger("taxDeductionBatchService");

export async function prepareTaxDeductionBatchInTx(
	tx: TenantDb,
	organizationId: string,
	actorUserId: string | null,
	body: TaxBatchPrepareBody,
): Promise<PreparedTaxBatchResult> {
	const settings = await getClinicSettingsFromDb(organizationId, tx);
	const taxOfficeCode =
		(await resolveEffectiveTaxOfficeCode(organizationId, tx, body.taxOfficeCode)) ?? "";
	if (taxOfficeCode.length !== 4) {
		throw new MedLegalDomainError(
			409,
			"TaxOfficeCodeMissing",
			"Укажите 4-значный код ИФНС (настройка clinic.legal.tax_office_code, переменная окружения DENTE_FNS_TAX_OFFICE_CODE или параметр taxOfficeCode).",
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
		const patient = await findPatientForTaxInTx(tx, organizationId, item.patientId);
		if (!patient) {
			throw new MedLegalDomainError(
				404,
				"PatientNotFound",
				`Пациент ${item.patientId} не найден.`,
			);
		}

		const sortedPaymentIds = [...new Set(item.paymentIds)].sort();
		const lockedPayments = await lockPaymentsForTaxBatchInTx(
			tx,
			organizationId,
			item.patientId,
			sortedPaymentIds,
		);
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
		const contractFinMap = await loadInstallmentContractHintsInTx(
			tx,
			organizationId,
			installmentIds,
		);

		const lockedPaymentIds = lockedPayments.map((p) => p.id);
		const allocsByPaymentId = await loadFiscalLineAllocationsByPaymentIdsInTx(
			tx,
			organizationId,
			lockedPaymentIds,
		);

		let code1Total = 0n;
		let code2Total = 0n;
		const paymentAllocations: TaxAllocationEntry[] = [];

		for (const p of lockedPayments) {
			if (
				p.status !== "paid" ||
				p.amountKopecks <= 0n ||
				isReturnOrRefundedReceipt(p.fiscalReceipt)
			) {
				throw new MedLegalDomainError(
					409,
					"TaxPaymentInvalidStatus",
					`Платёж ${p.id} имеет статус ${p.status} и сумму ${p.amountKopecks} коп. — включение в справку ФНС запрещено.`,
				);
			}
			const noteLower = (p.note ?? "").toLowerCase();
			if (isDmsInsurancePayment(p.method, p.note ?? undefined)) {
				throw new MedLegalDomainError(
					409,
					"TaxPaymentDmsExcluded",
					`Платёж ${p.id} оплачен по договору ДМС страховой компанией — включение в справку ФНС запрещено (ст. 219 НК РФ).`,
				);
			}
			if (
				p.method === "certificate" ||
				noteLower.includes("бонус") ||
				noteLower.includes("подарочн")
			) {
				throw new MedLegalDomainError(
					409,
					"TaxPaymentNonDeductibleMethod",
					`Платёж ${p.id} оплачен сертификатом или бонусами — не является расходом налогоплательщика (ст. 219 НК РФ).`,
				);
			}
			const receiptRec = isPlainRecord(p.fiscalReceipt) ? p.fiscalReceipt : null;
			const isAdvanceTopup =
				receiptRec?.isPersonalAdvanceTopup === true ||
				receiptRec?.calculationMethod === "advance" ||
				noteLower.includes("внесение аванс");
			if (isAdvanceTopup) {
				throw new MedLegalDomainError(
					409,
					"TaxPaymentAdvanceTopupExcluded",
					`Платёж ${p.id} является пополнением депозита/аванса до оказания медуслуги — вычет предоставляется один раз при зачёте за оказанное лечение.`,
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
			const paidYear = getCalendarYearInTimezone(
				new Date(p.paidAt),
				timeZone,
				(err) =>
					taxLogger.warn(
						{ err: safeLogError(err), timeZone },
						"Invalid clinic timezone fallback to UTC year",
					),
			);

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
			code1Total += BigInt(code1Kopecks);
			code2Total += BigInt(code2Kopecks);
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

		const shouldCheckFamilyHead =
			Boolean(patient.familyGroupId) &&
			(firstP?.method === "family_wallet" ||
				(!item.payerInn &&
					!firstP?.payerInn &&
					!(
						adminProfile &&
						typeof adminProfile.taxpayerInn === "string" &&
						adminProfile.taxpayerInn
					)));

		const { familyPayerPatient, inferredKinshipFromFamily } =
			shouldCheckFamilyHead && patient.familyGroupId
				? await resolveFamilyHeadAndRelationshipInTx(
						tx,
						organizationId,
						patient.id,
						patient.familyGroupId,
					)
				: { familyPayerPatient: null, inferredKinshipFromFamily: null };

		const resolvedPayer = resolvePayerAndKinshipPure({
			explicitPayerFullName: item.payerFullName,
			explicitPayerInn: item.payerInn,
			explicitPayerBirthDate: item.payerBirthDate,
			explicitPayerIdentityDocument: item.payerIdentityDocument,
			explicitKinshipCode: item.patientKinshipCode,
			paymentPayerFullName: firstP?.payerFullName,
			paymentPayerInn: firstP?.payerInn,
			paymentPayerBirthDate: firstP?.payerBirthDate,
			paymentPayerIdentityDocument: firstP?.payerIdentityDocument,
			patientFullName: patient.fullName,
			patientBirthDate: patient.birthDate,
			patientAdminProfile: adminProfile,
			familyPayerPatient,
			inferredKinshipFromFamily,
		});

		const certNumber =
			item.certificateNumber ??
			`${body.taxYear}-${randomUUID().replace(/\D/g, "").slice(0, 6) || "100001"}`;
		const code1Num = Number(code1Total);
		const code2Num = Number(code2Total);

		const familyPayerDoc =
			familyPayerPatient &&
			typeof familyPayerPatient.administrativeProfile === "object" &&
			familyPayerPatient.administrativeProfile !== null &&
			"identityDocument" in familyPayerPatient.administrativeProfile &&
			typeof Reflect.get(familyPayerPatient.administrativeProfile, "identityDocument") === "string"
				? Reflect.get(familyPayerPatient.administrativeProfile, "identityDocument")
				: null;
		const payerIdentityDocumentType =
			familyPayerDoc && resolvedPayer.payerIdentityDocument === familyPayerDoc
				? readExplicitIdentityDocTypeCode(familyPayerPatient?.administrativeProfile, [
						"identityDocumentType",
						"identityDocTypeCode",
						"docTypeCode",
					])
				: !item.payerIdentityDocument && !firstP?.payerIdentityDocument
					? readExplicitIdentityDocTypeCode(adminProfile, [
							"identityDocumentType",
							"identityDocTypeCode",
							"docTypeCode",
						])
					: undefined;
		const patientIdentityDocumentType = readExplicitIdentityDocTypeCode(adminProfile, [
			"identityDocumentType",
			"identityDocTypeCode",
			"docTypeCode",
		]);

		const fnsPayload = buildFnsPayloadForSubmission({
			certificateNumber: certNumber,
			issuedDateIso,
			taxYear: body.taxYear,
			taxInspectionCode: taxOfficeCode,
			certificateKind: "1",
			correctionNumber: 0,
			clinicProfile: settings.profile,
			payerFullName: resolvedPayer.payerFullName,
			payerInn: resolvedPayer.payerInn,
			payerBirthDate: resolvedPayer.payerBirthDate,
			payerIdentityDocument: resolvedPayer.payerIdentityDocument,
			payerIdentityDocumentType,
			patientKinshipCode: resolvedPayer.patientKinshipCode,
			patientFullName: patient.fullName,
			patientBirthDate: patient.birthDate ?? resolvedPayer.payerBirthDate,
			patientInn:
				adminProfile && typeof adminProfile.taxpayerInn === "string"
					? adminProfile.taxpayerInn
					: null,
			patientIdentityDocument:
				adminProfile && typeof adminProfile.identityDocument === "string"
					? adminProfile.identityDocument
					: null,
			patientIdentityDocumentType,
			code1Kopecks: code1Num,
			code2Kopecks: code2Num,
		});

		const builtXml = buildValidatedTaxXml({
			payload: fnsPayload,
			xmlEncoding: body.xmlEncoding,
		});
		const ndflEstimate = calculateNdflRefundEstimateKopecks({
			code1Kopecks: code1Num,
			code2Kopecks: code2Num,
			taxYear: body.taxYear,
			taxpayerAnnualIncomeKopecks: item.taxpayerAnnualIncomeKopecks,
		});

		const insertedSubmission = await insertPreparedSubmissionWithLinksInTx({
			tx,
			organizationId,
			submissionValues: {
				organizationId,
				patientId: item.patientId,
				taxYear: body.taxYear,
				certificateNumber: certNumber,
				correctionNumber: 0,
				payerFullName: resolvedPayer.payerFullName,
				payerInn: resolvedPayer.payerInn,
				patientKinshipCode: resolvedPayer.patientKinshipCode,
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
					payerBirthDate: resolvedPayer.payerBirthDate,
					payerIdentityDocument: resolvedPayer.payerIdentityDocument,
					payerIdentityDocumentType: payerIdentityDocumentType ?? null,
					patientIdentityDocumentType: patientIdentityDocumentType ?? null,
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
			},
			paymentLinks: paymentAllocations.map((alloc) => ({
				organizationId,
				paymentId: alloc.paymentId,
				taxYear: body.taxYear,
				financingKind: alloc.financingKind,
				allocatedCode1Kopecks: BigInt(alloc.code1Kopecks),
				allocatedCode2Kopecks: BigInt(alloc.code2Kopecks),
				isActive: true,
			})),
		});

		await recordAuditEventInDb(
			organizationId,
			{
				entityType: "tax_deduction_submission",
				entityId: insertedSubmission.id,
				action: "TAX_DEDUCTION_BATCH_PREPARED",
				reason: `КНД 1151156 (${body.taxYear}): Код 1=${code1Num} коп., Код 2=${code2Num} коп., ставка НДФЛ ${ndflEstimate.appliedRatePercent}%`,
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
