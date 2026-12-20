import { type StaffRole } from "@dental/shared";
import type React from "react";
import { useEffect, useRef, useState } from "react";
import { actionFailureToast } from "../../../lib/panelStateText";
import { settingsRequestRawResult } from "../../../services/settingsApi";
import { logger } from "../../../utils/logger";
import { showToast } from "../../GlobalToast";
import { copyToClinicClipboard } from "../../ui";
import {
	inviteRoleTitle,
	parseInviteCreationPayload,
} from "../settingsInviteRoles";

const COPY_FEEDBACK_RESET_MS = 2000;

export function useInviteStaffForm() {
	const [inviteEmail, setInviteEmail] = useState("");
	const [inviteRole, setInviteRole] = useState<StaffRole>("doctor");
	const [inviteLink, setInviteLink] = useState("");
	const [loading, setLoading] = useState(false);
	const [copied, setCopied] = useState(false);
	const copyResetTimerRef = useRef<number | null>(null);

	useEffect(() => {
		return () => {
			if (copyResetTimerRef.current !== null) {
				window.clearTimeout(copyResetTimerRef.current);
				copyResetTimerRef.current = null;
			}
		};
	}, []);

	const handleGenerateInvite = async (e: React.FormEvent) => {
		e.preventDefault();
		if (!inviteEmail.trim()) {
			showToast(
				"Укажите рабочий адрес почты сотрудника — по нему он войдёт в программу",
				"warning",
			);
			return;
		}
		setLoading(true);
		setCopied(false);
		setInviteLink("");
		try {
			const res = await settingsRequestRawResult("POST", "/api/auth/invites/create", {
				email: inviteEmail.trim(),
				role: inviteRole,
			});
			const outcome = parseInviteCreationPayload(res.status, res.text);
			if (!outcome.ok) {
				logger.error("[приглашение] не создано, ответ", outcome.status);
				showToast(
					outcome.message ??
						actionFailureToast(
							`Приглашение для ${inviteEmail.trim()} не создано`,
							outcome.status,
						),
					"error",
				);
				return;
			}
			setInviteLink(window.location.origin + outcome.inviteLink);
			showToast(
				`Ссылка для ${inviteRoleTitle(inviteRole).toLowerCase()} готова — скопируйте её и передайте сотруднику, она действует 7 дней`,
				"success",
			);
		} catch (err) {
			logger.error("[приглашение] запрос не дошёл до сервера", err);
			showToast(
				actionFailureToast(
					`Приглашение для ${inviteEmail.trim()} не создано`,
					null,
				),
				"error",
			);
		} finally {
			setLoading(false);
		}
	};

	const handleCopy = () => {
		if (!inviteLink) return;
		void copyToClinicClipboard(inviteLink).then((ok) => {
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
	};

	return {
		inviteEmail,
		setInviteEmail,
		inviteRole,
		setInviteRole,
		inviteLink,
		loading,
		copied,
		handleGenerateInvite,
		handleCopy,
	};
}
