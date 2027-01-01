import {
	AlertTriangle,
	Bell,
	Calendar,
	CalendarCheck,
	CalendarX2,
	Check,
	CheckCheck,
	CreditCard,
	Filter,
	MessageSquare,
	Phone,
	PhoneMissed,
	ShieldCheck,
	Trash2,
	UserCheck,
	X,
} from "lucide-react";
import { useCallback, useMemo, useState } from "react";
import { sanitizeTelHref, type WorldCurrencyCode } from "@dental/shared";
import { formatInClinicTz, resolveClinicTimeZone } from "@dental/shared/time/clinicTime";
import { useClinicLocale } from "../../i18n/ClinicLocaleContext";
import { formatMajorDisplayMoney } from "../../i18n/formatDisplayMoney";
import { useOptionalAppLogicContext } from "../../contexts/AppLogicContext";
import { isDemoShowcaseMode } from "../../lib/demoMode";
import { navigateClinicHash } from "../../router/hashRouteBus";
import { type PatientReplyAlertResolution } from "../../services/communicationsApi";
import { clientLogger } from "../../services/logging/clientLogger";
import { useAppStore } from "../../store/appStore";
import { useClinicShellStore } from "../../store/useClinicShellStore";
import { usePatientStore } from "../../store/patientStore";
import {
	openWhatsAppChat,
	useTelephonyStore,
} from "../../store/telephonyStore";
import { parseStrictFiniteNumber } from "../../utils/strictNumberParsing";
import { executeBookAppointmentFromChat } from "../communications/bookFromChatAutonomy";
import { showToast } from "../GlobalToast";
import { DenteBadge } from "../ui/DenteBadge";
import { DenteButton } from "../ui/DenteButton";
import {
	buildPatientReplyAlertViewModel,
	canAcknowledgePatientReplyAlertsForRole,
	canFetchPatientReplyAlertsForRole,
	type PatientReplyAlertBadgeTone,
	type PatientReplyAlertDto,
} from "./patientReplyAlerts";
import { usePatientReplyAlertsFeed } from "./usePatientReplyAlertsFeed";

export type NotificationCategory =
	| "all"
	| "critical"
	| "patient_reply"
	| "confirmed"
	| "call"
	| "whatsapp"
	| "appointment"
	| "financial"
	| "lab";

export interface PatientNotificationItem {
	id: string;
	category: "call" | "whatsapp" | "appointment" | "financial" | "lab" | "patient_reply";
	title: string;
	description: string;
	timestamp: string;
	isRead: boolean;
	patientId?: string | null;
	patientName?: string | null;
	phone?: string | null;
	priority?: "normal" | "urgent" | "critical";
	actionType?: "call" | "whatsapp" | "patient_card" | "schedule" | "communications";
	alertId?: string | null | undefined;
	alertDomain?: string | undefined;
	alertBadgeLabel?: string | undefined;
	alertBadgeTone?: PatientReplyAlertBadgeTone | undefined;
	alertSortRank?: number | undefined;
}

export interface PatientNotificationCenterProps {
	className?: string;
	onClose?: () => void;
	compactMode?: boolean;
	extraNotifications?: readonly PatientNotificationItem[] | undefined;
	patientReplyAlerts?: readonly PatientReplyAlertDto[] | undefined;
	patientReplyLoading?: boolean | undefined;
	patientReplyError?: string | null | undefined;
	onRetryPatientReplyAlerts?: (() => void) | undefined;
	onAcknowledgePatientReplyAlert?:
		| ((alertId: string, resolution?: PatientReplyAlertResolution) => Promise<void> | void)
		| undefined;
	isSoloDoctor?: boolean | undefined;
	canAcknowledgePatientReplyAlerts?: boolean | undefined;
	currencyCode?: WorldCurrencyCode | undefined;
	locale?: string | undefined;
}

export interface BuildNotificationsInput {
	readonly callHistory?: readonly {
		readonly id: string;
		readonly timestamp?: string | undefined;
		readonly status?: string | undefined;
		readonly acutePain?: boolean | undefined;
		readonly phone: string;
		readonly patientName?: string | null | undefined;
	}[] | undefined;
	readonly appointments?: readonly {
		readonly id: string;
		readonly startsAt?: string | undefined;
		readonly patientId?: string | null | undefined;
		readonly status?: string | undefined;
		readonly confirmationStatus?: string | undefined;
	}[] | undefined;
	readonly patients?: readonly {
		readonly id: string;
		readonly fullName: string;
		readonly phone?: string | null | undefined;
		readonly balanceRub?: number | string | null | undefined;
		readonly updatedAt?: string | undefined;
	}[] | undefined;
	readonly extraNotifications?: readonly PatientNotificationItem[] | undefined;
	readonly patientReplyAlerts?: readonly PatientReplyAlertDto[] | undefined;
	readonly isSoloDoctor?: boolean | undefined;
	readonly readIds: ReadonlySet<string>;
	readonly clearedAt?: number | undefined;
	readonly currencyCode?: WorldCurrencyCode | undefined;
	readonly locale?: string | undefined;
}

function normalizePhoneTail(raw: string | null | undefined): string {
	const digits = String(raw || "").replace(/\D/g, "");
	return digits.length >= 10 ? digits.slice(-10) : digits;
}

function formatWaitDurationRu(timestampIso: string): string {
	const ts = Date.parse(timestampIso);
	if (!Number.isFinite(ts)) return "";
	const diffMinutes = Math.max(0, Math.floor((Date.now() - ts) / 60_000));
	if (diffMinutes < 1) return "только что";
	if (diffMinutes < 60) return `ждёт ${diffMinutes} мин`;
	const hours = Math.floor(diffMinutes / 60);
	const mins = diffMinutes % 60;
	if (hours < 24) return mins > 0 ? `ждёт ${hours} ч ${mins} мин` : `ждёт ${hours} ч`;
	const days = Math.floor(hours / 24);
	return `ждёт ${days} дн.`;
}

export function buildAndSortNotifications({
	callHistory,
	appointments,
	patients,
	extraNotifications = [],
	patientReplyAlerts = [],
	isSoloDoctor = false,
	readIds,
	clearedAt = 0,
	currencyCode,
	locale,
}: BuildNotificationsInput): PatientNotificationItem[] {
	const items: PatientNotificationItem[] = [];
	const patientsByPhone = new Map<string, { id: string; fullName: string }>();
	for (const p of patients ?? []) {
		const tail = normalizePhoneTail(p.phone);
		if (tail.length >= 7) {
			patientsByPhone.set(tail, { id: p.id, fullName: p.fullName });
		}
	}

	// 1. Звонки из callHistory (пропущенные вызовы и экстренная острая боль)
	if (callHistory && callHistory.length > 0) {
		for (const c of callHistory) {
			const callTs = c.timestamp ? new Date(c.timestamp).getTime() : 0;
			if (callTs < clearedAt) continue;

			if (c.status === "missed" || c.acutePain) {
				const isCritical = Boolean(c.acutePain);
				const matched = patientsByPhone.get(normalizePhoneTail(c.phone));
				const resolvedName = c.patientName?.trim() || matched?.fullName?.trim() || "";
				items.push({
					id: `call-${c.id}`,
					category: "call",
					title: isCritical ? "Экстренный вызов (Острая боль)" : "Пропущенный вызов",
					description: `Входящий звонок: ${c.phone}${resolvedName ? ` (${resolvedName})` : ""}`,
					timestamp: c.timestamp || new Date().toISOString(),
					isRead: readIds.has(`call-${c.id}`),
					patientId: matched?.id ?? null,
					phone: c.phone,
					patientName: resolvedName || null,
					priority: isCritical ? "critical" : "urgent",
					actionType: "call",
				});
			}
		}
	}

	// 2. Расписание из dashboard?.appointments (критические отмены и подтверждения)
	const patientsMap = new Map((patients ?? []).map((p) => [p.id, p.fullName]));
	if (Array.isArray(appointments) && appointments.length > 0) {
		for (const apt of appointments) {
			const aptTs = apt.startsAt ? new Date(apt.startsAt).getTime() : 0;
			if (aptTs < clearedAt) continue;

			const patientName = apt.patientId ? (patientsMap.get(apt.patientId)?.trim() || "") : "";
			const timeStr = apt.startsAt ? new Date(apt.startsAt).toLocaleTimeString("ru-RU", { hour: "2-digit", minute: "2-digit" }) : "";
			const timestamp = apt.startsAt || new Date().toISOString();

			if (apt.status === "cancelled") {
				items.push({
					id: `appt-cancel-${apt.id}`,
					category: "appointment",
					title: "Отмена визита",
					description: patientName
						? `${patientName}: отмена приёма на ${timeStr}`
						: `Отмена приёма на ${timeStr}`,
					timestamp,
					isRead: readIds.has(`appt-cancel-${apt.id}`),
					patientId: apt.patientId,
					patientName: patientName || null,
					priority: "critical",
					actionType: "schedule",
				});
			} else if (
				apt.status === "confirmed" ||
				("confirmationStatus" in apt && apt.confirmationStatus === "confirmed")
			) {
				items.push({
					id: `appt-confirm-${apt.id}`,
					category: "appointment",
					title: "Приём подтверждён",
					description: patientName
						? `${patientName}: подтверждение визита на ${timeStr}`
						: `Подтверждение визита на ${timeStr}`,
					timestamp,
					isRead: readIds.has(`appt-confirm-${apt.id}`),
					patientId: apt.patientId,
					patientName: patientName || null,
					priority: "normal",
					actionType: "schedule",
				});
			}
		}
	}

	// 3. Задолженности из dashboard?.patients
	if (Array.isArray(patients) && patients.length > 0) {
		for (const p of patients) {
			if (p.balanceRub === null || p.balanceRub === undefined || p.balanceRub === "") continue;
			const balance = parseStrictFiniteNumber(p.balanceRub);
			if (balance === null) {
				clientLogger.warn("[PatientNotificationCenter] Invalid patient balanceRub", {
					patientId: p.id,
					rawBalance: p.balanceRub,
				});
				continue;
			}
			if (balance < 0) {
				const debtRub = Math.abs(balance);
				items.push({
					id: `debt-${p.id}`,
					category: "financial",
					title: "Задолженность по счёту",
					description: `${p.fullName}: долг ${formatMajorDisplayMoney(debtRub, {
						currencyCode,
						locale,
						trimWholeFraction: true,
					})}`,
					timestamp: p.updatedAt || new Date().toISOString(),
					isRead: readIds.has(`debt-${p.id}`),
					patientId: p.id,
					patientName: p.fullName,
					priority: debtRub >= 10000 ? "critical" : "urgent",
					actionType: "patient_card",
				});
			}
		}
	}

	// 4. Живые события из WS (просмотр и подпись планов лечения)
	for (const ext of extraNotifications) {
		const ts = ext.timestamp ? new Date(ext.timestamp).getTime() : 0;
		if (ts < clearedAt) continue;
		items.push({
			...ext,
			isRead: ext.isRead || readIds.has(ext.id),
		});
	}

	// 5. Классифицированные ответы пациентов (острая боль, жалобы, отписки, запросы)
	for (const alert of patientReplyAlerts) {
		const ts = alert.createdAt ? new Date(alert.createdAt).getTime() : 0;
		if (ts < clearedAt) continue;
		const vm = buildPatientReplyAlertViewModel(alert, {
			isSoloDoctor,
			readIds,
		});
		const linkedPatientName = alert.patientId
			? (patientsMap.get(alert.patientId)?.trim() || null)
			: null;
		items.push({
			id: `reply-alert-${alert.id}`,
			category: "patient_reply",
			title: vm.title,
			description: vm.description,
			timestamp: vm.timestamp,
			isRead: vm.isRead,
			patientId: vm.patientId,
			patientName: linkedPatientName,
			priority: vm.priority,
			actionType: "communications",
			alertId: vm.alertId,
			alertDomain: vm.alertDomain,
			alertBadgeLabel: vm.badgeLabel,
			alertBadgeTone: vm.badgeTone,
			alertSortRank: vm.sortRank,
		});
	}

	// Сортировка: непрочитанные первыми; критичные ответы (острая боль) выше обычных; далее по времени
	return items.sort((a, b) => {
		if (a.isRead !== b.isRead) return a.isRead ? 1 : -1;
		const rankA =
			a.category === "patient_reply" && a.alertSortRank !== undefined
				? a.alertSortRank
				: a.priority === "critical"
					? 0
					: a.priority === "urgent"
						? 2
						: 4;
		const rankB =
			b.category === "patient_reply" && b.alertSortRank !== undefined
				? b.alertSortRank
				: b.priority === "critical"
					? 0
					: b.priority === "urgent"
						? 2
						: 4;
		if (rankA !== rankB) return rankA - rankB;
		return new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime();
	});
}

export function filterNotificationsByCategory(
	notifications: readonly PatientNotificationItem[],
	activeCategory: NotificationCategory,
): PatientNotificationItem[] {
	if (activeCategory === "all") return [...notifications];
	if (activeCategory === "critical") return notifications.filter((n) => n.priority === "critical");
	if (activeCategory === "confirmed") {
		return notifications.filter(
			(n) => n.category === "appointment" && n.title.includes("подтвержд"),
		);
	}
	return notifications.filter((n) => n.category === activeCategory);
}

export function markAllNotificationIdsRead(
	prevReadIds: ReadonlySet<string>,
	notifications: readonly PatientNotificationItem[],
): Set<string> {
	const next = new Set(prevReadIds);
	for (const n of notifications) {
		next.add(n.id);
	}
	return next;
}

/**
 * Центр уведомлений клиники (Patient & Clinical Notification Center).
 *
 * Инварианты:
 * 1. Реактивная синхронизация с callHistory, отменами/подтверждениями визитов и задолженностями.
 * 2. Честный набор номера: вызов нативного tel: и открытие софтфона без симуляции incoming call.
 * 3. 0 мультяшных эмодзи (Мандат 8d п. 7) — строго векторные иконки Lucide.
 * 4. Клиническая плотность UI (тулбары и кнопки 32–36px на десктопе).
 * 5. Без матрешек (глубина карточек <= 1): плоский список со строгими разделителями.
 * 6. Пакетное действие «Прочитать все» и фильтрация по критичности (отмены / подтверждения).
 */
export function PatientNotificationCenter({
	className = "",
	onClose,
	compactMode = false,
	extraNotifications = [],
	patientReplyAlerts,
	patientReplyLoading,
	patientReplyError,
	onRetryPatientReplyAlerts,
	onAcknowledgePatientReplyAlert,
	isSoloDoctor,
	canAcknowledgePatientReplyAlerts,
	currencyCode,
	locale,
}: PatientNotificationCenterProps) {
	const ctx = useOptionalAppLogicContext();
	const clinicLocale = useClinicLocale();
	const effectiveCurrency = currencyCode ?? clinicLocale.currencyCode;
	const effectiveLocale = locale ?? (currencyCode ? undefined : clinicLocale.staffUiLocale);
	const dashboard = ctx?.dashboard;
	const storeRole = useClinicShellStore((s) => s.selectedWorkspaceRole);
	const storeClinicMode = useClinicShellStore((s) => s.clinicMode);
	const clinicTimezone = resolveClinicTimeZone(
		dashboard?.clinicSettings?.profile?.timezone,
	);

	const setSelectedPatientId = usePatientStore((s) => s.setSelectedPatientId);
	const setCurrentView = useAppStore((s) => s.setCurrentView);
	const openCallDrawer = useTelephonyStore((s) => s.openCallDrawer);
	const callHistory = useTelephonyStore((s) => s.callHistory);

	const [activeCategory, setActiveCategory] = useState<NotificationCategory>("all");
	const [readIds, setReadIds] = useState<Set<string>>(() => new Set());
	const [clearedAt, setClearedAt] = useState<number>(0);
	const [acknowledgingId, setAcknowledgingId] = useState<string | null>(null);
	const [acknowledgeError, setAcknowledgeError] = useState<string | null>(null);

	const isControlledAlerts = patientReplyAlerts !== undefined;
	const canSelfFetch =
		!isControlledAlerts &&
		typeof window !== "undefined" &&
		!isDemoShowcaseMode() &&
		canFetchPatientReplyAlertsForRole(storeRole);
	const sharedFeed = usePatientReplyAlertsFeed(canSelfFetch);

	const effectiveAlerts = isControlledAlerts ? patientReplyAlerts : sharedFeed.items;
	const effectiveLoading = isControlledAlerts ? Boolean(patientReplyLoading) : sharedFeed.isLoading;
	const effectiveError = isControlledAlerts ? (patientReplyError ?? null) : sharedFeed.error;
	const effectiveIsSoloDoctor =
		isSoloDoctor ?? (sharedFeed.clinicMode === "solo_doctor" || storeClinicMode === "solo_doctor");
	const effectiveCanAck =
		canAcknowledgePatientReplyAlerts ??
		canAcknowledgePatientReplyAlertsForRole(storeRole, effectiveIsSoloDoctor);

	const handleRetryReplyAlerts = useCallback(() => {
		if (onRetryPatientReplyAlerts) {
			onRetryPatientReplyAlerts();
		} else {
			sharedFeed.refresh();
		}
	}, [onRetryPatientReplyAlerts, sharedFeed]);

	const handleAcknowledgeAlert = useCallback(
		async (
			alertId: string,
			resolution: PatientReplyAlertResolution = "acknowledged",
		) => {
			if (!alertId || acknowledgingId === alertId) return;
			setAcknowledgingId(alertId);
			setAcknowledgeError(null);
			try {
				if (onAcknowledgePatientReplyAlert) {
					await onAcknowledgePatientReplyAlert(alertId, resolution);
				} else {
					await sharedFeed.acknowledge(alertId, resolution);
				}
				setReadIds((prev) => new Set(prev).add(`reply-alert-${alertId}`));
				const toastMessage =
					resolution === "confirm_opt_out"
						? "Отписка подтверждена"
						: resolution === "restore_consent"
							? "Пациент оставлен в рассылке"
							: "Оповещение отмечено как обработанное";
				showToast(toastMessage, "info");
			} catch (err: unknown) {
				const msg =
					err instanceof Error
						? err.message
						: "Не удалось отметить оповещение";
				clientLogger.warn("[PatientNotificationCenter] Acknowledge failed", {
					alertId,
					message: msg,
				});
				setAcknowledgeError(msg);
				showToast(msg, "error");
			} finally {
				setAcknowledgingId(null);
			}
		},
		[acknowledgingId, onAcknowledgePatientReplyAlert, sharedFeed],
	);

	const notifications = useMemo<PatientNotificationItem[]>(
		() =>
			buildAndSortNotifications({
				callHistory,
				appointments: dashboard?.appointments,
				patients: dashboard?.patients,
				extraNotifications,
				patientReplyAlerts: effectiveAlerts,
				isSoloDoctor: effectiveIsSoloDoctor,
				readIds,
				clearedAt,
				currencyCode: effectiveCurrency,
				locale: effectiveLocale,
			}),
		[
			callHistory,
			dashboard?.appointments,
			dashboard?.patients,
			extraNotifications,
			effectiveAlerts,
			effectiveIsSoloDoctor,
			readIds,
			clearedAt,
			effectiveCurrency,
			effectiveLocale,
		],
	);

	const unreadCount = useMemo(
		() => notifications.filter((n) => !n.isRead).length,
		[notifications],
	);

	const filteredNotifications = useMemo(
		() => filterNotificationsByCategory(notifications, activeCategory),
		[notifications, activeCategory],
	);

	const primaryAlertId = useMemo(
		() =>
			filteredNotifications.find(
				(n) => !n.isRead && n.alertDomain === "patient_reply_urgent_pain",
			)?.id ?? null,
		[filteredNotifications],
	);

	// Отметить единичное уведомление как прочитанное
	const handleMarkRead = (id: string) => {
		setReadIds((prev) => new Set(prev).add(id));
	};

	const handleMarkAllRead = () => {
		setReadIds((prev) => markAllNotificationIdsRead(prev, notifications));
		showToast("Все уведомления прочитаны", "info");
	};

	// Очистить журнал уведомлений
	const handleClearAll = () => {
		setClearedAt(Date.now());
		showToast("Журнал уведомлений очищен", "info");
	};

	// Обработка действий по уведомлению (честный вызов tel:, WhatsApp или переход)
	const handleNotificationAction = (notif: PatientNotificationItem) => {
		handleMarkRead(notif.id);

		if (notif.actionType === "call" && notif.phone) {
			const telHref = sanitizeTelHref(notif.phone);
			if (typeof window !== "undefined" && telHref) {
				window.open(telHref, "_self");
			}
			openCallDrawer();
			showToast(`Набор номера: ${notif.patientName || notif.phone}`, "info");
		} else if (notif.actionType === "whatsapp" && notif.phone) {
			const clinicTitle =
				dashboard?.clinicSettings?.profile?.clinicName?.trim() ||
				dashboard?.clinicName?.trim() ||
				"";
			const clinicGreeting = clinicTitle
				? `Вас приветствует стоматология «${clinicTitle}».`
				: "Вас приветствует ваша стоматологическая клиника.";
			openWhatsAppChat(
				notif.phone,
				`Здравствуйте, ${notif.patientName || ""}! ${clinicGreeting}`,
			);
			showToast(`Открыт диалог в WhatsApp (${notif.patientName || notif.phone})`, "info");
		} else if (notif.actionType === "schedule") {
			setCurrentView("schedule");
			showToast(`Открыто расписание: ${notif.title}`, "info");
		} else if (notif.actionType === "communications") {
			setCurrentView("communications");
			navigateClinicHash({
				view: "communications",
				subTab: "omnichannel",
				...(notif.patientId ? { patientId: notif.patientId } : {}),
				preserveParams: true,
			});
			onClose?.();
			showToast("Открыт пульт диалогов", "info");
		} else if (notif.patientId) {
			setSelectedPatientId(notif.patientId);
			setCurrentView("patients");
			navigateClinicHash({ view: "patients", patientId: notif.patientId, preserveParams: true });
			showToast(`Открыта карта: ${notif.patientName}`, "info");
		}
	};

	const handleQuickBookCall = (notif: PatientNotificationItem) => {
		handleMarkRead(notif.id);
		executeBookAppointmentFromChat(
			{
				id: notif.patientId ?? null,
				fullName: notif.patientName || (notif.phone ? `Пациент ${notif.phone}` : ""),
				phone: notif.phone || "",
				reason: notif.title,
			},
			dashboard,
		);
	};

	const handleOpenPatientFromNotif = (notif: PatientNotificationItem) => {
		if (!notif.patientId) return;
		handleMarkRead(notif.id);
		setSelectedPatientId(notif.patientId);
		setCurrentView("patients");
		navigateClinicHash({ view: "patients", patientId: notif.patientId, preserveParams: true });
		showToast(
			notif.patientName ? `Открыта карта: ${notif.patientName}` : "Открыта карта пациента",
			"info",
		);
	};

	return (
		<div
			className={`flex flex-col h-full w-full bg-[var(--paper-strong)] text-[var(--ink)] border border-[var(--line)] max-md:border-0 rounded-xl max-md:rounded-none shadow-xs max-md:shadow-none overflow-hidden font-sans ${className}`}
			data-testid="patient-notification-center"
		>
			{/* Верхняя шапка центра уведомлений */}
			<div className="flex items-center justify-between gap-2 px-3 sm:px-3.5 py-2 bg-[var(--paper-soft)] border-b border-[var(--line)]">
				<div className="flex items-center gap-2 min-w-0">
					<div className="w-7 h-7 rounded-lg bg-[var(--teal-soft)] flex items-center justify-center text-[var(--primary-text)] shrink-0">
						<Bell size={15} aria-hidden="true" />
					</div>
					<div className="min-w-0">
						<div className="flex items-center gap-1.5">
							<h3 className="text-xs sm:text-sm font-bold text-[var(--ink)] leading-tight m-0 whitespace-nowrap">
								Центр уведомлений
							</h3>
							{unreadCount > 0 && (
								<span className="px-1.5 py-0.5 rounded-full text-xs font-bold bg-[var(--bad-bg)] text-[var(--bad-fg)] border border-[var(--bad-fg)]/40 shrink-0">
									{unreadCount}
								</span>
							)}
						</div>
						{!compactMode && (
							<p className="hidden sm:block text-xs text-[var(--muted,#64748b)] m-0 leading-snug">
								Звонки, сообщения, отмены и подтверждения записей
							</p>
						)}
					</div>
				</div>

				<div className="flex items-center gap-1 shrink-0">
					{unreadCount > 0 && (
						<DenteButton
							type="button"
							variant="ghost"
							size="sm"
							onClick={handleMarkAllRead}
							leftIcon={<CheckCheck size={14} aria-hidden="true" />}
							className="text-[var(--primary-text)] whitespace-nowrap shrink-0 max-md:min-w-[44px] max-md:min-h-[44px] max-md:!px-2"
							title="Отметить все как прочитанные"
							aria-label="Прочитать все"
						>
							<span className="hidden sm:inline">Прочитать все</span>
						</DenteButton>
					)}

					{notifications.length > 0 && (
						<DenteButton
							type="button"
							variant="ghost"
							size="sm"
							onClick={handleClearAll}
							leftIcon={<Trash2 size={14} aria-hidden="true" />}
							className="text-[var(--muted,#64748b)] whitespace-nowrap shrink-0 max-md:min-w-[44px] max-md:min-h-[44px] max-md:!px-2"
							title="Очистить все уведомления"
							aria-label="Очистить все уведомления"
						>
							<span className="hidden sm:inline">Очистить</span>
						</DenteButton>
					)}

					{onClose && (
						<DenteButton
							type="button"
							variant="ghost"
							size="sm"
							onClick={onClose}
							className="max-md:min-w-[44px] max-md:min-h-[44px]"
							leftIcon={<X size={15} aria-hidden="true" />}
							aria-label="Закрыть уведомления"
						/>
					)}
				</div>
			</div>

			{/* Фильтры по важности и категориям */}
			<div className="relative border-b border-[var(--line,#e2e8f0)] bg-[var(--paper-soft,#f8fafc)]">
				<div className="flex items-center flex-nowrap gap-1.5 px-3 py-1.5 overflow-x-auto no-scrollbar max-md:pr-7">
				{(
					[
						{ id: "all", label: "Все", icon: <Filter size={12} /> },
						{ id: "critical", label: "Срочные", icon: <AlertTriangle size={12} /> },
						{ id: "patient_reply", label: "Ответы", icon: <MessageSquare size={12} /> },
						{ id: "confirmed", label: "Подтверждения", icon: <CalendarCheck size={12} /> },
						{ id: "call", label: "Звонки", icon: <Phone size={12} /> },
						{ id: "appointment", label: "Записи", icon: <Calendar size={12} /> },
						{ id: "financial", label: "Финансы", icon: <CreditCard size={12} /> },
					] as const
				).map((cat) => (
					<DenteButton
						key={cat.id}
						type="button"
						variant={activeCategory === cat.id ? "secondary" : "ghost"}
						size="sm"
						onClick={() => setActiveCategory(cat.id)}
						leftIcon={cat.icon}
						className={`h-7 min-h-[28px] max-md:min-h-[44px] px-2.5 whitespace-nowrap shrink-0 ${
							activeCategory === cat.id
								? "text-[var(--ink)]"
								: "text-[var(--muted,#64748b)]"
						}`}
					>
						{cat.label}
					</DenteButton>
				))}
				</div>
				<div
					aria-hidden="true"
					className="md:hidden pointer-events-none absolute inset-y-0 right-0 w-7 bg-gradient-to-l from-[var(--paper-soft)] to-transparent"
				/>
			</div>

			{/* Защита от спама: рекламные сообщения не уходят в течение 24 ч после сервисных */}
			<div
				className="flex items-start sm:items-center justify-between flex-wrap gap-x-2 gap-y-1 px-3 sm:px-3.5 py-1.5 bg-[var(--paper-soft,#f8fafc)] border-b border-[var(--line,#e2e8f0)] text-xs text-[var(--muted,#64748b)]"
				data-testid="notification-spam-guard-banner"
			>
				<div className="flex items-start sm:items-center gap-1.5 min-w-0 flex-1">
					<ShieldCheck size={14} className="text-[var(--primary-text)] shrink-0 mt-0.5 sm:mt-0" aria-hidden="true" />
					<span className="leading-snug">
						<strong>Защита от спама:</strong> рекламные сообщения не уходят в течение 24 ч после сервисных
					</span>
				</div>
				<span className="text-xs font-semibold bg-[var(--ok-bg)] px-2 py-0.5 rounded shrink-0 whitespace-nowrap">
					<span className="text-[var(--ok-fg)]">Активна · 24 ч</span>
				</span>
			</div>

			{/* Ошибка загрузки ответов пациентов (честный Retry без тихого catch) */}
			{(effectiveError || acknowledgeError) && (
				<div
					className="px-3.5 py-2 border-b border-[var(--bad-fg)]/25 bg-[var(--bad-bg)] text-xs text-[var(--bad-fg)] flex items-center justify-between gap-2"
					role="alert"
					data-testid="notification-reply-alerts-error"
				>
					<span className="min-w-0 break-words">
						{effectiveError
							? `Не удалось загрузить ответы пациентов: ${effectiveError}`
							: acknowledgeError}
					</span>
					<DenteButton
						type="button"
						variant="secondary"
						size="sm"
						className="shrink-0 max-md:min-h-[44px]"
						onClick={effectiveError ? handleRetryReplyAlerts : () => setAcknowledgeError(null)}
					>
						{effectiveError ? "Повторить" : "Скрыть"}
					</DenteButton>
				</div>
			)}

			{/* Плоский список уведомлений (БЕЗ МАТРЁШЕК, глубина <= 1) */}
			<div className="flex-1 overflow-y-auto divide-y divide-[var(--line,#e2e8f0)] bg-[var(--paper-strong,var(--paper,#ffffff))]">
				{effectiveLoading && filteredNotifications.length === 0 ? (
					<div className="py-10 text-center text-xs text-[var(--muted,#64748b)]">
						Загружаем ответы пациентов…
					</div>
				) : filteredNotifications.length === 0 ? (
					<div className="py-12 text-center text-xs text-[var(--muted,#64748b)] space-y-1.5">
						<Bell size={22} className="mx-auto opacity-40" aria-hidden="true" />
						<p className="m-0 font-medium">Нет новых уведомлений</p>
					</div>
				) : (
					filteredNotifications.map((item) => (
						<div
							key={item.id}
							data-testid={item.alertDomain ? `patient-reply-alert-${item.alertDomain}` : undefined}
							className={`p-2.5 sm:p-3 flex flex-col sm:flex-row sm:items-start justify-between gap-2 sm:gap-3 transition-colors border-l-4 ${
								item.isRead
									? "opacity-75 border-l-transparent hover:bg-[var(--paper-soft,#f8fafc)]"
									: item.alertDomain === "patient_reply_urgent_pain"
										? "border-l-[var(--bad-fg)] bg-[var(--bad-bg)]/35"
										: item.alertDomain === "patient_reply_complaint"
											? "border-l-[var(--warn-fg)] bg-[var(--warn-bg)]/35"
											: item.alertDomain === "patient_reply_opt_out"
												? "border-l-[var(--line)] bg-[var(--paper-soft,#f8fafc)]/70"
												: item.alertDomain === "patient_reply_opt_out_review"
													? "border-l-[var(--info-fg)]/60 bg-[var(--paper-strong,var(--paper,#ffffff))] hover:bg-[var(--paper-soft,#f8fafc)]"
													: item.alertDomain === "patient_reply_followup"
														? "border-l-transparent bg-[var(--paper-strong,var(--paper,#ffffff))] hover:bg-[var(--paper-soft,#f8fafc)]"
														: item.priority === "critical"
															? "border-l-[var(--bad-fg)] bg-[var(--bad-bg)]/25"
															: "border-l-[var(--primary)]/50 bg-[var(--paper-strong,var(--paper,#ffffff))] hover:bg-[var(--paper-soft,#f8fafc)]"
							}`}
						>
							<div className="flex items-start gap-2.5 min-w-0">
								<div
									className={`w-7 h-7 rounded-lg flex items-center justify-center shrink-0 mt-0.5 ${
										item.priority === "critical"
											? "bg-[var(--bad-bg)] text-[var(--bad-fg)] border border-[var(--bad-fg)]/30"
											: item.category === "patient_reply"
												? item.priority === "urgent"
													? "bg-[var(--warn-bg)] text-[var(--warn-fg)] border border-[var(--warn-fg)]/25"
													: "bg-[var(--info-bg)] text-[var(--info-fg)] border border-[var(--info-fg)]/25"
												: item.category === "call"
													? "bg-[var(--warn-bg)] text-[var(--warn-fg)] border border-[var(--warn-fg)]/30"
													: item.category === "whatsapp"
														? "bg-[var(--ok-bg)] text-[var(--ok-fg)] border border-[var(--ok-fg)]/30"
														: item.category === "financial"
															? "bg-[var(--violet-50)] text-[var(--violet-700)] border border-[var(--violet-200)]"
															: "bg-[var(--teal-soft)] text-[var(--primary-text)] border border-[var(--teal-ring)]"
									}`}
								>
									{item.priority === "critical" && item.category === "appointment" ? (
										<CalendarX2 size={14} aria-hidden="true" />
									) : item.category === "patient_reply" && item.priority === "critical" ? (
										<AlertTriangle size={14} aria-hidden="true" />
									) : item.category === "call" ? (
										<PhoneMissed size={14} aria-hidden="true" />
									) : item.category === "whatsapp" || item.category === "patient_reply" ? (
										<MessageSquare size={14} aria-hidden="true" />
									) : item.category === "financial" ? (
										<CreditCard size={14} aria-hidden="true" />
									) : (
										<CalendarCheck size={14} aria-hidden="true" />
									)}
								</div>

								<div className="min-w-0 space-y-0.5">
									<div className="flex items-center gap-1.5 flex-wrap">
										<span className="font-bold text-xs text-[var(--ink)] leading-tight">
											{item.title}
										</span>
										{item.alertBadgeLabel ? (
											<DenteBadge tone={item.alertBadgeTone ?? "info"}>
												{item.alertBadgeLabel}
											</DenteBadge>
										) : item.priority === "critical" ? (
											<DenteBadge tone="danger">Срочно</DenteBadge>
										) : null}
										{item.category === "appointment" && (
											<span className="px-1.5 py-0.5 rounded text-xs font-semibold bg-[var(--teal-soft)]">
												<span className="text-[var(--primary-text)]">Сервисное</span>
											</span>
										)}
										{!item.isRead && (
											<span className="w-1.5 h-1.5 rounded-full bg-[var(--primary)] shrink-0" />
										)}
									</div>
									<p className="text-xs text-[var(--ink)] leading-normal m-0 break-words">
										{item.patientName && !item.description.includes(item.patientName) ? (
											<>
												<strong className="font-semibold">{item.patientName}</strong>
												{" · "}
											</>
										) : null}
										{item.description}
									</p>
									<span className="text-xs font-mono text-[var(--muted,#64748b)] inline-block">
										{(() => {
											const parsed = new Date(item.timestamp);
											if (Number.isNaN(parsed.getTime())) return "";
											const formatted = formatInClinicTz(parsed, clinicTimezone, "DD.MM.YYYY HH:mm");
											if (item.category === "patient_reply" && !item.isRead) {
												const waitLabel = formatWaitDurationRu(item.timestamp);
												return waitLabel ? `${waitLabel} · ${formatted}` : formatted;
											}
											return formatted;
										})()}
									</span>
								</div>
							</div>

							{/* Кнопки действий (плотность 32–36px на ПК, >=44px на мобилке) */}
							<div className="flex items-center flex-wrap gap-1.5 shrink-0">
								{item.actionType === "communications" && (
									<>
										{item.id === primaryAlertId ? (
											<DenteButton
												type="button"
												variant="primary"
												size="sm"
												className="max-md:min-h-[44px]"
												onClick={() => handleNotificationAction(item)}
												leftIcon={<MessageSquare size={13} className="text-current" aria-hidden="true" />}
												data-testid={`notif-open-chat-${item.id}`}
											>
												Открыть чат
											</DenteButton>
										) : (
											<DenteButton
												type="button"
												variant="secondary"
												size="sm"
												className="max-md:min-h-[44px]"
												onClick={() => handleNotificationAction(item)}
												leftIcon={<MessageSquare size={13} className="text-[var(--primary-text)]" aria-hidden="true" />}
												data-testid={`notif-open-chat-${item.id}`}
											>
												Открыть чат
											</DenteButton>
										)}
										{item.patientId && (
											<DenteButton
												type="button"
												variant="secondary"
												size="sm"
												className="max-md:min-h-[44px]"
												onClick={() => handleOpenPatientFromNotif(item)}
												leftIcon={<UserCheck size={13} className="text-[var(--ink-muted)]" aria-hidden="true" />}
												data-testid={`notif-patient-card-${item.id}`}
											>
												Открыть карту
											</DenteButton>
										)}
										{!item.isRead && item.alertId && effectiveCanAck && item.alertDomain === "patient_reply_opt_out_review" && (
											<>
												<DenteButton
													type="button"
													variant="secondary"
													size="sm"
													className="max-md:min-h-[44px]"
													loading={acknowledgingId === item.alertId}
													onClick={() => {
														if (item.alertId) {
															void handleAcknowledgeAlert(item.alertId, "confirm_opt_out");
														}
													}}
													data-testid={`notif-confirm-optout-${item.alertId}`}
												>
													Подтвердить отписку
												</DenteButton>
												<DenteButton
													type="button"
													variant="secondary"
													size="sm"
													className="max-md:min-h-[44px]"
													loading={acknowledgingId === item.alertId}
													onClick={() => {
														if (item.alertId) {
															void handleAcknowledgeAlert(item.alertId, "restore_consent");
														}
													}}
													data-testid={`notif-restore-consent-${item.alertId}`}
												>
													Оставить в рассылке
												</DenteButton>
											</>
										)}
										{!item.isRead && item.alertId && effectiveCanAck && item.alertDomain === "patient_reply_opt_out" && (
											<>
												<DenteButton
													type="button"
													variant="secondary"
													size="sm"
													className="max-md:min-h-[44px]"
													loading={acknowledgingId === item.alertId}
													onClick={() => {
														if (item.alertId) {
															void handleAcknowledgeAlert(item.alertId, "restore_consent");
														}
													}}
													data-testid={`notif-restore-consent-${item.alertId}`}
												>
													Вернуть в рассылку
												</DenteButton>
												<DenteButton
													type="button"
													variant="secondary"
													size="sm"
													className="max-md:min-h-[44px]"
													loading={acknowledgingId === item.alertId}
													onClick={() => {
														if (item.alertId) {
															void handleAcknowledgeAlert(item.alertId, "acknowledged");
														}
													}}
													leftIcon={<Check size={13} aria-hidden="true" />}
													data-testid={`notif-ack-${item.alertId}`}
												>
													Принято
												</DenteButton>
											</>
										)}
										{!item.isRead &&
											item.alertId &&
											effectiveCanAck &&
											item.alertDomain !== "patient_reply_opt_out_review" &&
											item.alertDomain !== "patient_reply_opt_out" && (
											<DenteButton
												type="button"
												variant="secondary"
												size="sm"
												className="max-md:min-h-[44px]"
												loading={acknowledgingId === item.alertId}
												onClick={() => {
													if (item.alertId) {
														void handleAcknowledgeAlert(item.alertId, "acknowledged");
													}
												}}
												leftIcon={<Check size={13} aria-hidden="true" />}
												data-testid={`notif-ack-${item.alertId}`}
											>
												Принято
											</DenteButton>
										)}
									</>
								)}

								{item.actionType === "call" && (
									<>
										<DenteButton
											type="button"
											variant="secondary"
											size="sm"
											className="max-md:min-w-[44px] max-md:min-h-[44px]"
											onClick={() => handleNotificationAction(item)}
											leftIcon={<Phone size={13} aria-hidden="true" />}
											title="Набрать номер"
											aria-label="Набрать номер"
										>
											<span className="hidden sm:inline">Звонок</span>
										</DenteButton>
										<DenteButton
											type="button"
											variant="secondary"
											size="sm"
											className="max-md:min-w-[44px] max-md:min-h-[44px]"
											onClick={() => handleQuickBookCall(item)}
											leftIcon={<CalendarCheck size={13} className="text-[var(--primary-text)]" aria-hidden="true" />}
											title="Записать на приём"
											aria-label="Записать на приём"
											data-testid={`notif-book-call-${item.id}`}
										>
											<span className="hidden sm:inline">Записать</span>
										</DenteButton>
										{item.patientId && (
											<DenteButton
												type="button"
												variant="ghost"
												size="sm"
												className="max-md:min-w-[44px] max-md:min-h-[44px]"
												onClick={() => handleOpenPatientFromNotif(item)}
												leftIcon={<UserCheck size={13} className="text-[var(--primary-text)]" aria-hidden="true" />}
												title="Открыть карту пациента"
												aria-label="Открыть карту пациента"
												data-testid={`notif-patient-card-${item.id}`}
											>
												<span className="hidden sm:inline">Карта</span>
											</DenteButton>
										)}
									</>
								)}

								{item.actionType === "whatsapp" && (
									<DenteButton
										type="button"
										variant="secondary"
										size="sm"
										className="max-md:min-w-[44px] max-md:min-h-[44px]"
										onClick={() => handleNotificationAction(item)}
										leftIcon={<MessageSquare size={13} aria-hidden="true" />}
										title="Открыть диалог WhatsApp"
										aria-label="Открыть диалог WhatsApp"
									>
										<span className="hidden sm:inline">Чат</span>
									</DenteButton>
								)}

								{item.actionType === "schedule" && (
									<DenteButton
										type="button"
										variant="secondary"
										size="sm"
										className="max-md:min-w-[44px] max-md:min-h-[44px]"
										onClick={() => handleNotificationAction(item)}
										leftIcon={<Calendar size={13} className="text-[var(--primary-text)]" aria-hidden="true" />}
										title="Открыть расписание"
										aria-label="Открыть расписание"
									>
										<span className="hidden sm:inline">Расписание</span>
									</DenteButton>
								)}

								{item.actionType === "patient_card" && (
									<DenteButton
										type="button"
										variant="secondary"
										size="sm"
										className="max-md:min-w-[44px] max-md:min-h-[44px]"
										onClick={() => handleNotificationAction(item)}
										leftIcon={<UserCheck size={13} className="text-[var(--primary-text)]" aria-hidden="true" />}
										title="Открыть карту пациента"
										aria-label="Открыть карту пациента"
									>
										<span className="hidden sm:inline">Карта</span>
									</DenteButton>
								)}
							</div>
						</div>
					))
				)}
			</div>
		</div>
	);
}
