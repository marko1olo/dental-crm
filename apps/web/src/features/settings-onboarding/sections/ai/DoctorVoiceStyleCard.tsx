/**
 * DoctorVoiceStyleCard.tsx — Панель управления персональным клиническим стилем врача
 * поверх серверного профиля (`GET/PUT /api/agent/style-profile`, `POST /recompute`).
 * Без дев-жаргона (8zg), без смешивания песочницы/возвратов, <= 1 Primary CTA (8am).
 */

import React, { useCallback, useEffect, useState } from "react";
import {
	EyeOff,
	Lock,
	Pin,
	RefreshCw,
	ShieldCheck,
	Sparkles,
	Unlock,
} from "lucide-react";
import type {
	DoctorClinicalStyleProfileDto,
	UpdateDoctorClinicalStyleProfileRequest,
} from "@dental/shared";
import { HttpResponseError } from "../../../../lib/apiResponseHandler";
import { clientLogger } from "../../../../services/logging/clientLogger";
import { showToast } from "../../../../components/GlobalToast";
import {
	fetchDoctorClinicalStyleProfile,
	recomputeDoctorClinicalStyleProfile,
	updateDoctorClinicalStyleProfile,
} from "../../../../components/copilot/client/v2v5AiBrainApi";
import {
	DenteBadge,
	DenteButton,
	DenteCard,
	DenteEmptyState,
	DenteInput,
	DenteSegmented,
} from "../../../../components/ui/index.js";

export interface DoctorVoiceStyleCardProps {
	readonly initialProfile?: DoctorClinicalStyleProfileDto | null | undefined;
	readonly apiBaseUrl?: string | null | undefined;
}

type DiaryTone = DoctorClinicalStyleProfileDto["diaryTone"];
type DiaryBrevity = DoctorClinicalStyleProfileDto["diaryBrevity"];

const HIDDEN_COMBO_PREFIX = "hidden_combo:";

function buildComboKey(diagnosisCode: string, serviceCode: string): string {
	return `${HIDDEN_COMBO_PREFIX}${diagnosisCode}::${serviceCode}`.slice(0, 64);
}

function formatSyncDate(iso: string | null): string {
	if (!iso) return "Ещё не обновлялся";
	const date = new Date(iso);
	if (Number.isNaN(date.getTime())) return "Ещё не обновлялся";
	return date.toLocaleString("ru-RU", {
		day: "2-digit",
		month: "2-digit",
		hour: "2-digit",
		minute: "2-digit",
	});
}

export const DoctorVoiceStyleCard: React.FC<DoctorVoiceStyleCardProps> = ({
	initialProfile = null,
	apiBaseUrl,
}) => {
	const [profile, setProfile] = useState<DoctorClinicalStyleProfileDto | null>(initialProfile);
	const [isLoading, setIsLoading] = useState<boolean>(!initialProfile);
	const [isSaving, setIsSaving] = useState<boolean>(false);
	const [isRecomputing, setIsRecomputing] = useState<boolean>(false);
	const [needsDoctorLogin, setNeedsDoctorLogin] = useState<boolean>(false);
	const [loadError, setLoadError] = useState<string | null>(null);

	const [anesthesiaDraft, setAnesthesiaDraft] = useState<string>(
		initialProfile?.preferredAnesthesiaCode ?? "",
	);
	const [compositeDraft, setCompositeDraft] = useState<string>(
		initialProfile?.preferredCompositeBrand ?? "",
	);
	const [implantDraft, setImplantDraft] = useState<string>(
		initialProfile?.preferredImplantSystem ?? "",
	);
	const [newFactText, setNewFactText] = useState<string>("");

	const hydrateDraftFields = useCallback((next: DoctorClinicalStyleProfileDto) => {
		setProfile(next);
		setAnesthesiaDraft(next.preferredAnesthesiaCode ?? "");
		setCompositeDraft(next.preferredCompositeBrand ?? "");
		setImplantDraft(next.preferredImplantSystem ?? "");
	}, []);

	const loadProfile = useCallback(async () => {
		setIsLoading(true);
		setLoadError(null);
		setNeedsDoctorLogin(false);
		try {
			const loaded = await fetchDoctorClinicalStyleProfile(apiBaseUrl);
			hydrateDraftFields(loaded);
		} catch (err: unknown) {
			if (err instanceof HttpResponseError && err.status === 400) {
				setNeedsDoctorLogin(true);
			} else {
				const msg =
					err instanceof Error
						? err.message
						: "Не удалось загрузить профиль клинического стиля";
				setLoadError(msg);
				clientLogger.warn("[DoctorVoiceStyleCard] Load failed:", err);
			}
		} finally {
			setIsLoading(false);
		}
	}, [apiBaseUrl, hydrateDraftFields]);

	useEffect(() => {
		if (initialProfile) {
			hydrateDraftFields(initialProfile);
			setIsLoading(false);
			return;
		}
		void loadProfile();
	}, [initialProfile, hydrateDraftFields, loadProfile]);

	const patchProfile = useCallback(
		async (
			patch: UpdateDoctorClinicalStyleProfileRequest,
			toastMessage: string,
		) => {
			setIsSaving(true);
			try {
				const updated = await updateDoctorClinicalStyleProfile(patch, apiBaseUrl);
				hydrateDraftFields(updated);
				showToast(toastMessage, "success");
			} catch (err: unknown) {
				const msg =
					err instanceof Error ? err.message : "Не удалось обновить стиль врача";
				showToast(msg, "error");
			} finally {
				setIsSaving(false);
			}
		},
		[apiBaseUrl, hydrateDraftFields],
	);

	const handleToggleFreeze = useCallback(() => {
		if (!profile) return;
		const nextFrozen = !profile.isFrozenByDoctor;
		void patchProfile(
			{ isFrozenByDoctor: nextFrozen },
			nextFrozen
				? "Стиль заморожен — автообучение приостановлено"
				: "Автообучение клинического стиля включено",
		);
	}, [profile, patchProfile]);

	const handleRecompute = useCallback(async () => {
		if (profile?.isFrozenByDoctor) {
			showToast("Снимите заморозку стиля, чтобы обновить его из истории приёмов", "info");
			return;
		}
		setIsRecomputing(true);
		try {
			const updated = await recomputeDoctorClinicalStyleProfile(apiBaseUrl);
			hydrateDraftFields(updated);
			showToast(
				`Стиль обновлён по реальным приёмам (${updated.sampleVisitsCount})`,
				"success",
			);
		} catch (err: unknown) {
			const msg =
				err instanceof Error
					? err.message
					: "Не удалось пересчитать стиль из истории приёмов";
			showToast(msg, "error");
		} finally {
			setIsRecomputing(false);
		}
	}, [profile?.isFrozenByDoctor, apiBaseUrl, hydrateDraftFields]);

	const handlePinFact = useCallback(
		(title: string, snippet: string) => {
			if (!profile) return;
			const cleanTitle = title.trim().slice(0, 120);
			const cleanSnippet = snippet.trim().slice(0, 1000);
			if (!cleanTitle || !cleanSnippet) return;
			const alreadyPinned = profile.preferredTemplates.some(
				(t) => t.title === cleanTitle && t.snippet === cleanSnippet,
			);
			if (alreadyPinned) {
				showToast("Этот факт уже закреплён в вашем стиле", "info");
				return;
			}
			const nextTemplates = [
				{ title: cleanTitle, category: "клинический факт", snippet: cleanSnippet },
				...profile.preferredTemplates,
			].slice(0, 30);
			void patchProfile(
				{ preferredTemplates: nextTemplates },
				"Факт закреплён в клиническом стиле",
			);
		},
		[profile, patchProfile],
	);

	const handleHidePinnedFact = useCallback(
		(indexToRemove: number) => {
			if (!profile) return;
			const nextTemplates = profile.preferredTemplates.filter((_, idx) => idx !== indexToRemove);
			void patchProfile(
				{ preferredTemplates: nextTemplates },
				"Факт скрыт из профиля стиля",
			);
		},
		[profile, patchProfile],
	);

	const handleHideCombo = useCallback(
		(diagnosisCode: string, serviceCode: string) => {
			if (!profile) return;
			const key = buildComboKey(diagnosisCode, serviceCode);
			const nextMaterials: Record<string, string> = {
				...profile.defaultMaterials,
				[key]: "hidden",
			};
			void patchProfile(
				{ defaultMaterials: nextMaterials },
				"Связка скрыта из подсказок стиля",
			);
		},
		[profile, patchProfile],
	);

	const handleSavePreferredMaterials = useCallback(() => {
		if (!profile) return;
		const nextAnesthesia = anesthesiaDraft.trim() || null;
		const nextComposite = compositeDraft.trim() || null;
		const nextImplant = implantDraft.trim() || null;
		if (
			nextAnesthesia === (profile.preferredAnesthesiaCode ?? null) &&
			nextComposite === (profile.preferredCompositeBrand ?? null) &&
			nextImplant === (profile.preferredImplantSystem ?? null)
		) {
			return;
		}
		void patchProfile(
			{
				preferredAnesthesiaCode: nextAnesthesia,
				preferredCompositeBrand: nextComposite,
				preferredImplantSystem: nextImplant,
			},
			"Предпочтения по материалам и анестезии сохранены",
		);
	}, [anesthesiaDraft, compositeDraft, implantDraft, patchProfile, profile]);

	const handleAddCustomFact = useCallback(() => {
		const trimmed = newFactText.trim();
		if (!trimmed) return;
		handlePinFact("Личное правило врача", trimmed);
		setNewFactText("");
	}, [newFactText, handlePinFact]);

	const visibleCombos = (profile?.topComboTriples ?? []).filter((combo) => {
		const hiddenKey = buildComboKey(combo.diagnosisCode, combo.serviceCode);
		return profile?.defaultMaterials[hiddenKey] !== "hidden";
	});

	return (
		<DenteCard
			padding="md"
			className="space-y-4"
			data-testid="doctor-clinical-style-card"
		>
			<div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
				<div className="space-y-0.5 min-w-0">
					<div className="flex flex-wrap items-center gap-2">
						<Sparkles className="w-4 h-4 text-[var(--primary)] shrink-0" aria-hidden="true" />
						<h4 className="text-sm font-semibold text-[var(--ink)] m-0">
							Ваш клинический стиль
						</h4>
						{profile && (
							<DenteBadge tone={profile.isFrozenByDoctor ? "warning" : "success"}>
								{profile.isFrozenByDoctor ? "Стиль заморожен" : "Автообучение активно"}
							</DenteBadge>
						)}
					</div>
					<p className="text-xs text-[var(--ink-muted)] m-0">
						Ассистент учитывает ваши привычные формулировки дневника, анестезию и частые назначения.
					</p>
				</div>

				{profile && (
					<div className="flex flex-wrap items-center gap-2 shrink-0">
						<DenteButton
							type="button"
							variant="secondary"
							size="md"
							loading={isSaving}
							onClick={handleToggleFreeze}
							data-testid="style-freeze-toggle-btn"
							className="max-[769px]:min-h-[44px] max-[769px]:h-11"
							leftIcon={
								profile.isFrozenByDoctor ? (
									<Unlock className="w-3.5 h-3.5 shrink-0" />
								) : (
									<Lock className="w-3.5 h-3.5 shrink-0" />
								)
							}
						>
							{profile.isFrozenByDoctor ? "Возобновить обучение" : "Заморозить стиль"}
						</DenteButton>

						<DenteButton
							type="button"
							variant="secondary"
							size="md"
							loading={isRecomputing}
							onClick={() => void handleRecompute()}
							data-testid="style-recompute-btn"
							className="max-[769px]:min-h-[44px] max-[769px]:h-11"
							leftIcon={<RefreshCw className="w-3.5 h-3.5 shrink-0" />}
						>
							Обновить из истории приёмов
						</DenteButton>
					</div>
				)}
			</div>

			{isLoading ? (
				<div
					className="p-4 rounded-xl border border-[var(--line)] bg-[var(--paper-soft)] text-xs text-[var(--ink-muted)]"
					data-testid="doctor-style-loading"
				>
					Загружаем профиль стиля
				</div>
			) : needsDoctorLogin ? (
				<DenteEmptyState
					compact
					illustration="generic"
					title="Требуется профиль врача"
					description="Войдите под учётной записью врача, чтобы настраивать и замораживать личный клинический стиль."
					testId="doctor-style-auth-required"
				/>
			) : loadError ? (
				<DenteEmptyState
					compact
					illustration="generic"
					title="Профиль стиля временно недоступен"
					description={loadError}
					actionLabel="Повторить загрузку"
					onAction={() => void loadProfile()}
					testId="doctor-style-load-error"
				/>
			) : profile ? (
				<div className="space-y-4">
					<div className="grid grid-cols-1 md:grid-cols-2 gap-3 pt-2 border-t border-[var(--line)]/60">
						<div className="space-y-2">
							<div className="text-xs font-medium text-[var(--ink-muted)]">
								Тон записей в дневнике
							</div>
							<DenteSegmented<DiaryTone>
								size="md"
								fullWidth
								ariaLabel="Тон записей в дневнике"
								value={profile.diaryTone}
								onChange={(nextTone) =>
									void patchProfile(
										{ diaryTone: nextTone },
										"Тон записей обновлён",
									)
								}
								options={[
									{ value: "concise_clinical", label: "Клинический", testId: "style-tone-concise" },
									{ value: "detailed_academic", label: "Подробный", testId: "style-tone-detailed" },
									{ value: "patient_friendly", label: "Для пациента", testId: "style-tone-patient" },
								]}
							/>
						</div>

						<div className="space-y-2">
							<div className="text-xs font-medium text-[var(--ink-muted)]">
								Полнота формулировок
							</div>
							<DenteSegmented<DiaryBrevity>
								size="md"
								fullWidth
								ariaLabel="Полнота формулировок"
								value={profile.diaryBrevity}
								onChange={(nextBrevity) =>
									void patchProfile(
										{ diaryBrevity: nextBrevity },
										"Полнота формулировок обновлена",
									)
								}
								options={[
									{ value: "terse", label: "Тезисы", testId: "style-brevity-terse" },
									{ value: "standard", label: "Стандарт", testId: "style-brevity-standard" },
									{ value: "extended", label: "Развёрнуто", testId: "style-brevity-extended" },
								]}
							/>
						</div>
					</div>

					<div className="pt-3 border-t border-[var(--line)]/60 space-y-2.5">
						<div className="flex flex-wrap items-center justify-between gap-2">
							<span className="text-xs font-semibold text-[var(--ink)]">
								Привычные препараты и материалы
							</span>
							<span className="text-[11px] text-[var(--ink-muted)]">
								Учтено приёмов: {profile.sampleVisitsCount} · Обновлено:{" "}
								{formatSyncDate(profile.lastRecomputedAt)}
							</span>
						</div>

						<div className="grid grid-cols-1 md:grid-cols-3 gap-2.5">
							<DenteInput
								label="Предпочитаемая анестезия"
								value={anesthesiaDraft}
								onChange={(e) => setAnesthesiaDraft(e.target.value)}
								onBlur={handleSavePreferredMaterials}
								placeholder="Например: артикаин 4% с адреналином 1:200 000"
								data-testid="style-anesthesia-input"
							/>
							<DenteInput
								label="Композитный материал"
								value={compositeDraft}
								onChange={(e) => setCompositeDraft(e.target.value)}
								onBlur={handleSavePreferredMaterials}
								placeholder="Например: композит и адгезив для жевательной группы"
								data-testid="style-composite-input"
							/>
							<DenteInput
								label="Система имплантации"
								value={implantDraft}
								onChange={(e) => setImplantDraft(e.target.value)}
								onBlur={handleSavePreferredMaterials}
								placeholder="Например: имплантат с коническим соединением"
								data-testid="style-implant-input"
							/>
						</div>

						<p className="m-0 text-[11px] text-[var(--ink-muted)]">
							Сохраняется автоматически после ввода и используется при подсказках и диктовке.
						</p>
					</div>

					<div className="pt-3 border-t border-[var(--line)]/60 space-y-2.5">
						<div className="flex flex-wrap items-center justify-between gap-2">
							<span className="text-xs font-semibold text-[var(--ink)]">
								Закреплённые факты стиля ({profile.preferredTemplates.length})
							</span>
						</div>

						<div className="flex flex-col sm:flex-row gap-2">
							<DenteInput
								value={newFactText}
								onChange={(e) => setNewFactText(e.target.value)}
								onKeyDown={(e) => {
									if (e.key === "Enter") {
										e.preventDefault();
										handleAddCustomFact();
									}
								}}
								placeholder="Например: Всегда отмечать изоляцию коффердамом в терапевтическом приёме"
								data-testid="style-pin-fact-input"
							/>
							<DenteButton
								type="button"
								variant="secondary"
								size="md"
								loading={isSaving}
								onClick={handleAddCustomFact}
								data-testid="style-pin-fact-btn"
								leftIcon={<Pin className="w-4 h-4 shrink-0" />}
								className="max-[769px]:min-h-[44px] max-[769px]:h-11 shrink-0"
							>
								Закрепить факт
							</DenteButton>
						</div>

						{profile.preferredTemplates.length > 0 && (
							<div className="divide-y divide-[var(--line)]" data-testid="style-pinned-facts-list">
								{profile.preferredTemplates.map((fact, idx) => (
									<div
										key={`${fact.title}-${idx}`}
										className="py-2 first:pt-1 last:pb-0 flex flex-col sm:flex-row sm:items-center justify-between gap-2"
									>
										<div className="min-w-0 space-y-0.5">
											<div className="flex items-center gap-1.5">
												<ShieldCheck className="w-3.5 h-3.5 text-[var(--primary)] shrink-0" />
												<span className="text-xs font-semibold text-[var(--ink)]">
													{fact.title}
												</span>
											</div>
											<p className="text-xs text-[var(--ink-muted)] m-0 break-words">
												{fact.snippet}
											</p>
										</div>
										<DenteButton
											type="button"
											variant="ghost"
											size="md"
											onClick={() => handleHidePinnedFact(idx)}
											data-testid={`style-hide-pinned-${idx}`}
											leftIcon={<EyeOff className="w-3.5 h-3.5 shrink-0" />}
											className="max-[769px]:min-h-[44px] max-[769px]:h-11 shrink-0"
										>
											Скрыть факт
										</DenteButton>
									</div>
								))}
							</div>
						)}
					</div>

					<div className="pt-3 border-t border-[var(--line)]/60 space-y-2" data-testid="style-learned-combos-section">
						<div className="flex items-center justify-between gap-2">
							<span className="text-xs font-semibold text-[var(--ink)]">
								Изученные связки из истории приёмов ({visibleCombos.length})
							</span>
						</div>

						{visibleCombos.length === 0 ? (
							<div
								className="py-2 flex flex-wrap items-center justify-between gap-2 text-xs text-[var(--ink-muted)]"
								data-testid="style-combos-empty"
							>
								<span>
									Связки приёмов ещё накапливаются — после нескольких завершённых визитов нажмите «Обновить из истории приёмов».
								</span>
							</div>
						) : (
							<div className="divide-y divide-[var(--line)]">
								{visibleCombos.map((combo, idx) => (
									<div
										key={`${combo.diagnosisCode}-${combo.serviceCode}-${idx}`}
										className="py-2 first:pt-1 last:pb-0 flex flex-col sm:flex-row sm:items-center justify-between gap-2"
										data-testid={`style-combo-row-${idx}`}
									>
										<div className="min-w-0 space-y-0.5">
											<div className="flex flex-wrap items-center gap-1.5">
												<DenteBadge tone="accent">{combo.diagnosisCode}</DenteBadge>
												<span className="text-xs font-medium text-[var(--ink)]">
													{combo.serviceTitle}
												</span>
											</div>
											<div className="text-[11px] text-[var(--ink-muted)]">
												Встречается в приёмах: {combo.usageCount}
											</div>
										</div>
										<div className="flex items-center gap-1.5 shrink-0">
											<DenteButton
												type="button"
												variant="secondary"
												size="md"
												onClick={() =>
													handlePinFact(
														`${combo.diagnosisCode} — частая связка`,
														`${combo.diagnosisCode}: ${combo.serviceTitle}`,
													)
												}
												data-testid={`style-pin-combo-${idx}`}
												className="max-[769px]:min-h-[44px] max-[769px]:h-11"
												leftIcon={<Pin className="w-3.5 h-3.5 shrink-0" />}
											>
												Закрепить факт
											</DenteButton>
											<DenteButton
												type="button"
												variant="ghost"
												size="md"
												onClick={() =>
													handleHideCombo(combo.diagnosisCode, combo.serviceCode)
												}
												data-testid={`style-hide-combo-${idx}`}
												className="max-[769px]:min-h-[44px] max-[769px]:h-11"
												leftIcon={<EyeOff className="w-3.5 h-3.5 shrink-0" />}
											>
												Скрыть факт
											</DenteButton>
										</div>
									</div>
								))}
							</div>
						)}
					</div>
				</div>
			) : null}
		</DenteCard>
	);
};
