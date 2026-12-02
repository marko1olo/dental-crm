/**
 * @file CopilotSettingsVoicePrivacyTab.tsx
 * @description Voice recognition & clinical privacy settings:
 * Engine selection (Gemini Live / Whisper / Web Speech), sensitivity,
 * SOAP autosave debouncing, PHI data masking, and chairside microphone (Mandate 8b <= 200 lines).
 */

import React from "react";
import { Command, HardDrive, Mic, Radio, Shield, Volume2 } from "lucide-react";
import type { SpeechEngine, WebSpeechSensitivity } from "../../../store/copilotStore";
import { DenteButton } from "../../ui/index.js";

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
	localDropzonePath = "C:\\Radiology\\Export",
	setLocalDropzonePath,
}: CopilotSettingsVoicePrivacyTabProps) {
	return (
		<div className="space-y-4 text-xs" data-testid="copilot-settings-voice-privacy-tab">
			<div className="p-3 rounded-xl border border-[var(--teal,#0d9488)]/30 bg-[var(--teal-soft,rgba(13,148,136,0.06))] flex items-start gap-2.5">
				<Mic size={18} className="text-[var(--teal,#0d9488)] shrink-0 mt-0.5" />
				<div>
					<div className="font-bold text-[var(--ink)]">Голосовое управление и безопасность данных</div>
					<p className="text-[11px] text-[var(--muted)] leading-relaxed">
						Распознавание речи у кресла пациента, локальная фильтрация шума и обезличивание медицинских данных.
					</p>
				</div>
			</div>

			{setSpeechEngine && (
				<section className="space-y-1.5">
					<label className="font-bold text-[var(--ink)] flex items-center gap-1.5">
						<Radio size={14} className="text-[var(--teal,#0d9488)]" />
						<span>Движок распознавания речи</span>
					</label>
					<div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
						{[
							{ id: "gemini_live" as SpeechEngine, label: "Gemini Live", note: "Потоковый диалог" },
							{ id: "whisper" as SpeechEngine, label: "Whisper Cascade", note: "Медицинский словарь" },
							{ id: "web_speech" as SpeechEngine, label: "Web Speech", note: "Встроенный в браузер" },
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
				<label className="font-bold text-[var(--ink)] flex items-center gap-1.5">
					<Volume2 size={14} className="text-[var(--teal,#0d9488)]" />
					<span>Чувствительность распознавания речи Web Speech</span>
				</label>
				<select
					value={webSpeechSensitivity}
					onChange={(e) => setSpeechSensitivity(e.target.value as WebSpeechSensitivity)}
					className="w-full h-9 px-2.5 rounded-lg border border-[var(--line)] bg-[var(--paper)] text-[var(--ink)] text-xs cursor-pointer focus:ring-1 focus:ring-[var(--teal,#0d9488)]"
				>
					<option value="high">Высокая (у изголовья кресла, тихая диктовка)</option>
					<option value="normal">Стандартная (сбалансированная фильтрация шума)</option>
					<option value="low">Умеренная (подавление шума слюноотсоса и компрессора)</option>
				</select>
			</section>

			{setGlobalHotkey && (
				<section className="space-y-1.5">
					<label className="font-bold text-[var(--ink)] flex items-center gap-1.5">
						<Command size={14} className="text-[var(--teal,#0d9488)]" />
						<span>Горячая клавиша быстрой диктовки</span>
					</label>
					<div className="flex gap-2">
						<input
							type="text"
							value={globalDictationHotkey}
							onChange={(e) => setGlobalHotkey(e.target.value)}
							placeholder="F9"
							className="w-32 h-9 px-3 rounded-lg border border-[var(--line)] bg-[var(--paper)] text-[var(--ink)] font-mono text-xs focus:ring-1 focus:ring-[var(--teal,#0d9488)]"
						/>
						<span className="text-[10px] text-[var(--muted)] self-center">Нажатие {globalDictationHotkey || "F9"} мгновенно активирует микрофон</span>
					</div>
				</section>
			)}

			<section className="p-3 rounded-xl border border-[var(--line)] bg-[var(--paper-soft)] space-y-1.5">
				<div className="flex flex-wrap items-center justify-between gap-2">
					<label className="font-bold text-[var(--ink)] flex items-center gap-1.5">
						<HardDrive size={14} className="text-[var(--primary)]" />
						<span>Папка снимков и КЛКТ на ПК (DICOM Dropzone)</span>
					</label>
					<span className="px-2 py-0.5 rounded-full text-[10px] font-medium bg-[var(--paper)] border border-[var(--line)] text-[var(--muted)]">
						Только приложение для ПК
					</span>
				</div>
				<input
					type="text" value={localDropzonePath} onChange={(e) => setLocalDropzonePath?.(e.target.value)}
					placeholder="C:\Radiology\Export" data-testid="copilot-dropzone-path-input"
					className="w-full h-11 sm:h-9 px-3 rounded-xl sm:rounded-lg border border-[var(--line)] bg-[var(--paper)] text-[var(--ink)] font-mono text-xs"
				/>
				<div className="flex flex-wrap items-center gap-2 pt-0.5 text-xs text-[var(--muted)]">
					<span>Быстрые пути:</span>
					<DenteButton variant="ghost" size="sm" onClick={() => setLocalDropzonePath?.("C:\\Radiology\\Export")} className="h-auto px-1.5 py-0.5 text-xs text-[var(--primary)] hover:underline">C:\Radiology\Export</DenteButton>
					<span>•</span>
					<DenteButton variant="ghost" size="sm" onClick={() => setLocalDropzonePath?.("C:\\Planmeca\\Romexis\\Export")} className="h-auto px-1.5 py-0.5 text-xs text-[var(--primary)] hover:underline">Romexis</DenteButton>
					<span>•</span>
					<DenteButton variant="ghost" size="sm" onClick={() => setLocalDropzonePath?.("C:\\Vatech\\Ez3D\\Export")} className="h-auto px-1.5 py-0.5 text-xs text-[var(--primary)] hover:underline">Ez3D</DenteButton>
				</div>
				<p className="text-[10px] text-[var(--muted)] m-0">
					Локальный автоимпорт КЛКТ доступен в десктопном приложении; в браузере используется ручная загрузка файлов.
				</p>
			</section>

			<section className="p-3 rounded-xl border border-[var(--line)] bg-[var(--paper-soft)] space-y-1.5">
				<label className="flex items-center gap-2 cursor-pointer select-none text-[11px] font-semibold text-[var(--ink)]">
					<input type="checkbox" checked={autoSaveDrafts} onChange={(e) => setAutoSaveDrafts(e.target.checked)} className="rounded text-[var(--primary)]" />
					<span>Автосохранение черновиков дневников приёма</span>
				</label>
				<p className="text-[10px] text-[var(--muted)] pl-5 m-0">Сохраняет набранный врачом текст при переключении вкладок с дебаунсом 500мс.</p>
			</section>

			<section className="p-3 rounded-xl border border-[var(--line)] bg-[var(--paper-soft)] space-y-1.5">
				<label className="flex items-center gap-2 cursor-pointer select-none text-[11px] font-semibold text-[var(--ink)]">
					<input type="checkbox" checked={maskPhiData} onChange={(e) => setMaskPhiData(e.target.checked)} className="rounded text-[var(--primary)]" />
					<span className="flex items-center gap-1.5"><Shield size={13} className="text-[var(--primary)]" /><span>Защита персональных данных пациента (Маскирование PHI)</span></span>
				</label>
				<p className="text-[10px] text-[var(--muted)] pl-5 m-0">ФИО и телефоны заменяются псевдонимами перед отправкой промптов в облачные шлюзы.</p>
			</section>

			<section className="p-3 rounded-xl border border-[var(--line)] bg-[var(--paper-soft)] space-y-1.5">
				<label className="flex items-center gap-2 cursor-pointer select-none text-[11px] font-semibold text-[var(--ink)]">
					<input type="checkbox" checked={autoMicOnAppointmentOpen} onChange={(e) => setAutoMic(e.target.checked)} className="rounded text-[var(--primary)]" />
					<span className="flex items-center gap-1.5"><Mic size={13} className="text-[var(--primary)]" /><span>Автоматический переход к микрофону в карте приёма</span></span>
				</label>
				<p className="text-[10px] text-[var(--muted)] pl-5 m-0">Сразу активирует голосовое стенографирование при переходе врача в активный визит.</p>
			</section>
		</div>
	);
}
