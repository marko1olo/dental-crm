import {
	FileSpreadsheet,
	FileText,
	ImageIcon,
	Sparkles,
	X,
} from "lucide-react";
import React from "react";
import { DenteButton, DenteFileDropzone, DenteTextarea } from "../../ui";
import type { PricesImportDropzoneProps } from "./types";

export const PricesImportDropzone: React.FC<PricesImportDropzoneProps> = ({
	activeSourceMode,
	setActiveSourceMode,
	setPricelistSourceKind,
	dragOver: _dragOver,
	setDragOver: _setDragOver,
	selectedFile,
	isParsingFile,
	handleFileSelect,
	fileInputRef: _fileInputRef,
	pricelistText = "",
	setPricelistText,
	isPricelistAnalyzing = false,
	analyzePricelist,
	pricelistImageName = null,
	clearPricelistImage,
	attachPricelistImage,
}) => {
	return (
		<div className="pricelist-upload-area">
			{/* Mode Switcher — Canonical Dente Segmented Bar */}
			<div className="dente-segmented-bar mb-3 shrink-0" role="tablist">
				<DenteButton
					type="button"
					variant={activeSourceMode === "excel_csv" ? "secondary" : "ghost"}
					size="sm"
					className={`dente-segmented-item ${activeSourceMode === "excel_csv" ? "active" : ""}`}
					data-active={activeSourceMode === "excel_csv"}
					onClick={() => setActiveSourceMode("excel_csv")}
					leftIcon={<FileSpreadsheet size={15} />}
				>
					<span>Excel (.xlsx, .xls) и CSV (.csv)</span>
				</DenteButton>
				<DenteButton
					type="button"
					variant={activeSourceMode === "text" ? "secondary" : "ghost"}
					size="sm"
					className={`dente-segmented-item ${activeSourceMode === "text" ? "active" : ""}`}
					data-active={activeSourceMode === "text"}
					onClick={() => {
						setActiveSourceMode("text");
						setPricelistSourceKind?.("text");
					}}
					leftIcon={<FileText size={15} />}
				>
					<span>Вставка текста</span>
				</DenteButton>
				<DenteButton
					type="button"
					variant={activeSourceMode === "photo" ? "secondary" : "ghost"}
					size="sm"
					className={`dente-segmented-item ${activeSourceMode === "photo" ? "active" : ""}`}
					data-active={activeSourceMode === "photo"}
					onClick={() => {
						setActiveSourceMode("photo");
						setPricelistSourceKind?.("photo");
					}}
					leftIcon={<ImageIcon size={15} />}
				>
					<span>Фото / Скан (ИИ-распознавание)</span>
				</DenteButton>
			</div>

			{/* 1. Excel / CSV Dropzone Mode */}
			{activeSourceMode === "excel_csv" && (
				<div className="space-y-3 mb-4">
					<DenteFileDropzone
						accept=".xlsx,.xls,.ods,.csv,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
						onFilesSelected={(files) => {
							const file = files[0];
							if (file) handleFileSelect(file);
						}}
						title="Перетащите сюда файл прейскуранта или нажмите для выбора"
						description="Поддерживаются книги Excel (.xlsx, .xls), OpenDocument (.ods) и файлы CSV (.csv)"
						selectLabel="Выбрать файл"
					/>
					{selectedFile && (
						<div className="p-2.5 rounded-xl bg-[var(--paper-soft)] border border-[var(--line)] text-xs font-medium text-[var(--ink)] flex items-center justify-between gap-2">
							<span className="truncate">{selectedFile.name}</span>
							<span className="text-[var(--muted)] shrink-0">
								{Math.round(selectedFile.size / 1024)} КБ
							</span>
						</div>
					)}

					{isParsingFile && (
						<div style={{ marginTop: "12px", textAlign: "center" }}>
							<div className="pricelist-progress-bar-container">
								<div
									className="pricelist-progress-bar-fill"
									style={{ width: "70%" }}
								/>
							</div>
							<span style={{ fontSize: "13px", color: "var(--muted)" }}>
								Анализ книги, распознавание колонок и сопоставление услуг...
							</span>
						</div>
					)}
				</div>
			)}

			{/* 2. Text Area Mode */}
			{activeSourceMode === "text" && (
				<div className="pricelist-input-group">
					<DenteTextarea
						placeholder="Вставьте сюда строки прейскуранта (например, из буфера обмена или таблицы)..."
						rows={8}
						value={pricelistText}
						onChange={(e) => setPricelistText?.(e.target.value)}
					/>
					<div className="mt-2 flex justify-end">
						<DenteButton
							variant="primary"
							size="sm"
							type="button"
							clinicalAutonomy={false}
							disabled={isPricelistAnalyzing || !pricelistText.trim()}
							onClick={analyzePricelist}
							leftIcon={<Sparkles size={16} className="mr-1 inline" />}
						>
							{isPricelistAnalyzing ? "Анализ..." : "Распознать текст"}
						</DenteButton>
					</div>
				</div>
			)}

			{/* 3. Photo / Scan Mode */}
			{(activeSourceMode === "photo" || activeSourceMode === "scan") && (
				<div className="space-y-3">
					{pricelistImageName ? (
						<div className="file-attached p-4 rounded-xl border border-[var(--line)] bg-[var(--paper-soft)] flex items-center justify-between gap-2">
							<div className="flex items-center gap-2 text-xs font-semibold text-[var(--ink)]">
								<ImageIcon size={24} className="text-[var(--teal-text)]" />
								<span>{pricelistImageName}</span>
							</div>
							<DenteButton
								type="button"
								variant="destructive-ghost"
								size="sm"
								aria-label="Удалить изображение"
								onClick={() => clearPricelistImage?.()}
							>
								<X size={16} />
							</DenteButton>
						</div>
					) : (
						<DenteFileDropzone
							accept="image/*"
							onFilesSelected={(files) => {
								const file = files[0];
								if (file && attachPricelistImage) attachPricelistImage(file);
							}}
							title="Нажмите для загрузки фото или скана"
							description="PNG, JPG до 10MB"
							selectLabel="Выбрать изображение"
						/>
					)}
				</div>
			)}
		</div>
	);
};
