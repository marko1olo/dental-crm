import React from "react";
import { AlertTriangle, CheckCircle2, Clock, QrCode } from "lucide-react";
import {
	generateThermalRefundReceiptText,
	sanitizeSignatureSvg,
	type PartialRefundCalculationResult,
} from "@dental/shared";
import { generateQrCodeSvg } from "../../../portal/patientCabinet/patientCabinetEngine";
import type { RefundClinicInfo, RefundFiscalInfo } from "./types";

export interface RefundReceiptVerificationViewProps {
	readonly completedResult: PartialRefundCalculationResult;
	readonly clinicInfo: RefundClinicInfo;
	readonly receiptQrPayload: string;
	readonly fiscalInfo: RefundFiscalInfo | null;
}

export const RefundReceiptVerificationView: React.FC<RefundReceiptVerificationViewProps> = ({
	completedResult,
	clinicInfo,
	receiptQrPayload,
	fiscalInfo,
}) => {
	return (
		<div className="space-y-4">
			{fiscalInfo?.needsLedgerReconciliation === true ? (
				<div
					role="alert"
					data-testid="refund-ledger-reconciliation-warning"
					className="p-4 rounded-2xl bg-[var(--warn-bg)] border border-[var(--warn-fg)]/30 flex items-start gap-3 text-[var(--warn-fg)]"
				>
					<AlertTriangle className="w-6 h-6 shrink-0 text-[var(--warn-fg)] mt-0.5" />
					<div>
						<div className="font-bold text-sm">Чек напечатан — проверьте учёт</div>
						<div className="text-xs opacity-95 mt-0.5">
							{fiscalInfo.fiscalWarning ||
								"Чек возврата уже напечатан на кассе, но обновление учёта требует сверки. Не печатайте чек повторно — проверьте остаток кассы и статус оплаты."}
						</div>
					</div>
				</div>
			) : (
				<div className="p-4 rounded-2xl bg-[var(--ok-bg)] border border-[var(--ok-fg)]/30 flex items-center gap-3 text-[var(--ok-fg)]">
					<CheckCircle2 className="w-6 h-6 shrink-0 text-[var(--ok-fg)]" />
					<div>
						<div className="font-bold text-sm">Возврат проведён в кассе</div>
						<div className="text-xs opacity-90">
							{fiscalInfo?.isOfflineBuffered
								? "Чек возврата поставлен в очередь печати. Комиссия врача удержана."
								: "Чек возврата оформлен на кассе. Комиссия врача удержана."}
						</div>
					</div>
				</div>
			)}

			<div className="flex flex-col sm:flex-row gap-4 items-start">
				{/* Thermal ASCII Receipt Paper */}
				<div className="flex-1 bg-[var(--paper-soft,#f8fafc)] text-[var(--ink)] font-mono text-[11px] p-4 rounded-xl border border-[var(--line)] shadow-inner space-y-1 w-full whitespace-pre-wrap">
					{generateThermalRefundReceiptText(completedResult, clinicInfo)}
				</div>

				{/* QR Code & Verification */}
				<div className="w-full sm:w-56 flex flex-col items-center gap-3 p-4 rounded-xl border border-[var(--border,#e2e8f0)] bg-[var(--paper-soft,#f8fafc)] text-center">
					<div className="font-bold text-xs text-[var(--ink)] flex items-center gap-1.5">
						<QrCode className="w-4 h-4 text-[var(--primary-text)]" />
						<span>QR-код чека ФНС</span>
					</div>

					{receiptQrPayload ? (
						<div
							className="p-2 rounded-xl border border-[var(--line)] shadow-sm bg-white dark:bg-white text-black"
							data-preserve-white="true"
							dangerouslySetInnerHTML={{
								__html: sanitizeSignatureSvg(generateQrCodeSvg(receiptQrPayload, {
									size: 140,
									colorDark: "#111827",
									colorLight: "#ffffff",
								})),
							}}
						/>
					) : (
						<div className="w-[140px] h-[140px] p-2 bg-[var(--paper-soft)] rounded-xl border border-dashed border-[var(--line)] flex flex-col items-center justify-center text-center text-[10px] text-[var(--muted)]">
							<Clock className="w-6 h-6 mb-1 text-amber-500" />
							<span>Чек буферизован</span>
							<span className="font-mono mt-0.5 text-[9px]">{fiscalInfo?.queueId ? `№ ${fiscalInfo.queueId.slice(-8)}` : "Офлайн"}</span>
						</div>
					)}

					<div className="text-[10px] text-[var(--muted,#64748b)] font-mono">
						{fiscalInfo?.isOfflineBuffered ? (
							<>
								<div>
									Чек в очереди:{" "}
									<span className="font-bold text-[var(--ink)]">
										№ {fiscalInfo?.queueId || "Буферизован"}
									</span>
								</div>
								<span className="block text-[var(--warn-fg)] font-sans font-bold mt-0.5">
									(Отложенная фискализация / Буфер ОФД)
								</span>
							</>
						) : (
							<>
								{fiscalInfo?.fnSerial && <div>ФН: {fiscalInfo.fnSerial}</div>}
								<div>
									ФД: {fiscalInfo?.fiscalDocNumber || "—"} • ФПД: {fiscalInfo?.fiscalSign || "—"}
								</div>
								{fiscalInfo?.ofdUrl && (
									<a
										href={fiscalInfo.ofdUrl}
										target="_blank"
										rel="noopener noreferrer"
										className="block text-[var(--primary-text)] underline mt-1 font-sans font-medium hover:opacity-80"
									>
										Проверить чек в ОФД ↗
									</a>
								)}
							</>
						)}
					</div>
				</div>
			</div>
		</div>
	);
};
