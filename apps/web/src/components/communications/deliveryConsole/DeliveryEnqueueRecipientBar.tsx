import React from "react";
import { DenteInput, DenteSelect } from "../../ui";
import { intentLabels } from "./constants";
import type { TemplateItem } from "./types";

export interface DeliveryEnqueueRecipientBarProps {
	enqueueChannel: "sms" | "email" | "whatsapp" | "telegram";
	enqueueRecipient: string;
	setEnqueueRecipient: (val: string) => void;
	enqueueSubject: string;
	setEnqueueSubject: (val: string) => void;
	enqueueTemplateId: string;
	setEnqueueTemplateId: (val: string) => void;
	setEnqueueBody: (val: string) => void;
	enqueueTemplates: TemplateItem[];
}

export function DeliveryEnqueueRecipientBar({
	enqueueChannel,
	enqueueRecipient,
	setEnqueueRecipient,
	enqueueSubject,
	setEnqueueSubject,
	enqueueTemplateId,
	setEnqueueTemplateId,
	setEnqueueBody,
	enqueueTemplates,
}: DeliveryEnqueueRecipientBarProps) {
	return (
		<div className="ops-toolbar">
			<div className="ops-field ops-field--grow min-w-[200px]">
				<DenteInput
					id="enqueue-recipient"
					data-testid="outbox-enqueue-recipient"
					label={enqueueChannel === "email" ? "Адрес почты" : "Телефон или идентификатор"}
					type={enqueueChannel === "email" ? "email" : "text"}
					value={enqueueRecipient}
					onChange={(event) => setEnqueueRecipient(event.target.value)}
					placeholder={
						enqueueChannel === "email"
							? "patient@example.com"
							: enqueueChannel === "telegram"
								? "chat_id или @username"
								: "+79001234567"
					}
					autoComplete="off"
				/>
			</div>

			{enqueueChannel === "email" ? (
				<div className="ops-field ops-field--grow min-w-[180px]">
					<DenteInput
						id="enqueue-subject"
						data-testid="outbox-enqueue-subject"
						label="Тема письма"
						type="text"
						value={enqueueSubject}
						onChange={(event) => setEnqueueSubject(event.target.value)}
						placeholder="Сообщение из клиники"
					/>
				</div>
			) : null}

			<div className="ops-field ops-field--grow min-w-[200px]">
				<DenteSelect
					id="enqueue-template"
					testId="outbox-enqueue-template"
					label="Шаблон (необязательно)"
					value={enqueueTemplateId}
					placeholder="Без шаблона — свой текст"
					options={[
						{ value: "", label: "Без шаблона — свой текст" },
						...(enqueueTemplates || []).map((t) => ({
							value: t.id,
							label: `${t.title}${intentLabels[t.intent] ? ` · ${intentLabels[t.intent]}` : ""}`,
						})),
					]}
					onChange={(next) => {
						setEnqueueTemplateId(next);
						if (next) setEnqueueBody("");
					}}
				/>
			</div>
		</div>
	);
}
