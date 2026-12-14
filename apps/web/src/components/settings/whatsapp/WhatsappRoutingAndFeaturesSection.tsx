import React from "react";
import { MessageCircle } from "lucide-react";
import type { WhatsappStaffRouting } from "../../../hooks/useWhatsappSettings.js";
import { DenteSwitch } from "../../ui";
import { MessengerRoutingRules } from "../MessengerRoutingRules.js";
import {
	type StaffOption,
	WHATSAPP_FEATURE_LABELS,
} from "./types.js";

export interface WhatsappRoutingAndFeaturesSectionProps {
	isActiveDraft: boolean;
	onIsActiveChange: (val: boolean) => void;
	enabledFeaturesDraft: string[];
	onToggleFeature: (featureKey: string) => void;
	staffRoutingDraft: WhatsappStaffRouting;
	onStaffRoutingChange: (routing: WhatsappStaffRouting) => void;
	staffOptions: StaffOption[];
}

export function WhatsappRoutingAndFeaturesSection({
	isActiveDraft,
	onIsActiveChange,
	enabledFeaturesDraft,
	onToggleFeature,
	staffRoutingDraft,
	onStaffRoutingChange,
	staffOptions,
}: WhatsappRoutingAndFeaturesSectionProps) {
	return (
		<div className="whatsapp-routing-features-section">
			<div className="form-group form-group-toggle">
				<DenteSwitch
					checked={isActiveDraft}
					onCheckedChange={onIsActiveChange}
					label="Активен"
					testId="wa-active-switch"
				/>
			</div>

			<fieldset
				className="premium-feature-grid"
				aria-label="Функции WhatsApp"
				style={{ border: "none", padding: 0, margin: 0 }}
			>
				{Object.entries(WHATSAPP_FEATURE_LABELS).map(([key, label]) => {
					const enabled = enabledFeaturesDraft.includes(key);
					return (
						<div
							key={key}
							className={`premium-feature-card ${enabled ? "active" : ""}`}
						>
							<div className="premium-feature-icon">
								<MessageCircle size={24} />
							</div>
							<div className="premium-feature-content">
								<h4>{label}</h4>
								<p>Автоматическая отправка</p>
							</div>
							<DenteSwitch
								checked={enabled}
								onCheckedChange={() => onToggleFeature(key)}
								ariaLabel={label}
								testId={`wa-feature-${key}`}
							/>
						</div>
					);
				})}
			</fieldset>

			<div className="messenger-routing-section">
				<h4>Роутинг входящих сообщений</h4>
				<p className="messenger-routing-hint">
					Укажите, кому направлять входящие сообщения пациентов.
				</p>
				<MessengerRoutingRules
					routing={staffRoutingDraft}
					onChange={onStaffRoutingChange}
					staffOptions={staffOptions}
				/>
			</div>
		</div>
	);
}
