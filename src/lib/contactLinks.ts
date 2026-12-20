import { safeExternalUrl } from './api';

export interface ContactSendLinks {
  tgHref: string;
  waHref: string;
  viberHref: string;
  smsHref: string;
  telHref: string;
  mailHref: string;
  igHref: string;
  fbHref: string;
  portalHref: string;
  portalLabel: string;
  hint: string;
}

export function buildContactSendLinks(
  contactInfo: string,
  messageText: string,
  emailSubject: string
): ContactSendLinks {
  const contact = (contactInfo || '').trim();
  if (!contact) {
    return {
      tgHref: '',
      waHref: '',
      viberHref: '',
      smsHref: '',
      telHref: '',
      mailHref: '',
      igHref: '',
      fbHref: '',
      portalHref: '',
      portalLabel: '',
      hint: 'Контакт не вказано — додайте телефон, @telegram, email або посилання в картці клієнта.',
    };
  }

  const encodedText = encodeURIComponent((messageText || '').trim().slice(0, 1800));
  const emailMatch = contact.match(/[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/);
  const contactWithoutEmails = contact.replace(
    /[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/g,
    ' '
  );

  const igMatch = contact.match(/instagram\.com\/([a-zA-Z0-9_.]+)/i);
  const fbMatch = contact.match(/facebook\.com\/([a-zA-Z0-9_.]+)/i);
  const extUrl = safeExternalUrl(contact);

  const igHref = igMatch
    ? `https://www.instagram.com/${igMatch[1]}/`
    : extUrl && extUrl.includes('instagram.com')
      ? extUrl
      : '';
  const fbHref = fbMatch
    ? `https://www.facebook.com/${fbMatch[1]}`
    : extUrl && extUrl.includes('facebook.com')
      ? extUrl
      : '';

  const isExplicitInstagramOnly =
    Boolean(igHref || /insta(?:gram)?[:\s]+@/i.test(contactWithoutEmails)) &&
    !/t\.me\/|telegram|tg[:\s]/i.test(contactWithoutEmails);

  const tgUrlMatch = contactWithoutEmails.match(/(?:t\.me|telegram\.me)\/([a-zA-Z0-9_]{4,})/i);
  const atHandleMatch = !isExplicitInstagramOnly
    ? contactWithoutEmails.match(/(?:^|[\s,;:(])@([a-zA-Z0-9_]{4,})/i)
    : null;
  const tgHandle = tgUrlMatch?.[1] || atHandleMatch?.[1] || '';

  const phoneMatch = contactWithoutEmails.match(/(?:\+?\d[\d\s\-()]{8,16}\d)/);
  const rawDigits = phoneMatch ? phoneMatch[0].replace(/[^\d]/g, '') : '';
  const phoneIntl =
    rawDigits.length === 10 && rawDigits.startsWith('0')
      ? `38${rawDigits}`
      : rawDigits.length >= 10 && rawDigits.length <= 15
        ? rawDigits
        : '';

  const tgHref = tgHandle
    ? `https://t.me/${tgHandle}?text=${encodedText}`
    : phoneIntl
      ? `https://t.me/+${phoneIntl}?text=${encodedText}`
      : '';
  const waHref = phoneIntl ? `https://wa.me/${phoneIntl}?text=${encodedText}` : '';
  const viberHref = phoneIntl ? `viber://chat?number=%2B${phoneIntl}` : '';
  const smsHref = phoneIntl ? `sms:+${phoneIntl}?body=${encodedText}` : '';
  const telHref = phoneIntl ? `tel:+${phoneIntl}` : '';
  const mailHref = emailMatch
    ? `mailto:${emailMatch[0]}?subject=${encodeURIComponent(emailSubject)}&body=${encodedText}`
    : '';

  // Detect any external project/exchange/website URL (e.g., Freelancehunt, Prozorro, company website)
  const rawUrls = contact.match(/https?:\/\/[^\s,;)"'<>]+/gi) || [];
  let portalHref = '';
  for (const candidate of rawUrls) {
    const safe = safeExternalUrl(candidate);
    if (!safe) continue;
    const low = safe.toLowerCase();
    if (
      low.includes('t.me/') ||
      low.includes('telegram.me/') ||
      low.includes('instagram.com/') ||
      low.includes('facebook.com/')
    ) {
      continue;
    }
    portalHref = safe;
    break;
  }

  const isBoardOrTender =
    /freelancehunt|freelance\.ua|kabanchik|prozorro|upwork|work\.ua|rabota/i.test(portalHref);
  const portalLabel = portalHref
    ? isBoardOrTender
      ? 'Відкрити проєкт на біржі (текст скопіюється)'
      : 'Відкрити сайт клієнта (текст скопіюється)'
    : '';

  const hasDirectMessengerOrMail = Boolean(tgHref || waHref || mailHref || igHref || fbHref);
  let hint = '';
  if (!hasDirectMessengerOrMail && portalHref) {
    hint = isBoardOrTender
      ? 'Прямий телефон або Telegram автор не залишив — натисніть «Відкрити проєкт на біржі», текст скопіюється в буфер, вставте його у форму відгуку.'
      : 'Прямий месенджер не вказано — натисніть «Відкрити сайт клієнта», текст скопіюється, щоб надіслати через форму контактів на сайті.';
  } else if (!hasDirectMessengerOrMail && !portalHref) {
    hint =
      'У цьому контакті немає телефону, @telegram чи email — відредагуйте поле контакту клієнта або натисніть «Копіювати».';
  }

  return {
    tgHref,
    waHref,
    viberHref,
    smsHref,
    telHref,
    mailHref,
    igHref,
    fbHref,
    portalHref,
    portalLabel,
    hint,
  };
}
