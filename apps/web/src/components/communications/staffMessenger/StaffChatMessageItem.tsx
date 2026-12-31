import type { StaffChatMessage } from "@dental/shared";
import { formatInClinicTz } from "@dental/shared/time/clinicTime";
import { AlertTriangle, CheckCheck, Clock, ShieldAlert, User } from "lucide-react";
import type React from "react";
import { useEffectiveClinicTimezone } from "../../../lib/effectiveClinicTimezone";
import { DenteButton } from "../../ui";
import type { IntercomAckType } from "./types";

export interface StaffChatMessageItemProps {
	message: StaffChatMessage;
	onOpenPatientCard?: ((patientId: string) => void) | undefined;
	onIntercomAck: (messageId: string, ackType: IntercomAckType) => void;
}

export const StaffChatMessageItem: React.FC<StaffChatMessageItemProps> = ({
	message: m, onOpenPatientCard, onIntercomAck,
}) => {
	const resolvedClinicTz = useEffectiveClinicTimezone();
	const isPing = m.messageType === "intercom_ping";
	const isUrgent = m.urgency === "urgent";
	const isCritical = m.urgency === "critical";

	return (
		<div
			className={`staff-message-bubble ${isCritical ? "bubble-critical" : isUrgent ? "bubble-urgent" : isPing ? "bubble-ping" : ""}`}
			data-testid={`staff-message-${m.id}`}
		>
			<div className="flex items-center justify-between mb-1.5">
				<div className="flex items-center gap-2 flex-wrap">
					{m.senderName.trim() ? (
						<span className="text-xs font-bold text-[var(--ink)]">{m.senderName}</span>
					) : null}
					{m.senderRole.trim() ? (
						<span className="text-[10px] text-[var(--ink-muted)] bg-[var(--paper-soft)] border border-[var(--line)] px-1.5 py-0.5 rounded font-medium">
							{m.senderRole}
						</span>
					) : null}
					{isPing && <span className="text-[10px] px-1.5 py-0.5 rounded font-bold bg-[var(--teal-soft)] text-[var(--teal-text)]">Интерком</span>}
					{isUrgent && (
						<span className="text-[10px] px-1.5 py-0.5 rounded font-bold bg-[var(--warn-bg)] text-[var(--warn-fg)] border border-[var(--warn-border)] inline-flex items-center gap-1">
							<AlertTriangle size={10} className="text-current shrink-0" /> Срочно
						</span>
					)}
					{isCritical && (
						<span className="text-[10px] px-1.5 py-0.5 rounded font-bold bg-[var(--bad-bg)] text-[var(--bad-fg)] border border-[var(--bad-line)] inline-flex items-center gap-1">
							<ShieldAlert size={10} className="text-current shrink-0" /> Экстренно
						</span>
					)}
				</div>
				<span className="text-[11px] text-[var(--ink-muted)]">
					{(() => {
						const parsed = new Date(m.createdAt);
						return Number.isNaN(parsed.getTime())
							? "—"
							: formatInClinicTz(parsed, resolvedClinicTz, "HH:mm");
					})()}
				</span>
			</div>

			<div className="text-xs text-[var(--ink)] leading-relaxed whitespace-pre-wrap">{m.content}</div>

			{m.patientAttachment && (
				<div className="mt-2.5 p-2.5 rounded-xl bg-[var(--paper)] border border-[var(--line)] flex items-center justify-between shadow-2xs">
					<div className="flex items-center gap-2.5">
						<div className="w-8 h-8 rounded-lg bg-[var(--teal-surface)] flex items-center justify-center text-[var(--primary-text)]">
							<User size={16} />
						</div>
						<div>
							<div className="text-xs font-bold text-[var(--ink)] flex items-center gap-1.5">
								<span>{m.patientAttachment.fullName}</span>
								{m.patientAttachment.hasAllergyAlert && (
									<span className="text-[9px] px-1 py-0.2 rounded bg-[var(--bad-bg)] text-[var(--bad-fg)] border border-[var(--bad-line)] font-bold">Аллергия</span>
								)}
							</div>
							{(m.patientAttachment.cabinetNumber || m.patientAttachment.doctorName) && (
								<div className="text-[10px] text-[var(--ink-muted)]">
									{m.patientAttachment.cabinetNumber && (
										<span>
											{m.patientAttachment.cabinetNumber}
											{m.patientAttachment.doctorName ? " • " : ""}
										</span>
									)}
									{m.patientAttachment.doctorName && `Врач: ${m.patientAttachment.doctorName}`}
								</div>
							)}
						</div>
					</div>
					{onOpenPatientCard && m.patientAttachment && (
						<DenteButton
							type="button"
							variant="secondary"
							size="sm"
							onClick={() => {
								if (m.patientAttachment) {
									onOpenPatientCard(m.patientAttachment.patientId);
								}
							}}
						>
							Открыть карту
						</DenteButton>
					)}
				</div>
			)}

			{isPing && (
				<div className="mt-2.5 pt-2 border-t border-[var(--line)]/60 flex items-center justify-between flex-wrap gap-2">
					{Array.isArray(m.intercomAcks) && m.intercomAcks.length > 0 ? (
						<div className="flex items-center gap-1.5 flex-wrap">
							{m.intercomAcks.map((ack, idx) => (
								<span
									key={idx}
									className="inline-flex items-center gap-1 text-[11px] bg-[var(--ok-bg)] border border-[var(--ok-border)] text-[var(--ok-fg)] px-2 py-0.5 rounded-md font-semibold"
								>
									<CheckCheck size={12} className="text-current shrink-0" />
									<span>
										{ack.staffName.trim() ? `${ack.staffName}: ` : ""}
										{ack.ackType === "on_my_way" ? "Иду! (1 мин)" : "Буду через 3-5 мин"}
									</span>
								</span>
							))}
						</div>
					) : (
						<div className="flex items-center gap-1.5">
							<DenteButton
								type="button"
								variant="primary"
								size="sm"
								onClick={() => onIntercomAck(m.id, "on_my_way")}
							>
								Иду! (1 мин)
							</DenteButton>
							<DenteButton
								type="button"
								variant="secondary"
								size="sm"
								onClick={() => onIntercomAck(m.id, "coming_soon")}
								leftIcon={<Clock className="w-3.5 h-3.5 shrink-0" />}
							>
								<span>3-5 мин</span>
							</DenteButton>
						</div>
					)}
				</div>
			)}
		</div>
	);
};
