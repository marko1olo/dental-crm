import {
	type GeneratedDocument,
	type Patient,
	type DocumentKind,
	documentKindMetadata,
	renderForm003vuHtml,
	injectVisualSignatureStampIntoHtml,
	formatKopecksRu,
	parseKopecks,
	sumKopecks,
} from "@dental/shared";
import { isPlainRecord } from "../lib/safeHttpJson.js";
import { repairMojibakeText } from "../text/repairMojibake.js";
import {
	DocumentRenderContext,
	escapeHtml,
	patientAdministrativeProfile,
	patientIdentityDocument,
	clinicDisplayName,
	clinicLicenseLine,
	clinicLegalRequisites,
	clinicSignatory,
	documentPayloadBlockReason,
	documentRequiresClinicLegalProfile,
	clinicLegalProfileMissingFields,
} from "./templates/baseRenderUtils.js";
import { baseDocument } from "./templates/baseDocument.js";
import { resolveDocumentDigitalSignatureStamp } from "./templates/signatureRenderUtils.js";
import {
	paidMedicalServicesContract,
	financialDocumentTreatmentItems,
	completedWorksAct,
	treatmentPlanBackedFinancialKinds,
	treatmentPlanItemTotalKopecks,
	unreadableTreatmentPlanItems,
} from "./templates/contractAndActTemplates.js";
import {
	paidPaymentsForDocument,
	hasAllFiscalReceipts,
	hasAllFiscalReceiptDates,
	hasAllPaymentPayerIdentities,
} from "./templates/taxHelpers.js";
import {
	paymentReceiptSelectionBlockReason,
	completedWorksActFiscalReceiptBlockReason,
	paymentRefundCorrectionFiscalReceiptBlockReason,
	taxFiscalDocumentBlockReason,
	taxDocumentBlockReason,
} from "./templates/taxFiscalValidation.js";
import {
	taxDeductionCertificate,
	legacyTaxDeductionCertificate,
	taxDeductionApplication,
	taxDeductionRegistry,
} from "./templates/taxTemplates.js";
import {
	informedConsent,
	procedureSpecificConsentPacket,
	treatmentPlan,
	treatmentPlanAcceptance,
	fallbackTreatmentPlanAcceptance,
	anesthesiaConsentLog,
	prescriptionMedicationOrder,
	personalDataConsent,
	minorLegalRepresentativeConsent,
	photoVideoConsent,
	medicalInterventionRefusal,
} from "./templates/consentTemplates.js";
import {
	treatmentCostEstimate,
	paymentInvoice,
	paymentReceipt,
	installmentPaymentSchedule,
	paymentRefundCorrectionRequest,
} from "./templates/financialTemplates.js";
import {
	postVisitRecommendations,
} from "./templates/postVisitTemplates.js";
import {
	medicalRecordExtract,
	structuredMedicalRecordCopyRequest,
	medicalDocumentReleaseReceipt,
	xrayCbctReferral,
	labWorkOrder,
	visitAttendanceCertificate,
	warrantyServiceMemo,
	patientIntakeQuestionnaire,
} from "./templates/memosAndExtractsTemplates.js";
import {
	dentalMedicalCard043u,
	orthodonticMedicalCard043_1u,
	radiationDoseSheet,
} from "./templates/statutoryTemplates.js";

// Full transparent re-exports (Zero-Downtime Contract)
export * from "./templates/baseRenderUtils.js";
export * from "./templates/signatureRenderUtils.js";
export * from "./templates/baseDocument.js";
export * from "./templates/contractAndActTemplates.js";
export * from "./templates/taxHelpers.js";
export * from "./templates/taxFiscalValidation.js";
export * from "./templates/taxTemplates.js";
export * from "./templates/consentTemplates.js";
export * from "./templates/financialTemplates.js";
export * from "./templates/postVisitTemplates.js";
export * from "./templates/printLayoutTemplates.js";
export * from "./templates/memosAndExtractsTemplates.js";
export * from "./templates/statutoryTemplates.js";

function hasDocumentDraftOrBlankFlag(payload: unknown): boolean {
	if (!isPlainRecord(payload)) return false;
	return Boolean(payload.isDraft) || Boolean(payload.isBlank);
}

const unresolvedPlaceholderPatterns = [
	"заполнить",
	"________",
	"указать врачом",
	"указать по",
	"не указана",
	"не указан",
].map((pattern) => repairMojibakeText(pattern));

export function documentHasUnresolvedPlaceholders(html: string): boolean {
	if (html.includes("[[{") || html.includes("}]]")) return true;
	const htmlWithoutSignatureBlanks = html.replace(
		/<div class="signatures">[\s\S]*?<\/div>/g,
		"",
	);
	const normalized = htmlWithoutSignatureBlanks.toLocaleLowerCase("ru-RU");
	return unresolvedPlaceholderPatterns.some((pattern) =>
		normalized.includes(pattern),
	);
}


export function renderDocumentHtml(
	document: GeneratedDocument,
	patient: Patient,
	context: DocumentRenderContext = {},
) {
	const renderBody = (): string => {
		switch (document.kind) {
			case "paid_medical_services_contract":
				return paidMedicalServicesContract(document, context);
			case "completed_works_act":
				return completedWorksAct(document, context);
			case "tax_deduction_certificate":
				return taxDeductionCertificate(document, patient, context);
			case "informed_consent":
				return informedConsent(document);
			case "procedure_specific_consent_packet":
				return procedureSpecificConsentPacket(document);
			case "treatment_plan":
				return treatmentPlan(document);
			case "treatment_plan_acceptance":
				return treatmentPlanAcceptance(document);
			case "anesthesia_consent_log":
				return anesthesiaConsentLog(document);
			case "prescription_medication_order":
				return prescriptionMedicationOrder(document);
			case "personal_data_processing_consent":
				return personalDataConsent(document, patient);
			case "minor_legal_representative_consent":
				return minorLegalRepresentativeConsent(document, patient);
			case "photo_video_consent":
				return photoVideoConsent(document);
			case "medical_intervention_refusal":
				return medicalInterventionRefusal(document);
			case "treatment_cost_estimate":
				return treatmentCostEstimate(document, context);
			case "payment_invoice":
				return paymentInvoice(document, context);
			case "payment_receipt":
				return paymentReceipt(document, context);
			case "installment_payment_schedule":
				return installmentPaymentSchedule(document, context);
			case "post_visit_recommendations":
				return postVisitRecommendations(document, context);
			case "medical_record_extract":
				return document.payload?.medicalCardExtract003vu
					? renderForm003vuHtml(document.payload.medicalCardExtract003vu)
					: medicalRecordExtract(document, patient);
			case "outpatient_medical_card_025u":
			case "dental_medical_card_043u":
				return dentalMedicalCard043u(document, patient);
			case "orthodontic_medical_card_043_1u":
				return orthodonticMedicalCard043_1u(document, patient);
			case "daily_dentist_diary_037u":
			case "summary_dentist_statement_039u":
				return `<section><h2>Архивная форма</h2><p class="notice">Советские формы 037/у и 039/у (УЕТ 1988 г.) выведены из эксплуатации. Вся медицинская деятельность ведется в цифровой ЭМК (Медицинская карта стоматологического пациента).</p></section>`;
			case "medical_record_copy_request":
				return structuredMedicalRecordCopyRequest(document, patient);
			case "medical_document_release_receipt":
				return medicalDocumentReleaseReceipt(document, patient);
			case "xray_cbct_referral":
				return xrayCbctReferral(document);
			case "radiation_dose_sheet":
				return radiationDoseSheet(document, patient);
			case "lab_work_order":
				return labWorkOrder(document);
			case "visit_attendance_certificate":
				return visitAttendanceCertificate(document, patient);
			case "warranty_service_memo":
				return warrantyServiceMemo(document);
			case "payment_refund_correction_request":
				return paymentRefundCorrectionRequest(document, context);
			case "tax_deduction_application":
				return taxDeductionApplication(document, patient, context);
			case "legacy_tax_deduction_certificate":
				return legacyTaxDeductionCertificate(document, patient, context);
			case "tax_deduction_registry":
				return taxDeductionRegistry(document, context);
			case "patient_intake_questionnaire":
				return patientIntakeQuestionnaire(document);
			default:
				return "";
		}
	};

	const rawHtml = baseDocument(
		document.title,
		patient,
		document,
		renderBody(),
		context,
	);

	const stampHtml = resolveDocumentDigitalSignatureStamp(
		document,
		context.clinicProfile,
	);
	const finalHtml = stampHtml
		? injectVisualSignatureStampIntoHtml(rawHtml, stampHtml)
		: rawHtml;

	return repairMojibakeText(finalHtml);
}

export function documentIssueBlockReasonRaw(
	document: GeneratedDocument,
	patient: Patient,
	context: DocumentRenderContext = {},
): string | null {
	if (document.status === "voided") {
		return "Аннулированный документ нельзя выдать.";
	}
	if (document.status === "issued") {
		return null;
	}

	const metadata = documentKindMetadata[document.kind];
	if (metadata.requiresVisit && !document.visitId) {
		return "Документ должен быть связан с конкретным визитом перед выдачей.";
	}

	const isBlankPaidContract =
		document.kind === "paid_medical_services_contract" &&
		(Number(document.payload?.paidMedicalServicesContract?.estimatedTotalRub || 0) === 0 ||
			!document.payload?.paidMedicalServicesContract?.doctorFullName?.trim() ||
			!financialDocumentTreatmentItems(document, context).length);
	const isBlankInformedConsent =
		document.kind === "informed_consent" &&
		!document.payload?.informedConsent?.doctorFullName?.trim();

	const isDraftOrBlank =
		document.status === "draft" ||
		hasDocumentDraftOrBlankFlag(document.payload) ||
		Boolean(context.isDraft) ||
		isBlankPaidContract ||
		isBlankInformedConsent;

	if (documentRequiresClinicLegalProfile(document.kind) && !isDraftOrBlank) {
		const missingClinicFields = clinicLegalProfileMissingFields(
			context.clinicProfile,
		);
		if (missingClinicFields.length) {
			return `Юридический профиль клиники заполнен не полностью: ${missingClinicFields.join(", ")}.`;
		}
	}

	if (
		treatmentPlanBackedFinancialKinds.has(document.kind) &&
		document.kind !== "paid_medical_services_contract" &&
		!financialDocumentTreatmentItems(document, context).length
	) {
		return "Для выдачи финансового документа нужен состав услуг из плана лечения: услуга, количество, цена, скидка и итоговая сумма.";
	}

	/*
	 * Позиция, чей итог посчитать нельзя, ОСТАНАВЛИВАЕТ ВЫДАЧУ, а не печатается
	 * прочерком в выданном документе.
	 *
	 * Причина названа числом в шапке `treatmentPlanItemTotalKopecks`: пока такая
	 * строка считалась округлением, ворота выдачи и печатная форма ОДНОГО
	 * документа расходились на 500,00 ₽. Черновик рисуется целиком — иначе
	 * администратор не увидел бы, какую позицию править, — а выдача блокируется:
	 * выданный документ обязан сходиться построчно и в итоге до копейки
	 * (`.agents/AGENTS.md` §8b).
	 *
	 * Проверка стоит здесь, а не полагается на «не указана» в теле: у документа с
	 * такой строкой может не быть напечатанного итога вовсе, и тогда общий фильтр
	 * незаполненных полей её бы не поймал.
	 */
	const unreadableItems = unreadableTreatmentPlanItems(document, context);
	const firstUnreadableItem = unreadableItems[0];
	if (firstUnreadableItem) {
		const itemName =
			firstUnreadableItem.snapshotServiceName || firstUnreadableItem.serviceId;
		return (
			`Позиций плана лечения с непригодным количеством: ${unreadableItems.length}. ` +
			`Первая — «${itemName}», количество ${firstUnreadableItem.quantity}. ` +
			"Количество услуги обязано быть целым числом больше нуля: по дробному количеству " +
			"проверка суммы документа и его печатная форма дают разные суммы, поэтому документ не выдаётся. " +
			"Исправьте количество в плане лечения и оформите документ заново."
		);
	}

	const payloadBlockReason = documentPayloadBlockReason(document);
	if (payloadBlockReason) {
		return payloadBlockReason;
	}
	const completedWorksActFiscalBlockReason =
		completedWorksActFiscalReceiptBlockReason(document, context);
	if (completedWorksActFiscalBlockReason) {
		return completedWorksActFiscalBlockReason;
	}
	const paymentReceiptSelectionReason = paymentReceiptSelectionBlockReason(
		document,
		context,
	);
	if (paymentReceiptSelectionReason) {
		return paymentReceiptSelectionReason;
	}
	const paymentRefundCorrectionFiscalBlockReason =
		paymentRefundCorrectionFiscalReceiptBlockReason(document, context);
	if (paymentRefundCorrectionFiscalBlockReason) {
		return paymentRefundCorrectionFiscalBlockReason;
	}
	if (
		document.kind === "photo_video_consent" &&
		document.payload?.photoVideoConsent?.recognizablePublicationAllowed &&
		!document.payload.photoVideoConsent.educationUseAllowed &&
		!document.payload.photoVideoConsent.marketingUseAllowed
	) {
		return "Публикация узнаваемых фото или видео требует отдельного разрешения на обучение или маркетинг.";
	}

	if (metadata.requiresPaidRecord && metadata.group !== "tax") {
		const paidPayments = paidPaymentsForDocument(document, context);
		/**
		 * Потолок возврата тоже считается в целых копейках.
		 *
		 * Раньше сумма оплат складывалась в плавающей точке, поэтому возврат ровно
		 * той суммы, которую пациент заплатил, отклонялся: двадцать оплат по
		 * 55.55 руб. давали потолок 1110.9999999999995, и возврат 1111 руб.
		 * оказывался «больше фактически оплаченной суммы». Клиника не могла вернуть
		 * деньги, которые сама же приняла.
		 */
		const paidTotalKopecks = sumKopecks(
			paidPayments.map((payment) => parseKopecks(payment.amountRub)),
		);
		const refundPayload = document.payload?.paymentRefundCorrection;
		if (!paidPayments.length) {
			return "Для этого документа нужен хотя бы один сохраненный оплаченный платеж в выбранном визите или документе.";
		}
		if (
			document.kind === "payment_refund_correction_request" &&
			refundPayload
		) {
			const refundKopecks = parseKopecks(refundPayload.amountRub);
			if (refundKopecks > paidTotalKopecks) {
				return `Сумма возврата ${formatKopecksRu(refundKopecks)} больше фактически оплаченной ${formatKopecksRu(
					paidTotalKopecks,
				)} по выбранному визиту. Уменьшите сумму возврата или добавьте в документ остальные оплаты визита.`;
			}
		}
		if (
			(document.kind === "payment_receipt" ||
				document.kind === "payment_refund_correction_request") &&
			!hasAllFiscalReceipts(paidPayments)
		) {
			return "Платежный документ требует номер фискального чека в каждом включенном платеже.";
		}
		if (
			(document.kind === "payment_receipt" ||
				document.kind === "payment_refund_correction_request") &&
			!hasAllFiscalReceiptDates(paidPayments)
		) {
			return "Платежный документ требует дату фискального чека в каждом включенном платеже.";
		}
		if (
			document.kind === "payment_refund_correction_request" &&
			!hasAllPaymentPayerIdentities(paidPayments)
		) {
			return "Платежный документ требует ФИО, дату рождения, документ удостоверения личности и связь плательщика с пациентом в каждом включенном платеже.";
		}
	}

	const taxBlockReason = taxDocumentBlockReason(document, patient, context);
	if (taxBlockReason) return taxBlockReason;

	const html = renderDocumentHtml(document, patient, context);
	const isDraftOrBlankDoc =
		document.status === "draft" ||
		hasDocumentDraftOrBlankFlag(document.payload) ||
		Boolean(context.isDraft) ||
		isBlankPaidContract ||
		isBlankInformedConsent;

	if (
		documentHasUnresolvedPlaceholders(html) &&
		!isDraftOrBlankDoc
	) {
		return "В документе остались незаполненные поля; перед выдачей их нужно заполнить.";
	}

	return null;
}

export function documentIssueBlockReason(
	document: GeneratedDocument,
	patient: Patient,
	context: DocumentRenderContext = {},
): string | null {
	const reason = documentIssueBlockReasonRaw(document, patient, context);
	return reason ? repairMojibakeText(reason) : null;
}
