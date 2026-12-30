/**
 * JournalReceiptCard.tsx — Inline REMD registration receipt viewer (Modal Depth = 1).
 * Renders honest loading, empty/404, error+retry, and verified receipt details without dev jargon.
 */

import React from "react";
import { AlertCircle, CheckCircle2, Clock, RefreshCw, X } from "lucide-react";
import { formatDateTimeRu, type EgiszRemdRegistrationReceipt } from "@dental/shared";
import { CopyableValue, DenteBadge, DenteButton } from "../../../ui";

export interface JournalReceiptCardProps {
	readonly receipt: EgiszRemdRegistrationReceipt | null;
	readonly isLoading?: boolean | undefined;
	readonly error?: string | null | undefined;
	readonly clinicTimezone?: string | undefined;
	readonly onRetry?: (() => void) | undefined;
	readonly onClose: () => void;
}

export const JournalReceiptCard: React.FC<JournalReceiptCardProps> = ({
	receipt,
	isLoading = false,
	error = null,
	clinicTimezone,
	onRetry,
	onClose,
}) => {
	if (!isLoading && !error && !receipt) {
		return null;
	}

	const isVerified = receipt?.operatorSignature.verificationStatus === "VERIFIED_VALID";
	const registeredLabel = receipt
		? formatDateTimeRu(receipt.registeredAt, clinicTimezone)
		: "—";

	return (
		<section
			data-testid="journal-receipt-card"
			aria-label="Квитанция о регистрации документа в РЭМД"
			className="p-4 rounded-xl bg-[var(--paper-soft)] border border-[var(--line)] space-y-3"
		>
			<div className="flex items-start justify-between gap-3">
				<div className="min-w-0 space-y-0.5">
					<div className="flex flex-wrap items-center gap-2">
						<h4 className="m-0 text-sm font-semibold text-[var(--ink)]">
							Квитанция о регистрации в РЭМД
						</h4>
						{receipt ? (
							<DenteBadge
								tone={isVerified ? "success" : "warning"}
								icon={
									isVerified ? (
										<CheckCircle2 className="w-3.5 h-3.5" strokeWidth={1.75} />
									) : (
										<Clock className="w-3.5 h-3.5" strokeWidth={1.75} />
									)
								}
							>
								{isVerified ? "Подтверждена" : "Ожидает подтверждения"}
							</DenteBadge>
						) : null}
					</div>
					{receipt ? (
						<p className="m-0 text-xs text-[var(--ink-muted)]">{receipt.docTypeTitle}</p>
					) : null}
				</div>
				<DenteButton
					variant="ghost"
					size="sm"
					onClick={onClose}
					aria-label="Скрыть квитанцию"
					data-testid="journal-receipt-close-btn"
					className="shrink-0"
					leftIcon={<X className="w-4 h-4" strokeWidth={1.75} />}
				/>
			</div>

			{isLoading ? (
				<div className="flex items-center gap-2 text-xs text-[var(--ink-muted)] py-1">
					<RefreshCw className="w-4 h-4 animate-spin text-[var(--primary-text)] shrink-0" strokeWidth={1.75} />
					<span>Загружаем квитанцию из реестра</span>
				</div>
			) : error ? (
				<div className="flex flex-wrap items-center justify-between gap-2 text-xs">
					<div className="flex items-center gap-2 text-[var(--bad-fg)] min-w-0">
						<AlertCircle className="w-4 h-4 shrink-0" strokeWidth={1.75} />
						<span>{error}</span>
					</div>
					{onRetry ? (
						<DenteButton
							variant="secondary"
							size="sm"
							onClick={onRetry}
							data-testid="journal-receipt-retry-btn"
							leftIcon={<RefreshCw className="w-3.5 h-3.5" strokeWidth={1.75} />}
						>
							Повторить
						</DenteButton>
					) : null}
				</div>
			) : receipt ? (
				<div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3 text-xs">
					<div className="min-w-0 space-y-0.5">
						<div className="text-[var(--ink-muted)]">Номер документа в РЭМД</div>
						<div className="font-mono font-medium text-[var(--ink)] break-all">
							<CopyableValue value={receipt.remdDocumentId} />
						</div>
					</div>
					<div className="min-w-0 space-y-0.5">
						<div className="text-[var(--ink-muted)]">Номер квитанции</div>
						<div className="font-mono font-medium text-[var(--ink)] break-all">
							{receipt.receiptId ? <CopyableValue value={receipt.receiptId} /> : "—"}
						</div>
					</div>
					<div className="min-w-0 space-y-0.5">
						<div className="text-[var(--ink-muted)]">Дата регистрации</div>
						<div className="font-mono tabular-nums text-[var(--ink)]">{registeredLabel}</div>
					</div>
					<div className="min-w-0 space-y-0.5">
						<div className="text-[var(--ink-muted)]">Номер отправки</div>
						<div className="font-mono text-[var(--ink)] break-all">
							<CopyableValue value={receipt.remdTransactionId} />
						</div>
					</div>
					<div className="min-w-0 space-y-0.5">
						<div className="text-[var(--ink-muted)]">Подпись врача</div>
						<div className="text-[var(--ink)] truncate" title={receipt.doctorCertSubject}>
							{receipt.doctorCertSubject || "—"}
						</div>
						{receipt.doctorCertSerial ? (
							<div className="font-mono text-[11px] text-[var(--ink-muted)] truncate" title={receipt.doctorCertSerial}>
								Сертификат: {receipt.doctorCertSerial}
							</div>
						) : null}
					</div>
					<div className="min-w-0 space-y-0.5">
						<div className="text-[var(--ink-muted)]">Оператор</div>
						<div className="text-[var(--ink)]">{receipt.operatorSignature.operatorName}</div>
					</div>
				</div>
			) : null}
		</section>
	);
};
