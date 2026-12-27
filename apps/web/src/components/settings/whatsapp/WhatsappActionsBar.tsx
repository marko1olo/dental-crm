import React from "react";
import { Check, RefreshCw, Shield } from "lucide-react";
import { DenteButton } from "../../ui";
import { isWhatsappSettingsSaveDisabled } from "./utils.js";

export interface WhatsappActionsBarProps {
	dirty: boolean;
	cleanSavedNotice: boolean;
	loading: boolean;
	canSave: boolean;
	saveState: string;
	saveError: string | null;
	onReload: () => void;
	onSave: () => void;
}

export function WhatsappActionsBar({
	dirty,
	cleanSavedNotice,
	loading,
	canSave,
	saveState,
	saveError,
	onReload,
	onSave,
}: WhatsappActionsBarProps) {
	return (
		<div className="whatsapp-actions-container">
			<div className="messenger-panel-actions">
				<div
					className="messenger-panel-status-indicator"
					style={{
						display: "flex",
						alignItems: "center",
						gap: "8px",
						marginRight: "auto",
					}}
				>
					{dirty ? (
						<span
							className="messenger-dirty-badge"
							data-testid="dirty-badge"
							style={{
								display: "inline-flex",
								alignItems: "center",
								gap: "6px",
								fontSize: "12px",
								color: "var(--amber)",
								fontWeight: 500,
							}}
						>
							<span
								className="dirty-dot"
								style={{
									width: "8px",
									height: "8px",
									borderRadius: "50%",
									background: "var(--amber)",
									display: "inline-block",
									flexShrink: 0,
								}}
								aria-hidden="true"
							/>
							Есть несохраненные изменения
						</span>
					) : (
						<span
							className="messenger-clean-badge"
							data-testid="clean-badge"
							style={{
								display: "inline-flex",
								alignItems: "center",
								gap: "6px",
								fontSize: "12px",
								color: "var(--muted)",
							}}
						>
							{cleanSavedNotice
								? "Настройки актуальны (сохранено)"
								: "Настройки актуальны"}
						</span>
					)}
				</div>

				<DenteButton
					type="button"
					variant="secondary"
					size="sm"
					onClick={onReload}
					disabled={loading}
					aria-label="Обновить данные"
					title="Обновить"
					leftIcon={<RefreshCw className="w-4 h-4 shrink-0 text-current" />}
				/>

				<DenteButton
					type="button"
					variant="primary"
					clinicalAutonomy={false}
					onClick={onSave}
					/* canSave — разрешение хука: настройки прочитаны и сохранение не
					   затрёт живые значения. Кнопка не блокируется при !dirty,
					   позволяя повторное сохранение для синхронизации настроек
					   или принудительного обновления вебхука. */
					disabled={isWhatsappSettingsSaveDisabled(canSave, saveState)}
				>
					{saveState === "saving" && "Сохранение..."}
					{saveState === "saved" && (
						<>
							<Check size={14} /> <span>Сохранено</span>
						</>
					)}
					{saveState === "error" && "Ошибка"}
					{saveState === "idle" && "Сохранить"}
				</DenteButton>
			</div>

			{saveError && (
				<p className="messenger-save-error" role="alert">
					{saveError}
				</p>
			)}

			<div className="messenger-setup-guide">
				<Shield size={14} aria-hidden="true" />
				<p>
					<strong>Как подключить WhatsApp:</strong> откройте кабинет Meta для бизнеса,
					перейдите в раздел настроек WhatsApp и скопируйте идентификатор номера телефона
					и постоянный ключ доступа. Вставьте адрес входящих событий выше в поле адреса
					уведомлений и укажите тот же проверочный ключ.
				</p>
			</div>
		</div>
	);
}
