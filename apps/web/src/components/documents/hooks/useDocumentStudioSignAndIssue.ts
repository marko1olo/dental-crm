/**
 * apps/web/src/components/documents/hooks/useDocumentStudioSignAndIssue.ts
 *
 * Хук подписания, печати, выдачи и экспорта документов через React Query (Мандаты 8e, 8n, 8am).
 * ACID-инвалидация кэша React Query без устаревших fetch/useEffect и race conditions.
 */
import { useCallback } from "react";
import { useQueryClient, useMutation } from "@tanstack/react-query";
import type { IcuParams } from "@dental/shared/intl";
import type { I18nKey, SupportedUiLocale } from "../../../i18n/types.js";
import { denteClinicalMutationHeaders } from "../../../lib/denteRequestHeaders";
import { clientLogger } from "../../../services/logging/clientLogger";
import { useOfflineStore } from "../../../store/offlineStore";
import {
	printTaxCertificate,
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
import { generateUuidV7, kopecksToRubles, rublesToKopecks, type TaxDeductionRelationship } from "@dental/shared";

function toPlainRecord(value: unknown): Record<string, unknown> | null {
	if (!value || typeof value !== "object" || Array.isArray(value)) return null;
	return Object.fromEntries(Object.entries(value));
}

async function safeReadJsonRecord(res: Response): Promise<Record<string, unknown> | null> {
	try {
		const text = await res.text();
		if (!text.trim()) return null;
		const parsed: unknown = JSON.parse(text);
		return toPlainRecord(parsed);
	} catch (err) {
		clientLogger.warn("[useDocumentStudioSignAndIssue] Failed to parse response JSON", err, { status: res.status });
		return null;
	}
}

export interface ClinicRequisitesDto {
	readonly name: string;
	readonly inn: string;
	readonly kpp?: string | undefined;
	readonly ogrn?: string | undefined;
	readonly license: string;
	readonly address: string;
	readonly phone: string;
}

export interface UseDocumentStudioSignAndIssueOptions {
	readonly activePackage: DocumentPackageKey;
	readonly activeConsentSubKind: ConsentSubKind;
	readonly currentConsentKey: string;
	readonly isSignPadOpen: boolean;
	readonly effectivePatientId?: string | undefined;
	readonly effectiveDoctorName: string;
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
		readonly relationship?: TaxDeductionRelationship | undefined;
	} | undefined;
	readonly directPayerFullName?: string | undefined;
	readonly directPayerInn?: string | undefined;
	readonly directPayerBirthDate?: string | undefined;
	readonly directPayerPassport?: string | undefined;
	readonly directPayerRelationship?: TaxDeductionRelationship | undefined;
	readonly onSigned?: ((payload: { packageKey: DocumentPackageKey; signedAt: string; isDigital: boolean }) => void) | undefined;
	readonly onDocumentSigned?: ((payload: unknown) => void) | undefined;
	readonly onConsentSigned?: ((payload: unknown) => void) | undefined;
	readonly getSignatureDataUrl: () => string | undefined;
	readonly recordConsentLocally: (key: string, grantedAtIso: string) => void;
	readonly setHasSigned: (val: boolean) => void;
	readonly showToast: (msg: string, type?: "success" | "error" | "info") => void;
	readonly patientLocale?: SupportedUiLocale | undefined;
	readonly patientDirection?: "ltr" | "rtl" | undefined;
	readonly translatePatient?: ((key: I18nKey, params?: IcuParams) => string) | undefined;
	readonly formattedTotalAmount?: string | undefined;
	readonly allowPdnMessengerNotifications?: boolean | undefined;
}

export interface IssueAndSignResult {
	readonly nowStr: string;
	readonly nowIso: string;
	readonly isDigital: boolean;
	readonly queuedOffline: boolean;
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
		const endpoint = `/api/patients/${encodeURIComponent(options.effectivePatientId)}/consents`;
		const headers = denteClinicalMutationHeaders({
			"Content-Type": "application/json",
			"Idempotency-Key": mutationId,
		});
		try {
			const consentRes = await fetch(endpoint, {
				method: "POST",
				headers,
				body: JSON.stringify(consentPayload),
			});
			if (!consentRes.ok) {
				const errJson = await safeReadJsonRecord(consentRes);
				const errMsg =
					(typeof errJson?.message === "string" && errJson.message.trim()) ||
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
	const nowStr = now.toLocaleTimeString("ru-RU", { hour: "2-digit", minute: "2-digit" });
	const nowIso = now.toISOString();
	const isDigital = options.isSignPadOpen;
	const signatureType = isDigital ? "digital_canvas" : "paper_scanned";

	if (options.effectivePatientId && (options.activePackage === "pdn_consent" || options.activePackage === "egisz_refusal")) {
		const statutoryEndpoint =
			options.activePackage === "pdn_consent"
				? `/api/documents/statutory/pdn-consent/${encodeURIComponent(options.effectivePatientId)}`
				: `/api/documents/statutory/egisz-refusal/${encodeURIComponent(options.effectivePatientId)}`;
		const statutoryBody =
			options.activePackage === "pdn_consent"
				? {
						allowMessengerNotifications: Boolean(options.allowPdnMessengerNotifications),
						allowClinicalPhotoBiometrics: true,
						issueDateRu: options.currentDate,
					}
				: {
						reason: "declined_snils",
						issueDateRu: options.currentDate,
					};
		const statutoryMutationId = generateUuidV7();
		let serverPrintHtml: string | null = null;
		try {
			const res = await fetch(statutoryEndpoint, {
				method: "POST",
				headers: denteClinicalMutationHeaders({
					"Content-Type": "application/json",
					"Idempotency-Key": statutoryMutationId,
				}),
				body: JSON.stringify(statutoryBody),
			});
			if (res.ok) {
				const parsed = await safeReadJsonRecord(res);
				const unwrapped = toPlainRecord(parsed?.data) ?? parsed;
				const docRec = toPlainRecord(unwrapped?.document);
				if (typeof docRec?.html === "string" && docRec.html.trim().length > 0) {
					serverPrintHtml = docRec.html;
				}
				options.recordConsentLocally(options.currentConsentKey, nowIso);
			} else {
				const errJson = await safeReadJsonRecord(res);
				clientLogger.warn("[useDocumentStudioSignAndIssue] Ошибка записи бланка на сервере:", res.status, errJson ?? undefined);
			}
		} catch (networkErr) {
			clientLogger.warn("[useDocumentStudioSignAndIssue] Сетевой сбой записи бланка, ставим в офлайн-очередь:", networkErr);
			await useOfflineStore.getState().enqueue({
				mutationId: statutoryMutationId,
				idempotencyKey: statutoryMutationId,
				entityType: "DOCUMENT_DRAFT",
				entityId: options.effectivePatientId,
				action: "create",
				endpoint: statutoryEndpoint,
				payload: statutoryBody,
			});
		}

		const htmlToPrint =
			serverPrintHtml ||
			generateA4PrintHtml({
				clinic: options.clinicRequisites,
				patient: options.patient,
				doctorFullName: options.effectiveDoctorName,
				currentDate: options.currentDate,
				totalAmountKopecks: 0,
				documentText: options.renderedDocumentText,
				hasSigned: true,
				signedAtTimeStr: nowStr,
				locale: options.patientLocale,
				direction: options.patientDirection,
				translatePatient: options.translatePatient,
				formattedTotalAmount: options.formattedTotalAmount,
			});
		printHtmlViaIframe(htmlToPrint, "dente-docs-studio-print-iframe");
		options.showToast(
			options.activePackage === "pdn_consent"
				? "Отдельное согласие на обработку данных сформировано и отправлено на печать"
				: "Официальный отказ от передачи данных в ЕГИСЗ зафиксирован и отправлен на печать",
			"success",
		);
		return { nowStr, nowIso, isDigital, queuedOffline: false };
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
		const effectiveDoctor = options.effectiveDoctorName || "Врач-стоматолог";
		const effectivePayerName = options.taxpayer?.fullName || options.directPayerFullName || options.patient.fullName.trim() || "Пациент";

		let structuredPayload: Record<string, unknown> | undefined;

		if (docKind === "paid_medical_services_contract") {
			structuredPayload = {
				paidMedicalServicesContract: {
					contractNumber: `ДОГ-${new Date().getFullYear()}/${(options.patient.fullName.slice(0, 3) || "ПАЦ").toUpperCase()}`,
					contractDate: nowIso.slice(0, 10),
					serviceStart: nowIso.slice(0, 10),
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
					signedAt: nowIso.slice(0, 10),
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
					consentConfirmedAt: nowIso.slice(0, 10),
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
		const createMutationId = generateUuidV7();
		let docCreateRes: Response;
		try {
			const createHeaders = denteClinicalMutationHeaders({
				"Content-Type": "application/json",
				"Idempotency-Key": createMutationId,
			});
			docCreateRes = await fetch("/api/documents", {
				method: "POST",
				headers: createHeaders,
				body: JSON.stringify(createPayload),
			});
		} catch (networkErr) {
			clientLogger.warn("[useDocumentStudioSignAndIssue] Сетевой сбой создания документа, ставим в офлайн-очередь:", networkErr);
			await useOfflineStore.getState().enqueue({
				mutationId: createMutationId,
				idempotencyKey: createMutationId,
				entityType: "DOCUMENT_DRAFT",
				entityId: options.effectivePatientId,
				action: "create",
				endpoint: "/api/documents",
				payload: createPayload,
			});
			options.showToast("Нет связи с сервером: документ сохранён в офлайн-очередь и будет подписан при подключении", "info");
			return { nowStr, nowIso, isDigital, queuedOffline: true };
		}

		if (!docCreateRes.ok) {
			const errJson = await safeReadJsonRecord(docCreateRes);
			const errMsg =
				(typeof errJson?.message === "string" && errJson.message.trim()) ||
				`Не удалось зарегистрировать документ на сервере (HTTP ${docCreateRes.status})`;
			clientLogger.warn("[useDocumentStudioSignAndIssue] Ошибка создания документа на сервере:", docCreateRes.status);
			options.showToast(errMsg, "error");
			throw new Error(errMsg);
		}

		const createdDoc = await safeReadJsonRecord(docCreateRes);
		const unwrappedDoc = toPlainRecord(createdDoc?.data) ?? createdDoc;
		const docId = typeof unwrappedDoc?.id === "string" ? unwrappedDoc.id : undefined;

		if (docId) {
			createdDocId = docId;
			const issueMutationId = generateUuidV7();
			const issueBody = {
				signatureAttestation: {
					mode: isDigital ? "simple_electronic_signature" : "paper_signed",
					signedAt: nowIso,
					recipientFullName: effectivePayerName,
					recipientRole: "пациент/законный представитель",
					staffFullName: effectiveDoctor,
					staffRole: "врач",
					identityChecked: true,
					documentOpenedAndChecked: true,
					recipientSigned: true,
					clinicRepresentativeSigned: true,
				},
				signatureSvg: signatureDataUrl ?? null,
			};
			let issueRes: Response;
			try {
				issueRes = await fetch(`/api/documents/${encodeURIComponent(docId)}/issue`, {
					method: "POST",
					headers: denteClinicalMutationHeaders({
						"Content-Type": "application/json",
						"Idempotency-Key": issueMutationId,
					}),
					body: JSON.stringify(issueBody),
				});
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
				options.showToast("Нет связи с сервером: подписание документа поставлено в офлайн-очередь", "info");
				return { nowStr, nowIso, isDigital, queuedOffline: true };
			}

			if (!issueRes.ok) {
				const errJson = await safeReadJsonRecord(issueRes);
				const errMsg =
					(typeof errJson?.message === "string" && errJson.message.trim()) ||
					`Документ создан, но не удалось зафиксировать выпуск на сервере (HTTP ${issueRes.status})`;
				clientLogger.warn("[useDocumentStudioSignAndIssue] Ошибка выпуска документа на сервере:", issueRes.status);
				options.showToast(errMsg, "error");
				throw new Error(errMsg);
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
		const consentEndpoint = `/api/patients/${encodeURIComponent(options.effectivePatientId)}/consents`;
		let consentRes: Response;
		try {
			consentRes = await fetch(consentEndpoint, {
				method: "POST",
				headers: denteClinicalMutationHeaders({
					"Content-Type": "application/json",
					"Idempotency-Key": consentMutationId,
				}),
				body: JSON.stringify(consentPayload),
			});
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
			options.showToast("Нет связи с сервером: согласие поставлено в офлайн-очередь", "info");
			return { nowStr, nowIso, isDigital, queuedOffline: true };
		}

		if (!consentRes.ok) {
			const errJson = await safeReadJsonRecord(consentRes);
			const errMsg =
				(typeof errJson?.message === "string" && errJson.message.trim()) ||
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
		options.showToast("Справка для налогового вычета сформирована и отправлена на печать", "success");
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

	return { nowStr, nowIso, isDigital, queuedOffline: false };
}

export function applyDocumentIssueSuccess(
	options: UseDocumentStudioSignAndIssueOptions,
	result: IssueAndSignResult,
): boolean {
	if (result.queuedOffline) return false;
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
		const payerFullName = options.taxpayer?.fullName || options.directPayerFullName || options.patient.fullName.trim() || "Пациент Не Указан";
		const payerInn = options.taxpayer?.inn || options.directPayerInn || options.patient.inn || undefined;
		const payerBirthDate = options.taxpayer?.birthDate || options.directPayerBirthDate || options.patient.birthDate || undefined;
		const payerRelationship = options.taxpayer?.relationship || options.directPayerRelationship || "patient";

		return {
			certificateNumber: `СПР-${options.taxYear}/001`,
			issueDateIso: new Date().toISOString(),
			taxYear: options.taxYear,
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
				fullName: options.patient.fullName.trim() || "Пациент Не Указан",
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
		options.taxReceiptItems,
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
		const text = encodeURIComponent(`Здравствуйте${nameGreeting}! Ваш пакет документов клиники «ДЕНТЕ»: готов к ознакомлению.`);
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
					documentNumber: `БЛ-${options.taxYear}/001`,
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
			const patientFio = parseFio(certParams.patient.fullName);
			const payerPassport = options.taxpayer?.passport || options.directPayerPassport || options.patient.passport;
			const clinicInn = certParams.clinic.inn.replace(/\D/g, "");
			const clinicOgrn = (certParams.clinic.ogrn || "").replace(/\D/g, "");
			const receipts = certParams.payments
				.filter((item) => {
					const kop = typeof item.amountKopecks === "number" ? item.amountKopecks : rublesToKopecks(item.amountRub || 0);
					return kop > 0;
				})
				.map((item, idx) => {
					const kop = typeof item.amountKopecks === "number" ? item.amountKopecks : rublesToKopecks(item.amountRub || 0);
					const deductionCode: "1" | "2" = item.taxCode === "2" ? "2" : "1";
					return {
						id: item.id || `receipt-${idx + 1}`,
						receiptNumber: item.receiptNumber || `ЧК-${idx + 1}`,
						fiscalDocumentNumber: item.fiscalDocumentNumber || null,
						receiptDate: item.dateIso || certParams.issueDateIso.slice(0, 10),
						serviceName: item.serviceName || "Стоматологическая услуга",
						deductionCode,
						amountRub: kopecksToRubles(kop),
						amountKopecks: kop,
					};
				});

			const payload = {
				documentNumber: certParams.certificateNumber,
				documentDate: certParams.issueDateIso,
				taxYear: certParams.taxYear,
				taxInspectionCode: clinicInn.replace(/\D/g, "").slice(0, 4),
				certificateKind: "1" as const,
				correctionNumber: 0,
				filePrefix,
				clinic: {
					inn: clinicInn,
					kpp: certParams.clinic.kpp || null,
					ogrn: clinicOgrn,
					name: certParams.clinic.legalName,
					license: certParams.clinic.licenseNumber
						? { number: certParams.clinic.licenseNumber, date: certParams.issueDateIso.slice(0, 10) }
						: null,
					directorName: certParams.clinic.chiefDoctorName || null,
					phone: options.clinicRequisites.phone || null,
				},
				payer: {
					fullName: {
						family: payerFio.family || "Не указано",
						given: payerFio.given || "Не указано",
						patronymic: payerFio.patronymic ?? null,
					},
					inn: certParams.payer.inn || null,
					birthDate,
					...(payerPassport?.trim()
						? { identityDocument: { docTypeCode: "21", seriesAndNumber: payerPassport.trim() } }
						: {}),
				},
				patient: {
					patientKinshipCode: kinshipMap[certParams.payer.relationship || "patient"] ?? "1",
					fullName: {
						family: patientFio.family || payerFio.family || "Не указано",
						given: patientFio.given || payerFio.given || "Не указано",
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
				const res = await fetch("/api/documents/tax-deduction/xml", {
					method: "POST",
					headers: denteClinicalMutationHeaders({
						"Content-Type": "application/json",
						"Idempotency-Key": generateUuidV7(),
					}),
					body: JSON.stringify(payload),
				});

				if (!res.ok) {
					const errJson = await safeReadJsonRecord(res);
					const errMsg =
						(typeof errJson?.message === "string" && errJson.message.trim()) ||
						`Не удалось сформировать XML ФНС на сервере (HTTP ${res.status})`;
					options.showToast(errMsg, "error");
					return;
				}

				const rawRecord = await safeReadJsonRecord(res);
				const rec = toPlainRecord(rawRecord?.data) ?? rawRecord ?? {};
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
				const url = URL.createObjectURL(blob);
				const a = document.createElement("a");
				try {
					a.href = url;
					a.download = fileName;
					document.body.appendChild(a);
					a.click();
				} finally {
					a.remove();
					URL.revokeObjectURL(url);
				}

				options.showToast(
					filePrefix === "NO_MEDOPL"
						? "Электронный реестр XML для ФНС успешно выгружен"
						: "XML-файл справки для ФНС успешно выгружен",
					"success",
				);
			} catch (err) {
				clientLogger.error("[useDocumentStudioSignAndIssue] Сбой серверной генерации XML справки:", err);
				options.showToast("Ошибка обращения к серверу при формировании XML справки", "error");
			}
		},
		[buildCertParams, options],
	);

	const downloadXmlMutation = useCallback(() => {
		void requestServerTaxXml("UT_SVOPLMEDUSL");
	}, [requestServerTaxXml]);

	const downloadNoMedoplMutation = useCallback(() => {
		void requestServerTaxXml("NO_MEDOPL");
	}, [requestServerTaxXml]);

	const paperConfirmMutation = useCallback(async () => {
		await executePaperConsentConfirm(options, (patientId) => {
			void queryClient.invalidateQueries({ queryKey: ["documents"] });
			void queryClient.invalidateQueries({ queryKey: ["patient-consents", patientId] });
			void queryClient.invalidateQueries({ queryKey: ["patient", patientId] });
		});
	}, [options, queryClient]);

	const issueAndSignMutation = useMutation({
		mutationFn: async (): Promise<IssueAndSignResult> => executeDocumentIssueAndSign(options),
		onSuccess: (result) => {
			if (!applyDocumentIssueSuccess(options, result)) return;
			void queryClient.invalidateQueries({ queryKey: ["documents"] });
			if (options.effectivePatientId) {
				void queryClient.invalidateQueries({ queryKey: ["patient-consents", options.effectivePatientId] });
				void queryClient.invalidateQueries({ queryKey: ["patient", options.effectivePatientId] });
			}
		},
	});

	return {
		handlePrimarySignAndPrint: () => issueAndSignMutation.mutate(),
		handleDownloadTxt: downloadTxtMutation,
		handleSendMessenger: sendMessengerMutation,
		handlePrintBlank: printBlankMutation,
		handleDownloadXml: downloadXmlMutation,
		handleDownloadNoMedopl: downloadNoMedoplMutation,
		handlePaperConfirm: paperConfirmMutation,
		isSubmitting: issueAndSignMutation.isPending,
	};
}
