import { BellRing, Check, Clock, RefreshCw } from "lucide-react";
import React, { useEffect, useState } from "react";
import { showToast } from "../../../../components/GlobalToast";
import { DenteButton, DenteCard, DenteInput, DenteSegmented } from "../../../../components/ui";
import { safeLocalStorageGetItem, safeLocalStorageSetItem } from "../../../../lib/safeLocalStorage";

export interface ReminderCadenceSettings {
	readonly reminder24hEnabled: boolean;
	readonly reminder2hEnabled: boolean;
	readonly preferredChannel: "telegram" | "whatsapp" | "sms";
	readonly quietHoursStart: string;
	readonly quietHoursEnd: string;
	readonly recallDaysAfterHygiene: number;
	readonly postOpCheckupHours: number;
}

export const DEFAULT_REMINDER_CADENCE: ReminderCadenceSettings = {
	reminder24hEnabled: true,
	reminder2hEnabled: true,
	preferredChannel: "telegram",
	quietHoursStart: "21:00",
	quietHoursEnd: "09:00",
	recallDaysAfterHygiene: 180,
	postOpCheckupHours: 24,
};

const STORAGE_KEY = "dente_reminder_cadence_v1";

function loadInitialCadence(): ReminderCadenceSettings {
	try {
		const raw = safeLocalStorageGetItem(STORAGE_KEY);
		if (!raw) return DEFAULT_REMINDER_CADENCE;
		const parsed: unknown = JSON.parse(raw);
		if (typeof parsed !== "object" || parsed === null) return DEFAULT_REMINDER_CADENCE;
		return {
			...DEFAULT_REMINDER_CADENCE,
			...(parsed as Partial<ReminderCadenceSettings>),
		};
	} catch {
		return DEFAULT_REMINDER_CADENCE;
	}
}

export interface ReminderCadencePanelProps {
	readonly onChangeRegistryValue?: ((key: string, value: unknown) => void) | undefined;
}

export const ReminderCadencePanel: React.FC<ReminderCadencePanelProps> = ({
	onChangeRegistryValue,
}) => {
	const [cadence, setCadence] = useState<ReminderCadenceSettings>(loadInitialCadence);
	const [justSaved, setJustSaved] = useState(false);

	useEffect(() => {
		if (!justSaved) return;
		const timer = setTimeout(() => setJustSaved(false), 1800);
		return () => clearTimeout(timer);
	}, [justSaved]);

	const patchCadence = <K extends keyof ReminderCadenceSettings>(
		key: K,
		value: ReminderCadenceSettings[K],
	) => {
		setCadence((prev) => {
			const next = { ...prev, [key]: value };
			safeLocalStorageSetItem(STORAGE_KEY, JSON.stringify(next));
			return next;
		});
		if (key === "reminder24hEnabled") {
			onChangeRegistryValue?.("integrations.reminders.pre_visit_24h_enabled", value);
		}
		if (key === "reminder2hEnabled") {
			onChangeRegistryValue?.("integrations.reminders.pre_visit_2h_enabled", value);
		}
		setJustSaved(true);
	};

	const handleReset = () => {
		setCadence(DEFAULT_REMINDER_CADENCE);
		safeLocalStorageSetItem(STORAGE_KEY, JSON.stringify(DEFAULT_REMINDER_CADENCE));
		showToast("Расписание уведомлений сброшено к стандартному", "info");
	};

	return (
		<div className="space-y-4" data-testid="reminder-cadence-panel">
			<DenteCard padding="md" className="space-y-4">
				<div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
					<div className="flex items-start gap-2.5">
						<BellRing className="w-5 h-5 text-[var(--primary)] shrink-0 mt-0.5" aria-hidden="true" />
						<div>
							<h4 className="text-base font-semibold text-[var(--ink)] m-0">
								Каденция автоматических напоминаний пациентам
							</h4>
							<p className="text-xs text-[var(--ink-muted)] m-0 mt-0.5">
								Своевременные уведомления перед приёмом, забота после лечения и профилактические приглашения.
							</p>
						</div>
					</div>
					<div className="flex items-center gap-2 shrink-0">
						{justSaved ? (
							<span className="inline-flex items-center gap-1 text-xs font-medium text-[var(--primary)]">
								<Check className="w-3.5 h-3.5" aria-hidden="true" />
								Сохранено
							</span>
						) : null}
						<DenteButton
							type="button"
							variant="secondary"
							size="sm"
							onClick={handleReset}
							className="max-sm:min-h-[44px]"
							leftIcon={<RefreshCw className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />}
						>
							<span>Сбросить</span>
						</DenteButton>
					</div>
				</div>

				<div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
					<DenteButton
						type="button"
						variant="secondary"
						multiline={true}
						aria-pressed={cadence.reminder24hEnabled}
						onClick={() => patchCadence("reminder24hEnabled", !cadence.reminder24hEnabled)}
						className={[
							"h-auto min-h-[44px] w-full p-3 rounded-xl text-left flex-col items-start",
							cadence.reminder24hEnabled
								? "border-[var(--primary)] bg-[var(--teal-surface,var(--paper-soft))]"
								: "bg-[var(--paper-soft)]",
						].join(" ")}
					>
						<span className="flex items-center gap-1.5 text-sm font-semibold text-[var(--ink)]">
							{cadence.reminder24hEnabled ? <Check className="w-4 h-4 text-[var(--primary)] shrink-0" aria-hidden="true" /> : null}
							<span>За 24 часа до приёма</span>
						</span>
						<span className="block text-xs font-normal text-[var(--ink-muted)] mt-0.5">
							Основное подтверждение визита с кнопками переноса или подтверждения.
						</span>
					</DenteButton>

					<DenteButton
						type="button"
						variant="secondary"
						multiline={true}
						aria-pressed={cadence.reminder2hEnabled}
						onClick={() => patchCadence("reminder2hEnabled", !cadence.reminder2hEnabled)}
						className={[
							"h-auto min-h-[44px] w-full p-3 rounded-xl text-left flex-col items-start",
							cadence.reminder2hEnabled
								? "border-[var(--primary)] bg-[var(--teal-surface,var(--paper-soft))]"
								: "bg-[var(--paper-soft)]",
						].join(" ")}
					>
						<span className="flex items-center gap-1.5 text-sm font-semibold text-[var(--ink)]">
							{cadence.reminder2hEnabled ? <Check className="w-4 h-4 text-[var(--primary)] shrink-0" aria-hidden="true" /> : null}
							<span>За 2 часа до приёма</span>
						</span>
						<span className="block text-xs font-normal text-[var(--ink-muted)] mt-0.5">
							Напоминание со схемой проезда и номером кабинета.
						</span>
					</DenteButton>
				</div>

				<div className="space-y-1.5">
					<span className="text-xs font-medium text-[var(--ink-muted)]">
						Приоритетный канал отправки
					</span>
					<DenteSegmented
						ariaLabel="Приоритетный канал отправки"
						value={cadence.preferredChannel}
						onChange={(val) => {
							if (val === "telegram" || val === "whatsapp" || val === "sms") {
								patchCadence("preferredChannel", val);
							}
						}}
						options={[
							{ value: "telegram", label: "Telegram" },
							{ value: "whatsapp", label: "WhatsApp" },
							{ value: "sms", label: "SMS" },
						]}
					/>
				</div>

				<div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 pt-1">
					<label className="block space-y-1">
						<span className="inline-flex items-center gap-1 text-xs font-medium text-[var(--ink-muted)]">
							<Clock className="w-3.5 h-3.5" aria-hidden="true" />
							<span>Тишина с</span>
						</span>
						<DenteInput
							type="time"
							value={cadence.quietHoursStart}
							onChange={(e) => patchCadence("quietHoursStart", e.target.value)}
							className="max-sm:min-h-[44px]"
						/>
					</label>
					<label className="block space-y-1">
						<span className="inline-flex items-center gap-1 text-xs font-medium text-[var(--ink-muted)]">
							<Clock className="w-3.5 h-3.5" aria-hidden="true" />
							<span>Тишина до</span>
						</span>
						<DenteInput
							type="time"
							value={cadence.quietHoursEnd}
							onChange={(e) => patchCadence("quietHoursEnd", e.target.value)}
							className="max-sm:min-h-[44px]"
						/>
					</label>
					<label className="block space-y-1">
						<span className="text-xs font-medium text-[var(--ink-muted)]">
							Профосмотр (дней)
						</span>
						<DenteInput
							type="number"
							value={String(cadence.recallDaysAfterHygiene)}
							onChange={(e) => {
								const n = Number(e.target.value);
								if (Number.isFinite(n) && n > 0) {
									patchCadence("recallDaysAfterHygiene", Math.trunc(n));
								}
							}}
							className="max-sm:min-h-[44px]"
						/>
					</label>
					<label className="block space-y-1">
						<span className="text-xs font-medium text-[var(--ink-muted)]">
							Контроль после лечения (ч)
						</span>
						<DenteInput
							type="number"
							value={String(cadence.postOpCheckupHours)}
							onChange={(e) => {
								const n = Number(e.target.value);
								if (Number.isFinite(n) && n > 0) {
									patchCadence("postOpCheckupHours", Math.trunc(n));
								}
							}}
							className="max-sm:min-h-[44px]"
						/>
					</label>
				</div>
			</DenteCard>
		</div>
	);
};
