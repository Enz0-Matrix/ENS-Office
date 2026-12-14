// SPDX-License-Identifier: AGPL-3.0-or-later
// Тестовый набор писем (выдуманные люди и адреса, не настоящие письма). Пока IMAP не подключён, список бесед строится из него.
import type { Mail } from './mail';

const ME = { name: 'Вы', addr: 'me@ens.test' };
const P = {
  anna: { name: 'Анна Соколова', addr: 'anna@example.test' },
  boris: { name: 'Борис Лебедев', addr: 'boris@example.test' },
  vera: { name: 'Вера Громова', addr: 'vera@example.test' },
  shop: { name: 'Магазин «Ромашка»', addr: 'news@shop.example.test' },
};
const t = (s: string): number => Date.parse(`${s}:00+03:00`);

export const FIXTURES: Mail[] = [
  // Беседа 1: отчёт, ветка с ответами разных людей и своим ответом; Outlook потерял References у одного письма (связь по теме).
  { id: 'a1@example.test', references: [], from: P.anna, to: [ME, P.boris], date: t('2026-12-10T10:02'), subject: 'Отчёт за ноябрь', mine: false, unread: false,
    text: 'Коллеги, добрый день!\nОтчёт за ноябрь во вложении. Прошу сверить цифры по закупкам до пятницы.\n\nАнна' },
  { id: 'b1@example.test', inReplyTo: 'a1@example.test', references: ['a1@example.test'], from: P.boris, to: [P.anna, ME], date: t('2026-12-10T10:40'), subject: 'Re: Отчёт за ноябрь', mine: false, unread: false,
    text: 'Анна, посмотрел. В строке 14 расхождение на 12 000.\n\n10.12.2026 10:02, Анна Соколова писала:\n> Коллеги, добрый день!\n> Отчёт за ноябрь во вложении. Прошу сверить цифры по закупкам до пятницы.\n\nБорис' },
  { id: 'm1@ens.test', inReplyTo: 'b1@example.test', references: ['a1@example.test', 'b1@example.test'], from: ME, to: [P.anna, P.boris], date: t('2026-12-10T11:05'), subject: 'Re: Отчёт за ноябрь', mine: true,
    text: 'Спасибо, Борис. Проверю строку 14 и отвечу сегодня.\n\n> Анна, посмотрел. В строке 14 расхождение на 12 000.' },
  { id: 'c1@example.test', inReplyTo: 'a1@example.test', references: ['a1@example.test'], from: P.vera, to: [P.anna, ME], date: t('2026-12-10T12:20'), subject: 'Re: Отчёт за ноябрь', mine: false, unread: true,
    text: 'У меня тоже вопрос по таблице 3: откуда взялась сумма за октябрь?' },
  { id: 'a1@example.test', references: [], from: P.anna, to: [ME, P.boris], date: t('2026-12-10T10:02'), subject: 'Отчёт за ноябрь', mine: false,
    text: 'Копия того же письма из другой папки (повтор по Message-ID, должен исчезнуть).' },
  { id: 'x9@example.test', references: [], from: P.boris, to: [ME], date: t('2026-12-11T09:15'), subject: 'RE: Отчёт за ноябрь', mine: false, unread: true,
    text: 'Письмо без заголовков связи (клиент их потерял): склеивается по теме и участникам.' },

  // Беседа 2: договор, HTML-письмо с внешней картинкой и скриптом (проверка безопасной отрисовки).
  { id: 'd1@example.test', references: [], from: P.vera, to: [ME], date: t('2026-12-09T15:30'), subject: 'Договор поставки: правки', mine: false, unread: false,
    text: 'Добрый день! Правки по договору в тексте письма ниже.',
    html: '<p>Добрый день!</p><p><b>Правки по договору</b>: п. 4.2 и п. 7.1.</p>'
      + '<p><a href="https://example.test/doc">Открыть документ</a> <a href="javascript:alert(1)">ссылка с кодом</a></p>'
      + '<img src="https://tracker.example.test/pixel.gif?u=1" width="1" height="1" alt="">'
      + '<script>document.title="взлом"</script><div onclick="alert(2)" style="background:url(https://tracker.example.test/bg.png)">Блок с обработчиком</div>' },
  { id: 'm2@ens.test', inReplyTo: 'd1@example.test', references: ['d1@example.test'], from: ME, to: [P.vera], date: t('2026-12-09T16:10'), subject: 'Re: Договор поставки: правки', mine: true,
    text: 'Вера, принято. Отправлю согласованную версию завтра.' },

  // Беседа 3: рассылка, одно письмо.
  { id: 's1@shop.example.test', references: [], from: P.shop, to: [ME], date: t('2026-12-08T08:00'), subject: 'Скидки недели', mine: false, unread: true,
    text: 'Скидки до 30% на канцелярию. Только до воскресенья.',
    html: '<h3>Скидки недели</h3><p>До 30% на канцелярию.</p><img src="https://cdn.shop.example.test/banner.png" alt="Баннер">' },

  // Беседа 4: пересылка не продолжает ветку («Fwd:» не отрезается), но сама письмо одно.
  { id: 'f1@example.test', references: [], from: P.anna, to: [ME], date: t('2026-12-07T13:45'), subject: 'Fwd: Отчёт за ноябрь', mine: false, unread: false,
    text: 'Пересылаю для архива.' },
];
