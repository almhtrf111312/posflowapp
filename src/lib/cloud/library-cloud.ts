import { supabase } from '@/integrations/supabase/client';
import type { Database } from '@/integrations/supabase/types';
const sb = supabase;
import { getCurrentUserId } from '../supabase-store';
import { isLocalDataMode, raceNetwork, NETWORK_TIMED_OUT } from '@/hooks/use-network-status';
import { addToQueue, getPendingOperations } from '../sync-queue';
import { toLocalDateString } from '../date-utils';

// ---- Offline / weak network (owner 2026-12-06): the last members list is kept on the device, and members added without
// a connection wait in the queue ('library_member_create', client id, replay upserts by id).
const MEMBERS_CACHE_KEY = 'posflow_library_members_cache_v1';
const readMembersCache = (): LibraryMember[] => {
  try { const r = localStorage.getItem(MEMBERS_CACHE_KEY); return r ? (JSON.parse(r) as LibraryMember[]) : []; } catch { return []; }
};
const writeMembersCache = (list: LibraryMember[]) => { try { localStorage.setItem(MEMBERS_CACHE_KEY, JSON.stringify(list)); } catch { /* ignore */ } };
function withPendingMembers(list: LibraryMember[]): LibraryMember[] {
  try {
    const ids = new Set(list.map(m => m.id));
    const extra: LibraryMember[] = [];
    for (const op of getPendingOperations()) {
      if (op.type !== 'library_member_create' || !op.data?.id || ids.has(String(op.data.id))) continue;
      ids.add(String(op.data.id));
      const d = op.data as Record<string, string | null>;
      extra.push({ id: String(d.id), name: String(d.name || ''), phone: d.phone || '', email: d.email || '', registrationDate: '',
        membershipStatus: (d.membership_status as LibraryMember['membershipStatus']) || 'active', lateFees: 0, notes: d.notes || '', createdAt: op.timestamp });
    }
    return extra.length ? [...extra, ...list] : list;
  } catch { return list; }
}

export interface LibraryMember {
  id: string;
  name: string;
  phone: string;
  email: string;
  registrationDate: string;
  membershipStatus: 'active' | 'suspended';
  lateFees: number;
  notes: string;
  createdAt: string;
  // Computed
  activeLoans?: number;
}

export interface BookLoan {
  id: string;
  productId: string;
  memberId: string;
  loanDate: string;
  dueDate: string;
  returnDate: string | null;
  status: 'active' | 'returned' | 'overdue' | 'lost';
  lateFee: number;
  notes: string;
  createdAt: string;
  // Joined
  memberName?: string;
  bookName?: string;
}

// ========== Library Members ==========

export const loadMembersCloud = async (): Promise<LibraryMember[]> => {
  const userId = getCurrentUserId();
  if (!userId) return [];
  if (isLocalDataMode()) return withPendingMembers(readMembersCache());

  const res = await raceNetwork(sb
    .from('library_members')
    .select('*')
    .eq('user_id', userId)
    .order('created_at', { ascending: false }), 6000);
  if (res === NETWORK_TIMED_OUT) return withPendingMembers(readMembersCache());
  const { data, error } = res;

  if (error) {
    console.error('Failed to load members:', error);
    return withPendingMembers(readMembersCache());
  }

  type MemberRow = {
    id: string;
    name: string;
    phone?: string | null;
    email?: string | null;
    registration_date?: string | null;
    membership_status?: 'active' | 'suspended' | null;
    late_fees?: number | null;
    notes?: string | null;
    created_at: string;
  };
  const list: LibraryMember[] = ((data as MemberRow[]) || []).map(m => ({
    id: m.id,
    name: m.name,
    phone: m.phone || '',
    email: m.email || '',
    registrationDate: m.registration_date || '',
    membershipStatus: m.membership_status || 'active',
    lateFees: m.late_fees || 0,
    notes: m.notes || '',
    createdAt: m.created_at,
  }));
  writeMembersCache(list);
  return withPendingMembers(list);
};

export const addMemberCloud = async (member: Partial<LibraryMember>): Promise<LibraryMember | null> => {
  const userId = getCurrentUserId();
  if (!userId) return null;

  // Client id: the online insert and the queued replay use the same id, so a late insert never makes two members.
  const row = {
    id: crypto.randomUUID(),
    user_id: userId,
    name: member.name || '',
    phone: member.phone || null,
    email: member.email || null,
    membership_status: member.membershipStatus || 'active',
    notes: member.notes || null,
  };
  const saveOnDevice = (): LibraryMember => {
    addToQueue('library_member_create', row as unknown as Record<string, unknown>, 10);
    return { id: row.id, name: row.name, phone: row.phone || '', email: row.email || '', registrationDate: '',
      membershipStatus: row.membership_status as LibraryMember['membershipStatus'], lateFees: 0, notes: row.notes || '', createdAt: new Date().toISOString() };
  };
  if (isLocalDataMode()) return saveOnDevice();

  const res = await raceNetwork(sb
    .from('library_members')
    .insert(row as never)
    .select()
    .single(), 8000);
  if (res === NETWORK_TIMED_OUT) return saveOnDevice();
  const { data, error } = res;

  if (error) {
    console.error('Failed to add member:', error);
    return null;
  }

  return {
    id: data.id,
    name: data.name,
    phone: data.phone || '',
    email: data.email || '',
    registrationDate: data.registration_date || '',
    membershipStatus: data.membership_status as LibraryMember['membershipStatus'],
    lateFees: data.late_fees || 0,
    notes: data.notes || '',
    createdAt: data.created_at,
  };
};

export const updateMemberCloud = async (id: string, updates: Partial<LibraryMember>): Promise<boolean> => {
  const updateData: Record<string, unknown> = {};
  if (updates.name !== undefined) updateData.name = updates.name;
  if (updates.phone !== undefined) updateData.phone = updates.phone || null;
  if (updates.email !== undefined) updateData.email = updates.email || null;
  if (updates.membershipStatus !== undefined) updateData.membership_status = updates.membershipStatus;
  if (updates.lateFees !== undefined) updateData.late_fees = updates.lateFees;
  if (updates.notes !== undefined) updateData.notes = updates.notes || null;

  const { error } = await sb
    .from('library_members')
    .update(updateData as unknown as Database['public']['Tables']['library_members']['Update'])
    .eq('id', id);

  if (error) {
    console.error('Failed to update member:', error);
    return false;
  }
  return true;
};

export const deleteMemberCloud = async (id: string): Promise<boolean> => {
  const { error } = await sb
    .from('library_members')
    .delete()
    .eq('id', id);

  if (error) {
    console.error('Failed to delete member:', error);
    return false;
  }
  return true;
};

// ========== Book Loans ==========

export const loadLoansCloud = async (): Promise<BookLoan[]> => {
  const userId = getCurrentUserId();
  if (!userId) return [];

  const { data, error } = await sb
    .from('book_loans')
    .select('*, library_members(name), products(name)')
    .eq('user_id', userId)
    .order('created_at', { ascending: false });

  if (error) {
    console.error('Failed to load loans:', error);
    return [];
  }

  type LoanRow = {
    id: string;
    product_id: string;
    member_id: string;
    loan_date: string;
    due_date: string;
    return_date: string | null;
    status?: 'active' | 'returned' | 'overdue' | 'lost' | null;
    late_fee?: number | null;
    notes?: string | null;
    created_at: string;
    library_members?: { name?: string | null } | null;
    products?: { name?: string | null } | null;
  };
  return ((data as LoanRow[]) || []).map(l => ({
    id: l.id,
    productId: l.product_id,
    memberId: l.member_id,
    loanDate: l.loan_date,
    dueDate: l.due_date,
    returnDate: l.return_date,
    status: l.status || 'active',
    lateFee: l.late_fee || 0,
    notes: l.notes || '',
    createdAt: l.created_at,
    memberName: l.library_members?.name || '',
    bookName: l.products?.name || '',
  }));

};

export const addLoanCloud = async (loan: {
  productId: string;
  memberId: string;
  dueDate: string;
  notes?: string;
}): Promise<BookLoan | null> => {
  const userId = getCurrentUserId();
  if (!userId) return null;

  const { data, error } = await sb
    .from('book_loans')
    .insert({
      user_id: userId,
      product_id: loan.productId,
      member_id: loan.memberId,
      due_date: loan.dueDate,
      notes: loan.notes || null,
    })
    .select('*, library_members(name), products(name)')
    .single();

  if (error) {
    console.error('Failed to add loan:', error);
    return null;
  }

  // Deduct 1 from product stock
  try {
    await supabase.rpc('deduct_product_quantity', {
      _product_id: loan.productId,
      _amount: 1,
    });
    console.log('[Library] Deducted 1 from product stock for loan');
  } catch (e) {
    console.error('[Library] Failed to deduct stock:', e);
  }

  return {
    id: data.id,
    productId: data.product_id,
    memberId: data.member_id,
    loanDate: data.loan_date,
    dueDate: data.due_date,
    returnDate: data.return_date,
    status: data.status as BookLoan['status'],
    lateFee: data.late_fee || 0,
    notes: data.notes || '',
    createdAt: data.created_at,
    memberName: data.library_members?.name || '',
    bookName: data.products?.name || '',
  };
};

export const returnLoanCloud = async (id: string, lateFee: number = 0): Promise<boolean> => {
  // First get the loan to know the product_id
  const { data: loanData } = await sb
    .from('book_loans')
    .select('product_id')
    .eq('id', id)
    .single();

  const { error } = await sb
    .from('book_loans')
    .update({
      status: 'returned',
      return_date: toLocalDateString(new Date()),
      late_fee: lateFee,
    })
    .eq('id', id);

  if (error) {
    console.error('Failed to return loan:', error);
    return false;
  }

  // Add 1 back to product stock
  if (loanData?.product_id) {
    try {
      await supabase.rpc('add_product_quantity', {
        _product_id: loanData.product_id,
        _amount: 1,
      });
      console.log('[Library] Added 1 back to product stock on return');
    } catch (e) {
      console.error('[Library] Failed to add stock back:', e);
    }
  }

  return true;
};

export const markLoanLostCloud = async (id: string): Promise<boolean> => {
  const { error } = await sb
    .from('book_loans')
    .update({ status: 'lost' })
    .eq('id', id);

  if (error) {
    console.error('Failed to mark loan as lost:', error);
    return false;
  }
  return true;
};

export const deleteLoanCloud = async (id: string): Promise<boolean> => {
  const { error } = await sb
    .from('book_loans')
    .delete()
    .eq('id', id);

  if (error) {
    console.error('Failed to delete loan:', error);
    return false;
  }
  return true;
};
