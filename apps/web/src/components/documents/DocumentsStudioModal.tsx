/**
 * apps/web/src/components/documents/DocumentsStudioModal.tsx
 *
 * Единая каноническая студия документов, согласий (ИДС) и справок DENTE CRM (SSOT).
 * Объединяет клинические документы и согласия в неразрывный рабочий контур (Мандаты 8e, 8n, 8am).
 * Ровно 1 Primary CTA кнопка var(--primary) (Мандат 8am), ZERO disabled кнопок (Мандат 8e, Автономия врача).
 * Apple HIG: Bottom Sheet на тач-экранах, тактильный хэндл 36x5px, тач-таргеты >= 44x44px.
 * Мандат 8wy: Полная изоляция боевого режима от демо-мокапов. В проде без пациента — чистый стейт.
 * Декомпозированный фасад: ~350 строк (Sweet Spot Mandate 8b, строго <= 420 строк).
 */

import React, { useState, useMemo, useCallback, useEffect, useRef } from "react";
import { useQuery } from "@tanstack/react-query";
import type { Patient } from "@dental/shared";
import { useClinicLocale } from "../../i18n/ClinicLocaleContext.js";
import { isDemoShowcaseMode } from "../../lib/demoMode";
import {
	fetchDocumentAuditFactsApi,
	fetchDocumentByIdApi,
} from "../../services/documentsApi";
import { clientLogger } from "../../services/logging/clientLogger";
import { fetchPatientRecordById } from "./services/documentsApiClient";
import { useEffectiveClinicTimezone } from "../../lib/effectiveClinicTimezone";
import { useAppSessionBridgeStore } from "../../store/appSessionBridgeStore";
import { useAppStore } from "../../store/appStore";
import { navigateClinicHash } from "../../router/hashRouteBus";
import { getCurrentClinicTaxYear } from "./ndflXml/fnsNdflXmlPresets";
import { readOptionalStringProp } from "../../utils/typeGuards";
import { formatKopecksToRubles } from "../consents/consentCatalogData";
import { resolvePatientPreferredLocale } from "../print/patientLocalePersistence.js";
import { useTaxDeduction, useDocumentStudioSignAndIssue, useDocumentsStudioModel } from "./hooks";
import {
	type DocumentsStudioModalProps,
	type DocumentTemplateKey,
	type TaxDeductionTab,
	NO_PATIENT_SELECTED_PLACEHOLDER,
} from "./types";
import {
	type ConsentSubKind,
	type DocumentPackageKey,
} from "../consents/consentCatalogData";
import { DenteQueryClientProvider } from "../../lib/queryClient";
import { useCatalogQuery } from "../../lib/query/index";
import { DenteSegmented } from "../ui/index.js";
import {
	DocumentsStudioHeader,
	DocumentsStudioFooter,
	DocumentsPackageSelector,
	ConsentSignersRow,
	DocumentSmsSigningPanel,
	DocumentTemplateLivePreviewPanel,
	DocumentsA4Preview,
	useCanvasSigner,
	usePatientConsents,
} from "./studio";
import "./documentsStudio.css";

export type { DocumentTemplateKey, TaxDeductionTab, DocumentsStudioModalProps };
export { NO_PATIENT_SELECTED_PLACEHOLDER };

const PACKAGE_KEY_SET: ReadonlySet<string> = new Set<DocumentPackageKey>([
	"intake",
	"pdn_consent",
	"egisz_refusal",
	"informed_consent",
	"tax_certificate",
	"card_extract",
]);

function parseDocumentPackageKey(value: string | undefined): DocumentPackageKey {
	if (
		value === "intake" ||
		value === "pdn_consent" ||
		value === "egisz_refusal" ||
		value === "informed_consent" ||
		value === "tax_certificate" ||
		value === "card_extract"
	) {
		return value;
	}
	return "intake";
}

const CONSENT_SUB_KIND_SET: ReadonlySet<string> = new Set<ConsentSubKind>([
	"therapy",
	"surgery",
	"implant",
	"orthopedics",
	"anesthesia",
]);

function parseConsentSubKind(value: string | undefined): ConsentSubKind {
	if (value === "therapy" || value === "surgery" || value === "implant" || value === "orthopedics" || value === "anesthesia") {
		return value;
	}
	return "therapy";
}

function resolveServerTemplateAlias(
	pkg: DocumentPackageKey,
	consentSubKind: ConsentSubKind,
): string {
	if (pkg === "informed_consent") return `ids_${consentSubKind}`;
	if (pkg === "intake") return "contract_paid";
	return pkg;
}

const DocumentsStudioModalContent: React.FC<DocumentsStudioModalProps> = ({
	isOpen,
	onClose,
	patientContext,
	patient: directPatient,
	patientId: directPatientId,
	patientName: directPatientName,
	patientBirthDate: directPatientBirthDate,
	patientInn: directPatientInn,
	doctorName: directDoctorName,
	doctorFullName: directDoctorFullName,
	taxpayer,
	payerFullName: directPayerFullName,
	payerInn: directPayerInn,
	payerBirthDate: directPayerBirthDate,
	payerPassport: directPayerPassport,
	payerRelationship: directPayerRelationship,
	initialTemplate = "intake",
	initialDocId,
	selectedYear,
	initialYear,
	payments,
	clinicProfileDraft,
	clinicName: directClinicName,
	clinicInn: directClinicInn,
	clinicKpp: directClinicKpp,
	clinicOgrn: directClinicOgrn,
	clinicTaxOfficeCode: directClinicTaxOfficeCode,
	clinicAddress: directClinicAddress,
	clinicLicenseNumber: directClinicLicenseNumber,
	clinicLicenseDate: directClinicLicenseDate,
	services,
	diagnosisRu,
	anamnesisRu,
	epicrisisRu,
	onSigned,
	onDocumentSigned,
	onConsentSigned,
}) => {
	const isDemo = isDemoShowcaseMode();
	useCatalogQuery("consent-templates", {
		enabled: isOpen && typeof window !== "undefined",
	});
	useCatalogQuery("warranty-presets", {
		enabled: isOpen && typeof window !== "undefined",
	});

	const resolvedInitialPackage = useMemo<DocumentPackageKey>(() => {
		if (initialTemplate === "contract") return "intake";
		if (initialTemplate === "act") return "card_extract";
		if (initialTemplate === "consent" || initialDocId) return "informed_consent";
		if (initialTemplate === "tax_deduction" || initialTemplate === "tax_certificate") return "tax_certificate";
		return PACKAGE_KEY_SET.has(initialTemplate) ? parseDocumentPackageKey(initialTemplate) : "intake";
	}, [initialTemplate, initialDocId]);

	const clinicTimezone = useEffectiveClinicTimezone();
	const defaultClinicTaxYear = getCurrentClinicTaxYear(clinicTimezone);
	const [activePackage, setActivePackage] = useState<DocumentPackageKey>(resolvedInitialPackage);
	const [activeConsentSubKind, setActiveConsentSubKind] = useState<ConsentSubKind>(
		parseConsentSubKind(initialDocId),
	);
	const [taxYear, setTaxYear] = useState<number>(selectedYear || initialYear || defaultClinicTaxYear);

	const prevDefaultYearRef = useRef<number>(defaultClinicTaxYear);
	useEffect(() => {
		if (selectedYear || initialYear) return;
		if (prevDefaultYearRef.current !== defaultClinicTaxYear) {
			setTaxYear((prev) => (prev === prevDefaultYearRef.current ? defaultClinicTaxYear : prev));
			prevDefaultYearRef.current = defaultClinicTaxYear;
		}
	}, [selectedYear, initialYear, defaultClinicTaxYear]);
	const [allowPdnMessengerNotifications, setAllowPdnMessengerNotifications] = useState<boolean>(false);
	const [allowClinicalPhotoBiometrics, setAllowClinicalPhotoBiometrics] = useState<boolean>(false);
	const [isSignPadOpen, setIsSignPadOpen] = useState<boolean>(false);
	const [hasSigned, setHasSigned] = useState<boolean>(false);
	const [serverRenderedOverride, setServerRenderedOverride] = useState<string | null>(null);
	const [loadedDocumentTitle, setLoadedDocumentTitle] = useState<string | null>(null);
	const [mobileTab, setMobileTab] = useState<"controls" | "preview">("controls");
	const [toastNotice, setToastNotice] = useState<string | null>(null);
	const [toastType, setToastType] = useState<"success" | "error" | "info">("info");
	const [issuedDocumentId, setIssuedDocumentId] = useState<string | undefined>(undefined);
	const [taxXmlNotice, setTaxXmlNotice] = useState<{
		readonly status: "ready" | "unavailable";
		readonly warning: string | null;
		readonly requiresUtf8Option?: boolean | undefined;
	} | null>(null);
	const skipAuditHydrateDocIdRef = useRef<string | null>(null);
	const bridgedStaffRole = useAppSessionBridgeStore(
		(s) => s.session?.sessionAuth?.activeStaffUser?.role,
	);

	const resolvedSavedDocumentId = useMemo(() => {
		const candidate = initialDocId?.trim();
		if (!candidate || CONSENT_SUB_KIND_SET.has(candidate)) return undefined;
		return candidate;
	}, [initialDocId]);
	const effectiveSavedDocumentId = resolvedSavedDocumentId ?? issuedDocumentId;

	useEffect(() => {
		setServerRenderedOverride(null);
		setTaxXmlNotice(null);
		setIssuedDocumentId(undefined);
	}, [activePackage, activeConsentSubKind, taxYear]);

	useEffect(() => {
		if (!isOpen || !effectiveSavedDocumentId || activePackage !== "tax_certificate") return;
		if (skipAuditHydrateDocIdRef.current === effectiveSavedDocumentId) {
			skipAuditHydrateDocIdRef.current = null;
			return;
		}
		const controller = new AbortController();
		void fetchDocumentAuditFactsApi(effectiveSavedDocumentId, { signal: controller.signal })
			.then((facts) => {
				if (controller.signal.aborted) return;
				if (facts.kind !== "tax_deduction_certificate" || facts.status !== "issued") return;
				if (facts.taxXmlStatus === "ready") {
					setTaxXmlNotice(null);
					return;
				}
				if (facts.taxXmlStatus === "unavailable") {
					setTaxXmlNotice({
						status: "unavailable",
						warning:
							facts.taxXmlWarning?.trim() ||
							facts.blockers?.[0] ||
							facts.warnings?.[0] ||
							null,
					});
					return;
				}
				const hasSnapshot = Boolean(
					facts.taxXmlSnapshotSha256 || facts.taxXmlSourceSnapshotSha256,
				);
				if (facts.canExportFnsXml === false || !hasSnapshot) {
					setTaxXmlNotice({
						status: "unavailable",
						warning:
							facts.blockers?.[0] ||
							"Не найден архивный снимок XML ФНС — проверьте реквизиты клиники и плательщика и повторите выгрузку.",
					});
					return;
				}
				setTaxXmlNotice(null);
			})
			.catch((err: unknown) => {
				if (controller.signal.aborted) return;
				if (err instanceof DOMException && err.name === "AbortError") return;
				clientLogger.warn("[DocumentsStudioModal] Failed to hydrate tax XML audit facts", err, {
					module: "DocumentsStudioModal",
					documentId: effectiveSavedDocumentId,
				});
			});
		return () => controller.abort();
	}, [isOpen, effectiveSavedDocumentId, activePackage]);

	useEffect(() => {
		if (!isOpen || !resolvedSavedDocumentId) return;
		const controller = new AbortController();
		void fetchDocumentByIdApi(resolvedSavedDocumentId, { signal: controller.signal })
			.then((doc) => {
				if (controller.signal.aborted) return;
				const titleVal = doc.title;
				if (typeof titleVal === "string" && titleVal.trim()) {
					setLoadedDocumentTitle(titleVal.trim());
				}
				const contentVal = doc.renderedText ?? doc.content ?? doc.bodyText;
				if (typeof contentVal === "string" && contentVal.trim()) {
					setServerRenderedOverride(contentVal.trim());
				}
				if (doc.status === "signed" || doc.isSigned === true) {
					setHasSigned(true);
				}
			})
			.catch((err: unknown) => {
				if (controller.signal.aborted) return;
				if (err instanceof DOMException && err.name === "AbortError") return;
				clientLogger.warn("[DocumentsStudioModal] Failed to load saved document by id", err, {
					module: "DocumentsStudioModal",
					documentId: resolvedSavedDocumentId,
				});
			});
		return () => controller.abort();
	}, [isOpen, resolvedSavedDocumentId]);

	const {
		canvasRef,
		startDrawing,
		draw,
		stopDrawing,
		clearCanvas,
		getSignatureDataUrl,
	} = useCanvasSigner(() => setHasSigned(false));

	const effectivePatientId = patientContext?.id || directPatient?.id || directPatientId;
	const storeMatchedPatient = useAppStore((state) => {
		if (!effectivePatientId) return null;
		return (
			state.dashboard?.patients?.find((item) => item.id === effectivePatientId) ?? null
		);
	});
	const needsPatientHydration = Boolean(
		isOpen &&
		effectivePatientId &&
		!patientContext &&
		!directPatient &&
		!storeMatchedPatient,
	);
	const { data: fetchedPatient = null, isLoading: isFetchingPatient } = useQuery<Patient | null>({
		queryKey: ["documents-studio-patient", effectivePatientId],
		queryFn: ({ signal }) =>
			effectivePatientId ? fetchPatientRecordById(effectivePatientId, signal) : Promise.resolve(null),
		enabled: needsPatientHydration && typeof window !== "undefined",
		staleTime: 30_000,
		retry: 1,
	});
	const resolvedDirectPatient = directPatient ?? storeMatchedPatient ?? fetchedPatient;
	const savedPatientLocale =
		resolvePatientPreferredLocale(patientContext) ??
		resolvePatientPreferredLocale(resolvedDirectPatient);
	const {
		clinicDefaultLocale,
		patientPreferredLocale,
		patientDirection,
		currencyCode,
		patientCurrencyCode,
		setPatientPreferredLocale,
		tPatient,
		formatMoney,
	} = useClinicLocale();
	const userTouchedLocaleRef = useRef(false);

	useEffect(() => {
		userTouchedLocaleRef.current = false;
	}, [effectivePatientId]);

	useEffect(() => {
		if (userTouchedLocaleRef.current) return;
		const targetLocale = savedPatientLocale ?? clinicDefaultLocale;
		void setPatientPreferredLocale(targetLocale).catch((err: unknown) => {
			clientLogger.warn("[DocumentsStudioModal] Failed to hydrate patient preferredLocale:", err);
		});
	}, [
		effectivePatientId,
		savedPatientLocale,
		clinicDefaultLocale,
		setPatientPreferredLocale,
	]);

	const handleStudioLocaleChange = useCallback(() => {
		userTouchedLocaleRef.current = true;
	}, []);
	const { data: backendTaxReceipts = [] } = useTaxDeduction(isOpen, activePackage, effectivePatientId, taxYear);
	const { patientConsentsMap, recordConsentLocally } = usePatientConsents(isOpen, effectivePatientId);

	const currentConsentKey = useMemo<string>(() => {
		if (activePackage === "informed_consent") return activeConsentSubKind;
		return activePackage;
	}, [activePackage, activeConsentSubKind]);

	const existingConsent = patientConsentsMap[currentConsentKey] || patientConsentsMap[activePackage];

	const signedAtTimeStr = useMemo(() => {
		if (!existingConsent?.grantedAt) return null;
		return new Date(existingConsent.grantedAt).toLocaleTimeString("ru-RU", {
			timeZone: clinicTimezone,
			hour: "2-digit",
			minute: "2-digit",
		});
	}, [existingConsent, clinicTimezone]);

	const effectiveHasSigned = hasSigned || Boolean(existingConsent);
	const signedStatusLabel = signedAtTimeStr ? `Подписано пациентом в ${signedAtTimeStr}` : hasSigned ? "Подписано" : undefined;

	const {
		patient,
		currentDate,
		effectiveDoctorName,
		clinicRequisites,
		effectiveServices,
		totalAmountKopecks,
		taxReceiptItems,
		taxTotalAmountKopecks,
		taxCode01Kopecks,
		taxCode02Kopecks,
		legalContext,
		hasNoConfirmedPayments,
		renderedDocumentText,
	} = useDocumentsStudioModel({
		patientContext,
		directPatient: resolvedDirectPatient,
		directPatientId,
		directPatientName,
		directPatientBirthDate,
		directPatientInn,
		directDoctorName,
		directDoctorFullName,
		taxpayer,
		directPayerPassport,
		payments,
		services,
		clinicProfileDraft,
		directClinicName,
		directClinicInn,
		directClinicKpp,
		directClinicOgrn,
		directClinicTaxOfficeCode,
		directClinicAddress,
		directClinicLicenseNumber,
		diagnosisRu,
		anamnesisRu,
		epicrisisRu,
		activePackage,
		activeConsentSubKind,
		taxYear,
		allowPdnMessengerNotifications,
		allowClinicalPhotoBiometrics,
		backendTaxReceipts,
		isDemo,
		effectivePatientId,
	});

	const showToast = useCallback((msg: string, type: "success" | "error" | "info" = "info") => {
		setToastNotice(msg);
		setToastType(type);
		setTimeout(() => {
			setToastNotice(null);
			setToastType("info");
		}, 3200);
	}, []);

	const activePrintCurrency = patientCurrencyCode || currencyCode;
	const formattedPrimaryPrintTotal =
		patientPreferredLocale === "ru-RU" && activePrintCurrency === "RUB"
			? formatKopecksToRubles(
					activePackage === "tax_certificate" ? taxTotalAmountKopecks : totalAmountKopecks,
				)
			: formatMoney(
					activePackage === "tax_certificate" ? taxTotalAmountKopecks : totalAmountKopecks,
					{
						forPatient: true,
						currencyCode: activePrintCurrency,
					},
				);

	const {
		handlePrimarySignAndPrint,
		handleDownloadTxt,
		handleSendMessenger,
		handlePrintBlank,
		handleDownloadXml,
		handleDownloadXmlUtf8,
		handleDownloadNoMedopl,
		handlePaperConfirm,
	} = useDocumentStudioSignAndIssue({
		activePackage,
		activeConsentSubKind,
		currentConsentKey,
		isSignPadOpen,
		effectivePatientId,
		effectiveDoctorName,
		effectiveStaffRole: bridgedStaffRole,
		savedDocumentId: effectiveSavedDocumentId,
		onIssuedDocumentId: (docId) => {
			skipAuditHydrateDocIdRef.current = docId;
			setIssuedDocumentId(docId);
		},
		patient,
		clinicRequisites: {
			...clinicRequisites,
			...(directClinicLicenseDate ? { licenseDate: directClinicLicenseDate } : {}),
		},
		currentDate,
		taxYear,
		totalAmountKopecks,
		taxTotalAmountKopecks,
		taxCode01Kopecks,
		taxCode02Kopecks,
		taxReceiptItems,
		renderedDocumentText,
		legalContext,
		taxpayer,
		directPayerFullName,
		directPayerInn,
		directPayerBirthDate,
		directPayerPassport,
		directPayerRelationship,
		onSigned,
		onDocumentSigned,
		onConsentSigned,
		getSignatureDataUrl,
		recordConsentLocally,
		setHasSigned,
		showToast,
		onTaxXmlStatus: setTaxXmlNotice,
		patientLocale: patientPreferredLocale,
		patientDirection,
		translatePatient: tPatient,
		formattedTotalAmount: formattedPrimaryPrintTotal,
		allowPdnMessengerNotifications,
		allowClinicalPhotoBiometrics,
	});

	const handleOpenClinicSettings = useCallback(() => {
		const store = useAppStore.getState();
		store.setSettingsTab("clinic");
		store.setCurrentView("settings");
		navigateClinicHash({ view: "settings", subTab: "clinic", preserveParams: true });
		onClose();
	}, [onClose]);

	const hasMissingClinicRequisites =
		!clinicRequisites.name.trim() ||
		!clinicRequisites.inn.trim() ||
		!clinicRequisites.license.trim();

	if (!isOpen) return null;

	const stampBadgeElement = (
		<div
			data-testid="tax-certificate-stamp-badge"
			className="dente-tax-stamp-badge hidden sm:inline-flex shrink-0 whitespace-nowrap items-center px-2 py-0.5 rounded text-xs font-semibold bg-[var(--teal-soft)] text-[var(--primary-text)] border border-[var(--teal-border)]"
		>
			{effectiveHasSigned || (!hasNoConfirmedPayments && totalAmountKopecks > 0) ? "Подписано врачом" : "Черновик"}
		</div>
	);

	const totalDisplayAmountKopecks =
		activePackage === "tax_certificate"
			? taxTotalAmountKopecks
			: activePackage === "pdn_consent" || activePackage === "egisz_refusal"
				? 0
				: totalAmountKopecks;

	return (
		<div
			className="dente-docs-studio-backdrop"
			onClick={onClose}
			data-testid="documents-studio-modal-backdrop"
		>
			<div
				className={`dente-docs-studio-container rounded-t-[24px] overflow-x-clip ${activePackage === "tax_certificate" ? "fns-tax-certificate-modal" : ""} ${activePackage === "informed_consent" ? "consent-studio-modal" : ""}`}
				onClick={(e) => e.stopPropagation()}
				data-testid={
					activePackage === "informed_consent"
						? "consent-studio-modal"
						: activePackage === "tax_certificate"
							? "tax-deduction-modal fns-tax-certificate-modal"
							: "documents-studio-modal"
				}
				role="dialog"
				aria-modal="true"
				aria-labelledby="dente-docs-studio-title"
			>
				{/* Apple HIG Drag Handle для мобильных (36x5px) */}
				<div className="dente-mobile-drag-handle w-9 h-1.5 mx-auto" aria-hidden="true" />

				{/* Каноническая шапка: 1 строка <= 52px */}
				<DocumentsStudioHeader
					patientFullName={patient.fullName.trim() || "Пациент не выбран"}
					hasPatientSelected={Boolean(patient.fullName.trim())}
					isPatientLoading={needsPatientHydration && isFetchingPatient}
					patientId={effectivePatientId}
					savedPreferredLocale={savedPatientLocale}
					onLocaleChange={handleStudioLocaleChange}
					onDownloadTxt={handleDownloadTxt}
					onSendMessenger={handleSendMessenger}
					onClose={onClose}
					activePackage={activePackage}
					stampBadge={activePackage === "tax_certificate" ? stampBadgeElement : undefined}
				/>

				{/* Мобильный переключатель разделов (Apple HIG — ноль наложения А4 на подвал) */}
				<div className="dente-docs-mobile-tabs">
					<DenteSegmented
						value={mobileTab}
						onChange={setMobileTab}
						fullWidth
						size="sm"
						ariaLabel="Раздел студии документов"
						options={[
							{ value: "controls", label: "Пакет и подпись" },
							{ value: "preview", label: "Бланк А4" },
						]}
					/>
				</div>

				{/* Рабочее пространство: Пакеты слева, Лист А4 справа */}
				<div className="dente-docs-studio-body">
					{/* Боковая панель выбора пакета */}
					<aside className={`dente-docs-studio-sidebar ${mobileTab !== "controls" ? "dente-docs-mobile-hidden" : ""}`}>
						<DocumentsPackageSelector
							activePackage={activePackage}
							onSelectPackage={setActivePackage}
							activeConsentSubKind={activeConsentSubKind}
							onSelectConsentSubKind={setActiveConsentSubKind}
							taxYear={taxYear}
							onSelectTaxYear={setTaxYear}
							clinicTimezone={clinicTimezone}
							taxCode01Kopecks={taxCode01Kopecks}
							taxCode02Kopecks={taxCode02Kopecks}
							allowPdnMessengerNotifications={allowPdnMessengerNotifications}
							onTogglePdnMessengerNotifications={setAllowPdnMessengerNotifications}
							allowClinicalPhotoBiometrics={allowClinicalPhotoBiometrics}
							onToggleClinicalPhotoBiometrics={setAllowClinicalPhotoBiometrics}
						/>

						{/* Интерактивная подпись пальцем/стилусом и реквизиты клиники */}
						<ConsentSignersRow
							isSignPadOpen={isSignPadOpen}
							onToggleSignPad={() => setIsSignPadOpen(!isSignPadOpen)}
							hasSigned={effectiveHasSigned}
							signedStatusText={loadedDocumentTitle ? `${loadedDocumentTitle} · ${signedStatusLabel ?? "Готов"}` : signedStatusLabel}
							onClearCanvas={clearCanvas}
							canvasRef={canvasRef}
							onStartDrawing={startDrawing}
							onDraw={draw}
							onStopDrawing={stopDrawing}
							clinicName={clinicRequisites.name}
							clinicLicense={clinicRequisites.license}
							hasMissingClinicRequisites={hasMissingClinicRequisites}
							onOpenClinicSettings={handleOpenClinicSettings}
							doctorFullName={effectiveDoctorName}
							toastNotice={toastNotice}
							toastType={toastType}
							taxXmlNotice={activePackage === "tax_certificate" ? taxXmlNotice : null}
							onRetryTaxXml={handleDownloadXml}
							onDownloadTaxXmlUtf8={effectiveSavedDocumentId ? handleDownloadXmlUtf8 : undefined}
						/>

						{/* Подписание документа по SMS-коду */}
						<DocumentSmsSigningPanel
							patientId={effectivePatientId}
							initialPhone={patient.phone}
							documentId={resolvedSavedDocumentId}
							hasSigned={effectiveHasSigned}
							onVerified={(verifiedAtIso) => {
								setHasSigned(true);
								recordConsentLocally(currentConsentKey, verifiedAtIso);
							}}
							onNotify={showToast}
						/>

						{/* Серверный шаблон, справочник автополей и живой предпросмотр */}
						<DocumentTemplateLivePreviewPanel
							templateAlias={resolveServerTemplateAlias(activePackage, activeConsentSubKind)}
							patientId={effectivePatientId}
							onRenderedText={setServerRenderedOverride}
							onNotify={showToast}
						/>
					</aside>

					{/* Правая зона: Предпросмотр листа формата А4 */}
					<DocumentsA4Preview
						className={mobileTab !== "preview" ? "dente-docs-mobile-hidden" : ""}
						clinic={clinicRequisites}
						patient={patient}
						effectiveDoctorName={effectiveDoctorName}
						currentDate={currentDate}
						totalDisplayAmountKopecks={totalDisplayAmountKopecks}
						renderedDocumentText={serverRenderedOverride ?? renderedDocumentText}
						effectiveHasSigned={effectiveHasSigned}
						signedAtTimeStr={signedAtTimeStr}
						patientId={effectivePatientId}
						savedPreferredLocale={savedPatientLocale}
						onLocaleChange={handleStudioLocaleChange}
						activePackage={activePackage}
						clinicTimezone={clinicTimezone}
					/>
				</div>

				{/* Канонический подвал: Ровно 1 Primary CTA var(--primary) — Мандаты 8am, 8e & Apple HIG */}
				<DocumentsStudioFooter
					onPrimarySignAndPrint={handlePrimarySignAndPrint}
					onDownloadTxt={handleDownloadTxt}
					onSendMessenger={handleSendMessenger}
					onPrintBlank={handlePrintBlank}
					onConfirmPaper={handlePaperConfirm}
					onDownloadXml={handleDownloadXml}
					onDownloadNoMedopl={handleDownloadNoMedopl}
					hasSigned={effectiveHasSigned}
					activePackage={activePackage}
					onCancel={onClose}
				/>
			</div>
		</div>
	);
};

export const DocumentsStudioModal: React.FC<DocumentsStudioModalProps> = (props) => {
	if (!props.isOpen) return null;
	const directPatientObjId = readOptionalStringProp(props.directPatient, "id");
	const modalPatientKey = String(
		props.patientContext?.id ||
		props.patient?.id ||
		directPatientObjId ||
		props.directPatientId ||
		"no-patient",
	);
	return (
		<DenteQueryClientProvider>
			<DocumentsStudioModalContent key={modalPatientKey} {...props} />
		</DenteQueryClientProvider>
	);
};

// Canonical drop-in aliases guaranteeing zero disruption to all callers (Mandate 8e, 8aq)
export const ConsentStudioModal: React.FC<DocumentsStudioModalProps> = (props) => {
	return <DocumentsStudioModal {...props} initialTemplate={props.initialTemplate || "informed_consent"} />;
};

export const InformedConsentModal: React.FC<DocumentsStudioModalProps> = (props) => {
	return <DocumentsStudioModal {...props} initialTemplate={props.initialTemplate || "informed_consent"} />;
};

export const TaxDeductionCertificateModal: React.FC<DocumentsStudioModalProps> = (props) => {
	return <DocumentsStudioModal {...props} initialTemplate={props.initialTemplate || "tax_certificate"} />;
};

export const FnsTaxCertificateModal = TaxDeductionCertificateModal;

export default DocumentsStudioModal;
