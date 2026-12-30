/**
 * RadiologyPatientSearchModal.tsx — Ультра-тонкий фасад модалки поиска снимков пациента.
 * Декомпозирован по Мандату 8b (лимит строго <= 120 строк).
 */

import React, { useCallback, useEffect, useMemo, useState } from "react";
import { todayDateKeyInTimeZone } from "@dental/shared";
import { useEffectiveClinicTimezone } from "../../lib/effectiveClinicTimezone";
import { ResponsiveModalSurface } from "../ui";
import {
	buildVisiographyVisitsList,
	filterVisiographyVisits,
	RadiologyPatientResultsList,
	RadiologySearchFooterActions,
	RadiologySearchHeader,
	RadiologyStudiesGrid,
	type ClinicalVisiographyVisit,
	type RadiologyPatientSearchModalProps,
	type TactileDatePreset,
	type TactileModalityMode,
} from "./radiologyPatientSearch";

export * from "./radiologyPatientSearch";

export const RadiologyPatientSearchModal: React.FC<RadiologyPatientSearchModalProps> = ({
	isOpen,
	onClose,
	initialFilters,
	onApply,
	onReset,
	totalStudiesCount,
	matchedCount,
	studies,
	onSelectStudy,
	clinicTimezone,
	referenceDate,
}) => {
	const effectiveClinicTimezone = useEffectiveClinicTimezone(clinicTimezone);
	const todayDateKey = todayDateKeyInTimeZone(effectiveClinicTimezone, referenceDate);
	const [mode, setMode] = useState<TactileModalityMode>(initialFilters?.mode || "all");
	const [datePreset, setDatePreset] = useState<TactileDatePreset>(initialFilters?.datePreset || "today");
	const [customDateFrom, setCustomDateFrom] = useState<string>(initialFilters?.customDateFrom || "");
	const [customDateTo, setCustomDateTo] = useState<string>(initialFilters?.customDateTo || "");
	const [searchQuery, setSearchQuery] = useState<string>(initialFilters?.query || "");

	useEffect(() => {
		if (isOpen) {
			setMode(initialFilters?.mode || "all");
			setDatePreset(initialFilters?.datePreset || "today");
			setCustomDateFrom(initialFilters?.customDateFrom || "");
			setCustomDateTo(initialFilters?.customDateTo || "");
			setSearchQuery(initialFilters?.query || "");
		}
	}, [isOpen, initialFilters]);

	const handleApply = useCallback(() => {
		onApply({ mode, datePreset, customDateFrom, customDateTo, query: searchQuery.trim() });
		onClose();
	}, [mode, datePreset, customDateFrom, customDateTo, searchQuery, onApply, onClose]);

	const handleResetFilters = useCallback(() => {
		setMode("all");
		setDatePreset("all");
		setCustomDateFrom("");
		setCustomDateTo("");
		setSearchQuery("");
		onReset?.();
	}, [onReset]);

	const handleSelectVisit = useCallback((visit: ClinicalVisiographyVisit) => {
		setDatePreset("custom");
		setCustomDateFrom(visit.dateStr);
		setCustomDateTo(visit.dateStr);
		if (visit.teeth.length > 0 && !searchQuery.trim()) setSearchQuery(visit.teeth[0] ?? "");
	}, [searchQuery]);

	const visitsList = useMemo(
		() =>
			buildVisiographyVisitsList(studies, {
				clinicTimezone: effectiveClinicTimezone,
				referenceDate,
			}),
		[studies, effectiveClinicTimezone, referenceDate],
	);
	const filteredVisits = useMemo(
		() =>
			filterVisiographyVisits(
				visitsList,
				searchQuery,
				datePreset,
				customDateFrom,
				customDateTo,
				{
					clinicTimezone: effectiveClinicTimezone,
					referenceDate,
				},
			),
		[visitsList, searchQuery, datePreset, customDateFrom, customDateTo, effectiveClinicTimezone, referenceDate],
	);

	useEffect(() => {
		if (!isOpen) return;
		const onKey = (e: KeyboardEvent) => {
			if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) handleApply();
		};
		window.addEventListener("keydown", onKey);
		return () => window.removeEventListener("keydown", onKey);
	}, [isOpen, handleApply]);

	return (
		<ResponsiveModalSurface
			open={isOpen}
			onClose={onClose}
			title="Снимки визиографа по датам и визитам"
			subtitle="Визиограф RVG · Быстрый выбор прицельных снимков по дате приёма, зубу и врачу"
			size="lg"
			testId="tactile-search-modal"
			footer={
				<RadiologySearchFooterActions
					datePreset={datePreset}
					matchedCount={matchedCount}
					totalStudiesCount={totalStudiesCount}
					onResetFilters={handleResetFilters}
					onClose={onClose}
					onApply={handleApply}
				/>
			}
		>
			<div className="flex flex-col gap-4 select-none" data-testid="tactile-search-modal-dialog">
				<RadiologySearchHeader
					searchQuery={searchQuery}
					onSearchQueryChange={setSearchQuery}
					onSearchTrigger={handleApply}
				/>
				<RadiologyStudiesGrid
					datePreset={datePreset}
					onSelectDatePreset={setDatePreset}
					customDateFrom={customDateFrom}
					customDateTo={customDateTo}
					onCustomDateFromChange={setCustomDateFrom}
					onCustomDateToChange={setCustomDateTo}
				/>
				<RadiologyPatientResultsList
					filteredVisits={filteredVisits}
					onSelectVisit={handleSelectVisit}
					clinicTimezone={effectiveClinicTimezone}
					todayDateKey={todayDateKey}
					referenceDate={referenceDate}
					onShowAll={() => {
						setDatePreset("all");
						setSearchQuery("");
					}}
				/>
			</div>
		</ResponsiveModalSurface>
	);
};
