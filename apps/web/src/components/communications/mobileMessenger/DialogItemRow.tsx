import React from "react";
import { useAppStore } from "../../../store/appStore";
import { getAvatarColor } from "../../../store/telephonyStore";
import type { MobilePatientDialogSummary } from "./types";
import { formatLastMessageTime, renderChannelIcon, resolveSafeDialogInitials } from "./utils";
import { isCallEventSummaryText } from "../communicationsTextSanitizer";

export interface DialogItemRowProps {
	dialog: MobilePatientDialogSummary;
	onSelectDialog: (dialog: MobilePatientDialogSummary) => void;
}

export const DialogItemRow: React.FC<DialogItemRowProps> = ({ dialog, onSelectDialog }) => {
	const clinicTimezone = useAppStore(
		(s) => s.clinicProfileDraft?.timezone ?? s.dashboard?.clinicSettings?.profile?.timezone,
	);
	const initials = resolveSafeDialogInitials(dialog.patientName) ?? "•";
	const avatarColor = getAvatarColor(dialog.patientName);
	const isCallSummary = isCallEventSummaryText(dialog.lastMessage);

	return (
		<div
			className="mobile-dialog-row"
			onClick={() => onSelectDialog(dialog)}
			role="button"
			tabIndex={0}
			data-testid={`dialog-row-${dialog.patientId}`}
		>
			<div className="mobile-avatar-wrap" style={{ background: avatarColor.bg }}>
				<span>{initials}</span>
				{renderChannelIcon(dialog.channel)}
			</div>

			<div className="mobile-dialog-content">
				<div className="mobile-dialog-top-line">
					<span className="mobile-dialog-patient-name">{dialog.patientName}</span>
					<span className="mobile-dialog-time">{formatLastMessageTime(dialog.lastMessageAt, clinicTimezone)}</span>
				</div>

				<div className="mobile-dialog-bottom-line">
					<span className="mobile-dialog-preview">
						{dialog.direction === "outbound" && !isCallSummary && <span className="text-[var(--teal-text)] font-semibold mr-1">Вы:</span>}
						{dialog.lastMessage}
					</span>
					{dialog.unreadCount > 0 && (
						<span className="mobile-dialog-unread-badge">{dialog.unreadCount}</span>
					)}
				</div>
			</div>
		</div>
	);
};
