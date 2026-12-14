export type AdminPageState<T> =
  | { configurationError: true; session: null }
  | { configurationError: false; session: T | undefined };

export function resolveAdminPageState<T>(
  validateConfiguration: () => unknown,
  readSession: () => T | undefined,
): AdminPageState<T> {
  try {
    validateConfiguration();
    return { configurationError: false, session: readSession() };
  } catch {
    return { configurationError: true, session: null };
  }
}
