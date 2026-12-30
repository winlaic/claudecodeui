import type { ProviderSessionSettings } from '@/shared/index.js';
import { AppError } from '@/shared/index.js';

/** Codex runtime validates composer choices that can be made before a native thread exists. */
export function readCodexComposerSettings(value: unknown): Pick<ProviderSessionSettings, 'approvalPolicy' | 'approvalsReviewer' | 'mode' | 'serviceTier'> | undefined {
  if (value === undefined) return undefined;
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new AppError('Invalid native composer settings.', { code: 'INVALID_SETTINGS', statusCode: 400 });
  const settings = value as Record<string, unknown>;
  if (Object.keys(settings).some((key) => !['approvalPolicy', 'approvalsReviewer', 'mode', 'serviceTier'].includes(key))) throw new AppError('Unsupported native composer setting.', { code: 'INVALID_SETTINGS', statusCode: 400 });
  if (settings.approvalsReviewer !== undefined && !['user', 'auto_review', 'guardian_subagent'].includes(String(settings.approvalsReviewer))) throw new AppError('Invalid approvals reviewer.', { code: 'INVALID_REVIEWER', statusCode: 400 });
  if (settings.approvalPolicy !== undefined && (typeof settings.approvalPolicy !== 'string' || !['on-request', 'untrusted', 'never'].includes(settings.approvalPolicy))) throw new AppError('Invalid approval policy.', { code: 'INVALID_POLICY', statusCode: 400 });
  if (settings.mode !== undefined && (typeof settings.mode !== 'string' || !['default', 'plan'].includes(settings.mode))) throw new AppError('Invalid conversation mode.', { code: 'INVALID_MODE', statusCode: 400 });
  if (settings.serviceTier !== undefined && settings.serviceTier !== null && (typeof settings.serviceTier !== 'string' || settings.serviceTier.length > 160)) throw new AppError('Invalid service tier.', { code: 'INVALID_SETTINGS', statusCode: 400 });
  return settings as Pick<ProviderSessionSettings, 'approvalPolicy' | 'approvalsReviewer' | 'mode' | 'serviceTier'>;
}
