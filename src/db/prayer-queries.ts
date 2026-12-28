import { and, asc, eq, isNotNull } from 'drizzle-orm';
import { getEthiopianHourParts } from '../lib/ethiopian-calendar.ts';
import { db } from './index.ts';
import { members, prayerReminders, priests, users } from './schema.ts';

export interface DefaultPrayerSeed {
  prayerKey: string;
  sortOrder: number;
  nameEn: string;
  nameAm: string;
  ethiopianTimeLabel: string;
  eatHour: number;
  eatMinute: number;
  messageEn: string;
  messageAm: string;
}

const PREVIOUS_DEFAULT_AMHARIC_MESSAGES: Record<string, string> = {
  negh: 'የነግህ ጸሎት ሰዓት ደርሷል። እግዚአብሔር ቀንዎን ይባርክ።',
  selest: 'የሠለስት ጸሎት ሰዓት ደርሷል። ልብዎን ወደ እግዚአብሔር አንሥተው ይጸልዩ።',
  qetr: 'የቀትር ጸሎት ሰዓት ደርሷል። በሰላም እግዚአብሔርን ያስቡና ይጸልዩ።',
  tesat: 'የተስዓት ጸሎት ሰዓት ደርሷል። ምስጋና እያቀረቡ ይጸልዩ።',
  serk: 'የሠርክ ጸሎት ሰዓት ደርሷል። ለዕለቱ በረከት እግዚአብሔርን ያመስግኑ።',
  newam: 'የንዋም ጸሎት ሰዓት ደርሷል። እግዚአብሔር ሌሊቱን በሰላም ይጠብቅዎት።',
  menfeqe_lelit: 'የመንፈቀ ሌሊት ጸሎት ሰዓት ደርሷል። በመንፈስ ነቅተው እግዚአብሔርን ያመስግኑ።',
};

export const DEFAULT_ORTHODOX_PRAYERS: readonly DefaultPrayerSeed[] = [
  {
    prayerKey: 'negh',
    sortOrder: 1,
    nameEn: 'Negh',
    nameAm: 'ነግህ',
    ethiopianTimeLabel: '12:00 Morning',
    eatHour: 6,
    eatMinute: 0,
    messageEn: 'Time for Negh (Morning Prayer) — Remembering when our Lord stood before Pilate.',
    messageAm: 'የነግህ ጸሎት — ጌታችን በጲላጦስ ፊት የቆመበትን ሰዓት እያሰብን እንጸልይ።',
  },
  {
    prayerKey: 'selest',
    sortOrder: 2,
    nameEn: 'Selest',
    nameAm: 'ሠለስት',
    ethiopianTimeLabel: '3:00 Day',
    eatHour: 9,
    eatMinute: 0,
    messageEn: 'Time for Selest (Third Hour Prayer) — Remembering the descent of the Holy Spirit upon the Apostles.',
    messageAm: 'የሠለስት ጸሎት — መንፈስ ቅዱስ ለሐዋርያት የወረደበትን ሰዓት እያሰብን እንጸልይ።',
  },
  {
    prayerKey: 'qetr',
    sortOrder: 3,
    nameEn: 'Qetr',
    nameAm: 'ቀትር',
    ethiopianTimeLabel: '6:00 Day',
    eatHour: 12,
    eatMinute: 0,
    messageEn: 'Time for Qetr (Sixth Hour Prayer) — Remembering when our Lord was crucified on the Cross.',
    messageAm: 'የቀትር ጸሎት — ጌታችን በመስቀል ላይ የተሰቀለበትን ሰዓት እያሰብን እንጸልይ።',
  },
  {
    prayerKey: 'tesat',
    sortOrder: 4,
    nameEn: "Tes'at",
    nameAm: 'ተስዓት',
    ethiopianTimeLabel: '9:00 Day',
    eatHour: 15,
    eatMinute: 0,
    messageEn: "Time for Tes'at (Ninth Hour Prayer) — Remembering when our Lord yielded His spirit to the Father.",
    messageAm: 'የተስዓት ጸሎት — ጌታችን ነፍሱን ለአባቱ አሳልፎ የሰጠበትን ሰዓት እያሰብን እንጸልይ።',
  },
  {
    prayerKey: 'serk',
    sortOrder: 5,
    nameEn: 'Serk',
    nameAm: 'ሠርክ',
    ethiopianTimeLabel: '11:00 Evening',
    eatHour: 17,
    eatMinute: 0,
    messageEn: 'Time for Serk (Evening Prayer) — Remembering when our Lord was taken down from the Cross.',
    messageAm: 'የሠርክ ጸሎት — ጌታችን ከመስቀል የወረደበትን ሰዓት እያሰብን እንጸልይ።',
  },
  {
    prayerKey: 'newam',
    sortOrder: 6,
    nameEn: 'Newam',
    nameAm: 'ንዋም',
    ethiopianTimeLabel: '3:00 Night',
    eatHour: 21,
    eatMinute: 0,
    messageEn: 'Time for Newam (Night Prayer) — Remembering when our Lord rested in the tomb, asking for a peaceful night.',
    messageAm: 'የንዋም ጸሎት — ጌታችን በመቃብር ያረፈበትን ሰዓት እያሰብን ሰላማዊ ሌሊት እንዲሰጠን እንለምን።',
  },
  {
    prayerKey: 'menfeqe_lelit',
    sortOrder: 7,
    nameEn: 'Menfeqe Lelit',
    nameAm: 'መንፈቀ ሌሊት',
    ethiopianTimeLabel: '6:00 Night',
    eatHour: 0,
    eatMinute: 0,
    messageEn: 'Time for Menfeqe Lelit (Midnight Prayer) — Remembering the Resurrection and Second Coming of our Lord.',
    messageAm: 'የመንፈቀ ሌሊት ጸሎት — የጌታችንን ትንሣኤና ዳግም ምጽአት እያሰብን እንጸልይ።',
  },
];

let seededInProcess = false;

export async function ensureDefaultPrayerReminders() {
  if (!seededInProcess) {
    for (const item of DEFAULT_ORTHODOX_PRAYERS) {
      await db
        .insert(prayerReminders)
        .values({
          prayerKey: item.prayerKey,
          sortOrder: item.sortOrder,
          nameEn: item.nameEn,
          nameAm: item.nameAm,
          ethiopianTimeLabel: item.ethiopianTimeLabel,
          eatHour: item.eatHour,
          eatMinute: item.eatMinute,
          messageEn: item.messageEn,
          messageAm: item.messageAm,
          isEnabled: true,
        })
        .onConflictDoNothing({ target: prayerReminders.prayerKey });

      const prevAm = PREVIOUS_DEFAULT_AMHARIC_MESSAGES[item.prayerKey];
      if (prevAm) {
        await db
          .update(prayerReminders)
          .set({
            messageAm: item.messageAm,
            messageEn: item.messageEn,
            updatedAt: new Date(),
          })
          .where(
            and(
              eq(prayerReminders.prayerKey, item.prayerKey),
              eq(prayerReminders.messageAm, prevAm),
            ),
          );
      }
    }
    seededInProcess = true;
  }

  return db.select().from(prayerReminders).orderBy(asc(prayerReminders.sortOrder));
}

export async function getPrayerReminderById(id: number) {
  await ensureDefaultPrayerReminders();
  const rows = await db
    .select()
    .from(prayerReminders)
    .where(eq(prayerReminders.id, id))
    .limit(1);
  return rows[0] ?? null;
}

export async function updatePrayerReminderById(
  id: number,
  patch: {
    isEnabled?: boolean;
    eatHour?: number;
    eatMinute?: number;
    messageEn?: string;
    messageAm?: string;
  },
) {
  await ensureDefaultPrayerReminders();
  const updated = await db
    .update(prayerReminders)
    .set({
      ...(patch.isEnabled !== undefined ? { isEnabled: patch.isEnabled } : {}),
      ...(patch.eatHour !== undefined ? { eatHour: patch.eatHour } : {}),
      ...(patch.eatMinute !== undefined ? { eatMinute: patch.eatMinute } : {}),
      ...(patch.messageEn !== undefined ? { messageEn: patch.messageEn } : {}),
      ...(patch.messageAm !== undefined ? { messageAm: patch.messageAm } : {}),
      updatedAt: new Date(),
    })
    .where(eq(prayerReminders.id, id))
    .returning();

  return updated[0] ?? null;
}

export async function markPrayerReminderSent(
  id: number,
  eatDateKey: string,
  sentCount: number,
) {
  await db
    .update(prayerReminders)
    .set({
      lastSentEatDate: eatDateKey,
      lastSentCount: sentCount,
      updatedAt: new Date(),
    })
    .where(eq(prayerReminders.id, id));
}

export async function listAllPrayerTelegramChatIds(): Promise<string[]> {
  const [memberRows, userRows, priestRows] = await Promise.all([
    db
      .select({ telegramChatId: members.telegramChatId })
      .from(members)
      .where(and(eq(members.isActive, true), isNotNull(members.telegramChatId))),
    db
      .select({ telegramChatId: users.telegramChatId })
      .from(users)
      .where(and(eq(users.isActive, true), isNotNull(users.telegramChatId))),
    db
      .select({ telegramChatId: priests.telegramChatId })
      .from(priests)
      .where(and(eq(priests.isActive, true), isNotNull(priests.telegramChatId))),
  ]);

  const uniqueIds = new Set<string>();
  for (const row of [...memberRows, ...userRows, ...priestRows]) {
    const cleaned = row.telegramChatId?.trim();
    if (cleaned) uniqueIds.add(cleaned);
  }
  return Array.from(uniqueIds);
}

export function formatEatClock12h(hour24: number, minute: number): string {
  const period = hour24 >= 12 ? 'PM' : 'AM';
  const h12 = hour24 % 12 === 0 ? 12 : hour24 % 12;
  const mm = String(minute).padStart(2, '0');
  return `${h12}:${mm} ${period} EAT`;
}

export function formatPrayerReminderTelegramText(prayer: {
  sortOrder: number;
  nameEn: string;
  nameAm: string;
  ethiopianTimeLabel: string;
  eatHour: number;
  eatMinute: number;
  messageEn: string;
  messageAm: string;
}): string {
  const { ethHour, periodAm } = getEthiopianHourParts(prayer.eatHour);
  const mm = String(prayer.eatMinute).padStart(2, '0');
  const displayLine = prayer.messageAm.startsWith(`${prayer.nameAm}፦`)
    ? prayer.messageAm
    : `${prayer.nameAm}፦ ${prayer.messageAm}`;
  return [
    `🙏 *${prayer.sortOrder}. ${prayer.nameAm}*`,
    `⏰ ${periodAm} ${ethHour}:${mm} ሰዓት`,
    ``,
    displayLine,
  ].join('\n');
}

export function formatPrayerScheduleTelegramText(
  prayers: ReadonlyArray<{
    sortOrder: number;
    nameAm: string;
    eatHour: number;
    eatMinute: number;
    messageAm: string;
    isEnabled: boolean;
  }>,
): string {
  const blocks = prayers.map((p) => {
    const { ethHour, periodAm } = getEthiopianHourParts(p.eatHour);
    const mm = String(p.eatMinute).padStart(2, '0');
    const displayLine = p.messageAm.startsWith(`${p.nameAm}፦`)
      ? p.messageAm
      : `${p.nameAm}፦ ${p.messageAm}`;
    const statusSuffix = p.isEnabled ? '' : ' (ጠፍቷል)';
    return `${p.sortOrder}. *${p.nameAm}* — ⏰ ${periodAm} ${ethHour}:${mm} ሰዓት${statusSuffix}\n${displayLine}`;
  });
  return [`🙏 *ሰባቱ ጊዜያተ ጸሎት*`, ...blocks].join('\n\n');
}
