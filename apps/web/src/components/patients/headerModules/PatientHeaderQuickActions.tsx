import { Calendar, MoreHorizontal, Stethoscope } from "lucide-react";
import React, { useEffect, useRef, useState } from "react";
import { DenteButton } from "../../ui";
import { PatientHeaderActionsMenu } from "./PatientHeaderActionsMenu";
import type { PatientHeaderQuickActionsProps } from "./patientHeaderTypes";
import { usePatientQuickActions } from "./usePatientQuickActions";

export type { PatientHeaderQuickActionsProps } from "./patientHeaderTypes";

export const PatientHeaderQuickActions: React.FC<PatientHeaderQuickActionsProps> = (props) => {
	const { resolvedPatient, fullName, phone, clinicLegalName, onOpenAnamnesis, onEditPatient, onOpenFamilyWallet, isActiveVisit, nextAppointment } = props;
	const [isMenuOpen, setIsMenuOpen] = useState(false);
	const menuRef = useRef<HTMLDivElement>(null);
	const { handleOpenVisit, handleBookAppointment } = usePatientQuickActions({ resolvedPatient, fullName });

	useEffect(() => {
		if (!isMenuOpen) return;
		const handleClick = (e: MouseEvent) => {
			if (menuRef.current && e.target instanceof Node && !menuRef.current.contains(e.target)) setIsMenuOpen(false);
		};
		document.addEventListener("mousedown", handleClick);
		return () => document.removeEventListener("mousedown", handleClick);
	}, [isMenuOpen]);

	const isAwaiting = Boolean(isActiveVisit || (nextAppointment?.startsAt && (nextAppointment.status === "arrived" || nextAppointment.status === "in_treatment" || nextAppointment.status === "confirmed")));

	const renderAction = (
		isPrimary: boolean,
		onClick: () => void,
		Icon: React.ComponentType<{ size?: number; className?: string }>,
		label: string,
		testId: string,
		title: string,
	) => (
		<DenteButton
			type="button"
			variant={isPrimary ? "primary" : "secondary"}
			onClick={onClick}
			data-testid={testId}
			title={title}
			className="px-3 text-xs gap-1.5 whitespace-nowrap"
			leftIcon={<Icon size={15} className={isPrimary ? "shrink-0" : "text-[var(--primary-text)] shrink-0"} />}
		>
			<span>{label}</span>
		</DenteButton>
	);

	return (
		<div className="flex items-center gap-2 shrink-0">
			{isAwaiting ? (
				<>
					{renderAction(true, handleOpenVisit, Stethoscope, "Начать приём", "header-open-visit-btn", "Открыть приём")}
					{renderAction(false, handleBookAppointment, Calendar, "Записать", "header-book-appointment-btn", "Записать в расписание")}
				</>
			) : (
				<>
					{renderAction(true, handleBookAppointment, Calendar, "Записать на приём", "header-book-appointment-btn", "Записать на приём")}
					{renderAction(false, handleOpenVisit, Stethoscope, "Начать приём", "header-open-visit-btn", "Открыть амбулаторный приём")}
				</>
			)}

			<div className="relative" ref={menuRef}>
				<DenteButton
					type="button"
					variant="secondary"
					onClick={() => setIsMenuOpen((p) => !p)}
					className="w-9 h-9 p-0"
					title="Дополнительные действия"
					aria-label="Дополнительные действия"
					aria-expanded={isMenuOpen}
					aria-haspopup="true"
					data-testid="header-actions-menu-btn"
					leftIcon={<MoreHorizontal className="w-4 h-4 shrink-0 text-current" />}
				/>
				{isMenuOpen && (
					<PatientHeaderActionsMenu resolvedPatient={resolvedPatient} fullName={fullName} phone={phone} clinicLegalName={clinicLegalName} onOpenAnamnesis={onOpenAnamnesis} onEditPatient={onEditPatient} onOpenFamilyWallet={onOpenFamilyWallet} onClose={() => setIsMenuOpen(false)} />
				)}
			</div>
		</div>
	);
};
