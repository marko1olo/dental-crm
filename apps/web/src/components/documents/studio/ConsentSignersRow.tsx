/**
 * apps/web/src/components/documents/studio/ConsentSignersRow.tsx
 *
 * Блок электронной подписи на экране (Canvas) и реквизитов сторон (Мандаты 8e, 8n).
 * Включает сенсорный холст для стилуса/пальца и сведения об исполнителе.
 */

import React from "react";
import { Building2, PenTool, User } from "lucide-react";
import { isDemoShowcaseMode } from "../../../lib/demoMode";
import { scrollElementIntoLocalContainer } from "../../../utils/localScroll";
import { DenteButton, DenteStatusBanner } from "../../ui/index.js";

export interface ConsentSignersRowProps {
	readonly isSignPadOpen: boolean;
	readonly onToggleSignPad: () => void;
	readonly hasSigned: boolean;
	readonly signedStatusText?: string | undefined;
	readonly onClearCanvas: () => void;
	readonly canvasRef: React.RefObject<HTMLCanvasElement | null>;
	readonly onStartDrawing: (e: React.MouseEvent<HTMLCanvasElement> | React.TouchEvent<HTMLCanvasElement>) => void;
	readonly onDraw: (e: React.MouseEvent<HTMLCanvasElement> | React.TouchEvent<HTMLCanvasElement>) => void;
	readonly onStopDrawing: () => void;
	readonly clinicName: string;
	readonly clinicLicense: string;
	readonly hasMissingClinicRequisites?: boolean | undefined;
	readonly onOpenClinicSettings?: (() => void) | undefined;
	readonly doctorFullName: string;
	readonly toastNotice?: string | null | undefined;
	readonly toastType?: "success" | "error" | "info" | undefined;
	readonly taxXmlNotice?: {
		readonly status: "ready" | "unavailable";
		readonly warning: string | null;
		readonly requiresUtf8Option?: boolean | undefined;
	} | null | undefined;
	readonly onRetryTaxXml?: (() => void) | undefined;
	readonly onDownloadTaxXmlUtf8?: (() => void) | undefined;
}

export const ConsentSignersRow: React.FC<ConsentSignersRowProps> = ({
	isSignPadOpen,
	onToggleSignPad,
	hasSigned,
	signedStatusText,
	onClearCanvas,
	canvasRef,
	onStartDrawing,
	onDraw,
	onStopDrawing,
	clinicName,
	clinicLicense,
	hasMissingClinicRequisites = false,
	onOpenClinicSettings,
	doctorFullName,
	toastNotice,
	toastType = "info",
	taxXmlNotice,
	onRetryTaxXml,
	onDownloadTaxXmlUtf8,
}) => {
	const currentStatusLabel = signedStatusText || (hasSigned ? "Подписано" : "Ждёт подписи");
	const padBoxRef = React.useRef<HTMLDivElement | null>(null);

	React.useEffect(() => {
		if (!isSignPadOpen || typeof window === "undefined") return;
		const rafId = window.requestAnimationFrame(() => {
			scrollElementIntoLocalContainer(padBoxRef.current, { block: "end", behavior: "auto" });
		});
		return () => window.cancelAnimationFrame(rafId);
	}, [isSignPadOpen]);

	return (
		<div className="space-y-2">
			{/* Интерактивная подпись пальцем/стилусом на Canvas */}
			<div ref={padBoxRef} className="dente-signature-pad-box" data-testid="consent-signature-pad">
				<div className="flex items-center justify-between">
					<span className="text-xs font-semibold text-[var(--ink)] flex items-center gap-1.5">
						<PenTool size={14} className="text-[var(--primary-text)]" />
						Подпись на экране
					</span>
					<DenteButton
						type="button"
						variant="ghost"
						size="sm"
						onClick={onToggleSignPad}
						className="text-xs text-[var(--primary-text)] hover:underline max-md:min-h-[44px]"
					>
						{isSignPadOpen ? "Скрыть" : "Открыть холст"}
					</DenteButton>
				</div>

				{!isSignPadOpen && (
					<div className={`text-xs font-medium mt-1 ${hasSigned ? "text-[var(--ok-fg)]" : "text-[var(--ink-muted)]"}`}>
						{currentStatusLabel}
					</div>
				)}

				{isSignPadOpen && (
					<div>
						<canvas
							ref={canvasRef}
							width={320}
							height={90}
							className="dente-signature-canvas touch-none select-none overscroll-contain"
							style={{ touchAction: "none", userSelect: "none", overscrollBehavior: "contain" }}
							onMouseDown={onStartDrawing}
							onMouseMove={onDraw}
							onMouseUp={onStopDrawing}
							onMouseLeave={onStopDrawing}
							onTouchStart={onStartDrawing}
							onTouchMove={onDraw}
							onTouchEnd={onStopDrawing}
							onTouchCancel={onStopDrawing}
						/>
						<div className="flex justify-between items-center mt-2">
							<DenteButton
								type="button"
								variant="ghost"
								size="sm"
								onClick={onClearCanvas}
								className="text-xs text-[var(--ink-muted)] hover:text-[var(--danger)] max-md:min-h-[44px]"
							>
								Очистить роспись
							</DenteButton>
							<span className={`text-xs font-medium ${hasSigned ? "text-[var(--ok-fg)]" : "text-[var(--ink-muted)]"}`}>
								{currentStatusLabel}
							</span>
						</div>
					</div>
				)}
			</div>

			{/* Реквизиты и статус врача */}
			<div className="text-xs text-[var(--ink-muted,#64748b)] space-y-1 pt-1.5 border-t border-[var(--line,#e2e8f0)]">
				<div className="font-semibold text-[var(--ink)] flex items-center gap-1.5">
					<Building2 size={13} className="text-[var(--primary-text)] shrink-0" />
					<span className="truncate">{clinicName.trim() || "Реквизиты клиники не заполнены"}</span>
				</div>
				<div className="flex flex-wrap items-center gap-x-3 gap-y-0.5">
					{clinicLicense && !clinicLicense.startsWith("[") ? (
						<span>Лицензия: {clinicLicense}</span>
					) : onOpenClinicSettings ? (
						<DenteButton
							type="button"
							variant="ghost"
							size="sm"
							multiline
							onClick={onOpenClinicSettings}
							className="h-auto p-0 text-xs text-[var(--primary-text)] hover:underline"
						>
							Указать лицензию в настройках
						</DenteButton>
					) : null}
					{doctorFullName.trim() ? (
						<span className="inline-flex items-center gap-1">
							<User size={13} className="shrink-0" />
							<span>Врач: {doctorFullName}</span>
						</span>
					) : null}
				</div>
				{!isDemoShowcaseMode() && hasMissingClinicRequisites && (
					<div
						data-testid="missing-clinic-requisites-notice"
						className="mt-1.5 flex flex-wrap items-center justify-between gap-1.5 rounded-lg border border-[var(--line)] bg-[var(--paper-soft)] px-2.5 py-1.5 text-[11px] text-[var(--ink-muted)]"
					>
						<span>Реквизиты клиники не заполнены — в печатной форме будут прочерки.</span>
						{onOpenClinicSettings && (
							<DenteButton
								type="button"
								variant="ghost"
								size="sm"
								onClick={onOpenClinicSettings}
								data-testid="btn-open-clinic-settings-from-docs"
								className="h-auto px-1.5 py-0.5 text-[11px] font-semibold text-[var(--primary-text)] hover:underline"
							>
								Заполнить реквизиты клиники
							</DenteButton>
						)}
					</div>
				)}
				{taxXmlNotice && taxXmlNotice.status !== "ready" && (
					<div
						role="alert"
						data-testid="tax-xml-warning-banner"
						className="mt-1.5 rounded-lg border border-[var(--warn-border)] bg-[var(--warn-bg)] px-2.5 py-2 space-y-1.5"
					>
						<DenteStatusBanner
							tone="warning"
							message="Справка выдана, но XML для ФНС не сформировался"
							detail={
								taxXmlNotice.warning ||
								"Проверьте реквизиты клиники и плательщика, затем повторите выгрузку XML."
							}
							className="border-0 bg-transparent p-0"
						/>
						{(onRetryTaxXml || (taxXmlNotice.requiresUtf8Option && onDownloadTaxXmlUtf8)) && (
							<div className="flex flex-wrap items-center gap-2">
								{onRetryTaxXml && (
									<DenteButton
										type="button"
										variant="secondary"
										size="sm"
										onClick={onRetryTaxXml}
										data-testid="btn-retry-tax-xml"
									>
										Повторить XML
									</DenteButton>
								)}
								{taxXmlNotice.requiresUtf8Option && onDownloadTaxXmlUtf8 && (
									<DenteButton
										type="button"
										variant="secondary"
										size="sm"
										onClick={onDownloadTaxXmlUtf8}
										data-testid="btn-download-tax-xml-utf8"
									>
										Скачать в UTF-8
									</DenteButton>
								)}
							</div>
						)}
					</div>
				)}
				{toastNotice && (
					<div
						className={`text-xs p-2 rounded-lg font-medium border ${
							toastType === "error"
								? "text-[var(--bad-fg)] bg-[var(--bad-bg)] border-[var(--bad-fg)]/25"
								: toastType === "success"
									? "text-[var(--ok-fg)] bg-[var(--ok-bg)] border-[var(--ok-fg)]/25"
									: "text-[var(--primary-text)] bg-[var(--teal-soft)] border-[var(--teal-border)]"
						}`}
					>
						{toastNotice}
					</div>
				)}
			</div>
		</div>
	);
};

ConsentSignersRow.displayName = "ConsentSignersRow";
