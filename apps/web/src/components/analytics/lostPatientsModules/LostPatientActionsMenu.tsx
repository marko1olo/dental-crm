import React from "react";
import { Archive, Calendar, MoreHorizontal, Sparkles, UserCheck } from "lucide-react";
import type { LostPatientRow } from "./lostPatientTypes";
import { navigateClinicHash } from "../../../router/hashRouteBus";
import { DenteButton, DentePopover } from "../../ui";

interface LostPatientActionsMenuProps {
	readonly patient: LostPatientRow;
	readonly isOpenMenu: boolean;
	readonly onToggleMenu: () => void;
	readonly onOpenCard: (patientId: string) => void;
	readonly onGenerateOffer: (patient: LostPatientRow) => void;
}

export function LostPatientActionsMenu({
	patient,
	isOpenMenu,
	onToggleMenu,
	onOpenCard,
	onGenerateOffer,
}: LostPatientActionsMenuProps) {
	return (
		<DentePopover
			open={isOpenMenu}
			onOpenChange={(nextOpen) => {
				if (nextOpen !== isOpenMenu) onToggleMenu();
			}}
			align="end"
			side="bottom"
			widthPx={210}
			trigger={
				<DenteButton
					variant="secondary"
					size="sm"
					onClick={onToggleMenu}
					clinicalAutonomy
					className="w-8 px-0"
					title="Дополнительные действия"
					aria-label="Дополнительные действия"
					leftIcon={<MoreHorizontal className="w-4 h-4" />}
				/>
			}
		>
			{(close) => (
				<div className="flex flex-col gap-1 text-xs">
					<DenteButton
						variant="ghost"
						size="sm"
						onClick={() => {
							close();
							onToggleMenu();
							onGenerateOffer(patient);
						}}
						clinicalAutonomy
						className="w-full justify-start"
						leftIcon={<Sparkles className="w-3.5 h-3.5 text-[var(--primary-text)]" />}
					>
						Спецпредложение
					</DenteButton>
					<DenteButton
						variant="ghost"
						size="sm"
						onClick={() => {
							close();
							onToggleMenu();
							onOpenCard(patient.id);
						}}
						clinicalAutonomy
						className="w-full justify-start"
						leftIcon={<UserCheck className="w-3.5 h-3.5 text-[var(--primary-text)]" />}
					>
						Открыть медкарту
					</DenteButton>
					<DenteButton
						variant="ghost"
						size="sm"
						onClick={() => {
							close();
							onToggleMenu();
							navigateClinicHash({
								view: "schedule",
								patientId: patient.id,
								preserveParams: true,
							});
						}}
						clinicalAutonomy
						className="w-full justify-start"
						leftIcon={<Calendar className="w-3.5 h-3.5 text-[var(--primary-text)]" />}
					>
						Записать на приём
					</DenteButton>
					<div className="border-t border-[var(--line)] my-0.5 pt-0.5">
						<DenteButton
							variant="ghost"
							size="sm"
							onClick={() => {
								close();
								onToggleMenu();
							}}
							clinicalAutonomy
							className="w-full justify-start text-[var(--ink-muted)]"
							leftIcon={<Archive className="w-3.5 h-3.5" />}
						>
							В архив оттока
						</DenteButton>
					</div>
				</div>
			)}
		</DentePopover>
	);
}
