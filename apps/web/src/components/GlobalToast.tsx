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
	readonly isCopilotOpen?: boolean | undefined;
	readonly hasMobileStickyCta?: boolean | undefined;
	readonly onDismiss?: ((id: number) => void) | undefined;
	readonly onUndoClick?: (() => void) | undefined;
}

export function GlobalToastView({
	toast,
	remainingSeconds = 5,
	isModalOpen = false,
	isCopilotOpen = false,
	hasMobileStickyCta = false,
	onDismiss,
	onUndoClick,
}: GlobalToastViewProps) {
	if (!toast) return null;

	const desktopPositionClass = isCopilotOpen
		? "md:bottom-4 md:left-6 md:right-auto md:top-auto"
		: isModalOpen
			? "md:top-2 md:bottom-auto md:left-1/2 md:-translate-x-1/2 md:right-auto"
			: "md:bottom-3 md:left-1/2 md:-translate-x-1/2 md:right-auto md:top-auto";
	const mobilePositionClass = isModalOpen
		? "max-md:top-[max(8px,env(safe-area-inset-top,8px))] max-md:bottom-auto max-md:inset-x-3"
		: hasMobileStickyCta
			? "max-md:top-auto max-md:bottom-[calc(4.75rem+82px+env(safe-area-inset-bottom,0px))] max-md:inset-x-3"
			: "max-md:top-auto max-md:bottom-[calc(var(--bottom-nav-height,68px)+env(safe-area-inset-bottom,0px)+12px)] max-md:inset-x-3";

	// Clean theme-token styles without heavy animation libraries (optimized for low-end Celeron/Core i3)
	return (
		<div
			className={`sa-toast sa-toast--${toast.type} ${isModalOpen ? "sa-toast--modal-active" : ""} fixed ${desktopPositionClass} ${mobilePositionClass} flex max-md:flex-wrap items-center gap-2.5 px-3.5 py-2.5 max-w-[min(28rem,calc(100vw-24px))] text-xs sm:text-sm shadow-lg rounded-xl transition-all select-none border font-medium pointer-events-auto`}
			data-testid="global-toast"
			role="status"
			aria-live="polite"
			style={{
				zIndex: "var(--z-toast, 200)",
				display: "flex",
				alignItems: "center",
				gap: "10px",
				backgroundColor: "var(--paper-strong, #18181b)",
				color: "var(--ink, #f8fafc)",
				borderRadius: "12px",
				boxShadow: "0 8px 24px rgba(0,0,0,0.35)",
				pointerEvents: "auto",
				border:
					toast.type === "error"
						? "1px solid rgba(244,63,94,0.6)"
						: toast.type === "warning"
							? "1px solid rgba(245,158,11,0.6)"
							: "1px solid var(--line, rgba(255,255,255,0.18))",
			}}
		>
			<div className="flex items-center gap-2 min-w-0 flex-1 max-md:basis-[calc(100%-60px)]">
				{toast.type === "error" && (
					<AlertCircle className="w-4 h-4 text-rose-400 shrink-0" />
				)}
				{toast.type === "warning" && (
					<AlertTriangle className="w-4 h-4 text-amber-400 shrink-0" />
				)}
				{toast.type === "success" && (
					<CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
				)}
				{toast.type === "info" && (
					<Info className="w-4 h-4 text-cyan-400 shrink-0" />
				)}

				<span
					className="font-medium min-w-0 flex-1 leading-snug break-words text-xs sm:text-sm"
					style={{ color: "var(--ink, #f8fafc)" }}
				>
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
				aria-label="Закрыть"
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
	const [isCopilotOpen, setIsCopilotOpen] = useState(false);
	const [hasMobileStickyCta, setHasMobileStickyCta] = useState(false);
	const isModalOpen = hasStoreDialogOpen || hasDomModalOpen;

	useEffect(() => {
		const checkModal = () => {
			const hasDialog =
				typeof document !== "undefined" &&
				!!document.querySelector(
					'[role="dialog"], [aria-modal="true"], .payment-modal-backdrop, .payment-modal, .modal-backdrop',
				);
			setHasDomModalOpen(hasDialog);
			setHasMobileStickyCta(
				typeof document !== "undefined" &&
					!!document.querySelector('[data-mobile-sticky-cta="true"]'),
			);
			setIsCopilotOpen(
				typeof document !== "undefined" &&
					document.body.classList.contains("copilot-studio-open"),
			);
		};
		checkModal();
		const observer = new MutationObserver(checkModal);
		observer.observe(document.body, {
			childList: true,
			subtree: true,
			attributes: true,
			attributeFilter: ["role", "aria-modal", "class", "data-mobile-sticky-cta"],
		});
		return () => observer.disconnect();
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
			isCopilotOpen={isCopilotOpen}
			hasMobileStickyCta={hasMobileStickyCta}
			onDismiss={dismissToast}
			onUndoClick={handleUndoClick}
		/>
	);
}
