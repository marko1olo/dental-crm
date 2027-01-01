/**
 * apps/web/src/components/settings/migrationModules/MigrationSourceChannelPanel.tsx
 *
 * Экран №1: выбор источника для переноса (файлы/архивы, локальная база на ПК, облачная программа).
 */

import type { MigrationDeltaWatermarkSummary } from "@dental/shared";
import {
	formatInClinicTz,
	resolveClinicTimeZone,
} from "@dental/shared/time/clinicTime";
import {
	ChevronDown,
	ChevronUp,
	Clock,
	Cloud,
	Database,
	FolderSearch,
	Image as ImageIcon,
} from "lucide-react";
import React, { useMemo, useState } from "react";
import { useClinicLocale } from "../../../i18n/ClinicLocaleContext";
import {
	DenteBadge,
	DenteButton,
	DenteCard,
	DenteCheckbox,
	DenteFileDropzone,
	DenteInput,
	DenteSegmented,
	DenteStatusBanner,
	type DenteSegmentedOption,
} from "../../ui";
import type {
	DetectedLocalCrmSummary,
	DicomInspectResponse,
} from "./migrationWizardApi";
import {
	CLOUD_CRM_OPTIONS,
	type MigratorSourceChannel,
} from "./migrationWizardTypes";

const SOURCE_CHANNEL_OPTIONS: readonly DenteSegmentedOption<MigratorSourceChannel>[] =
	[
		{
			value: "files",
			label: "Файлы и архивы",
			shortLabel: "Файлы",
			icon: <FolderSearch className="w-4 h-4" />,
		},
		{
			value: "local_db",
			label: "Локальная база",
			shortLabel: "На ПК",
			icon: <Database className="w-4 h-4" />,
		},
		{
			value: "cloud",
			label: "Облачная система",
			shortLabel: "Облако",
			icon: <Cloud className="w-4 h-4" />,
		},
	];

export interface MigrationSourceChannelPanelProps {
	readonly sourceChannel: MigratorSourceChannel;
	readonly onChangeSourceChannel: (channel: MigratorSourceChannel) => void;
	readonly selectedFiles: readonly File[];
	readonly filePreviewHead: string;
	readonly allowSmartAssist: boolean;
	readonly onChangeAllowSmartAssist: (allow: boolean) => void;
	readonly detectedLocalCrms: readonly DetectedLocalCrmSummary[];
	readonly discoveryLoading: boolean;
	readonly busy: boolean;
	readonly busyLabel: string;
	readonly fileInputRef?: React.RefObject<HTMLInputElement | null> | undefined;
	readonly onPickFiles: (files: FileList | readonly File[] | null) => void;
	readonly onRunLocalDiscovery: () => void;
	readonly onUploadAndProbe: (files: File[]) => void;
	readonly onShowNotice: (msg: string) => void;
	readonly onShowError: (msg: string) => void;
	readonly watermarks?: readonly MigrationDeltaWatermarkSummary[] | undefined;
	readonly watermarksError?: string | null | undefined;
	readonly onRetryWatermarks?: (() => void) | undefined;
	readonly clinicTimezone?: string | null | undefined;
	readonly dicomInspectResult?: DicomInspectResponse | null | undefined;
	readonly dicomInspectLoading?: boolean | undefined;
	readonly dicomInspectError?: string | null | undefined;
	readonly onInspectDicom?: ((filePath: string) => void) | undefined;
	readonly onClearDicomInspect?: (() => void) | undefined;
	readonly hasRestoredBundle?: boolean | undefined;
}

export function computeWatermarkSummary(
	watermarks: readonly MigrationDeltaWatermarkSummary[],
	clinicTimezone?: string | null,
): { formattedDate: string; tablesCount: number; syncedRows: number } | null {
	if (watermarks.length === 0) return null;
	let latestMs = -1;
	let latestIso: string | null = null;
	let syncedRows = 0;

	for (const item of watermarks) {
		syncedRows += item.syncedRowCount;
		const candidateIso = item.highWatermarkTs ?? item.updatedAt;
		const ms = new Date(candidateIso).getTime();
		if (!Number.isNaN(ms) && ms > latestMs) {
			latestMs = ms;
			latestIso = candidateIso;
		}
	}

	if (!latestIso) return null;
	return {
		formattedDate: formatInClinicTz(
			latestIso,
			resolveClinicTimeZone(clinicTimezone),
			"DD.MM.YYYY HH:mm",
		),
		tablesCount: watermarks.length,
		syncedRows,
	};
}

export function MigrationSourceChannelPanel({
	sourceChannel,
	onChangeSourceChannel,
	selectedFiles,
	filePreviewHead,
	allowSmartAssist,
	onChangeAllowSmartAssist,
	detectedLocalCrms,
	discoveryLoading,
	busy,
	busyLabel,
	fileInputRef,
	onPickFiles,
	onRunLocalDiscovery,
	onUploadAndProbe,
	onShowNotice,
	onShowError,
	watermarks = [],
	watermarksError = null,
	onRetryWatermarks,
	clinicTimezone,
	dicomInspectResult = null,
	dicomInspectLoading = false,
	dicomInspectError = null,
	onInspectDicom,
	onClearDicomInspect,
	hasRestoredBundle = false,
}: MigrationSourceChannelPanelProps): React.ReactElement {
	const clinicLocale = useClinicLocale();
	const [cloudVendorId, setCloudVendorId] = useState<string>("yclients");
	const [cloudEndpoint, setCloudEndpoint] = useState<string>("");
	const [cloudToken, setCloudToken] = useState<string>("");
	const [showImageInspect, setShowImageInspect] = useState(false);
	const [imageFilePath, setImageFilePath] = useState("");

	const watermarkSummary = useMemo(
		() => computeWatermarkSummary(watermarks, clinicTimezone),
		[clinicTimezone, watermarks],
	);

	return (
		<div className="space-y-4">
			{detectedLocalCrms.length > 0 && (
				<DenteCard
					title="Обнаружены программы на этом компьютере"
					subtitle="Можно сразу перейти к разбору найденной базы клиники."
				>
					<div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
						{detectedLocalCrms.map((crm) => (
							<div
								key={crm.id}
								className="rounded-xl border border-[var(--line)] bg-[var(--paper-soft)] p-3 flex items-center justify-between gap-3"
							>
								<div className="min-w-0">
									<div className="text-sm font-semibold text-[var(--ink)] truncate">
										{crm.titleRu}
									</div>
									<div className="text-xs text-[var(--muted)] truncate">
										{crm.detectedPath || "Локальное хранилище"} ·{" "}
										{crm.estimatedSizeMb} МБ
									</div>
								</div>
								<DenteButton
									variant="secondary"
									size="sm"
									onClick={() => {
										onChangeSourceChannel("files");
									}}
								>
									Выбрать выгрузку
								</DenteButton>
							</div>
						))}
					</div>
				</DenteCard>
			)}

			<DenteSegmented
				options={SOURCE_CHANNEL_OPTIONS}
				value={sourceChannel}
				onChange={onChangeSourceChannel}
				ariaLabel="Способ загрузки базы"
				fullWidth
			/>

			{watermarkSummary ? (
				<div
					className="flex flex-wrap items-center gap-2 rounded-xl border border-[var(--line)] bg-[var(--paper-soft)] px-3 py-2 text-xs text-[var(--ink-2)]"
					data-testid="migration-watermark-indicator"
				>
					<Clock className="w-3.5 h-3.5 text-[var(--primary-text)] shrink-0" />
					<span className="tabular-nums">
						{`Последняя дозагрузка: ${watermarkSummary.formattedDate} · таблиц: ${watermarkSummary.tablesCount}`}
						{watermarkSummary.syncedRows > 0
							? ` · строк: ${new Intl.NumberFormat(clinicLocale.staffUiLocale).format(watermarkSummary.syncedRows)}`
							: ""}
					</span>
				</div>
			) : watermarksError ? (
				<DenteStatusBanner
					visible
					tone="warning"
					message={watermarksError}
					actionLabel={onRetryWatermarks ? "Повторить" : undefined}
					onAction={onRetryWatermarks}
				/>
			) : null}

			{sourceChannel === "files" && (
				<div className="space-y-3">
					<DenteFileDropzone
						multiple
						inputRef={fileInputRef}
						accept=".csv,.tsv,.txt,.xlsx,.xls,.dbf,.sqlite,.db,.bak,.sql,.zip,.xml,.json"
						files={selectedFiles}
						onFilesSelected={(files) => onPickFiles(files)}
						title="Перетащите файлы или архив базы"
						description="Подходят таблицы CSV, Excel, DBF, SQLite и архивы клиники."
						selectLabel="Выбрать файлы"
						selectVariant={
							hasRestoredBundle || selectedFiles.length > 0
								? "secondary"
								: "primary"
						}
						testId="m5-pick-files-dropzone"
					/>

					{selectedFiles.length > 0 && filePreviewHead && (
						<div className="rounded-xl bg-[var(--paper-soft)] p-3 flex items-center justify-between gap-2">
							<span className="text-xs font-semibold text-[var(--ink)]">
								Выбрано файлов: {selectedFiles.length}
							</span>
							<DenteBadge tone="success">Предпросмотр готов</DenteBadge>
						</div>
					)}

					<div className="rounded-xl bg-[var(--paper-soft)] p-3 max-md:p-2">
						<DenteCheckbox
							checked={allowSmartAssist}
							onCheckedChange={onChangeAllowSmartAssist}
							label="Умное сопоставление колонок"
							description="Распознаёт нестандартные столбцы без передачи личных данных."
						/>
					</div>

					{selectedFiles.length > 0 && (
						<div className="flex justify-end pt-1">
							<DenteButton
								variant="primary"
								size="lg"
								clinicalAutonomy
								loading={busy}
								className="max-md:w-full"
								onClick={() => onUploadAndProbe([...selectedFiles])}
								data-testid="m5-probe-start-btn"
							>
								{busy
									? busyLabel || "Проверяем файлы"
									: "Разобрать и проверить"}
							</DenteButton>
						</div>
					)}
				</div>
			)}

			{sourceChannel === "local_db" && (
				<div className="space-y-3 rounded-xl bg-[var(--paper-soft)] p-4">
					<p className="text-xs text-[var(--ink-2)] leading-relaxed">
						Если предыдущая программа установлена на этом сервере или у вас есть
						готовая папка со снимками и базой данных, выберите её для поиска таблиц.
					</p>
					<div className="flex flex-wrap items-center gap-2">
						<DenteButton
							variant="primary"
							size="lg"
							clinicalAutonomy
							loading={discoveryLoading}
							leftIcon={<FolderSearch className="w-4 h-4" />}
							onClick={onRunLocalDiscovery}
						>
							Проверить установленные базы
						</DenteButton>
						<DenteButton
							variant="secondary"
							size="md"
							onClick={() => {
								onChangeSourceChannel("files");
								fileInputRef?.current?.click();
							}}
						>
							Загрузить резервную копию файлом
						</DenteButton>
					</div>

					{onInspectDicom && (
						<div className="pt-2 border-t border-[var(--line)] space-y-2.5">
							<DenteButton
								variant="ghost"
								size="sm"
								leftIcon={<ImageIcon className="w-4 h-4" />}
								rightIcon={
									showImageInspect ? (
										<ChevronUp className="w-4 h-4" />
									) : (
										<ChevronDown className="w-4 h-4" />
									)
								}
								onClick={() => setShowImageInspect((prev) => !prev)}
								aria-expanded={showImageInspect}
								data-testid="migration-dicom-inspect-toggle-btn"
							>
								Проверить снимок перед переносом
							</DenteButton>

							{showImageInspect && (
								<div className="space-y-2.5 rounded-xl border border-[var(--line)] bg-[var(--paper)] p-3">
									<div className="flex flex-col sm:flex-row sm:items-end gap-2">
										<div className="flex-1 min-w-0">
											<DenteInput
												label="Путь к файлу снимка на сервере"
												value={imageFilePath}
												onChange={(e) => setImageFilePath(e.target.value)}
												placeholder="Например: /data/images/study-01.dcm"
											/>
										</div>
										<DenteButton
											variant="secondary"
											size="md"
											loading={dicomInspectLoading}
											className="max-md:w-full shrink-0"
											onClick={() => onInspectDicom(imageFilePath)}
											data-testid="migration-dicom-inspect-submit-btn"
										>
											Проверить снимки
										</DenteButton>
									</div>

									<DenteStatusBanner
										visible={Boolean(dicomInspectError)}
										tone="warning"
										message={dicomInspectError}
										actionLabel="Повторить"
										onAction={() => onInspectDicom(imageFilePath)}
									/>

									{dicomInspectResult && (
										<div
											className="rounded-lg border border-[var(--line)] bg-[var(--paper-soft)] p-3 space-y-2 text-xs"
											data-testid="migration-dicom-inspect-result"
										>
											<div className="flex items-center justify-between gap-2">
												<span className="font-semibold text-[var(--ink)]">
													Сведения из заголовка снимка
												</span>
												{onClearDicomInspect && (
													<DenteButton
														variant="ghost"
														size="sm"
														onClick={onClearDicomInspect}
													>
														Скрыть
													</DenteButton>
												)}
											</div>
											<div className="grid grid-cols-1 sm:grid-cols-2 gap-x-4 gap-y-1.5">
												<div>
													<span className="text-[var(--muted)]">Пациент: </span>
													<span className="font-medium text-[var(--ink)]">
														{dicomInspectResult.metadata.patientName ?? "—"}
													</span>
												</div>
												<div>
													<span className="text-[var(--muted)]">
														Дата рождения:{" "}
													</span>
													<span className="font-medium text-[var(--ink)] tabular-nums">
														{dicomInspectResult.metadata.patientBirthDate ?? "—"}
													</span>
												</div>
												<div>
													<span className="text-[var(--muted)]">
														Дата снимка:{" "}
													</span>
													<span className="font-medium text-[var(--ink)] tabular-nums">
														{dicomInspectResult.metadata.studyDate
															? `${dicomInspectResult.metadata.studyDate}${dicomInspectResult.metadata.studyTime ? ` ${dicomInspectResult.metadata.studyTime}` : ""}`
															: "—"}
													</span>
												</div>
												<div>
													<span className="text-[var(--muted)]">Тип: </span>
													<span className="font-medium text-[var(--ink)]">
														{dicomInspectResult.metadata.modality ?? "—"}
													</span>
												</div>
												{dicomInspectResult.metadata.manufacturer && (
													<div>
														<span className="text-[var(--muted)]">
															Аппарат:{" "}
														</span>
														<span className="font-medium text-[var(--ink)]">
															{dicomInspectResult.metadata.manufacturer}
														</span>
													</div>
												)}
												{dicomInspectResult.metadata.institutionName && (
													<div>
														<span className="text-[var(--muted)]">
															Учреждение:{" "}
														</span>
														<span className="font-medium text-[var(--ink)]">
															{dicomInspectResult.metadata.institutionName}
														</span>
													</div>
												)}
												{(dicomInspectResult.metadata.studyDescription ??
													dicomInspectResult.metadata.seriesDescription) && (
													<div className="sm:col-span-2">
														<span className="text-[var(--muted)]">
															Описание:{" "}
														</span>
														<span className="font-medium text-[var(--ink)]">
															{dicomInspectResult.metadata.studyDescription ??
																dicomInspectResult.metadata.seriesDescription}
														</span>
													</div>
												)}
											</div>
											{dicomInspectResult.metadata.warnings.length > 0 && (
												<div className="space-y-1 pt-1 border-t border-[var(--line)] text-[var(--warn-fg)]">
													{dicomInspectResult.metadata.warnings.map((w, i) => (
														<div key={i}>{w}</div>
													))}
												</div>
											)}
										</div>
									)}
								</div>
							)}
						</div>
					)}
				</div>
			)}

			{sourceChannel === "cloud" && (
				<div className="space-y-3">
					<div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
						{CLOUD_CRM_OPTIONS.map((crm) => {
							const active = cloudVendorId === crm.id;
							return (
								<DenteCard
									key={crm.id}
									padding="sm"
									interactive
									className={
										active
											? "border-[var(--primary)] bg-[var(--paper-soft)]"
											: ""
									}
								>
									<div className="space-y-1.5">
										<div className="flex items-center justify-between gap-2">
											<span className="text-sm font-semibold text-[var(--ink)]">
												{crm.title}
											</span>
											{active && <DenteBadge tone="accent">Выбрано</DenteBadge>}
										</div>
										<p className="text-xs text-[var(--muted)]">
											{crm.description}
										</p>
										<DenteButton
											variant={active ? "secondary" : "ghost"}
											size="sm"
											onClick={() => setCloudVendorId(crm.id)}
										>
											{active ? "Выбрано" : "Выбрать систему"}
										</DenteButton>
									</div>
								</DenteCard>
							);
						})}
					</div>

					<div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
						<DenteInput
							label="Адрес или домен кабинета"
							value={cloudEndpoint}
							onChange={(e) => setCloudEndpoint(e.target.value)}
							placeholder="Например: clinic.dentalpro.online"
						/>
						<DenteInput
							label="Ключ доступа для чтения выгрузки"
							type="password"
							value={cloudToken}
							onChange={(e) => setCloudToken(e.target.value)}
							placeholder="Вставьте ключ из настроек старой программы"
						/>
					</div>

					<div className="flex justify-end">
						<DenteButton
							variant="primary"
							size="lg"
							clinicalAutonomy
							onClick={() => {
								if (!cloudEndpoint.trim() && !cloudToken.trim()) {
									onShowError(
										"Укажите адрес кабинета и ключ доступа или загрузите выгрузку файлом.",
									);
									return;
								}
								onChangeSourceChannel("files");
								onShowNotice(
									"Для гарантированной сверки до копейки загрузите выгрузку или архив выбранной системы на вкладке «Файлы и архивы».",
								);
							}}
						>
							Проверить подключение
						</DenteButton>
					</div>
				</div>
			)}
		</div>
	);
}
