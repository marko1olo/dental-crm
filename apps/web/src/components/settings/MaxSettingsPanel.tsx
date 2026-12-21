import React, { useState } from "react";
import {
	Check,
	Copy,
	ExternalLink,
	HelpCircle,
	MessageSquare,
	RefreshCw,
	Shield,
	Wifi,
	WifiOff,
} from "lucide-react";
import type { MaxStaffRouting } from "../../hooks/useMaxSettings.js";
import {
	MAX_SETTINGS_PANEL_SUBJECT,
	useMaxSettings,
} from "../../hooks/useMaxSettings.js";
import { panelStateText } from "../../lib/panelStateText";
import { PanelLoadFailure } from "../PanelLoadFailure";
import { showToast } from "../GlobalToast";
import {
	MessengerRoutingRules,
	messengerRoutingChanged,
} from "./MessengerRoutingRules.js";
import { copyToClinicClipboard, DenteButton, DenteInput, DenteSwitch } from "../ui";

export const MAX_FEATURE_LABELS: Record<string, string> = {
	chat: "Входящие сообщения и чат",
	notifications: "Сервисные уведомления клиники",
	reminders: "Напоминания о приёмах за 24ч и 2ч",
};

/**
 * Вычисляет наличие несохраненных изменений в форме настроек MAX.
 */
export function computeMaxSettingsDirty(params: {
	botIdDraft: string;
	settingsBotId: string | null | undefined;
	isActiveDraft: boolean;
	settingsIsActive: boolean | undefined;
	enabledFeaturesDraft?: string[] | undefined;
	settingsEnabledFeatures?: string[] | undefined;
	staffRoutingDraft: MaxStaffRouting;
	settingsStaffRouting: MaxStaffRouting | undefined;
	apiTokenDraft: string;
}): boolean {
	const featuresChanged = params.enabledFeaturesDraft
		? (params.enabledFeaturesDraft.length !== (params.settingsEnabledFeatures?.length ?? 0) ||
		   params.enabledFeaturesDraft.some((f) => !params.settingsEnabledFeatures?.includes(f)))
		: false;
	return (
		params.botIdDraft !== (params.settingsBotId ?? "") ||
		params.isActiveDraft !== (params.settingsIsActive ?? false) ||
		featuresChanged ||
		messengerRoutingChanged(params.staffRoutingDraft, params.settingsStaffRouting) ||
		params.apiTokenDraft.trim() !== ""
	);
}

/**
 * Проверяет, заблокирована ли кнопка сохранения настроек MAX.
 * По Мандату 8e кнопка сохранения не должна блокироваться из-за отсутствия
 * изменений (!dirty). Блокировка допустима ТОЛЬКО если сохранение небезопасно
 * (!canSave — черновики ещё не прочитаны с сервера) либо уже идёт процесс сохранения (saveState === "saving").
 */
export function isMaxSettingsSaveDisabled(
	canSave: boolean,
	saveState: string,
): boolean {
	return !canSave || saveState === "saving";
}

interface StaffOption {
	id: string;
	fullName: string;
}

interface Props {
	staffOptions: StaffOption[];
	serverBaseUrl: string | undefined;
	useSettingsHook?: typeof useMaxSettings;
}

export function MaxSettingsPanel({
	staffOptions,
	serverBaseUrl,
	useSettingsHook = useMaxSettings,
}: Props) {
	const {
		settings,
		status,
		statusUnknown,
		loadState,
		loadFailureStatus,
		canSave,
		loading,
		saveState,
		saveError,
		botIdDraft,
		setBotIdDraft,
		apiTokenDraft,
		setApiTokenDraft,
		isActiveDraft,
		setIsActiveDraft,
		enabledFeaturesDraft,
		toggleFeature,
		staffRoutingDraft,
		setStaffRoutingDraft,
		save,
		reload,
	} = useSettingsHook();

	const [cleanSavedNotice, setCleanSavedNotice] = useState(false);

	// The webhook URL is our server endpoint that MAX platform calls
	const myWebhookUrl = serverBaseUrl
		? `${serverBaseUrl}/api/max/webhook`
		: `${window.location.origin}/api/max/webhook`;

	const copyWebhook = () => {
		void copyToClinicClipboard(myWebhookUrl).then((copied) => {
			showToast(
				copied ? "Адрес уведомлений скопирован" : "Не удалось скопировать адрес уведомлений",
				copied ? "info" : "warning",
			);
		});
	};

	/*
	 * Признак изменений. РОУТИНГ И ФИЧИ ЗДЕСЬ ОБЯЗАТЕЛЬНЫ: без них владелец назначал,
	 * кому идут входящие сообщения пациентов или включал модули, а кнопка «Сохранить» оставалась
	 * выключенной (`disabled={!dirty}`).
	 */
	const dirty = computeMaxSettingsDirty({
		botIdDraft,
		settingsBotId: settings?.botId,
		isActiveDraft,
		settingsIsActive: settings?.isActive,
		enabledFeaturesDraft,
		settingsEnabledFeatures: settings?.enabledFeatures,
		staffRoutingDraft,
		settingsStaffRouting: settings?.staffRouting,
		apiTokenDraft,
	});

	const handleSave = () => {
		if (isMaxSettingsSaveDisabled(canSave, saveState)) {
			return;
		}
		if (!dirty) {
			showToast("Настройки актуальны — уже сохранено", "info");
			setCleanSavedNotice(true);
			setTimeout(() => {
				setCleanSavedNotice(false);
			}, 2500);
		}
		void save();
	};

	/*
	 * ЗНАЧОК СОСТОЯНИЯ НЕ ИМЕЕТ ПРАВА ВРАТЬ. Было два состояния: «Подключён» и
	 * «Не подключён», причём во второе сваливался и отказ проверки — /api/max/status
	 * ответил 500 или до сервера не дошли вовсе. Владелец читал «Не подключён» у
	 * рабочего бота и шёл перенастраивать то, что работает. Хук отдаёт эту разницу
	 * отдельным признаком (statusUnknown), панель обязана её показать.
	 */
	const header = (
		<div className="messenger-panel-header">
			<div className="messenger-panel-icon max-icon" aria-hidden="true">
				MAX
			</div>
			<div className="messenger-panel-title">
				<h3>MAX (VK Max)</h3>
				<p>
					Российский мессенджер MAX (business.max.ru). Нужны подтверждённый
					бизнес-аккаунт и ключ бота из его панели.
				</p>
			</div>
			{statusUnknown ? (
				<div className="messenger-status-badge unknown">
					<HelpCircle size={14} aria-hidden="true" />
					<span>Состояние неизвестно</span>
				</div>
			) : (
				<div
					className={`messenger-status-badge ${status?.connected ? "connected" : "disconnected"}`}
				>
					{status?.connected ? (
						<>
							<Wifi size={14} aria-hidden="true" />
							<span>Подключён</span>
						</>
					) : (
						<>
							<WifiOff size={14} aria-hidden="true" />
							<span>Не подключён</span>
						</>
					)}
				</div>
			)}
		</div>
	);

	/*
	 * ОТКАЗ ЧТЕНИЯ — НЕ «КАНАЛ НЕ НАСТРОЕН». Панель рисовала форму при любом
	 * исходе загрузки, поэтому на отказ сервера владелец видел пустой Bot ID,
	 * пустой роутинг и подпись «Не подключён» — непрочитанное выдавалось за
	 * отсутствующее. Сохранение в этом состоянии всё равно запрещено внутри хука
	 * (иначе PUT затёр бы живые настройки пустыми), так что пустая форма ещё и
	 * предлагала работу, которая не закончится сохранением.
	 */
	if (loadState.phase === "failed") {
		return (
			<section className="messenger-panel max-panel">
				{header}
				<PanelLoadFailure
					subject={MAX_SETTINGS_PANEL_SUBJECT}
					status={loadFailureStatus}
					onRetry={() => void reload()}
				/>
			</section>
		);
	}

	/* Первое чтение: показываем загрузку, а не пустую форму. При повторных
	   чтениях (после сохранения) настройки уже есть — форму не гасим. */
	if (loadState.phase === "loading" && !settings) {
		const loadingText = panelStateText(MAX_SETTINGS_PANEL_SUBJECT, {
			phase: "loading",
		});
		return (
			<section className="messenger-panel max-panel">
				{header}
				<p className="messenger-status-detail" role="status" aria-live="polite">
					{loadingText.title} {loadingText.hint}
				</p>
			</section>
		);
	}

	return (
		<section className="messenger-panel max-panel">
			{header}

			{status?.detail && (
				<p className="messenger-status-detail">{status.detail}</p>
			)}

			<div className="messenger-panel-body">
				<div className="form-group">
					<DenteInput
						id="max-bot-id"
						label="ID бота"
						type="text"
						placeholder="ID вашего бота из business.max.ru"
						value={botIdDraft}
						onChange={(e) => setBotIdDraft(e.target.value)}
						autoComplete="off"
					/>
				</div>

				<div className="form-group">
					<label htmlFor="max-api-token">
						Токен бота{" "}
						{settings?.hasToken && (
							<span className="token-set-badge">установлен</span>
						)}
					</label>
					<DenteInput
						id="max-api-token"
						type="password"
						placeholder={
							settings?.hasToken
								? "Оставьте пустым, чтобы не менять"
								: "Токен бота из business.max.ru"
						}
						value={apiTokenDraft}
						onChange={(e) => setApiTokenDraft(e.target.value)}
						autoComplete="new-password"
					/>
				</div>

				<div className="form-group">
					<span>Адрес приёма уведомлений для MAX</span>
					<div className="webhook-url-row">
						<code className="webhook-url-code">{myWebhookUrl}</code>
						<DenteButton
							type="button"
							variant="ghost"
							size="sm"
							onClick={copyWebhook}
							className="btn-icon"
							aria-label="Скопировать адрес уведомлений"
							title="Скопировать"
							leftIcon={<Copy size={14} className="shrink-0 text-current" />}
						/>
						<a
							href="https://business.max.ru"
							target="_blank"
							rel="noopener noreferrer"
							className="btn-icon"
							aria-label="Открыть business.max.ru"
							title="business.max.ru"
						>
							<ExternalLink size={14} />
						</a>
					</div>
				</div>

				<div className="form-group form-group-toggle">
					<DenteSwitch
						checked={isActiveDraft}
						onCheckedChange={setIsActiveDraft}
						label="Активен"
						testId="max-active-switch"
					/>
				</div>

				<div className="messenger-features-section">
					<h4>Включённые функции MAX</h4>
					<p className="messenger-routing-hint">
						Отметьте, какие сообщения клиника отправляет через MAX.
					</p>
					<div
						className="premium-feature-grid"
						role="group"
						aria-label="Функции MAX"
						style={{ border: "none", padding: 0, margin: "12px 0" }}
					>
						{Object.entries(MAX_FEATURE_LABELS).map(([key, label]) => {
							const enabled = enabledFeaturesDraft?.includes(key) ?? false;
							return (
								<div
									key={key}
									className={`premium-feature-card ${enabled ? "active" : ""}`}
								>
									<div className="premium-feature-icon">
										<MessageSquare size={20} />
									</div>
									<div className="premium-feature-content">
										<h4>{label}</h4>
										<p>Автоматическая отправка</p>
									</div>
									<DenteSwitch
										checked={enabled}
										onCheckedChange={() => (toggleFeature ? toggleFeature(key) : null)}
										ariaLabel={label}
										testId={`max-feature-${key}`}
									/>
								</div>
							);
						})}
					</div>
				</div>

				<div className="messenger-routing-section">
					<h4>Кому направлять входящие</h4>
					<p className="messenger-routing-hint">
						Выберите сотрудника, который получит новые сообщения пациентов из MAX.
					</p>
					<MessengerRoutingRules
						routing={staffRoutingDraft}
						onChange={(r: MaxStaffRouting) => setStaffRoutingDraft(r)}
						staffOptions={staffOptions}
					/>
				</div>

				<div className="messenger-panel-actions">
					<div
						className="messenger-panel-actions-left"
						style={{ display: "flex", alignItems: "center", gap: "10px" }}
					>
						<DenteButton
							type="button"
							variant="secondary"
							size="sm"
							onClick={() => void reload()}
							disabled={loading}
							className="btn-secondary"
							aria-label="Обновить данные"
							title="Обновить"
							leftIcon={<RefreshCw size={14} className="shrink-0 text-current" />}
						/>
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
									? "Настройки актуальны — уже сохранено"
									: "Настройки актуальны"}
							</span>
						)}
					</div>
					<DenteButton
						type="button"
						variant="primary"
						clinicalAutonomy={false}
						onClick={handleSave}
						/* canSave — разрешение хука: настройки прочитаны и сохранение не
						   затрёт живые значения. Кнопка не блокируется при !dirty,
						   позволяя повторное сохранение конфигурации. */
						disabled={!canSave || saveState === "saving"}
						className="btn-primary"
					>
						{saveState === "saving" && "Сохраняем"}
						{saveState === "saved" && (
							<>
								<Check size={14} /> Сохранено
							</>
						)}
						{saveState === "error" && "Повторить сохранение"}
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
						<strong>Как подключить MAX:</strong> Зайдите на{" "}
						<a
							href="https://business.max.ru"
							target="_blank"
							rel="noopener noreferrer"
						>
							business.max.ru
						</a>{" "}
						с подтверждённым бизнес-аккаунтом, откройте раздел «Чат-боты» и создайте бота.
						Скопируйте идентификатор бота и ключ доступа, затем передайте
						платформе MAX адрес уведомлений выше.
					</p>
				</div>
			</div>
		</section>
	);
}
