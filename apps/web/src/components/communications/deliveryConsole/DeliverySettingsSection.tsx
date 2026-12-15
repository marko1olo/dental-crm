import React, { useEffect, useState } from "react";
import { DenteCheckbox, DenteDateInput } from "../../ui";
import { minutesToTime, timeToMinutes } from "./constants";
import type { CommunicationSettings } from "./types";

export interface DeliverySettingsSectionProps {
	settings: CommunicationSettings | null;
	busy: boolean;
	saveSettings: (patch: Partial<CommunicationSettings>) => Promise<void>;
}

export function DeliverySettingsSection({
	settings,
	busy,
	saveSettings,
}: DeliverySettingsSectionProps) {
	const [quietStart, setQuietStart] = useState(() =>
		minutesToTime(settings?.quietHoursStartMinute ?? 0),
	);
	const [quietEnd, setQuietEnd] = useState(() =>
		minutesToTime(settings?.quietHoursEndMinute ?? 0),
	);

	useEffect(() => {
		setQuietStart(minutesToTime(settings?.quietHoursStartMinute ?? 0));
	}, [settings?.quietHoursStartMinute]);

	useEffect(() => {
		setQuietEnd(minutesToTime(settings?.quietHoursEndMinute ?? 0));
	}, [settings?.quietHoursEndMinute]);

	return (
		<>
			{/* ── Правила ───────────────────────────────────────────────────── */}
			<h3 className="ops-section-title">Правила рассылки</h3>
			{settings === null ? (
				<p className="ops-empty">Загружаю правила…</p>
			) : (
				<div>
					<p className="ops-hint">
						Часовой пояс: {settings?.timezone ?? ""}. Тихие часы:{" "}
						{minutesToTime(settings?.quietHoursStartMinute ?? 0)} —{" "}
						{minutesToTime(settings?.quietHoursEndMinute ?? 0)}. Сервисные
						сообщения в это время откладываются до утра, рекламные не
						отправляются. Не более {settings?.dailyLimitPerPatient ?? 0}{" "}
						сообщений одному пациенту в сутки.
					</p>

					<div className="ops-toolbar">
						<div className="ops-field w-[150px]">
							<DenteDateInput
								id="quiet-start"
								mode="time"
								label="Тихие часы с"
								value={quietStart}
								onChange={setQuietStart}
								onBlur={(event) => {
									const minutes = timeToMinutes(event.target.value);
									if (
										minutes !== null &&
										minutes !== settings?.quietHoursStartMinute
									) {
										void saveSettings({ quietHoursStartMinute: minutes });
									}
								}}
							/>
						</div>
						<div className="ops-field w-[150px]">
							<DenteDateInput
								id="quiet-end"
								mode="time"
								label="до"
								value={quietEnd}
								onChange={setQuietEnd}
								onBlur={(event) => {
									const minutes = timeToMinutes(event.target.value);
									if (
										minutes !== null &&
										minutes !== settings?.quietHoursEndMinute
									) {
										void saveSettings({ quietHoursEndMinute: minutes });
									}
								}}
							/>
						</div>
					</div>

					<div className="mt-2">
						<DenteCheckbox
							id="reminders-enabled"
							checked={settings?.appointmentReminderEnabled ?? false}
							disabled={busy}
							onCheckedChange={(checked) =>
								void saveSettings({
									appointmentReminderEnabled: checked,
								})
							}
							label={`Напоминать о приёме автоматически за ${(settings?.appointmentReminderLeadHours ?? []).join(", ")} ч`}
						/>
					</div>
					{settings?.appointmentReminderEnabled ? null : (
						<p className="ops-hint">
							Пока выключено. Для включения нужен активный шаблон с назначением
							«Подтверждение приёма» — иначе автоматика не отправит ничего и
							промолчит об этом.
						</p>
					)}
				</div>
			)}
		</>
	);
}
