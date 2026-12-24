import { Search } from "lucide-react";
import React, { useState } from "react";
import { searchCommunicationPatientsApi } from "../../../services/communicationsApi";
import { clientLogger } from "../../../services/logging/clientLogger";
import { showToast } from "../../GlobalToast";
import { DenteButton, DenteInput, DenteSelect } from "../../ui";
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
	const [patientQuery, setPatientQuery] = useState("");
	const [searchingPatients, setSearchingPatients] = useState(false);
	const [foundPatients, setFoundPatients] = useState<
		readonly { readonly id: string; readonly fullName: string; readonly phone?: string | null | undefined }[]
	>([]);

	const handleSearchPatients = async () => {
		const trimmed = patientQuery.trim();
		if (trimmed.length < 2) {
			showToast("Введите минимум 2 символа фамилии или телефона пациента", "info");
			return;
		}
		setSearchingPatients(true);
		try {
			const matches = await searchCommunicationPatientsApi(trimmed);
			setFoundPatients(matches.slice(0, 6));
			if (matches.length === 0) {
				showToast("Пациенты по запросу не найдены", "info");
			}
		} catch (err: unknown) {
			clientLogger.warn("[DeliveryEnqueueRecipientBar] Patient search failed", err);
			showToast(
				err instanceof Error
					? err.message
					: "Не удалось найти пациента. Проверьте связь и повторите.",
				"error",
			);
		} finally {
			setSearchingPatients(false);
		}
	};

	return (
		<div className="space-y-2.5">
			<div className="ops-toolbar">
				<div className="ops-field ops-field--grow min-w-[200px]">
					<DenteInput
						id="enqueue-patient-search"
						data-testid="outbox-patient-search-input"
						label="Подобрать пациента из базы"
						type="text"
						value={patientQuery}
						onChange={(e) => setPatientQuery(e.target.value)}
						placeholder="Фамилия или телефон"
					/>
				</div>
				<DenteButton
					type="button"
					variant="secondary"
					size="sm"
					loading={searchingPatients}
					onClick={() => void handleSearchPatients()}
					data-testid="outbox-patient-search-btn"
					className="self-end"
					leftIcon={<Search className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />}
				>
					Найти пациента
				</DenteButton>
			</div>

			{foundPatients.length > 0 ? (
				<div className="flex flex-wrap gap-1.5" data-testid="outbox-patient-search-results">
					{foundPatients.map((p) => (
						<DenteButton
							key={p.id}
							type="button"
							variant="secondary"
							size="sm"
							onClick={() => {
								if (p.phone) setEnqueueRecipient(p.phone);
								setFoundPatients([]);
								setPatientQuery(p.fullName);
							}}
						>
							{p.fullName}{p.phone ? ` · ${p.phone}` : ""}
						</DenteButton>
					))}
				</div>
			) : null}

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
		</div>
	);
}
