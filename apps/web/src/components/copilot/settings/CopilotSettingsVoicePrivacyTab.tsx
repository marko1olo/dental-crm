/**
 * @file CopilotSettingsVoicePrivacyTab.tsx
 * @description Voice recognition & clinical privacy settings:
 * Engine selection (Gemini Live / Whisper / Web Speech), sensitivity,
 * SOAP autosave debouncing, PHI data masking, and chairside microphone (Mandate 8b <= 200 lines).
 */

import React from "react";
import { Command, Mic, Radio, Shield, Volume2 } from "lucide-react";
import type { SpeechEngine, WebSpeechSensitivity } from "../../../store/copilotStore";
import { DenteButton, DenteCheckbox, DenteInput, DenteSelect } from "../../ui/index.js";

export interface CopilotSettingsVoicePrivacyTabProps {
	speechEngine?: SpeechEngine;
	setSpeechEngine?: (e: SpeechEngine) => void;
	webSpeechSensitivity: WebSpeechSensitivity;
	setSpeechSensitivity: (v: WebSpeechSensitivity) => void;
	autoSaveDrafts: boolean;
	setAutoSaveDrafts: (v: boolean) => void;
	maskPhiData: boolean;
	setMaskPhiData: (v: boolean) => void;
	autoMicOnAppointmentOpen: boolean;
	setAutoMic: (v: boolean) => void;
	globalDictationHotkey?: string;
	setGlobalHotkey?: (v: string) => void;
	localDropzonePath?: string;
	setLocalDropzonePath?: (v: string) => void;
}

export function CopilotSettingsVoicePrivacyTab({
	speechEngine = "gemini_live",
	setSpeechEngine,
	webSpeechSensitivity,
	setSpeechSensitivity,
	autoSaveDrafts,
	setAutoSaveDrafts,
	maskPhiData,
	setMaskPhiData,
	autoMicOnAppointmentOpen,
	setAutoMic,
	globalDictationHotkey = "F9",
	setGlobalHotkey,
}: CopilotSettingsVoicePrivacyTabProps) {
	return (
		<div className="space-y-4 text-xs" data-testid="copilot-settings-voice-privacy-tab">
			<div className="p-3 rounded-xl border border-[var(--primary)]/30 bg-[var(--primary-soft)] flex items-start gap-2.5">
				<Mic size={18} className="text-[var(--primary)] shrink-0 mt-0.5" />
				<div>
					<div className="font-bold text-[var(--ink)]">Голосовое управление и безопасность данных</div>
					<p className="text-[11px] text-[var(--muted)] leading-relaxed">
						Распознавание речи у кресла пациента, подавление шума кабинета и защита персональных данных.
					</p>
				</div>
			</div>

			{setSpeechEngine && (
				<section className="space-y-1.5">
					<span className="font-bold text-[var(--ink)] flex items-center gap-1.5">
						<Radio size={14} className="text-[var(--primary)]" />
						<span>Режим распознавания речи</span>
					</span>
					<div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
						{[
							{ id: "gemini_live" as SpeechEngine, label: "Потоковая диктовка", note: "Распознавание в реальном времени" },
							{ id: "whisper" as SpeechEngine, label: "Медицинская диктовка", note: "Клинический словарь терминов" },
							{ id: "web_speech" as SpeechEngine, label: "Встроенная диктовка", note: "Резервный режим устройства" },
						].map((item) => (
							<DenteButton
								key={item.id}
								type="button"
								variant="secondary"
								size="md"
								onClick={() => setSpeechEngine(item.id)}
								className={`h-auto py-2 px-2.5 justify-start text-left flex-col items-start ${
									speechEngine === item.id
										? "border-[var(--primary)] bg-[var(--paper)] text-[var(--ink)] font-bold"
										: "bg-[var(--paper)]/50 text-[var(--muted)] hover:text-[var(--ink)]"
								}`}
								data-testid={`copilot-speech-engine-${item.id}`}
							>
								<div className="text-xs font-semibold">{item.label}</div>
								<div className="text-xs font-normal text-[var(--muted)]">{item.note}</div>
							</DenteButton>
						))}
					</div>
				</section>
			)}

			<section className="space-y-1.5">
				<span className="font-bold text-[var(--ink)] flex items-center gap-1.5">
					<Volume2 size={14} className="text-[var(--primary)]" />
					<span>Чувствительность распознавания речи</span>
				</span>
				<DenteSelect
					ariaLabel="Чувствительность распознавания речи"
					value={webSpeechSensitivity}
					onChange={(val) => setSpeechSensitivity(val as WebSpeechSensitivity)}
					options={[
						{ value: "high", label: "Высокая (у изголовья кресла, тихая диктовка)" },
						{ value: "normal", label: "Стандартная (сбалансированная фильтрация шума)" },
						{ value: "low", label: "Умеренная (подавление шума слюноотсоса и компрессора)" },
					]}
				/>
			</section>

			{setGlobalHotkey && (
				<section className="space-y-1.5">
					<span className="font-bold text-[var(--ink)] flex items-center gap-1.5">
						<Command size={14} className="text-[var(--primary)]" />
						<span>Горячая клавиша быстрой диктовки</span>
					</span>
					<div className="flex flex-wrap items-center gap-2">
						<DenteInput
							type="text"
							value={globalDictationHotkey}
							onChange={(e) => setGlobalHotkey(e.target.value)}
							placeholder="F9"
							aria-label="Горячая клавиша быстрой диктовки"
							containerClassName="w-32 shrink-0"
							className="font-mono text-xs"
						/>
						<span className="text-[11px] text-[var(--muted)]">
							{`Нажатие ${globalDictationHotkey || "F9"} мгновенно включает микрофон`}
						</span>
					</div>
				</section>
			)}

			<section className="p-3 rounded-xl border border-[var(--line)] bg-[var(--paper-soft)]">
				<DenteCheckbox
					checked={autoSaveDrafts}
					onCheckedChange={setAutoSaveDrafts}
					label="Автосохранение черновиков дневников приёма"
					description="Сохраняет набранный врачом текст при переключении вкладок."
				/>
			</section>

			<section className="p-3 rounded-xl border border-[var(--line)] bg-[var(--paper-soft)]">
				<DenteCheckbox
					checked={maskPhiData}
					onCheckedChange={setMaskPhiData}
					label={
						<span className="inline-flex items-center gap-1.5">
							<Shield size={13} className="text-[var(--primary)] shrink-0" />
							<span>Защита персональных данных пациента</span>
						</span>
					}
					description="ФИО и телефоны заменяются обезличенным кодом перед отправкой."
				/>
			</section>

			<section className="p-3 rounded-xl border border-[var(--line)] bg-[var(--paper-soft)]">
				<DenteCheckbox
					checked={autoMicOnAppointmentOpen}
					onCheckedChange={setAutoMic}
					label={
						<span className="inline-flex items-center gap-1.5">
							<Mic size={13} className="text-[var(--primary)] shrink-0" />
							<span>Автоматический старт микрофона в карте приёма</span>
						</span>
					}
					description="Сразу включает голосовую диктовку при переходе врача в активный приём."
				/>
			</section>
		</div>
	);
}
