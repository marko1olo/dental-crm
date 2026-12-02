import React from "react";
import { DenteButton } from "../../ui/DenteButton";
import type { WizardStepperNavProps } from "./types";

export function WizardStepperNav({
	onboardingSteps,
	onboardingStep,
	currentOnboardingIndex,
	moveOnboardingTo,
}: WizardStepperNavProps) {
	return (
		<fieldset
			className="onboarding-step-list"
			aria-label="Шаги знакомства"
			style={{ border: "none", padding: 0, margin: 0 }}
		>
			<legend className="sr-only">Шаги знакомства</legend>
			{onboardingSteps.map((step, index) => (
				<DenteButton
					variant={step.id === onboardingStep ? "primary" : "secondary"}
					size="md"
					className={`h-auto justify-start text-left ${
						step.id === onboardingStep
							? "active"
							: index < currentOnboardingIndex
								? "done"
								: ""
					}`}
					key={step.id}
					type="button"
					aria-current={step.id === onboardingStep ? "step" : undefined}
					aria-pressed={step.id === onboardingStep}
					onClick={() => void moveOnboardingTo(step.id)}
				>
					<span>{index + 1}</span>
					<strong>{step.title}</strong>
					<small>{step.detail}</small>
				</DenteButton>
			))}
		</fieldset>
	);
}
