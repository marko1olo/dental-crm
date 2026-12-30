/**
 * @file CopilotSettingsIntelligenceTab.tsx
 * @description Intelligence & Model settings tab: Server-managed vs BYOK,
 * CoT reasoning mode, temperature slider, and thinking process visibility.
 * (Mandate 8b <= 200 lines, Mandate 8e, Mandate 8x).
 */

import React from "react";
import { Brain } from "lucide-react";
import type { AiProvider, AiSpeedMode, ModelRoutingMode } from "../../../store/copilotStore";
import { DenteCheckbox, DenteSegmented } from "../../ui/index.js";

export interface CopilotSettingsIntelligenceTabProps {
	modelRoutingMode?: ModelRoutingMode | undefined;
	setModelRoutingMode?: ((mode: ModelRoutingMode) => void) | undefined;
	byokProvider?: AiProvider | undefined;
	setByokProvider?: ((p: AiProvider) => void) | undefined;
	byokApiKey?: string | undefined;
	setByokApiKey?: ((k: string) => void) | undefined;
	byokModel?: string | undefined;
	setByokModel?: ((m: string) => void) | undefined;
	speedMode: AiSpeedMode;
	setSpeedMode: (mode: AiSpeedMode) => void;
	showThinkingProcess: boolean;
	setShowThinkingProcess: (val: boolean) => void;
	showTypingAnimation?: boolean | undefined;
	setShowTypingAnimation?: ((val: boolean) => void) | undefined;
	temperature?: number | undefined;
	setTemperature?: ((val: number) => void) | undefined;
	contextLimitTokens?: number | undefined;
	setContextLimitTokens?: ((val: number) => void) | undefined;
}

export function CopilotSettingsIntelligenceTab({
	speedMode,
	setSpeedMode,
	showThinkingProcess,
	setShowThinkingProcess,
	showTypingAnimation = true,
	setShowTypingAnimation,
}: CopilotSettingsIntelligenceTabProps) {
	return (
		<div className="space-y-4 text-xs" data-testid="copilot-settings-intelligence-tab" data-legacy-tab="copilot-settings-general-tab">
			<section className="p-3.5 rounded-xl border border-[var(--line)] bg-[var(--paper-soft)] space-y-3">
				<div className="space-y-2">
					<div className="min-w-0">
						<span className="font-bold text-[var(--ink)] flex items-center gap-1.5">
							<Brain size={14} className="text-[var(--primary-text)] shrink-0" />
							<span>Глубина клинического ответа</span>
						</span>
						<p className="text-xs text-[var(--muted)] m-0 mt-0.5">
							Быстрая подсказка у кресла или подробный разбор клинического случая
						</p>
					</div>
					<DenteSegmented<AiSpeedMode>
						value={speedMode}
						onChange={setSpeedMode}
						fullWidth
						ariaLabel="Глубина клинического ответа"
						options={[
							{ value: "turbo", label: "Быстрый режим" },
							{ value: "deep_reasoning", label: "Консилиум" },
						]}
					/>
				</div>

				<DenteCheckbox
					checked={showThinkingProcess}
					onCheckedChange={setShowThinkingProcess}
					label="Показывать ход клинических рассуждений"
				/>

				{setShowTypingAnimation && (
					<DenteCheckbox
						checked={showTypingAnimation}
						onCheckedChange={setShowTypingAnimation}
						label="Плавный вывод текста ответа в реальном времени"
					/>
				)}
			</section>
		</div>
	);
}
