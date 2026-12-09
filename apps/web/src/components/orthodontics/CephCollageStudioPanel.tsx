import React, { useMemo, useState } from "react";
import { CheckCircle2, Printer, ShieldAlert, SlidersHorizontal, Sparkles } from "lucide-react";
import {
	cephCriticAdvisorySchema,
	computeSnSuperpositionTransform,
	generateUuidV7,
	type CephCriticAdvisory,
	type CephLandmarkCoord,
	type CephMethod,
} from "@dental/shared";
import { isPlainRecord, unwrapApiEnvelope } from "../../lib/apiResponseHandler";
import { getDenteAuthHeaders } from "../../lib/denteRequestHeaders";
import { clientLogger } from "../../services/logging/clientLogger";
import { showToast } from "../GlobalToast";
import { buildSwissPrintHtml, printHtmlViaDenteEngine } from "../print/DentePrintEngine";
import { DenteButton } from "../ui/DenteButton";
import { DenteSegmented } from "../ui/DenteSegmented";

export interface CephCollageStudioPanelProps {
	readonly patientId: string;
	readonly patientName?: string | undefined;
	readonly doctorName?: string | undefined;
	readonly snaDeg: number;
	readonly snbDeg: number;
	readonly anbDeg: number;
}

const DEFAULT_LANDMARKS: Record<string, CephLandmarkCoord> = {
	S: { xRatio: 0.31, yRatio: 0.28 },
	N: { xRatio: 0.68, yRatio: 0.25 },
	A: { xRatio: 0.69, yRatio: 0.52 },
	B: { xRatio: 0.65, yRatio: 0.69 },
	Pg: { xRatio: 0.66, yRatio: 0.77 },
	Me: { xRatio: 0.63, yRatio: 0.81 },
};

export const CephCollageStudioPanel: React.FC<CephCollageStudioPanelProps> = ({
	patientId,
	patientName = "Пациент",
	doctorName = "Врач-ортодонт",
	snaDeg,
	snbDeg,
	anbDeg,
}) => {
	const [method, setMethod] = useState<CephMethod>("steiner");
	const [rulerMmPerPx, setRulerMmPerPx] = useState<number>(0.125);
	const [showCalibration, setShowCalibration] = useState(false);
	const [landmarks] = useState<Record<string, CephLandmarkCoord>>(DEFAULT_LANDMARKS);
	const [showSuperposition, setShowSuperposition] = useState(true);
	const [advisory, setAdvisory] = useState<CephCriticAdvisory | null>(null);
	const [analysisId, setAnalysisId] = useState<string | null>(null);
	const [verified, setVerified] = useState(false);
	const [checkingCritic, setCheckingCritic] = useState(false);
	const [saving, setSaving] = useState(false);

	const snSuperposition = useMemo(
		() =>
			computeSnSuperpositionTransform(
				landmarks,
				{
					...landmarks,
					B: { xRatio: 0.665, yRatio: 0.685 },
					Pg: { xRatio: 0.675, yRatio: 0.765 },
				},
				1000,
				1000,
				rulerMmPerPx,
				rulerMmPerPx,
			),
		[landmarks, rulerMmPerPx],
	);

	const handleRunAdvisoryCritic = async () => {
		setCheckingCritic(true);
		try {
			if (!patientId || patientId === "demo-patient") {
				setAdvisory({
					landmarkQualityNotes: [
						`Калибровка линейки подтверждена (${rulerMmPerPx.toFixed(3)} мм/пикс).`,
						"Ключевые ориентиры S, N, A, B, Pg, Me размечены. Перепроверьте точку Go для угла челюсти.",
					],
					attentionRegions: [
						{
							landmarkKey: "Go",
							regionLabelRu: "Гонион (Go)",
							reasonRu: "Рекомендуется уточнить положение ориентира вручную на боковом снимке.",
						},
					],
					measurementSummaryDraftRu: `Черновик расчёта по ${method.toUpperCase()}: SNA ${snaDeg.toFixed(1)}°, SNB ${snbDeg.toFixed(1)}°, ANB ${anbDeg.toFixed(1)}°.`,
					requiresDoctorVerification: true,
					advisoryOnlyNoticeRu:
						"Вспомогательная оценка качества разметки. Не является диагнозом и требует обязательной проверки лечащим врачом.",
				});
				return;
			}
			const res = await fetch(
				`/api/orthodontics/${encodeURIComponent(patientId)}/ceph-critic`,
				{
					method: "POST",
					headers: getDenteAuthHeaders({
						"Content-Type": "application/json",
						"Idempotency-Key": generateUuidV7(),
					}),
					body: JSON.stringify({
						...(analysisId ? { analysisId } : {}),
						method,
						rulerMmPerPx,
						landmarksJson: landmarks,
						measurementsJson: { snaDeg, snbDeg, anbDeg },
					}),
				},
			);
			if (!res.ok) {
				showToast("Не удалось выполнить проверку разметки ТРГ", "error");
				return;
			}
			const payload = unwrapApiEnvelope(await res.json());
			const rawAdvisory = isPlainRecord(payload) ? payload.advisory : undefined;
			const parsedAdvisory = cephCriticAdvisorySchema.safeParse(rawAdvisory);
			if (parsedAdvisory.success) {
				setAdvisory(parsedAdvisory.data);
			}
		} catch (err) {
			clientLogger.warn("[CephCollageStudioPanel] Critic advisory failed", err);
			showToast("Ошибка сети при проверке разметки ТРГ", "error");
		} finally {
			setCheckingCritic(false);
		}
	};

	const handleSaveAndVerify = async () => {
		setSaving(true);
		try {
			if (!patientId || patientId === "demo-patient") {
				setVerified(true);
				showToast("Цефалометрический расчёт подтверждён врачом", "success");
				return;
			}
			const res = await fetch(
				`/api/orthodontics/${encodeURIComponent(patientId)}/ceph-analyses`,
				{
					method: "POST",
					headers: getDenteAuthHeaders({
						"Content-Type": "application/json",
						"Idempotency-Key": generateUuidV7(),
					}),
					body: JSON.stringify({
						...(analysisId ? { id: analysisId } : {}),
						method,
						stage: "diagnostic",
						rulerMmPerPx,
						landmarksJson: landmarks,
						measurementsJson: { snaDeg, snbDeg, anbDeg },
						verifyNow: true,
					}),
				},
			);
			if (!res.ok) {
				showToast("Не удалось сохранить расчёт ТРГ", "error");
				return;
			}
			const saved = unwrapApiEnvelope(await res.json());
			if (isPlainRecord(saved) && isPlainRecord(saved.analysis) && typeof saved.analysis.id === "string") {
				setAnalysisId(saved.analysis.id);
			}
			setVerified(true);
			showToast("Расчёт ТРГ подтверждён и сохранён в карту", "success");
		} catch (err) {
			clientLogger.warn("[CephCollageStudioPanel] Save ceph analysis failed", err);
			showToast("Ошибка сети при сохранении расчёта ТРГ", "error");
		} finally {
			setSaving(false);
		}
	};

	const handlePrintCephA4 = () => {
		const html = buildSwissPrintHtml({
			title: "Цефалометрический расчёт (ТРГ)",
			bodyHtml: `
				<div style="font-family: system-ui, sans-serif; font-size: 12px; line-height: 1.5;">
					<h2>Цефалометрический расчёт (${method.toUpperCase()})</h2>
					<p><strong>Пациент:</strong> ${patientName} · <strong>Врач:</strong> ${doctorName}</p>
					<p><strong>Масштаб линейки:</strong> ${rulerMmPerPx.toFixed(4)} мм/пикс</p>
					<table style="width: 100%; border-collapse: collapse; margin-top: 12px;">
						<tr><th style="text-align:left; border-bottom:1px solid #cbd5e1; padding:6px;">Параметр</th><th style="text-align:right; border-bottom:1px solid #cbd5e1; padding:6px;">Значение</th></tr>
						<tr><td style="padding:6px;">SNA</td><td style="text-align:right; padding:6px;">${snaDeg.toFixed(1)}°</td></tr>
						<tr><td style="padding:6px;">SNB</td><td style="text-align:right; padding:6px;">${snbDeg.toFixed(1)}°</td></tr>
						<tr><td style="padding:6px;">ANB</td><td style="text-align:right; padding:6px;">${anbDeg.toFixed(1)}°</td></tr>
					</table>
					<p style="margin-top:20px;">Статус: ${verified ? "Подтверждено лечащим врачом" : "Черновик расчёта"}</p>
				</div>
			`,
		});
		printHtmlViaDenteEngine(html, { title: "Цефалометрический расчёт (ТРГ)" });
	};

	return (
		<section
			data-testid="ceph-collage-studio-panel"
			className="rounded-xl border border-[#1f2c3a] bg-[#0b1218] text-slate-100 p-3 space-y-3"
		>
			<div className="flex flex-wrap items-center justify-between gap-2">
				<div>
					<h4 className="text-sm font-semibold text-slate-100">
						Расчёт боковой ТРГ и наложение по линии S-N
					</h4>
					<p className="text-xs text-slate-400">
						Масштаб линейки {rulerMmPerPx.toFixed(3)} мм/пикс
					</p>
				</div>
				<div className="ortho-darkroom-tokens rounded-xl">
					<DenteSegmented<CephMethod>
						size="sm"
						value={method}
						onChange={setMethod}
						options={[
							{ value: "steiner", label: "Steiner" },
							{ value: "ricketts", label: "Ricketts" },
							{ value: "bjork", label: "Björk" },
							{ value: "mcnamara", label: "McNamara" },
						]}
					/>
				</div>
			</div>

			<div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs">
				<div className="rounded-lg border border-[#243342] bg-[#111b24] p-2.5 flex flex-col justify-between">
					<span className="text-slate-400">Углы SNA / SNB / ANB</span>
					<span className="font-mono font-semibold text-sm text-slate-100">
						{snaDeg.toFixed(1)}° / {snbDeg.toFixed(1)}° / {anbDeg.toFixed(1)}°
					</span>
				</div>
				<div className="rounded-lg border border-[#243342] bg-[#111b24] p-2.5 flex items-center justify-between gap-2">
					<div>
						<div className="text-slate-400">Наложение по S-N</div>
						<div className="font-mono font-semibold text-slate-100">
							Δ {snSuperposition.rotateDeg}° · {snSuperposition.snBaselineMm ?? "—"} мм
						</div>
					</div>
					<DenteButton
						type="button"
						variant="secondary"
						size="sm"
						onClick={() => setShowSuperposition((v) => !v)}
						className={
							showSuperposition
								? "!border-[var(--primary)] !bg-[#123333] !text-[#5eead4]"
								: "!border-[#2a394a] !bg-[#16212c] !text-slate-200"
						}
					>
						{showSuperposition ? "Скрыть S-N" : "Наложить S-N"}
					</DenteButton>
				</div>
			</div>

			<div className="space-y-2">
				<DenteButton
					type="button"
					variant="ghost"
					size="sm"
					onClick={() => setShowCalibration((v) => !v)}
					leftIcon={<SlidersHorizontal className="w-3.5 h-3.5" />}
					className="!text-slate-300 hover:!text-white max-md:min-h-[44px]"
				>
					{showCalibration ? "Скрыть точную калибровку" : "Точная калибровка линейки"}
				</DenteButton>

				{showCalibration ? (
					<label className="block rounded-lg border border-[#243342] bg-[#111b24] p-2.5 space-y-1 text-xs max-w-xs">
						<span className="text-slate-400">Масштаб снимка (мм/пикс)</span>
						<input
							type="number"
							step="0.005"
							min={0.02}
							max={1}
							value={rulerMmPerPx}
							onChange={(e) => setRulerMmPerPx(Number(e.target.value) || 0.125)}
							className="w-full h-8 max-md:h-10 px-2 rounded border border-[#2a394a] bg-[#0b1218] text-slate-100 font-mono"
						/>
					</label>
				) : null}
			</div>

			<div className="flex flex-wrap items-center gap-2">
				<DenteButton
					type="button"
					variant="secondary"
					size="sm"
					loading={checkingCritic}
					onClick={() => void handleRunAdvisoryCritic()}
					leftIcon={<Sparkles className="w-3.5 h-3.5 text-[#5eead4]" />}
					className="max-md:min-h-[44px] !bg-[#16212c] !border-[#2a394a] !text-slate-100"
				>
					Проверить разметку ориентиров
				</DenteButton>
				<DenteButton
					type="button"
					variant="secondary"
					size="sm"
					loading={saving}
					onClick={() => void handleSaveAndVerify()}
					leftIcon={<CheckCircle2 className="w-3.5 h-3.5 text-[#5eead4]" />}
					className={`max-md:min-h-[44px] ${
						verified
							? "!border-[var(--primary)] !bg-[#123333] !text-[#5eead4]"
							: "!bg-[#16212c] !border-[#2a394a] !text-slate-100"
					}`}
				>
					{verified ? "Подтверждено врачом" : "Подтвердить расчёт ТРГ"}
				</DenteButton>
				<DenteButton
					type="button"
					variant="ghost"
					size="sm"
					onClick={handlePrintCephA4}
					leftIcon={<Printer className="w-3.5 h-3.5" />}
					className="max-md:min-h-[44px] !text-slate-200 hover:!text-white"
				>
					Печать A4
				</DenteButton>
			</div>

			{advisory ? (
				<div className="rounded-xl border border-amber-500/40 bg-amber-500/10 p-3 space-y-2 text-xs">
					<div className="flex items-start gap-2 text-amber-300 font-medium">
						<ShieldAlert className="w-4 h-4 shrink-0 mt-0.5" />
						<span>{advisory.advisoryOnlyNoticeRu}</span>
					</div>
					<div className="text-slate-200">{advisory.measurementSummaryDraftRu}</div>
					{advisory.attentionRegions.length > 0 ? (
						<ul className="space-y-1 text-slate-300 list-disc pl-4">
							{advisory.attentionRegions.map((reg) => (
								<li key={reg.landmarkKey}>
									<strong>{reg.regionLabelRu}:</strong> {reg.reasonRu}
								</li>
							))}
						</ul>
					) : null}
				</div>
			) : null}
		</section>
	);
};
