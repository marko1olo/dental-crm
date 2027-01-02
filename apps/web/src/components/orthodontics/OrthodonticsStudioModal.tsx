/**
 * @dental/web/components/orthodontics/OrthodonticsStudioModal.tsx
 *
 * DENTE Dental CRM — Каноническая студия ортодонтии и этапов лечения (Мандаты 8b, 8e, 8x, 8am).
 * Ровно ОДНА Primary CTA кнопка (var(--primary)): «✓ Зафиксировать активацию этапа».
 * Автономия врача (0 заблокированных кнопок), готовые клинические пресеты активации,
 * контроль этапов элайнеров (шаг X из Y), замена дуг и эластиков, фотопротокол и ТРГ,
 * нативный мобильный Bottom Sheet Apple HIG (390×844) с тач-таргетами >= 44x44px.
 */

import React, { useState, useCallback, useMemo, useEffect, useRef } from "react";
import { createPortal } from "react-dom";
import { Activity, X, Check, Layers, Smile, FileText, Camera, Calculator, Film, Inbox, CalendarPlus } from "lucide-react";
import {
	ARCHWIRE_SECTIONS_SSOT,
	createDefaultOrthoProtocolState,
	calculateSkeletalClassFromAnb, formatOrthoProtocolSoapEntry,
	type OrthoProtocolState, type OrthoActivationPreset, ELASTICS_CATALOG,
} from "./orthodonticsCatalogData";
import { formatOrthodonticPatientMemo } from "./orthodonticPatientMemo";
import { OrthodonticsTabsContent, type OrthoStudioTabId } from "./OrthodonticsTabsContent";
import { useOrthodonticsStudioHydration } from "./useOrthodonticsStudioHydration";
import { saveOrthodonticProtocolToApi } from "./orthodonticsStudioPersistence";
import type { CephalometricSavedStudy } from "./cephalometricPersistence";
import { isDemoShowcaseMode } from "../../lib/demoMode";
import { useModalOrchestratorStore } from "../../store/modalOrchestratorStore";
import { showToast } from "../GlobalToast";
import { DenteButton } from "../ui/DenteButton";
import { DenteSelect } from "../ui/DenteSelect";
import { copyToClinicClipboard } from "../ui/CopyableValue";
import { countLabel } from "../../lib/russianPlural";

export { formatOrthodonticPatientMemo, type OrthodonticPatientMemoParams } from "./orthodonticPatientMemo";

if (typeof document !== "undefined") {
	import("./styles/orthodonticsStudio.css");
}

export interface OrthodonticsStudioModalProps {
	readonly isOpen: boolean;
	readonly onClose: () => void;
	readonly initialTab?: OrthoStudioTabId | undefined;
	readonly initialProtocol?: OrthoProtocolState | undefined;
	readonly onSaveProtocol?: ((protocol: OrthoProtocolState, summarySoap: string) => void | Promise<void>) | undefined;
	readonly patientName?: string | undefined;
	readonly patientId?: string | undefined;
	readonly doctorName?: string | undefined;
	readonly clinicName?: string | undefined;
	readonly visitId?: string | undefined;
	readonly treatmentPlanId?: string | undefined;
	readonly totalSetupCostKopecks?: bigint | undefined;
}

export const OrthodonticsStudioModal: React.FC<OrthodonticsStudioModalProps> = ({
	isOpen,
	onClose,
	initialTab,
	initialProtocol,
	onSaveProtocol,
	patientName: propPatientName,
	patientId,
	doctorName: propDoctorName,
	clinicName: propClinicName,
	visitId,
	treatmentPlanId,
	totalSetupCostKopecks,
}) => {
	const isDemo = isDemoShowcaseMode();
	const patientName = (propPatientName && propPatientName.trim()) || (isDemo ? "Смирнова Екатерина Андреевна" : "Пациент не выбран");
	const doctorName = (propDoctorName && propDoctorName.trim()) || (isDemo ? "Соколов А. В." : "");
	const resolvedClinicName = (propClinicName && propClinicName.trim()) || (isDemo ? "Стоматологическая клиника DENTE" : "Стоматологическая клиника");

	const [protocol, setProtocol] = useState<OrthoProtocolState>(() => {
		return initialProtocol ? { ...initialProtocol } : createDefaultOrthoProtocolState();
	});

	const [activeTab, setActiveTab] = useState<OrthoStudioTabId>(initialTab ?? "brackets");
	const [feedbackToast, setFeedbackToast] = useState<string | null>(null);
	const [selectedElasticSize, setSelectedElasticSize] = useState<string>("");
	const [isSaving, setIsSaving] = useState<boolean>(false);
	const isSavingRef = useRef<boolean>(false);
	const timersRef = useRef<Set<ReturnType<typeof setTimeout>>>(new Set());

	const clearAllTimers = useCallback(() => {
		for (const timer of timersRef.current) {
			clearTimeout(timer);
		}
		timersRef.current.clear();
	}, []);

	const scheduleTimeout = useCallback((fn: () => void, ms: number) => {
		const timer = setTimeout(() => {
			timersRef.current.delete(timer);
			fn();
		}, ms);
		timersRef.current.add(timer);
	}, []);

	useEffect(() => () => clearAllTimers(), [clearAllTimers]);

	// Zero-Leak Draft (Мандаты 8d/8zq, 8bn): сброс локального черновика при закрытии модалки
	const handleClose = useCallback(() => {
		clearAllTimers();
		setFeedbackToast(null);
		setSelectedElasticSize("");
		setProtocol(createDefaultOrthoProtocolState());
		onClose();
	}, [clearAllTimers, onClose]);

	useEffect(() => {
		if (!isOpen) {
			clearAllTimers();
			setSelectedElasticSize("");
			setProtocol(initialProtocol ? { ...initialProtocol } : createDefaultOrthoProtocolState());
		}
	}, [isOpen, initialProtocol, clearAllTimers]);

	// Честная гидратация данных пациента из базы PostgreSQL 18 и ТРГ-синхронизация
	const { cephStudy, setCephStudy } = useOrthodonticsStudioHydration(patientId, setProtocol);
	const timelapseExportRef = useRef<(() => void) | null>(null);
	const [timelapseExporting, setTimelapseExporting] = useState(false);
	const inboxApproveRef = useRef<(() => void) | null>(null);
	const [inboxApproveState, setInboxApproveState] = useState<{
		hasActiveItem: boolean;
		submitting: boolean;
	}>({ hasActiveItem: false, submitting: false });

	const skeletalClassInfo = useMemo(() => {
		const anbVal = protocol.trgValues?.anb;
		if (typeof anbVal !== "number" || !Number.isFinite(anbVal)) {
			return null;
		}
		return calculateSkeletalClassFromAnb(anbVal);
	}, [protocol.trgValues?.anb]);

	const soapSummary = useMemo(() => formatOrthoProtocolSoapEntry(protocol), [protocol]);
	const memoText = useMemo(() => {
		const elastic = ELASTICS_CATALOG.find((e) => e.id === protocol.selectedElasticId);
		const isPlate = protocol.applianceCategory === "plate";
		return formatOrthodonticPatientMemo({
			clinicName: resolvedClinicName,
			doctorName,
			patientName,
			bracketSystem: protocol.applianceName,
			archwireMaterial: isPlate ? undefined : `верхняя: ${protocol.upperAlloy.toUpperCase()} / нижняя: ${protocol.lowerAlloy.toUpperCase()}`,
			archwireSection: isPlate ? undefined : `верхняя: ${protocol.upperSection} / нижняя: ${protocol.lowerSection}`,
			targetArch: "both",
			elasticScheme: elastic ? `${elastic.classNameRu} (${elastic.animalName})` : undefined,
			elasticSize: protocol.selectedElasticId ? (selectedElasticSize || undefined) : undefined,
			isAligners: protocol.applianceCategory === "aligners",
			isPlate,
			currentAligner: protocol.alignerTracking.currentStep > 0 ? protocol.alignerTracking.currentStep : undefined,
			totalAligners: protocol.alignerTracking.totalSteps > 0 ? protocol.alignerTracking.totalSteps : undefined,
			notes: protocol.clinicalNotes || protocol.notes,
		});
	}, [resolvedClinicName, doctorName, patientName, protocol, selectedElasticSize]);

	const handleApplyPreset = useCallback((preset: OrthoActivationPreset) => {
		setProtocol((prev) => {
			const updated = {
				...prev,
				upperAlloy: preset.upperAlloy,
				upperSection: preset.upperSection,
				lowerAlloy: preset.lowerAlloy,
				lowerSection: preset.lowerSection,
				selectedElasticId: preset.elasticId,
				selectedActionIds: [...preset.actionIds],
				nextVisitWeeks: preset.nextVisitWeeks,
			};
			if (preset.id === "class_1_norm") {
				updated.angleClass = "class_1";
				updated.trgValues = { ...(updated.trgValues || {}), anb: 2.0 };
			} else if (preset.id === "aligners_28d") {
				updated.applianceCategory = "aligners";
				updated.alignerTracking = { ...updated.alignerTracking, issuedSetsCount: 2, wearDaysPerStep: 14 };
				setActiveTab("aligners");
			} else if (preset.id === "wire_niti_014") {
				updated.applianceCategory = "brackets";
				setActiveTab("brackets");
			}
			return updated;
		});
		setFeedbackToast(`Применён: «${preset.title}»`);
		scheduleTimeout(() => setFeedbackToast(null), 2200);
	}, [scheduleTimeout]);

	const handleToggleAction = useCallback((actionId: string) => {
		setProtocol((prev) => {
			const exists = prev.selectedActionIds.includes(actionId);
			const next = exists ? prev.selectedActionIds.filter((id) => id !== actionId) : [...prev.selectedActionIds, actionId];
			return { ...prev, selectedActionIds: next };
		});
	}, []);

	const handleSyncUpperToLower = useCallback(() => {
		setProtocol((prev) => ({ ...prev, lowerAlloy: prev.upperAlloy, lowerSection: prev.upperSection }));
		setFeedbackToast("Параметры дуги ВЧ скопированы на НЧ");
		scheduleTimeout(() => setFeedbackToast(null), 2000);
	}, [scheduleTimeout]);

	const handleAdvanceAlignerStep = useCallback(() => {
		setProtocol((prev) => {
			const nextRaw = prev.alignerTracking.currentStep + 1;
			const nextStep = prev.alignerTracking.totalSteps > 0
				? Math.min(nextRaw, prev.alignerTracking.totalSteps)
				: nextRaw;
			return { ...prev, alignerTracking: { ...prev.alignerTracking, currentStep: nextStep } };
		});
		setFeedbackToast("✓ Выдан следующий комплект кап");
		scheduleTimeout(() => setFeedbackToast(null), 2000);
	}, [scheduleTimeout]);

	const handleTogglePhotoSlot = useCallback((slotId: string) => {
		setProtocol((prev) => ({
			...prev,
			photoStatuses: { ...prev.photoStatuses, [slotId]: !prev.photoStatuses[slotId] },
		}));
	}, []);

	const handleSaveProtocol = useCallback(async () => {
		if (isSavingRef.current) return;
		isSavingRef.current = true;
		setIsSaving(true);
		try {
			const saved = await saveOrthodonticProtocolToApi({
				protocol,
				soapSummary,
				skeletalClass: skeletalClassInfo?.skeletalClass ?? "",
				patientId,
				visitId,
				treatmentPlanId: treatmentPlanId ?? protocol.treatmentPlanId,
				onSaveProtocol,
			});
			if (!saved) {
				return;
			}

			setFeedbackToast("✓ Активация этапа зафиксирована");
			scheduleTimeout(() => {
				setFeedbackToast(null);
				setSelectedElasticSize("");
				setProtocol(createDefaultOrthoProtocolState());
				onClose();
			}, 400);
		} finally {
			isSavingRef.current = false;
			setIsSaving(false);
		}
	}, [protocol, soapSummary, skeletalClassInfo, patientId, visitId, treatmentPlanId, onSaveProtocol, onClose, scheduleTimeout]);

	const handleCopyText = useCallback((textToCopy: string, successMsg: string) => {
		void copyToClinicClipboard(textToCopy).then((ok) => {
			if (ok) {
				setFeedbackToast(successMsg);
				scheduleTimeout(() => setFeedbackToast(null), 2000);
			} else {
				showToast("Не удалось скопировать текст в буфер обмена", "warning");
			}
		});
	}, [scheduleTimeout]);

	if (!isOpen) return null;

	const modalContent = (
		<div className="ortho-studio-backdrop" role="dialog" aria-modal="true" data-testid="orthodontic-studio-modal">
			<div className="ortho-studio-modal">
				<div className="ortho-drag-handle-wrapper">
					<div className="ortho-drag-handle" />
				</div>
				<header className="ortho-header">
					<div className="flex items-center gap-3 min-w-0">
						<div className="ortho-header-icon">
							<Activity className="w-5 h-5" />
						</div>
						<div className="min-w-0">
							<h2 className="m-0 text-sm sm:text-base font-bold leading-snug tracking-tight text-[var(--ink)] truncate">
								Ортодонтическая студия
							</h2>
							<div className="m-0 text-xs leading-5 text-[var(--ink-muted)] space-y-0.5">
								<div className="truncate font-medium text-[var(--ink-2)]">{patientName}</div>
								<div className="flex flex-wrap items-baseline gap-x-2.5 gap-y-0.5 overflow-x-clip">
									<span className="whitespace-nowrap">
										{skeletalClassInfo ? `${skeletalClassInfo.skeletalClass}\u00A0класс` : "Нет расчёта\u00A0ТРГ"}
									</span>
									<span className="whitespace-nowrap relative before:content-['·'] before:absolute before:-start-[7px] before:pointer-events-none">
										{protocol.currentMonth > 0 ? `Месяц ${protocol.currentMonth} из ${protocol.totalMonths}` : "Первичный этап"}
									</span>
									<span className="whitespace-nowrap relative before:content-['·'] before:absolute before:-start-[7px] before:pointer-events-none">
										{`Визит через ${countLabel(protocol.nextVisitWeeks, "неделю", "недели", "недель").replace(/ /g, "\u00A0")}`}
									</span>
								</div>
							</div>
						</div>
					</div>
					<DenteButton type="button" variant="ghost" size="md" onClick={handleClose} aria-label="Закрыть студию" className="ortho-close-btn max-sm:min-h-[46px] max-sm:min-w-[46px] px-0">
						<X className="w-5 h-5" />
					</DenteButton>
				</header>

				<div className="ortho-tabs-bar">
					{/* На мобильном — компактный переключатель разделов без обрезки слова «Биометрия» */}
					<div className="sm:hidden w-full">
						<DenteSelect
							testId="ortho-mobile-tab-select"
							ariaLabel="Раздел ортодонтической студии"
							value={activeTab}
							onChange={(val) => setActiveTab(val as OrthoStudioTabId)}
							options={[
								{ value: "brackets", label: "Брекеты" },
								{ value: "aligners", label: "Элайнеры" },
								{ value: "remote_inbox", label: "Фотоконтроль от пациента" },
								{ value: "photo_trg", label: "Фотопротокол и ТРГ" },
								{ value: "timelapse", label: "Динамика" },
								{ value: "biometrics", label: "Биометрия" },
								{ value: "diary", label: "Дневник" },
							]}
						/>
					</div>
					<div className="ortho-tabs-scroll hidden sm:flex flex-nowrap overflow-x-auto no-scrollbar whitespace-nowrap">
						<DenteButton type="button" variant="ghost" size="sm" onClick={() => setActiveTab("brackets")} leftIcon={<Layers className="w-3.5 h-3.5 shrink-0" />} className={`ortho-tab-btn h-auto ${activeTab === "brackets" ? "active" : ""}`}>
							Брекеты
						</DenteButton>
						<DenteButton type="button" variant="ghost" size="sm" onClick={() => setActiveTab("aligners")} leftIcon={<Smile className="w-3.5 h-3.5 shrink-0" />} className={`ortho-tab-btn h-auto ${activeTab === "aligners" ? "active" : ""}`}>
							Элайнеры
						</DenteButton>
						<DenteButton type="button" variant="ghost" size="sm" onClick={() => setActiveTab("remote_inbox")} aria-label="Фотоконтроль от пациента" title="Входящие домашние фото от пациента" leftIcon={<Inbox className="w-3.5 h-3.5 shrink-0" />} className={`ortho-tab-btn ${activeTab === "remote_inbox" ? "active" : ""}`}>
							Фотоконтроль
						</DenteButton>
						<DenteButton type="button" variant="ghost" size="sm" onClick={() => setActiveTab("photo_trg")} title="Студийный фотопротокол и расчёт ТРГ" leftIcon={<Camera className="w-3.5 h-3.5 shrink-0" />} className={`ortho-tab-btn ${activeTab === "photo_trg" ? "active" : ""}`}>
							Фото и ТРГ
						</DenteButton>
						<DenteButton type="button" variant="ghost" size="sm" onClick={() => setActiveTab("timelapse")} leftIcon={<Film className="w-3.5 h-3.5 shrink-0" />} className={`ortho-tab-btn h-auto ${activeTab === "timelapse" ? "active" : ""}`}>
							Динамика
						</DenteButton>
						<DenteButton type="button" variant="ghost" size="sm" onClick={() => setActiveTab("biometrics")} leftIcon={<Calculator className="w-3.5 h-3.5 shrink-0" />} className={`ortho-tab-btn h-auto ${activeTab === "biometrics" ? "active" : ""}`}>
							Биометрия
						</DenteButton>
						<DenteButton type="button" variant="ghost" size="sm" onClick={() => setActiveTab("diary")} leftIcon={<FileText className="w-3.5 h-3.5 shrink-0" />} className={`ortho-tab-btn h-auto ${activeTab === "diary" ? "active" : ""}`}>
							Дневник
						</DenteButton>
					</div>
					{feedbackToast && (
						<div className="text-[11px] font-semibold text-[var(--primary-text)] px-2 py-0.5 rounded bg-[var(--teal-soft)] shrink-0">
							{feedbackToast}
						</div>
					)}
				</div>

				<OrthodonticsTabsContent
					activeTab={activeTab}
					patientId={patientId}
					patientName={patientName}
					doctorName={doctorName}
					protocol={protocol}
					setProtocol={setProtocol}
					selectedElasticSize={selectedElasticSize}
					setSelectedElasticSize={setSelectedElasticSize}
					handleToggleAction={handleToggleAction}
					handleSyncUpperToLower={handleSyncUpperToLower}
					handleAdvanceAlignerStep={handleAdvanceAlignerStep}
					handleTogglePhotoSlot={handleTogglePhotoSlot}
					handleApplyPreset={handleApplyPreset}
					handleCopyText={handleCopyText}
					soapSummary={soapSummary}
					memoText={memoText}
					onOpenPhotoModal={() => {
						useModalOrchestratorStore.getState().openStudio({
							kind: "photo_protocol",
							patientId,
							mode: "grid",
						});
					}}
					onOpenCephModal={() => setActiveTab("photo_trg")}
					totalSetupCostKopecks={totalSetupCostKopecks}
					cephStudy={cephStudy}
					onUpdateCephStudy={setCephStudy}
					timelapseExportActionRef={timelapseExportRef}
					onTimelapseExportingChange={setTimelapseExporting}
					inboxApproveActionRef={inboxApproveRef}
					onInboxApproveStateChange={setInboxApproveState}
				/>

				{activeTab !== "remote_inbox" || inboxApproveState.hasActiveItem ? (
					<footer className="ortho-footer">
						<div className="text-xs text-[var(--ink-muted)] truncate hidden sm:flex items-center gap-2">
							<Activity className="w-4 h-4 text-[var(--primary-text)]" />
							<span>
								{protocol.applianceCategory === "aligners"
									? protocol.alignerTracking.currentStep > 0 && protocol.alignerTracking.totalSteps > 0
										? `Элайнеры: шаг ${protocol.alignerTracking.currentStep} из ${protocol.alignerTracking.totalSteps}`
										: protocol.alignerTracking.totalSteps > 0
											? `Элайнеры: план ${countLabel(protocol.alignerTracking.totalSteps, "каппа", "каппы", "капп")}, выдача не начата`
											: protocol.alignerTracking.currentStep > 0
												? `Элайнеры: шаг ${protocol.alignerTracking.currentStep}`
												: "Элайнеры: план капп не задан"
									: protocol.upperSection || protocol.lowerSection
										? `Дуги: верхняя ${(() => {
											const upperDef = ARCHWIRE_SECTIONS_SSOT.find((s) => s.section === protocol.upperSection);
											if (!protocol.upperSection) return "—";
											return upperDef?.shape === "round" ? `${upperDef.section}"` : protocol.upperSection.replace("x", "×");
										})()} · нижняя ${(() => {
											const lowerDef = ARCHWIRE_SECTIONS_SSOT.find((s) => s.section === protocol.lowerSection);
											if (!protocol.lowerSection) return "—";
											return lowerDef?.shape === "round" ? `${lowerDef.section}"` : protocol.lowerSection.replace("x", "×");
										})()}`
										: "Параметры дуг не выбраны"}
							</span>
						</div>
						<div className="flex flex-row items-center gap-2 sm:gap-2.5 w-full sm:w-auto justify-end">
							<DenteButton type="button" variant="secondary" size="md" onClick={handleClose} className="ortho-secondary-btn shrink-0 sm:w-auto max-sm:min-h-[44px] max-sm:px-3.5">
								Отмена
							</DenteButton>
							{activeTab === "remote_inbox" ? (
								<DenteButton
									type="button"
									variant="primary"
									size="md"
									loading={inboxApproveState.submitting}
									onClick={() => inboxApproveRef.current?.()}
									leftIcon={<CalendarPlus className="w-4 h-4 shrink-0" />}
									className="ortho-primary-cta flex-1 sm:flex-initial sm:w-auto max-sm:min-h-[44px]"
								>
									Одобрить следующий шаг
								</DenteButton>
							) : activeTab === "timelapse" ? (
								<DenteButton
									type="button"
									variant="primary"
									size="md"
									loading={timelapseExporting}
									onClick={() => timelapseExportRef.current?.()}
									leftIcon={<Film className="w-4 h-4 shrink-0" />}
									className="ortho-primary-cta flex-1 sm:flex-initial sm:w-auto max-sm:min-h-[44px]"
								>
									Сформировать динамику
								</DenteButton>
							) : (
								<DenteButton
									type="button"
									variant="primary"
									size="md"
									data-testid="save-ortho-protocol-button"
									aria-busy={isSaving}
									onClick={handleSaveProtocol}
									leftIcon={<Check className="w-4 h-4 shrink-0" />}
									className="ortho-primary-cta flex-1 sm:flex-initial sm:w-auto max-sm:min-h-[44px]"
								>
									{isSaving
										? "Сохраняем карту"
										: activeTab === "brackets" || activeTab === "aligners" || activeTab === "diary"
											? "Сохранить активацию"
											: "Сохранить карту"}
								</DenteButton>
							)}
						</div>
					</footer>
				) : null}
			</div>
		</div>
	);

	return typeof document !== "undefined" ? createPortal(modalContent, document.body) : modalContent;
};

export default OrthodonticsStudioModal;
