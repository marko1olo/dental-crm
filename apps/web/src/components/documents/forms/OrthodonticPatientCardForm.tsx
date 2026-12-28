import React, { useState, useMemo, useEffect, useRef, useCallback } from "react";
import { RefreshCw, CheckCircle2 } from "lucide-react";
import { getClinicTodayYmd } from "@dental/shared/time/clinicTime";
import { useAppStore } from "../../../store/appStore";
import { resolveClinicTimeZone } from "../ndflXml/fnsNdflXmlPresets";
import { DenteButton, DenteInput, DenteSelect } from "../../ui/index.js";
import { DocumentPayloadCard } from "../DocumentPayloadCard";
import {
	calculateTonnIndex,
	calculatePontIndex,
	type OrthodonticCard043_1uPayload,
	type FacialProfileType,
	type OrthodonticAppliancePlan,
	type Patient,
	type PontIndexResult,
	type TonnIndexResult,
} from "@dental/shared";
import { loadLatestCephalometricStudy } from "../../orthodontics/cephalometricPersistence";
import { parseStrictFiniteNumber } from "../../../utils/strictNumberParsing";

type LipCompetenceType = "competent_closed" | "incompetent_open" | "closed_with_strain";

export interface BuildOrthodonticCardPayloadInput {
	readonly initialPayload?: Partial<OrthodonticCard043_1uPayload> | undefined;
	readonly resolvedClinicTz: string;
	readonly snaAngle: number | null;
	readonly snbAngle: number | null;
	readonly anbAngle: number | null;
	readonly fmaAngle: number | null;
	readonly profileType: FacialProfileType | null;
	readonly lipCompetence: LipCompetenceType | null;
	readonly applianceType: OrthodonticAppliancePlan["applianceType"];
	readonly durationMonths: number | null;
	readonly tonnResult: TonnIndexResult | null;
	readonly pontResult: PontIndexResult | null;
}

export function buildOrthodonticCardPayload(
	input: BuildOrthodonticCardPayloadInput,
): OrthodonticCard043_1uPayload {
	const {
		initialPayload,
		resolvedClinicTz,
		snaAngle,
		snbAngle,
		anbAngle,
		fmaAngle,
		profileType,
		lipCompetence,
		applianceType,
		durationMonths,
		tonnResult,
		pontResult,
	} = input;

	const skeletalClass =
		anbAngle !== null
			? anbAngle > 4
				? "class_2_sub_1"
				: anbAngle < 0
					? "class_3"
					: "class_1"
			: (initialPayload?.cephalometry?.skeletalClass ?? null);

	return {
		formNumber: "ortho_card",
		clinicLegalName: initialPayload?.clinicLegalName ?? "",
		clinicAddress: initialPayload?.clinicAddress ?? null,
		clinicOgrn: initialPayload?.clinicOgrn ?? null,
		clinicInn: initialPayload?.clinicInn ?? null,
		clinicLicenseNumber: initialPayload?.clinicLicenseNumber ?? null,
		clinicLicenseDate: initialPayload?.clinicLicenseDate ?? null,
		clinicLicenseIssuer: initialPayload?.clinicLicenseIssuer ?? null,
		medicalCardNumber: initialPayload?.medicalCardNumber ?? "",
		cardOpenedDate: initialPayload?.cardOpenedDate ?? getClinicTodayYmd(resolvedClinicTz),
		patientFullName: initialPayload?.patientFullName ?? "",
		patientBirthDate: initialPayload?.patientBirthDate ?? "",
		patientSex: initialPayload?.patientSex ?? null,
		patientPhone: initialPayload?.patientPhone ?? null,
		patientAddress: initialPayload?.patientAddress ?? null,
		legalRepresentativeFullName: initialPayload?.legalRepresentativeFullName ?? null,
		orthodontistFullName: initialPayload?.orthodontistFullName ?? "",
		orthodonticDiagnosis: initialPayload?.orthodonticDiagnosis ?? "",
		icd10DiagnosisCode: initialPayload?.icd10DiagnosisCode ?? "",
		angleMolarClassRight: initialPayload?.angleMolarClassRight ?? null,
		angleMolarClassLeft: initialPayload?.angleMolarClassLeft ?? null,
		angleCanineClassRight: initialPayload?.angleCanineClassRight ?? null,
		angleCanineClassLeft: initialPayload?.angleCanineClassLeft ?? null,
		anthropometry: {
			facialType: initialPayload?.anthropometry?.facialType ?? null,
			profileType,
			facialSymmetry: initialPayload?.anthropometry?.facialSymmetry ?? null,
			chinDeviationMm: initialPayload?.anthropometry?.chinDeviationMm ?? null,
			nasolabialAngleDegrees: initialPayload?.anthropometry?.nasolabialAngleDegrees ?? null,
			mentolabialSulcus: initialPayload?.anthropometry?.mentolabialSulcus ?? null,
			lipCompetenceAtRest: lipCompetence,
			incisalDisplayAtSmileMm: initialPayload?.anthropometry?.incisalDisplayAtSmileMm ?? null,
			gummySmileMm: initialPayload?.anthropometry?.gummySmileMm ?? null,
			photoProtocolCompleted: initialPayload?.anthropometry?.photoProtocolCompleted ?? false,
		},
		cephalometry: {
			snaAngle,
			snbAngle,
			anbAngle,
			witsAppraisalMm: initialPayload?.cephalometry?.witsAppraisalMm ?? null,
			fmaAngle,
			snGoGnAngle: initialPayload?.cephalometry?.snGoGnAngle ?? null,
			upperIncisorToNaAngle: initialPayload?.cephalometry?.upperIncisorToNaAngle ?? null,
			upperIncisorToNaMm: initialPayload?.cephalometry?.upperIncisorToNaMm ?? null,
			lowerIncisorToNbAngle: initialPayload?.cephalometry?.lowerIncisorToNbAngle ?? null,
			lowerIncisorToNbMm: initialPayload?.cephalometry?.lowerIncisorToNbMm ?? null,
			interincisalAngle: initialPayload?.cephalometry?.interincisalAngle ?? null,
			growthPattern: initialPayload?.cephalometry?.growthPattern ?? null,
			skeletalClass,
		},
		tonnIndexNotes:
			tonnResult && tonnResult.discrepancyType !== "insufficient_data"
				? `Индекс Тона: SI/Si = ${tonnResult.ratio.toFixed(2)} (Норма: ${tonnResult.normReference.toFixed(2)}) — ${tonnResult.interpretation}`
				: (initialPayload?.tonnIndexNotes ?? ""),
		pontIndexNotes:
			pontResult &&
			pontResult.premolars.status !== "insufficient_data" &&
			pontResult.molars.status !== "insufficient_data"
				? pontResult.interpretation
				: (initialPayload?.pontIndexNotes ?? ""),
		boltonIndexNotes: initialPayload?.boltonIndexNotes ?? "",
		korkhausIndexNotes: initialPayload?.korkhausIndexNotes ?? "",
		appliancePlan: {
			applianceType,
			alignerStepsCount: initialPayload?.appliancePlan?.alignerStepsCount ?? null,
			extractionPlan: initialPayload?.appliancePlan?.extractionPlan ?? null,
			treatmentStages: initialPayload?.appliancePlan?.treatmentStages ?? [],
			estimatedDurationMonths: durationMonths,
			retentionProtocol: initialPayload?.appliancePlan?.retentionProtocol ?? "",
		},
	};
}

export interface OrthodonticPatientCandidate {
	readonly id?: string | undefined;
	readonly administrativeProfile?: {
		readonly orthodonticProgress?: {
			readonly cephAnalysis?: unknown;
		} | undefined;
	} | undefined;
	readonly orthodonticProgress?: {
		readonly cephAnalysis?: unknown;
	} | undefined;
}

export interface OrthodonticPatientCardFormProps {
	initialPayload?: Partial<OrthodonticCard043_1uPayload> | undefined;
	onChange?: ((payload: OrthodonticCard043_1uPayload) => void) | undefined;
	disabled?: boolean | undefined;
	patient?: Patient | OrthodonticPatientCandidate | null | undefined;
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function extractCephAngles(source: unknown): { sna?: number | undefined; snb?: number | undefined; anb?: number | undefined; fma?: number | undefined; savedAt?: string | undefined } | null {
	if (!isPlainRecord(source)) return null;
	const src = source;
	const analysis = isPlainRecord(src.analysis) ? src.analysis : src;
	const trgValues = isPlainRecord(analysis.trgValues) ? analysis.trgValues : {};

	let sna = typeof trgValues.sna === "number" ? trgValues.sna : undefined;
	let snb = typeof trgValues.snb === "number" ? trgValues.snb : undefined;
	let anb = typeof trgValues.anb === "number" ? trgValues.anb : undefined;
	let fma = typeof trgValues.fma === "number" ? trgValues.fma : undefined;

	if (Array.isArray(analysis.measurements)) {
		for (const m of analysis.measurements) {
			if (isPlainRecord(m) && typeof m["value"] === "number") {
				const value = m["value"];
				const id = typeof m["id"] === "string" ? m["id"].toLowerCase() : "";
				const sym = typeof m["symbol"] === "string" ? m["symbol"].toLowerCase() : "";
				if (id === "sna" || sym === "sna") sna = value;
				if (id === "snb" || sym === "snb") snb = value;
				if (id === "anb" || sym === "anb") anb = value;
				if (id === "fma" || sym === "fma") fma = value;
			}
		}
	}

	if (sna !== undefined || snb !== undefined || anb !== undefined) {
		const savedAt = typeof src.savedAt === "string" ? src.savedAt : undefined;
		return { sna, snb, anb, fma, savedAt };
	}
	return null;
}

export const OrthodonticPatientCardForm: React.FC<OrthodonticPatientCardFormProps> = React.memo(
	function OrthodonticPatientCardForm({ initialPayload, onChange, disabled, patient }) {
		const clinicTimezone = useAppStore(
			(s) => s.clinicProfileDraft?.timezone ?? s.dashboard?.clinicSettings?.profile?.timezone,
		);
		const resolvedClinicTz = resolveClinicTimeZone(clinicTimezone);
		const [activeSection, setActiveSection] = useState<"indices" | "cephalometry" | "anthropometry" | "plan">("indices");

		// Tooth crown width inputs (in mm) — empty until clinician enters real measurements
		const [upperIncisors, setUpperIncisors] = useState<Record<"t12" | "t11" | "t21" | "t22", number | null>>({
			t12: null,
			t11: null,
			t21: null,
			t22: null,
		});
		const [lowerIncisors, setLowerIncisors] = useState<Record<"t42" | "t41" | "t31" | "t32", number | null>>({
			t42: null,
			t41: null,
			t31: null,
			t32: null,
		});

		// Pont measurements (in mm)
		const [premolarWidthActual, setPremolarWidthActual] = useState<number | null>(null);
		const [molarWidthActual, setMolarWidthActual] = useState<number | null>(null);

		// TRG Angles
		const [snaAngle, setSnaAngle] = useState<number | null>(
			initialPayload?.cephalometry?.snaAngle ?? null,
		);
		const [snbAngle, setSnbAngle] = useState<number | null>(
			initialPayload?.cephalometry?.snbAngle ?? null,
		);
		const [anbAngle, setAnbAngle] = useState<number | null>(
			initialPayload?.cephalometry?.anbAngle ?? null,
		);
		const [fmaAngle, setFmaAngle] = useState<number | null>(
			initialPayload?.cephalometry?.fmaAngle ?? null,
		);

		const [syncedCephStudy, setSyncedCephStudy] = useState<{
			date?: string | undefined;
			sna?: number | undefined;
			snb?: number | undefined;
			anb?: number | undefined;
		} | null>(null);

		const syncFromCephStudy = useCallback(() => {
			const adminProfile = isPlainRecord(patient) ? patient["administrativeProfile"] : undefined;
			const adminOrtho = isPlainRecord(adminProfile) ? adminProfile["orthodonticProgress"] : undefined;
			const directOrtho = isPlainRecord(patient) ? patient["orthodonticProgress"] : undefined;
			const candidate =
				(isPlainRecord(adminOrtho) ? adminOrtho["cephAnalysis"] : undefined) ??
				(isPlainRecord(directOrtho) ? directOrtho["cephAnalysis"] : undefined) ??
				loadLatestCephalometricStudy(patient?.id);
			const extracted = extractCephAngles(candidate);
			if (extracted) {
				setSyncedCephStudy({
					date: extracted.savedAt,
					sna: extracted.sna,
					snb: extracted.snb,
					anb: extracted.anb,
				});
				if (extracted.sna !== undefined) setSnaAngle(extracted.sna);
				if (extracted.snb !== undefined) setSnbAngle(extracted.snb);
				if (extracted.anb !== undefined) setAnbAngle(extracted.anb);
				if (extracted.fma !== undefined) setFmaAngle(extracted.fma);
				return true;
			}
			return false;
		}, [patient]);

		useEffect(() => {
			if (!initialPayload?.cephalometry?.snaAngle) {
				syncFromCephStudy();
			}
		}, [syncFromCephStudy, initialPayload?.cephalometry?.snaAngle]);

		// Facial anthropometry
		const [profileType, setProfileType] = useState<FacialProfileType | null>(
			initialPayload?.anthropometry?.profileType ?? null,
		);
		const [lipCompetence, setLipCompetence] = useState<LipCompetenceType | null>(
			initialPayload?.anthropometry?.lipCompetenceAtRest ?? null,
		);

		// Appliance plan
		const [applianceType, setApplianceType] = useState<OrthodonticAppliancePlan["applianceType"]>(
			initialPayload?.appliancePlan?.applianceType ?? null,
		);
		const [durationMonths, setDurationMonths] = useState<number | null>(
			initialPayload?.appliancePlan?.estimatedDurationMonths ?? null,
		);

		const allUpperFilled =
			upperIncisors.t12 !== null &&
			upperIncisors.t11 !== null &&
			upperIncisors.t21 !== null &&
			upperIncisors.t22 !== null;
		const allLowerFilled =
			lowerIncisors.t42 !== null &&
			lowerIncisors.t41 !== null &&
			lowerIncisors.t31 !== null &&
			lowerIncisors.t32 !== null;

		const sumUpper = allUpperFilled
			? (upperIncisors.t12 ?? 0) + (upperIncisors.t11 ?? 0) + (upperIncisors.t21 ?? 0) + (upperIncisors.t22 ?? 0)
			: 0;
		const sumLower = allLowerFilled
			? (lowerIncisors.t42 ?? 0) + (lowerIncisors.t41 ?? 0) + (lowerIncisors.t31 ?? 0) + (lowerIncisors.t32 ?? 0)
			: 0;

		// Calculate Tonn only when all 8 incisors are entered
		const tonnResult = useMemo(() => {
			if (!allUpperFilled || !allLowerFilled) return null;
			return calculateTonnIndex(sumUpper, sumLower);
		}, [allUpperFilled, allLowerFilled, sumUpper, sumLower]);

		// Calculate Pont only when upper incisors and actual widths are entered
		const pontResult = useMemo(() => {
			if (!allUpperFilled || (premolarWidthActual === null && molarWidthActual === null)) return null;
			return calculatePontIndex(sumUpper, premolarWidthActual ?? 0, molarWidthActual ?? 0);
		}, [allUpperFilled, sumUpper, premolarWidthActual, molarWidthActual]);

		// Bidirectional data binding: call onChange when inputs change
		const onChangeRef = useRef(onChange);
		onChangeRef.current = onChange;

		useEffect(() => {
			if (!onChangeRef.current) return;
			const payload = buildOrthodonticCardPayload({
				initialPayload,
				resolvedClinicTz,
				snaAngle,
				snbAngle,
				anbAngle,
				fmaAngle,
				profileType,
				lipCompetence,
				applianceType,
				durationMonths,
				tonnResult,
				pontResult,
			});
			onChangeRef.current(payload);
		}, [
			initialPayload,
			resolvedClinicTz,
			snaAngle,
			snbAngle,
			anbAngle,
			fmaAngle,
			profileType,
			lipCompetence,
			applianceType,
			durationMonths,
			tonnResult,
			pontResult,
		]);

		return (
			<div className="document-form-container orthodontic-card-wrapper">
				<DocumentPayloadCard
					title="Ортодонтическая карта приёма"
					description="Антропометрия лица, цефалометрия ТРГ, расчет индексов Тона, Пона, Болтона и план аппаратурного лечения"
				>
					<div className="document-form-nav-tabs flex flex-wrap gap-2 mb-4">
						<DenteButton
							type="button"
							variant="secondary"
							size="sm"
							className={activeSection === "indices" ? "bg-[var(--primary)]/15 text-[var(--primary)] border-[var(--primary)] font-semibold" : ""}
							onClick={() => setActiveSection("indices")}
						>
							Биометрические индексы (Тон, Пон)
						</DenteButton>
						<DenteButton
							type="button"
							variant="secondary"
							size="sm"
							className={activeSection === "cephalometry" ? "bg-[var(--primary)]/15 text-[var(--primary)] border-[var(--primary)] font-semibold" : ""}
							onClick={() => setActiveSection("cephalometry")}
						>
							Цефалометрия ТРГ
						</DenteButton>
						<DenteButton
							type="button"
							variant="secondary"
							size="sm"
							className={activeSection === "anthropometry" ? "bg-[var(--primary)]/15 text-[var(--primary)] border-[var(--primary)] font-semibold" : ""}
							onClick={() => setActiveSection("anthropometry")}
						>
							Антропометрия лица
						</DenteButton>
						<DenteButton
							type="button"
							variant="secondary"
							size="sm"
							className={activeSection === "plan" ? "bg-[var(--primary)]/15 text-[var(--primary)] border-[var(--primary)] font-semibold" : ""}
							onClick={() => setActiveSection("plan")}
						>
							Аппаратурный план
						</DenteButton>
					</div>

					{activeSection === "indices" && (
						<div className="ortho-indices-section">
							<div className="alert alert-info" style={{ marginBottom: "14px", padding: "10px" }}>
								<div style={{ fontWeight: 700, marginBottom: "4px" }}>Результаты биометрического анализа моделей:</div>
								<div>
									<strong>Индекс Тона:</strong>{" "}
									{tonnResult && tonnResult.discrepancyType !== "insufficient_data"
										? `SI/Si = ${tonnResult.ratio.toFixed(2)} (Норма: ${tonnResult.normReference.toFixed(2)}) — ${tonnResult.interpretation}`
										: "не рассчитан — введите ширину всех 8 резцов"}
								</div>
								<div>
									<strong>Индекс Пона:</strong>{" "}
									{pontResult &&
									pontResult.premolars.status !== "insufficient_data" &&
									pontResult.molars.status !== "insufficient_data"
										? `Премолярная ширина ${pontResult.premolars.actualWidthMm} мм (Норма: ${pontResult.premolars.expectedWidthMm} мм, Δ: ${pontResult.premolars.discrepancyMm > 0 ? `+${pontResult.premolars.discrepancyMm}` : pontResult.premolars.discrepancyMm} мм) | Молярная ширина ${pontResult.molars.actualWidthMm} мм (Норма: ${pontResult.molars.expectedWidthMm} мм, Δ: ${pontResult.molars.discrepancyMm > 0 ? `+${pontResult.molars.discrepancyMm}` : pontResult.molars.discrepancyMm} мм)`
										: "не рассчитан — введите ширину верхних резцов и зубных рядов"}
								</div>
							</div>

							<h4 style={{ margin: "10px 0" }}>Ширина коронок резцов (мм)</h4>
							<div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: "12px", marginBottom: "12px" }}>
								<div style={{ background: "var(--paper-soft)", padding: "10px", borderRadius: "6px" }}>
									<div style={{ fontWeight: 600, marginBottom: "6px" }}>Верхние 4 резца (SI)</div>
									<div style={{ display: "grid", gridTemplateColumns: "1fr 1fr 1fr 1fr", gap: "6px" }}>
										{(["t12", "t11", "t21", "t22"] as const).map((k) => (
											<DenteInput
												key={k}
												label={k.toUpperCase()}
												type="number"
												step="0.1"
												value={upperIncisors[k] ?? ""}
												onChange={(e) => {
													const raw = e.target.value.trim();
													if (!raw) {
														setUpperIncisors((prev) => ({ ...prev, [k]: null }));
														return;
													}
													const parsed = parseStrictFiniteNumber(raw);
													if (parsed !== null) setUpperIncisors((prev) => ({ ...prev, [k]: parsed }));
												}}
											/>
										))}
									</div>
								</div>

								<div style={{ background: "var(--paper-soft)", padding: "10px", borderRadius: "6px" }}>
									<div style={{ fontWeight: 600, marginBottom: "6px" }}>Нижние 4 резца (Si)</div>
									<div style={{ display: "grid", gridTemplateColumns: "1fr 1fr 1fr 1fr", gap: "6px" }}>
										{(["t42", "t41", "t31", "t32"] as const).map((k) => (
											<DenteInput
												key={k}
												label={k.toUpperCase()}
												type="number"
												step="0.1"
												value={lowerIncisors[k] ?? ""}
												onChange={(e) => {
													const raw = e.target.value.trim();
													if (!raw) {
														setLowerIncisors((prev) => ({ ...prev, [k]: null }));
														return;
													}
													const parsed = parseStrictFiniteNumber(raw);
													if (parsed !== null) setLowerIncisors((prev) => ({ ...prev, [k]: parsed }));
												}}
											/>
										))}
									</div>
								</div>
							</div>

							<h4 style={{ margin: "10px 0" }}>Фактическая ширина зубных рядов (мм)</h4>
							<div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: "12px" }}>
								<DenteInput
									label="Премолярная ширина (между 14-24 / 44-34)"
									type="number"
									step="0.5"
									value={premolarWidthActual ?? ""}
									onChange={(e) => {
										const raw = e.target.value.trim();
										if (!raw) {
											setPremolarWidthActual(null);
											return;
										}
										const parsed = parseStrictFiniteNumber(raw);
										if (parsed !== null) setPremolarWidthActual(parsed);
									}}
								/>
								<DenteInput
									label="Молярная ширина (между 16-26 / 46-36)"
									type="number"
									step="0.5"
									value={molarWidthActual ?? ""}
									onChange={(e) => {
										const raw = e.target.value.trim();
										if (!raw) {
											setMolarWidthActual(null);
											return;
										}
										const parsed = parseStrictFiniteNumber(raw);
										if (parsed !== null) setMolarWidthActual(parsed);
									}}
								/>
							</div>
						</div>
					)}

					{activeSection === "cephalometry" && (
						<div className="ortho-trg-section">
							<div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", flexWrap: "wrap", gap: "8px", marginBottom: "8px" }}>
								<h4 style={{ margin: 0 }}>Цефалометрический анализ ТРГ в боковой проекции</h4>
								{syncedCephStudy && (
									<div style={{ display: "flex", alignItems: "center", gap: "8px" }}>
										<span style={{ fontSize: "11px", display: "inline-flex", alignItems: "center", gap: "4px", padding: "3px 8px", borderRadius: "6px", background: "var(--primary-subtle, rgba(var(--primary-rgb, 13, 148, 136), 0.12))", color: "var(--primary)", fontWeight: 600 }}>
											<CheckCircle2 size={13} />
											Синхронизировано с ТРГ {syncedCephStudy.date ? `(${new Intl.DateTimeFormat("ru-RU", { day: "2-digit", month: "2-digit", year: "numeric" }).format(new Date(syncedCephStudy.date))})` : ""}
										</span>
										<DenteButton
											type="button"
											variant="secondary"
											size="sm"
											onClick={syncFromCephStudy}
											title="Обновить углы из последнего сохраненного ТРГ исследования"
											leftIcon={<RefreshCw className="w-3 h-3" />}
										>
											Обновить
										</DenteButton>
									</div>
								)}
							</div>
							<div style={{ display: "grid", gridTemplateColumns: "1fr 1fr 1fr", gap: "10px", margin: "12px 0" }}>
								<DenteInput
									label="Угол SNA (Норма: 82° ± 2°)"
									type="number"
									step="0.5"
									value={snaAngle ?? ""}
									onChange={(e) => {
										const raw = e.target.value.trim();
										if (!raw) {
											setSnaAngle(null);
											return;
										}
										const parsed = parseStrictFiniteNumber(raw);
										if (parsed !== null) setSnaAngle(parsed);
									}}
								/>
								<DenteInput
									label="Угол SNB (Норма: 80° ± 2°)"
									type="number"
									step="0.5"
									value={snbAngle ?? ""}
									onChange={(e) => {
										const raw = e.target.value.trim();
										if (!raw) {
											setSnbAngle(null);
											return;
										}
										const parsed = parseStrictFiniteNumber(raw);
										if (parsed !== null) setSnbAngle(parsed);
									}}
								/>
								<DenteInput
									label="Угол ANB (Норма: 2° ± 2°)"
									type="number"
									step="0.5"
									value={anbAngle ?? ""}
									onChange={(e) => {
										const raw = e.target.value.trim();
										if (!raw) {
											setAnbAngle(null);
											return;
										}
										const parsed = parseStrictFiniteNumber(raw);
										if (parsed !== null) setAnbAngle(parsed);
									}}
								/>
							</div>
							<div style={{ fontSize: "13px", color: "var(--muted)" }}>
								Скелетный класс:{" "}
								<strong>
									{anbAngle === null
										? "не определён — введите угол ANB"
										: anbAngle > 4
											? "II Скелетный класс (прогнатия в/ч или микрогнатия н/ч)"
											: anbAngle < 0
												? "III Скелетный класс (прогения н/ч или ретрогнатия в/ч)"
												: "I Скелетный класс (ортогнатическое соотношение челюстей)"}
								</strong>
							</div>
						</div>
					)}

					{activeSection === "anthropometry" && (
						<div className="ortho-anthropometry-section">
							<h4>Антропометрическая оценка лица и профиля</h4>
							<div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: "12px", margin: "12px 0" }}>
								<DenteSelect
									label="Тип профиля лица"
									options={[
										{ value: "", label: "Не указан" },
										{ value: "straight", label: "Прямой гармоничный" },
										{ value: "convex", label: "Выпуклый (ретрогнатия н/ч / прогнатия в/ч)" },
										{ value: "concave", label: "Вогнутый (прогнатия н/ч / ретрогнатия в/ч)" },
									]}
									value={profileType ?? ""}
									onChange={(val) => {
										if (val === "") setProfileType(null);
										else if (val === "straight" || val === "convex" || val === "concave") {
											setProfileType(val);
										}
									}}
								/>
								<DenteSelect
									label="Смыкание губ"
									options={[
										{ value: "", label: "Не указано" },
										{ value: "competent_closed", label: "Сомкнуты в покое без напряжения" },
										{ value: "incompetent_open", label: "Не смыкаются (зияние ротовой щели)" },
										{ value: "closed_with_strain", label: "Смыкаются с напряжением подбородочной мышцы" },
									]}
									value={lipCompetence ?? ""}
									onChange={(val) => {
										if (val === "") setLipCompetence(null);
										else if (val === "competent_closed" || val === "incompetent_open" || val === "closed_with_strain") {
											setLipCompetence(val);
										}
									}}
								/>
							</div>
						</div>
					)}

					{activeSection === "plan" && (
						<div className="ortho-plan-section">
							<h4>План аппаратурного и ортодонтического лечения</h4>
							<div className="form-group" style={{ marginBottom: "10px" }}>
								<DenteSelect
									label="Выбранная аппаратура"
									options={[
										{ value: "", label: "Не выбрана" },
										{ value: "metal_braces_self_ligating", label: "Брекет-система металлическая самолигирующая" },
										{ value: "metal_braces_standard", label: "Брекет-система металлическая лигатурная" },
										{ value: "ceramic_braces_aesthetic", label: "Брекет-система керамическая эстетическая" },
										{ value: "lingual_braces", label: "Лингвальная брекет-система" },
										{ value: "clear_aligners", label: "Прозрачные элайнеры (каппы)" },
										{ value: "rapid_palatal_expander_haas", label: "Аппарат быстрого нёбного расширения (Haas)" },
										{ value: "functional_twin_block", label: "Функциональный двучелюстной аппарат (Twin Block)" },
										{ value: "plate_removable_orthodontic", label: "Пластиночный съемный аппарат" },
										{ value: "skeletal_anchorage_miniscrews", label: "Микроимпланты / скелетный анкораж" },
									]}
									value={applianceType ?? ""}
									onChange={(val) => {
										if (val === "") {
											setApplianceType(null);
											return;
										}
										const allowed: readonly NonNullable<OrthodonticAppliancePlan["applianceType"]>[] = [
											"metal_braces_self_ligating",
											"metal_braces_standard",
											"ceramic_braces_aesthetic",
											"lingual_braces",
											"clear_aligners",
											"rapid_palatal_expander_haas",
											"functional_twin_block",
											"plate_removable_orthodontic",
											"skeletal_anchorage_miniscrews",
										];
										const matched = allowed.find((item) => item === val);
										if (matched) setApplianceType(matched);
									}}
								/>
							</div>
							<div className="form-group" style={{ marginBottom: "10px" }}>
								<DenteInput
									label="Ориентировочная продолжительность активного этапа (месяцев)"
									type="number"
									min={1}
									max={60}
									value={durationMonths ?? ""}
									onChange={(e) => {
										const raw = e.target.value.trim();
										if (!raw) {
											setDurationMonths(null);
											return;
										}
										const parsed = parseStrictFiniteNumber(raw);
										if (parsed !== null) setDurationMonths(parsed);
									}}
								/>
							</div>
						</div>
					)}
				</DocumentPayloadCard>
			</div>
		);
	},
);

// Backward-compatible export alias for any callers expecting the old symbol
export const OrthodonticCard043_1uForm = OrthodonticPatientCardForm;
export type OrthodonticCard043_1uFormProps = OrthodonticPatientCardFormProps;
