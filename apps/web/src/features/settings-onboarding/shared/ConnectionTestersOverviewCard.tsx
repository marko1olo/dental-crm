import { RefreshCw, Server } from "lucide-react";
import React, { useState } from "react";
import { showToast } from "../../../components/GlobalToast";
import { DenteButton, DenteCard } from "../../../components/ui";
import { isDemoShowcaseMode } from "../../../lib/demoMode";
import { ConnectionTesterCard } from "./ConnectionTesterCard";
import {
	CANONICAL_TESTER_TARGETS,
	runConnectionTest,
	useConnectionTestersStatus,
} from "./connectionTesterApi";

export const ConnectionTestersOverviewCard: React.FC = () => {
	const { refetch } = useConnectionTestersStatus();
	const [isRunningAll, setIsRunningAll] = useState(false);

	const handleRunAllTests = async () => {
		if (isDemoShowcaseMode()) {
			showToast("Проверка внешних подключений отключена в демо-режиме", "info");
			return;
		}
		setIsRunningAll(true);
		try {
			const settled = await Promise.allSettled(
				CANONICAL_TESTER_TARGETS.map((target) => runConnectionTest(target)),
			);
			const okCount = settled.filter(
				(item) => item.status === "fulfilled" && item.value.ok,
			).length;
			await refetch();
			showToast(
				`Проверка завершена: активны ${okCount} из ${CANONICAL_TESTER_TARGETS.length} контуров`,
				okCount > 0 ? "success" : "info",
			);
		} catch (err: unknown) {
			showToast(
				err instanceof Error ? err.message : "Сбой пакетной проверки подключений",
				"error",
			);
		} finally {
			setIsRunningAll(false);
		}
	};

	return (
		<div className="space-y-4" data-testid="connection-testers-overview-card">
			<DenteCard padding="md">
				<div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
					<div className="flex items-start gap-2.5">
						<Server className="w-5 h-5 text-[var(--primary-text)] shrink-0 mt-0.5" aria-hidden="true" />
						<div>
							<h3 className="text-base font-semibold text-[var(--ink)] m-0">
								Сводная диагностика 10 внешних контуров
							</h3>
							<p className="text-xs text-[var(--ink-muted)] m-0 mt-0.5">
								Единый контур проверки оборудования, кассы, связи, ИИ и резервного копирования клиники.
							</p>
						</div>
					</div>
					<DenteButton
						type="button"
						variant="secondary"
						size="md"
						onClick={() => void handleRunAllTests()}
						loading={isRunningAll}
						data-testid="connection-testers-run-all-btn"
						className="max-sm:min-h-[44px] w-full sm:w-auto"
						leftIcon={<RefreshCw className="w-4 h-4 shrink-0" aria-hidden="true" />}
					>
						<span>{isRunningAll ? "Проверяем..." : "Проверить все контуры"}</span>
					</DenteButton>
				</div>
			</DenteCard>

			<div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
				{CANONICAL_TESTER_TARGETS.map((target) => (
					<ConnectionTesterCard
						key={target}
						target={target}
						compact
						showTechnicalDetails
					/>
				))}
			</div>
		</div>
	);
};
