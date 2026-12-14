import React, { useState } from "react";
import { ArrowLeft, ChevronRight, Eye, FileText } from "lucide-react";
import {
	DenteButton,
	DenteStatusBanner,
	ResponsiveModalSurface,
} from "../ui";
import { useIsMobile } from "../../hooks/useIsMobile";
import { AiPersonalizeFooter } from "./AiPersonalizeFooter";
import { AiPersonalizePreview } from "./AiPersonalizePreview";
import { AiProtocolPromptEditor } from "./AiProtocolPromptEditor";
import { DoctorVoiceStyleCard } from "./DoctorVoiceStyleCard";
import type { ClinicalAiPersonalizePanelProps } from "./types";
import { useClinicalAiPersonalize } from "./useClinicalAiPersonalize";

type MobileModalTab = "settings" | "template" | "preview";

export interface ClinicalAiPersonalizeModalProps extends ClinicalAiPersonalizePanelProps {
	readonly open: boolean;
	readonly onClose: () => void;
}

/**
 * Каноническая Depth=1 модальная оболочка настройки стиля клинических записей
 * и формирования пояснений для пациента (шапка h-14 + [X], тело flex-1, футер h-16 с Отмена).
 */
export const ClinicalAiPersonalizeModal: React.FC<ClinicalAiPersonalizeModalProps> = ({
	open,
	onClose,
	...panelProps
}) => {
	const ctrl = useClinicalAiPersonalize(panelProps);
	const isMobile = useIsMobile(768);
	const [mobileTab, setMobileTab] = useState<MobileModalTab>("settings");
	const hasPatient = Boolean(panelProps.patientId);
	const subtitle =
		panelProps.context === "finance"
			? "Объяснение сметы и памятка пациенту при оплате"
			: "Настройка протокола приёма и пояснений для пациента";

	return (
		<ResponsiveModalSurface
			open={open}
			onClose={onClose}
			title="Пациенту простым языком"
			mobileTitle="Стиль записей"
			subtitle={subtitle}
			size="xl"
			mobilePresentation="fullscreen-sheet"
			testId="clinical-ai-personalize-modal"
			footer={
				<AiPersonalizeFooter
					planLoading={ctrl.planLoading}
					postLoading={ctrl.postLoading}
					hasPatient={hasPatient && !isMobile}
					onRunPlan={() => void ctrl.runPlanPersonalize()}
					onRunPost={() => void ctrl.runPostVisitPersonalize()}
					onSaveSettings={() => {
						ctrl.handleSaveSettings();
						onClose();
					}}
					onResetSettings={ctrl.handleResetSettings}
					onClose={onClose}
				/>
			}
		>
			<div className="space-y-2" data-testid="clinical-ai-personalize-panel">
				{!isMobile || mobileTab === "settings" ? (
					<>
						<DoctorVoiceStyleCard
							settings={ctrl.settings.doctorVoice}
							onChange={(next) =>
								ctrl.setSettings((s) => ({ ...s, doctorVoice: next }))
							}
							disabled={ctrl.planLoading || ctrl.postLoading}
						/>

						{!isMobile ? (
							<AiProtocolPromptEditor
								promptSettings={ctrl.settings.promptSettings}
								onChange={(next) =>
									ctrl.setSettings((s) => ({ ...s, promptSettings: next }))
								}
								disabled={ctrl.planLoading || ctrl.postLoading}
							/>
						) : (
							<div className="grid grid-cols-1 gap-2">
								<DenteButton
									variant="secondary"
									size="md"
									fullWidth
									onClick={() => setMobileTab("template")}
									data-testid="ai-modal-tab-template"
									leftIcon={<FileText className="w-4 h-4" />}
									rightIcon={<ChevronRight className="w-4 h-4 ml-auto" />}
									className="justify-between"
								>
									Шаблон и правила протокола
								</DenteButton>
								<DenteButton
									variant="secondary"
									size="md"
									fullWidth
									onClick={() => setMobileTab("preview")}
									data-testid="ai-modal-tab-preview"
									leftIcon={<Eye className="w-4 h-4" />}
									rightIcon={<ChevronRight className="w-4 h-4 ml-auto" />}
									className="justify-between"
								>
									Пример записи и памятка
								</DenteButton>
							</div>
						)}
					</>
				) : null}

				{isMobile && mobileTab === "template" ? (
					<div className="space-y-2">
						<DenteButton
							variant="ghost"
							size="sm"
							onClick={() => setMobileTab("settings")}
							data-testid="ai-modal-back-from-template"
							leftIcon={<ArrowLeft className="w-4 h-4" />}
						>
							К настройкам стиля
						</DenteButton>
						<AiProtocolPromptEditor
							promptSettings={ctrl.settings.promptSettings}
							onChange={(next) =>
								ctrl.setSettings((s) => ({ ...s, promptSettings: next }))
							}
							disabled={ctrl.planLoading || ctrl.postLoading}
							defaultExpanded={true}
						/>
					</div>
				) : null}

				{!isMobile || mobileTab === "preview" ? (
					<>
						{isMobile ? (
							<div className="flex flex-wrap items-center gap-2">
								<DenteButton
									variant="ghost"
									size="sm"
									onClick={() => setMobileTab("settings")}
									data-testid="ai-modal-tab-settings"
									leftIcon={<ArrowLeft className="w-4 h-4" />}
								>
									К настройкам
								</DenteButton>
								{hasPatient ? (
									<>
										<DenteButton
											variant="secondary"
											size="sm"
											clinicalAutonomy
											loading={ctrl.planLoading}
											onClick={() => void ctrl.runPlanPersonalize()}
											className="flex-1"
										>
											Объяснить план
										</DenteButton>
										<DenteButton
											variant="secondary"
											size="sm"
											clinicalAutonomy
											loading={ctrl.postLoading}
											onClick={() => void ctrl.runPostVisitPersonalize()}
											className="flex-1"
										>
											Памятка
										</DenteButton>
									</>
								) : null}
							</div>
						) : null}
						<AiPersonalizePreview
							doctorVoice={ctrl.settings.doctorVoice}
							planResult={ctrl.planResult}
							postResult={ctrl.postResult}
							copied={ctrl.copied}
							onCopy={(label, text) => void ctrl.copyText(label, text)}
						/>
					</>
				) : null}

				{ctrl.planError ? (
					<DenteStatusBanner tone="warning" message={ctrl.planError} />
				) : null}

				{ctrl.postError ? (
					<DenteStatusBanner tone="warning" message={ctrl.postError} />
				) : null}
			</div>
		</ResponsiveModalSurface>
	);
};
