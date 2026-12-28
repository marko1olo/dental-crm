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
import { Activity, X, Check, Layers, Clock, Smile, FileText, Camera, Calculator, Film, Inbox, CalendarPlus } from "lucide-react";
import {
	APPLIANCES_CATALOG, ORTHO_ACTIVATION_PRESETS, createDefaultOrthoProtocolState,
	calculateSkeletalClassFromAnb, formatOrthoProtocolSoapEntry, getOrthoPatientMemoText,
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
import { copyToClinicClipboard } from "../ui/CopyableValue";
import { DenteSelect } from "../ui/DenteSelect";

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
	const [selectedElasticSize, setSelectedElasticSize] = useState<string>("3/16 Medium");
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
		setProtocol(createDefaultOrthoProtocolState());
		onClose();
	}, [clearAllTimers, onClose]);

	useEffect(() => {
		if (!isOpen) {
			clearAllTimers();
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
		const anbVal = protocol.trgValues?.anb ?? 2.1;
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
			archwireMaterial: isPlate ? undefined : `${protocol.upperAlloy.toUpperCase()} (ВЧ) / ${protocol.lowerAlloy.toUpperCase()} (НЧ)`,
			archwireSection: isPlate ? undefined : `${protocol.upperSection} (ВЧ) / ${protocol.lowerSection} (НЧ)`,
			targetArch: "both",
			elasticScheme: elastic ? `${elastic.classNameRu} (${elastic.animalName})` : undefined,
			elasticSize: selectedElasticSize,
			isAligners: protocol.applianceCategory === "aligners",
			isPlate,
			currentAligner: protocol.alignerTracking.currentStep || 1,
			totalAligners: protocol.alignerTracking.totalSteps || 24,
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
			const nextStep = Math.min(prev.alignerTracking.currentStep + 1, prev.alignerTracking.totalSteps);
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
				skeletalClass: skeletalClassInfo.skeletalClass,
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
				setProtocol(createDefaultOrthoProtocolState());
				onClose();
			}, 400);
		} finally {
			isSavingRef.current = false;
			setIsSaving(false);
		}
	}, [protocol, soapSummary, skeletalClassInfo.skeletalClass, patientId, visitId, treatmentPlanId, onSaveProtocol, onClose, scheduleTimeout]);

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
							<p className="m-0 text-xs leading-4 text-[var(--ink-muted)] truncate">
								{patientName}
								{doctorName || visitId ? (
									<span className="hidden sm:inline">
										{[doctorName ? ` · ${doctorName}` : "", visitId ? ` · #${visitId}` : ""].join("")}
									</span>
								) : null}
							</p>
						</div>
					</div>
					<DenteButton type="button" variant="ghost" size="md" onClick={handleClose} aria-label="Закрыть студию" className="ortho-close-btn max-sm:min-h-[46px] max-sm:min-w-[46px] px-0">
						<X className="w-5 h-5" />
					</DenteButton>
				</header>

				{(activeTab === "brackets" || activeTab === "aligners" || activeTab === "diary") && (
					<div className="ortho-subbar">
						<div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-1.5 sm:gap-2 text-xs min-w-0">
							<div className="grid grid-cols-1 sm:flex sm:flex-wrap items-center gap-1.5 sm:gap-2 min-w-0 max-w-full">
								<DenteSelect
									ariaLabel="Ортодонтический аппарат"
									value={protocol.applianceId}
									options={APPLIANCES_CATALOG.map((app) => ({
										value: app.id,
										label: app.name.replace("брекет-система (пропись ", "(").replace(", паз ", " "),
									}))}
									onChange={(val) => {
										const item = APPLIANCES_CATALOG.find((a) => a.id === val);
										if (item) setProtocol((p) => ({ ...p, applianceId: item.id, applianceCategory: item.category, applianceName: item.name }));
									}}
									className="w-full sm:w-auto max-w-full min-w-0 sm:min-w-[200px]"
								/>
								<DenteSelect
									ariaLabel="Шаблон активации"
									placeholder="Шаблон активации"
									value=""
									options={ORTHO_ACTIVATION_PRESETS.map((preset) => ({
										value: preset.id,
										label: preset.title,
									}))}
									onChange={(val) => {
										const preset = ORTHO_ACTIVATION_PRESETS.find((p) => p.id === val);
										if (preset) handleApplyPreset(preset);
									}}
									className="w-full sm:w-auto max-w-full min-w-0 sm:min-w-[170px]"
								/>
								<div className="flex items-center gap-1.5 flex-wrap">
									<span className="px-2 py-0.5 rounded-lg bg-[var(--paper-soft)] text-[var(--ink-muted)] font-medium whitespace-nowrap">Месяц {protocol.currentMonth} из {protocol.totalMonths}</span>
									<span className="px-2 py-0.5 rounded-lg bg-[var(--primary-soft)] text-[var(--primary-text)] font-semibold whitespace-nowrap">{skeletalClassInfo.skeletalClass} класс</span>
								</div>
							</div>
							<div className="hidden sm:flex items-center gap-1.5 text-[var(--ink-muted)] shrink-0">
								<Clock className="w-3.5 h-3.5" />
								<span>Визит через {protocol.nextVisitWeeks} нед.</span>
							</div>
						</div>
					</div>
				)}

				<div className="ortho-tabs-bar">
					<div className="ortho-tabs-scroll flex-nowrap overflow-x-auto no-scrollbar whitespace-nowrap">
						<DenteButton type="button" variant="ghost" size="sm" onClick={() => setActiveTab("brackets")} leftIcon={<Layers className="w-3.5 h-3.5 shrink-0" />} className={`ortho-tab-btn h-auto ${activeTab === "brackets" ? "active" : ""}`}>
							Брекеты
						</DenteButton>
						<DenteButton type="button" variant="ghost" size="sm" onClick={() => setActiveTab("aligners")} leftIcon={<Smile className="w-3.5 h-3.5 shrink-0" />} className={`ortho-tab-btn h-auto ${activeTab === "aligners" ? "active" : ""}`}>
							Элайнеры
						</DenteButton>
						<DenteButton type="button" variant="ghost" size="sm" onClick={() => setActiveTab("remote_inbox")} leftIcon={<Inbox className="w-3.5 h-3.5 shrink-0" />} className={`ortho-tab-btn h-auto ${activeTab === "remote_inbox" ? "active" : ""}`}>
							Фотоконтроль
						</DenteButton>
						<DenteButton type="button" variant="ghost" size="sm" onClick={() => setActiveTab("photo_trg")} leftIcon={<Camera className="w-3.5 h-3.5 shrink-0" />} className={`ortho-tab-btn h-auto ${activeTab === "photo_trg" ? "active" : ""}`}>
							Фото и ТРГ
						</DenteButton>
						<DenteButton type="button" variant="ghost" size="sm" onClick={() => setActiveTab("timelapse")} leftIcon={<Film className="w-3.5 h-3.5 shrink-0" />} className={`ortho-tab-btn h-auto ${activeTab === "timelapse" ? "active" : ""}`}>
							Таймлапс
						</DenteButton>
						<DenteButton type="button" variant="ghost" size="sm" onClick={() => setActiveTab("biometrics")} leftIcon={<Calculator className="w-3.5 h-3.5 shrink-0" />} className={`ortho-tab-btn h-auto ${activeTab === "biometrics" ? "active" : ""}`}>
							Биометрия
						</DenteButton>
						<DenteButton type="button" variant="ghost" size="sm" onClick={() => setActiveTab("diary")} leftIcon={<FileText className="w-3.5 h-3.5 shrink-0" />} className={`ortho-tab-btn h-auto ${activeTab === "diary" ? "active" : ""}`}>
							Дневник
						</DenteButton>
					</div>
					{feedbackToast && (
						<div className="text-[11px] font-semibold text-[var(--primary)] px-2 py-0.5 rounded bg-[var(--primary)]/10 shrink-0">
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
							<Activity className="w-4 h-4 text-[var(--primary)]" />
							<span>
								{protocol.applianceCategory === "aligners"
									? `Элайнеры: шаг ${protocol.alignerTracking.currentStep} из ${protocol.alignerTracking.totalSteps}`
									: protocol.currentMonth > 0
										? `Месяц ${protocol.currentMonth} из ${protocol.totalMonths} · визит через ${protocol.nextVisitWeeks} нед.`
										: `Первичный этап · визит через ${protocol.nextVisitWeeks} нед.`}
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
									Сформировать таймлапс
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
										? "Сохраняем карту..."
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
