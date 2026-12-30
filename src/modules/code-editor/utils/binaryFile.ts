import { isKnownBinaryFile } from '@/protocol/fileContent';

/** Editor loading shares its immediate extension guard with backend inspection. */
export const isBinaryFile = isKnownBinaryFile;
