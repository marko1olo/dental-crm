import { useCallback, useMemo, useState } from "react";
import { useClinicLocale } from "../../../i18n/ClinicLocaleContext";
import { formatMajorDisplayMoney } from "../../../i18n/formatDisplayMoney";
import {
	calculatePatientFinancialStatus,
	resolvePatientUpcomingAppointment,
} from "../../../store/telephonyStore";
import { buildQuickTemplates } from "../../chat/whatsAppChatTemplates";
import { executeBookAppointmentFromChat } from "../bookFromChatAutonomy";
import type {
	ActivePatient, ActiveSection, MobileCommunicationsMessengerProps, MobilePatientDialogSummary,
} from "./types";
import { useMobileChatThread } from "./useMobileChatThread";
import { useMobileDialogsFeed } from "./useMobileDialogsFeed";
import { useMobileMessageSender } from "./useMobileMessageSender";

export function resolveInitialMobileMessengerSection(
	tasks?: readonly { readonly status?: string | null | undefined }[] | null,
): ActiveSection {
	if (!tasks || tasks.length === 0) return "dialogs";
	const hasOpenTask = tasks.some(
		(t) =>
			t.status === "needs_call" ||
			t.status === "open" ||
			t.status === "pending" ||
			t.status === "in_progress",
	);
	return hasOpenTask ? "tasks" : "dialogs";
}

export function useMobileMessengerLogic({
	dashboard,
	initialPatientId = null,
	communicationChannelLabels = {
		whatsapp: "WhatsApp", telegram: "Telegram", sms: "SMS",
		max: "MAX", phone: "Телефон", email: "Email",
		vk: "ВКонтакте", in_person: "Лично",
	},
}: MobileCommunicationsMessengerProps) {
	const [activeSection, setActiveSection] = useState<ActiveSection>(() =>
		resolveInitialMobileMessengerSection(dashboard?.communicationTasks),
	);
	const [selectedPatientId, setSelectedPatientId] = useState<string | null>(initialPatientId);

	const feed = useMobileDialogsFeed(dashboard);

	const activePatient: ActivePatient | null = useMemo(() => {
		if (!selectedPatientId) return null;
		const fromDialogs = feed.serverDialogs.find((d) => d.patientId === selectedPatientId);
		const fromStore = dashboard?.patients?.find((p) => p.id === selectedPatientId);
		return {
			id: selectedPatientId,
			fullName: fromStore?.fullName || fromDialogs?.patientName || "",
			phone: fromStore?.phone || fromDialogs?.patientPhone || "",
		};
	}, [selectedPatientId, feed.serverDialogs, dashboard?.patients]);

	const patientObj = useMemo(() => {
		if (!selectedPatientId || !dashboard?.patients) return null;
		return dashboard.patients.find((p) => p.id === selectedPatientId) || null;
	}, [selectedPatientId, dashboard?.patients]);

	const patientInsight = useMemo(() => {
		if (!selectedPatientId || !dashboard?.patientInsights) return null;
		return dashboard.patientInsights.find((pi) => pi.patientId === selectedPatientId) || null;
	}, [selectedPatientId, dashboard?.patientInsights]);

	const financialSummary = useMemo(() => {
		return calculatePatientFinancialStatus(
			patientObj,
			patientInsight,
			dashboard?.insuranceContracts,
		);
	}, [patientObj, patientInsight, dashboard?.insuranceContracts]);

	const clinicTimezone = dashboard?.clinicSettings?.profile?.timezone?.trim() || undefined;
	const upcomingAppointment = useMemo(() => {
		return resolvePatientUpcomingAppointment(
			selectedPatientId,
			dashboard?.appointments,
			dashboard?.clinicSettings?.staff,
			dashboard?.todayIso,
			clinicTimezone,
		);
	}, [selectedPatientId, dashboard?.appointments, dashboard?.clinicSettings?.staff, dashboard?.todayIso, clinicTimezone]);

	const activeTreatmentPlan = useMemo(() => {
		if (!patientInsight || typeof patientInsight !== "object") return null;
		const rec: Record<string, unknown> = Object.assign({}, patientInsight);
		const title = typeof rec.treatmentPlanTitle === "string" ? rec.treatmentPlanTitle : "";
		const totalRub = typeof rec.treatmentPlanTotalRub === "string" ? rec.treatmentPlanTotalRub : "0";
		if (title) {
			return { title, totalRub };
		}
		return null;
	}, [patientInsight]);

	const clinicLocale = useClinicLocale();
	const formattedDebt = useMemo(() => {
		if (!patientObj || !financialSummary.hasDebt) return "";
		if (clinicLocale.currencyCode === "RUB" && financialSummary.formattedDebt) {
			return financialSummary.formattedDebt;
		}
		return formatMajorDisplayMoney(financialSummary.debtRub, {
			currencyCode: clinicLocale.currencyCode,
			locale: clinicLocale.staffUiLocale,
			trimWholeFraction: true,
		});
	}, [patientObj, financialSummary, clinicLocale.currencyCode, clinicLocale.staffUiLocale]);

	const quickTemplates = useMemo(() => {
		return buildQuickTemplates({
			clinicName: dashboard?.clinicSettings?.profile?.clinicName?.trim() || "",
			clinicAddress: dashboard?.clinicSettings?.profile?.address?.trim() || "",
			clinicPhone: dashboard?.clinicSettings?.profile?.phone || "",
			clinicTimezone,
			currencyCode: clinicLocale.currencyCode,
			effectiveName: activePatient?.fullName || "",
			upcomingAppointment,
			financialSummary: {
				formattedDebt,
				debtRub: patientObj ? financialSummary.debtRub : null,
			},
			activeTreatmentPlan,
		});
	}, [
		dashboard?.clinicSettings,
		clinicTimezone,
		clinicLocale.currencyCode,
		activePatient,
		upcomingAppointment,
		patientObj,
		financialSummary,
		formattedDebt,
		activeTreatmentPlan,
	]);

	const sender = useMobileMessageSender(
		selectedPatientId, () => {}, communicationChannelLabels, quickTemplates,
	);
	const thread = useMobileChatThread(selectedPatientId, sender.activeChannel, dashboard);

	sender.handleSendMessage = useMobileMessageSender(
		selectedPatientId, thread.setChatMessages, communicationChannelLabels, quickTemplates,
	).handleSendMessage;

	const handleSelectDialog = useCallback((dialog: MobilePatientDialogSummary) => {
		setSelectedPatientId(dialog.patientId);
		sender.setActiveChannel(dialog.channel === "max" || dialog.channel === "phone" ? "whatsapp" : dialog.channel);
	}, [sender]);

	const handleQuickBook = useCallback(() => {
		if (activePatient) executeBookAppointmentFromChat(activePatient, dashboard);
	}, [activePatient, dashboard]);

	return {
		activeSection, setActiveSection,
		channelFilter: feed.channelFilter, setChannelFilter: feed.setChannelFilter,
		searchQuery: feed.searchQuery, setSearchQuery: feed.setSearchQuery,
		isSearchOpen: feed.isSearchOpen, setIsSearchOpen: feed.setIsSearchOpen,
		selectedPatientId, setSelectedPatientId,
		serverDialogs: feed.serverDialogs, filteredDialogs: feed.filteredDialogs,
		chatMessages: thread.chatMessages, isFetchingChat: thread.isFetchingChat,
		isCurrentMobileIntercepted: thread.isCurrentMobileIntercepted,
		handleMobileTakeoverChat: thread.handleMobileTakeoverChat,
		chatLockNotice: thread.chatLockNotice,
		isChatLockedByMe: thread.isChatLockedByMe,
		handleReleaseChatLock: thread.handleReleaseChatLock,
		messagesEndRef: thread.messagesEndRef,
		inputText: sender.inputText, setInputText: sender.setInputText,
		activeChannel: sender.activeChannel, setActiveChannel: sender.setActiveChannel,
		attachedFileName: sender.attachedFileName, setAttachedFileName: sender.setAttachedFileName,
		isSendingMessage: sender.isSendingMessage,
		handleSendMessage: sender.handleSendMessage, handleToggleChannel: sender.handleToggleChannel,
		handleAttachFile: sender.handleAttachFile, handleFileChange: sender.handleFileChange,
		fileInputRef: sender.fileInputRef, handleRemoveAttachedFile: sender.handleRemoveAttachedFile,
		handleApplyTemplate: sender.handleApplyTemplate, textareaRef: sender.textareaRef,
		activePatient, quickTemplates, handleSelectDialog, handleQuickBook,
		communicationTasks: dashboard?.communicationTasks ?? [],
		communicationEvents: dashboard?.communicationEvents ?? [],
	};
}
