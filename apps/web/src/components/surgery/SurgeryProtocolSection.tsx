/**
 * SurgeryProtocolSection.tsx — Секция хирургического протокола, честного выбора пациента/врача
 * из API и выбора зубов FDI (DENTE CRM). Мандаты 8b, 8e, 8z, 8am.
 */

import React, { useState } from "react";
import { Check, Search, ShieldCheck, Stethoscope, UserRound } from "lucide-react";
import { DenteButton } from "../ui/DenteButton";
import { DenteInput } from "../ui/DenteInput";
import { DenteSelect } from "../ui/DenteSelect";
import type {
	MischBoneDensity,
	SurgeryCapType,
	SurgeryScenarioConfig,
	SurgeryScenarioType,
} from "./surgeryCatalogData";
import type { ToothImplantSpec } from "./SurgeryImplantParametersSection";
import { ImplantToothSpecsList } from "./ImplantToothSpecsList";
import type { SurgeryDoctorOption, SurgeryPatientOption } from "./useSurgeryHubState";

export const FREQUENT_SURGERY_TEETH = [16, 26, 36, 46, 11, 21, 14, 24, 34, 44, 18, 28, 38, 48] as const;

const BONE_DENSITIES: readonly MischBoneDensity[] = ["D1", "D2", "D3", "D4"];

function toBoneDensityOrEmpty(value: string): MischBoneDensity | "" {
	for (const d of BONE_DENSITIES) {
		if (d === value) return d;
	}
	return "";
}

export interface SurgeryProtocolSectionProps {
	readonly activeScenario: SurgeryScenarioType;
	readonly scenarioConfig: SurgeryScenarioConfig;
	readonly onApplyPhysiologicalNorm: () => void;
	readonly apiLoadError?: string | null | undefined;
	readonly patientName: string;
	readonly isPatientBound: boolean;
	readonly doctorName: string;
	readonly isDoctorBound: boolean;
	readonly livePatients: readonly SurgeryPatientOption[];
	readonly liveDoctors: readonly SurgeryDoctorOption[];
	readonly isLoadingPatients: boolean;
	readonly isLoadingDoctors: boolean;
	readonly patientSearchQuery: string;
	readonly onChangePatientSearchQuery: (q: string) => void;
	readonly onSelectPatient: (patient: SurgeryPatientOption) => void;
	readonly onSelectDoctor: (doctor: SurgeryDoctorOption) => void;
	readonly anesthesiaProtocol?: string | undefined;
	readonly onChangeAnesthesiaProtocol?: ((val: string) => void) | undefined;
	readonly incisionProtocol?: string | undefined;
	readonly onChangeIncisionProtocol?: ((val: string) => void) | undefined;
	readonly boneBedProtocol?: string | undefined;
	readonly onChangeBoneBedProtocol?: ((val: string) => void) | undefined;
	readonly boneDensity: MischBoneDensity | "";
	readonly onSelectBoneDensity?: ((density: MischBoneDensity | "") => void) | undefined;
	readonly selectedBrand: string;
	readonly diameterMm: number;
	readonly lengthMm: number;
	readonly catalogArticle: string;
	readonly torqueNcm: number;
	readonly isqValue: number;
	readonly capType: SurgeryCapType;
	readonly selectedSuture: string;
	readonly selectedTeeth: readonly number[];
	readonly toothValidationHint?: string | null | undefined;
	readonly onSelectTooth: (t: number) => void;
	readonly activeEditingTooth: number | null;
	readonly onSelectActiveEditingTooth: (t: number) => void;
	readonly perToothSpecs: Readonly<Record<number, ToothImplantSpec>>;
	readonly getToothSpec: (tooth: number) => ToothImplantSpec;
	readonly onSelectBrand: (brand: string) => void;
	readonly onSelectDiameter: (d: number) => void;
	readonly onSelectLength: (l: number) => void;
	readonly onSelectTorque: (t: number) => void;
	readonly onSelectIsq: (isq: number) => void;
	readonly onSelectCapType: (cap: SurgeryCapType) => void;
	readonly lotNumber: string;
	readonly serialNumber: string;
	readonly onChangeLotNumber: (lot: string) => void;
	readonly onChangeSerialNumber: (sn: string) => void;
	readonly isGuidedSurgery: boolean;
	readonly onToggleGuidedSurgery: (val: boolean) => void;
	readonly guidedSleeveDiameterMm: number;
	readonly onSelectGuidedSleeveDiameter: (val: number) => void;
	readonly guidedSleeveOffsetMm: number;
	readonly onSelectGuidedSleeveOffset: (val: number) => void;
	readonly surgicalGuideTemplateId: string;
	readonly onChangeSurgicalGuideTemplateId: (val: string) => void;
}

export const SurgeryProtocolSection: React.FC<SurgeryProtocolSectionProps> = ({
	activeScenario,
	scenarioConfig,
	onApplyPhysiologicalNorm,
	apiLoadError,
	patientName,
	isPatientBound,
	doctorName,
	isDoctorBound,
	livePatients,
	liveDoctors,
	isLoadingPatients,
	isLoadingDoctors,
	patientSearchQuery,
	onChangePatientSearchQuery,
	onSelectPatient,
	onSelectDoctor,
	anesthesiaProtocol = "",
	onChangeAnesthesiaProtocol,
	incisionProtocol = "",
	onChangeIncisionProtocol,
	boneBedProtocol = "",
	onChangeBoneBedProtocol,
	boneDensity,
	onSelectBoneDensity,
	selectedBrand,
	diameterMm,
	lengthMm,
	catalogArticle,
	torqueNcm,
	isqValue,
	capType,
	selectedSuture,
	selectedTeeth,
	toothValidationHint,
	onSelectTooth,
	activeEditingTooth,
	onSelectActiveEditingTooth,
	perToothSpecs,
	getToothSpec,
	onSelectBrand,
	onSelectDiameter,
	onSelectLength,
	onSelectTorque,
	onSelectIsq,
	onSelectCapType,
	lotNumber,
	serialNumber,
	onChangeLotNumber,
	onChangeSerialNumber,
	isGuidedSurgery,
	onToggleGuidedSurgery,
	guidedSleeveDiameterMm,
	onSelectGuidedSleeveDiameter,
	guidedSleeveOffsetMm,
	onSelectGuidedSleeveOffset,
	surgicalGuideTemplateId,
	onChangeSurgicalGuideTemplateId,
}) => {
	const [isPickerExpanded, setIsPickerExpanded] = useState<boolean>(false);
	const [isSearchOpen, setIsSearchOpen] = useState<boolean>(false);
	const showSelector = !isPatientBound || !isDoctorBound || isPickerExpanded;
	const selectedPatientOption = livePatients.find((p) => p.fullName === patientName);
	const selectedDoctorOption = liveDoctors.find((d) => d.fullName === doctorName);

	return (
		<div className="space-y-2.5 shrink-0" data-testid="surgery-protocol-content">
			{apiLoadError && (
				<div
					role="alert"
					data-testid="surgery-api-error-banner"
					className="p-2.5 rounded-xl border border-[var(--danger-line,var(--danger))] bg-[var(--danger-soft)] text-xs text-[var(--danger-ink,var(--ink))]"
				>
					{apiLoadError}
				</div>
			)}
			{/* Компактный селектор живого пациента и врача из API (без 430px стены чипов на 390×844) */}
			{showSelector ? (
				<div
					className="p-2.5 rounded-xl border border-[var(--line)] bg-[var(--paper-soft)] flex flex-col gap-2"
					data-testid="surgery-context-selector"
				>
					<div className="flex items-center justify-between gap-2">
						<span className="text-xs font-semibold text-[var(--ink)]">
							Пациент и оперирующий врач
						</span>
						<div className="flex items-center gap-1.5 shrink-0">
							<DenteButton
								variant="ghost"
								size="sm"
								onClick={() => setIsSearchOpen((prev) => !prev)}
								leftIcon={<Search className="w-3.5 h-3.5 shrink-0" />}
								className="text-xs max-md:min-h-[44px]"
								data-testid="btn-toggle-surgery-patient-search"
							>
								{isSearchOpen ? "Скрыть поиск" : "Поиск"}
							</DenteButton>
							{isPatientBound && isDoctorBound && (
								<DenteButton
									variant="secondary"
									size="sm"
									onClick={() => setIsPickerExpanded(false)}
									className="rounded-md max-md:min-h-[44px]"
								>
									Свернуть
								</DenteButton>
							)}
						</div>
					</div>

					<div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
						<div className="flex flex-col gap-1 min-w-0">
							<span className="text-[11px] font-medium text-[var(--ink-muted)] flex items-center gap-1.5">
								<UserRound className="w-3.5 h-3.5 shrink-0" />
								<span>Пациент</span>
							</span>
							<DenteSelect
								value={selectedPatientOption?.id ?? ""}
								onChange={(nextId) => {
									const pat = livePatients.find((p) => p.id === nextId);
									if (!pat) return;
									onSelectPatient(pat);
									if (isDoctorBound) setIsPickerExpanded(false);
								}}
								ariaLabel="Пациент"
								placeholder={
									isLoadingPatients
										? "Загрузка пациентов"
										: isPatientBound
											? patientName
											: livePatients.length === 0
												? "Пациенты не найдены"
												: "Выберите пациента"
								}
								testId="surgery-patient-select"
								options={[
									{ value: "", label: isPatientBound ? patientName : "Выберите пациента" },
									...livePatients.map((pat) => ({ value: pat.id, label: pat.fullName })),
								]}
							/>
						</div>

						<div className="flex flex-col gap-1 min-w-0">
							<span className="text-[11px] font-medium text-[var(--ink-muted)] flex items-center gap-1.5">
								<Stethoscope className="w-3.5 h-3.5 shrink-0" />
								<span>Оперирующий врач</span>
							</span>
							<DenteSelect
								value={selectedDoctorOption?.id ?? ""}
								onChange={(nextId) => {
									const doc = liveDoctors.find((d) => d.id === nextId);
									if (!doc) return;
									onSelectDoctor(doc);
									if (isPatientBound) setIsPickerExpanded(false);
								}}
								ariaLabel="Оперирующий врач"
								placeholder={
									isLoadingDoctors
										? "Загрузка врачей"
										: isDoctorBound
											? doctorName
											: liveDoctors.length === 0
												? "Список врачей недоступен"
												: "Выберите хирурга"
								}
								testId="surgery-doctor-select"
								options={[
									{ value: "", label: isDoctorBound ? doctorName : "Выберите хирурга" },
									...liveDoctors.map((doc) => ({ value: doc.id, label: doc.fullName })),
								]}
							/>
						</div>
					</div>

					{isSearchOpen && (
						<DenteInput
							type="text"
							value={patientSearchQuery}
							onChange={(e) => onChangePatientSearchQuery(e.target.value)}
							placeholder="Поиск пациента по ФИО"
							className="bg-[var(--paper)]"
							leftIcon={<Search className="h-4 w-4 text-[var(--ink-muted)]" />}
							data-testid="surgery-patient-search-input"
						/>
					)}
				</div>
			) : null}

			<div className="flex flex-col sm:flex-row sm:items-center justify-between p-2.5 rounded-xl bg-[var(--primary-soft,rgba(var(--primary-rgb),0.08))] border border-[var(--primary-soft,rgba(var(--primary-rgb),0.25))] gap-2">
				<div className="text-xs min-w-0">
					<div className="font-bold text-[var(--ink)] flex items-center gap-1.5">
						<ShieldCheck className="w-4 h-4 text-[var(--primary)] shrink-0" />
						<span>Экспресс-протокол: {scenarioConfig.titleRu}</span>
					</div>
					<div className="hidden sm:block text-xs text-[var(--ink-muted)] leading-tight mt-0.5">
						{scenarioConfig.subtitleRu}
					</div>
				</div>
				<div className="flex flex-wrap items-center gap-2 shrink-0">
					{!showSelector && (
						<DenteButton
							variant="secondary"
							size="md"
							onClick={() => setIsPickerExpanded(true)}
							className="border-[var(--line-strong,var(--line))] text-xs font-semibold shrink-0"
							data-testid="btn-change-surgery-context"
						>
							Сменить пациента
						</DenteButton>
					)}
					<DenteButton
						variant="secondary"
						size="md"
						onClick={onApplyPhysiologicalNorm}
						leftIcon={<Check className="w-4 h-4 text-[var(--primary)] shrink-0" />}
						className="border-[var(--line-strong,var(--line))] text-xs font-semibold shrink-0"
						data-testid="btn-standard-implant-protocol"
						id="btn-apply-physio-norm"
						title="Применить стандартный протокол операции без осложнений"
					>
						<span className="hidden sm:inline">Стандартная операция без осложнений</span>
						<span className="sm:hidden">Физиологическая норма</span>
					</DenteButton>
				</div>
			</div>

			{activeScenario === "implant" && (
				<div className="grid grid-cols-2 sm:grid-cols-3 gap-2 text-xs" data-testid="implant-protocol-phases">
					<div className="p-2.5 rounded-xl bg-[var(--paper)] border border-[var(--line)] flex flex-col gap-1">
						<label htmlFor="surgery-phase-anesthesia" className="text-xs font-medium text-[var(--ink-muted)]">1. Анестезия</label>
						<DenteInput
							id="surgery-phase-anesthesia"
							type="text"
							value={anesthesiaProtocol}
							onChange={(e) => onChangeAnesthesiaProtocol?.(e.target.value)}
							placeholder="Не указана"
							className="rounded-md font-medium text-xs"
							data-testid="input-surgery-anesthesia"
						/>
					</div>
					<div className="p-2.5 rounded-xl bg-[var(--paper)] border border-[var(--line)] flex flex-col gap-1">
						<label htmlFor="surgery-phase-incision" className="text-xs font-medium text-[var(--ink-muted)]">2. Разрез</label>
						<DenteInput
							id="surgery-phase-incision"
							type="text"
							value={incisionProtocol}
							onChange={(e) => onChangeIncisionProtocol?.(e.target.value)}
							placeholder="Не указан"
							className="rounded-md font-medium text-xs"
							data-testid="input-surgery-incision"
						/>
					</div>
					<div className="col-span-2 sm:col-span-1 p-2.5 rounded-xl bg-[var(--paper)] border border-[var(--line)] flex flex-col gap-1.5">
						<label htmlFor="surgery-phase-bed" className="text-xs font-medium text-[var(--ink-muted)]">3. Костное ложе</label>
						<div className="grid grid-cols-1 gap-1.5">
							<DenteInput
								id="surgery-phase-bed"
								type="text"
								value={boneBedProtocol}
								onChange={(e) => onChangeBoneBedProtocol?.(e.target.value)}
								placeholder="Например: фрезы по схеме, охлаждение физраствором"
								className="rounded-md font-medium text-xs"
								data-testid="input-surgery-bone-bed"
							/>
							<DenteSelect
								value={boneDensity}
								onChange={(next) => onSelectBoneDensity?.(toBoneDensityOrEmpty(next))}
								ariaLabel="Плотность кости"
								testId="select-surgery-bone-density"
								options={[
									{ value: "", label: "Плотность не выбрана" },
									{ value: "D1", label: "Кость D1" },
									{ value: "D2", label: "Кость D2" },
									{ value: "D3", label: "Кость D3" },
									{ value: "D4", label: "Кость D4" },
								]}
							/>
						</div>
					</div>
					<div className="p-2.5 rounded-xl bg-[var(--paper)] border border-[var(--line)] flex flex-col justify-between gap-1">
						<span className="text-xs font-medium text-[var(--ink-muted)]">4. Имплантат</span>
						<span className="font-semibold text-[var(--primary)] dark:text-[#5eead4] truncate">
							{selectedBrand
								? `${selectedBrand}${diameterMm > 0 && lengthMm > 0 ? ` Ø${diameterMm}×${lengthMm}` : ""}`
								: "Система не выбрана"}
						</span>
						<span className={`text-xs text-[var(--ink-muted)] truncate ${catalogArticle ? "font-mono" : "font-sans"}`}>
							{catalogArticle || "Выберите систему ниже"}
						</span>
					</div>
					<div className="p-2.5 rounded-xl bg-[var(--paper)] border border-[var(--line)] flex flex-col justify-between gap-1">
						<span className="text-xs font-medium text-[var(--ink-muted)]">5. Торк и ISQ</span>
						<span className={`font-semibold text-[var(--ink)] truncate ${torqueNcm > 0 || isqValue > 0 ? "font-mono tabular-nums" : "font-sans"}`}>
							{torqueNcm > 0 || isqValue > 0
								? `${torqueNcm > 0 ? `${torqueNcm} Н·см` : "—"} · ISQ ${isqValue > 0 ? isqValue : "—"}`
								: "Не заданы"}
						</span>
						<span className="text-xs text-[var(--primary)] dark:text-[#5eead4]">
							{isqValue === 0 ? "Укажите параметры ниже" : isqValue >= 70 ? "хорошая стабильность" : isqValue >= 60 ? "допустимая зона" : "низкая стабильность"}
						</span>
					</div>
					<div className="col-span-2 sm:col-span-1 p-2.5 rounded-xl bg-[var(--paper)] border border-[var(--line)] flex flex-col justify-between gap-1">
						<span className="text-xs font-medium text-[var(--ink-muted)]">6. Ушивание</span>
						<span className="font-semibold text-[var(--ink)] truncate">
							{capType === "fdm" ? "ФДМ" : capType === "plug" ? "Заглушка" : "Не выбрано"}
						</span>
						<span className="text-xs text-[var(--ink-muted)] truncate">{selectedSuture || "Шовный материал не выбран"}</span>
					</div>
				</div>
			)}

			<div className="flex flex-col gap-1.5">
				<div className="text-xs font-bold text-[var(--ink)] flex items-center justify-between gap-2 flex-wrap">
					<span>Зуб по формуле FDI:</span>
					{selectedTeeth.length > 1 ? (
						<span className="text-xs font-semibold text-[var(--primary)]">
							{`Выбрано: ${selectedTeeth.join(", ")}`}
						</span>
					) : selectedTeeth.some((t) => t >= 51 && t <= 85) ? (
						<span className="text-xs font-semibold text-[var(--primary)]">
							{`Молочный зуб: #${selectedTeeth.filter((t) => t >= 51 && t <= 85).join(", #")}`}
						</span>
					) : null}
				</div>
				{toothValidationHint ? (
					<div
						role="status"
						data-testid="surgery-tooth-validation-hint"
						className="text-xs text-[var(--amber,#d97706)] font-medium"
					>
						{toothValidationHint}
					</div>
				) : activeScenario === "implant" && selectedTeeth.length === 0 ? (
					<div
						role="status"
						data-testid="surgery-tooth-validation-hint"
						className="text-xs text-[var(--ink-muted)]"
					>
						Для имплантации выберите постоянный зуб от 11 до 48
					</div>
				) : null}
				<div className="flex items-center gap-1.5 overflow-x-auto pb-1 scrollbar-none">
					{FREQUENT_SURGERY_TEETH.map((t) => {
						const isSelected = selectedTeeth.includes(t);
						return (
							<DenteButton
								key={t}
								variant="secondary"
								size="md"
								onClick={() => onSelectTooth(t)}
								className={`min-h-[44px] min-w-[44px] px-2 text-xs font-mono font-bold rounded-xl ${
									isSelected
										? "bg-[var(--primary-soft,rgba(var(--primary-rgb),0.12))] text-[var(--primary)] border-[var(--primary)] font-semibold"
										: ""
								}`}
								data-testid={`tooth-fdi-${t}`}
							>
								{t}
							</DenteButton>
						);
					})}
				</div>
			</div>

			{activeScenario === "implant" && (
				<ImplantToothSpecsList
					selectedTeeth={selectedTeeth}
					activeEditingTooth={activeEditingTooth}
					onSelectActiveTooth={onSelectActiveEditingTooth}
					perToothSpecs={perToothSpecs}
					getToothSpec={getToothSpec}
					selectedBrand={selectedBrand}
					onSelectBrand={onSelectBrand}
					diameterMm={diameterMm}
					onSelectDiameter={onSelectDiameter}
					lengthMm={lengthMm}
					onSelectLength={onSelectLength}
					torqueNcm={torqueNcm}
					onSelectTorque={onSelectTorque}
					isqValue={isqValue}
					onSelectIsq={onSelectIsq}
					capType={capType}
					onSelectCapType={onSelectCapType}
					catalogArticle={catalogArticle}
					lotNumber={lotNumber}
					serialNumber={serialNumber}
					onChangeLotNumber={onChangeLotNumber}
					onChangeSerialNumber={onChangeSerialNumber}
					isGuidedSurgery={isGuidedSurgery}
					onToggleGuidedSurgery={onToggleGuidedSurgery}
					guidedSleeveDiameterMm={guidedSleeveDiameterMm}
					onSelectGuidedSleeveDiameter={onSelectGuidedSleeveDiameter}
					guidedSleeveOffsetMm={guidedSleeveOffsetMm}
					onSelectGuidedSleeveOffset={onSelectGuidedSleeveOffset}
					surgicalGuideTemplateId={surgicalGuideTemplateId}
					onChangeSurgicalGuideTemplateId={onChangeSurgicalGuideTemplateId}
				/>
			)}

			<div className="p-3 rounded-xl border border-[var(--line)] bg-[var(--paper)] flex flex-col gap-2">
				<div className="text-xs font-bold text-[var(--ink)]">Расходные материалы к списанию:</div>
				<div className="flex flex-wrap gap-1.5">
					{scenarioConfig.standardMaterials.map((mat) => (
						<span
							key={mat.id}
							className="px-2.5 py-1 rounded-lg text-xs font-semibold bg-[var(--paper-soft)] border border-[var(--line)] text-[var(--ink)]"
						>
							✓ {mat.name} ({mat.quantity} {mat.unit})
						</span>
					))}
				</div>
			</div>
		</div>
	);
};
