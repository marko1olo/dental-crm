import {
	AlertTriangle,
	Bell,
	Calendar,
	CalendarCheck,
	CalendarX2,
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
import { useMemo, useState } from "react";
import { useOptionalAppLogicContext } from "../../contexts/AppLogicContext";
import { navigateClinicHash } from "../../router/hashRouteBus";
import { clientLogger } from "../../services/logging/clientLogger";
import { useAppStore } from "../../store/appStore";
import { usePatientStore } from "../../store/patientStore";
import {
	openWhatsAppChat,
	useTelephonyStore,
} from "../../store/telephonyStore";
import { parseStrictRublesInput } from "../../utils/strictNumberParsing";
import { executeBookAppointmentFromChat } from "../communications/bookFromChatAutonomy";
import { showToast } from "../GlobalToast";
import { DenteButton } from "../ui/DenteButton";

export type NotificationCategory =
	| "all"
	| "critical"
	| "confirmed"
	| "call"
	| "whatsapp"
	| "appointment"
	| "financial"
	| "lab";

export interface PatientNotificationItem {
	id: string;
	category: "call" | "whatsapp" | "appointment" | "financial" | "lab";
	title: string;
	description: string;
	timestamp: string;
	isRead: boolean;
	patientId?: string | null;
	patientName?: string | null;
	phone?: string | null;
	priority?: "normal" | "urgent" | "critical";
	actionType?: "call" | "whatsapp" | "patient_card" | "schedule";
}

export interface PatientNotificationCenterProps {
	className?: string;
	onClose?: () => void;
	compactMode?: boolean;
	extraNotifications?: readonly PatientNotificationItem[] | undefined;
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
	readonly readIds: ReadonlySet<string>;
	readonly clearedAt?: number | undefined;
}

function normalizePhoneTail(raw: string | null | undefined): string {
	const digits = String(raw || "").replace(/\D/g, "");
	return digits.length >= 10 ? digits.slice(-10) : digits;
}

export function buildAndSortNotifications({
	callHistory,
	appointments,
	patients,
	extraNotifications = [],
	readIds,
	clearedAt = 0,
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
			const balance = parseStrictRublesInput(p.balanceRub);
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
					description: `${p.fullName}: долг ${debtRub.toLocaleString("ru-RU")} ₽`,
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

	// Сортировка: сначала непрочитанные, затем по времени поступления
	return items.sort((a, b) => {
		if (a.isRead !== b.isRead) return a.isRead ? 1 : -1;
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
}: PatientNotificationCenterProps) {
	const ctx = useOptionalAppLogicContext();
	const dashboard = ctx?.dashboard;

	const setSelectedPatientId = usePatientStore((s) => s.setSelectedPatientId);
	const setCurrentView = useAppStore((s) => s.setCurrentView);
	const openCallDrawer = useTelephonyStore((s) => s.openCallDrawer);
	const callHistory = useTelephonyStore((s) => s.callHistory);

	const [activeCategory, setActiveCategory] = useState<NotificationCategory>("all");
	const [readIds, setReadIds] = useState<Set<string>>(() => new Set());
	const [clearedAt, setClearedAt] = useState<number>(0);

	const notifications = useMemo<PatientNotificationItem[]>(
		() =>
			buildAndSortNotifications({
				callHistory,
				appointments: dashboard?.appointments,
				patients: dashboard?.patients,
				extraNotifications,
				readIds,
				clearedAt,
			}),
		[callHistory, dashboard?.appointments, dashboard?.patients, extraNotifications, readIds, clearedAt],
	);

	const unreadCount = useMemo(
		() => notifications.filter((n) => !n.isRead).length,
		[notifications],
	);

	const filteredNotifications = useMemo(
		() => filterNotificationsByCategory(notifications, activeCategory),
		[notifications, activeCategory],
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
			const cleanDigits = notif.phone.replace(/[^\d+]/g, "");
			if (typeof window !== "undefined" && cleanDigits) {
				window.open(`tel:${cleanDigits}`, "_self");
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
			className={`flex flex-col h-full w-full bg-[var(--paper-strong,var(--paper,#ffffff))] text-[var(--ink,#0f172a)] border border-[var(--line,#e2e8f0)] rounded-xl shadow-xs overflow-hidden font-sans ${className}`}
			data-testid="patient-notification-center"
		>
			{/* Верхняя шапка центра уведомлений (<= 36px высота тулбара) */}
			<div className="flex items-center justify-between px-3.5 py-2 bg-[var(--paper-soft,#f8fafc)] border-b border-[var(--line,#e2e8f0)]">
				<div className="flex items-center gap-2 min-w-0">
					<div className="w-7 h-7 rounded-lg bg-[var(--primary-soft)] border border-[var(--primary)]/25 flex items-center justify-center text-[var(--primary)] shrink-0">
						<Bell size={15} aria-hidden="true" />
					</div>
					<div className="min-w-0">
						<div className="flex items-center gap-1.5">
							<h3 className="text-xs sm:text-sm font-bold text-[var(--ink,#0f172a)] leading-tight m-0 truncate">
								Центр уведомлений
							</h3>
							{unreadCount > 0 && (
								<span className="px-1.5 py-0.5 rounded-full text-xs font-bold bg-rose-500 text-white shrink-0">
									{unreadCount}
								</span>
							)}
						</div>
						{!compactMode && (
							<p className="text-xs text-[var(--muted,#64748b)] m-0 truncate">
								Звонки, WhatsApp, отмены и подтверждения записей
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
							leftIcon={<CheckCheck size={13} aria-hidden="true" />}
							className="text-[var(--teal,#0d9488)] hover:bg-[var(--teal-soft,rgba(13,148,136,0.1))]"
							title="Отметить все как прочитанные"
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
							leftIcon={<Trash2 size={13} aria-hidden="true" />}
							className="text-[var(--muted,#64748b)] hover:text-rose-500 hover:bg-rose-500/10"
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
							leftIcon={<X size={15} aria-hidden="true" />}
							aria-label="Закрыть уведомления"
						/>
					)}
				</div>
			</div>

			{/* Фильтры по важности и категориям (<= 32px чипы) */}
			<div className="flex items-center gap-1 px-3 py-1.5 bg-[var(--paper-soft,#f8fafc)] border-b border-[var(--line,#e2e8f0)] overflow-x-auto scrollbar-thin">
				{(
					[
						{ id: "all", label: "Все", icon: <Filter size={11} /> },
						{ id: "critical", label: "Критические", icon: <AlertTriangle size={11} /> },
						{ id: "confirmed", label: "Подтверждения", icon: <CalendarCheck size={11} /> },
						{ id: "call", label: "Звонки", icon: <Phone size={11} /> },
						{ id: "appointment", label: "Записи", icon: <Calendar size={11} /> },
						{ id: "financial", label: "Финансы", icon: <CreditCard size={11} /> },
					] as const
				).map((cat) => (
					<DenteButton
						key={cat.id}
						type="button"
						variant={activeCategory === cat.id ? "secondary" : "ghost"}
						size="sm"
						onClick={() => setActiveCategory(cat.id)}
						leftIcon={cat.icon}
						className={`h-7 min-h-[28px] px-2.5 flex-shrink-0 ${
							activeCategory === cat.id
								? "bg-[var(--paper)] text-[var(--ink)] border border-[var(--line)] shadow-xs"
								: "text-[var(--muted,#64748b)]"
						}`}
					>
						{cat.label}
					</DenteButton>
				))}
			</div>

			{/* Защита от спам-коллизий: сервисный приоритет и лимит 24ч */}
			<div
				className="flex items-center justify-between gap-2 px-3.5 py-1.5 bg-[var(--paper-soft,#f8fafc)] border-b border-[var(--line,#e2e8f0)] text-xs text-[var(--muted,#64748b)]"
				data-testid="notification-spam-guard-banner"
			>
				<div className="flex items-center gap-1.5 min-w-0">
					<ShieldCheck size={13} className="text-[var(--primary)] shrink-0" />
					<span className="truncate">
						<strong>Защита от спама:</strong> сервисные напоминания подавляют рекламу в радиусе 24ч
					</span>
				</div>
				<span className="text-xs font-semibold text-[var(--ok-fg,#10b981)] bg-[var(--ok-bg,rgba(16,185,129,0.1))] px-1.5 py-0.5 rounded shrink-0">
					Активна (24ч)
				</span>
			</div>

			{/* Плоский список уведомлений (БЕЗ МАТРЁШЕК, глубина <= 1) */}
			<div className="flex-1 overflow-y-auto divide-y divide-[var(--line,#e2e8f0)] bg-[var(--paper-strong,var(--paper,#ffffff))]">
				{filteredNotifications.length === 0 ? (
					<div className="py-12 text-center text-xs text-[var(--muted,#64748b)] space-y-1.5">
						<Bell size={22} className="mx-auto opacity-40" aria-hidden="true" />
						<p className="m-0 font-medium">Нет новых уведомлений</p>
					</div>
				) : (
					filteredNotifications.map((item) => (
						<div
							key={item.id}
							className={`p-3 flex items-start justify-between gap-3 transition-colors ${
								item.isRead
									? "opacity-75 hover:bg-[var(--paper-soft,#f8fafc)]"
									: "bg-[var(--teal-soft,rgba(13,148,136,0.04))] hover:bg-[var(--teal-soft,rgba(13,148,136,0.08))]"
							}`}
						>
							<div className="flex items-start gap-2.5 min-w-0">
								<div
									className={`w-7 h-7 rounded-lg flex items-center justify-center shrink-0 mt-0.5 ${
										item.priority === "critical"
											? "bg-rose-500/10 text-rose-600 dark:text-rose-400 border border-rose-500/25"
											: item.category === "call"
												? "bg-amber-500/10 text-amber-600 dark:text-amber-400 border border-amber-500/25"
												: item.category === "whatsapp"
													? "bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 border border-emerald-500/25"
													: item.category === "financial"
														? "bg-purple-500/10 text-purple-600 dark:text-purple-400 border border-purple-500/25"
														: "bg-teal-500/10 text-teal-600 dark:text-teal-400 border border-teal-500/25"
									}`}
								>
									{item.priority === "critical" && item.category === "appointment" ? (
										<CalendarX2 size={14} aria-hidden="true" />
									) : item.category === "call" ? (
										<PhoneMissed size={14} aria-hidden="true" />
									) : item.category === "whatsapp" ? (
										<MessageSquare size={14} aria-hidden="true" />
									) : item.category === "financial" ? (
										<CreditCard size={14} aria-hidden="true" />
									) : (
										<CalendarCheck size={14} aria-hidden="true" />
									)}
								</div>

								<div className="min-w-0 space-y-0.5">
									<div className="flex items-center gap-1.5 flex-wrap">
										<span className="font-bold text-xs text-[var(--ink,#0f172a)] leading-tight">
											{item.title}
										</span>
										{item.priority === "critical" && (
											<span className="px-1.5 py-0.5 rounded text-xs font-bold bg-rose-500 text-white">
												Срочно
											</span>
										)}
										{item.category === "appointment" && (
											<span className="px-1.5 py-0.5 rounded text-xs font-semibold bg-[var(--primary-soft)] text-[var(--primary)]">
												Сервисное
											</span>
										)}
										{!item.isRead && (
											<span className="w-1.5 h-1.5 rounded-full bg-[var(--primary)] shrink-0" />
										)}
									</div>
									<p className="text-xs text-[var(--ink,#0f172a)] leading-normal m-0 break-words">
										{item.description}
									</p>
									<span className="text-xs font-mono text-[var(--muted,#64748b)] inline-block">
										{new Date(item.timestamp).toLocaleTimeString("ru-RU", {
											hour: "2-digit",
											minute: "2-digit",
										})}
									</span>
								</div>
							</div>

							{/* Кнопки действий (плотность 32–36px на десктопе) */}
							<div className="flex items-center gap-1 shrink-0">
								{item.actionType === "call" && (
									<>
										<DenteButton
											type="button"
											variant="secondary"
											size="sm"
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
											onClick={() => handleQuickBookCall(item)}
											leftIcon={<CalendarCheck size={13} className="text-[var(--primary)]" aria-hidden="true" />}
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
												onClick={() => handleOpenPatientFromNotif(item)}
												leftIcon={<UserCheck size={13} className="text-[var(--primary)]" aria-hidden="true" />}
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
										onClick={() => handleNotificationAction(item)}
										leftIcon={<Calendar size={13} className="text-[var(--teal,#0d9488)]" aria-hidden="true" />}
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
										onClick={() => handleNotificationAction(item)}
										leftIcon={<UserCheck size={13} className="text-[var(--teal,#0d9488)]" aria-hidden="true" />}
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
