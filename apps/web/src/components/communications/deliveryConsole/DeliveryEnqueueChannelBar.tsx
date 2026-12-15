import React from "react";
import { DenteSelect } from "../../ui";
import { channelLabels, intentLabels } from "./constants";

export interface DeliveryEnqueueChannelBarProps {
	enqueueChannel: "sms" | "email" | "whatsapp" | "telegram";
	setEnqueueChannel: (channel: "sms" | "email" | "whatsapp" | "telegram") => void;
	enqueueIntent: string;
	setEnqueueIntent: (intent: string) => void;
	enqueueScope: "service" | "marketing";
	setEnqueueScope: (scope: "service" | "marketing") => void;
	setEnqueueTemplateId: (id: string) => void;
}

export function DeliveryEnqueueChannelBar({
	enqueueChannel,
	setEnqueueChannel,
	enqueueIntent,
	setEnqueueIntent,
	enqueueScope,
	setEnqueueScope,
	setEnqueueTemplateId,
}: DeliveryEnqueueChannelBarProps) {
	return (
		<div className="ops-toolbar">
			<div className="ops-field min-w-[140px]">
				<DenteSelect
					id="enqueue-channel"
					testId="outbox-enqueue-channel"
					label="Канал"
					value={enqueueChannel}
					options={(["sms", "email", "whatsapp", "telegram"] as const).map((code) => ({
						value: code,
						label: channelLabels[code] ?? code,
					}))}
					onChange={(val) => {
						if (val === "sms" || val === "email" || val === "whatsapp" || val === "telegram") {
							setEnqueueChannel(val);
							setEnqueueTemplateId("");
						}
					}}
				/>
			</div>

			<div className="ops-field ops-field--grow min-w-[200px]">
				<DenteSelect
					id="enqueue-intent"
					testId="outbox-enqueue-intent"
					label="Назначение"
					value={enqueueIntent}
					options={Object.entries(intentLabels).map(([code, label]) => ({
						value: code,
						label,
					}))}
					onChange={setEnqueueIntent}
				/>
			</div>

			<div className="ops-field min-w-[150px]">
				<DenteSelect
					id="enqueue-scope"
					testId="outbox-enqueue-scope"
					label="Тип"
					value={enqueueScope}
					options={[
						{ value: "service", label: "Сервисное" },
						{ value: "marketing", label: "Рекламное" },
					]}
					onChange={(val) => setEnqueueScope(val === "marketing" ? "marketing" : "service")}
				/>
			</div>
		</div>
	);
}
