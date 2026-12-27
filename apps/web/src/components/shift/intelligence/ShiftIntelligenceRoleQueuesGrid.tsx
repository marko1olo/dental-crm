import React, { useState } from "react";
import { UserCheck } from "lucide-react";
import type { RoleQueue } from "@dental/shared";
import { useTranslation } from "../../../i18n";
import { DenteButton } from "../../ui";

export interface ShiftIntelligenceRoleQueuesGridProps {
	readonly roleQueues?: readonly RoleQueue[] | undefined;
	readonly activeQueueRole?: RoleQueue["role"] | string | null | undefined;
	readonly staffRoleLabels?: Record<string, string> | undefined;
}

export const ShiftIntelligenceRoleQueuesGrid: React.FC<ShiftIntelligenceRoleQueuesGridProps> = ({
	roleQueues = [],
	activeQueueRole,
	staffRoleLabels,
}) => {
	const { t } = useTranslation("nav");
	const [showOtherQueues, setShowOtherQueues] = useState<boolean>(false);

	return (
		<>
			<div className="role-queue-header-row" style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
				<h3 style={{ margin: 0, fontSize: "14px", fontWeight: 700, letterSpacing: "0.02em", color: "var(--ink)" }}>
					{t("nav.shiftIntelRoleTasksTitle")}
				</h3>
				{roleQueues.length > 1 && (
					<DenteButton
						variant="secondary"
						size="sm"
						type="button"
						onClick={() => setShowOtherQueues((v) => !v)}
					>
						{showOtherQueues ? t("nav.shiftIntelHideOtherRoles") : t("nav.shiftIntelShowOtherRoles")}
					</DenteButton>
				)}
			</div>

			<div className="role-queue-grid" style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(min(260px, 100%), 1fr))", gap: "12px" }}>
				{roleQueues
					.filter((q: RoleQueue) => q.role === activeQueueRole || showOtherQueues)
					.map((queue: RoleQueue) => {
						const isActive = queue.role === activeQueueRole;
						return (
							<article
								className={`role-queue-card ${isActive ? "active" : ""}`}
								key={queue.role}
								style={{
									position: "relative",
									padding: "14px 16px",
									border: isActive ? "1px solid var(--teal-ring)" : "1px solid var(--line)",
									borderRadius: "12px",
									background: isActive ? "var(--teal-surface)" : "var(--paper)",
									boxShadow: "var(--shadow-1)",
									transition: "all 0.15s ease",
								}}
							>
								<div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: "8px" }}>
									<span
										style={{
											display: "inline-flex",
											alignItems: "center",
											gap: "6px",
											fontSize: "11px",
											fontWeight: 700,
											letterSpacing: "0.02em",
											color: isActive ? "var(--primary-text)" : "var(--muted)",
										}}
									>
										<UserCheck size={14} aria-hidden="true" />
										{staffRoleLabels?.[queue.role] ?? t("nav.shiftIntelRoleUnlabeled")}
									</span>
									<strong
										title={t("nav.shiftTodoCount", { count: queue.openItems ?? 0 })}
										style={{ fontSize: "22px", fontWeight: 800, color: isActive ? "var(--primary-text)" : "var(--ink)", fontVariantNumeric: "tabular-nums" }}
									>
										<span>{queue.openItems}</span>
									</strong>
								</div>
								<h3 style={{ margin: "8px 0 0", fontSize: "14px", fontWeight: 700, color: "var(--ink)", wordBreak: "break-word", lineHeight: 1.25 }}>
									{queue.title}
								</h3>
								<p style={{ margin: "2px 0 0", fontSize: "12.5px", color: "var(--ink-2)", wordBreak: "break-word", lineHeight: 1.35 }}>
									{queue.nextAction}
								</p>
								<small style={{ display: "block", marginTop: "8px", fontSize: "11.5px", color: "var(--muted)", wordBreak: "break-word", lineHeight: 1.3 }}>
									{queue.blockedBy?.[0] ?? queue.automationHint}
								</small>
							</article>
						);
					})}
			</div>
		</>
	);
};
