import {
	AlertCircle,
	AlertTriangle,
	CheckCircle2,
	Info,
	Undo2,
	X,
} from "lucide-react";
import { useEffect, useState } from "react";
import { useShallow } from "zustand/react/shallow";
import { emitClinicEvent, onClinicEvent } from "../lib/clinicEventBus";
import {
	selectHasAnyOpenDialog,
	useClinicalDialogsStore,
} from "../store/useClinicalDialogsStore";
import {
	type ActiveToastEntry,
	useRealtimeSyncAndToastStore,
} from "../store/useRealtimeSyncAndToastStore";
import { DenteButton } from "./ui/DenteButton";

export type ToastType = "success" | "error" | "info" | "warning";

export interface ToastAction {
	label: string;
	onAction: () => void;
	ariaLabel?: string | undefined;
}

export interface ToastEventDetail {
	type: ToastType;
	text: string;
	duration?: number | undefined;
	action?: ToastAction | undefined;
}

// Global utility function to trigger a toast
export function showToast(
	text: string,
	type: ToastType = "info",
	duration: number = 4000,
	action?: ToastAction,
) {
	const detail: ToastEventDetail = action
		? { text, type, duration, action }
		: { text, type, duration };
	emitClinicEvent("toast:show", detail);
}

/**
 * showRollbackToast: Запуск неблокирующего тоста с возможностью мгновенного отката (Gmail/Apple Undo Stack).
 * Заменяет блокирующие модалки «Вы уверены?» и window.confirm.
 */
export function showRollbackToast(
	text: string,
	onUndo: () => void,
	duration: number = 5000,
	actionLabel: string = "Отменить",
) {
	showToast(text, "info", duration, {
		label: actionLabel,
		onAction: onUndo,
	});
}

export interface GlobalToastViewProps {
	readonly toast: ActiveToastEntry | null;
	readonly remainingSeconds?: number | undefined;
	readonly isModalOpen?: boolean | undefined;
	readonly isTopModalOpen?: boolean | undefined;
	readonly isCopilotOpen?: boolean | undefined;
	readonly hasMobileStickyCta?: boolean | undefined;
	readonly onDismiss?: ((id: number) => void) | undefined;
	readonly onUndoClick?: (() => void) | undefined;
}

export function GlobalToastView({
	toast,
	remainingSeconds = 5,
	isModalOpen = false,
	isTopModalOpen = false,
	isCopilotOpen = false,
	hasMobileStickyCta = false,
	onDismiss,
	onUndoClick,
}: GlobalToastViewProps) {
	if (!toast) return null;

	const desktopPositionClass = isCopilotOpen
		? "md:bottom-4 md:left-6 md:right-auto md:top-auto md:translate-x-0"
		: isModalOpen
			? "md:bottom-4 md:right-4 md:left-auto md:top-auto md:translate-x-0"
			: "md:bottom-3 md:left-1/2 md:-translate-x-1/2 md:right-auto md:top-auto";
	const mobilePositionClass =
		isModalOpen && isTopModalOpen
			? "max-md:top-auto max-md:bottom-[max(12px,env(safe-area-inset-bottom,12px))] max-md:inset-x-3"
			: isModalOpen
				? "max-md:top-[max(8px,env(safe-area-inset-top,8px))] max-md:bottom-auto max-md:inset-x-3"
				: hasMobileStickyCta
					? "max-md:top-auto max-md:bottom-[calc(var(--bottom-nav-height,68px)+90px+env(safe-area-inset-bottom,0px))] max-md:inset-x-3"
					: "max-md:top-auto max-md:bottom-[calc(var(--bottom-nav-height,68px)+env(safe-area-inset-bottom,0px)+12px)] max-md:inset-x-3";

	// Clean theme-token styles without heavy animation libraries (optimized for low-end Celeron/Core i3)
	return (
		<div
			className={`sa-toast sa-toast--${toast.type} ${isModalOpen ? "sa-toast--modal-active" : ""} ${isModalOpen && isTopModalOpen ? "sa-toast--modal-top" : ""} fixed ${desktopPositionClass} ${mobilePositionClass} z-[var(--z-toast,200)] flex max-md:flex-wrap items-center gap-2.5 px-3.5 py-2.5 max-w-[min(28rem,calc(100vw-24px))] text-xs sm:text-sm rounded-xl transition-all select-none font-medium pointer-events-auto`}
			data-testid="global-toast"
			role="status"
			aria-live="polite"
		>
			<div className="flex items-center gap-2 min-w-0 flex-1 max-md:basis-[calc(100%-60px)]">
				{toast.type === "error" && (
					<AlertCircle className="w-4 h-4 text-[var(--bad-fg)] shrink-0" />
				)}
				{toast.type === "warning" && (
					<AlertTriangle className="w-4 h-4 text-[var(--warn-fg)] shrink-0" />
				)}
				{toast.type === "success" && (
					<CheckCircle2 className="w-4 h-4 text-[var(--ok-fg)] shrink-0" />
				)}
				{toast.type === "info" && (
					<Info className="w-4 h-4 text-[var(--info-fg)] shrink-0" />
				)}

				<span className="font-medium min-w-0 flex-1 leading-snug break-words text-xs sm:text-sm text-[var(--ink)]">
					{toast.text}
				</span>
			</div>

			{/* Action / Undo Rollback Button (Gmail / Apple Style) */}
			{toast.action && (
				<DenteButton
					variant="secondary"
					size="sm"
					onClick={onUndoClick}
					className="toast-rollback-btn shrink-0 max-md:w-full max-md:order-last bg-[var(--primary-soft)] hover:opacity-90 text-[var(--primary-text)] border-[var(--teal-border)] font-semibold"
					leftIcon={<Undo2 size={13} className="shrink-0 text-current" />}
					data-testid="toast-undo-button"
					aria-label={
						toast.action.ariaLabel ||
						`Отменить действие (${remainingSeconds} сек)`
					}
				>
					{toast.action.label} ({remainingSeconds}с)
				</DenteButton>
			)}

			<DenteButton
				variant="ghost"
				size="sm"
				onClick={() => onDismiss?.(toast.id)}
				className={`shrink-0 ${toast.action ? "ml-0.5 max-md:ml-auto" : "ml-auto"} text-[var(--muted)] hover:text-[var(--ink)]`}
				leftIcon={<X size={16} className="shrink-0 text-current" />}
				data-testid="toast-close-button"
				aria-label="Закрыть уведомление"
			/>
		</div>
	);
}

export function GlobalToast() {
	const { activeToast: toast, dismissToast } = useRealtimeSyncAndToastStore(
		useShallow((s) => ({
			activeToast: s.activeToast,
			dismissToast: s.dismissToast,
		})),
	);
	const hasStoreDialogOpen = useClinicalDialogsStore(selectHasAnyOpenDialog);
	const [remainingSeconds, setRemainingSeconds] = useState<number>(5);
	const [hasDomModalOpen, setHasDomModalOpen] = useState(false);
	const [hasTopModalOpen, setHasTopModalOpen] = useState(false);
	const [isCopilotOpen, setIsCopilotOpen] = useState(false);
	const [hasMobileStickyCta, setHasMobileStickyCta] = useState(false);
	const isModalOpen = hasStoreDialogOpen || hasDomModalOpen;

	useEffect(() => {
		const checkModal = () => {
			if (typeof document === "undefined") return;
			const hasDialog = Boolean(
				document.querySelector(
					'[role="dialog"], [aria-modal="true"], [data-bottom-sheet="true"], .payment-modal-backdrop, .payment-modal, .modal-backdrop',
				),
			);
			setHasDomModalOpen(hasDialog);
			setHasTopModalOpen(
				Boolean(document.querySelector('[data-modal-placement="top"]')),
			);
			setHasMobileStickyCta(
				Boolean(document.querySelector('[data-mobile-sticky-cta="true"]')),
			);
			setIsCopilotOpen(
				document.body.classList.contains("copilot-studio-open"),
			);
		};
		checkModal();
		// Split observers so high-frequency class/role toggles inside dense tables/charts never trigger full-DOM queries
		const bodyClassObserver = new MutationObserver(() => {
			setIsCopilotOpen(
				document.body.classList.contains("copilot-studio-open"),
			);
		});
		bodyClassObserver.observe(document.body, {
			attributes: true,
			attributeFilter: ["class"],
		});
		const dialogObserver = new MutationObserver(checkModal);
		dialogObserver.observe(document.body, {
			childList: true,
			subtree: true,
			attributes: true,
			attributeFilter: [
				"aria-modal",
				"data-bottom-sheet",
				"data-mobile-sticky-cta",
				"data-modal-placement",
			],
		});
		return () => {
			bodyClassObserver.disconnect();
			dialogObserver.disconnect();
		};
	}, []);

	useEffect(() => {
		return onClinicEvent("toast:show", (detail) => {
			useRealtimeSyncAndToastStore.getState().pushToast(detail);
		});
	}, []);

	useEffect(() => {
		if (!toast) return undefined;

		const duration = toast.duration || (toast.action ? 5000 : 4000);
		const initialSec = Math.max(1, Math.ceil(duration / 1000));
		setRemainingSeconds(initialSec);

		let countdownInterval: ReturnType<typeof setInterval> | undefined;
		if (toast.action) {
			let currentSec = initialSec;
			countdownInterval = setInterval(() => {
				currentSec -= 1;
				if (currentSec <= 0 && countdownInterval !== undefined) {
					clearInterval(countdownInterval);
				}
				setRemainingSeconds(Math.max(0, currentSec));
			}, 1000);
		}

		const toastId = toast.id;
		const dismissTimer = setTimeout(() => {
			dismissToast(toastId);
		}, duration);

		return () => {
			clearTimeout(dismissTimer);
			if (countdownInterval !== undefined) {
				clearInterval(countdownInterval);
			}
		};
	}, [toast, dismissToast]);

	const handleUndoClick = () => {
		if (toast?.action) {
			const actionToExecute = toast.action.onAction;
			dismissToast(toast.id);
			actionToExecute();
		}
	};

	return (
		<GlobalToastView
			toast={toast}
			remainingSeconds={remainingSeconds}
			isModalOpen={isModalOpen}
			isTopModalOpen={hasTopModalOpen}
			isCopilotOpen={isCopilotOpen}
			hasMobileStickyCta={hasMobileStickyCta}
			onDismiss={dismissToast}
			onUndoClick={handleUndoClick}
		/>
	);
}
