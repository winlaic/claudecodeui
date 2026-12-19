import { Bot, ClipboardList, FilePenLine, FilePlus2, FileText, Globe, ListChecks, Monitor, Search, Terminal, Wrench } from 'lucide-react';
import type { LucideIcon } from 'lucide-react';

import { parseToolPayload } from '@/modules/chat/utils/messageTransforms';

const TOOL_ICONS: Record<string, LucideIcon> = {
  Bash: Terminal, PowerShell: Terminal,
  Edit: FilePenLine, ApplyPatch: FilePenLine, Write: FilePlus2, Read: FileText,
  Grep: Search, Glob: Search, WebSearch: Globe, WebFetch: Globe,
  TodoWrite: ListChecks, TodoRead: ListChecks, Checklist: ListChecks,
  Task: Bot, Agent: Bot, ExitPlanMode: ClipboardList,
};

/** Chat's single tool rows and grouped disclosures use the same icon column. */
export function ToolIcon({ toolName, category, input }: { toolName: string; category?: string; input?: unknown }) {
  // Infer generic code calls from their payload, so individual and grouped
  // invocations share an icon without depending on a provider's tool name.
  const payload = TOOL_ICONS[toolName] ? null : parseToolPayload(input);
  const hasCode = payload !== null && typeof payload === 'object' && !Array.isArray(payload)
    && 'code' in payload && typeof payload.code === 'string';
  const Icon = TOOL_ICONS[toolName] ?? (category === 'edit' ? FilePenLine : hasCode ? Monitor : Wrench);
  return <Icon aria-hidden className="transcript-disclosure-icon" />;
}
