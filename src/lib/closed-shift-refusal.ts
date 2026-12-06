// F-20 / D-29: a queued drawer operation refused because its shift closed before it synced is parked for the owner's manual
// reconciliation (the queue recognises "(F-20)" in the error) instead of being retried or moved to another drawer.
// Pure module (no imports) so the rule is testable on its own.

/** A refusal because the operation's shift is closed (text of the server messages of the drawer RPCs). */
export function isClosedShiftRefusal(message: string | undefined | null): boolean {
  return /الوردية[^\n]*مغلقة/.test(String(message || ''));
}

/** The error text the queue parks for reconciliation; other refusals keep their own text. */
export function tagClosedShiftRefusal(message: string): string {
  if (!isClosedShiftRefusal(message) || message.includes('(F-20)')) return message;
  return `${message} — يبقى معلقًا للمطابقة اليدوية من المالك (F-20)`;
}
