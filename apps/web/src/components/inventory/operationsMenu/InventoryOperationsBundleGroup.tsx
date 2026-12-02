import { PackageCheck, ShieldCheck, Sparkles } from "lucide-react";
import React from "react";
import { DenteButton } from "../../ui/index.js";

export interface InventoryOperationsBundleGroupProps {
	readonly onClose: () => void;
	readonly onQuickWriteoffVisitBundle: (bundle: "therapy" | "surgery") => void;
	readonly onQuickWriteoffShiftBundle: (bundle: "therapy" | "orthopedics" | "surgery") => void;
}

export const InventoryOperationsBundleGroup: React.FC<InventoryOperationsBundleGroupProps> = ({
	onClose,
	onQuickWriteoffVisitBundle,
	onQuickWriteoffShiftBundle,
}) => {
	const items: Array<{
		key: string;
		label: string;
		title: string;
		testId: string;
		icon: React.ReactNode;
		onClick: () => void;
	}> = [
		{
			key: "visit-therapy",
			label: "Списать визит: Терапия",
			title: "Списание набора визита «Терапия»",
			testId: "nurse-menu-quick-visit-therapy-btn",
			icon: <Sparkles strokeWidth={1.75} />,
			onClick: () => onQuickWriteoffVisitBundle("therapy"),
		},
		{
			key: "visit-surgery",
			label: "Списать визит: Хирургия",
			title: "Списание набора визита «Хирургия»",
			testId: "nurse-menu-quick-visit-surgery-btn",
			icon: <Sparkles strokeWidth={1.75} />,
			onClick: () => onQuickWriteoffVisitBundle("surgery"),
		},
		{
			key: "shift-therapy",
			label: "Списать смену: Терапия",
			title: "Списание расхода смены (Терапия)",
			testId: "nurse-menu-quick-shift-therapy-btn",
			icon: <Sparkles strokeWidth={1.75} />,
			onClick: () => onQuickWriteoffShiftBundle("therapy"),
		},
		{
			key: "shift-ortho",
			label: "Списать смену: Ортопедия",
			title: "Списание расхода смены (Ортопедия)",
			testId: "nurse-menu-quick-shift-ortho-btn",
			icon: <PackageCheck strokeWidth={1.75} />,
			onClick: () => onQuickWriteoffShiftBundle("orthopedics"),
		},
		{
			key: "shift-surgery",
			label: "Списать смену: Хирургия",
			title: "Списание расхода смены (Хирургия)",
			testId: "nurse-menu-quick-shift-surgery-btn",
			icon: <ShieldCheck strokeWidth={1.75} />,
			onClick: () => onQuickWriteoffShiftBundle("surgery"),
		},
	];

	return (
		<>
			{items.map((item) => (
				<DenteButton
					key={item.key}
					variant="ghost"
					size="sm"
					fullWidth
					leftIcon={item.icon}
					className="justify-start font-medium text-[var(--ink)]"
					data-testid={item.testId}
					onClick={() => {
						item.onClick();
						onClose();
					}}
					role="menuitem"
					title={item.title}
				>
					{item.label}
				</DenteButton>
			))}
		</>
	);
};
