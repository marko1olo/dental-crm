import React, { useEffect, useState } from "react";
import { RotateCcw, Save, Settings } from "lucide-react";
import { generateUuidV7 } from "@dental/shared";
import {
	DEFAULT_PATIENT_FIELD_REQUIREMENTS,
	loadPatientFieldRequirements,
	type PatientFieldRequirements,
	savePatientFieldRequirements,
} from "../../patients/patientFieldRequirementsConfig";
import { showToast } from "../../GlobalToast";
import { denteClinicalMutationHeaders, denteClinicalReadHeaders } from "../../../lib/denteRequestHeaders";
import { clientLogger } from "../../../services/logging/clientLogger";
import { DenteButton } from "../../ui";

export function PatientFieldRequirementsSettings() {
	const [requirements, setRequirements] = useState<PatientFieldRequirements>(() => loadPatientFieldRequirements());
	const [isSaved, setIsSaved] = useState(false);

	useEffect(() => {
		let isMounted = true;
		fetch("/api/marketing/patient-field-requirements", {
			headers: denteClinicalReadHeaders(),
		})
			.then((res) => (res.ok ? res.json() : null))
			.then((serverData) => {
				if (!isMounted || !serverData || typeof serverData !== "object") return;
				const envelope = serverData as { data?: unknown };
				const raw = envelope.data && typeof envelope.data === "object" ? envelope.data : serverData;
				const rec = raw as Partial<PatientFieldRequirements>;
				const next: PatientFieldRequirements = {
					...loadPatientFieldRequirements(),
					...(typeof rec.requirePhone === "boolean" ? { requirePhone: rec.requirePhone } : {}),
					...(typeof rec.requireAdvertisingSource === "boolean"
						? { requireAdvertisingSource: rec.requireAdvertisingSource }
						: {}),
					...(typeof rec.requireSnils === "boolean" ? { requireSnils: rec.requireSnils } : {}),
					...(typeof rec.requireBirthDate === "boolean"
						? { requireBirthDate: rec.requireBirthDate }
						: {}),
				};
				setRequirements(next);
				savePatientFieldRequirements(next);
			})
			.catch((err) => {
				clientLogger.warn("Offline/fallback mode while loading patient field requirements", err, {
					module: "PatientFieldRequirementsSettings",
				});
			});
		return () => {
			isMounted = false;
		};
	}, []);

	const handleToggle = (key: keyof PatientFieldRequirements) => {
		setRequirements((prev) => ({ ...prev, [key]: !prev[key] }));
		setIsSaved(false);
	};

	const handleSave = async () => {
		savePatientFieldRequirements(requirements);
		setIsSaved(true);
		try {
			const res = await fetch("/api/marketing/patient-field-requirements", {
				method: "PUT",
				headers: {
					"Content-Type": "application/json",
					"Idempotency-Key": generateUuidV7(),
					...denteClinicalMutationHeaders(),
				},
				body: JSON.stringify(requirements),
			});
			if (!res.ok) {
				throw new Error(`Server returned status ${res.status}`);
			}
			showToast("Настройки обязательности полей сохранены на сервере", "success");
		} catch (err) {
			clientLogger.warn("Saved patient field requirements to local cache only", err, {
				module: "PatientFieldRequirementsSettings",
			});
			showToast("Настройки сохранены локально (сервер недоступен)", "info");
		}
		setTimeout(() => setIsSaved(false), 2500);
	};

	const handleReset = async () => {
		const resetReq = { ...DEFAULT_PATIENT_FIELD_REQUIREMENTS };
		setRequirements(resetReq);
		savePatientFieldRequirements(resetReq);
		setIsSaved(true);
		try {
			const res = await fetch("/api/marketing/patient-field-requirements", {
				method: "PUT",
				headers: {
					"Content-Type": "application/json",
					"Idempotency-Key": generateUuidV7(),
					...denteClinicalMutationHeaders(),
				},
				body: JSON.stringify(resetReq),
			});
			if (!res.ok) {
				throw new Error(`Server returned status ${res.status}`);
			}
			showToast("Настройки сброшены по умолчанию", "success");
		} catch (err) {
			clientLogger.warn("Failed to reset patient field requirements on server", err, {
				module: "PatientFieldRequirementsSettings",
			});
			showToast("Настройки сброшены локально (сервер недоступен)", "warning");
		}
		setTimeout(() => setIsSaved(false), 2500);
	};

	return (
		<div className="p-6 rounded-3xl bg-[var(--paper)] border border-[var(--line)] space-y-6" data-testid="patient-field-requirements-section">
			<div className="flex flex-wrap items-center justify-between gap-3 pb-4 border-b border-[var(--line)]">
				<div className="space-y-1">
					<h3 className="text-base font-bold text-[var(--ink)] m-0 flex items-center gap-2">
						<Settings size={18} className="text-[var(--primary)]" />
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
							desc: "Обязывает выбрать источник (Сайт, Карты, Сарафан) для 100% точности ROMI.",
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
						<label className="relative inline-flex items-center cursor-pointer shrink-0 mt-1">
							<input
								type="checkbox"
								checked={Boolean(requirements[f.key])}
								onChange={() => handleToggle(f.key)}
								className="sr-only peer"
								data-testid={`toggle-${f.key.replace(/[A-Z]/g, (m) => `-${m.toLowerCase()}`)}`}
							/>
							<div className="w-11 h-6 bg-slate-300 peer-focus:outline-none rounded-full peer dark:bg-slate-700 peer-checked:after:translate-x-full peer-checked:after:border-white after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:bg-white after:border-slate-300 after:border after:rounded-full after:h-5 after:w-5 after:transition-all peer-checked:bg-[var(--primary)]" />
						</label>
					</div>
				))}
			</div>
		</div>
	);
}
