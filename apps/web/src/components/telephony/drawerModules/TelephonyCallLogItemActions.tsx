import { CalendarCheck, Headphones, PhoneOutgoing, UserCheck } from "lucide-react";
import React from "react";
import type { CallHistoryItem, PatientRecord } from "../../../store/telephonyStore";
import { DenteButton } from "../../ui/DenteButton";

export interface TelephonyCallLogItemActionsProps {
	item: CallHistoryItem;
	itemKey: string;
	matchedPatient: PatientRecord | null;
	isKnown: boolean;
	kind: "incoming" | "outgoing" | "missed";
	isAudioOpen: boolean;
	onToggleAudio: (key: string) => void;
	onQuickBook: (item: CallHistoryItem, matchedPatient: PatientRecord | null) => void;
	onCallback: (item: CallHistoryItem, matchedPatient: PatientRecord | null) => void;
	onOpenPatient?: ((item: CallHistoryItem, matchedPatient: PatientRecord | null) => void) | undefined;
}

export function TelephonyCallLogItemActions({
	item,
	itemKey,
	matchedPatient,
	isKnown,
	kind,
	isAudioOpen,
	onToggleAudio,
	onQuickBook,
	onCallback,
	onOpenPatient,
}: TelephonyCallLogItemActionsProps): React.JSX.Element {
	return (
		<div className="flex items-center gap-2 pt-0.5">
			<DenteButton
				variant="secondary"
				size="sm"
				type="button"
				onClick={() => onQuickBook(item, matchedPatient)}
				className="dnt-telephony-primary-btn flex-1 min-h-[36px] max-md:min-h-[44px] text-xs font-bold"
				data-testid="call-log-quick-book-btn"
				title="Быстрая запись на приём"
			>
				<CalendarCheck size={13} />
				<span>Записать на приём</span>
			</DenteButton>

			{item.recordingUrl && !isAudioOpen ? (
				<DenteButton
					variant="secondary"
					size="sm"
					type="button"
					onClick={() => onToggleAudio(itemKey)}
					className="flex-1 min-h-[36px] max-md:min-h-[44px] text-xs font-semibold"
					data-testid="call-log-toggle-audio-btn"
				>
					<Headphones size={13} className="text-[var(--primary-text)]" />
					<span>Прослушать запись</span>
				</DenteButton>
			) : kind === "missed" ? (
				<DenteButton
					variant="secondary"
					size="sm"
					type="button"
					onClick={() => onCallback(item, matchedPatient)}
					className="flex-1 min-h-[36px] max-md:min-h-[44px] text-xs font-semibold"
					data-testid="call-log-callback-btn"
				>
					<PhoneOutgoing size={13} className="text-[var(--primary-text)]" />
					<span>Перезвонить</span>
				</DenteButton>
			) : (
				<DenteButton
					variant="secondary"
					size="sm"
					type="button"
					onClick={() =>
						onOpenPatient
							? onOpenPatient(item, matchedPatient)
							: onCallback(item, matchedPatient)
					}
					className="flex-1 min-h-[36px] max-md:min-h-[44px] text-xs font-semibold"
					data-testid="call-log-open-patient-btn"
				>
					<UserCheck size={13} className="text-[var(--primary-text)]" />
					<span>{isKnown ? "Открыть карту" : "Перезвонить"}</span>
				</DenteButton>
			)}
		</div>
	);
}
