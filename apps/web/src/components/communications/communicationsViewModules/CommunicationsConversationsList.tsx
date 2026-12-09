import { clinicModes, hasCapability } from "../../../lib/clinicCapabilities";
import { EmptyState } from "../../EmptyState";
import { DenteButton } from "../../ui";
import { CampaignPanel } from "../CampaignPanel";
import { CommunicationTaskCard } from "../CommunicationTaskCard";
import { MessageDeliveryConsole } from "../MessageDeliveryConsole";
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
	staffRoleLabels, communicationNoteDescriptionId,
}: CommunicationsConversationsListProps) {
	return (
		<>
			{communicationSummaryHasNumbers && (
				<CommunicationsSummaryGrid summary={dashboard?.communicationSummary} />
			)}

			<div className="communication-layout mb-5">
				<section className="communication-task-list" aria-label="Очередь связи">
					{(tasksSlice.visibleItems ?? []).length ? (
						<>
							{(tasksSlice.visibleItems ?? []).map((task) => (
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
										Показать ещё 30 задач (показано {tasksSlice.visibleItems.length} из {tasksSlice.totalCount})
									</DenteButton>
								</div>
							)}
						</>
					) : (
						<EmptyState
							title="Очередь связи пуста"
							description="Когда появятся подтверждения, запросы документов или инструкции после приёма, они отобразятся здесь."
							action={
								<DenteButton variant="primary" type="button" onClick={onGoToSchedule}>
									Открыть расписание
								</DenteButton>
							}
							className="my-4 py-8"
						/>
					)}
				</section>

				<CommunicationsJournalAside
					journal={journal} journalSlice={journalSlice} onShowMoreJournal={onShowMoreJournal}
					communicationChannelLabels={communicationChannelLabels}
					communicationStatusLabels={communicationStatusLabels} formatDateTime={formatDateTime}
				/>
			</div>

			<MessageDeliveryConsole />
			{hasCapability(
				clinicModes.find((mode) => mode === clinicMode) ?? null,
				"massCampaigns",
			) ? <CampaignPanel /> : null}
		</>
	);
}
