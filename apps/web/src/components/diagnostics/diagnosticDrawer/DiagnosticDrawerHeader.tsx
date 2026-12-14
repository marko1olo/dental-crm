import React from "react";
import { Activity, X } from "lucide-react";
import { DenteButton } from "../../ui";

interface DiagnosticDrawerHeaderProps {
	onClose: () => void;
}

export const DiagnosticDrawerHeader: React.FC<DiagnosticDrawerHeaderProps> = ({ onClose }) => {
	return (
		<div className="dente-diagnostic-header">
			<div className="dente-diagnostic-title-group">
				<Activity size={20} color="var(--brand-primary, var(--teal))" />
				<h2 className="dente-diagnostic-title">Диагностика клиники</h2>
			</div>
			<DenteButton
				variant="ghost"
				size="sm"
				className="dente-diagnostic-close-btn"
				onClick={onClose}
				title="Закрыть (Esc)"
				aria-label="Закрыть панель диагностики"
			>
				<X size={20} />
			</DenteButton>
		</div>
	);
};
