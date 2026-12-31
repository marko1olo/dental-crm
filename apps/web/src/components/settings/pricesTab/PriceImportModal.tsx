import type { PricelistCollisionStrategy } from "@dental/shared";
import {
	AlertTriangle,
	FileSpreadsheet,
	RefreshCw,
	Sparkles,
	UploadCloud,
	X,
} from "lucide-react";
import type React from "react";
import { PriceListMappingDiffView } from "../../catalog/mappingDiff/PriceListMappingDiffView";
import {
	DenteButton,
	DenteFileDropzone,
	DenteSelect,
	DenteTextarea,
	ResponsiveModalSurface,
} from "../../ui";
import type { PriceImportModalProps } from "./types";

export function PriceImportModal({
	isDropzoneOpen,
	onCloseDropzone,
	scannerMode,
	setScannerMode,
	scannerDragOver,
	setScannerDragOver,
	scannerFile,
	scannerText,
	setScannerText,
	scannerCollisionStrategy,
	setScannerCollisionStrategy,
	isScanningPricelist,
	scannerError,
	nativeFileInputRef,
	onProcessScannerFile,
	onRunScannerRequest,
	isMappingDiffOpen,
	onCloseMappingDiff,
	mappingDiffItems,
	setMappingDiffItems,
	handleCommitPricelistDiff,
	isCommittingImport,
	existingCatalogReferences,
	onDirectFlatImport,
}: PriceImportModalProps) {
	return (
		<>
			{/* Zero-Barrier Clinic Pricelist Scanner & Import Banner (Mandate 8n) */}
			{isDropzoneOpen && (
				<div
					className="p-3 sm:p-4 mb-4 rounded-xl border border-[var(--line)] bg-[var(--paper)] shadow-xs flex flex-col gap-3 animate-in fade-in duration-200 max-w-full overflow-hidden"
					data-testid="native-pricelist-dropzone-banner"
				>
					<div className="flex items-center justify-between border-b border-[var(--line)] pb-2.5">
						<div className="flex items-center gap-2">
							<div className="w-7 h-7 rounded-lg bg-[var(--teal-soft)] text-[var(--teal-text)] flex items-center justify-center shrink-0">
								<Sparkles size={16} className="text-current shrink-0" />
							</div>
							<div>
								<h4 className="text-xs sm:text-sm font-bold text-[var(--ink)] leading-snug">
									Импорт прейскуранта клиники (Excel / CSV / Текст)
								</h4>
								<p className="text-xs text-[var(--muted)] leading-tight">
									Загрузите файл Excel (.xlsx, .xls) или CSV с двумя колонками [ Название | Цена ] либо вставьте строки списка услуг. Категории проставляются автоматически.
								</p>
							</div>
						</div>
						<DenteButton
							type="button"
							variant="ghost"
							size="sm"
							onClick={onCloseDropzone}
							className="p-1 text-[var(--muted)] hover:text-[var(--ink)]"
							title="Скрыть зону импорта"
							aria-label="Скрыть зону импорта"
						>
							<X size={15} className="text-current shrink-0" />
						</DenteButton>
					</div>

					{/* Mode selector (File vs Text) & Collision Strategy */}
					<div className="flex items-center gap-2 flex-wrap sm:flex-nowrap justify-between w-full">
						<div className="dente-segmented-bar shrink-0" role="tablist">
							<DenteButton
								type="button"
								variant={scannerMode === "file" ? "secondary" : "ghost"}
								size="sm"
								onClick={() => setScannerMode("file")}
								className={`dente-segmented-item ${scannerMode === "file" ? "active" : ""}`}
								data-active={scannerMode === "file"}
							>
								Файл Excel / CSV
							</DenteButton>
							<DenteButton
								type="button"
								variant={scannerMode === "text" ? "secondary" : "ghost"}
								size="sm"
								onClick={() => setScannerMode("text")}
								className={`dente-segmented-item ${scannerMode === "text" ? "active" : ""}`}
								data-active={scannerMode === "text"}
							>
								Вставка текста
							</DenteButton>
						</div>

						<div className="flex items-center gap-1.5 w-full sm:w-auto min-w-0">
							<span className="text-xs text-[var(--muted)] hidden sm:inline shrink-0">
								Стратегия:
							</span>
							<DenteSelect
								value={scannerCollisionStrategy}
								onChange={(val) => {
									if (
										val === "update_existing" ||
										val === "skip_duplicates" ||
										val === "create_new"
									) {
										setScannerCollisionStrategy(val);
									}
								}}
								ariaLabel="Стратегия сопоставления с существующим прейскурантом"
								testId="pricelist-collision-strategy-select"
								options={[
									{
										value: "update_existing",
										label: "Обновить существующие и добавить новые",
									},
									{
										value: "skip_duplicates",
										label: "Пропускать дубликаты",
									},
									{
										value: "create_new",
										label: "Создавать как новые позиции",
									},
								]}
							/>
						</div>
					</div>

					{/* Dropzone area or Textarea */}
					{scannerMode === "file" ? (
						<div className="flex flex-col gap-2">
							<DenteFileDropzone
								accept=".xlsx,.xls,.ods,.csv,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
								onFilesSelected={(files) => {
									const file = files[0];
									if (file) onProcessScannerFile(file);
								}}
								title="Перетащите сюда файл прейскуранта или нажмите для выбора"
								description="Поддерживаются книги Excel (.xlsx, .xls) и файлы CSV (.csv) [ Название | Цена ]"
								selectLabel="Выбрать файл"
							/>

							{scannerFile && (
								<div className="p-2.5 rounded-xl bg-[var(--paper-soft)] border border-[var(--line)] flex flex-col sm:flex-row items-center justify-between gap-2.5">
									<div className="inline-flex items-center gap-2 text-xs font-semibold text-[var(--ink)] min-w-0">
										<FileSpreadsheet
											size={16}
											className="text-[var(--teal-text)] shrink-0"
										/>
										<span className="truncate max-w-xs">{scannerFile.name}</span>
										<span className="text-xs text-[var(--muted)] shrink-0">
											({Math.round(scannerFile.size / 1024)} КБ)
										</span>
									</div>
									<div className="flex items-center gap-2 w-full sm:w-auto shrink-0">
										<DenteButton
											type="button"
											variant="primary"
											size="sm"
											data-testid="btn-flat-import-commit"
											onClick={() => {
												if (isScanningPricelist || isCommittingImport) return;
												onDirectFlatImport?.({
													fileBase64: scannerFile.base64,
													filename: scannerFile.name,
												});
											}}
											className="flex-1 sm:flex-initial"
											leftIcon={<Sparkles size={13} className="text-current shrink-0" />}
										>
											<span>
												{isCommittingImport
													? "Импортируем"
													: "Импортировать в каталог"}
											</span>
										</DenteButton>
										<DenteButton
											type="button"
											variant="secondary"
											size="sm"
											data-testid="btn-flat-import-preview"
											onClick={() => {
												if (isScanningPricelist || isCommittingImport) return;
												onRunScannerRequest({
													fileBase64: scannerFile.base64,
													filename: scannerFile.name,
												});
											}}
										>
											<span>Предпросмотр</span>
										</DenteButton>
									</div>
								</div>
							)}
						</div>
					) : (
						<div className="flex flex-col gap-2">
							<DenteTextarea
								data-testid="native-pricelist-text-input"
								rows={4}
								value={scannerText}
								onChange={(e) => setScannerText(e.target.value)}
								placeholder="Например: «Пломба световая 4500» или «Удаление зуба сложное 6000»"
								className="font-mono text-xs placeholder:font-sans"
							/>
							<div className="flex items-center justify-end gap-2">
								<DenteButton
									type="button"
									variant="primary"
									size="sm"
									data-testid="btn-flat-text-commit"
									onClick={() => {
										if (isScanningPricelist || isCommittingImport || !scannerText.trim()) return;
										onDirectFlatImport?.({
											rawContent: scannerText,
											filename: "pricelist_text.csv",
										});
									}}
									leftIcon={<Sparkles size={13} className="text-current shrink-0" />}
								>
									<span>
										{isCommittingImport
											? "Импортируем"
											: "Импортировать в каталог"}
									</span>
								</DenteButton>
								<DenteButton
									type="button"
									variant="secondary"
									size="sm"
									onClick={() => {
										if (isScanningPricelist || isCommittingImport || !scannerText.trim()) return;
										onRunScannerRequest({ rawContent: scannerText });
									}}
								>
									<span>
										{isScanningPricelist ? "Сканируем" : "Предпросмотр"}
									</span>
								</DenteButton>
							</div>
						</div>
					)}

					{isScanningPricelist && (
						<div className="text-center py-2 flex items-center justify-center gap-2 text-xs text-[var(--teal-text)] font-semibold">
							<RefreshCw size={14} className="animate-spin text-current shrink-0" />
							<span>Разбираем строки прайса и подбираем категории услуг</span>
						</div>
					)}

					{scannerError && (
						<div
							role="alert"
							className="p-2 rounded-lg bg-[var(--bad-bg)] border border-[var(--bad-line)] text-[var(--bad-fg)] text-xs flex items-center gap-2 font-medium"
						>
							<AlertTriangle size={14} className="text-current shrink-0" />
							<span>{scannerError}</span>
						</div>
					)}
				</div>
			)}

			{/* Dual-Pane Mapping Diff Modal (Mandates 8c, 8d, 8e & 8p) */}
			<ResponsiveModalSurface
				open={isMappingDiffOpen}
				onClose={onCloseMappingDiff}
				title="Предпросмотр и проверка строк прейскуранта"
				size="studio"
				testId="price-mapping-diff-modal"
			>
				<div className="h-[72dvh] overflow-hidden">
					<PriceListMappingDiffView
						items={mappingDiffItems}
						onItemsChange={(updated) => setMappingDiffItems([...updated])}
						onApply={handleCommitPricelistDiff}
						onCancel={onCloseMappingDiff}
						existingCatalog={existingCatalogReferences}
						isLoading={isCommittingImport}
					/>
				</div>
			</ResponsiveModalSurface>
		</>
	);
}
