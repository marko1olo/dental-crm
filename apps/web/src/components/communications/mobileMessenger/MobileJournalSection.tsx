import React from "react";
import { FileText } from "lucide-react";
import { formatInClinicTz, resolveClinicTimeZone } from "@dental/shared/time/clinicTime";
import { useAppStore } from "../../../store/appStore";
import { DenteEmptyState } from "../../ui";
import { CommunicationEventRow } from "../CommunicationEventRow";
import type { CommunicationEvent, MobileCommunicationsMessengerProps } from "./types";

export interface MobileJournalSectionProps {
	events: readonly CommunicationEvent[] | CommunicationEvent[];
	props: MobileCommunicationsMessengerProps;
}

const defaultChannelLabels = {
	phone: "Телефон",
	email: "Email",
	sms: "SMS",
	whatsapp: "WhatsApp",
	telegram: "Telegram",
	in_person: "Лично",
	vk: "ВКонтакте",
	max: "MAX",
};

const defaultStatusLabels: Record<"queued" | "sent" | "delivered" | "failed" | "completed" | "scheduled" | "needs_call" | "skipped", string> = {
	queued: "В очереди",
	sent: "Отправлено",
	delivered: "Доставлено",
	failed: "Сбой отправки",
	completed: "Завершено",
	scheduled: "Запланировано",
	needs_call: "Требует звонка",
	skipped: "Пропущено",
};

export const MobileJournalSection: React.FC<MobileJournalSectionProps> = ({ events, props }) => {
	const clinicTimezone = useAppStore(
		(s) => s.clinicProfileDraft?.timezone ?? s.dashboard?.clinicSettings?.profile?.timezone,
	);
	const resolvedClinicTz = resolveClinicTimeZone(clinicTimezone);
	const {
		communicationChannelLabels = defaultChannelLabels,
		communicationStatusLabels = defaultStatusLabels,
		formatDateTime = (val: string) => {
			const parsed = new Date(val);
			return Number.isNaN(parsed.getTime())
				? "—"
				: formatInClinicTz(parsed, resolvedClinicTz, "DD.MM.YYYY HH:mm");
		},
	} = props;

	return (
		<main className="mobile-dialogs-container pt-3">
			{events.length > 0 ? (
				<div className="mobile-dialogs-card">
					{events.map((ev: CommunicationEvent) => (
						<CommunicationEventRow
							key={ev.id} event={ev} communicationChannelLabels={communicationChannelLabels}
							communicationStatusLabels={communicationStatusLabels} formatDateTime={formatDateTime}
						/>
					))}
				</div>
			) : (
				<div className="my-4">
					<DenteEmptyState
						icon={<FileText className="w-8 h-8 text-[var(--primary-text)]" />}
						title="Сообщений пока нет"
						description="Отправьте пациенту подтверждение или напоминание — история доставки появится здесь."
					/>
				</div>
			)}
		</main>
	);
};
