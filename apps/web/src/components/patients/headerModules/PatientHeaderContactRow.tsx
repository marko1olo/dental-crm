import { Calendar, Copy, Phone } from "lucide-react";
import React from "react";
import { formatPhoneInputForLocale, useClinicLocale } from "../../../i18n";
import { showToast } from "../../GlobalToast";
import { initiateOutboundCall } from "../../telephony/initiateOutboundCall";
import { DenteButton } from "../../ui";
import { copyToClinicClipboard } from "../../ui/CopyableValue";
import { PatientSentimentBadge } from "../PatientSentimentBadge";
import type { PatientHeaderRecord } from "./patientHeaderTypes";

export interface PatientHeaderContactRowProps {
	readonly resolvedPatient: PatientHeaderRecord | null | undefined;
	readonly fullName: string;
	readonly birthDateStr: string;
	readonly phone: string;
}

export const PatientHeaderContactRow: React.FC<PatientHeaderContactRowProps> = ({
	resolvedPatient,
	fullName,
	birthDateStr,
	phone,
}) => {
	const { countryCode } = useClinicLocale();
	const formattedPhone = phone ? formatPhoneInputForLocale(phone, countryCode) : "";

	const handleCopyPhone = async () => {
		const ok = await copyToClinicClipboard(formattedPhone || phone);
		showToast(
			ok
				? "Телефон скопирован в буфер"
				: "Не удалось скопировать телефон — выделите и скопируйте вручную",
			ok ? "success" : "warning",
		);
	};

	return (
		<div className="flex items-center gap-2.5 flex-wrap text-xs text-[var(--muted)] mt-0.5 min-w-0">
			{birthDateStr && (
				<span className="inline-flex items-center gap-1 shrink-0">
					<Calendar size={12} className="shrink-0 opacity-70" />
					<span>{birthDateStr}</span>
				</span>
			)}
			{formattedPhone ? (
				<span className="inline-flex items-center gap-1 font-mono font-semibold text-[var(--ink)] shrink-0">
					<DenteButton
						type="button"
						variant="ghost"
						size="sm"
						onClick={() => initiateOutboundCall({ phone, patientId: resolvedPatient?.id, patientName: fullName })}
						className="min-h-[28px] h-7 px-1 gap-1 text-[var(--primary-text)] hover:underline group"
						title="Позвонить пациенту (IP-телефония АТС)"
						aria-label={`Позвонить пациенту ${formattedPhone}`}
						data-testid="patient-header-phone-call-btn"
						leftIcon={<Phone size={12} className="shrink-0 transition-transform group-hover:scale-110" />}
					>
						<span className="font-mono text-[var(--ink)] group-hover:text-[var(--primary-text)] transition-colors"><bdi dir="ltr">{formattedPhone}</bdi></span>
					</DenteButton>
					<DenteButton
						type="button"
						variant="ghost"
						size="sm"
						onClick={handleCopyPhone}
						className="!w-7 !h-7 !min-w-0 !min-h-0 !p-0 text-[var(--muted)] hover:text-[var(--ink)] shrink-0"
						title="Скопировать телефон"
						aria-label="Скопировать телефон"
						leftIcon={<Copy className="w-3.5 h-3.5 shrink-0 text-current" aria-hidden="true" />}
					/>
				</span>
			) : (
				<span className="italic shrink-0">Телефон не указан</span>
			)}
			<PatientSentimentBadge patient={resolvedPatient} />
		</div>
	);
};
