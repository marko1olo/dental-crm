/**
 * apps/web/src/components/settings/ReminderCadenceConfigPanel.tsx
 *
 * Operational reminder cadence settings for clinic Reception & Administrators.
 * Controls 24h confirmation, 2h geolocation alert, 24h post-op checkup, and fallback routing.
 *
 * Mandates 8b, 8c, 8d, 8e: <= 800 lines, zero cartoon emojis, Lucide icons, desktop density.
 */

import React, { useState, useEffect } from "react";
import {
	BellRing,
	Check,
	CheckCheck,
	Clock,
	HeartPulse,
	HelpCircle,
	MapPin,
	MessageSquare,
	RefreshCw,
	Save,
	ShieldCheck,
	Smartphone,
	Zap,
} from "lucide-react";
import {
	safeLocalStorageGetItem,
	safeLocalStorageSetItem,
} from "../../lib/safeLocalStorage";
import { logger } from "../../utils/logger";
import { showToast } from "../GlobalToast";
import { DenteButton, DenteCheckbox, DenteSelect, DenteSwitch } from "../ui";

export interface ReminderCadenceSettings {
	remind24hEnabled: boolean;
	remind24hWithConfirmButton: boolean;
	remind24hChannelPriority: "whatsapp_first" | "telegram_first" | "sms_first";
	remind2hEnabled: boolean;
	remind2hIncludeGeolocation: boolean;
	remind2hIncludePassportReminder: boolean;
	postOp24hEnabled: boolean;
	postOp24hCheckupSomatic: boolean;
	postOp24hEmergencyPhoneLink: boolean;
	fallbackToSmsIfUnread: boolean;
	fallbackSmsDelayMinutes: number;
}

export const DEFAULT_REMINDER_CADENCE: ReminderCadenceSettings = {
	remind24hEnabled: true,
	remind24hWithConfirmButton: true,
	remind24hChannelPriority: "whatsapp_first",
	remind2hEnabled: true,
	remind2hIncludeGeolocation: true,
	remind2hIncludePassportReminder: true,
	postOp24hEnabled: true,
	postOp24hCheckupSomatic: true,
	postOp24hEmergencyPhoneLink: true,
	fallbackToSmsIfUnread: true,
	fallbackSmsDelayMinutes: 60,
};

const STORAGE_KEY = "dente_reminder_cadence_v1";

export function loadReminderCadenceSettings(): ReminderCadenceSettings {
	const raw = safeLocalStorageGetItem(STORAGE_KEY);
	if (!raw) return DEFAULT_REMINDER_CADENCE;
	try {
		const parsed = JSON.parse(raw);
		return { ...DEFAULT_REMINDER_CADENCE, ...parsed };
	} catch (err: unknown) {
		logger.warn("[ReminderCadence] Не удалось разобрать сохранённые настройки напоминаний", err);
		return DEFAULT_REMINDER_CADENCE;
	}
}

export function saveReminderCadenceSettings(settings: ReminderCadenceSettings): void {
	safeLocalStorageSetItem(STORAGE_KEY, JSON.stringify(settings));
}

export const ReminderCadenceConfigPanel: React.FC = () => {
	const [settings, setSettings] = useState<ReminderCadenceSettings>(
		loadReminderCadenceSettings,
	);
	const [isSaved, setIsSaved] = useState(false);

	const updateSetting = <K extends keyof ReminderCadenceSettings>(
		key: K,
		value: ReminderCadenceSettings[K],
	) => {
		setSettings((prev) => {
			const next = { ...prev, [key]: value };
			saveReminderCadenceSettings(next);
			return next;
		});
		setIsSaved(true);
	};

	useEffect(() => {
		if (isSaved) {
			const timer = setTimeout(() => setIsSaved(false), 2000);
			return () => clearTimeout(timer);
		}
	}, [isSaved]);

	const handleReset = () => {
		setSettings(DEFAULT_REMINDER_CADENCE);
		saveReminderCadenceSettings(DEFAULT_REMINDER_CADENCE);
		showToast("Настройки каденции сброшены на стандартные", "info");
	};

	return (
		<div className="space-y-5" data-testid="reminder-cadence-panel">
			{/* Header */}
			<div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3 p-4 rounded-xl bg-[var(--paper-soft)] border border-[var(--line)]">
				<div className="flex items-center gap-3">
					<div className="w-10 h-10 rounded-lg bg-[var(--primary-soft)] text-[var(--primary)] flex items-center justify-center shrink-0">
						<BellRing size={20} />
					</div>
					<div>
						<h3 className="font-bold text-sm sm:text-base text-[var(--ink)]">
							Каденция автоматических напоминаний пациентам
						</h3>
						<p className="text-xs text-[var(--muted)]">
							Автоматическая отправка уведомлений перед визитом и контроль самочувствия после лечения
						</p>
					</div>
				</div>
				<div className="flex items-center gap-2">
					{isSaved && (
						<span className="text-xs font-semibold text-teal-600 dark:text-teal-400 flex items-center gap-1">
							<Check size={14} /> Сохранено
						</span>
					)}
					<DenteButton
						type="button"
						variant="secondary"
						size="sm"
						onClick={handleReset}
						title="Вернуть стандартные интервалы"
						leftIcon={<RefreshCw size={13} />}
					>
						Сбросить
					
					</DenteButton>
				</div>
			</div>

			{/* Cadence 1: 24h Prior */}
			<div className="p-4 rounded-xl border border-[var(--line)] bg-[var(--paper)] space-y-3">
				<div className="flex items-start justify-between gap-3">
					<div className="flex items-start gap-2.5">
						<div className="w-8 h-8 rounded-lg bg-[var(--primary-soft)] text-[var(--primary)] flex items-center justify-center shrink-0 mt-0.5">
							<Clock size={16} />
						</div>
						<div>
							<div className="flex items-center gap-2">
								<h4 className="font-bold text-sm text-[var(--ink)]">
									1. Напоминание за 24 часа до приёма
								</h4>
								<span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-[var(--primary-soft)] text-[var(--primary)]">
									Основное
								</span>
							</div>
							<p className="text-xs text-[var(--muted)] mt-0.5">
								Отправляется накануне визита. Содержит дату, точное время, ФИО врача, адрес клиники и кнопку подтверждения.
							</p>
						</div>
					</div>

					<DenteSwitch
						checked={settings.remind24hEnabled}
						onCheckedChange={(checked) => updateSetting("remind24hEnabled", checked)}
						ariaLabel="Включить напоминание за 24 часа до приёма"
					/>
				</div>

				{settings.remind24hEnabled && (
					<div className="pt-2 border-t border-[var(--line)] grid grid-cols-1 sm:grid-cols-2 gap-3 pl-10 text-xs">
						<DenteCheckbox
							checked={settings.remind24hWithConfirmButton}
							onCheckedChange={(checked) =>
								updateSetting("remind24hWithConfirmButton", checked)
							}
							label="Интерактивная кнопка «Подтвердить визит»"
						/>

						<DenteSelect
							label="Приоритетный канал"
							value={settings.remind24hChannelPriority}
							onChange={(val) => {
								if (
									val === "whatsapp_first" ||
									val === "telegram_first" ||
									val === "sms_first"
								) {
									updateSetting("remind24hChannelPriority", val);
								}
							}}
							options={[
								{ value: "whatsapp_first", label: "WhatsApp → Telegram → SMS" },
								{ value: "telegram_first", label: "Telegram → WhatsApp → SMS" },
								{ value: "sms_first", label: "Только SMS (прямой шлюз)" },
							]}
						/>

						<p className="sm:col-span-2 text-[11px] text-[var(--muted)] m-0">
							При нажатии пациентом кнопки «Подтвердить» в мессенджере статус приёма в расписании администратора мгновенно меняется на «Подтверждён» со звуковым сигналом.
						</p>
					</div>
				)}
			</div>

			{/* Cadence 2: 2h Prior with Geolocation */}
			<div className="p-4 rounded-xl border border-[var(--line)] bg-[var(--paper)] space-y-3">
				<div className="flex items-start justify-between gap-3">
					<div className="flex items-start gap-2.5">
						<div className="w-8 h-8 rounded-lg bg-[var(--primary-soft)] text-[var(--primary)] flex items-center justify-center shrink-0 mt-0.5">
							<MapPin size={16} />
						</div>
						<div>
							<div className="flex items-center gap-2">
								<h4 className="font-bold text-sm text-[var(--ink)]">
									2. Напоминание за 2 часа до приёма (навигация и выход)
								</h4>
								<span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-[var(--primary-soft)] text-[var(--primary)]">
									Геопозиция
								</span>
							</div>
							<p className="text-xs text-[var(--muted)] mt-0.5">
								Напоминание о необходимости выехать в клинику, ссылка на Яндекс.Карты / 2ГИС и правила входа.
							</p>
						</div>
					</div>

					<DenteSwitch
						checked={settings.remind2hEnabled}
						onCheckedChange={(checked) => updateSetting("remind2hEnabled", checked)}
						ariaLabel="Включить напоминание за 2 часа до приёма"
					/>
				</div>

				{settings.remind2hEnabled && (
					<div className="pt-2 border-t border-[var(--line)] grid grid-cols-1 sm:grid-cols-2 gap-3 pl-10 text-xs">
						<DenteCheckbox
							checked={settings.remind2hIncludeGeolocation}
							onCheckedChange={(checked) =>
								updateSetting("remind2hIncludeGeolocation", checked)
							}
							label="Включать прямую ссылку на точку на Яндекс.Картах"
						/>

						<DenteCheckbox
							checked={settings.remind2hIncludePassportReminder}
							onCheckedChange={(checked) =>
								updateSetting("remind2hIncludePassportReminder", checked)
							}
							label="Напомнить взять паспорт для первичного договора"
						/>
					</div>
				)}
			</div>

			{/* Cadence 3: 24h Post-Op / Wellbeing Checkup */}
			<div className="p-4 rounded-xl border border-[var(--line)] bg-[var(--paper)] space-y-3">
				<div className="flex items-start justify-between gap-3">
					<div className="flex items-start gap-2.5">
						<div className="w-8 h-8 rounded-lg bg-[var(--primary-soft)] text-[var(--primary)] flex items-center justify-center shrink-0 mt-0.5">
							<HeartPulse size={16} />
						</div>
						<div>
							<div className="flex items-center gap-2">
								<h4 className="font-bold text-sm text-[var(--ink)]">
									3. Памятка и контроль самочувствия через 24ч после операции
								</h4>
								<span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-[var(--primary-soft)] text-[var(--primary)]">
									Контроль приёма
								</span>
							</div>
							<p className="text-xs text-[var(--muted)] mt-0.5">
								Отправляется после удалений, имплантации и эндодонтии. Опрос самочувствия (болевой синдром, отёк) и памятка ухода за лункой.
							</p>
						</div>
					</div>

					<DenteSwitch
						checked={settings.postOp24hEnabled}
						onCheckedChange={(checked) => updateSetting("postOp24hEnabled", checked)}
						ariaLabel="Включить контроль самочувствия через 24 часа после операции"
					/>
				</div>

				{settings.postOp24hEnabled && (
					<div className="pt-2 border-t border-[var(--line)] grid grid-cols-1 sm:grid-cols-2 gap-3 pl-10 text-xs">
						<DenteCheckbox
							checked={settings.postOp24hCheckupSomatic}
							onCheckedChange={(checked) =>
								updateSetting("postOp24hCheckupSomatic", checked)
							}
							label="Опрос самочувствия (при жалобе создаётся задача администратору)"
						/>

						<DenteCheckbox
							checked={settings.postOp24hEmergencyPhoneLink}
							onCheckedChange={(checked) =>
								updateSetting("postOp24hEmergencyPhoneLink", checked)
							}
							label="Кнопка экстренного звонка дежурному врачу"
						/>
					</div>
				)}
			</div>

			{/* Cadence 4: Fallback Delivery Rules */}
			<div className="p-4 rounded-xl border border-[var(--line)] bg-[var(--paper-soft)] space-y-3">
				<div className="flex items-center gap-2 text-xs font-bold text-[var(--ink)]">
					<Zap size={14} className="text-amber-500" />
					<span>Каскадная доставка (Waterfall Routing)</span>
				</div>
				<p className="text-xs text-[var(--muted)] m-0 leading-relaxed">
					Если сообщение в WhatsApp или Telegram не прочитано пациентом в течение{" "}
					<span className="font-semibold text-[var(--ink)]">{settings.fallbackSmsDelayMinutes} минут</span>, система автоматически отправляет краткое SMS-уведомление через резервный шлюз.
				</p>
				<div className="flex items-center flex-wrap gap-4 text-xs pt-1">
					<DenteCheckbox
						checked={settings.fallbackToSmsIfUnread}
						onCheckedChange={(checked) => updateSetting("fallbackToSmsIfUnread", checked)}
						label="Включить резервную отправку по SMS"
					/>

					{settings.fallbackToSmsIfUnread && (
						<div className="flex items-center gap-1.5 text-[var(--ink)]">
							<DenteSelect
								label="Таймаут"
								value={String(settings.fallbackSmsDelayMinutes)}
								onChange={(val) =>
									updateSetting("fallbackSmsDelayMinutes", Number(val) || 60)
								}
								options={[
									{ value: "30", label: "30 минут" },
									{ value: "60", label: "60 минут (рекомендуется)" },
									{ value: "120", label: "2 часа" },
								]}
							/>
						</div>
					)}
				</div>
			</div>
		</div>
	);
};

export default ReminderCadenceConfigPanel;
