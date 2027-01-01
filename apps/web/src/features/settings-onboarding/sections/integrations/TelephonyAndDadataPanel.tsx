import {
	formatPhoneDisplay,
	generateQrCodeDataUri,
	generateUuidV7,
	normalizePhoneDigits,
	normalizePhoneToE164,
	sanitizeTelHref,
} from "@dental/shared";
import {
	Activity,
	AlertCircle,
	Building2,
	ChevronDown,
	Cloud,
	ExternalLink,
	MessageCircle,
	PhoneCall,
	QrCode,
	RefreshCw,
	Smartphone,
} from "lucide-react";
import React, { useCallback, useEffect, useMemo, useState } from "react";
import { showToast } from "../../../../components/GlobalToast";
import {
	DenteBadge,
	DenteButton,
	DenteCard,
	DenteInput,
	DenteSelect,
	DenteSwitch,
	type DenteSelectOption,
} from "../../../../components/ui";
import {
	fetchMobileCompanionStatusApi,
	fetchTelephonySipStatusApi,
	isRfVpbxProviderCode,
	probeRfVpbxProviderApi,
	sendMobileCompanionEventApi,
	setTelephonySipFailoverApi,
	type MobileCompanionStatusDto,
	type RfVpbxProbeResponse,
	type RfVpbxProviderCode,
	type TelephonyGatewayStatusDto,
} from "../../../../services/communicationsApi";
import { clientLogger } from "../../../../services/logging/clientLogger";
import {
	ClinicSecretVaultInput,
	ConnectionTesterCard,
} from "../../shared";

export interface TelephonyAndDadataPanelProps {
	readonly publicWebhookBaseUrl?: string | undefined;
	readonly onChangePublicWebhookBaseUrl?: ((next: string) => void) | undefined;
	readonly telephonyProvider?: string | undefined;
	readonly onChangeTelephonyProvider?: ((next: string) => void) | undefined;
}

const RF_VPBX_PROVIDER_OPTIONS: readonly DenteSelectOption[] = [
	{ value: "none", label: "Стандартный шлюз АТС" },
	{ value: "megafon", label: "МегаФон ВАТС" },
	{ value: "beeline", label: "Билайн ОАТС" },
	{ value: "mts_exolve", label: "МТС Exolve" },
	{ value: "sipuni", label: "Sipuni" },
	{ value: "rostelecom", label: "Ростелеком ВАТС" },
];

type SelectedVpbxOption = "none" | RfVpbxProviderCode;

export function formatGatewayModeLabel(status: TelephonyGatewayStatusDto): string {
	if (status.activeMode === "local_webrtc_sip") {
		return "Локальная АТС в сети";
	}
	if (status.cloudWebhookActive) {
		return status.activeMode === "cloud_webhooks"
			? "Облачный резерв активен"
			: "Гибридный облачный резерв";
	}
	return "АТС не подключена";
}

function formatEventTimeRu(iso: string): string {
	const date = new Date(iso);
	if (Number.isNaN(date.getTime())) return iso;
	return date.toLocaleString("ru-RU", {
		day: "2-digit",
		month: "2-digit",
		hour: "2-digit",
		minute: "2-digit",
	});
}

function resolveQuickPhoneTargets(rawPhone: string): {
	readonly e164: string;
	readonly displayPhone: string;
	readonly waDigits: string;
	readonly isValid: boolean;
} {
	const digits = normalizePhoneDigits(rawPhone);
	if (digits.length < 7) {
		return { e164: "", displayPhone: "", waDigits: "", isValid: false };
	}
	const e164 = normalizePhoneToE164(digits) || `+${digits}`;
	const waDigits = e164.replace(/\D/g, "");
	const rawDisplay = formatPhoneDisplay(e164);
	const displayPhone =
		rawDisplay === "—"
			? e164
			: rawDisplay
					.replace(/[()]/g, "")
					.replace(/\s+/g, "\u00A0")
					.replace(/-/g, "\u2011")
					.trim();
	return {
		e164,
		displayPhone,
		waDigits,
		isValid: Boolean(e164 && waDigits.length >= 7),
	};
}

export const TelephonyAndDadataPanel: React.FC<TelephonyAndDadataPanelProps> = ({
	publicWebhookBaseUrl = "",
	onChangePublicWebhookBaseUrl,
	telephonyProvider,
	onChangeTelephonyProvider,
}) => {
	// Zero-ATS mobile phone verification (no phantom default number)
	const [testPhoneInput, setTestPhoneInput] = useState("");
	const phoneTargets = useMemo(
		() => resolveQuickPhoneTargets(testPhoneInput),
		[testPhoneInput],
	);
	const phoneTelHref = useMemo(
		() => (phoneTargets.isValid ? sanitizeTelHref(phoneTargets.e164) : null),
		[phoneTargets.e164, phoneTargets.isValid],
	);
	const dialQrDataUrl = useMemo(() => {
		if (!phoneTelHref) return null;
		try {
			return generateQrCodeDataUri(phoneTelHref, {
				size: 132,
				margin: 2,
				colorDark: "#111827",
				colorLight: "#ffffff",
				title: `QR-код для набора номера ${phoneTargets.e164}`,
			});
		} catch (err: unknown) {
			clientLogger.warn(
				"[TelephonyAndDadataPanel] Failed to render dial QR data URI",
				err,
			);
			return null;
		}
	}, [phoneTargets.e164, phoneTelHref]);

	// Android Companion honest status
	const [companionStatus, setCompanionStatus] =
		useState<MobileCompanionStatusDto | null>(null);
	const [isLoadingCompanion, setIsLoadingCompanion] = useState(false);
	const [companionError, setCompanionError] = useState<string | null>(null);
	const [isSendingCompanionTest, setIsSendingCompanionTest] = useState(false);

	// Optional Virtual PBX (collapsed by default for 1–3 chairs); synced to integrations.telephony.provider when controlled
	const [localSelectedVpbx, setLocalSelectedVpbx] = useState<SelectedVpbxOption>("none");
	const selectedVpbx: SelectedVpbxOption = onChangeTelephonyProvider
		? isRfVpbxProviderCode(telephonyProvider)
			? telephonyProvider
			: "none"
		: localSelectedVpbx;
	const [isProbingVpbx, setIsProbingVpbx] = useState(false);
	const [vpbxProbeResult, setVpbxProbeResult] =
		useState<RfVpbxProbeResponse | null>(null);
	const [vpbxProbeError, setVpbxProbeError] = useState<string | null>(null);

	const [gatewayStatus, setGatewayStatus] =
		useState<TelephonyGatewayStatusDto | null>(null);
	const [isLoadingGateway, setIsLoadingGateway] = useState(false);
	const [gatewayError, setGatewayError] = useState<string | null>(null);
	const [isTogglingFailover, setIsTogglingFailover] = useState(false);

	const loadCompanionStatus = useCallback(async (signal?: AbortSignal) => {
		setIsLoadingCompanion(true);
		setCompanionError(null);
		try {
			const status = await fetchMobileCompanionStatusApi({ signal });
			if (signal?.aborted) return;
			setCompanionStatus(status);
		} catch (err: unknown) {
			if (signal?.aborted) return;
			clientLogger.warn(
				"[TelephonyAndDadataPanel] Failed to load mobile companion status",
				err,
			);
			setCompanionError(
				err instanceof Error
					? err.message
					: "Не удалось проверить статус мобильного приложения клиники. Повторите попытку.",
			);
		} finally {
			if (!signal?.aborted) {
				setIsLoadingCompanion(false);
			}
		}
	}, []);

	const loadGatewayStatus = useCallback(async (signal?: AbortSignal) => {
		setIsLoadingGateway(true);
		setGatewayError(null);
		try {
			const status = await fetchTelephonySipStatusApi({ signal });
			if (signal?.aborted) return;
			setGatewayStatus(status);
		} catch (err: unknown) {
			if (signal?.aborted) return;
			clientLogger.warn(
				"[TelephonyAndDadataPanel] Failed to load telephony gateway status",
				err,
			);
			setGatewayError(
				err instanceof Error
					? err.message
					: "Не удалось проверить состояние шлюза АТС. Повторите попытку.",
			);
		} finally {
			if (!signal?.aborted) {
				setIsLoadingGateway(false);
			}
		}
	}, []);

	useEffect(() => {
		const controller = new AbortController();
		void loadCompanionStatus(controller.signal);
		void loadGatewayStatus(controller.signal);
		return () => controller.abort();
	}, [loadCompanionStatus, loadGatewayStatus]);

	const handleTestCompanionEvent = async () => {
		if (!phoneTargets.isValid) {
			showToast(
				"Введите номер для проверки выше (минимум 7 цифр).",
				"warning",
			);
			return;
		}
		setIsSendingCompanionTest(true);
		setCompanionError(null);
		try {
			const res = await sendMobileCompanionEventApi({
				event: "ringing",
				phone: phoneTargets.e164,
				callId: `check-${generateUuidV7()}`,
				deviceLabel: "Проверка из настроек",
			});
			showToast(
				res.duplicate
					? "Это проверочное событие уже обработано."
					: "Проверочное уведомление о звонке отправлено на экран администратора.",
				"success",
			);
			await loadCompanionStatus();
		} catch (err: unknown) {
			clientLogger.warn(
				"[TelephonyAndDadataPanel] Companion check event failed",
				err,
			);
			const msg =
				err instanceof Error
					? err.message
					: "Не удалось отправить проверочное уведомление. Повторите попытку.";
			setCompanionError(msg);
			showToast(msg, "error");
		} finally {
			setIsSendingCompanionTest(false);
		}
	};

	const handleSelectVpbx = (nextVal: string) => {
		const nextOption: SelectedVpbxOption = isRfVpbxProviderCode(nextVal) ? nextVal : "none";
		if (onChangeTelephonyProvider) {
			if (nextOption !== "none" || isRfVpbxProviderCode(telephonyProvider)) {
				onChangeTelephonyProvider(nextOption);
			}
		} else {
			setLocalSelectedVpbx(nextOption);
		}
		setVpbxProbeResult(null);
		setVpbxProbeError(null);
	};

	const handleProbeVpbx = async () => {
		if (selectedVpbx === "none") {
			setVpbxProbeError("Выберите оператора облачной ВАТС РФ из списка выше.");
			return;
		}
		setIsProbingVpbx(true);
		setVpbxProbeError(null);
		try {
			const result = await probeRfVpbxProviderApi(selectedVpbx);
			setVpbxProbeResult(result);
			if (result.ok) {
				showToast(
					`Связь с ВАТС подтверждена (${result.latencyMs} мс)`,
					"success",
				);
			} else {
				showToast(
					result.humanMessageRu || "ВАТС не ответила на проверку",
					"warning",
				);
			}
		} catch (err: unknown) {
			clientLogger.warn("[TelephonyAndDadataPanel] VPBX probe failed", err);
			const msg =
				err instanceof Error
					? err.message
					: "Не удалось проверить связь с облачной ВАТС. Повторите попытку.";
			setVpbxProbeResult(null);
			setVpbxProbeError(msg);
			showToast(msg, "error");
		} finally {
			setIsProbingVpbx(false);
		}
	};

	const isCloudFailoverActive = Boolean(
		gatewayStatus && gatewayStatus.activeMode !== "local_webrtc_sip",
	);

	const handleToggleFailover = async (nextChecked: boolean) => {
		setIsTogglingFailover(true);
		setGatewayError(null);
		try {
			const res = await setTelephonySipFailoverApi(nextChecked);
			setGatewayStatus(res.status);
			showToast(
				res.failoverActive
					? "Включён резервный облачный режим АТС"
					: "Возврат на локальный шлюз АТС выполнен",
				"success",
			);
		} catch (err: unknown) {
			clientLogger.warn(
				"[TelephonyAndDadataPanel] Failover toggle failed",
				err,
			);
			const msg =
				err instanceof Error
					? err.message
					: "Не удалось переключить резервный режим АТС. Повторите попытку.";
			setGatewayError(msg);
			showToast(msg, "error");
		} finally {
			setIsTogglingFailover(false);
		}
	};

	const whatsappHref = phoneTargets.isValid
		? `https://wa.me/${phoneTargets.waDigits}`
		: "https://wa.me/";
	const telegramHref = phoneTargets.isValid
		? `https://t.me/+${phoneTargets.waDigits}`
		: "https://t.me/";
	const maxHref = "https://max.ru/";
	const connectedDevicesCount = companionStatus?.connectedDevices.length ?? 0;

	return (
		<div className="space-y-4" data-testid="telephony-and-dadata-panel">
			{/* 1. Primary Zero-ATS Reality Card */}
			<DenteCard
				variant="subtle"
				padding="md"
				className="space-y-3 border border-[var(--line)] bg-[var(--paper-soft)] scroll-mt-20"
				data-testid="mobile-phone-comms-card"
			>
				<div className="space-y-1.5">
					<div className="flex flex-wrap items-center justify-between gap-2">
						<div className="flex items-center gap-2 min-w-0">
							<Smartphone
								className="w-4 h-4 text-[var(--primary-text)] shrink-0"
								aria-hidden="true"
							/>
							<h4 className="text-base font-semibold text-[var(--ink)] m-0">
								Связь с мобильного телефона
							</h4>
						</div>
						<DenteBadge tone="success" className="dark:text-[var(--ink)] shrink-0">
							Без АТС · бесплатно
						</DenteBadge>
					</div>
					<p className="text-xs text-[var(--ink-muted)] m-0">
						Администратор звонит с обычного смартфона — виртуальная АТС не обязательна.
					</p>
				</div>

				<div className="rounded-xl bg-[var(--paper)] px-3 py-2.5 text-xs text-[var(--ink)] space-y-1">
					<div className="font-medium">
						Звонки из карточки через Windows «Связь с телефоном»
					</div>
					<div className="text-[var(--ink-muted)]">
						Подключите Android или iPhone к компьютеру по Bluetooth. Нажмите на номер в карточке пациента — вызов пойдёт через SIM-карту смартфона.
					</div>
				</div>

				<div className="grid grid-cols-1 md:grid-cols-[1fr_auto] gap-3.5 items-start">
					<div className="space-y-2.5 min-w-0">
						<DenteInput
							type="tel"
							label="Номер для проверки звонка и мессенджеров"
							value={testPhoneInput}
							onChange={(e) => setTestPhoneInput(e.target.value)}
							placeholder="+7 999 123-45-67"
							hint="Введите номер пациента или свой, чтобы позвонить, показать QR-код или открыть чат."
							data-testid="input-mobile-comms-test-phone"
							className="max-md:min-h-[44px] scroll-mt-24"
						/>

						<div className="flex flex-wrap gap-2">
							{phoneTelHref ? (
								<a
									href={phoneTelHref}
									data-testid="link-mobile-tel-dial"
									className="inline-flex items-center justify-center gap-2 h-9 px-3.5 max-md:min-h-[44px] max-md:h-11 rounded-lg border border-[var(--line)] bg-[var(--paper)] text-sm font-medium text-[var(--ink)] hover:bg-[var(--paper-soft)] transition-colors shrink-0"
								>
									<PhoneCall className="w-4 h-4 shrink-0 text-[var(--primary-text)]" aria-hidden="true" />
									<span>Позвонить через телефон</span>
								</a>
							) : (
								<DenteButton
									type="button"
									variant="secondary"
									size="md"
									data-testid="link-mobile-tel-placeholder"
									leftIcon={<PhoneCall className="w-4 h-4 shrink-0 text-[var(--primary-text)]" aria-hidden="true" />}
									onClick={() => {
										showToast("Введите номер телефона выше, чтобы начать вызов.", "info");
										const el = document.querySelector<HTMLInputElement>(
											'[data-testid="input-mobile-comms-test-phone"]',
										);
										el?.focus();
									}}
									className="max-md:min-h-[44px] max-md:h-11 shrink-0"
								>
									Позвонить через телефон
								</DenteButton>
							)}

							<a
								href={whatsappHref}
								target="_blank"
								rel="noopener noreferrer"
								data-testid="link-quick-whatsapp"
								className="inline-flex items-center justify-center gap-1.5 h-9 px-3 max-md:min-h-[44px] max-md:h-11 rounded-lg border border-[var(--line)] bg-[var(--paper)] text-sm font-medium text-[var(--ink)] hover:bg-[var(--paper-soft)] transition-colors shrink-0"
							>
								<MessageCircle className="w-4 h-4 shrink-0 text-current" aria-hidden="true" />
								<span>WhatsApp</span>
								<ExternalLink className="w-3.5 h-3.5 shrink-0 text-[var(--ink-muted)]" aria-hidden="true" />
							</a>

							<a
								href={telegramHref}
								target="_blank"
								rel="noopener noreferrer"
								data-testid="link-quick-telegram"
								className="inline-flex items-center justify-center gap-1.5 h-9 px-3 max-md:min-h-[44px] max-md:h-11 rounded-lg border border-[var(--line)] bg-[var(--paper)] text-sm font-medium text-[var(--ink)] hover:bg-[var(--paper-soft)] transition-colors shrink-0"
							>
								<MessageCircle className="w-4 h-4 shrink-0 text-current" aria-hidden="true" />
								<span>Telegram</span>
								<ExternalLink className="w-3.5 h-3.5 shrink-0 text-[var(--ink-muted)]" aria-hidden="true" />
							</a>

							<a
								href={maxHref}
								target="_blank"
								rel="noopener noreferrer"
								data-testid="link-quick-max"
								className="inline-flex items-center justify-center gap-1.5 h-9 px-3 max-md:min-h-[44px] max-md:h-11 rounded-lg border border-[var(--line)] bg-[var(--paper)] text-sm font-medium text-[var(--ink)] hover:bg-[var(--paper-soft)] transition-colors shrink-0"
							>
								<MessageCircle className="w-4 h-4 shrink-0 text-current" aria-hidden="true" />
								<span>MAX</span>
								<ExternalLink className="w-3.5 h-3.5 shrink-0 text-[var(--ink-muted)]" aria-hidden="true" />
							</a>
						</div>
					</div>

					<div
						className="rounded-xl bg-[var(--paper)] p-3 flex flex-col items-center gap-2 text-center md:w-48"
						data-testid="mobile-dial-qr-box"
					>
						{dialQrDataUrl ? (
							<>
								<img
									src={dialQrDataUrl}
									alt={`QR-код для звонка на номер ${phoneTargets.displayPhone}`}
									width={132}
									height={132}
									className="w-[136px] h-[136px] rounded-lg border border-[var(--line)] p-2 bg-white dark:bg-white text-black object-contain"
									data-preserve-white="true"
									data-testid="mobile-dial-qr-svg"
								/>
								<span className="text-xs text-[var(--ink-muted)] leading-snug">
									Наведите камеру, чтобы набрать{" "}
									<span className="whitespace-nowrap">{phoneTargets.displayPhone}</span>
								</span>
							</>
						) : (
							<div className="py-4 flex flex-col items-center gap-1.5 text-[var(--ink-muted)]">
								<QrCode className="w-8 h-8 stroke-1" aria-hidden="true" />
								<span className="text-xs leading-snug">
									Здесь появится QR-код набора номера без Bluetooth
								</span>
							</div>
						)}
					</div>
				</div>

				{/* Android Companion Live Status */}
				<div
					className="pt-3 border-t border-[var(--line)] space-y-2.5"
					data-testid="mobile-companion-status-block"
				>
					<div className="flex flex-wrap items-center justify-between gap-2">
						<div className="space-y-0.5">
							<div className="text-sm font-semibold text-[var(--ink)]">
								Приложение клиники для Android
							</div>
							<div className="text-xs text-[var(--ink-muted)]">
								Передаёт входящие и пропущенные вызовы со смартфона на экран администратора.
							</div>
						</div>
						<DenteBadge
							tone={connectedDevicesCount > 0 ? "success" : "neutral"}
							className="dark:text-[var(--ink)]"
						>
							{connectedDevicesCount > 0
								? `Активных устройств: ${connectedDevicesCount}`
								: "Устройств нет"}
						</DenteBadge>
					</div>

					{companionError && (
						<div
							role="alert"
							data-testid="mobile-companion-error"
							className="rounded-lg bg-[var(--bad-bg)] px-3 py-2 text-xs text-[var(--bad-fg)] flex flex-wrap items-center justify-between gap-2"
						>
							<span className="flex items-center gap-1.5 min-w-0">
								<AlertCircle className="w-4 h-4 shrink-0" aria-hidden="true" />
								<span>{companionError}</span>
							</span>
							<DenteButton
								type="button"
								variant="secondary"
								size="sm"
								onClick={() => void loadCompanionStatus()}
								data-testid="btn-retry-companion-status"
							>
								Повторить
							</DenteButton>
						</div>
					)}

					{companionStatus && connectedDevicesCount > 0 ? (
						<div className="space-y-2" data-testid="mobile-companion-device-list">
							{companionStatus.connectedDevices.map((device) => (
								<div
									key={device.deviceLabel}
									className="rounded-xl bg-[var(--paper)] px-3 py-2 text-xs flex flex-wrap items-center justify-between gap-2"
								>
									<span className="font-medium text-[var(--ink)]">
										{device.deviceLabel}
									</span>
									<span className="text-[var(--ink-muted)]">
										За сутки событий: {device.eventsCount24h} · последнее{" "}
										{formatEventTimeRu(device.lastEventAt)}
									</span>
								</div>
							))}
							{companionStatus.missedCalls24h > 0 && (
								<div className="text-xs text-[var(--warn-fg)]">
									Пропущенных со смартфона за сутки: {companionStatus.missedCalls24h}
								</div>
							)}
						</div>
					) : (
						!companionError && (
							<div
								data-testid="mobile-companion-empty-state"
								className="rounded-xl bg-[var(--paper)] px-3 py-2.5 text-xs text-[var(--ink-muted)]"
							>
								За последние сутки звонков с Android ещё не было. Установите приложение DENTE на служебный телефон, войдите в аккаунт клиники и разрешите передачу вызовов.
							</div>
						)
					)}

					<div className="flex flex-wrap gap-2">
						<DenteButton
							type="button"
							variant="secondary"
							size="sm"
							loading={isLoadingCompanion}
							leftIcon={
								<RefreshCw
									className="w-3.5 h-3.5 shrink-0 text-current"
									aria-hidden="true"
								/>
							}
							onClick={() => void loadCompanionStatus()}
							data-testid="btn-refresh-companion-status"
							className="max-md:min-h-[44px]"
						>
							Обновить статус
						</DenteButton>
						<DenteButton
							type="button"
							variant="secondary"
							size="sm"
							loading={isSendingCompanionTest}
							leftIcon={
								<PhoneCall
									className="w-3.5 h-3.5 shrink-0 text-current"
									aria-hidden="true"
								/>
							}
							onClick={() => void handleTestCompanionEvent()}
							data-testid="btn-test-companion-event"
							className="max-md:min-h-[44px]"
						>
							Проверить уведомление на ПК
						</DenteButton>
					</div>
				</div>
			</DenteCard>

			{/* 2. Optional Virtual PBX (Collapsed for small clinics 1–3 chairs) */}
			<details
				data-testid="virtual-pbx-details"
				className="rounded-2xl border border-[var(--line)] bg-[var(--paper-soft)] p-4 group"
			>
				<summary className="cursor-pointer select-none flex items-center justify-between gap-2 text-sm font-semibold text-[var(--ink)]">
					<span className="flex items-center gap-2 min-w-0">
						<PhoneCall
							className="w-4 h-4 text-[var(--primary-text)] shrink-0"
							aria-hidden="true"
						/>
						<span>
							Виртуальная АТС — для клиник от 4 кресел, где она уже подключена
						</span>
					</span>
					<ChevronDown
						className="w-4 h-4 text-[var(--ink-muted)] shrink-0 transition-transform group-open:rotate-180"
						aria-hidden="true"
					/>
				</summary>

				<div className="pt-4 mt-3 border-t border-[var(--line)] space-y-4">
					<p className="text-xs text-[var(--ink-muted)] m-0">
						Подключите ключ вашей виртуальной АТС, чтобы карточка пациента открывалась при входящем звонке.
					</p>
					<ClinicSecretVaultInput
						secretKey="integrations.telephony.api_key"
						providerGroup="telephony"
						label="Ключ доступа к облачной АТС (UIS / Mango / Zadarma / Asterisk)"
						placeholder="Ключ телефонии"
						embedded
					/>
					<ConnectionTesterCard target="telephony" compact embedded />

					<div
						data-testid="rf-vpbx-settings-block"
						className="pt-3 border-t border-[var(--line)] space-y-3"
					>
						<div className="grid grid-cols-1 sm:grid-cols-[1fr_auto] gap-2.5 items-end">
							<DenteSelect
								label="Оператор облачной ВАТС РФ (звонки из карточки)"
								value={selectedVpbx}
								onChange={handleSelectVpbx}
								options={RF_VPBX_PROVIDER_OPTIONS}
								testId="select-rf-vpbx-provider"
							/>
							<DenteButton
								type="button"
								variant="secondary"
								size="md"
								loading={isProbingVpbx}
								leftIcon={
									<Activity
										className="w-4 h-4 shrink-0 text-current"
										aria-hidden="true"
									/>
								}
								onClick={() => void handleProbeVpbx()}
								data-testid="btn-probe-rf-vpbx"
								className="max-sm:w-full max-sm:min-h-[44px]"
							>
								Проверить связь с ВАТС
							</DenteButton>
						</div>
						<p className="text-xs text-[var(--ink-muted)] m-0">
							Для UIS, Mango, Zadarma и Asterisk оставьте «Стандартный шлюз АТС».
						</p>

						{vpbxProbeResult && (
							<div
								role="status"
								data-testid="rf-vpbx-probe-result"
								className={`rounded-lg border px-3 py-2 text-xs flex flex-wrap items-center justify-between gap-2 ${
									vpbxProbeResult.ok
										? "border-[var(--ok-fg)]/25 bg-[var(--success-soft)] text-[var(--ok-fg)]"
										: "border-[var(--warn-fg)]/25 bg-[var(--warn-bg)] text-[var(--warn-fg)]"
								}`}
							>
								<span>{vpbxProbeResult.humanMessageRu}</span>
								<DenteBadge tone={vpbxProbeResult.ok ? "success" : "warning"}>
									{vpbxProbeResult.ok
										? `В сети · ${vpbxProbeResult.latencyMs} мс`
										: "Нет связи"}
								</DenteBadge>
							</div>
						)}

						{vpbxProbeError && (
							<div
								role="alert"
								data-testid="rf-vpbx-probe-error"
								className="rounded-lg border border-[var(--bad-fg)]/30 bg-[var(--bad-bg)] px-3 py-2 text-xs text-[var(--bad-fg)] flex flex-wrap items-center justify-between gap-2"
							>
								<span className="flex items-center gap-1.5 min-w-0">
									<AlertCircle className="w-4 h-4 shrink-0" aria-hidden="true" />
									<span>{vpbxProbeError}</span>
								</span>
								{selectedVpbx !== "none" && (
									<DenteButton
										type="button"
										variant="secondary"
										size="sm"
										onClick={() => void handleProbeVpbx()}
										data-testid="btn-retry-probe-rf-vpbx"
									>
										Повторить
									</DenteButton>
								)}
							</div>
						)}
					</div>

					<div
						data-testid="telephony-sip-failover-block"
						className="pt-3 border-t border-[var(--line)] space-y-2.5"
					>
						<div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
							<DenteSwitch
								checked={isCloudFailoverActive}
								disabled={isTogglingFailover || isLoadingGateway}
								onCheckedChange={(checked) => void handleToggleFailover(checked)}
								label="Резервный облачный режим АТС"
								description="Переводит маршрутизацию звонков на облачную ВАТС, если офисная телефонная станция недоступна."
								testId="switch-telephony-sip-failover"
							/>
							{gatewayStatus && (
								<DenteBadge
									tone={
										gatewayStatus.localPbxOnline
											? "success"
											: gatewayStatus.cloudWebhookActive
												? "warning"
												: "neutral"
									}
									className="shrink-0 self-start sm:self-center"
								>
									{formatGatewayModeLabel(gatewayStatus)}
								</DenteBadge>
							)}
						</div>

						{gatewayError && (
							<div
								role="alert"
								data-testid="telephony-sip-failover-error"
								className="rounded-lg border border-[var(--bad-fg)]/30 bg-[var(--bad-bg)] px-3 py-2 text-xs text-[var(--bad-fg)] flex flex-wrap items-center justify-between gap-2"
							>
								<span>{gatewayError}</span>
								<DenteButton
									type="button"
									variant="secondary"
									size="sm"
									onClick={() => void loadGatewayStatus()}
									data-testid="btn-retry-sip-status"
								>
									Повторить
								</DenteButton>
							</div>
						)}
					</div>
				</div>
			</details>

			<DenteCard
				variant="subtle"
				padding="md"
				className="space-y-4 border-0 bg-[var(--paper-soft)]"
			>
				<div className="flex items-center gap-2">
					<Building2
						className="w-4 h-4 text-[var(--primary-text)] shrink-0"
						aria-hidden="true"
					/>
					<h4 className="text-base font-semibold text-[var(--ink)] m-0">
						Справочник реквизитов и адресов (DaData)
					</h4>
				</div>
				<p className="text-xs text-[var(--ink-muted)] m-0">
					Автоматическое заполнение реквизитов организации по ИНН и подсказки адресов пациентов.
				</p>
				<ClinicSecretVaultInput
					secretKey="integrations.dadata.api_key"
					providerGroup="lookup"
					label="Ключ справочника DaData"
					placeholder="Ключ DaData"
					embedded
				/>
				<ConnectionTesterCard target="dadata" compact embedded />
			</DenteCard>

			<DenteCard
				variant="subtle"
				padding="md"
				className="space-y-4 border-0 bg-[var(--paper-soft)]"
			>
				<div className="flex items-center gap-2">
					<Cloud
						className="w-4 h-4 text-[var(--primary-text)] shrink-0"
						aria-hidden="true"
					/>
					<h4 className="text-base font-semibold text-[var(--ink)] m-0">
						Шлюз входящих событий (Cloud Relay)
					</h4>
				</div>
				<p className="text-xs text-[var(--ink-muted)] m-0">
					Внешний защищённый адрес клиники для стабильного приёма сообщений и звонков.
				</p>
				<label className="block space-y-1">
					<span className="text-xs font-medium text-[var(--ink-muted)]">
						Публичный адрес сервера (HTTPS)
					</span>
					<DenteInput
						value={publicWebhookBaseUrl}
						placeholder="https://clinic.example.ru"
						onChange={(e) => onChangePublicWebhookBaseUrl?.(e.target.value)}
						className="max-sm:min-h-[44px]"
					/>
				</label>
				<ConnectionTesterCard target="cloud_relay" compact embedded />
			</DenteCard>
		</div>
	);
};
