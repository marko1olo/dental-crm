/**
 * DENTE Dental CRM — Leads Conversion Consent Section
 * Mandate 8x & 8ap (Human Clinical Terminology), Mandate 8b (<= 120 lines)
 */

import { ShieldCheck } from "lucide-react";
import React from "react";
import { DenteCheckbox } from "../../ui/DenteCheckbox";

interface LeadConvertConsentSectionProps {
	borderColor: string;
	consentMedical: boolean;
	setConsentMedical: (val: boolean) => void;
	consentMarketing: boolean;
	setConsentMarketing: (val: boolean) => void;
}

export const LeadConvertConsentSection: React.FC<
	LeadConvertConsentSectionProps
> = ({
	borderColor,
	consentMedical,
	setConsentMedical,
	consentMarketing,
	setConsentMarketing,
}) => {
	return (
		<div
			style={{
				padding: "10px 12px",
				borderRadius: 10,
				background: "var(--paper-soft)",
				border: `1px solid ${borderColor}`,
				display: "flex",
				flexDirection: "column",
				gap: 8,
			}}
			data-testid="lead-convert-consent-section"
		>
			<div
				style={{
					fontSize: 11.5,
					fontWeight: 600,
					color: "var(--ink)",
					display: "flex",
					alignItems: "center",
					gap: 5,
				}}
			>
				<ShieldCheck size={13} style={{ color: "var(--teal-text)" }} />
				<span>Согласия и уведомления пациента</span>
			</div>

			<DenteCheckbox
				checked={consentMedical}
				onCheckedChange={setConsentMedical}
				label="Согласие на ведение медицинской карты и обработку данных"
				description="Оформление амбулаторной карты приёма и согласия на осмотр."
				data-testid="consent-medical-checkbox"
				containerClassName="items-start"
			/>

			<DenteCheckbox
				checked={consentMarketing}
				onCheckedChange={setConsentMarketing}
				label="Сервисные напоминания о визитах"
				description={
					consentMarketing
						? "Пациент согласен получать напоминания о записи и информацию о визитах."
						: "Отключено: отправляются только сервисные напоминания о времени приёма."
				}
				data-testid="consent-marketing-checkbox"
				containerClassName="items-start"
			/>
		</div>
	);
};
