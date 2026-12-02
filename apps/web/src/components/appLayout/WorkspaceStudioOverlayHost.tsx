/**
 * WorkspaceStudioOverlayHost.tsx — Тонкий совместимый фасад.
 * Каноническая реализация и единственная точка монтирования перенесены в
 * apps/web/src/app/ModalOrchestrator.tsx (смонтирован 1 раз в AppShell.tsx).
 */

import type React from "react";
import { ModalOrchestrator } from "../../app/ModalOrchestrator.js";

export const WorkspaceStudioOverlayHost: React.FC = () => <ModalOrchestrator />;

export default WorkspaceStudioOverlayHost;
