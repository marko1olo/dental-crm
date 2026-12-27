import React, { useEffect, useRef } from "react";
import { formatKopecksToRub } from "@dental/shared";
import { AlertTriangle } from "lucide-react";
import type { PatientArchivePreconditionBlockers } from "../../../lib/patientArchiveApi";
import type { PatientArchiveReason } from "../../../services/emrApi";
import { DenteButton, DenteCheckbox, DenteInput, DenteSelect, DenteTextarea, ResponsiveModalSurface } from "../../ui";
import { scrollElementIntoLocalContainer } from "../../../utils/localScroll";

interface ArchiveConfirmModalProps {
	open?: boolean | undefined;
	isBlacklisted: boolean;
	patientName: string | null;
	archiveReason: string;
	setArchiveReason: (r: string) => void;
	modalIsBlacklisted: boolean;
	setModalIsBlacklisted: (b: boolean) => void;
	blacklistReason: string;
	setBlacklistReason: (r: string) => void;
	archiveBlockers?: PatientArchivePreconditionBlockers | null | undefined;
	archiveBlockersMessage?: string | null | undefined;
	archiveCatalogReasons?: readonly PatientArchiveReason[] | undefined;
	archiveReasonsLoading?: boolean | undefined;
	archiveReasonsError?: string | null | undefined;
	onRetryLoadReasons?: (() => void) | undefined;
	isApplying: boolean;
	onConfirm: (forceArchive?: boolean) => void;
	onCancel: () => void;
}

export const ArchiveConfirmModal: React.FC<ArchiveConfirmModalProps> = ({
	open = true,
	isBlacklisted,
	patientName,
	archiveReason,
	setArchiveReason,
	modalIsBlacklisted,
	setModalIsBlacklisted,
	blacklistReason,
	setBlacklistReason,
	archiveBlockers = null,
	archiveBlockersMessage = null,
	archiveCatalogReasons = [],
	archiveReasonsLoading = false,
	archiveReasonsError = null,
	onRetryLoadReasons,
	isApplying,
	onConfirm,
	onCancel,
}) => {
	const hasPreconditionWarning = Boolean(!isBlacklisted && archiveBlockers?.hasBlockers);
	const warningRef = useRef<HTMLDivElement | null>(null);

	useEffect(() => {
		if (hasPreconditionWarning && warningRef.current) {
			scrollElementIntoLocalContainer(warningRef.current, { block: "nearest" });
		}
	}, [hasPreconditionWarning, archiveBlockers]);

	const footer = (
		<div className="w-full min-w-0 flex flex-col-reverse sm:flex-row sm:justify-end gap-2">
			<DenteButton
				type="button"
				variant="secondary"
				onClick={onCancel}
				title="Отмена"
				className="w-full sm:w-auto min-w-0 min-h-[44px] sm:min-h-[36px] px-4 rounded-xl text-sm sm:text-xs font-semibold justify-center"
			>
				Отмена
			</DenteButton>
			<DenteButton
				type="button"
				variant="destructive"
				onClick={() => onConfirm(hasPreconditionWarning)}
				loading={isApplying}
				clinicalAutonomy
				data-testid={hasPreconditionWarning ? "btn-force-archive-patient" : "btn-confirm-archive-patient"}
				className="w-full sm:w-auto min-w-0 min-h-[44px] sm:min-h-[36px] px-4 rounded-xl text-sm sm:text-xs font-bold justify-center"
			>
				{isApplying
					? "Сохраняем"
					: hasPreconditionWarning
						? "Всё равно отправить в архив"
						: !isBlacklisted
							? "Отправить в архив"
							: "Снять запрет записи"}
			</DenteButton>
		</div>
	);

	return (
		<ResponsiveModalSurface
			open={open}
			onClose={onCancel}
			title={!isBlacklisted ? "Архивация карты пациента" : "Снятие запрета записи"}
			mobileTitle={!isBlacklisted ? "Архивация карты" : "Снятие запрета"}
			subtitle={
				!isBlacklisted
					? `Карта: ${patientName ?? "выбранного пациента"}`
					: `Снять запрет записи с карты: ${patientName ?? "выбранного пациента"}?`
			}
			size="md"
			mobilePresentation="bottom-sheet"
			testId="archive-confirm-modal"
			footer={footer}
		>
			<div className="space-y-3">
				{!isBlacklisted ? (
					<>
						{archiveCatalogReasons.length > 0 && (
							<DenteSelect
								id="patient-archive-reason-catalog"
								label="Стандартная причина из справочника"
								value={archiveCatalogReasons.some((item) => item.name === archiveReason) ? archiveReason : ""}
								onChange={(val) => {
									if (val) setArchiveReason(val);
								}}
								options={[
									{ value: "", label: "Выберите причину" },
									...archiveCatalogReasons.map((item) => ({
										value: item.name,
										label: item.name,
									})),
								]}
							/>
						)}
						{archiveReasonsLoading && archiveCatalogReasons.length === 0 && (
							<p className="text-[11px] text-[var(--ink-muted)] m-0">
								Загружаем справочник причин архивации
							</p>
						)}
						{archiveReasonsError && onRetryLoadReasons && (
							<div className="flex items-center justify-between gap-2 text-xs text-rose-700 dark:text-rose-300">
								<span>{archiveReasonsError}</span>
								<DenteButton
									type="button"
									variant="ghost"
									size="sm"
									onClick={onRetryLoadReasons}
								>
									Повторить
								</DenteButton>
							</div>
						)}
						<DenteInput
							id="patient-archive-reason"
							label="Причина архивации *"
							type="text"
							className="text-xs"
							value={archiveReason}
							onChange={(e) => setArchiveReason(e.target.value)}
							placeholder="Например: Переезд, отказ от лечения"
						/>
						<DenteCheckbox
							checked={modalIsBlacklisted}
							onCheckedChange={setModalIsBlacklisted}
							label={
								<span className="text-xs font-semibold text-rose-700 dark:text-rose-300">
									Добавить в черный список (запретить запись)
								</span>
							}
						/>
						{modalIsBlacklisted && (
							<DenteTextarea
								id="patient-blacklist-reason"
								label="Комментарий к запрету записи"
								className="text-xs"
								value={blacklistReason}
								onChange={(e) => setBlacklistReason(e.target.value)}
								placeholder="Например: Систематические неявки на прием"
								rows={2}
							/>
						)}

						{hasPreconditionWarning && archiveBlockers && (
							<div
								ref={warningRef}
								data-testid="archive-precondition-warning"
								role="alert"
								className="rounded-xl border border-amber-300 dark:border-amber-700 bg-amber-50 dark:bg-amber-950/50 p-3 space-y-1.5 text-xs text-amber-900 dark:text-amber-200"
							>
								<div className="flex items-start gap-2">
									<AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-amber-600 dark:text-amber-400" />
									<p className="font-semibold m-0">
										{archiveBlockersMessage ?? "У карты есть незакрытые записи или расчёты."}
									</p>
								</div>
								<ul className="list-disc pl-6 space-y-0.5 m-0">
									{archiveBlockers.activeUpcomingAppointmentsCount > 0 && (
										<li>
											Предстоящих записей: {archiveBlockers.activeUpcomingAppointmentsCount}
										</li>
									)}
									{archiveBlockers.unpaidDebtKopecks > 0 && (
										<li>
											Неоплаченный долг: {formatKopecksToRub(archiveBlockers.unpaidDebtKopecks)}
										</li>
									)}
									{archiveBlockers.depositKopecks > 0 && (
										<li>
											Остаток переплаты: {formatKopecksToRub(archiveBlockers.depositKopecks)}
										</li>
									)}
									{archiveBlockers.familyWalletKopecks > 0 && (
										<li>
											Остаток семейного депозита: {formatKopecksToRub(archiveBlockers.familyWalletKopecks)}
										</li>
									)}
									{(archiveBlockers.openInstallmentsCount ?? 0) > 0 && (
										<li>
											Открытых рассрочек: {archiveBlockers.openInstallmentsCount}
											{(archiveBlockers.openInstallmentsRemainingKopecks ?? 0) > 0
												? ` (остаток ${formatKopecksToRub(archiveBlockers.openInstallmentsRemainingKopecks ?? 0)})`
												: ""}
										</li>
									)}
								</ul>
							</div>
						)}
					</>
				) : (
					<p className="text-sm text-[var(--ink-muted)] m-0">
						Запрет записи будет снят для карты «{patientName ?? "выбранного пациента"}». После подтверждения администратор сможет снова записывать пациента на приём.
					</p>
				)}
			</div>
		</ResponsiveModalSurface>
	);
};
