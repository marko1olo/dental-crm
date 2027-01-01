/**
 * Dental CRM — Dedicated Mobile Patient Registry & Grouped Inset Cards
 * Compliant with Apple Health / iOS Settings HIG (§2.3 in MOBILE_DESIGN_APPLE_HIG.md)
 */
import { Search, Users } from "lucide-react";
import React, { useMemo, useState } from "react";
import { DenteButton, DenteVirtualList } from "../../ui";
import { triggerHaptic } from "../../../native/mobileBridge";
import { EmptyState } from "../../EmptyState";
import { MobilePatientCardItem } from "./MobilePatientCardItem";
import { MobilePatientsHeaderBar } from "./MobilePatientsHeaderBar";
import { extractAllergy } from "./patientFormatters";
import type { MobilePatientFilter, MobilePatientsGroupedListProps } from "./types";

export { calculateAge, extractAllergy, extractSomaticNote, formatAgeRu } from "./patientFormatters";

export function MobilePatientsGroupedList({
	patients,
	selectedPatientId,
	onSelectPatient,
	onCreatePatient,
	onOpenTactileSearch,
	onOpenRecallsHub,
	patientInsightById,
	query,
	onQueryChange,
	onClearQuery,
	showLostPatientsOnly = false,
	onToggleLostPatients,
	isLoadingLost = false,
	money,
}: MobilePatientsGroupedListProps): React.JSX.Element {
	const [activeFilter, setActiveFilter] = useState<MobilePatientFilter>("all");

	const countAll = patients.length;
	const countAllergy = useMemo(() => patients.filter((p) => Boolean(extractAllergy(p.notes))).length, [patients]);
	const countDebt = useMemo(() => {
		return patients.filter((p) => {
			const insight = patientInsightById?.get(p.id);
			return (insight?.balanceDueRub || (p.balanceRub < 0 ? -p.balanceRub : 0)) > 0;
		}).length;
	}, [patients, patientInsightById]);

	const displayItems = useMemo(() => {
		if (activeFilter === "allergy") return patients.filter((p) => Boolean(extractAllergy(p.notes)));
		if (activeFilter === "debt") {
			return patients.filter((p) => {
				const insight = patientInsightById?.get(p.id);
				return (insight?.balanceDueRub || (p.balanceRub < 0 ? -p.balanceRub : 0)) > 0;
			});
		}
		return patients;
	}, [patients, activeFilter, patientInsightById]);

	const showCreateFab =
		displayItems.length > 0 ||
		query.trim().length > 0 ||
		activeFilter !== "all" ||
		showLostPatientsOnly;
	const hasActiveFilter =
		Boolean(query.trim()) || activeFilter !== "all" || showLostPatientsOnly;

	return (
		<div className="mobile-patients-container" data-testid="mobile-patients-container">
			<MobilePatientsHeaderBar
				query={query}
				onQueryChange={onQueryChange}
				onClearQuery={onClearQuery}
				activeFilter={activeFilter}
				onSelectFilter={setActiveFilter}
				countAll={countAll}
				countAllergy={countAllergy}
				countDebt={countDebt}
				showLostPatientsOnly={showLostPatientsOnly}
				onToggleLostPatients={onToggleLostPatients}
				isLoadingLost={isLoadingLost}
				onOpenTactileSearch={onOpenTactileSearch}
				onOpenRecallsHub={onOpenRecallsHub}
				onCreatePatient={onCreatePatient}
				showCreateAction={showCreateFab}
			/>

			{displayItems.length > 0 ? (
				<DenteVirtualList
					items={displayItems}
					itemHeightPx={116}
					containerHeightPx={680}
					overscan={3}
					getItemKey={(p) => p.id}
					style={{
						maxHeight:
							"calc(100dvh - var(--bottom-nav-height, 68px) - env(safe-area-inset-bottom, 0px) - 184px)",
					}}
					className="mobile-grouped-inset-card pb-3"
					dataTestId="mobile-grouped-inset-card"
					renderItem={(p) => (
						<MobilePatientCardItem
							patient={p}
							isSelected={selectedPatientId === p.id}
							insight={patientInsightById?.get(p.id)}
							money={money}
							onSelectPatient={onSelectPatient}
						/>
					)}
				/>
			) : (
				<div className="mobile-patients-empty-wrap">
					<EmptyState
						icon={!hasActiveFilter ? <Users size={32} /> : <Search size={28} />}
						title={!hasActiveFilter ? "В картотеке пока нет пациентов" : "Пациент не найден"}
						description={
							!hasActiveFilter
								? "Создайте первую карту пациента, чтобы вести записи, план лечения и оплаты."
								: query.trim()
									? `По запросу «${query.trim()}» совпадений нет. Проверьте опечатку или сбросьте поиск.`
									: "По выбранному фильтру пациентов нет. Сбросьте фильтр, чтобы увидеть всю картотеку."
						}
						action={hasActiveFilter ? (
							<DenteButton
								type="button"
								variant="secondary"
								onClick={() => {
									triggerHaptic("light");
									if (query.trim()) onClearQuery();
									if (activeFilter !== "all") setActiveFilter("all");
									if (showLostPatientsOnly && onToggleLostPatients) onToggleLostPatients();
								}}
							>
								{query.trim() ? "Сбросить поиск" : "Сбросить фильтр"}
							</DenteButton>
						) : (
							<DenteButton type="button" variant="primary" onClick={() => { triggerHaptic("medium"); onCreatePatient(); }}>
								Новый пациент
							</DenteButton>
						)}
					/>
				</div>
			)}
		</div>
	);
}
