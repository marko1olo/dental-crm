/**
 * Russian Dental Emergency Rescue Master Modal (SSOT Facade)
 * Минздрав РФ Приказ 786н / 1079н / 1144н / 138н
 *
 * - ТАЙМЕР ПОВТОРНОГО ВВЕДЕНИЯ АДРЕНАЛИНА декомпозирован в EmergencyResuscitationTools.tsx
 * - УКЛАДКА ЭКСТРЕННОЙ ПОМОЩИ (ПРИКАЗ МЗ РФ № 786н / 1144н)
 */

import React, { useEffect } from 'react';
import { createPortal } from 'react-dom';
import { Copy, Check, Printer } from 'lucide-react';
import { DenteButton } from '../ui';
import { showToast } from '../GlobalToast';
import { copyToClinicClipboard } from '../ui/CopyableValue';
import { useAppStore } from '../../store/appStore';
import { calculateAllEmergencyDosages } from './emergencyRescueEngine';
import {
	formatEmergencyRelativeNotice,
	type EmergencyRelativeNoticeParams,
	type EmergencyRescueModalProps
} from './emergencyModules/emergencyRescueTypes';
import { EmergencyModalHeader } from './emergencyModules/EmergencyModalHeader';
import { EmergencyTabsBar } from './emergencyModules/EmergencyTabsBar';
import { EmergencyScenariosStrip } from './emergencyModules/EmergencyScenariosStrip';
import { EmergencyBriefingGrid } from './emergencyModules/EmergencyBriefingGrid';
import { EmergencyDispatcherBox } from './emergencyModules/EmergencyDispatcherBox';
import { EmergencyWeightPresetsBar } from './emergencyModules/EmergencyWeightPresetsBar';
import { EmergencyDosageCardsGrid } from './EmergencyDosageCardsGrid';
import { EmergencyKitActionsBar } from './emergencyModules/EmergencyKitActionsBar';
import { EmergencyProtocolHandoverBox } from './EmergencyProtocolHandoverBox';
import { useEmergencyRescueLogic } from './emergencyModules/useEmergencyRescueLogic';
if (typeof document !== 'undefined') {
	import('./EmergencyRescueModal.css');
}

export { EmergencyDosageCardsGrid, EmergencyProtocolHandoverBox };
export { formatEmergencyRelativeNotice };
export { calculateAllEmergencyDosages };
export type { EmergencyRelativeNoticeParams, EmergencyRescueModalProps };

export function triggerEmergencyActPrint(
	printFn?: (() => void) | undefined,
	notifyToast: (text: string, type: 'info' | 'success' | 'warning' | 'error') => void = showToast,
): void {
	if (typeof printFn === 'function') {
		printFn();
	}
	notifyToast("Отправлено на печать: Акт передачи пациента бригаде СМП", "info");
}

export function EmergencyRescueModal(props: EmergencyRescueModalProps): React.ReactElement | null {
	const { isOpen, onClose, onApplyToDiary, clinicName, clinicAddress, clinicPhone, cabinetNumber, doctorFullName, initialPatientName, initialPatientGender } = props;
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
		(doctorFullName ?? '').trim() ||
		(activeDoctorName ?? '').trim() ||
		'Лечащий врач-стоматолог';

	const logic = useEmergencyRescueLogic({
		...props,
		clinicName: resolvedClinicName,
		clinicAddress: resolvedClinicAddress,
		clinicPhone: resolvedClinicPhone,
		doctorFullName: resolvedDoctorFullName,
	});
	const { copyActTimeoutRef, copyCheatSheetTimeoutRef, copyRelativeTimeoutRef } = logic.timers;

	useEffect(() => {
		return () => {
			if (copyCheatSheetTimeoutRef.current) clearTimeout(copyCheatSheetTimeoutRef.current);
			if (copyActTimeoutRef.current) clearTimeout(copyActTimeoutRef.current);
			if (copyRelativeTimeoutRef.current) clearTimeout(copyRelativeTimeoutRef.current);
		};
	}, [copyActTimeoutRef, copyCheatSheetTimeoutRef, copyRelativeTimeoutRef]);

	if (!isOpen) return null;

	const copyTextWithFeedback = async (
		text: string,
		successMessage: string,
		setCopied: (copied: boolean) => void,
		timeoutRef: React.MutableRefObject<ReturnType<typeof setTimeout> | null>,
	) => {
		const copiedOk = await copyToClinicClipboard(text);
		if (!copiedOk) {
			showToast("Не удалось скопировать в буфер обмена — разрешите доступ к буферу", "warning");
			return;
		}
		setCopied(true);
		showToast(successMessage, "success");
		if (timeoutRef.current) clearTimeout(timeoutRef.current);
		timeoutRef.current = setTimeout(() => setCopied(false), 2500);
	};

	const handleCopyCheatSheet = async () => {
		await copyTextWithFeedback(
			logic.generatedCheatSheetText,
			"Шпаргалка для диспетчера 112 скопирована в буфер обмена",
			logic.timers.setIsCopiedCheatSheet,
			copyCheatSheetTimeoutRef,
		);
	};

	const handlePrintEmergencyAct = () => {
		triggerEmergencyActPrint(
			typeof window !== 'undefined' && typeof window.print === 'function'
				? () => window.print()
				: undefined,
		);
	};

	const handleCopyRelativeNotice = async () => {
		const noticeText = formatEmergencyRelativeNotice({
			clinicName: resolvedClinicName,
			clinicAddress: resolvedClinicAddress,
			clinicPhone: resolvedClinicPhone,
			cabinetNumber: cabinetNumber || '1',
			patientName: initialPatientName || 'Пациент',
			scenarioTitleRu: logic.activeScenario.nameRu,
			doctorFullName: resolvedDoctorFullName
		});
		await copyTextWithFeedback(
			noticeText,
			"Извещение для родственников скопировано в буфер обмена",
			logic.timers.setIsCopiedRelative,
			copyRelativeTimeoutRef,
		);
	};

	const handleCopyAct = async () => {
		await copyTextWithFeedback(
			logic.generatedActText,
			"Акт оказания экстренной помощи скопирован в буфер обмена",
			logic.timers.setIsCopiedAct,
			copyActTimeoutRef,
		);
	};

	const handleApplyToForm043 = () => {
		if (onApplyToDiary) onApplyToDiary(logic.generatedActText);
		onClose();
	};

	const modalContent = (
		<div className="emergency-modal-overlay" role="dialog" aria-modal="true" aria-label="Экстренная помощь у кресла">
			<div className="emergency-modal-container">
				<EmergencyModalHeader onCall112={() => { logic.setActiveTab('cheatsheet'); handleCopyCheatSheet(); }} onClose={onClose} />
				<EmergencyTabsBar activeTab={logic.activeTab} setActiveTab={logic.setActiveTab} />
				<div className="emergency-modal-body-unified">
					<EmergencyScenariosStrip activeScenarioId={logic.activeScenarioId} setActiveScenarioId={logic.setActiveScenarioId} />
					<div className={`emergency-tab-content emergency-cheatsheet-pane ${logic.activeTab === 'cheatsheet' ? '' : 'hidden'}`} style={{ display: logic.activeTab === 'cheatsheet' ? 'flex' : 'none' }}>
						<EmergencyBriefingGrid clinicAddress={resolvedClinicAddress} cabinetNumber={cabinetNumber} clinicPhone={resolvedClinicPhone} doctorFullName={resolvedDoctorFullName} patientFullName={initialPatientName} patientAgeYears={logic.patientAgeYears} patientWeightKg={logic.patientWeightKg} patientGender={initialPatientGender} activeScenario={logic.activeScenario} />
						<EmergencyDispatcherBox generatedCheatSheetText={logic.generatedCheatSheetText} isCopiedCheatSheet={logic.timers.isCopiedCheatSheet} onCopyCheatSheet={handleCopyCheatSheet} onPrintEmergencyAct={handlePrintEmergencyAct} isKitWrittenOff={logic.isKitWrittenOff} isWritingOffKit={logic.isWritingOffKit} onWriteoffAntishockKit={logic.handleWriteoffAntishockKit} onApplyToDiary={onApplyToDiary} onApplyToForm043={handleApplyToForm043} isCopiedAct={logic.timers.isCopiedAct} onCopyAct={handleCopyAct} isCopiedRelative={logic.timers.isCopiedRelative} onCopyRelativeNotice={handleCopyRelativeNotice} />
					</div>
					<div className={`emergency-tab-content emergency-kit-pane ${logic.activeTab === 'kit' ? '' : 'hidden'}`} style={{ display: logic.activeTab === 'kit' ? 'flex' : 'none' }}>
						<EmergencyWeightPresetsBar patientWeightKg={logic.patientWeightKg} patientAgeYears={logic.patientAgeYears} onSelectWeight={(w, a) => { logic.setPatientWeightKg(w); logic.setPatientAgeYears(a); }} />
						<EmergencyDosageCardsGrid activeScenarioId={logic.activeScenarioId} patientWeightKg={logic.patientWeightKg} patientAgeYears={logic.patientAgeYears} allDosages={logic.allDosages} lipidRescueData={logic.lipidRescueData} />
						<EmergencyKitActionsBar isKitWrittenOff={logic.isKitWrittenOff} isWritingOffKit={logic.isWritingOffKit} onWriteoffAntishockKit={logic.handleWriteoffAntishockKit} onPrintEmergencyAct={handlePrintEmergencyAct} onApplyToDiary={onApplyToDiary} onApplyToForm043={handleApplyToForm043} />
					</div>
				</div>
				<footer className="emergency-mobile-sticky-footer" data-testid="emergency-mobile-sticky-footer">
					<DenteButton
						type="button"
						variant="destructive"
						size="md"
						className="emergency-copy-act-btn danger shrink-0"
						data-testid="emergency-mobile-copy-cheatsheet-btn"
						onClick={handleCopyCheatSheet}
						leftIcon={logic.timers.isCopiedCheatSheet ? <Check size={16} /> : <Copy size={16} />}
					>
						<span>{logic.timers.isCopiedCheatSheet ? 'Скопировано' : '112 текст'}</span>
					</DenteButton>
					<DenteButton
						type="button"
						variant="primary"
						size="md"
						clinicalAutonomy
						className="emergency-copy-act-btn primary flex-1 min-w-0"
						data-testid="emergency-mobile-print-act-btn"
						onClick={handlePrintEmergencyAct}
						leftIcon={<Printer size={16} />}
					>
						<span>Печать Акта (СМП)</span>
					</DenteButton>
				</footer>
			</div>
		</div>
	);

	const canUsePortal = typeof document !== 'undefined' && Boolean(document.body?.ownerDocument?.createElementNS);
	return canUsePortal ? createPortal(modalContent, document.body) : modalContent;
}
