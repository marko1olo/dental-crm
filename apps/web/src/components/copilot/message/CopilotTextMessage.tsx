import React from 'react';
import { formatShortEntityCode } from '@dental/shared';
import { User, Sparkles } from 'lucide-react';
import type { CopilotUiMessage } from '../copilotTypes';
import { CopilotMarkdown } from '../CopilotMarkdown';
import { parseCopilotUiContextHeader } from '../CopilotContextSync';

export interface CopilotTextMessageProps {
  message: Extract<CopilotUiMessage, { kind: 'text' }>;
}

export const CopilotTextMessage: React.FC<CopilotTextMessageProps> = ({ message }) => {
  const isUser = message.role === 'user';
  const parsed = isUser ? parseCopilotUiContextHeader(message.text) : null;
  const displayText = parsed?.context ? parsed.cleanText : message.text;
  const ctx = parsed?.context;
  const shortPatientCode = formatShortEntityCode(ctx?.patientId, 6);

  if (!displayText?.trim() && !message.streaming) return null;

  return (
    <div className={`copilot-msg-row ${isUser ? 'user' : 'assistant'}`}>
      {!isUser && (
        <div className="copilot-msg-avatar assistant">
          <Sparkles size={16} />
        </div>
      )}
      <div className={`copilot-msg-bubble ${isUser ? 'user' : 'assistant'}`}>
        {isUser ? (
          <div>
            {ctx && (
              <div
                style={{
                  display: 'flex',
                  flexWrap: 'wrap',
                  alignItems: 'center',
                  gap: '4px',
                  marginBottom: '4px',
                  fontSize: '10px',
                  opacity: 0.9,
                }}
              >
                <span
                  style={{
                    background: 'var(--primary-strong)',
                    color: 'var(--primary-fg)',
                    padding: '1px 5px',
                    borderRadius: '3px',
                    fontWeight: 600,
                  }}
                >
                  {ctx.viewLabel || ctx.view}
                </span>
                {ctx.activeTooth !== null && ctx.activeTooth !== undefined && (
                  <span
                    style={{
                      background: 'var(--primary-strong)',
                      color: 'var(--primary-fg)',
                      padding: '1px 5px',
                      borderRadius: '3px',
                      fontWeight: 600,
                    }}
                  >
                    {`Зуб #${ctx.activeTooth}`}
                  </span>
                )}
                {shortPatientCode && (
                  <span
                    style={{
                      background: 'var(--primary-strong)',
                      color: 'var(--primary-fg)',
                      padding: '1px 5px',
                      borderRadius: '3px',
                    }}
                  >
                    #{shortPatientCode}
                  </span>
                )}
              </div>
            )}
            <div style={{ whiteSpace: 'pre-wrap' }}>{displayText}</div>
          </div>
        ) : (
          <CopilotMarkdown text={message.text} />
        )}
        {message.streaming && <span className="copilot-streaming-cursor" />}
      </div>
      {isUser && (
        <div className="copilot-msg-avatar user">
          <User size={16} />
        </div>
      )}
    </div>
  );
};
