import React, { type ChangeEvent, type KeyboardEvent } from "react";
import { Bot, Lock, ShieldCheck } from "lucide-react";
import { DenteButton } from "../../ui";

type TextInputChangeEvent = ChangeEvent<HTMLInputElement | HTMLTextAreaElement>;

export interface TelegramConnectionStatus {
	botUsername?: string;
	mode: string;
	tokenConfigured?: boolean;
	webhookReady?: boolean;
	webhookSecretConfigured?: boolean;
	activeChatLinkCount?: number;
	pendingLinkCodeCount?: number;
	[key: string]: unknown;
}

export type TelegramConnectionHeaderPropsBag = {
	telegramStatus?: TelegramConnectionStatus | null;
	telegramModeLabels?: Record<string, string>;
	adminSecretScopeWarning?: string;
	telegramAdminSecretDraft?: string;
	setTelegramAdminSecretDraft?: (val: string) => void;
	adminSecretReady?: boolean;
	unlockTelegramAdminSession?: (secret: string) => Promise<void> | void;
	lockTelegramAdminSession?: () => void;
	telegramAdminSecretSession?: string | null;
	[key: string]: unknown;
};

export interface TelegramConnectionHeaderSectionProps {
	props: TelegramConnectionHeaderPropsBag;
}

export function TelegramConnectionHeaderSection({
	props,
}: TelegramConnectionHeaderSectionProps) {
	const {
		telegramStatus,
		telegramModeLabels = {
			shared_dente_bot: "Общий бот DENTE",
			disabled: "Отключен",
			clinic_owned_bot: "Собственный бот клиники",
		},
		adminSecretScopeWarning,
		telegramAdminSecretDraft,
		setTelegramAdminSecretDraft,
		adminSecretReady,
		unlockTelegramAdminSession,
		lockTelegramAdminSession,
		telegramAdminSecretSession,
	} = props;

	const typedTelegramStatus = telegramStatus ?? null;

	return (
		<>
			<div className="import-copy">
				<Bot aria-hidden="true" />
				<div>
					<p className="eyebrow">Бот клиники</p>
					<h2>Telegram-связь без передачи медицинских данных</h2>
					<p>
						Код действует ограниченное время, хранится на сервере только как хэш
						и связывает чат с пациентом или сотрудником. Документы, снимки,
						диагнозы и налоговые декларации остаются в CRM и защищенном портале.
					</p>
				</div>
			</div>

			<div className="telegram-status-grid">
				<article>
					<span>Бот</span>
					<strong>
						{typedTelegramStatus?.botUsername
							? `@${typedTelegramStatus.botUsername.replace(/^@/, "")}`
							: "не указан"}
					</strong>
					<p>
						{typedTelegramStatus
							? (telegramModeLabels?.[typedTelegramStatus.mode] ??
								"статус не загружен")
							: "статус не загружен"}
					</p>
				</article>
				<article>
					<span>Бот клиники</span>
					<strong>
						{typedTelegramStatus?.tokenConfigured
							? "подключен"
							: "не подключен"}
					</strong>
					<p>
						API-токен бота хранится в серверных настройках и защищен от
						компрометации.
					</p>
				</article>
				<article>
					<span>Прием сообщений</span>
					<strong>
						{typedTelegramStatus?.webhookReady ? "готов" : "проверить"}
					</strong>
					<p>
						{typedTelegramStatus?.webhookSecretConfigured
							? "защита входящих сообщений включена"
							: "требуется включить защиту входящих сообщений"}
					</p>
				</article>
				<article>
					<span>Связки</span>
					<strong>{typedTelegramStatus?.activeChatLinkCount ?? 0}</strong>
					<p>
						{typedTelegramStatus?.pendingLinkCodeCount ?? 0} кодов ожидают
						подтверждения
					</p>
				</article>
			</div>

			<details className="settings-advanced-block settings-admin-secret-block">
				<summary className="settings-advanced-toggle">
					<span className="settings-advanced-label flex items-center gap-1.5">
						<Lock size={15} className="text-[var(--warning)] shrink-0" />
						Доступ к Telegram
					</span>
					<span className="settings-advanced-hint">
						только если требует сервер
					</span>
					<span className="settings-advanced-chevron">▼</span>
				</summary>
				<article className="telegram-link-panel telegram-admin-panel settings-advanced-form">
					<p>
						Если Telegram-панель защищена на сервере клиники, введите секрет
						администратора для управления ботом, кодами и отправками. В браузере
						он не сохраняется.
					</p>
					<p>{adminSecretScopeWarning}</p>
					<div className="telegram-link-controls">
						<label htmlFor="telegram-admin-secret-draft">
							Секрет администратора клиники для Telegram
							<input
								id="telegram-admin-secret-draft"
								type="password"
								autoComplete="current-password"
								value={telegramAdminSecretDraft}
								onChange={(event: TextInputChangeEvent) =>
									setTelegramAdminSecretDraft?.(event.target.value)
								}
								onKeyDown={(event: KeyboardEvent<HTMLInputElement>) => {
									if (event.key === "Enter" && adminSecretReady) {
										event.preventDefault();
										unlockTelegramAdminSession?.(telegramAdminSecretDraft ?? "");
									}
								}}
								placeholder="введите секрет администратора"
								aria-describedby={
									!adminSecretReady
										? "settings-admin-unlock-guidance"
										: undefined
								}
							/>
						</label>
						{!adminSecretReady ? (
							<p
								className="admin-unlock-guidance"
								id="settings-admin-unlock-guidance"
								role="status"
								aria-live="polite"
							>
								Введите секрет администратора клиники, чтобы менять
								Telegram-настройки и отправки.
							</p>
						) : null}
						<DenteButton
							variant="secondary"
							type="button"
							onClick={() => unlockTelegramAdminSession?.(telegramAdminSecretDraft ?? "")}
							aria-describedby={
								!adminSecretReady ? "settings-admin-unlock-guidance" : undefined
							}
							disabled={!adminSecretReady}
							leftIcon={<ShieldCheck aria-hidden="true" />}
						>
							<span>Разблокировать</span>
						</DenteButton>
						<DenteButton
							variant="secondary"
							type="button"
							onClick={() => lockTelegramAdminSession?.()}
							disabled={!telegramAdminSecretSession}
						>
							Забыть секрет
						</DenteButton>
					</div>
					<p>
						{telegramAdminSecretSession
							? "Админ-доступ к Telegram активен до перезагрузки страницы."
							: "Без секрета будут работать только окружения без обязательного админ-доступа."}
					</p>
				</article>
			</details>
		</>
	);
}
