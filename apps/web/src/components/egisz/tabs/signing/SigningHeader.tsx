/**
 * SigningHeader.tsx — Header title and submode switcher for EgiszSigningTab
 */

import React from "react";
import { DenteBadge, DenteSegmented } from "../../../ui";

export interface SigningHeaderProps {
	readonly signaturePreviewMode: "print" | "xml";
	readonly onSignaturePreviewModeChange: (mode: "print" | "xml") => void;
}

export const SigningHeader: React.FC<SigningHeaderProps> = ({
	signaturePreviewMode,
	onSignaturePreviewModeChange,
}) => {
	return (
		<div className="space-y-2 mb-4">
			<div className="flex flex-wrap items-center justify-between gap-2">
				<div className="text-sm font-semibold text-[var(--ink)]">
					Подписание СЭМД УКЭП — Электронная подпись документов (УКЭП)
				</div>
				<DenteBadge tone="info">КриптоПро CSP</DenteBadge>
			</div>
			<div className="text-xs text-[var(--ink-muted)]">
				Усиленная квалифицированная электронная подпись (УКЭП ГОСТ Р 34.10-2012)
			</div>
			<DenteSegmented<"print" | "xml">
				ariaLabel="Режим предпросмотра подписи"
				size="sm"
				value={signaturePreviewMode}
				onChange={onSignaturePreviewModeChange}
				options={[
					{ value: "print", label: "Медицинская карта приёма" },
					{ value: "xml", label: "Электронный документ" },
				]}
			/>
		</div>
	);
};
