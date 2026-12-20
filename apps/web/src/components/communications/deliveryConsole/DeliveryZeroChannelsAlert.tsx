import React from "react";
import { openSettingsSection } from "../../settings/settingsDeepLink";
import { DenteButton } from "../../ui";

export function DeliveryZeroChannelsAlert() {
	return (
		<div
			className="rounded-2xl border border-[var(--bad-line,var(--line))] bg-[var(--bad-soft,var(--paper-soft))] p-4 space-y-2 text-sm text-[var(--ink)]"
			role="alert"
		>
			<strong className="block font-semibold text-[var(--bad-fg,var(--ink))]">
				Новые сообщения сейчас не уйдут: ни один канал связи не подключён.
			</strong>
			<p className="m-0 text-xs text-[var(--ink)] leading-relaxed">
				Telegram и WhatsApp клиника подключает сама — в настройках. SMS и электронная почта настраиваются администратором в параметрах клиники.
			</p>
			<DenteButton
				type="button"
				variant="secondary"
				size="sm"
				onClick={() => {
					openSettingsSection("integrations");
				}}
			>
				Подключить канал связи
			</DenteButton>
		</div>
	);
}
