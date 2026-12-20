import React from "react";
import { CheckCheck } from "lucide-react";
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
	failed: "Ошибка",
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
	const {
		dashboard, completeCommunicationTask, communicationSavingTaskId = null,
		openCommunicationTaskDocumentWorkflow, communicationChannelLabels = defaultChannelLabels,
		communicationPriorityLabels = defaultPriorityLabels,
		communicationIntentLabels,
		communicationStatusLabels = defaultStatusLabels,
		documentKindsForCommunicationTask = () => [],
		documentLabels = defaultDocumentLabels,
		staffRoleLabels = defaultStaffRoleLabels,
		formatDateTime = (val: string) => new Date(val).toLocaleString("ru-RU"),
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
						icon={<CheckCheck className="w-8 h-8 text-[var(--primary)]" />}
						title="Очередь задач пуста"
						description="Подключите каналы связи в настройках, чтобы здесь автоматически появлялись подтверждения визитов и обращения."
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
