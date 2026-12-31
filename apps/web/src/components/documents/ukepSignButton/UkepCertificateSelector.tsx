import React from "react";
import { AlertCircle, CheckCircle2, ShieldAlert } from "lucide-react";
import { formatInClinicTz } from "@dental/shared/time/clinicTime";
import { useEffectiveClinicTimezone } from "../../../lib/effectiveClinicTimezone";
import { DenteSelect } from "../../ui/index.js";
import type { CryptoProCertificate } from "../../../utils/cryptoPro";

interface UkepCertificateSelectorProps {
	certificates: CryptoProCertificate[];
	selectedThumbprint: string;
	onSelectThumbprint: (val: string) => void;
	isSigning: boolean;
	selectedCert?: CryptoProCertificate | undefined;
	isSelectedCertExpired: boolean;
	isSelectedCertNonGost: boolean;
}

export function UkepCertificateSelector({
	certificates,
	selectedThumbprint,
	onSelectThumbprint,
	isSigning,
	selectedCert,
	isSelectedCertExpired,
	isSelectedCertNonGost,
}: UkepCertificateSelectorProps) {
	const clinicTimezone = useEffectiveClinicTimezone();
	const formatCertDate = (raw: string): string => {
		const d = new Date(raw);
		return Number.isNaN(d.getTime()) ? "—" : formatInClinicTz(d, clinicTimezone, "DD.MM.YYYY");
	};
	const certOptions = certificates.map((cert) => {
		const expiry = formatCertDate(cert.validTo);
		const cleanSubject =
			cert.subjectName
				.split(",")
				.find((part) => part.startsWith("CN="))
				?.replace("CN=", "") || cert.subjectName;
		const algBadge = cert.isGost ? "ГОСТ Р 34.10-2012" : "НЕ ГОСТ";
		return {
			value: cert.thumbprint,
			label: `${cleanSubject} — ${algBadge} (до ${expiry})`,
		};
	});

	return (
		<>
			<DenteSelect
				id="ukep-cert-select"
				ariaLabel="Выбор сертификата электронной подписи"
				options={certOptions}
				value={selectedThumbprint}
				onChange={(nextVal) => {
					if (isSigning) return;
					onSelectThumbprint(nextVal);
				}}
				disabled={isSigning}
				className="mb-2"
			/>

			{isSelectedCertExpired ? (
				<div className="p-2.5 mb-2.5 bg-[var(--danger-soft)] border border-[var(--danger)]/30 rounded-xl text-xs text-[var(--danger)] flex items-start gap-2">
					<AlertCircle size={14} className="shrink-0 mt-0.5" />
					<div>
						<strong>Срок действия сертификата истёк:</strong>{" "}
						{selectedCert?.validTo ? formatCertDate(selectedCert.validTo) : "—"}
						. Подписание недействительно, продлите сертификат.
					</div>
				</div>
			) : isSelectedCertNonGost ? (
				<div className="p-2.5 mb-2.5 bg-[var(--warning-soft)] border border-[var(--warning)]/30 rounded-xl text-xs text-[var(--warning)] flex items-start gap-2">
					<ShieldAlert size={14} className="shrink-0 mt-0.5" />
					<div>
						<strong>Несовместимый алгоритм ({selectedCert?.algorithmName || selectedCert?.algorithmOid || "RSA"}):</strong>{" "}
						Для медицинских документов требуется квалифицированный сертификат ГОСТ Р 34.10-2012.
					</div>
				</div>
			) : selectedCert ? (
				<div className="mb-2.5 text-[11px] text-[var(--primary-text)] flex items-center gap-1.5">
					<CheckCircle2 size={12} className="shrink-0" />
					<span>
						Сертификат ГОСТ Р 34.10-2012 действителен до{" "}
						{formatCertDate(selectedCert.validTo)}
					</span>
				</div>
			) : null}
		</>
	);
}
