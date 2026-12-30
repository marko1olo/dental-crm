import React from "react";
import { FileSignature, Printer, RefreshCw, ShieldCheck } from "lucide-react";
import { DenteButton } from "../../ui/index.js";

interface UkepPluginFallbackBannerProps {
	onDetectAgain: () => void;
	onFallbackPepSign?: (() => void) | undefined;
	onPrintPaperFallback?: (() => void) | undefined;
}

export function UkepPluginFallbackBanner({
	onDetectAgain,
	onFallbackPepSign,
	onPrintPaperFallback,
}: UkepPluginFallbackBannerProps) {
	return (
		<div
			className="p-3.5 border border-[var(--primary)]/30 bg-[var(--primary-soft)]/50 rounded-xl text-sm"
			data-testid="ukep-plugin-fallback-banner"
		>
			<div className="flex items-start text-[var(--ink)] mb-1.5">
				<ShieldCheck className="mr-2 shrink-0 mt-0.5 text-[var(--primary-text)] w-4 h-4" />
				<span className="font-semibold text-[13px]">
					Штатный режим работы (без плагина КриптоПро)
				</span>
			</div>
			<p className="text-xs text-[var(--ink-muted)] mb-3 leading-relaxed">
				ЭЦП-плагин не подключен. В соответствии с регламентом документ заверяется простой электронной подписью (ПЭП) врача либо выводится на печать для живой подписи пациента.
			</p>
			<div className="flex flex-wrap items-center gap-2">
				{onFallbackPepSign && (
					<DenteButton
						type="button"
						variant="primary"
						size="sm"
						onClick={onFallbackPepSign}
						data-testid="btn-ukep-fallback-pep"
						leftIcon={<FileSignature className="w-3.5 h-3.5" />}
					>
						Подписать ПЭП
					</DenteButton>
				)}
				{onPrintPaperFallback && (
					<DenteButton
						type="button"
						variant="secondary"
						size="sm"
						onClick={onPrintPaperFallback}
						data-testid="btn-ukep-fallback-print"
						leftIcon={<Printer className="w-3.5 h-3.5" />}
					>
						Печать на бумагу
					</DenteButton>
				)}
				<DenteButton
					type="button"
					variant="ghost"
					size="sm"
					onClick={onDetectAgain}
					title="Проверить подключение Рутокен или КриптоПро"
					leftIcon={<RefreshCw className="w-3.5 h-3.5" />}
				>
					Проверить токен
				</DenteButton>
			</div>
		</div>
	);
}
