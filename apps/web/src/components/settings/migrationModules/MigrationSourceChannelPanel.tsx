/**
 * apps/web/src/components/settings/migrationModules/MigrationSourceChannelPanel.tsx
 *
 * Экран №1: выбор источника для переноса (файлы/архивы, локальная база на ПК, облачная программа).
 */

import { Cloud, Database, FolderSearch, UploadCloud } from "lucide-react";
import React, { useState } from "react";
import {
	DenteBadge,
	DenteButton,
	DenteCard,
	DenteInput,
	DenteSegmented,
	type DenteSegmentedOption,
} from "../../ui";
import type { DetectedLocalCrmSummary } from "./migrationWizardApi";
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
			icon: <UploadCloud className="w-4 h-4" />,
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
	readonly fileInputRef: React.RefObject<HTMLInputElement | null>;
	readonly onPickFiles: (files: FileList | null) => void;
	readonly onRunLocalDiscovery: () => void;
	readonly onUploadAndProbe: (files: File[]) => void;
	readonly onShowNotice: (msg: string) => void;
	readonly onShowError: (msg: string) => void;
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
}: MigrationSourceChannelPanelProps): React.ReactElement {
	const [isDragging, setIsDragging] = useState(false);
	const [cloudVendorId, setCloudVendorId] = useState<string>("yclients");
	const [cloudEndpoint, setCloudEndpoint] = useState<string>("");
	const [cloudToken, setCloudToken] = useState<string>("");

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
										fileInputRef.current?.click();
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

			{sourceChannel === "files" && (
				<div className="space-y-3">
					<input
						ref={fileInputRef}
						type="file"
						multiple
						accept=".csv,.tsv,.txt,.xlsx,.xls,.dbf,.sqlite,.db,.bak,.sql,.zip,.xml,.json"
						className="hidden"
						onChange={(e) => onPickFiles(e.target.files)}
					/>

					<div
						className={`rounded-2xl border-2 border-dashed p-4 max-md:p-3 text-center transition-colors ${
							isDragging
								? "border-[var(--primary)] bg-[var(--paper-soft)]"
								: "border-[var(--line)] bg-[var(--paper-soft)]/60"
						}`}
						onDragOver={(e) => {
							e.preventDefault();
							setIsDragging(true);
						}}
						onDragLeave={() => setIsDragging(false)}
						onDrop={(e) => {
							e.preventDefault();
							setIsDragging(false);
							onPickFiles(e.dataTransfer.files);
						}}
					>
						<UploadCloud className="w-7 h-7 max-md:w-6 max-md:h-6 text-[var(--primary)] mx-auto mb-1.5" />
						<div className="text-sm font-semibold text-[var(--ink)]">
							Перетащите файлы или архив базы
						</div>
						<p className="text-xs text-[var(--muted)] mt-1 max-w-lg mx-auto">
							Подходят таблицы CSV, Excel, DBF, SQLite и архивы клиники.
						</p>
						<div className="mt-2.5 flex flex-wrap justify-center gap-2">
							<DenteButton
								variant="secondary"
								size="md"
								onClick={() => fileInputRef.current?.click()}
								data-testid="m5-pick-files-btn"
							>
								Выбрать файлы
							</DenteButton>
						</div>
					</div>

					{selectedFiles.length > 0 && (
						<div className="rounded-xl bg-[var(--paper-soft)] p-3 space-y-2">
							<div className="flex items-center justify-between gap-2">
								<span className="text-xs font-semibold text-[var(--ink)]">
									Выбрано файлов: {selectedFiles.length}
								</span>
								{filePreviewHead && (
									<DenteBadge tone="success">Предпросмотр готов</DenteBadge>
								)}
							</div>
							<div className="flex flex-wrap gap-1.5">
								{selectedFiles.map((file) => (
									<span
										key={`${file.name}-${file.size}`}
										className="rounded-md bg-[var(--paper)] px-2 py-1 text-xs text-[var(--ink-2)]"
									>
										{file.name}
									</span>
								))}
							</div>
						</div>
					)}

					<label className="flex items-center gap-2.5 rounded-xl bg-[var(--paper-soft)] p-3 max-md:p-2 cursor-pointer">
						<input
							type="checkbox"
							checked={allowSmartAssist}
							onChange={(e) => onChangeAllowSmartAssist(e.target.checked)}
							className="w-4 h-4 shrink-0 accent-[var(--primary)]"
						/>
						<span className="text-xs text-[var(--ink-2)] leading-snug">
							<strong className="font-semibold text-[var(--ink)] block">
								Умное сопоставление колонок
							</strong>
							<span className="max-md:hidden">
								Распознаёт нестандартные столбцы без передачи личных данных.
							</span>
						</span>
					</label>

					<div className="flex justify-end pt-1">
						<DenteButton
							variant="primary"
							size="lg"
							clinicalAutonomy
							loading={busy}
							className="max-md:w-full"
							onClick={() => {
								if (selectedFiles.length === 0) {
									fileInputRef.current?.click();
									return;
								}
								onUploadAndProbe([...selectedFiles]);
							}}
							data-testid="m5-probe-start-btn"
						>
							{busy
								? busyLabel || "Проверяем файлы..."
								: selectedFiles.length > 0
									? "Разобрать и проверить"
									: "Выбрать и разобрать выгрузку"}
						</DenteButton>
					</div>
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
								fileInputRef.current?.click();
							}}
						>
							Загрузить резервную копию файлом
						</DenteButton>
					</div>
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
