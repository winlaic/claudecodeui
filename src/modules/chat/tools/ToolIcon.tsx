import { Bot, ClipboardList, FilePenLine, FilePlus2, FileText, Globe, ListChecks, Search, Terminal, Wrench } from 'lucide-react';
import type { LucideIcon } from 'lucide-react';

const TOOL_ICONS: Record<string, LucideIcon> = {
  Bash: Terminal, PowerShell: Terminal,
  Edit: FilePenLine, ApplyPatch: FilePenLine, Write: FilePlus2, Read: FileText,
  Grep: Search, Glob: Search, WebSearch: Globe, WebFetch: Globe,
  TodoWrite: ListChecks, TodoRead: ListChecks, Checklist: ListChecks,
  Task: Bot, Agent: Bot, ExitPlanMode: ClipboardList,
};

/** Chat's single tool rows and grouped disclosures use the same icon column. */
export function ToolIcon({ toolName, category }: { toolName: string; category?: string }) {
  const Icon = TOOL_ICONS[toolName] ?? (category === 'edit' ? FilePenLine : Wrench);
  return <Icon aria-hidden className="transcript-disclosure-icon" />;
}
