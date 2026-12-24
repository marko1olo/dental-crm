import React, { useRef, useState } from "react";
import { parseStrictFiniteNumber } from "../../../utils/strictNumberParsing";
import { DenteInput } from "../../ui";

interface GeneralCleaningExposureFieldsProps {
	exposureMinutes: number;
	setExposureMinutes: (m: number) => void;
	uvMinutes: number;
	setUvMinutes: (m: number) => void;
	ventilationMinutes: number;
	setVentilationMinutes: (m: number) => void;
	operatorStaffName: string;
	setOperatorStaffName: (n: string) => void;
	nextPlannedDate: string;
}

export function GeneralCleaningExposureFields(p: GeneralCleaningExposureFieldsProps) {
	const [expDraft, setExpDraft] = useState<string>(String(p.exposureMinutes));
	const [expError, setExpError] = useState<string | undefined>(undefined);
	const [lastExpProp, setLastExpProp] = useState<number>(p.exposureMinutes);
	const committedExpRef = useRef<number>(p.exposureMinutes);

	const [uvDraft, setUvDraft] = useState<string>(String(p.uvMinutes));
	const [uvError, setUvError] = useState<string | undefined>(undefined);
	const [lastUvProp, setLastUvProp] = useState<number>(p.uvMinutes);
	const committedUvRef = useRef<number>(p.uvMinutes);

	const [ventDraft, setVentDraft] = useState<string>(String(p.ventilationMinutes));
	const [ventError, setVentError] = useState<string | undefined>(undefined);
	const [lastVentProp, setLastVentProp] = useState<number>(p.ventilationMinutes);
	const committedVentRef = useRef<number>(p.ventilationMinutes);

	if (p.exposureMinutes !== lastExpProp) {
		setLastExpProp(p.exposureMinutes);
		if (p.exposureMinutes !== committedExpRef.current) {
			committedExpRef.current = p.exposureMinutes;
			setExpDraft(String(p.exposureMinutes));
			setExpError(undefined);
		}
	}
	if (p.uvMinutes !== lastUvProp) {
		setLastUvProp(p.uvMinutes);
		if (p.uvMinutes !== committedUvRef.current) {
			committedUvRef.current = p.uvMinutes;
			setUvDraft(String(p.uvMinutes));
			setUvError(undefined);
		}
	}
	if (p.ventilationMinutes !== lastVentProp) {
		setLastVentProp(p.ventilationMinutes);
		if (p.ventilationMinutes !== committedVentRef.current) {
			committedVentRef.current = p.ventilationMinutes;
			setVentDraft(String(p.ventilationMinutes));
			setVentError(undefined);
		}
	}

	const handleIntMinutesChange = (
		raw: string,
		min: number,
		max: number,
		setDraft: (v: string) => void,
		setErr: (v: string | undefined) => void,
		committedRef: React.MutableRefObject<number>,
		commit: (v: number) => void,
	) => {
		setDraft(raw);
		const parsed = parseStrictFiniteNumber(raw);
		if (parsed === null || !Number.isInteger(parsed) || parsed < min || parsed > max) {
			setErr(`Укажите от ${min} до ${max} мин.`);
			return;
		}
		setErr(undefined);
		committedRef.current = parsed;
		commit(parsed);
	};

	return (
		<>
			<div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
				<DenteInput
					label="Экспозиция (мин)"
					type="text"
					inputMode="numeric"
					value={expDraft}
					error={expError}
					onChange={(e) =>
						handleIntMinutesChange(
							e.target.value,
							5,
							240,
							setExpDraft,
							setExpError,
							committedExpRef,
							p.setExposureMinutes,
						)
					}
					className="font-bold text-center"
					required
				/>

				<DenteInput
					label="УФ-облучение (мин)"
					type="text"
					inputMode="numeric"
					value={uvDraft}
					error={uvError}
					onChange={(e) =>
						handleIntMinutesChange(
							e.target.value,
							0,
							240,
							setUvDraft,
							setUvError,
							committedUvRef,
							p.setUvMinutes,
						)
					}
					className="font-bold text-center"
					required
				/>

				<DenteInput
					label="Проветривание (мин)"
					type="text"
					inputMode="numeric"
					value={ventDraft}
					error={ventError}
					onChange={(e) =>
						handleIntMinutesChange(
							e.target.value,
							0,
							120,
							setVentDraft,
							setVentError,
							committedVentRef,
							p.setVentilationMinutes,
						)
					}
					className="font-bold text-center"
					required
				/>
			</div>

			<div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
				<DenteInput
					label="ФИО ответственного исполнителя"
					type="text"
					value={p.operatorStaffName}
					onChange={(e) => p.setOperatorStaffName(e.target.value)}
					required
				/>

				<div className="p-3 rounded-lg border border-[var(--line,#e2e8f0)] bg-[var(--paper-soft,#f8fafc)] flex items-center justify-between">
					<div>
						<div className="text-[11px] text-[var(--muted,#64748b)] font-semibold">Следующая плановая уборка:</div>
						<div className="text-sm font-extrabold text-[var(--ink,#0f172a)]">{p.nextPlannedDate}</div>
					</div>
					<span className="text-xs font-bold px-2 py-0.5 rounded bg-teal-100 text-teal-800">
						Интервал 7 дней
					</span>
				</div>
			</div>
		</>
	);
}
