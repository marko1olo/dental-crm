/**
 * DENTE Dental CRM — Leads Kanban Convert Modal
 * Mandate 8s (SSOT Componentization), Mandate 8e & 8n (Solo Doctor Autonomy & Deduplication)
 * Mandate 8x & 8ap (Human Clinical Terminology: Zero Soviet Law Ciphers)
 * Mandate 8b (Sweet Spot 200–300 lines)
 */

import { motion } from "framer-motion";
import { User, X } from "lucide-react";
import React, { useEffect, useState } from "react";
import type { Lead } from "../../store/leadsStore";
import { isLeadBookingDisabled } from "./LeadsKanbanView";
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
	cardBg = "var(--paper)",
	colBg = "var(--paper-soft)",
	borderColor = "var(--line)",
}) => {
	const [mode, setMode] = useState<LeadConvertMode>("patient_and_appointment");
	const [localConsentMedical, setLocalConsentMedical] = useState(true);
	const [localConsentMarketing, setLocalConsentMarketing] = useState(false);
	const [reason, setReason] = useState("");
	const [comment, setComment] = useState("");

	useEffect(() => {
		if (!isOpen) return;
		const handleKeyDown = (e: KeyboardEvent) => {
			if (e.key === "Escape") onClose();
		};
		window.addEventListener("keydown", handleKeyDown);
		return () => window.removeEventListener("keydown", handleKeyDown);
	}, [isOpen, onClose]);

	useEffect(() => {
		if (isOpen && lead) {
			const tagReason = Array.isArray(lead.clinicalTags) && lead.clinicalTags.length > 0
				? lead.clinicalTags.join(", ")
				: "";
			setReason(tagReason || "Первичная консультация");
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

	if (!isOpen) return null;

	const handleFormSubmit = (e: React.FormEvent) => {
		e.preventDefault();
		onSubmit(e, {
			mode,
			consentMedical,
			consentMarketing,
			reason: mode === "patient_and_appointment" ? reason.trim() || undefined : undefined,
			comment: comment.trim() || undefined,
		});
	};

	const submitTitle = isBooking
		? "Сохраняем..."
		: mode === "patient_only"
			? "Создать карту пациента"
			: lead?.existingPatient
				? "Подтвердить запись на приём"
				: "Подтвердить запись и создать карту";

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
		<div
			style={{
				position: "fixed",
				inset: 0,
				zIndex: 100,
				display: "flex",
				alignItems: "flex-start",
				justifyContent: "center",
				paddingTop: 36,
				paddingBottom: 24,
				paddingLeft: 16,
				paddingRight: 16,
				background: "rgba(0,0,0,0.5)",
				backdropFilter: "blur(4px)",
				overflowY: "auto",
			}}
		>
			<motion.div
				initial={{ opacity: 0, scale: 0.95 }}
				animate={{ opacity: 1, scale: 1 }}
				style={{
					background: cardBg,
					borderRadius: 14,
					padding: "14px 18px",
					width: 460,
					maxWidth: "95%",
					maxHeight: "88vh",
					display: "flex",
					flexDirection: "column",
					border: `1px solid ${borderColor}`,
					boxShadow: "0 24px 48px rgba(0,0,0,0.2)",
				}}
			>
				{/* Шапка модалки */}
				<div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 8, flexShrink: 0 }}>
					<div>
						<h3 style={{ margin: 0, fontSize: 15, fontWeight: 700, color: "var(--ink)" }}>
							{lead?.existingPatient ? "Запись постоянного пациента" : "Конверсия обращения"}
						</h3>
						<p style={{ margin: "1px 0 0", fontSize: 11, color: "var(--muted)" }}>
							Создание слота в расписании и привязка к медицинской карте
						</p>
					</div>
					<DenteButton
						variant="ghost"
						size="sm"
						onClick={onClose}
						className="!w-8 !h-8 !px-0"
						aria-label="Закрыть"
						leftIcon={<X className="w-4 h-4 shrink-0 text-current" />}
					/>
				</div>

				{/* Переключатель режима конверсии */}
				<DenteSegmented
					size="sm"
					fullWidth
					ariaLabel="Режим конверсии обращения"
					value={mode}
					onChange={setMode}
					className="mb-2"
					options={[
						{ value: "patient_and_appointment", label: "Запись и карта" },
						{ value: "patient_only", label: "Только карта" },
					]}
				/>

				<form onSubmit={handleFormSubmit} style={{ display: "flex", flexDirection: "column", gap: 8 }}>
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
							<span style={{ fontSize: 13, fontWeight: 600, color: "var(--ink)" }}>Пациент из воронки</span>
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

					{/* Единственная Primary CTA кнопка (Мандаты 8am, 8e) */}
					<DenteButton
						type="submit"
						variant="primary"
						size="lg"
						fullWidth
						className="mt-1 font-bold"
						data-testid="lead-convert-submit-btn"
						aria-busy={isBooking}
						title={submitTitle}
					>
						{submitTitle}
					</DenteButton>
				</form>
			</motion.div>
		</div>
	);
};
