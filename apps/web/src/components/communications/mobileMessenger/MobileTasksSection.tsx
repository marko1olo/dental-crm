import React from "react";
import { CheckCheck } from "lucide-react";
import { formatInClinicTz, resolveClinicTimeZone } from "@dental/shared/time/clinicTime";
import { useAppStore } from "../../../store/appStore";
import { openSettingsSection } from "../../settings/settingsDeepLink";
import { DenteButton, DenteEmptyState } from "../../ui";
import { CommunicationTaskCard } from "../CommunicationTaskCard";
import { documentLabels as defaultDocumentLabels, staffRoleLabels as defaultStaffRoleLabels } from "../../../workspaceUiLabels";
import type { CommunicationTask, MobileCommunicationsMessengerProps } from "./types";

export interface MobileTasksSectionProps {
	tasks: readonly CommunicationTask[] | CommunicationTask[];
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

const defaultPriorityLabels: Record<CommunicationTask["priority"], string> = {
	urgent: "Срочно",
	high: "Высокий",
	normal: "Обычный",
	low: "Низкий",
};

const defaultStatusLabels: Record<CommunicationTask["status"], string> = {
	queued: "В очереди",
	sent: "Отправлено",
	delivered: "Доставлено",
	failed: "Сбой отправки",
	completed: "Завершено",
	scheduled: "Запланировано",
	needs_call: "Требует звонка",
	skipped: "Пропущено",
};

const defaultIntentLabels: Record<CommunicationTask["intent"], string> = {
	general: "Связь",
	appointment_confirmation: "Подтверждение записи",
	callback_requested: "Перезвонить",
	payment_reminder: "Напоминание об оплате",
	post_visit_instruction: "После приёма",
	recall: "Профосмотр",
	document_ready: "Документы готовы",
	imaging_review: "Контроль снимка",
	lead_capture: "Обращение",
	transactional_reply: "Ответ",
};

export const MobileTasksSection: React.FC<MobileTasksSectionProps> = ({ tasks, props }) => {
	const clinicTimezone = useAppStore(
		(s) => s.clinicProfileDraft?.timezone ?? s.dashboard?.clinicSettings?.profile?.timezone,
	);
	const resolvedClinicTz = resolveClinicTimeZone(clinicTimezone);
	const {
		dashboard, completeCommunicationTask, communicationSavingTaskId = null,
		openCommunicationTaskDocumentWorkflow, communicationChannelLabels = defaultChannelLabels,
		communicationPriorityLabels = defaultPriorityLabels,
		communicationIntentLabels,
		communicationStatusLabels = defaultStatusLabels,
		documentKindsForCommunicationTask = () => [],
		documentLabels = defaultDocumentLabels,
		staffRoleLabels = defaultStaffRoleLabels,
		formatDateTime = (val: string) => {
			const parsed = new Date(val);
			return Number.isNaN(parsed.getTime())
				? "—"
				: formatInClinicTz(parsed, resolvedClinicTz, "DD.MM.YYYY HH:mm");
		},
	} = props;

	return (
		<main className="mobile-dialogs-container pt-3">
			{tasks.length > 0 ? (
				<div className="flex flex-col gap-3">
					{tasks.map((task: CommunicationTask) => (
						<CommunicationTaskCard
							key={task.id} task={task} communicationChannelLabels={communicationChannelLabels}
							communicationDocumentTaskActionLabels={{}}
							communicationIntentLabels={communicationIntentLabels || defaultIntentLabels}
							communicationPriorityLabels={communicationPriorityLabels}
							communicationSavingTaskId={communicationSavingTaskId}
							communicationStatusLabels={communicationStatusLabels}
							completionNoteDescriptionId="mobile-comm-note-desc"
							completeCommunicationTask={completeCommunicationTask || (() => {})}
							documentKinds={documentKindsForCommunicationTask(task)}
							documentLabels={documentLabels} formatDateTime={formatDateTime}
							openCommunicationTaskDocumentWorkflow={openCommunicationTaskDocumentWorkflow || (() => {})}
							staffRoleLabels={staffRoleLabels} appointments={dashboard?.appointments || []}
							patients={dashboard?.patients || []}
						/>
					))}
				</div>
			) : (
				<div className="my-4">
					<DenteEmptyState
						icon={<CheckCheck className="w-8 h-8 text-[var(--primary-text)]" />}
						title="Новых задач по связи нет"
						description="Подключите мессенджеры или SMS — здесь появятся подтверждения записей и входящие обращения."
					>
						<div className="pt-2">
							<DenteButton
								type="button"
								variant="primary"
								size="md"
								className="min-h-[44px]"
								onClick={() => openSettingsSection("integrations")}
							>
								Подключить канал связи
							</DenteButton>
						</div>
					</DenteEmptyState>
				</div>
			)}
		</main>
	);
};
