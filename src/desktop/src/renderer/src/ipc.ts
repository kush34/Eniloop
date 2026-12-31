import type { Result } from '../../shared/types';

export type Run = <T>(promise: Promise<Result<T>>) => Promise<T | undefined>;
