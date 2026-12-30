import React from "react";
import { FileCheck, X } from "lucide-react";
import { DenteButton } from "../../ui/DenteButton";

export interface SignatureModalHeaderProps {
	readonly onClose: () => void;
}

export const SignatureModalHeader: React.FC<SignatureModalHeaderProps> = ({ onClose }) => {
	return (
		<div className="flex items-center justify-between p-5 border-b border-[var(--border,#e2e8f0)] bg-[var(--paper-soft,#f8fafc)]">
			<div className="flex items-center gap-3">
				<div className="p-2.5 rounded-2xl bg-[var(--teal-soft)] text-[var(--primary-text)] border border-[var(--primary)]/20">
					<FileCheck size={22} />
				</div>
				<div>
					<h3 className="text-base font-extrabold text-[var(--ink)] m-0">
						Подписание плана лечения
					</h3>
					<p className="text-xs text-[var(--ink-muted)] m-0">
						Информированное добровольное согласие пациента на лечение
					</p>
				</div>
			</div>

			<DenteButton
				variant="ghost"
				size="md"
				onClick={onClose}
				className="max-md:min-h-[44px] max-md:min-w-[44px] !px-2"
				aria-label="Закрыть окно"
				leftIcon={<X className="w-5 h-5" />}
			/>
		</div>
	);
};
