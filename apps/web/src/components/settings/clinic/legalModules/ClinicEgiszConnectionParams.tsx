import React, { useEffect, useState } from "react";
import { ExternalLink, KeyRound, RefreshCw, Save, ShieldAlert } from "lucide-react";
import {
	fetchEgiszN3StatusApi,
	saveEgiszN3ConfigApi,
	type EgiszN3Status,
} from "../../../../services/egiszApi";
import { showToast } from "../../../GlobalToast";
import { DenteBadge, DenteButton, DenteInput, DenteSwitch } from "../../../ui";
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
	const [n3Status, setN3Status] = useState<EgiszN3Status | null>(null);
	const [n3AuthGuid, setN3AuthGuid] = useState("");
	const [n3IdLpu, setN3IdLpu] = useState("");
	const [n3EventToken, setN3EventToken] = useState("");
	const [isBusyN3, setIsBusyN3] = useState(false);

	const loadN3Status = async () => {
		setIsBusyN3(true);
		try {
			const status = await fetchEgiszN3StatusApi();
			setN3Status(status);
			if (status.idLpu && !n3IdLpu) {
				setN3IdLpu(status.idLpu);
			}
		} catch (err) {
			showToast(
				err instanceof Error ? err.message : "Не удалось проверить шлюз N3.Health",
				"warning",
			);
		} finally {
			setIsBusyN3(false);
		}
	};

	useEffect(() => {
		void loadN3Status();
	}, []);

	const handleSaveN3Config = async () => {
		setIsBusyN3(true);
		try {
			await saveEgiszN3ConfigApi({
				...(n3AuthGuid.trim() ? { authGuid: n3AuthGuid.trim() } : {}),
				...(n3IdLpu.trim() ? { idLpu: n3IdLpu.trim() } : {}),
				...(oid.trim() ? { clinicOid: oid.trim() } : {}),
				...(n3EventToken.trim() ? { eventLogToken: n3EventToken.trim() } : {}),
				isVipnetChannelActive: true,
			});
			showToast("Параметры шлюза N3.Health сохранены", "success");
			await loadN3Status();
		} catch (err) {
			showToast(
				err instanceof Error ? err.message : "Не удалось сохранить параметры N3.Health",
				"error",
			);
		} finally {
			setIsBusyN3(false);
		}
	};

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
							className="text-[11px] text-[var(--teal-text)] hover:underline inline-flex items-center gap-1"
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
						<KeyRound size={13} className="text-[var(--teal-text)]" />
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
				<ShieldAlert size={16} className="text-[var(--primary-text)] shrink-0 mt-0.5" />
				<p className="text-xs text-[var(--ink)] m-0 leading-relaxed">
					При сохранении протокола приёма врача подписывается электронный документ стандарта CDA R3 и ставится в тихую фоновую очередь отправки. Врач не ждет ответа сервера ЕГИСЗ.
				</p>
			</div>

			<details
				className="p-3 rounded-xl bg-[var(--paper)] border border-[var(--line)] space-y-3"
				data-testid="egisz-n3-config-section"
			>
				<summary className="cursor-pointer select-none flex items-center justify-between gap-2 text-xs font-semibold text-[var(--ink)]">
					<span>Шлюз N3.Health (канал передачи ЕГИСЗ)</span>
					<DenteBadge tone={n3Status?.configured ? "success" : "neutral"}>
						{n3Status?.configured ? "Настроен" : "Не настроен"}
					</DenteBadge>
				</summary>
				<div className="pt-2 border-t border-[var(--line-subtle)] space-y-3">
					<div className="grid grid-cols-1 lg:grid-cols-3 gap-2.5">
						<DenteInput
							label="Идентификатор клиники (idLPU)"
							value={n3IdLpu}
							onChange={(e) => setN3IdLpu(e.target.value)}
							placeholder="Например, 1.2.643.5.1.13..."
						/>
						<DenteInput
							label="Ключ авторизации шлюза"
							type="password"
							value={n3AuthGuid}
							onChange={(e) => setN3AuthGuid(e.target.value)}
							placeholder={n3Status?.authGuidMasked || "Введите ключ шлюза"}
						/>
						<DenteInput
							label="Токен журнала событий"
							type="password"
							value={n3EventToken}
							onChange={(e) => setN3EventToken(e.target.value)}
							placeholder={n3Status?.eventLogTokenMasked || "Введите токен журнала"}
						/>
					</div>
					<div className="flex flex-wrap items-center gap-2">
						<DenteButton
							type="button"
							variant="secondary"
							size="sm"
							leftIcon={<Save className="w-3.5 h-3.5" />}
							onClick={() => void handleSaveN3Config()}
							disabled={isBusyN3}
							clinicalAutonomy
							data-testid="btn-egisz-n3-save"
						>
							Сохранить параметры шлюза
						</DenteButton>
						<DenteButton
							type="button"
							variant="ghost"
							size="sm"
							leftIcon={<RefreshCw className="w-3.5 h-3.5" />}
							onClick={() => void loadN3Status()}
							disabled={isBusyN3}
							clinicalAutonomy
							data-testid="btn-egisz-n3-refresh"
						>
							Проверить статус
						</DenteButton>
					</div>
				</div>
			</details>
		</div>
	);
};
