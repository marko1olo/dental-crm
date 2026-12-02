/**
 * @file DemoCaseHeaderBar.tsx
 * @description Шапка модалки клинического кейса: название кейса, категория, возраст пациента, диагноз по МКБ-10.
 * Layer 4: Презентационный компонент шапки (МАНДАТ 8y, МАНДАТ 8n).
 */

import React from "react";
import {
	Activity,
	Award,
	Crown,
	FileText,
	Sparkles,
	Stethoscope,
	X,
} from "lucide-react";
import type { DemoClinicalCase } from "./types.js";
import { DEMO_CLINICAL_CASES } from "./types.js";
import { DenteButton } from "../../ui";

export interface DemoCaseHeaderBarProps {
	readonly activeRoleKey: string;
	readonly selectedCaseId: string;
	readonly currentCase: DemoClinicalCase;
	readonly onSelectCase: (caseId: string) => void;
	readonly onSelectRole?: ((roleKey: string) => void) | undefined;
	readonly onClose: () => void;
	readonly profileBadge?: string | undefined;
	readonly profileDescription?: string | undefined;
}

export const DemoCaseHeaderBar: React.FC<DemoCaseHeaderBarProps> = ({
	activeRoleKey,
	selectedCaseId,
	currentCase,
	onSelectCase,
	onSelectRole,
	onClose,
	profileBadge,
	profileDescription,
}) => {
	const getRoleIcon = (roleKey: string) => {
		switch (roleKey) {
			case "therapist":
				return <Stethoscope size={20} />;
			case "orthopedist":
				return <Crown size={20} />;
			case "orthodontist":
				return <Sparkles size={20} />;
			case "surgeon":
				return <Activity size={20} />;
			case "owner":
				return <Award size={20} />;
			case "admin":
			default:
				return <FileText size={20} />;
		}
	};

	return (
		<div
			style={{
				padding: "16px 20px",
				borderBottom: "1px solid var(--line, #e2e8f0)",
				display: "flex",
				flexDirection: "column",
				gap: "12px",
				background: "var(--paper, #f8fafc)",
			}}
		>
			<div
				style={{
					display: "flex",
					alignItems: "flex-start",
					justifyContent: "space-between",
					gap: "12px",
				}}
			>
				<div style={{ display: "flex", alignItems: "flex-start", gap: "12px" }}>
					<div
						style={{
							width: "40px",
							height: "40px",
							borderRadius: "10px",
							background: "var(--brand-accent-bg, rgba(99, 102, 241, 0.1))",
							color: "var(--brand-accent, #6366f1)",
							display: "flex",
							alignItems: "center",
							justifyContent: "center",
							flexShrink: 0,
							marginTop: "2px",
						}}
					>
						{getRoleIcon(activeRoleKey)}
					</div>
					<div>
						<div style={{ display: "flex", alignItems: "center", gap: "8px", flexWrap: "wrap" }}>
							<span
								style={{
									fontSize: "11px",
									fontWeight: 700,
									textTransform: "uppercase",
									letterSpacing: "0.5px",
									color: "var(--brand-accent, #6366f1)",
									background: "var(--brand-accent-bg, rgba(99, 102, 241, 0.1))",
									padding: "2px 8px",
									borderRadius: "4px",
								}}
							>
								{profileBadge || currentCase.categoryLabel}
							</span>
							<h3
								id="demo-case-title"
								style={{
									margin: 0,
									fontSize: "16px",
									fontWeight: 700,
									color: "var(--ink, #0f172a)",
								}}
							>
								{currentCase.title} — {currentCase.doctorName}
							</h3>
						</div>

						<p
							style={{
								margin: "4px 0 0",
								fontSize: "12px",
								color: "var(--muted, #64748b)",
								lineHeight: "1.4",
							}}
						>
							{profileDescription || currentCase.summary}
						</p>

						{/* Клинические метаданные пациента */}
						<div
							style={{
								display: "flex",
								flexDirection: "column",
								gap: "3px",
								marginTop: "6px",
								fontSize: "12px",
								lineHeight: "1.35",
							}}
						>
							<div>
								<strong>Пациент:</strong> {currentCase.patientName} ({currentCase.patientAge} лет)
							</div>
							<div>
								<strong>Диагноз:</strong> {currentCase.diagnosisText}{" "}
								<span
									style={{
										color: "var(--danger, #ef4444)",
										fontWeight: 700,
										marginLeft: "4px",
									}}
								>
									[{currentCase.diagnosisIcd10}]
								</span>
							</div>
						</div>
					</div>
				</div>

				<DenteButton
					type="button"
					variant="ghost"
					onClick={onClose}
					className="!w-10 !h-10 !p-0 shrink-0"
					aria-label="Закрыть модальное окно"
				>
					<X className="w-5 h-5 shrink-0" aria-hidden="true" />
				</DenteButton>
			</div>

			{/* Быстрые фильтры выбора демонстрационного кейса (без сжатия и наездов) */}
			<div className="flex items-center gap-2 overflow-x-auto py-0.5 scrollbar-none">
				<span className="text-xs font-semibold text-[var(--muted)] shrink-0">
					Кейсы:
				</span>
				{Object.values(DEMO_CLINICAL_CASES).map((c) => {
					const isActive = c.id === selectedCaseId;
					return (
						<DenteButton
							key={c.id}
							type="button"
							variant={isActive ? "secondary" : "ghost"}
							size="sm"
							onClick={() => {
								onSelectCase(c.id);
								if (onSelectRole && c.roleKey) {
									onSelectRole(c.roleKey);
								}
							}}
							className={
								isActive
									? "!bg-[var(--teal-surface)] !border-[var(--primary)] !text-[var(--primary-text,var(--accent-text))] font-semibold"
									: "border border-[var(--line)]"
							}
						>
							{c.title.split("(")[0]?.trim() || c.title}
						</DenteButton>
					);
				})}
			</div>
		</div>
	);
};
