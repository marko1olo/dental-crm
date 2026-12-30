import { Calculator, CheckCircle2, Copy, Globe, RefreshCw, Send, SlidersHorizontal, Unplug } from "lucide-react";
import React, { useCallback, useEffect, useState } from "react";
import { showToast } from "../../../../components/GlobalToast";
import { copyToClinicClipboard } from "../../../../components/ui/CopyableValue";
import {
	DenteBadge,
	DenteButton,
	DenteCard,
	DenteEmptyState,
	DenteInput,
	DenteSelect,
	DenteStatusBanner,
} from "../../../../components/ui";
import { clientLogger } from "../../../../services/logging/clientLogger";
import {
	fetchBotRuntimeStatus,
	type BotRuntimeStatus,
} from "../../../../services/communicationsApi";
import {
	calculateTelegramInstallmentApi,
	fetchPendingTelegramTreatmentPlansApi,
	setupTelegramBotWebhookApi,
	verifyTelegramBotTokenApi,
} from "../../../../services/telegramApi";
import { useAppStore } from "../../../../store/appStore";
import {
	ClinicSecretVaultInput,
	ConnectionTesterCard,
} from "../../shared";
import { BotMessagePreviewCard } from "./BotMessagePreviewCard";
import { TelegramPersonalAccountCard } from "./TelegramPersonalAccountCard";
import { TelegramStudioModal } from "./TelegramStudioModal";
import { TelegramSupervisorAndBillingCard } from "./TelegramSupervisorAndBillingCard";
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
	clinicName = "",
	patient: TelegramPreviewPatient = DEFAULT_TELEGRAM_PREVIEW_PATIENT,
): string {
	const namePart = patient.fullName.trim() ? `, ${patient.fullName.trim()}` : "";
	const safeClinic = clinicName.trim();
	const clinicPart = safeClinic ? ` в «${safeClinic}»` : "";
	return `Здравствуйте${namePart}! Напоминаем о записи${clinicPart} (${patient.nextVisitAt}).`;
}

export interface TelegramChannelPanelProps {
	readonly clinicName?: string | undefined;
	readonly publicWebhookBaseUrl?: string | undefined;
	readonly onChangePublicWebhookBaseUrl?: ((nextUrl: string) => void) | undefined;
}

const RAW_UUID_RE =
	/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function formatOutboxRecipientLabel(
	recipient: string,
	patients: readonly { readonly id: string; readonly fullName?: string | null | undefined; readonly phone?: string | null | undefined }[],
): string {
	const trimmed = recipient.trim();
	if (!trimmed) return "Пациент клиники";
	if (RAW_UUID_RE.test(trimmed)) {
		const matched = patients.find((p) => p.id === trimmed);
		if (matched?.fullName?.trim()) return matched.fullName.trim();
		if (matched?.phone?.trim()) return matched.phone.trim();
		return "Пациент клиники";
	}
	return trimmed;
}

export const TelegramChannelPanel: React.FC<TelegramChannelPanelProps> = ({
	clinicName = "",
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
	const [webhookTokenDraft, setWebhookTokenDraft] = useState("");
	const [isSettingUpWebhook, setIsSettingUpWebhook] = useState(false);
	const [isVerifyingToken, setIsVerifyingToken] = useState(false);
	const [verifyResult, setVerifyResult] = useState<{
		readonly tone: "success" | "warning";
		readonly message: string;
		readonly botUsername?: string | undefined;
	} | null>(null);
	const [runtimeStatus, setRuntimeStatus] = useState<BotRuntimeStatus | null>(null);

	const patients = useAppStore((s) => s.dashboard?.patients ?? []);
	const [selectedPlanPatientId, setSelectedPlanPatientId] = useState<string>("");
	const [pendingPlans, setPendingPlans] = useState<readonly Record<string, unknown>[]>([]);
	const [pendingPlansLoading, setPendingPlansLoading] = useState(false);
	const [pendingPlansError, setPendingPlansError] = useState<string | null>(null);
	const [selectedPlanId, setSelectedPlanId] = useState<string>("");
	const [installmentMonths, setInstallmentMonths] = useState<3 | 6 | 12 | 24>(12);
	const [installmentBank, setInstallmentBank] = useState<"tinkoff" | "sberbank" | "otp" | "clinic_internal">("tinkoff");
	const [installmentLoading, setInstallmentLoading] = useState(false);
	const [installmentSummary, setInstallmentSummary] = useState<string | null>(null);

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
			try {
				const rt = await fetchBotRuntimeStatus("default");
				setRuntimeStatus(rt);
			} catch (rtErr: unknown) {
				clientLogger.warn("[TelegramChannelPanel] Runtime status unavailable", rtErr);
				setRuntimeStatus(null);
			}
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

	const handleVerifyToken = async () => {
		const trimmedToken = webhookTokenDraft.trim();
		if (!trimmedToken) {
			setVerifyResult({
				tone: "warning",
				message: "Введите ключ Telegram-бота, чтобы проверить подключение.",
			});
			return;
		}
		setIsVerifyingToken(true);
		setVerifyResult(null);
		try {
			const res = await verifyTelegramBotTokenApi(trimmedToken);
			const uname = res.username ? `@${res.username}` : "бот найден";
			const nameSuffix = res.firstName ? ` (${res.firstName})` : "";
			setVerifyResult({
				tone: "success",
				message: `Ключ подтверждён: ${uname}${nameSuffix}`,
				...(res.username ? { botUsername: res.username } : {}),
			});
			showToast(`Ключ подтверждён: ${uname}`, "success");
		} catch (err: unknown) {
			clientLogger.warn("[TelegramChannelPanel] Verify bot token failed", err);
			const msg =
				err instanceof Error
					? err.message
					: "Не удалось проверить ключ бота. Проверьте соединение и нажмите «Повторить».";
			setVerifyResult({
				tone: "warning",
				message: msg,
			});
		} finally {
			setIsVerifyingToken(false);
		}
	};

	const handleRegisterWebhookDirect = async () => {
		const trimmedToken = webhookTokenDraft.trim();
		if (!effectiveWebhookUrl) {
			showToast("Укажите внешний HTTPS-адрес сервера клиники", "warning");
			return;
		}
		if (!trimmedToken) {
			showToast("Введите ключ бота, чтобы привязать адрес приёма событий", "warning");
			return;
		}
		setIsSettingUpWebhook(true);
		try {
			await setupTelegramBotWebhookApi({
				token: trimmedToken,
				webhookUrl: effectiveWebhookUrl,
			});
			setWebhookTokenDraft("");
			setVerifyResult(null);
			showToast("Адрес приёма событий привязан к Telegram-боту", "success");
			await loadState();
		} catch (err: unknown) {
			clientLogger.warn("[TelegramChannelPanel] Direct webhook setup failed", err);
			showToast(
				err instanceof Error
					? err.message
					: "Не удалось привязать адрес приёма событий. Проверьте ключ и повторите.",
				"error",
			);
		} finally {
			setIsSettingUpWebhook(false);
		}
	};

	const handleLoadPendingPlans = async () => {
		const patientId = selectedPlanPatientId.trim();
		if (!patientId) {
			setPendingPlansError("Сначала выберите пациента клиники.");
			return;
		}
		setPendingPlansLoading(true);
		setPendingPlansError(null);
		setInstallmentSummary(null);
		try {
			const res = await fetchPendingTelegramTreatmentPlansApi(patientId);
			setPendingPlans(res.plans);
			const firstPlan = res.plans[0];
			const firstId =
				firstPlan && typeof firstPlan.planId === "string"
					? firstPlan.planId
					: firstPlan && typeof firstPlan.id === "string"
						? firstPlan.id
						: "";
			setSelectedPlanId(firstId);
		} catch (err: unknown) {
			clientLogger.warn("[TelegramChannelPanel] Load pending plans failed", err);
			setPendingPlansError(
				err instanceof Error
					? err.message
					: "Не удалось загрузить ожидающие планы лечения.",
			);
		} finally {
			setPendingPlansLoading(false);
		}
	};

	const handleCalculateInstallment = async () => {
		if (!selectedPlanId) {
			showToast("Выберите план лечения для расчёта рассрочки", "warning");
			return;
		}
		setInstallmentLoading(true);
		try {
			const calc = await calculateTelegramInstallmentApi(selectedPlanId, {
				monthsCount: installmentMonths,
				bankProvider: installmentBank,
			});
			const formatted =
				typeof calc.monthlyPaymentFormatted === "string"
					? calc.monthlyPaymentFormatted
					: `Рассрочка на ${calc.monthsCount} мес.`;
			const ndfl =
				typeof calc.ndflRefundAmountRub === "number" && calc.ndflRefundAmountRub > 0
					? ` · Вычет НДФЛ: ${Math.round(calc.ndflRefundAmountRub).toLocaleString("ru-RU")} ₽`
					: "";
			setInstallmentSummary(`${formatted}${ndfl}`);
		} catch (err: unknown) {
			clientLogger.warn("[TelegramChannelPanel] Installment calculation failed", err);
			showToast(
				err instanceof Error
					? err.message
					: "Не удалось рассчитать рассрочку по плану лечения.",
				"error",
			);
		} finally {
			setInstallmentLoading(false);
		}
	};

	return (
		<div className="space-y-4" data-testid="telegram-channel-panel">
			<DenteCard padding="md" className="space-y-4">
				<div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
					<div className="space-y-1">
						<div className="flex flex-wrap items-center gap-2">
							<Send className="w-4 h-4 text-[var(--primary-text)] shrink-0" aria-hidden="true" />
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
							{runtimeStatus ? (
								<DenteBadge
									tone={runtimeStatus.status === "running" ? "success" : "neutral"}
									data-testid="telegram-runtime-status-badge"
								>
									{runtimeStatus.status === "running"
										? `Служба активна · ${runtimeStatus.metrics.totalMessages} сообщ.`
										: runtimeStatus.status === "stopped"
											? "Служба остановлена"
											: "Служба не запущена"}
								</DenteBadge>
							) : null}
						</div>
						<p className="text-xs text-[var(--ink-muted)] m-0">
							Ключ хранится в зашифрованном хранилище клиники, а входящие обновления приходят по публичному адресу сервера.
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
							<span>Проверить статус</span>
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
					label="Ключ Telegram-бота"
					description="После сохранения ключ шифруется на сервере и больше не отображается в открытом виде."
					placeholder="123456789:AAH..."
					onSaved={() => void loadState()}
				/>

				<div className="rounded-xl border border-[var(--line)] bg-[var(--paper-soft)] p-3.5 space-y-2">
					<div className="flex flex-col sm:flex-row gap-2 items-stretch sm:items-end">
						<div className="flex-1 min-w-0">
							<DenteInput
								type="password"
								label="Проверить новый ключ до привязки"
								value={webhookTokenDraft}
								onChange={(e) => {
									setWebhookTokenDraft(e.target.value);
									setVerifyResult(null);
								}}
								placeholder="Новый ключ Telegram-бота"
								aria-label="Новый ключ бота для проверки и привязки адреса"
								autoComplete="off"
								data-testid="telegram-verify-token-input"
								className="max-sm:min-h-[44px]"
							/>
						</div>
						<DenteButton
							type="button"
							variant="secondary"
							size="sm"
							loading={isVerifyingToken}
							onClick={() => void handleVerifyToken()}
							data-testid="telegram-verify-token-btn"
							className="max-sm:min-h-[44px] shrink-0"
							leftIcon={<CheckCircle2 className="w-4 h-4 shrink-0" aria-hidden="true" />}
						>
							<span>Проверить ключ</span>
						</DenteButton>
					</div>
					{verifyResult ? (
						verifyResult.tone === "success" ? (
							<p
								role="status"
								data-testid="telegram-verify-token-result"
								className="text-xs font-medium text-[var(--ok-fg,var(--primary))] m-0"
							>
								{verifyResult.message}
							</p>
						) : (
							<div data-testid="telegram-verify-token-result">
								<DenteStatusBanner
									tone="warning"
									message={verifyResult.message}
									actionLabel="Повторить"
									onAction={() => void handleVerifyToken()}
								/>
							</div>
						)
					) : null}
				</div>

				<div className="rounded-xl border border-[var(--line)] bg-[var(--paper-soft)] p-3.5 space-y-2">
					<div className="flex items-center gap-2 text-xs font-semibold text-[var(--ink)]">
						<Globe className="w-4 h-4 text-[var(--primary-text)] shrink-0" aria-hidden="true" />
						<span>Публичный адрес сервера клиники (HTTPS)</span>
					</div>
					<p className="text-xs text-[var(--ink-muted)] m-0">
						Используется для приёма входящих сообщений Telegram и других мессенджеров вместо локального адреса компьютера.
					</p>
					<div className="flex flex-col sm:flex-row gap-2">
						<DenteInput
							value={webhookDraft}
							placeholder="https://<домен-вашей-клиники>"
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
					) : (
						<div className="space-y-2 pt-1">
							<p className="text-xs text-[var(--ink-muted)] m-0">
								Если ключ бота уже сохранён в хранилище выше, нажмите «Активировать бота» — повторно вводить ключ не нужно. Прямая привязка ниже нужна только для нового ключа.
							</p>
							<details className="rounded-lg border border-[var(--line)] bg-[var(--paper)] px-3 py-2">
								<summary className="cursor-pointer text-xs font-medium text-[var(--ink)] select-none">
									Привязать адрес новым ключом вручную
								</summary>
								<div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pt-2">
									<p className="text-xs text-[var(--ink-muted)] m-0">
										Используется ключ из поля проверки выше. Сначала проверьте его, затем привяжите адрес.
									</p>
									<DenteButton
										type="button"
										variant="secondary"
										size="sm"
										loading={isSettingUpWebhook}
										onClick={() => void handleRegisterWebhookDirect()}
										data-testid="telegram-setup-webhook-btn"
										className="max-sm:min-h-[44px] shrink-0"
									>
										<span>Привязать адрес приёма</span>
									</DenteButton>
								</div>
							</details>
						</div>
					)}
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
											{formatOutboxRecipientLabel(item.recipient, patients)}
										</div>
										<div className="text-xs text-[var(--ink-muted)] truncate mt-0.5" title={item.text}>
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

			<DenteCard padding="md">
				<details data-testid="telegram-plans-installment-section">
					<summary className="cursor-pointer text-sm font-semibold text-[var(--ink)] inline-flex items-center gap-2 select-none">
						<Calculator className="w-4 h-4 text-[var(--primary-text)] shrink-0" aria-hidden="true" />
						<span>Напоминания о планах лечения и рассрочке в боте</span>
					</summary>
					<div className="mt-3 space-y-3">
						<p className="text-xs text-[var(--ink-muted)] m-0">
							Проверьте несогласованные планы пациента и рассчитайте ежемесячный платёж, который бот покажет в сообщении.
						</p>
						<div className="flex flex-col sm:flex-row gap-2 items-stretch sm:items-end">
							<div className="flex-1 min-w-0">
								<DenteSelect
									label="Пациент"
									ariaLabel="Выберите пациента для проверки планов"
									value={selectedPlanPatientId}
									placeholder="Выберите пациента"
									onChange={(val) => {
										setSelectedPlanPatientId(val);
										setInstallmentSummary(null);
									}}
									options={patients
										.slice(0, 50)
										.map((p) => ({
											value: p.id,
											label: p.fullName?.trim() || p.phone?.trim() || "",
										}))
										.filter((opt) => opt.label.length > 0)}
								/>
							</div>
							<DenteButton
								type="button"
								variant="secondary"
								size="sm"
								loading={pendingPlansLoading}
								onClick={() => void handleLoadPendingPlans()}
								data-testid="telegram-load-pending-plans-btn"
								className="max-sm:min-h-[44px]"
							>
								<span>Проверить планы</span>
							</DenteButton>
						</div>

						{pendingPlansError ? (
							<DenteStatusBanner
								tone="warning"
								message={pendingPlansError}
								actionLabel="Повторить"
								onAction={() => void handleLoadPendingPlans()}
							/>
						) : null}

						{pendingPlans.length > 0 ? (
							<div className="rounded-xl border border-[var(--line)] bg-[var(--paper-soft)] p-3 space-y-2.5">
								<div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
									<DenteSelect
										label="План лечения"
										ariaLabel="Выберите план лечения"
										value={selectedPlanId}
										onChange={setSelectedPlanId}
										options={pendingPlans.map((plan, idx) => {
											const pid =
												typeof plan.planId === "string"
													? plan.planId
													: typeof plan.id === "string"
														? plan.id
														: `plan-${idx}`;
											const title =
												typeof plan.title === "string" && plan.title.trim()
													? plan.title
													: `План №${idx + 1}`;
											return { value: pid, label: title };
										})}
									/>
									<DenteSelect
										label="Срок рассрочки"
										ariaLabel="Срок рассрочки"
										value={String(installmentMonths)}
										onChange={(v) => {
											if (v === "3" || v === "6" || v === "12" || v === "24") {
												setInstallmentMonths(Number(v) as 3 | 6 | 12 | 24);
											}
										}}
										options={[
											{ value: "3", label: "3 месяца" },
											{ value: "6", label: "6 месяцев" },
											{ value: "12", label: "12 месяцев" },
											{ value: "24", label: "24 месяца" },
										]}
									/>
									<DenteSelect
										label="Банк или программа"
										ariaLabel="Банк рассрочки"
										value={installmentBank}
										onChange={(v) => {
											if (
												v === "tinkoff" ||
												v === "sberbank" ||
												v === "otp" ||
												v === "clinic_internal"
											) {
												setInstallmentBank(v);
											}
										}}
										options={[
											{ value: "tinkoff", label: "Т-Банк" },
											{ value: "sberbank", label: "Сбербанк" },
											{ value: "otp", label: "ОТП Банк" },
											{ value: "clinic_internal", label: "Внутренняя клиники" },
										]}
									/>
								</div>

								<div className="flex flex-wrap items-center justify-between gap-2">
									<DenteButton
										type="button"
										variant="secondary"
										size="sm"
										loading={installmentLoading}
										onClick={() => void handleCalculateInstallment()}
										data-testid="telegram-calc-installment-btn"
										className="max-sm:min-h-[44px]"
									>
										<span>Рассчитать рассрочку</span>
									</DenteButton>
									{installmentSummary ? (
										<span className="text-xs font-semibold text-[var(--primary-text)] font-mono tabular-nums">
											{installmentSummary}
										</span>
									) : null}
								</div>
							</div>
						) : null}
					</div>
				</details>
			</DenteCard>

			<TelegramPersonalAccountCard />

			<TelegramSupervisorAndBillingCard />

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
