/**
 * DENTE Dental CRM — Leads Kanban Convert Modal
 * Mandate 8s (SSOT Componentization), Mandate 8e & 8n (Solo Doctor Autonomy & Deduplication)
 * Mandate 8x & 8ap (Human Clinical Terminology: Zero Soviet Law Ciphers)
 * Mandate 8b (Sweet Spot 200–300 lines)
 */

import { User } from "lucide-react";
import React, { useCallback, useEffect, useId, useRef, useState } from "react";
import { LeadConvertAppointmentFields } from "./leadConvertModules/LeadConvertAppointmentFields";
import { LeadConvertAttributionCard } from "./leadConvertModules/LeadConvertAttributionCard";
import { LeadConvertConsentSection } from "./leadConvertModules/LeadConvertConsentSection";
import type {
	LeadConvertModalProps,
	LeadConvertMode,
	LeadConvertSubmitOptions,
} from "./leadConvertModules/leadConvertTypes";
import { DenteButton } from "../ui/DenteButton";
import { DenteSegmented } from "../ui/DenteSegmented";
import { ResponsiveModalSurface } from "../ui/ResponsiveModalSurface";

export type {
	LeadConvertModalProps,
	LeadConvertMode,
	LeadConvertSubmitOptions,
};

export const LeadConvertModal: React.FC<LeadConvertModalProps> = ({
	isOpen,
	onClose,
	onSubmit,
	staff,
	chairs,
	effectiveStaff,
	effectiveChairs,
	selectedDoctorId,
	setSelectedDoctorId,
	selectedChairId,
	setSelectedChairId,
	appointmentDate,
	setAppointmentDate,
	appointmentTime,
	setAppointmentTime,
	isBooking,
	lead = null,
	consentMedical: controlledConsentMedical,
	setConsentMedical: controlledSetConsentMedical,
	consentMarketing: controlledConsentMarketing,
	setConsentMarketing: controlledSetConsentMarketing,
	cardBg: _cardBg = "var(--paper)",
	colBg = "var(--paper-soft)",
	borderColor = "var(--line)",
}) => {
	const formId = useId();
	const [mode, setMode] = useState<LeadConvertMode>("patient_and_appointment");
	const [localConsentMedical, setLocalConsentMedical] = useState(false);
	const [localConsentMarketing, setLocalConsentMarketing] = useState(false);
	const [reason, setReason] = useState("");
	const [comment, setComment] = useState("");
	const inFlightRef = useRef(false);
	const isBookingRef = useRef(isBooking);
	isBookingRef.current = isBooking;
	const inFlightResetTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

	const clearInFlightResetTimer = useCallback(() => {
		if (inFlightResetTimerRef.current !== null) {
			clearTimeout(inFlightResetTimerRef.current);
			inFlightResetTimerRef.current = null;
		}
	}, []);

	const resetDraft = useCallback(() => {
		clearInFlightResetTimer();
		setMode("patient_and_appointment");
		setLocalConsentMedical(false);
		setLocalConsentMarketing(false);
		setReason("");
		setComment("");
		inFlightRef.current = false;
	}, [clearInFlightResetTimer]);

	const handleClose = useCallback(() => {
		resetDraft();
		onClose();
	}, [resetDraft, onClose]);

	useEffect(() => {
		if (!isOpen) {
			resetDraft();
		}
	}, [isOpen, resetDraft]);

	useEffect(() => {
		return () => {
			clearInFlightResetTimer();
		};
	}, [clearInFlightResetTimer]);

	useEffect(() => {
		if (!isBooking) {
			inFlightRef.current = false;
		}
	}, [isBooking]);

	useEffect(() => {
		if (isOpen && lead) {
			const tagReason = Array.isArray(lead.clinicalTags) && lead.clinicalTags.length > 0
				? lead.clinicalTags.join(", ")
				: "";
			setReason(tagReason);
			setComment(lead.notes || "");

			const firstDoctor = effectiveStaff[0];
			if (!selectedDoctorId && firstDoctor) {
				setSelectedDoctorId(firstDoctor.id);
			}
			const firstChair = effectiveChairs[0];
			if (!selectedChairId && firstChair) {
				setSelectedChairId(firstChair.id);
			}
		}
	}, [isOpen, lead, effectiveStaff, effectiveChairs, selectedDoctorId, selectedChairId, setSelectedDoctorId, setSelectedChairId]);

	const consentMedical = controlledConsentMedical !== undefined ? controlledConsentMedical : localConsentMedical;
	const setConsentMedical = controlledSetConsentMedical || setLocalConsentMedical;
	const consentMarketing = controlledConsentMarketing !== undefined ? controlledConsentMarketing : localConsentMarketing;
	const setConsentMarketing = controlledSetConsentMarketing || setLocalConsentMarketing;

	const handleFormSubmit = (e: React.FormEvent) => {
		e.preventDefault();
		if (isBooking || inFlightRef.current) return;
		inFlightRef.current = true;
		onSubmit(e, {
			mode,
			consentMedical,
			consentMarketing,
			reason: mode === "patient_and_appointment" ? reason.trim() || undefined : undefined,
			comment: comment.trim() || undefined,
		});
		clearInFlightResetTimer();
		inFlightResetTimerRef.current = setTimeout(() => {
			inFlightResetTimerRef.current = null;
			if (!isBookingRef.current) {
				inFlightRef.current = false;
			}
		}, 0);
	};

	const submitTitle = isBooking
		? "Сохраняем"
		: mode === "patient_only"
			? "Создать карту пациента"
			: lead?.existingPatient
				? "Подтвердить запись на приём"
				: "Подтвердить запись и создать карту";

	const modalTitle = lead?.existingPatient ? "Запись постоянного пациента" : "Записать пациента";

	const inputStyle: React.CSSProperties = {
		padding: "5px 8px",
		borderRadius: 6,
		border: `1px solid ${borderColor}`,
		background: colBg,
		color: "var(--ink)",
		fontSize: 12.5,
		outline: "none",
	};

	return (
		<ResponsiveModalSurface
			open={isOpen}
			onClose={handleClose}
			title={modalTitle}
			subtitle="Создание слота в расписании и привязка к медицинской карте"
			size="md"
			mobilePresentation="bottom-sheet"
			closeOnBackdrop
			testId="lead-convert-modal"
			footer={
				<>
					<DenteButton variant="secondary" size="md" onClick={handleClose}>
						Отмена
					</DenteButton>
					<DenteButton
						type="submit"
						form={formId}
						variant="primary"
						size="md"
						loading={isBooking}
						className="font-semibold"
						data-testid="lead-convert-submit-btn"
						title={submitTitle}
					>
						{submitTitle}
					</DenteButton>
				</>
			}
		>
			<div className="space-y-3">
				{/* Переключатель режима конверсии */}
				<DenteSegmented
					size="sm"
					fullWidth
					ariaLabel="Режим записи пациента"
					value={mode}
					onChange={setMode}
					options={[
						{ value: "patient_and_appointment", label: "Запись и карта" },
						{ value: "patient_only", label: "Только карта" },
					]}
				/>

				<form id={formId} onSubmit={handleFormSubmit} className="flex flex-col gap-3">
					{/* Инфо-карточка пациента с атрибуцией и предупреждением о постоянном пациенте (data-testid="lead-convert-existing-patient-alert") */}
					{lead ? (
						<LeadConvertAttributionCard lead={lead} borderColor={borderColor} />
					) : (
						<div
							style={{
								padding: "10px 12px",
								borderRadius: 10,
								background: "var(--paper-soft)",
								border: `1px solid ${borderColor}`,
								display: "flex",
								alignItems: "center",
								gap: 6,
							}}
							data-testid="lead-convert-attribution-card"
						>
							<User size={13} className="text-[var(--primary-text)]" />
							<span style={{ fontSize: 13, fontWeight: 600, color: "var(--ink)" }}>Новый пациент</span>
						</div>
					)}

					{/* Поля записи на приём */}
					{mode === "patient_and_appointment" && (
						<LeadConvertAppointmentFields
							staff={staff}
							chairs={chairs}
							effectiveStaff={effectiveStaff}
							effectiveChairs={effectiveChairs}
							selectedDoctorId={selectedDoctorId}
							setSelectedDoctorId={setSelectedDoctorId}
							selectedChairId={selectedChairId}
							setSelectedChairId={setSelectedChairId}
							reason={reason}
							setReason={setReason}
							comment={comment}
							setComment={setComment}
							appointmentDate={appointmentDate}
							setAppointmentDate={setAppointmentDate}
							appointmentTime={appointmentTime}
							setAppointmentTime={setAppointmentTime}
							colBg={colBg}
							borderColor={borderColor}
							inputStyle={inputStyle}
						/>
					)}

					{/* Согласия и уведомления пациента (Мандаты 8x и 8ap: чистый человеческий язык без 152-ФЗ / 38-ФЗ) */}
					<LeadConvertConsentSection
						borderColor={borderColor}
						consentMedical={consentMedical}
						setConsentMedical={setConsentMedical}
						consentMarketing={consentMarketing}
						setConsentMarketing={setConsentMarketing}
					/>
				</form>
			</div>
		</ResponsiveModalSurface>
	);
};
