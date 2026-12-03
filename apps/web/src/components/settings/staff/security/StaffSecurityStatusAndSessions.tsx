import type { StaffProfileExtended } from "@dental/shared";
import { LogOut, UserCheck, UserX } from "lucide-react";
import React, { useState } from "react";
import { denteAdminSecretRequestHeaders } from "../../../../lib/denteRequestHeaders";
import { clientLogger } from "../../../../services/logging/clientLogger";
import { showToast } from "../../../GlobalToast";
import { DenteButton } from "../../../ui";

interface Props {
	staffMember: StaffProfileExtended;
	onSaved?: (() => void) | undefined;
}

export const StaffSecurityStatusAndSessions: React.FC<Props> = ({ staffMember, onSaved }) => {
	const [isActive, setIsActive] = useState<boolean>(staffMember.active !== false);
	const [isToggling, setIsToggling] = useState(false);
	const [isLoggingOut, setIsLoggingOut] = useState(false);

	const handleToggleActive = async () => {
		const nextState = !isActive;
		setIsToggling(true);
		try {
			const res = await fetch(`/api/staff/${staffMember.id}/profile`, {
				method: "PUT",
				headers: denteAdminSecretRequestHeaders({ "Content-Type": "application/json" }),
				body: JSON.stringify({ active: nextState }),
			});
			if (!res.ok) {
				let msg = "Не удалось изменить статус сотрудника";
				try {
					const errJson: unknown = await res.json();
					if (
						typeof errJson === "object" &&
						errJson !== null &&
						"message" in errJson &&
						typeof errJson.message === "string" &&
						errJson.message
					) {
						msg = errJson.message;
					}
				} catch (parseErr) {
					clientLogger.warn("[StaffSecurityStatusAndSessions] Non-JSON error on profile update", parseErr);
				}
				showToast(msg, "error");
				return;
			}
			setIsActive(nextState);
			showToast(nextState ? "Сотрудник активен" : "Сотрудник деактивирован", "success");
			onSaved?.();
		} catch {
			showToast("Ошибка связи с сервером", "error");
		} finally {
			setIsToggling(false);
		}
	};

	const handleTerminateSessions = async () => {
		setIsLoggingOut(true);
		try {
			const res = await fetch(`/api/staff/${staffMember.id}/terminate-session`, {
				method: "POST",
				headers: denteAdminSecretRequestHeaders({ "Content-Type": "application/json" }),
			});
			if (!res.ok) {
				let msg = "Не удалось завершить сессию сотрудника";
				try {
					const errJson: unknown = await res.json();
					if (
						typeof errJson === "object" &&
						errJson !== null &&
						"message" in errJson &&
						typeof errJson.message === "string" &&
						errJson.message
					) {
						msg = errJson.message;
					}
				} catch (parseErr) {
					clientLogger.warn("[StaffSecurityStatusAndSessions] Non-JSON error on terminate-session", parseErr);
				}
				showToast(msg, "error");
				return;
			}
			showToast("Все активные сессии сотрудника завершены", "success");
			onSaved?.();
		} catch {
			showToast("Ошибка связи с сервером при сбросе сессий", "error");
		} finally {
			setIsLoggingOut(false);
		}
	};

	return (
		<div className="p-4 border border-[var(--line)] rounded-xl bg-[var(--paper)] space-y-4">
			<div className="flex items-center justify-between flex-wrap gap-2">
				<div>
					<h5 className="m-0 text-sm font-semibold text-[var(--ink)]">Статус в клинике</h5>
					<p className="text-xs text-[var(--muted)] m-0">
						{isActive ? "Сотрудник ведёт приём и отображается в расписании" : "Доступ заблокирован"}
					</p>
				</div>
				<DenteButton
					type="button"
					variant="secondary"
					size="sm"
					onClick={handleToggleActive}
					disabled={isToggling}
					className={`min-h-[44px] sm:min-h-[36px] ${
						isActive
							? "border-emerald-500/20 bg-emerald-500/10 text-emerald-600 dark:text-emerald-400"
							: "border-rose-500/20 bg-rose-500/10 text-rose-600 dark:text-rose-400"
					}`}
					leftIcon={isActive ? <UserCheck size={14} /> : <UserX size={14} />}
				>
					<span>{isActive ? "Активен" : "Заблокирован"}</span>
				</DenteButton>
			</div>

			<div className="pt-3 border-t border-[var(--line-subtle)] flex items-center justify-between flex-wrap gap-2">
				<div>
					<h5 className="m-0 text-xs font-semibold text-[var(--ink)]">Активные входы и сессии</h5>
					<p className="text-[11px] text-[var(--muted)] m-0">Сбросить авторизацию на всех устройствах</p>
				</div>
				<DenteButton
					type="button"
					variant="destructive"
					size="sm"
					onClick={handleTerminateSessions}
					disabled={isLoggingOut}
					className="min-h-[44px] sm:min-h-[36px]"
					leftIcon={<LogOut size={13} />}
				>
					<span>Завершить сессии</span>
				</DenteButton>
			</div>
		</div>
	);
};
