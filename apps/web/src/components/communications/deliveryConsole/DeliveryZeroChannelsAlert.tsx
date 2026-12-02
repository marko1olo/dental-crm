import React from "react";
import { DenteButton } from "../../ui";

export function DeliveryZeroChannelsAlert() {
	return (
		<div className="ops-notice ops-notice--error ops-channels-empty" role="alert">
			<strong>Новые сообщения сейчас не уйдут: ни один канал связи не подключён.</strong>
			<p>
				Телеграм и WhatsApp клиника подключает сама — в настройках. SMS и электронную почту подключает тот, кто устанавливал программу: для них нужны ключи доступа на сервере клиники.
			</p>
			<DenteButton
				type="button"
				variant="secondary"
				size="sm"
				onClick={() => {
					window.location.hash = "settings/telegram";
				}}
			>
				Подключить Телеграм или WhatsApp
			</DenteButton>
		</div>
	);
}
