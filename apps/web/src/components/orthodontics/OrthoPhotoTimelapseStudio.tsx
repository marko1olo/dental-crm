import React, { useCallback, useEffect, useState } from "react";
import { Film, ShieldCheck } from "lucide-react";
import { formatClinicDate } from "@dental/shared";
import { useAppStore } from "../../store/appStore";
import { clientLogger } from "../../services/logging/clientLogger";
import {
	exportOrthoTimelapseApi,
	fetchPatientOrthoTimelapseApi,
	type OrthoTimelapseExportRecord,
} from "../../services/orthodonticsApi";
import { showToast } from "../GlobalToast";
import { DenteButton } from "../ui/DenteButton";
import { DenteInput } from "../ui/DenteInput";
import { DenteSegmented } from "../ui/DenteSegmented";
import { DenteSlider } from "../ui/DenteSlider";

export interface OrthoPhotoTimelapseStudioProps {
	readonly patientId: string;
	readonly exportActionRef?: React.MutableRefObject<(() => void) | null> | undefined;
	readonly onExportingChange?: ((loading: boolean) => void) | undefined;
	readonly hideInlineExportButton?: boolean | undefined;
}

const TIMELAPSE_MILESTONES: ReadonlyArray<{
	readonly step: number;
	readonly labelRu: string;
	readonly subtitleRu: string;
	readonly archCurveSag: number;
	readonly alignmentPct: number;
}> = [
	{ step: 0, labelRu: "Старт", subtitleRu: "Исходная скученность", archCurveSag: 16, alignmentPct: 18 },
	{ step: 1, labelRu: "Месяц 3", subtitleRu: "Нивелирование дуги", archCurveSag: 10, alignmentPct: 48 },
	{ step: 2, labelRu: "Месяц 6", subtitleRu: "Закрытие трем", archCurveSag: 5, alignmentPct: 78 },
	{ step: 3, labelRu: "Финал", subtitleRu: "Выровненный ряд", archCurveSag: 1, alignmentPct: 98 },
];

export const OrthoPhotoTimelapseStudio: React.FC<OrthoPhotoTimelapseStudioProps> = ({
	patientId,
	exportActionRef,
	onExportingChange,
	hideInlineExportButton = false,
}) => {
	const [audienceScope, setAudienceScope] = useState<"patient_private" | "clinic_portfolio_public">("patient_private");
	const [cropPreset, setCropPreset] = useState<"intraoral_occlusal" | "smile_macro" | "full_face_blurred">("intraoral_occlusal");
	const [eyeBlurApplied, setEyeBlurApplied] = useState(true);
	const [consentSignatureId, setConsentSignatureId] = useState("");
	const [activeMilestoneIdx, setActiveMilestoneIdx] = useState<number>(3);
	const [exporting, setExporting] = useState(false);
	const [statusMessage, setStatusMessage] = useState<string | null>(null);
	const [errorMessage, setErrorMessage] = useState<string | null>(null);
	const [savedExports, setSavedExports] = useState<readonly OrthoTimelapseExportRecord[]>([]);
	const [historyError, setHistoryError] = useState<string | null>(null);
	const clinicTimezone = useAppStore(
		(s) => s.clinicProfileDraft?.timezone ?? s.dashboard?.clinicSettings?.profile?.timezone ?? null,
	);

	const loadSavedTimelapses = useCallback(
		async (signal?: AbortSignal) => {
			if (!patientId || patientId === "demo-patient") {
				setSavedExports([]);
				setHistoryError(null);
				return;
			}
			try {
				const list = await fetchPatientOrthoTimelapseApi(
					patientId,
					signal ? { signal } : undefined,
				);
				if (signal?.aborted) return;
				setSavedExports(list);
				setHistoryError(null);
			} catch (err: unknown) {
				if (signal?.aborted || (err instanceof DOMException && err.name === "AbortError")) {
					return;
				}
				clientLogger.warn("[OrthoPhotoTimelapseStudio] Failed to load timelapse history", err);
				setHistoryError(
					err instanceof Error ? err.message : "Не удалось загрузить историю таймлапсов.",
				);
			}
		},
		[patientId],
	);

	useEffect(() => {
		const controller = new AbortController();
		void loadSavedTimelapses(controller.signal);
		return () => controller.abort();
	}, [loadSavedTimelapses]);

	const activeMilestone = TIMELAPSE_MILESTONES[activeMilestoneIdx] ?? TIMELAPSE_MILESTONES[3];

	const handleExport = useCallback(async () => {
		setExporting(true);
		setErrorMessage(null);
		setStatusMessage(null);
		try {
			if (!patientId || patientId === "demo-patient") {
				if (audienceScope === "clinic_portfolio_public" && !consentSignatureId.trim()) {
					setErrorMessage(
						"Для публикации в портфолио клиники необходимо действующее согласие пациента по ст. 152.1 ГК РФ.",
					);
					return;
				}
				setStatusMessage("Коллаж динамики «До и После» подготовлен с защитой приватности");
				showToast("Таймлапс лечения сформирован", "success");
				return;
			}

			await exportOrthoTimelapseApi(patientId, {
				audienceScope,
				...(consentSignatureId.trim()
					? { consentSignatureId: consentSignatureId.trim() }
					: {}),
				eyeBlurApplied,
				cropPreset,
				frameIds: ["baseline-step-1", "current-step"],
				exportFormat: "collage_png",
			});
			setStatusMessage("Таймлапс сохранён в карточке пациента");
			void loadSavedTimelapses();
			showToast("Таймлапс сформирован и сохранён в карте", "success");
		} catch (err) {
			clientLogger.warn("[OrthoPhotoTimelapseStudio] Export failed", err);
			const errMsg =
				err instanceof Error && err.message
					? err.message
					: "Не удалось сформировать таймлапс";
			setErrorMessage(errMsg);
		} finally {
			setExporting(false);
		}
	}, [audienceScope, consentSignatureId, cropPreset, eyeBlurApplied, patientId]);

	useEffect(() => {
		onExportingChange?.(exporting);
	}, [exporting, onExportingChange]);

	useEffect(() => {
		if (!exportActionRef) return;
		exportActionRef.current = () => {
			void handleExport();
		};
		return () => {
			exportActionRef.current = null;
		};
	}, [exportActionRef, handleExport]);

	return (
		<section
			data-testid="ortho-timelapse-studio"
			className="rounded-xl border border-[var(--line)] bg-[var(--paper)] p-3 space-y-3"
		>
			<div className="flex flex-wrap items-center justify-between gap-2">
				<div className="flex items-center gap-2">
					<Film className="w-4 h-4 text-[var(--primary-text)]" />
					<div>
						<h4 className="text-sm font-semibold text-[var(--ink)]">
							Фото-таймлапс динамики лечения
						</h4>
						<p className="text-xs text-[var(--ink-muted)]">
							Серия снимков по этапам лечения с выбором кадрирования и доступа
						</p>
					</div>
				</div>
			</div>

			<div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs">
				<div className="space-y-1.5">
					<span className="text-[var(--ink-muted)]">Назначение экспорта</span>
					<DenteSegmented<"patient_private" | "clinic_portfolio_public">
						size="sm"
						fullWidth
						value={audienceScope}
						onChange={setAudienceScope}
						options={[
							{ value: "patient_private", label: "Личный архив пациента" },
							{ value: "clinic_portfolio_public", label: "Портфолио клиники" },
						]}
					/>
				</div>

				<div className="space-y-1.5">
					<span className="text-[var(--ink-muted)]">Кадрирование серии</span>
					<DenteSegmented<"intraoral_occlusal" | "smile_macro" | "full_face_blurred">
						size="sm"
						fullWidth
						value={cropPreset}
						onChange={(next) => {
							setCropPreset(next);
							setEyeBlurApplied(next === "full_face_blurred");
						}}
						options={[
							{ value: "intraoral_occlusal", label: "Зубные ряды" },
							{ value: "smile_macro", label: "Улыбка" },
							{ value: "full_face_blurred", label: "Лицо (без глаз)" },
						]}
					/>
				</div>
			</div>

			<div className="rounded-xl border border-[rgba(150,180,172,0.28)] bg-[var(--palette-graphite-950)] text-[var(--palette-graphite-100)] p-3 space-y-3" data-testid="ortho-timelapse-preview">
				<div className="flex flex-wrap items-center justify-between gap-2 text-xs">
					<span className="font-semibold text-[var(--palette-graphite-100)]">
						Предпросмотр динамики: {activeMilestone?.labelRu ?? "Финал"}
					</span>
					<span className="text-[var(--palette-graphite-300)]">
						{activeMilestone?.subtitleRu ?? "Выровненный ряд"} · выравнивание {activeMilestone?.alignmentPct ?? 98}%
					</span>
				</div>

				<div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
					<div className="rounded-lg border border-[rgba(150,180,172,0.28)] bg-[var(--palette-graphite-900)] p-2.5 space-y-1.5">
						<div className="flex items-center justify-between text-[11px] text-[var(--palette-graphite-300)]">
							<span>До (Старт)</span>
							<span>Исходная дуга</span>
						</div>
						<svg viewBox="0 0 260 96" className="w-full h-24 rounded bg-[var(--palette-graphite-950)]" role="img" aria-label="Кадр до начала лечения">
							{cropPreset === "full_face_blurred" ? (
								<rect x="44" y="10" width="172" height="18" rx="6" fill="var(--palette-graphite-750)" opacity="0.7" />
							) : null}
							<path
								d="M 38 66 Q 130 34 222 66"
								fill="none"
								stroke="#64748b"
								strokeWidth="1.5"
								strokeDasharray="4 3"
							/>
							{[
								{ x: 52, y: 58, r: -10 },
								{ x: 82, y: 44, r: 8 },
								{ x: 112, y: 48, r: -6 },
								{ x: 148, y: 46, r: 7 },
								{ x: 178, y: 44, r: -9 },
								{ x: 208, y: 58, r: 10 },
							].map((t, idx) => (
								<rect
									key={idx}
									x={t.x - 10}
									y={t.y - 12}
									width="20"
									height="24"
									rx="5"
									transform={`rotate(${t.r} ${t.x} ${t.y})`}
									fill="#cbd5e1"
									stroke="#94a3b8"
									strokeWidth="1.2"
								/>
							))}
						</svg>
					</div>

					<div className="rounded-lg border border-[var(--palette-teal-800)] bg-[var(--palette-graphite-900)] p-2.5 space-y-1.5">
						<div className="flex items-center justify-between text-[11px] text-[var(--palette-teal-300)]">
							<span>{activeMilestone?.labelRu ?? "Финал"}</span>
							<span>{cropPreset === "full_face_blurred" ? "Скрытие зоны глаз" : "Выбранный этап"}</span>
						</div>
						<svg viewBox="0 0 260 96" className="w-full h-24 rounded bg-[var(--palette-graphite-950)]" role="img" aria-label="Кадр выбранного этапа лечения">
							{cropPreset === "full_face_blurred" ? (
								<rect x="44" y="10" width="172" height="18" rx="6" fill="#14b8a6" opacity="0.35" />
							) : null}
							<path
								d="M 38 64 Q 130 28 222 64"
								fill="none"
								stroke="#5eead4"
								strokeWidth="2"
							/>
							{[0, 1, 2, 3, 4, 5].map((idx) => {
								const sag = activeMilestone?.archCurveSag ?? 1;
								const startXs = [52, 82, 112, 148, 178, 208];
								const endXs = [54, 84, 115, 145, 176, 206];
								const startYs = [58, 44, 48, 46, 44, 58];
								const endYs = [55, 44, 38, 38, 44, 55];
								const startRot = [-10, 8, -6, 7, -9, 10];
								const progress = activeMilestoneIdx / 3;
								const sx = startXs[idx] ?? 130;
								const ex = endXs[idx] ?? 130;
								const sy = startYs[idx] ?? 48;
								const ey = endYs[idx] ?? 44;
								const sr = startRot[idx] ?? 0;
								const cx = sx + (ex - sx) * progress;
								const cy = sy + (ey - sy) * progress + (idx % 2 === 0 ? sag * 0.15 : -sag * 0.1);
								const rot = sr * (1 - progress);
								return (
									<rect
										key={idx}
										x={cx - 10}
										y={cy - 12}
										width="20"
										height="24"
										rx="5"
										transform={`rotate(${rot.toFixed(1)} ${cx.toFixed(1)} ${cy.toFixed(1)})`}
										fill="#f1f5f9"
										stroke="#5eead4"
										strokeWidth="1.2"
									/>
								);
							})}
						</svg>
					</div>
				</div>

				<div className="space-y-2">
					<div className="grid grid-cols-4 gap-1.5">
						{TIMELAPSE_MILESTONES.map((ms, idx) => (
							<DenteButton
								key={ms.step}
								type="button"
								variant="secondary"
								size="sm"
								onClick={() => setActiveMilestoneIdx(idx)}
								className={`max-md:min-h-[44px] ${
									activeMilestoneIdx === idx
										? "!border-[var(--palette-teal-300)] !bg-[var(--palette-teal-900)] !text-[var(--palette-teal-300)] font-semibold"
										: "!border-[rgba(150,180,172,0.28)] !bg-[var(--palette-graphite-800)] !text-[var(--palette-graphite-200)] hover:!bg-[var(--palette-graphite-750)]"
								}`}
							>
								{ms.labelRu}
							</DenteButton>
						))}
					</div>
					<DenteSlider
						min={0}
						max={3}
						step={1}
						value={activeMilestoneIdx}
						onChange={setActiveMilestoneIdx}
						ariaLabel="Этап таймлапса лечения"
						showValueBadge={false}
					/>
				</div>
			</div>

			{audienceScope === "clinic_portfolio_public" ? (
				<div className="flex items-center gap-2 text-xs">
					<ShieldCheck className="w-4 h-4 text-[var(--primary-text)] shrink-0" />
					<DenteInput
						type="text"
						value={consentSignatureId}
						onChange={(e) => setConsentSignatureId(e.target.value)}
						placeholder="Номер подписанного согласия пациента на публикацию (ст. 152.1 ГК РФ)"
						containerClassName="flex-1"
						className="text-xs"
					/>
				</div>
			) : null}

			{errorMessage ? (
				<div className="rounded-lg border border-[var(--bad-fg)]/30 bg-[var(--bad-bg)] px-3 py-2 text-xs text-[var(--bad-fg)]">
					{errorMessage}
				</div>
			) : null}

			{statusMessage ? (
				<div className="rounded-lg border border-[var(--primary)]/30 bg-[var(--teal-soft)] px-3 py-2 text-xs text-[var(--primary-text)]">
					{statusMessage}
				</div>
			) : null}

			{historyError ? (
				<div className="rounded-lg border border-[var(--danger-line,var(--line))] bg-[var(--danger-soft,var(--paper-soft))] px-3 py-2 flex items-center justify-between gap-2 text-xs text-[var(--danger-ink,var(--ink))]">
					<span>{historyError}</span>
					<DenteButton
						type="button"
						variant="secondary"
						size="sm"
						onClick={() => void loadSavedTimelapses()}
					>
						Повторить
					</DenteButton>
				</div>
			) : null}

			{savedExports.length > 0 ? (
				<div
					data-testid="ortho-timelapse-history"
					className="rounded-lg border border-[var(--line)] bg-[var(--paper-soft)] p-2.5 space-y-1.5 text-xs"
				>
					<div className="font-semibold text-[var(--ink)]">
						Сохранённые таймлапсы ({savedExports.length})
					</div>
					<ul className="m-0 p-0 list-none space-y-1">
						{savedExports.slice(0, 5).map((item) => (
							<li
								key={item.id}
								className="flex flex-wrap items-center justify-between gap-2 text-[var(--ink-muted)]"
							>
								<span className="text-[var(--ink)] font-medium">
									{item.exportFormat.toUpperCase()} ·{" "}
									{item.audienceScope === "clinic_portfolio_public"
										? "Портфолио клиники"
										: "Личный архив"}
								</span>
								<span className="font-mono">{formatClinicDate(item.createdAt, { timeZone: clinicTimezone })}</span>
							</li>
						))}
					</ul>
				</div>
			) : null}

			{!hideInlineExportButton ? (
				<div className="flex justify-end">
					<DenteButton
						type="button"
						variant="primary"
						size="md"
						loading={exporting}
						onClick={() => void handleExport()}
						leftIcon={<Film className="w-4 h-4" />}
						className="w-full sm:w-auto max-md:min-h-[44px]"
					>
						Сформировать таймлапс
					</DenteButton>
				</div>
			) : null}
		</section>
	);
};
