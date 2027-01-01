import {
	Calendar,
	CheckCircle2,
	ClipboardList,
	MapPin,
	Sparkles,
} from "lucide-react";
import React from "react";
import type { WhatsappTemplateType } from "./types";
import { DenteButton, DenteSelect } from "../../ui";

interface WhatsappTemplatePickerProps {
	readonly hasUpcomingAppointment: boolean;
	readonly onApplyTemplate: (type: WhatsappTemplateType) => void;
}

interface TemplateButtonDef {
	readonly type: WhatsappTemplateType;
	readonly title: string;
	readonly subtitle: string;
	readonly icon: React.ReactNode;
}

function isWhatsappTemplateType(value: string): value is WhatsappTemplateType {
	return (
		value === "reminder" ||
		value === "confirmation" ||
		value === "hygiene" ||
		value === "checkup" ||
		value === "xray" ||
		value === "treatment_plan" ||
		value === "route"
	);
}

export function WhatsappTemplatePicker({
	hasUpcomingAppointment,
	onApplyTemplate,
}: WhatsappTemplatePickerProps) {
	const primaryTemplates: TemplateButtonDef[] = [
		{ type: "reminder", title: "Напоминание", subtitle: hasUpcomingAppointment ? "К визиту" : "Плановый приём", icon: <Calendar size={13} className="text-[var(--muted)] shrink-0" /> },
		{ type: "confirmation", title: "Подтверждение", subtitle: "Ответ «Да» или «Нет»", icon: <CheckCircle2 size={13} className="text-[var(--muted)] shrink-0" /> },
		{ type: "treatment_plan", title: "План лечения", subtitle: "Смета готова", icon: <ClipboardList size={13} className="text-[var(--muted)] shrink-0" /> },
		{ type: "route", title: "Маршрут", subtitle: "Схема и парковка", icon: <MapPin size={13} className="text-[var(--muted)] shrink-0" /> },
	];

	const extraTemplates = [
		{ value: "", label: "Другие шаблоны" },
		{ value: "hygiene", label: "Профгигиена (раз в 6 месяцев)" },
		{ value: "checkup", label: "Осмотр после лечения" },
		{ value: "xray", label: "Снимок КТ (диагностика)" },
	];

	return (
		<div className="mb-2.5 space-y-1.5">
			<div className="flex flex-wrap items-center justify-between gap-2">
				<span className="text-xs font-semibold text-[var(--muted)] flex items-center gap-1.5">
					<Sparkles size={13} className="text-[var(--primary-text)] shrink-0" aria-hidden="true" />
					Быстрые шаблоны
				</span>
				<div className="w-44 min-w-0 max-sm:w-full">
					<DenteSelect
						ariaLabel="Другие шаблоны сообщений"
						testId="patient-whatsapp-extra-templates"
						value=""
						onChange={(val) => {
							if (isWhatsappTemplateType(val)) {
								onApplyTemplate(val);
							}
						}}
						options={extraTemplates}
					/>
				</div>
			</div>
			<div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5">
				{primaryTemplates.map((tpl) => (
					<DenteButton
						key={tpl.type}
						type="button"
						variant="secondary"
						size="sm"
						multiline
						onClick={() => onApplyTemplate(tpl.type)}
						className="max-sm:min-h-[44px] h-auto min-w-0 px-2.5 py-1.5 rounded-xl bg-[var(--paper-strong)] hover:bg-[var(--paper-soft)] hover:border-[var(--primary)]/40 text-[var(--ink)] hover:text-[var(--primary-text)] text-xs font-semibold text-left flex-col items-start justify-center gap-0.5"
					>
						<span className="flex items-center gap-1.5 min-w-0">
							{tpl.icon}
							<span className="leading-snug">{tpl.title}</span>
						</span>
						<span className="text-xs text-[var(--muted)] font-normal leading-snug">
							{tpl.subtitle}
						</span>
					</DenteButton>
				))}
			</div>
		</div>
	);
}
