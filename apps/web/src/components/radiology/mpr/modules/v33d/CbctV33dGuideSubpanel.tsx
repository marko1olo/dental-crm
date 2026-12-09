import React, { useEffect, useState } from "react";
import type {
	MultiImplantBiomechanicsReport,
	MultiImplantFixtureInput,
} from "@dental/shared/radiology";
import { CheckCircle2, Printer, Send } from "lucide-react";
import { DenteButton } from "../../../../ui";
import { radiology3dApiClient } from "./radiology3dApiClient";
import { printSurgicalDrillProtocolA4 } from "./SurgicalDrillProtocolA4Sheet";

interface CbctV33dGuideSubpanelProps {
	readonly studyId?: string | undefined;
	readonly studyTitle: string;
	readonly patientId?: string | undefined;
	readonly boneClass: "D1" | "D2" | "D3" | "D4";
	readonly multiImplantPlanId?: string | undefined;
	readonly stlRegistrationId?: string | undefined;
	readonly registrationMatrix4x4?: readonly number[] | undefined;
	readonly implants: readonly MultiImplantFixtureInput[];
	readonly biomechanics: MultiImplantBiomechanicsReport;
	readonly hidePrimaryButton?: boolean | undefined;
	readonly onRegisterPrimaryAction?: ((fn: () => void) => void) | undefined;
}

export const CbctV33dGuideSubpanel: React.FC<CbctV33dGuideSubpanelProps> = ({
	studyId,
	studyTitle,
	patientId,
	boneClass,
	multiImplantPlanId,
	stlRegistrationId,
	registrationMatrix4x4,
	implants,
	biomechanics,
	hidePrimaryButton = false,
	onRegisterPrimaryAction,
}) => {
	const [sleeveSystem, setSleeveSystem] = useState("DENTE-SLEEVE-5.0");
	const [notes, setNotes] = useState("");
	const [isSending, setIsSending] = useState(false);
	const [isPrinting, setIsPrinting] = useState(false);
	const [sentOrderInfo, setSentOrderInfo] = useState<string | null>(null);
	const [errorMsg, setErrorMsg] = useState<string | null>(null);

	const handlePrintDrillSheet = async () => {
		setErrorMsg(null);
		setIsPrinting(true);
		try {
			await printSurgicalDrillProtocolA4({
				studyTitle,
				sleeveSystem,
				boneClass,
				implants,
				biomechanics,
			});
		} catch (err: unknown) {
			setErrorMsg(
				err instanceof Error ? err.message : "Не удалось открыть печать протокола.",
			);
		} finally {
			setIsPrinting(false);
		}
	};

	const handleSendToLab = async () => {
		if (!studyId) {
			setErrorMsg("Исследование не привязано к серверной карточке.");
			return;
		}
		if (implants.length === 0) {
			setErrorMsg("Добавьте хотя бы один имплантат в план.");
			return;
		}
		setErrorMsg(null);
		setIsSending(true);
		try {
			const res = await radiology3dApiClient.sendSurgicalGuideToLab(studyId, {
				...(patientId ? { patientId } : {}),
				...(multiImplantPlanId ? { multiImplantPlanId } : {}),
				...(stlRegistrationId ? { stlRegistrationId } : {}),
				...(registrationMatrix4x4
					? { registrationMatrix4x4: [...registrationMatrix4x4] }
					: {}),
				sleeveSystem,
				guideFeeKopecks: 0,
				...(notes.trim() ? { clinicalNotes: notes.trim() } : {}),
				implants: [...implants],
			});
			setSentOrderInfo(
				`Передано в лабораторию (${res.labOrderNumber ?? "наряд создан"}). Данные пациента обезличены.`,
			);
		} catch (err: unknown) {
			setErrorMsg(
				err instanceof Error
					? err.message
					: "Не удалось отправить шаблон в лабораторию.",
			);
		} finally {
			setIsSending(false);
		}
	};

	useEffect(() => {
		onRegisterPrimaryAction?.(() => {
			void handleSendToLab();
		});
	});

	return (
		<div className="flex flex-col gap-2.5" data-testid="cbct-v33d-guide-panel">
			<label className="flex flex-col gap-1 text-xs">
				<span className="text-[var(--ink-muted)]">Система направляющих втулок</span>
				<select
					value={sleeveSystem}
					onChange={(e) => setSleeveSystem(e.target.value)}
					className="h-9 max-md:min-h-[44px] rounded-lg border border-[var(--line)] bg-[var(--paper)] px-2.5 text-sm text-[var(--ink)]"
				>
					<option value="DENTE-SLEEVE-5.0">Универсальная Ø5.0 мм</option>
					<option value="NAV-SLEEVE-4.8">Навигационная Ø4.8 мм</option>
					<option value="CONICAL-SLEEVE-5.0">Коническая Ø5.0 мм</option>
				</select>
			</label>

			<label className="flex flex-col gap-1 text-xs">
				<span className="text-[var(--ink-muted)]">Примечание для техника</span>
				<textarea
					rows={2}
					value={notes}
					onChange={(e) => setNotes(e.target.value)}
					placeholder="Опора на сохранённые зубы, окна контроля посадки"
					className="rounded-lg border border-[var(--line)] bg-[var(--paper)] p-2 text-xs text-[var(--ink)]"
				/>
			</label>

			<div className="rounded-lg border border-[var(--line)] bg-[var(--paper-soft)] p-2.5 flex flex-col gap-1 text-xs">
				<div className="flex justify-between">
					<span className="text-[var(--ink-muted)]">Опор в шаблоне</span>
					<span className="font-mono font-semibold text-[var(--ink)]">
						{implants.length}
					</span>
				</div>
				<div className="flex justify-between">
					<span className="text-[var(--ink-muted)]">Мин. зазор между втулками</span>
					<span
						className={`font-mono font-semibold ${
							implants.length < 2 || biomechanics.minSleeveClearanceMm >= 90
								? "text-[var(--ink-muted)]"
								: biomechanics.minSleeveClearanceMm < 0.5
									? "text-[var(--danger)]"
									: "text-[var(--success)]"
						}`}
					>
						{implants.length < 2 || biomechanics.minSleeveClearanceMm >= 90
							? "—"
							: `${biomechanics.minSleeveClearanceMm.toFixed(2)} мм`}
					</span>
				</div>
			</div>

			{sentOrderInfo && (
				<div className="flex items-center gap-1.5 text-xs text-[var(--success)] bg-[var(--success-soft)] border border-[var(--success)]/30 px-2.5 py-1.5 rounded-lg">
					<CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
					<span>{sentOrderInfo}</span>
				</div>
			)}
			{errorMsg && (
				<div className="text-xs text-[var(--danger)] bg-[var(--danger-soft)] border border-[var(--danger)]/30 px-2.5 py-1.5 rounded-lg">
					{errorMsg}
				</div>
			)}

			<DenteButton
				type="button"
				variant="secondary"
				size="sm"
				onClick={handlePrintDrillSheet}
				loading={isPrinting}
				className="w-full max-md:min-h-[44px]"
				leftIcon={<Printer className="w-3.5 h-3.5 shrink-0" />}
				data-testid="cbct-v33d-print-drill-a4-btn"
			>
				<span>Печать карты сверления</span>
			</DenteButton>

			{!hidePrimaryButton && (
				<DenteButton
					type="button"
					variant="secondary"
					size="sm"
					onClick={handleSendToLab}
					loading={isSending}
					className="w-full max-md:min-h-[44px]"
					leftIcon={<Send className="w-3.5 h-3.5 shrink-0" />}
					data-testid="cbct-v33d-send-guide-lab-btn"
				>
					<span>Отправить шаблон в ЗТЛ</span>
				</DenteButton>
			)}
		</div>
	);
};
