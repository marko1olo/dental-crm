/**
 * Patient Personal Portal & SMS/OTP Cabinet Modal Coordinator
 * (LAYER 5: MASTER COORDINATOR & COMPONENT FACADE)
 *
 * Touch-First Mobile PWA cabinet complying with Mandates 8c, 8d, 8e, 8p, and THE HAMMER:
 * - Anti-Matryoshka architecture: Modal depth strictly 1, nested dialogs converted to bottom sheets.
 * - Multi-theme support (Light, Dark, OLED, Calm Teal).
 * - Full 63-FZ PEP & 323-FZ/152-FZ consent signing pipeline.
 */

import React, { useEffect, useRef } from "react";
import { AlertTriangle, LogOut, RefreshCw, X } from "lucide-react";
import { clientLogger } from "../../../../services/logging/clientLogger";
import { createPortalCardOrderApi, resolvePortalToken } from "../../../../services/portalApi.js";
import { type PatientInvoiceItem } from "../patientCabinetEngine.js";
import { TaxDeductionCertificateModal } from "../../../documents/DocumentsStudioModal";
import { MobileSelfCheckinModal, type SelfCheckinSomaticSubmission } from "../../selfCheckin/index";
import type {
	PatientCabinetSomaticAlert,
	PatientCabinetSomaticProfile,
} from "../engine/patientCabinetProfileTypes.js";
import { OverviewTab, InvoicesTab, DocumentsTab, FamilyTab } from "../tabs/index.js";
import {
	SbpPaymentSheet,
	ConsentSigningSheet,
	ReceptionQrSheet,
	CareMemoSheet,
	RescheduleSheet,
	BookingSheet,
} from "../sheets/index.js";
import { IosInstallGuideSheet, PushOptInBanner } from "../pwa/index.js";
import { DenteButton } from "../../../ui/DenteButton";
import "../patientCabinet.css";

import { usePatientCabinetModal } from "./usePatientCabinetModal.js";
import { PatientCabinetNavTabs, PatientCabinetMobileNav } from "./PatientCabinetNavTabs.js";
import { PatientCabinetAppointmentsTab } from "./PatientCabinetAppointmentsTab.js";
import { PatientCabinetTreatmentPlansTab } from "./PatientCabinetTreatmentPlansTab.js";
import { AlignerHomeCaptureWizard } from "../../../orthodontics/AlignerHomeCaptureWizard.js";
import type { PatientCabinetModalProps } from "./types.js";

export * from "./types.js";
export * from "./usePatientCabinetModal.js";
export * from "./PatientCabinetNavTabs.js";
export * from "./PatientCabinetAppointmentsTab.js";
export * from "./PatientCabinetTreatmentPlansTab.js";
export { mapServerPortalMeToCabinetData } from "../patientCabinetMapper.js";

export function mapSelfCheckinSomaticToCabinet(somaticProfile: SelfCheckinSomaticSubmission): {
	readonly somaticAlerts: readonly PatientCabinetSomaticAlert[] | undefined;
	readonly somaticRiskLevel: undefined;
	readonly somaticRiskProfile: PatientCabinetSomaticProfile | undefined;
} {
	const allergyDetails = somaticProfile.allergies.hasAllergies
		? somaticProfile.allergies.details.trim()
		: "";
	const chronicText = somaticProfile.chronicConditions.trim();
	const noteParts = [
		allergyDetails ? `Аллергии: ${allergyDetails}` : "",
		chronicText,
	].filter(Boolean);
	const customNotes = noteParts.length > 0 ? noteParts.join(" · ") : undefined;

	const alerts: PatientCabinetSomaticAlert[] = [];
	if (allergyDetails) {
		alerts.push({
			id: "selfcheckin-allergies",
			severity: "warning",
			title: "Аллергии на лекарства",
			message: allergyDetails,
			recommendedAction: "Врач учтёт эти сведения на приёме.",
			category: "allergies",
		});
	}
	if (chronicText) {
		alerts.push({
			id: "selfcheckin-chronic",
			severity: "info",
			title: "Хронические состояния",
			message: chronicText,
			recommendedAction: "Врач уточнит детали на приёме.",
			category: "chronic",
		});
	}

	return {
		somaticAlerts: alerts.length > 0 ? alerts : undefined,
		somaticRiskLevel: undefined,
		somaticRiskProfile: customNotes ? { customNotes } : undefined,
	};
}

export const PatientCabinetModal: React.FC<PatientCabinetModalProps> = (props) => {
	const { isOpen = true, onClose } = props;

	const {
		data,
		setData,
		isFetchingMe,
		fetchMeError,
		retryFetchMe,
		activeTab,
		setActiveTab,
		availableDoctors,
		isOnline,
		queuedBookingsCount,
		isSyncing,
		flushNow,
		activeSbpInvoice,
		setActiveSbpInvoice,
		activeSbpPayload,
		setActiveSbpPayload,
		isCheckingSbpStatus,
		setIsCheckingSbpStatus,
		sbpStatusMessage,
		setSbpStatusMessage,
		signingConsent,
		setSigningConsent,
		consentSignMode,
		setConsentSignMode,
		otpDigits,
		otpError,
		otpCountdown,
		pendingSignatureSvg,
		isReceptionQrOpen,
		setIsReceptionQrOpen,
		isCareMemoQrOpen,
		setIsCareMemoQrOpen,
		isPrintMemoPreviewOpen,
		setIsPrintMemoPreviewOpen,
		reschedulingApt,
		setReschedulingApt,
		isBookingOpen,
		setIsBookingOpen,
		isSelfCheckinOpen,
		setIsSelfCheckinOpen,
		isTaxModalOpen,
		setIsTaxModalOpen,
		selectedTaxYear,
		setSelectedTaxYear,
		showClinicalPlanDetail,
		setShowClinicalPlanDetail,
		cabinetToastMessage,
		handleShowCabinetToast,
		summary,
		healthIndex,
		dentalPassport,
		nextApptCountdown,
		taxDeduction,
		careMemo,
		taxDeductionPayments,
		handleStartSbpPayment,
		handleCheckSbpPaymentStatus,
		handleOpenBankApp,
		handleStartConsentSign,
		handleOtpDigitChange,
		handleResendOtp,
		handleConfirmConsentOtp,
		handleSignConsentInCabinet,
		handleRescheduleSubmit,
		handleBookingSubmit,
		handleDownloadTaxCertificate,
		handlePrintCareMemo,
		handlePayStageSbp,
		handleSendCareMemoWhatsApp,
		handleCancelAppointment,
		pwaPush,
		handlePortalLogout,
	} = usePatientCabinetModal(props);

	const bodyRef = useRef<HTMLElement | null>(null);

	useEffect(() => {
		if (bodyRef.current) {
			bodyRef.current.scrollTop = 0;
		}
	}, [activeTab]);

	if (!isOpen) return null;

	const resolvedClinicSlug = props.clinicSlug ?? pwaPush.clinicSlug ?? undefined;
	const resolvedPortalToken = resolvePortalToken(
		props.token,
		resolvedClinicSlug ?? data.organizationId,
		data.patientId,
	);

	const handleStartCardPayment = async (inv: PatientInvoiceItem) => {
		const token = resolvedPortalToken;
		if (!token) {
			handleShowCabinetToast("Для оплаты картой перейдите к быстрой оплате через СБП");
			handleStartSbpPayment(inv);
			return;
		}
		try {
			const payload = await createPortalCardOrderApi(inv.id, token);
			const formUrl = Reflect.get(payload, "formUrl");
			const message = Reflect.get(payload, "message");

			if (typeof formUrl === "string" && formUrl) {
				window.open(formUrl, "_blank", "noopener,noreferrer");
				handleShowCabinetToast(`Платёжная форма для счёта № ${inv.invoiceNumber} открыта`);
				return;
			}

			handleShowCabinetToast(
				(typeof message === "string" && message) ||
					"Онлайн-оплата картой временно недоступна — открыта оплата по СБП",
			);
			handleStartSbpPayment(inv);
		} catch (networkErr) {
			clientLogger.warn("[PatientCabinetModal] Card payment gateway error", networkErr);
			handleShowCabinetToast(
				networkErr instanceof Error
					? networkErr.message
					: "Ошибка соединения с платёжным шлюзом — доступна оплата по СБП",
			);
			handleStartSbpPayment(inv);
		}
	};

	const isChildModalOpen = isSelfCheckinOpen || isTaxModalOpen;
	const isAnySheetOpen =
		Boolean(activeSbpInvoice && activeSbpPayload) ||
		Boolean(signingConsent) ||
		isReceptionQrOpen ||
		isCareMemoQrOpen ||
		isPrintMemoPreviewOpen ||
		Boolean(reschedulingApt) ||
		isBookingOpen ||
		pwaPush.isGuideOpen;

	return (
		<>
			<div
				className="patient-cabinet-backdrop"
				onClick={onClose}
				role="dialog"
				aria-modal="true"
				style={isChildModalOpen || isAnySheetOpen ? { display: "none" } : undefined}
			>
				<div className="patient-cabinet-modal" onClick={(e) => e.stopPropagation()}>
				{/* Top Header HUD (Single patient identity & bonus counter) */}
				<header className="pc-header">
					<div className="pc-header-user">
						<div className="pc-avatar" aria-hidden="true">
							{(data.fullName || "П").slice(0, 1)}
						</div>
						<div className="min-w-0">
							<div className="pc-header-title-row">
								<h2 className="pc-header-title">
									{data.fullName || "Личный кабинет"}
								</h2>
								{data.loyaltyTierRu && (
									<span className="pc-badge-tier">{data.loyaltyTierRu}</span>
								)}
							</div>
							<p className="pc-header-subtitle">
								<span>{data.cardNumber ? `Карта № ${data.cardNumber}` : "Электронная карта"}</span>
								{data.curatingDoctor && data.curatingDoctor !== "Врач-куратор не назначен" && (
									<span className="max-md:hidden"> • {data.curatingDoctor}</span>
								)}
							</p>
						</div>
					</div>

					<div className="pc-header-right">
						<div className="pc-header-badges">
							{!isOnline && (
								<span
									className="pc-badge-bonus pc-badge-offline"
									title="Автономный режим (оффлайн)"
								>
									Оффлайн
								</span>
							)}
							{queuedBookingsCount > 0 && (
								<DenteButton
									variant="secondary"
									size="sm"
									className="pc-badge-bonus"
									onClick={() => void flushNow()}
									leftIcon={<RefreshCw className={`w-3.5 h-3.5 ${isSyncing ? "animate-spin" : ""}`} />}
									title="В очереди на синхронизацию"
								>
									В очереди: {queuedBookingsCount}
								</DenteButton>
							)}
							<span className="pc-badge-bonus whitespace-nowrap" data-testid="pc-header-bonus-badge">
								<span>
									{fetchMeError && !data.patientId ? "—" : data.loyaltyBonusBalance.toLocaleString("ru-RU")}
									<span className="hidden sm:inline"> личных</span> бонусов
								</span>
							</span>
						</div>

						{props.onLogout && (
							<DenteButton
								variant="ghost"
								size="sm"
								className="max-md:min-h-[44px] max-md:!px-2"
								leftIcon={<LogOut className="w-4 h-4 shrink-0" />}
								onClick={() => {
									void handlePortalLogout();
								}}
								aria-label="Выйти из кабинета"
								data-testid="pc-logout-btn"
							>
								<span className="hidden sm:inline">Выйти</span>
							</DenteButton>
						)}

						<DenteButton
							variant="ghost"
							size="sm"
							className="pc-close-btn !w-9 !h-9 max-md:!w-11 max-md:!h-11 !px-0"
							onClick={onClose}
							aria-label="Закрыть кабинет"
						>
							<X className="w-4 h-4" />
						</DenteButton>
					</div>
				</header>

				{/* Desktop & Tablet Segmented Navigation Bar */}
				<PatientCabinetNavTabs
					activeTab={activeTab}
					onSelectTab={setActiveTab}
					activePlansCount={summary.activePlansCount}
					unpaidInvoicesCount={summary.unpaidInvoicesCount}
					pendingConsentsCount={summary.pendingConsentsCount}
				/>

				{/* Main Tab Content Body */}
				<main className="pc-body" ref={bodyRef}>
					{isFetchingMe && !data.patientId ? (
						<div
							className="pc-loading-state"
							data-testid="pc-cabinet-loading"
							style={{
								padding: "48px 24px",
								textAlign: "center",
								display: "flex",
								flexDirection: "column",
								alignItems: "center",
								gap: "12px",
							}}
						>
							<RefreshCw
								size={32}
								style={{
									animation: "spin 1s linear infinite",
									color: "var(--pc-accent-text)",
								}}
							/>
							<p
								style={{
									fontSize: "0.875rem",
									fontWeight: 600,
									color: "var(--pc-text-muted)",
								}}
							>
								Загружаем личный кабинет
							</p>
						</div>
					) : fetchMeError && !data.patientId ? (
						<div
							className="pc-error-state rounded-xl border border-[var(--line)] bg-[var(--paper-soft)] p-6 my-4 text-center flex flex-col items-center gap-3"
							role="alert"
							data-testid="pc-cabinet-error"
						>
							<AlertTriangle className="w-7 h-7 text-[var(--danger)] shrink-0" />
							<div className="space-y-1">
								<p className="text-sm font-semibold text-[var(--ink)]">
									Не удалось загрузить данные личного кабинета
								</p>
								<p className="text-xs text-[var(--muted)]">{fetchMeError}</p>
							</div>
							<DenteButton
								variant="primary"
								size="md"
								onClick={retryFetchMe}
								leftIcon={<RefreshCw className="w-4 h-4 shrink-0" />}
								data-testid="pc-cabinet-retry-btn"
							>
								Повторить
							</DenteButton>
						</div>
					) : (
						<>
							{fetchMeError && (
								<div
									className="mb-3 rounded-xl border border-[var(--line)] bg-[var(--paper-soft)] px-4 py-3 flex items-center justify-between gap-3 flex-wrap"
									role="alert"
									data-testid="pc-cabinet-refresh-error"
								>
									<div className="flex items-center gap-2 text-xs text-[var(--ink)]">
										<AlertTriangle className="w-4 h-4 text-[var(--danger)] shrink-0" />
										<span>Не удалось обновить данные кабинета: {fetchMeError}</span>
									</div>
									<DenteButton
										variant="secondary"
										size="sm"
										onClick={retryFetchMe}
										leftIcon={<RefreshCw className="w-3.5 h-3.5 shrink-0" />}
										data-testid="pc-cabinet-retry-btn"
									>
										Повторить
									</DenteButton>
								</div>
							)}
							{activeTab === "overview" && (
								<OverviewTab
									data={data}
									summary={summary}
									healthIndex={healthIndex}
									nextApptCountdown={nextApptCountdown}
									onOpenTab={setActiveTab}
									onOpenReceptionQr={() => setIsReceptionQrOpen(true)}
									onOpenCareMemo={() => setIsCareMemoQrOpen(true)}
									onOpenSbpForInvoice={handleStartSbpPayment}
									onOpenSelfCheckin={() => setIsSelfCheckinOpen(true)}
									onOpenBooking={() => setIsBookingOpen(true)}
									onOpenReschedule={() =>
										setReschedulingApt(summary.nextAppointment || data.appointments[0] || null)
									}
									pwaSlot={
										<PushOptInBanner
											clinicName={pwaPush.clinicName}
											appInfo={pwaPush.appInfo}
											env={pwaPush.env}
											isSubscribed={pwaPush.isSubscribed}
											isBusy={pwaPush.isBusy}
											isDismissed={pwaPush.isDismissed}
											statusError={pwaPush.statusError}
											onEnablePush={() => {
												void pwaPush.enablePush();
											}}
											onDisablePush={() => {
												void pwaPush.disablePush();
											}}
											onOpenInstallGuide={pwaPush.openGuide}
											onDismiss={pwaPush.dismissBanner}
										/>
									}
								/>
							)}

							{activeTab === "appointments" && (
								<PatientCabinetAppointmentsTab
									data={data}
									onOpenReceptionQr={() => setIsReceptionQrOpen(true)}
									onOpenSelfCheckin={() => setIsSelfCheckinOpen(true)}
									onOpenReschedule={(apt) => setReschedulingApt(apt)}
									onOpenBooking={() => setIsBookingOpen(true)}
									onCancelAppointment={handleCancelAppointment}
									onShowToast={handleShowCabinetToast}
								/>
							)}

							{(activeTab === "plans" ||
								activeTab === "passport" ||
								activeTab === "treatment_plan" ||
								activeTab === "treatmentPlans") && (
								<>
									<PatientCabinetTreatmentPlansTab
										data={data}
										dentalPassport={dentalPassport}
										summary={summary}
										onPayStageWithSbp={handlePayStageSbp}
										onBookAppointment={() => setActiveTab("appointments")}
										onApproveTreatmentPlan={(updatedPlan) => {
											setData((prev) => ({
												...prev,
												treatmentPlans: prev.treatmentPlans.map((p) =>
													p.id === updatedPlan.id ? updatedPlan : p,
												),
											}));
											handleShowCabinetToast("План лечения согласован");
										}}
										onShowToast={handleShowCabinetToast}
										onOpenClinicalScans={() => setShowClinicalPlanDetail((prev) => !prev)}
										isClinicalScansOpen={showClinicalPlanDetail}
										onCloseClinicalScans={() => setShowClinicalPlanDetail(false)}
									/>
									<div className="mt-4">
										<AlignerHomeCaptureWizard
											portalToken={resolvedPortalToken ?? undefined}
											clinicSlug={resolvedClinicSlug}
										/>
									</div>
								</>
							)}

							{activeTab === "invoices" && (
								<InvoicesTab
									data={data}
									onOpenSbpForInvoice={handleStartSbpPayment}
									onOpenCardPayment={(inv) => {
										void handleStartCardPayment(inv);
									}}
									onShowToast={handleShowCabinetToast}
								/>
							)}

							{(activeTab === "documents" || activeTab === "care") && (
								<DocumentsTab
									data={data}
									selectedTaxYear={selectedTaxYear}
									onSelectTaxYear={setSelectedTaxYear}
									taxDeductionCalc={taxDeduction}
									onStartConsentSigning={(consent) => handleStartConsentSign(consent, "sms_otp")}
									onOpenTaxCertificateSheet={() => setIsTaxModalOpen(true)}
									onDownloadTaxCertificateDirect={handleDownloadTaxCertificate}
									onShowToast={handleShowCabinetToast}
								/>
							)}

							{activeTab === "family" && (
								<FamilyTab
									data={data}
									onOpenBookingForMember={(member) => {
										setIsBookingOpen(true);
										handleShowCabinetToast(`Онлайн-запись для: ${member.fullName}`);
									}}
									onOpenBooking={() => setIsBookingOpen(true)}
									onShowToast={handleShowCabinetToast}
								/>
							)}
						</>
					)}
				</main>

				{/* Mobile PWA Bottom Navigation Bar (390px) */}
				<PatientCabinetMobileNav activeTab={activeTab} onSelectTab={setActiveTab} />
				</div>
			</div>

			{/* Detached Sheets (True Modal Depth = 1: parent backdrop hidden while sheet is open) */}
			<SbpPaymentSheet
					isOpen={Boolean(activeSbpInvoice && activeSbpPayload)}
					onClose={() => {
						setActiveSbpInvoice(null);
						setActiveSbpPayload(null);
						setSbpStatusMessage(null);
						setIsCheckingSbpStatus(false);
					}}
					sbpPayload={activeSbpPayload}
					invoice={activeSbpInvoice}
					isCheckingStatus={isCheckingSbpStatus}
					statusMessage={sbpStatusMessage}
					onCheckStatus={handleCheckSbpPaymentStatus}
					onOpenBankApp={handleOpenBankApp}
				/>

				<ConsentSigningSheet
					isOpen={Boolean(signingConsent)}
					onClose={() => setSigningConsent(null)}
					consent={signingConsent}
					phone={data.phone}
					patientName={data.fullName}
					consentSignMode={consentSignMode}
					onSetConsentSignMode={setConsentSignMode}
					otpDigits={otpDigits}
					onOtpDigitChange={handleOtpDigitChange}
					otpError={otpError}
					otpCountdown={otpCountdown}
					onResendOtp={handleResendOtp}
					onConfirmOtp={handleConfirmConsentOtp}
					onSignCabinetPep={handleSignConsentInCabinet}
					hasAttachedSignature={Boolean(pendingSignatureSvg)}
				/>

				<ReceptionQrSheet
					data-testid="reception-qr-modal"
					isOpen={isReceptionQrOpen}
					onClose={() => setIsReceptionQrOpen(false)}
					data={data}
					nextAppointment={summary.nextAppointment || null}
				/>

				<CareMemoSheet
					isOpen={isCareMemoQrOpen || isPrintMemoPreviewOpen}
					mode={isPrintMemoPreviewOpen ? "print" : "qr"}
					onClose={() => {
						setIsCareMemoQrOpen(false);
						setIsPrintMemoPreviewOpen(false);
					}}
					careMemo={careMemo}
					onSendWhatsApp={handleSendCareMemoWhatsApp}
					onPrint={handlePrintCareMemo}
				/>

				<RescheduleSheet
					key={reschedulingApt?.id}
					isOpen={Boolean(reschedulingApt)}
					onClose={() => setReschedulingApt(null)}
					appointment={reschedulingApt || null}
					onSubmit={handleRescheduleSubmit}
				/>

				<BookingSheet
					isOpen={isBookingOpen}
					onClose={() => setIsBookingOpen(false)}
					data={data}
					doctors={availableDoctors}
					onSubmit={handleBookingSubmit}
				/>

				<IosInstallGuideSheet
					isOpen={pwaPush.isGuideOpen}
					onClose={pwaPush.closeGuide}
					clinicName={pwaPush.clinicName}
					iconUrl={pwaPush.appInfo?.icon180Url}
					isStandalone={pwaPush.env.isStandalone}
					steps={pwaPush.appInfo?.iosInstallSteps}
					onEnableNotifications={() => {
						void pwaPush.enablePush();
					}}
					isBusy={pwaPush.isBusy}
				/>

			{/* Non-blocking toast notification banner (Mandate 8e) */}
			{cabinetToastMessage && (
				<div
					className="pc-toast-banner"
					role="status"
				>
					{cabinetToastMessage}
				</div>
			)}

			{isSelfCheckinOpen && (
				<MobileSelfCheckinModal
					isOpen={isSelfCheckinOpen}
					onClose={() => setIsSelfCheckinOpen(false)}
					patientId={data.patientId}
					initialPhone={data.phone}
					patientName={data.fullName}
					doctorName={data.curatingDoctor}
					onCheckinSuccess={({ somaticProfile }) => {
						setIsSelfCheckinOpen(false);
						const mapped = mapSelfCheckinSomaticToCabinet(somaticProfile);
						setData((prev) => ({
							...prev,
							somaticAlerts: mapped.somaticAlerts,
							somaticRiskLevel: mapped.somaticRiskLevel,
							somaticRiskProfile: mapped.somaticRiskProfile,
						}));
					}}
				/>
			)}

			{isTaxModalOpen && (
				<TaxDeductionCertificateModal
					isOpen={isTaxModalOpen}
					onClose={() => setIsTaxModalOpen(false)}
					patientName={data.fullName}
					patientBirthDate={data.birthDate}
					patientInn={data.inn}
					payments={taxDeductionPayments}
					selectedYear={selectedTaxYear}
					clinicName={data.clinicInfo?.legalName || data.clinicInfo?.nameRu || ""}
					clinicInn={data.clinicInfo?.inn || ""}
				/>
			)}
		</>
	);
};

export default PatientCabinetModal;
