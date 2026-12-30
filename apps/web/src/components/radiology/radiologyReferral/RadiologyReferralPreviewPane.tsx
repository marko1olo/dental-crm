import React from "react";
import { Copy, FileText } from "lucide-react";
import { sanitizeSignatureSvg } from "@dental/shared";
import { RadiologyReferralPreviewDetails } from "../radiologyReferralPrintTemplate.js";
import type { CbctDiagnosticGoal, CbctReferralPartner, CbctScanFovProtocol } from "../radiologyProtocols.js";
import { DenteButton } from "../../ui";

export interface RadiologyReferralPreviewPaneProps {
	activeTab: "form" | "preview";
	referralNumber: string;
	clinic: string;
	license: string;
	phone: string;
	currentPartner: CbctReferralPartner;
	barcodeSvg: string;
	qrCodeSvg: string;
	patientFullName: string;
	patientBirth: string;
	patientCard: string;
	docName: string;
	currentFov: CbctScanFovProtocol;
	currentGoal: CbctDiagnosticGoal;
	targetTeethDisplay: string;
	diagnosisIcd10: string;
	isPregnancyExcluded: boolean;
	hasMetallicArtifacts: boolean;
	onCopyText: () => void;
}

export function RadiologyReferralPreviewPane({
	activeTab, referralNumber, clinic, license, phone, currentPartner,
	barcodeSvg, qrCodeSvg, patientFullName, patientBirth, patientCard,
	docName, currentFov, currentGoal, targetTeethDisplay, diagnosisIcd10,
	isPregnancyExcluded, hasMetallicArtifacts, onCopyText,
}: RadiologyReferralPreviewPaneProps) {
	const trimmedClinic = clinic.trim();
	const trimmedLicense = license.trim();
	const trimmedPhone = phone.trim();
	const metaParts = [
		trimmedLicense ? `Лицензия: ${trimmedLicense}` : "",
		trimmedPhone,
	].filter(Boolean);

	return (
		<div className={`w-full md:w-1/2 p-5 md:p-6 bg-[var(--paper-soft)] overflow-y-auto flex flex-col gap-4 ${activeTab === "form" ? "hidden md:flex" : "flex"}`}>
			<div className="flex items-center justify-between">
				<span className="text-xs font-semibold text-[var(--muted)] flex items-center gap-1.5">
					<FileText className="w-4 h-4 text-[var(--primary-text)]" />
					<span>Официальный бланк направления:</span>
				</span>
				<div className="flex items-center gap-2">
					<DenteButton
						variant="secondary"
						size="sm"
						onClick={onCopyText}
						className="h-7 min-h-0 gap-1 px-2.5 py-1 text-xs font-semibold hover:border-[var(--primary)]"
						title="Копировать текст направления"
						data-testid="btn-copy-referral-text"
						leftIcon={<Copy className="w-3.5 h-3.5 shrink-0" />}
					>
						<span>Текст</span>
					</DenteButton>
					<span className="text-xs font-mono font-bold text-[var(--primary-text)]">{referralNumber}</span>
				</div>
			</div>

			<div className="p-5 md:p-6 rounded-2xl border border-[var(--line)] bg-[var(--paper-strong)] text-[var(--ink)] shadow-md font-sans leading-relaxed flex flex-col gap-3.5">
				<div className="border-b-2 border-[var(--line-strong,var(--line))] pb-2.5 flex justify-between items-start gap-3">
					{trimmedClinic || metaParts.length > 0 ? (
						<div className="min-w-0">
							{trimmedClinic ? (
								<div className="font-bold text-sm text-[var(--ink)]">{trimmedClinic}</div>
							) : null}
							{metaParts.length > 0 ? (
								<div className="text-xs text-[var(--muted)]">{metaParts.join(" · ")}</div>
							) : null}
						</div>
					) : null}
					<div className="text-right ml-auto shrink-0">
						<div className="font-bold text-sm text-[var(--primary-text)] tracking-tight">Направление на КЛКТ</div>
						<div className="text-xs text-[var(--muted)] font-semibold">{currentPartner.nameRu}</div>
					</div>
				</div>

				<div className="flex items-center justify-between p-2 rounded-xl bg-[var(--paper-soft)] border border-[var(--line)]">
					<div className="overflow-hidden" dangerouslySetInnerHTML={{ __html: sanitizeSignatureSvg(barcodeSvg) }} data-testid="referral-barcode-preview" />
					<div className="flex items-center gap-2 text-right">
						<div className="text-[9px] text-[var(--muted)] leading-tight"><strong>QR-код КЛКТ</strong><br />для рентген-центра</div>
						<div className="w-16 h-16 shrink-0 border border-[var(--line)] rounded-lg overflow-hidden p-2 bg-white dark:bg-white text-black flex items-center justify-center [&_svg]:w-full [&_svg]:h-full" data-preserve-white="true" dangerouslySetInnerHTML={{ __html: sanitizeSignatureSvg(qrCodeSvg) }} data-testid="referral-qrcode-preview" />
					</div>
				</div>

				<RadiologyReferralPreviewDetails
					patientFullName={patientFullName} patientBirth={patientBirth} patientCard={patientCard}
					docName={docName} currentFov={currentFov} currentGoal={currentGoal}
					targetTeethDisplay={targetTeethDisplay} diagnosisIcd10={diagnosisIcd10}
					isPregnancyExcluded={isPregnancyExcluded} hasMetallicArtifacts={hasMetallicArtifacts}
				/>
			</div>
		</div>
	);
}
