/**
 * SigningCertSelector.tsx — Certificate dropdown selector & non-blocking CryptoPro status banner
 */

import React from "react";
import { AlertTriangle, Clock, FileCode2, RefreshCcw } from "lucide-react";
import type { CertificateInfo } from "../../../../lib/cryptopro";
import { DenteButton } from "../../../ui";

export interface SigningCertSelectorProps {
	readonly selectedCert: CertificateInfo | null;
	readonly onSelectCert: (cert: CertificateInfo | null) => void;
	readonly availableCerts: readonly CertificateInfo[];
	readonly isCheckingCerts: boolean;
	readonly onRefreshCerts: () => void;
	readonly onQueueDeferred: () => void;
	readonly onUploadDetachedSig: (e: React.ChangeEvent<HTMLInputElement>) => void;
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
	return (
		<>
			{availableCerts.length > 0 && (
				<div className="mb-4">
					<label className="block text-xs font-medium text-[var(--ink-muted)] mb-1.5">
						Сертификат УКЭП для подписания:
					</label>
					<select
						value={selectedCert?.thumbprint || ""}
						onChange={(e) => {
							const found = availableCerts.find((c) => c.thumbprint === e.target.value);
							onSelectCert(found || null);
						}}
						className="w-full max-w-[540px] h-9 max-md:h-11 px-3 rounded-lg border border-[var(--line)] text-sm bg-[var(--paper)] text-[var(--ink)]"
					>
						{availableCerts.map((c) => (
							<option key={c.thumbprint} value={c.thumbprint}>
								{c.name} (действителен до {c.validTo.slice(0, 10)})
							</option>
						))}
					</select>
				</div>
			)}

			{availableCerts.length === 0 && (
				<div className="p-4 rounded-xl bg-[var(--warn-bg)] border border-[var(--warn-fg)]/25 flex flex-col gap-3">
					<div className="flex items-center gap-2 font-semibold text-[var(--warn-fg)] text-sm">
						<AlertTriangle className="w-4 h-4 shrink-0" strokeWidth={1.75} />
						<span>Электронная подпись не обнаружена / Сертификат не выбран</span>
					</div>
					<p className="m-0 text-xs text-[var(--ink-muted)] leading-relaxed">
						Криптопровайдер не обнаружен, документ сохранен в черновики бэкофиса. Для прямого подписания подключите токен с УКЭП врача, либо загрузите открепленный файл подписи (.sig / .p7s).
					</p>
					<div className="flex flex-wrap items-center gap-2 pt-0.5">
						<DenteButton
							variant="secondary"
							size="md"
							loading={isCheckingCerts}
							onClick={onRefreshCerts}
							leftIcon={<RefreshCcw className={`w-4 h-4 ${isCheckingCerts ? "animate-spin" : ""}`} strokeWidth={1.75} />}
						>
							{isCheckingCerts ? "Проверка..." : "Проверить плагин КриптоПро"}
						</DenteButton>
						<DenteButton
							variant="secondary"
							size="md"
							onClick={onQueueDeferred}
							leftIcon={<Clock className="w-4 h-4" strokeWidth={1.75} />}
						>
							Отложить отправку (не блокировать приём)
						</DenteButton>
						<label className="inline-flex items-center justify-center gap-2 h-9 px-3.5 rounded-lg text-sm font-medium border border-[var(--line)] bg-[var(--paper)] text-[var(--ink)] hover:bg-[var(--paper-soft)] cursor-pointer max-md:min-h-[44px] max-md:h-11 max-md:px-4">
							<FileCode2 className="w-4 h-4 shrink-0" strokeWidth={1.75} />
							<span>Загрузить открепленный файл (.sig / .p7s)</span>
							<input type="file" accept=".sig,.p7s,.sgn,.bin" className="hidden" onChange={onUploadDetachedSig} />
						</label>
					</div>
				</div>
			)}
		</>
	);
};
