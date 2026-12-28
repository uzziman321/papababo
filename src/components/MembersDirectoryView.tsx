import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Download,
  Edit3,
  Phone,
  Plus,
  Search,
  StickyNote,
  Trash2,
  Upload,
  Users,
  X,
} from 'lucide-react';
import { readSheet } from 'read-excel-file/browser';
import writeXlsxFile from 'write-excel-file/browser';
import {
  formatParishDate,
  type AppLanguage,
  type CalendarType,
} from '../lib/ethiopian-calendar.ts';
import { authFetch } from '../lib/firebase.ts';
import { t } from '../lib/i18n.ts';
import { formatNameWithChristianName } from '../lib/member-name.ts';
import { matchesSmartSearch } from '../lib/smart-search.ts';
import type { CommunityGroup, MemberCallNoteItem, MemberRow } from '../types/app.ts';

interface MembersDirectoryViewProps {
  groups: CommunityGroup[];
  lang: AppLanguage;
  calendar: CalendarType;
}

interface MemberFormState {
  id: number | null;
  fullName: string;
  christianName: string;
  originalDisplayName: string;
  originalFullName: string;
  originalFullNameAm: string;
  phone: string;
  groupId: string;
  telegramChatId: string;
  telegramUsername: string;
  consultationFrequencyDays: string;
  isCommunicant: boolean;
  contributionOptOut: boolean;
}

const EMPTY_FORM: MemberFormState = {
  id: null,
  fullName: '',
  christianName: '',
  originalDisplayName: '',
  originalFullName: '',
  originalFullNameAm: '',
  phone: '',
  groupId: '',
  telegramChatId: '',
  telegramUsername: '',
  consultationFrequencyDays: '30',
  isCommunicant: false,
  contributionOptOut: false,
};

function parseCsvRows(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let inQuotes = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (inQuotes) {
      if (ch === '"' && text[i + 1] === '"') {
        cell += '"';
        i++;
      } else if (ch === '"') {
        inQuotes = false;
      } else {
        cell += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',') {
      row.push(cell.trim());
      cell = '';
    } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && text[i + 1] === '\n') i++;
      row.push(cell.trim());
      if (row.some((v) => v.length > 0)) rows.push(row);
      row = [];
      cell = '';
    } else {
      cell += ch;
    }
  }
  row.push(cell.trim());
  if (row.some((v) => v.length > 0)) rows.push(row);
  return rows;
}

export const MembersDirectoryView: React.FC<MembersDirectoryViewProps> = ({
  lang,
  calendar,
}) => {
  const [membersList, setMembersList] = useState<MemberRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const [search, setSearch] = useState('');
  const [communionFilter, setCommunionFilter] = useState<'all' | 'communicant' | 'non_communicant'>('all');
  const [togglingCommunionId, setTogglingCommunionId] = useState<number | null>(null);

  const [showForm, setShowForm] = useState(false);
  const [form, setForm] = useState<MemberFormState>(EMPTY_FORM);
  const [saving, setSaving] = useState(false);

  const [importing, setImporting] = useState(false);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [expandedNotesId, setExpandedNotesId] = useState<number | null>(null);
  const [notesByMember, setNotesByMember] = useState<Record<number, MemberCallNoteItem[]>>({});
  const [loadingNotesId, setLoadingNotesId] = useState<number | null>(null);
  const [confirmingDeleteId, setConfirmingDeleteId] = useState<number | null>(null);
  const [deletingId, setDeletingId] = useState<number | null>(null);

  const handleToggleNotes = async (memberId: number) => {
    if (expandedNotesId === memberId) {
      setExpandedNotesId(null);
      return;
    }
    setExpandedNotesId(memberId);
    setLoadingNotesId(memberId);
    try {
      const res = await authFetch(`/api/members/${memberId}/notes`);
      const data = (await res.json()) as { notes?: MemberCallNoteItem[] };
      if (res.ok) {
        setNotesByMember((prev) => ({ ...prev, [memberId]: data.notes ?? [] }));
      }
    } finally {
      setLoadingNotesId(null);
    }
  };

  const loadMembers = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await authFetch('/api/members');
      const data = (await res.json()) as { members?: MemberRow[]; error?: string };
      if (!res.ok) {
        setError(data.error ?? 'Could not load members.');
        return;
      }
      setMembersList(data.members ?? []);
    } catch {
      setError('Network error while loading members.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadMembers();
  }, [loadMembers]);

  const openCreateForm = () => {
    setForm({
      ...EMPTY_FORM,
    });
    setShowForm(true);
    setNotice(null);
    setError(null);
  };

  const openEditForm = (m: MemberRow) => {
    const initialDisplay = lang === 'am' && m.fullNameAm ? m.fullNameAm : m.fullName;
    setForm({
      id: m.id,
      fullName: initialDisplay,
      christianName: m.christianName ?? '',
      originalDisplayName: initialDisplay,
      originalFullName: m.fullName,
      originalFullNameAm: m.fullNameAm,
      phone: m.phone,
      groupId: m.groupId ? String(m.groupId) : '',
      telegramChatId: m.telegramChatId ?? '',
      telegramUsername: m.telegramUsername ?? '',
      consultationFrequencyDays: String(m.consultationFrequencyDays),
      isCommunicant: m.isCommunicant,
      contributionOptOut: m.contributionOptOut,
    });
    setShowForm(true);
    setNotice(null);
    setError(null);
  };

  const handleSubmitMember = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setError(null);
    setNotice(null);

    const trimmedName = form.fullName.trim();
    const trimmedChristianName = form.christianName.trim();
    const existingMember = form.id ? membersList.find((m) => m.id === form.id) : null;
    if (
      (!form.id && trimmedChristianName.length < 2) ||
      (form.id && trimmedChristianName.length === 1) ||
      (existingMember?.christianName?.trim() && trimmedChristianName.length < 2)
    ) {
      setSaving(false);
      setError(
        lang === 'am'
          ? 'እባክዎ ትክክለኛ የክርስትና ስም ያስገቡ (ቢያንስ 2 ፊደላት፣ ግዴታ ነው)።'
          : 'Please enter a valid Christian name / የክርስትና ስም (at least 2 characters, required).',
      );
      return;
    }
    const keepLegacyBilingual =
      form.id !== null &&
      trimmedName === form.originalDisplayName.trim() &&
      form.originalFullNameAm.trim().length > 0;

    const payload = {
      fullName: keepLegacyBilingual ? form.originalFullName : trimmedName,
      fullNameAm: keepLegacyBilingual ? form.originalFullNameAm : '',
      ...(trimmedChristianName.length >= 2 || !form.id
        ? { christianName: trimmedChristianName }
        : {}),
      phone: form.phone,
      groupId: form.groupId ? Number(form.groupId) : null,
      telegramChatId: form.telegramChatId.trim() || null,
      telegramUsername: form.telegramUsername.trim() || null,
      consultationFrequencyDays: Number(form.consultationFrequencyDays) || 30,
      isUrgent: false,
      isCommunicant: form.isCommunicant,
      contributionOptOut: form.contributionOptOut,
    };

    try {
      const url = form.id ? `/api/members/${form.id}` : '/api/members';
      const method = form.id ? 'PATCH' : 'POST';
      const res = await authFetch(url, {
        method,
        body: JSON.stringify(payload),
      });
      const data = (await res.json()) as { error?: string };
      if (!res.ok) {
        setError(data.error ?? 'Could not save member.');
        return;
      }
      setShowForm(false);
      setForm(EMPTY_FORM);
      setNotice(t(lang, 'saved'));
      await loadMembers();
    } catch {
      setError('Network error while saving member.');
    } finally {
      setSaving(false);
    }
  };

  const handleDeleteMember = async (m: MemberRow) => {
    setDeletingId(m.id);
    setError(null);
    setNotice(null);
    try {
      const res = await authFetch(`/api/members/${m.id}`, {
        method: 'DELETE',
      });
      const data = (await res.json()) as { error?: string };
      if (res.ok) {
        setConfirmingDeleteId(null);
        const displayName = lang === 'am' && m.fullNameAm ? m.fullNameAm : m.fullName;
        setNotice(
          lang === 'am'
            ? `${displayName} ከአባላት ዝርዝር ተሰርዟል።`
            : `${displayName} has been permanently deleted.`,
        );
        await loadMembers();
      } else {
        setError(data.error ?? (lang === 'am' ? 'አባሉን መሰረዝ አልተቻለም።' : 'Could not delete member.'));
      }
    } catch {
      setError('Network error while deleting member.');
    } finally {
      setDeletingId(null);
    }
  };

  const handleToggleCommunion = async (m: MemberRow) => {
    const nextValue = !m.isCommunicant;
    setTogglingCommunionId(m.id);
    setError(null);
    setNotice(null);
    try {
      const res = await authFetch(`/api/members/${m.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ isCommunicant: nextValue }),
      });
      if (!res.ok) {
        setError(lang === 'am' ? 'ሁኔታውን መቀየር አልተቻለም።' : 'Could not update communion status.');
        return;
      }
      setMembersList((prev) =>
        prev.map((row) => (row.id === m.id ? { ...row, isCommunicant: nextValue } : row)),
      );
      const displayName = lang === 'am' && m.fullNameAm ? m.fullNameAm : m.fullName;
      setNotice(
        lang === 'am'
          ? `${displayName} — «${nextValue ? 'የቆረቡ' : 'ያልቆረቡ'}» ተብለው ተመዝግበዋል።`
          : `${displayName} marked as ${nextValue ? 'Communicant' : 'Not Yet Communicant'}.`,
      );
    } catch {
      setError('Network error while updating communion status.');
    } finally {
      setTogglingCommunionId(null);
    }
  };

  const handleDownloadMembers = async () => {
    const rowsToExport = filtered;
    if (rowsToExport.length === 0) {
      setError(
        lang === 'am'
          ? 'ለማውረድ የተዘጋጀ አባል የለም።'
          : 'There are no members to download.',
      );
      return;
    }

    setError(null);
    setNotice(null);

    try {
      const headers =
        lang === 'am'
          ? [
              'የክርስትና ስም',
              'ሙሉ ስም',
              'የአማርኛ ስም',
              'ስልክ',
              'ቡድን',
              'የቅዱስ ቁርባን ሁኔታ',
              'የጥሪ ድግግሞሽ (ቀናት)',
              'Telegram ሁኔታ',
              'የመጨረሻ ጥሪ',
            ]
          : [
              'Christian Name',
              'Full Name',
              'Amharic Name',
              'Phone',
              'Group',
              'Communion Status',
              'Frequency Days',
              'Telegram Linked',
              'Last Consultation',
            ];

      const safeText = (val: string | null | undefined) => {
        const s = (val ?? '').trim();
        return s.length > 0 && /^[=+\-@\t\r]/.test(s) && !/^\+\d/.test(s) ? `'${s}` : s;
      };

      const data = [
        headers.map((h) => ({ value: h, fontWeight: 'bold' as const })),
        ...rowsToExport.map((m) => [
          { type: String, value: safeText(m.christianName) },
          { type: String, value: safeText(m.fullName) },
          { type: String, value: safeText(m.fullNameAm) },
          { type: String, value: safeText(m.phone) },
          {
            type: String,
            value: safeText(
              lang === 'am' ? m.groupNameAm || m.groupNameEn : m.groupNameEn || m.groupNameAm,
            ),
          },
          {
            type: String,
            value: m.isCommunicant
              ? lang === 'am'
                ? 'የቆረቡ'
                : 'Yes'
              : lang === 'am'
                ? 'ያልቆረቡ'
                : 'No',
          },
          { type: Number, value: m.consultationFrequencyDays },
          {
            type: String,
            value: m.telegramChatId
              ? lang === 'am'
                ? 'ተገናኝቷል'
                : 'Yes'
              : lang === 'am'
                ? 'አልተገናኘም'
                : 'No',
          },
          {
            type: String,
            value: m.lastConsultationAt
              ? formatParishDate(new Date(m.lastConsultationAt), calendar, lang, false)
              : lang === 'am'
                ? 'ገና'
                : 'Never',
          },
        ]),
      ];

      await writeXlsxFile(data, { sheet: 'Members' }).toFile('parish-members-list.xlsx');
      setNotice(
        lang === 'am'
          ? `${rowsToExport.length} አባላት በExcel ፋይል ወርደዋል።`
          : `Downloaded ${rowsToExport.length} member${rowsToExport.length === 1 ? '' : 's'} to Excel.`,
      );
    } catch {
      setError(
        lang === 'am'
          ? 'የአባላት ዝርዝሩን በExcel ማውረድ አልተቻለም።'
          : 'Could not export the members list to Excel.',
      );
    }
  };

  const handleExcelFileSelected = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setImporting(true);
    setError(null);
    setNotice(null);

    try {
      let tableRows: string[][];
      if (file.name.toLowerCase().endsWith('.csv')) {
        const text = await file.text();
        tableRows = parseCsvRows(text);
      } else {
        const excelRows = await readSheet(file);
        tableRows = excelRows.map((row) =>
          row.map((cell) => (cell === null || cell === undefined ? '' : String(cell).trim())),
        );
      }

      if (tableRows.length < 2) {
        setError(
          lang === 'am'
            ? 'በፋይሉ ውስጥ የአባላት መረጃ አልተገኘም። እባክዎ ቢያንስ ስም እና ስልክ ቁጥር ያካተተ ፋይል ይምረጡ።'
            : 'No member rows found. Please upload a file with Full Name and Phone columns.',
        );
        return;
      }

      const headers = tableRows[0].map((h) => h.trim().toLowerCase());
      const findIdx = (...names: string[]) =>
        headers.findIndex((h) => names.some((n) => h === n.toLowerCase()));

      const christianNameIdx = findIdx(
        'christian name',
        'christianname',
        'christian_name',
        'baptismal name',
        'የክርስትና ስም',
        'ክርስትና ስም',
      );
      const nameIdx = findIdx('full name', 'name', 'fullname', 'full_name', 'ሙሉ ስም', 'ስም');
      const nameAmIdx = findIdx('amharic name', 'fullnameam', 'full_name_am', 'የአማርኛ ስም');
      const phoneIdx = findIdx('phone', 'phone number', 'mobile', 'ስልክ');
      const groupIdx = findIdx('group name', 'group', 'ቡድን');
      const freqIdx = findIdx(
        'frequency days',
        'frequency',
        'consultationfrequencydays',
        'የጥሪ ድግግሞሽ (ቀናት)',
        'የጥሪ ድግግሞሽ',
      );
      const communionIdx = findIdx(
        'communion status',
        'communion',
        'communicant',
        'iscommunicant',
        'is_communicant',
        'የቅዱስ ቁርባን ሁኔታ',
        'የቆረቡ',
        'ቁርባን',
      );
      const tgIdx = findIdx('telegram id', 'telegram chat id', 'telegramchatid', 'telegram_chat_id');

      const normalizedRows = tableRows
        .slice(1)
        .map((cols) => {
          const getAt = (idx: number) => (idx >= 0 ? (cols[idx] ?? '').trim() : '');
          const christianName = getAt(christianNameIdx);
          const rawName = getAt(nameIdx);
          const rawNameAm = getAt(nameAmIdx);
          const fullName = rawName || rawNameAm;
          const fullNameAm = rawName && rawNameAm && rawNameAm !== rawName ? rawNameAm : '';
          const phone = getAt(phoneIdx);
          const groupName = getAt(groupIdx);
          const freqRaw = getAt(freqIdx);
          const communionRaw = getAt(communionIdx).toLowerCase();
          const isCommunicant = [
            'yes',
            'true',
            '1',
            'y',
            'communicant',
            'የቆረቡ',
            'ቆርበዋል',
            'ቆረቡ',
            'አዎ',
          ].includes(communionRaw);
          const rawTelegramChatId = getAt(tgIdx);
          const telegramChatId = /^-?\d{5,20}$/.test(rawTelegramChatId) ? rawTelegramChatId : '';

          return {
            fullName,
            fullNameAm,
            christianName: christianName || undefined,
            phone,
            groupName,
            consultationFrequencyDays: Number(freqRaw) || 30,
            isUrgent: false,
            isCommunicant,
            telegramChatId: telegramChatId || undefined,
          };
        })
        .filter((r) => r.fullName.length > 0 && r.phone.length > 0);

      if (normalizedRows.length === 0) {
        setError(
          lang === 'am'
            ? 'በፋይሉ ውስጥ ትክክለኛ ስም እና ስልክ ቁጥር አልተገኘም።'
            : 'No valid rows with Full Name and Phone were found.',
        );
        return;
      }

      const res = await authFetch('/api/members/import', {
        method: 'POST',
        body: JSON.stringify({ rows: normalizedRows }),
      });
      const summary = (await res.json()) as {
        importedCount?: number;
        skippedDuplicates?: number;
        skippedInvalid?: number;
        error?: string;
      };
      if (!res.ok) {
        setError(summary.error ?? 'Excel import failed.');
        return;
      }
      setNotice(
        lang === 'am'
          ? `${summary.importedCount ?? 0} አባላት በተሳካ ሁኔታ ተመዝግበዋል (${summary.skippedDuplicates ?? 0} ተደጋጋሚ ስልክ ቁጥሮች ታልፈዋል)።`
          : `Imported ${summary.importedCount ?? 0} members (${summary.skippedDuplicates ?? 0} duplicates skipped).`,
      );
      await loadMembers();
    } catch {
      setError('Could not read file. Please upload a valid .xlsx or .csv file.');
    } finally {
      setImporting(false);
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  };

  const communicantCount = membersList.filter((m) => m.isCommunicant).length;
  const nonCommunicantCount = membersList.length - communicantCount;

  const filtered = membersList.filter((m) => {
    if (communionFilter === 'communicant' && !m.isCommunicant) return false;
    if (communionFilter === 'non_communicant' && m.isCommunicant) return false;
    if (search.trim()) {
      const hit = matchesSmartSearch(search, {
        texts: [
          m.christianName,
          m.fullName,
          m.fullNameAm,
          m.telegramUsername,
          m.groupNameEn,
          m.groupNameAm,
          m.lastFollowUpNote,
        ],
        phones: [m.phone],
        keywords: [
          m.isCommunicant ? 'communicant ቆራቢ yes' : 'non-communicant not-yet ያልቆረበ ቆራቢ-አይደለም',
          m.isUrgent ? 'urgent priority አስቸኳይ' : '',
          m.telegramChatId ? 'telegram linked ቴሌግራም ተገናኝቷል' : 'unlinked ያልተገናኘ',
          m.consultationFrequencyDays,
        ],
      });
      if (!hit) return false;
    }
    return true;
  });

  return (
    <div className="space-y-6">
      {/* Action & Filter Toolbar */}
      <section className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-4">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <h2 className="text-lg font-bold text-slate-900 dark:text-slate-100">{t(lang, 'navMembers')}</h2>
            <p className="text-xs text-slate-500 dark:text-slate-400 font-mono tabular-nums">
              {membersList.length} {lang === 'am' ? 'ምእመናን' : 'active members'}
              <span aria-hidden="true"> · </span>
              <span className="font-semibold text-[#166534] dark:text-emerald-400">
                {communicantCount} {t(lang, 'communicant')}
              </span>
              <span aria-hidden="true"> · </span>
              <span className="text-slate-600 dark:text-slate-400">
                {nonCommunicantCount} {t(lang, 'nonCommunicant')}
              </span>
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={loading || filtered.length === 0}
              onClick={handleDownloadMembers}
              className="inline-flex min-h-[42px] items-center gap-2 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 px-3.5 text-xs font-semibold text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800/70 whitespace-nowrap disabled:opacity-60 cursor-pointer"
            >
              <Download className="h-4 w-4" aria-hidden="true" />
              <span>{t(lang, 'downloadMembers')}</span>
            </button>

            <input
              ref={fileInputRef}
              type="file"
              accept=".xlsx,.xls,.csv"
              onChange={handleExcelFileSelected}
              className="hidden"
            />
            <button
              type="button"
              disabled={importing}
              onClick={() => fileInputRef.current?.click()}
              className="inline-flex min-h-[42px] items-center gap-2 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 px-3.5 text-xs font-semibold text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800/70 whitespace-nowrap disabled:opacity-60 cursor-pointer"
            >
              <Upload className="h-4 w-4 text-[#166534] dark:text-emerald-400" aria-hidden="true" />
              <span>{importing ? '...' : t(lang, 'importExcel')}</span>
            </button>

            <button
              type="button"
              onClick={openCreateForm}
              className="inline-flex min-h-[42px] items-center gap-2 rounded-lg bg-[#166534] px-4 text-xs font-semibold text-white hover:bg-[#14532D] whitespace-nowrap cursor-pointer"
            >
              <Plus className="h-4 w-4" aria-hidden="true" />
              <span>{t(lang, 'addMember')}</span>
            </button>
          </div>
        </div>

        {/* Search & Filters */}
        <div className="grid grid-cols-1 gap-3 border-t border-slate-100 dark:border-slate-800/80 pt-4 md:grid-cols-12">
          <div className="relative md:col-span-7">
            <Search
              className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400 dark:text-slate-500"
              aria-hidden="true"
            />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder={t(lang, 'searchMembers')}
              className="min-h-[42px] w-full rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 pl-9 pr-9 text-sm text-slate-900 dark:text-slate-100 focus:border-[#166534] focus:outline-none"
            />
            {search && (
              <button
                type="button"
                onClick={() => setSearch('')}
                aria-label={lang === 'am' ? 'ፍለጋን አጽዳ' : 'Clear search'}
                className="absolute right-2.5 top-1/2 -translate-y-1/2 rounded-md p-1 text-slate-400 dark:text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800 hover:text-slate-700 cursor-pointer"
              >
                <X className="h-4 w-4" aria-hidden="true" />
              </button>
            )}
          </div>
          <div className="md:col-span-5">
            <div
              role="group"
              aria-label={t(lang, 'communionStatus')}
              className="grid grid-cols-3 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-100 dark:bg-slate-800 p-0.5 text-xs"
            >
              {(
                [
                  { key: 'all', label: `${t(lang, 'allCommunion')} (${membersList.length})` },
                  { key: 'communicant', label: `${t(lang, 'communicant')} (${communicantCount})` },
                  {
                    key: 'non_communicant',
                    label: `${lang === 'am' ? 'ያልቆረቡ' : 'Not Yet'} (${nonCommunicantCount})`,
                  },
                ] as const
              ).map((opt) => (
                <button
                  key={opt.key}
                  type="button"
                  onClick={() => setCommunionFilter(opt.key)}
                  className={`min-h-[38px] rounded-md px-2 font-semibold transition-colors cursor-pointer truncate ${
                    communionFilter === opt.key
                      ? 'bg-white dark:bg-slate-900 text-[#166534] dark:text-emerald-400 shadow-xs'
                      : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          </div>
        </div>

        {error && (
          <div role="alert" className="rounded-lg border border-red-200 dark:border-red-800/60 bg-red-50 dark:bg-red-950/40 px-4 py-2.5 text-sm text-red-800 dark:text-red-300">
            {error}
          </div>
        )}
        {notice && (
          <div role="status" className="rounded-lg border border-emerald-200 dark:border-emerald-800/60 bg-emerald-50 dark:bg-emerald-950/50 px-4 py-2.5 text-sm text-[#166534] dark:text-emerald-400 font-medium">
            {notice}
          </div>
        )}
      </section>

      {/* Add / Edit Member Drawer Form */}
      {showForm && (
        <section className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6">
          <h3 className="text-base font-bold text-slate-900 dark:text-slate-100">
            {form.id
              ? lang === 'am'
                ? 'የአባሉን መረጃ ያስተካክሉ'
                : 'Edit Member'
              : t(lang, 'addMember')}
          </h3>
          <form onSubmit={handleSubmitMember} className="mt-4 grid grid-cols-1 gap-4 md:grid-cols-3">
            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                {lang === 'am' ? 'የክርስትና ስም *' : 'Christian Name / የክርስትና ስም *'}
              </label>
              <input
                type="text"
                required={!form.id}
                minLength={2}
                placeholder={lang === 'am' ? 'ለምሳሌ፦ ወልደ ሚካኤል' : 'e.g. Wolde Mikael / ወልደ ሚካኤል'}
                value={form.christianName}
                onChange={(e) => setForm({ ...form, christianName: e.target.value })}
                className="mt-1.5 min-h-[42px] w-full rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 px-3 text-sm text-slate-900 dark:text-slate-100"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                {lang === 'am' ? 'ሙሉ ስም (በአማርኛ ወይም በእንግሊዝኛ) *' : 'Full Name (Amharic or English) *'}
              </label>
              <input
                type="text"
                required
                placeholder={lang === 'am' ? 'ለምሳሌ፦ አበበ ከበደ ወይም Abebe Kebede' : 'e.g. Abebe Kebede or አበበ ከበደ'}
                value={form.fullName}
                onChange={(e) => setForm({ ...form, fullName: e.target.value })}
                className="mt-1.5 min-h-[42px] w-full rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 px-3 text-sm text-slate-900 dark:text-slate-100"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                {t(lang, 'phoneLabel')} *
              </label>
              <input
                type="tel"
                required
                placeholder="0911223344 or +251911223344"
                value={form.phone}
                onChange={(e) => setForm({ ...form, phone: e.target.value })}
                className="mt-1.5 min-h-[42px] w-full rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 px-3 font-mono text-sm text-slate-900 dark:text-slate-100"
              />
            </div>

            <div className="md:col-span-3 flex flex-wrap items-center justify-between gap-4 pt-1">
              <div className="flex flex-wrap items-center gap-3">
                <span className="text-xs font-semibold text-slate-700 dark:text-slate-300">
                  {t(lang, 'communionStatus')}:
                </span>
                <div className="inline-flex rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-100 dark:bg-slate-800 p-0.5 text-xs">
                  <button
                    type="button"
                    onClick={() => setForm({ ...form, isCommunicant: true })}
                    className={`min-h-[36px] rounded-md px-3.5 font-semibold transition-colors cursor-pointer ${
                      form.isCommunicant
                        ? 'bg-[#166534] text-white shadow-xs'
                        : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
                    }`}
                  >
                    {t(lang, 'communicant')}
                  </button>
                  <button
                    type="button"
                    onClick={() => setForm({ ...form, isCommunicant: false })}
                    className={`min-h-[36px] rounded-md px-3.5 font-semibold transition-colors cursor-pointer ${
                      !form.isCommunicant
                        ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-xs'
                        : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
                    }`}
                  >
                    {t(lang, 'nonCommunicant')}
                  </button>
                </div>
              </div>

              <label className="inline-flex min-h-[40px] items-center gap-2 text-sm text-slate-800 dark:text-slate-200 cursor-pointer">
                <input
                  type="checkbox"
                  checked={form.contributionOptOut}
                  onChange={(e) => setForm({ ...form, contributionOptOut: e.target.checked })}
                  className="h-4 w-4 accent-[#166534]"
                />
                <span>{t(lang, 'optOutContributions')}</span>
              </label>
            </div>

            <div className="md:col-span-3 flex items-center gap-3 pt-2">
              <button
                type="submit"
                disabled={saving}
                className="min-h-[44px] rounded-lg bg-[#166534] px-5 text-sm font-semibold text-white hover:bg-[#14532D] disabled:opacity-60 cursor-pointer"
              >
                {saving ? '...' : t(lang, 'saveMember')}
              </button>
              <button
                type="button"
                onClick={() => setShowForm(false)}
                className="min-h-[44px] rounded-lg border border-slate-200 dark:border-slate-800 px-4 text-sm font-semibold text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800/70 cursor-pointer"
              >
                {t(lang, 'cancel')}
              </button>
            </div>
          </form>
        </section>
      )}

      {/* Member Directory List */}
      <section className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden">
        {loading ? (
          <div className="p-6 space-y-3">
            <div className="h-14 rounded-lg bg-slate-100 dark:bg-slate-800 animate-pulse" />
            <div className="h-14 rounded-lg bg-slate-100 dark:bg-slate-800 animate-pulse" />
            <div className="h-14 rounded-lg bg-slate-100 dark:bg-slate-800 animate-pulse" />
          </div>
        ) : filtered.length === 0 ? (
          <div className="p-12 text-center">
            <Users className="mx-auto h-9 w-9 text-slate-300" aria-hidden="true" />
            <p className="mt-3 text-sm text-slate-500 dark:text-slate-400">
              {membersList.length === 0
                ? t(lang, 'noMembersYet')
                : lang === 'am'
                  ? 'ከመረጡት ፍለጋ ወይም ማጣሪያ ጋር የሚዛመድ አባል አልተገኘም።'
                  : 'No members match your current search or filter.'}
            </p>
            {membersList.length === 0 ? (
              <button
                type="button"
                onClick={openCreateForm}
                className="mt-4 inline-flex min-h-[44px] items-center gap-2 rounded-lg bg-[#166534] px-4 text-xs font-semibold text-white hover:bg-[#14532D] cursor-pointer"
              >
                <Plus className="h-4 w-4" aria-hidden="true" />
                <span>{t(lang, 'addMember')}</span>
              </button>
            ) : (
              <button
                type="button"
                onClick={() => {
                  setSearch('');
                  setCommunionFilter('all');
                }}
                className="mt-4 inline-flex min-h-[42px] items-center gap-2 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 px-4 text-xs font-semibold text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800/70 cursor-pointer"
              >
                {lang === 'am' ? 'ማጣሪያዎችን ያጽዱ' : 'Clear Filters'}
              </button>
            )}
          </div>
        ) : (
          <div className="divide-y divide-slate-100 dark:divide-slate-800">
            {filtered.map((m) => {
              const normalName = lang === 'am' && m.fullNameAm ? m.fullNameAm : m.fullName;
              const displayName = formatNameWithChristianName(m.christianName, normalName);
              const secondaryName =
                m.fullNameAm && m.fullNameAm.trim() !== m.fullName.trim()
                  ? lang === 'am'
                    ? m.fullName
                    : m.fullNameAm
                  : '';
              const lastDateText = m.lastConsultationAt
                ? formatParishDate(new Date(m.lastConsultationAt), calendar, lang, false)
                : t(lang, 'neverConsulted');
              const lastNoteDate = m.lastFollowUpNoteAt
                ? formatParishDate(new Date(m.lastFollowUpNoteAt), calendar, lang, false)
                : null;
              const isNotesOpen = expandedNotesId === m.id;
              const memberNotes = notesByMember[m.id] ?? [];

              return (
                <div key={m.id} className="px-5 py-4 hover:bg-slate-50/70 dark:hover:bg-slate-800/40 transition-colors space-y-2.5">
                  <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
                    <div className="min-w-0 space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-sm font-semibold text-slate-900 dark:text-slate-100">{displayName}</span>
                        {secondaryName && (
                          <span className="text-xs text-slate-500 dark:text-slate-400">· {secondaryName}</span>
                        )}
                        <span aria-hidden="true" className="text-slate-300">
                          ·
                        </span>
                        <span
                          className={`text-xs font-semibold ${
                            m.isCommunicant ? 'text-[#166534] dark:text-emerald-400' : 'text-slate-500 dark:text-slate-400'
                          }`}
                        >
                          {m.isCommunicant ? t(lang, 'communicant') : t(lang, 'nonCommunicant')}
                        </span>
                      </div>

                      <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500 dark:text-slate-400">
                        <span className="font-mono tabular-nums text-slate-700 dark:text-slate-300">{m.phone}</span>
                        <span aria-hidden="true">·</span>
                        <span className="font-mono tabular-nums">
                          {lang === 'am'
                            ? `በየ ${m.consultationFrequencyDays} ቀኑ`
                            : `Every ${m.consultationFrequencyDays}d`}
                        </span>
                        <span aria-hidden="true">·</span>
                        <span>
                          {t(lang, 'lastConsultation')}: {lastDateText}
                        </span>
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-2 shrink-0">
                      <button
                        type="button"
                        disabled={togglingCommunionId === m.id}
                        onClick={() => void handleToggleCommunion(m)}
                        title={
                          lang === 'am'
                            ? 'የቅዱስ ቁርባን ሁኔታ ለመቀየር ይጫኑ'
                            : 'Click to switch Holy Communion status'
                        }
                        className={`inline-flex min-h-[42px] items-center rounded-lg border px-3 text-xs font-semibold transition-colors whitespace-nowrap disabled:opacity-60 cursor-pointer ${
                          m.isCommunicant
                            ? 'border-emerald-300 dark:border-emerald-700/70 bg-emerald-50 dark:bg-emerald-950/50 text-[#166534] dark:text-emerald-400 hover:bg-emerald-100'
                            : 'border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-400 hover:bg-slate-50 dark:hover:bg-slate-800/70'
                        }`}
                      >
                        {togglingCommunionId === m.id
                          ? '...'
                          : m.isCommunicant
                            ? t(lang, 'communicant')
                            : t(lang, 'nonCommunicant')}
                      </button>

                      <a
                        href={`tel:${m.phone}`}
                        className="inline-flex min-h-[42px] items-center gap-1.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 px-3 text-xs font-semibold text-[#166534] dark:text-emerald-400 hover:bg-slate-50 dark:hover:bg-slate-800/70 whitespace-nowrap"
                      >
                        <Phone className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>{t(lang, 'callNow')}</span>
                      </a>

                      <button
                        type="button"
                        onClick={() => void handleToggleNotes(m.id)}
                        className={`inline-flex min-h-[42px] items-center gap-1.5 rounded-lg border px-3 text-xs font-semibold transition-colors whitespace-nowrap cursor-pointer ${
                          m.lastFollowUpNote
                            ? 'border-amber-200 dark:border-amber-800/60 bg-amber-50 dark:bg-amber-950/40 text-amber-900 dark:text-amber-200 hover:bg-amber-100 dark:hover:bg-amber-900/60'
                            : 'border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-400 hover:bg-slate-50 dark:hover:bg-slate-800/70'
                        }`}
                      >
                        <StickyNote className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>{lang === 'am' ? 'ማስታወሻዎች' : 'Notes'}</span>
                      </button>

                      <button
                        type="button"
                        aria-label={`Edit ${m.fullName}`}
                        onClick={() => openEditForm(m)}
                        className="inline-flex min-h-[42px] min-w-[42px] items-center justify-center rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-400 hover:bg-slate-50 dark:hover:bg-slate-800/70 cursor-pointer"
                      >
                        <Edit3 className="h-4 w-4" aria-hidden="true" />
                      </button>

                      {confirmingDeleteId === m.id ? (
                        <div className="inline-flex items-center gap-1.5">
                          <button
                            type="button"
                            disabled={deletingId === m.id}
                            onClick={() => void handleDeleteMember(m)}
                            className="min-h-[42px] rounded-lg bg-red-700 px-3 text-xs font-semibold text-white hover:bg-red-800 whitespace-nowrap disabled:opacity-60 cursor-pointer"
                          >
                            {deletingId === m.id
                              ? '...'
                              : lang === 'am'
                                ? 'አዎ፣ ሰርዝ'
                                : 'Confirm Delete'}
                          </button>
                          <button
                            type="button"
                            disabled={deletingId === m.id}
                            onClick={() => setConfirmingDeleteId(null)}
                            className="min-h-[42px] rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 px-2.5 text-xs font-semibold text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800/70 cursor-pointer"
                          >
                            {lang === 'am' ? 'ተወው' : t(lang, 'cancel')}
                          </button>
                        </div>
                      ) : (
                        <button
                          type="button"
                          aria-label={`Delete ${m.fullName}`}
                          title={lang === 'am' ? 'አባሉን ሰርዝ' : 'Delete member'}
                          onClick={() => setConfirmingDeleteId(m.id)}
                          className="inline-flex min-h-[42px] items-center gap-1.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 px-3 text-xs font-semibold text-slate-600 dark:text-slate-400 hover:border-red-200 hover:text-red-700 hover:bg-red-50 whitespace-nowrap cursor-pointer"
                        >
                          <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                          <span>{lang === 'am' ? 'ሰርዝ' : 'Delete'}</span>
                        </button>
                      )}
                    </div>
                  </div>

                  {/* Latest Note Preview (collapsed) */}
                  {m.lastFollowUpNote && !isNotesOpen && (
                    <div className="flex items-start gap-2 rounded-lg border border-amber-200 dark:border-amber-800/60 bg-amber-50/70 dark:bg-amber-950/40 px-3 py-2 text-xs text-amber-950 dark:text-amber-100">
                      <StickyNote className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-700 dark:text-amber-300" aria-hidden="true" />
                      <div className="min-w-0 leading-relaxed">
                        <span className="font-semibold">
                          {lang === 'am' ? 'የመጨረሻ ማስታወሻ' : 'Last note'}
                          {lastNoteDate ? ` (${lastNoteDate})` : ''}:{' '}
                        </span>
                        <span className="whitespace-pre-wrap">{m.lastFollowUpNote}</span>
                      </div>
                    </div>
                  )}

                  {/* Expandable Call Note History */}
                  {isNotesOpen && (
                    <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-800/60 p-3.5 space-y-2">
                      <div className="text-xs font-semibold text-slate-700 dark:text-slate-300">
                        {lang === 'am' ? 'የጥሪ ክትትል ማስታወሻ ታሪክ' : 'Call Follow-up Note History'}
                      </div>
                      {loadingNotesId === m.id ? (
                        <div className="text-xs text-slate-500 dark:text-slate-400">
                          {lang === 'am' ? 'በመጫን ላይ...' : 'Loading notes...'}
                        </div>
                      ) : memberNotes.length === 0 ? (
                        <div className="text-xs text-slate-500 dark:text-slate-400">
                          {lang === 'am'
                            ? 'እስካሁን የተመዘገበ የጥሪ ማስታወሻ የለም። በዕለቱ መርሐ ግብር ላይ ከጥሪ በኋላ ማስታወሻ መጻፍ ይችላሉ።'
                            : 'No follow-up notes logged yet. Add a note after a call on the Daily Dashboard.'}
                        </div>
                      ) : (
                        <ul className="divide-y divide-slate-200/80 dark:divide-slate-800">
                          {memberNotes.map((note) => (
                            <li key={note.id} className="py-2 first:pt-0 last:pb-0 text-xs">
                              <div className="font-mono text-[11px] font-semibold text-slate-500 dark:text-slate-400">
                                {formatParishDate(new Date(note.scheduledStart), calendar, lang, false)}
                              </div>
                              <p className="mt-0.5 text-slate-800 dark:text-slate-200 whitespace-pre-wrap leading-relaxed">
                                {note.followUpNote}
                              </p>
                            </li>
                          ))}
                        </ul>
                      )}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </section>
    </div>
  );
};
