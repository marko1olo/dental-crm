/**
 * apps/web/src/components/sanpin/sanpinNavigationConfig.ts
 *
 * Каноническая конфигурация навигации СанПиН и стерилизации (Мандаты 8b, 8x).
 * - Живой клинический язык: «Журнал автоклавирования», «Контроль очистки инструментов»,
 *   «Учет ламп и уборок», «Оборудование стерилизационной».
 * - Никаких советских номеров приказов и форм.
 */

import {
	Flame,
	Settings,
} from "lucide-react";
import React from "react";

export type SanpinRegisterTab =
	| "autoclave"
	| "sterilizers"
	| "fleet";

export interface SanpinTabDef {
	id: SanpinRegisterTab;
	label: string;
	shortLabel: string;
	icon: React.ComponentType<{ size?: number; color?: string; className?: string }>;
}

export const SANPIN_CANONICAL_TABS: SanpinTabDef[] = [
	{
		id: "autoclave",
		label: "Журнал автоклавирования",
		shortLabel: "Журнал автоклавирования",
		icon: Flame,
	},
	{
		id: "sterilizers",
		label: "Оборудование",
		shortLabel: "Оборудование",
		icon: Settings,
	},
];

export const SANPIN_TABS: Array<{
	id: SanpinRegisterTab;
	label: string;
	icon: React.ComponentType<{ size?: number; color?: string; className?: string }>;
}> = SANPIN_CANONICAL_TABS.map((t) => ({ id: t.id, label: t.label, icon: t.icon }));

export interface SanpinCategoryDef {
	id: string;
	label: string;
	shortLabel: string;
	icon: React.ComponentType<{ size?: number; color?: string; className?: string }>;
	tabs: SanpinTabDef[];
}

export const SANPIN_CATEGORIES: SanpinCategoryDef[] = [
	{
		id: "sterilization",
		label: "Журнал автоклавирования",
		shortLabel: "Автоклав",
		icon: Flame,
		tabs: SANPIN_CANONICAL_TABS,
	},
];
