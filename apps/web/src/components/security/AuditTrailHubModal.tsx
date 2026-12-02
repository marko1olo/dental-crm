import React from 'react';
import type { AuditTrailHubModalProps } from './auditTrailHubModalModules/types';
import { useAuditTrailHubModalController } from './auditTrailHubModalModules/useAuditTrailHubModalController';
import { AuditTrailHeader } from './auditTrailHubModalModules/AuditTrailHeader';
import { AuditTrailIntegrityBanner } from './auditTrailHubModalModules/AuditTrailIntegrityBanner';
import { AuditTrailMetricsGrid } from './auditTrailHubModalModules/AuditTrailMetricsGrid';
import { AuditTrailAnomaliesBox } from './auditTrailHubModalModules/AuditTrailAnomaliesBox';
import { AuditTrailFilterToolbar } from './auditTrailHubModalModules/AuditTrailFilterToolbar';
import { AuditTrailLogTable } from './auditTrailHubModalModules/AuditTrailLogTable';
import { AuditTrailExportBar } from './auditTrailHubModalModules/AuditTrailExportBar';
import { AuditTrailActModal } from './auditTrailHubModalModules/AuditTrailActModal';
import { ResponsiveModalSurface } from '../ui';
import './auditTrail.css';

export type { AuditTrailHubModalProps };

export function AuditTrailHubModal(props: AuditTrailHubModalProps): React.JSX.Element | null {
	const { isOpen, onClose, clinicInfo } = props;
	const controller = useAuditTrailHubModalController(props);

	if (!isOpen) return null;

	return (
		<>
			<ResponsiveModalSurface
				open={isOpen}
				onClose={onClose}
				title="Журнал аудита доступа и безопасности ПДн"
				subtitle="Безопасность персональных данных • Криптографический реестр обращений"
				size="xl"
				testId="audit-trail-hub-modal"
				footer={
					<AuditTrailExportBar
						onExportCsv={controller.handleExportCsv}
						onExportJson={controller.handleExportJson}
						onOpenActModal={() => controller.setShowActModal(true)}
						onClose={onClose}
						toastMsg={controller.toastMsg}
					/>
				}
			>
				<div className="space-y-3">
					<AuditTrailHeader />

					<AuditTrailIntegrityBanner
						verificationResult={controller.verificationResult}
						copiedHash={controller.copiedHash}
						onCopyHash={controller.handleCopyHash}
					/>

					<AuditTrailMetricsGrid metrics={controller.metrics} />

					<AuditTrailAnomaliesBox
						anomalies={controller.anomalies}
						onlyAnomalies={controller.onlyAnomalies}
						onToggleOnlyAnomalies={controller.toggleOnlyAnomalies}
					/>

					<AuditTrailFilterToolbar
						searchQuery={controller.searchQuery}
						onSearchQueryChange={controller.setSearchQuery}
						selectedEventType={controller.selectedEventType}
						onEventTypeChange={controller.setSelectedEventType}
						selectedSeverity={controller.selectedSeverity}
						onSeverityChange={controller.setSelectedSeverity}
						selectedStatus={controller.selectedStatus}
						onStatusChange={controller.setSelectedStatus}
						onlyAnomalies={controller.onlyAnomalies}
						onToggleOnlyAnomalies={controller.toggleOnlyAnomalies}
						anomaliesCount={controller.metrics.anomaliesCount}
					/>

					<AuditTrailLogTable
						entries={controller.filteredEntries}
						selectedEntry={controller.selectedEntry}
						onSelectEntry={controller.setSelectedEntry}
						onCopyHash={controller.handleCopyHash}
					/>
				</div>
			</ResponsiveModalSurface>

			<AuditTrailActModal
				isOpen={controller.showActModal}
				onClose={() => controller.setShowActModal(false)}
				entries={controller.entries}
				clinicInfo={clinicInfo}
				onPrintAct={controller.handlePrintAct}
			/>
		</>
	);
}
