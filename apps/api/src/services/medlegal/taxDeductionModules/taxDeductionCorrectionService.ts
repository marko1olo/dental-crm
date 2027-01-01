import {
	cleanDigits,
	resolveValidIanaTimeZone,
	todayDateKeyInTimeZone,
	type FnsKinshipCode,
	type IssueTaxCorrectionBody,
} from "@dental/shared";
import { and, asc, eq, inArray } from "drizzle-orm";
import { recordAuditEventInDb } from "../../../db/auditQuery.js";
import type { TenantDb } from "../../../db/rls.js";
import {
	taxDeductionSubmissions,
	taxSubmissionPaymentLinks,
	type TaxDeductionSubmissionRow,
} from "../../../db/schema.js";
import { getClinicSettingsFromDb } from "../../../db/settingsQuery.js";
import { isPlainRecord } from "../../../lib/safeHttpJson.js";
import { resolveEffectiveTaxOfficeCode } from "../../../routes/documents/sharedDocUtils/taxCertificateEngine.js";
import { MedLegalDomainError } from "../signingEngine/types.js";
import {
	allocateRefundDeductionsPure,
	TERMINAL_RETIRED_TAX_STATUSES,
} from "./taxDeductionCalculator.pure.js";
import {
	deactivateAndSupersedeSubmissionInTx,
	insertCorrectionSubmissionAndLinksInTx,
	loadItemScopedRefundBreakdownInTx,
	lockActiveLinksForSubmissionInTx,
	lockSubmissionForUpdateInTx,
} from "./taxDeductionCorrectionRepo.js";
import { findPatientForTaxInTx } from "./taxDeductionRepo.js";
import { readExplicitIdentityDocTypeCode } from "./taxDeductionPayer.pure.js";
import type {
	TaxRefundInput,
	TaxRefundOutcome,
	TaxSubmissionLinkInput,
} from "./taxDeductionTypes.js";
import {
	buildFnsPayloadForSubmission,
	buildValidatedTaxXml,
} from "./taxDeductionXmlBuilder.pure.js";

async function createCorrectionSubmissionFromLockedTx(params: {
	tx: TenantDb;
	organizationId: string;
	original: TaxDeductionSubmissionRow;
	actorUserId: string | null;
	refundTriggerPaymentId: string | null;
	newCode1Kopecks: number;
	newCode2Kopecks: number;
	remainingLinks: readonly TaxSubmissionLinkInput[];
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

	await deactivateAndSupersedeSubmissionInTx({
		tx,
		organizationId,
		originalSubmissionId: original.id,
		refundTriggerPaymentId:
			params.refundTriggerPaymentId ?? original.refundTriggerPaymentId,
	});

	const settings = await getClinicSettingsFromDb(organizationId, tx);
	const patient = await findPatientForTaxInTx(tx, organizationId, original.patientId);
	const prevBasis = isPlainRecord(original.calculationBasisJson)
		? original.calculationBasisJson
		: {};
	const taxOfficeCode =
		typeof prevBasis.taxOfficeCode === "string" &&
		cleanDigits(prevBasis.taxOfficeCode).length === 4
			? cleanDigits(prevBasis.taxOfficeCode)
			: (await resolveEffectiveTaxOfficeCode(organizationId, tx)) ?? "";

	let xmlFileName = original.xmlFileName;
	let xmlSha256 = original.xmlSha256;
	const xmlEncoding: "windows-1251" | "UTF-8" =
		original.xmlEncoding === "UTF-8" ? "UTF-8" : "windows-1251";

	if (
		patient &&
		taxOfficeCode.length === 4 &&
		cleanDigits(settings.profile.inn).length >= 10 &&
		cleanDigits(settings.profile.ogrn).length >= 13
	) {
		const adminProfile = isPlainRecord(patient.administrativeProfile)
			? patient.administrativeProfile
			: null;
		const payerBirthDate =
			typeof prevBasis.payerBirthDate === "string" && prevBasis.payerBirthDate
				? prevBasis.payerBirthDate
				: patient.birthDate ?? "";
		const payerIdentityDocument =
			typeof prevBasis.payerIdentityDocument === "string"
				? prevBasis.payerIdentityDocument
				: adminProfile && typeof adminProfile.identityDocument === "string"
					? adminProfile.identityDocument
					: null;
		const payerIdentityDocumentType =
			typeof prevBasis.payerIdentityDocumentType === "string" &&
			prevBasis.payerIdentityDocumentType.trim()
				? prevBasis.payerIdentityDocumentType.trim()
				: typeof prevBasis.payerIdentityDocument !== "string"
					? readExplicitIdentityDocTypeCode(adminProfile, [
							"identityDocumentType",
							"identityDocTypeCode",
							"docTypeCode",
						])
					: undefined;
		const patientIdentityDocumentType =
			typeof prevBasis.patientIdentityDocumentType === "string" &&
			prevBasis.patientIdentityDocumentType.trim()
				? prevBasis.patientIdentityDocumentType.trim()
				: readExplicitIdentityDocTypeCode(adminProfile, [
						"identityDocumentType",
						"identityDocTypeCode",
						"docTypeCode",
					]);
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
			payerIdentityDocumentType,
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
			patientIdentityDocumentType,
			code1Kopecks: nextCode1,
			code2Kopecks: nextCode2,
		});
		const built = buildValidatedTaxXml({ payload, xmlEncoding });
		xmlFileName = built.fileName;
		xmlSha256 = built.xmlSha256;
	}

	const activeLinksToInsert = isZeroedCancellation
		? []
		: params.remainingLinks.filter(
				(l) => l.allocatedCode1Kopecks > 0 || l.allocatedCode2Kopecks > 0,
			);

	const correctionRow = await insertCorrectionSubmissionAndLinksInTx({
		tx,
		organizationId,
		taxYear: original.taxYear,
		values: {
			organizationId,
			documentId: original.documentId,
			patientId: original.patientId,
			taxYear: original.taxYear,
			certificateNumber: original.certificateNumber,
			correctionNumber: nextCorrectionNumber,
			payerFullName: original.payerFullName,
			payerInn: original.payerInn,
			patientKinshipCode: original.patientKinshipCode,
			code1Kopecks: BigInt(nextCode1),
			code2Kopecks: BigInt(nextCode2),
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
				previousCode1Kopecks: Number(original.code1Kopecks),
				previousCode2Kopecks: Number(original.code2Kopecks),
				correctedFromSubmissionId: original.id,
			},
			createdByUserId: params.actorUserId,
		},
		activeLinks: activeLinksToInsert,
	});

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
	const original = await lockSubmissionForUpdateInTx(
		tx,
		organizationId,
		submissionId,
	);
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

	const links = await lockActiveLinksForSubmissionInTx(
		tx,
		organizationId,
		original.id,
	);
	const deduct1 = Math.max(0, body.refundedCode1Kopecks ?? 0);
	const deduct2 = Math.max(0, body.refundedCode2Kopecks ?? 0);
	const newCode1 = Math.max(0, Number(original.code1Kopecks) - deduct1);
	const newCode2 = Math.max(0, Number(original.code2Kopecks) - deduct2);

	const remainingLinks = links.map((l) => {
		if (
			body.refundTriggerPaymentId &&
			l.paymentId === body.refundTriggerPaymentId
		) {
			return {
				paymentId: l.paymentId,
				financingKind: l.financingKind,
				allocatedCode1Kopecks: Math.max(0, Number(l.allocatedCode1Kopecks) - deduct1),
				allocatedCode2Kopecks: Math.max(0, Number(l.allocatedCode2Kopecks) - deduct2),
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
	input: TaxRefundInput,
): Promise<TaxRefundOutcome> {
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

	const breakdown =
		input.refundedItemIds && input.refundedItemIds.length > 0
			? await loadItemScopedRefundBreakdownInTx(
					tx,
					input.organizationId,
					input.originalPaymentId,
					input.refundPaymentId,
					input.refundAmountKopecks,
					input.refundedItemIds,
				)
			: {
					hasExplicitItemBreakdown: false,
					itemCode1RefundKop: null,
					itemCode2RefundKop: null,
				};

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
		const allLinks = await lockActiveLinksForSubmissionInTx(
			tx,
			input.organizationId,
			original.id,
		);
		const allocation = allocateRefundDeductionsPure({
			allLinks,
			targetPaymentId: input.originalPaymentId,
			refundAmountKopecks: input.refundAmountKopecks,
			hasExplicitItemBreakdown: breakdown.hasExplicitItemBreakdown,
			itemCode1RefundKop: breakdown.itemCode1RefundKop,
			itemCode2RefundKop: breakdown.itemCode2RefundKop,
		});
		if (allocation.deduct1Total === 0 && allocation.deduct2Total === 0) {
			continue;
		}
		affectedSubmissionIds.push(original.id);

		const correction = await createCorrectionSubmissionFromLockedTx({
			tx,
			organizationId: input.organizationId,
			original,
			actorUserId: input.actorUserId ?? null,
			refundTriggerPaymentId: input.refundPaymentId,
			newCode1Kopecks: Math.max(0, Number(original.code1Kopecks) - allocation.deduct1Total),
			newCode2Kopecks: Math.max(0, Number(original.code2Kopecks) - allocation.deduct2Total),
			remainingLinks: allocation.remainingLinks,
			forceCancel999: false,
			reason:
				input.reason ??
				`Автоматическая корректировка КНД 1151156 при кассовом возврате по платежу ${input.originalPaymentId}`,
		});
		issuedCorrectionIds.push(correction.id);
	}

	return { affectedSubmissionIds, issuedCorrectionIds };
}
