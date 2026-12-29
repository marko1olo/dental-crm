import { Check } from "lucide-react";
import type React from "react";
import { DenteButton } from "../../ui/DenteButton";
import { scrollIntoLocalOrWindow } from "../../../utils/scrollIntoLocalOrWindow";
import { BookingHeader } from "../BookingHeader";
import type { BookingHeaderStepProps } from "./types";

const STEP_ITEMS: ReadonlyArray<{
	readonly step: 1 | 2 | 3;
	readonly label: string;
	readonly targetId: string;
}> = [
	{ step: 1, label: "Услуга и врач", targetId: "dbw-step-categories" },
	{ step: 2, label: "Дата и время", targetId: "dbw-step-slots" },
	{ step: 3, label: "Контакты", targetId: "dbw-step-contacts" },
];

export const BookingHeaderStep: React.FC<BookingHeaderStepProps> = ({
	clinicName,
	title = "Онлайн-запись в клинику",
	subtitle,
	isTelegramContext,
	activeStep = 1,
	hasDoctors = true,
}) => {
	const resolvedSubtitle =
		subtitle ??
		(hasDoctors
			? "Выберите врача и удобное время визита"
			: "Выберите услугу и удобное время визита");
	const stepItems = STEP_ITEMS.map((item) =>
		item.step === 1 && !hasDoctors ? { ...item, label: "Услуга" } : item,
	);
	const scrollToStep = (id: string) => {
		if (typeof document !== "undefined") {
			scrollIntoLocalOrWindow(document.getElementById(id), { block: "nearest" });
		}
	};

	return (
		<>
			{/* Top Glass Header */}
			<BookingHeader
				clinicName={clinicName}
				title={title}
				subtitle={resolvedSubtitle}
				isTelegramContext={isTelegramContext}
			/>

			{/* 3-Step Booking Progress Indicator */}
			<nav className="dbw-stepper-bar" aria-label="Этапы онлайн-записи">
				<div className="dbw-stepper-track">
					{stepItems.map((item, idx) => {
						const stateClass =
							item.step < activeStep
								? "done"
								: item.step === activeStep
									? "active"
									: "upcoming";
						return (
							<div key={item.step} className="contents">
								{idx > 0 && (
									<div
										className={`dbw-stepper-line ${item.step <= activeStep ? "filled" : ""}`}
										aria-hidden="true"
									/>
								)}
								<DenteButton
									variant="ghost"
									size="sm"
									type="button"
									onClick={() => scrollToStep(item.targetId)}
									aria-current={item.step === activeStep ? "step" : undefined}
									className={`dbw-stepper-step ${stateClass}`}
								>
									<span className="dbw-stepper-num" aria-hidden="true">
										{item.step < activeStep ? (
											<Check size={12} strokeWidth={3} />
										) : (
											item.step
										)}
									</span>
									<span className="dbw-stepper-title">{item.label}</span>
								</DenteButton>
							</div>
						);
					})}
				</div>
			</nav>
		</>
	);
};
