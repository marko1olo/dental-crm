/**
 * ═══════════════════════════════════════════════════════════════════════════
 * DOCUMENTS TOOLBAR (КОМПАКТНЫЙ ТУЛБАР КАТАЛОГА ДОКУМЕНТОВ КЛИНИКИ)
 * 1-Row Compact Bar (36–44px) | Apple HIG / DENTE Design Tokens
 * Strict Lucide Icons | Zero Emojis | Mandates 8d, 8e, 8n
 * ═══════════════════════════════════════════════════════════════════════════
 */

import React from "react";
import {
	ClipboardCheck,
	FileCheck,
	FileText,
	Printer,
	Search,
	X,
} from "lucide-react";
import { DenteButton, DenteInput, DenteSegmented } from "../components/ui";
import type { DocumentsToolbarProps } from "./types";
import type { DocumentCategoryTab } from "../components/documents/DocumentNavTabs";

const CATEGORY_TABS: Array<{ key: DocumentCategoryTab; label: string }> = [
	{ key: "all", label: "Все документы" },
	{ key: "intake", label: "Договоры и согласия" },
	{ key: "clinical", label: "Архив карт" },
	{ key: "finance_tax", label: "Справки в налоговую" },
	{ key: "certificates_sanpin", label: "Акты и счета" },
];

export const DocumentsToolbar: React.FC<DocumentsToolbarProps> = ({
	activePatient,
	patientIssuedDocsCount,
	patientDraftDocsCount,
	activeCategoryTab,
	onSelectCategoryTab,
	searchQuery,
	onSearchChange,
	onOpenAutoclaveLog,
	onOpenPrimaryIntakePackage,
	onDirectPrintPrimaryIntake,
	navCategoryCounts,
	className = "",
}) => {
	return (
		<header
			className={`documents-main-toolbar flex flex-wrap items-center justify-between gap-2.5 py-2 px-3 mb-3 bg-[var(--paper,#ffffff)] rounded-xl border border-[var(--line,#e2e8f0)] shadow-2xs ${className}`}
			aria-label="Панель управления документами клиники"
		>
			{/* Левый остров: Пациент, статус бланков и Segmented Bar */}
			<div className="flex items-center gap-2.5 flex-wrap min-w-0">
				{/* Пациент и бейджи */}
				<div className="flex items-center gap-2 shrink-0">
					<div className="flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-[var(--paper-soft,#f1f5f9)] border border-[var(--line,#e2e8f0)]">
						<span className="text-xs font-bold text-[var(--ink,#0f172a)] truncate max-w-[200px]">
							{activePatient ? activePatient.fullName : "Пациенты клиники"}
						</span>
						<span
							className="text-[11px] font-semibold px-1.5 py-0.2 rounded-full bg-[var(--teal,#0d9488)]/15 text-[var(--teal,#0d9488)]"
							title="Количество выданных документов"
						>
							{patientIssuedDocsCount}
						</span>
						{patientDraftDocsCount > 0 && (
							<span
								className="text-[11px] font-medium px-1.5 py-0.2 rounded-full bg-[var(--paper,#ffffff)] border border-[var(--line,#e2e8f0)] text-[var(--muted,#64748b)]"
								title="Черновики бланков"
							>
								{patientDraftDocsCount} черн.
							</span>
						)}
					</div>
				</div>

				{/* Сегментированный переключатель категорий (Apple HIG Segmented Bar) */}
				<DenteSegmented<DocumentCategoryTab>
					size="sm"
					className="documents-category-segmented-bar shrink-0"
					ariaLabel="Фильтр по категориям документов"
					value={activeCategoryTab}
					onChange={onSelectCategoryTab}
					options={CATEGORY_TABS.map((cat) => ({
						value: cat.key,
						label: cat.label,
						count: navCategoryCounts ? navCategoryCounts[cat.key] : undefined,
					}))}
				/>
			</div>

			{/* Правый остров: Канонический поиск с padding-left >= 38px + Кнопки действий */}
			<div className="flex items-center gap-2 shrink-0">
				{/* Поисковое поле по стандарту Mandate Search Input */}
				<DenteInput
					type="search"
					value={searchQuery}
					onChange={(e) => onSearchChange(e.target.value)}
					placeholder="Поиск бланка или шаблона..."
					containerClassName="w-48 sm:w-60 shrink-0"
					leftIcon={<Search className="w-4 h-4 shrink-0" />}
					rightSlot={
						searchQuery ? (
							<DenteButton
								type="button"
								variant="ghost"
								size="sm"
								onClick={() => onSearchChange("")}
								title="Очистить поиск"
								aria-label="Очистить поиск"
								leftIcon={<X className="w-4 h-4 shrink-0" />}
							/>
						) : undefined
					}
				/>

				{/* Быстрая печать первичного пакета */}
				<DenteButton
					type="button"
					variant="primary"
					size="sm"
					onClick={onOpenPrimaryIntakePackage}
					data-testid="btn-print-primary-intake-package"
					title="Распечатать пакет первичного приёма (Договор + ИДС + Персданные + Анкета)"
					leftIcon={<Printer className="w-4 h-4 shrink-0" />}
				>
					Распечатать пакет первичного приёма
				</DenteButton>

				{/* Журнал стерилизации и автоклавирования (Тест-якорь) */}
				<DenteButton
					type="button"
					variant="secondary"
					size="sm"
					onClick={onOpenAutoclaveLog}
					className="documents-open-autoclave-log-257-btn"
					data-testid="documents-open-autoclave-log-257-btn"
					title="Открыть журнал контроля стерилизации и автоклавирования"
					leftIcon={
						<FileCheck className="w-4 h-4 text-[var(--teal,#0d9488)] shrink-0" />
					}
				>
					<span className="hidden sm:inline">Журнал автоклавирования</span>
				</DenteButton>
			</div>
		</header>
	);
};
