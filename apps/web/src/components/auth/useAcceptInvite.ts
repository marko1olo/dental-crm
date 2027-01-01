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
import { defaultClinicI18nStore, useTranslation, type ShellTranslateFn } from "../../i18n";
import { clearInviteTokenFromSession, persistInviteTokenInSession } from "./AuthHub";
import type { StaffUser } from "./staffPinPad/staffPinPadTypes";

const PIN_PATTERN = /^\d{4,12}$/;

export function validateAcceptInviteForm(
	input: {
		readonly fullName: string;
		readonly password: string;
		readonly pinCode: string;
	},
	t: ShellTranslateFn = defaultClinicI18nStore.t,
): string | null {
	if (!input.fullName.trim()) {
		return t("auth.inviteErrFullName");
	}
	if (!input.password || input.password.length < 8) {
		return t("auth.errPasswordMin8");
	}
	const cleanPin = input.pinCode.trim();
	if (cleanPin.length > 0 && !PIN_PATTERN.test(cleanPin)) {
		return t("auth.inviteErrPinFormat");
	}
	return null;
}

export function getInviteTerminalStateCopy(
	status: Exclude<InvitePreviewStatus, "valid">,
	serverMessage: string | null,
	t: ShellTranslateFn = defaultClinicI18nStore.t,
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
				title: t("auth.inviteAcceptedTitle"),
				description: serverMessage || t("auth.inviteAcceptedDesc"),
				primaryLabel: t("auth.inviteSignInBtn"),
				badgeLabel: t("auth.inviteAcceptedBadge"),
				badgeTone: "info",
			};
		case "revoked":
			return {
				title: t("auth.inviteRevokedTitle"),
				description: serverMessage || t("auth.inviteRevokedDesc"),
				primaryLabel: t("auth.inviteGoToLogin"),
				badgeLabel: t("auth.inviteRevokedBadge"),
				badgeTone: "danger",
			};
		case "expired":
			return {
				title: t("auth.inviteExpiredTitle"),
				description: serverMessage || t("auth.inviteExpiredDesc"),
				primaryLabel: t("auth.inviteGoToLogin"),
				badgeLabel: t("auth.inviteExpiredBadge"),
				badgeTone: "warning",
			};
		case "not_found":
		default:
			return {
				title: t("auth.inviteNotFoundTitle"),
				description: serverMessage || t("auth.inviteNotFoundDesc"),
				primaryLabel: t("auth.inviteGoToLogin"),
				badgeLabel: t("auth.inviteNotFoundBadge"),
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
	const { t } = useTranslation("auth");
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
					message: t("auth.inviteErrMissingToken"),
				});
				setChecking(false);
				return;
			}
			setChecking(true);
			setCheckError(null);
			try {
				const result = await inspectInviteApi(token, signal);
				if (signal?.aborted) return;
				if (result.status !== "valid") {
					clearInviteTokenFromSession();
				}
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
						t("auth.inviteErrCheckNetwork"),
					),
				);
			} finally {
				if (!signal?.aborted) {
					setChecking(false);
				}
			}
		},
		[token, t],
	);

	useEffect(() => {
		if (typeof window !== "undefined" && window.location.hash.includes("token=")) {
			// Persist token in sessionStorage BEFORE stripping ?token= from the address bar (F5-safe, cleared on success/cancel/404/409/410).
			if (token.trim()) {
				persistInviteTokenInSession(token);
			}
			// Preserve #/auth/accept-invite route while stripping the secret token from the address bar so F5 stays on accept-invite (not #shift).
			const strippedHash =
				window.location.hash.startsWith("#/auth/accept-invite") ||
				window.location.hash.startsWith("#auth/accept-invite")
					? "#/auth/accept-invite"
					: "";
			window.history.replaceState(
				null,
				"",
				`${window.location.pathname}${window.location.search}${strippedHash}`,
			);
		}
	}, [token]);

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
		const validationError = validateAcceptInviteForm(
			{
				fullName,
				password,
				pinCode,
			},
			t,
		);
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
			showToast(t("auth.inviteToastActivated"), "success");
			clearInviteTokenFromSession();
			onSuccess({ organizationId: data.user.organizationId }, data.user);
		} catch (err: unknown) {
			clientLogger.warn("[AcceptInvite] Failed to accept invite", err);
			const status = err instanceof HttpResponseError ? err.status : null;
			const rawMessage = err instanceof Error ? err.message : null;
			const cleanMessage = sanitizeServerErrorMessage(
				rawMessage,
				t("auth.inviteErrActivateNetwork"),
			);

			if (status === 410) {
				clearInviteTokenFromSession();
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
			if (status === 404) {
				clearInviteTokenFromSession();
				setPreview((prev) => ({
					status: "not_found",
					clinicName: prev?.clinicName ?? null,
					role: prev?.role ?? null,
					email: prev?.email ?? null,
					expiresAt: prev?.expiresAt ?? null,
					message: cleanMessage,
				}));
				return;
			}
			if (status === 409 && rawMessage?.toLowerCase().includes("уже использовано")) {
				clearInviteTokenFromSession();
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
