/**
 * RadiologyStudiesArchive.tsx — Картотека и архив всех рентгеновских и КЛКТ исследований (Мандат 8b <= 120 строк).
 *
 * Архитектурный инвариант изоляции прод/демо (Мандат 8wy):
 * - Запросы выполняются к реальным API: "/api/radiology/studies" и "/api/imaging/studies".
 * - В боевом режиме без демо-витрины: setStudies(isDemoShowcaseMode() ? DEMO_ARCHIVE_STUDIES : []);
 * - Защита от утечки демо-данных: s.organizationId !== DEMO_SHOWCASE_ORG_ID
 * - Честный пустой экран: "Снимков пока нет. Загрузите DICOM или подключите датчик визиографа".
 */

import React from "react";
import type { RadiologyStudiesArchiveProps } from "./modules/RadiologyArchiveTypes";
import { RadiologyArchiveFilters } from "./modules/RadiologyArchiveFilters";
import { RadiologyArchiveStats } from "./modules/RadiologyArchiveStats";
import { RadiologyArchiveTable } from "./modules/RadiologyArchiveTable";
import { useRadiologyArchiveLogic } from "./modules/useRadiologyArchiveLogic";
import { StudyPatientBindControlModal } from "./StudyPatientBindControlModal";

export * from "./modules/RadiologyArchiveTypes";
export { DEMO_ARCHIVE_STUDIES } from "./demoArchiveStudies";

export const RadiologyStudiesArchive: React.FC<RadiologyStudiesArchiveProps> = ({
	onOpenStudio,
	onOpenViewer,
	onOpenSensorViewer,
	onUploadNew,
	onOpenTactileMatrix,
	onOpenDirectRvgCapture,
	initialStudies,
	initialLoading,
}) => {
	const {
		studies,
		isLoading,
		loadError,
		searchQuery,
		setSearchQuery,
		modalityFilter,
		setModalityFilter,
		bindingFilter,
		setBindingFilter,
		activeControlStudy,
		setActiveControlStudy,
		filteredStudies,
		coldJobsByStudyId,
		coldStatusByStudyId,
		hydratingStudyIds,
		isAutoBinding,
		analysisJobsSummary,
		runAutoBindScans,
		hydrateStudy,
		refetchStudies,
	} = useRadiologyArchiveLogic(initialStudies, initialLoading);

	return (
		<div
			className="flex-1 min-h-0 flex flex-col bg-[var(--paper)] overflow-visible sm:overflow-hidden select-none"
			data-testid="radiology-archive-container"
		>
			<RadiologyArchiveStats studies={studies} analysisJobsSummary={analysisJobsSummary} />

			<RadiologyArchiveFilters
				searchQuery={searchQuery}
				setSearchQuery={setSearchQuery}
				modalityFilter={modalityFilter}
				setModalityFilter={setModalityFilter}
				bindingFilter={bindingFilter}
				setBindingFilter={setBindingFilter}
				onUploadNew={onUploadNew}
				onOpenTactileMatrix={onOpenTactileMatrix}
				onAutoBindScans={() => {
					void runAutoBindScans();
				}}
				isAutoBinding={isAutoBinding}
			/>

			<RadiologyArchiveTable
				studies={filteredStudies}
				isLoading={isLoading}
				loadError={loadError}
				coldJobsByStudyId={coldJobsByStudyId}
				coldStatusByStudyId={coldStatusByStudyId}
				hydratingStudyIds={hydratingStudyIds}
				onOpenStudio={onOpenStudio}
				onOpenViewer={onOpenViewer}
				onOpenSensorViewer={onOpenSensorViewer}
				onOpenBindControl={(study) => setActiveControlStudy(study)}
				onHydrateStudy={(study) => {
					void hydrateStudy(study);
				}}
				onRetryLoad={() => {
					void refetchStudies();
				}}
				onUploadNew={onUploadNew}
				onOpenDirectRvgCapture={onOpenDirectRvgCapture}
			/>

			{activeControlStudy && (
				<StudyPatientBindControlModal
					key={activeControlStudy.id}
					isOpen={Boolean(activeControlStudy)}
					study={activeControlStudy}
					onClose={() => setActiveControlStudy(null)}
					onStudyUpdated={() => {
						setActiveControlStudy(null);
						void refetchStudies();
					}}
				/>
			)}
		</div>
	);
};
