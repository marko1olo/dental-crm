import { type StaffRole } from "@dental/shared";
import {
	formatInClinicTz,
	resolveClinicTimeZone,
} from "@dental/shared/time/clinicTime";
import type React from "react";
import { useCallback, useEffect, useRef, useState } from "react";
import { sanitizeServerErrorMessage } from "../../../lib/apiResponseHandler";
import { actionFailureToast } from "../../../lib/panelStateText";
import {
	listPendingInvitesApi,
	type PendingInviteDto,
	reissueInviteApi,
	revokeInviteApi,
} from "../../../services/invitationsApi";
import { settingsRequestRawResult } from "../../../services/settingsApi";
import { useAppStore } from "../../../store/appStore";
import { logger } from "../../../utils/logger";
import { showToast } from "../../GlobalToast";
import { copyToClinicClipboard } from "../../ui";
import {
	inviteLinkForClipboard,
	inviteRoleTitle,
	parseInviteCreationPayload,
} from "../settingsInviteRoles";

const COPY_FEEDBACK_RESET_MS = 2000;

export interface UseInviteStaffFormOptions {
	readonly initialPendingInvites?: readonly PendingInviteDto[] | undefined;
	readonly clinicTimezone?: string | undefined;
}

export function formatInviteExpiryInClinicTz(
	isoString: string,
	ianaTz?: string | null,
): string {
	const parsed = new Date(isoString);
	if (Number.isNaN(parsed.getTime())) {
		return "—";
	}
	return formatInClinicTz(
		parsed,
		resolveClinicTimeZone(ianaTz),
		"DD.MM.YYYY HH:mm",
	);
}

export function useInviteStaffForm(options?: UseInviteStaffFormOptions) {
	const storeClinicTz = useAppStore(
		(state) =>
			state.clinicProfileDraft?.timezone ??
			state.dashboard?.clinicSettings?.profile?.timezone,
	);
	const resolvedClinicTz = resolveClinicTimeZone(
		options?.clinicTimezone ?? storeClinicTz,
	);

	const [inviteEmail, setInviteEmail] = useState("");
	const [inviteRole, setInviteRole] = useState<StaffRole>("doctor");
	const [inviteLink, setInviteLink] = useState("");
	const [loading, setLoading] = useState(false);
	const [copied, setCopied] = useState(false);

	const [pendingInvites, setPendingInvites] = useState<PendingInviteDto[]>(
		() => (options?.initialPendingInvites ? [...options.initialPendingInvites] : []),
	);
	const [pendingLoading, setPendingLoading] = useState<boolean>(
		!options?.initialPendingInvites,
	);
	const [pendingError, setPendingError] = useState<string | null>(null);
	const [busyInviteId, setBusyInviteId] = useState<string | null>(null);

	const copyResetTimerRef = useRef<number | null>(null);
	const createInFlightRef = useRef(false);

	const loadPendingInvites = useCallback(async (signal?: AbortSignal) => {
		setPendingLoading(true);
		setPendingError(null);
		try {
			const invites = await listPendingInvitesApi(signal);
			if (signal?.aborted) return;
			setPendingInvites(invites);
		} catch (err: unknown) {
			if (
				signal?.aborted ||
				(err instanceof DOMException && err.name === "AbortError") ||
				(err instanceof Error && err.name === "AbortError")
			) {
				return;
			}
			logger.warn("[приглашения] не удалось загрузить список ожидающих", err);
			const rawMsg = err instanceof Error ? err.message : null;
			setPendingError(
				sanitizeServerErrorMessage(
					rawMsg,
					"Не удалось загрузить ожидающие приглашения. Нажмите «Повторить».",
				),
			);
		} finally {
			if (!signal?.aborted) {
				setPendingLoading(false);
			}
		}
	}, []);

	useEffect(() => {
		if (options?.initialPendingInvites) return;
		const controller = new AbortController();
		void loadPendingInvites(controller.signal);
		return () => {
			controller.abort();
		};
	}, [loadPendingInvites, options?.initialPendingInvites]);

	useEffect(() => {
		return () => {
			if (copyResetTimerRef.current !== null) {
				window.clearTimeout(copyResetTimerRef.current);
				copyResetTimerRef.current = null;
			}
		};
	}, []);

	const copyLinkWithFeedback = useCallback((absoluteUrl: string) => {
		if (!absoluteUrl) return;
		void copyToClinicClipboard(absoluteUrl).then((ok) => {
			if (!ok) {
				showToast("Не удалось скопировать ссылку приглашения", "warning");
				return;
			}
			setCopied(true);
			showToast("Ссылка скопирована", "success");
			if (copyResetTimerRef.current !== null) {
				window.clearTimeout(copyResetTimerRef.current);
			}
			copyResetTimerRef.current = window.setTimeout(() => {
				copyResetTimerRef.current = null;
				setCopied(false);
			}, COPY_FEEDBACK_RESET_MS);
		});
	}, []);

	const handleGenerateInvite = async (e: React.FormEvent) => {
		e.preventDefault();
		if (createInFlightRef.current || loading) return;

		const normalizedEmail = inviteEmail.trim().toLowerCase();
		if (!normalizedEmail) {
			showToast(
				"Укажите рабочий адрес почты сотрудника — по нему он войдёт в программу",
				"warning",
			);
			return;
		}
		createInFlightRef.current = true;
		setLoading(true);
		setCopied(false);
		setInviteLink("");
		try {
			const res = await settingsRequestRawResult(
				"POST",
				"/api/auth/invites/create",
				{
					email: normalizedEmail,
					role: inviteRole,
				},
			);
			const outcome = parseInviteCreationPayload(res.status, res.text);
			if (!outcome.ok) {
				logger.error("[приглашение] не создано, ответ", outcome.status);
				showToast(
					outcome.message ??
						actionFailureToast(
							`Приглашение для ${normalizedEmail} не создано`,
							outcome.status,
						),
					"error",
				);
				return;
			}
			const fullUrl = inviteLinkForClipboard(
				window.location.origin,
				outcome.inviteLink,
			);
			setInviteLink(fullUrl);
			setInviteEmail("");
			showToast(
				`Ссылка для ${inviteRoleTitle(inviteRole).toLowerCase()} готова — скопируйте её и передайте сотруднику, она действует 7 дней`,
				"success",
			);
			void loadPendingInvites();
		} catch (err) {
			logger.error("[приглашение] запрос не дошёл до сервера", err);
			showToast(
				actionFailureToast(
					`Приглашение для ${normalizedEmail} не создано`,
					null,
				),
				"error",
			);
		} finally {
			createInFlightRef.current = false;
			setLoading(false);
		}
	};

	const handleCopy = () => {
		copyLinkWithFeedback(inviteLink);
	};

	const handleReissueAndCopy = async (inviteId: string) => {
		if (busyInviteId) return;
		setBusyInviteId(inviteId);
		try {
			const res = await reissueInviteApi(inviteId);
			const fullUrl = inviteLinkForClipboard(
				window.location.origin,
				res.inviteLink,
			);
			setInviteLink(fullUrl);
			setPendingInvites((prev) =>
				prev.map((item) => (item.id === inviteId ? res.invite : item)),
			);
			copyLinkWithFeedback(fullUrl);
		} catch (err: unknown) {
			logger.warn("[приглашения] не удалось обновить ссылку", err);
			const rawMsg = err instanceof Error ? err.message : null;
			showToast(
				sanitizeServerErrorMessage(
					rawMsg,
					"Не удалось обновить ссылку приглашения.",
				),
				"error",
			);
		} finally {
			setBusyInviteId(null);
		}
	};

	const handleRevokeInvite = async (inviteId: string) => {
		if (busyInviteId) return;
		setBusyInviteId(inviteId);
		try {
			await revokeInviteApi(inviteId);
			setPendingInvites((prev) => prev.filter((item) => item.id !== inviteId));
			showToast("Приглашение отозвано", "success");
		} catch (err: unknown) {
			logger.warn("[приглашения] не удалось отозвать приглашение", err);
			const rawMsg = err instanceof Error ? err.message : null;
			showToast(
				sanitizeServerErrorMessage(rawMsg, "Не удалось отозвать приглашение."),
				"error",
			);
		} finally {
			setBusyInviteId(null);
		}
	};

	return {
		inviteEmail,
		setInviteEmail,
		inviteRole,
		setInviteRole,
		inviteLink,
		loading,
		copied,
		pendingInvites,
		pendingLoading,
		pendingError,
		busyInviteId,
		resolvedClinicTz,
		handleGenerateInvite,
		handleCopy,
		handleReissueAndCopy,
		handleRevokeInvite,
		reloadPendingInvites: () => void loadPendingInvites(),
	};
}
