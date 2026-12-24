import React from "react";
import { formatInClinicTz, resolveClinicTimeZone } from "@dental/shared/time/clinicTime";
import { useAppStore } from "../../../store/appStore";
import type { ChannelCode, GatewayStatus } from "./types";

export function DeliveryAutomaticSendingAlert({
	gateways,
	configuredChannels,
}: {
	gateways: GatewayStatus | null;
	configuredChannels: ChannelCode[];
}) {
	const clinicTimezone = useAppStore(
		(s) => s.clinicProfileDraft?.timezone ?? s.dashboard?.clinicSettings?.profile?.timezone,
	);
	const resolvedClinicTz = resolveClinicTimeZone(clinicTimezone);

	if (!gateways || configuredChannels.length === 0 || gateways?.automaticSending?.enabled || (gateways?.automaticSending?.waiting ?? 0) <= 0) {
		return null;
	}

	const waitingCount = gateways?.automaticSending?.waiting ?? 0;
	const oldestRaw = gateways?.automaticSending?.oldestWaitingAt;
	const oldestParsed = oldestRaw ? new Date(oldestRaw) : null;
	const oldestTime =
		oldestParsed && !Number.isNaN(oldestParsed.getTime())
			? `, самое раннее с ${formatInClinicTz(oldestParsed, resolvedClinicTz, "DD.MM.YYYY HH:mm")}`
			: "";

	return (
		<div className="ops-notice ops-notice--error" role="alert">
			<strong>Сообщения не отправляются: ждут в очереди {waitingCount}{oldestTime}.</strong>
			<p>
				Автоматическая отправка выключена на сервере. Разослать накопившееся прямо сейчас можно кнопкой «Отправить из очереди» выше; чтобы сообщения уходили сами, тот, кто устанавливал программу, включает переменную {gateways?.automaticSending?.enableWith ?? ""}.
			</p>
		</div>
	);
}
