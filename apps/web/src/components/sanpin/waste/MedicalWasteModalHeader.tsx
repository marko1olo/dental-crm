import { ShieldAlert, Sparkles, X } from "lucide-react";
import React from "react";
import { DenteButton } from "../../ui/index.js";

export interface MedicalWasteModalHeaderProps {
	onClose: () => void;
}

export function MedicalWasteModalHeader({ onClose }: MedicalWasteModalHeaderProps) {
	return (
		<header className="waste-modal-header">
			<div className="waste-header-title" id="waste-modal-title">
				<ShieldAlert size={24} className="text-[var(--primary)]" />
				<div>
					<div className="font-semibold text-base leading-tight flex items-center gap-1.5 text-[var(--ink)]">
						<Sparkles size={18} className="text-[var(--primary)] shrink-0" />
						<span>Учёт и передача отходов</span>
					</div>
					<div className="text-xs font-normal text-[var(--ink-muted)]">
						Утилизация отходов • Весовой контроль • Акты передачи
					</div>
				</div>
			</div>

			<DenteButton
				type="button"
				variant="ghost"
				size="sm"
				onClick={onClose}
				leftIcon={<X className="w-4 h-4" />}
				aria-label="Закрыть окно учёта медицинских отходов"
			/>
		</header>
	);
}
