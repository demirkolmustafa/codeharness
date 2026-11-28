import { useState } from 'react';
import type { AgentId } from '../shared/types.ts';

// A neutral lettered badge per tool. If the user has placed a logo file in
// src/web/public/logos/<agent>.svg it is shown instead.
const BADGE: Record<AgentId, { letters: string; color: string }> = {
  claude: { letters: 'Cl', color: '#b85c38' },
  codex: { letters: 'Cx', color: '#1f7a5c' },
  gemini: { letters: 'Ge', color: '#3b6fd4' },
  opencode: { letters: 'Oc', color: '#6b4fc4' },
  mock: { letters: 'Si', color: '#667085' },
};

export function AgentBadge({ agent, size = 26 }: { agent: AgentId; size?: number }) {
  const [useFile, setUseFile] = useState(agent !== 'mock');
  const b = BADGE[agent];
  if (useFile) {
    return <img className="agent-badge" src={`/logos/${agent}.svg`} width={size} height={size} alt="" onError={() => setUseFile(false)} />;
  }
  return (
    <span className="agent-badge letters" style={{ width: size, height: size, background: b.color, fontSize: size * 0.42 }} aria-hidden="true">
      {b.letters}
    </span>
  );
}
