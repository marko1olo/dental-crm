import type React from "react";
import { useCallback, useEffect, useRef, useState } from "react";
import { HttpResponseError, sanitizeServerErrorMessage } from "../../lib/apiResponseHandler";
import { cacheActiveStaffUser } from "../../services/offline/offlineStorage";
import {
	DENTE_CLINIC_TOKEN_KEY,
	DENTE_STAFF_TOKEN_KEY,
	safeLocalStorageRemoveItem,
	safeLocalStorageSetItem,
} from "../../lib/safeLocalStorage";
import { acceptInviteApi } from "../../services/authApi";
import {
	inspectInviteApi,
	type InvitePreviewResult,
	type InvitePreviewStatus,
} from "../../services/invitationsApi";
import { clientLogger } from "../../services/logging/clientLogger";
import { disableDemoShowcaseMode } from "../../utils/demoModeModules/predicates";
import { showToast } from "../GlobalToast";
import type { StaffUser } from "./staffPinPad/staffPinPadTypes";

const PIN_PATTERN = /^\d{4,12}$/;

export function validateAcceptInviteForm(input: {
	readonly fullName: string;
	readonly password: string;
	readonly pinCode: string;
}): string | null {
	if (!input.fullName.trim()) {
		return "Укажите ваше ФИО — оно отобразится в расписании и картах приёма.";
	}
	if (!input.password || input.password.length < 8) {
		return "Пароль должен быть не короче 8 символов.";
	}
	const cleanPin = input.pinCode.trim();
	if (cleanPin.length > 0 && !PIN_PATTERN.test(cleanPin)) {
		return "PIN-код должен состоять из 4–12 цифр или оставаться пустым.";
	}
	return null;
}

export function getInviteTerminalStateCopy(
	status: Exclude<InvitePreviewStatus, "valid">,
	serverMessage: string | null,
): {
	readonly title: string;
	readonly description: string;
	readonly primaryLabel: string;
	readonly badgeLabel: string;
	readonly badgeTone: "info" | "warning" | "danger";
} {
	switch (status) {
		case "accepted":
			return {
				title: "Приглашение уже принято",
				description:
					serverMessage ||
					"Учётная запись по этой ссылке уже создана. Войдите в систему по своей почте и паролю.",
				primaryLabel: "Войти в систему",
				badgeLabel: "Уже использовано",
				badgeTone: "info",
			};
		case "revoked":
			return {
				title: "Приглашение отозвано",
				description:
					serverMessage ||
					"Администратор отозвал эту ссылку. Запросите новую ссылку-приглашение у администратора клиники.",
				primaryLabel: "Перейти ко входу",
				badgeLabel: "Отозвано",
				badgeTone: "danger",
			};
		case "expired":
			return {
				title: "Срок действия ссылки истёк",
				description:
					serverMessage ||
					"Ссылка действовала 7 дней и больше не активна. Попросите администратора клиники прислать новую ссылку.",
				primaryLabel: "Перейти ко входу",
				badgeLabel: "Истекло",
				badgeTone: "warning",
			};
		case "not_found":
		default:
			return {
				title: "Ссылка недействительна",
				description:
					serverMessage ||
					"Приглашение не найдено — возможно, адрес скопирован не полностью. Запросите новую ссылку у администратора клиники.",
				primaryLabel: "Перейти ко входу",
				badgeLabel: "Не найдено",
				badgeTone: "danger",
			};
	}
}

export interface UseAcceptInviteOptions {
	readonly token: string;
	readonly onSuccess: (
		clinicProfile: { organizationId?: string; [key: string]: unknown },
		userProfile?: StaffUser | Record<string, unknown> | null,
	) => void;
	readonly initialPreview?: InvitePreviewResult | null | undefined;
}

export function useAcceptInvite({
	token,
	onSuccess,
	initialPreview,
}: UseAcceptInviteOptions) {
	const [preview, setPreview] = useState<InvitePreviewResult | null>(
		initialPreview ?? null,
	);
	const [checking, setChecking] = useState<boolean>(!initialPreview);
	const [checkError, setCheckError] = useState<string | null>(null);

	const [fullName, setFullName] = useState("");
	const [password, setPassword] = useState("");
	const [showPassword, setShowPassword] = useState(false);
	const [pinCode, setPinCode] = useState("");
	const [loading, setLoading] = useState(false);
	const [formError, setFormError] = useState<string | null>(null);
	const inFlightRef = useRef(false);

	const loadPreview = useCallback(
		async (signal?: AbortSignal) => {
			if (!token.trim()) {
				setPreview({
					status: "not_found",
					clinicName: null,
					role: null,
					email: null,
					expiresAt: null,
					message: "В ссылке не указан код приглашения.",
				});
				setChecking(false);
				return;
			}
			setChecking(true);
			setCheckError(null);
			try {
				const result = await inspectInviteApi(token, signal);
				if (signal?.aborted) return;
				setPreview(result);
			} catch (err: unknown) {
				if (
					signal?.aborted ||
					(err instanceof DOMException && err.name === "AbortError") ||
					(err instanceof Error && err.name === "AbortError")
				) {
					return;
				}
				clientLogger.warn("[AcceptInvite] Failed to inspect invite token", err);
				const rawMsg = err instanceof Error ? err.message : null;
				setCheckError(
					sanitizeServerErrorMessage(
						rawMsg,
						"Не удалось проверить ссылку приглашения — нет связи с сервером. Нажмите «Повторить».",
					),
				);
			} finally {
				if (!signal?.aborted) {
					setChecking(false);
				}
			}
		},
		[token],
	);

	useEffect(() => {
		if (typeof window !== "undefined" && window.location.hash.includes("token=")) {
			window.history.replaceState(null, "", "/");
		}
	}, []);

	useEffect(() => {
		if (initialPreview) return;
		const controller = new AbortController();
		void loadPreview(controller.signal);
		return () => {
			controller.abort();
		};
	}, [initialPreview, loadPreview]);

	const handleSubmit = async (e: React.FormEvent) => {
		e.preventDefault();
		if (inFlightRef.current || loading) return;

		setFormError(null);
		const validationError = validateAcceptInviteForm({
			fullName,
			password,
			pinCode,
		});
		if (validationError) {
			setFormError(validationError);
			return;
		}

		inFlightRef.current = true;
		setLoading(true);
		try {
			const data = await acceptInviteApi({
				token: token.trim(),
				fullName: fullName.trim(),
				password,
				pinCode: pinCode.trim(),
			});

			// Сбрасываем старые токены и демо-режим ДО записи новой сессии (защита от смешивания тенантов).
			disableDemoShowcaseMode();
			safeLocalStorageRemoveItem(DENTE_CLINIC_TOKEN_KEY);
			safeLocalStorageRemoveItem(DENTE_STAFF_TOKEN_KEY);
			safeLocalStorageSetItem(DENTE_CLINIC_TOKEN_KEY, data.clinicToken);
			safeLocalStorageSetItem(DENTE_STAFF_TOKEN_KEY, data.staffToken);

			if (data.user.id && data.user.fullName && data.user.role) {
				cacheActiveStaffUser({
					id: data.user.id,
					fullName: data.user.fullName,
					role: data.user.role,
					organizationId: data.user.organizationId,
					...(typeof data.user.email === "string"
						? { email: data.user.email }
						: {}),
				});
			}
			showToast("Профиль создан. Добро пожаловать в клинику.", "success");
			onSuccess({ organizationId: data.user.organizationId }, data.user);
		} catch (err: unknown) {
			clientLogger.warn("[AcceptInvite] Failed to accept invite", err);
			const status = err instanceof HttpResponseError ? err.status : null;
			const rawMessage = err instanceof Error ? err.message : null;
			const cleanMessage = sanitizeServerErrorMessage(
				rawMessage,
				"Не удалось активировать профиль — проверьте данные и нажмите «Повторить».",
			);

			if (status === 410) {
				setPreview((prev) => ({
					status: rawMessage?.toLowerCase().includes("отозв") ? "revoked" : "expired",
					clinicName: prev?.clinicName ?? null,
					role: prev?.role ?? null,
					email: prev?.email ?? null,
					expiresAt: prev?.expiresAt ?? null,
					message: cleanMessage,
				}));
				return;
			}
			if (status === 409 && rawMessage?.toLowerCase().includes("уже использовано")) {
				setPreview((prev) => ({
					status: "accepted",
					clinicName: prev?.clinicName ?? null,
					role: prev?.role ?? null,
					email: prev?.email ?? null,
					expiresAt: prev?.expiresAt ?? null,
					message: cleanMessage,
				}));
				return;
			}
			setFormError(cleanMessage);
		} finally {
			inFlightRef.current = false;
			setLoading(false);
		}
	};

	return {
		preview,
		checking,
		checkError,
		fullName,
		setFullName,
		password,
		setPassword,
		showPassword,
		setShowPassword,
		pinCode,
		setPinCode,
		loading,
		formError,
		reloadPreview: () => void loadPreview(),
		handleSubmit,
	};
}
