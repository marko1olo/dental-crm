/**
 * apps/web/src/components/documents/hooks/useDocumentStudioSignAndIssue.ts
 *
 * Хук подписания, печати, выдачи и экспорта документов через React Query (Мандаты 8e, 8n, 8am).
 * ACID-инвалидация кэша React Query без устаревших fetch/useEffect и race conditions.
 */
import { useCallback } from "react";
import { useQueryClient, useMutation } from "@tanstack/react-query";
import { invalidateClinicDomainQueries } from "../../../lib/query/clinicQueryKeys";
import type { IcuParams } from "@dental/shared/intl";
import type { I18nKey, SupportedUiLocale } from "../../../i18n/types.js";
import { clientLogger } from "../../../services/logging/clientLogger";
import { useOfflineStore } from "../../../store/offlineStore";
import {
	printTaxCertificate,
	generateTaxCertificateHtml,
	buildTaxCertificateDocumentData,
	type TaxDeductionCertificateParams,
	type TaxDeductionPaymentItem,
} from "../taxCertificateEngine";
import { parseFio } from "../ndflXml/fnsNdflXmlEngine";
import { printPrimaryIntakePackage } from "../primaryIntakePackagePrintEngine";
import { printHtmlViaIframe } from "../printHtmlViaIframe";
import { generateA4PrintHtml } from "../studio/generateA4PrintHtml";
import type {
	ConsentSubKind,
	DocumentLegalContext,
	DocumentPackageKey,
	PatientRequisites,
} from "../../consents/consentCatalogData";
import {
	escapeHtml,
	formatShortEntityCode,
	generateUuidV7,
	kopecksToRubles,
	normalizePaymentsForTaxCertificate,
	resolveFnsIdentityDocTypeCode,
	type TaxDeductionRelationship,
} from "@dental/shared";
import { parseStrictRublesToKopecks } from "../../../utils/strictNumberParsing";
import { getClinicTodayYmd } from "@dental/shared/time/clinicTime";
import { getEffectiveClinicTimezoneFromStore } from "../../../lib/effectiveClinicTimezone";
import { getCurrentClinicTaxYear } from "../ndflXml/fnsNdflXmlPresets";
import {
	buildPatientConsentsEndpoint,
	createPatientConsentMutationApi,
	postDocumentMutation,
} from "../services/documentsApiClient";
import {
	createClinicDocumentResult,
	DOCUMENTS_ENDPOINT,
	downloadIssuedDocumentTaxXmlApi,
	triggerBrowserBlobDownload,
} from "../../../services/documentsApi";

function toPlainRecord(value: unknown): Record<string, unknown> | null {
	if (!value || typeof value !== "object" || Array.isArray(value)) return null;
	return Object.fromEntries(Object.entries(value));
}

export interface ClinicRequisitesDto {
	readonly name: string;
	readonly inn: string;
	readonly kpp?: string | undefined;
	readonly ogrn?: string | undefined;
	readonly taxOfficeCode?: string | undefined;
	readonly license: string;
	readonly licenseDate?: string | undefined;
	readonly address: string;
	readonly phone: string;
}

const OFFLINE_DRAFT_BANNER_TEXT = "ЧЕРНОВИК — сохранится при появлении сети";
const UNREGISTERED_PAPER_BANNER_TEXT = "Не сохранено на сервере — бумажный бланк без регистрации";

function injectTopPrintBanner(html: string, bannerText: string): string {
	const safeBanner = `<div style="margin:0 0 12px;padding:8px 12px;border:1pt solid #92400e;background:#fffbeb;color:#92400e;font-size:11px;font-weight:700;text-align:center;" data-testid="offline-draft-banner">${escapeHtml(bannerText)}</div>`;
	if (/<body[^>]*>/i.test(html)) {
		return html.replace(/<body[^>]*>/i, (match) => `${match}${safeBanner}`);
	}
	return `${safeBanner}${html}`;
}

function buildFallbackCertificateNumber(
	taxYear: number,
	effectivePatientId: string | undefined,
	legalDocNumber: string | undefined,
): string {
	const trimmedLegal = legalDocNumber?.trim();
	if (trimmedLegal && !trimmedLegal.endsWith("/001")) {
		return trimmedLegal;
	}
	const shortPatientCode = formatShortEntityCode(effectivePatientId, 6);
	return shortPatientCode
		? `СПР-${taxYear}/${shortPatientCode}`
		: `СПР-${taxYear}/________`;
}

function printOfflineDraftCopy(
	options: UseDocumentStudioSignAndIssueOptions,
	nowStr: string,
	nowIso: string,
	bannerText = OFFLINE_DRAFT_BANNER_TEXT,
): void {
	if (options.activePackage === "tax_certificate") {
		const payerFullName = options.taxpayer?.fullName || options.directPayerFullName || options.patient.fullName || undefined;
		const payerInn = options.taxpayer?.inn || options.directPayerInn || options.patient.inn || undefined;
		const payerBirthDate = options.taxpayer?.birthDate || options.directPayerBirthDate || options.patient.birthDate || undefined;
		const payerPassport = options.taxpayer?.passport || options.directPayerPassport || undefined;
		const payerRelationship = options.taxpayer?.relationship || options.directPayerRelationship || "patient";

		const certHtml = generateTaxCertificateHtml(
			buildTaxCertificateDocumentData({
				documentNumber: buildFallbackCertificateNumber(
					options.taxYear,
					options.effectivePatientId,
					options.legalContext.documentNumber,
				),
				issueDateIso: nowIso,
				taxYear: options.taxYear,
				clinicName: options.clinicRequisites.name,
				clinicInn: options.clinicRequisites.inn,
				clinicOgrn: options.clinicRequisites.ogrn || "",
				clinicLicense: options.clinicRequisites.license,
				clinicAddress: options.clinicRequisites.address,
				doctorFullName: options.effectiveDoctorName,
				patient: options.patient,
				taxpayer: {
					fullName: payerFullName,
					inn: payerInn,
					birthDate: payerBirthDate,
					passport: payerPassport,
					relationship: payerRelationship,
				},
				receiptsCount: options.taxReceiptItems.length,
				totalAmountKopecks: options.taxTotalAmountKopecks,
				code01Kopecks: options.taxCode01Kopecks,
				code02Kopecks: options.taxCode02Kopecks,
			}),
		);
		printHtmlViaIframe(injectTopPrintBanner(certHtml, bannerText), "fns-tax-certificate-print-iframe");
		return;
	}

	const a4Html = generateA4PrintHtml({
		clinic: options.clinicRequisites,
		patient: options.patient,
		doctorFullName: options.effectiveDoctorName,
		currentDate: options.currentDate,
		totalAmountKopecks: options.totalAmountKopecks,
		documentText: options.renderedDocumentText,
		hasSigned: false,
		signedAtTimeStr: nowStr,
		locale: options.patientLocale,
		direction: options.patientDirection,
		translatePatient: options.translatePatient,
		formattedTotalAmount: options.formattedTotalAmount,
	});
	printHtmlViaIframe(injectTopPrintBanner(a4Html, bannerText), "dente-docs-studio-print-iframe");
}

export interface UseDocumentStudioSignAndIssueOptions {
	readonly activePackage: DocumentPackageKey;
	readonly activeConsentSubKind: ConsentSubKind;
	readonly currentConsentKey: string;
	readonly isSignPadOpen: boolean;
	readonly effectivePatientId?: string | undefined;
	readonly effectiveDoctorName: string;
	readonly effectiveStaffRole?: string | undefined;
	readonly savedDocumentId?: string | undefined;
	readonly onIssuedDocumentId?: ((documentId: string) => void) | undefined;
	readonly patient: PatientRequisites;
	readonly clinicRequisites: ClinicRequisitesDto;
	readonly currentDate: string;
	readonly taxYear: number;
	readonly totalAmountKopecks: number;
	readonly taxTotalAmountKopecks: number;
	readonly taxCode01Kopecks: number;
	readonly taxCode02Kopecks: number;
	readonly taxReceiptItems: readonly TaxDeductionPaymentItem[];
	readonly renderedDocumentText: string;
	readonly legalContext: DocumentLegalContext;
	readonly taxpayer?: {
		readonly fullName?: string | undefined;
		readonly inn?: string | undefined;
		readonly birthDate?: string | undefined;
		readonly passport?: string | undefined;
		readonly docTypeCode?: string | undefined;
		readonly relationship?: TaxDeductionRelationship | undefined;
	} | undefined;
	readonly directPayerFullName?: string | undefined;
	readonly directPayerInn?: string | undefined;
	readonly directPayerBirthDate?: string | undefined;
	readonly directPayerPassport?: string | undefined;
	readonly directPayerDocTypeCode?: string | undefined;
	readonly directPayerRelationship?: TaxDeductionRelationship | undefined;
	readonly onSigned?: ((payload: { packageKey: DocumentPackageKey; signedAt: string; isDigital: boolean }) => void) | undefined;
	readonly onDocumentSigned?: ((payload: unknown) => void) | undefined;
	readonly onConsentSigned?: ((payload: unknown) => void) | undefined;
	readonly getSignatureDataUrl: () => string | undefined;
	readonly recordConsentLocally: (key: string, grantedAtIso: string) => void;
	readonly setHasSigned: (val: boolean) => void;
	readonly showToast: (msg: string, type?: "success" | "error" | "info") => void;
	readonly onTaxXmlStatus?: ((notice: {
		readonly status: "ready" | "unavailable";
		readonly warning: string | null;
		readonly requiresUtf8Option?: boolean | undefined;
	} | null) => void) | undefined;
	readonly patientLocale?: SupportedUiLocale | undefined;
	readonly patientDirection?: "ltr" | "rtl" | undefined;
	readonly translatePatient?: ((key: I18nKey, params?: IcuParams) => string) | undefined;
	readonly formattedTotalAmount?: string | undefined;
	readonly allowPdnMessengerNotifications?: boolean | undefined;
	readonly allowClinicalPhotoBiometrics?: boolean | undefined;
}

export interface IssueAndSignResult {
	readonly nowStr: string;
	readonly nowIso: string;
	readonly isDigital: boolean;
	readonly queuedOffline: boolean;
	readonly issuedDocumentId?: string | undefined;
	readonly taxXmlStatus?: "ready" | "unavailable" | undefined;
	readonly taxXmlWarning?: string | undefined;
}

export async function executePaperConsentConfirm(
	options: UseDocumentStudioSignAndIssueOptions,
	onInvalidate?: (patientId: string) => void,
): Promise<{ ok: boolean; queuedOffline: boolean }> {
	const nowIso = new Date().toISOString();
	const consentPayload = {
		consentType: options.currentConsentKey,
		kind: options.activePackage === "informed_consent" ? "procedure_specific_consent_packet" : "informed_consent",
		title: options.activePackage === "informed_consent"
			? `Информированное согласие: ${options.activeConsentSubKind}`
			: "Информированное добровольное согласие",
		verificationMethod: "paper_signed",
		signatureType: "paper_signed",
		isSigned: true,
		signedAt: nowIso,
		doctorFullName: options.effectiveDoctorName,
		notes: "Подписание на бумажном носителе подтверждено врачом",
	};

	if (options.effectivePatientId) {
		const mutationId = generateUuidV7();
		const endpoint = buildPatientConsentsEndpoint(options.effectivePatientId);
		try {
			const consentRes = await createPatientConsentMutationApi(
				options.effectivePatientId,
				consentPayload,
				mutationId,
			);
			if (!consentRes.ok) {
				const errMsg =
					consentRes.errorMessage ||
					`Не удалось сохранить согласие на сервере (HTTP ${consentRes.status})`;
				clientLogger.warn("[useDocumentStudioSignAndIssue] Ошибка сохранения бумажного согласия на сервере:", consentRes.status);
				options.showToast(errMsg, "error");
				return { ok: false, queuedOffline: false };
			}
			onInvalidate?.(options.effectivePatientId);
		} catch (err) {
			clientLogger.warn("[useDocumentStudioSignAndIssue] Сетевой сбой сохранения бумажного согласия, ставим в офлайн-очередь:", err);
			try {
				await useOfflineStore.getState().enqueue({
					mutationId,
					idempotencyKey: mutationId,
					entityType: "DOCUMENT_DRAFT",
					entityId: options.effectivePatientId,
					action: "create",
					endpoint,
					payload: consentPayload,
				});
				options.showToast("Нет связи с сервером: согласие сохранено в офлайн-очередь и будет отправлено автоматически", "info");
				return { ok: false, queuedOffline: true };
			} catch (queueErr) {
				clientLogger.error("[useDocumentStudioSignAndIssue] Ошибка записи бумажного согласия в офлайн-очередь:", queueErr);
				options.showToast("Не удалось сохранить согласие на сервере", "error");
				return { ok: false, queuedOffline: false };
			}
		}
	}

	options.setHasSigned(true);
	options.recordConsentLocally(options.currentConsentKey, nowIso);
	options.onConsentSigned?.({
		verificationMethod: "paper_signed",
		paperOriginalStored: true,
		status: "signed_paper",
		signedAt: nowIso,
		patientName: options.patient.fullName,
	});
	options.showToast("Подписание на бумаге подтверждено и зарегистрировано в истории", "success");
	return { ok: true, queuedOffline: false };
}

export async function executeDocumentIssueAndSign(
	options: UseDocumentStudioSignAndIssueOptions,
): Promise<IssueAndSignResult> {
	const now = new Date();
	const resolvedClinicTz = getEffectiveClinicTimezoneFromStore();
	const clinicTodayYmd = getClinicTodayYmd(resolvedClinicTz, now);
	const clinicYear = getCurrentClinicTaxYear(resolvedClinicTz, now);
	const nowStr = now.toLocaleTimeString("ru-RU", { timeZone: resolvedClinicTz, hour: "2-digit", minute: "2-digit" });
	const nowIso = now.toISOString();
	const isDigital = options.isSignPadOpen;
	const signatureType = isDigital ? "digital_canvas" : "paper_scanned";
	let issuedDocumentId: string | undefined;
	let issuedTaxXmlStatus: "ready" | "unavailable" | undefined;
	let issuedTaxXmlWarning: string | undefined;

	if (options.effectivePatientId && (options.activePackage === "pdn_consent" || options.activePackage === "egisz_refusal")) {
		const statutoryEndpoint =
			options.activePackage === "pdn_consent"
				? `/api/documents/statutory/pdn-consent/${encodeURIComponent(options.effectivePatientId)}`
				: `/api/documents/statutory/egisz-refusal/${encodeURIComponent(options.effectivePatientId)}`;
		const statutoryBody =
			options.activePackage === "pdn_consent"
				? {
						allowMessengerNotifications: Boolean(options.allowPdnMessengerNotifications),
						allowClinicalPhotoBiometrics: Boolean(options.allowClinicalPhotoBiometrics),
						issueDateRu: options.currentDate,
					}
				: {
						reason: "declined_snils",
						issueDateRu: options.currentDate,
					};
		const statutoryMutationId = generateUuidV7();
		let serverPrintHtml: string | null = null;
		let serverSaved = false;
		let queuedOffline = false;
		try {
			const res = await postDocumentMutation(statutoryEndpoint, statutoryBody, statutoryMutationId);
			if (res.ok) {
				serverSaved = true;
				const docRec = toPlainRecord(res.data?.document);
				if (typeof docRec?.html === "string" && docRec.html.trim().length > 0) {
					serverPrintHtml = docRec.html;
				}
				options.recordConsentLocally(options.currentConsentKey, nowIso);
			} else {
				clientLogger.warn("[useDocumentStudioSignAndIssue] Ошибка записи бланка на сервере:", res.status, res.raw ?? undefined);
			}
		} catch (networkErr) {
			clientLogger.warn("[useDocumentStudioSignAndIssue] Сетевой сбой записи бланка, ставим в офлайн-очередь:", networkErr);
			try {
				await useOfflineStore.getState().enqueue({
					mutationId: statutoryMutationId,
					idempotencyKey: statutoryMutationId,
					entityType: "DOCUMENT_DRAFT",
					entityId: options.effectivePatientId,
					action: "create",
					endpoint: statutoryEndpoint,
					payload: statutoryBody,
				});
				queuedOffline = true;
			} catch (queueErr) {
				clientLogger.error("[useDocumentStudioSignAndIssue] Ошибка записи бланка в офлайн-очередь:", queueErr);
			}
		}

		const baseHtml =
			serverPrintHtml ||
			generateA4PrintHtml({
				clinic: options.clinicRequisites,
				patient: options.patient,
				doctorFullName: options.effectiveDoctorName,
				currentDate: options.currentDate,
				totalAmountKopecks: 0,
				documentText: options.renderedDocumentText,
				hasSigned: serverSaved,
				signedAtTimeStr: nowStr,
				locale: options.patientLocale,
				direction: options.patientDirection,
				translatePatient: options.translatePatient,
				formattedTotalAmount: options.formattedTotalAmount,
			});
		const htmlToPrint = serverSaved
			? baseHtml
			: injectTopPrintBanner(
					baseHtml,
					queuedOffline ? OFFLINE_DRAFT_BANNER_TEXT : UNREGISTERED_PAPER_BANNER_TEXT,
				);
		printHtmlViaIframe(htmlToPrint, "dente-docs-studio-print-iframe");

		if (serverSaved) {
			options.showToast(
				options.activePackage === "pdn_consent"
					? "Отдельное согласие на обработку данных сформировано и отправлено на печать"
					: "Официальный отказ от передачи данных в госреестр зафиксирован и отправлен на печать",
				"success",
			);
		} else if (queuedOffline) {
			options.showToast(
				"Нет связи с сервером — распечатан бумажный черновик, запись сохранится при появлении сети",
				"info",
			);
		} else {
			options.showToast(
				"Не сохранено на сервере — распечатан бумажный бланк без регистрации",
				"error",
			);
		}
		return { nowStr, nowIso, isDigital, queuedOffline };
	}

	if (options.effectivePatientId) {
		const signatureDataUrl = isDigital ? options.getSignatureDataUrl() : undefined;
		const docKind = options.activePackage === "informed_consent"
			? "informed_consent"
			: options.activePackage === "tax_certificate"
				? "tax_deduction_certificate"
				: options.activePackage === "card_extract"
					? "completed_works_act"
					: "paid_medical_services_contract";

		const docTitle = options.activePackage === "informed_consent"
			? `Информированное согласие: ${options.activeConsentSubKind}`
			: options.activePackage === "tax_certificate"
				? `Справка для налогового вычета за ${options.taxYear} г.`
				: options.activePackage === "card_extract"
					? "Выписка из медицинской карты"
					: "Договор на оказание платных медицинских услуг";

		const totalRub = kopecksToRubles(options.totalAmountKopecks);
		const effectiveDoctor = options.effectiveDoctorName.trim();
		const effectivePayerName = (options.taxpayer?.fullName || options.directPayerFullName || options.patient.fullName).trim();

		const createMutationId = generateUuidV7();
		let structuredPayload: Record<string, unknown> | undefined;

		if (docKind === "paid_medical_services_contract") {
			const contractCode = formatShortEntityCode(createMutationId, 6) || "БЛАНК";
			structuredPayload = {
				paidMedicalServicesContract: {
					contractNumber: `ДОГ-${clinicYear}/${contractCode}`,
					contractDate: clinicTodayYmd,
					serviceStart: clinicTodayYmd,
					serviceEndOrCondition: "До полного оказания согласованного объема медицинских услуг",
					customerFullName: effectivePayerName,
					representativeFullName: null,
					plannedCareReason: "Оказание стоматологических услуг согласно плану лечения",
					serviceScopeSummary: "Стоматологические услуги по прейскуранту клиники и плану лечения",
					estimatedTotalRub: totalRub,
					paymentTerms: "Оплата по факту оказания услуг либо авансовым платежом",
					priceChangeRules: "Изменение плана лечения и стоимости оформляется дополнительным соглашением",
					freeCareAvailabilityNotice: "Пациент уведомлен о возможности получения бесплатной медицинской помощи по программе государственных гарантий",
					medicalRecommendationWarning: "Пациент предупрежден о необходимости соблюдения предписаний и рекомендаций врача",
					refusalAndRefundTerms: "Пациент вправе отказаться от исполнения договора при условии оплаты фактически понесенных расходов",
					warrantyAndClaimsTerms: "Гарантийные обязательства исчисляются с момента завершения лечения по положению о гарантиях",
					doctorFullName: effectiveDoctor,
					signedAt: clinicTodayYmd,
					patientReceivedClinicInfo: true,
					patientReceivedPriceAndServiceList: true,
					patientUnderstandsPaidBasis: true,
					changesRequireWrittenAgreement: true,
				},
			};
		} else if (docKind === "informed_consent") {
			structuredPayload = {
				informedConsent: {
					intervention: `Стоматологическое вмешательство: ${options.activeConsentSubKind || "терапевтическое/хирургическое лечение"}`,
					toothOrArea: "Полость рта",
					diagnosisOrIndication: "Санация полости рта по клиническим показаниям",
					expectedBenefit: "Восстановление анатомической формы, функции зубочелюстной системы и эстетики",
					plannedAnesthesia: "Местная инфильтрационная или проводниковая анестезия",
					materialOrMedicationNotes: "Сертифицированные стоматологические материалы",
					trustedContactForMedicalInfo: null,
					explainedRisks: [
						"Возможная индивидуальная чувствительность или аллергическая реакция",
						"Кратковременный отек или болезненность в зоне вмешательства",
						"Необходимость коррекции пломбы или ортопедической конструкции по прикусу",
					],
					alternatives: [
						"Отказ от медицинского вмешательства с сохранением риска прогрессирования заболевания",
						"Альтернативные методы лечения в соответствии с клиническими рекомендациями",
					],
					aftercareRequirements: [
						"Воздержаться от приема пищи в течение 2 часов до окончания действия анестезии",
						"Соблюдать гигиену полости рта и щадящий температурный режим",
						"При возникновении боли или дискомфорта незамедлительно обратиться к лечащему врачу",
					],
					doctorFullName: effectiveDoctor,
					consentConfirmedAt: clinicTodayYmd,
					patientQuestionsAnswered: true,
					patientUnderstandsRisks: true,
					patientMayWithdrawBeforeIntervention: true,
				},
			};
		}

		const createPayload: Record<string, unknown> = {
			patientId: options.effectivePatientId,
			kind: docKind,
			title: docTitle,
			totalAmountRub: totalRub,
			totalAmountKopecks: options.totalAmountKopecks,
			...(structuredPayload ? { payload: structuredPayload } : {}),
		};
		if (options.activePackage === "tax_certificate") {
			createPayload.taxYear = options.taxYear;
			// Мандат 8n / Red Team: при оплате третьими лицами (супруг, родитель) используем ИНН реального плательщика
			const effectivePayerInn = options.taxpayer?.inn || options.directPayerInn || options.patient.inn;
			if (effectivePayerInn) createPayload.taxPayerInn = effectivePayerInn;
		}

		let createdDocId: string | undefined;
		let docCreateRes: Awaited<ReturnType<typeof postDocumentMutation>>;
		try {
			docCreateRes = await createClinicDocumentResult(createPayload, { idempotencyKey: createMutationId });
		} catch (networkErr) {
			clientLogger.warn("[useDocumentStudioSignAndIssue] Сетевой сбой создания документа, ставим в офлайн-очередь:", networkErr);
			await useOfflineStore.getState().enqueue({
				mutationId: createMutationId,
				idempotencyKey: createMutationId,
				entityType: "DOCUMENT_DRAFT",
				entityId: options.effectivePatientId,
				action: "create",
				endpoint: DOCUMENTS_ENDPOINT,
				payload: createPayload,
			});
			printOfflineDraftCopy(options, nowStr, nowIso);
			options.showToast("Нет связи с сервером: черновик поставлен в очередь и отправлен на печать с пометкой «ЧЕРНОВИК»", "info");
			return { nowStr, nowIso, isDigital, queuedOffline: true };
		}

		if (!docCreateRes.ok) {
			const errMsg =
				docCreateRes.errorMessage ||
				`Не удалось зарегистрировать документ на сервере (HTTP ${docCreateRes.status})`;
			clientLogger.warn("[useDocumentStudioSignAndIssue] Ошибка создания документа на сервере:", docCreateRes.status);
			options.showToast(errMsg, "error");
			throw new Error(errMsg);
		}

		const docId = typeof docCreateRes.data?.id === "string" ? docCreateRes.data.id : undefined;

		if (docId) {
			createdDocId = docId;
			issuedDocumentId = docId;
			const issueMutationId = generateUuidV7();
			const issueBody = {
				signatureAttestation: {
					mode: isDigital ? "simple_electronic_signature" : "paper_signed",
					signedAt: nowIso,
					recipientFullName: effectivePayerName,
					recipientRole: "пациент/законный представитель",
					staffFullName: effectiveDoctor,
					staffRole: options.effectiveStaffRole?.trim() || "сотрудник",
					identityChecked: true,
					documentOpenedAndChecked: true,
					recipientSigned: true,
					clinicRepresentativeSigned: true,
				},
				signatureSvg: signatureDataUrl ?? null,
			};
			let issueRes: Awaited<ReturnType<typeof postDocumentMutation>>;
			try {
				issueRes = await postDocumentMutation(
					`/api/documents/${encodeURIComponent(docId)}/issue`,
					issueBody,
					issueMutationId,
				);
			} catch (networkErr) {
				clientLogger.warn("[useDocumentStudioSignAndIssue] Сетевой сбой выпуска документа, ставим в офлайн-очередь:", networkErr);
				await useOfflineStore.getState().enqueue({
					mutationId: issueMutationId,
					idempotencyKey: issueMutationId,
					entityType: "DOCUMENT_DRAFT",
					entityId: docId,
					action: "update",
					endpoint: `/api/documents/${encodeURIComponent(docId)}/issue`,
					payload: issueBody,
				});
				printOfflineDraftCopy(options, nowStr, nowIso);
				options.showToast("Нет связи с сервером: выпуск поставлен в очередь, распечатан черновик", "info");
				return { nowStr, nowIso, isDigital, queuedOffline: true };
			}

			if (!issueRes.ok) {
				const errMsg =
					issueRes.errorMessage ||
					`Документ создан, но не удалось зафиксировать выпуск на сервере (HTTP ${issueRes.status})`;
				clientLogger.warn("[useDocumentStudioSignAndIssue] Ошибка выпуска документа на сервере:", issueRes.status);
				options.showToast(errMsg, "error");
				throw new Error(errMsg);
			}
			const rawXmlStatus = issueRes.data?.taxXmlStatus;
			if (rawXmlStatus === "ready" || rawXmlStatus === "unavailable") {
				issuedTaxXmlStatus = rawXmlStatus;
			}
			const rawXmlWarning = issueRes.data?.taxXmlWarning;
			if (typeof rawXmlWarning === "string" && rawXmlWarning.trim()) {
				issuedTaxXmlWarning = rawXmlWarning.trim();
			}
		}

		const consentPayload = {
			consentType: options.currentConsentKey,
			kind: options.activePackage === "informed_consent" ? "procedure_specific_consent_packet" : "informed_consent",
			title: docTitle,
			documentId: createdDocId,
			isSigned: true,
			signedAt: nowIso,
			signatureType,
			verificationMethod: isDigital ? "tablet_stylus" : "paper_signed",
			doctorFullName: options.effectiveDoctorName,
			signatureSvg: signatureDataUrl,
			notes: isDigital ? `Подписано пациентом на экране (Canvas, ${nowStr})` : `Подписано на бумажном носителе (${nowStr})`,
		};

		const consentMutationId = generateUuidV7();
		const consentEndpoint = buildPatientConsentsEndpoint(options.effectivePatientId);
		let consentRes: Awaited<ReturnType<typeof postDocumentMutation>>;
		try {
			consentRes = await createPatientConsentMutationApi(
				options.effectivePatientId,
				consentPayload,
				consentMutationId,
			);
		} catch (networkErr) {
			clientLogger.warn("[useDocumentStudioSignAndIssue] Сетевой сбой сохранения согласия, ставим в офлайн-очередь:", networkErr);
			await useOfflineStore.getState().enqueue({
				mutationId: consentMutationId,
				idempotencyKey: consentMutationId,
				entityType: "DOCUMENT_DRAFT",
				entityId: options.effectivePatientId,
				action: "create",
				endpoint: consentEndpoint,
				payload: consentPayload,
			});
			printOfflineDraftCopy(options, nowStr, nowIso);
			options.showToast("Нет связи с сервером: согласие поставлено в очередь, распечатан черновик", "info");
			return { nowStr, nowIso, isDigital, queuedOffline: true };
		}

		if (!consentRes.ok) {
			const errMsg =
				consentRes.errorMessage ||
				`Не удалось сохранить согласие в карте пациента на сервере (HTTP ${consentRes.status})`;
			clientLogger.warn("[useDocumentStudioSignAndIssue] Ошибка сохранения согласия на сервере:", consentRes.status);
			options.showToast(errMsg, "error");
			throw new Error(errMsg);
		}

		options.recordConsentLocally(options.currentConsentKey, nowIso);
	}

	// Выполнение печати строго после подтверждения сервера
	if (options.activePackage === "tax_certificate") {
		const payerFullName = options.taxpayer?.fullName || options.directPayerFullName || options.patient.fullName || undefined;
		const payerInn = options.taxpayer?.inn || options.directPayerInn || options.patient.inn || undefined;
		const payerBirthDate = options.taxpayer?.birthDate || options.directPayerBirthDate || options.patient.birthDate || undefined;
		const payerPassport = options.taxpayer?.passport || options.directPayerPassport || undefined;
		const payerRelationship = options.taxpayer?.relationship || options.directPayerRelationship || "patient";

		printTaxCertificate(
			buildTaxCertificateDocumentData({
				documentNumber: options.legalContext.documentNumber,
				issueDateIso: nowIso,
				taxYear: options.taxYear,
				clinicName: options.clinicRequisites.name,
				clinicInn: options.clinicRequisites.inn,
				clinicOgrn: options.clinicRequisites.ogrn || "",
				clinicLicense: options.clinicRequisites.license,
				clinicAddress: options.clinicRequisites.address,
				doctorFullName: options.effectiveDoctorName,
				patient: options.patient,
				taxpayer: {
					fullName: payerFullName,
					inn: payerInn,
					birthDate: payerBirthDate,
					passport: payerPassport,
					relationship: payerRelationship,
				},
				receiptsCount: options.taxReceiptItems.length,
				totalAmountKopecks: options.taxTotalAmountKopecks,
				code01Kopecks: options.taxCode01Kopecks,
				code02Kopecks: options.taxCode02Kopecks,
			}),
		);
		if (options.activePackage === "tax_certificate" && issuedTaxXmlStatus && issuedTaxXmlStatus !== "ready") {
			const detail = issuedTaxXmlWarning
				? ` ${issuedTaxXmlWarning}`
				: " Проверьте реквизиты клиники и плательщика, затем повторите выгрузку XML.";
			options.showToast(
				`Справка выдана для печати, но XML для ФНС не сформировался.${detail}`,
				"info",
			);
		} else {
			options.showToast("Справка для налогового вычета сформирована и отправлена на печать", "success");
		}
	} else if (options.activePackage === "intake") {
		printPrimaryIntakePackage({
			patient: {
				fullName: options.patient.fullName || "____________________________________",
				birthDate: options.patient.birthDate || "",
				phone: options.patient.phone || "",
				address: options.patient.address || "",
			},
			clinic: options.clinicRequisites,
			doctorFullName: options.effectiveDoctorName,
		});
		options.showToast("Комплект документов первичного приёма отправлен на печать", "success");
	} else {
		const a4Html = generateA4PrintHtml({
			clinic: options.clinicRequisites,
			patient: options.patient,
			doctorFullName: options.effectiveDoctorName,
			currentDate: options.currentDate,
			totalAmountKopecks: options.totalAmountKopecks,
			documentText: options.renderedDocumentText,
			hasSigned: true,
			signedAtTimeStr: nowStr,
			locale: options.patientLocale,
			direction: options.patientDirection,
			translatePatient: options.translatePatient,
			formattedTotalAmount: options.formattedTotalAmount,
		});
		printHtmlViaIframe(a4Html, "dente-docs-studio-print-iframe");
		options.showToast("Комплект документов утвержден и отправлен на печать", "success");
	}

	return {
		nowStr,
		nowIso,
		isDigital,
		queuedOffline: false,
		...(issuedDocumentId !== undefined ? { issuedDocumentId } : {}),
		...(issuedTaxXmlStatus !== undefined ? { taxXmlStatus: issuedTaxXmlStatus } : {}),
		...(issuedTaxXmlWarning !== undefined ? { taxXmlWarning: issuedTaxXmlWarning } : {}),
	};
}

export function applyDocumentIssueSuccess(
	options: UseDocumentStudioSignAndIssueOptions,
	result: IssueAndSignResult,
): boolean {
	if (result.queuedOffline) return false;
	if (result.issuedDocumentId) {
		options.onIssuedDocumentId?.(result.issuedDocumentId);
	}
	if (options.activePackage === "tax_certificate" && result.taxXmlStatus && result.taxXmlStatus !== "ready") {
		options.onTaxXmlStatus?.({
			status: result.taxXmlStatus,
			warning: result.taxXmlWarning ?? null,
		});
	} else if (options.activePackage === "tax_certificate" && result.taxXmlStatus === "ready") {
		options.onTaxXmlStatus?.(null);
	}
	options.setHasSigned(true);
	options.onSigned?.({
		packageKey: options.activePackage,
		signedAt: result.nowStr,
		isDigital: result.isDigital,
	});
	options.onDocumentSigned?.({
		packageKey: options.activePackage,
		signedAt: result.nowIso,
		status: "signed",
	});
	options.onConsentSigned?.({
		verificationMethod: result.isDigital ? "tablet_stylus" : "paper_signed",
		signedAt: result.nowIso,
		status: "signed",
	});
	return true;
}

export function useDocumentStudioSignAndIssue(options: UseDocumentStudioSignAndIssueOptions) {
	const queryClient = useQueryClient();

	const buildCertParams = useCallback((): TaxDeductionCertificateParams => {
		const payerFullName = (options.taxpayer?.fullName || options.directPayerFullName || options.patient.fullName).trim();
		const payerInn = options.taxpayer?.inn || options.directPayerInn || options.patient.inn || undefined;
		const payerBirthDate = options.taxpayer?.birthDate || options.directPayerBirthDate || options.patient.birthDate || undefined;
		const payerRelationship = options.taxpayer?.relationship || options.directPayerRelationship || "patient";
		const clinicTz = options.legalContext.clinicTimezone;

		return {
			certificateNumber: buildFallbackCertificateNumber(
				options.taxYear,
				options.effectivePatientId,
				options.legalContext.documentNumber,
			),
			issueDateIso: new Date().toISOString(),
			taxYear: options.taxYear,
			...(clinicTz ? { clinicTimezone: clinicTz } : {}),
			clinic: {
				legalName: options.clinicRequisites.name,
				inn: options.clinicRequisites.inn,
				kpp: options.clinicRequisites.kpp || undefined,
				ogrn: options.clinicRequisites.ogrn || undefined,
				licenseNumber: options.clinicRequisites.license,
				address: options.clinicRequisites.address,
				chiefDoctorName: options.effectiveDoctorName,
			},
			payer: {
				fullName: payerFullName,
				inn: payerInn,
				birthDate: payerBirthDate,
				relationship: payerRelationship,
			},
			patient: {
				fullName: options.patient.fullName.trim(),
				inn: options.patient.inn || undefined,
				birthDate: options.patient.birthDate || undefined,
			},
			payments: [...options.taxReceiptItems],
		};
	}, [
		options.taxpayer,
		options.directPayerFullName,
		options.directPayerInn,
		options.directPayerBirthDate,
		options.directPayerRelationship,
		options.patient,
		options.taxYear,
		options.clinicRequisites,
		options.effectiveDoctorName,
		options.effectivePatientId,
		options.legalContext.documentNumber,
		options.taxReceiptItems,
		options.legalContext.clinicTimezone,
	]);

	const downloadTxtMutation = useCallback(() => {
		const blob = new Blob([options.renderedDocumentText], { type: "text/plain;charset=utf-8" });
		const url = URL.createObjectURL(blob);
		const a = document.createElement("a");
		try {
			a.href = url;
			const nameSlug = options.patient.fullName ? options.patient.fullName.replace(/\s+/g, "_") : "unspecified_patient";
			a.download = `${options.activePackage}_${nameSlug}.txt`;
			a.click();
		} finally {
			URL.revokeObjectURL(url);
		}
		options.showToast("Документ экспортирован в файл");
	}, [options]);

	const sendMessengerMutation = useCallback(() => {
		const nameGreeting = options.patient.fullName ? `, ${options.patient.fullName}` : "";
		const text = encodeURIComponent(`Здравствуйте${nameGreeting}! Ваш пакет документов из клиники: готов к ознакомлению.`);
		const phoneClean = (options.patient.phone || "").replace(/\D/g, "");
		const url = phoneClean ? `https://wa.me/${phoneClean}?text=${text}` : `https://wa.me/?text=${text}`;
		window.open(url, "_blank");
		options.showToast("Ссылка сформирована для WhatsApp");
	}, [options]);

	const printBlankMutation = useCallback(() => {
		if (options.activePackage === "tax_certificate") {
			const payerFullName = options.taxpayer?.fullName || options.directPayerFullName || undefined;
			const payerInn = options.taxpayer?.inn || options.directPayerInn || undefined;
			const payerBirthDate = options.taxpayer?.birthDate || options.directPayerBirthDate || undefined;
			const payerPassport = options.taxpayer?.passport || options.directPayerPassport || undefined;
			const payerRelationship = options.taxpayer?.relationship || options.directPayerRelationship || "patient";

			printTaxCertificate(
				buildTaxCertificateDocumentData({
					documentNumber: `БЛ-${options.taxYear}/________`,
					issueDateIso: new Date().toISOString(),
					taxYear: options.taxYear,
					clinicName: options.clinicRequisites.name,
					clinicInn: options.clinicRequisites.inn,
					clinicOgrn: options.clinicRequisites.ogrn || "",
					clinicLicense: options.clinicRequisites.license,
					clinicAddress: options.clinicRequisites.address,
					doctorFullName: options.effectiveDoctorName,
					patient: {
						fullName: options.patient.fullName || "____________________________________",
						birthDate: options.patient.birthDate || "____.____.________",
						passport: options.patient.passport || "серия _____ № ___________",
						inn: options.patient.inn || undefined,
					},
					taxpayer: {
						fullName: payerFullName,
						inn: payerInn,
						birthDate: payerBirthDate,
						passport: payerPassport,
						relationship: payerRelationship,
					},
					receiptsCount: 0,
					totalAmountKopecks: 0,
					code01Kopecks: 0,
					code02Kopecks: 0,
				}),
			);
			options.showToast("Чистый бланк справки для налогового вычета отправлен на печать", "success");
		} else if (options.activePackage === "intake") {
			printPrimaryIntakePackage({
				patient: {
					fullName: options.patient.fullName || "____________________________________",
					birthDate: options.patient.birthDate || "",
					phone: options.patient.phone || "",
					address: options.patient.address || "",
				},
				clinic: options.clinicRequisites,
				doctorFullName: options.effectiveDoctorName,
			});
			options.showToast("Чистый бланк первичного приёма отправлен на печать", "success");
		} else {
			const a4Html = generateA4PrintHtml({
				clinic: options.clinicRequisites,
				patient: options.patient,
				doctorFullName: options.effectiveDoctorName,
				currentDate: options.currentDate,
				totalAmountKopecks: options.totalAmountKopecks,
				documentText: options.renderedDocumentText,
				locale: options.patientLocale,
				direction: options.patientDirection,
				translatePatient: options.translatePatient,
				formattedTotalAmount: options.formattedTotalAmount,
			});
			printHtmlViaIframe(a4Html, "dente-docs-studio-print-iframe");
			options.showToast("Чистый бланк отправлен на печать", "success");
		}
	}, [options]);

	const requestServerTaxXml = useCallback(
		async (filePrefix: "UT_SVOPLMEDUSL" | "NO_MEDOPL") => {
			const certParams = buildCertParams();
			if (!certParams.payments || certParams.payments.length === 0) {
				options.showToast("Нет подтверждённых платежей за выбранный год", "error");
				return;
			}
			const birthDate = certParams.payer.birthDate?.trim();
			if (!birthDate) {
				options.showToast("Укажите дату рождения налогоплательщика для выгрузки XML ФНС", "error");
				return;
			}
			const kinshipMap: Readonly<Record<string, "1" | "2" | "3" | "4" | "5">> = {
				patient: "1",
				self: "1",
				spouse: "2",
				parent: "3",
				child: "4",
				ward: "5",
			};
			const payerFio = parseFio(certParams.payer.fullName);
			if (!payerFio.family.trim() || !payerFio.given.trim()) {
				options.showToast("Укажите ФИО налогоплательщика (фамилию и имя) для выгрузки XML ФНС", "error");
				return;
			}
			const patientFio = parseFio(certParams.patient.fullName);
			const payerPassport = options.taxpayer?.passport || options.directPayerPassport || options.patient.passport;
			const clinicInn = certParams.clinic.inn.replace(/\D/g, "");
			const clinicOgrn = (certParams.clinic.ogrn || "").replace(/\D/g, "");
			const resolvedClinicTz =
				certParams.clinicTimezone || getEffectiveClinicTimezoneFromStore();
			const issueDateYmd = getClinicTodayYmd(
				resolvedClinicTz,
				new Date(certParams.issueDateIso),
			);
			const normalizedCertPayments = normalizePaymentsForTaxCertificate(
				certParams.payments,
				certParams.taxYear,
				resolvedClinicTz,
			);
			const receipts = normalizedCertPayments
				.filter((item) => {
					const kop = typeof item.amountKopecks === "number" ? item.amountKopecks : (parseStrictRublesToKopecks(item.amountRub) ?? 0);
					return kop > 0;
				})
				.map((item, idx) => {
					const kop = typeof item.amountKopecks === "number" ? item.amountKopecks : (parseStrictRublesToKopecks(item.amountRub) ?? 0);
					const deductionCode: "1" | "2" = item.taxCode === "2" ? "2" : "1";
					return {
						id: item.id || `receipt-${idx + 1}`,
						receiptNumber: item.receiptNumber || `ЧК-${idx + 1}`,
						fiscalDocumentNumber: item.fiscalDocumentNumber || null,
						receiptDate: item.dateIso || issueDateYmd,
						serviceName: item.serviceName || "Стоматологическая услуга",
						deductionCode,
						amountRub: kopecksToRubles(kop),
						amountKopecks: kop,
					};
				});
			if (receipts.length === 0 || options.taxTotalAmountKopecks <= 0) {
				options.showToast("За выбранный год нет облагаемых оплат после учёта возвратов", "error");
				return;
			}

			const taxInspectionCode = (options.clinicRequisites.taxOfficeCode ?? "").replace(/\D/g, "");
			if (!/^\d{4}$/.test(taxInspectionCode)) {
				options.showToast("Укажите 4-значный код ИФНС клиники в настройках перед выгрузкой XML", "error");
				return;
			}

			const explicitDocTypeCode = (
				options.taxpayer?.docTypeCode ||
				options.directPayerDocTypeCode ||
				""
			).trim();
			const payerIdentityResolved = payerPassport?.trim()
				? resolveFnsIdentityDocTypeCode(payerPassport, explicitDocTypeCode)
				: null;
			if (payerIdentityResolved && !payerIdentityResolved.ok) {
				options.showToast(payerIdentityResolved.error, "error");
				return;
			}
			const payload = {
				documentNumber: certParams.certificateNumber,
				documentDate: certParams.issueDateIso,
				taxYear: certParams.taxYear,
				taxInspectionCode,
				certificateKind: "1" as const,
				correctionNumber: 0,
				filePrefix,
				clinic: {
					inn: clinicInn,
					kpp: certParams.clinic.kpp || null,
					ogrn: clinicOgrn,
					name: certParams.clinic.legalName,
					license: certParams.clinic.licenseNumber
						? {
								number: certParams.clinic.licenseNumber,
								date: options.clinicRequisites.licenseDate?.trim() || issueDateYmd,
							}
						: null,
					directorName: certParams.clinic.chiefDoctorName || null,
					phone: options.clinicRequisites.phone || null,
				},
				payer: {
					fullName: {
						family: payerFio.family.trim(),
						given: payerFio.given.trim(),
						patronymic: payerFio.patronymic ?? null,
					},
					inn: certParams.payer.inn || null,
					birthDate,
					...(payerIdentityResolved?.ok && payerIdentityResolved.doc
						? {
								identityDocument: {
									docTypeCode: payerIdentityResolved.doc.docTypeCode,
									seriesAndNumber: payerIdentityResolved.doc.seriesAndNumber,
								},
							}
						: {}),
				},
				patient: {
					patientKinshipCode: kinshipMap[certParams.payer.relationship || "patient"] ?? "1",
					fullName: {
						family: patientFio.family.trim() || payerFio.family.trim(),
						given: patientFio.given.trim() || payerFio.given.trim(),
						patronymic: patientFio.patronymic ?? null,
					},
					inn: certParams.patient.inn || null,
					birthDate: certParams.patient.birthDate || null,
				},
				expenses: {
					code1AmountKopecks: Math.max(0, options.taxCode01Kopecks),
					code2AmountKopecks: Math.max(0, options.taxCode02Kopecks),
					totalAmountKopecks: Math.max(0, options.taxTotalAmountKopecks),
				},
				receipts,
			};

			try {
				const res = await postDocumentMutation("/api/documents/tax-deduction/xml", payload);

				if (!res.ok) {
					const errMsg =
						res.errorMessage ||
						`Не удалось сформировать XML ФНС на сервере (HTTP ${res.status})`;
					options.showToast(errMsg, "error");
					return;
				}

				const rec = res.data ?? {};
				const xmlContent = typeof rec.xmlContent === "string" ? rec.xmlContent : "";
				const fileName =
					typeof rec.fileName === "string" && rec.fileName.trim()
						? rec.fileName
						: `${filePrefix}_${options.taxYear}.xml`;

				if (!xmlContent) {
					options.showToast("Сервер вернул пустой XML-документ справки", "error");
					return;
				}

				const blob = new Blob([xmlContent], { type: "application/xml;charset=utf-8" });
				triggerBrowserBlobDownload(blob, fileName);

				options.showToast(
					filePrefix === "NO_MEDOPL"
						? "Электронный реестр XML для ФНС выгружен"
						: "XML-файл справки для ФНС выгружен",
					"success",
				);
			} catch (err) {
				clientLogger.error("[useDocumentStudioSignAndIssue] Сбой серверной генерации XML справки:", err);
				options.showToast("Ошибка обращения к серверу при формировании XML справки", "error");
			}
		},
		[buildCertParams, options],
	);

	const downloadFrozenTaxXml = useCallback(
		async (documentId: string, encoding: "windows-1251" | "utf-8" = "windows-1251") => {
			try {
				const result = await downloadIssuedDocumentTaxXmlApi(documentId, {
					encoding,
				});
				if (!result.ok) {
					options.onTaxXmlStatus?.({
						status: "unavailable",
						warning: result.message,
						...(result.isWindows1251Conflict ? { requiresUtf8Option: true } : {}),
					});
					options.showToast(
						result.isWindows1251Conflict
							? "В данных справки есть символы вне кодировки Windows-1251 — выберите «Скачать в UTF-8»."
							: result.message,
						result.isWindows1251Conflict ? "info" : "error",
					);
					return;
				}
				triggerBrowserBlobDownload(result.blob, result.fileName);
				options.onTaxXmlStatus?.(null);
				options.showToast(
					encoding === "utf-8"
						? "XML-файл справки выгружен в кодировке UTF-8"
						: "XML-файл справки выгружен",
					"success",
				);
			} catch (err: unknown) {
				clientLogger.error("[useDocumentStudioSignAndIssue] Сбой выгрузки архивного XML справки:", err);
				options.showToast("Ошибка обращения к серверу при выгрузке XML справки", "error");
			}
		},
		[options],
	);

	const downloadXmlMutation = useCallback(() => {
		const savedId = options.savedDocumentId?.trim();
		if (savedId) {
			void downloadFrozenTaxXml(savedId, "windows-1251");
			return;
		}
		void requestServerTaxXml("UT_SVOPLMEDUSL");
	}, [options.savedDocumentId, downloadFrozenTaxXml, requestServerTaxXml]);

	const downloadXmlUtf8Mutation = useCallback(() => {
		const savedId = options.savedDocumentId?.trim();
		if (!savedId) return;
		void downloadFrozenTaxXml(savedId, "utf-8");
	}, [options.savedDocumentId, downloadFrozenTaxXml]);

	const downloadNoMedoplMutation = useCallback(() => {
		void requestServerTaxXml("NO_MEDOPL");
	}, [requestServerTaxXml]);

	const paperConfirmMutation = useCallback(async () => {
		await executePaperConsentConfirm(options, (patientId) => {
			void queryClient.invalidateQueries({ queryKey: ["documents"] });
			void queryClient.invalidateQueries({ queryKey: ["documents-studio-patient", patientId] });
			void queryClient.invalidateQueries({ queryKey: ["patient-consents", patientId] });
			void queryClient.invalidateQueries({ queryKey: ["patient", patientId] });
			invalidateClinicDomainQueries(queryClient, ["documents", "patients"], patientId);
		});
	}, [options, queryClient]);

	const issueAndSignMutation = useMutation({
		mutationFn: async (): Promise<IssueAndSignResult> => executeDocumentIssueAndSign(options),
		onSuccess: (result) => {
			if (!applyDocumentIssueSuccess(options, result)) return;
			void queryClient.invalidateQueries({ queryKey: ["documents"] });
			if (options.effectivePatientId) {
				void queryClient.invalidateQueries({ queryKey: ["documents-studio-patient", options.effectivePatientId] });
				void queryClient.invalidateQueries({ queryKey: ["patient-consents", options.effectivePatientId] });
				void queryClient.invalidateQueries({ queryKey: ["patient", options.effectivePatientId] });
			}
			invalidateClinicDomainQueries(queryClient, ["documents", "patients"], options.effectivePatientId);
		},
	});

	return {
		handlePrimarySignAndPrint: () => issueAndSignMutation.mutate(),
		handleDownloadTxt: downloadTxtMutation,
		handleSendMessenger: sendMessengerMutation,
		handlePrintBlank: printBlankMutation,
		handleDownloadXml: downloadXmlMutation,
		handleDownloadXmlUtf8: downloadXmlUtf8Mutation,
		handleDownloadNoMedopl: downloadNoMedoplMutation,
		handlePaperConfirm: paperConfirmMutation,
		isSubmitting: issueAndSignMutation.isPending,
	};
}
