/**
 * SigningCertSelector.tsx — Certificate dropdown selector & non-blocking CryptoPro status banner
 */

import React from "react";
import { AlertTriangle, Clock, RefreshCcw } from "lucide-react";
import type { CertificateInfo } from "../../../../lib/cryptopro";
import { DenteButton, DenteFileDropzone, DenteSelect } from "../../../ui";

export interface SigningCertSelectorProps {
	readonly selectedCert: CertificateInfo | null;
	readonly onSelectCert: (cert: CertificateInfo | null) => void;
	readonly availableCerts: readonly CertificateInfo[];
	readonly isCheckingCerts: boolean;
	readonly onRefreshCerts: () => void;
	readonly onQueueDeferred: () => void;
	readonly onUploadDetachedSig: (input: React.ChangeEvent<HTMLInputElement> | readonly File[]) => void;
}

export const SigningCertSelector: React.FC<SigningCertSelectorProps> = ({
	selectedCert,
	onSelectCert,
	availableCerts,
	isCheckingCerts,
	onRefreshCerts,
	onQueueDeferred,
	onUploadDetachedSig,
}) => {
	const certOptions = availableCerts.map((c) => ({
		value: c.thumbprint,
		label: `${c.name} (действителен до ${c.validTo.slice(0, 10)})`,
	}));

	return (
		<>
			{availableCerts.length > 0 && (
				<div className="mb-4 max-w-[540px]">
					<DenteSelect
						label="Сертификат УКЭП для подписания"
						value={selectedCert?.thumbprint || ""}
						options={certOptions}
						onChange={(thumbprint) => {
							const found = availableCerts.find((c) => c.thumbprint === thumbprint);
							onSelectCert(found || null);
						}}
					/>
				</div>
			)}

			{availableCerts.length === 0 && (
				<div className="p-4 rounded-xl bg-[var(--warn-bg)] border border-[var(--warn-fg)]/25 flex flex-col gap-3">
					<div className="flex items-center gap-2 font-semibold text-[var(--warn-fg)] text-sm">
						<AlertTriangle className="w-4 h-4 shrink-0" strokeWidth={1.75} />
						<span>Электронная подпись не обнаружена / Сертификат не выбран</span>
					</div>
					<p className="m-0 text-xs text-[var(--ink-muted)] leading-relaxed">
						Криптопровайдер не обнаружен, документ сохранён в черновики бэкофиса. Для прямого подписания подключите токен с УКЭП врача либо загрузите откреплённый файл электронной подписи.
					</p>
					<div className="flex flex-wrap items-center gap-2 pt-0.5">
						<DenteButton
							variant="secondary"
							size="md"
							multiline
							loading={isCheckingCerts}
							onClick={onRefreshCerts}
							leftIcon={<RefreshCcw className={`w-4 h-4 ${isCheckingCerts ? "animate-spin" : ""}`} strokeWidth={1.75} />}
						>
							<span className="hidden sm:inline">{isCheckingCerts ? "Проверка..." : "Проверить плагин КриптоПро"}</span>
							<span className="sm:hidden">{isCheckingCerts ? "Проверка..." : "Проверить ЭЦП"}</span>
						</DenteButton>
						<DenteButton
							variant="secondary"
							size="md"
							multiline
							onClick={onQueueDeferred}
							leftIcon={<Clock className="w-4 h-4" strokeWidth={1.75} />}
						>
							<span className="hidden sm:inline">Отложить отправку (не блокировать приём)</span>
							<span className="sm:hidden">Отложить отправку</span>
						</DenteButton>
						<DenteFileDropzone
							compact
							accept=".sig,.p7s,.sgn,.bin"
							selectLabel="Загрузить файл подписи"
							onFilesSelected={(files) => onUploadDetachedSig(files)}
							className="w-auto"
						/>
					</div>
				</div>
			)}
		</>
	);
};
