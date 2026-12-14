/**
 * @file CopilotSettingsModal.tsx
 * @description Dedicated AI & Copilot settings modal: 6 logical clinical categories
 * (Intelligence & Model, Trust & Autonomy, Doctor Persona, Voice & Privacy, Long-term Memory, Capabilities Matrix),
 * Auto device detection, and Clinical Ergonomics (Mandate 8b <= 350 lines).
 */

import React, { useState } from "react";
import { ArrowLeft, HardDrive, Mic, Sliders } from "lucide-react";
import {
	useCopilotStore,
	type AiSpeedMode,
	type AiTrustLevel,
	type ClinicalSpecialization,
	type DiaryTemplate,
	type SpeechEngine,
	type WebSpeechSensitivity,
} from "../../store/copilotStore";
import { showToast } from "../GlobalToast";
import { CopilotSettingsIntelligenceTab } from "./settings/CopilotSettingsIntelligenceTab";
import { CopilotSettingsTrustTab } from "./settings/CopilotSettingsTrustTab";
import { CopilotSettingsPersonaTab } from "./settings/CopilotSettingsPersonaTab";
import { CopilotSettingsVoicePrivacyTab } from "./settings/CopilotSettingsVoicePrivacyTab";
import { DenteButton, DenteInput, DenteSegmented, ResponsiveModalSurface } from "../ui/index.js";

export interface CopilotSettingsModalProps {
	isOpen: boolean;
	embedded?: boolean | undefined;
	onClose: () => void;
	onOpenMemoryTab?: () => void;
}

export type SettingsTab = "style" | "voice" | "radiology";

export function CopilotSettingsModal({ isOpen, embedded = false, onClose }: CopilotSettingsModalProps) {
	const settings = useCopilotStore((s) => s.settings);
	const updateSettings = useCopilotStore((s) => s.updateSettings);

	const [activeTab, setActiveTab] = useState<SettingsTab>("style");
	const [trustLevel, setTrustLevelState] = useState<AiTrustLevel>(settings.trustLevel);
	const [speedMode, setSpeedModeState] = useState<AiSpeedMode>(settings.speedMode);
	const [showThinkingProcess, setShowThinkingState] = useState<boolean>(settings.showThinkingProcess);
	const [showTypingAnimation, setShowTypingAnimation] = useState<boolean>(settings.showTypingAnimation ?? true);
	const [clinicalSpecialization, setSpecState] = useState<ClinicalSpecialization>(settings.clinicalSpecialization);
	const [diaryTemplate, setDiaryTemplateState] = useState<DiaryTemplate>(settings.diaryTemplate);
	const [customDoctorInstructions, setCustomDoctorInstructions] = useState<string>(settings.customDoctorInstructions || "");
	const [granularPermissions, setGranularPermissions] = useState(settings.granularPermissions || {
		autoApproveFileReads: true,
		autoApproveFileWrites: false,
		autoApproveClinicalMutations: true,
		autoApproveFinancialDrafts: true,
		autoApproveExternalSoftware: false,
	});

	const [speechEngine, setSpeechEngine] = useState<SpeechEngine>(settings.speechEngine || "gemini_live");
	const [autoSaveDrafts, setAutoSaveDrafts] = useState<boolean>(settings.autoSaveDrafts);
	const [webSpeechSensitivity, setSpeechSensitivity] = useState<WebSpeechSensitivity>(settings.webSpeechSensitivity || "normal");
	const [maskPhiData, setMaskPhiData] = useState<boolean>(settings.maskPhiData ?? true);
	const [autoMicOnAppointmentOpen, setAutoMic] = useState<boolean>(settings.autoMicOnAppointmentOpen ?? false);
	const [globalDictationHotkey, setGlobalHotkey] = useState<string>(settings.globalDictationHotkey || "F9");
	const [localDropzonePath, setLocalDropzonePath] = useState<string>(settings.localDropzonePath || "C:\\Radiology\\Export");

	React.useEffect(() => {
		if (!isOpen) return;
		setTrustLevelState(settings.trustLevel);
		setSpeedModeState(settings.speedMode);
		setShowThinkingState(settings.showThinkingProcess);
		setShowTypingAnimation(settings.showTypingAnimation ?? true);
		setSpecState(settings.clinicalSpecialization);
		setDiaryTemplateState(settings.diaryTemplate);
		setCustomDoctorInstructions(settings.customDoctorInstructions || "");
		setGranularPermissions(settings.granularPermissions || {
			autoApproveFileReads: true,
			autoApproveFileWrites: false,
			autoApproveClinicalMutations: true,
			autoApproveFinancialDrafts: true,
			autoApproveExternalSoftware: false,
		});
		setSpeechEngine(settings.speechEngine || "gemini_live");
		setAutoSaveDrafts(settings.autoSaveDrafts);
		setSpeechSensitivity(settings.webSpeechSensitivity || "normal");
		setMaskPhiData(settings.maskPhiData ?? true);
		setAutoMic(settings.autoMicOnAppointmentOpen ?? false);
		setGlobalHotkey(settings.globalDictationHotkey || "F9");
		setLocalDropzonePath(settings.localDropzonePath || "C:\\Radiology\\Export");
	}, [isOpen, settings]);

	React.useEffect(() => {
		if (!isOpen || !embedded) return;
		const onKeyDown = (e: KeyboardEvent) => {
			if (e.key === "Escape") onClose();
		};
		window.addEventListener("keydown", onKeyDown);
		return () => window.removeEventListener("keydown", onKeyDown);
	}, [isOpen, embedded, onClose]);

	if (!isOpen) return null;

	const handleSave = () => {
		updateSettings({
			trustLevel,
			speedMode,
			showThinkingProcess,
			showTypingAnimation,
			clinicalSpecialization,
			diaryTemplate,
			customDoctorInstructions,
			granularPermissions,
			speechEngine,
			autoSaveDrafts,
			webSpeechSensitivity,
			maskPhiData,
			globalDictationHotkey,
			localDropzonePath,
			gloveModeTouchTarget: settings.gloveModeTouchTarget ?? true,
			screenWakeLock: settings.screenWakeLock ?? true,
			hapticFeedbackEnabled: settings.hapticFeedbackEnabled ?? true,
			autoMicOnAppointmentOpen,
		});
		showToast("Настройки ассистента сохранены", "success");
		onClose();
	};

	const tabControl = (
		<DenteSegmented<SettingsTab>
			value={activeTab}
			onChange={setActiveTab}
			fullWidth
			mobileLayout="grid2"
			ariaLabel="Разделы настроек ассистента"
			options={[
				{ value: "style", label: "Стиль и ответы", icon: <Sliders size={13} className="shrink-0" /> },
				{ value: "voice", label: "Голос и микрофон", icon: <Mic size={13} className="shrink-0" /> },
				{ value: "radiology", label: "Папка КЛКТ на ПК", icon: <HardDrive size={13} className="shrink-0" /> },
			]}
		/>
	);

	const tabBody = (
		<div className="space-y-4 text-xs">
			{activeTab === "style" && (
				<>
					<CopilotSettingsPersonaTab
						clinicalSpecialization={clinicalSpecialization}
						setClinicalSpecialization={setSpecState}
						diaryTemplate={diaryTemplate}
						setDiaryTemplate={setDiaryTemplateState}
						customInstructions={customDoctorInstructions}
						setCustomInstructions={setCustomDoctorInstructions}
					/>
					<CopilotSettingsIntelligenceTab
						speedMode={speedMode}
						setSpeedMode={setSpeedModeState}
						showThinkingProcess={showThinkingProcess}
						setShowThinkingProcess={setShowThinkingState}
						showTypingAnimation={showTypingAnimation}
						setShowTypingAnimation={setShowTypingAnimation}
					/>
					<CopilotSettingsTrustTab
						trustLevel={trustLevel}
						setTrustLevel={setTrustLevelState}
						granularPermissions={granularPermissions}
						setGranularPermissions={setGranularPermissions}
					/>
				</>
			)}
			{activeTab === "voice" && (
				<CopilotSettingsVoicePrivacyTab
					speechEngine={speechEngine}
					setSpeechEngine={setSpeechEngine}
					webSpeechSensitivity={webSpeechSensitivity}
					setSpeechSensitivity={setSpeechSensitivity}
					autoSaveDrafts={autoSaveDrafts}
					setAutoSaveDrafts={setAutoSaveDrafts}
					maskPhiData={maskPhiData}
					setMaskPhiData={setMaskPhiData}
					autoMicOnAppointmentOpen={autoMicOnAppointmentOpen}
					setAutoMic={setAutoMic}
					globalDictationHotkey={globalDictationHotkey}
					setGlobalHotkey={setGlobalHotkey}
				/>
			)}
			{activeTab === "radiology" && (
				<section className="p-3.5 rounded-xl border border-[var(--line)] bg-[var(--paper-soft)] space-y-2.5" data-testid="copilot-settings-radiology-tab">
					<div className="flex items-start gap-2.5">
						<HardDrive size={16} className="text-[var(--primary)] shrink-0 mt-0.5" />
						<div className="min-w-0">
							<div className="font-bold text-[var(--ink)]">Папка снимков и КЛКТ на компьютере</div>
							<p className="text-xs text-[var(--muted)] m-0 mt-0.5 leading-relaxed">
								Укажите папку, куда томограф или визиограф сохраняет исследования в приложении для ПК. В веб-версии снимки загружаются вручную.
							</p>
						</div>
					</div>
					<DenteInput
						type="text"
						value={localDropzonePath}
						onChange={(e) => setLocalDropzonePath(e.target.value)}
						placeholder="C:\Radiology\Export"
						data-testid="copilot-dropzone-path-input"
						aria-label="Путь к папке снимков и КЛКТ"
						className="font-mono text-xs"
					/>
					<div className="flex flex-wrap items-center gap-2 pt-0.5 text-xs text-[var(--muted)]">
						<span>Быстрые пути:</span>
						<DenteButton variant="secondary" size="sm" onClick={() => setLocalDropzonePath("C:\\Radiology\\Export")}>
							C:\Radiology\Export
						</DenteButton>
						<DenteButton variant="secondary" size="sm" onClick={() => setLocalDropzonePath("C:\\Planmeca\\Romexis\\Export")}>
							Romexis
						</DenteButton>
						<DenteButton variant="secondary" size="sm" onClick={() => setLocalDropzonePath("C:\\Vatech\\Ez3D\\Export")}>
							Ez3D
						</DenteButton>
					</div>
				</section>
			)}
		</div>
	);

	if (embedded) {
		return (
			<div
				className="flex-1 min-h-0 w-full flex flex-col bg-[var(--paper)] text-[var(--ink)] overflow-hidden"
				data-testid="copilot-settings-modal"
			>
				<header className="px-4 sm:px-5 py-2.5 border-b border-[var(--line)] flex items-center justify-between gap-2 shrink-0">
					<div className="flex items-center gap-2 min-w-0">
						<DenteButton
							type="button"
							variant="secondary"
							size="md"
							onClick={onClose}
							aria-label="Назад к диалогу"
							className="copilot-back-btn max-md:[&.dente-ui-btn]:min-h-[46px] max-md:[&.dente-ui-btn]:h-[46px] max-md:[&.dente-ui-btn]:px-4"
							leftIcon={<ArrowLeft size={15} />}
						>
							Назад
						</DenteButton>
						<h3 className="text-sm font-bold text-[var(--ink)] truncate m-0">Настройки ассистента</h3>
					</div>
				</header>

				<div className="px-3 sm:px-4 py-2 border-b border-[var(--line)] bg-[var(--paper)] shrink-0">
					{tabControl}
				</div>

				<div className="flex-1 overflow-y-auto p-3.5 sm:p-5">{tabBody}</div>

				<footer className="px-5 py-3 max-md:pb-[calc(12px+env(safe-area-inset-bottom,0px))] border-t border-[var(--line)] bg-[var(--paper)] flex items-center justify-end gap-2 shrink-0">
					<DenteButton type="button" variant="secondary" size="md" onClick={onClose}>
						Отмена
					</DenteButton>
					<DenteButton type="button" variant="primary" size="md" onClick={handleSave}>
						Сохранить настройки
					</DenteButton>
				</footer>
			</div>
		);
	}

	return (
		<ResponsiveModalSurface
			open={isOpen}
			onClose={onClose}
			title="Настройки ассистента"
			subtitle="Стиль работы, диктовка и папка снимков на ПК"
			size="lg"
			cancelLabel="Отмена"
			primaryAction={{
				label: "Сохранить настройки",
				onClick: handleSave,
				variant: "primary",
			}}
			testId="copilot-settings-modal"
		>
			<div className="space-y-4">
				{tabControl}
				{tabBody}
			</div>
		</ResponsiveModalSurface>
	);
}
