import { readFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import TOML from '@iarna/toml';

import { codexAppServer } from '@/modules/providers/list/codex/codex-app-server.client.js';
import type { IProviderModels } from '@/shared/interfaces.js';
import type {
  ProviderCurrentActiveModel,
  ProviderModelsDefinition,
} from '@/shared/types.js';
import {
  buildDefaultProviderCurrentActiveModel,
  readObjectRecord,
  readOptionalString,
} from '@/shared/utils.js';

/** Curated Codex catalog used only until native model discovery succeeds. */
export const CODEX_PREDEFINED_MODELS: ProviderModelsDefinition = {
  // Chats run the bundled `@openai/codex` CLI (or the user's own Codex when it
  // is newer), which takes model metadata from its own bundled catalog
  // (`codex debug models --bundled`), from a slug-prefix match against that
  // catalog, or (signed in to ChatGPT) from OpenAI's remote catalog; anything
  // else runs on fallback metadata. So every entry must be one of the bundled
  // catalog's exact slugs, which codex-models.test.ts checks.
  OPTIONS: [
    {
      value: 'gpt-6-astra',
      label: 'GPT-6 Astra',
      description: 'Our most capable model for complex, demanding work.',
      effort: {
        default: 'low',
        values: [
          { value: 'low' },
          { value: 'medium' },
          { value: 'high' },
          { value: 'xhigh' },
          { value: 'max' },
          { value: 'ultra' },
        ],
      },
    },
    {
      value: 'gpt-6.1-sol',
      label: 'GPT-6.1 Sol',
      description: 'Latest workhorse model for coding and everyday work.',
      effort: {
        default: 'low',
        values: [
          { value: 'low' },
          { value: 'medium' },
          { value: 'high' },
          { value: 'xhigh' },
          { value: 'max' },
          { value: 'ultra' },
        ],
      },
    },
    {
      value: 'gpt-6.1-terra',
      label: 'GPT-6.1 Terra',
      description: 'Balanced agentic coding model for everyday work.',
      effort: {
        default: 'low',
        values: [
          { value: 'low' },
          { value: 'medium' },
          { value: 'high' },
          { value: 'xhigh' },
          { value: 'max' },
          { value: 'ultra' },
        ],
      },
    },
    {
      value: 'gpt-6-sol',
      label: 'GPT-6 Sol',
      description: 'Workhorse model for coding and everyday work.',
      effort: {
        default: 'medium',
        values: [
          { value: 'low' },
          { value: 'medium' },
          { value: 'high' },
          { value: 'xhigh' },
          { value: 'max' },
          { value: 'ultra' },
        ],
      },
    },
    {
      value: 'gpt-6-luna',
      label: 'GPT-6 Luna',
      description: 'Fast and affordable model for easier tasks.',
      effort: {
        default: 'medium',
        values: [
          { value: 'low' },
          { value: 'medium' },
          { value: 'high' },
          { value: 'xhigh' },
          { value: 'max' },
        ],
      },
    },
    {
      value: 'gpt-5.6-sol',
      label: 'GPT-5.6 Sol',
      description: 'Latest frontier agentic coding model.',
      effort: {
        default: 'low',
        values: [
          { value: 'low' },
          { value: 'medium' },
          { value: 'high' },
          { value: 'xhigh' },
          { value: 'max' },
          { value: 'ultra' },
        ],
      },
    },
    {
      value: 'gpt-5.6-terra',
      label: 'GPT-5.6 Terra',
      description: 'Balanced agentic coding model for everyday work.',
      effort: {
        default: 'medium',
        values: [
          { value: 'low' },
          { value: 'medium' },
          { value: 'high' },
          { value: 'xhigh' },
          { value: 'max' },
          { value: 'ultra' },
        ],
      },
    },
    {
      value: 'gpt-5.6-luna',
      label: 'GPT-5.6 Luna',
      description: 'Fast and affordable agentic coding model.',
      effort: {
        default: 'medium',
        values: [
          { value: 'low' },
          { value: 'medium' },
          { value: 'high' },
          { value: 'xhigh' },
          { value: 'max' },
        ],
      },
    },
    {
      value: 'gpt-5.5',
      label: 'GPT-5.5',
      description: 'Frontier model for complex coding, research, and real-world work.',
      effort: {
        default: 'medium',
        values: [{ value: 'low' }, { value: 'medium' }, { value: 'high' }, { value: 'xhigh' }],
      },
    },
  ],
  DEFAULT: 'gpt-5.6-sol',
};

const CODEX_CONFIG_PATH = path.join(os.homedir(), '.codex', 'config.toml');
const CODEX_MODELS_CACHE_TTL_MS = 5 * 60_000;
const CODEX_MODELS_RETRY_MS = 30_000;

/** Provider registry model adapter: native catalog, last successful discovery, then curated fallback. */
export class CodexProviderModels implements IProviderModels {
  /** Retains the last complete native catalog across transient discovery failures. */
  private discoveredModels: ProviderModelsDefinition | null = null;
  /** Bounds native process launches while permitting short retries after failures. */
  private refreshAt = 0;
  /** Concurrent catalog consumers share one native discovery operation. */
  private pendingModels: Promise<ProviderModelsDefinition> | null = null;

  /** Registry uses native discovery; tests inject catalogs and a clock without network or user credentials. */
  constructor(
    private readonly readModels = () => codexAppServer.listModels(),
    private readonly now: () => number = Date.now,
  ) {}

  async getSupportedModels(refresh = false): Promise<ProviderModelsDefinition> {
    if (!refresh && this.now() < this.refreshAt) return this.discoveredModels ?? CODEX_PREDEFINED_MODELS;
    this.pendingModels ??= this.refreshModels().finally(() => { this.pendingModels = null; });
    return this.pendingModels;
  }

  private async refreshModels(): Promise<ProviderModelsDefinition> {
    try {
      const seen = new Set<string>();
      const models = (await this.readModels()).filter((model) => {
        if (model.hidden || !model.model?.trim() || seen.has(model.model)) return false;
        seen.add(model.model);
        return true;
      });
      if (models.length === 0) throw new Error('Codex returned no visible models.');
      this.discoveredModels = {
        OPTIONS: models.map((model) => ({
          value: model.model,
          label: model.displayName || model.model,
          description: model.description,
          serviceTiers: model.serviceTiers,
          defaultServiceTier: model.defaultServiceTier,
          ...(model.supportedReasoningEfforts.length > 0 ? {
            effort: {
              default: model.defaultReasoningEffort,
              values: model.supportedReasoningEfforts.map((effort) => ({
                value: effort.reasoningEffort,
                description: effort.description,
              })),
            },
          } : {}),
        })),
        DEFAULT: (models.find((model) => model.isDefault) ?? models[0]).model,
      };
      this.refreshAt = this.now() + CODEX_MODELS_CACHE_TTL_MS;
    } catch {
      // Failed or empty discovery must never overwrite a working dynamic catalog.
      this.refreshAt = this.now() + CODEX_MODELS_RETRY_MS;
    }
    return this.discoveredModels ?? CODEX_PREDEFINED_MODELS;
  }

  async getCurrentActiveModel(): Promise<ProviderCurrentActiveModel> {
    try {
      const raw = await readFile(CODEX_CONFIG_PATH, 'utf8');
      const parsed = readObjectRecord(TOML.parse(raw));
      const model = readOptionalString(parsed?.model);
      if (!model) {
        return buildDefaultProviderCurrentActiveModel(await this.getSupportedModels());
      }

      return {
        model,
      };
    } catch {
      return buildDefaultProviderCurrentActiveModel(await this.getSupportedModels());
    }
  }
}
