import React from "react";
import { DenteButton, DenteInput, DenteSelect, DenteTextarea } from "../../ui";
import { channelLabels, intentLabels } from "./constants";
import { DeliveryTemplateList } from "./DeliveryTemplateList";
import { DeliveryTemplatePreview } from "./DeliveryTemplatePreview";
import { DeliveryTemplateVariables } from "./DeliveryTemplateVariables";
import type { ChannelCode, PreviewResult, TemplateItem, TemplateVariable } from "./types";

export interface DeliveryTemplatesSectionProps {
	templates: TemplateItem[];
	draftTitle: string;
	setDraftTitle: (title: string) => void;
	draftChannel: ChannelCode;
	setDraftChannel: (channel: ChannelCode) => void;
	draftIntent: string;
	setDraftIntent: (intent: string) => void;
	draftBody: string;
	setDraftBody: (body: string) => void;
	editingId: string | null;
	setEditingId: (id: string | null) => void;
	preview: PreviewResult | null;
	previewError: string | null;
	variableCatalog: TemplateVariable[];
	busy: boolean;
	saveTemplate: () => Promise<void>;
	resetDraft: () => void;
	insertTemplateVariable: (key: string) => void;
}

export function DeliveryTemplatesSection({
	templates, draftTitle, setDraftTitle, draftChannel, setDraftChannel,
	draftIntent, setDraftIntent, draftBody, setDraftBody, editingId, setEditingId,
	preview, previewError, variableCatalog, busy, saveTemplate, resetDraft, insertTemplateVariable,
}: DeliveryTemplatesSectionProps) {
	return (
		<>
			<h3 className="ops-section-title">Шаблоны сообщений</h3>
			<DeliveryTemplateList
				templates={templates} setDraftTitle={setDraftTitle} setDraftChannel={setDraftChannel}
				setDraftIntent={setDraftIntent} setDraftBody={setDraftBody} setEditingId={setEditingId}
			/>
			<div className="ops-editor">
				<div className="ops-toolbar">
					<div className="ops-field ops-field--grow min-w-[200px]">
						<DenteInput
							id="template-title"
							label="Название"
							type="text"
							value={draftTitle}
							onChange={(e) => setDraftTitle(e.target.value)}
							placeholder="Напоминание о приёме"
						/>
					</div>
					<div className="ops-field min-w-[140px]">
						<DenteSelect
							id="template-channel"
							label="Канал"
							value={draftChannel}
							options={(["sms", "email", "whatsapp", "telegram"] as const).map((code) => ({
								value: code,
								label: channelLabels[code] ?? code,
							}))}
							onChange={(val) => {
								if (val === "sms" || val === "email" || val === "whatsapp" || val === "telegram") {
									setDraftChannel(val);
								}
							}}
						/>
					</div>
					<div className="ops-field min-w-[200px]">
						<DenteSelect
							id="template-intent"
							label="Назначение"
							value={draftIntent}
							options={Object.entries(intentLabels).map(([code, label]) => ({
								value: code,
								label,
							}))}
							onChange={setDraftIntent}
						/>
					</div>
				</div>
				<div className="mb-3">
					<DenteTextarea
						id="template-body"
						label="Текст"
						rows={4}
						value={draftBody}
						onChange={(e) => setDraftBody(e.target.value)}
						placeholder="{patient}, напоминаем: приём {date} в {time}."
					/>
				</div>
				<DeliveryTemplateVariables variableCatalog={variableCatalog} insertTemplateVariable={insertTemplateVariable} />
				<DeliveryTemplatePreview preview={preview} previewError={previewError} />
				<DenteButton
					variant="secondary"
					type="button"
					loading={busy}
					disabled={busy}
					clinicalAutonomy={false}
					onClick={() => void saveTemplate()}
				>
					{editingId ? "Сохранить изменения" : "Создать шаблон"}
				</DenteButton>
				{editingId ? (
					<DenteButton variant="secondary" type="button" onClick={resetDraft}>
						Отменить правку
					</DenteButton>
				) : null}
			</div>
		</>
	);
}
