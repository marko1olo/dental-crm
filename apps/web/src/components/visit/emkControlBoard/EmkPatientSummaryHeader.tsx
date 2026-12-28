import React from "react";
import { Clock, User } from "lucide-react";
import { formatShortEntityCode, isValidUuid } from "@dental/shared";
import { formatShortDate } from "../../../AppHelpers";
import { getCompletenessColor } from "./constants";

const SYNTHETIC_UUIDV7_CARD_PREFIX_RE = /^[КK]-01[0-9a-f]{4,}$/i;

export function formatEmkCardCodeForDisplay(
	rawCode: string | null | undefined,
): string | null {
	const trimmed = typeof rawCode === "string" ? rawCode.trim() : "";
	if (!trimmed) return null;
	if (SYNTHETIC_UUIDV7_CARD_PREFIX_RE.test(trimmed)) return null;
	if (isValidUuid(trimmed)) {
		const shortCode = formatShortEntityCode(trimmed, 6);
		return shortCode ? `МК-${shortCode}` : null;
	}
	return trimmed;
}

export function formatEmkDoctorLine(
	doctorFullName: string | null | undefined,
	doctorSpecialty: string | null | undefined,
): string | null {
	const name = typeof doctorFullName === "string" ? doctorFullName.trim() : "";
	if (!name) return null;
	const specialty = typeof doctorSpecialty === "string" ? doctorSpecialty.trim() : "";
	if (!specialty || specialty.toLowerCase() === "врач-стоматолог") {
		return name;
	}
	return `${name} (${specialty})`;
}

export function formatEmkVisitMetaLine(
	visitDateIso: string,
	chairName: string | null | undefined,
): string {
	const dateLabel = formatShortDate(visitDateIso);
	const chair = typeof chairName === "string" ? chairName.trim() : "";
	if (!chair) return dateLabel;
	return `${dateLabel} · ${chair}`;
}

export interface EmkPatientSummaryHeaderProps {
	readonly patientFullName: string;
	readonly patientCardCode: string;
	readonly doctorFullName: string;
	readonly doctorSpecialty: string;
	readonly visitDateIso: string;
	readonly chairName: string;
	readonly diagnosisTooth?: string | null;
	readonly allergies?: readonly string[] | null;
	readonly completenessScore?: number;
}

export function EmkPatientSummaryHeader({
	patientFullName,
	patientCardCode,
	doctorFullName,
	doctorSpecialty,
	visitDateIso,
	chairName,
	diagnosisTooth,
	allergies,
	completenessScore,
}: EmkPatientSummaryHeaderProps) {
	const scoreColor =
		typeof completenessScore === "number"
			? getCompletenessColor(completenessScore)
			: "var(--teal, #0d9488)";
	const displayCardCode = formatEmkCardCodeForDisplay(patientCardCode);
	const displayDoctorLine = formatEmkDoctorLine(doctorFullName, doctorSpecialty);
	const displayVisitMetaLine = formatEmkVisitMetaLine(visitDateIso, chairName);

	return (
		<div
			style={{
				display: "flex",
				alignItems: "flex-start",
				justifyContent: "space-between",
				flexWrap: "wrap",
				gap: "12px",
			}}
		>
			<div style={{ flex: "1 1 320px" }}>
				<div
					style={{
						display: "flex",
						alignItems: "center",
						gap: "8px",
						marginBottom: "4px",
						flexWrap: "wrap",
					}}
				>
					<span
						style={{
							fontSize: "15px",
							fontWeight: 700,
							color: "var(--ink, #0f172a)",
						}}
					>
						{patientFullName}
					</span>
					{displayCardCode ? (
						<span
							style={{
								fontSize: "11px",
								fontWeight: 600,
								padding: "2px 6px",
								borderRadius: "4px",
								background: "var(--paper-strong, #f1f5f9)",
								color: "var(--ink-2, #64748b)",
							}}
						>
							{displayCardCode}
						</span>
					) : null}
					{diagnosisTooth && (
						<span
							style={{
								fontSize: "11px",
								fontWeight: 700,
								padding: "2px 6px",
								borderRadius: "4px",
								background: "rgba(13, 148, 136, 0.12)",
								color: "var(--teal, #0d9488)",
							}}
						>
							Зуб {diagnosisTooth}
						</span>
					)}
					{allergies && allergies.length > 0 && (
						<span
							className="inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-[11px] font-medium bg-amber-500/10 border border-amber-500/30 text-amber-900 dark:text-amber-200 max-w-full"
							style={{ overflowWrap: "anywhere" }}
						>
							Аллергия: {allergies.join(", ")}
						</span>
					)}
				</div>

				<div
					style={{
						fontSize: "12px",
						color: "var(--ink-2, #64748b)",
						display: "flex",
						alignItems: "center",
						gap: "12px",
						flexWrap: "wrap",
					}}
				>
					{displayDoctorLine ? (
						<span
							style={{
								display: "flex",
								alignItems: "center",
								gap: "4px",
							}}
						>
							<User size={13} /> {displayDoctorLine}
						</span>
					) : null}
					<span
						style={{
							display: "flex",
							alignItems: "center",
							gap: "4px",
						}}
					>
						<Clock size={13} /> {displayVisitMetaLine}
					</span>
				</div>
			</div>

			{typeof completenessScore === "number" && (
				<div
					style={{
						display: "flex",
						flexDirection: "column",
						alignItems: "center",
						padding: "6px 12px",
						borderRadius: "8px",
						background: "var(--paper-strong, #f8fafc)",
						border: "1px solid var(--line, #e2e8f0)",
						flexShrink: 0,
					}}
				>
					<div
						style={{
							fontSize: "16px",
							fontWeight: 800,
							color: scoreColor,
						}}
					>
						{completenessScore}%
					</div>
					<div
						style={{ fontSize: "10px", color: "var(--ink-2, #64748b)" }}
					>
						Полнота карты
					</div>
				</div>
			)}
		</div>
	);
}
