/**
 * apps/web/src/components/sanpin/pso/PsoMobileFloatingBar.tsx
 * Floating Bottom Bar для контроля предстерилизационной очистки (Apple iOS HIG).
 * Мандат 8e (автономия), Мандат 8n (пакетная норма смены), Мандат 8b (<= 120 строк).
 */

import { CheckCircle2 } from "lucide-react";
import React from "react";
import { createPortal } from "react-dom";
import { DenteButton } from "../../ui/index.js";

export interface PsoMobileFloatingBarProps {
	readonly isSubmitting: boolean;
	readonly onQuickMarkNorm: () => void;
}

export function PsoMobileFloatingBar({
	isSubmitting,
	onQuickMarkNorm,
}: PsoMobileFloatingBarProps) {
	const content = (
		<div
			className="sanpin-mobile-floating-bar"
			data-testid="pso-mobile-floating-bottom-bar"
		>
			<DenteButton
				type="button"
				variant="primary"
				size="lg"
				fullWidth
				onClick={() => {
					if (isSubmitting) return;
					onQuickMarkNorm();
				}}
				loading={isSubmitting}
				leftIcon={<CheckCircle2 className="w-4 h-4" />}
				className="sanpin-mobile-floating-cta"
				data-testid="pso-mobile-floating-norm-btn"
				title="Зафиксировать результаты предстерилизационной очистки смены (пробы отрицательные)"
			>
				{isSubmitting ? "Фиксация очистки..." : "Контроль предстерилизационной очистки — норма"}
			</DenteButton>
		</div>
	);

	if (typeof document !== "undefined" && document.body) {
		return createPortal(content, document.body);
	}

	return content;
}

export default PsoMobileFloatingBar;
