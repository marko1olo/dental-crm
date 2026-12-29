/**
 * ═══════════════════════════════════════════════════════════════════════════
 * DOCUMENTS A4 PRINT PREVIEW & FOCUS EDITOR (apps/web/src/documentsView/DocumentsA4PrintPreview.tsx)
 * Architecture: Depth-1 Focus Editor + Strict A4 Paper Sheet Preview (210mm x 297mm)
 * Compliance: Mandates 8b, 8e, 8k, 8n | Zero Cartoon Emojis | Vector Lucide Icons
 * ═══════════════════════════════════════════════════════════════════════════
 */

import React, { useEffect, useRef } from "react";
import {
	CheckCircle2,
	ChevronLeft,
	Download,
	FileText,
	Printer,
	Shield,
} from "lucide-react";
import { normalizedDocumentKind } from "../AppHelpers";
import { DocumentFormSwitch } from "../components/documents/tabs/DocumentFormSwitch";
import { DentePatientLocaleQuickSwitcher } from "../components/print/DentePatientLocaleQuickSwitcher.js";
import { resolvePatientPreferredLocale } from "../components/print/patientLocalePersistence.js";
import { resolvePrintI18nText } from "../components/print/printLocaleHelper.js";
import { useClinicLocale } from "../i18n/ClinicLocaleContext.js";
import { clientLogger } from "../services/logging/clientLogger.js";
import { DenteButton, DenteSelect } from "../components/ui";
import type { DocumentsA4PrintPreviewProps } from "./types";

export function DocumentsA4PrintPreview({
	isEditingInFocus = false,
	onCloseFocus,
	selectedDocumentKind = "dental_medical_card",
	setSelectedDocumentKind,
	isCreating = false,
	onCreateDocument,
	documentLabels,
	sanitizedDocumentFactoryGroups,
	documentCreateSavingKind,
	selectedDocumentCreateGuidanceId = "document-create-selected-guidance",
	patient,
	doctorName,
	clinicName,
	clinicProfileDraft,
	onPrint,
	onDownloadPdf,
	formProps,
	children,
	className = "",
}: DocumentsA4PrintPreviewProps) {
	const isSelectedDocumentCreating =
		isCreating || documentCreateSavingKind === selectedDocumentKind;

	const currentTitle =
		documentLabels?.[selectedDocumentKind] ?? selectedDocumentKind;
	const draftClinicName =
		typeof clinicProfileDraft?.clinicName === "string"
			? clinicProfileDraft.clinicName
			: "";
	const draftLegalName =
		typeof clinicProfileDraft?.legalName === "string"
			? clinicProfileDraft.legalName
			: "";
	const resolvedClinicName: string =
		clinicName?.trim() ||
		draftClinicName.trim() ||
		draftLegalName.trim() ||
		"";

	const {
		clinicDefaultLocale,
		patientPreferredLocale,
		patientDirection,
		setPatientPreferredLocale,
		tPatient,
	} = useClinicLocale();
	const savedPatientLocale = resolvePatientPreferredLocale(patient);
	const userTouchedLocaleRef = useRef(false);
	const focusPatientId = patient?.id ?? null;

	useEffect(() => {
		userTouchedLocaleRef.current = false;
	}, [focusPatientId]);

	useEffect(() => {
		if (!isEditingInFocus || userTouchedLocaleRef.current) return;
		const targetLocale = savedPatientLocale ?? clinicDefaultLocale;
		void setPatientPreferredLocale(targetLocale).catch((err: unknown) => {
			clientLogger.warn("[DocumentsA4PrintPreview] Failed to hydrate patient preferredLocale:", err);
		});
	}, [
		isEditingInFocus,
		focusPatientId,
		savedPatientLocale,
		clinicDefaultLocale,
		setPatientPreferredLocale,
	]);

	const patientFieldLabel = resolvePrintI18nText(tPatient, "print.patientLabel", "Пациент");
	const doctorFieldLabel = resolvePrintI18nText(tPatient, "print.doctorLabel", "Врач");

	if (!isEditingInFocus) {
		return null;
	}

	return (
		<div
			className={`document-focus-editor-wrapper bg-[var(--paper,#ffffff)] rounded-xl border border-[var(--line,#e2e8f0)] p-4 shadow-2xs my-3 ${className}`.trim()}
			data-testid="document-focus-editor"
		>
			{/* Anchor preservation node for root workspace identifier */}
			<span id="documents" className="sr-only" aria-hidden="true" />

			{/* Top Navigation & Actions Bar (1 Row, Depth 1) */}
			<div className="flex items-center justify-between pb-3 mb-4 border-b border-[var(--line,#e2e8f0)] gap-3 flex-wrap">
				<DenteButton
					type="button"
					variant="secondary"
					size="md"
					onClick={() => onCloseFocus?.()}
					data-testid="btn-close-focus-editor"
					leftIcon={<ChevronLeft className="w-4 h-4 shrink-0" aria-hidden="true" />}
				>
					Назад в каталог бланков
				</DenteButton>

				<div className="flex items-center gap-2">
					<Shield
						size={15}
						className="text-[var(--teal,#0d9488)] shrink-0"
						aria-hidden="true"
					/>
					<span className="text-sm font-bold text-[var(--ink,#0f172a)]">
						{currentTitle}
					</span>
					<span className="text-[11px] font-mono px-2 py-0.5 rounded-md bg-[var(--paper-soft,#f1f5f9)] border border-[var(--line,#e2e8f0)] text-[var(--muted,#64748b)]">
						A4 • 210×297 мм
					</span>
				</div>

				<div className="flex items-center gap-2">
					{onPrint && (
						<DenteButton
							type="button"
							variant="secondary"
							size="md"
							onClick={onPrint}
							leftIcon={<Printer className="w-4 h-4 shrink-0" aria-hidden="true" />}
						>
							Печать A4
						</DenteButton>
					)}

					{onDownloadPdf && (
						<DenteButton
							type="button"
							variant="secondary"
							size="md"
							onClick={onDownloadPdf}
							leftIcon={<Download className="w-4 h-4 shrink-0" aria-hidden="true" />}
						>
							Скачать PDF
						</DenteButton>
					)}

					<DenteButton
						variant="secondary"
						size="md"
						type="button"
						loading={isSelectedDocumentCreating}
						aria-describedby={selectedDocumentCreateGuidanceId}
						onClick={() => {
							if (documentCreateSavingKind) return;
							const targetKind = normalizedDocumentKind(selectedDocumentKind);
							void onCreateDocument?.(targetKind);
						}}
						data-testid="btn-create-selected-document"
						leftIcon={<FileText className="w-4 h-4 shrink-0 text-[var(--teal)]" aria-hidden="true" />}
					>
						{isSelectedDocumentCreating ? "Сохраняем" : "Сохранить бланк"}
					</DenteButton>
				</div>
			</div>

			{/* One-tap patient document language switcher (does not alter clinician staffUiLocale) */}
			<div className="no-print mb-3 flex items-center justify-between gap-2 flex-wrap">
				<DentePatientLocaleQuickSwitcher
					compact
					patientId={focusPatientId}
					savedPreferredLocale={savedPatientLocale}
					onLocaleChange={() => {
						userTouchedLocaleRef.current = true;
					}}
					testIdPrefix="focus-preview-patient-locale"
				/>
			</div>

			{/* Strict A4 Document Sheet Header Summary */}
			<div
				dir={patientDirection}
				lang={patientPreferredLocale}
				data-patient-locale={patientPreferredLocale}
				data-print-direction={patientDirection}
				data-testid="documents-focus-a4-summary"
				className="mb-4 p-3.5 rounded-xl bg-[var(--paper-soft,#f8fafc)] border border-[var(--line,#e2e8f0)] flex items-center justify-between gap-4 flex-wrap"
			>
				<div className="flex items-center gap-3">
					<div className="w-8 h-8 rounded-lg bg-[var(--paper,#ffffff)] border border-[var(--line,#e2e8f0)] flex items-center justify-center text-[var(--teal,#0d9488)]">
						<CheckCircle2 size={16} aria-hidden="true" />
					</div>
					<div>
						{resolvedClinicName ? (
							<div className="text-xs font-bold text-[var(--ink,#0f172a)]">
								{resolvedClinicName}
							</div>
						) : null}
						<div className="text-[11px] text-[var(--muted,#64748b)]">
							{patientFieldLabel}:{" "}
							<strong className="text-[var(--ink,#0f172a)]">
								{patient?.fullName ?? "Не выбран (общий шаблон)"}
							</strong>
							{doctorName ? ` • ${doctorFieldLabel}: ${doctorName}` : ""}
						</div>
					</div>
				</div>

				<div className="text-[11px] text-[var(--muted,#64748b)] font-medium">
					Строгий печатный стандарт МЗ РФ / ФНС (без декоративных символов)
				</div>
			</div>

			{/* Form Factory & Switch */}
			<section
				className="document-factory"
				dir={patientDirection}
				lang={patientPreferredLocale}
				aria-label="Быстро создать документ"
			>
				<div className="document-factory-toolbar document-factory-selected-kind mb-3 hidden">
					<DenteSelect
						id="document-kind-selector"
						testId="select-document-kind"
						value={selectedDocumentKind}
						onChange={(val) =>
							setSelectedDocumentKind?.(normalizedDocumentKind(val))
						}
						options={(sanitizedDocumentFactoryGroups ?? []).flatMap((group) =>
							(group?.kinds ?? []).map((kind) => ({
								value: kind,
								label: documentLabels?.[kind] ?? kind,
							})),
						)}
					/>
				</div>

				{formProps ? (
					<DocumentFormSwitch
						{...formProps}
						selectedDocumentKind={selectedDocumentKind}
					/>
				) : (
					children
				)}
			</section>
		</div>
	);
}

export default DocumentsA4PrintPreview;
