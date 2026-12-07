import { safeExternalUrl } from './api';

export interface ContactSendLinks {
  tgHref: string;
  waHref: string;
  mailHref: string;
  igHref: string;
}

export function buildContactSendLinks(
  contactInfo: string,
  messageText: string,
  emailSubject: string
): ContactSendLinks {
  const contact = (contactInfo || '').trim();
  if (!contact) {
    return { tgHref: '', waHref: '', mailHref: '', igHref: '' };
  }

  const encodedText = encodeURIComponent((messageText || '').trim().slice(0, 1800));
  const emailMatch = contact.match(/[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/);
  const contactWithoutEmails = contact.replace(
    /[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/g,
    ' '
  );

  const igMatch = contact.match(/instagram\.com\/([a-zA-Z0-9_.]+)/i);
  const extUrl = safeExternalUrl(contact);
  const igHref = igMatch
    ? `https://www.instagram.com/${igMatch[1]}/`
    : extUrl && extUrl.includes('instagram.com')
      ? extUrl
      : '';

  const isExplicitInstagramOnly =
    Boolean(igHref || /insta(?:gram)?[:\s]+@/i.test(contactWithoutEmails)) &&
    !/t\.me\/|telegram|tg[:\s]/i.test(contactWithoutEmails);

  const tgUrlMatch = contactWithoutEmails.match(/t\.me\/([a-zA-Z0-9_]{4,})/i);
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
  const mailHref = emailMatch
    ? `mailto:${emailMatch[0]}?subject=${encodeURIComponent(emailSubject)}&body=${encodedText}`
    : '';

  return { tgHref, waHref, mailHref, igHref };
}
