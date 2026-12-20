import { Copy, Globe, RefreshCw, Send, SlidersHorizontal, Unplug } from "lucide-react";
import React, { useCallback, useEffect, useState } from "react";
import { showToast } from "../../../../components/GlobalToast";
import { copyToClinicClipboard } from "../../../../components/ui/CopyableValue";
import {
	DenteBadge,
	DenteButton,
	DenteCard,
	DenteEmptyState,
	DenteInput,
	DenteStatusBanner,
} from "../../../../components/ui";
import {
	ClinicSecretVaultInput,
	ConnectionTesterCard,
} from "../../shared";
import { BotMessagePreviewCard } from "./BotMessagePreviewCard";
import { TelegramStudioModal } from "./TelegramStudioModal";
import { CLINICAL_BOT_PRESETS } from "./botPresets";
import {
	connectTelegramBot,
	disconnectTelegramBot,
	fetchTelegramHubStatus,
	fetchTelegramOutbox,
	flushTelegramOutbox,
	type TelegramBotStatusDto,
	type TelegramOutboxEntryDto,
} from "./integrationsApi";

export interface TelegramPreviewPatient {
	readonly fullName: string;
	readonly phone: string;
	readonly nextVisitAt: string;
}

export const DEFAULT_TELEGRAM_PREVIEW_PATIENT: TelegramPreviewPatient = {
	fullName: "",
	phone: "",
	nextVisitAt: "Завтра в 14:30",
};

export function buildDefaultTelegramPreview(
	clinicName = "Клиника",
	patient: TelegramPreviewPatient = DEFAULT_TELEGRAM_PREVIEW_PATIENT,
): string {
	const namePart = patient.fullName.trim() ? `, ${patient.fullName.trim()}` : "";
	return `Здравствуйте${namePart}! Напоминаем о записи в «${clinicName}» (${patient.nextVisitAt}).`;
}

export interface TelegramChannelPanelProps {
	readonly clinicName?: string | undefined;
	readonly publicWebhookBaseUrl?: string | undefined;
	readonly onChangePublicWebhookBaseUrl?: ((nextUrl: string) => void) | undefined;
}

export const TelegramChannelPanel: React.FC<TelegramChannelPanelProps> = ({
	clinicName = "Клиника DENTE",
	publicWebhookBaseUrl = "",
	onChangePublicWebhookBaseUrl,
}) => {
	const [botStatus, setBotStatus] = useState<TelegramBotStatusDto>({ connected: false });
	const [outbox, setOutbox] = useState<readonly TelegramOutboxEntryDto[]>([]);
	const [loading, setLoading] = useState(false);
	const [errorText, setErrorText] = useState<string | null>(null);
	const [isConnecting, setIsConnecting] = useState(false);
	const [isFlushing, setIsFlushing] = useState(false);
	const [isStudioOpen, setIsStudioOpen] = useState(false);
	const [webhookDraft, setWebhookDraft] = useState(publicWebhookBaseUrl);

	useEffect(() => {
		setWebhookDraft(publicWebhookBaseUrl);
	}, [publicWebhookBaseUrl]);

	const normalizedBaseUrl = webhookDraft.trim().replace(/\/+$/, "");
	const effectiveWebhookUrl = normalizedBaseUrl
		? `${normalizedBaseUrl}/api/telegram/webhook`
		: typeof window !== "undefined" && !window.location.origin.includes("localhost") && !window.location.origin.includes("127.0.0.1")
			? `${window.location.origin}/api/telegram/webhook`
			: "";

	const loadState = useCallback(async () => {
		setLoading(true);
		setErrorText(null);
		try {
			const [status, queue] = await Promise.all([
				fetchTelegramHubStatus(),
				fetchTelegramOutbox(),
			]);
			setBotStatus(status);
			setOutbox(queue);
		} catch (err: unknown) {
			setErrorText(
				err instanceof Error
					? err.message
					: "Не удалось загрузить состояние Telegram-бота",
			);
		} finally {
			setLoading(false);
		}
	}, []);

	useEffect(() => {
		void loadState();
	}, [loadState]);

	const handleConnectBot = async () => {
		setIsConnecting(true);
		try {
			const next = await connectTelegramBot({
				webhookUrl: effectiveWebhookUrl || undefined,
			});
			setBotStatus(next);
			showToast("Настройки Telegram-бота применены", "success");
			await loadState();
		} catch (err: unknown) {
			showToast(
				err instanceof Error ? err.message : "Ошибка подключения Telegram-бота",
				"error",
			);
		} finally {
			setIsConnecting(false);
		}
	};

	const handleDisconnectBot = async () => {
		try {
			await disconnectTelegramBot();
			setBotStatus({ connected: false });
			showToast("Telegram-бот отключён", "info");
		} catch (err: unknown) {
			showToast(
				err instanceof Error ? err.message : "Ошибка отключения Telegram-бота",
				"error",
			);
		}
	};

	const handleFlushOutbox = async () => {
		setIsFlushing(true);
		try {
			const count = await flushTelegramOutbox();
			showToast(`Отправлено сообщений из очереди: ${count}`, "success");
			await loadState();
		} catch (err: unknown) {
			showToast(
				err instanceof Error ? err.message : "Не удалось отправить очередь",
				"error",
			);
		} finally {
			setIsFlushing(false);
		}
	};

	const handleCopyWebhook = () => {
		if (!effectiveWebhookUrl) return;
		void copyToClinicClipboard(effectiveWebhookUrl).then((ok) => {
			if (ok) {
				showToast("Адрес приёма событий скопирован", "info");
			} else {
				showToast("Не удалось скопировать адрес приёма событий", "error");
			}
		});
	};

	return (
		<div className="space-y-4" data-testid="telegram-channel-panel">
			<DenteCard padding="md" className="space-y-4">
				<div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
					<div className="space-y-1">
						<div className="flex flex-wrap items-center gap-2">
							<Send className="w-4 h-4 text-[var(--primary)] shrink-0" aria-hidden="true" />
							<h4 className="text-base font-semibold text-[var(--ink)] m-0">
								Telegram-бот клиники
							</h4>
							<DenteBadge tone={botStatus.connected ? "success" : "neutral"}>
								{botStatus.connected
									? botStatus.username
										? `Подключён (@${botStatus.username})`
										: "Подключён"
									: "Не подключён"}
							</DenteBadge>
						</div>
						<p className="text-xs text-[var(--ink-muted)] m-0">
							Токен хранится в зашифрованном хранилище клиники, а входящие обновления приходят по публичному адресу сервера.
						</p>
					</div>

					<div className="flex flex-wrap items-center gap-2">
						<DenteButton
							type="button"
							variant="secondary"
							size="sm"
							onClick={() => setIsStudioOpen(true)}
							data-testid="open-telegram-studio-btn"
							className="max-sm:min-h-[44px]"
							leftIcon={<SlidersHorizontal className="w-4 h-4 shrink-0" aria-hidden="true" />}
						>
							<span>Сценарии и макет</span>
						</DenteButton>
						<DenteButton
							type="button"
							variant="secondary"
							size="sm"
							onClick={() => void loadState()}
							loading={loading}
							className="max-sm:min-h-[44px]"
							leftIcon={<RefreshCw className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />}
						>
							<span>Обновить</span>
						</DenteButton>
					</div>
				</div>

				{errorText ? (
					<DenteStatusBanner
						tone="warning"
						message="Не удалось получить состояние бота"
						detail={errorText}
					/>
				) : null}

				<ClinicSecretVaultInput
					secretKey="integrations.telegram.bot_token"
					providerGroup="messengers"
					label="Токен Telegram-бота (от @BotFather)"
					description="После сохранения токен шифруется на сервере и больше не отображается в открытом виде."
					placeholder="123456789:AAH..."
					onSaved={() => void loadState()}
				/>

				<div className="rounded-xl border border-[var(--line)] bg-[var(--paper-soft)] p-3.5 space-y-2">
					<div className="flex items-center gap-2 text-xs font-semibold text-[var(--ink)]">
						<Globe className="w-4 h-4 text-[var(--primary)] shrink-0" aria-hidden="true" />
						<span>Публичный адрес сервера клиники (HTTPS)</span>
					</div>
					<p className="text-xs text-[var(--ink-muted)] m-0">
						Используется для приёма входящих сообщений Telegram и других мессенджеров вместо локального адреса компьютера.
					</p>
					<div className="flex flex-col sm:flex-row gap-2">
						<DenteInput
							value={webhookDraft}
							placeholder="https://clinic.example.ru"
							aria-label="Публичный HTTPS адрес сервера клиники"
							data-testid="telegram-public-webhook-base-input"
							onChange={(e) => {
								setWebhookDraft(e.target.value);
								onChangePublicWebhookBaseUrl?.(e.target.value);
							}}
							className="flex-1 max-sm:min-h-[44px]"
						/>
						{effectiveWebhookUrl ? (
							<DenteButton
								type="button"
								variant="secondary"
								onClick={handleCopyWebhook}
								className="max-sm:min-h-[44px]"
								leftIcon={<Copy className="w-4 h-4 shrink-0" aria-hidden="true" />}
							>
								<span>Копировать адрес приёма</span>
							</DenteButton>
						) : null}
					</div>
					{!effectiveWebhookUrl ? (
						<p className="text-xs text-[var(--warn-fg)] m-0">
							Укажите внешний HTTPS-адрес клиники, чтобы мессенджеры могли доставлять ответы пациентов.
						</p>
					) : null}
				</div>

				<div className="flex flex-wrap items-center gap-2">
					<DenteButton
						type="button"
						variant="secondary"
						onClick={() => void handleConnectBot()}
						loading={isConnecting}
						data-testid="telegram-connect-bot-btn"
						className="max-sm:min-h-[44px]"
						leftIcon={<Send className="w-4 h-4 shrink-0" aria-hidden="true" />}
					>
						<span>{botStatus.connected ? "Обновить подключение бота" : "Активировать бота"}</span>
					</DenteButton>

					{botStatus.connected ? (
						<DenteButton
							type="button"
							variant="ghost"
							onClick={() => void handleDisconnectBot()}
							className="max-sm:min-h-[44px]"
							leftIcon={<Unplug className="w-4 h-4 shrink-0" aria-hidden="true" />}
						>
							<span>Отключить</span>
						</DenteButton>
					) : null}
				</div>
			</DenteCard>

			<ConnectionTesterCard
				target="messengers"
				requestTargetOverride="messenger_telegram"
				title="Проверка связи Telegram-бота"
				buildRequestBody={() => ({ channel: "telegram" })}
				compact
			/>

			<div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
				<DenteCard padding="md" className="space-y-3">
					<div className="flex items-center justify-between gap-2">
						<h4 className="text-sm font-semibold text-[var(--ink)] m-0">
							Очередь отправки сообщений
						</h4>
						<DenteButton
							type="button"
							variant="secondary"
							size="sm"
							onClick={() => void handleFlushOutbox()}
							loading={isFlushing}
							className="max-sm:min-h-[44px]"
						>
							<span>Отправить ожидающие</span>
						</DenteButton>
					</div>

					{outbox.length === 0 ? (
						<DenteEmptyState
							icon={<Send className="w-8 h-8" />}
							title="Очередь сообщений пуста"
							description="Все запланированные напоминания и подтверждения уже обработаны."
						/>
					) : (
						<div className="space-y-2 max-h-64 overflow-y-auto">
							{outbox.map((item) => (
								<div
									key={item.id}
									className="p-2.5 rounded-lg border border-[var(--line)] bg-[var(--paper-soft)] flex items-start justify-between gap-2"
								>
									<div className="min-w-0">
										<div className="text-xs font-semibold text-[var(--ink)] truncate">
											{item.recipient}
										</div>
										<div className="text-xs text-[var(--ink-muted)] line-clamp-2 mt-0.5">
											{item.text}
										</div>
									</div>
									<DenteBadge tone={item.status === "sent" ? "success" : item.status === "failed" ? "danger" : "neutral"}>
										{item.status === "sent" ? "Доставлено" : item.status === "failed" ? "Сбой" : "В очереди"}
									</DenteBadge>
								</div>
							))}
						</div>
					)}
				</DenteCard>

				<DenteCard padding="md" className="space-y-2.5">
					<h4 className="text-sm font-semibold text-[var(--ink)] m-0">
						Предпросмотр сообщений пациенту
					</h4>
					<BotMessagePreviewCard
						preset={CLINICAL_BOT_PRESETS.standard_clinic}
						channel="telegram"
						clinicName={clinicName}
						botUsername={botStatus.username ?? undefined}
					/>
				</DenteCard>
			</div>

			<TelegramStudioModal
				isOpen={isStudioOpen}
				onClose={() => setIsStudioOpen(false)}
				initialChannel="telegram"
				defaultClinicName={clinicName}
				serverWebhookUrl={effectiveWebhookUrl || undefined}
			/>
		</div>
	);
};
