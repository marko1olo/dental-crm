import {
	Calendar,
	CheckCircle2,
	ClipboardList,
	MapPin,
	Scan,
	Sparkles,
	Stethoscope,
} from "lucide-react";
import React from "react";
import type { WhatsappTemplateType } from "./types";
import { DenteButton } from "../../ui";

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

export function WhatsappTemplatePicker({
	hasUpcomingAppointment,
	onApplyTemplate,
}: WhatsappTemplatePickerProps) {
	const templates: TemplateButtonDef[] = [
		{ type: "reminder", title: "Напоминание", subtitle: hasUpcomingAppointment ? "К визиту" : "Плановый приём", icon: <Calendar size={13} className="text-[var(--muted)] shrink-0" /> },
		{ type: "confirmation", title: "Подтверждение", subtitle: "Ответ «Да» или «Нет»", icon: <CheckCircle2 size={13} className="text-[var(--muted)] shrink-0" /> },
		{ type: "hygiene", title: "Профгигиена", subtitle: "Раз в 6 месяцев", icon: <Sparkles size={13} className="text-[var(--muted)] shrink-0" /> },
		{ type: "checkup", title: "Осмотр", subtitle: "После лечения", icon: <Stethoscope size={13} className="text-[var(--muted)] shrink-0" /> },
		{ type: "xray", title: "Снимок КТ", subtitle: "Диагностика", icon: <Scan size={13} className="text-[var(--muted)] shrink-0" /> },
		{ type: "treatment_plan", title: "План лечения", subtitle: "Сметы готовы", icon: <ClipboardList size={13} className="text-[var(--muted)] shrink-0" /> },
		{ type: "route", title: "Маршрут", subtitle: "Схема и парковка", icon: <MapPin size={13} className="text-[var(--muted)] shrink-0" /> },
	];

	return (
		<div className="mb-3 space-y-1.5">
			<span className="text-xs font-semibold text-[var(--muted)] flex items-center gap-1.5">
				<Sparkles size={13} className="text-[var(--primary-text)] shrink-0" />
				Быстрые шаблоны:
			</span>
			<div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5">
				{templates.map((tpl, idx) => {
					const isOrphanLast = templates.length % 2 === 1 && idx === templates.length - 1;
					return (
					<DenteButton
						key={tpl.type}
						type="button"
						variant="secondary"
						size="md"
						multiline
						onClick={() => onApplyTemplate(tpl.type)}
						className={`max-sm:min-h-[44px] h-auto min-w-0 px-3 py-1.5 rounded-xl bg-[var(--paper-strong)] hover:bg-[var(--paper-soft)] hover:border-[var(--primary)]/40 text-[var(--ink)] hover:text-[var(--primary-text)] text-xs font-semibold text-left flex-col items-start justify-center gap-0.5 ${isOrphanLast ? "sm:col-span-2" : ""}`}
					>
						<span className="flex items-center gap-1.5 min-w-0">
							{tpl.icon}
							<span className="leading-snug">{tpl.title}</span>
						</span>
						<span className="text-xs text-[var(--muted)] font-normal leading-snug">
							{tpl.subtitle}
						</span>
					</DenteButton>
					);
				})}
			</div>
		</div>
	);
}
