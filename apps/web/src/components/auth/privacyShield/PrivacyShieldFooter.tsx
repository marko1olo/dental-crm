import React from "react";
import { LogOut } from "lucide-react";
import { DenteButton } from "../../ui/DenteButton";
import { useTranslation } from "../../../i18n";

interface PrivacyShieldFooterProps {
	onFullLock?: (() => void) | undefined;
	onClinicLogout?: (() => void) | undefined;
}

export function PrivacyShieldFooter({ onFullLock, onClinicLogout }: PrivacyShieldFooterProps) {
	const { t } = useTranslation("auth");
	if (!onFullLock && !onClinicLogout) return null;

	const handleAction = () => {
		if (onFullLock) {
			onFullLock();
		} else if (onClinicLogout) {
			onClinicLogout();
		}
	};

	return (
		<div className="flex items-center justify-center gap-3 pt-2 w-full border-t border-[var(--line)]">
			<DenteButton
				variant="ghost"
				size="sm"
				onClick={handleAction}
				className="text-[var(--ink-muted)] hover:text-[var(--ink)] text-xs"
				title={t("auth.privacySwitchOrEndShiftTitle")}
				leftIcon={<LogOut className="w-3.5 h-3.5 shrink-0" />}
			>
				{t("auth.privacySwitchOrEndShift")}
			</DenteButton>
		</div>
	);
}
