import React from "react";
import { Terminal } from "lucide-react";
import { DenteButton } from "../../ui";

interface DiagnosticTriggerButtonProps {
	errorCount: number;
	onClick: () => void;
}

export const DiagnosticTriggerButton: React.FC<DiagnosticTriggerButtonProps> = ({ errorCount, onClick }) => {
	return (
		<DenteButton
			variant="secondary"
			size="sm"
			className="dente-diagnostic-trigger"
			onClick={onClick}
			title="Открыть панель диагностики «Под капотом» (Ctrl+Shift+D)"
			aria-label="Открыть панель диагностики"
			leftIcon={<Terminal size={16} />}
			rightIcon={errorCount > 0 ? <span className="dente-diagnostic-badge">{errorCount}</span> : undefined}
		>
			Под капотом
		</DenteButton>
	);
};
