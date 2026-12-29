import React from "react";
import {
	type DocumentKind,
	type DocumentStatus,
	type GeneratedDocument,
	MAX_SAFE_RUB_ABS,
	formatDateRu,
	formatKopecksHumanRu,
	rublesToKopecks,
} from "@dental/shared";
import { clientLogger } from "../../../services/logging/clientLogger";
import { showToast } from "../../GlobalToast";
import { ResponsiveModalSurface } from "../../ui/index.js";
import { MobileDocumentPreviewMatrix } from "./MobileDocumentPreviewMatrix";
import { MobileDocumentPreviewThumbBar } from "./MobileDocumentPreviewThumbBar";

export interface MobileDocumentPreviewSheetProps {
	readonly document: GeneratedDocument | null;
	readonly isOpen: boolean;
	readonly onClose: () => void;
	readonly onPrint: (doc: GeneratedDocument) => void;
	readonly onSharePdf: (doc: GeneratedDocument) => void;
	readonly onOpenHtml?: ((doc: GeneratedDocument) => void) | undefined;
	readonly onViewAuditFacts?: ((doc: GeneratedDocument) => void) | undefined;
	readonly onVerifyAndIssue?: ((doc: GeneratedDocument) => void) | undefined;
	readonly documentLabels?: Record<DocumentKind, string> | undefined;
	readonly documentStatusLabels?: Record<DocumentStatus, string> | undefined;
	readonly money?: ((val: number | null | undefined) => string) | undefined;
	readonly formatShortDate?: ((date: string | null | undefined) => string) | undefined;
	readonly clinicTimezone?: string | null | undefined;
	readonly activePatientName?: string | undefined;
	readonly activePatientPhone?: string | null | undefined;
	readonly activeDoctorName?: string | undefined;
}

export function MobileDocumentPreviewSheet({
	document,
	isOpen,
	onClose,
	onPrint,
	onSharePdf,
	onOpenHtml,
	onViewAuditFacts,
	onVerifyAndIssue,
	documentLabels,
	documentStatusLabels,
	money,
	formatShortDate,
	clinicTimezone,
	activePatientName,
	activePatientPhone,
	activeDoctorName,
}: MobileDocumentPreviewSheetProps): React.JSX.Element | null {
	if (!isOpen || !document) return null;

	const formatRub = (val: number | null | undefined) =>
		typeof money === "function"
			? money(val)
			: val == null || !Number.isFinite(val) || Math.abs(val) > MAX_SAFE_RUB_ABS
				? "0 ₽"
				: formatKopecksHumanRu(rublesToKopecks(val));
	const formatDate = (val: string | null | undefined) =>
		typeof formatShortDate === "function"
			? formatShortDate(val)
			: formatDateRu(val, clinicTimezone);

	const isEds = Boolean(document.doctorSignedAt || document.cryptoSignaturePkcs7);
	const isDraft = document.status === "draft";
	const isVoided = document.status === "voided";
	const docLabel = documentLabels?.[document.kind] ?? document.title ?? "Документ";

	const handleShare = async () => {
		try {
			if (navigator.share) {
				await navigator.share({ title: docLabel, text: `Медицинский документ: ${docLabel} для ${activePatientName || "пациента"}`, url: window.location.href });
			} else {
				onSharePdf(document);
			}
		} catch (err: unknown) {
			clientLogger.warn("[MobileDocumentPreviewSheet] Native share fallback to PDF:", err);
			onSharePdf(document);
		}
	};

	const handleSendWhatsApp = () => {
		const raw = (activePatientPhone || "").replace(/[^\d]/g, "");
		if (raw) {
			const phone = raw.startsWith("8") && raw.length === 11 ? "7" + raw.slice(1) : raw;
			window.open(`https://wa.me/${phone}?text=${encodeURIComponent(`Здравствуйте! Ваш документ из клиники: ${docLabel}.`)}`, "_blank");
		} else {
			showToast("Укажите номер телефона пациента для отправки через WhatsApp", "warning");
		}
	};

	return (
		<ResponsiveModalSurface
			open={isOpen}
			onClose={onClose}
			title={docLabel}
			subtitle={formatDate(document.issuedAt ?? document.doctorSignedAt)}
			size="md"
			testId="mobile-document-preview-sheet"
			footer={
				<MobileDocumentPreviewThumbBar
					document={document}
					isDraft={isDraft}
					onVerifyAndIssue={onVerifyAndIssue}
					onPrint={onPrint}
					onSendWhatsApp={handleSendWhatsApp}
					onShare={handleShare}
				/>
			}
		>
			<MobileDocumentPreviewMatrix
				document={document}
				docLabel={docLabel}
				activePatientName={activePatientName}
				activeDoctorName={activeDoctorName}
				isEds={isEds}
				isDraft={isDraft}
				isVoided={isVoided}
				statusLabel={documentStatusLabels?.[document.status] ?? document.status}
				formatRub={formatRub}
				formatDate={formatDate}
				onOpenHtml={onOpenHtml}
				onViewAuditFacts={onViewAuditFacts}
			/>
		</ResponsiveModalSurface>
	);
}
