/**
 * Whether an answer's status says that nothing answered for Tabster: a reverse
 * proxy sends 502, 503 or 504 itself while the server behind it is stopped.
 * Tabster sends none of them but from /healthz.
 */
export const unreachable = (status: number): boolean => status >= 502 && status <= 504;
