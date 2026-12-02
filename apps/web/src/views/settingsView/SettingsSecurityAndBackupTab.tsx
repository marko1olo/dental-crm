/**
 * @file apps/web/src/views/settingsView/SettingsSecurityAndBackupTab.tsx
 * @description Layer 4: Security credentials, admin session unlock, 2FA, and backup access tab.
 */

import type React from "react";
import { Lock, ShieldCheck } from "lucide-react";
import { DenteButton } from "../../components/ui/DenteButton";
import type { SettingsSecurityAndBackupTabProps } from "./types.js";

export function SettingsSecurityAndBackupTab({
	settingsProps,
	telegramAdminSecretSession,
	setTelegramAdminSecretDraft,
	unlockTelegramAdminSession,
	lockTelegramAdminSession,
}: SettingsSecurityAndBackupTabProps) {
	return (
		<details className="settings-advanced-block settings-admin-secret-block mb-4">
			<summary className="settings-advanced-toggle">
				<span className="settings-advanced-label flex items-center gap-1.5">
					<Lock size={15} className="text-amber-500 shrink-0" />
					<span>Доступ к защищенным настройкам</span>
				</span>
				<span className="settings-advanced-hint">
					только если требует сервер
				</span>
				<span className="settings-advanced-chevron">▼</span>
			</summary>
			<article className="telegram-link-panel telegram-admin-panel settings-advanced-form">
				<p>
					Если сервер клиники требует админ-доступ, введите секрет для
					изменений профиля, команды, кресел, источников, импорта и
					аудита. В браузере он не сохраняется.
				</p>
				{typeof settingsProps.adminSecretScopeWarning === "string" ? (
					<p>{settingsProps.adminSecretScopeWarning}</p>
				) : null}
				<div className="telegram-link-controls">
					<label>
						Секрет администратора клиники для настроек
						<input
							type="password"
							autoComplete="current-password"
							value={typeof settingsProps.telegramAdminSecretDraft === "string" ? settingsProps.telegramAdminSecretDraft : ""}
							onChange={(event) => {
								setTelegramAdminSecretDraft?.(event.target.value);
							}}
							onKeyDown={(event) => {
								if (event.key === "Enter" && Boolean(settingsProps.adminSecretReady)) {
									event.preventDefault();
									unlockTelegramAdminSession?.();
								}
							}}
							placeholder="введите секрет администратора"
							aria-describedby={
								!settingsProps.adminSecretReady
									? "settings-admin-unlock-guidance"
									: undefined
							}
						/>
					</label>
					{!settingsProps.adminSecretReady ? (
						<p
							className="admin-unlock-guidance"
							id="settings-admin-unlock-guidance"
							role="status"
							aria-live="polite"
						>
							Введите секрет администратора клиники, чтобы менять
							защищенные настройки.
						</p>
					) : null}
					<DenteButton
						variant="secondary"
						size="md"
						onClick={unlockTelegramAdminSession}
						disabled={!settingsProps.adminSecretReady}
						leftIcon={<ShieldCheck className="w-4 h-4 shrink-0" aria-hidden="true" />}
					>
						Разблокировать
					</DenteButton>
					<DenteButton
						variant="secondary"
						size="md"
						onClick={lockTelegramAdminSession}
						disabled={!telegramAdminSecretSession}
					>
						Забыть секрет
					</DenteButton>
				</div>
				<p>
					{telegramAdminSecretSession
						? "Админ-доступ активен до перезагрузки страницы."
						: "Без секрета работают только окружения без обязательного админ-доступа."}
				</p>
			</article>
		</details>
	);
}
