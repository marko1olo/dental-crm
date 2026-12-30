import React, { useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import { Activity, Check, CheckCircle2, FileText, X } from "lucide-react";
import {
	canAccessGnathologyModule,
	generateUuidV7,
	GNATHO_SPLINT_LABELS,
	rublesToKopecks,
	type GnathoMuscleKey,
	type GnathoMusclePalpation,
	type GnathoOcclusiogramContact,
	type GnathoOpeningTrajectory,
	type GnathoSplintType,
	type GnathoTmjNoises,
	type ServiceCatalogItem,
} from "@dental/shared";
import { isPlainRecord, unwrapApiEnvelope } from "../../lib/apiResponseHandler";
import { getDenteAuthHeaders } from "../../lib/denteRequestHeaders";
import { isDemoShowcaseMode } from "../../lib/demoMode";
import { clientLogger } from "../../services/logging/clientLogger";
import { useAppStore } from "../../store/appStore";
import { showToast } from "../GlobalToast";
import { DenteButton } from "../ui/DenteButton";
import { DenteCheckbox } from "../ui/DenteCheckbox";
import { DenteInput } from "../ui/DenteInput";
import { DenteSelect } from "../ui/DenteSelect";
import { DenteSegmented } from "../ui/DenteSegmented";
import { DenteSlider } from "../ui/DenteSlider";
import { DenteTextarea } from "../ui/DenteTextarea";
import { ResponsiveModalSurface } from "../ui/ResponsiveModalSurface";

export interface GnathoTmjStudioModalProps {
	readonly isOpen: boolean;
	readonly onClose: () => void;
	readonly patientId: string;
	readonly patientName?: string | undefined;
	readonly visitId?: string | undefined;
	readonly clinicMode?: string | null | undefined;
	readonly staffRole?: string | null | undefined;
	readonly specialty?: string | null | undefined;
	readonly gnathologyEnabled?: boolean | undefined;
}

type MobileSection = "joint" | "muscles" | "occlusion" | "splint";

const DEFAULT_MUSCLES: GnathoMusclePalpation = {
	masseterLeft: 0,
	masseterRight: 0,
	temporalisLeft: 0,
	temporalisRight: 0,
	medialPterygoidLeft: 0,
	medialPterygoidRight: 0,
	lateralPterygoidLeft: 0,
	lateralPterygoidRight: 0,
	digastricLeft: 0,
	digastricRight: 0,
};

const DEFAULT_NOISES: GnathoTmjNoises = {
	leftClickOpening: false,
	leftClickClosing: false,
	leftCrepitus: false,
	rightClickOpening: false,
	rightClickClosing: false,
	rightCrepitus: false,
};

const TRAJECTORY_OPTIONS: ReadonlyArray<{ value: GnathoOpeningTrajectory; label: string }> = [
	{ value: "straight", label: "Прямая" },
	{ value: "deviation_left", label: "Девиация влево" },
	{ value: "deviation_right", label: "Девиация вправо" },
	{ value: "deflection_left", label: "Дефлексия влево" },
	{ value: "deflection_right", label: "Дефлексия вправо" },
	{ value: "s_curve", label: "S-образная" },
];

const OCCLUSAL_FDI_OPTIONS = [
	"17", "16", "15", "14", "11", "21", "24", "25", "26", "27",
	"37", "36", "35", "34", "44", "45", "46", "47",
] as const;

const SPLINT_TYPE_ORDER: readonly GnathoSplintType[] = [
	"michigan",
	"repositioning",
	"deprogrammer",
	"night_guard",
];

const MUSCLE_PAIRS: ReadonlyArray<{
	readonly labelRu: string;
	readonly leftKey: GnathoMuscleKey;
	readonly rightKey: GnathoMuscleKey;
}> = [
	{ labelRu: "Жевательная", leftKey: "masseterLeft", rightKey: "masseterRight" },
	{ labelRu: "Височная", leftKey: "temporalisLeft", rightKey: "temporalisRight" },
	{ labelRu: "Медиальная крыловидная", leftKey: "medialPterygoidLeft", rightKey: "medialPterygoidRight" },
	{ labelRu: "Латеральная крыловидная", leftKey: "lateralPterygoidLeft", rightKey: "lateralPterygoidRight" },
	{ labelRu: "Двубрюшная", leftKey: "digastricLeft", rightKey: "digastricRight" },
];

export function resolveGnathoSplintFeeKopecks(
	serviceCatalog: readonly ServiceCatalogItem[] | undefined,
	splintType: GnathoSplintType | null,
	isDemo: boolean,
): number {
	if (!splintType) return 0;
	if (Array.isArray(serviceCatalog) && serviceCatalog.length > 0) {
		const splintItem = serviceCatalog.find((item) => {
			const label = `${item.title ?? ""} ${item.name ?? ""}`.toLowerCase();
			return item.active !== false && /сплинт|мичиган|капа|шина|окклюзионн/.test(label);
		});
		if (splintItem) {
			const kopecks =
				typeof splintItem.basePriceKopecks === "number" && splintItem.basePriceKopecks > 0
					? splintItem.basePriceKopecks
					: typeof splintItem.priceKopecks === "number" && splintItem.priceKopecks > 0
						? splintItem.priceKopecks
						: typeof splintItem.basePriceRub === "number" && splintItem.basePriceRub > 0
							? rublesToKopecks(splintItem.basePriceRub)
							: 0;
			if (kopecks > 0) return kopecks;
		}
	}
	return isDemo ? 2_800_000 : 0;
}

async function parseGnathoErrorMessage(res: Response, fallback: string): Promise<string> {
	try {
		const rawErr: unknown = await res.json();
		const unwrappedErr = unwrapApiEnvelope(rawErr);
		if (isPlainRecord(unwrappedErr) && typeof unwrappedErr.message === "string" && unwrappedErr.message.trim()) {
			return unwrappedErr.message;
		}
		if (isPlainRecord(rawErr) && typeof rawErr.message === "string" && rawErr.message.trim()) {
			return rawErr.message;
		}
	} catch (parseErr) {
		clientLogger.warn("Gnathology error JSON parse failed", { parseErr });
	}
	return fallback;
}

function buildInitialContacts(): GnathoOcclusiogramContact[] {
	return isDemoShowcaseMode()
		? [
				{
					toothFdi: "16",
					cusp: "buccal",
					intensity: 2,
					isPremature: true,
					isBalancingInterference: false,
				},
			]
		: [];
}

function buildInitialCentricNote(): string {
	return isDemoShowcaseMode()
		? "Регистрация ЦС депрограмматором с минимальным разобщением"
		: "";
}

export const GnathoTmjStudioModal: React.FC<GnathoTmjStudioModalProps> = ({
	isOpen,
	onClose,
	patientId,
	patientName,
	visitId,
	clinicMode,
	staffRole,
	specialty,
	gnathologyEnabled,
}) => {
	const allowed = useMemo(
		() =>
			canAccessGnathologyModule({
				clinicMode,
				staffRole,
				specialty,
				gnathologyEnabled,
			}),
		[clinicMode, gnathologyEnabled, specialty, staffRole],
	);

	const chartUid = useId().replace(/:/g, "");
	const [mobileSection, setMobileSection] = useState<MobileSection>("joint");
	const [vasPainScore, setVasPainScore] = useState<number>(0);
	const [maxOpeningInput, setMaxOpeningInput] = useState<string>("40");
	const [trajectory, setTrajectory] = useState<GnathoOpeningTrajectory>("straight");
	const [noises, setNoises] = useState<GnathoTmjNoises>(DEFAULT_NOISES);
	const [muscles, setMuscles] = useState<GnathoMusclePalpation>(DEFAULT_MUSCLES);
	const [contacts, setContacts] = useState<GnathoOcclusiogramContact[]>(buildInitialContacts);
	const [newContactTooth, setNewContactTooth] = useState<string>("");
	const [contactToothError, setContactToothError] = useState<string | null>(null);
	const [centricNote, setCentricNote] = useState<string>(buildInitialCentricNote);
	const [splintType, setSplintType] = useState<GnathoSplintType | null>(null);
	const [createLabOrder, setCreateLabOrder] = useState<boolean>(false);
	const [vasHistory, setVasHistory] = useState<Array<{ id: string; recordedAt: string; vasPainScore: number }>>([]);
	const [saving, setSaving] = useState(false);
	const [loadError, setLoadError] = useState<string | null>(null);
	const [saveError, setSaveError] = useState<string | null>(null);
	const loadAbortRef = useRef<AbortController | null>(null);

	const resetDraft = useCallback(() => {
		setMobileSection("joint");
		setVasPainScore(0);
		setMaxOpeningInput("40");
		setTrajectory("straight");
		setNoises(DEFAULT_NOISES);
		setMuscles(DEFAULT_MUSCLES);
		setContacts(buildInitialContacts());
		setNewContactTooth("");
		setContactToothError(null);
		setCentricNote(buildInitialCentricNote());
		setSplintType(null);
		setCreateLabOrder(false);
		setVasHistory([]);
		setLoadError(null);
		setSaveError(null);
	}, []);

	const handleClose = useCallback(() => {
		loadAbortRef.current?.abort();
		resetDraft();
		onClose();
	}, [onClose, resetDraft]);

	const serviceCatalog = useAppStore((s) => s.dashboard?.serviceCatalog);
	const splintFeeKopecks = useMemo(
		() => resolveGnathoSplintFeeKopecks(serviceCatalog, splintType, isDemoShowcaseMode()),
		[serviceCatalog, splintType],
	);

	const loadAssessments = useCallback(
		async (signal?: AbortSignal, syncVasFromLatest = true) => {
			if (!isOpen || !allowed || !patientId || patientId === "demo-patient") {
				setLoadError(null);
				return;
			}
			setLoadError(null);
			try {
				const res = await fetch(
					`/api/gnathology/patients/${encodeURIComponent(patientId)}/assessments`,
					{ headers: getDenteAuthHeaders(), ...(signal ? { signal } : {}) },
				);
				if (signal?.aborted) return;
				if (!res.ok) {
					const msg = await parseGnathoErrorMessage(
						res,
						`Не удалось загрузить гнатологические осмотры (${res.status})`,
					);
					if (!signal?.aborted) {
						setLoadError(msg);
					}
					return;
				}
				const data = unwrapApiEnvelope(await res.json());
				if (signal?.aborted) return;
				if (isPlainRecord(data) && Array.isArray(data.vasTimeline)) {
					const parsedTimeline = data.vasTimeline.flatMap((row) =>
						isPlainRecord(row) &&
						typeof row.id === "string" &&
						typeof row.recordedAt === "string" &&
						typeof row.vasPainScore === "number"
							? [{ id: row.id, recordedAt: row.recordedAt, vasPainScore: row.vasPainScore }]
							: [],
					);
					setVasHistory(parsedTimeline);
					const latest = parsedTimeline[parsedTimeline.length - 1];
					if (syncVasFromLatest && latest) {
						setVasPainScore(Math.max(0, Math.min(10, latest.vasPainScore)));
					}
				}
			} catch (err) {
				if (err instanceof DOMException && err.name === "AbortError") {
					return;
				}
				clientLogger.warn("Gnathology assessments load failed", { err });
				if (!signal?.aborted) {
					setLoadError("Нет связи с сервером — не удалось загрузить осмотры ВНЧС.");
				}
			}
		},
		[allowed, isOpen, patientId],
	);

	useEffect(() => {
		if (!isOpen) {
			loadAbortRef.current?.abort();
			resetDraft();
			return;
		}
		resetDraft();
		const controller = new AbortController();
		loadAbortRef.current = controller;
		void loadAssessments(controller.signal, true);
		return () => {
			controller.abort();
		};
	}, [isOpen, patientId, loadAssessments, resetDraft]);

	// Mandate 8n: 0px UI footprint for solo_doctor and general therapists
	if (!allowed || !isOpen) {
		return null;
	}

	const cycleMuscleScore = (key: GnathoMuscleKey) => {
		setMuscles((prev) => ({
			...prev,
			[key]: (prev[key] + 1) % 4,
		}));
	};

	const handleSave = async () => {
		setSaveError(null);
		if (!patientId) {
			const msg = "Не выбран пациент — сохранение карты ВНЧС невозможно.";
			setSaveError(msg);
			showToast(msg, "error");
			return;
		}
		const trimmedOpening = maxOpeningInput.trim();
		let parsedMaxOpeningMm: number | null = null;
		if (trimmedOpening.length > 0) {
			const candidate = Number(trimmedOpening.replace(",", "."));
			if (!Number.isFinite(candidate) || candidate < 0 || candidate > 90) {
				setSaveError("Укажите открывание рта числом от 0 до 90 мм или оставьте поле пустым.");
				return;
			}
			parsedMaxOpeningMm = candidate;
		}

		setSaving(true);
		try {
			if (patientId === "demo-patient" && isDemoShowcaseMode()) {
				showToast("Карта ВНЧС сохранена", "success");
				handleClose();
				return;
			}
			const res = await fetch(
				`/api/gnathology/patients/${encodeURIComponent(patientId)}/assessments`,
				{
					method: "POST",
					headers: getDenteAuthHeaders({
						"Content-Type": "application/json",
						"Idempotency-Key": generateUuidV7(),
					}),
					body: JSON.stringify({
						visitId: visitId ?? null,
						vasPainScore,
						maxOpeningMm: parsedMaxOpeningMm,
						openingTrajectory: trajectory,
						tmjNoisesJson: noises,
						musclePalpationJson: muscles,
						occlusiogramContactsJson: contacts,
						centricRelationNote: centricNote,
						splintType,
						splintFeeKopecks,
						createSplintLabOrder: Boolean(splintType && createLabOrder),
					}),
				},
			);
			if (!res.ok) {
				const msg = await parseGnathoErrorMessage(
					res,
					`Не удалось сохранить гнатологический осмотр (${res.status})`,
				);
				setSaveError(msg);
				showToast(msg, "error");
				return;
			}
			showToast(
				splintType && createLabOrder
					? "Карта ВНЧС и наряд на шину сохранены"
					: "Карта ВНЧС сохранена",
				"success",
			);
			await loadAssessments(loadAbortRef.current?.signal, false);
		} catch (err) {
			clientLogger.warn("[GnathoTmjStudioModal] Save assessment failed", err);
			const msg = "Нет связи с сервером — не удалось сохранить карту ВНЧС. Черновик остался в окне.";
			setSaveError(msg);
			showToast(msg, "error");
		} finally {
			setSaving(false);
		}
	};

	const showSection = (sec: MobileSection) => mobileSection === sec;
	const subtitle = patientName?.trim()
		? `${patientName.trim()} · Сустав, мышцы и окклюзия`
		: "Сустав, мышцы и окклюзия";

	return (
		<ResponsiveModalSurface
			open={isOpen}
			onClose={handleClose}
			title="Гнатология и сустав ВНЧС"
			subtitle={subtitle}
			size="xl"
			testId="gnatho-tmj-studio-modal"
			footer={
				<div className="flex flex-row items-center justify-end gap-2.5 w-full">
					<DenteButton
						type="button"
						variant="secondary"
						size="md"
						onClick={handleClose}
						className="shrink-0 max-md:min-h-[44px]"
					>
						Отмена
					</DenteButton>
					<DenteButton
						type="button"
						variant="primary"
						size="md"
						loading={saving}
						onClick={() => void handleSave()}
						className="flex-1 sm:flex-initial max-md:min-h-[44px]"
					>
						Сохранить карту ВНЧС
					</DenteButton>
				</div>
			}
		>
			<div className="space-y-3 pb-2">
				{saveError ? (
					<div
						role="alert"
						data-testid="gnatho-save-error-banner"
						className="rounded-xl border border-[var(--bad-fg)] bg-[var(--bad-bg)] px-3.5 py-2.5 text-xs text-[var(--bad-fg)]"
					>
						{saveError}
					</div>
				) : null}
				{loadError ? (
					<div
						role="alert"
						data-testid="gnatho-error-banner"
						className="rounded-xl border border-[var(--bad-fg)] bg-[var(--bad-bg)] px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs text-[var(--bad-fg)]"
					>
						<span>{loadError}</span>
						<DenteButton
							type="button"
							variant="secondary"
							size="sm"
							onClick={() => void loadAssessments(loadAbortRef.current?.signal, true)}
						>
							Повторить
						</DenteButton>
					</div>
				) : null}
				<div className="md:hidden">
					<DenteSegmented<MobileSection>
						size="sm"
						fullWidth
						mobileLayout="grid2"
						value={mobileSection}
						onChange={setMobileSection}
						options={[
							{ value: "joint", label: "Сустав" },
							{ value: "muscles", label: "Мышцы" },
							{ value: "occlusion", label: "Окклюзия" },
							{ value: "splint", label: "Капа" },
						]}
					/>
				</div>

				{/* Desktop: clean 2x2 grid; Mobile: Segmented active card */}
				<div className="grid grid-cols-1 md:grid-cols-2 gap-3">
					{/* Block 1: Joint Opening, Sounds & Pain */}
					<section
						className={`rounded-xl border border-[var(--line)] bg-[var(--paper)] p-3.5 space-y-3 ${
							showSection("joint") ? "block" : "hidden md:block"
						}`}
					>
						<h4 className="text-sm font-semibold text-[var(--ink)] flex items-center gap-2">
							<Activity className="w-4 h-4 text-[var(--primary-text)]" />
							<span>Сустав и открывание рта</span>
						</h4>
						<div className="grid grid-cols-2 gap-2.5 text-xs">
							<DenteInput
								label="Открывание рта (мм)"
								type="number"
								min={0}
								max={90}
								value={maxOpeningInput}
								onChange={(e) => {
									setMaxOpeningInput(e.target.value);
									if (saveError) setSaveError(null);
								}}
								className="w-full h-9 max-md:h-11 px-2.5 rounded-lg border border-[var(--line)] bg-[var(--paper)] font-semibold tabular-nums text-[var(--ink)]"
							/>
							<DenteSelect
								label="Траектория"
								value={trajectory}
								onChange={(next) => {
									const matched = TRAJECTORY_OPTIONS.find((opt) => opt.value === next);
									if (matched) setTrajectory(matched.value);
								}}
								options={TRAJECTORY_OPTIONS.map((opt) => ({ value: opt.value, label: opt.label }))}
							/>
						</div>

						<div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5 text-xs">
							{(
								[
									["leftClickOpening", "Щелчок слева"],
									["rightClickOpening", "Щелчок справа"],
									["leftCrepitus", "Хруст слева"],
									["rightCrepitus", "Хруст справа"],
								] as const
							).map(([key, label]) => (
								<DenteButton
									key={key}
									type="button"
									variant="secondary"
									size="sm"
									multiline
									fullWidth
									aria-pressed={noises[key]}
									onClick={() => setNoises((prev) => ({ ...prev, [key]: !prev[key] }))}
									leftIcon={
										<span
											className={`w-4 h-4 rounded border inline-flex items-center justify-center shrink-0 ${
												noises[key]
													? "bg-[var(--primary)] border-[var(--primary)] text-[var(--primary-fg)]"
													: "border-[var(--line)] bg-[var(--paper)]"
											}`}
										>
											{noises[key] ? <Check className="w-3 h-3 stroke-[3]" aria-hidden="true" /> : null}
										</span>
									}
									className={`justify-start text-left border ${
										noises[key]
											? "border-[var(--primary)] bg-[var(--primary-soft)] font-semibold text-[var(--ink)]"
											: "border-[var(--line)] bg-[var(--paper)] text-[var(--ink)]"
									}`}
								>
									{label}
								</DenteButton>
							))}
						</div>

						<div className="pt-1">
							<DenteSlider
								label="Уровень боли (0–10)"
								formatValue={(value) => `${value} из 10`}
								min={0}
								max={10}
								value={vasPainScore}
								onChange={setVasPainScore}
							/>
						</div>
					</section>

					{/* Block 2: Muscle Palpation Map (Compact 5-row Left/Right table) */}
					<section
						className={`rounded-xl border border-[var(--line)] bg-[var(--paper)] p-3.5 space-y-2.5 ${
							showSection("muscles") ? "block" : "hidden md:block"
						}`}
					>
						<div className="flex items-center justify-between gap-2">
							<h4 className="text-sm font-semibold text-[var(--ink)]">
								Пальпация жевательных мышц
							</h4>
							<span className="text-[11px] text-[var(--ink-muted)]">Балл 0–3</span>
						</div>

						<div className="space-y-1.5">
							{MUSCLE_PAIRS.map((pair) => {
								const leftScore = muscles[pair.leftKey];
								const rightScore = muscles[pair.rightKey];
								return (
									<div
										key={pair.leftKey}
										className="grid grid-cols-[1fr_auto_auto] items-center gap-2 text-xs py-1 border-b border-[var(--line)]/50 last:border-b-0"
									>
										<span className="text-[var(--ink)] font-medium truncate">{pair.labelRu}</span>
										<DenteButton
											type="button"
											variant="secondary"
											size="sm"
											aria-label={`${pair.labelRu}, слева: балл ${leftScore} из 3`}
											onClick={() => cycleMuscleScore(pair.leftKey)}
											className={`min-w-[54px] max-md:min-h-[44px] tabular-nums ${
												leftScore > 0 ? "border-[var(--primary)] bg-[var(--primary-soft)] font-semibold" : ""
											}`}
										>
											Л: {leftScore}
										</DenteButton>
										<DenteButton
											type="button"
											variant="secondary"
											size="sm"
											aria-label={`${pair.labelRu}, справа: балл ${rightScore} из 3`}
											onClick={() => cycleMuscleScore(pair.rightKey)}
											className={`min-w-[54px] max-md:min-h-[44px] tabular-nums ${
												rightScore > 0 ? "border-[var(--primary)] bg-[var(--primary-soft)] font-semibold" : ""
											}`}
										>
											П: {rightScore}
										</DenteButton>
									</div>
								);
							})}
						</div>
					</section>

					{/* Block 3: Occlusiogram & Centric Relation */}
					<section
						className={`rounded-xl border border-[var(--line)] bg-[var(--paper)] p-3.5 space-y-2.5 ${
							showSection("occlusion") ? "block" : "hidden md:block"
						}`}
					>
						<div className="flex flex-wrap items-center justify-between gap-2">
							<h4 className="text-sm font-semibold text-[var(--ink)]">
								Окклюзия и центральное соотношение
							</h4>
							<div className="flex items-center gap-1.5">
								<div className="min-w-[100px] shrink-0">
									<DenteSelect
										ariaLabel="Зуб для окклюзионного контакта"
										value={newContactTooth}
										onChange={(next) => {
											setNewContactTooth(next);
											if (contactToothError) setContactToothError(null);
										}}
										placeholder="Зуб"
										options={OCCLUSAL_FDI_OPTIONS.map((fdi) => ({ value: fdi, label: `Зуб ${fdi}` }))}
									/>
								</div>
								<DenteButton
									type="button"
									variant="ghost"
									size="sm"
									className="max-md:min-h-[44px]"
									onClick={() => {
										if (!newContactTooth) {
											setContactToothError("Выберите зуб, чтобы добавить контакт.");
											return;
										}
										setContactToothError(null);
										setContacts((prev) => [
											...prev,
											{
												toothFdi: newContactTooth,
												cusp: "palatal_lingual",
												intensity: 2,
												isPremature: true,
												isBalancingInterference: false,
											},
										]);
									}}
								>
									Добавить контакт
								</DenteButton>
							</div>
						</div>
						{contactToothError ? (
							<p className="text-xs text-[var(--bad-fg)] m-0" role="alert">
								{contactToothError}
							</p>
						) : null}

						<div className="space-y-1.5 max-h-28 overflow-y-auto">
							{contacts.map((c, idx) => (
								<div
									key={`${c.toothFdi}-${idx}`}
									className="flex items-center justify-between gap-2 text-xs rounded-lg border border-[var(--line)] px-2.5 py-1.5"
								>
									<span className="font-semibold tabular-nums">Зуб {c.toothFdi}</span>
									<span className="text-[var(--ink-muted)] flex-1">
										{c.isPremature ? "Суперконтакт" : "Рабочий контакт"} · сила {c.intensity}
									</span>
									<DenteButton
										type="button"
										variant="ghost"
										size="sm"
										aria-label={`Удалить контакт зуба ${c.toothFdi}`}
										onClick={() => setContacts((prev) => prev.filter((_, i) => i !== idx))}
										leftIcon={<X className="w-3.5 h-3.5" />}
										className="max-md:min-h-[44px] max-md:min-w-[44px] text-[var(--ink-muted)] hover:text-[var(--ink)] shrink-0"
									/>
								</div>
							))}
						</div>

						<DenteTextarea
							rows={2}
							value={centricNote}
							onChange={(e) => setCentricNote(e.target.value)}
							placeholder="Заметка по центральному соотношению"
							className="w-full rounded-lg border border-[var(--line)] bg-[var(--paper)] px-2.5 py-1.5 text-xs text-[var(--ink)]"
						/>
					</section>

					{/* Block 4: Splint Rx + Lab Link + Pain History */}
					<section
						className={`rounded-xl border border-[var(--line)] bg-[var(--paper)] p-3.5 space-y-2.5 ${
							showSection("splint") ? "block" : "hidden md:block"
						}`}
					>
						<h4 className="text-sm font-semibold text-[var(--ink)] flex items-center gap-2">
							<FileText className="w-4 h-4 text-[var(--primary-text)]" />
							<span>Лечебная капа и динамика боли</span>
						</h4>
						<div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5">
							{SPLINT_TYPE_ORDER.map((type) => {
								const selected = splintType === type;
								return (
									<DenteButton
										key={type}
										type="button"
										variant="secondary"
										size="sm"
										multiline
										fullWidth
										aria-pressed={selected}
										onClick={() => {
											setSplintType((prev) => {
												const next = prev === type ? null : type;
												if (next === null) setCreateLabOrder(false);
												return next;
											});
										}}
										leftIcon={
											<span
												className={`w-3.5 h-3.5 rounded-full border inline-flex items-center justify-center shrink-0 ${
													selected
														? "border-[var(--primary)] bg-[var(--primary)]"
														: "border-[var(--line)] bg-[var(--paper)]"
												}`}
											>
												{selected ? <span className="w-1.5 h-1.5 rounded-full bg-[var(--primary-fg)]" /> : null}
											</span>
										}
										className={`justify-start text-left border ${
											selected
												? "border-[var(--primary)] bg-[var(--primary-soft)] font-semibold text-[var(--ink)]"
												: "border-[var(--line)] bg-[var(--paper)] text-[var(--ink)]"
										}`}
									>
										{GNATHO_SPLINT_LABELS[type]}
									</DenteButton>
								);
							})}
						</div>

						<DenteCheckbox
							checked={createLabOrder}
							onChange={(e) => setCreateLabOrder(e.target.checked)}
							label="Создать наряд в зуботехническую лабораторию"
						/>

						<div className="rounded-lg bg-[var(--paper-soft)]/70 p-2.5 space-y-1.5">
							<div className="flex items-center justify-between text-xs">
								<span className="font-medium text-[var(--ink-muted)]">Динамика боли</span>
								<span className="font-semibold tabular-nums text-[var(--ink)]">
									Сейчас: {vasPainScore} из 10
								</span>
							</div>
							{vasHistory.length === 0 ? (
								<div className="flex items-center gap-1.5 text-xs text-[var(--ink-muted)]">
									<CheckCircle2 className="w-3.5 h-3.5 text-[var(--primary-text)]" />
									<span>График динамики появится после сохранения повторного осмотра</span>
								</div>
							) : vasHistory.length === 1 && vasHistory[0] ? (
								<div className="text-xs text-[var(--ink-muted)]">
									Первичный осмотр сохранён ({vasHistory[0].vasPainScore} из 10). График появится на повторном визите.
								</div>
							) : (
								<svg
									viewBox="0 0 280 64"
									className="w-full h-14 text-[var(--ink-muted)]"
									role="img"
									aria-labelledby={`${chartUid}-vas`}
								>
									<title id={`${chartUid}-vas`}>Динамика боли</title>
									<line x1="16" y1="52" x2="264" y2="52" stroke="currentColor" strokeOpacity="0.2" />
									<polyline
										fill="none"
										stroke="var(--primary)"
										strokeWidth="2.5"
										points={vasHistory
											.map((pt, idx) => {
												const clampedVas = Math.max(0, Math.min(10, pt.vasPainScore));
												const x = 16 + (idx / (vasHistory.length - 1)) * 248;
												const y = 52 - (clampedVas / 10) * 40;
												return `${x},${y}`;
											})
											.join(" ")}
									/>
									{vasHistory.map((pt, idx) => {
										const clampedVas = Math.max(0, Math.min(10, pt.vasPainScore));
										const x = 16 + (idx / (vasHistory.length - 1)) * 248;
										const y = 52 - (clampedVas / 10) * 40;
										return <circle key={pt.id} cx={x} cy={y} r="4.5" fill="var(--primary)" />;
									})}
								</svg>
							)}
						</div>
					</section>
				</div>
			</div>
		</ResponsiveModalSurface>
	);
};
