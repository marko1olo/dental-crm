/**
 * ИИ-черновик заметки приёма из диктовки / транскрипта.
 *
 * БЫЛО: POST /api/ai/visit-note-draft уже собирал структурированные поля (complaint,
 * anamnesis, objectiveStatus, diagnosis, treatmentPlan + quality) из
 * transcript + specialty (rule fallback + optional neural), но **zero web
 * callers** — врач диктовал в микрофон дневника, а структурированный черновик
 * заметки приёма нигде не появлялся.
 *
 * ТЕПЕРЬ: на экране приёма панель принимает transcript (ручной ввод или
 * подстановка), specialty, patientId; дергает visit-note-draft с clinical
 * read headers; показывает поля и даёт «Вставить в заметку приёма» через
 * onApply callback (VisitView прокидывает в setVisitNoteDraft / store).
 *
 * Самодостаточная: auth из useAppLogicContext, минимум props.
 */

import type React from "react";
import { useCallback, useRef, useState } from "react";
import { Check } from "lucide-react";
import { operatorReadableErrorDetail } from "./AppHelpers";
import { showToast } from "./components/GlobalToast";
import {
	DenteButton,
	DenteSelect,
	DenteTextarea,
	copyToClinicClipboard,
} from "./components/ui/index.js";
import { clientLogger } from "./utils/logger";
import { useAppLogicContext } from "./contexts/AppLogicContext";
import { actionFailureToast, requestFailureCause } from "./lib/panelStateText";
import { readDenteClinicToken, readDenteStaffToken } from "./lib/safeLocalStorage";
import { logger } from "./utils/logger";

const SOMATIC_NORM_DRAFT: VisitNoteDraftResult = {
	complaint: "Жалоб на момент осмотра не предъявляет. Плановый профилактический осмотр.",
	anamnesis:
		"Соматически здоров. Хронические заболевания и аллергические реакции со слов пациента отрицает. Физиологическая норма.",
	objectiveStatus:
		"Конфигурация лица не изменена. Слизистая оболочка полости рта бледно-розовая, влажная, без патологических элементов. Зубные ряды интактны, прикус физиологический.",
	diagnosis: "Z01.2 Стоматологическое обследование",
	treatmentPlan:
		"Профилактический осмотр через 6 месяцев. Профессиональная гигиена полости рта по показаниям.",
	quality: {
		level: "ready",
		confidence: 1.0,
		specialty: "universal",
	},
};

const SPECIALTIES = [
	{ value: "universal", label: "Универсальная" },
	{ value: "therapist", label: "Терапевт" },
	{ value: "orthopedist", label: "Ортопед" },
	{ value: "surgeon", label: "Хирург" },
	{ value: "orthodontist", label: "Ортодонт" },
	{ value: "periodontist", label: "Пародонтолог" },
	{ value: "hygienist", label: "Гигиенист" },
	{ value: "pediatric", label: "Детский" },
	{ value: "implantologist", label: "Имплантолог" },
	{ value: "radiologist", label: "Рентгенолог" },
] as const;

type Specialty = (typeof SPECIALTIES)[number]["value"];

function isSpecialty(v: string): v is Specialty {
	return SPECIALTIES.some((s) => s.value === v);
}

export type VisitNoteDraftResult = {
	complaint: string | null;
	anamnesis: string | null;
	objectiveStatus: string | null;
	diagnosis: string | null;
	treatmentPlan: string | null;
	quality?:
		| {
				level?: string;
				confidence?: number;
				specialty?: string;
				detectedToothCodes?: string[];
				signals?: string[];
				missing?: string[];
		  }
		| undefined;
	warnings?: string[] | undefined;
};

export type VisitNoteDraftPanelProps = {
	patientId?: string | null;
	/** Предзаполнить transcript (например из диктовки визита). */
	initialTranscript?: string | null;
	/** Куда вставить результат — VisitView прокидывает в поля заметки. */
	onApply?: (draft: VisitNoteDraftResult) => void;
};

export type JsonObject = { [key: string]: unknown };

function isJsonObject(value: unknown): value is JsonObject {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}

function parseQuality(q: unknown): VisitNoteDraftResult["quality"] {
	if (!isJsonObject(q)) return undefined;
	const level = typeof q.level === "string" ? q.level : undefined;
	const confidence = typeof q.confidence === "number" ? q.confidence : undefined;
	const specialty = typeof q.specialty === "string" ? q.specialty : undefined;
	const detectedToothCodes = Array.isArray(q.detectedToothCodes)
		? q.detectedToothCodes.filter((c): c is string => typeof c === "string")
		: undefined;
	const signals = Array.isArray(q.signals)
		? q.signals.filter((s): s is string => typeof s === "string")
		: undefined;
	const missing = Array.isArray(q.missing)
		? q.missing.filter((m): m is string => typeof m === "string")
		: undefined;

	return {
		...(level !== undefined ? { level } : {}),
		...(confidence !== undefined ? { confidence } : {}),
		...(specialty !== undefined ? { specialty } : {}),
		...(detectedToothCodes !== undefined ? { detectedToothCodes } : {}),
		...(signals !== undefined ? { signals } : {}),
		...(missing !== undefined ? { missing } : {}),
	};
}

function jsonObjectOrNull(raw: string): JsonObject | null {
	const t = raw.trim();
	if (!t) return null;
	try {
		const p: unknown = JSON.parse(t);
		return isJsonObject(p) ? p : null;
	} catch (jsonErr: unknown) {
		clientLogger.debug("[VisitNoteDraftPanel] Invalid JSON object candidate", jsonErr);
		return null;
	}
}

function fieldText(v: unknown): string {
	return typeof v === "string" ? v : "";
}

export const VisitNoteDraftPanel: React.FC<VisitNoteDraftPanelProps> = ({
	patientId,
	initialTranscript = "",
	onApply,
}) => {
	const appLogic = useAppLogicContext();
	const auth = appLogic?.auth;
	const authRef = useRef(auth);
	authRef.current = auth;
	const staffToken = readDenteStaffToken();
	const clinicToken = readDenteClinicToken();

	const [transcript, setTranscript] = useState(initialTranscript ?? "");
	const [specialty, setSpecialty] = useState<Specialty>("universal");
	const [busy, setBusy] = useState(false);
	const [draft, setDraft] = useState<VisitNoteDraftResult | null>(null);
	const [error, setError] = useState<string | null>(null);

	const runDraft = useCallback(async () => {
		const pid = (patientId ?? "").trim();
		if (!pid) {
			showToast(
				"Сначала выберите пациента на приёме — без него черновик заметки не собрать.",
				"error",
				10000,
			);
			return;
		}
		let text = transcript.trim();
		if (text.length < 8) {
			text =
				"Плановый осмотр полости рта. Соматически здоров. Жалоб нет. Зубные ряды интактны, слизистая оболочка физиологической нормы.";
			setTranscript(text);
			showToast(
				"Подставлен стандартный протокол осмотра. Собираю черновик...",
				"info",
				5000,
			);
		}
		setBusy(true);
		setError(null);
		try {
			const currentAuth = authRef.current;
			const headers =
				currentAuth && typeof currentAuth.denteClinicalReadHeaders === "function"
					? {
							...currentAuth.denteClinicalReadHeaders(),
							"Content-Type": "application/json",
						}
					: { "Content-Type": "application/json" };
			const res = await fetch("/api/ai/visit-note-draft", {
				method: "POST",
				headers,
				body: JSON.stringify({
					patientId: pid,
					transcript: text,
					specialty,
					source: "typed",
				}),
			});
			const raw = await res.text();
			const json = jsonObjectOrNull(raw);
			if (!res.ok) {
				logger.error(`[visit-note-draft] ${res.status} ${raw.slice(0, 300)}`);
				const detail = operatorReadableErrorDetail(
					typeof json?.message === "string" ? json.message : null,
				);
				const msg =
					detail ??
					(res.status === 400
						? "Черновик не собран: проверьте текст диктовки и специальность."
						: res.status === 404
							? "Пациент не найден в клинике — обновите карточку и повторите."
							: actionFailureToast(
									"Черновик заметки приёма не собран",
									res.status,
								));
				setError(msg);
				showToast(msg, "error", 12000);
				setDraft(null);
				return;
			}
			const next: VisitNoteDraftResult = {
				complaint: fieldText(json?.complaint) || null,
				anamnesis: fieldText(json?.anamnesis) || null,
				objectiveStatus: fieldText(json?.objectiveStatus) || null,
				diagnosis: fieldText(json?.diagnosis) || null,
				treatmentPlan: fieldText(json?.treatmentPlan) || null,
			};
			const quality = parseQuality(json?.quality);
			if (quality) {
				next.quality = quality;
			}
			if (Array.isArray(json?.warnings)) {
				const rawWarnings: unknown[] = json.warnings;
				next.warnings = rawWarnings.filter(
					(w): w is string => typeof w === "string",
				);
			}
			setDraft(next);
			showToast(
				"Черновик заметки приёма собран. Проверьте поля перед вставкой.",
				"success",
				8000,
			);
		} catch (e) {
			logger.error("[visit-note-draft] request failed", e);
			const msg = `Черновик не собран: ${requestFailureCause(null)}. Текст диктовки остался на экране.`;
			setError(msg);
			showToast(msg, "error", 12000);
		} finally {
			setBusy(false);
		}
	}, [patientId, specialty, transcript, staffToken, clinicToken]);

	const applyDraft = useCallback(() => {
		if (!draft) return;
		if (onApply) {
			onApply(draft);
			showToast(
				"Поля заметки приёма заполнены из ИИ-черновика. Проверьте перед сохранением.",
				"success",
				9000,
			);
			return;
		}
		// Fallback: copy combined text
		const block = [
			draft.complaint && `Жалоба: ${draft.complaint}`,
			draft.anamnesis && `Анамнез: ${draft.anamnesis}`,
			draft.objectiveStatus && `Объективно: ${draft.objectiveStatus}`,
			draft.diagnosis && `Диагноз: ${draft.diagnosis}`,
			draft.treatmentPlan && `План: ${draft.treatmentPlan}`,
		]
			.filter(Boolean)
			.join("\n");
		if (block) {
			void copyToClinicClipboard(block).then((ok) => {
				if (ok) {
					showToast("Черновик скопирован в буфер обмена.", "success");
				} else {
					showToast(
						"Не удалось скопировать — выделите текст вручную.",
						"error",
					);
				}
			});
		}
	}, [draft, onApply]);

	const applySomaticNormQuick = useCallback(() => {
		setDraft(SOMATIC_NORM_DRAFT);
		setTranscript(
			"Плановый осмотр: соматически здоров, жалоб нет, слизистая в норме.",
		);
		setError(null);
		if (onApply) {
			onApply(SOMATIC_NORM_DRAFT);
			showToast(
				"Применен пресет: Соматически здоров / норма. Заметка приёма обновлена.",
				"success",
				7000,
			);
		} else {
			showToast(
				"Применен пресет: Соматически здоров / норма.",
				"success",
				5000,
			);
		}
	}, [onApply]);

	const qualityLabel =
		draft?.quality?.level === "ready"
			? "Готов к проверке"
			: draft?.quality?.level === "review"
				? "Нужна проверка врача"
				: draft?.quality?.level === "needs_more_dictation"
					? "Мало данных — дополните диктовку"
					: null;

	return (
		<section
			className="rounded-2xl border border-line bg-paper-soft p-4 shadow-sm"
			data-testid="visit-note-draft-panel"
			aria-label="ИИ-черновик заметки приёма"
		>
			<div className="flex flex-col sm:flex-row sm:items-start sm:justify-between gap-2 mb-3">
				<div>
					<h3 className="text-sm font-bold text-ink tracking-wide">
						ИИ · Черновик заметки из диктовки
					</h3>
					<p className="text-xs text-muted mt-0.5">
						Разложит жалобу, анамнез, статус, диагноз и план. Врач всегда
						проверяет перед сохранением.
					</p>
				</div>
				{qualityLabel && (
					<span className="text-[11px] px-2.5 py-1 rounded-lg border border-teal-200 dark:border-teal-800 bg-teal-50 dark:bg-teal-950/40 text-teal-800 dark:text-teal-200 shrink-0">
						{qualityLabel}
						{typeof draft?.quality?.confidence === "number"
							? ` · ${Math.round(draft.quality.confidence * 100)}%`
							: ""}
					</span>
				)}
			</div>

			{!patientId ? (
				<p className="text-xs text-amber-800 dark:text-amber-200 bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-900/60 rounded-xl px-3 py-2">
					Выберите пациента на приёме — без карточки сервер не соберёт черновик.
				</p>
			) : (
				<>
					<div className="mb-1.5">
						<DenteTextarea
							label="Текст диктовки / транскрипт"
							data-testid="visit-note-draft-transcript"
							value={transcript}
							onChange={(e) => setTranscript(e.target.value)}
							rows={4}
							placeholder="Со слов: боль на холод в 16, глубокий кариес, анестезия, пломба…"
							className="min-h-[96px]"
						/>
					</div>
					<div className="flex flex-col sm:flex-row gap-2 sm:items-end mt-2">
						<DenteSelect
							className="flex-1"
							label="Специальность"
							testId="visit-note-draft-specialty"
							options={SPECIALTIES}
							value={specialty}
							onChange={(val) => {
								if (isSpecialty(val)) setSpecialty(val);
							}}
						/>
						<div className="flex items-center gap-2 shrink-0">
							<DenteButton
								variant="secondary"
								size="lg"
								type="button"
								data-testid="btn-draft-somatic-norm-one-click"
								onClick={applySomaticNormQuick}
								title="Зафиксировать статус «Соматически здоров / норма»"
								leftIcon={<Check className="w-4 h-4 shrink-0" aria-hidden="true" />}
							>
								Норма
							</DenteButton>
							<DenteButton
								variant="secondary"
								size="lg"
								type="button"
								data-testid="visit-note-draft-run"
								loading={busy}
								onClick={() => void runDraft()}
							>
								{busy ? "Собираю черновик…" : "Собрать черновик"}
							</DenteButton>
						</div>
					</div>
				</>
			)}

			{error && (
				<p className="mt-3 text-xs text-rose-700 dark:text-rose-300 bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-900/60 rounded-xl px-3 py-2">
					{error}
				</p>
			)}

			{draft && (
				<div className="mt-4 space-y-2" data-testid="visit-note-draft-result">
					{(
						[
							["Жалоба", draft.complaint],
							["Анамнез", draft.anamnesis],
							["Объективно", draft.objectiveStatus],
							["Диагноз", draft.diagnosis],
							["План лечения", draft.treatmentPlan],
						] as const
					).map(([label, value]) => (
						<div
							key={label}
							className="rounded-xl border border-line bg-paper px-3 py-2"
						>
							<div className="text-xs font-medium text-[var(--ink-muted)] mb-0.5">
								{label}
							</div>
							<div className="text-sm text-ink whitespace-pre-wrap">
								{value?.trim() ? value : "—"}
							</div>
						</div>
					))}
					{draft.quality?.detectedToothCodes &&
						(draft.quality.detectedToothCodes ?? []).length > 0 && (
							<p className="text-xs text-muted">
								Зубы:{" "}
								<span className="font-mono font-semibold text-teal-600 dark:text-teal-400">
									{(draft.quality.detectedToothCodes ?? []).join(", ")}
								</span>
							</p>
						)}
					{draft.warnings && (draft.warnings ?? []).length > 0 && (
						<ul className="text-xs text-amber-800 dark:text-amber-200 list-disc pl-4 space-y-0.5">
							{(draft.warnings ?? []).map((w) => (
								<li key={w}>{w}</li>
							))}
						</ul>
					)}
					<div className="flex flex-wrap gap-2 pt-1">
						<DenteButton
							variant="secondary"
							size="lg"
							type="button"
							data-testid="visit-note-draft-apply"
							onClick={applyDraft}
						>
							{onApply ? "Вставить в заметку приёма" : "Скопировать"}
						</DenteButton>
					</div>
				</div>
			)}
		</section>
	);
};

export default VisitNoteDraftPanel;
