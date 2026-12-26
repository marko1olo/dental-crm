import React, { Suspense, lazy } from "react";
import { InlinePanelLoadingFallback } from "../../../app/orchestratorModules/OverlayLoadingFallback";
import { navigateClinicHash } from "../../../router/hashRouteBus";
import { useAppStore } from "../../../store/appStore";
import { usePatientStore } from "../../../store/patientStore";
import { OmnichannelOperatorDesk } from "../../chat/OmnichannelOperatorDesk";
import { PatientNotificationCenter } from "../../notifications/PatientNotificationCenter";
import { StaffMessengerPanel } from "../StaffMessengerPanel";
import { DialogsFeedView } from "./DialogsFeedView";
import { FullscreenChatView } from "./FullscreenChatView";
import { MessengerHeaderBar } from "./MessengerHeaderBar";
import { MobileJournalSection } from "./MobileJournalSection";
import { MobileTasksSection } from "./MobileTasksSection";
import type { MobileCommunicationsMessengerProps } from "./types";
import type { useMobileMessengerLogic } from "./useMobileMessengerLogic";

const RevenueAutopilotView = lazy(() =>
	import("../../../features/revenue-autopilot/RevenueAutopilotView").then((m) => ({
		default: m.RevenueAutopilotView,
	})),
);

export interface MobileMessengerViewProps {
	props: MobileCommunicationsMessengerProps;
	logic: ReturnType<typeof useMobileMessengerLogic>;
}

export const MobileMessengerView: React.FC<MobileMessengerViewProps> = ({ props, logic }) => {
	const { onGoToSchedule } = props;

	return (
		<div className="mobile-messenger-root flex flex-col max-h-[calc(100dvh-140px)] overflow-hidden" data-testid="mobile-communications-messenger">
			<MessengerHeaderBar
				activeSection={logic.activeSection} setActiveSection={logic.setActiveSection}
				dialogsCount={logic.serverDialogs.length} tasksCount={logic.communicationTasks.length}
				eventsCount={logic.communicationEvents.length} isSearchOpen={logic.isSearchOpen}
				setIsSearchOpen={logic.setIsSearchOpen} onGoToSchedule={onGoToSchedule}
			/>

			{logic.activeSection === "dialogs" && (
				<DialogsFeedView
					isSearchOpen={logic.isSearchOpen} searchQuery={logic.searchQuery}
					setSearchQuery={logic.setSearchQuery} channelFilter={logic.channelFilter}
					setChannelFilter={logic.setChannelFilter} filteredDialogs={logic.filteredDialogs}
					onSelectDialog={logic.handleSelectDialog}
				/>
			)}

			{logic.activeSection === "tasks" && (
				<MobileTasksSection tasks={logic.communicationTasks} props={props} />
			)}

			{logic.activeSection === "journal" && (
				<MobileJournalSection events={logic.communicationEvents} props={props} />
			)}

			{logic.activeSection === "bots" && (
				<main className="p-2 pb-24" data-testid="mobile-bots-operator-section">
					<OmnichannelOperatorDesk />
				</main>
			)}

			{logic.activeSection === "autopilot" && (
				<main className="p-2 pb-24 overflow-y-auto flex-1 min-h-0" data-testid="mobile-autopilot-section">
					<Suspense fallback={<InlinePanelLoadingFallback label="Загрузка автопилота…" />}>
						<RevenueAutopilotView />
					</Suspense>
				</main>
			)}

			{logic.activeSection === "notifications" && (
				<main className="p-0 sm:p-2 pb-20 flex-1 min-h-0 flex flex-col" data-testid="mobile-notifications-section">
					<PatientNotificationCenter />
				</main>
			)}

			{logic.activeSection === "staff_chat" && (
				<main className="p-2 pb-24 flex-1 min-h-0 flex flex-col" data-testid="mobile-staff-chat-section">
					<StaffMessengerPanel />
				</main>
			)}

			{logic.selectedPatientId && logic.activePatient && (
				<FullscreenChatView
					activePatient={logic.activePatient} activeChannel={logic.activeChannel}
					isCurrentMobileIntercepted={logic.isCurrentMobileIntercepted}
					chatLockNotice={logic.chatLockNotice}
					isChatLockedByMe={logic.isChatLockedByMe}
					onReleaseChatLock={logic.handleReleaseChatLock}
					onBack={() => {
						void logic.handleReleaseChatLock();
						logic.setSelectedPatientId(null);
					}}
					onTakeover={logic.handleMobileTakeoverChat}
					onQuickBook={logic.handleQuickBook}
					onOpenPatientCard={
						logic.activePatient.id && logic.activePatient.id !== "unknown"
							? () => {
									const pId = logic.activePatient?.id;
									if (!pId) return;
									usePatientStore.getState().setSelectedPatientId(pId);
									useAppStore.getState().setCurrentView("patients");
									navigateClinicHash({ view: "patients", patientId: pId, preserveParams: true });
								}
							: undefined
					}
					chatMessages={logic.chatMessages} messagesEndRef={logic.messagesEndRef}
					quickTemplates={logic.quickTemplates} onApplyTemplate={logic.handleApplyTemplate}
					inputText={logic.inputText} setInputText={logic.setInputText}
					onToggleChannel={logic.handleToggleChannel} attachedFileName={logic.attachedFileName}
					onAttachFile={logic.handleAttachFile} onRemoveAttachedFile={logic.handleRemoveAttachedFile}
					onSendMessage={logic.handleSendMessage} isSendingMessage={logic.isSendingMessage}
					textareaRef={logic.textareaRef} fileInputRef={logic.fileInputRef} onFileChange={logic.handleFileChange}
				/>
			)}
		</div>
	);
};
