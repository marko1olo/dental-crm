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
import { DenteButton, DenteSegmented } from "../../ui";

import type { DemoCaseViewerModalProps } from "./types.js";
import { DEMO_CLINICAL_CASES } from "./types.js";
import { DemoCaseHeaderBar } from "./DemoCaseHeaderBar.js";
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
		<div
			className="demo-case-modal-overlay fixed inset-0 z-[100] flex items-center justify-center p-2 sm:p-4 bg-slate-900/75 backdrop-blur-xs"
			data-testid="demo-case-modal"
			onClick={onClose}
		>
			<div
				className="demo-case-modal-card bg-[var(--paper-strong)] border border-[var(--line)] rounded-xl w-full max-w-[880px] max-h-[95vh] overflow-hidden flex flex-col shadow-2xl text-[var(--ink)]"
				role="dialog"
				aria-modal="true"
				aria-labelledby="demo-case-title"
				onClick={(e) => e.stopPropagation()}
			>
				{/* 1. Модульная шапка кейса */}
				<DemoCaseHeaderBar
					activeRoleKey={activeRoleKey}
					selectedCaseId={selectedCaseId}
					currentCase={currentCase}
					onSelectCase={setSelectedCaseId}
					onSelectRole={onSelectRole}
					onClose={onClose}
					profileBadge={profile.badge}
					profileDescription={profile.description}
				/>

				{/* 2. Навигационные вкладки модалки */}
				<div className="px-4 py-2 border-b border-[var(--line)] bg-[var(--paper)] overflow-x-auto scrollbar-none">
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
				<div style={{ padding: "clamp(12px, 2.5vw, 20px)", overflowY: "auto", flex: 1, fontSize: "13px" }}>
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
						<div
							style={{
								padding: "24px",
								background: "linear-gradient(135deg, #fffbeb 0%, #fef3c7 100%)",
								border: "2px solid #f59e0b",
								borderRadius: "12px",
								textAlign: "center",
								color: "#78350f",
							}}
						>
							<Award size={48} style={{ color: "#d97706", margin: "0 auto 8px" }} />
							<h2
								style={{
									margin: "0 0 6px",
									fontSize: "20px",
									fontWeight: 800,
									textTransform: "uppercase",
								}}
							>
								Диплом за храбрость
							</h2>
							<p style={{ margin: "0 0 14px", fontSize: "14px" }}>
								Награждается пациент:{" "}
								<strong>
									{profile.targetPatientId === "01a00000-0000-0000-0000-000000000001"
										? "Смирнова Анна Сергеевна"
										: profile.doctorName}
								</strong>
							</p>
							<div
								style={{
									fontSize: "13px",
									fontStyle: "italic",
									maxWidth: "460px",
									margin: "0 auto 16px",
								}}
							>
								«За выдающееся мужество, безупречное спокойствие в кресле стоматолога и
								образцовую сияющую улыбку!»
							</div>

							<div
								style={{
									display: "flex",
									justifyContent: "space-around",
									fontSize: "12px",
									borderTop: "1px dashed #d97706",
									paddingTop: "12px",
								}}
							>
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

				{/* 4. Подвал с интерактивными действиями (Zero Dead-Ends, Apple HIG Touch >= 44px) */}
				<div className="px-5 py-3 border-t border-[var(--line)] bg-[var(--paper)] flex items-center justify-end gap-3 flex-wrap">
					<DenteButton
						type="button"
						variant={statusUpdated ? "secondary" : "primary"}
						onClick={handleSimulateStatusComplete}
						leftIcon={<CheckCircle className="w-4 h-4 shrink-0" aria-hidden="true" />}
					>
						{statusUpdated ? "Приём завершён ✓" : "Симулировать: Завершить приём"}
					</DenteButton>
				</div>
			</div>
		</div>
	);
};

export default DemoCaseViewerModal;
