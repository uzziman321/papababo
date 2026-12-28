import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Bell,
  CalendarDays,
  CheckCircle2,
  Clock,
  ExternalLink,
  FileText,
  HeartHandshake,
  Plus,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import {
  formatEtb,
  formatParishDate,
  type AppLanguage,
  type CalendarType,
} from '../lib/ethiopian-calendar.ts';
import { authFetch } from '../lib/firebase.ts';
import {
  compressImageToDataUrl,
  isSafeHttpUrl,
  isSafeImageSource,
  parseUrlListJson,
} from '../lib/image-compress.ts';
import type { AppUser, EventRow, FundraisingCampaignRow } from '../types/app.ts';
import { EthiopianDateInput } from './EthiopianDateTimeInputs.tsx';

interface FundraisingViewProps {
  user: AppUser;
  lang: AppLanguage;
  calendar: CalendarType;
  refreshKey?: number;
  onPendingApprovalsChanged?: (openModal?: boolean) => void;
  initialEventId?: number | null;
  onClearInitialEvent?: () => void;
}

export const FundraisingView: React.FC<FundraisingViewProps> = ({
  user,
  lang,
  calendar,
  refreshKey = 0,
  onPendingApprovalsChanged,
  initialEventId,
  onClearInitialEvent,
}) => {
  const isAdmin = user.role === 'admin';
  const canApprove = user.role === 'admin' || user.role === 'priest';
  const isOrganizer = user.role === 'group_leader';

  const [campaigns, setCampaigns] = useState<FundraisingCampaignRow[]>([]);
  const [eventsList, setEventsList] = useState<EventRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  // New campaign form
  const [showCreate, setShowCreate] = useState(false);
  const [campaignTitle, setCampaignTitle] = useState('');
  const [beneficiary, setBeneficiary] = useState('');
  const [eventIdStr, setEventIdStr] = useState('');
  const [targetAmountEtb, setTargetAmountEtb] = useState('50000');
  const [startDate, setStartDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [endDate, setEndDate] = useState(() => {
    const d = new Date();
    d.setDate(d.getDate() + 30);
    return d.toISOString().slice(0, 10);
  });
  const [paymentInstructions, setPaymentInstructions] = useState('');
  const [description, setDescription] = useState('');
  const [mediaUrls, setMediaUrls] = useState<string[]>([]);
  const [docLinkInput, setDocLinkInput] = useState('');
  const [compressing, setCompressing] = useState(false);
  const [saving, setSaving] = useState(false);
  const photoInputRef = useRef<HTMLInputElement | null>(null);

  // Per-campaign donation, Telegram announcement & expenditure report inline state
  const [donationAmounts, setDonationAmounts] = useState<Record<number, string>>({});
  const [editingReportId, setEditingReportId] = useState<number | null>(null);
  const [reportDraft, setReportDraft] = useState('');
  const [announcingId, setAnnouncingId] = useState<number | null>(null);
  const [announceText, setAnnounceText] = useState('');
  const [sendingAnnounce, setSendingAnnounce] = useState(false);
  const [busyCampaignId, setBusyCampaignId] = useState<number | null>(null);
  const [confirmDeleteCampaignId, setConfirmDeleteCampaignId] = useState<number | null>(null);
  const [deletingCampaignId, setDeletingCampaignId] = useState<number | null>(null);

  const loadData = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [campRes, evRes] = await Promise.all([
        authFetch('/api/campaigns'),
        authFetch('/api/events'),
      ]);
      const campData = (await campRes.json()) as {
        campaigns?: FundraisingCampaignRow[];
        error?: string;
      };
      if (!campRes.ok) {
        setError(campData.error ?? 'Could not load fundraising campaigns.');
        return;
      }
      setCampaigns(campData.campaigns ?? []);

      if (evRes.ok) {
        const evData = (await evRes.json()) as { events?: EventRow[] };
        setEventsList((evData.events ?? []).filter((e) => e.approvalStatus !== 'rejected'));
      }
    } catch (err) {
      console.error('Failed to load campaigns:', err);
      setError('Network error while loading fundraising campaigns.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadData();
  }, [loadData, refreshKey]);

  // If navigated here from an Event's "Raise Funds" button, open create form pre-linked to that event
  useEffect(() => {
    if (!initialEventId) return;
    setEventIdStr(String(initialEventId));
    setShowCreate(true);
    const matched = eventsList.find((e) => e.id === initialEventId);
    if (matched) {
      const evTitle = lang === 'am' && matched.titleAm ? matched.titleAm : matched.titleEn;
      setCampaignTitle((prev) => prev || evTitle);
      setBeneficiary((prev) => prev || evTitle);
    }
    onClearInitialEvent?.();
  }, [initialEventId, eventsList, lang, onClearInitialEvent]);

  const handlePhotoUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (mediaUrls.length >= 5) {
      setError(
        lang === 'am'
          ? 'ከ5 በላይ ፋይሎች ማያያዝ አይቻልም።'
          : 'Maximum 5 photos or document links per campaign.',
      );
      return;
    }
    setCompressing(true);
    setError(null);
    try {
      const compressed = await compressImageToDataUrl(file);
      setMediaUrls((prev) => [...prev, compressed]);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not process image.');
    } finally {
      setCompressing(false);
      if (photoInputRef.current) photoInputRef.current.value = '';
    }
  };

  const handleAddDocLink = () => {
    const trimmed = docLinkInput.trim();
    if (!trimmed) return;
    if (!isSafeHttpUrl(trimmed)) {
      setError(
        lang === 'am'
          ? 'እባክዎ ትክክለኛ https:// ሊንክ ያስገቡ።'
          : 'Please enter a valid https:// document link.',
      );
      return;
    }
    if (mediaUrls.length >= 5) return;
    setMediaUrls((prev) => [...prev, trimmed]);
    setDocLinkInput('');
    setError(null);
  };

  const handleCreateCampaign = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setError(null);
    setNotice(null);
    try {
      const res = await authFetch('/api/campaigns', {
        method: 'POST',
        body: JSON.stringify({
          groupId: null,
          eventId: eventIdStr ? Number(eventIdStr) : null,
          titleEn: campaignTitle.trim(),
          titleAm: '',
          beneficiary: beneficiary.trim(),
          targetAmountEtb: Math.round(Number(targetAmountEtb)),
          startDateIso: `${startDate}T08:00:00+03:00`,
          endDateIso: `${endDate}T20:00:00+03:00`,
          paymentInstructions: paymentInstructions.trim(),
          description: description.trim(),
          mediaUrls,
        }),
      });
      const data = (await res.json()) as { error?: string };
      if (!res.ok) {
        setError(data.error ?? 'Failed to create campaign.');
        return;
      }
      setShowCreate(false);
      setCampaignTitle('');
      setBeneficiary('');
      setEventIdStr('');
      setPaymentInstructions('');
      setDescription('');
      setMediaUrls([]);
      setNotice(
        lang === 'am'
          ? 'የገቢ ማሰባሰቢያ ዘመቻው ተቀምጧል። በመጋቤ አዕላፍ ማረጋገጫ ከጸደቀ በኋላ ብቻ ወደ Telegram ለአባላት ይላካል።'
          : 'Campaign saved and queued for Megabe Aelaf confirmation. It will be posted to Telegram only after approval.',
      );
      await loadData();
      onPendingApprovalsChanged?.(true);
    } catch (err) {
      console.error('Create campaign failed:', err);
      setError('Network error while creating campaign.');
    } finally {
      setSaving(false);
    }
  };

  const handlePatchCampaign = async (
    campaignId: number,
    payload: {
      addCollectedEtb?: number;
      approvalStatus?: 'pending' | 'approved' | 'closed';
      expenditureReport?: string;
      notifyTelegram?: boolean;
    },
    successMsg: string,
  ) => {
    setBusyCampaignId(campaignId);
    setError(null);
    setNotice(null);
    try {
      const res = await authFetch(`/api/campaigns/${campaignId}`, {
        method: 'PATCH',
        body: JSON.stringify(payload),
      });
      const data = (await res.json()) as {
        dispatchResult?: {
          botConfigured?: boolean;
          eligibleRecipients?: number;
          recipientsDelivered?: number;
          lastError?: string;
        } | null;
        error?: string;
      };
      if (!res.ok) {
        setError(data.error ?? 'Could not update campaign.');
        return;
      }
      if (payload.approvalStatus === 'approved' && data.dispatchResult?.botConfigured) {
        const dr = data.dispatchResult;
        const delivered = dr.recipientsDelivered ?? 0;
        const eligible = dr.eligibleRecipients ?? 0;
        if (eligible === 0) {
          setError(
            lang === 'am'
              ? 'ዘመቻው ጸድቋል፣ ነገር ግን እስካሁን ስልካቸውን ከTelegram ቦት ጋር ያገናኙ ሰዎች የሉም።'
              : 'Campaign approved, but 0 members/staff have linked their phone to the Telegram bot yet.',
          );
        } else if (delivered === 0) {
          setError(
            lang === 'am'
              ? `ዘመቻው ጸድቋል፣ ነገር ግን ወደ Telegram መላክ አልተቻለም${dr.lastError ? ` (${dr.lastError})` : ''}።`
              : `Campaign approved, but Telegram delivery failed${dr.lastError ? ` (${dr.lastError})` : ''}.`,
          );
        } else {
          setNotice(
            lang === 'am'
              ? `ዘመቻው ጸድቆ በTelegram ለ${delivered} ሰዎች ተልኳል።`
              : `Campaign approved and announced on Telegram to ${delivered} recipient(s).`,
          );
        }
      } else {
        setNotice(successMsg);
      }
      setEditingReportId(null);
      setDonationAmounts((prev) => ({ ...prev, [campaignId]: '' }));
      await loadData();
      if (payload.approvalStatus !== undefined) {
        onPendingApprovalsChanged?.(false);
      }
    } catch (err) {
      console.error('Patch campaign failed:', err);
      setError('Network error while updating campaign.');
    } finally {
      setBusyCampaignId(null);
    }
  };

  const handleDeleteCampaign = async (campaignId: number) => {
    setDeletingCampaignId(campaignId);
    setError(null);
    setNotice(null);
    try {
      const res = await authFetch(`/api/campaigns/${campaignId}`, {
        method: 'DELETE',
      });
      const data = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) {
        setError(
          data.error ??
            (lang === 'am' ? 'የገቢ ማሰባሰቢያውን መሰረዝ አልተቻለም።' : 'Could not delete fundraising campaign.'),
        );
        return;
      }
      setConfirmDeleteCampaignId(null);
      if (editingReportId === campaignId) setEditingReportId(null);
      if (announcingId === campaignId) setAnnouncingId(null);
      setNotice(lang === 'am' ? 'የገቢ ማሰባሰቢያው ተሰርዟል።' : 'Fundraising campaign deleted.');
      await loadData();
      onPendingApprovalsChanged?.(false);
    } catch (err) {
      console.error('Delete campaign failed:', err);
      setError('Network error while deleting campaign.');
    } finally {
      setDeletingCampaignId(null);
    }
  };

  const openAnnounceForm = (camp: FundraisingCampaignRow) => {
    const title = lang === 'am' && camp.titleAm ? camp.titleAm : camp.titleEn;
    const linkedEv = camp.eventTitleEn
      ? lang === 'am' && camp.eventTitleAm
        ? camp.eventTitleAm
        : camp.eventTitleEn
      : null;
    const defaultMsg =
      lang === 'am'
        ? [
            `🤝 የገቢ ማሰባሰቢያ፦ ${title}`,
            linkedEv ? `📅 መርሐ ግብር፦ ${linkedEv}` : null,
            `🎯 የታቀደው መጠን፦ ${camp.targetAmountEtb.toLocaleString('en-US')} ብር (እስካሁን የተሰበሰበ፦ ${camp.collectedAmountEtb.toLocaleString('en-US')} ብር)`,
            camp.paymentInstructions ? `💳 የክፍያ መመሪያ፦ ${camp.paymentInstructions}` : null,
          ]
            .filter(Boolean)
            .join('\n')
        : [
            `🤝 Fundraising: ${title}`,
            linkedEv ? `📅 Event: ${linkedEv}` : null,
            `🎯 Target: ${camp.targetAmountEtb.toLocaleString('en-US')} ETB (Collected so far: ${camp.collectedAmountEtb.toLocaleString('en-US')} ETB)`,
            camp.paymentInstructions ? `💳 Payment Instructions: ${camp.paymentInstructions}` : null,
          ]
            .filter(Boolean)
            .join('\n');
    setAnnouncingId(camp.id);
    setAnnounceText(defaultMsg);
  };

  const handleSendCampaignAnnounce = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!announcingId || announceText.trim().length < 5) return;
    setSendingAnnounce(true);
    setError(null);
    setNotice(null);
    try {
      const res = await authFetch(`/api/campaigns/${announcingId}/announce`, {
        method: 'POST',
        body: JSON.stringify({ bodyText: announceText.trim() }),
      });
      const data = (await res.json()) as {
        dispatchResult?: { botConfigured?: boolean; recipientsDelivered?: number } | null;
        error?: string;
      };
      if (!res.ok) {
        setError(data.error ?? 'Could not notify members.');
        return;
      }
      setAnnouncingId(null);
      setNotice(
        data.dispatchResult?.botConfigured
          ? lang === 'am'
            ? `የገቢ ማሰባሰቢያው መረጃ በTelegram ለ${data.dispatchResult.recipientsDelivered ?? 0} አባላት ተልኳል።`
            : `Fundraising update sent on Telegram to ${data.dispatchResult.recipientsDelivered ?? 0} member(s).`
          : lang === 'am'
            ? 'የገቢ ማሰባሰቢያው መልእክት በወረፋ ተመዝግቧል።'
            : 'Fundraising notification queued.',
      );
    } catch (err) {
      console.error('Campaign announce failed:', err);
      setError('Network error while notifying members.');
    } finally {
      setSendingAnnounce(false);
    }
  };

  const pendingCount = campaigns.filter((c) => c.approvalStatus === 'pending').length;

  return (
    <div className="space-y-6">
      <section className="flex flex-wrap items-center justify-between gap-4 rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5">
        <div>
          <h2 className="text-lg font-bold text-slate-900 dark:text-slate-100">
            {lang === 'am' ? 'የገቢ ማሰባሰቢያ ዘመቻዎች' : 'Fundraising Campaigns'}
          </h2>
          <p className="text-xs text-slate-600 dark:text-slate-400 mt-0.5">
            {isOrganizer
              ? lang === 'am'
                ? 'ለመርሐ ግብር ወይም ለማኅበሩ አገልግሎት የገቢ ማሰባሰቢያ ለፈቃድ ያቅርቡ፤ ከጸደቀ በኋላ ለአባላት በTelegram ያሳውቁ።'
                : 'Propose fundraising for an event or community need for approval; once approved, notify members on Telegram and track donations.'
              : lang === 'am'
                ? 'ግልጽ የዓላማ መጠን፣ የተሰበሰበ ብር፣ የአስተዳዳሪ/መጋቤ አዕላፍ ፈቃድ እና የመጨረሻ የወጪ ሪፖርት።'
                : 'Approve Organizer proposals, track targets and collected funds, notify members on Telegram, and publish expenditure reports.'}
          </p>
        </div>

        <button
          type="button"
          onClick={() => setShowCreate((prev) => !prev)}
          className="inline-flex min-h-[44px] items-center gap-2 rounded-lg bg-[#166534] px-4 text-sm font-semibold text-white hover:bg-[#14532D] cursor-pointer"
        >
          <Plus className="h-4 w-4" aria-hidden="true" />
          <span>
            {isOrganizer
              ? lang === 'am'
                ? 'ዘመቻ ለፈቃድ አቅርብ'
                : 'Propose Campaign'
              : lang === 'am'
                ? 'አዲስ ዘመቻ'
                : 'New Campaign'}
          </span>
        </button>
      </section>

      {pendingCount > 0 && canApprove && (
        <div className="flex items-center gap-2.5 rounded-xl border border-amber-200 dark:border-amber-800/60 bg-amber-50 dark:bg-amber-950/40 px-4 py-3 text-sm font-medium text-amber-900 dark:text-amber-200">
          <Clock className="h-4 w-4 shrink-0 text-amber-700 dark:text-amber-300" aria-hidden="true" />
          <span>
            {lang === 'am'
              ? `${pendingCount} በአስተባባሪ የቀረበ የገቢ ማሰባሰቢያ ዘመቻ የእርስዎን ፈቃድ ይጠብቃል።`
              : `${pendingCount} Organizer fundraising proposal${pendingCount === 1 ? '' : 's'} awaiting your approval.`}
          </span>
        </div>
      )}

      {error && (
        <div className="rounded-xl border border-red-200 dark:border-red-800/60 bg-red-50 dark:bg-red-950/40 px-4 py-3 text-sm text-red-800 dark:text-red-300">
          {error}
        </div>
      )}
      {notice && (
        <div className="rounded-xl border border-emerald-200 dark:border-emerald-800/60 bg-emerald-50 dark:bg-emerald-950/50 px-4 py-3 text-sm text-emerald-900 dark:text-emerald-200">
          {notice}
        </div>
      )}

      {/* Create Campaign Form */}
      {showCreate && (
        <form
          onSubmit={handleCreateCampaign}
          className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 space-y-4"
        >
          <div className="flex items-center justify-between border-b border-slate-100 dark:border-slate-800/80 pb-3">
            <h3 className="text-base font-bold text-slate-900 dark:text-slate-100">
              {isOrganizer
                ? lang === 'am'
                  ? 'የገቢ ማሰባሰቢያ ለፈቃድ ያቅርቡ'
                  : 'Propose Fundraising Campaign (Requires Approval)'
                : lang === 'am'
                  ? 'አዲስ የገቢ ማሰባሰቢያ ይፍጠሩ'
                  : 'Create Fundraising Campaign'}
            </h3>
            <button
              type="button"
              onClick={() => setShowCreate(false)}
              className="rounded-lg p-1.5 text-slate-500 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
            >
              <X className="h-4 w-4" />
            </button>
          </div>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div className="sm:col-span-2">
              <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                {lang === 'am'
                  ? 'የዘመቻ ስም (በአማርኛ ወይም በእንግሊዝኛ) *'
                  : 'Campaign Name (Amharic or English) *'}
              </label>
              <input
                type="text"
                required
                minLength={3}
                value={campaignTitle}
                onChange={(e) => setCampaignTitle(e.target.value)}
                placeholder={
                  lang === 'am'
                    ? 'ለምሳሌ፦ የበዓል መስተንግዶ ገቢ ማሰባሰቢያ ወይም Feast Day Fundraising'
                    : 'e.g. Annual Feast Preparation Fund or የበዓል ዝግጅት ገቢ ማሰባሰቢያ'
                }
                className="min-h-[44px] w-full rounded-lg border border-slate-200 dark:border-slate-800 px-3 text-sm text-slate-900 dark:text-slate-100"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                {lang === 'am' ? 'ተጠቃሚ / ዓላማ' : 'Beneficiary / Purpose'}
              </label>
              <input
                type="text"
                required
                minLength={2}
                value={beneficiary}
                onChange={(e) => setBeneficiary(e.target.value)}
                placeholder={lang === 'am' ? 'ለምሳሌ፦ የዝግጅቱ ወጪ / የደብሩ ድጋፍ' : 'e.g. Event Costs / Parish Aid'}
                className="min-h-[44px] w-full rounded-lg border border-slate-200 dark:border-slate-800 px-3 text-sm text-slate-900 dark:text-slate-100"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                {lang === 'am' ? 'የተያያዘ መርሐ ግብር (አማራጭ)' : 'Linked Event (Optional)'}
              </label>
              <select
                value={eventIdStr}
                onChange={(e) => setEventIdStr(e.target.value)}
                className="min-h-[44px] w-full rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 px-3 text-sm text-slate-900 dark:text-slate-100"
              >
                <option value="">
                  {lang === 'am' ? '-- አጠቃላይ የማኅበር ዘመቻ --' : '-- General Community Campaign --'}
                </option>
                {eventsList.map((ev) => (
                  <option key={ev.id} value={ev.id}>
                    {lang === 'am' && ev.titleAm ? ev.titleAm : ev.titleEn}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                {lang === 'am' ? 'የሚፈለገው መጠን (ብር)' : 'Target Amount (ETB)'}
              </label>
              <input
                type="number"
                required
                min={100}
                value={targetAmountEtb}
                onChange={(e) => setTargetAmountEtb(e.target.value)}
                className="min-h-[44px] w-full rounded-lg border border-slate-200 dark:border-slate-800 px-3 text-sm font-mono text-slate-900 dark:text-slate-100"
              />
            </div>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                  {lang === 'am' ? 'መጀመሪያ ቀን (የኢትዮጵያ ቀን)' : 'Start Date (Ethiopian)'}
                </label>
                <EthiopianDateInput lang={lang} value={startDate} onChange={setStartDate} />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                  {lang === 'am' ? 'መጨረሻ ቀን (የኢትዮጵያ ቀን)' : 'End Date (Ethiopian)'}
                </label>
                <EthiopianDateInput lang={lang} value={endDate} onChange={setEndDate} />
              </div>
            </div>
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
              {lang === 'am'
                ? 'የክፍያ መመሪያ (ቴሌብር / ባንክ አካውንት)'
                : 'Payment Instructions (Telebirr / Bank Account)'}
            </label>
            <textarea
              rows={2}
              value={paymentInstructions}
              onChange={(e) => setPaymentInstructions(e.target.value)}
              placeholder="CBE: 1000XXXXXXXXX (መጋቤ አእላፍ) · Telebirr: 09XXXXXXXX"
              className="w-full rounded-lg border border-slate-200 dark:border-slate-800 p-3 text-sm text-slate-900 dark:text-slate-100"
            />
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
              {lang === 'am' ? 'ዝርዝር መግለጫ' : 'Description'}
            </label>
            <textarea
              rows={3}
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              className="w-full rounded-lg border border-slate-200 dark:border-slate-800 p-3 text-sm text-slate-900 dark:text-slate-100"
            />
          </div>

          {/* Photos & Documents */}
          <div className="space-y-2">
            <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300">
              {lang === 'am' ? 'ፎቶዎች ወይም ሰነዶች (እስከ 5)' : 'Photos or Document Links (Up to 5)'}
            </label>
            <div className="flex flex-wrap items-center gap-2">
              <input
                ref={photoInputRef}
                type="file"
                accept="image/jpeg,image/png,image/webp"
                onChange={handlePhotoUpload}
                className="hidden"
              />
              <button
                type="button"
                disabled={compressing || mediaUrls.length >= 5}
                onClick={() => photoInputRef.current?.click()}
                className="inline-flex min-h-[42px] items-center gap-2 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-800/60 px-3.5 text-xs font-semibold text-slate-800 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
              >
                <Upload className="h-4 w-4" aria-hidden="true" />
                <span>
                  {compressing
                    ? lang === 'am'
                      ? 'በማስተካከል ላይ...'
                      : 'Compressing...'
                    : lang === 'am'
                      ? 'ፎቶ ይጫኑ'
                      : 'Upload Photo'}
                </span>
              </button>

              <input
                type="url"
                value={docLinkInput}
                onChange={(e) => setDocLinkInput(e.target.value)}
                placeholder="https://drive.google.com/..."
                className="min-h-[42px] flex-1 min-w-[200px] rounded-lg border border-slate-200 dark:border-slate-800 px-3 text-xs text-slate-900 dark:text-slate-100"
              />
              <button
                type="button"
                onClick={handleAddDocLink}
                className="min-h-[42px] rounded-lg border border-slate-200 dark:border-slate-800 px-3 text-xs font-semibold text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800/70 cursor-pointer"
              >
                {lang === 'am' ? 'ማስፈንጠሪያ ይጨምሩ' : 'Add Link'}
              </button>
            </div>

            {mediaUrls.length > 0 && (
              <div className="flex flex-wrap gap-2 pt-1">
                {mediaUrls.map((url, idx) => (
                  <div
                    key={idx}
                    className="flex items-center gap-2 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-800/60 px-2.5 py-1.5 text-xs"
                  >
                    {url.startsWith('data:image/') ? (
                      <img src={url} alt="" className="h-8 w-8 rounded object-cover" />
                    ) : (
                      <FileText className="h-4 w-4 text-slate-500 dark:text-slate-400" />
                    )}
                    <span className="max-w-[160px] truncate text-slate-700 dark:text-slate-300">
                      {url.startsWith('data:image/') ? `Photo #${idx + 1}` : url}
                    </span>
                    <button
                      type="button"
                      onClick={() => setMediaUrls((prev) => prev.filter((_, i) => i !== idx))}
                      className="text-slate-400 dark:text-slate-500 hover:text-red-700 cursor-pointer"
                    >
                      <X className="h-3.5 w-3.5" />
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>

          <div className="flex flex-col gap-3 border-t border-slate-100 dark:border-slate-800/80 pt-4 sm:flex-row sm:items-center sm:justify-between">
            {isOrganizer ? (
              <p className="text-xs font-medium text-amber-800 dark:text-amber-300">
                {lang === 'am'
                  ? 'ዘመቻው በአስተዳዳሪ ወይም በመጋቤ አዕላፍ ሲጸድቅ ለሁሉም አባላት በTelegram ይላካል።'
                  : 'Once approved by Admin or Megabe Aelaf, members will be notified on Telegram.'}
              </p>
            ) : (
              <span />
            )}
            <div className="flex justify-end gap-2.5 shrink-0">
              <button
                type="button"
                onClick={() => setShowCreate(false)}
                className="min-h-[44px] rounded-lg border border-slate-200 dark:border-slate-800 px-4 text-sm font-semibold text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800/70 cursor-pointer"
              >
                {lang === 'am' ? 'ይሰርዙ' : 'Cancel'}
              </button>
              <button
                type="submit"
                disabled={saving}
                className="min-h-[44px] rounded-lg bg-[#166534] px-5 text-sm font-semibold text-white hover:bg-[#14532D] disabled:opacity-50 cursor-pointer"
              >
                {saving
                  ? lang === 'am'
                    ? 'በማስቀመጥ ላይ...'
                    : 'Saving...'
                  : isOrganizer
                    ? lang === 'am'
                      ? 'ዘመቻውን ለፈቃድ አስገባ'
                      : 'Submit for Approval'
                    : lang === 'am'
                      ? 'ዘመቻውን ይፍጠሩ'
                      : 'Create Campaign'}
              </button>
            </div>
          </div>
        </form>
      )}

      {/* Campaign List */}
      {loading ? (
        <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-8 space-y-3">
          <div className="h-5 w-56 rounded bg-slate-200 dark:bg-slate-700 animate-pulse" />
          <div className="h-20 w-full rounded bg-slate-100 dark:bg-slate-800 animate-pulse" />
        </div>
      ) : campaigns.length === 0 ? (
        <section className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-8 text-center space-y-2">
          <HeartHandshake className="mx-auto h-7 w-7 text-slate-400 dark:text-slate-500" aria-hidden="true" />
          <p className="text-sm text-slate-600 dark:text-slate-400">
            {lang === 'am'
              ? 'እስካሁን የገቢ ማሰባሰቢያ ዘመቻ አልተፈጠረም።'
              : 'No fundraising campaigns created yet.'}
          </p>
        </section>
      ) : (
        <div className="space-y-4">
          {campaigns.map((camp) => {
            const pct =
              camp.targetAmountEtb > 0
                ? Math.min(100, Math.round((camp.collectedAmountEtb / camp.targetAmountEtb) * 100))
                : 0;
            const remaining = Math.max(0, camp.targetAmountEtb - camp.collectedAmountEtb);
            const mediaList = parseUrlListJson(camp.mediaUrlsJson);
            const title = lang === 'am' && camp.titleAm ? camp.titleAm : camp.titleEn;
            const linkedEventTitle = camp.eventTitleEn
              ? lang === 'am' && camp.eventTitleAm
                ? camp.eventTitleAm
                : camp.eventTitleEn
              : null;
            const isApproved = camp.approvalStatus === 'approved';
            const isPending = camp.approvalStatus === 'pending';

            const statusText = isApproved
              ? lang === 'am'
                ? 'የጸደቀ'
                : 'Approved'
              : camp.approvalStatus === 'closed'
                ? lang === 'am'
                  ? 'ተዘግቷል'
                  : 'Closed'
                : lang === 'am'
                  ? 'ፈቃድ ይጠብቃል'
                  : 'Pending Approval';
            const statusClass = isApproved
              ? 'text-[#166534] dark:text-emerald-400'
              : camp.approvalStatus === 'closed'
                ? 'text-slate-500 dark:text-slate-400'
                : 'text-amber-700 dark:text-amber-300';

            return (
              <article
                key={camp.id}
                className={`rounded-2xl border bg-white dark:bg-slate-900 p-6 space-y-5 ${
                  isPending ? 'border-amber-300 dark:border-amber-700/70' : 'border-slate-200 dark:border-slate-800'
                }`}
              >
                <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
                  <div className="space-y-1">
                    <div className="flex flex-wrap items-center gap-2 text-xs">
                      <span className={`font-semibold ${statusClass}`}>{statusText}</span>
                      <span className="text-slate-300">·</span>
                      <span className="text-slate-600 dark:text-slate-400">
                        {lang === 'am' ? 'አስተባባሪ፦' : 'Organizer:'} {camp.leaderName}
                      </span>
                      {linkedEventTitle && (
                        <>
                          <span className="text-slate-300">·</span>
                          <span className="inline-flex items-center gap-1 font-semibold text-[#166534] dark:text-emerald-400">
                            <CalendarDays className="h-3.5 w-3.5" aria-hidden="true" />
                            <span>{linkedEventTitle}</span>
                          </span>
                        </>
                      )}
                    </div>
                    <h3 className="text-lg font-bold text-slate-900 dark:text-slate-100">{title}</h3>
                    <div className="text-xs text-slate-600 dark:text-slate-400">
                      <span className="font-semibold text-slate-800 dark:text-slate-200">
                        {lang === 'am' ? 'ተጠቃሚ / ዓላማ፦' : 'Purpose:'}
                      </span>{' '}
                      {camp.beneficiary} ·{' '}
                      <span className="font-mono tabular-nums">
                        {formatParishDate(new Date(camp.startDate), calendar, lang)} —{' '}
                        {formatParishDate(new Date(camp.endDate), calendar, lang)}
                      </span>
                    </div>
                  </div>

                  {/* Admin & Priest approval / close + Notify buttons */}
                  <div className="flex flex-wrap items-center gap-2 shrink-0">
                    {canApprove && isPending && (
                      <button
                        type="button"
                        disabled={busyCampaignId === camp.id}
                        onClick={() =>
                          void handlePatchCampaign(
                            camp.id,
                            { approvalStatus: 'approved', notifyTelegram: true },
                            lang === 'am' ? 'ዘመቻው ጸድቋል።' : 'Campaign approved.',
                          )
                        }
                        className="inline-flex min-h-[40px] items-center gap-1.5 rounded-lg bg-[#166534] px-3.5 text-xs font-semibold text-white hover:bg-[#14532D] cursor-pointer"
                      >
                        <CheckCircle2 className="h-4 w-4" aria-hidden="true" />
                        <span>
                          {lang === 'am' ? 'አጽድቅና ለአባላት አሳውቅ' : 'Approve & Notify Members'}
                        </span>
                      </button>
                    )}

                    {isApproved && (
                      <button
                        type="button"
                        onClick={() => openAnnounceForm(camp)}
                        className="inline-flex min-h-[40px] items-center gap-1.5 rounded-lg border border-slate-200 dark:border-slate-800 px-3 text-xs font-semibold text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800/70 cursor-pointer"
                      >
                        <Bell className="h-3.5 w-3.5 text-amber-700 dark:text-amber-300" aria-hidden="true" />
                        <span>
                          {lang === 'am' ? 'በTelegram አሳውቅ' : 'Notify Members'}
                        </span>
                      </button>
                    )}

                    {canApprove && camp.approvalStatus !== 'closed' && (
                      <button
                        type="button"
                        disabled={busyCampaignId === camp.id}
                        onClick={() =>
                          void handlePatchCampaign(
                            camp.id,
                            { approvalStatus: 'closed' },
                            lang === 'am' ? 'ዘመቻው ተዘግቷል።' : 'Campaign closed.',
                          )
                        }
                        className="min-h-[40px] rounded-lg border border-slate-200 dark:border-slate-800 px-3 text-xs font-semibold text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800/70 cursor-pointer"
                      >
                        {lang === 'am' ? 'ይዝጉ' : 'Close Campaign'}
                      </button>
                    )}

                    {isAdmin &&
                      (confirmDeleteCampaignId === camp.id ? (
                        <div className="inline-flex items-center gap-1.5">
                          <button
                            type="button"
                            disabled={deletingCampaignId === camp.id}
                            onClick={() => void handleDeleteCampaign(camp.id)}
                            className="inline-flex min-h-[40px] items-center gap-1.5 rounded-lg bg-red-600 px-3 text-xs font-semibold text-white hover:bg-red-700 disabled:opacity-50 cursor-pointer whitespace-nowrap"
                          >
                            <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                            <span>
                              {deletingCampaignId === camp.id
                                ? '...'
                                : lang === 'am'
                                  ? 'ሰርዝ (አረጋግጥ)'
                                  : 'Confirm Delete'}
                            </span>
                          </button>
                          <button
                            type="button"
                            disabled={deletingCampaignId === camp.id}
                            onClick={() => setConfirmDeleteCampaignId(null)}
                            className="min-h-[40px] rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 px-2.5 text-xs font-semibold text-slate-600 dark:text-slate-400 hover:bg-slate-50 dark:hover:bg-slate-800/70 cursor-pointer whitespace-nowrap"
                          >
                            {lang === 'am' ? 'ይቅር' : 'Cancel'}
                          </button>
                        </div>
                      ) : (
                        <button
                          type="button"
                          disabled={deletingCampaignId === camp.id}
                          onClick={() => setConfirmDeleteCampaignId(camp.id)}
                          aria-label={`${lang === 'am' ? 'ዘመቻውን ሰርዝ' : 'Delete campaign'} ${title}`}
                          className="inline-flex min-h-[40px] items-center gap-1.5 rounded-lg border border-red-200 dark:border-red-800/60 bg-white dark:bg-slate-900 px-3 text-xs font-semibold text-red-700 dark:text-red-300 hover:bg-red-50 disabled:opacity-50 cursor-pointer whitespace-nowrap"
                        >
                          <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                          <span>{lang === 'am' ? 'ሰርዝ' : 'Delete'}</span>
                        </button>
                      ))}
                  </div>
                </div>

                {isPending && (
                  <div className="rounded-xl border border-amber-200 dark:border-amber-800/60 bg-amber-50/70 dark:bg-amber-950/40 px-3.5 py-2.5 text-xs text-amber-900 dark:text-amber-200">
                    {canApprove
                      ? lang === 'am'
                        ? 'ይህ የገቢ ማሰባሰቢያ ገና ለአባላት አልተላከም። ሲያጸድቁት ወዲያውኑ በTelegram ለሁሉም አባላት ይታወቃል።'
                        : 'Not yet visible to members. Approving will immediately announce this campaign to community members on Telegram.'
                      : lang === 'am'
                        ? 'የአስተዳዳሪ ወይም የመጋቤ አዕላፍ ፈቃድ በመጠባበቅ ላይ ነው። ከጸደቀ በኋላ ልገሳ መመዝገብና ለአባላት ማሳወቅ ይችላሉ።'
                        : 'Awaiting Admin or Megabe Aelaf approval before notifying members or recording donations.'}
                  </div>
                )}

                {camp.description && (
                  <p className="text-sm leading-relaxed text-slate-700 dark:text-slate-300 whitespace-pre-wrap">
                    {camp.description}
                  </p>
                )}

                {/* Inline Telegram Announcement Composer */}
                {announcingId === camp.id && isApproved && (
                  <form
                    onSubmit={handleSendCampaignAnnounce}
                    className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-800/60 p-4 space-y-3"
                  >
                    <div className="flex items-center justify-between">
                      <span className="text-xs font-bold text-slate-800 dark:text-slate-200">
                        {lang === 'am'
                          ? 'ለአባላት የሚላክ የTelegram ማስታወቂያ'
                          : 'Send Fundraising Notice to Members on Telegram'}
                      </span>
                      <button
                        type="button"
                        onClick={() => setAnnouncingId(null)}
                        className="text-slate-500 dark:text-slate-400 hover:text-slate-800 cursor-pointer"
                      >
                        <X className="h-4 w-4" />
                      </button>
                    </div>
                    <textarea
                      rows={4}
                      required
                      value={announceText}
                      onChange={(e) => setAnnounceText(e.target.value)}
                      className="w-full rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-2.5 text-xs text-slate-900 dark:text-slate-100"
                    />
                    <div className="flex justify-end gap-2">
                      <button
                        type="button"
                        onClick={() => setAnnouncingId(null)}
                        className="min-h-[38px] rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 px-3 text-xs font-semibold text-slate-700 dark:text-slate-300 cursor-pointer"
                      >
                        {lang === 'am' ? 'ይሰርዙ' : 'Cancel'}
                      </button>
                      <button
                        type="submit"
                        disabled={sendingAnnounce}
                        className="min-h-[38px] rounded-lg bg-[#166534] px-4 text-xs font-semibold text-white hover:bg-[#14532D] disabled:opacity-50 cursor-pointer"
                      >
                        {sendingAnnounce
                          ? lang === 'am'
                            ? 'በመላክ ላይ...'
                            : 'Sending...'
                          : lang === 'am'
                            ? 'በTelegram ይላኩ'
                            : 'Send to Members'}
                      </button>
                    </div>
                  </form>
                )}

                {/* Target / Collected / Remaining / Progress Bar */}
                <div className="space-y-2">
                  <div className="grid grid-cols-2 gap-3 sm:grid-cols-4 font-mono tabular-nums">
                    <div>
                      <div className="font-sans text-[11px] text-slate-500 dark:text-slate-400">
                        {lang === 'am' ? 'የተሰበሰበ' : 'Collected'}
                      </div>
                      <div className="text-base font-bold text-[#166534] dark:text-emerald-400">
                        {formatEtb(camp.collectedAmountEtb, lang)}
                      </div>
                    </div>
                    <div>
                      <div className="font-sans text-[11px] text-slate-500 dark:text-slate-400">
                        {lang === 'am' ? 'የታቀደው መጠን' : 'Target'}
                      </div>
                      <div className="text-base font-bold text-slate-900 dark:text-slate-100">
                        {formatEtb(camp.targetAmountEtb, lang)}
                      </div>
                    </div>
                    <div>
                      <div className="font-sans text-[11px] text-slate-500 dark:text-slate-400">
                        {lang === 'am' ? 'የቀረ' : 'Remaining'}
                      </div>
                      <div className="text-base font-bold text-slate-700 dark:text-slate-300">
                        {formatEtb(remaining, lang)}
                      </div>
                    </div>
                    <div>
                      <div className="font-sans text-[11px] text-slate-500 dark:text-slate-400">
                        {lang === 'am' ? 'አፈጻጸም' : 'Progress'}
                      </div>
                      <div className="text-base font-bold text-slate-900 dark:text-slate-100">{pct}%</div>
                    </div>
                  </div>
                  <div className="h-2.5 w-full overflow-hidden rounded-full bg-slate-100 dark:bg-slate-800">
                    <div
                      className="h-full rounded-full bg-[#166534] transition-all"
                      style={{ width: `${pct}%` }}
                    />
                  </div>
                </div>

                {/* Payment Instructions */}
                {camp.paymentInstructions && (
                  <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-800/60 p-3.5 text-xs text-slate-700 dark:text-slate-300">
                    <span className="font-semibold text-slate-900 dark:text-slate-100">
                      {lang === 'am' ? 'የክፍያ መመሪያ፦ ' : 'Payment Instructions: '}
                    </span>
                    <span className="whitespace-pre-wrap">{camp.paymentInstructions}</span>
                  </div>
                )}

                {/* Attached Photos & Links */}
                {mediaList.length > 0 && (
                  <div className="flex flex-wrap items-center gap-3">
                    {mediaList.map((url, idx) =>
                      url.startsWith('data:image/') && isSafeImageSource(url) ? (
                        <img
                          key={idx}
                          src={url}
                          alt={`${title} attachment ${idx + 1}`}
                          className="h-24 w-32 rounded-lg border border-slate-200 dark:border-slate-800 object-cover"
                        />
                      ) : isSafeHttpUrl(url) ? (
                        <a
                          key={idx}
                          href={url}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex min-h-[38px] items-center gap-1.5 rounded-lg border border-slate-200 dark:border-slate-800 px-3 text-xs font-semibold text-[#166534] dark:text-emerald-400 hover:bg-slate-50 dark:hover:bg-slate-800/70"
                        >
                          <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
                          <span>
                            {lang === 'am' ? `ሰነድ #${idx + 1}` : `Document #${idx + 1}`}
                          </span>
                        </a>
                      ) : null,
                    )}
                  </div>
                )}

                {/* Record Verified Donation + Expenditure Report Controls (only once approved or closed) */}
                {!isPending && (
                  <div className="flex flex-col gap-3 border-t border-slate-100 dark:border-slate-800/80 pt-4 sm:flex-row sm:items-center sm:justify-between">
                    {isApproved && (
                      <div className="flex flex-wrap items-center gap-2">
                        <input
                          type="number"
                          min={1}
                          placeholder={
                            lang === 'am' ? 'የተረጋገጠ ልገሳ (ብር)' : 'Verified donation (ETB)'
                          }
                          value={donationAmounts[camp.id] ?? ''}
                          onChange={(e) =>
                            setDonationAmounts((prev) => ({
                              ...prev,
                              [camp.id]: e.target.value,
                            }))
                          }
                          className="min-h-[40px] w-44 rounded-lg border border-slate-200 dark:border-slate-800 px-3 text-xs font-mono text-slate-900 dark:text-slate-100"
                        />
                        <button
                          type="button"
                          disabled={
                            busyCampaignId === camp.id ||
                            !(Number(donationAmounts[camp.id]) >= 1)
                          }
                          onClick={() =>
                            void handlePatchCampaign(
                              camp.id,
                              { addCollectedEtb: Math.round(Number(donationAmounts[camp.id])) },
                              lang === 'am'
                                ? 'ልገሳው ተደምሯል።'
                                : 'Verified donation added to campaign total.',
                            )
                          }
                          className="min-h-[40px] rounded-lg bg-[#166534] px-3.5 text-xs font-semibold text-white hover:bg-[#14532D] disabled:opacity-50 cursor-pointer"
                        >
                          {lang === 'am' ? '+ ልገሳ ይጨምሩ' : '+ Add Donation'}
                        </button>
                      </div>
                    )}

                    <button
                      type="button"
                      onClick={() => {
                        setEditingReportId(editingReportId === camp.id ? null : camp.id);
                        setReportDraft(camp.expenditureReport || '');
                      }}
                      className="inline-flex min-h-[40px] items-center gap-1.5 rounded-lg border border-slate-200 dark:border-slate-800 px-3.5 text-xs font-semibold text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800/70 cursor-pointer"
                    >
                      <FileText className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>
                        {camp.expenditureReport
                          ? lang === 'am'
                            ? 'የወጪ ሪፖርት ያስተካክሉ'
                            : 'Edit Expenditure Report'
                          : lang === 'am'
                            ? 'የመጨረሻ ወጪ ሪፖርት ይጻፉ'
                            : 'Write Final Expenditure Report'}
                      </span>
                    </button>
                  </div>
                )}

                {/* Final Expenditure Report Display / Editor */}
                {editingReportId === camp.id ? (
                  <div className="space-y-2.5 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-800/60 p-4">
                    <label className="block text-xs font-semibold text-slate-800 dark:text-slate-200">
                      {lang === 'am'
                        ? 'የመጨረሻ የወጪ ሪፖርት (ለማኅበሩ ግልጽነት)'
                        : 'Final Expenditure Report (Public Transparency Record)'}
                    </label>
                    <textarea
                      rows={4}
                      value={reportDraft}
                      onChange={(e) => setReportDraft(e.target.value)}
                      placeholder={
                        lang === 'am'
                          ? 'የተሰበሰበው ገንዘብ እንዴት እንደዋለ ዝርዝር ሪፖርት እዚህ ይጻፉ...'
                          : 'Itemized breakdown of how collected ETB was spent...'
                      }
                      className="w-full rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-3 text-sm text-slate-900 dark:text-slate-100"
                    />
                    <div className="flex justify-end gap-2">
                      <button
                        type="button"
                        onClick={() => setEditingReportId(null)}
                        className="min-h-[38px] rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 px-3 text-xs font-semibold text-slate-700 dark:text-slate-300 cursor-pointer"
                      >
                        {lang === 'am' ? 'ይሰርዙ' : 'Cancel'}
                      </button>
                      <button
                        type="button"
                        disabled={busyCampaignId === camp.id}
                        onClick={() =>
                          void handlePatchCampaign(
                            camp.id,
                            { expenditureReport: reportDraft.trim() },
                            lang === 'am'
                              ? 'የወጪ ሪፖርቱ ተቀምጧል።'
                              : 'Final expenditure report saved.',
                          )
                        }
                        className="min-h-[38px] rounded-lg bg-[#166534] px-4 text-xs font-semibold text-white hover:bg-[#14532D] cursor-pointer"
                      >
                        {lang === 'am' ? 'ሪፖርቱን ያስቀምጡ' : 'Save Report'}
                      </button>
                    </div>
                  </div>
                ) : camp.expenditureReport ? (
                  <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-800/60 p-4 space-y-1">
                    <div className="text-xs font-bold text-slate-800 dark:text-slate-200">
                      {lang === 'am' ? 'የመጨረሻ የወጪ ሪፖርት' : 'Final Expenditure Report'}
                    </div>
                    <p className="text-xs leading-relaxed text-slate-700 dark:text-slate-300 whitespace-pre-wrap">
                      {camp.expenditureReport}
                    </p>
                  </div>
                ) : null}
              </article>
            );
          })}
        </div>
      )}
    </div>
  );
};
