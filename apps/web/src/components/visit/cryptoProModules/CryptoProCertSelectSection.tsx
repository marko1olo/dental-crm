import { AlertCircle, ExternalLink } from "lucide-react";
import { formatInClinicTz } from "@dental/shared/time/clinicTime";
import {
	getEffectiveClinicTimezoneFromStore,
	useEffectiveClinicTimezone,
} from "../../../lib/effectiveClinicTimezone";
import type { CertificateInfo } from "../../../lib/cryptopro";
import { CRYPTO_SIGNING_UNAVAILABLE_TEXT } from "./cryptoProSigningTypes";
import { DenteButton, DenteInput, DenteSelect } from "../../ui";

export interface CryptoProCertSelectSectionProps {
	cryptoSigningUnavailable: boolean;
	selectedCert: string;
	setSelectedCert: (val: string) => void;
	setFailureText: (text: string | null) => void;
	isLoadingCerts: boolean;
	lockInProgress: boolean;
	certificates: CertificateInfo[];
	certificatesLoaded: boolean;
	loadCertificates: () => void;
	needsTokenPin: boolean;
	pinCode: string;
	setPinCode: (pin: string) => void;
	clinicTimezone?: string | null | undefined;
}

export function formatCertValidToLabel(
	validTo: string | number | Date,
	clinicTimezone?: string | null | undefined,
): string {
	if (typeof validTo === "string") {
		const dateOnly = /^(\d{4})-(\d{2})-(\d{2})$/.exec(validTo.trim());
		if (dateOnly) {
			return `${dateOnly[3]}.${dateOnly[2]}.${dateOnly[1]}`;
		}
	}
	const parsed = validTo instanceof Date ? validTo : new Date(validTo);
	if (Number.isNaN(parsed.getTime())) return "—";
	const resolvedTz = getEffectiveClinicTimezoneFromStore({ explicitTimezone: clinicTimezone });
	return formatInClinicTz(parsed, resolvedTz, "DD.MM.YYYY");
}

export function CryptoProCertSelectSection({
	cryptoSigningUnavailable,
	selectedCert,
	setSelectedCert,
	setFailureText,
	isLoadingCerts,
	lockInProgress,
	certificates,
	certificatesLoaded,
	loadCertificates,
	needsTokenPin,
	pinCode,
	setPinCode,
	clinicTimezone,
}: CryptoProCertSelectSectionProps) {
	const resolvedClinicTz = useEffectiveClinicTimezone(clinicTimezone);
	return (
		<div className="mb-6 space-y-4">
			{cryptoSigningUnavailable && (
				<p role="status" aria-live="polite" className="p-3 rounded-xl bg-amber-500/10 border border-amber-500/40 text-amber-800 dark:text-amber-200 text-xs leading-relaxed">
					{CRYPTO_SIGNING_UNAVAILABLE_TEXT}
				</p>
			)}
			<div>
				<DenteSelect
					id="cryptopro-cert-select"
					label="Выберите сертификат"
					ariaLabel="Выберите сертификат"
					disabled={isLoadingCerts || lockInProgress}
					value={selectedCert}
					options={
						isLoadingCerts
							? [{ value: "", label: "Читаем сертификаты…" }]
							: certificates.length === 0
								? [{ value: "", label: "Сертификаты не найдены" }]
								: certificates.map((c) => ({
										value: c.thumbprint,
										label: `${c.name} (до ${formatCertValidToLabel(c.validTo, resolvedClinicTz)})`,
									}))
					}
					onChange={(val) => {
						setSelectedCert(val);
						setFailureText(null);
					}}
				/>
				{!isLoadingCerts && certificatesLoaded && certificates.length === 0 && (
					<div className="mt-3 p-3.5 rounded-xl bg-amber-500/10 border border-amber-500/30 text-xs leading-relaxed space-y-2">
						<div className="font-semibold text-amber-900 dark:text-amber-200 flex items-center gap-1.5">
							<AlertCircle className="w-4 h-4 shrink-0 text-amber-600 dark:text-amber-400" />
							<span>КриптоПро CSP плагин не обнаружен или сертификаты не найдены</span>
						</div>
						<p className="text-amber-800 dark:text-amber-300">
							Для сертифицированного подписания УКЭП по ГОСТ Р 34.10-2012 установите плагин и вставьте носитель Рутокен.
						</p>
						<div className="pt-0.5">
							<a
								href="https://cryptopro.ru/products/cades/plugin"
								target="_blank"
								rel="noreferrer noopener"
								className="inline-flex items-center gap-1 text-[var(--primary-text)] font-semibold hover:underline"
							>
								<span>Установить плагин КриптоПро ЭЦП Browser plug-in</span>
								<ExternalLink className="w-3.5 h-3.5" />
							</a>
						</div>
						<p className="text-[var(--muted)] text-[11px] pt-1 border-t border-amber-500/20">
							Вы можете сохранить приём как подписанный врачом черновик или распечатать его для личной подписи на бумаге. Кнопки сохранения и печати доступны всегда.
						</p>
					</div>
				)}
				<DenteButton
					type="button"
					variant="ghost"
					size="sm"
					onClick={loadCertificates}
					disabled={isLoadingCerts || lockInProgress}
					className="mt-2 h-7 min-h-[28px] px-1 text-xs text-[var(--primary-text)] hover:underline"
				>
					{isLoadingCerts ? "Обновляю…" : "Обновить список"}
				</DenteButton>
			</div>
			{needsTokenPin && (
				<div>
					<DenteInput
						id="cryptopro-token-pin"
						label="ПИН-код токена или контейнера (опционально)"
						type="password"
						autoComplete="off"
						disabled={lockInProgress}
						value={pinCode}
						onChange={(e) => { setPinCode(e.target.value); setFailureText(null); }}
						placeholder="ПИН токена / пароль контейнера"
					/>
				</div>
			)}
		</div>
	);
}
