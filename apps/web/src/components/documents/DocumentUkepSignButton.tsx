import React from "react";
import { FileSignature, Loader2, RefreshCw } from "lucide-react";
import { DenteButton, DenteCard, DenteStatusBanner } from "../ui/index.js";
import type { DocumentUkepSignButtonProps } from "./ukepSignButton/types";
import { CERTIFICATE_STORE_ADVICE } from "./ukepSignButton/types";
import { useUkepSignLogic } from "./ukepSignButton/useUkepSignLogic";
import { UkepPluginFallbackBanner } from "./ukepSignButton/UkepPluginFallbackBanner";
import { UkepCertificateSelector } from "./ukepSignButton/UkepCertificateSelector";

export type { DocumentUkepSignButtonProps } from "./ukepSignButton/types";

export function DocumentUkepSignButton({
	documentId,
	onSuccess,
	onFallbackPepSign,
	onPrintPaperFallback,
}: DocumentUkepSignButtonProps) {
	const logic = useUkepSignLogic(documentId, onSuccess);

	if (logic.hasPlugin === null) {
		return (
			<div className="flex items-center justify-center p-3 text-sm text-[var(--ink-muted)] bg-[var(--paper-soft)] rounded-lg border border-[var(--line)]">
				<Loader2 className="dente-icon-spin mr-2 w-4 h-4 text-current shrink-0" aria-hidden="true" />
				<span>Проверяем плагин КриптоПро</span>
			</div>
		);
	}

	if (!logic.hasPlugin) {
		return (
			<UkepPluginFallbackBanner
				onDetectAgain={() => {
					logic.detectPlugin();
				}}
				onFallbackPepSign={onFallbackPepSign}
				onPrintPaperFallback={onPrintPaperFallback}
			/>
		);
	}

	return (
		<DenteCard className="p-3.5 bg-[var(--paper-soft)]">
			<label htmlFor="ukep-cert-select" className="block text-xs font-semibold text-[var(--ink)] mb-1.5">
				Сертификат электронной подписи врача:
			</label>

			{logic.certificatesState === "loading" ? (
				<div className="flex items-center text-xs text-[var(--ink-muted)] p-3">
					<Loader2 className="dente-icon-spin mr-2 w-3.5 h-3.5 text-current shrink-0" aria-hidden="true" />
					Читаем личное хранилище сертификатов КриптоПро
				</div>
			) : logic.certificatesState === "failed" ? (
				<div className="text-xs p-3 border border-[var(--warn-border)] rounded-lg mb-3 text-[var(--warn-fg)] bg-[var(--warn-bg)]" role="status">
					<strong className="block mb-1 font-semibold">Хранилище сертификатов не прочитано:</strong>
					{logic.certificatesFailureDetail && <p className="mb-1 leading-relaxed text-[var(--ink)]">{logic.certificatesFailureDetail}</p>}
					<p className="mb-2 text-[var(--ink)]">{CERTIFICATE_STORE_ADVICE}</p>
					<DenteButton
						type="button"
						variant="secondary"
						size="sm"
						onClick={() => void logic.loadCertificates()}
						leftIcon={<RefreshCw className="w-3.5 h-3.5 text-current shrink-0" aria-hidden="true" />}
					>
						Проверить снова
					</DenteButton>
				</div>
			) : logic.certificates.length === 0 ? (
				<div className="text-xs p-3 border border-dashed border-[var(--line)] rounded-lg mb-3 text-[var(--ink-muted)] bg-[var(--paper-soft)]" role="status">
					<strong className="block mb-1 font-semibold text-[var(--ink)]">Личных сертификатов в хранилище не найдено.</strong>
					<p className="mb-2 text-[var(--ink-muted)]">{CERTIFICATE_STORE_ADVICE}</p>
					<DenteButton
						type="button"
						variant="secondary"
						size="sm"
						onClick={() => void logic.loadCertificates()}
						leftIcon={<RefreshCw className="w-3.5 h-3.5 text-current shrink-0" aria-hidden="true" />}
					>
						Проверить снова
					</DenteButton>
				</div>
			) : (
				<UkepCertificateSelector
					certificates={logic.certificates}
					selectedThumbprint={logic.selectedThumbprint}
					onSelectThumbprint={logic.setSelectedThumbprint}
					isSigning={logic.isSigning}
					selectedCert={logic.selectedCert}
					isSelectedCertExpired={logic.isSelectedCertExpired}
					isSelectedCertNonGost={logic.isSelectedCertNonGost}
				/>
			)}

			{logic.signFailure && (
				<DenteStatusBanner tone="warning" message={logic.signFailure} className="mb-3" />
			)}

			<DenteButton
				type="button"
				variant="primary"
				size="md"
				fullWidth
				onClick={() => {
					if (logic.isSigning) return;
					logic.handleSign();
				}}
				aria-busy={logic.isSigning || undefined}
				leftIcon={
					logic.isSigning ? (
						<Loader2 className="dente-icon-spin w-4 h-4 text-current shrink-0" aria-hidden="true" />
					) : (
						<FileSignature className="w-4 h-4 text-current shrink-0" aria-hidden="true" />
					)
				}
			>
				{logic.isSigning ? "Идёт подписание — введите PIN на токене" : "Подписать УКЭП (КриптоПро)"}
			</DenteButton>
		</DenteCard>
	);
}
