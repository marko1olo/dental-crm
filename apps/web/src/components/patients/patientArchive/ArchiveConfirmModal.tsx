import React from "react";
import { AlertTriangle } from "lucide-react";
import type { PatientArchiveReason } from "../../../services/emrApi";
import { DenteButton, DenteCheckbox, DenteInput, DenteSelect, DenteTextarea } from "../../ui";

interface ArchiveConfirmModalProps {
	isBlacklisted: boolean;
	patientName: string | null;
	archiveReason: string;
	setArchiveReason: (r: string) => void;
	modalIsBlacklisted: boolean;
	setModalIsBlacklisted: (b: boolean) => void;
	blacklistReason: string;
	setBlacklistReason: (r: string) => void;
	archiveCatalogReasons?: readonly PatientArchiveReason[] | undefined;
	archiveReasonsLoading?: boolean | undefined;
	archiveReasonsError?: string | null | undefined;
	onRetryLoadReasons?: (() => void) | undefined;
	isApplying: boolean;
	onConfirm: () => void;
	onCancel: () => void;
}

export const ArchiveConfirmModal: React.FC<ArchiveConfirmModalProps> = ({
	isBlacklisted,
	patientName,
	archiveReason,
	setArchiveReason,
	modalIsBlacklisted,
	setModalIsBlacklisted,
	blacklistReason,
	setBlacklistReason,
	archiveCatalogReasons = [],
	archiveReasonsLoading = false,
	archiveReasonsError = null,
	onRetryLoadReasons,
	isApplying,
	onConfirm,
	onCancel,
}) => {
	return (
		<div className="mt-3 p-3 rounded-lg border bg-rose-50 border-rose-200 dark:bg-rose-950/30 dark:border-rose-800 space-y-2">
			<div className="flex items-center space-x-2 text-rose-800 dark:text-rose-300 font-bold text-xs">
				<AlertTriangle className="w-4 h-4" />
				<span>{!isBlacklisted ? "Архивация пациента" : "Подтверждение действия"}</span>
			</div>
			<p className="text-xs text-rose-700 dark:text-rose-300">
				{!isBlacklisted
					? `Вы собираетесь отправить в архив: ${patientName ?? "выбранного пациента"}.`
					: `Снять блокировку записи с пациента: ${patientName ?? "выбранный пациент"}?`}
			</p>

			{!isBlacklisted && (
				<div className="space-y-3 mt-2">
					{archiveCatalogReasons.length > 0 && (
						<DenteSelect
							id="patient-archive-reason-catalog"
							label="Стандартная причина из справочника"
							value={archiveCatalogReasons.some((item) => item.name === archiveReason) ? archiveReason : ""}
							onChange={(val) => {
								if (val) setArchiveReason(val);
							}}
							options={[
								{ value: "", label: "Выберите причину или введите ниже" },
								...archiveCatalogReasons.map((item) => ({
									value: item.name,
									label: item.name,
								})),
							]}
						/>
					)}
					{archiveReasonsLoading && archiveCatalogReasons.length === 0 && (
						<p className="text-[11px] text-rose-700/80 dark:text-rose-300/80 m-0">
							Загружаем справочник причин архивации…
						</p>
					)}
					{archiveReasonsError && onRetryLoadReasons && (
						<div className="flex items-center justify-between gap-2 text-[11px] text-rose-700 dark:text-rose-300">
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
						placeholder="Например: Переезд, дубль..."
					/>
					<DenteCheckbox
						checked={modalIsBlacklisted}
						onCheckedChange={setModalIsBlacklisted}
						label={
							<span className="text-xs font-semibold text-rose-700 dark:text-rose-300">
								Добавить в Черный Список (запрет записи)
							</span>
						}
					/>
					{modalIsBlacklisted && (
						<DenteTextarea
							id="patient-blacklist-reason"
							label="Причина занесения в ЧС"
							className="text-xs"
							value={blacklistReason}
							onChange={(e) => setBlacklistReason(e.target.value)}
							placeholder="Например: Агрессивное поведение, долг..."
							rows={2}
						/>
					)}
				</div>
			)}
			<div className="flex space-x-2 pt-2">
				<DenteButton
					type="button"
					variant="destructive"
					onClick={onConfirm}
					disabled={isApplying}
					title="Подтвердить действие"
					className="flex-1 min-h-[44px] sm:min-h-[32px] px-4 rounded-xl text-xs font-bold"
				>
					{isApplying ? "Применяем…" : "Подтвердить"}
				</DenteButton>
				<DenteButton
					type="button"
					variant="secondary"
					onClick={onCancel}
					title="Отмена действия"
					className="flex-1 min-h-[44px] sm:min-h-[32px] px-4 rounded-xl text-xs font-semibold"
				>
					Отмена
				</DenteButton>
			</div>
		</div>
	);
};
