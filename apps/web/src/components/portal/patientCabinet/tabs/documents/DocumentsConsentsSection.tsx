import React from "react";
import { AlertTriangle, Eye, FileCheck, ShieldCheck, Smartphone } from "lucide-react";
import type { PatientPersonalCabinetData, PatientStatutoryConsent } from "../../patientCabinetEngine";
import { formatRussianDateIso, generateConsentPrintHtml, openPrintWindow } from "../../patientCabinetEngine";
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
					<FileCheck size={20} className="pc-icon-primary shrink-0" />
					<span>Информированные согласия</span>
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
									<div className="pc-consent-code-row flex items-center flex-wrap gap-2">
										<span className="pc-consent-code-badge px-2 py-0.5 rounded bg-[var(--pc-bg)] text-xs text-[var(--pc-text-muted)]">{consent.categoryRu}</span>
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
								<div
									className="flex flex-wrap items-center justify-between gap-2 pt-1 text-xs text-[var(--pc-text-muted)]"
									data-testid={`signed-consent-meta-${consent.id}`}
								>
									<span>
										Подписано по SMS{consent.signedAtIso ? ` • ${formatRussianDateIso(consent.signedAtIso.slice(0, 10))}` : ""}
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
										leftIcon={<Smartphone className="w-3.5 h-3.5 shrink-0" />}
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
