import { AlertTriangle, Columns2, FlaskConical, UserCheck } from "lucide-react";
import type { VisitPatientEntity } from "../VisitViewProps";
import { useModalOrchestratorStore } from "../../../../store/modalOrchestratorStore";
import { DenteButton } from "../../../ui";

export interface VisitHeaderMoreActionsNavItemsProps {
	activePatient: VisitPatientEntity | null | undefined;
	onCloseMenu: () => void;
	setIsQueueCockpitForced: (forced: boolean) => void;
	setSelectedPatientId?: ((id: string | null) => void) | undefined;
	appLogic?: { setSelectedPatientId?: ((id: string | null) => void) | undefined; [key: string]: unknown } | null | undefined;
	setIsEmergencyModalOpen: (open: boolean) => void;
	handleOpenLabOrder: () => void;
	onOpenVisiographComparison?: (() => void) | undefined;
	setIsVisiographComparisonModalOpen?: ((open: boolean) => void) | undefined;
}

export function VisitHeaderMoreActionsNavItems({
	activePatient,
	onCloseMenu,
	setIsQueueCockpitForced,
	setSelectedPatientId,
	appLogic,
	setIsEmergencyModalOpen,
	handleOpenLabOrder,
	onOpenVisiographComparison,
	setIsVisiographComparisonModalOpen,
}: VisitHeaderMoreActionsNavItemsProps) {
	return (
		<>
			<DenteButton
				type="button"
				variant="ghost"
				size="sm"
				multiline
				onClick={() => {
					onCloseMenu();
					setIsQueueCockpitForced(true);
					if (typeof setSelectedPatientId === "function") setSelectedPatientId(null);
					else if (typeof appLogic?.setSelectedPatientId === "function") appLogic.setSelectedPatientId(null);
				}}
				data-testid="visit-more-action-change-patient"
				id="btn-visit-change-patient"
				className="group w-full justify-start text-left px-3 py-2 text-xs font-medium"
				role="menuitem"
				leftIcon={<UserCheck className="w-4 h-4 text-[var(--ink-muted)] group-hover:text-[var(--ink)] shrink-0" aria-hidden="true" />}
			>
				<span className="flex flex-col">
					<span className="font-semibold">Сменить пациента / Очередь</span>
					<span className="text-xs font-normal text-[var(--muted)]">Открыть клинический кокпит смены</span>
				</span>
			</DenteButton>
			<DenteButton
				type="button"
				variant="destructive-ghost"
				size="sm"
				multiline
				onClick={() => {
					onCloseMenu();
					useModalOrchestratorStore.getState().open({ kind: "emergency_rescue" });
				}}
				data-testid="visit-more-action-emergency"
				className="w-full justify-start text-left px-3 py-2 text-xs font-medium"
				role="menuitem"
				leftIcon={<AlertTriangle className="w-4 h-4 text-rose-600 dark:text-rose-400 shrink-0" aria-hidden="true" />}
			>
				<span className="flex flex-col">
					<span className="font-semibold text-rose-700 dark:text-rose-300">Экстренная помощь у кресла</span>
					<span className="text-xs font-normal text-[var(--muted)]">Шпаргалка 112, аптечка первой линии</span>
				</span>
			</DenteButton>
			<DenteButton
				type="button"
				variant="ghost"
				size="sm"
				multiline
				onClick={() => {
					onCloseMenu();
					handleOpenLabOrder();
				}}
				data-testid="visit-more-action-lab-order"
				className="group w-full justify-start text-left px-3 py-2 text-xs font-medium"
				role="menuitem"
				leftIcon={<FlaskConical className="w-4 h-4 text-[var(--ink-muted)] group-hover:text-[var(--ink)] shrink-0" aria-hidden="true" />}
			>
				<span className="flex flex-col">
					<span className="font-semibold">Наряд в зуботехническую лабораторию (ЗТЛ)</span>
					<span className="text-xs font-normal text-[var(--muted)]">Заказ коронок, мостов, вкладок, All-on-4</span>
				</span>
			</DenteButton>
			<DenteButton
				type="button"
				variant="ghost"
				size="sm"
				multiline
				onClick={() => {
					onCloseMenu();
					if (onOpenVisiographComparison) onOpenVisiographComparison();
					else if (setIsVisiographComparisonModalOpen) setIsVisiographComparisonModalOpen(true);
					else if (typeof window !== "undefined") useModalOrchestratorStore.getState().open({ kind: "visiograph_comparison" });
				}}
				data-testid="visit-more-action-compare-visiograph"
				className="group w-full justify-start text-left px-3 py-2 text-xs font-medium"
				role="menuitem"
				leftIcon={<Columns2 className="w-4 h-4 text-[var(--ink-muted)] group-hover:text-[var(--ink)] shrink-0" aria-hidden="true" />}
			>
				<span className="flex flex-col">
					<span className="font-semibold">Сравнить снимки визиографа (До/После)</span>
					<span className="text-[10px] font-normal text-[var(--muted)]">Сплит-контроль эндодонтии и пломбировки каналов</span>
				</span>
			</DenteButton>
		</>
	);
}
