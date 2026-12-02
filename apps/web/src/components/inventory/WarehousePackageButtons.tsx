import { PackageCheck, ShieldCheck, Sparkles, Syringe } from "lucide-react";
import React from "react";
import { DenteButton } from "../ui/index.js";
import type { ClinicalPackageId } from "./warehousePackageWriteOffEngine.js";

export interface WarehousePackageButtonsProps {
	readonly submittingPackageId: string | null;
	readonly onPackageClick: (id: ClinicalPackageId) => void;
}

const PACKAGE_ITEMS: ReadonlyArray<{
	id: ClinicalPackageId;
	label: string;
	title: string;
	className: string;
	testId: string;
	icon: React.ReactNode;
}> = [
	{
		id: "carpule_quick",
		label: "Списать анестетик",
		title: "Списание использованных карпул анестетика",
		className: "btn-writeoff-anesthetic-carpule",
		testId: "btn-writeoff-anesthetic-carpule",
		icon: <Syringe strokeWidth={1.75} />,
	},
	{
		id: "sterilization_kit",
		label: "Набор стерилизации",
		title: "Списание набора стерилизации: 1 лоток + перчатки",
		className: "btn-writeoff-sterilization-kit",
		testId: "btn-writeoff-sterilization-kit",
		icon: <PackageCheck strokeWidth={1.75} />,
	},
	{
		id: "anesthesia",
		label: "Стандартная анестезия",
		title: "Списание пакета: анестетик + карпульная игла + расходники",
		className: "btn-writeoff-anesthesia-packet",
		testId: "btn-writeoff-anesthesia-packet",
		icon: <Syringe strokeWidth={1.75} />,
	},
	{
		id: "hygiene",
		label: "Профгигиена",
		title: "Списание пакета: СИЗ + порошок + паста + щетка",
		className: "btn-writeoff-hygiene-packet",
		testId: "btn-writeoff-hygiene-packet",
		icon: <PackageCheck strokeWidth={1.75} />,
	},
	{
		id: "filling",
		label: "Пломба световая",
		title: "Списание пакета: СИЗ + анестетик + нанокомпозит + адгезив + матрица",
		className: "btn-writeoff-filling-packet",
		testId: "btn-writeoff-filling-packet",
		icon: <Sparkles strokeWidth={1.75} />,
	},
	{
		id: "surgery",
		label: "Хирургический пакет",
		title: "Списание пакета: анестетик + игла + скальпель + шовник + губка",
		className: "btn-writeoff-surgery-packet",
		testId: "btn-writeoff-surgery-packet",
		icon: <ShieldCheck strokeWidth={1.75} />,
	},
];

export const WarehousePackageButtons: React.FC<WarehousePackageButtonsProps> = ({
	submittingPackageId,
	onPackageClick,
}) => (
	<div className="flex items-center gap-2 flex-wrap">
		{PACKAGE_ITEMS.map((pkg) => {
			const isBusy = submittingPackageId === pkg.id;
			return (
				<DenteButton
					key={pkg.id}
					variant="secondary"
					size="md"
					loading={isBusy}
					leftIcon={pkg.icon}
					onClick={() => {
						if (!submittingPackageId) {
							onPackageClick(pkg.id);
						}
					}}
					className={pkg.className}
					data-testid={pkg.testId}
					title={pkg.title}
				>
					{isBusy ? "Списание..." : pkg.label}
				</DenteButton>
			);
		})}
	</div>
);
