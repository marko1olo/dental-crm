import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
	CheckCircle2,
	Mic,
	MicOff,
	RotateCcw,
	SkipForward,
	Sparkles,
} from "lucide-react";
import {
	applyFillEmptyPerioNorm,
	buildSepaProbingRoute,
	parsePerioVoiceChunk,
	type PerioSiteKey,
	type PerioToothRecord,
	type PerioVoiceCommand,
} from "@dental/shared";
import { useUnifiedDictation } from "../../hooks/useUnifiedDictation";
import { clientLogger } from "../../services/logging/clientLogger";
import { DenteButton } from "../ui/DenteButton";

export interface PerioVoiceDictationBarProps {
	readonly teeth: readonly PerioToothRecord[];
	readonly onChangeTeeth: (nextTeeth: PerioToothRecord[], captureMode?: "manual" | "voice_stream" | "mixed") => void;
	readonly onSelectTooth?: (toothNumber: number, siteKey?: PerioSiteKey) => void;
	readonly onTranscriptUpdate?: (transcript: string) => void;
}

interface HistorySnapshot {
	readonly teeth: PerioToothRecord[];
	readonly stepIndex: number;
}

function playSoftEarcon(freqHz = 660): void {
	if (typeof window === "undefined") return;
	const AudioCtx = window.AudioContext;
	if (typeof AudioCtx !== "function") return;
	try {
		const ctx = new AudioCtx();
		const osc = ctx.createOscillator();
		const gain = ctx.createGain();
		osc.type = "sine";
		osc.frequency.setValueAtTime(freqHz, ctx.currentTime);
		gain.gain.setValueAtTime(0.03, ctx.currentTime);
		gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.08);
		osc.connect(gain);
		gain.connect(ctx.destination);
		osc.start();
		osc.stop(ctx.currentTime + 0.09);
		osc.onended = () => {
			if (ctx.state !== "closed") {
				void ctx.close().catch((closeErr) => {
					clientLogger.warn("Perio earcon AudioContext close failed", { closeErr });
				});
			}
		};
	} catch (err) {
		clientLogger.warn("Perio earcon audio unavailable", { err });
	}
}

function updateSiteOnTooth(
	tooth: PerioToothRecord,
	siteKey: PerioSiteKey,
	patch: Partial<PerioToothRecord[PerioSiteKey]>,
): PerioToothRecord {
	return {
		...tooth,
		[siteKey]: {
			...tooth[siteKey],
			...patch,
		},
	};
}

export const PerioVoiceDictationBar: React.FC<PerioVoiceDictationBarProps> = ({
	teeth,
	onChangeTeeth,
	onSelectTooth,
	onTranscriptUpdate,
}) => {
	const route = useMemo(
		() =>
			buildSepaProbingRoute(
				teeth.map((t) => ({
					toothNumber: t.toothNumber,
					isMissing: t.isMissing,
					isImplant: t.isImplant,
				})),
			),
		[teeth],
	);

	const [stepIndex, setStepIndex] = useState(0);
	const [quickInput, setQuickInput] = useState("");
	const [lastActionLabel, setLastActionLabel] = useState<string | null>(null);
	const [historyStack, setHistoryStack] = useState<HistorySnapshot[]>([]);
	const lastConsumedTranscriptRef = useRef("");

	const clampedStepIndex = route.length > 0 ? Math.min(stepIndex, route.length - 1) : 0;
	const activeStep = route[clampedStepIndex] ?? null;

	const applyVoiceCommands = useCallback(
		(commands: readonly PerioVoiceCommand[], rawText: string) => {
			if (commands.length === 0) return;

			let workingTeeth = teeth.map((t) => ({ ...t }));
			let cursor = clampedStepIndex;
			const snapshots: HistorySnapshot[] = [];

			const findToothIndex = (toothNum: number) =>
				workingTeeth.findIndex((t) => t.toothNumber === toothNum);

			for (const cmd of commands) {
				const currentStep = route[cursor];
				if (cmd.type === "fill_empty_norm") {
					snapshots.push({ teeth: workingTeeth, stepIndex: cursor });
					workingTeeth = [...applyFillEmptyPerioNorm(workingTeeth)];
					setLastActionLabel("Свободные зубы заполнены нормой (2 мм)");
					continue;
				}
				if (cmd.type === "undo_last") {
					const prev = historyStack[historyStack.length - 1];
					if (prev) {
						workingTeeth = prev.teeth;
						cursor = prev.stepIndex;
						setHistoryStack((s) => s.slice(0, -1));
						setLastActionLabel("Последний замер отменён");
					}
					continue;
				}
				if (cmd.type === "prev_step") {
					cursor = Math.max(0, cursor - 1);
					setLastActionLabel("Возврат к предыдущему зубу");
					continue;
				}
				if (cmd.type === "next_tooth") {
					cursor = Math.min(Math.max(0, route.length - 1), cursor + 1);
					setLastActionLabel("Переход дальше по дуге");
					continue;
				}
				if (cmd.type === "jump_tooth") {
					const idx = route.findIndex((r) => r.toothNumber === cmd.toothNumber);
					if (idx >= 0) {
						cursor = idx;
						setLastActionLabel(`Переход к зубу ${cmd.toothNumber}`);
					}
					continue;
				}
				if (cmd.type === "switch_aspect" && currentStep) {
					const idx = route.findIndex(
						(r) => r.toothNumber === currentStep.toothNumber && r.aspect === cmd.aspect,
					);
					if (idx >= 0) {
						cursor = idx;
						setLastActionLabel(
							cmd.aspect === "buccal" ? "Вестибулярная сторона" : "Язычная/нёбная сторона",
						);
					}
					continue;
				}

				if (!currentStep) continue;
				const tIdx = findToothIndex(currentStep.toothNumber);
				const tooth = workingTeeth[tIdx];
				if (!tooth) continue;

				snapshots.push({ teeth: workingTeeth, stepIndex: cursor });

				if (cmd.type === "set_triplet_depths") {
					let updated = tooth;
					currentStep.siteKeys.forEach((siteKey, i) => {
						const depth = cmd.depths[i];
						if (depth !== undefined) {
							updated = updateSiteOnTooth(updated, siteKey, { probingDepthMm: depth });
						}
					});
					workingTeeth[tIdx] = updated;
					cursor = Math.min(Math.max(0, route.length - 1), cursor + 1);
					setLastActionLabel(
						`Зуб ${currentStep.toothNumber} (${currentStep.aspect === "buccal" ? "вестиб." : "оральн."}): ${cmd.depths.join("-")}`,
					);
					playSoftEarcon(720);
				} else if (cmd.type === "set_bop") {
					let updated = tooth;
					for (const siteKey of currentStep.siteKeys) {
						updated = updateSiteOnTooth(updated, siteKey, { bleedingOnProbing: cmd.value });
					}
					workingTeeth[tIdx] = updated;
					setLastActionLabel(`Зуб ${currentStep.toothNumber}: отмечена кровоточивость`);
				} else if (cmd.type === "set_suppuration") {
					let updated = tooth;
					for (const siteKey of currentStep.siteKeys) {
						updated = updateSiteOnTooth(updated, siteKey, { suppuration: cmd.value });
					}
					workingTeeth[tIdx] = updated;
					setLastActionLabel(`Зуб ${currentStep.toothNumber}: экссудация`);
				} else if (cmd.type === "set_plaque") {
					let updated = tooth;
					for (const siteKey of currentStep.siteKeys) {
						updated = updateSiteOnTooth(updated, siteKey, { plaque: cmd.value });
					}
					workingTeeth[tIdx] = updated;
					setLastActionLabel(`Зуб ${currentStep.toothNumber}: зубной налёт`);
				} else if (cmd.type === "set_calculus") {
					let updated = tooth;
					for (const siteKey of currentStep.siteKeys) {
						updated = updateSiteOnTooth(updated, siteKey, { calculus: cmd.value });
					}
					workingTeeth[tIdx] = updated;
					setLastActionLabel(`Зуб ${currentStep.toothNumber}: зубной камень`);
				} else if (cmd.type === "set_recession") {
					let updated = tooth;
					for (const siteKey of currentStep.siteKeys) {
						updated = updateSiteOnTooth(updated, siteKey, {
							gingivalMarginMm: -Math.abs(cmd.recessionMm),
						});
					}
					workingTeeth[tIdx] = updated;
					setLastActionLabel(`Зуб ${currentStep.toothNumber}: рецессия ${cmd.recessionMm} мм`);
				} else if (cmd.type === "set_mobility") {
					workingTeeth[tIdx] = { ...tooth, mobility: cmd.grade };
					setLastActionLabel(`Зуб ${currentStep.toothNumber}: подвижность ${cmd.grade}`);
				} else if (cmd.type === "set_furcation") {
					workingTeeth[tIdx] = { ...tooth, furcation: cmd.grade };
					setLastActionLabel(`Зуб ${currentStep.toothNumber}: фуркация ${cmd.grade}`);
				} else if (cmd.type === "mark_missing") {
					workingTeeth[tIdx] = { ...tooth, isMissing: true };
					cursor = Math.min(Math.max(0, route.length - 1), cursor + 1);
					setLastActionLabel(`Зуб ${currentStep.toothNumber} отмечен как отсутствующий`);
				} else if (cmd.type === "mark_implant") {
					workingTeeth[tIdx] = { ...tooth, isMissing: false, isImplant: true };
					setLastActionLabel(`Зуб ${currentStep.toothNumber} отмечен как имплантат`);
				}
			}

			const firstSnapshot = snapshots[0];
			if (firstSnapshot) {
				setHistoryStack((prev) => [...prev.slice(-24), firstSnapshot]);
			}
			setStepIndex(cursor);
			const nextStep = route[cursor];
			if (nextStep && onSelectTooth) {
				onSelectTooth(nextStep.toothNumber, nextStep.siteKeys[0]);
			}
			onChangeTeeth(workingTeeth, "voice_stream");
			if (onTranscriptUpdate && rawText.trim()) {
				onTranscriptUpdate(rawText.trim());
			}
		},
		[
			clampedStepIndex,
			historyStack,
			onChangeTeeth,
			onSelectTooth,
			onTranscriptUpdate,
			route,
			teeth,
		],
	);

	const {
		isRecording,
		fullTranscript,
		toggleDictation,
		clearTranscript,
	} = useUnifiedDictation({
		context: "visit",
		specialty: "periodontology",
	});

	useEffect(() => {
		const trimmed = (fullTranscript ?? "").trim();
		if (!trimmed || trimmed === lastConsumedTranscriptRef.current) return;
		const delta = trimmed.startsWith(lastConsumedTranscriptRef.current)
			? trimmed.slice(lastConsumedTranscriptRef.current.length).trim()
			: trimmed;
		lastConsumedTranscriptRef.current = trimmed;
		if (!delta) return;
		const parsed = parsePerioVoiceChunk(delta);
		if (parsed.length > 0) {
			applyVoiceCommands(parsed, trimmed);
		}
	}, [applyVoiceCommands, fullTranscript]);

	const handleSubmitQuickText = (e: React.FormEvent) => {
		e.preventDefault();
		const text = quickInput.trim();
		if (!text) return;
		const cmds = parsePerioVoiceChunk(text);
		applyVoiceCommands(cmds, text);
		setQuickInput("");
	};

	return (
		<section
			data-testid="perio-voice-dictation-bar"
			className="rounded-xl border border-[var(--line)] bg-[var(--paper)] p-3 space-y-2"
		>
			<div className="flex flex-wrap items-center justify-between gap-2">
				<div className="flex items-center gap-2 min-w-0">
					<DenteButton
						type="button"
						variant={isRecording ? "destructive" : "secondary"}
						size="sm"
						onClick={() => {
							if (!isRecording) {
								clearTranscript();
								lastConsumedTranscriptRef.current = "";
								playSoftEarcon(520);
							}
							void toggleDictation();
						}}
						leftIcon={isRecording ? <MicOff className="w-3.5 h-3.5" /> : <Mic className="w-3.5 h-3.5" />}
					>
						{isRecording ? "Остановить диктовку" : "Диктовать"}
					</DenteButton>

					{activeStep ? (
						<div className="flex items-center gap-1.5 text-xs text-[var(--ink)]">
							<span className="font-semibold">
								{`Зуб ${activeStep.toothNumber}`}
							</span>
							<span className="text-[var(--ink-muted)]">
								· {activeStep.aspect === "buccal" ? "снаружи" : "изнутри"}
							</span>
							{activeStep.targetKind === "implant_sulcus" ? (
								<span className="px-2 py-0.5 rounded-full text-[11px] font-medium bg-[var(--paper-soft)] text-[var(--ink-muted)]">
									Имплантат
								</span>
							) : null}
						</div>
					) : null}
				</div>

				<div className="flex items-center gap-1">
					<DenteButton
						type="button"
						variant="ghost"
						size="sm"
						aria-label="Предыдущий зуб"
						title="Предыдущий зуб"
						onClick={() => applyVoiceCommands([{ type: "prev_step" }], "")}
						leftIcon={<RotateCcw className="w-3.5 h-3.5" />}
					/>
					<DenteButton
						type="button"
						variant="ghost"
						size="sm"
						aria-label="Следующий зуб"
						title="Следующий зуб"
						onClick={() => applyVoiceCommands([{ type: "next_tooth" }], "")}
						leftIcon={<SkipForward className="w-3.5 h-3.5" />}
					/>
				</div>
			</div>

			<form onSubmit={handleSubmitQuickText} className="flex items-center gap-2">
				<input
					type="text"
					value={quickInput}
					onChange={(e) => setQuickInput(e.target.value)}
					placeholder="Например: 3-2-4 кровит, дальше"
					aria-label="Текстовый или голосовой ввод замеров пародонтограммы"
					className="flex-1 min-w-0 h-9 max-md:h-11 px-3 rounded-lg border border-[var(--line)] bg-[var(--paper)] text-sm text-[var(--ink)] placeholder:text-[var(--ink-muted)] focus:outline-none focus:ring-2 focus:ring-[var(--primary)]/30"
				/>
				<DenteButton type="submit" variant="secondary" size="sm" className="max-md:min-h-[44px]">
					Внести
				</DenteButton>
			</form>

			{lastActionLabel ? (
				<div className="flex items-center gap-1.5 text-xs text-[var(--ink-muted)]">
					<CheckCircle2 className="w-3.5 h-3.5 text-[var(--primary)] shrink-0" />
					<span>{lastActionLabel}</span>
				</div>
			) : null}
		</section>
	);
};
