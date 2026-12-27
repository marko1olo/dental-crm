import {
	AlertTriangle,
	Bell,
	CalendarCheck,
	CheckCheck,
	Filter,
	X,
} from "lucide-react";
import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { isPlainRecord } from "../../lib/apiResponseHandler";
import { isDemoShowcaseMode } from "../../lib/demoMode";
import { useOptionalAppLogicContext } from "../../contexts/AppLogicContext";
import { useTranslation } from "../../i18n";
import { useWebsocket } from "../../hooks/useWebsocket";
import { OVERLAY_PRIORITY, useOverlayEscapeStack } from "../../hooks/useOverlayEscapeStack";
import { useTelephonyStore } from "../../store/telephonyStore";
import { showToast } from "../GlobalToast";
import { DenteButton } from "../ui/DenteButton";
import {
	canAcknowledgePatientReplyAlertsForRole,
	canFetchPatientReplyAlertsForRole,
	formatPatientReplyWsToast,
} from "./patientReplyAlerts";
import { usePatientReplyAlertsFeed } from "./usePatientReplyAlertsFeed";
import { useClinicShellStore } from "../../store/useClinicShellStore";
import {
	PatientNotificationCenter,
	type PatientNotificationItem,
} from "./PatientNotificationCenter";

export interface NotificationBellProps {
	className?: string;
	onOpenFullCenter?: () => void;
	staffRole?: string | null | undefined;
}

/**
 * Кнопка-колокольчик центра уведомлений со счётчиком и всплывающей шторкой.
 *
 * Инварианты:
 * 1. Компактная клиническая плотность: высота 32–36px (h-8 sm:h-9).
 * 2. 0 мультяшных эмодзи (Мандат 8d п. 7) — исключительно строгие иконки Lucide.
 * 3. 1-клик «Прочитать всё» и фильтрация по критичности (отмены / подтверждения).
 * 4. Закрытие по клику вне области и по клавише Escape.
 * 5. Без матрешек (глубина модалки/поповера <= 1).
 */
export const NotificationBell: React.FC<NotificationBellProps> = ({
	className = "",
	onOpenFullCenter,
	staffRole,
}) => {
	const { t } = useTranslation("nav");
	const storeRole = useClinicShellStore((s) => s.selectedWorkspaceRole);
	const storeClinicMode = useClinicShellStore((s) => s.clinicMode);
	const effectiveRole = staffRole ?? storeRole;
	const [isOpen, setIsOpen] = useState(false);
	const [livePlanEvents, setLivePlanEvents] = useState<PatientNotificationItem[]>([]);
	const [popoverPos, setPopoverPos] = useState<{ top: number; right: number } | null>(null);
	const seenWsKeysRef = useRef<Set<string>>(new Set());
	const popoverRef = useRef<HTMLDivElement | null>(null);
	const portalRef = useRef<HTMLDivElement | null>(null);

	const canFetchReplies =
		typeof window !== "undefined" &&
		!isDemoShowcaseMode() &&
		canFetchPatientReplyAlertsForRole(effectiveRole);
	const alertsFeed = usePatientReplyAlertsFeed(canFetchReplies);
	const patientReplyAlerts = alertsFeed.items;
	const patientReplyClinicMode = alertsFeed.clinicMode;
	const patientReplyLoading = alertsFeed.isLoading;
	const patientReplyError = alertsFeed.error;
	const isSoloDoctor =
		patientReplyClinicMode === "solo_doctor" || storeClinicMode === "solo_doctor";
	const canAckReplies = canAcknowledgePatientReplyAlertsForRole(effectiveRole, isSoloDoctor);

	const refreshPatientReplyAlerts = alertsFeed.refresh;
	const handleAcknowledgeReplyAlert = alertsFeed.acknowledge;

	const wsUrl = useMemo(() => {
		if (typeof window === "undefined" || isDemoShowcaseMode()) return "";
		const viteEnv: unknown = Reflect.get(import.meta, "env");
		const configured = isPlainRecord(viteEnv) && typeof viteEnv.VITE_WS_URL === "string"
			? viteEnv.VITE_WS_URL
			: undefined;
		if (configured) return configured;
		const protocol = window.location.protocol === "https:" ? "wss:" : "ws:";
		return `${protocol}//${window.location.host}/api/ws/schedule`;
	}, []);
	const { lastMessage } = useWebsocket(wsUrl);

	useEffect(() => {
		if (!lastMessage?.type) return;
		if (lastMessage.type === "PATIENT_REPLY_CLASSIFIED") {
			const payload = isPlainRecord(lastMessage.payload) ? lastMessage.payload : {};
			const eventId = typeof payload.eventId === "string" ? payload.eventId : "";
			const dedupKey = `PATIENT_REPLY_CLASSIFIED:${eventId}`;
			if (eventId && seenWsKeysRef.current.has(dedupKey)) {
				return;
			}
			if (eventId) {
				seenWsKeysRef.current.add(dedupKey);
			}
			if (canFetchReplies) {
				const toastInfo = formatPatientReplyWsToast(payload, isSoloDoctor);
				if (toastInfo) {
					showToast(toastInfo.message, toastInfo.tone, 6000);
				}
				refreshPatientReplyAlerts();
			}
			return;
		}
		if (
			lastMessage.type !== "TREATMENT_PLAN_VIEWED" &&
			lastMessage.type !== "TREATMENT_PLAN_BUDGET_SIGNED"
		) {
			return;
		}
		const payload = isPlainRecord(lastMessage.payload) ? lastMessage.payload : {};
		const token = typeof payload.token === "string" ? payload.token : "";
		const dedupKey = `${lastMessage.type}:${token}`;
		if (token && seenWsKeysRef.current.has(dedupKey)) {
			return;
		}
		if (token) {
			seenWsKeysRef.current.add(dedupKey);
		}
		const rawPatientName =
			(typeof payload.patientFirstName === "string" && payload.patientFirstName.trim()) ||
			(typeof payload.signerName === "string" && payload.signerName.trim()) ||
			"";
		const patientName = rawPatientName || null;
		const patientId =
			typeof payload.patientId === "string" ? payload.patientId : null;

		if (lastMessage.type === "TREATMENT_PLAN_VIEWED") {
			showToast(
				rawPatientName
					? `${rawPatientName} открыл интерактивный план лечения`
					: "Открыт интерактивный план лечения",
				"info",
				5500,
			);
			setLivePlanEvents((prev) => [
				{
					id: `plan-viewed-${token || Date.now()}`,
					category: "financial",
					title: "Пациент просматривает план лечения",
					description: rawPatientName
						? `${rawPatientName} открыл отправленную смету и сравнивает варианты`
						: "Открыта отправленная смета, идёт сравнение вариантов",
					timestamp:
						typeof payload.viewedAt === "string"
							? payload.viewedAt
							: new Date().toISOString(),
					isRead: false,
					patientId,
					patientName,
					priority: "urgent",
					actionType: "patient_card",
				},
				...prev.slice(0, 14),
			]);
		} else {
			showToast(
				rawPatientName
					? `${rawPatientName} подписал план лечения`
					: "План лечения подписан онлайн",
				"success",
				6000,
			);
			setLivePlanEvents((prev) => [
				{
					id: `plan-signed-${token || Date.now()}`,
					category: "financial",
					title: "План лечения согласован пациентом",
					description: rawPatientName
						? `${rawPatientName} подписал смету онлайн`
						: "Смета подписана онлайн",
					timestamp:
						typeof payload.signedAt === "string"
							? payload.signedAt
							: new Date().toISOString(),
					isRead: false,
					patientId,
					patientName,
					priority: "critical",
					actionType: "patient_card",
				},
				...prev.slice(0, 14),
			]);
		}
	}, [lastMessage, canFetchReplies, isSoloDoctor, refreshPatientReplyAlerts]);

	const callHistory = useTelephonyStore((s) => s.callHistory);
	const ctx = useOptionalAppLogicContext();
	const appointments = ctx?.dashboard?.appointments;
	const patients = ctx?.dashboard?.patients;

	// Подсчёт активных непрочитанных событий клиники
	const unreadCount = useMemo(() => {
		let count = 0;

		// Пропущенные звонки
		if (callHistory && callHistory.length > 0) {
			count += callHistory.filter((c) => c.status === "missed" || c.acutePain).length;
		}

		// Отмененные визиты
		if (Array.isArray(appointments)) {
			count += appointments.filter((a) => a.status === "cancelled").length;
		}

		// Задолженности пациентов
		if (Array.isArray(patients)) {
			count += patients.filter((p) => Number(p.balanceRub) < 0).length;
		}

		count += livePlanEvents.filter((item) => !item.isRead).length;
		count += patientReplyAlerts.filter((item) => item.status === "active").length;

		return count;
	}, [callHistory, appointments, patients, livePlanEvents, patientReplyAlerts]);

	const updatePopoverPos = useCallback(() => {
		const el = popoverRef.current;
		if (!el || typeof window === "undefined") return;
		const rect = el.getBoundingClientRect();
		setPopoverPos({
			top: Math.min(window.innerHeight - 24, Math.max(8, rect.bottom + 6)),
			right: Math.max(8, window.innerWidth - rect.right),
		});
	}, []);

	useLayoutEffect(() => {
		if (!isOpen) return;
		updatePopoverPos();
	}, [isOpen, updatePopoverPos]);

	useOverlayEscapeStack({
		id: "header-notification-bell",
		isOpen,
		priority: OVERLAY_PRIORITY.POPOVER,
		onClose: () => setIsOpen(false),
	});

	// Закрытие по клику вне компонента
	useEffect(() => {
		if (!isOpen) return;

		const handlePointerDown = (e: MouseEvent | TouchEvent) => {
			if (!(e.target instanceof Node)) return;
			if (popoverRef.current?.contains(e.target) || portalRef.current?.contains(e.target)) {
				return;
			}
			setIsOpen(false);
		};

		document.addEventListener("mousedown", handlePointerDown);
		document.addEventListener("touchstart", handlePointerDown);
		window.addEventListener("resize", updatePopoverPos);
		window.addEventListener("scroll", updatePopoverPos, true);

		return () => {
			document.removeEventListener("mousedown", handlePointerDown);
			document.removeEventListener("touchstart", handlePointerDown);
			window.removeEventListener("resize", updatePopoverPos);
			window.removeEventListener("scroll", updatePopoverPos, true);
		};
	}, [isOpen, updatePopoverPos]);

	return (
		<div className={`relative inline-flex items-center shrink-0 me-1 ${className}`} ref={popoverRef}>
			<DenteButton
				variant="secondary"
				size="sm"
				type="button"
				onClick={() => setIsOpen((prev) => !prev)}
				className={`relative w-8 h-8 min-h-[32px] p-0 dente-tablet-touch-target ${
					isOpen
						? "bg-[var(--primary-soft)] text-[var(--primary)] border-[var(--primary)] shadow-xs"
						: ""
				}`}
				aria-label={
					unreadCount > 0
						? t("nav.topbarNotificationsUnreadAria", { count: unreadCount })
						: t("nav.topbarNotificationsLabel")
				}
				aria-expanded={isOpen}
				title={
					unreadCount > 0
						? t("nav.topbarNotificationsUnreadTitle", { count: unreadCount })
						: t("nav.topbarNotificationsClinicTitle")
				}
				data-testid="notification-bell-btn"
				leftIcon={
					<Bell
						size={16}
						aria-hidden="true"
						className={`transition-colors shrink-0 ${unreadCount > 0 ? "text-[var(--primary)]" : "opacity-80"}`}
					/>
				}
			/>
			{unreadCount > 0 && (
				<span
					className="pointer-events-none absolute top-0 end-0 sm:-top-1 sm:-end-1 min-w-[18px] h-[18px] px-1 rounded-full text-[11px] font-bold bg-rose-500 text-white flex items-center justify-center leading-[1.15] ring-2 ring-[var(--paper,#ffffff)] shadow-xs"
					data-testid="notification-bell-badge"
				>
					{unreadCount > 99 ? "99+" : unreadCount}
				</span>
			)}

			{/* Всплывающее компактное окно центра уведомлений (глубина <= 1, createPortal против обрезания/перекрытия) */}
			{isOpen && typeof document !== "undefined" && createPortal(
				<div
					ref={portalRef}
					style={{
						position: "fixed",
						top: `${popoverPos?.top ?? 56}px`,
						right: `${popoverPos?.right ?? 16}px`,
						zIndex: 50,
					}}
					className="w-[360px] sm:w-[440px] max-w-[calc(100vw-1rem)] h-[480px] max-h-[calc(100vh-4.5rem)] rounded-xl shadow-xl border border-[var(--line,#e2e8f0)] bg-[var(--paper-strong,var(--paper,#ffffff))] overflow-hidden flex flex-col"
					data-testid="notification-bell-popover"
				>
					<PatientNotificationCenter
						compactMode={true}
						extraNotifications={livePlanEvents}
						patientReplyAlerts={patientReplyAlerts}
						patientReplyLoading={patientReplyLoading}
						patientReplyError={patientReplyError}
						onRetryPatientReplyAlerts={refreshPatientReplyAlerts}
						onAcknowledgePatientReplyAlert={handleAcknowledgeReplyAlert}
						isSoloDoctor={isSoloDoctor}
						canAcknowledgePatientReplyAlerts={canAckReplies}
						onClose={() => setIsOpen(false)}
						className="border-none shadow-none rounded-none"
					/>
				</div>,
				document.body,
			)}
		</div>
	);
};
