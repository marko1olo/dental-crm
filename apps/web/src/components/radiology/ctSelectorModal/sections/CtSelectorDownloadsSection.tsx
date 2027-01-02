import React from "react";
import { ChevronRight, FileArchive, FolderDown, FolderSearch, RefreshCw } from "lucide-react";
import { useClinicLocale } from "../../../../i18n";
import { formatTime } from "../../../../utils/dateTimeUtils";
import type { CtDownloadItem } from "../types";
import { DenteButton } from "../../../ui";

export interface CtSelectorDownloadsSectionProps {
	readonly downloads: CtDownloadItem[];
	readonly isScanningDownloads: boolean;
	readonly refreshDownloads: () => void;
	readonly launchStudy: (study: unknown, imageIds?: string[] | undefined, filePath?: string | undefined) => void | Promise<void>;
}

const DOWNLOAD_MODALITY_LABELS: Readonly<Record<CtDownloadItem["modality"], string>> = {
	cbct: "3D КЛКТ",
	ct: "3D КТ",
	opg: "ОПТГ",
	rvg: "Прицельный",
	dicom_archive: "Архив снимков",
	unknown: "Снимок",
};

export const CtSelectorDownloadsSection: React.FC<CtSelectorDownloadsSectionProps> = ({
	downloads,
	isScanningDownloads,
	refreshDownloads,
	launchStudy,
}) => {
	const { clinicTimeZone } = useClinicLocale();
	const formatDownloadTime = (iso: string | null | undefined): string => {
		if (!iso) return "Сегодня";
		const parsed = new Date(iso);
		if (Number.isNaN(parsed.getTime())) return "Дата не распознана";
		return formatTime(iso, clinicTimeZone);
	};

	return (
		<section
			className="flex flex-col gap-2.5 p-3.5 sm:p-4 rounded-xl border border-[var(--line)] bg-[var(--paper-soft)]"
			data-testid="ct-selector-downloads-section"
		>
			<div className="flex items-center justify-between gap-3 flex-wrap">
				<div className="flex items-center gap-2">
					<FolderDown className="w-4 h-4 text-[var(--primary-text)] shrink-0" />
					<h3 className="text-xs font-semibold text-[var(--ink)] m-0">
						Свежие КТ из папки «Загрузки»
					</h3>
					<span className="text-[11px] text-[var(--muted)]">
						({downloads.length})
					</span>
				</div>

				<div className="flex items-center gap-2">
					<DenteButton
						type="button"
						variant="secondary"
						size="sm"
						onClick={refreshDownloads}
						className="font-semibold"
						data-testid="btn-refresh-downloads"
						title="Повторно проверить папку Загрузки на наличие новых архивов КТ"
						leftIcon={<RefreshCw
							size={12}
							className={isScanningDownloads ? "animate-spin" : ""}
						/>}
					>
						<span>{isScanningDownloads ? "Сканируем" : "Обновить Загрузки"}</span>
					</DenteButton>
				</div>
			</div>

			{/* Список найденных КТ из Загрузок или честное пустое состояние */}
			{downloads.length > 0 ? (
				<div className="grid grid-cols-1 sm:grid-cols-2 gap-2 mt-1">
					{downloads.map((item) => (
						<div
							key={item.id}
							className="p-3 rounded-xl border border-[var(--line)] bg-[var(--paper)] flex items-center justify-between gap-3 hover:border-[var(--primary)] transition-all shadow-xs"
							data-testid={`ct-download-item-${item.id}`}
						>
							<div className="flex items-center gap-2.5 min-w-0">
								<div className="w-8 h-8 rounded-lg bg-[var(--teal-surface)] text-[var(--primary-text)] border border-[var(--teal-border)] flex items-center justify-center shrink-0">
									<FileArchive size={16} />
								</div>
								<div className="min-w-0">
									<strong className="block text-xs font-bold text-[var(--ink)] truncate">
										{item.patientName || item.fileName}
									</strong>
									<div className="flex items-center gap-2 text-[11px] text-[var(--muted)]">
										<span>
											{item.fileSizeBytes
												? `${(item.fileSizeBytes / (1024 * 1024)).toFixed(0)} МБ`
												: "Архив КТ"}
										</span>
										<span>·</span>
										<span>
											{formatDownloadTime(item.detectedAtIso)}
										</span>
										<span
											className="px-1.5 py-0.5 rounded text-[10px] font-bold bg-[var(--info-bg)] text-[var(--info-fg)]"
											data-testid={`ct-download-modality-${item.id}`}
										>
											{DOWNLOAD_MODALITY_LABELS[item.modality]}
										</span>
									</div>
								</div>
							</div>

							<DenteButton
								type="button"
								variant="primary"
								size="sm"
								onClick={() => launchStudy(item, undefined, item.filePath)}
								className="px-3 font-semibold"
								data-testid="btn-open-quick-ct"
								title="Открыть это исследование в выбранном режиме"
								leftIcon={<ChevronRight size={14} />}
							>
								<span>Открыть</span>
							</DenteButton>
						</div>
					))}
				</div>
			) : (
				<div
					className="p-4 rounded-xl border border-dashed border-[var(--line)] bg-[var(--paper)] text-center flex flex-col items-center justify-center gap-1.5 text-xs text-[var(--muted)]"
					data-testid="downloads-empty-state"
				>
					<FolderSearch size={20} className="text-[var(--muted)] opacity-60" />
					<span className="font-semibold text-[var(--ink)]">
						В папке «Загрузки» нет свежих КТ
					</span>
					<span className="text-[11px] text-[var(--muted)] max-w-md">
						Скачанные архивы от Пикассо или других диагностических центров появятся здесь
						автоматически. Вы также можете перетащить архив или папку ниже.
					</span>
				</div>
			)}
		</section>
	);
};
