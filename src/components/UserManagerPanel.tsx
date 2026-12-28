import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  CheckCircle2,
  Search,
  Trash2,
  UserCheck,
  UserPlus,
  UserX,
  Users,
} from 'lucide-react';
import type { AppLanguage } from '../lib/ethiopian-calendar.ts';
import { authFetch } from '../lib/firebase.ts';
import { t } from '../lib/i18n.ts';
import { formatNameWithChristianName } from '../lib/member-name.ts';
import { matchesSmartSearch } from '../lib/smart-search.ts';
import type { AdminUserRow, AppUser, CommunityGroup, UserRole } from '../types/app.ts';

interface UserManagerPanelProps {
  user: AppUser;
  groups?: CommunityGroup[];
  lang: AppLanguage;
  onChanged?: () => Promise<void>;
}

interface DraftAccess {
  role: UserRole;
  phone: string;
  christianName: string;
  isActive: boolean;
}

type RoleFilter = 'all' | UserRole;

export const UserManagerPanel: React.FC<UserManagerPanelProps> = ({
  user,
  lang,
  onChanged,
}) => {
  const [teamUsers, setTeamUsers] = useState<AdminUserRow[]>([]);
  const [loadingUsers, setLoadingUsers] = useState(true);
  const [savingUserId, setSavingUserId] = useState<number | null>(null);
  const [confirmDeleteUserId, setConfirmDeleteUserId] = useState<number | null>(null);
  const [deletingUserId, setDeletingUserId] = useState<number | null>(null);
  const [draftRoles, setDraftRoles] = useState<Record<number, DraftAccess>>({});
  const [roleFilter, setRoleFilter] = useState<RoleFilter>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [accessNotice, setAccessNotice] = useState<{ type: 'ok' | 'err'; text: string } | null>(
    null,
  );

  // Create new user / assign Organizer form
  const [newName, setNewName] = useState('');
  const [newChristianName, setNewChristianName] = useState('');
  const [newPhone, setNewPhone] = useState('');
  const [newRole, setNewRole] = useState<'admin' | 'priest' | 'group_leader'>('group_leader');
  const [creating, setCreating] = useState(false);
  const [createNotice, setCreateNotice] = useState<{ type: 'ok' | 'err'; text: string } | null>(
    null,
  );

  const loadUsers = useCallback(async () => {
    setLoadingUsers(true);
    try {
      const usersRes = await authFetch('/api/admin/users');
      if (!usersRes.ok) {
        const data = (await usersRes.json().catch(() => ({}))) as { error?: string };
        setAccessNotice({
          type: 'err',
          text: data.error ?? (lang === 'am' ? 'ተጠቃሚዎችን መጫን አልተቻለም።' : 'Could not load users.'),
        });
        return;
      }
      const data = (await usersRes.json()) as { users: AdminUserRow[] };
      setTeamUsers(data.users);
      const nextDrafts: Record<number, DraftAccess> = {};
      for (const row of data.users) {
        nextDrafts[row.id] = {
          role: row.role,
          phone: row.phone ?? '',
          christianName: row.christianName ?? '',
          isActive: row.isActive,
        };
      }
      setDraftRoles(nextDrafts);
    } catch (err) {
      console.error('Failed to load admin users:', err);
      setAccessNotice({
        type: 'err',
        text: lang === 'am' ? 'የኔትወርክ ችግር ተከስቷል።' : 'Network error while loading users.',
      });
    } finally {
      setLoadingUsers(false);
    }
  }, [lang]);

  useEffect(() => {
    void loadUsers();
  }, [loadUsers]);

  const roleCounts = useMemo(() => {
    const counts: Record<RoleFilter, number> = {
      all: teamUsers.length,
      admin: 0,
      priest: 0,
      group_leader: 0,
      pending: 0,
    };
    for (const u of teamUsers) {
      counts[u.role] += 1;
    }
    return counts;
  }, [teamUsers]);

  const filteredUsers = useMemo(() => {
    return teamUsers.filter((row) => {
      if (roleFilter !== 'all' && row.role !== roleFilter) return false;
      if (!searchQuery.trim()) return true;
      const roleKeywords =
        row.role === 'admin'
          ? 'admin administrator አስተዳዳሪ'
          : row.role === 'priest'
            ? 'priest megabe aelaf መጋቤ አዕላፍ ቄስ'
            : row.role === 'group_leader'
              ? 'organizer leader group_leader አስተባባሪ'
              : 'pending በመጠባበቅ';
      return matchesSmartSearch(searchQuery, {
        texts: [row.christianName, row.displayName],
        phones: [row.phone],
        keywords: [
          roleKeywords,
          row.isActive ? 'active ንቁ' : 'deactivated inactive ታግዷል',
          row.hasTelegram ? 'telegram linked ቴሌግራም ተገናኝቷል' : 'unlinked',
        ],
      });
    });
  }, [teamUsers, roleFilter, searchQuery]);

  const handleCreateUser = async (e: React.FormEvent) => {
    e.preventDefault();
    setCreateNotice(null);

    const trimmedName = newName.trim();
    const trimmedChristianName = newChristianName.trim();
    const trimmedPhone = newPhone.trim();

    if (trimmedChristianName.length < 2) {
      setCreateNotice({
        type: 'err',
        text:
          lang === 'am'
            ? 'እባክዎ የክርስትና ስም ያስገቡ (ግዴታ ነው)።'
            : 'Please enter the Christian name / የክርስትና ስም (required).',
      });
      return;
    }
    if (trimmedName.length < 2) {
      setCreateNotice({
        type: 'err',
        text: lang === 'am' ? 'እባክዎ ሙሉ ስም ያስገቡ።' : 'Please enter the user’s full name.',
      });
      return;
    }
    if (!trimmedPhone) {
      setCreateNotice({
        type: 'err',
        text:
          lang === 'am'
            ? 'እባክዎ የሞባይል ስልክ ቁጥር ያስገቡ።'
            : 'Please enter a mobile phone number.',
      });
      return;
    }

    setCreating(true);
    try {
      const res = await authFetch('/api/admin/users', {
        method: 'POST',
        body: JSON.stringify({
          displayName: trimmedName,
          christianName: trimmedChristianName,
          phone: trimmedPhone,
          role: newRole,
          groupIds: [],
        }),
      });
      const data = (await res.json()) as { user?: AppUser; error?: string };
      if (!res.ok) {
        setCreateNotice({
          type: 'err',
          text: data.error ?? (lang === 'am' ? 'ተጠቃሚ መፍጠር አልተቻለም።' : 'Could not create user.'),
        });
        return;
      }

      setNewName('');
      setNewChristianName('');
      setNewPhone('');

      const okMsg = data.user?.hasTelegram
        ? lang === 'am'
          ? 'ተጠቃሚው ተፈጥሯል — Telegram ቀድሞ ስለተገናኘ ወዲያውኑ መግባት ይችላሉ።'
          : 'User created — Telegram is already linked, so they can sign in right away.'
        : lang === 'am'
          ? 'ተጠቃሚው ተፈጥሯል። በስልክ ለመግባት የደብሩን Telegram ቦት አንድ ጊዜ ከፍተው ስልካቸውን ያጋሩ።'
          : 'User created. They can sign in by phone after linking the Telegram bot once.';

      setCreateNotice({ type: 'ok', text: okMsg });
      await loadUsers();
      if (onChanged) await onChanged();
    } catch (err) {
      console.error('Create user failed:', err);
      setCreateNotice({
        type: 'err',
        text: lang === 'am' ? 'የኔትወርክ ችግር ተከስቷል።' : 'Network error while creating user.',
      });
    } finally {
      setCreating(false);
    }
  };

  const handleSaveUser = async (targetId: number, overrideActive?: boolean) => {
    const draft = draftRoles[targetId];
    if (!draft) return;
    setSavingUserId(targetId);
    setAccessNotice(null);
    const nextIsActive = overrideActive !== undefined ? overrideActive : draft.isActive;
    const trimmedChristian = draft.christianName.trim();
    const existingUser = teamUsers.find((u) => u.id === targetId);
    if (
      trimmedChristian.length === 1 ||
      (existingUser?.christianName?.trim() && trimmedChristian.length < 2)
    ) {
      setSavingUserId(null);
      setAccessNotice({
        type: 'err',
        text:
          lang === 'am'
            ? 'እባክዎ ትክክለኛ የክርስትና ስም ያስገቡ (ቢያንስ 2 ፊደላት)።'
            : 'Please enter a valid Christian name / የክርስትና ስም (at least 2 characters).',
      });
      return;
    }
    try {
      const res = await authFetch(`/api/admin/users/${targetId}/role`, {
        method: 'PATCH',
        body: JSON.stringify({
          role: draft.role,
          groupIds: [],
          phone: draft.phone.trim() === '' ? null : draft.phone.trim(),
          ...(trimmedChristian.length >= 2 ? { christianName: trimmedChristian } : {}),
          isActive: nextIsActive,
        }),
      });
      const data = (await res.json()) as { error?: string };
      if (!res.ok) {
        setAccessNotice({
          type: 'err',
          text: data.error ?? (lang === 'am' ? 'ለውጡን ማስቀመጥ አልተቻለም።' : 'Could not save user changes.'),
        });
        return;
      }
      setAccessNotice({ type: 'ok', text: t(lang, 'saved') });
      await loadUsers();
      if (onChanged) await onChanged();
    } catch (err) {
      console.error('Save user failed:', err);
      setAccessNotice({
        type: 'err',
        text: lang === 'am' ? 'የኔትወርክ ችግር ተከስቷል።' : 'Network error while updating user.',
      });
    } finally {
      setSavingUserId(null);
    }
  };

  const handleDeleteUser = async (targetId: number) => {
    setDeletingUserId(targetId);
    setAccessNotice(null);
    try {
      const res = await authFetch(`/api/admin/users/${targetId}`, {
        method: 'DELETE',
      });
      const data = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) {
        setAccessNotice({
          type: 'err',
          text:
            data.error ??
            (lang === 'am' ? 'ተጠቃሚውን መሰረዝ አልተቻለም።' : 'Could not delete user account.'),
        });
        return;
      }
      setConfirmDeleteUserId(null);
      setAccessNotice({
        type: 'ok',
        text: lang === 'am' ? 'ተጠቃሚው ተሰርዟል።' : 'User deleted.',
      });
      await loadUsers();
      if (onChanged) await onChanged();
    } catch (err) {
      console.error('Delete user failed:', err);
      setAccessNotice({
        type: 'err',
        text: lang === 'am' ? 'የኔትወርክ ችግር ተከስቷል።' : 'Network error while deleting user.',
      });
    } finally {
      setDeletingUserId(null);
    }
  };

  return (
    <section className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 dark:border-slate-800/80 pb-4">
        <div className="space-y-1">
          <div className="flex items-center gap-2">
            <Users className="h-5 w-5 text-[#166534] dark:text-emerald-400" aria-hidden="true" />
            <h2 className="text-lg font-bold text-slate-900 dark:text-slate-100">
              {lang === 'am' ? 'የተጠቃሚዎችና አስተባባሪዎች አስተዳደር' : 'Users & Organizers'}
            </h2>
          </div>
          <p className="text-xs text-slate-600 dark:text-slate-400">
            {lang === 'am'
              ? 'አዲስ ተጠቃሚ ይፍጠሩ ወይም ከማኅበሩ አባላት መካከል አስተባባሪ (Organizer) በመምረጥ ሚና ይመድቡ።'
              : 'Create staff accounts or promote any community member to Organizer (to assist with monthly contributions, events, and fundraising).'}
          </p>
        </div>
        <span className="font-mono text-xs font-semibold text-slate-600 dark:text-slate-400 tabular-nums">
          {teamUsers.length} {lang === 'am' ? 'ተጠቃሚዎች' : teamUsers.length === 1 ? 'user' : 'users'}
        </span>
      </div>

      {/* Create User / Assign Organizer Form */}
      <form
        onSubmit={handleCreateUser}
        className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-800/60 p-4 sm:p-5 space-y-4"
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2 text-sm font-bold text-slate-900 dark:text-slate-100">
            <UserPlus className="h-4 w-4 text-[#166534] dark:text-emerald-400" aria-hidden="true" />
            <span>
              {lang === 'am' ? 'አዲስ ተጠቃሚ ወይም አስተባባሪ ይመድቡ' : 'Add Staff User or Assign Organizer'}
            </span>
          </div>
        </div>

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <div>
            <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300">
              {lang === 'am' ? 'የክርስትና ስም *' : 'Christian Name / የክርስትና ስም *'}
            </label>
            <input
              type="text"
              required
              minLength={2}
              value={newChristianName}
              onChange={(e) => setNewChristianName(e.target.value)}
              placeholder={lang === 'am' ? 'ለምሳሌ፦ ወልደ ሚካኤል' : 'e.g. Wolde Mikael / ወልደ ሚካኤል'}
              className="mt-1 min-h-[42px] w-full rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 px-3 text-sm text-slate-900 dark:text-slate-100 focus:border-[#166534] focus:outline-none"
            />
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300">
              {lang === 'am' ? 'ሙሉ ስም *' : 'Full Name *'}
            </label>
            <input
              type="text"
              required
              minLength={2}
              value={newName}
              onChange={(e) => setNewName(e.target.value)}
              placeholder={lang === 'am' ? 'ለምሳሌ፦ ዲያቆን ዳዊት ተስፋዬ' : 'e.g. Dn. Dawit Tesfaye'}
              className="mt-1 min-h-[42px] w-full rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 px-3 text-sm text-slate-900 dark:text-slate-100 focus:border-[#166534] focus:outline-none"
            />
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300">
              {lang === 'am' ? 'ሚና ይምረጡ' : 'Role'}
            </label>
            <select
              value={newRole}
              onChange={(e) =>
                setNewRole(e.target.value as 'admin' | 'priest' | 'group_leader')
              }
              className="mt-1 min-h-[42px] w-full rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 px-3 text-sm font-medium text-slate-900 dark:text-slate-100 focus:border-[#166534] focus:outline-none"
            >
              <option value="group_leader">{t(lang, 'roleLeader')}</option>
              <option value="priest">{t(lang, 'rolePriest')}</option>
              <option value="admin">{t(lang, 'roleAdmin')}</option>
            </select>
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300">
              {lang === 'am' ? 'የሞባይል ስልክ ቁጥር' : 'Mobile Phone'}
            </label>
            <input
              type="tel"
              required
              value={newPhone}
              onChange={(e) => setNewPhone(e.target.value)}
              placeholder="0911223344"
              className="mt-1 min-h-[42px] w-full rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 px-3 font-mono text-sm text-slate-900 dark:text-slate-100 focus:border-[#166534] focus:outline-none"
            />
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
          <p className="text-xs text-slate-500 dark:text-slate-400">
            {lang === 'am'
              ? 'ተጠቃሚው በTelegram በተረጋገጠ የሞባይል ስልክ ቁጥሩ ይገባል።'
              : 'Staff sign in with their mobile phone number via Telegram.'}
          </p>
          <button
            type="submit"
            disabled={creating}
            className="inline-flex min-h-[42px] items-center gap-2 rounded-lg bg-[#166534] px-5 text-sm font-semibold text-white transition-colors hover:bg-[#14532D] disabled:opacity-60 cursor-pointer"
          >
            <UserPlus className="h-4 w-4" aria-hidden="true" />
            <span>
              {creating
                ? lang === 'am'
                  ? 'በመፍጠር ላይ...'
                  : 'Saving...'
                : lang === 'am'
                  ? 'ተጠቃሚ ፍጠር / መድብ'
                  : 'Add / Assign Role'}
            </span>
          </button>
        </div>

        {createNotice && (
          <p
            className={`text-sm font-medium ${
              createNotice.type === 'ok' ? 'text-[#166534] dark:text-emerald-400' : 'text-red-700 dark:text-red-300'
            }`}
          >
            {createNotice.text}
          </p>
        )}
      </form>

      {/* Filter & Search Bar */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex flex-wrap items-center gap-1.5">
          {(
            [
              { key: 'all', label: lang === 'am' ? 'ሁሉም' : 'All' },
              { key: 'admin', label: lang === 'am' ? 'አስተዳዳሪ' : 'Admin' },
              { key: 'priest', label: lang === 'am' ? 'መጋቤ አዕላፍ' : 'Priest' },
              { key: 'group_leader', label: lang === 'am' ? 'አስተባባሪ' : 'Organizer' },
              { key: 'pending', label: lang === 'am' ? 'በመጠባበቅ' : 'Pending' },
            ] as const
          ).map((tab) => {
            const active = roleFilter === tab.key;
            return (
              <button
                key={tab.key}
                type="button"
                onClick={() => setRoleFilter(tab.key)}
                className={`min-h-[36px] rounded-lg px-3 text-xs font-semibold transition-colors cursor-pointer ${
                  active
                    ? 'bg-[#166534] text-white'
                    : 'border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800/70'
                }`}
              >
                {tab.label} ({roleCounts[tab.key]})
              </button>
            );
          })}
        </div>

        <div className="relative w-full sm:w-72">
          <Search
            className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400 dark:text-slate-500"
            aria-hidden="true"
          />
          <input
            type="search"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder={
              lang === 'am'
                ? 'በአማርኛ/እንግሊዝኛ ስም፣ ስልክ፣ ሚና ወይም ሁኔታ ፈልግ...'
                : 'Search name (Am/En), phone, role, status...'
            }
            className="min-h-[38px] w-full rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 pl-9 pr-3 text-xs text-slate-900 dark:text-slate-100 focus:border-[#166534] focus:outline-none"
          />
        </div>
      </div>

      {accessNotice && (
        <p
          className={`text-sm font-medium ${
            accessNotice.type === 'ok' ? 'text-[#166534] dark:text-emerald-400' : 'text-red-700 dark:text-red-300'
          }`}
        >
          {accessNotice.text}
        </p>
      )}

      {/* Existing Users List */}
      {loadingUsers ? (
        <div className="space-y-3">
          <div className="h-14 rounded-lg bg-slate-100 dark:bg-slate-800 animate-pulse" />
          <div className="h-14 rounded-lg bg-slate-100 dark:bg-slate-800 animate-pulse" />
        </div>
      ) : filteredUsers.length === 0 ? (
        <div className="py-8 text-center text-sm text-slate-500 dark:text-slate-400">
          {lang === 'am' ? 'ተዛማጅ ተጠቃሚ አልተገኘም።' : 'No matching users found.'}
        </div>
      ) : (
        <div className="divide-y divide-slate-100 dark:divide-slate-800">
          {filteredUsers.map((row) => {
            const draft = draftRoles[row.id] ?? {
              role: row.role,
              phone: row.phone ?? '',
              christianName: row.christianName ?? '',
              isActive: row.isActive,
            };
            const isSelf = row.id === user.id;
            const isSaving = savingUserId === row.id;
            const displayLabel =
              formatNameWithChristianName(row.christianName, row.displayName) || row.phone;

            return (
              <div key={row.id} className="py-4">
                <div className="flex flex-col gap-3 xl:flex-row xl:items-center xl:justify-between">
                  <div className="min-w-0 space-y-0.5">
                    <div className="flex flex-wrap items-center gap-2 text-sm font-semibold text-slate-900 dark:text-slate-100">
                      <span className={!row.isActive ? 'line-through text-slate-400 dark:text-slate-500' : ''}>
                        {displayLabel}
                      </span>
                      {isSelf && (
                        <span className="text-xs font-normal text-slate-500 dark:text-slate-400">
                          · {lang === 'am' ? 'እርስዎ' : 'You'}
                        </span>
                      )}
                      {!row.isActive && (
                        <span className="text-xs font-semibold text-red-700 dark:text-red-300">
                          · {lang === 'am' ? 'ታግዷል' : 'Deactivated'}
                        </span>
                      )}
                      {row.hasTelegram && (
                        <span className="inline-flex items-center gap-1 text-xs font-medium text-[#166534] dark:text-emerald-400">
                          <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
                          <span>{lang === 'am' ? 'Telegram ተገናኝቷል' : 'Telegram linked'}</span>
                        </span>
                      )}
                    </div>
                    {row.phone && (
                      <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500 dark:text-slate-400 font-mono">
                        <span>{row.phone}</span>
                      </div>
                    )}
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    <input
                      type="text"
                      aria-label={`Christian name for ${row.displayName || row.phone}`}
                      value={draft.christianName}
                      onChange={(e) =>
                        setDraftRoles((prev) => ({
                          ...prev,
                          [row.id]: { ...draft, christianName: e.target.value },
                        }))
                      }
                      placeholder={lang === 'am' ? 'የክርስትና ስም' : 'Christian name'}
                      className="min-h-[38px] w-40 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 px-2.5 text-xs text-slate-900 dark:text-slate-100 focus:border-[#166534] focus:outline-none"
                    />

                    <input
                      type="tel"
                      aria-label={`Mobile phone for ${row.displayName || row.phone}`}
                      value={draft.phone}
                      onChange={(e) =>
                        setDraftRoles((prev) => ({
                          ...prev,
                          [row.id]: { ...draft, phone: e.target.value },
                        }))
                      }
                      placeholder={lang === 'am' ? 'ስልክ (09...)' : 'Phone (09...)'}
                      className="min-h-[38px] w-40 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 px-2.5 font-mono text-xs text-slate-900 dark:text-slate-100 focus:border-[#166534] focus:outline-none"
                    />

                    <select
                      aria-label={`Role for ${row.displayName || row.phone}`}
                      disabled={isSelf}
                      value={draft.role}
                      onChange={(e) =>
                        setDraftRoles((prev) => ({
                          ...prev,
                          [row.id]: { ...draft, role: e.target.value as UserRole },
                        }))
                      }
                      className="min-h-[38px] rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 px-2.5 text-xs font-medium text-slate-900 dark:text-slate-100 disabled:bg-slate-50 disabled:text-slate-500"
                    >
                      <option value="admin">{t(lang, 'roleAdmin')}</option>
                      <option value="priest">{t(lang, 'rolePriest')}</option>
                      <option value="group_leader">{t(lang, 'roleLeader')}</option>
                      <option value="pending">{t(lang, 'rolePending')}</option>
                    </select>

                    <button
                      type="button"
                      disabled={isSaving}
                      onClick={() => void handleSaveUser(row.id)}
                      className="min-h-[38px] rounded-lg bg-[#166534] px-3.5 text-xs font-semibold text-white transition-colors hover:bg-[#14532D] disabled:opacity-50 cursor-pointer"
                    >
                      {isSaving ? '...' : lang === 'am' ? 'አስቀምጥ' : 'Save'}
                    </button>

                    {!isSelf && (
                      <>
                        <button
                          type="button"
                          disabled={isSaving || deletingUserId === row.id}
                          onClick={() => void handleSaveUser(row.id, !row.isActive)}
                          title={
                            row.isActive
                              ? lang === 'am'
                                ? 'መለያውን አግድ'
                                : 'Deactivate account'
                              : lang === 'am'
                                ? 'መለያውን አንቃ'
                                : 'Activate account'
                          }
                          className={`inline-flex min-h-[38px] items-center gap-1 rounded-lg border px-3 text-xs font-semibold transition-colors disabled:opacity-50 cursor-pointer ${
                            row.isActive
                              ? 'border-amber-200 dark:border-amber-800/60 text-amber-800 dark:text-amber-300 hover:bg-amber-50'
                              : 'border-emerald-200 dark:border-emerald-800/60 text-[#166534] dark:text-emerald-400 hover:bg-emerald-50'
                          }`}
                        >
                          {row.isActive ? (
                            <>
                              <UserX className="h-3.5 w-3.5" aria-hidden="true" />
                              <span>{lang === 'am' ? 'አግድ' : 'Deactivate'}</span>
                            </>
                          ) : (
                            <>
                              <UserCheck className="h-3.5 w-3.5" aria-hidden="true" />
                              <span>{lang === 'am' ? 'አንቃ' : 'Activate'}</span>
                            </>
                          )}
                        </button>

                        {confirmDeleteUserId === row.id ? (
                          <div className="inline-flex items-center gap-1.5">
                            <button
                              type="button"
                              disabled={deletingUserId === row.id}
                              onClick={() => void handleDeleteUser(row.id)}
                              className="inline-flex min-h-[38px] items-center gap-1 rounded-lg bg-red-600 px-3 text-xs font-semibold text-white transition-colors hover:bg-red-700 disabled:opacity-50 cursor-pointer whitespace-nowrap"
                            >
                              <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                              <span>
                                {deletingUserId === row.id
                                  ? '...'
                                  : lang === 'am'
                                    ? 'ሰርዝ (አረጋግጥ)'
                                    : 'Confirm Delete'}
                              </span>
                            </button>
                            <button
                              type="button"
                              disabled={deletingUserId === row.id}
                              onClick={() => setConfirmDeleteUserId(null)}
                              className="min-h-[38px] rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 px-2.5 text-xs font-semibold text-slate-600 dark:text-slate-400 hover:bg-slate-50 dark:hover:bg-slate-800/70 cursor-pointer whitespace-nowrap"
                            >
                              {lang === 'am' ? 'ይቅር' : 'Cancel'}
                            </button>
                          </div>
                        ) : (
                          <button
                            type="button"
                            disabled={isSaving || deletingUserId === row.id}
                            onClick={() => setConfirmDeleteUserId(row.id)}
                            title={lang === 'am' ? 'ተጠቃሚውን ሰርዝ' : 'Delete user'}
                            aria-label={`${lang === 'am' ? 'ተጠቃሚውን ሰርዝ' : 'Delete user'} ${row.displayName || row.phone || ''}`}
                            className="inline-flex min-h-[38px] items-center gap-1 rounded-lg border border-red-200 dark:border-red-800/60 bg-white dark:bg-slate-900 px-3 text-xs font-semibold text-red-700 dark:text-red-300 transition-colors hover:bg-red-50 disabled:opacity-50 cursor-pointer whitespace-nowrap"
                          >
                            <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                            <span>{lang === 'am' ? 'ሰርዝ' : 'Delete'}</span>
                          </button>
                        )}
                      </>
                    )}
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
};
