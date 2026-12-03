/**
 * CopilotStudioModal.tsx — Совместимый фасад вокруг единого DentaAssistantDrawer (SSOT).
 * Сохраняет обратную совместимость с ModalOrchestrator и существующими тестами.
 */

import React from "react";
import {
  DentaAssistantDrawer,
  DEFAULT_INITIAL_MESSAGES,
  type DentaAssistantDrawerProps,
  type CopilotStudioTab,
  type CopilotChatMessage,
} from "./DentaAssistantDrawer";

export type { CopilotStudioTab, CopilotChatMessage };
export { DEFAULT_INITIAL_MESSAGES };

export type CopilotStudioModalProps = DentaAssistantDrawerProps;
export type ChairsideCopilotStudioModalProps = DentaAssistantDrawerProps;

export const CopilotStudioModal: React.FC<CopilotStudioModalProps> = (props) => (
  <DentaAssistantDrawer {...props} />
);

export const ChairsideCopilotStudioModal = CopilotStudioModal;
export default CopilotStudioModal;
