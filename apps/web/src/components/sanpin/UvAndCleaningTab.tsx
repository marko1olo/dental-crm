/**
 * apps/web/src/components/sanpin/UvAndCleaningTab.tsx
 *
 * Канонический модуль учета бактерицидных ламп и уборок (Мандаты 8b, 8e, 8n, 8x, Apple HIG).
 * - Живой клинический язык: «Учет бактерицидных ламп и уборок».
 * - Никаких советских номеров приказов в интерфейсе.
 * - Объединяет бактерицидные рециркуляторы (Дезар), журналы уборок и готовность кабинетов.
 * - На смартфонах (390x844): высота строк >= 52px, 0px горизонтального скролла.
 * - Размер: 200–300 строк (Sweet Spot).
 */

import React, { useState } from "react";
import {
	Wind,
	Sparkles,
	ShieldCheck,
	CheckCircle2,
} from "lucide-react";
import { DenteBadge, DenteSegmented } from "../ui/index.js";
import { BactericidalRegisterTab } from "./BactericidalRegisterTab";
import { CabinetReadinessTab } from "./CabinetReadinessTab";
import { GeneralCleaningRegisterTab } from "./GeneralCleaningRegisterTab";

export type UvAndCleaningSubTab = "bactericidal" | "cleaning" | "readiness";

export interface UvAndCleaningTabProps {
	readonly initialSubTab?: UvAndCleaningSubTab;
	readonly className?: string;
}

export function UvAndCleaningTab({
	initialSubTab = "bactericidal",
	className = "",
}: UvAndCleaningTabProps) {
	const [activeSubTab, setActiveSubTab] = useState<UvAndCleaningSubTab>(initialSubTab);

	return (
		<div
			className={`uv-and-cleaning-tab flex flex-col gap-3.5 w-full max-w-full overflow-x-clip ${className}`}
			role="region"
			aria-label="Учет бактерицидных ламп и уборок"
		>
			{/* ВЕРХНЯЯ НАВИГАЦИОННАЯ ПАНЕЛЬ ПОДРАЗДЕЛОВ */}
			<div className="flex items-center justify-between gap-3 p-2.5 rounded-xl border border-[var(--line)] bg-[var(--paper-soft)] flex-wrap">
				<DenteSegmented<UvAndCleaningSubTab>
					value={activeSubTab}
					onChange={setActiveSubTab}
					ariaLabel="Подразделы санитарного режима"
					options={[
						{
							value: "bactericidal",
							label: "Бактерицидные лампы",
							icon: <Wind className="w-3.5 h-3.5 shrink-0" strokeWidth={1.75} />,
							testId: "subtab-bactericidal-btn",
						},
						{
							value: "cleaning",
							label: "Журнал уборок",
							icon: <Sparkles className="w-3.5 h-3.5 shrink-0" strokeWidth={1.75} />,
							testId: "subtab-cleaning-btn",
						},
						{
							value: "readiness",
							label: "Готовность кабинетов",
							icon: <ShieldCheck className="w-3.5 h-3.5 shrink-0" strokeWidth={1.75} />,
							testId: "subtab-readiness-btn",
						},
					]}
				/>

				<div className="hidden md:flex items-center gap-2">
					<DenteBadge tone="success" icon={<CheckCircle2 strokeWidth={1.75} />}>
						Лампы: в норме
					</DenteBadge>
					<DenteBadge tone="success" icon={<CheckCircle2 strokeWidth={1.75} />}>
						Текущая уборка: выполнена
					</DenteBadge>
				</div>
			</div>

			{/* КОНТЕНТ АКТИВНОГО ПОДРАЗДЕЛА */}
			{activeSubTab === "bactericidal" && (
				<div className="bactericidal-subtab-wrap flex flex-col gap-3">
					<BactericidalRegisterTab />
				</div>
			)}

			{activeSubTab === "cleaning" && (
				<div className="cleaning-subtab-wrap flex flex-col gap-3">
					<GeneralCleaningRegisterTab />
				</div>
			)}

			{activeSubTab === "readiness" && (
				<div className="readiness-subtab-wrap flex flex-col gap-3">
					<CabinetReadinessTab />
				</div>
			)}
		</div>
	);
}

export { UvAndCleaningTab as SanpinUvAndCleaningRegisterTab };
export default UvAndCleaningTab;
