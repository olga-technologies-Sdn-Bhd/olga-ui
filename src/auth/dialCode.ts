import { I18nManager, Platform, Settings } from 'react-native';

// Country calling codes by the phone's region, so the number box can start
// with the member's own. An unlisted region leaves the box empty.
const DIAL_BY_REGION: Record<string, string> = {
  MY: '+60', IN: '+91', SG: '+65', ID: '+62', TH: '+66', VN: '+84', PH: '+63', BN: '+673',
  CN: '+86', HK: '+852', TW: '+886', JP: '+81', KR: '+82', AU: '+61', NZ: '+64',
  AE: '+971', SA: '+966', QA: '+974', PK: '+92', BD: '+880', LK: '+94', NP: '+977',
  GB: '+44', IE: '+353', DE: '+49', FR: '+33', NL: '+31', ES: '+34', CH: '+41', SE: '+46',
  US: '+1', CA: '+1', BR: '+55', ZA: '+27', NG: '+234', KE: '+254', EG: '+20',
};

// "en_MY", "en-IN", "zh-Hans_SG", or iOS's "en_US@rg=inzzzz" (region override).
export function regionOf(locale: string): string | undefined {
  const override = /[@;]rg=([a-z]{2})/i.exec(locale)?.[1];
  if (override) return override.toUpperCase();
  return /[_-]([A-Z]{2})(?![A-Za-z])/.exec(locale.split('@')[0])?.[1];
}

export function dialCodeFor(locale: string): string {
  return DIAL_BY_REGION[regionOf(locale) ?? ''] ?? '';
}

export function deviceDialCode(): string {
  try {
    const locale = Platform.OS === 'ios' ? Settings.get('AppleLocale') : I18nManager.getConstants().localeIdentifier;
    return dialCodeFor(String(locale ?? ''));
  } catch {
    return '';
  }
}

// A full number pasted or suggested after the filled-in code replaces it, and
// the leading 0 of a local number is dropped.
export function tidyPhoneInput(text: string, dial: string): string {
  const last = text.lastIndexOf('+');
  const value = last > 0 ? text.slice(last) : text;
  if (!dial || !value.startsWith(dial)) return value;
  return dial + value.slice(dial.length).replace(/^(\s*)0+/, '$1');
}

// A suggested local number can replace the whole box, code and all.
export function withDialCode(text: string, dial: string): string {
  const value = text.trim();
  return dial && value.startsWith('0') ? `${dial}${value.replace(/^0+/, '')}` : value;
}
