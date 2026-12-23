// SPDX-License-Identifier: AGPL-3.0-or-later
// «У. Болт» в ENS-Dialog: что он замечает в письме до отправки. Сам помощник общий (app/shared/src/bolt.ts).
import { boltComplain, configureBolt } from '../../shared/src/bolt';

configureBolt({
  idle: [
    'Перечитайте письмо глазами того, кто его получит в пятницу вечером.',
    '«Ответить всем» — не всегда всем нужно. Мне, например, никогда не нужно.',
    'Тема письма — это единственное, что точно прочитают.',
    'Сердитое письмо лучше отправить завтра. А лучше не отправлять.',
  ],
});

export interface MailDraft { subject: string; text: string; to: string[]; files: number; reply: boolean }

/** Первое замечание к черновику или null. Цитаты («>») не считаются: это чужие слова. */
export function mailSlip(d: MailDraft): string | null {
  const own = d.text.split('\n').filter((l) => !l.startsWith('>')).join('\n');
  if (d.files === 0 && /во вложени|прикреп|прилага|приклады/i.test(own)) return 'В письме обещано вложение, а файла нет. Классика.';
  if (!d.reply && d.to.length && own.trim() && !d.subject.trim()) return 'Темы нет. Такие письма открывают последними, если открывают.';
  if (d.to.length > 10) return `Адресатов: ${d.to.length}. Уверены, что это всем?`;
  return null;
}

export function boltMail(d: MailDraft): void {
  const slip = mailSlip(d);
  boltComplain(`mail:${slip}`, slip);
}
