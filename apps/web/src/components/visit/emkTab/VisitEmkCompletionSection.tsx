import React from "react";
import { formatKopecksToRub } from "@dental/shared";
import { AlertTriangle, Check, ChevronRight, FileCheck, Loader2, QrCode, RefreshCw } from "lucide-react";
import { useAppStore } from "../../../store/appStore";
import { DiaryRequiresResignBanner } from "../../emr/record/DiaryRequiresResignBanner";
import { CryptoProSigner } from "../CryptoProSigner";
import { DenteButton } from "../../ui";
import type { VisitEmkCompletionSectionProps } from "./types";
import { emitClinicEvent } from "../../../lib/clinicEventBus";
import { navigateClinicHash } from "../../../router/hashRouteBus";

export function VisitEmkCompletionSection({
	isSignedVisit,
	diaryRequiresResign = false,
	resignDiaryMeta,
	ensureDiaryForResign,
	onResignDiary,
	isRevisingVisitNote,
	setIsRevisingVisitNote,
	handleSaveVisitNote,
	handleCompleteVisitAndGenerateReceipt,
	isDraftAccepting,
	isCompletingVisit,
	completionResult,
	completionError,
	setIsSbpQrModalOpen,
	activeEmkTab,
	setActiveEmkTab,
	followupSlotChipsNode,
}: VisitEmkCompletionSectionProps) {
	return (
		<>
			{/* Ненавязчивая плашка завершения приёма (Мандат 8e: свобода врача, ноль насильственного срыва в кассу) */}
			{completionResult && (
				<div
					className="mt-2.5 p-3.5 sm:p-4 rounded-2xl border border-[var(--teal-border)] bg-[var(--teal-surface)] text-[var(--ink)] text-xs sm:text-sm flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3 shadow-xs"
					data-testid="visit-completion-success-banner"
					role="status"
				>
					<div className="flex items-center gap-2.5 min-w-0">
						<div className="w-8 h-8 rounded-xl bg-[var(--primary)] text-[var(--primary-fg)] flex items-center justify-center shrink-0 shadow-2xs">
							<Check size={18} />
						</div>
						<div className="flex flex-col min-w-0">
							<span className="font-extrabold text-[var(--ink)]">
								Приём завершён. Счёт №{completionResult.receiptNumber || completionResult.invoiceId} сформирован
							</span>
							<span className="text-[11px] text-[var(--ink-muted)]">
								Протокол и смета сохранены. К оплате: {completionResult.totalNetRub.toLocaleString("ru-RU")} ₽. Вы можете остаться в карте или перейти в кассу.
							</span>
							{(completionResult.doctorEarningsDeltaKopecks !== undefined ||
								completionResult.doctorTodayTotalKopecks !== undefined) && (
								<span
									className="dente-money text-xs font-sans tracking-tight tabular-nums text-[var(--ink)] mt-0.5"
									data-testid="visit-completion-doctor-earnings"
								>
									{completionResult.doctorEarningsDeltaKopecks !== undefined &&
									completionResult.doctorEarningsDeltaKopecks > 0
										? `Ваш доход за приём: +${formatKopecksToRub(completionResult.doctorEarningsDeltaKopecks)}`
										: "Ваш доход за смену обновлён"}
									{completionResult.doctorTodayTotalKopecks !== undefined
										? ` · Итого за сегодня: ${formatKopecksToRub(completionResult.doctorTodayTotalKopecks)}`
										: ""}
								</span>
							)}
							{followupSlotChipsNode}
						</div>
					</div>
					<div className="flex items-center gap-2 w-full sm:w-auto justify-end shrink-0">
						<DenteButton
							type="button"
							variant="secondary"
							size="sm"
							onClick={() => setIsSbpQrModalOpen(true)}
							data-testid="btn-reopen-sbp-qr"
							title="Показать QR-код СБП"
							leftIcon={<QrCode className="w-4 h-4 shrink-0" />}
						>
							<span>QR-код СБП</span>
						</DenteButton>
						<DenteButton
							type="button"
							variant="primary"
							size="sm"
							onClick={() => {
								useAppStore.getState().setCurrentView("finance");
								if (typeof window !== "undefined") {
									emitClinicEvent("cashbox:open");
								}
								navigateClinicHash({ view: "finance", preserveParams: true });
							}}
							data-testid="btn-goto-cashbox"
							rightIcon={<ChevronRight className="w-4 h-4 shrink-0" />}
						>
							<span>Перейти в кассу</span>
						</DenteButton>
					</div>
				</div>
			)}

			{/* Честный неблокирующий баннер ошибки расчёта сметы без фальшивых чеков */}
			{completionError && (
				<div
					className="mt-2.5 p-2.5 rounded-xl border border-[var(--danger)]/30 bg-[var(--danger)]/10 text-[var(--danger)] text-xs flex flex-wrap items-center justify-between gap-2"
					data-testid="emk-completion-error-banner"
					role="alert"
				>
					<div className="flex items-center gap-2 min-w-0">
						<AlertTriangle size={14} className="text-[var(--danger)] shrink-0" />
						<span className="truncate">{completionError}</span>
					</div>
					<DenteButton
						type="button"
						variant="destructive"
						size="sm"
						onClick={handleCompleteVisitAndGenerateReceipt}
						disabled={false}
						aria-busy={isCompletingVisit}
						data-testid="btn-retry-visit-estimate"
						leftIcon={isCompletingVisit ? <Loader2 className="w-3.5 h-3.5 shrink-0 animate-spin" /> : <RefreshCw className="w-3.5 h-3.5 shrink-0" />}
					>
						<span>Повторить расчёт сметы</span>
					</DenteButton>
				</div>
			)}

			{/* Баннер повторного подписания после изменения подписанного дневника */}
			{diaryRequiresResign && (
				<DiaryRequiresResignBanner
					testId="visit-diary-requires-resign-banner"
					className="mt-2.5"
					actionNode={
						ensureDiaryForResign && onResignDiary ? (
							<CryptoProSigner
								diaryHash={resignDiaryMeta?.hash ?? null}
								isLocked={false}
								lockedAt={resignDiaryMeta?.lockedAt ?? null}
								ensureDraftSaved={ensureDiaryForResign}
								onLock={onResignDiary}
								buttonLabel="Подписать заново"
								buttonTestId="btn-visit-diary-resign"
							/>
						) : undefined
					}
				/>
			)}

			{/* Баннер ревизии закрытого дневника («Исправленному верить») — не конфликтует с баннером переподписи */}
			{isSignedVisit && !diaryRequiresResign && (
				<div
					className={`mt-2.5 p-2.5 rounded-xl border text-xs flex items-center justify-between gap-2 transition-colors ${
						isRevisingVisitNote
							? "bg-[var(--warn-bg)] border-[var(--warn-fg)]/45 text-[var(--ink)]"
							: "bg-[var(--paper-soft)] border-[var(--line)] text-[var(--ink-muted)]"
					}`}
					data-testid="emk-revision-status-banner"
				>
					<div className="flex items-center gap-2">
						<FileCheck
							size={14}
							className={isRevisingVisitNote ? "text-[var(--warn-fg)] shrink-0" : "text-[var(--ink-muted)] shrink-0"}
						/>
						<span>
							{isRevisingVisitNote
								? "Режим исправления закрытого дневника («Исправленному верить»). Правки сохраняются с фиксацией в истории версий."
								: "Приём подписан врачом. Для корректировки нажмите «Внести исправление» внизу."}
						</span>
					</div>
					{isRevisingVisitNote ? (
						<DenteButton
							type="button"
							variant="secondary"
							size="sm"
							onClick={() => setIsRevisingVisitNote(false)}
							className="md:h-7 max-md:min-h-[44px] px-2 text-[11px] bg-[var(--paper)]! text-[var(--warn-fg)]! border-[var(--warn-fg)]/60! hover:bg-[var(--paper-soft)]!"
						>
							Завершить правку
						</DenteButton>
					) : (
						<DenteButton
							type="button"
							variant="secondary"
							size="sm"
							onClick={() => setIsRevisingVisitNote(true)}
							className="md:h-7 max-md:min-h-[44px] px-2 text-[11px]"
						>
							Внести исправление
						</DenteButton>
					)}
				</div>
			)}

			{/* Нижний командный бар: Сохранение и Завершение (Мандаты 8e, 8n, 8am) */}
			<div className="mt-4 pt-3 border-t border-[var(--line)] flex flex-wrap items-center justify-end gap-2.5">
				{isSignedVisit &&
					(isRevisingVisitNote ? (
						<div
							className="flex items-center gap-1.5"
							data-testid="signed-visit-revision-actions"
						>
							<DenteButton
								type="button"
								variant="ghost"
								size="sm"
								onClick={() => setIsRevisingVisitNote(false)}
								data-testid="btn-cancel-revision"
							>
								Отмена
							</DenteButton>
							<DenteButton
								type="button"
								variant="secondary"
								size="sm"
								onClick={handleSaveVisitNote}
								disabled={false}
								aria-busy={isDraftAccepting}
								className="bg-[var(--warn-bg)]! hover:brightness-95 text-[var(--warn-fg)]! border-[var(--warn-fg)]/70! shadow-xs"
								data-testid="btn-save-revision-note"
								leftIcon={isDraftAccepting ? <Loader2 className="w-3.5 h-3.5 shrink-0 animate-spin" /> : <FileCheck className="w-3.5 h-3.5 shrink-0" />}
							>
								<span>Сохранить («Исправленному верить»)</span>
							</DenteButton>
						</div>
					) : (
						<DenteButton
							type="button"
							variant="secondary"
							size="sm"
							onClick={() => setIsRevisingVisitNote(true)}
							className="bg-[var(--warn-bg)]! text-[var(--warn-fg)]! hover:bg-[var(--paper-soft)]! border-[var(--warn-fg)]/60!"
							data-testid="btn-begin-revision-note"
							leftIcon={<FileCheck className="w-3.5 h-3.5 shrink-0" />}
						>
							<span>Внести исправление («Исправленному верить»)</span>
						</DenteButton>
					))}

				<DenteButton
					type="button"
					variant="secondary"
					onClick={handleSaveVisitNote}
					disabled={false}
					aria-busy={isDraftAccepting}
					className="secondary-button"
					data-testid="btn-save-visit-note"
					leftIcon={isDraftAccepting ? <Loader2 className="w-4 h-4 shrink-0 text-[var(--primary-text)] animate-spin" /> : <FileCheck className="w-4 h-4 shrink-0 text-[var(--primary-text)]" />}
				>
					<span>Сохранить запись приёма</span>
				</DenteButton>

				<DenteButton
					type="button"
					variant={completionResult ? "secondary" : "primary"}
					onClick={handleCompleteVisitAndGenerateReceipt}
					loading={isCompletingVisit}
					aria-busy={isCompletingVisit}
					className={completionResult ? "secondary-button" : "primary-button"}
					data-testid="btn-complete-visit-emk"
					leftIcon={!isCompletingVisit ? <Check className="w-4 h-4 shrink-0" /> : undefined}
				>
					<span>Завершить приём</span>
				</DenteButton>

				{completionResult && (
					<DenteButton
						type="button"
						variant="secondary"
						onClick={() => setIsSbpQrModalOpen(true)}
						className="bg-[var(--success-soft)] text-[var(--success)] border-[var(--success)]/40 hover:bg-[var(--success-soft)] shadow-xs"
						data-testid="btn-reopen-sbp-qr"
						title="Показать чек и QR-код СБП для оплаты"
						leftIcon={<QrCode className="w-4 h-4 shrink-0" />}
					>
						<span>СБП QR и чек ({completionResult.receiptNumber})</span>
					</DenteButton>
				)}
			</div>

			{/* Мобильный плавающий бар действия у кресла (Apple HIG Thumb Zone, blur(20px), safe-area, тач >= 44x44px) */}
			<div
				className="sm:hidden mobile-bottom-bar-floating"
				data-testid="mobile-emk-sticky-bottom-bar"
			>
				{completionResult ? (
					<div className="flex flex-col gap-2 w-full" data-testid="mobile-completed-checkout-bar">
						<DenteButton
							type="button"
							variant="primary"
							size="lg"
							onClick={() => {
								useAppStore.getState().setCurrentView("finance");
								if (typeof window !== "undefined") {
									emitClinicEvent("cashbox:open");
								}
								navigateClinicHash({ view: "finance", preserveParams: true });
							}}
							className="mobile-bottom-cta-primary w-full rounded-xl"
							data-testid="btn-mobile-goto-cashbox"
							rightIcon={<ChevronRight className="w-4 h-4 shrink-0" />}
						>
							<span>Перейти в кассу (Счёт №{completionResult.receiptNumber || completionResult.invoiceId})</span>
						</DenteButton>
						<div className="mobile-bottom-secondary-strip">
							<DenteButton
								type="button"
								variant="secondary"
								size="lg"
								onClick={() => setIsSbpQrModalOpen(true)}
								className="flex-1 rounded-xl text-xs font-bold"
								data-testid="btn-mobile-reopen-sbp"
								leftIcon={<QrCode className="w-4 h-4 text-[var(--primary-text)] shrink-0" />}
							>
								<span>СБП QR</span>
							</DenteButton>
							<DenteButton
								type="button"
								variant="secondary"
								size="lg"
								onClick={handleSaveVisitNote}
								disabled={false}
								aria-busy={isDraftAccepting}
								className="flex-1 rounded-xl text-xs font-bold"
								data-testid="btn-mobile-sticky-save"
								leftIcon={isDraftAccepting ? <Loader2 className="w-4 h-4 text-[var(--primary-text)] shrink-0 animate-spin" /> : <FileCheck className="w-4 h-4 text-[var(--primary-text)] shrink-0" />}
							>
								<span>Сохранить в карте</span>
							</DenteButton>
						</div>
					</div>
				) : (
					<>
						{/* Ровно 1 Primary CTA: Далее (шаги 1–3) или Завершить приём (шаг 4) */}
						{(activeEmkTab === "complaints" ||
							activeEmkTab === "complaint" ||
							activeEmkTab === "anamnesis") && (
							<DenteButton
								type="button"
								variant="primary"
								size="lg"
								onClick={() => setActiveEmkTab("objectiveStatus")}
								className="mobile-bottom-cta-next w-full rounded-xl"
								data-testid="btn-mobile-next-step"
								rightIcon={<ChevronRight className="w-4 h-4 shrink-0" />}
							>
								<span>Далее: Осмотр и статус</span>
							</DenteButton>
						)}

						{(activeEmkTab === "objectiveStatus" ||
							activeEmkTab === "status" ||
							activeEmkTab === "objective") && (
							<DenteButton
								type="button"
								variant="primary"
								size="lg"
								onClick={() => setActiveEmkTab("diagnosis")}
								className="mobile-bottom-cta-next w-full rounded-xl"
								data-testid="btn-mobile-next-step"
								rightIcon={<ChevronRight className="w-4 h-4 shrink-0" />}
							>
								<span>Далее: Диагноз (МКБ-10)</span>
							</DenteButton>
						)}

						{activeEmkTab === "diagnosis" && (
							<DenteButton
								type="button"
								variant="primary"
								size="lg"
								onClick={() => setActiveEmkTab("treatmentPlan")}
								className="mobile-bottom-cta-next w-full rounded-xl"
								data-testid="btn-mobile-next-step"
								rightIcon={<ChevronRight className="w-4 h-4 shrink-0" />}
							>
								<span>Далее: Лечение и протокол</span>
							</DenteButton>
						)}

						{(activeEmkTab === "treatmentPlan" ||
							activeEmkTab === "diary" ||
							activeEmkTab === "recommendations" ||
							activeEmkTab === "all") && (
							<DenteButton
								type="button"
								variant="primary"
								size="lg"
								onClick={handleCompleteVisitAndGenerateReceipt}
								loading={isCompletingVisit}
								aria-busy={isCompletingVisit}
								className="mobile-bottom-cta-primary w-full rounded-xl"
								data-testid="btn-mobile-primary-complete"
								leftIcon={!isCompletingVisit ? <Check className="w-4 h-4 shrink-0" /> : undefined}
								rightIcon={<ChevronRight className="w-4 h-4 shrink-0" />}
							>
								<span>Завершить приём и сформировать счёт</span>
							</DenteButton>
						)}

						{/* Вспомогательная полоса действий: ровно 1 нейтральная Secondary кнопка сохранения черновика (ноль конкуренции с Primary) */}
						<div className="mobile-bottom-secondary-strip">
							<DenteButton
								type="button"
								variant="secondary"
								size="lg"
								onClick={handleSaveVisitNote}
								disabled={false}
								aria-busy={isDraftAccepting}
								className="flex-1 rounded-xl text-xs font-bold"
								data-testid="btn-mobile-sticky-save"
								leftIcon={isDraftAccepting ? <Loader2 className="w-4 h-4 text-[var(--primary-text)] shrink-0 animate-spin" /> : <FileCheck className="w-4 h-4 text-[var(--primary-text)] shrink-0" />}
							>
								<span>Сохранить черновик</span>
							</DenteButton>
						</div>
					</>
				)}
			</div>
		</>
	);
}
