/**
 * SelfCheckinConsentsSection.tsx
 * (DOMAIN: PORTAL & SELF-CHECKIN KIOSK)
 *
 * Renders statutory consents signing step:
 * - 1-Click Simple Electronic Signature (PEP 63-ФЗ) for all consents
 * - Individual tabbed consent review (323-ФЗ ст. 20, 152-ФЗ)
 * - Paper signing option on reception desk
 * - Vector touch signature preview
 */

import React, { memo } from "react";
import { sanitizeSignatureSvg } from "@dental/shared";
import { ArrowRight, Check, CheckCircle2, FileSignature, ShieldCheck } from "lucide-react";
import { DenteButton } from "../../ui/DenteButton";
import { DenteSegmented } from "../../ui/DenteSegmented";
import { SelfCheckinSignatureCanvas } from "./SelfCheckinSignatureCanvas";

export interface StatutoryConsentItem {
	id: string;
	code: string;
	titleRu: string;
	categoryRu: string;
	statutoryBasis: string;
	summaryRu: string;
	fullTextRu: string;
	isSigned: boolean;
	signatureSvg?: string | undefined;
	signedAtIso?: string | undefined;
}

export const DEFAULT_CONSENTS: StatutoryConsentItem[] = [
	{
		id: "ids_treatment",
		code: "Лечение",
		titleRu: "Информированное согласие на стоматологическое лечение",
		categoryRu: "Терапия и диагностика",
		statutoryBasis: "Стандарты медпомощи",
		summaryRu:
			"Вы разрешаете врачу осмотреть зубы, сделать диагностику, убрать кариес и поставить пломбу.",
		fullTextRu:
			"Я, пациент клиники, добровольно соглашаюсь на стоматологический осмотр, диагностику и лечение по стандартам охраны здоровья. Врач объяснил мне цель процедур, возможные риски, другие варианты лечения, последствия и ожидаемый результат.",
		isSigned: false,
	},
	{
		id: "ids_anesthesia",
		code: "Обезболивание",
		titleRu: "Информированное согласие на местное обезболивание",
		categoryRu: "Анестезия",
		statutoryBasis: "Безопасность анестезии",
		summaryRu:
			"Вы разрешаете врачу сделать местное обезболивание проверенными препаратами (Артикаин, Мепивакаин).",
		fullTextRu:
			"Я подтверждаю, что честно рассказал врачу о своих заболеваниях, аллергии на лекарства, проблемах с сердцем, сосудами и свёртываемостью крови, а также о препаратах, которые принимаю. Я согласен на местное обезболивание.",
		isSigned: false,
	},
	{
		id: "pd_152",
		code: "Персональные данные",
		titleRu: "Согласие на обработку персональных данных",
		categoryRu: "Персональные данные",
		statutoryBasis: "Конфиденциальность данных",
		summaryRu:
			"Вы разрешаете клинике хранить и использовать ваши личные данные и медкарту для лечения. Клиника соблюдает врачебную тайну.",
		fullTextRu:
			"Я согласен, чтобы клиника обрабатывала мои персональные данные и медицинские сведения для ведения электронной медкарты и лечения. Клиника обязуется хранить врачебную тайну.",
		isSigned: false,
	},
];

export interface SelfCheckinConsentsSectionProps {
	readonly consents: readonly StatutoryConsentItem[];
	readonly activeConsentIndex: number;
	readonly signerPhone?: string | undefined;
	readonly onSelectConsentIndex: (idx: number) => void;
	readonly onSignAllConsentsWithPep: () => void;
	readonly onSignCurrentConsent: (signatureSvgCustom?: string | undefined) => void;
	readonly onSignCurrentConsentWithPaper: () => void;
	readonly consentNotice: string | null;
	readonly allConsentsSigned: boolean;
	readonly onProceedToSomatic: () => void;
}

export const SelfCheckinConsentsSection: React.FC<SelfCheckinConsentsSectionProps> = memo(({
	consents,
	activeConsentIndex,
	signerPhone,
	onSelectConsentIndex,
	onSignAllConsentsWithPep,
	onSignCurrentConsent,
	onSignCurrentConsentWithPaper,
	consentNotice,
	allConsentsSigned,
	onProceedToSomatic,
}) => {
	const [signMode, setSignMode] = React.useState<"pep" | "canvas">("canvas");
	const currentConsent = consents[activeConsentIndex];
	if (!currentConsent) return null;

	return (
		<div className="selfcheckin-step-box">
			<div className="selfcheckin-consents-quick-bar">
				<DenteButton
					variant="primary"
					size="md"
					fullWidth
					clinicalAutonomy
					onClick={onSignAllConsentsWithPep}
					title="Подписать все согласия онлайн"
					data-testid="sign-all-consents-pep-btn"
					leftIcon={<ShieldCheck className="w-4 h-4 shrink-0" />}
				>
					Подписать все согласия онлайн
				</DenteButton>
			</div>

			<div className="selfcheckin-consent-nav">
				<DenteSegmented
					ariaLabel="Документы согласий"
					fullWidth
					size="sm"
					value={String(activeConsentIndex)}
					onChange={(val) => onSelectConsentIndex(Number(val))}
					options={consents.map((item, idx) => ({
						value: String(idx),
						label: item.code,
						...(item.isSigned ? { icon: <Check className="w-3 h-3 shrink-0" /> } : {}),
					}))}
				/>
			</div>

			<div className="selfcheckin-consent-card">
				<div className="selfcheckin-consent-header">
					<span className="selfcheckin-consent-badge">
						{currentConsent.categoryRu} • {currentConsent.statutoryBasis}
					</span>
					<h3 className="selfcheckin-consent-title">
						{currentConsent.titleRu}
					</h3>
				</div>

				<div className="selfcheckin-consent-text-box">
					<p className="selfcheckin-consent-summary">
						<strong>Суть документа:</strong> {currentConsent.summaryRu}
					</p>
					<p className="selfcheckin-consent-fulltext">
						{currentConsent.fullTextRu}
					</p>
				</div>

				{/* Signature Area */}
				{currentConsent.isSigned ? (
					<div className="selfcheckin-signed-badge-box">
						<div className="selfcheckin-signed-success flex items-center justify-center gap-1.5">
							<CheckCircle2 size={16} className="text-[var(--ok-fg)] shrink-0" />
							<span>Согласие подписано</span>
						</div>
						<div className="selfcheckin-signed-meta">
							Время:{" "}
							{currentConsent.signedAtIso
								?.slice(0, 19)
								.replace("T", " ")}{" "}
							UTC
						</div>
						{currentConsent.signatureSvg && (
							<div
								className="selfcheckin-signed-preview"
								dangerouslySetInnerHTML={{
									__html: sanitizeSignatureSvg(currentConsent.signatureSvg),
								}}
							/>
						)}
					</div>
				) : (
					<div className="selfcheckin-signature-block">
						{/* Mode Switcher: Finger Drawing on Screen vs PEP vs Reception Paper */}
						<div className="mb-2">
							<DenteSegmented
								ariaLabel="Способ подписания"
								fullWidth
								value={signMode}
								onChange={setSignMode}
								options={[
									{
										value: "canvas",
										label: "Роспись пальцем",
										icon: <FileSignature className="w-4 h-4 shrink-0" />,
										testId: "consent-mode-canvas-btn",
									},
									{
										value: "pep",
										label: "ПЭП онлайн",
										icon: <ShieldCheck className="w-4 h-4 shrink-0" />,
										testId: "consent-mode-pep-btn",
									},
								]}
							/>
						</div>

						{signMode === "canvas" ? (
							<SelfCheckinSignatureCanvas
								consentTitle={currentConsent.titleRu}
								signerPhone={signerPhone}
								onConfirmSignature={(svg) => onSignCurrentConsent(svg)}
							/>
						) : (
							<div className="flex flex-col gap-2 mt-2">
								<div className="selfcheckin-legal-pep-badge">
									<ShieldCheck size={16} />
									<span>Простая электронная подпись (ПЭП)</span>
								</div>
								<DenteButton
									variant="secondary"
									size="md"
									fullWidth
									clinicalAutonomy
									onClick={() => onSignCurrentConsent()}
									data-testid="consent-sign-pep-single-btn"
									leftIcon={<ShieldCheck className="w-4 h-4 shrink-0" />}
								>
									Подтвердить согласие (ПЭП)
								</DenteButton>
							</div>
						)}

						<DenteButton
							variant="ghost"
							size="sm"
							fullWidth
							className="mt-2"
							onClick={onSignCurrentConsentWithPaper}
							data-testid="consent-sign-paper-desk-btn"
						>
							Подписать на бумаге на ресепшене
						</DenteButton>

						{consentNotice && (
							<div className="p-2 rounded-lg bg-[var(--warn-bg)] border border-[var(--warn-fg)]/30 text-[var(--warn-fg)] text-xs font-medium mt-2">
								{consentNotice}
							</div>
						)}
					</div>
				)}
			</div>

			{allConsentsSigned && (
				<DenteButton
					variant="primary"
					size="md"
					fullWidth
					clinicalAutonomy
					onClick={onProceedToSomatic}
					rightIcon={<ArrowRight className="w-4 h-4 shrink-0" />}
				>
					Перейти к анкете здоровья
				</DenteButton>
			)}
		</div>
	);
});

SelfCheckinConsentsSection.displayName = "SelfCheckinConsentsSection";
