/**
 * Accounts moved to «الحسابات المحذوفة» by the Boss app (boss_soft_delete_user): the license is revoked with this exact
 * reason, every role of the store is deactivated and the users are banned from signing in. Data is kept for 30 days
 * (boss_deleted_retention_days), then purged for good. Shared by sign-in, the account check and the license check.
 */
export const DELETED_ACCOUNT_REVOKE_REASON = 'حذف (الحسابات المحذوفة)';
export const DELETED_ACCOUNT_RETENTION_DAYS = 30;

export const isDeletedRevokeReason = (reason: unknown): boolean =>
  typeof reason === 'string' && reason.trim() === DELETED_ACCOUNT_REVOKE_REASON;

/** Supabase Auth refuses a banned user with «User is banned» (code user_banned). */
export const isBannedAuthError = (message: unknown): boolean => {
  const lower = String(message || '').toLowerCase();
  return lower.includes('user_banned') || lower.includes('banned');
};

export const DELETED_ACCOUNT_MESSAGE =
  'تم إيقاف هذا الحساب أو حذفه من قبل الإدارة. للاستفسار أو الاستعادة تواصل مع الدعم.';
export const DELETED_STORE_MESSAGE =
  'تم حذف حساب المتجر من قبل الإدارة. للاستفسار أو الاستعادة تواصل مع الدعم.';
export const PURGED_ACCOUNT_MESSAGE = 'لم يعد هذا الحساب موجوداً (حُذف نهائياً). تواصل مع الدعم.';
const DISABLED_ACCOUNT_MESSAGE = 'تم تعطيل هذا الحساب أو إلغاء ترخيصه، يرجى التواصل مع الإدارة';

/** The message shown when an open session is closed because the account is blocked (reason from checkUserAccountStatus). */
export const blockedAccountMessage = (reason?: string): string =>
  reason === 'deleted' ? DELETED_ACCOUNT_MESSAGE : reason === 'owner_deleted' ? DELETED_STORE_MESSAGE : DISABLED_ACCOUNT_MESSAGE;
