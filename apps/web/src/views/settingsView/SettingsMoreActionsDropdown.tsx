/**
 * @file apps/web/src/views/settingsView/SettingsMoreActionsDropdown.tsx
 * @description Dropdown menu for onboarding wizard and interactive tour triggers.
 */

import React, { useState } from "react";
import { ClipboardCheck, GraduationCap, MoreHorizontal } from "lucide-react";
import { DenteButton } from "../../components/ui/DenteButton";
import { startDoctorTour } from "../../components/workspace/DoctorClinicalTrainingTour";
import type { SettingsStaffUser } from "./types.js";

export interface SettingsMoreActionsDropdownProps {
	reopenOnboarding?: (() => void) | undefined;
	activeStaffUser?: SettingsStaffUser | null | undefined;
}

export function SettingsMoreActionsDropdown({
	reopenOnboarding,
	activeStaffUser,
}: SettingsMoreActionsDropdownProps) {
	const [isOpen, setIsOpen] = useState(false);

	const handleStartTour = () => {
		setIsOpen(false);
		const trackId =
			activeStaffUser?.role === "admin" ||
			activeStaffUser?.role === "receptionist" ||
			activeStaffUser?.role === "director" ||
			activeStaffUser?.role === "owner"
				? "reception_admin"
				: "solo_doctor";
		startDoctorTour(trackId);
	};

	return (
		<div className="settings-heading-actions relative">
			<DenteButton
				variant="secondary"
				size="md"
				className="w-9 max-md:w-11 px-0 shrink-0"
				onClick={() => setIsOpen((prev) => !prev)}
				aria-expanded={isOpen}
				aria-label="Дополнительные действия"
				title="Дополнительные действия"
				data-testid="btn-settings-more-actions"
			>
				<MoreHorizontal
					size={16}
					className="w-4 h-4 text-[var(--ink-muted)] hover:text-[var(--ink)] transition-colors"
				/>
			</DenteButton>
			{isOpen && (
				<div
					className="absolute right-0 top-full mt-1.5 w-60 py-1.5 px-1.5 bg-[var(--paper)] border border-[var(--line)] rounded-xl shadow-xl z-50 flex flex-col gap-1 text-left animate-in fade-in zoom-in-95 duration-100"
					role="menu"
				>
					<DenteButton
						variant="ghost"
						size="md"
						fullWidth
						className="justify-start text-xs font-medium"
						onClick={() => {
							setIsOpen(false);
							reopenOnboarding?.();
						}}
						role="menuitem"
						data-testid="btn-reopen-onboarding-menuitem"
						leftIcon={<ClipboardCheck size={16} className="w-4 h-4 text-[var(--primary)] shrink-0" />}
					>
						Мастер первого запуска
					</DenteButton>
					<DenteButton
						variant="ghost"
						size="md"
						fullWidth
						className="justify-start text-xs font-medium"
						onClick={handleStartTour}
						role="menuitem"
						data-testid="btn-start-interactive-tour-menuitem"
						leftIcon={<GraduationCap size={16} className="w-4 h-4 text-[var(--primary)] shrink-0" />}
					>
						Интерактивный тур обучения
					</DenteButton>
				</div>
			)}
		</div>
	);
}
