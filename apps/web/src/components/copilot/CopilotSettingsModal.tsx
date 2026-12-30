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
import { CopilotSettingsVoicePrivacyTab, type VoiceGatewayUiStatus } from "./settings/CopilotSettingsVoicePrivacyTab";
import { unwrapApiEnvelope } from "../../lib/apiResponseHandler";
import { denteClinicalReadHeaders, hasClinicalAuthToken } from "../../lib/denteRequestHeaders";
import { clientLogger } from "../../services/logging/clientLogger";
import { DenteButton, DenteInput, DenteSegmented, DenteSelect, ResponsiveModalSurface } from "../ui/index.js";
import { OVERLAY_PRIORITY, useOverlayEscapeStack } from "../../hooks/useOverlayEscapeStack";

export interface CopilotSettingsModalProps {
	isOpen: boolean;
	embedded?: boolean | undefined;
	initialTab?: SettingsTab | undefined;
	onClose: () => void;
	onOpenMemoryTab?: () => void;
}

export type SettingsTab = "style" | "voice" | "radiology";

export function CopilotSettingsModal({ isOpen, embedded = false, initialTab = "style", onClose }: CopilotSettingsModalProps) {
	const settings = useCopilotStore((s) => s.settings);
	const updateSettings = useCopilotStore((s) => s.updateSettings);

	const [activeTab, setActiveTab] = useState<SettingsTab>(initialTab);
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
	const [maskPhiData, setMaskPhiData] = useState<boolean>(settings.maskPhiData ?? false);
	const [autoMicOnAppointmentOpen, setAutoMic] = useState<boolean>(settings.autoMicOnAppointmentOpen ?? false);
	const [ttsAutoSpeak, setTtsAutoSpeak] = useState<boolean>(settings.ttsAutoSpeak ?? false);
	const [globalDictationHotkey, setGlobalHotkey] = useState<string>(settings.globalDictationHotkey || "F9");
	const [localDropzonePath, setLocalDropzonePath] = useState<string>(settings.localDropzonePath || "C:\\Radiology\\Export");
	const [voiceGatewayStatus, setVoiceGatewayStatus] = useState<VoiceGatewayUiStatus | undefined>(undefined);

	React.useEffect(() => {
		if (!isOpen || typeof window === "undefined") return;
		let controller: AbortController | null = null;
		let checkedToken = "";

		const loadHealth = () => {
			if (!hasClinicalAuthToken()) return;
			const currentToken = denteClinicalReadHeaders().Authorization ?? "authed";
			if (currentToken === checkedToken) return;
			checkedToken = currentToken;
			controller?.abort();
			const activeController = new AbortController();
			controller = activeController;
			setVoiceGatewayStatus("checking");
			void fetch("/api/speech/gateway-health", {
				method: "GET",
				credentials: "include",
				headers: denteClinicalReadHeaders({ Accept: "application/json" }),
				signal: activeController.signal,
			})
				.then(async (res) => {
					if (activeController.signal.aborted) return;
					if (res.status === 429) {
						setVoiceGatewayStatus("rate_limited");
						return;
					}
					if (!res.ok) {
						clientLogger.warn(`[CopilotSettingsModal] Voice gateway health HTTP ${res.status}`);
						setVoiceGatewayStatus("unavailable");
						return;
					}
					const raw: unknown = await res.json();
					const payload = unwrapApiEnvelope(raw);
					const rec = payload !== null && typeof payload === "object" ? payload : null;
					const totalConfiguredKeys =
						rec && "totalConfiguredKeys" in rec && typeof rec.totalConfiguredKeys === "number"
							? rec.totalConfiguredKeys
							: undefined;
					const totalAvailableKeys =
						rec && "totalAvailableKeys" in rec && typeof rec.totalAvailableKeys === "number"
							? rec.totalAvailableKeys
							: undefined;
					const totalCoolingDownKeys =
						rec && "totalCoolingDownKeys" in rec && typeof rec.totalCoolingDownKeys === "number"
							? rec.totalCoolingDownKeys
							: 0;
					const serverTranscriptionEnabled =
						rec && "serverTranscriptionEnabled" in rec && typeof rec.serverTranscriptionEnabled === "boolean"
							? rec.serverTranscriptionEnabled
							: undefined;
					const geminiConfigured =
						rec && "geminiConfigured" in rec ? rec.geminiConfigured : undefined;
					const whisperAvailable =
						rec && "whisperAvailable" in rec ? rec.whisperAvailable : undefined;
					const configured =
						rec && "configured" in rec ? rec.configured : undefined;
					const okFlag =
						rec && "ok" in rec ? rec.ok : undefined;
					const healthy =
						rec && "healthy" in rec ? rec.healthy : undefined;

					if (typeof totalAvailableKeys === "number" && typeof totalConfiguredKeys === "number") {
						if (totalConfiguredKeys === 0 && !serverTranscriptionEnabled) {
							setVoiceGatewayStatus("unconfigured");
						} else if (totalAvailableKeys === 0 && totalCoolingDownKeys > 0) {
							setVoiceGatewayStatus("rate_limited");
						} else if (totalAvailableKeys > 0) {
							setVoiceGatewayStatus("ready");
						} else {
							setVoiceGatewayStatus("unconfigured");
						}
						return;
					}

					const hasCloudVoice =
						geminiConfigured === true ||
						whisperAvailable === true ||
						configured === true ||
						okFlag === true;
					if (geminiConfigured === false && whisperAvailable !== true) {
						setVoiceGatewayStatus("unconfigured");
					} else if (healthy === false || !hasCloudVoice) {
						setVoiceGatewayStatus("unavailable");
					} else {
						setVoiceGatewayStatus("ready");
					}
				})
				.catch((err: unknown) => {
					if (activeController.signal.aborted) return;
					clientLogger.warn("[CopilotSettingsModal] Voice gateway health unavailable:", err);
					setVoiceGatewayStatus("unavailable");
				});
		};

		loadHealth();
		window.addEventListener("dente:auth-updated", loadHealth);
		window.addEventListener("storage", loadHealth);
		return () => {
			controller?.abort();
			window.removeEventListener("dente:auth-updated", loadHealth);
			window.removeEventListener("storage", loadHealth);
		};
	}, [isOpen]);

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
		setMaskPhiData(settings.maskPhiData ?? false);
		setAutoMic(settings.autoMicOnAppointmentOpen ?? false);
		setTtsAutoSpeak(settings.ttsAutoSpeak ?? false);
		setGlobalHotkey(settings.globalDictationHotkey || "F9");
		setLocalDropzonePath(settings.localDropzonePath || "C:\\Radiology\\Export");
	}, [isOpen, settings]);

	useOverlayEscapeStack({
		id: "copilot-settings-embedded",
		isOpen: Boolean(isOpen && embedded),
		priority: OVERLAY_PRIORITY.SUB_OVERLAY,
		onClose,
	});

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
			ttsAutoSpeak,
		});
		showToast("Настройки ассистента сохранены", "success");
		onClose();
	};

	const tabControl = (
		<>
			<div className="hidden sm:block">
				<DenteSegmented<SettingsTab>
					value={activeTab}
					onChange={setActiveTab}
					fullWidth
					ariaLabel="Разделы настроек ассистента"
					options={[
						{ value: "style", label: "Стиль и ответы", icon: <Sliders size={13} className="shrink-0" /> },
						{ value: "voice", label: "Голос и микрофон", icon: <Mic size={13} className="shrink-0" /> },
						{ value: "radiology", label: "Папка КЛКТ на ПК", icon: <HardDrive size={13} className="shrink-0" /> },
					]}
				/>
			</div>
			<div className="sm:hidden">
				<DenteSelect
					ariaLabel="Раздел настроек ассистента"
					testId="copilot-settings-section-select"
					value={activeTab}
					onChange={(val) => {
						if (val === "style" || val === "voice" || val === "radiology") {
							setActiveTab(val);
						}
					}}
					options={[
						{ value: "style", label: "Стиль и ответы" },
						{ value: "voice", label: "Голос и микрофон" },
						{ value: "radiology", label: "Папка КЛКТ на ПК" },
					]}
				/>
			</div>
		</>
	);

	const tabBody = (
		<div className="space-y-5 text-xs">
			{activeTab === "style" && (
				<div className="space-y-5">
					<CopilotSettingsPersonaTab
						clinicalSpecialization={clinicalSpecialization}
						setClinicalSpecialization={setSpecState}
						diaryTemplate={diaryTemplate}
						setDiaryTemplate={setDiaryTemplateState}
						customInstructions={customDoctorInstructions}
						setCustomInstructions={setCustomDoctorInstructions}
					/>
					<div className="pt-4 border-t border-[var(--line)]">
						<CopilotSettingsIntelligenceTab
							speedMode={speedMode}
							setSpeedMode={setSpeedModeState}
							showThinkingProcess={showThinkingProcess}
							setShowThinkingProcess={setShowThinkingState}
							showTypingAnimation={showTypingAnimation}
							setShowTypingAnimation={setShowTypingAnimation}
						/>
					</div>
					<div className="pt-4 border-t border-[var(--line)]">
						<CopilotSettingsTrustTab
							trustLevel={trustLevel}
							setTrustLevel={setTrustLevelState}
							granularPermissions={granularPermissions}
							setGranularPermissions={setGranularPermissions}
						/>
					</div>
				</div>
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
					ttsAutoSpeak={ttsAutoSpeak}
					setTtsAutoSpeak={setTtsAutoSpeak}
					globalDictationHotkey={globalDictationHotkey}
					setGlobalHotkey={setGlobalHotkey}
					voiceGatewayStatus={voiceGatewayStatus}
				/>
			)}
			{activeTab === "radiology" && (
				<section className="p-3.5 rounded-xl border border-[var(--line)] bg-[var(--paper-soft)] space-y-2.5" data-testid="copilot-settings-radiology-tab">
					<div className="flex items-start gap-2.5">
						<HardDrive size={16} className="text-[var(--primary-text)] shrink-0 mt-0.5" />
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
						<DenteButton variant="secondary" size="sm" className="max-md:min-h-[44px]" onClick={() => setLocalDropzonePath("C:\\Radiology\\Export")}>
							C:\Radiology\Export
						</DenteButton>
						<DenteButton variant="secondary" size="sm" className="max-md:min-h-[44px]" onClick={() => setLocalDropzonePath("C:\\CBCT\\Export")}>
							Аппарат КЛКТ
						</DenteButton>
						<DenteButton variant="secondary" size="sm" className="max-md:min-h-[44px]" onClick={() => setLocalDropzonePath("C:\\RVG\\Export")}>
							Визиограф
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
				<div className="px-4 sm:px-5 py-2 border-b border-[var(--line)] flex items-center justify-between gap-2 shrink-0">
					<div className="flex items-center gap-2 min-w-0">
						<DenteButton
							type="button"
							variant="secondary"
							size="md"
							onClick={onClose}
							aria-label="Назад к диалогу"
							className="copilot-back-btn max-md:[&.dente-ui-btn]:min-h-[44px] max-md:[&.dente-ui-btn]:h-11 max-md:[&.dente-ui-btn]:px-3.5"
							leftIcon={<ArrowLeft size={15} />}
						>
							Назад
						</DenteButton>
						<h3 className="text-sm font-bold text-[var(--ink)] truncate m-0">Настройки ассистента</h3>
					</div>
				</div>

				<div className="flex-1 overflow-y-auto p-3.5 pb-6 sm:p-5 space-y-4">
					{tabControl}
					{tabBody}
				</div>

				<footer className="px-5 py-3 max-md:pb-[calc(12px+env(safe-area-inset-bottom,0px))] border-t border-[var(--line)] bg-[var(--paper)] flex items-center justify-end gap-3 shrink-0">
					<DenteButton type="button" variant="secondary" size="md" className="max-md:min-h-[44px]" onClick={onClose}>
						Отмена
					</DenteButton>
					<DenteButton type="button" variant="primary" size="md" className="max-md:min-h-[44px]" onClick={handleSave}>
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
