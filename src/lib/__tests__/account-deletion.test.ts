// Boss «حذف» (boss_soft_delete_user): the user is banned, the license revoked with a fixed reason. The app must say the
// account was deleted (not a raw English «User is banned», not a silent sign-out). Pure helpers, run with tsx.
import { getAuthErrorMessage } from '../auth-errors';
import {
  blockedAccountMessage, DELETED_ACCOUNT_MESSAGE, DELETED_ACCOUNT_REVOKE_REASON, DELETED_STORE_MESSAGE,
  isBannedAuthError, isDeletedRevokeReason,
} from '../account-deletion';

let passed = 0, failed = 0;
const ok = (n: string, c: boolean, extra = '') => { if (c) { passed++; console.log(`PASS ${n}`); } else { failed++; console.log(`FAIL ${n} ${extra}`); } };

ok('the reason written by boss_soft_delete_user is recognised', isDeletedRevokeReason('حذف (الحسابات المحذوفة)'));
ok('...and the constant is that exact text', DELETED_ACCOUNT_REVOKE_REASON === 'حذف (الحسابات المحذوفة)');
ok('another revoke reason is not a deletion', !isDeletedRevokeReason('مخالفة شروط الاستخدام') && !isDeletedRevokeReason(null));
ok('Supabase «User is banned» is a ban', isBannedAuthError('User is banned'));
ok('the code user_banned is a ban', isBannedAuthError('user_banned'));
ok('wrong password is not a ban', !isBannedAuthError('Invalid login credentials'));
const msg = getAuthErrorMessage(new Error('User is banned'), 'login');
ok('login error for a banned user is the Arabic «deleted» message, not the raw text', msg === DELETED_ACCOUNT_MESSAGE, msg);
ok('wrong password message unchanged', getAuthErrorMessage(new Error('Invalid login credentials')) === 'كلمة المرور غير صحيحة لهذا الحساب');
ok('open session: deleted account message', blockedAccountMessage('deleted') === DELETED_ACCOUNT_MESSAGE);
ok('open session: cashier of a deleted store', blockedAccountMessage('owner_deleted') === DELETED_STORE_MESSAGE);
ok('open session: plain revoke keeps the old message', blockedAccountMessage('revoked') === 'تم تعطيل هذا الحساب أو إلغاء ترخيصه، يرجى التواصل مع الإدارة');

console.log(`account-deletion: ${passed} passed, ${failed} failed`);
if (failed) process.exit(1);
