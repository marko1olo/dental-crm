/**
 * Emergency Rescue & Ambulance Handover Modal — calm, minimal, honest chairside aid.
 * Uses ResponsiveModalSurface (depth=1, single [X], Escape/swipe, mobile fullscreen sheet),
 * zero dosage calculators, zero fake vitals, zero silent catch blocks.
 */

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
	AlertOctagon,
	Check,
	ChevronDown,
	Copy,
	FileText,
	PackageCheck,
	PhoneCall,
	Printer,
	RotateCcw,
	Send,
} from 'lucide-react';
import {
	DEFAULT_CLINIC_TIMEZONE,
	formatInClinicTz,
	resolveClinicTimeZone,
} from '@dental/shared/time/clinicTime';
import {
	DenteButton,
	DenteCheckbox,
	DenteInput,
	DenteSelect,
	DenteTextarea,
	ResponsiveModalSurface,
} from '../ui';
import { showToast } from '../GlobalToast';
import { copyToClinicClipboard } from '../ui/CopyableValue';
import { printA4Document } from '../../lib/hardwarePrinting/a4DocumentPrinter';
import { writeoffEmergencyAntishockKitApi } from '../../services/emergencyApi';
import { clientLogger } from '../../services/logging/clientLogger';
import { useAppStore } from '../../store/appStore';
import { scrollElementIntoLocalContainer } from '../../utils/localScroll';
import { EmergencyBriefingGrid } from './EmergencyBriefingGrid';
import {
	EMERGENCY_SCENARIOS,
	EMERGENCY_SCENARIO_LIST,
	type EmergencyScenarioId,
} from './emergencyRescuePresets';
import {
	buildEmergencyAccessDetails,
	formatEmergencyRelativeNotice,
	generateEmergencyIncidentAct,
	generateEmergencyPrintHtml,
	generateEmergencyWallMemoHtml,
	generateSmpDispatchCheatSheet,
	type EmergencyIncidentInput,
	type EmergencyRelativeNoticeParams,
	type EmergencyRescueModalProps,
} from './emergencyRescueEngine';

export { formatEmergencyRelativeNotice };
export type { EmergencyRelativeNoticeParams, EmergencyRescueModalProps };

export async function triggerEmergencyActPrint(
	htmlContent: string,
	title = 'Памятка для бригады скорой помощи',
	printFn?: ((html: string, docTitle: string) => Promise<{ success: boolean; error?: string | undefined }> | void) | undefined,
	notifyToast: (text: string, type: 'info' | 'success' | 'warning' | 'error') => void = showToast,
): Promise<boolean> {
	try {
		if (typeof printFn === 'function') {
			const res = await printFn(htmlContent, title);
			if (res && res.success === false) {
				notifyToast(res.error || 'Не удалось отправить памятку на печать', 'error');
				return false;
			}
			notifyToast('Памятка отправлена на печать', 'info');
			return true;
		}
		const result = await printA4Document(htmlContent, { title });
		if (!result.success) {
			notifyToast(result.error || 'Не удалось отправить памятку на печать', 'error');
			return false;
		}
		notifyToast('Памятка отправлена на печать', 'info');
		return true;
	} catch (err: unknown) {
		clientLogger.warn('[EmergencyRescueModal] Print failed', err);
		notifyToast('Не удалось отправить памятку на печать. Повторите попытку.', 'error');
		return false;
	}
}

export function EmergencyRescueModal(props: EmergencyRescueModalProps): React.ReactElement | null {
	const {
		isOpen,
		onClose,
		onApplyToDiary,
		initialPatientName,
		visitId,
		clinicName,
		clinicAddress,
		clinicPhone,
		cabinetNumber,
		floorNumber,
		entranceNumber,
		intercomCode,
		doctorFullName,
		defaultScenarioId = 'anaphylactic_shock',
	} = props;

	const dashboardProfile = useAppStore((s) => s.dashboard?.clinicSettings?.profile);
	const clinicProfileDraft = useAppStore((s) => s.clinicProfileDraft);
	const activeDoctorName = useAppStore((s) => s.activeDoctorName);

	const resolvedClinicName =
		(clinicName ?? '').trim() ||
		(dashboardProfile?.clinicName ?? '').trim() ||
		(clinicProfileDraft?.clinicName ?? '').trim();
	const resolvedClinicAddress =
		(clinicAddress ?? '').trim() ||
		(dashboardProfile?.address ?? '').trim() ||
		(clinicProfileDraft?.address ?? '').trim();
	const resolvedClinicPhone =
		(clinicPhone ?? '').trim() ||
		(dashboardProfile?.phone ?? '').trim() ||
		(clinicProfileDraft?.phone ?? '').trim();
	const resolvedDoctorFullName =
		(doctorFullName ?? '').trim() || (activeDoctorName ?? '').trim();
	const resolvedPatientName = (initialPatientName ?? '').trim();
	const clinicTimeZone = resolveClinicTimeZone(
		dashboardProfile?.timezone ?? DEFAULT_CLINIC_TIMEZONE,
	);

	const [activeScenarioId, setActiveScenarioId] = useState<EmergencyScenarioId>(defaultScenarioId);
	const [checkedSteps, setCheckedSteps] = useState<Readonly<Record<string, string>>>({});
	const [eventTimeText, setEventTimeText] = useState('');
	const [bpText, setBpText] = useState('');
	const [hrText, setHrText] = useState('');
	const [spo2Text, setSpo2Text] = useState('');
	const [consciousnessText, setConsciousnessText] = useState('');
	const [notesText, setNotesText] = useState('');
	const [cabinetDraft, setCabinetDraft] = useState(cabinetNumber ?? '');
	const [entranceDraft, setEntranceDraft] = useState(entranceNumber !== null && entranceNumber !== undefined ? String(entranceNumber) : '');
	const [floorDraft, setFloorDraft] = useState(floorNumber !== null && floorNumber !== undefined ? String(floorNumber) : '');
	const [intercomDraft, setIntercomDraft] = useState(intercomCode ?? '');
	const [isWritingOffKit, setIsWritingOffKit] = useState(false);
	const [isKitWrittenOff, setIsKitWrittenOff] = useState(false);
	const [writeoffError, setWriteoffError] = useState<string | null>(null);
	const [isCopiedCheatSheet, setIsCopiedCheatSheet] = useState(false);
	const [isCopiedRelative, setIsCopiedRelative] = useState(false);
	const [isVitalsSectionOpen, setIsVitalsSectionOpen] = useState(false);
	const [isPreviewSectionOpen, setIsPreviewSectionOpen] = useState(false);

	const copyTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
	const relativeTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
	const previewDetailsRef = useRef<HTMLDetailsElement | null>(null);
	const wasOpenRef = useRef(false);

	useEffect(() => {
		if (!isOpen || typeof window === 'undefined') return;
		setIsVitalsSectionOpen(window.innerWidth >= 1024);
		setIsPreviewSectionOpen(false);
	}, [isOpen]);

	const clearCopyTimers = useCallback(() => {
		if (copyTimerRef.current) {
			clearTimeout(copyTimerRef.current);
			copyTimerRef.current = null;
		}
		if (relativeTimerRef.current) {
			clearTimeout(relativeTimerRef.current);
			relativeTimerRef.current = null;
		}
	}, []);

	const resetDraft = useCallback(() => {
		clearCopyTimers();
		setActiveScenarioId(defaultScenarioId);
		setCheckedSteps({});
		setEventTimeText('');
		setBpText('');
		setHrText('');
		setSpo2Text('');
		setConsciousnessText('');
		setNotesText('');
		setCabinetDraft(cabinetNumber ?? '');
		setEntranceDraft(entranceNumber !== null && entranceNumber !== undefined ? String(entranceNumber) : '');
		setFloorDraft(floorNumber !== null && floorNumber !== undefined ? String(floorNumber) : '');
		setIntercomDraft(intercomCode ?? '');
		setIsWritingOffKit(false);
		setIsKitWrittenOff(false);
		setWriteoffError(null);
		setIsCopiedCheatSheet(false);
		setIsCopiedRelative(false);
		setIsPreviewSectionOpen(false);
	}, [cabinetNumber, clearCopyTimers, defaultScenarioId, entranceNumber, floorNumber, intercomCode]);

	useEffect(() => {
		if (wasOpenRef.current && !isOpen) {
			resetDraft();
		}
		wasOpenRef.current = isOpen;
	}, [isOpen, resetDraft]);

	useEffect(() => {
		return () => {
			clearCopyTimers();
		};
	}, [clearCopyTimers]);

	const handleClose = useCallback(() => {
		resetDraft();
		onClose();
	}, [onClose, resetDraft]);

	const activeScenario = EMERGENCY_SCENARIOS[activeScenarioId] ?? EMERGENCY_SCENARIOS.anaphylactic_shock;
	const scenarioOptions = useMemo(
		() =>
			EMERGENCY_SCENARIO_LIST.map((scenario) => ({
				value: scenario.id,
				label: `${scenario.shortNameRu} (${scenario.icd10Code})`,
				description: scenario.nameRu,
			})),
		[],
	);

	const accessDetails = useMemo(
		() =>
			buildEmergencyAccessDetails({
				entranceNumber: entranceDraft,
				floorNumber: floorDraft,
				intercomCode: intercomDraft,
			}),
		[entranceDraft, floorDraft, intercomDraft],
	);

	const incidentInput: EmergencyIncidentInput = useMemo(
		() => ({
			clinicName: resolvedClinicName,
			clinicAddress: resolvedClinicAddress,
			clinicPhone: resolvedClinicPhone,
			cabinetNumber: cabinetDraft,
			entranceNumber: entranceDraft,
			floorNumber: floorDraft,
			intercomCode: intercomDraft,
			doctorFullName: resolvedDoctorFullName,
			patientFullName: resolvedPatientName,
			scenarioId: activeScenarioId,
			timeZone: clinicTimeZone,
			vitals: {
				eventTimeText,
				bpText,
				hrText,
				spo2Text,
				consciousnessText,
				notesText,
			},
			completedSteps: activeScenario.actionSteps
				.filter((step) => checkedSteps[step.id] !== undefined)
				.map((step) => ({
					stepId: step.id,
					stepTitleRu: step.titleRu,
					timestamp: checkedSteps[step.id] || undefined,
				})),
		}),
		[
			activeScenario.actionSteps,
			activeScenarioId,
			bpText,
			cabinetDraft,
			checkedSteps,
			clinicTimeZone,
			consciousnessText,
			entranceDraft,
			eventTimeText,
			floorDraft,
			hrText,
			intercomDraft,
			notesText,
			resolvedClinicAddress,
			resolvedClinicName,
			resolvedClinicPhone,
			resolvedDoctorFullName,
			resolvedPatientName,
			spo2Text,
		],
	);

	const cheatSheetText = useMemo(
		() => generateSmpDispatchCheatSheet(incidentInput),
		[incidentInput],
	);

	const handleToggleStep = (stepId: string, checked: boolean) => {
		setCheckedSteps((prev) => {
			if (!checked) {
				const next = { ...prev };
				delete next[stepId];
				return next;
			}
			const stamp = formatInClinicTz(new Date(), clinicTimeZone, 'HH:mm');
			return { ...prev, [stepId]: stamp };
		});
	};

	const handleCopyCheatSheet = async () => {
		const ok = await copyToClinicClipboard(cheatSheetText);
		if (!ok) {
			showToast('Не удалось скопировать текст — разрешите доступ к буферу обмена', 'warning');
			return;
		}
		setIsCopiedCheatSheet(true);
		showToast('Текст для диспетчера 112 скопирован', 'success');
		if (copyTimerRef.current) clearTimeout(copyTimerRef.current);
		copyTimerRef.current = setTimeout(() => setIsCopiedCheatSheet(false), 2500);
	};

	const handleCopyRelativeNotice = async () => {
		const text = formatEmergencyRelativeNotice({
			clinicName: resolvedClinicName,
			clinicAddress: resolvedClinicAddress,
			clinicPhone: resolvedClinicPhone,
			cabinetNumber: cabinetDraft,
			patientName: resolvedPatientName,
			scenarioTitleRu: activeScenario.nameRu,
			doctorFullName: resolvedDoctorFullName,
		});
		const ok = await copyToClinicClipboard(text);
		if (!ok) {
			showToast('Не удалось скопировать сообщение — разрешите доступ к буферу обмена', 'warning');
			return;
		}
		setIsCopiedRelative(true);
		showToast('Сообщение для родственников скопировано', 'success');
		if (relativeTimerRef.current) clearTimeout(relativeTimerRef.current);
		relativeTimerRef.current = setTimeout(() => setIsCopiedRelative(false), 2500);
	};

	const handlePrintHandover = async () => {
		const html = generateEmergencyPrintHtml(incidentInput);
		await triggerEmergencyActPrint(html, 'Памятка для бригады скорой помощи');
	};

	const handlePrintWallMemo = async () => {
		const html = generateEmergencyWallMemoHtml({
			clinicName: resolvedClinicName,
			clinicAddress: resolvedClinicAddress,
			clinicPhone: resolvedClinicPhone,
			cabinetNumber: cabinetDraft,
			entranceNumber: entranceDraft,
			floorNumber: floorDraft,
			intercomCode: intercomDraft,
		});
		await triggerEmergencyActPrint(html, 'Памятка А4 на стену — Экстренная помощь');
	};

	const handleWriteoffAntishockKit = async () => {
		if (isWritingOffKit) return;
		setWriteoffError(null);
		setIsWritingOffKit(true);
		try {
			const completedTitles = incidentInput.completedSteps.map((s) => s.stepTitleRu);
			const notesParts = [
				`Сценарий: ${activeScenario.nameRu}`,
				completedTitles.length > 0 ? `Отмечено: ${completedTitles.join('; ')}` : '',
				notesText.trim() ? `Примечание: ${notesText.trim()}` : '',
			].filter(Boolean);
			await writeoffEmergencyAntishockKitApi({
				scenarioId: activeScenarioId,
				notes: notesParts.join('. '),
				...(visitId !== undefined ? { visitId } : {}),
			});
			setIsKitWrittenOff(true);
			showToast('Укладка «Антишок» списана со склада', 'success');
		} catch (err: unknown) {
			clientLogger.warn('[EmergencyRescueModal] Antishock kit writeoff failed', err);
			setIsKitWrittenOff(false);
			const message =
				err instanceof Error && err.message.trim()
					? err.message.trim()
					: 'Не удалось списать укладку «Антишок». Проверьте связь и повторите попытку.';
			setWriteoffError(message);
			showToast(message, 'error');
		} finally {
			setIsWritingOffKit(false);
		}
	};

	const handleApplyToDiary = () => {
		if (!onApplyToDiary) return;
		onApplyToDiary(generateEmergencyIncidentAct(incidentInput));
		handleClose();
	};

	if (!isOpen) return null;

	return (
		<ResponsiveModalSurface
			open={isOpen}
			onClose={handleClose}
			title="Экстренная помощь"
			size="xl"
			mobilePresentation="fullscreen-sheet"
			opaqueBackdrop
			testId="emergency-rescue-modal"
			headerActions={
				<div className="flex items-center gap-2">
					<a
						href="tel:103"
						data-testid="emergency-call-112-header-btn"
						className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--bad-fg)]/35 bg-[var(--bad-bg)] px-3.5 h-9 max-md:min-h-[44px] max-md:h-11 max-md:px-4 text-sm font-semibold text-[var(--bad-fg)] no-underline shrink-0"
						title="Позвонить в скорую помощь 103 или 112"
					>
						<PhoneCall className="w-4 h-4 shrink-0" aria-hidden="true" />
						<span>103 / 112</span>
					</a>
					<DenteButton
						type="button"
						variant="ghost"
						size="sm"
						data-testid="emergency-print-wall-memo-btn"
						onClick={() => void handlePrintWallMemo()}
						leftIcon={<Printer className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />}
					>
						А4 на стену
					</DenteButton>
				</div>
			}
			footer={
				<div className="flex flex-col gap-2 w-full bg-[var(--paper-soft)] opacity-100 relative z-10">
					{writeoffError ? (
						<div
							role="alert"
							data-testid="emergency-writeoff-error"
							className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[var(--bad-fg)]/40 bg-[var(--bad-bg)] px-3 py-2 text-xs text-[var(--bad-fg)]"
						>
							<span className="min-w-0 break-words">{writeoffError}</span>
							<DenteButton
								type="button"
								variant="secondary"
								size="sm"
								onClick={() => void handleWriteoffAntishockKit()}
								leftIcon={<RotateCcw className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />}
							>
								Повторить
							</DenteButton>
						</div>
					) : null}
					<div className="grid grid-cols-[1.12fr_0.88fr] sm:flex sm:flex-row sm:items-center sm:justify-end gap-2 w-full">
						{onApplyToDiary ? (
							<DenteButton
								type="button"
								variant="ghost"
								size="md"
								data-testid="emergency-apply-diary-btn"
								onClick={handleApplyToDiary}
								className="col-span-2 sm:col-span-1"
								leftIcon={<FileText className="w-4 h-4 shrink-0" aria-hidden="true" />}
							>
								Вставить в медкарту
							</DenteButton>
						) : null}
						<DenteButton
							type="button"
							variant="secondary"
							size="md"
							loading={isWritingOffKit}
							clinicalAutonomy
							data-testid="emergency-writeoff-kit-btn"
							onClick={() => void handleWriteoffAntishockKit()}
							className="max-sm:px-2.5 max-sm:text-[13px] max-sm:gap-1.5"
							leftIcon={
								isKitWrittenOff ? (
									<Check className="w-4 h-4 shrink-0" aria-hidden="true" />
								) : (
									<PackageCheck className="w-4 h-4 shrink-0" aria-hidden="true" />
								)
							}
						>
							{isWritingOffKit ? 'Списываем' : isKitWrittenOff ? 'Укладка списана' : 'Списать укладку'}
						</DenteButton>
						<DenteButton
							type="button"
							variant="secondary"
							size="md"
							clinicalAutonomy
							data-testid="emergency-print-act-btn"
							onClick={() => void handlePrintHandover()}
							className="max-sm:px-2.5 max-sm:text-[13px] max-sm:gap-1.5"
							leftIcon={<Printer className="w-4 h-4 shrink-0" aria-hidden="true" />}
						>
							<span className="max-sm:hidden">Печать бланка скорой</span>
							<span className="sm:hidden">Бланк скорой</span>
						</DenteButton>
						<DenteButton
							type="button"
							variant="primary"
							size="md"
							clinicalAutonomy
							data-testid="emergency-copy-cheatsheet-btn"
							onClick={() => void handleCopyCheatSheet()}
							className="col-span-2 sm:col-span-1"
							leftIcon={
								isCopiedCheatSheet ? (
									<Check className="w-4 h-4 shrink-0" aria-hidden="true" />
								) : (
									<Copy className="w-4 h-4 shrink-0" aria-hidden="true" />
								)
							}
						>
							{isCopiedCheatSheet ? 'Скопировано для 112' : 'Скопировать для 112'}
						</DenteButton>
					</div>
				</div>
			}
		>
			<div className="space-y-2 bg-[var(--paper)]">
				{/* Mobile (<640px): single compact selector exposing all 8 scenarios with 0 horizontal clipping */}
				<div className="sm:hidden">
					<DenteSelect
						options={scenarioOptions}
						value={activeScenarioId}
						onChange={(val) => {
							const matched = EMERGENCY_SCENARIO_LIST.find((s) => s.id === val);
							if (matched) setActiveScenarioId(matched.id);
						}}
						ariaLabel="Сценарий неотложной помощи"
						testId="emergency-scenario-select-mobile"
					/>
				</div>

				{/* Desktop / Tablet (>=640px): all 8 scenario chips visible without scrolling */}
				<div
					role="radiogroup"
					aria-label="Сценарий неотложной помощи"
					className="hidden sm:flex sm:flex-wrap gap-1.5"
				>
					{EMERGENCY_SCENARIO_LIST.map((scenario) => {
						const isActive = scenario.id === activeScenarioId;
						return (
							<DenteButton
								key={scenario.id}
								type="button"
								variant="secondary"
								size="sm"
								role="radio"
								aria-checked={isActive}
								data-testid={`emergency-scenario-${scenario.id}`}
								onClick={() => setActiveScenarioId(scenario.id)}
								className={`shrink-0 ${
									isActive
										? 'border-[var(--primary)] bg-[var(--teal-surface)] text-[var(--ink)] font-semibold'
										: 'bg-[var(--paper-soft)] text-[var(--ink-2)] hover:text-[var(--ink)]'
								}`}
							>
								{scenario.shortNameRu}
							</DenteButton>
						);
					})}
				</div>

				<EmergencyBriefingGrid
					clinicAddress={resolvedClinicAddress}
					cabinetNumber={cabinetDraft}
					accessDetails={accessDetails}
					clinicPhone={resolvedClinicPhone}
					doctorFullName={resolvedDoctorFullName}
					patientFullName={resolvedPatientName}
					activeScenario={activeScenario}
				/>

				<div className="grid grid-cols-1 lg:grid-cols-12 gap-2.5 lg:gap-3 items-start">
					<section className="lg:col-span-7 space-y-2 min-w-0">
						<div
							data-testid="emergency-stop-warning"
							className="flex items-start gap-2 rounded-xl border border-[var(--bad-fg)]/35 bg-[var(--bad-bg)] px-3 py-2 text-xs sm:text-sm text-[var(--bad-fg)]"
						>
							<AlertOctagon className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
							<span className="font-semibold shrink-0">Стоп:</span>
							<span className="min-w-0 flex-1 break-words">{activeScenario.stopWarningRu}</span>
						</div>

						<div className="space-y-1.5">
							<div className="flex items-center justify-between gap-2">
								<h3 className="m-0 text-xs sm:text-sm font-semibold text-[var(--ink)]">
									Отметьте фактически выполненные шаги
								</h3>
								<span className="text-xs text-[var(--ink-2)] shrink-0">
									{incidentInput.completedSteps.length} из {activeScenario.actionSteps.length}
								</span>
							</div>
							<div className="divide-y divide-[var(--line)] rounded-xl border border-[var(--line)] bg-[var(--paper-soft)] overflow-hidden">
								{activeScenario.actionSteps.map((step) => {
									const timestamp = checkedSteps[step.id];
									const isChecked = timestamp !== undefined;
									return (
										<div key={step.id} className="px-3 py-1">
											<DenteCheckbox
												checked={isChecked}
												onCheckedChange={(next) => handleToggleStep(step.id, next)}
												data-testid={`emergency-step-${step.id}`}
												label={
													<span>
														{step.order}. {step.titleRu}
														{timestamp ? (
															<span className="ml-2 text-xs font-mono text-[var(--ink-2)]">
																{timestamp}
															</span>
														) : null}
													</span>
												}
												description={step.descriptionRu}
											/>
										</div>
									);
								})}
							</div>
							<p className="m-0 text-xs text-[var(--ink-2)] leading-snug">
								{activeScenario.callWhenRu}
							</p>
						</div>
					</section>

					<section className="lg:col-span-5 space-y-2 min-w-0">
						<details
							open={isVitalsSectionOpen}
							onToggle={(e) => setIsVitalsSectionOpen(e.currentTarget.open)}
							data-testid="emergency-vitals-details"
							className="rounded-xl border border-[var(--line)] bg-[var(--paper-soft)]"
						>
							<summary className="flex items-center justify-between gap-2 px-3 py-2 min-h-[44px] lg:min-h-0 cursor-pointer list-none select-none text-sm font-semibold text-[var(--ink)]">
								<span>Фактические замеры и ориентиры</span>
								<ChevronDown
									className={`w-4 h-4 shrink-0 text-[var(--ink-2)] transition-transform ${
										isVitalsSectionOpen ? 'rotate-180' : ''
									}`}
									aria-hidden="true"
								/>
							</summary>
							<div className="px-3 pb-2 pt-1 space-y-1.5 border-t border-[var(--line)]">
								<div className="grid grid-cols-2 gap-1.5">
									<DenteInput
										label="Время начала"
										placeholder="14:20"
										value={eventTimeText}
										onChange={(e) => setEventTimeText(e.target.value)}
										data-testid="emergency-input-time"
									/>
									<DenteInput
										label="Давление"
										placeholder="110/70"
										value={bpText}
										onChange={(e) => setBpText(e.target.value)}
										data-testid="emergency-input-bp"
									/>
									<DenteInput
										label="Пульс (уд/мин)"
										placeholder="90"
										value={hrText}
										onChange={(e) => setHrText(e.target.value)}
										data-testid="emergency-input-hr"
									/>
									<DenteInput
										label="SpO2 (%)"
										placeholder="98"
										value={spo2Text}
										onChange={(e) => setSpo2Text(e.target.value)}
										data-testid="emergency-input-spo2"
									/>
									<DenteInput
										label="Кабинет"
										placeholder="2"
										value={cabinetDraft}
										onChange={(e) => setCabinetDraft(e.target.value)}
										data-testid="emergency-input-cabinet"
									/>
									<DenteInput
										label="Вход / подъезд"
										placeholder="1"
										value={entranceDraft}
										onChange={(e) => setEntranceDraft(e.target.value)}
									/>
									<DenteInput
										label="Этаж"
										placeholder="2"
										value={floorDraft}
										onChange={(e) => setFloorDraft(e.target.value)}
									/>
									<DenteInput
										label="Домофон / код"
										placeholder="45#"
										value={intercomDraft}
										onChange={(e) => setIntercomDraft(e.target.value)}
									/>
								</div>
								<DenteInput
									label="Сознание"
									placeholder="ясное / заторможен / без сознания"
									value={consciousnessText}
									onChange={(e) => setConsciousnessText(e.target.value)}
								/>
								<DenteTextarea
									label="Примечание и реально введённые препараты"
									placeholder="Запишите только то, что реально введено и в какое время"
									rows={2}
									value={notesText}
									onChange={(e) => setNotesText(e.target.value)}
									data-testid="emergency-input-notes"
								/>
							</div>
						</details>

						<details
							ref={previewDetailsRef}
							open={isPreviewSectionOpen}
							onToggle={(e) => {
								const nextOpen = e.currentTarget.open;
								setIsPreviewSectionOpen(nextOpen);
								if (nextOpen && typeof requestAnimationFrame === 'function') {
									requestAnimationFrame(() => {
										scrollElementIntoLocalContainer(previewDetailsRef.current, {
											block: 'end',
											behavior: 'auto',
										});
									});
								}
							}}
							data-testid="emergency-preview-details"
							className="rounded-xl border border-[var(--line)] bg-[var(--paper-soft)]"
						>
							<summary className="flex items-center justify-between gap-2 px-3 py-2 min-h-[44px] lg:min-h-0 cursor-pointer list-none select-none text-sm font-semibold text-[var(--ink)]">
								<span>Показать текст для 112 и родственников</span>
								<ChevronDown
									className={`w-4 h-4 shrink-0 text-[var(--ink-2)] transition-transform ${
										isPreviewSectionOpen ? 'rotate-180' : ''
									}`}
									aria-hidden="true"
								/>
							</summary>
							<div className="px-3 pb-2.5 pt-2 space-y-2 border-t border-[var(--line)]">
								<DenteTextarea
									readOnly
									rows={4}
									value={cheatSheetText}
									aria-label="Текст для диспетчера скорой помощи"
									data-testid="emergency-cheatsheet-preview"
									className="font-mono text-xs leading-relaxed"
								/>
								<div className="flex justify-end">
									<DenteButton
										type="button"
										variant="ghost"
										size="sm"
										data-testid="emergency-copy-relative-notice-btn"
										onClick={() => void handleCopyRelativeNotice()}
										leftIcon={
											isCopiedRelative ? (
												<Check className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
											) : (
												<Send className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
											)
										}
									>
										{isCopiedRelative ? 'Скопировано' : 'Скопировать для родственников'}
									</DenteButton>
								</div>
							</div>
						</details>
					</section>
				</div>
			</div>
		</ResponsiveModalSurface>
	);
}
