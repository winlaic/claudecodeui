import { createContext } from 'react';

import type { ComposerErrorReporter } from '@/shared/types';

/** Chat's composer error host and operation observers share one scoped error channel. */
export const ComposerErrorContext = createContext<ComposerErrorReporter | null>(null);
