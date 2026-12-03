import { RefreshCw, Save, Shield } from "lucide-react";
import type React from "react";
import { DenteButton } from "../../../ui";

interface FooterProps {
	onClose: () => void;
	onSave: () => void;
	isSaving: boolean;
}

export const StaffProfileFooter: React.FC<FooterProps> = ({ onClose, onSave, isSaving }) => {
	return (
		<footer className="staff-profile-modal-footer p-3.5 border-t border-[var(--line)] flex items-center justify-between flex-wrap gap-2">
			<div className="staff-profile-footer-left flex items-center gap-1.5 text-xs text-[var(--muted)]">
				<Shield className="w-4 h-4 text-emerald-500" />
				<span>Защита персональных данных и аудит сессий активны</span>
			</div>

			<div className="staff-profile-footer-actions flex items-center gap-2">
				<DenteButton
					type="button"
					variant="secondary"
					onClick={onClose}
					className="min-h-[44px] sm:min-h-[36px]"
				>
					Отмена
				</DenteButton>
				<DenteButton
					type="button"
					variant="primary"
					clinicalAutonomy={false}
					onClick={onSave}
					disabled={isSaving}
					className="min-h-[44px] sm:min-h-[36px]"
					leftIcon={isSaving ? <RefreshCw className="w-3.5 h-3.5 animate-spin" /> : <Save className="w-3.5 h-3.5" />}
				>
					<span>Сохранить карточку</span>
				</DenteButton>
			</div>
		</footer>
	);
};
