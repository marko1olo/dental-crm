/**
 * VisitConsentsTab.tsx
 * ============================================================================
 * КЛИНИЧЕСКИЙ АРМ ИНФОРМИРОВАННЫХ СОГЛАСИЙ (ИДС) У КРЕСЛА ВРАЧА-СТОМАТОЛОГА
 * ============================================================================
 * 
 * Декомпозирован по Мандату 8b (лимит строк <= 800):
 * - consents/visitConsentTypes.ts: интерфейсы и конфигурации
 * - consents/visitConsentsTabStyles.ts: CSS-стили
 * - consents/useVisitConsentsLogic.ts: хук бизнес-логики, синхронизации и печати
 * - consents/ConsentScopeMismatchBanner.tsx: индикатор несовпадения объема вмешательств
 * - consents/Consent1ClickBatchBanner.tsx: баннер 1-клик пакета на сегодня
 * - consents/ConsentItemRow.tsx: строка согласия с действиями и инлайн-превью
 * - consents/ConsentArchiveSection.tsx: архив подписанных согласий и гарантийный паспорт
 */

import React from "react";
import {
	ShieldCheck,
	FileText,
	FileCheck,
	Award,
	History,
	Printer,
} from "lucide-react";

// Re-export all types and configs for full backwards compatibility
export * from "./consents/visitConsentTypes";

import { type VisitConsentsTabProps } from "./consents/visitConsentTypes";
import { VISIT_CONSENTS_TAB_STYLES } from "./consents/visitConsentsTabStyles";
import { ConsentScopeMismatchBanner } from "./consents/ConsentScopeMismatchBanner";
import { ConsentPackageBatchBanner } from "./consents/ConsentPackageBatchBanner";
import { ConsentItemRow } from "./consents/ConsentItemRow";
import { ConsentArchiveSection } from "./consents/ConsentArchiveSection";
import { useVisitConsentsLogic } from "./consents/useVisitConsentsLogic";
import { DenteButton } from "../ui";

export function VisitConsentsTab(props: VisitConsentsTabProps) {
	const {
		onOpenInformedConsentModal,
		onOpenWarrantyModal,
		onFastPrintMedicalCard,
		onFastPrint043u,
	} = props;

	const {
		activeSubTab,
		setActiveSubTab,
		expandedCards,
		toggleCardExpand,
		activeDropdownKey,
		setActiveDropdownKey,
		substitutionContext,
		consentScopeMismatch,
		itemsWithStatus,
		unsignedRequiredItems,
		archiveList,
		handleTogglePaperSigned,
		handleMarkAllRequiredTodaySigned,
		handlePrintSingleFilled,
		handlePrintSingleBlank,
		handlePrintTodayPackage,
		handleFormAddendumConsent,
		handleMarkAddendumSigned,
	} = useVisitConsentsLogic(props);

	return (
		<div className="vct-root" data-testid="visit-consents-tab-panel">
			<style>{VISIT_CONSENTS_TAB_STYLES}</style>

			{/* ═══ ВЕРХНЯЯ ШАПКА РАБОЧЕГО МЕСТА СОГЛАСИЙ ═══ */}
			<div className="vct-header">
				<div className="vct-title-group">
					<h3 className="vct-title">
						<ShieldCheck size={18} style={{ color: "var(--teal-text)" }} />
						<span>Информированные согласия (ИДС) и гарантии</span>
					</h3>
					<p className="vct-subtitle">
						Защита врача и пациента, согласия на медицинские вмешательства и паспорт гарантий
					</p>
				</div>
				<div className="vct-header-actions">
					<DenteButton
						type="button"
						variant="secondary"
						size="sm"
						onClick={onOpenInformedConsentModal}
						data-testid="btn-visit-open-consent-modal"
						title="Открыть каталог бланков согласий (печать А4 и архив)"
						leftIcon={<FileText className="w-3.5 h-3.5 shrink-0" />}
					>
						<span>Бланки согласий ИДС</span>
					</DenteButton>
					<DenteButton
						type="button"
						variant="secondary"
						size="sm"
						onClick={onOpenWarrantyModal}
						data-testid="btn-visit-warranty-passport"
						title="Открыть гарантийный паспорт пациента"
						leftIcon={<Award className="w-3.5 h-3.5 shrink-0" />}
					>
						<span>Гарантийный паспорт</span>
					</DenteButton>
				</div>
			</div>

			{/* ═══ ЮРИДИЧЕСКИЙ ИНДИКАТОР: CONSENT SCOPE MISMATCH (МАНДАТ 8e) ═══ */}
			<ConsentScopeMismatchBanner
				mismatch={consentScopeMismatch}
				onFormAddendumConsent={handleFormAddendumConsent}
				onMarkAddendumSigned={handleMarkAddendumSigned}
			/>

			{/* ═══ HOT PATH БАННЕР: ПАКЕТ СОГЛАСИЙ НА СЕГОДНЯ (МАНДАТ 8e) ═══ */}
			<ConsentPackageBatchBanner
				unsignedRequiredItems={unsignedRequiredItems}
				onPrintTodayPackage={handlePrintTodayPackage}
				onMarkAllRequiredTodaySigned={handleMarkAllRequiredTodaySigned}
				onOpenInformedConsentModal={onOpenInformedConsentModal}
			/>

			{/* ═══ НАВИГАЦИОННАЯ СТРОКА: АКТУАЛЬНЫЕ СОГЛАСИЯ / АРХИВ ═══ */}
			<div className="vct-nav-row">
				<div className="vct-tabs-nav">
					<DenteButton
						type="button"
						variant={activeSubTab === "current" ? "primary" : "ghost"}
						size="sm"
						className={`vct-tab-trigger ${activeSubTab === "current" ? "active" : ""}`}
						onClick={() => setActiveSubTab("current")}
						leftIcon={<FileCheck className="w-3.5 h-3.5 shrink-0" />}
					>
						<span>Актуальные согласия приёма</span>
						<span className="vct-counter-badge">{itemsWithStatus.length}</span>
					</DenteButton>
					<DenteButton
						type="button"
						variant={activeSubTab === "archive" ? "primary" : "ghost"}
						size="sm"
						className={`vct-tab-trigger ${activeSubTab === "archive" ? "active" : ""}`}
						onClick={() => setActiveSubTab("archive")}
						leftIcon={<History className="w-3.5 h-3.5 shrink-0" />}
					>
						<span>Архив и гарантии</span>
						<span className="vct-counter-badge">{archiveList.length}</span>
					</DenteButton>
				</div>
				<div style={{ fontSize: "11.5px", color: "var(--muted)" }}>
					Пациент: <strong>{substitutionContext.patientName}</strong> | Врач: <strong>{substitutionContext.doctorName}</strong>
				</div>
			</div>

			{/* ═══ РЕЖИМ 1: СПИСОК НЕОБХОДИМЫХ И ОФОРМЛЕННЫХ СОГЛАСИЙ ═══ */}
			{activeSubTab === "current" && (
				<div className="vct-cards-list">
					{itemsWithStatus.map((item) => (
						<ConsentItemRow
							key={item.key}
							item={item}
							isExpanded={Boolean(expandedCards[item.key])}
							onToggleExpand={() => toggleCardExpand(item.key)}
							onTogglePaperSigned={() => handleTogglePaperSigned(item.key, item.title)}
							onPrintSingleFilled={() => handlePrintSingleFilled(item.key)}
							onPrintSingleBlank={() => handlePrintSingleBlank(item.key)}
							onOpenTabletModal={onOpenInformedConsentModal}
							substitutionContext={substitutionContext}
							isDropdownOpen={activeDropdownKey === item.key}
							onToggleDropdown={() => setActiveDropdownKey(activeDropdownKey === item.key ? null : item.key)}
							onCloseDropdown={() => setActiveDropdownKey(null)}
						/>
					))}
				</div>
			)}

			{/* ═══ РЕЖИМ 2: АРХИВ РАНЕЕ ПОДПИСАННЫХ СОГЛАСИЙ И ГАРАНТИЙНЫЙ ПАСПОРТ ═══ */}
			{activeSubTab === "archive" && (
				<ConsentArchiveSection
					archiveList={archiveList}
					onPrintSingleFilled={handlePrintSingleFilled}
					onOpenWarrantyModal={onOpenWarrantyModal}
				/>
			)}

			{/* ═══ НИЖНЯЯ ПАНЕЛЬ ДЕЙСТВИЙ ═══ */}
			<div className="vct-footer-bar">
				<div className="vct-footer-left">
					<ShieldCheck size={14} style={{ color: "var(--emerald)" }} />
					<span>Все согласия сохраняются в истории электронной медицинской карты (срок хранения 25 лет)</span>
				</div>
				<div className="vct-footer-actions">
					<DenteButton
						type="button"
						variant="secondary"
						size="sm"
						onClick={onFastPrintMedicalCard ?? onFastPrint043u}
						data-testid="btn-visit-consents-print-medical-card"
						data-legacy-testid="btn-visit-consents-print-043u"
						title="Печать полного дневника приёма (медицинская карта)"
						aria-label="Печать медицинской карты"
						leftIcon={<Printer className="w-3.5 h-3.5 shrink-0" />}
					>
						<span>Печать дневника</span>
					</DenteButton>
					<DenteButton
						type="button"
						variant="secondary"
						size="sm"
						onClick={onOpenWarrantyModal}
						title="Гарантийный талон и паспорт"
						leftIcon={<Award className="w-3.5 h-3.5 shrink-0" />}
					>
						<span>Гарантии</span>
					</DenteButton>
					<DenteButton
						type="button"
						variant="secondary"
						size="sm"
						onClick={onOpenInformedConsentModal}
						title="Открыть каталог всех бланков информированных добровольных согласий (ИДС)"
						leftIcon={<FileText className="w-3.5 h-3.5 shrink-0" />}
					>
						<span>Все бланки ИДС</span>
					</DenteButton>
				</div>
			</div>
		</div>
	);
}
