import {
  Bell,
  Bot,
  ClipboardCheck,
  Folder,
  GitBranch,
  Info,
  KeyRound,
  ListChecks,
  MessageSquare,
  MonitorPlay,
  Palette,
  Plug,
  Terminal,
} from 'lucide-react';
import type { ComponentType } from 'react';

import type { AppTab, FileStatusCode, LLMProvider, McpProvider, McpScope, McpTransport, SettingsMainTab } from '@/shared/types';
import type { UserPreferenceKey } from '@/shared/userSettings';

//----------------- AI PROVIDER PRESENTATION ------------

/** Settings, model pickers and onboarding share this provider display order. */
export const PROVIDER_ORDER: LLMProvider[] = ['codex', 'opencode', 'cursor', 'claude'];

/** Provider labels shared by settings selectors and model management. */
export const PROVIDER_LABELS: Record<LLMProvider, string> = {
  codex: 'Codex',
  opencode: 'OpenCode',
  cursor: 'Cursor',
  claude: 'Claude',
};

// ---------------------------

//----------------- WORKSPACE NAVIGATION ------------

/** Workspace navigation and appearance settings use the same built-in page names and icons. */
export const WORKSPACE_VIEWS = [
  { id: 'chat', labelKey: 'tabs.chat', icon: MessageSquare },
  { id: 'shell', labelKey: 'tabs.shell', icon: Terminal },
  { id: 'files', labelKey: 'tabs.files', icon: Folder },
  { id: 'git', labelKey: 'tabs.git', icon: GitBranch },
  { id: 'browser', labelKey: 'tabs.browser', icon: MonitorPlay },
  { id: 'tasks', labelKey: 'tabs.tasks', icon: ClipboardCheck },
] as const satisfies ReadonlyArray<{ id: AppTab; labelKey: string; icon: typeof MessageSquare }>;

//----------------- LIQUID GLASS APPEARANCE ------------

/** Bounded glass controls; initial values position untouched sliders and supply app-owned effect defaults. */
export const LIQUID_GLASS_CONTROLS = {
  blur: { property: '--lg-blur', min: 0, max: 32, step: 0.5, initial: 3, unit: 'px' },
  bend: { property: '--lg-glass-bend', min: -3, max: 3, step: 0.05, initial: 2, unit: '' },
  dispersion: { property: '--lg-glass-dispersion', min: 0, max: 2, step: 0.05, initial: 0.6, unit: '' },
  depth: { property: '--lg-glass-depth', min: 0, max: 1, step: 0.01, initial: 0.3, unit: '' },
  zoom: { property: '--lg-glass-zoom', min: 0.5, max: 2, step: 0.05, initial: 1, unit: '' },
  shine: { property: '--lg-rim-shine', min: 0, max: 1, step: 0.01, initial: 0.3, unit: '' },
  textHalo: { property: '--glass-text-halo-strength', min: 0, max: 10, step: 0.05, initial: 1, unit: '×' },
  tintOpacity: { property: '--lg-glass-tint-opacity', min: 0, max: 100, step: 1, initial: 100, unit: '%' },
} as const;

/** Full effects keeps optics on with the same clear tint and blur defaults used by the low preset. */
export const LIQUID_GLASS_FULL_EFFECTS = { preset: 'full', blur: 1.5, tintOpacity: 100 } as const;

/** Low effects keeps the theme color available to tune, but starts untinted with a soft frost. */
export const LIQUID_GLASS_LOW_EFFECTS = { ...LIQUID_GLASS_FULL_EFFECTS, preset: 'low', bend: 0, dispersion: 0, shine: 0, stretch: 'none' } as const;

/** The four buckets the git changes view sorts working-tree files into. */
type GitStatusFileGroup = 'modified' | 'added' | 'deleted' | 'untracked';

//----------------- BRANDING ------------

/**
 * Font stack used to render the CloudCLI wordmark consistently wherever the brand name
 * appears as text. Apply it inline so the wordmark does not inherit a themed font.
 */
export const CLOUDCLI_WORDMARK_FONT_FAMILY =
  'ui-sans-serif, system-ui, sans-serif, Apple Color Emoji, Segoe UI Emoji, Segoe UI Symbol, Noto Color Emoji';

// ---------------------------

//----------------- APPLICATION VERSION ------------

/**
 * Version of the installed package, baked into the client bundle at build time.
 * Compare it with the version reported by `/health` to detect a package that was
 * updated without restarting the server. Empty outside a Vite build (for example
 * under the `tsx` test runner), where no build-time value is injected.
 */
export const APP_VERSION: string = typeof __APP_VERSION__ === 'string' ? __APP_VERSION__ : '';

// ---------------------------

//----------------- SETTINGS NAVIGATION ------------

/** Shape of one entry in `SETTINGS_MAIN_TABS`; only that constant needs it. */
type SettingsMainTabMeta = {
  id: SettingsMainTab;
  label: string;
  keywords: string;
  icon: ComponentType<{ className?: string }>;
};

/**
 * Defines settings sections for navigation validation and the command palette's
 * "open settings" commands, including their search terms and icons.
 */
export const SETTINGS_MAIN_TABS: SettingsMainTabMeta[] = [
  { id: 'agents', label: 'Agents', keywords: 'agents subagents claude code', icon: Bot },
  { id: 'sessions', label: 'Chat', keywords: 'chat conversations sessions codex titles 会话 对话 标题', icon: MessageSquare },
  { id: 'appearance', label: 'Appearance', keywords: 'appearance theme dark light language', icon: Palette },
  { id: 'git', label: 'Git', keywords: 'git github commits', icon: GitBranch },
  { id: 'api', label: 'API Tokens', keywords: 'api tokens auth keys', icon: KeyRound },
  { id: 'tasks', label: 'Tasks', keywords: 'tasks taskmaster', icon: ListChecks },
  { id: 'browser', label: 'Browser', keywords: 'browser playwright chromium automation', icon: MonitorPlay },
  { id: 'notifications', label: 'Notifications', keywords: 'notifications alerts push', icon: Bell },
  { id: 'plugins', label: 'Plugins', keywords: 'plugins extensions integrations', icon: Plug },
  { id: 'about', label: 'About', keywords: 'about version info', icon: Info },
];

// ---------------------------

//----------------- CHAT REASONING EFFORT ------------

/**
 * Sentinel effort value meaning "use whatever the model defaults to". The composer's model
 * menu renders it as the first choice and the provider state treats it as "no explicit effort".
 */
export const DEFAULT_EFFORT_VALUE = 'default';

// ---------------------------

//----------------- FILE UPLOAD LIMITS ------------

/** Largest single file the upload endpoint accepts, in megabytes. Source of truth for the two derived limits below. */
export const MAX_FILE_UPLOAD_SIZE_MB = 200;

/** `MAX_FILE_UPLOAD_SIZE_MB` in bytes, for comparing against `File.size` before uploading. */
export const MAX_FILE_UPLOAD_SIZE_BYTES = MAX_FILE_UPLOAD_SIZE_MB * 1024 * 1024;

/** Human-readable form of the size limit, shown in the file tree header and in upload errors. */
export const MAX_FILE_UPLOAD_SIZE_LABEL = `${MAX_FILE_UPLOAD_SIZE_MB}MB`;

// ---------------------------

//----------------- CHAT ATTACHMENT LIMITS ------------

/** Most files the chat composer holds at once; the composer refuses the rest and names them in its rejection notice. */
export const MAX_CHAT_ATTACHMENT_COUNT = 10;

/** Largest single chat attachment, in megabytes. Source of truth for the byte limit below and for the size shown in the rejection notice. */
export const MAX_CHAT_ATTACHMENT_SIZE_MB = 10;

/** `MAX_CHAT_ATTACHMENT_SIZE_MB` in bytes, for comparing against `File.size` when a file is attached. */
export const MAX_CHAT_ATTACHMENT_SIZE_BYTES = MAX_CHAT_ATTACHMENT_SIZE_MB * 1024 * 1024;

// ---------------------------

//----------------- GIT CHANGE GROUPS ------------

/** Shape of one entry in `FILE_STATUS_GROUPS`; only that constant needs it. */
type GitStatusGroupEntry = {
  key: GitStatusFileGroup;
  status: FileStatusCode;
};

/**
 * The order in which the git changes view groups files, and the status code each group holds.
 * Both the change list and the status-grouping helper iterate it so the two stay aligned.
 */
export const FILE_STATUS_GROUPS: GitStatusGroupEntry[] = [
  { key: 'modified', status: 'M' },
  { key: 'added', status: 'A' },
  { key: 'deleted', status: 'D' },
  { key: 'untracked', status: 'U' },
];

// ---------------------------

//----------------- MCP SERVER CAPABILITIES ------------

/** Display name for each provider that can host MCP servers, used in headings and buttons. */
export const MCP_PROVIDER_NAMES: Record<McpProvider, string> = {
  claude: 'Claude',
  cursor: 'Cursor',
  codex: 'Codex',
  opencode: 'OpenCode',
};

/** Scopes each provider can install an MCP server into; drives the scope selector and validation. */
export const MCP_SUPPORTED_SCOPES: Record<McpProvider, McpScope[]> = {
  claude: ['user', 'project', 'local'],
  cursor: ['user', 'project'],
  codex: ['user', 'project'],
  opencode: ['user', 'project'],
};

/** Transports each provider can talk to an MCP server over; drives the transport selector and validation. */
export const MCP_SUPPORTED_TRANSPORTS: Record<McpProvider, McpTransport[]> = {
  claude: ['stdio', 'http', 'sse'],
  cursor: ['stdio', 'http'],
  codex: ['stdio', 'http'],
  opencode: ['stdio', 'http'],
};

/** Transports offered when configuring a global (provider-agnostic) MCP server. */
export const MCP_GLOBAL_SUPPORTED_TRANSPORTS: McpTransport[] = ['stdio', 'http'];

/**
 * Tool name the backend gives an MCP server's request for input ("elicitation") when it
 * forwards it as a permission request. The permission banner draws it with the elicitation
 * panel, and the composer steps aside while one is open, as it does for a question.
 */
export const MCP_ELICITATION_TOOL_NAME = 'McpElicitation';

/** Whether a provider honours an MCP server's working-directory setting; the form hides the field when it does not. */
export const MCP_SUPPORTS_WORKING_DIRECTORY: Record<McpProvider, boolean> = {
  claude: false,
  cursor: false,
  codex: true,
  opencode: false,
};

// ---------------------------

//----------------- QUICK SETTINGS PANEL ROWS ------------

/**
 * Class list for one row in the quick settings panel. Shared so plain rows and the clickable
 * toggle row (which appends `cursor-pointer`) stay visually identical.
 */
export const SETTING_ROW_CLASS =
  'flex items-center justify-between p-3 rounded-lg bg-muted/60 hover:bg-accent transition-colors border border-transparent hover:border-border';

// ---------------------------

//----------------- TERMINAL TIMING ------------

/**
 * Delay before the terminal is measured and fitted after it is attached. Gives the browser one
 * layout pass so the initial fit and the resize message sent to the backend use real dimensions.
 */
export const TERMINAL_INIT_DELAY_MS = 100;

// ---------------------------

//----------------- CODE EDITOR DISPLAY SETTINGS ------------

/**
 * The four localStorage keys the code-editor display settings used to live
 * under, kept only so `userSettings` can migrate an existing install onto the
 * stored `codeEditorSettings` preference. Nothing writes them any more.
 */
export const CODE_EDITOR_STORAGE_KEYS = {
  wordWrap: 'codeEditorWordWrap',
  showMinimap: 'codeEditorShowMinimap',
  lineNumbers: 'codeEditorLineNumbers',
  fontSize: 'codeEditorFontSize',
} as const;

/**
 * Values applied when a code-editor setting has never been written. These are
 * the editor's own historical defaults; the settings dialog used to carry its
 * own copy with a different fontSize, so merely opening it rewrote the user's
 * editor font.
 */
export const CODE_EDITOR_DEFAULTS = {
  wordWrap: false,
  showMinimap: true,
  lineNumbers: true,
  fontSize: '12',
} as const;


// ---------------------------

//----------------- PROVIDER TOOL SETTINGS STORAGE ------------

/**
 * Per-provider preference key holding that provider's tool-permission
 * settings, sent with every `chat.send`.
 *
 * `opencode` intentionally maps to its own key even though no settings UI
 * writes it yet: without the entry the lookup would fall through to Claude's
 * key and OpenCode sessions would silently inherit Claude's `skipPermissions`.
 */
export const PROVIDER_PERMISSION_PREFERENCE_KEYS: Record<LLMProvider, UserPreferenceKey> = {
  claude: 'claudePermissions',
  cursor: 'cursorPermissions',
  codex: 'codexPermissions',
  opencode: 'opencodePermissions',
};

// ---------------------------

//----------------- KEYBOARD ESCAPE LAYERS ------------

/**
 * Matches an open layer that dismisses itself on Escape: a menu, a modal
 * dialog, or any overlay marked with `data-escape-layer`. Page-wide Escape
 * handlers (closing the code editor, stopping a running chat turn) check for it
 * with `document.querySelector` and step aside while one is open, so dismissing
 * the layer is all that Escape does.
 */
export const ESCAPE_LAYER_SELECTOR = '[data-escape-layer], dialog[open], [aria-modal="true"], [role="menu"]';

// ---------------------------

//----------------- PLUGIN LOCALIZATION ------------

/** Links installed manifest IDs to the settings resource shared by recommendation cards and tab labels. */
export const PLUGIN_TRANSLATION_KEYS = {
  'project-stats': 'starterPlugin',
  'web-terminal': 'terminalPlugin',
  'workspace-scheduled-prompts': 'scheduledPromptPlugin',
  'prism': 'prismCloudCLI',
  'session-manager': 'sessionManagerPlugin',
  'token-cost-calculator': 'tokenCostCalculatorPlugin',
  'task-queue': 'taskQueuePlugin',
  'claude-github-issue': 'githubIssuesBoardPlugin',
  'claude-usage': 'claudeUsagePlugin',
  'codex-usage': 'codexUsagePlugin',
  'glm-usage': 'glmUsagePlugin',
  'agent-monitor': 'agentMonitorPlugin',
} as const;
