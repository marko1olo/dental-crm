import React, { useMemo, useState } from "react";
import type { GeneratedDocument } from "@dental/shared";
import { ChevronRight, FileText } from "lucide-react";
import { showToast } from "../../GlobalToast";
import { EmptyState } from "../../EmptyState";
import { getAllCatalogItems } from "../catalog/catalogItems";
import { MOBILE_CATEGORIES, isDemoShowcaseDocument } from "./mobileDocumentsConstants";
import { MobileDocumentPreviewSheet } from "./MobileDocumentPreviewSheet";
import type { MobileDocumentsHubProps } from "./mobileDocumentsTypes";
import { useMobileDocumentsFilter } from "./useMobileDocumentsFilter";
import { MobileDocumentsHeader } from "./MobileDocumentsHeader";
import { MobileDocumentsSearch } from "./MobileDocumentsSearch";
import { MobileCategoryChips } from "./MobileCategoryChips";
import { MobileStatusSegmentedBar } from "./MobileStatusSegmentedBar";
import { MobileDocumentItemCard } from "./MobileDocumentItemCard";
import { MobileDocumentsFloatingBar } from "./MobileDocumentsFloatingBar";
import { clientLogger } from "../../../services/logging/clientLogger.js";

export type { MobileDocumentsHubProps } from "./mobileDocumentsTypes";

export function MobileDocumentsHub(props: MobileDocumentsHubProps): React.JSX.Element {
	const [previewDoc, setPreviewDoc] = useState<GeneratedDocument | null>(null);
	const filter = useMobileDocumentsFilter(props.documents, props.documentLabels);

	const catalogTemplates = useMemo(
		() =>
			getAllCatalogItems({
				setSelectedA4Tab: () => props.onOpenPrimaryIntakeModal?.(),
				handleOpenKind: (kind) => props.onOpenCreateDocumentModal?.(kind),
				handleOpenTax: () => props.onOpenCreateDocumentModal?.("tax_deduction_certificate"),
				setIsDiplomaModalOpen: () => props.onOpenPrimaryIntakeModal?.(),
				setIsConsentModalOpen: () => props.onOpenCreateDocumentModal?.("informed_consent"),
			}),
		[props],
	);

	const filteredTemplates = useMemo(() => {
		let items = catalogTemplates;
		if (filter.activeCategory !== "all") {
			const catObj = MOBILE_CATEGORIES.find((c) => c.id === filter.activeCategory);
			if (catObj?.kinds) {
				const kindSet = new Set(catObj.kinds);
				items = items.filter((item) => item.kind && kindSet.has(item.kind));
			}
		}
		if (filter.searchQuery.trim()) {
			const q = filter.searchQuery.toLowerCase().trim();
			items = items.filter(
				(item) =>
					item.titleRu.toLowerCase().includes(q) ||
					item.badgeRu.toLowerCase().includes(q) ||
					item.descriptionRu.toLowerCase().includes(q),
			);
		}
		return items;
	}, [catalogTemplates, filter.activeCategory, filter.searchQuery]);

	const effectiveCategoryCounts = useMemo(() => {
		if (filter.effectiveDocuments.length > 0) return filter.categoryCounts;
		const counts: Record<string, number> = { all: catalogTemplates.length };
		for (const cat of MOBILE_CATEGORIES) {
			if (cat.id === "all") continue;
			if (cat.kinds) {
				const kindSet = new Set(cat.kinds);
				counts[cat.id] = catalogTemplates.filter((item) => item.kind && kindSet.has(item.kind)).length;
			} else {
				counts[cat.id] = 0;
			}
		}
		return counts;
	}, [filter.effectiveDocuments.length, filter.categoryCounts, catalogTemplates]);

	const showCatalogFallback = filter.effectiveDocuments.length === 0 && filter.activeStatus === "all";
	const displayTotalCount =
		filter.effectiveDocuments.length > 0 ? filter.filteredDocs.length : filteredTemplates.length;

	const triggerTactile = () => {
		try {
			if (typeof navigator !== "undefined" && navigator.vibrate) navigator.vibrate(10);
		} catch (err) {
			clientLogger.warn("Виброотклик недоступен на устройстве", err, {
				module: "MobileDocumentsHub",
			});
		}
	};
	const handleOpenPreview = (doc: GeneratedDocument) => {
		triggerTactile();
		setPreviewDoc(doc);
	};
	const handleCatalogItemActivate = (item: (typeof catalogTemplates)[number]) => {
		triggerTactile();
		if (item.kind && props.onOpenCreateDocumentModal) {
			props.onOpenCreateDocumentModal(item.kind);
		} else {
			item.onQuickAction?.();
		}
	};

	return (
		<div
			className="w-full flex flex-col space-y-1.5 pb-[calc(140px+env(safe-area-inset-bottom,0px))] overflow-x-clip"
			data-testid="mobile-documents-hub"
			style={{ maxWidth: "100vw" }}
		>
			<MobileDocumentsHeader
				totalCount={filter.effectiveDocuments.length > 0 ? filter.effectiveDocuments.length : catalogTemplates.length}
				activePatient={props.activePatient}
				onDirectPrintPrimaryIntake={props.onDirectPrintPrimaryIntake}
				triggerTactile={triggerTactile}
			/>
			<MobileDocumentsSearch
				searchQuery={filter.searchQuery}
				onSearchChange={filter.setSearchQuery}
				onClear={() => filter.setSearchQuery("")}
			/>
			<MobileCategoryChips
				activeCategory={filter.activeCategory}
				categoryCounts={effectiveCategoryCounts}
				onSelectCategory={filter.setActiveCategory}
				triggerTactile={triggerTactile}
			/>
			<MobileStatusSegmentedBar
				activeStatus={filter.activeStatus}
				totalCount={displayTotalCount}
				onStatusChange={filter.setActiveStatus}
			/>
			<MobileDocumentsFloatingBar
				onDirectPrintPrimaryIntake={props.onDirectPrintPrimaryIntake}
				onOpenPrimaryIntakeModal={props.onOpenPrimaryIntakeModal}
				onOpenCreateDocumentModal={props.onOpenCreateDocumentModal}
				triggerTactile={triggerTactile}
			/>
			<div className="px-4 pb-20">
				{filter.filteredDocs.length > 0 ? (
					<div
						className="rounded-[18px] bg-[var(--paper)] border border-[var(--line)] shadow-sm overflow-hidden divide-y divide-[var(--line-subtle)]"
						role="list"
						aria-label="Список документов"
					>
						{filter.filteredDocs.map((doc) => (
							<MobileDocumentItemCard
								key={doc.id}
								doc={doc}
								documentLabels={props.documentLabels}
								money={props.money}
								formatShortDate={props.formatShortDate}
								onOpenPreview={handleOpenPreview}
							/>
						))}
					</div>
				) : showCatalogFallback && filteredTemplates.length > 0 ? (
					<div className="space-y-2">
						<div className="text-xs font-medium text-[var(--ink-muted)] px-1">
							Доступные бланки ({filteredTemplates.length})
						</div>
						<div
							className="rounded-[18px] bg-[var(--paper)] border border-[var(--line)] shadow-sm overflow-hidden divide-y divide-[var(--line-subtle)]"
							role="list"
							aria-label="Каталог бланков"
						>
							{filteredTemplates.map((item) => {
								const IconComp = item.icon;
								return (
									<div
										key={item.id}
										role="button"
										tabIndex={0}
										onClick={() => handleCatalogItemActivate(item)}
										onKeyDown={(e) => {
											if (e.key === "Enter" || e.key === " ") {
												e.preventDefault();
												handleCatalogItemActivate(item);
											}
										}}
										data-testid={`mobile-catalog-item-${item.id}`}
										className="w-full min-h-[56px] px-3.5 py-3 flex items-center justify-between gap-3 text-left bg-transparent hover:bg-[var(--paper-soft)] active:bg-[var(--paper-soft)] transition-colors cursor-pointer"
									>
										<div className="flex items-center gap-3 min-w-0 flex-1">
											<span className="w-9 h-9 rounded-xl bg-[var(--paper-soft)] border border-[var(--line-subtle)] text-[var(--ink-muted)] flex items-center justify-center shrink-0">
												<IconComp className="w-4 h-4 shrink-0" aria-hidden="true" />
											</span>
											<div className="min-w-0 flex-1">
												<div className="text-[14px] font-semibold text-[var(--ink)] leading-snug">
													{item.titleRu}
												</div>
												<div className="text-xs text-[var(--ink-muted)] mt-0.5 leading-snug">
													{item.badgeRu}
												</div>
											</div>
										</div>
										<ChevronRight className="w-4 h-4 text-[var(--ink-muted)] shrink-0" aria-hidden="true" />
									</div>
								);
							})}
						</div>
					</div>
				) : (
					<EmptyState
						title="Документы не найдены"
						description="По заданным фильтрам нет документов. Попробуйте изменить параметры поиска или категорию."
						icon={<FileText size={28} className="text-[var(--muted)]" aria-hidden="true" />}
						className="my-4 py-8"
					/>
				)}
			</div>
			<MobileDocumentPreviewSheet
				document={previewDoc}
				isOpen={Boolean(previewDoc)}
				onClose={() => setPreviewDoc(null)}
				onPrint={(doc) => {
					setPreviewDoc(null);
					if (isDemoShowcaseDocument(doc)) {
						showToast("Демо-образец: выберите реального пациента для печати PDF", "info");
						return;
					}
					void props.onDownloadPdf(doc.id);
				}}
				onSharePdf={(doc) => {
					setPreviewDoc(null);
					if (isDemoShowcaseDocument(doc)) {
						showToast("Демо-образец: выберите реального пациента для отправки PDF", "info");
						return;
					}
					void props.onDownloadPdf(doc.id);
				}}
				onOpenHtml={(doc) => {
					setPreviewDoc(null);
					if (isDemoShowcaseDocument(doc)) {
						showToast("Демо-образец: выберите реального пациента для просмотра бланка", "info");
						return;
					}
					void props.onOpenHtml(doc.id);
				}}
				onViewAuditFacts={(doc) => {
					setPreviewDoc(null);
					if (isDemoShowcaseDocument(doc)) {
						showToast("Паспорт выдачи доступен только для реальных документов клиники", "info");
						return;
					}
					void props.onLoadAuditFacts?.(doc.id);
				}}
				onVerifyAndIssue={(doc) => {
					setPreviewDoc(null);
					if (isDemoShowcaseDocument(doc)) {
						showToast("Демо-образец нельзя выдать в боевом реестре", "info");
						return;
					}
					props.onRequestIssue?.(doc);
				}}
				documentLabels={props.documentLabels}
				documentStatusLabels={props.documentStatusLabels}
				money={props.money}
				formatShortDate={props.formatShortDate}
				activePatientName={props.activePatient?.fullName}
				activePatientPhone={props.activePatient?.phone}
				activeDoctorName={props.activeDoctor?.fullName}
			/>
		</div>
	);
}
