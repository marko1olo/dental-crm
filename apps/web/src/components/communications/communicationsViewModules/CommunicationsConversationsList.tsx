import { useState } from "react";
import { MessageSquare } from "lucide-react";
import { clinicModes, hasCapability } from "../../../lib/clinicCapabilities";
import { openSettingsSection } from "../../settings/settingsDeepLink";
import { DenteButton, DenteEmptyState } from "../../ui";
import { CampaignPanel } from "../CampaignPanel";
import { CommunicationTaskCard } from "../CommunicationTaskCard";
import { MessageDeliveryConsole } from "../MessageDeliveryConsole";
import { MissedCallsQuickPanel } from "../MissedCallsQuickPanel";
import { CommunicationsJournalAside } from "./CommunicationsJournalAside";
import { CommunicationsSummaryGrid } from "./CommunicationsSummaryGrid";
import type { CommunicationsConversationsListProps } from "./types";

export function CommunicationsConversationsList({
	dashboard, clinicMode, tasksSlice, onShowMoreTasks,
	journal, journalSlice, onShowMoreJournal,
	communicationSummaryHasNumbers, communicationChannelLabels,
	communicationDocumentTaskActionLabels, communicationIntentLabels,
	communicationPriorityLabels, communicationSavingTaskId,
	communicationStatusLabels, completeCommunicationTask,
	documentKindsForCommunicationTask, documentLabels, formatDateTime,
	onGoToSchedule, openCommunicationTaskDocumentWorkflow,
	staffRoleLabels, communicationNoteDescriptionId, initialShowDeliveryTools = false,
}: CommunicationsConversationsListProps) {
	const [showDeliveryTools, setShowDeliveryTools] = useState(initialShowDeliveryTools);
	const visibleTasks = tasksSlice.visibleItems ?? [];
	const isCompletelyEmpty = visibleTasks.length === 0 && journal.phase === "empty" && !communicationSummaryHasNumbers;
	const supportsCampaigns = hasCapability(
		clinicModes.find((mode) => mode === clinicMode) ?? null,
		"massCampaigns",
	);

	return (
		<>
			{communicationSummaryHasNumbers && (
				<CommunicationsSummaryGrid summary={dashboard?.communicationSummary} />
			)}

			<MissedCallsQuickPanel />

			{isCompletelyEmpty ? (
				<div className="mb-5 py-6 flex justify-center" data-testid="communications-unified-empty-state">
					<DenteEmptyState
						illustration="communications"
						className="w-full max-w-xl"
						icon={<MessageSquare className="w-10 h-10 stroke-1 text-[var(--primary-text)]" />}
						title="Подключите каналы связи с пациентами"
						description="Подключите Telegram, WhatsApp или SMS в настройках клиники — здесь появятся задачи на подтверждение визитов, журнал доставки сообщений и рассылки."
					>
						<div className="pt-2 flex flex-wrap items-center justify-center gap-2">
							<DenteButton
								variant={showDeliveryTools ? "secondary" : "primary"}
								type="button"
								data-testid="communications-empty-connect-btn"
								onClick={() => openSettingsSection("integrations")}
							>
								Подключить канал связи
							</DenteButton>
							<DenteButton
								variant="secondary"
								size="md"
								type="button"
								data-testid="communications-templates-toggle-btn"
								onClick={() => setShowDeliveryTools((prev) => !prev)}
							>
								{showDeliveryTools ? "Скрыть шаблоны сообщений" : "Шаблоны сообщений"}
							</DenteButton>
						</div>
					</DenteEmptyState>
				</div>
			) : (
				<div className="communication-layout mb-5">
					<section className="communication-task-list rounded-2xl border border-[var(--line)] bg-[var(--paper-soft)] p-4 h-full flex flex-col" aria-label="Очередь связи">
						<div className="panel-heading mb-2">
							<h3 className="text-base font-semibold text-[var(--ink)] m-0">Очередь задач</h3>
						</div>
						{visibleTasks.length ? (
							<div className="flex flex-col gap-2.5 flex-1">
								{visibleTasks.map((task) => (
									<CommunicationTaskCard
										key={task.id} task={task}
										communicationChannelLabels={communicationChannelLabels}
										communicationDocumentTaskActionLabels={communicationDocumentTaskActionLabels}
										communicationIntentLabels={communicationIntentLabels}
										communicationPriorityLabels={communicationPriorityLabels}
										communicationSavingTaskId={communicationSavingTaskId}
										communicationStatusLabels={communicationStatusLabels}
										completionNoteDescriptionId={communicationNoteDescriptionId}
										completeCommunicationTask={completeCommunicationTask}
										documentKinds={documentKindsForCommunicationTask(task)}
										documentLabels={documentLabels} formatDateTime={formatDateTime}
										openCommunicationTaskDocumentWorkflow={openCommunicationTaskDocumentWorkflow}
										staffRoleLabels={staffRoleLabels} appointments={dashboard?.appointments ?? []}
										patients={dashboard?.patients ?? []}
									/>
								))}
								{tasksSlice.hasMore && (
									<div className="flex justify-center p-3">
										<DenteButton
											type="button"
											variant="secondary"
											size="sm"
											data-testid="btn-communications-tasks-show-more"
											onClick={onShowMoreTasks}
										>
											Показать ещё 30 задач (показано {visibleTasks.length} из {tasksSlice.totalCount})
										</DenteButton>
									</div>
								)}
							</div>
						) : (
							<div className="flex-1 flex items-center justify-center">
								<DenteEmptyState
									title="Очередь задач пуста"
									description="Когда появятся подтверждения записей, запросы документов или инструкции после приёма, они отобразятся здесь."
									actionLabel="Открыть расписание"
									onAction={onGoToSchedule}
									className="w-full border-0 bg-transparent"
								/>
							</div>
						)}
					</section>

					<CommunicationsJournalAside
						journal={journal} journalSlice={journalSlice} onShowMoreJournal={onShowMoreJournal}
						communicationChannelLabels={communicationChannelLabels}
						communicationStatusLabels={communicationStatusLabels} formatDateTime={formatDateTime}
					/>
				</div>
			)}

			{(!isCompletelyEmpty || showDeliveryTools) && (
				<>
					<MessageDeliveryConsole />
					{supportsCampaigns ? <CampaignPanel /> : null}
				</>
			)}
		</>
	);
}
