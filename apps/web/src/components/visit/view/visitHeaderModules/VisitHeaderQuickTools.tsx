import React from "react";
import { FlaskConical, Sparkles, UserCheck } from "lucide-react";
import type { VisitPatientEntity } from "../VisitViewProps";
import { emitClinicEvent } from "../../../../lib/clinicEventBus";
import { DenteButton } from "../../../ui";

export interface VisitHeaderQuickToolsProps {
	activePatient: VisitPatientEntity | null | undefined;
	handleOpenLabOrder: () => void;
	setIsQueueCockpitForced: (forced: boolean) => void;
	setSelectedPatientId?: ((id: string | null) => void) | undefined;
	appLogic?: { setSelectedPatientId?: ((id: string | null) => void) | undefined; [key: string]: unknown } | null | undefined;
}

export function VisitHeaderQuickTools({
	activePatient,
	handleOpenLabOrder,
	setIsQueueCockpitForced,
	setSelectedPatientId,
	appLogic,
}: VisitHeaderQuickToolsProps) {
	const onOpenQueue = () => {
		setIsQueueCockpitForced(true);
		if (typeof setSelectedPatientId === "function") setSelectedPatientId(null);
		else if (typeof appLogic?.setSelectedPatientId === "function") appLogic.setSelectedPatientId(null);
	};

	return (
		<div
			className="inline-flex items-center rounded-xl border border-[var(--line)] bg-[var(--paper)] h-9 min-h-[36px] divide-x divide-[var(--line)] overflow-hidden shadow-xs shrink-0"
			role="group"
			aria-label="Быстрые клинические инструменты"
		>
			<DenteButton
				type="button"
				variant="ghost"
				size="sm"
				onClick={handleOpenLabOrder}
				data-testid="btn-visit-lab-order-fast"
				className="h-9 min-h-[36px] px-2.5 rounded-none text-xs font-semibold text-[var(--ink)] whitespace-nowrap"
				title="Оформить заказ-наряд в зуботехническую лабораторию (ЗТЛ)"
				aria-label="Наряд в ЗТЛ"
				leftIcon={<FlaskConical className="w-4 h-4 text-[var(--ink-muted)] shrink-0" aria-hidden="true" />}
			>
				<span className="hidden 2xl:inline">Наряд ЗТЛ</span>
				<span className="2xl:hidden">ЗТЛ</span>
			</DenteButton>

			<DenteButton
				type="button"
				variant="ghost"
				size="sm"
				onClick={() => emitClinicEvent("copilot:open", { patientId: activePatient?.id })}
				id="btn-visit-ai-agent-cockpit"
				data-testid="btn-visit-ai-agent-cockpit"
				className="h-9 min-h-[36px] px-2.5 rounded-none text-xs font-semibold text-[var(--ink)] whitespace-nowrap"
				title="Открыть клинический ассистент у кресла"
				aria-label="Ассистент у кресла"
				leftIcon={<Sparkles className="w-4 h-4 text-[var(--ink-muted)] shrink-0" aria-hidden="true" />}
			>
				<span>Ассистент</span>
			</DenteButton>

			<DenteButton
				type="button"
				variant="ghost"
				size="sm"
				onClick={onOpenQueue}
				id="btn-visit-switch-to-queue"
				data-testid="btn-visit-switch-to-queue"
				className="h-9 min-h-[36px] px-2.5 rounded-none text-xs font-semibold text-[var(--ink)] !hidden md:!inline-flex whitespace-nowrap"
				title="Открыть очередь смены и список пациентов"
				aria-label="Очередь смены"
				leftIcon={<UserCheck className="w-4 h-4 text-[var(--ink-muted)] shrink-0" aria-hidden="true" />}
			>
				<span className="hidden 2xl:inline">Очередь смены</span>
				<span className="2xl:hidden">Очередь</span>
			</DenteButton>
		</div>
	);
}
