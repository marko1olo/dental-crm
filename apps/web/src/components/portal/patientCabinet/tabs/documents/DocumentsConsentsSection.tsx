import React from "react";
import { AlertTriangle, Eye, FileCheck, ShieldCheck, Smartphone } from "lucide-react";
import type { PatientPersonalCabinetData, PatientStatutoryConsent } from "../../patientCabinetEngine";
import { generateConsentPrintHtml, openPrintWindow } from "../../patientCabinetEngine";
import { DenteButton } from "../../../../ui/DenteButton";

export interface DocumentsConsentsSectionProps {
	readonly consents: PatientPersonalCabinetData["consents"];
	readonly data: PatientPersonalCabinetData;
	readonly onStartConsentSigning: (consent: PatientStatutoryConsent) => void;
	readonly onShowToast: (msg: string) => void;
}

export const DocumentsConsentsSection: React.FC<DocumentsConsentsSectionProps> = ({
	consents,
	data,
	onStartConsentSigning,
	onShowToast,
}) => {
	const handlePrintSigned = (consent: PatientStatutoryConsent) => {
		openPrintWindow(generateConsentPrintHtml(consent, data));
		onShowToast(`Печатная форма согласия «${consent.titleRu}» готова!`);
	};

	return (
		<section className="pc-section-card">
			<div className="pc-card-header">
				<div className="pc-card-title">
					<FileCheck size={20} className="pc-icon-primary" />
					<span>Информированные согласия (ИДС)</span>
				</div>
				<span className="pc-section-hint">Юридическая значимость цифровой подписи</span>
			</div>
			<div className="pc-consents-list">
				{(consents || []).map((consent) => {
					const isSigned = consent.status === "signed";
					return (
						<div
							key={consent.id}
							className={`pc-consent-card ${isSigned ? "signed" : "pending"}`}
							data-testid={`consent-card-${consent.id}`}
						>
							<div className="pc-consent-head">
								<div>
									<div className="pc-consent-code-row">
										<span className="pc-consent-code-badge">{consent.code}</span>
										<strong className="pc-consent-title">{consent.titleRu}</strong>
									</div>
									<p className="pc-consent-summary">{consent.summaryTextRu}</p>
								</div>
								<div>
									<span className={`pc-status-badge ${isSigned ? "paid" : "unpaid"}`}>
										{isSigned ? <ShieldCheck size={14} /> : <AlertTriangle size={14} />}
										<span>{isSigned ? "Подписано по SMS" : "Ожидает подписи"}</span>
									</span>
								</div>
							</div>
							{isSigned && consent.signatureAudit && (
								<div className="pc-audit-hash-badge">
									<span className="pc-hash-text">
										Криптографический хеш ПЭП (SHA-256): <code>{consent.signatureAudit.integrityHash}</code>
									</span>
									<DenteButton
										variant="secondary"
										size="sm"
										className="pc-btn-secondary pc-btn-compact"
										leftIcon={<Eye className="w-3.5 h-3.5" />}
										data-testid={`print-signed-consent-btn-${consent.id}`}
										data-legacy-testid={`view-consent-btn-${consent.id}`}
										onClick={() => handlePrintSigned(consent)}
									>
										Бланк со штампом подписи
									</DenteButton>
								</div>
							)}
							{!isSigned && (
								<div className="pc-consent-actions-row">
									<DenteButton
										variant="secondary"
										size="sm"
										className="pc-btn-secondary pc-sign-btn !border-[var(--primary)]/40 !text-[var(--primary)] font-semibold"
										leftIcon={<Smartphone className="w-3.5 h-3.5" />}
										onClick={() => onStartConsentSigning(consent)}
										data-testid={`sign-consent-btn-${consent.id}`}
										data-legacy-testid={`sign-sms-btn-${consent.id}`}
									>
										Подписать по SMS
									</DenteButton>
									<DenteButton
										variant="secondary"
										size="sm"
										className="pc-btn-secondary pc-btn-compact"
										leftIcon={<Eye className="w-3.5 h-3.5" />}
										data-testid={`preview-consent-btn-${consent.id}`}
										onClick={() => openPrintWindow(generateConsentPrintHtml(consent, data))}
									>
										Печатный бланк
									</DenteButton>
								</div>
							)}
						</div>
					);
				})}
			</div>
		</section>
	);
};
