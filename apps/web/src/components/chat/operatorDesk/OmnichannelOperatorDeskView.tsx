import React, { useState } from "react";
import { MessageSquare } from "lucide-react";
import { resolveClinicTimeZone } from "@dental/shared/time/clinicTime";
import { useAppStore } from "../../../store/appStore";
import { ChannelConversationList } from "./ChannelConversationList";
import { LinkPatientModal } from "./LinkPatientModal";
import { OperatorInputBar } from "./OperatorInputBar";
import { OperatorMessageStream } from "./OperatorMessageStream";
import { PatientChatContextPane } from "./PatientChatContextPane";
import { QuickClinicalInsertBar } from "./QuickClinicalInsertBar";
import { QuickBookingDrawer } from "../../schedule/QuickBookingDrawer";
import { useOptionalAppLogicContext } from "../../../contexts/AppLogicContext";
import { showToast } from "../../GlobalToast";
import { DenteDrawer } from "../../ui/DenteDrawer";
import { DenteEmptyState } from "../../ui/DenteEmptyState";
import { QuickRepliesDrawer } from "./QuickRepliesDrawer";
import type { OmnichannelOperatorDeskProps } from "./types";
import type { UseOmnichannelOperatorDeskReturn } from "./useOmnichannelOperatorDesk";

export interface OmnichannelOperatorDeskViewProps extends OmnichannelOperatorDeskProps {
	desk: UseOmnichannelOperatorDeskReturn;
}

export function OmnichannelOperatorDeskView({
	className = "",
	onOpenPatientCard,
	desk,
}: OmnichannelOperatorDeskViewProps) {
	const {
		conversations,
		filteredConversations,
		selectedKey,
		isLoadingList,
		inboxError,
		unlinkedCount,
		channelFilter,
		statusFilter,
		searchQuery,
		isMobileThreadOpen,
		activeConv,
		messages,
		isLoadingMessages,
		inputText,
		isSending,
		operatorName,
		messagesEndRef,
		isQuickBookingOpen,
		bookingDate,
		bookingTime,
		bookingReason,
		bookingDoctorId,
		bookingSendConfirmation,
		isBookingSubmitting,
		doctorsList,
		isLinkPatientModalOpen,
		newPatientFullName,
		newPatientPhone,
		isLinkingSubmitting,
		setSelectedKey,
		setIsMobileThreadOpen,
		fetchConversations,
		setChannelFilter,
		setStatusFilter,
		setSearchQuery,
		handleOpenQuickBooking,
		handleOpenLinkPatient,
		handleTakeover,
		handleRelease,
		handleSendMessage,
		setInputText,
		setOperatorName,
		setIsQuickBookingOpen,
		setBookingDate,
		setBookingTime,
		setBookingReason,
		setBookingDoctorId,
		setBookingSendConfirmation,
		handleQuickBookingSubmit,
		setIsLinkPatientModalOpen,
		setNewPatientFullName,
		setNewPatientPhone,
		handleLinkExistingPatient,
		handleLinkPatientSubmit,
	} = desk;
	const [isContextDrawerOpen, setIsContextDrawerOpen] = useState(false);
	const [contextRefreshKey, setContextRefreshKey] = useState(0);
	const optionalAppLogic = useOptionalAppLogicContext();
	const storeDashboard = useAppStore((s) => s.dashboard);
	const clinicDashboard = optionalAppLogic?.dashboard ?? storeDashboard ?? null;
	const clinicTimezone = useAppStore(
		(s) => s.clinicProfileDraft?.timezone ?? s.dashboard?.clinicSettings?.profile?.timezone,
	);
	const resolvedClinicTz = resolveClinicTimeZone(clinicTimezone);

	const handleInsertText = (snippet: string) => {
		setInputText(inputText.trim().length > 0 ? `${inputText.trimEnd()}\n${snippet}` : snippet);
	};

	const handleOperatorSend = async (customText?: string) => {
		await handleSendMessage(customText);
		setContextRefreshKey((n) => n + 1);
	};

	const handleOperatorTakeover = async () => {
		await handleTakeover();
		setContextRefreshKey((n) => n + 1);
	};

	return (
		<div
			className={`flex flex-col md:flex-row flex-1 h-full md:min-h-[480px] min-h-0 w-full rounded-2xl max-md:rounded-xl bg-[var(--paper,#ffffff)] shadow-sm overflow-hidden text-[var(--ink,#0f172a)] ${className}`}
			data-testid="omnichannel-operator-desk"
		>
			{/* ════════════ LEFT COLUMN: CONVERSATION LIST ════════════ */}
			<ChannelConversationList
				conversations={conversations}
				filteredConversations={filteredConversations}
				selectedKey={selectedKey}
				isLoadingList={isLoadingList}
				inboxError={inboxError}
				unlinkedCount={unlinkedCount}
				channelFilter={channelFilter}
				statusFilter={statusFilter}
				searchQuery={searchQuery}
				isMobileThreadOpen={isMobileThreadOpen}
				onSelectConversation={(key) => {
					setSelectedKey(key);
					setIsMobileThreadOpen(true);
				}}
				onRefresh={fetchConversations}
				onSetChannelFilter={setChannelFilter}
				onSetStatusFilter={setStatusFilter}
				onSetSearchQuery={setSearchQuery}
			/>

			{/* ════════════ CENTER COLUMN: CHAT WINDOW ════════════ */}
			<div
				className={`flex-1 min-w-0 min-h-0 flex flex-col bg-[var(--paper,#ffffff)] ${
					!isMobileThreadOpen ? "hidden md:flex" : "flex"
				} overflow-hidden`}
			>
				{activeConv ? (
					<>
						<OperatorMessageStream
							activeConv={activeConv}
							messages={messages}
							isLoadingMessages={isLoadingMessages}
							operatorName={operatorName}
							messagesEndRef={messagesEndRef}
							onCloseMobileThread={() => setIsMobileThreadOpen(false)}
							onOpenPatientCard={onOpenPatientCard}
							onOpenQuickBooking={handleOpenQuickBooking}
							onOpenLinkPatient={handleOpenLinkPatient}
							onOpenContextDrawer={() => setIsContextDrawerOpen(true)}
							onTakeover={handleOperatorTakeover}
							onRelease={handleRelease}
						/>

						{/* Быстрая вставка: свободные окна, смета, СБП, адрес */}
						<QuickClinicalInsertBar
							patientId={activeConv.patientId}
							patientName={activeConv.patientName}
							onInsertText={handleInsertText}
						/>

						{/* Quick Response Clinical Templates */}
						<QuickRepliesDrawer onSelectReply={handleOperatorSend} />

						{/* Bottom Send Bar */}
						<OperatorInputBar
							inputText={inputText}
							isSending={isSending}
							operatorName={operatorName}
							onInputChange={setInputText}
							onOperatorNameChange={setOperatorName}
							onSendMessage={() => {
								void handleOperatorSend();
							}}
						/>
					</>
				) : (
					/* No Active Conversation Selected */
					<div className="h-full flex items-center justify-center p-6">
						<DenteEmptyState
							illustration="communications"
							title="Выберите диалог из списка слева"
							description="Обращения пациентов из Telegram, ВКонтакте, WhatsApp и MAX поступают сюда в единую ленту."
						/>
					</div>
				)}
			</div>

			{/* ════════════ RIGHT COLUMN (>=1280px): PATIENT CONTEXT ════════════ */}
			<div className="hidden xl:flex w-[264px] 2xl:w-[300px] shrink-0 border-l border-[var(--line)] min-h-0 flex-col">
				<PatientChatContextPane
					activeConv={activeConv ?? null}
					onOpenPatientCard={onOpenPatientCard}
					onOpenQuickBooking={handleOpenQuickBooking}
					onOpenLinkPatient={handleOpenLinkPatient}
					onInsertTextToComposer={handleInsertText}
					externalRefreshKey={contextRefreshKey}
				/>
			</div>

			<DenteDrawer
				open={isContextDrawerOpen}
				onClose={() => setIsContextDrawerOpen(false)}
				title="Контекст пациента"
				widthPx={360}
				testId="chat-context-drawer"
			>
				<PatientChatContextPane
					activeConv={activeConv ?? null}
					onOpenPatientCard={onOpenPatientCard}
					onOpenQuickBooking={() => {
						setIsContextDrawerOpen(false);
						handleOpenQuickBooking();
					}}
					onOpenLinkPatient={() => {
						setIsContextDrawerOpen(false);
						handleOpenLinkPatient();
					}}
					onInsertTextToComposer={(text) => {
						handleInsertText(text);
						setIsContextDrawerOpen(false);
					}}
					externalRefreshKey={contextRefreshKey}
				/>
			</DenteDrawer>

			{/* ════════════ CANONICAL SSOT: QUICK APPOINTMENT BOOKING DRAWER (MANDATE 8e / 8aq) ════════════ */}
			<QuickBookingDrawer
				key={activeConv?.key ?? "none"}
				isOpen={isQuickBookingOpen}
				onClose={() => setIsQuickBookingOpen(false)}
				dashboard={clinicDashboard}
				setDashboard={(nextDashboard) => {
					useAppStore.getState().setDashboard(nextDashboard);
				}}
				initialSlot={activeConv ? {
					patientId: activeConv.patientId,
					patientName: activeConv.patientName || activeConv.senderName,
					patientPhone: activeConv.phone || (activeConv.senderId.startsWith("79") ? `+${activeConv.senderId}` : null),
					doctorUserId: bookingDoctorId || null,
					dateKey: bookingDate,
					startTime: bookingTime,
					reason: bookingReason || "Запись из чата",
				} : null}
				onAppointmentCreated={(appt) => {
					setIsQuickBookingOpen(false);
					const parsed = new Date(appt.startsAt);
					const dateFormatted = Number.isNaN(parsed.getTime())
						? appt.startsAt
						: parsed.toLocaleString("ru-RU", {
								day: "numeric",
								month: "long",
								hour: "2-digit",
								minute: "2-digit",
								timeZone: resolvedClinicTz,
							});
					showToast(`✓ Запись на приём оформлена на ${dateFormatted}!`, "success");
				}}
			/>

			{/* ════════════ MODAL: LINK / CREATE PATIENT (MANDATE 8e) ════════════ */}
			<LinkPatientModal
				key={activeConv?.key ?? "none"}
				isOpen={isLinkPatientModalOpen}
				activeConv={activeConv}
				newPatientFullName={newPatientFullName}
				newPatientPhone={newPatientPhone}
				isLinkingSubmitting={isLinkingSubmitting}
				onClose={() => setIsLinkPatientModalOpen(false)}
				onFullNameChange={setNewPatientFullName}
				onPhoneChange={setNewPatientPhone}
				onSubmit={handleLinkPatientSubmit}
				onLinkExisting={handleLinkExistingPatient}
			/>
		</div>
	);
}
