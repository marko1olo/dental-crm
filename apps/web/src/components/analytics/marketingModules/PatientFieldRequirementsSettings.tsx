import React, { useEffect, useRef, useState } from "react";
import { RotateCcw, Save, Settings } from "lucide-react";
import { generateUuidV7 } from "@dental/shared";
import {
	DEFAULT_PATIENT_FIELD_REQUIREMENTS,
	loadPatientFieldRequirements,
	type PatientFieldRequirements,
	savePatientFieldRequirements,
} from "../../patients/patientFieldRequirementsConfig";
import { showToast } from "../../GlobalToast";
import { clientLogger } from "../../../services/logging/clientLogger";
import {
	fetchPatientFieldRequirementsApi,
	updatePatientFieldRequirementsApi,
} from "../../../services/patientsApi";
import { DenteButton, DenteSwitch } from "../../ui";

export function PatientFieldRequirementsSettings() {
	const [requirements, setRequirements] = useState<PatientFieldRequirements>(() => loadPatientFieldRequirements());
	const [isSaved, setIsSaved] = useState(false);
	const [isSaving, setIsSaving] = useState(false);
	const mountedRef = useRef(true);
	const savedTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

	useEffect(() => {
		mountedRef.current = true;
		return () => {
			mountedRef.current = false;
			if (savedTimerRef.current !== null) {
				clearTimeout(savedTimerRef.current);
				savedTimerRef.current = null;
			}
		};
	}, []);

	const scheduleSavedBadgeReset = () => {
		if (savedTimerRef.current !== null) {
			clearTimeout(savedTimerRef.current);
		}
		savedTimerRef.current = setTimeout(() => {
			savedTimerRef.current = null;
			if (mountedRef.current) {
				setIsSaved(false);
			}
		}, 2500);
	};

	useEffect(() => {
		const controller = new AbortController();
		fetchPatientFieldRequirementsApi({ signal: controller.signal })
			.then((next) => {
				if (controller.signal.aborted || !next) return;
				setRequirements(next);
				savePatientFieldRequirements(next);
			})
			.catch((err) => {
				if (controller.signal.aborted) return;
				clientLogger.warn("Offline/fallback mode while loading patient field requirements", err, {
					module: "PatientFieldRequirementsSettings",
				});
			});
		return () => {
			controller.abort();
		};
	}, []);

	const handleToggle = (key: keyof PatientFieldRequirements) => {
		setRequirements((prev) => ({ ...prev, [key]: !prev[key] }));
		setIsSaved(false);
	};

	const handleSave = async () => {
		if (isSaving) return;
		setIsSaving(true);
		setIsSaved(false);
		try {
			const saved = await updatePatientFieldRequirementsApi(requirements, {
				idempotencyKey: generateUuidV7(),
			});
			if (!mountedRef.current) return;
			setRequirements(saved);
			savePatientFieldRequirements(saved);
			setIsSaved(true);
			showToast("Настройки обязательности полей сохранены", "success");
			scheduleSavedBadgeReset();
		} catch (err) {
			clientLogger.warn("Failed to save patient field requirements on server", err, {
				module: "PatientFieldRequirementsSettings",
			});
			if (!mountedRef.current) return;
			setIsSaved(false);
			showToast(
				"Не удалось сохранить настройки полей — нет ответа сервера. Ваши изменения остались на экране.",
				"error",
				8000,
				{
					label: "Повторить",
					onAction: () => {
						void handleSave();
					},
					ariaLabel: "Повторить сохранение настроек",
				},
			);
		} finally {
			if (mountedRef.current) {
				setIsSaving(false);
			}
		}
	};

	const handleReset = async () => {
		if (isSaving) return;
		const resetReq = { ...DEFAULT_PATIENT_FIELD_REQUIREMENTS };
		setIsSaving(true);
		setIsSaved(false);
		try {
			const saved = await updatePatientFieldRequirementsApi(resetReq, {
				idempotencyKey: generateUuidV7(),
			});
			if (!mountedRef.current) return;
			setRequirements(saved);
			savePatientFieldRequirements(saved);
			setIsSaved(true);
			showToast("Настройки полей сброшены по умолчанию", "success");
			scheduleSavedBadgeReset();
		} catch (err) {
			clientLogger.warn("Failed to reset patient field requirements on server", err, {
				module: "PatientFieldRequirementsSettings",
			});
			if (!mountedRef.current) return;
			setIsSaved(false);
			showToast(
				"Не удалось сбросить настройки полей — нет ответа сервера. Текущие настройки не изменились.",
				"error",
				8000,
				{
					label: "Повторить",
					onAction: () => {
						void handleReset();
					},
					ariaLabel: "Повторить сброс настроек",
				},
			);
		} finally {
			if (mountedRef.current) {
				setIsSaving(false);
			}
		}
	};

	return (
		<div className="p-6 rounded-3xl bg-[var(--paper)] border border-[var(--line)] space-y-6" data-testid="patient-field-requirements-section">
			<div className="flex flex-wrap items-center justify-between gap-3 pb-4 border-b border-[var(--line)]">
				<div className="space-y-1">
					<h3 className="text-base font-bold text-[var(--ink)] m-0 flex items-center gap-2">
						<Settings size={18} className="text-[var(--primary-text)]" />
						Настройка обязательности полей при создании карточки пациента
					</h3>
					<p className="text-xs text-[var(--ink-muted)] m-0">
						Укажите, какие поля регистратор или администратор обязан заполнить при регистрации
					</p>
				</div>
				<div className="flex items-center gap-2">
					<DenteButton
						variant="secondary"
						size="sm"
						onClick={handleReset}
						aria-busy={isSaving}
						clinicalAutonomy
						title="Сбросить к стандарту"
						leftIcon={<RotateCcw className="w-3.5 h-3.5" />}
					>
						По умолчанию
					</DenteButton>
					<DenteButton
						variant="primary"
						size="sm"
						onClick={handleSave}
						aria-busy={isSaving}
						clinicalAutonomy
						data-testid="save-patient-field-requirements-btn"
						leftIcon={<Save className="w-3.5 h-3.5" />}
					>
						{isSaved ? "Сохранено!" : "Сохранить"}
					</DenteButton>
				</div>
			</div>

			<div className="grid grid-cols-1 md:grid-cols-2 gap-4">
				{(
					[
						{
							key: "requirePhone",
							label: "Номер телефона",
							badge: "Обязательно",
							desc: "Блокирует сохранение без ввода номера телефона для СМС и визитов.",
						},
						{
							key: "requireAdvertisingSource",
							label: "Рекламный источник",
							badge: "Обязательно",
							desc: "Обязывает выбрать источник (Сайт, Карты, Сарафан) для точной оценки окупаемости рекламы.",
						},
						{
							key: "requireSnils",
							label: "СНИЛС (11 цифр)",
							badge: "Для ЕГИСЗ",
							desc: "Обязателен для клиник, подписывающих ЭМК с УКЭП в ЕГИСЗ РЭМД.",
						},
						{
							key: "requireBirthDate",
							label: "Дата рождения",
							badge: "Обязательно",
							desc: "Требуется для разделения взрослой/детской одонтограммы и анестезии.",
						},
					] as const
				).map((f) => (
					<div key={f.key} className="p-4 rounded-2xl bg-[var(--paper-soft)]/50 border border-[var(--line)] flex items-start justify-between gap-3">
						<div className="space-y-1">
							<div className="flex items-center gap-2">
								<span className="font-bold text-sm text-[var(--ink)]">{f.label}</span>
								{requirements[f.key] && (
									<span className="text-xs px-2 py-0.5 rounded bg-[var(--danger-soft)] text-[var(--danger)] border border-[var(--danger-line,var(--danger-soft))] font-medium">{f.badge}</span>
								)}
							</div>
							<p className="text-xs text-[var(--ink-muted)] m-0">{f.desc}</p>
						</div>
						<DenteSwitch
							checked={Boolean(requirements[f.key])}
							onCheckedChange={() => handleToggle(f.key)}
							ariaLabel={f.label}
							testId={`toggle-${f.key.replace(/[A-Z]/g, (m) => `-${m.toLowerCase()}`)}`}
							className="shrink-0 mt-1"
						/>
					</div>
				))}
			</div>
		</div>
	);
}
