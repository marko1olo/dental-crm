import React from "react";
import type { GeneratedDocument, DocumentKind, DocumentStatus } from "@dental/shared";
import { CheckCircle2, FileSignature, FileText, Printer, ShieldCheck } from "lucide-react";
import { CANONICAL_DOCUMENT_STATUS_LABELS } from "../../../documents/documentAutonomy";
import { formatLegalSignatureClassLabel } from "../../../../features/medlegal/medlegalCopyHelpers";
import { DenteButton } from "../../../ui";

export interface PatientDocumentItemCardProps {
	doc: GeneratedDocument;
	documentLabels?: Record<string, string> | undefined;
	documentStatusLabels?: Record<string, string> | undefined;
	formatShortDate?: ((d: string | number | Date) => string) | undefined;
	money?: ((val: number) => string) | undefined;
	onAuditDoc: (docId: string) => void;
	onOpenDocHtml: (docId: string) => void;
	onDownloadPdf: (docId: string) => void;
	onTabletSign?: ((doc: GeneratedDocument) => void) | undefined;
	onRequestIssue?: ((doc: GeneratedDocument) => void) | undefined;
	onFreezeDoc?: ((docId: string) => void) | undefined;
	frozenShaOverride?: string | undefined;
	freezingDocId?: string | null | undefined;
}

export const PatientDocumentItemCard: React.FC<PatientDocumentItemCardProps> = ({
	doc,
	documentLabels,
	documentStatusLabels,
	formatShortDate,
	money,
	onAuditDoc,
	onOpenDocHtml,
	onDownloadPdf,
	onTabletSign,
	onRequestIssue,
	onFreezeDoc,
	frozenShaOverride,
	freezingDocId,
}) => {
	const kindLabel = documentLabels?.[doc.kind] ?? doc.kind;
	const isIssued = doc.status === "issued";
	const isDraft = doc.status === "draft";
	const isSignedSms = String(doc.signatureAttestation?.mode ?? "").includes("sms") || doc.signatureAttestation?.mode === "simple_electronic_signature";
	const hasUkeP = Boolean(doc.cryptoSignaturePkcs7 || doc.doctorSignedAt);
	const effectiveFrozenSha = frozenShaOverride ?? doc.frozenPdfSha256 ?? null;
	const signatureClassLabel = doc.legalSignatureClass
		? formatLegalSignatureClassLabel(doc.legalSignatureClass)
		: null;

	return (
		<div
			className="p-3 sm:p-3.5 rounded-xl bg-[var(--paper-soft)] border border-[var(--line)] flex flex-col sm:flex-row sm:items-center justify-between gap-3 transition-colors hover:border-[var(--teal-border)] mb-2"
			data-testid={`patient-doc-row-${doc.id}`}
		>
			<div className="flex flex-col gap-1 min-w-0">
				<div className="flex items-center gap-2 flex-wrap">
					<strong className="text-xs sm:text-sm font-bold text-[var(--ink)] break-words">{doc.title || kindLabel}</strong>
					{isDraft && (
						<span className="text-[11px] px-2 py-0.5 rounded-md font-bold bg-[var(--warn-bg)] text-[var(--warn-fg)] border border-[var(--warn-fg)]/70 inline-flex items-center gap-1" data-testid={`badge-requires-signature-${doc.id}`}>
							<FileSignature size={11} className="text-current shrink-0" />
							<span>Требуется подпись</span>
						</span>
					)}
					{isIssued && (
						<span className="text-[11px] px-2 py-0.5 rounded-md font-bold bg-[var(--ok-bg)] text-[var(--ok-fg)] border border-[var(--ok-fg)]/40 inline-flex items-center gap-1" data-testid={`badge-issued-${doc.id}`}>
							<CheckCircle2 size={11} className="text-current shrink-0" />
							<span>Выдан</span>
						</span>
					)}
					{(isSignedSms || doc.signatureSvg || doc.signatureAttestation?.mode === "simple_electronic_signature") && (
						<span className="text-[11px] px-2 py-0.5 rounded-md font-bold bg-[var(--teal-surface)] text-[var(--teal-text)] border border-[var(--teal-border)] inline-flex items-center gap-1" data-testid={`badge-signed-pep-${doc.id}`}>
							<CheckCircle2 size={11} className="text-current shrink-0" />
							<span>Подписано ПЭП</span>
						</span>
					)}
					{hasUkeP && (
						<span className="text-[11px] px-2 py-0.5 rounded-md font-semibold bg-[var(--info-bg)] text-[var(--info-fg)] border border-[var(--info-fg)]/40 inline-flex items-center gap-1">
							<ShieldCheck size={11} className="text-current shrink-0" />
							<span>УКЭП</span>
						</span>
					)}
					{isIssued && doc.issuedSnapshotSha256 && (
						<span className="text-[11px] px-2 py-0.5 rounded-md font-bold bg-[var(--violet-50)] text-[var(--violet-700)] border border-[var(--violet-200)] inline-flex items-center gap-1" data-testid={`badge-archive-${doc.id}`}>
							<ShieldCheck size={11} className="text-current shrink-0" />
							<span>Архив</span>
						</span>
					)}
					{effectiveFrozenSha && (
						<span className="text-[11px] px-2 py-0.5 rounded-md font-semibold bg-[var(--ok-bg)] text-[var(--ok-fg)] border border-[var(--ok-fg)]/40 inline-flex items-center gap-1" title={`Контрольная сумма: ${effectiveFrozenSha}`}>
							<ShieldCheck size={11} className="text-current shrink-0" />
							<span>Неизменяемый PDF</span>
						</span>
					)}
					{signatureClassLabel && (
						<span className="text-[11px] px-2 py-0.5 rounded-md font-medium bg-[var(--paper)] text-[var(--ink-2)] border border-[var(--line)] inline-flex items-center gap-1">
							<span>{signatureClassLabel}</span>
						</span>
					)}
				</div>

				<div className="text-[11.5px] text-[var(--muted)] flex items-center gap-2 flex-wrap">
					<span>{kindLabel}</span>
					{doc.issuedAt && <span>· от {formatShortDate ? formatShortDate(doc.issuedAt) : String(doc.issuedAt)}</span>}
					{doc.totalAmountRub != null && <span>· {money ? money(doc.totalAmountRub) : `${doc.totalAmountRub} ₽`}</span>}
					{doc.issuedSnapshotSha256 && (
						<code className="text-[10.5px] bg-[var(--paper)] px-1 rounded border border-[var(--line)]">
							{doc.issuedSnapshotSha256.slice(0, 10)}
						</code>
					)}
				</div>
			</div>

			<div className="flex items-center gap-1.5 flex-wrap shrink-0">
				<DenteButton type="button" variant="secondary" size="sm" onClick={() => onAuditDoc(doc.id)} className="px-2.5 hover:border-[var(--teal-border)] text-xs font-semibold gap-1.5 shadow-2xs" data-testid={`btn-patient-audit-doc-${doc.id}`} leftIcon={<ShieldCheck size={13} className="text-[var(--teal-text)]" />}>
					<span>Аудит</span>
				</DenteButton>
				<DenteButton type="button" variant="secondary" size="sm" onClick={() => onOpenDocHtml(doc.id)} className="px-2.5 text-[var(--muted)] hover:text-[var(--ink)] text-xs font-semibold gap-1.5" data-testid={`btn-patient-open-doc-${doc.id}`} leftIcon={<FileText size={13} />}>
					<span>Открыть</span>
				</DenteButton>
				<DenteButton type="button" variant="secondary" size="sm" onClick={() => onDownloadPdf(doc.id)} className="px-2.5 text-xs font-semibold gap-1.5" data-testid={`btn-patient-pdf-doc-${doc.id}`} leftIcon={<Printer size={13} className="text-[var(--teal-text)]" />}>
					<span>Печать / PDF</span>
				</DenteButton>
				{!effectiveFrozenSha && doc.status !== "voided" && onFreezeDoc ? (
					<DenteButton
						type="button"
						variant="secondary"
						size="sm"
						loading={freezingDocId === doc.id}
						onClick={() => onFreezeDoc(doc.id)}
						className="px-2.5 text-xs font-semibold gap-1.5"
					>
						<span>Зафиксировать PDF</span>
					</DenteButton>
				) : null}
				{isDraft && (
					<>
						<DenteButton type="button" variant="secondary" size="sm" onClick={() => onTabletSign?.(doc)} className="px-2.5 border-[var(--teal-border)] text-[var(--teal-text)] text-xs font-semibold gap-1.5 shadow-2xs" data-testid={`btn-patient-tablet-sign-${doc.id}`} leftIcon={<FileSignature size={13} />}>
							<span>Подписать (ПЭП)</span>
						</DenteButton>
						<DenteButton type="button" variant="secondary" size="sm" onClick={() => onRequestIssue?.(doc)} className="px-3 text-xs font-semibold gap-1.5 shadow-2xs" data-testid={`btn-patient-issue-doc-${doc.id}`} leftIcon={<FileSignature size={13} />}>
							<span>Выдать</span>
						</DenteButton>
					</>
				)}
			</div>
		</div>
	);
};
