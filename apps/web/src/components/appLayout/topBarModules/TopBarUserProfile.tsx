/**
 * TopBarUserProfile — Профиль пользователя, роль и системные действия (Мандат 8b, <= 120 строк).
 */

import React, { useState } from "react";
import { ChevronDown, User } from "lucide-react";
import { DenteButton, DentePopover } from "../../ui";
import { useTranslation } from "../../../i18n";
import { UserProfileMenuItems } from "./UserProfileMenuItems";
import type { StaffRole } from "@dental/shared";

export interface TopBarUserProfileProps {
	selectedWorkspaceRole: StaffRole;
	onOpenDoctorShiftCockpit?: () => void;
	onOpenLanQr?: () => void;
	onReopenOnboarding?: () => void;
	onLockSession?: () => void;
	showAdministrationTopActions?: boolean;
}

export function TopBarUserProfile({
	selectedWorkspaceRole,
	onOpenDoctorShiftCockpit,
	onOpenLanQr,
	onReopenOnboarding,
	onLockSession,
	showAdministrationTopActions,
}: TopBarUserProfileProps) {
	const { t } = useTranslation("nav");
	const [isOpen, setIsOpen] = useState(false);

	return (
		<div className="relative inline-block">
			<DentePopover
				open={isOpen}
				onOpenChange={setIsOpen}
				align="end"
				widthPx={220}
				ariaLabel={t("nav.topbarProfileMenu")}
				trigger={
					<DenteButton
						variant="secondary"
						size="sm"
						className="compact-top-button px-2.5 sm:px-3"
						type="button"
						id="topbar-profile-btn"
						data-testid="topbar-profile-btn"
						title={t("nav.topbarProfileTitle")}
						onClick={() => setIsOpen((v) => !v)}
						aria-expanded={isOpen}
						leftIcon={<User className="w-4 h-4 text-[var(--primary-text)] shrink-0" aria-hidden="true" />}
						rightIcon={<ChevronDown className="w-3 h-3 opacity-60 hidden md:inline" aria-hidden="true" />}
					>
						<span className="hidden md:inline">{t("nav.topbarProfile")}</span>
					</DenteButton>
				}
			>
				<UserProfileMenuItems
					selectedWorkspaceRole={selectedWorkspaceRole}
					onOpenDoctorShiftCockpit={onOpenDoctorShiftCockpit}
					onOpenLanQr={onOpenLanQr}
					onReopenOnboarding={onReopenOnboarding}
					onLockSession={onLockSession}
					showAdministrationTopActions={showAdministrationTopActions}
					onClose={() => setIsOpen(false)}
				/>
			</DentePopover>
		</div>
	);
}
