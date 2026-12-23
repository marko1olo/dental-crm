import { lazy, Suspense } from "react";
import { InlinePanelLoadingFallback } from "../../../app/orchestratorModules/OverlayLoadingFallback";
import { CommunicationsChatFooterInput } from "./CommunicationsChatFooterInput";
import { CommunicationsConversationsList } from "./CommunicationsConversationsList";
import type { CommunicationsViewControllerResult } from "./useCommunicationsViewController";

export type CommunicationsActiveChatPaneProps = {
	ctrl: CommunicationsViewControllerResult;
};

const OmnichannelOperatorDesk = lazy(() => import("../../chat/OmnichannelOperatorDesk").then((m) => ({ default: m.OmnichannelOperatorDesk })));
const StaffMessengerPanel = lazy(() => import("../StaffMessengerPanel").then((m) => ({ default: m.StaffMessengerPanel })));
const PatientNotificationCenter = lazy(() => import("../../notifications/PatientNotificationCenter").then((m) => ({ default: m.PatientNotificationCenter })));
const RevenueAutopilotView = lazy(() => import("../../../features/revenue-autopilot/RevenueAutopilotView").then((m) => ({ default: m.RevenueAutopilotView })));

export function CommunicationsActiveChatPane({ ctrl }: CommunicationsActiveChatPaneProps) {
	return (
		<>
			{(ctrl.activeSection === "omnichannel" || ctrl.activeSection === "bot_inbox") && (
				<div className="flex-1 min-h-0 h-full overflow-hidden flex flex-col w-full">
					<Suspense fallback={<InlinePanelLoadingFallback label="Загрузка диалогов…" />}><OmnichannelOperatorDesk className="flex-1 min-h-0" /></Suspense>
				</div>
			)}
			{ctrl.activeSection === "autopilot" && (
				<div className="flex-1 min-h-0 overflow-y-auto mb-5 w-full max-w-full" data-testid="communications-autopilot-pane">
					<Suspense fallback={<InlinePanelLoadingFallback label="Загрузка автопилота…" />}><RevenueAutopilotView /></Suspense>
				</div>
			)}
			{ctrl.activeSection === "staff_chat" && (
				<div className="h-full min-h-[580px] min-h-0 overflow-hidden flex flex-col mb-5 w-full max-w-full"><Suspense fallback={<InlinePanelLoadingFallback label="Загрузка чата команды…" />}><StaffMessengerPanel /></Suspense></div>
			)}
			{ctrl.activeSection === "notifications" && (
				<div className="h-full min-h-[580px] min-h-0 overflow-hidden flex flex-col mb-5"><Suspense fallback={<InlinePanelLoadingFallback label="Загрузка уведомлений…" />}><PatientNotificationCenter /></Suspense></div>
			)}
			{ctrl.activeSection === "tasks" && (
				<>
					{(ctrl.effectiveTasks.length || ctrl.closingNoteArmed) && (
						<CommunicationsChatFooterInput
							communicationNote={ctrl.communicationNote} onCommunicationNoteChange={ctrl.onCommunicationNoteChange}
							closingNoteArmed={ctrl.closingNoteArmed} communicationNoteInputId={ctrl.communicationNoteInputId}
							communicationNoteDescriptionId={ctrl.communicationNoteDescriptionId}
						/>
					)}
					<CommunicationsConversationsList
						dashboard={ctrl.dashboard} clinicMode={ctrl.clinicMode}
						effectiveTasks={ctrl.effectiveTasks} tasksSlice={ctrl.tasksSlice}
						onShowMoreTasks={() => ctrl.setTasksLimit((prev) => prev + 30)}
						journal={ctrl.journal} journalSlice={ctrl.journalSlice}
						onShowMoreJournal={() => ctrl.setJournalLimit((prev) => prev + 40)}
						communicationSummaryHasNumbers={ctrl.communicationSummaryHasNumbers}
						communicationChannelLabels={ctrl.communicationChannelLabels}
						communicationDocumentTaskActionLabels={ctrl.communicationDocumentTaskActionLabels}
						communicationIntentLabels={ctrl.communicationIntentLabels}
						communicationPriorityLabels={ctrl.communicationPriorityLabels}
						communicationSavingTaskId={ctrl.communicationSavingTaskId}
						communicationStatusLabels={ctrl.communicationStatusLabels}
						completeCommunicationTask={ctrl.completeCommunicationTask}
						documentKindsForCommunicationTask={ctrl.documentKindsForCommunicationTask}
						documentLabels={ctrl.documentLabels} formatDateTime={ctrl.formatDateTime}
						onGoToSchedule={ctrl.onGoToSchedule}
						openCommunicationTaskDocumentWorkflow={ctrl.openCommunicationTaskDocumentWorkflow}
						staffRoleLabels={ctrl.staffRoleLabels}
						communicationNoteDescriptionId={ctrl.communicationNoteDescriptionId}
					/>
				</>
			)}
		</>
	);
}
