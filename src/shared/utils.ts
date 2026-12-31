import { clsx, type ClassValue } from 'clsx';
import Fuse from 'fuse.js';
import type { i18n as I18n } from 'i18next';
import { twMerge } from 'tailwind-merge';

import { LIQUID_GLASS_CONTROLS, PLUGIN_TRANSLATION_KEYS } from '@/shared/constants';
import type { AsyncQuestionMessage, ChatAttachment, LiquidGlassPreferences, NormalizedMessage, NotificationPreferencesState, Plugin, Project, ProjectSession, SlashCommand } from '@/shared/types';

//----------------- ANIMATION VISIBILITY ------------

/** React ref for looping effects. Pause clipped rows, closed drawers and background tabs without polling. */
export function observeAnimationVisibility(element: Element | null) {
  if (!element) return;
  const owner = element.ownerDocument;
  let visible = typeof IntersectionObserver === 'undefined';
  const sync = () => element.toggleAttribute('data-motion-paused', !visible || owner.hidden);
  const observer = visible ? null : new IntersectionObserver(([entry]) => {
    visible = entry.isIntersecting;
    sync();
  });
  sync();
  observer?.observe(element);
  owner.addEventListener('visibilitychange', sync);
  return () => {
    observer?.disconnect();
    owner.removeEventListener('visibilitychange', sync);
    element.removeAttribute('data-motion-paused');
  };
}

// ---------------------------
//----------------- MENU DISMISSAL ------------

const stopMenuPress = (event: Event) => { event.preventDefault(); event.stopImmediatePropagation(); };

// This guard outlives a closing menu, but a new gesture immediately releases it.
function consumeMenuGesture(allowProgrammaticClick: boolean) {
  const trailing = ['mousedown', 'mouseup', 'touchend', 'click', 'contextmenu'];
  if (!allowProgrammaticClick) trailing.push('pointerup', 'touchstart');
  const release = (next?: Event) => {
    if (next?.type === 'blur' && next.target !== window) return;
    for (const type of trailing) window.removeEventListener(type, swallow, true);
    for (const type of ['pointerdown', 'pointercancel', 'blur']) window.removeEventListener(type, release, true);
  };
  const swallow = (next: Event) => {
    // Glisse selects the row with .click() on pointerup; only the browser's trailing click must be consumed.
    if (allowProgrammaticClick && next.type === 'click' && (next as MouseEvent).detail === 0) return;
    stopMenuPress(next);
    if (next.type === 'click' || next.type === 'contextmenu') release();
  };
  for (const type of trailing) window.addEventListener(type, swallow, { capture: true, passive: false });
  for (const type of ['pointerdown', 'pointercancel', 'blur']) window.addEventListener(type, release, true);
}

/** Menus consume outside dismissal and trailing clicks from Glisse's pointerup selection, even after unmount. */
export function listenForOutsideMenuPress(getInside: () => readonly (Node | null)[] | null, dismiss: () => void): () => void {
  const outside = (event: Event) => {
    const inside = getInside();
    if (!inside || !(event.target instanceof Node) || inside.some(node => node?.contains(event.target as Node))) return;
    stopMenuPress(event);
    if (event.type === 'pointerdown') consumeMenuGesture(false);
    dismiss();
  };
  const select = (event: PointerEvent) => {
    if (!event.isPrimary || event.button !== 0 || !(event.target instanceof Element)) return;
    // Embedded native controls keep the card open and need the browser's click after pointerup.
    if (event.target.closest('[data-menu-control]')) return;
    const card = event.target.closest('.lg-menu-card, .lg-context-menu-card');
    if (card && getInside()?.some(node => node?.contains(card))) consumeMenuGesture(true);
  };
  window.addEventListener('pointerdown', outside, { capture: true, passive: false });
  window.addEventListener('pointerup', select, true);
  window.addEventListener('click', outside, true);
  return () => {
    window.removeEventListener('pointerdown', outside, true);
    window.removeEventListener('pointerup', select, true);
    window.removeEventListener('click', outside, true);
  };
}

//----------------- LIQUID GLASS APPEARANCE ------------

/** Groups saved glass defaults by primary input capability, without identifying a device or browser. */
export function getLiquidGlassDeviceGroup(input: { coarsePointer: boolean; hover: boolean } = {
  coarsePointer: typeof window !== 'undefined' && window.matchMedia('(pointer: coarse)').matches,
  hover: typeof window !== 'undefined' && window.matchMedia('(hover: hover)').matches,
}): 'desktop' | 'mobile' {
  return input.coarsePointer && !input.hover ? 'mobile' : 'desktop';
}

/** Validates persisted glass settings before they become CSS; unknown or invalid values retain Glisse defaults. */
export function normalizeLiquidGlassPreferences(value: unknown): LiquidGlassPreferences {
  const result: LiquidGlassPreferences = {};
  if (!value || typeof value !== 'object' || Array.isArray(value)) return result;
  const saved = value as Record<string, unknown>;
  for (const key of Object.keys(LIQUID_GLASS_CONTROLS) as Array<keyof typeof LIQUID_GLASS_CONTROLS>) {
    const number = saved[key];
    const { min, max } = LIQUID_GLASS_CONTROLS[key];
    if (typeof number === 'number' && Number.isFinite(number)) result[key] = Math.min(max, Math.max(min, number));
  }
  if (saved.corners === 'round' || saved.corners === 'squircle') result.corners = saved.corners;
  if (saved.stretch === 'normal' || saved.stretch === 'none') result.stretch = saved.stretch;
  if (saved.preset === 'full' || saved.preset === 'low' || saved.preset === 'custom') result.preset = saved.preset;
  return result;
}

/** Gives expensive sliders a sticky off position while leaving negative refraction values available. */
export function snapLiquidGlassValue(key: keyof typeof LIQUID_GLASS_CONTROLS, value: number): number {
  const { step } = LIQUID_GLASS_CONTROLS[key];
  return key !== 'zoom' && Math.abs(value) <= step * 2 ? 0 : value;
}

/** Whether the official Glisse refraction switch can tear down its optical lens for these settings. */
export function isLiquidGlassRefractionDisabled(preferences: LiquidGlassPreferences): boolean {
  return preferences.bend === 0;
}

/** Applies theme-selected glass tint plus user-set optical overrides to Glisse surfaces. */
export function liquidGlassPreferenceCss(preferences: LiquidGlassPreferences): string {
  const opacity = preferences.tintOpacity;
  const alpha = () => Math.round((100 - (opacity ?? 100)) * 255 / 100).toString(16).padStart(2, '0');
  const declarations: string[] = ['--lg-glass:var(--glass-theme-tint)'];
  for (const key of Object.keys(LIQUID_GLASS_CONTROLS) as Array<keyof typeof LIQUID_GLASS_CONTROLS>) {
    if (key === 'textHalo') continue;
    const value = preferences[key];
    const { property, unit } = LIQUID_GLASS_CONTROLS[key];
    if (value !== undefined) declarations.push(`${property}:${value}${unit}`);
  }
  if (preferences.corners) declarations.push(`--lg-corner-shape:${preferences.corners}`);
  if (preferences.stretch) declarations.push(`--lg-press-stretch:${preferences.stretch}`);
  let css = `:root{--glass-theme-tint:#ffffff${alpha()}}:root[data-theme='dark']{--glass-theme-tint:#26384f${alpha()}}@media(prefers-color-scheme:dark){:root:not([data-theme='light']){--glass-theme-tint:#26384f${alpha()}}}:root .lg-glass{${declarations.join(';')}}`;
  // Glisse's default button hover is a grey fill; keep the active glass translucent and softly white.
  css += `:root{--glass-button-active:rgb(255 255 255/.18)}:root[data-theme='dark'],:root.dark{--glass-button-active:rgb(255 255 255/.1)}@media(prefers-color-scheme:dark){:root:not([data-theme='light']){--glass-button-active:rgb(255 255 255/.1)}}:root .lg-button,:root .lg-button[data-within]{--lg-glass-active:var(--glass-button-active)}`;
  // Passive notification capsules share the blur setting without inheriting glass refraction or tint.
  css += `:root{--notification-backdrop-filter:${preferences.blur === 0 ? 'none' : `blur(${preferences.blur ?? LIQUID_GLASS_CONTROLS.blur.initial}px)`}}`;
  const halo = preferences.textHalo ?? LIQUID_GLASS_CONTROLS.textHalo.initial;
  // Strength adds dense close shadows instead of diluting contrast with a wider blur; zero removes all work.
  const shadows = Array.from({ length: Math.ceil(halo) }, (_, i) => `0 0 1.5px rgb(from var(--glass-text-halo-color) r g b / ${0.8 * Math.min(1, halo - i)})`);
  if (halo > 0) shadows.push(`0 0 5px rgb(from var(--glass-text-halo-color) r g b / ${0.5 * Math.min(1, halo)})`);
  // Resolve colour at each material boundary; a root-resolved shadow cannot follow a nested sidebar or menu tint.
  css += `:where(:root,.lg-glass,.lg-menu-content,.lg-tab-text,.lg-combobox-list,.composer-input-layout,[data-glass-halo-surface]){--glass-text-halo:${shadows.join(',') || 'none'};--glass-content-halo:${shadows.map(shadow => `drop-shadow(${shadow})`).join(' ') || 'none'}}`;
  // Menus need Glisse's native frost to separate two layers of text; an explicit zero still disables blur.
  if (preferences.blur !== undefined) css += `:root .lg-menu-surface{--lg-blur:${preferences.blur === 0 ? 0 : Math.max(12, preferences.blur)}px}`;
  // Removing blur() avoids scheduling even a zero-radius backdrop blur.
  if (preferences.blur === 0) css += ':root .lg-glass,:root .lg-sidebar-panel::before{backdrop-filter:var(--lg-filter,var(--lg-finish,none));-webkit-backdrop-filter:var(--lg-filter,var(--lg-finish,none))}';
  if (preferences.blur === 0 && preferences.bend === 0) css += ':root .lg-glass,:root .lg-sidebar-panel::before{backdrop-filter:none;-webkit-backdrop-filter:none}';
  return css;
}

//----------------- DEPLOYMENT MODE ------------

/**
 * Indicates whether the app runs in Platform mode (hosted) or OSS mode (self-hosted).
 * Read it to hide or gate features that only exist in one of the two deployments.
 */
export const IS_PLATFORM = import.meta.env?.VITE_IS_PLATFORM === 'true';

/** Builds public URLs from logical application paths at the transport/link boundary. Already public URLs use an absolute URL; root deployments and external URLs remain unchanged. */
export function appPath(url: string): string {
  const configured = typeof window === 'undefined' ? undefined : Reflect.get(window, '__ROUTER_BASENAME__');
  const base = typeof configured === 'string' ? configured.replace(/\/+$/, '') : '';
  if (!base || !url.startsWith('/') || url.startsWith('//')) return url;
  return `${base}${url}`;
}

/** Returns items whose configured text fields fuzzy-match the query, preserving the input order for an empty query. */
export function fuzzySearch<T>(items: T[], query: string, keys: string[]): T[] {
  const normalizedQuery = query.trim();
  if (!normalizedQuery) return items;

  return new Fuse(items, {
    keys,
    threshold: 0.38,
    ignoreLocation: true,
    minMatchCharLength: 1,
  }).search(normalizedQuery).map(result => result.item);
}

// ---------------------------

//----------------- TEXT VISIBILITY ------------

/**
 * Whether text contains a character beyond whitespace and Unicode's default
 * ignorable format characters. Used by chat projection and rendering to skip
 * invisible reasoning placeholders. This is a predicate: never strip joiners,
 * variation selectors or direction marks from the content that is displayed.
 */
export function hasVisibleText(text: string | null | undefined): boolean {
  return /[^\s\p{Default_Ignorable_Code_Point}]/u.test(text ?? '');
}

// ---------------------------

//----------------- TAILWIND CLASS COMPOSITION ------------

/**
 * Merges conditional class names and resolves conflicting Tailwind utilities so the
 * last-specified utility wins. Use it for every className built from props or state.
 */
export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}

// ---------------------------

//----------------- SCROLL VIEWPORT GEOMETRY ------------

/** Reading and reveal operations use the unobstructed interval declared through scroll-padding. Insets are relative to the physical scroll viewport. */
export function getScrollReadingBounds(container: HTMLElement) {
  const style = getComputedStyle(container);
  const topInset = Number.parseFloat(style.scrollPaddingTop) || 0;
  const bottomInset = Number.parseFloat(style.scrollPaddingBottom) || 0;
  return { topInset, height: Math.max(0, container.clientHeight - topInset - bottomInset) };
}

/** Viewport-fill checks exclude edge overlays. Physical scroll limits must still use clientHeight. */
export function getScrollReadingHeight(container: HTMLElement): number {
  return getScrollReadingBounds(container).height;
}

// ---------------------------

//----------------- CLIPBOARD ------------

/**
 * Copies text with `document.execCommand`, the only path that works in browsers or
 * contexts where the async Clipboard API is unavailable. Private to `copyTextToClipboard`.
 */
function fallbackCopyToClipboard(text: string): boolean {
  if (!text || typeof document === 'undefined') {
    return false;
  }

  const textarea = document.createElement('textarea');
  textarea.value = text;
  textarea.setAttribute('readonly', '');
  textarea.style.position = 'fixed';
  textarea.style.opacity = '0';
  textarea.style.pointerEvents = 'none';

  document.body.appendChild(textarea);
  textarea.focus();
  textarea.select();

  let copied = false;
  try {
    copied = document.execCommand('copy');
  } catch {
    copied = false;
  } finally {
    document.body.removeChild(textarea);
  }

  return copied;
}

/**
 * Copies text to the clipboard, falling back to a hidden textarea when the Clipboard API
 * is blocked. Resolves to whether the copy succeeded so callers can show copied feedback.
 */
export async function copyTextToClipboard(text: string): Promise<boolean> {
  if (!text) {
    return false;
  }

  let copied = false;

  try {
    if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      copied = true;
    }
  } catch {
    copied = false;
  }

  if (!copied) {
    copied = fallbackCopyToClipboard(text);
  }

  return copied;
}

/**
 * Saves a blob through the browser's download flow under `fileName`. The name
 * goes to the anchor's `download` attribute as-is, so non-ASCII names survive.
 */
export function downloadBlob(blob: Blob, fileName: string): void {
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');

  anchor.href = url;
  anchor.download = fileName;

  document.body.appendChild(anchor);
  anchor.click();
  document.body.removeChild(anchor);

  // Revoking in the same task can cancel the download in Firefox and Safari,
  // which read the object URL after click() returns.
  setTimeout(() => URL.revokeObjectURL(url), 0);
}

// ---------------------------

//----------------- NOTIFICATION SOUND ------------

/** localStorage key holding the user's completion-sound preference. Private to the sound helpers. */
const NOTIFICATION_SOUND_ENABLED_STORAGE_KEY = 'notificationSoundEnabled';

/** The browser's AudioContext constructor, including the webkit-prefixed fallback; undefined outside a browser. */
const AudioContextConstructor =
  typeof window !== 'undefined'
    ? window.AudioContext || (window as typeof window & { webkitAudioContext?: typeof AudioContext }).webkitAudioContext
    : undefined;

/** Lazily created and reused, because browsers cap how many AudioContexts a page may open. */
let audioContext: AudioContext | null = null;

/** Reports whether the user has left completion sounds on; defaults to on when unset. */
export const isNotificationSoundEnabled = (): boolean => {
  if (typeof localStorage === 'undefined') {
    return true;
  }

  return localStorage.getItem(NOTIFICATION_SOUND_ENABLED_STORAGE_KEY) !== 'false';
};

/** Persists the user's completion-sound preference; call it from settings toggles. */
export const setNotificationSoundEnabled = (enabled: boolean): void => {
  if (typeof localStorage === 'undefined') {
    return;
  }

  localStorage.setItem(NOTIFICATION_SOUND_ENABLED_STORAGE_KEY, String(enabled));
};

/** Returns the shared AudioContext, creating it on first use. Private to the sound helpers. */
const getAudioContext = (): AudioContext | null => {
  if (!AudioContextConstructor) {
    return null;
  }

  if (!audioContext) {
    audioContext = new AudioContextConstructor();
  }

  return audioContext;
};

/** Schedules one synthesized sine tone on the shared context. Private to `playNotificationSound`. */
const playTone = (
  context: AudioContext,
  frequency: number,
  startsAt: number,
  duration: number,
  peakVolume: number,
): void => {
  const oscillator = context.createOscillator();
  const gain = context.createGain();

  oscillator.type = 'sine';
  oscillator.frequency.setValueAtTime(frequency, startsAt);

  // Shape the volume so the synthesized tone starts and stops cleanly.
  gain.gain.setValueAtTime(0.0001, startsAt);
  gain.gain.exponentialRampToValueAtTime(peakVolume, startsAt + 0.015);
  gain.gain.exponentialRampToValueAtTime(0.0001, startsAt + duration);

  oscillator.connect(gain);
  gain.connect(context.destination);
  oscillator.start(startsAt);
  oscillator.stop(startsAt + duration + 0.02);
};

/**
 * Plays the two-tone notification chime, honouring the user's preference unless `force`
 * is set (settings previews pass `force` so the user can hear the sound while it is off).
 */
export const playNotificationSound = async ({ force = false } = {}): Promise<void> => {
  if (!force && !isNotificationSoundEnabled()) {
    return;
  }

  const context = getAudioContext();
  if (!context) {
    return;
  }

  try {
    if (context.state === 'suspended') {
      await context.resume();
    }

    const now = context.currentTime;
    playTone(context, 740, now, 0.12, 0.075);
    playTone(context, 988, now + 0.11, 0.16, 0.06);
  } catch (error) {
    // Browsers may block audio until the page receives a user gesture.
    console.warn('Unable to play notification sound:', error);
  }
};

/** Plays the chime for a finished assistant turn; named for the chat call site it serves. */
export const playChatCompletionSound = (options = {}): Promise<void> => playNotificationSound(options);

// ---------------------------

//----------------- DOCUMENT TITLE ------------

/** Browser tab title shown when no project or session is selected. Private to the title helpers. */
const DEFAULT_PAGE_TITLE = 'CloudCLI UI';

/**
 * Reads a session's own name: the persisted `summary` (the custom name the sessions API
 * returns for every provider, Cursor included), else the `name` a Cursor session object
 * may carry locally, else ''. Used by `getSessionTitle` and by the spoken session name,
 * which says nothing in place of a placeholder.
 */
export const getSessionOwnName = (session: ProjectSession): string =>
  (session.summary as string) || (session.name as string) || '';

/**
 * Resolves the human-readable label for a session: its own name (`getSessionOwnName`),
 * else the provider's placeholder. Reads the same fields in the same order as the
 * sidebar row, so the header, document title and sidebar never disagree about a
 * session's name.
 */
export const getSessionTitle = (session: ProjectSession): string => {
  const title = getSessionOwnName(session);
  if (session.__provider === 'cursor') {
    return title || 'Untitled Session';
  }

  return title || 'New Session';
};

/**
 * Builds the browser tab title for the current selection: the session title when one is
 * open, otherwise the project name, otherwise the app name.
 */
export const getPageTitle = (
  selectedProject: Project | null,
  selectedSession: ProjectSession | null,
): string => {
  if (selectedSession) {
    return getSessionTitle(selectedSession);
  }

  const displayName = selectedProject?.displayName?.trim();
  return displayName ? `${displayName} - ${DEFAULT_PAGE_TITLE}` : DEFAULT_PAGE_TITLE;
};

// ---------------------------

//----------------- SLASH COMMANDS ------------

/**
 * Whether a slash command is a provider skill (as opposed to a built-in or a
 * custom `.md` command). Skills are mapped with `type: 'skill'`; the metadata
 * check catches entries that only carry the skill marker there. Used wherever
 * commands are grouped or executed differently by kind.
 */
export const isSkillCommand = (command: SlashCommand): boolean =>
  command.type === 'skill' || command.metadata?.type === 'skill';

// ---------------------------

//----------------- PENDING ASYNC QUESTIONS ------------
/** Question cards and their visibility control share the same unresolved requests, including submissions awaiting acknowledgement. */
export function getPendingAsyncQuestions(questions: readonly AsyncQuestionMessage[]): AsyncQuestionMessage[] {
  return questions.filter(question => question.status === 'pending' || question.status === 'submitting');
}

/** Cards and their floating viewport select the same newest request; callers first exclude retired questions. Equal timestamps retain list order. */
export function getLatestAsyncQuestion(questions: readonly AsyncQuestionMessage[]): AsyncQuestionMessage | undefined {
  return questions.reduce<AsyncQuestionMessage | undefined>((latest, question) =>
    !latest || question.createdAt >= latest.createdAt ? question : latest, undefined);
}

// ---------------------------
//----------------- CHAT INPUTS AND MESSAGE IDENTITY ------------
/** Composer and input delivery classify uploaded images consistently, including legacy descriptors without MIME types. */
export function isChatImageAttachment(attachment: ChatAttachment): boolean {
  return Boolean(attachment.mimeType?.startsWith('image/'))
    || /\.(gif|jpe?g|png|svg|webp)$/i.test(attachment.path || attachment.name || '');
}

/** Chat submissions and uploads use stable UUIDs, including browsers served over an insecure LAN origin where randomUUID is unavailable. */
export function createClientMessageId(): string {
  if (typeof crypto.randomUUID === 'function') return crypto.randomUUID();
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}
// ---------------------------

//----------------- PLUGIN LOCALIZATION ------------

/** Resolves the settings card text and workspace tab label from the same plugin translation. */
export function getLocalizedPluginText(
  plugin: Pick<Plugin, 'name' | 'displayName' | 'description'>,
  i18n: Pick<I18n, 'resolvedLanguage' | 'language' | 'getFixedT'>,
) {
  const { displayName, description } = plugin;
  const locale = i18n.resolvedLanguage ?? i18n.language;
  if (locale === 'en' || !Object.prototype.hasOwnProperty.call(PLUGIN_TRANSLATION_KEYS, plugin.name)) {
    return { name: displayName, description };
  }

  const translationKey = PLUGIN_TRANSLATION_KEYS[plugin.name as keyof typeof PLUGIN_TRANSLATION_KEYS];
  const t = i18n.getFixedT(locale, 'settings', `pluginSettings.${translationKey}`);
  return {
    name: t('name', { defaultValue: displayName, fallbackLng: false }),
    description: t('description', { defaultValue: description, fallbackLng: false }),
  };
}

//----------------- COMPOSER OPERATION ERRORS ------------

/** Composer observers surface failures and unresolved terminal receipts; an in-flight receipt alone is normal progress. */
export function hasSessionOperationError(operation: { status: string; error?: string; needsReconciliation?: boolean }, requestError?: string | null, fromSnapshot = false): boolean {
  if (operation.error || requestError || operation.status === 'failed' || operation.status === 'unknown') return true;
  return Boolean(fromSnapshot && operation.needsReconciliation && (operation.status === 'applied' || operation.status === 'completed' || operation.status === 'interrupted'));
}

// ---------------------------
//----------------- CHAT HISTORY VALIDATION ------------

/** Chat paging and realtime reconciliation use a finite timestamp, or null when absent. */
export function readNormalizedMessageTime(message: NormalizedMessage): number | null {
  const value = Date.parse(message.timestamp);
  return Number.isFinite(value) ? value : null;
}

/** Chat cursor paging verifies that an earlier page precedes the cached history boundary. */
export function olderPagePrecedesCachedHistory(
  olderMessages: NormalizedMessage[],
  cachedMessages: NormalizedMessage[],
): boolean {
  const olderNewest = olderMessages[olderMessages.length - 1];
  const cachedOldest = cachedMessages[0];
  if (!olderNewest || !cachedOldest) return true;

  const olderTime = readNormalizedMessageTime(olderNewest);
  const cachedTime = readNormalizedMessageTime(cachedOldest);
  return olderTime === null || cachedTime === null || olderTime <= cachedTime;
}

/** Chat history queries reject replies predating the currently published application revision. */
export function isOlderHistoryVersion(slot: { historyVersion?: number }, page: { historyVersion?: number }): boolean {
  return page.historyVersion !== undefined && slot.historyVersion !== undefined && page.historyVersion < slot.historyVersion;
}

//----------------- APPLICATION HISTORY REVISION FILTERING ------------
/** Drops provider events from discarded history while retaining local drafts with no source revision. */
export function retainHistoryRevisionMessages(messages: NormalizedMessage[], historyVersion: number | undefined): NormalizedMessage[] {
  if (historyVersion === undefined) return messages;
  return messages.filter((message) => message.historyVersion === undefined || message.historyVersion >= historyVersion);
}

// ---------------------------
//----------------- TEXT CHARACTER COUNTS ------------
/** Counts Unicode code points, including whitespace, without treating surrogate pairs as two characters. */
export function countTextCharacters(text: string): number {
  let count = 0;
  for (const _character of text) count++;
  return count;
}

// ---------------------------

//----------------- SESSION NOTIFICATION PREFERENCES ------------

/** Settings and notification delivery share default-off system channels and a default-expanded in-page tray. */
export const createDefaultNotificationPreferences = (): NotificationPreferencesState => ({
  channels: {
    inApp: false,
    browser: false,
    webPush: false,
    desktop: false,
    sound: true,
  },
  events: {
    actionRequired: true,
    stop: true,
    error: true,
  },
  inAppDurationSeconds: 10,
  autoExpand: true,
});

/** Hydrates older preference payloads without enabling missing delivery channels. */
export const normalizeNotificationPreferences = (
  preferences?: Partial<NotificationPreferencesState> | null,
): NotificationPreferencesState => {
  const defaults = createDefaultNotificationPreferences();
  const duration = preferences?.inAppDurationSeconds;

  return {
    channels: {
      inApp: preferences?.channels?.inApp ?? defaults.channels.inApp,
      browser: preferences?.channels?.browser ?? preferences?.channels?.webPush ?? false,
      webPush: preferences?.channels?.webPush ?? defaults.channels.webPush,
      desktop: preferences?.channels?.desktop ?? defaults.channels.desktop,
      sound: preferences?.channels?.sound ?? defaults.channels.sound,
    },
    events: {
      actionRequired: preferences?.events?.actionRequired ?? defaults.events.actionRequired,
      stop: preferences?.events?.stop ?? defaults.events.stop,
      error: preferences?.events?.error ?? defaults.events.error,
    },
    inAppDurationSeconds: duration !== undefined && [0, 5, 10, 30].includes(duration)
      ? duration
      : defaults.inAppDurationSeconds,
    autoExpand: typeof preferences?.autoExpand === 'boolean' ? preferences.autoExpand : true,
  };
};
