import { useCallback, useEffect, useRef, useState } from "react";

export interface UseUnsavedGuardOptions {
	/** Есть ли несохранённые изменения */
	readonly isDirty: boolean;
	/** Включена ли защита (по умолчанию true) */
	readonly enabled?: boolean | undefined;
	/** Сообщение для системного диалога закрытия вкладки */
	readonly beforeUnloadMessage?: string | undefined;
}

export interface UseUnsavedGuardResult {
	/** Открыто ли подтверждение сброса черновика */
	readonly isConfirmOpen: boolean;
	/** Подпись действия, ожидающего подтверждения */
	readonly pendingLabel: string | null;
	/** Попытаться выполнить переход/закрытие (или сразу выполнить, если форма чистая) */
	readonly guardAction: (proceed: () => void, actionLabel?: string) => void;
	/** Подтвердить выход без сохранения */
	readonly confirmDiscard: () => void;
	/** Отменить выход и вернуться к редактированию */
	readonly cancelDiscard: () => void;
}

/**
 * Единая защита несохранённых данных формы/приёма (F11-C Craft Base).
 * Предоставляет реактивное состояние подтверждения без блокирующих нативных
 * диалогов браузера и защищает вкладку через beforeunload.
 */
export function useUnsavedGuard({
	isDirty,
	enabled = true,
	beforeUnloadMessage = "Есть несохранённые изменения. Закрыть без сохранения?",
}: UseUnsavedGuardOptions): UseUnsavedGuardResult {
	const [isConfirmOpen, setIsConfirmOpen] = useState(false);
	const [pendingLabel, setPendingLabel] = useState<string | null>(null);
	const pendingActionRef = useRef<(() => void) | null>(null);

	useEffect(() => {
		if (!isDirty && isConfirmOpen) {
			setIsConfirmOpen(false);
			setPendingLabel(null);
			pendingActionRef.current = null;
		}
	}, [isDirty, isConfirmOpen]);

	useEffect(() => {
		if (!enabled || !isDirty || typeof window === "undefined") return;
		const handleBeforeUnload = (event: BeforeUnloadEvent) => {
			event.preventDefault();
			event.returnValue = beforeUnloadMessage;
			return beforeUnloadMessage;
		};
		window.addEventListener("beforeunload", handleBeforeUnload);
		return () => {
			window.removeEventListener("beforeunload", handleBeforeUnload);
		};
	}, [enabled, isDirty, beforeUnloadMessage]);

	const guardAction = useCallback(
		(proceed: () => void, actionLabel?: string) => {
			if (!enabled || !isDirty) {
				proceed();
				return;
			}
			pendingActionRef.current = proceed;
			setPendingLabel(actionLabel ?? "Выйти без сохранения");
			setIsConfirmOpen(true);
		},
		[enabled, isDirty],
	);

	const confirmDiscard = useCallback(() => {
		const action = pendingActionRef.current;
		pendingActionRef.current = null;
		setIsConfirmOpen(false);
		setPendingLabel(null);
		action?.();
	}, []);

	const cancelDiscard = useCallback(() => {
		pendingActionRef.current = null;
		setIsConfirmOpen(false);
		setPendingLabel(null);
	}, []);

	return {
		isConfirmOpen,
		pendingLabel,
		guardAction,
		confirmDiscard,
		cancelDiscard,
	};
}
