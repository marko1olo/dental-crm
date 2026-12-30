/**
 * PrimaryIntakePackageBanner.tsx
 * Fast 1-click primary intake package banner.
 * Mandates 8e, 8n, 8x: Zero regulatory bird-language, doctor autonomy.
 */

import { Printer } from "lucide-react";
import React from "react";
import { DenteButton } from "../../components/ui";

export interface PrimaryIntakePackageBannerProps {
	readonly onOpenPrimaryIntakePackage?: (() => void) | undefined;
}

export const PrimaryIntakePackageBanner: React.FC<
	PrimaryIntakePackageBannerProps
> = ({ onOpenPrimaryIntakePackage }) => {
	return (
		<div
			className="mb-4 p-3.5 sm:p-4 rounded-xl border border-[var(--teal-border)] bg-[var(--paper-soft)] flex flex-wrap items-center justify-between gap-3 shadow-2xs"
			data-testid="primary-intake-package-banner"
		>
			<div className="flex items-center gap-3">
				<div className="w-10 h-10 rounded-xl bg-[var(--teal,#0f766e)] text-[var(--on-teal)] flex items-center justify-center font-bold shrink-0 shadow-xs">
					<Printer size={20} />
				</div>
				<div>
					<div className="flex items-center gap-2">
						<h3 className="text-sm font-bold text-[var(--ink)] leading-tight">
							Пакет первичного приёма
						</h3>
						<span className="text-[10px] font-semibold px-2 py-0.5 rounded-md bg-[var(--teal-soft)] text-[var(--teal-text)]">
							4 документа в 1 комплекте
						</span>
					</div>
					<p className="text-xs text-[var(--muted)] mt-0.5">
						Договор оказания услуг + Информированное согласие + Персональные
						данные + Анкета здоровья
					</p>
				</div>
			</div>
			<DenteButton
				type="button"
				variant="primary"
				size="md"
				onClick={onOpenPrimaryIntakePackage}
				data-testid="btn-print-primary-intake-package"
				title="Распечатать пакет первичного приёма (Договор + Согласие + Персданные + Анкета)"
				leftIcon={<Printer className="w-4 h-4 shrink-0" />}
			>
				Распечатать пакет первичного приёма
			</DenteButton>
		</div>
	);
};
