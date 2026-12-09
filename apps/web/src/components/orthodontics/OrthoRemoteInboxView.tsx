import React, { useCallback, useEffect, useState } from "react";
import {
	AlertTriangle,
	CalendarPlus,
	Camera,
	CheckCircle2,
	RefreshCw,
	ZoomIn,
} from "lucide-react";
import {
	checkinAnnotationSchema,
	generateUuidV7,
	type CheckinAnnotation,
	type DoctorCheckinVerdict,
} from "@dental/shared";
import { isPlainRecord, unwrapApiEnvelope } from "../../lib/apiResponseHandler";
import { getDenteAuthHeaders } from "../../lib/denteRequestHeaders";
import { clientLogger } from "../../services/logging/clientLogger";
import { showToast } from "../GlobalToast";
import { DenteButton } from "../ui/DenteButton";
import { DenteSegmented } from "../ui/DenteSegmented";

export interface OrthoRemoteInboxItem {
	readonly id: string;
	readonly patientId: string;
	readonly patientName: string;
	readonly alignerStep: number;
	readonly deviceType: "aligners" | "brackets";
	readonly angleFrontStorageKey: string | null;
	readonly angleLeftStorageKey: string | null;
	readonly angleRightStorageKey: string | null;
	readonly patientPainScore: number | null;
	readonly trackingStatus: string;
	readonly doctorComment: string | null;
	readonly annotationsJson: readonly CheckinAnnotation[];
	readonly createdAt: string;
	readonly previousCheckin: {
		readonly id: string;
		readonly alignerStep: number;
		readonly angleFrontStorageKey: string | null;
		readonly angleLeftStorageKey: string | null;
		readonly angleRightStorageKey: string | null;
	} | null;
}

export interface OrthoRemoteInboxViewProps {
	readonly patientId?: string | undefined;
	readonly approveActionRef?: React.MutableRefObject<(() => void) | null> | undefined;
	readonly onApproveStateChange?:
		| ((state: { hasActiveItem: boolean; submitting: boolean }) => void)
		| undefined;
	readonly hideInlineApproveButton?: boolean | undefined;
}

function asNullableString(val: unknown): string | null {
	return typeof val === "string" ? val : null;
}

function parseOrthoRemoteInboxItem(raw: unknown): OrthoRemoteInboxItem | null {
	if (!isPlainRecord(raw)) return null;
	if (
		typeof raw.id !== "string" ||
		typeof raw.patientId !== "string" ||
		typeof raw.patientName !== "string" ||
		typeof raw.alignerStep !== "number" ||
		typeof raw.trackingStatus !== "string" ||
		typeof raw.createdAt !== "string"
	) {
		return null;
	}
	const deviceType = raw.deviceType === "brackets" ? "brackets" : "aligners";
	const rawAnns = Array.isArray(raw.annotationsJson) ? raw.annotationsJson : [];
	const annotationsJson: CheckinAnnotation[] = [];
	for (const ann of rawAnns) {
		const parsedAnn = checkinAnnotationSchema.safeParse(ann);
		if (parsedAnn.success) annotationsJson.push(parsedAnn.data);
	}
	const prevRaw = isPlainRecord(raw.previousCheckin) ? raw.previousCheckin : null;
	const previousCheckin =
		prevRaw && typeof prevRaw.id === "string" && typeof prevRaw.alignerStep === "number"
			? {
					id: prevRaw.id,
					alignerStep: prevRaw.alignerStep,
					angleFrontStorageKey: asNullableString(prevRaw.angleFrontStorageKey),
					angleLeftStorageKey: asNullableString(prevRaw.angleLeftStorageKey),
					angleRightStorageKey: asNullableString(prevRaw.angleRightStorageKey),
				}
			: null;
	return {
		id: raw.id,
		patientId: raw.patientId,
		patientName: raw.patientName,
		alignerStep: raw.alignerStep,
		deviceType,
		angleFrontStorageKey: asNullableString(raw.angleFrontStorageKey),
		angleLeftStorageKey: asNullableString(raw.angleLeftStorageKey),
		angleRightStorageKey: asNullableString(raw.angleRightStorageKey),
		patientPainScore: typeof raw.patientPainScore === "number" ? raw.patientPainScore : null,
		trackingStatus: raw.trackingStatus,
		doctorComment: asNullableString(raw.doctorComment),
		annotationsJson,
		createdAt: raw.createdAt,
		previousCheckin,
	};
}

type AngleKey = "front" | "left" | "right";

const PLACEHOLDER_BEFORE_SVG =
	"data:image/svg+xml;utf8," +
	encodeURIComponent(
		`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 360 220"><rect width="360" height="220" fill="#0f172a"/><ellipse cx="180" cy="110" rx="115" ry="52" fill="#f8fafc"/><path d="M 65 110 Q 180 124 295 110" stroke="#94a3b8" stroke-width="2" fill="none"/><text x="180" y="198" fill="#94a3b8" font-size="12" text-anchor="middle" font-family="sans-serif">Предыдущий этап</text></svg>`,
	);

const PLACEHOLDER_AFTER_SVG =
	"data:image/svg+xml;utf8," +
	encodeURIComponent(
		`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 360 220"><rect width="360" height="220" fill="#134e4a"/><ellipse cx="180" cy="110" rx="115" ry="52" fill="#ffffff"/><path d="M 65 110 Q 180 116 295 110" stroke="#0d9488" stroke-width="2.5" fill="none"/><text x="180" y="198" fill="#ccfbf1" font-size="12" text-anchor="middle" font-family="sans-serif">Текущий фотоотчёт</text></svg>`,
	);

export const OrthoRemoteInboxView: React.FC<OrthoRemoteInboxViewProps> = ({
	patientId,
	approveActionRef,
	onApproveStateChange,
	hideInlineApproveButton = false,
}) => {
	const [items, setItems] = useState<OrthoRemoteInboxItem[]>([]);
	const [selectedIdx, setSelectedIdx] = useState(0);
	const [angle, setAngle] = useState<AngleKey>("front");
	const [loupeEnabled, setLoupeEnabled] = useState(false);
	const [loupePos, setLoupePos] = useState<{ x: number; y: number }>({ x: 50, y: 50 });
	const [comment, setComment] = useState("");
	const [annotations, setAnnotations] = useState<CheckinAnnotation[]>([]);
	const [loading, setLoading] = useState(false);
	const [submitting, setSubmitting] = useState(false);

	const loadInbox = useCallback(async () => {
		setLoading(true);
		try {
			const res = await fetch("/api/orthodontics/remote-inbox?status=pending_review", {
				headers: getDenteAuthHeaders(),
			});
			if (!res.ok) return;
			const rawPayload = unwrapApiEnvelope(await res.json());
			if (Array.isArray(rawPayload)) {
				const data = rawPayload.flatMap((entry) => {
					const parsed = parseOrthoRemoteInboxItem(entry);
					return parsed ? [parsed] : [];
				});
				const filtered = patientId
					? data.filter((item) => item.patientId === patientId)
					: data;
				setItems(filtered.length > 0 ? filtered : data);
				setSelectedIdx(0);
			}
		} catch (err) {
			clientLogger.warn("Ortho remote inbox load failed", { err });
		} finally {
			setLoading(false);
		}
	}, [patientId]);

	useEffect(() => {
		void loadInbox();
	}, [loadInbox]);

	const activeItem = items[selectedIdx] ?? null;

	const submitVerdict = useCallback(
		async (verdict: DoctorCheckinVerdict) => {
			if (!activeItem) return;
			setSubmitting(true);
			try {
				const res = await fetch(
					`/api/orthodontics/remote-inbox/${encodeURIComponent(activeItem.id)}/verdict`,
					{
						method: "POST",
						headers: getDenteAuthHeaders({
							"Content-Type": "application/json",
							"Idempotency-Key": generateUuidV7(),
						}),
						body: JSON.stringify({
							verdict,
							comment: comment.trim() || null,
							annotations,
						}),
					},
				);
				if (!res.ok) {
					showToast("Не удалось сохранить решение по фотоотчёту", "error");
					return;
				}
				showToast(
					verdict === "approved_next_stage"
						? "Одобрен переход на следующий шаг — пациент уведомлён"
						: "Рекомендация отправлена пациенту",
					"success",
				);
				setComment("");
				setAnnotations([]);
				setItems((prev) => prev.filter((item) => item.id !== activeItem.id));
				setSelectedIdx(0);
			} catch (err) {
				clientLogger.warn("[OrthoRemoteInboxView] Submit verdict failed", err);
				showToast("Ошибка соединения при отправке вердикта", "error");
			} finally {
				setSubmitting(false);
			}
		},
		[activeItem, annotations, comment],
	);

	useEffect(() => {
		const onKeyDown = (e: KeyboardEvent) => {
			if (!activeItem || submitting) return;
			const target = e.target instanceof HTMLElement ? e.target : null;
			if (target && (target.tagName === "INPUT" || target.tagName === "TEXTAREA")) {
				return;
			}
			if (e.key === "Enter" || e.key === "1") {
				e.preventDefault();
				void submitVerdict("approved_next_stage");
			} else if (e.key === "2") {
				e.preventDefault();
				void submitVerdict("hold_wear_extra_days");
			} else if (e.key === "3") {
				e.preventDefault();
				void submitVerdict("retake_photo");
			} else if (e.key === "4") {
				e.preventDefault();
				void submitVerdict("urgent_visit_required");
			}
		};
		window.addEventListener("keydown", onKeyDown);
		return () => window.removeEventListener("keydown", onKeyDown);
	}, [activeItem, submitVerdict, submitting]);

	useEffect(() => {
		onApproveStateChange?.({ hasActiveItem: Boolean(activeItem), submitting });
	}, [activeItem, submitting, onApproveStateChange]);

	useEffect(() => {
		if (!approveActionRef) return;
		approveActionRef.current = () => {
			void submitVerdict("approved_next_stage");
		};
		return () => {
			approveActionRef.current = null;
		};
	}, [approveActionRef, submitVerdict]);

	const getPhotoForAngle = (
		item: {
			angleFrontStorageKey: string | null;
			angleLeftStorageKey: string | null;
			angleRightStorageKey: string | null;
		} | null,
		fallback: string,
	) => {
		if (!item) return fallback;
		if (angle === "left") return item.angleLeftStorageKey || fallback;
		if (angle === "right") return item.angleRightStorageKey || fallback;
		return item.angleFrontStorageKey || fallback;
	};

	const handlePinAnnotation = (e: React.MouseEvent<HTMLDivElement>) => {
		const rect = e.currentTarget.getBoundingClientRect();
		if (rect.width <= 0 || rect.height <= 0) return;
		const xRatio = Number(Math.max(0.05, Math.min(0.95, (e.clientX - rect.left) / rect.width)).toFixed(3));
		const yRatio = Number(Math.max(0.05, Math.min(0.95, (e.clientY - rect.top) / rect.height)).toFixed(3));
		setAnnotations((prev) => [
			...prev.slice(-8),
			{ angle, xRatio, yRatio, labelRu: "Проверить прилегание" },
		]);
	};

	return (
		<section data-testid="ortho-remote-inbox-view" className="space-y-3">
			<div className="flex flex-wrap items-center justify-between gap-2">
				<div>
					<h4 className="text-sm font-semibold text-[var(--ink)]">
						Домашние фотоотчёты пациентов
					</h4>
					<p className="text-xs text-[var(--ink-muted)]">
						{activeItem
							? "Сравнение предыдущего и текущего шага для проверки прилегания"
							: "Новые снимки пациентов из мобильного кабинета появятся здесь"}
					</p>
				</div>
				<div className="flex items-center gap-2">
					{activeItem ? (
						<DenteButton
							type="button"
							variant={loupeEnabled ? "secondary" : "ghost"}
							size="sm"
							onClick={() => setLoupeEnabled((v) => !v)}
							leftIcon={<ZoomIn className="w-3.5 h-3.5" />}
							className={loupeEnabled ? "border-[var(--primary)] text-[var(--primary)]" : ""}
						>
							Лупа 2.2×
						</DenteButton>
					) : null}
					<DenteButton
						type="button"
						variant="ghost"
						size="sm"
						loading={loading}
						onClick={() => void loadInbox()}
						leftIcon={<RefreshCw className="w-3.5 h-3.5" />}
					>
						Обновить
					</DenteButton>
				</div>
			</div>

			{!activeItem ? (
				<div className="rounded-xl border border-dashed border-[var(--line)] py-10 px-4 flex flex-col items-center text-center gap-2">
					<CheckCircle2 className="w-9 h-9 text-[var(--primary)]" />
					<div className="text-sm font-semibold text-[var(--ink)]">
						{loading ? "Загрузка фотоотчётов..." : "Новых фотоотчётов на проверку нет"}
					</div>
					<p className="text-xs text-[var(--ink-muted)] max-w-md">
						Когда пациенты отправят 3 снимка из мобильного кабинета, они появятся здесь для быстрой проверки.
					</p>
				</div>
			) : (
				<div className="rounded-xl border border-[var(--line)] bg-[var(--paper)] p-3 space-y-3">
					<div className="flex flex-wrap items-center justify-between gap-2">
						<div className="flex flex-wrap items-center gap-2 text-xs">
							<span className="font-semibold text-sm text-[var(--ink)]">
								{activeItem.patientName}
							</span>
							<span className="px-2 py-0.5 rounded-full bg-[var(--primary-soft)] text-[var(--primary)] font-medium whitespace-nowrap shrink-0">
								{activeItem.deviceType === "aligners"
									? `Элайнер №${activeItem.alignerStep}`
									: `Брекеты · визит ${activeItem.alignerStep}`}
							</span>
							{activeItem.patientPainScore !== null ? (
								<span className="px-2 py-0.5 rounded-full bg-[var(--paper-soft)] text-[var(--ink-muted)] whitespace-nowrap shrink-0">
									Боль: {activeItem.patientPainScore}/10
								</span>
							) : null}
						</div>

						<DenteSegmented<AngleKey>
							size="sm"
							value={angle}
							onChange={setAngle}
							options={[
								{ value: "front", label: "Фронт" },
								{ value: "left", label: "Слева" },
								{ value: "right", label: "Справа" },
							]}
						/>
					</div>

					<div className="grid grid-cols-1 md:grid-cols-2 gap-3">
						<div className="space-y-1">
							<div className="text-[11px] font-medium text-[var(--ink-muted)]">
								Предыдущий шаг {activeItem.previousCheckin ? `(№${activeItem.previousCheckin.alignerStep})` : "(эталон)"}
							</div>
							<div className="relative aspect-[16/10] rounded-xl overflow-hidden border border-[var(--line)] bg-[var(--paper-soft)]">
								<img
									src={getPhotoForAngle(activeItem.previousCheckin, PLACEHOLDER_BEFORE_SVG)}
									alt="Предыдущий шаг"
									className="w-full h-full object-contain"
								/>
							</div>
						</div>

						<div className="space-y-1">
							<div className="text-[11px] font-medium text-[var(--primary)]">
								Текущий снимок (нажмите, чтобы поставить метку)
							</div>
							<div
								onMouseMove={(e) => {
									if (!loupeEnabled) return;
									const rect = e.currentTarget.getBoundingClientRect();
									if (rect.width <= 0 || rect.height <= 0) return;
									setLoupePos({
										x: ((e.clientX - rect.left) / rect.width) * 100,
										y: ((e.clientY - rect.top) / rect.height) * 100,
									});
								}}
								onClick={handlePinAnnotation}
								className="relative aspect-[16/10] rounded-xl overflow-hidden border border-[var(--primary)]/50 bg-[var(--paper-soft)] cursor-crosshair"
							>
								<img
									src={getPhotoForAngle(activeItem, PLACEHOLDER_AFTER_SVG)}
									alt="Текущий снимок пациента"
									className="w-full h-full object-contain transition-transform duration-150"
									style={
										loupeEnabled
											? {
													transform: "scale(2.2)",
													transformOrigin: `${loupePos.x}% ${loupePos.y}%`,
												}
											: undefined
									}
								/>
								{annotations
									.filter((a) => a.angle === angle)
									.map((a, idx) => (
										<span
											key={`${a.xRatio}-${a.yRatio}-${idx}`}
											className="absolute w-3.5 h-3.5 -ml-1.5 -mt-1.5 rounded-full bg-amber-500 border-2 border-white shadow"
											style={{ left: `${a.xRatio * 100}%`, top: `${a.yRatio * 100}%` }}
											title={a.labelRu}
										/>
									))}
							</div>
						</div>
					</div>

					<input
						type="text"
						value={comment}
						onChange={(e) => setComment(e.target.value)}
						placeholder="Короткий комментарий пациенту (необязательно)"
						className="w-full h-9 max-md:h-11 px-3 rounded-lg border border-[var(--line)] bg-[var(--paper)] text-sm text-[var(--ink)]"
					/>

					<div className="flex flex-col md:flex-row md:items-center md:justify-between gap-2">
						<div className="flex flex-wrap items-center gap-2">
							<DenteButton
								type="button"
								variant="secondary"
								size="sm"
								disabled={submitting}
								onClick={() => void submitVerdict("hold_wear_extra_days")}
								className="max-md:min-h-[44px]"
							>
								Остаться ещё на 3–4 дня
							</DenteButton>
							<DenteButton
								type="button"
								variant="ghost"
								size="sm"
								disabled={submitting}
								onClick={() => void submitVerdict("retake_photo")}
								leftIcon={<Camera className="w-3.5 h-3.5" />}
								className="max-md:min-h-[44px]"
							>
								Переснять фото
							</DenteButton>
							<DenteButton
								type="button"
								variant="destructive-ghost"
								size="sm"
								disabled={submitting}
								onClick={() => void submitVerdict("urgent_visit_required")}
								leftIcon={<AlertTriangle className="w-3.5 h-3.5" />}
								className="max-md:min-h-[44px]"
							>
								Вызвать на приём
							</DenteButton>
						</div>

						{!hideInlineApproveButton ? (
							<DenteButton
								type="button"
								variant="primary"
								size="md"
								loading={submitting}
								onClick={() => void submitVerdict("approved_next_stage")}
								leftIcon={<CalendarPlus className="w-4 h-4" />}
								className="w-full md:w-auto max-md:min-h-[44px]"
							>
								Одобрить следующий шаг
							</DenteButton>
						) : null}
					</div>
				</div>
			)}
		</section>
	);
};
