/**
 * apps/web/src/components/documents/studio/DocumentsStudioHeader.tsx
 *
 * Каноническая шапка Студии документов и печати DENTE CRM (Мандат 8am, 8e & Apple HIG).
 * Компактная полоса (высота <= 52px), брендинг, бейдж пациента, быстрый экспорт и закрытие.
 */

import React from "react";
import { Clock, Download, Send, ShieldCheck, UserRound, X } from "lucide-react";
import type { SupportedUiLocale } from "../../../i18n/types.js";
import { DenteBadge, DenteButton } from "../../ui/index.js";
import { DentePatientLocaleQuickSwitcher } from "../../print/DentePatientLocaleQuickSwitcher.js";
import type { DocumentPackageKey } from "../../consents/consentCatalogData";

export interface DocumentsStudioHeaderProps {
	readonly patientFullName: string;
	readonly hasPatientSelected?: boolean | undefined;
	readonly isPatientLoading?: boolean | undefined;
	readonly patientId?: string | null | undefined;
	readonly savedPreferredLocale?: SupportedUiLocale | null | undefined;
	readonly onLocaleChange?: ((locale: SupportedUiLocale) => void) | undefined;
	readonly onDownloadTxt: () => void;
	readonly onSendMessenger: () => void;
	readonly onClose: () => void;
	readonly activePackage?: DocumentPackageKey;
	readonly stampBadge?: React.ReactNode;
}

export const DocumentsStudioHeader: React.FC<DocumentsStudioHeaderProps> = ({
	patientFullName,
	hasPatientSelected,
	isPatientLoading = false,
	patientId = null,
	savedPreferredLocale,
	onLocaleChange,
	onDownloadTxt,
	onSendMessenger,
	onClose,
	activePackage,
	stampBadge,
}) => {
	const isTax = activePackage === "tax_certificate";
	const isConsent = activePackage === "informed_consent";
	const isPdn = activePackage === "pdn_consent";
	const isEgiszRefusal = activePackage === "egisz_refusal";
	const resolvedHasPatient =
		hasPatientSelected ??
		(Boolean(patientFullName.trim()) && patientFullName.trim() !== "Пациент не выбран");

	return (
		<header className="dente-docs-studio-header">
			<div className="dente-docs-header-branding">
				<div className="dente-docs-header-icon">
					<ShieldCheck size={18} />
				</div>
				<h2 id="dente-docs-studio-title" className="dente-docs-header-title">
					<span className="hidden sm:inline">
						{isTax
							? "Справка для налогового вычета"
							: isPdn
								? "Согласие на обработку данных"
								: isEgiszRefusal
									? "Отказ от передачи в госреестр"
									: isConsent
										? "Согласия и договоры"
										: "Студия документов и печати"}
					</span>
					<span className="sm:hidden font-semibold">
						{isTax
							? "Налоговый вычет"
							: isPdn
								? "Согласие ПДн"
								: isEgiszRefusal
									? "Отказ от госреестра"
									: isConsent
										? "Согласия"
										: "Документы"}
					</span>
				</h2>

				{stampBadge}

				<div className="dente-docs-header-badge-wrap inline-flex shrink-0">
					{isPatientLoading ? (
						<DenteBadge tone="neutral" icon={<Clock className="w-3 h-3" />}>
							Загрузка пациента...
						</DenteBadge>
					) : resolvedHasPatient ? (
						<DenteBadge tone="neutral" icon={<UserRound className="w-3 h-3 text-[var(--ink-muted)]" />}>
							{patientFullName}
						</DenteBadge>
					) : (
						<DenteBadge tone="warning" icon={<UserRound className="w-3 h-3" />}>
							Пациент не выбран
						</DenteBadge>
					)}
				</div>
			</div>

			<div className="dente-docs-header-actions">
				<div className="hidden lg:block shrink-0">
					<DentePatientLocaleQuickSwitcher
						compact
						showLabel={false}
						patientId={patientId}
						savedPreferredLocale={savedPreferredLocale}
						onLocaleChange={onLocaleChange}
						testIdPrefix="studio-header-patient-locale"
					/>
				</div>

				<DenteButton
					type="button"
					variant="secondary"
					size="md"
					onClick={onDownloadTxt}
					leftIcon={<Download className="w-4 h-4" />}
					className="hidden md:inline-flex"
					title="Экспорт текста документа"
				>
					Экспорт
				</DenteButton>

				<DenteButton
					type="button"
					variant="secondary"
					size="md"
					onClick={onSendMessenger}
					leftIcon={<Send className="w-4 h-4" />}
					className="hidden md:inline-flex"
					title="Отправить пациенту в мессенджер"
				>
					В мессенджер
				</DenteButton>

				<DenteButton
					type="button"
					variant="ghost"
					size="md"
					onClick={onClose}
					leftIcon={<X className="w-4 h-4" />}
					aria-label="Закрыть"
				/>
			</div>
		</header>
	);
};

DocumentsStudioHeader.displayName = "DocumentsStudioHeader";
