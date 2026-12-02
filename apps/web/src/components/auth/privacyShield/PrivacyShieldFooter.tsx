import React from "react";
import { LogOut } from "lucide-react";
import { DenteButton } from "../../ui/DenteButton";

interface PrivacyShieldFooterProps {
	onFullLock?: (() => void) | undefined;
	onClinicLogout?: (() => void) | undefined;
}

export function PrivacyShieldFooter({ onFullLock, onClinicLogout }: PrivacyShieldFooterProps) {
	if (!onFullLock && !onClinicLogout) return null;

	const handleAction = () => {
		if (onFullLock) {
			onFullLock();
		} else if (onClinicLogout) {
			onClinicLogout();
		}
	};

	return (
		<div className="flex items-center justify-center gap-3 pt-1.5 w-full border-t border-white/10">
			<DenteButton
				variant="ghost"
				size="sm"
				onClick={handleAction}
				className="text-white/75 hover:text-white text-[11px]"
				title="Завершить смену и выйти на экран выбора сотрудника"
				leftIcon={<LogOut size={12} />}
			>
				Сменить врача / Завершить смену
			</DenteButton>
		</div>
	);
}
