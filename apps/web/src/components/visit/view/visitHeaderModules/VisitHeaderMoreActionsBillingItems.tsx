import { CheckCircle2, Clock, Lock, Pill, Tablet } from "lucide-react";
import type { VisitPatientEntity } from "../VisitViewProps";
import { useModalOrchestratorStore } from "../../../../store/modalOrchestratorStore";
import { DenteButton } from "../../../ui";

export interface VisitHeaderMoreActionsBillingItemsProps {
	activePatient: VisitPatientEntity | null | undefined;
	onCloseMenu: () => void;
	setIsDoctorShiftModalOpen: (open: boolean) => void;
	setIsPriceValidatorModalOpen: (open: boolean) => void;
	setIsStagePaymentModalOpen: (open: boolean) => void;
	setIsPrescriptionModalOpen?: ((open: boolean) => void) | undefined;
}

export function VisitHeaderMoreActionsBillingItems({
	activePatient,
	onCloseMenu,
	setIsDoctorShiftModalOpen,
	setIsPriceValidatorModalOpen,
	setIsStagePaymentModalOpen,
	setIsPrescriptionModalOpen,
}: VisitHeaderMoreActionsBillingItemsProps) {
	return (
		<>
			<DenteButton
				type="button"
				variant="ghost"
				size="sm"
				onClick={() => {
					onCloseMenu();
					setIsDoctorShiftModalOpen(true);
				}}
				data-testid="visit-more-action-doctor-shift"
				className="group w-full h-auto justify-start text-left px-3 py-2 text-xs font-medium"
				role="menuitem"
				leftIcon={<Clock className="w-4 h-4 text-[var(--ink-muted)] group-hover:text-[var(--ink)] shrink-0" aria-hidden="true" />}
			>
				<span className="font-semibold">Смена врача</span>
			</DenteButton>
			<DenteButton
				type="button"
				variant="ghost"
				size="sm"
				onClick={() => {
					onCloseMenu();
					setIsPriceValidatorModalOpen(true);
				}}
				data-testid="visit-more-action-price-lock"
				className="group w-full h-auto justify-start text-left px-3 py-2 text-xs font-medium"
				role="menuitem"
				leftIcon={<Lock className="w-4 h-4 text-[var(--ink-muted)] group-hover:text-[var(--ink)] shrink-0" aria-hidden="true" />}
			>
				<span className="font-semibold">Контроль цен</span>
			</DenteButton>
			<DenteButton
				type="button"
				variant="ghost"
				size="sm"
				onClick={() => {
					onCloseMenu();
					setIsStagePaymentModalOpen(true);
				}}
				data-testid="visit-more-action-stage-payment"
				className="group w-full h-auto justify-start text-left px-3 py-2 text-xs font-medium"
				role="menuitem"
				leftIcon={<CheckCircle2 className="w-4 h-4 text-[var(--ink-muted)] group-hover:text-[var(--ink)] shrink-0" aria-hidden="true" />}
			>
				<span className="font-semibold">Поэтапная оплата</span>
			</DenteButton>
			<DenteButton
				type="button"
				variant="ghost"
				size="sm"
				multiline
				onClick={() => {
					onCloseMenu();
					useModalOrchestratorStore.getState().open({
						kind: "treatment_plan_presenter",
						...(activePatient?.id ? { patientId: activePatient.id } : {}),
					});
				}}
				data-testid="visit-more-action-treatment-presenter"
				className="group w-full justify-start text-left px-3 py-2 text-xs font-medium"
				role="menuitem"
				leftIcon={<Tablet className="w-4 h-4 text-[var(--ink-muted)] group-hover:text-[var(--ink)] shrink-0" aria-hidden="true" />}
			>
				<span className="flex flex-col">
					<span className="font-semibold">Презентация планов лечения</span>
					<span className="text-xs font-normal text-[var(--muted)]">Студия у кресла: 3 тарифа, одонтограмма, смета</span>
				</span>
			</DenteButton>
			<DenteButton
				type="button"
				variant="ghost"
				size="sm"
				multiline
				onClick={() => {
					onCloseMenu();
					setIsPrescriptionModalOpen?.(true);
				}}
				data-testid="visit-more-action-prescription"
				className="group w-full justify-start text-left px-3 py-2 text-xs font-medium"
				role="menuitem"
				leftIcon={<Pill className="w-4 h-4 text-[var(--ink-muted)] group-hover:text-[var(--ink)] shrink-0" aria-hidden="true" />}
			>
				<span className="flex flex-col">
					<span className="font-semibold">Выписать рецепт</span>
					<span className="text-[10px] font-normal text-[var(--muted)]">Рецептурные бланки, антибиотики, НПВС</span>
				</span>
			</DenteButton>
		</>
	);
}
