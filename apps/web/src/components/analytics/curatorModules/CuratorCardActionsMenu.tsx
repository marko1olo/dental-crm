import React from "react";
import type { CuratorPatientQueueItem } from "@dental/shared";
import { MoreVertical, Phone, UserPlus } from "lucide-react";
import { DenteButton, DentePopover } from "../../ui";

export interface CuratorCardActionsMenuProps {
	readonly item: CuratorPatientQueueItem;
	readonly isOpenMenu: boolean;
	readonly isSoloDoctor?: boolean | undefined;
	readonly onToggleMenu: () => void;
	readonly onCloseMenu: () => void;
	readonly onOpenPatientCard?: ((patientId: string) => void) | undefined;
	readonly onAssignCurator: (target: {
		patientId: string;
		patientName: string;
		planId: string;
		planTitle: string;
		currentCuratorId?: string | null | undefined;
	}) => void;
}

export const CuratorCardActionsMenu: React.FC<CuratorCardActionsMenuProps> = ({
	item,
	isOpenMenu,
	isSoloDoctor = false,
	onToggleMenu,
	onCloseMenu,
	onOpenPatientCard,
	onAssignCurator,
}) => {
	return (
		<DentePopover
			open={isOpenMenu}
			onOpenChange={(nextOpen) => {
				if (nextOpen !== isOpenMenu) {
					if (nextOpen) onToggleMenu();
					else onCloseMenu();
				}
			}}
			align="end"
			side="top"
			widthPx={200}
			trigger={
				<DenteButton
					variant="secondary"
					size="sm"
					onClick={onToggleMenu}
					clinicalAutonomy
					className="w-11 min-w-[44px] px-0"
					title="Дополнительные действия"
					aria-label="Дополнительные действия"
					leftIcon={<MoreVertical className="w-4 h-4" />}
				/>
			}
		>
			{(close) => (
				<div className="flex flex-col gap-1">
					{item.patientPhone && (
						<a
							href={`tel:${item.patientPhone}`}
							className="flex items-center gap-2 px-3 py-2 text-xs font-medium text-[var(--ink)] hover:bg-[var(--paper-soft)] rounded-lg min-h-[44px]"
							onClick={() => {
								close();
								onCloseMenu();
							}}
						>
							<Phone className="w-4 h-4 text-[var(--primary)]" />
							<span>Позвонить</span>
						</a>
					)}
					{!isSoloDoctor ? (
						<DenteButton
							variant="ghost"
							size="sm"
							onClick={() => {
								close();
								onCloseMenu();
								onAssignCurator({
									patientId: item.patientId,
									patientName: item.patientFullName,
									planId: item.treatmentPlanId,
									planTitle: item.treatmentPlanTitle,
									currentCuratorId: item.curatorId,
								});
							}}
							clinicalAutonomy
							className="w-full justify-start min-h-[44px]"
							leftIcon={<UserPlus className="w-4 h-4 text-[var(--primary)]" />}
						>
							Сменить куратора
						</DenteButton>
					) : null}
					{onOpenPatientCard && (
						<DenteButton
							variant="ghost"
							size="sm"
							onClick={() => {
								close();
								onCloseMenu();
								onOpenPatientCard(item.patientId);
							}}
							clinicalAutonomy
							className="w-full justify-start min-h-[44px]"
						>
							Карта пациента
						</DenteButton>
					)}
				</div>
			)}
		</DentePopover>
	);
};
