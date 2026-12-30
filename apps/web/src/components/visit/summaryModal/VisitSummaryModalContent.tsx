import {
	CheckCircle2,
	ChevronDown,
	ChevronUp,
	Clock,
	CreditCard,
	FileText,
	Lock,
	Pill,
	Printer,
	Scan,
	ShieldCheck,
	Sparkles,
	Stethoscope,
	User,
} from "lucide-react";
import type React from "react";
import { formatInClinicTz } from "@dental/shared/time/clinicTime";
import { useEffectiveClinicTimezone } from "../../../lib/effectiveClinicTimezone";
import {
	type RadiologySnapshotItem,
	VisitSummaryRadiologyGallery,
	RadiologyZoomLightbox,
} from "../VisitSummaryRadiologyGallery";
import { VisitSummaryDiarySections } from "../VisitSummaryDiarySections";
import { VisitFollowUpSection } from "./VisitFollowUpSection";
import { VisitRecommendationsSection } from "./VisitRecommendationsSection";
import { VisitBillingSummarySection } from "./VisitBillingSummarySection";
import { DenteButton, ResponsiveModalSurface } from "../../ui";
import type { VisitSummaryModalProps } from "./types";
import type { VisitSummaryModalState } from "./useVisitSummaryModalState";

export interface VisitSummaryModalContentProps {
	props: VisitSummaryModalProps;
	state: VisitSummaryModalState;
}

export const VisitSummaryModalContent: React.FC<VisitSummaryModalContentProps> = ({
	props,
	state,
}) => {
	const {
		onClose,
		patient,
		isLocked,
		lockedAt,
		diaryHash,
		hasCryptoSignature,
		diary,
		radiologySnapshots = [],
		onOpenProtocolGenerator,
		onOpenPrescription,
		onOpenRadiologyReferral,
		onOpenEgiszExport,
		onPrint,
	} = props;

	const {
		patientName,
		patientBirth,
		patientCard,
		patientPassport,
		patientOms,
		patientSnils,
		doctorSpecialty,
		synthesizedDiaryPreview,
		abnormalTeeth,
		isVisitPaid,
		paidTenderMethod,
		paidAmountRub,
		effectiveTotalDueRub,
		effectiveDepositRub,
		isDocsDropupOpen,
		setIsDocsDropupOpen,
		docsDropupRef,
		isCompleting,
		handleScheduleNextStage,
		handleOpenPaymentModal,
		handleCompleteVisitAction,
		setIsMemoModalOpen,
		zoomImage,
		setZoomImage,
		consumablesReconciliation,
		handleAddAllUnbilledToBill,
		canUseChairsidePos,
	} = state;

	const doctorName = props.doctorName;
	const effectiveClinicTimezone = useEffectiveClinicTimezone(props.clinicTimezone);
	const hasPayableTotal = effectiveTotalDueRub > 0;
	const primaryCompleteLabel = isCompleting
		? "Завершаем приём"
		: !hasPayableTotal || isVisitPaid
			? "Завершить приём"
			: canUseChairsidePos
				? "Завершить приём и чек"
				: "Завершить и отправить на кассу";
	const primaryCompleteTitle =
		!hasPayableTotal || isVisitPaid
			? "Завершить приём и закрыть карту"
			: canUseChairsidePos
				? "Завершить приём и сформировать чек"
				: "Завершить приём и передать счёт на ресепшен";

	return (
		<>
			<ResponsiveModalSurface
				open={true}
				onClose={onClose}
				size="xl"
				mobilePresentation="fullscreen-sheet"
				testId="visit-summary-modal"
				title="Клиническая сводка приёма"
				subtitle={`${patientName}${patientCard ? ` · Карта № ${patientCard}` : ""}`}
				headerActions={
					isLocked ? (
						<span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-xs font-semibold bg-[var(--teal-surface)] text-[var(--primary-text)] border border-[var(--teal-border)]">
							<Lock className="w-3 h-3 shrink-0" />
							<span>Подписано в карте</span>
						</span>
					) : (
						<span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-xs font-semibold bg-[var(--amber-soft,rgba(217,119,6,0.12))] text-[var(--amber,#b45309)] border border-[var(--amber,#b45309)]">
							<Clock className="w-3 h-3 shrink-0" />
							<span>Черновик</span>
						</span>
					)
				}
				footer={
					<div className="w-full flex flex-col sm:flex-row sm:flex-wrap sm:items-center sm:justify-between gap-2 sm:gap-3 no-print">
						<div className="order-2 sm:order-1 flex items-center gap-2 sm:gap-3">
							<DenteButton
								type="button"
								variant="secondary"
								onClick={onClose}
								className="max-md:min-h-[44px] max-sm:flex-1 text-[var(--muted)] hover:text-[var(--ink)] font-semibold"
							>
								Отмена
							</DenteButton>
							{/* Dropup Menu: Документы и справки */}
							<div className="relative max-sm:flex-1" ref={docsDropupRef}>
								<DenteButton
									type="button"
									variant="secondary"
									onClick={() => setIsDocsDropupOpen((prev) => !prev)}
									className="max-md:min-h-[44px] max-sm:w-full whitespace-nowrap"
									data-testid="summary-docs-dropup-btn"
									aria-haspopup="true"
									aria-expanded={isDocsDropupOpen}
									title="Сопутствующие документы и справки"
									leftIcon={<FileText className="w-4 h-4 text-[var(--muted)] shrink-0" />}
									rightIcon={isDocsDropupOpen ? <ChevronUp className="w-4 h-4 shrink-0" /> : <ChevronDown className="w-4 h-4 shrink-0" />}
								>
									<span className="sm:hidden">Документы</span>
									<span className="hidden sm:inline">Документы и справки</span>
								</DenteButton>

								{isDocsDropupOpen && (
									<div
										className="absolute right-0 sm:left-0 sm:right-auto bottom-full mb-2 z-50 flex flex-col p-1.5 rounded-xl border border-[var(--line)] bg-[var(--paper)] shadow-2xl min-w-[260px] max-w-[calc(100vw-32px)] animate-in fade-in slide-in-from-bottom-2 duration-150"
										data-testid="summary-docs-dropup-menu"
									>
										<div className="px-3 py-1.5 text-[11px] font-bold text-[var(--muted)] border-b border-[var(--line)]">
											Документы и направления
										</div>
										<DenteButton
											type="button"
											variant="ghost"
											size="sm"
											onClick={() => {
												setIsDocsDropupOpen(false);
												if (onOpenProtocolGenerator) {
													onClose();
													onOpenProtocolGenerator();
												} else {
													state.setIsProtocolGeneratorOpen(true);
												}
											}}
											className="justify-start px-3 py-2 text-xs font-semibold"
											data-testid="summary-open-protocol-generator-btn"
											leftIcon={<Sparkles className="w-4 h-4 text-[var(--teal-text)] shrink-0" />}
										>
											<span>Дневник приёма (по диагнозу)</span>
										</DenteButton>
										{onOpenPrescription ? (
											<DenteButton
												type="button"
												variant="ghost"
												size="sm"
												onClick={() => {
													setIsDocsDropupOpen(false);
													onClose();
													onOpenPrescription();
												}}
												className="justify-start px-3 py-2 text-xs font-semibold"
												data-testid="summary-prescription-btn"
												leftIcon={<Pill className="w-4 h-4 text-blue-500 shrink-0" />}
											>
												<span>Рецепт на лекарства</span>
											</DenteButton>
										) : null}
										{onOpenRadiologyReferral ? (
											<DenteButton
												type="button"
												variant="ghost"
												size="sm"
												onClick={() => {
													setIsDocsDropupOpen(false);
													onClose();
													onOpenRadiologyReferral();
												}}
												className="justify-start px-3 py-2 text-xs font-semibold"
												data-testid="summary-radiology-btn"
												leftIcon={<Scan className="w-4 h-4 text-[var(--teal-text)] shrink-0" />}
											>
												<span>Направление на снимок (КЛКТ/ОПТГ)</span>
											</DenteButton>
										) : null}
										<DenteButton
											type="button"
											variant="ghost"
											size="sm"
											onClick={() => {
												setIsDocsDropupOpen(false);
												setIsMemoModalOpen(true);
											}}
											className="justify-start px-3 py-2 text-xs font-semibold"
											data-testid="summary-print-memo-btn"
											leftIcon={<FileText className="w-4 h-4 text-indigo-500 shrink-0" />}
										>
											<span>Памятка пациенту</span>
										</DenteButton>
										{onOpenEgiszExport ? (
											<DenteButton
												type="button"
												variant="ghost"
												size="sm"
												onClick={() => {
													setIsDocsDropupOpen(false);
													onClose();
													onOpenEgiszExport();
												}}
												className="justify-start px-3 py-2 text-xs font-semibold"
												data-testid="summary-egisz-btn"
												leftIcon={<ShieldCheck className="w-4 h-4 text-emerald-500 shrink-0" />}
											>
												<span>Электронная карта (Госуслуги)</span>
											</DenteButton>
										) : null}

										{/* Quick Chairside POS inside Dropup — строго при наличии прав кассы (8n) и сумме > 0 */}
										{canUseChairsidePos && !isVisitPaid && hasPayableTotal ? (
											<DenteButton
												type="button"
												variant="ghost"
												size="sm"
												onClick={() => {
													setIsDocsDropupOpen(false);
													handleOpenPaymentModal("sbp_qr");
												}}
												className="justify-start px-3 py-2 text-xs font-semibold text-[var(--teal-text)] hover:bg-[var(--teal-surface)] rounded-t-none border-t border-[var(--line)]"
												data-testid="summary-quick-pay-btn"
												title="Оплатить приём в кресле"
												leftIcon={<CreditCard className="w-4 h-4 text-[var(--teal-text)] shrink-0" />}
											>
												<span>Оплата приёма ({effectiveTotalDueRub.toLocaleString("ru-RU")} ₽)</span>
											</DenteButton>
										) : isVisitPaid ? (
											<div
												className="flex items-center gap-2 px-3 py-2 text-xs font-bold text-emerald-600 border-t border-[var(--line)]"
												data-testid="summary-paid-indicator"
											>
												<CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
												<span>Оплачено ({paidAmountRub || effectiveTotalDueRub} ₽)</span>
											</div>
										) : null}
									</div>
								)}
							</div>
						</div>
						<div className="order-1 sm:order-2 flex flex-col sm:flex-row sm:flex-wrap sm:items-center gap-2 sm:gap-3">
							{/* Secondary CTA: Печать медицинской карты */}
							<DenteButton
								type="button"
								variant="secondary"
								onClick={() => {
									if (onPrint) {
										onClose();
										onPrint();
									} else {
										window.print();
									}
								}}
								className="hidden sm:inline-flex whitespace-nowrap shrink-0"
								data-testid="summary-print-btn"
								title="Печать медицинской карты приёма"
								aria-label="Печать медицинской карты приёма"
								leftIcon={<Printer className="w-4 h-4 text-[var(--muted)] shrink-0" />}
							>
								<span>Печать медицинской карты</span>
							</DenteButton>

							{/* Primary CTA: Завершить приём (никогда не disabled по Мандату 8e) */}
							<DenteButton
								type="button"
								variant="primary"
								onClick={handleCompleteVisitAction}
								loading={isCompleting}
								className="max-sm:w-full max-sm:min-h-[48px] sm:min-w-[190px] whitespace-nowrap shrink-0"
								data-testid="summary-complete-visit-btn"
								title={primaryCompleteTitle}
								leftIcon={!isCompleting ? <CheckCircle2 className="w-4 h-4 stroke-[2.5] shrink-0" /> : undefined}
							>
								<span>{primaryCompleteLabel}</span>
							</DenteButton>
						</div>
					</div>
				}
			>
				<div className="space-y-6">
					{/* Status Line & Autosave Status */}
					<VisitFollowUpSection onScheduleNextStage={handleScheduleNextStage} />

					{/* Patient & Doctor Meta Grid */}
					<div className="grid grid-cols-1 sm:grid-cols-2 gap-3 p-4 rounded-xl border border-[var(--line)] bg-[var(--paper-soft)] text-xs">
						<div className="space-y-1">
							<div className="flex items-center gap-1.5 text-[var(--muted)] font-medium">
								<User className="w-3.5 h-3.5 text-[var(--teal-text)]" /> Пациент:
							</div>
							<div className="font-semibold text-sm text-[var(--ink)]">
								{patientName}
							</div>
							<div className="grid grid-cols-1 gap-1 text-[var(--muted)] pt-0.5">
								{patientBirth ? (
									<div>
										<span className="font-medium text-[var(--ink)]">Дата рождения:</span> {patientBirth}
									</div>
								) : null}
								{patientCard ? (
									<div>
										<span className="font-medium text-[var(--ink)]">№ медкарты:</span> {patientCard}
									</div>
								) : null}
								{patientPassport ? (
									<div>
										<span className="font-medium text-[var(--ink)]">Паспорт:</span> {patientPassport}
									</div>
								) : null}
								{patientOms ? (
									<div>
										<span className="font-medium text-[var(--ink)]">Полис ОМС/ДМС:</span> {patientOms}
									</div>
								) : null}
								{patientSnils ? (
									<div>
										<span className="font-medium text-[var(--ink)]">СНИЛС:</span> {patientSnils}
									</div>
								) : null}
							</div>
						</div>
						<div className="space-y-1">
							<div className="flex items-center gap-1.5 text-[var(--muted)] font-medium">
								<Stethoscope className="w-3.5 h-3.5 text-[var(--teal-text)]" /> Лечащий врач:
							</div>
							<div className="font-semibold text-sm text-[var(--ink)]">
								{doctorName || "—"}
							</div>
							{doctorSpecialty ? (
								<div className="text-[var(--muted)]">
									Специальность: {doctorSpecialty}
								</div>
							) : null}
						</div>
					</div>

					{/* Recommendations, Protocols & Tooth Chart Abnormalities */}
					<VisitRecommendationsSection
						diary={diary}
						abnormalTeeth={abnormalTeeth}
						onScheduleNextStage={handleScheduleNextStage}
						onOpenProtocolGenerator={() => {
							if (onOpenProtocolGenerator) {
								onClose();
								onOpenProtocolGenerator();
							} else {
								state.setIsProtocolGeneratorOpen(true);
							}
						}}
						onOpenMemoModal={() => setIsMemoModalOpen(true)}
					/>

					{/* Chairside POS Checkout & Quick Payment in Chair (8n role-isolated) */}
					<VisitBillingSummarySection
						isVisitPaid={isVisitPaid}
						paidTenderMethod={paidTenderMethod}
						paidAmountRub={paidAmountRub}
						effectiveTotalDueRub={effectiveTotalDueRub}
						effectiveDepositRub={effectiveDepositRub}
						onOpenPaymentModal={handleOpenPaymentModal}
						consumablesReconciliation={consumablesReconciliation}
						onAddAllUnbilledToBill={handleAddAllUnbilledToBill}
						canUseChairsidePos={canUseChairsidePos}
					/>

					{/* Разделы дневника приёма медицинской карты */}
					<VisitSummaryDiarySections
						diary={diary}
						synthesizedDiaryPreview={synthesizedDiaryPreview}
					/>

					{/* Radiology & 3D Visiograph Snapshots */}
					<VisitSummaryRadiologyGallery
						radiologySnapshots={radiologySnapshots}
						clinicTimezone={effectiveClinicTimezone}
						onZoomImage={setZoomImage}
					/>

					{/* Legal Status Stamp */}
					{isLocked && diaryHash ? (
						<div className="flex items-center gap-3 p-4 rounded-xl border border-[var(--teal-border)] bg-[var(--teal-surface)] text-xs text-[var(--ink)]">
							<ShieldCheck className="w-6 h-6 text-[var(--teal-text)] shrink-0" />
							<div>
								<div className="font-bold text-sm text-[var(--primary-text)]">
									{hasCryptoSignature
										? "Документ заверен квалифицированной ЭЦП (УКЭП)"
										: "Дневник заверен (контрольная сумма SHA-256)"}
								</div>
								<div className="text-[var(--muted)] font-mono">
									SHA-256: {diaryHash}
								</div>
								{lockedAt ? (
									<div className="text-[var(--muted)]">
										Подписано:{" "}
										{formatInClinicTz(
											lockedAt,
											effectiveClinicTimezone,
											"DD.MM.YYYY HH:mm",
										)}
									</div>
								) : null}
							</div>
						</div>
					) : null}
				</div>
			</ResponsiveModalSurface>

			{/* Zoom Lightbox In-Modal Overlay */}
			<RadiologyZoomLightbox
				zoomImage={zoomImage}
				onClose={() => setZoomImage(null)}
			/>
		</>
	);
};
