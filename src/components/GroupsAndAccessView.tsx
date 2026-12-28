import React, { useState } from 'react';
import { Plus, Users } from 'lucide-react';
import { authFetch } from '../lib/firebase.ts';
import { formatEtb, type AppLanguage } from '../lib/ethiopian-calendar.ts';
import { t } from '../lib/i18n.ts';
import type { AppUser, CommunityGroup } from '../types/app.ts';

interface GroupsAndAccessViewProps {
  user: AppUser;
  groups: CommunityGroup[];
  lang: AppLanguage;
  onRefresh: () => Promise<void>;
}

export const GroupsAndAccessView: React.FC<GroupsAndAccessViewProps> = ({
  user,
  groups,
  lang,
  onRefresh,
}) => {
  const isAdmin = user.role === 'admin';
  const [groupName, setGroupName] = useState('');
  const [description, setDescription] = useState('');
  const [suggestedMonthlyEtb, setSuggestedMonthlyEtb] = useState('200');
  const [creatingGroup, setCreatingGroup] = useState(false);
  const [groupMessage, setGroupMessage] = useState<string | null>(null);
  const [groupError, setGroupError] = useState<string | null>(null);

  const handleCreateGroup = async (e: React.FormEvent) => {
    e.preventDefault();
    setGroupError(null);
    setGroupMessage(null);
    setCreatingGroup(true);
    try {
      const res = await authFetch('/api/groups', {
        method: 'POST',
        body: JSON.stringify({
          nameEn: groupName.trim(),
          nameAm: '',
          description,
          suggestedMonthlyEtb: Number(suggestedMonthlyEtb) || 0,
        }),
      });
      const data = (await res.json()) as { error?: string };
      if (!res.ok) {
        setGroupError(data.error ?? 'Could not create group.');
        return;
      }
      setGroupName('');
      setDescription('');
      setSuggestedMonthlyEtb('200');
      setGroupMessage(t(lang, 'saved'));
      await onRefresh();
    } catch {
      setGroupError('Network error while creating group.');
    } finally {
      setCreatingGroup(false);
    }
  };

  return (
    <div className="space-y-6">
      <section className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 dark:border-slate-800/80 pb-4">
          <div>
            <h2 className="text-lg font-bold text-slate-900 dark:text-slate-100">{t(lang, 'communityGroups')}</h2>
            <p className="mt-0.5 text-sm text-slate-500 dark:text-slate-400">
              {isAdmin
                ? lang === 'am'
                  ? 'ሁሉንም የደብሩ ቡድኖች ይፍጠሩና ያስተዳድሩ።'
                  : 'Create and oversee community groups across the parish.'
                : lang === 'am'
                  ? 'እርስዎ የሚመሯቸው ቡድኖች ብቻ እዚህ ይታያሉ።'
                  : 'Scoped strictly to the community groups assigned to you.'}
            </p>
          </div>
          <span className="font-mono text-xs font-medium text-slate-500 dark:text-slate-400 tabular-nums">
            {groups.length} {lang === 'am' ? 'ቡድኖች' : groups.length === 1 ? 'group' : 'groups'}
          </span>
        </div>

        {isAdmin && (
          <form
            onSubmit={handleCreateGroup}
            className="mt-5 grid grid-cols-1 gap-4 border-b border-slate-100 dark:border-slate-800/80 pb-6 md:grid-cols-2 lg:grid-cols-3"
          >
            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                {lang === 'am' ? 'የቡድን ስም (በአማርኛ ወይም በእንግሊዝኛ) *' : 'Group Name (Amharic or English) *'}
              </label>
              <input
                type="text"
                required
                value={groupName}
                onChange={(e) => setGroupName(e.target.value)}
                placeholder={lang === 'am' ? 'ለምሳሌ፦ የቅዱስ ገብርኤል ወጣቶች' : 'e.g. St. Gabriel Youth or የቅዱስ ገብርኤል ወጣቶች'}
                className="mt-1.5 min-h-[42px] w-full rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 px-3 text-sm text-slate-900 dark:text-slate-100 focus:border-[#166534] focus:outline-none"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                {t(lang, 'suggestedMonthly')}
              </label>
              <input
                type="number"
                min={0}
                value={suggestedMonthlyEtb}
                onChange={(e) => setSuggestedMonthlyEtb(e.target.value)}
                className="mt-1.5 min-h-[42px] w-full rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 px-3 font-mono text-sm tabular-nums text-slate-900 dark:text-slate-100 focus:border-[#166534] focus:outline-none"
              />
            </div>
            <div className="flex items-end">
              <button
                type="submit"
                disabled={creatingGroup}
                className="inline-flex min-h-[42px] w-full items-center justify-center gap-2 rounded-lg bg-[#166534] px-4 text-sm font-semibold text-white transition-colors hover:bg-[#14532D] disabled:opacity-60 cursor-pointer"
              >
                <Plus className="h-4 w-4" aria-hidden="true" />
                <span>{t(lang, 'addGroup')}</span>
              </button>
            </div>
            <div className="md:col-span-2 lg:col-span-3">
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                {t(lang, 'groupDescription')}
              </label>
              <input
                type="text"
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                placeholder={
                  lang === 'am'
                    ? 'ስለ ቡድኑ አጭር መግለጫ (አማራጭ)'
                    : 'Short description of the group (optional)'
                }
                className="mt-1.5 min-h-[42px] w-full rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 px-3 text-sm text-slate-900 dark:text-slate-100 focus:border-[#166534] focus:outline-none"
              />
            </div>
            {(groupError || groupMessage) && (
              <div className="md:col-span-2 lg:col-span-3 text-sm">
                {groupError && <span className="text-red-700 dark:text-red-300">{groupError}</span>}
                {groupMessage && <span className="text-[#166534] dark:text-emerald-400 font-medium">{groupMessage}</span>}
              </div>
            )}
          </form>
        )}

        <div className="mt-4 divide-y divide-slate-100 dark:divide-slate-800">
          {groups.length === 0 ? (
            <div className="py-10 text-center">
              <Users className="mx-auto h-8 w-8 text-slate-300" aria-hidden="true" />
              <p className="mt-2 text-sm text-slate-500 dark:text-slate-400">
                {isAdmin ? t(lang, 'noGroupsYet') : t(lang, 'noAssignedGroups')}
              </p>
            </div>
          ) : (
            groups.map((g) => (
              <div
                key={g.id}
                className="flex flex-col gap-1.5 py-4 sm:flex-row sm:items-center sm:justify-between"
              >
                <div>
                  <div className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                    {lang === 'am' && g.nameAm ? g.nameAm : g.nameEn}
                    {g.nameAm && g.nameAm.trim() !== g.nameEn.trim() && (
                      <span className="ml-2 text-xs font-normal text-slate-500 dark:text-slate-400">
                        · {lang === 'am' ? g.nameEn : g.nameAm}
                      </span>
                    )}
                  </div>
                  {g.description && <p className="text-xs text-slate-500 dark:text-slate-400">{g.description}</p>}
                </div>
                <div className="flex items-center gap-2 text-xs text-slate-600 dark:text-slate-400 font-mono tabular-nums">
                  <span>{formatEtb(g.suggestedMonthlyEtb, lang)}</span>
                  <span aria-hidden="true">·</span>
                  <span>{lang === 'am' ? 'በጎ ፈቃድ / ወር' : 'voluntary / mo'}</span>
                </div>
              </div>
            ))
          )}
        </div>
      </section>
    </div>
  );
};
