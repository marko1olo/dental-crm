/**
 * @file index.tsx
 * @description Мастер-координатор DemoCaseViewerModal и публичные реэкспорты модулей модалки клинических демо-кейсов.
 * Layer 5: Координатор и публичный фасад директории caseViewerModal (МАНДАТ 8y, МАНДАТ 8n).
 */

import React, { useState } from "react";
import {
	Award,
	CheckCircle,
	Printer,
} from "lucide-react";
import {
	getDemoRoleClinicalDetails,
	generateDemoDiplomaForBravery,
	simulateDemoAppointmentStatusChange,
} from "../../../utils/demo/demoInteractiveSimulation.js";
import { showToast } from "../../GlobalToast.js";
import { DenteButton, DenteSegmented, ResponsiveModalSurface } from "../../ui";

import type { DemoCaseViewerModalProps } from "./types.js";
import { DEMO_CLINICAL_CASES } from "./types.js";
import { DemoCaseMediaGallery } from "./DemoCaseMediaGallery.js";
import { DemoCaseTreatmentTimeline } from "./DemoCaseTreatmentTimeline.js";
import { DemoCaseFinancialSummary } from "./DemoCaseFinancialSummary.js";

export * from "./types.js";
export * from "./DemoCaseHeaderBar.js";
export * from "./DemoCaseMediaGallery.js";
export * from "./DemoCaseTreatmentTimeline.js";
export * from "./DemoCaseFinancialSummary.js";

export const DemoCaseViewerModal: React.FC<DemoCaseViewerModalProps> = ({
	isOpen,
	activeRoleKey,
	onClose,
	onSelectRole,
	initialCaseId,
}) => {
	// Автоматический выбор кейса по активной клинической роли
	const getDefaultCaseId = (roleKey: string): string => {
		switch (roleKey) {
			case "surgeon":
				return "all_on_4";
			case "orthopedist":
				return "total_rehab";
			case "orthodontist":
				return "orthodontics";
			case "therapist":
				return "therapy_endo";
			case "owner":
				return "all_on_4";
			case "admin":
			default:
				return "all_on_4";
		}
	};

	const [selectedCaseId, setSelectedCaseId] = useState<string>(
		initialCaseId || getDefaultCaseId(activeRoleKey),
	);
	const [activeTab, setActiveTab] = useState<"case" | "media" | "estimate" | "diploma">("case");
	const [braveryAwarded, setBraveryAwarded] = useState(false);
	const [statusUpdated, setStatusUpdated] = useState(false);

	if (!isOpen) return null;

	const currentCase = DEMO_CLINICAL_CASES[selectedCaseId] ?? Object.values(DEMO_CLINICAL_CASES)[0];
	if (!currentCase) return null;
	const details = getDemoRoleClinicalDetails(activeRoleKey);
	const { profile } = details;

	const handleAwardDiploma = () => {
		const diploma = generateDemoDiplomaForBravery(
			profile.targetPatientId === "01a00000-0000-0000-0000-000000000001"
				? "Смирнова Анна Сергеевна"
				: profile.doctorName,
		);
		setBraveryAwarded(true);
		showToast(
			`Выдан ${diploma.diplomaNumber} пациенту ${diploma.patientName}!`,
			"success",
		);
		if (typeof window !== "undefined") {
			window.print();
		}
	};

	const handleSimulateStatusComplete = () => {
		simulateDemoAppointmentStatusChange(
			"01a00000-0000-0000-0001-000000000002",
			"completed",
		);
		setStatusUpdated(true);
		showToast("Статус приёма переключен: «Завершен». Смета готова к оплате!", "success");
	};

	return (
		<ResponsiveModalSurface
			open={isOpen}
			onClose={onClose}
			title={`${currentCase.title} — ${currentCase.doctorName}`}
			titleId="demo-case-title"
			subtitle={profile.description || currentCase.summary}
			size="xl"
			mobilePresentation="fullscreen-sheet"
			testId="demo-case-modal"
			footer={
				<DenteButton
					type="button"
					variant={statusUpdated ? "secondary" : "primary"}
					onClick={handleSimulateStatusComplete}
					leftIcon={<CheckCircle className="w-4 h-4 shrink-0" aria-hidden="true" />}
				>
					{statusUpdated ? "Приём завершён ✓" : "Симулировать: Завершить приём"}
				</DenteButton>
			}
		>
			<div className="demo-case-modal-card space-y-4 text-[var(--ink)]">
				{/* 1. Клинические метаданные и выбор кейса */}
				<div className="space-y-2.5 pb-3 border-b border-[var(--line)]">
					<div className="flex flex-wrap items-center gap-2 text-xs text-[var(--ink-muted)]">
						<span className="px-2 py-0.5 rounded-md bg-[var(--primary-soft)] text-[var(--ink)] font-semibold border border-[var(--line)]">
							{profile.badge || currentCase.categoryLabel}
						</span>
						<span>
							<strong className="text-[var(--ink)]">Пациент:</strong> {currentCase.patientName} ({currentCase.patientAge} лет)
						</span>
						<span>
							<strong className="text-[var(--ink)]">Диагноз:</strong> {currentCase.diagnosisText}{" "}
							<span className="text-[var(--bad-fg)] font-semibold">
								[{currentCase.diagnosisIcd10}]
							</span>
						</span>
					</div>

					<div className="flex items-center gap-2 overflow-x-auto py-0.5 scrollbar-none">
						<span className="text-xs font-semibold text-[var(--muted)] shrink-0">
							Кейсы:
						</span>
						{Object.values(DEMO_CLINICAL_CASES).map((c) => {
							const isActive = c.id === selectedCaseId;
							return (
								<DenteButton
									key={c.id}
									type="button"
									variant={isActive ? "secondary" : "ghost"}
									size="sm"
									onClick={() => {
										setSelectedCaseId(c.id);
										if (onSelectRole && c.roleKey) {
											onSelectRole(c.roleKey);
										}
									}}
									className={
										isActive
											? "bg-[var(--teal-surface)] border-[var(--primary)] text-[var(--primary-text,var(--accent-text))] font-semibold"
											: "border border-[var(--line)]"
									}
								>
									{c.title.split("(")[0]?.trim() || c.title}
								</DenteButton>
							);
						})}
					</div>
				</div>

				{/* 2. Навигационные вкладки модалки */}
				<div className="overflow-x-auto scrollbar-none">
					<DenteSegmented
						size="sm"
						value={activeTab}
						onChange={setActiveTab}
						ariaLabel="Вкладки демонстрационного кейса"
						options={[
							{ value: "case", label: "Клинический кейс и протокол", testId: "demo-tab-case" },
							{ value: "media", label: `КТ и фотопротокол До/После (${currentCase.media.length})`, testId: "demo-tab-media" },
							{ value: "estimate", label: `Смета приёма (${currentCase.totalNetRub.toLocaleString("ru-RU")} ₽)`, testId: "demo-tab-estimate" },
							{ value: "diploma", label: "Диплом за храбрость", testId: "demo-tab-diploma" },
						]}
					/>
				</div>

				{/* 3. Рабочая область модалки */}
				<div className="text-[13px]">
					{/* Вкладка 1: Таймлайн этапов и клинический протокол */}
					{activeTab === "case" && (
						<DemoCaseTreatmentTimeline
							stages={currentCase.stages}
							activeRoleKey={activeRoleKey}
							clinicalDetails={details}
						/>
					)}

					{/* Вкладка 2: Галерея До/После и КТ сплиттер */}
					{activeTab === "media" && (
						<DemoCaseMediaGallery media={currentCase.media} />
					)}

					{/* Вкладка 3: Смета лечения и прейскурант процедур */}
					{activeTab === "estimate" && (
						<DemoCaseFinancialSummary
							items={currentCase.financialItems}
							totalGrossRub={currentCase.totalGrossRub}
							totalDiscountRub={currentCase.totalDiscountRub}
							totalNetRub={currentCase.totalNetRub}
							patientSavingsRub={currentCase.patientSavingsRub}
						/>
					)}

					{/* Вкладка 4: Диплом за храбрость (Печатная форма) */}
					{activeTab === "diploma" && (
						<div className="p-6 rounded-xl text-center border-2 border-[var(--warn-fg)] bg-[var(--warn-bg)] text-[var(--ink)]">
							<Award size={48} className="text-[var(--warn-fg)] mx-auto mb-2" aria-hidden="true" />
							<h2 className="m-0 mb-1.5 text-xl font-extrabold">
								Диплом за храбрость
							</h2>
							<p className="m-0 mb-3.5 text-sm">
								Награждается пациент:{" "}
								<strong>
									{profile.targetPatientId === "01a00000-0000-0000-0000-000000000001"
										? "Смирнова Анна Сергеевна"
										: profile.doctorName}
								</strong>
							</p>
							<div className="text-[13px] italic max-w-[460px] mx-auto mb-4">
								«За выдающееся мужество, безупречное спокойствие в кресле стоматолога и
								образцовую сияющую улыбку!»
							</div>

							<div className="flex justify-around flex-wrap gap-2 text-xs border-t border-dashed border-[var(--warn-fg)] pt-3">
								<div>Лечащий врач: {profile.doctorName}</div>
								<div>Клиника DENTE</div>
								<div>Дата: {new Date().toLocaleDateString("ru-RU")}</div>
							</div>

							<DenteButton
								type="button"
								variant="primary"
								onClick={handleAwardDiploma}
								className="mt-4"
								leftIcon={<Printer className="w-4 h-4 shrink-0" aria-hidden="true" />}
							>
								Распечатать диплом
							</DenteButton>
						</div>
					)}
				</div>
			</div>
		</ResponsiveModalSurface>
	);
};

export default DemoCaseViewerModal;
