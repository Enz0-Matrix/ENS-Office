// SPDX-License-Identifier: AGPL-3.0-or-later
// Модель письма ENS-Dialog (ADR-037). Поля как в заголовках RFC 5322; разбор настоящих писем появится вместе с IMAP.

export interface Address { name: string; addr: string }

export interface Attachment { name: string; mime: string; size: number; index: number }

export interface Hdr { name: string; value: string; decoded?: string | null }

export interface Mail {
  /** Message-ID без угловых скобок. */
  id: string;
  inReplyTo?: string;
  references: string[];
  from: Address;
  to: Address[];
  cc?: Address[];
  /** Время в миллисекундах (UTC). */
  date: number;
  subject: string;
  text: string;
  html?: string;
  /** Письмо отправлено пользователем (папка «Отправленные»). */
  mine: boolean;
  unread?: boolean;
  /** Флажок. */
  flagged?: boolean;
  /** UID письма в папке на сервере (для вложений); у тестовых писем нет. */
  uid?: number;
  attachments?: Attachment[];
  /** Папка на сервере (для вложений). */
  folder?: string;
  /** Служебные заголовки (без тела) для отладки связей; у тестовых писем собираются из полей. */
  headers?: Hdr[];
}

export interface Conversation {
  id: string;
  subject: string;
  /** По времени, старые первыми. */
  mails: Mail[];
  /** id письма → id письма, на которое оно отвечает (только внутри беседы). */
  parent: Map<string, string>;
  /** id писем, у которых родитель не из заголовков, а предположен по теме и участникам. */
  guessed: Set<string>;
  /** Часть писем склеена по теме и участникам, а не по заголовкам. */
  bySubject: boolean;
  last: number;
  unread: number;
  participants: Address[];
}
