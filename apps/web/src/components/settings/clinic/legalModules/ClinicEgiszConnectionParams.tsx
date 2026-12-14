import React from "react";
import { ExternalLink, KeyRound, ShieldAlert } from "lucide-react";
import { DenteInput, DenteSwitch } from "../../../ui";
import type { LicenseValidationResult, UpdateClinicProfileDraftFn } from "./clinicLegalTypes";

interface ClinicEgiszConnectionParamsProps {
	oid: string;
	oidValidation: LicenseValidationResult;
	isTestMode: boolean;
	certThumbprint: string;
	updateClinicProfileDraft: UpdateClinicProfileDraftFn;
}

export const ClinicEgiszConnectionParams: React.FC<ClinicEgiszConnectionParamsProps> = ({
	oid,
	oidValidation,
	isTestMode,
	certThumbprint,
	updateClinicProfileDraft,
}) => {
	return (
		<div className="space-y-4 pt-2">
			<div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
				<div className="sm:col-span-2 flex flex-col gap-1.5 text-xs font-medium text-[var(--ink)]">
					<div className="flex items-center justify-between">
						<span>OID организации в реестре ФРМО</span>
						<a
							href="https://frmo.rosminzdrav.ru/"
							target="_blank"
							rel="noreferrer noopener"
							className="text-[11px] text-[var(--teal)] hover:underline inline-flex items-center gap-1"
						>
							<span>Паспорт ФРМО</span>
							<ExternalLink size={11} aria-hidden="true" />
						</a>
					</div>
					<DenteInput
						type="text"
						aria-label="OID организации в реестре ФРМО"
						data-testid="input-egisz-oid"
						placeholder="1.2.643.5.1.13.3.25.77..."
						value={oid}
						error={oid && !oidValidation.isValid ? oidValidation.message : undefined}
						hint={
							oid && !oidValidation.isValid
								? undefined
								: "Уникальный идентификатор объекта в номенклатуре Минздрава РФ"
						}
						onChange={(e) => updateClinicProfileDraft("egiszOid", e.target.value.trim())}
					/>
				</div>

				<div className="flex flex-col gap-1.5 text-xs font-medium text-[var(--ink)]">
					<span className="flex items-center gap-1.5">
						<KeyRound size={13} className="text-[var(--teal)]" />
						<span>Отпечаток сертификата ЭЦП организации (Thumbprint)</span>
					</span>
					<DenteInput
						type="text"
						aria-label="Отпечаток сертификата ЭЦП организации"
						placeholder="a4f89d3c5e7b1a2f..."
						value={certThumbprint}
						onChange={(e) => updateClinicProfileDraft("egiszCertThumbprint", e.target.value.trim())}
						className="font-mono text-xs"
						hint="КриптоПро CSP ГОСТ Р 34.10-2012 для автоматического подписания"
					/>
				</div>

				<div className="flex flex-col justify-center p-3 rounded-xl bg-[var(--paper-soft)] border border-[var(--line)]">
					<DenteSwitch
						checked={isTestMode}
						onCheckedChange={(checked) => updateClinicProfileDraft("egiszTestMode", checked)}
						label="Тестовый контур (Песочница)"
						description="Отправка в тестовый контур ЕГИСЗ без фиксации в РЭМД"
					/>
				</div>
			</div>

			<div className="p-3 rounded-xl bg-[var(--primary-soft)] border border-[var(--line)] flex items-start gap-2.5">
				<ShieldAlert size={16} className="text-[var(--primary)] shrink-0 mt-0.5" />
				<p className="text-xs text-[var(--ink)] m-0 leading-relaxed">
					При сохранении протокола приёма врача подписывается электронный документ стандарта CDA R3 и ставится в тихую фоновую очередь отправки. Врач не ждет ответа сервера ЕГИСЗ.
				</p>
			</div>
		</div>
	);
};
