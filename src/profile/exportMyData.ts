import { Platform, Share } from 'react-native';
import ReactNativeBlobUtil from 'react-native-blob-util';
import { getMemberId, imageHeaders, newIdempotencyKey } from '../api/client';
import { CORE_API_URL } from '../config/env';
import { importedContactRecordId, looksLikeEmail, phoneForImport } from '../sci/contacts';
import { readContactSourcesForExport } from '../sci/contactSources';

export type ExportFormat = 'json' | 'csv' | 'vcf';
type ExportContact = {
  contact_record_id: string;
  contact_member_id?: string | null;
  display_name: string;
  job_title?: string | null;
  company?: string | null;
  industry?: string | null;
  city?: string | null;
  has_email: boolean;
  has_phone: boolean;
  email?: string | null;
  phone?: string | null;
};
type ExportData = {
  member_id: string;
  contacts: ExportContact[];
  connections: { status: string; member_id?: string | null; display_name?: string | null }[];
  received_messages: unknown[];
};

type ExportResult = { status: 'saved' | 'cancelled' | 'empty'; missingContactDetails: number };

const formats = {
  json: 'application/json',
  csv: 'text/csv',
  vcf: 'text/vcard',
};

// Spreadsheet applications can interpret an untrusted name as a formula.
function csvField(value: string | null | undefined): string {
  const text = value ?? '';
  const safe = /^[\s\uFEFF]*[=+\-@]/.test(text) || /^[\t\r\n]/.test(text) ? `'${text}` : text;
  return `"${safe.replace(/"/g, '""')}"`;
}

function vcardText(value: string | null | undefined): string {
  const text = Array.from(value ?? '').filter((char) => char === '\r' || char === '\n' || char === '\t' || char.charCodeAt(0) >= 32 && char.charCodeAt(0) !== 127).join('');
  return text.replace(/\\/g, '\\\\').replace(/\r\n|\r|\n/g, '\\n').replace(/[,;]/g, '\\$&');
}

// Fold lines at 75 UTF-8 octets without splitting a Unicode character.
function foldVcardLine(line: string): string {
  let result = '';
  let bytes = 0;
  for (const char of line) {
    const codePoint = char.codePointAt(0)!;
    const size = codePoint < 0x80 ? 1 : codePoint < 0x800 ? 2 : codePoint < 0x10000 ? 3 : 4;
    if (bytes + size > 75) { result += '\r\n '; bytes = 1; }
    result += char;
    bytes += size;
  }
  return result;
}

function exportContacts(data: ExportData) {
  const linkedMembers = new Set(data.contacts.map((contact) => contact.contact_member_id).filter(Boolean));
  return [
    ...data.contacts.map((contact) => ({ ...contact, source: 'Imported contact' })),
    ...data.connections.filter((connection) => connection.status === 'ACTIVE' && connection.display_name && !linkedMembers.has(connection.member_id))
      .map((connection) => ({ display_name: connection.display_name!, source: 'Ol-ga connection', email: null, phone: null, company: null, job_title: null, industry: null, city: null })),
  ];
}

function contactFile(data: ExportData, format: 'csv' | 'vcf'): string {
  const contacts = exportContacts(data);
  if (format === 'csv') {
    const rows = contacts.map((c) => [c.display_name, c.email, c.phone, c.company, c.job_title, c.industry, c.city, c.source].map(csvField).join(','));
    return '\uFEFF' + ['Name,Email,Phone,Company,Job title,Industry,City,Source', ...rows].join('\r\n') + '\r\n';
  }
  return contacts.map((c) => [
    'BEGIN:VCARD', 'VERSION:3.0', `FN:${vcardText(c.display_name)}`, `N:${vcardText(c.display_name)};;;;`,
    ...(c.email ? [`EMAIL;TYPE=INTERNET:${vcardText(c.email)}`] : []),
    ...(c.phone ? [`TEL:${vcardText(c.phone)}`] : []),
    ...(c.company ? [`ORG:${vcardText(c.company)}`] : []),
    ...(c.job_title ? [`TITLE:${vcardText(c.job_title)}`] : []),
    ...(c.city ? [`ADR:;;;${vcardText(c.city)};;;`] : []),
    'END:VCARD',
  ].map(foldVcardLine).join('\r\n')).join('\r\n') + (contacts.length ? '\r\n' : '');
}

async function enrichContacts(data: ExportData): Promise<void> {
  if (!data.contacts.some((contact) => contact.has_email || contact.has_phone)) return;
  const source = await readContactSourcesForExport(data.member_id).catch(() => []);
  // The import code derives stable IDs from the member and source record ID.
  // Only enrich a record that already belongs to this member's exported contacts.
  const byId = new Map(source.map((contact) => [importedContactRecordId(data.member_id, contact.recordID), contact]));
  for (const contact of data.contacts) {
    const original = byId.get(contact.contact_record_id);
    if (!original) continue;
    if (contact.has_email) contact.email = original.emailAddresses?.map((item) => item.email.trim()).find(looksLikeEmail);
    if (contact.has_phone) {
      const numbers = original.phoneNumbers?.map((item) => item.number.trim()).filter(Boolean) ?? [];
      contact.phone = numbers.map((number) => phoneForImport(number)).find(Boolean) ?? numbers[0];
    }
  }
}

// "Download my data" (GET /v1/me/export). Only call it when the member asks:
// Core records an export request as completed when it builds the file. The
// file is personal, so it's deleted from the app as soon as it has been
// handed over, and never logged.
//
// 'saved': the member saved or shared it. 'cancelled': they closed the sheet.
// Throws if the file couldn't be fetched or saved.
export async function downloadMyData(memberId: string, format: ExportFormat = 'json', now = new Date()): Promise<ExportResult> {
  const { fs } = ReactNativeBlobUtil;
  const name = `olga-${format === 'json' ? 'my-data' : 'contacts'}-${now.toISOString().slice(0, 10)}.${format}`;
  const dir = `${fs.dirs.CacheDir}/my-data-${newIdempotencyKey()}`;
  const path = `${dir}/${name}`;
  try {
    const headers = imageHeaders();
    if (getMemberId() !== memberId || !headers.Authorization) throw new Error('Export session unavailable');
    if (!(await fs.exists(dir))) await fs.mkdir(dir);
    const response = await ReactNativeBlobUtil.config({ path, timeout: 60000 }).fetch(
      'GET',
      `${CORE_API_URL}/v1/me/export`,
      headers,
    );
    const { status } = response.info();
    if (status !== 200) throw new Error(`Export failed (${status})`);
    const data = JSON.parse(await fs.readFile(path, 'utf8')) as ExportData;
    if (data.member_id !== memberId) throw new Error('Export member mismatch');
    if (!Array.isArray(data.contacts) || !Array.isArray(data.received_messages) || !Array.isArray(data.connections)) throw new Error('Incomplete export response');
    await enrichContacts(data);
    const missingContactDetails = data.contacts.filter((c) => c.has_email && !c.email || c.has_phone && !c.phone).length;
    if (format === 'vcf' && !exportContacts(data).length) return { status: 'empty', missingContactDetails };
    await fs.writeFile(path, format === 'json' ? JSON.stringify(data, null, 2) : contactFile(data, format), 'utf8');
    if (getMemberId() !== memberId || imageHeaders().Authorization !== headers.Authorization) throw new Error('Export session changed');
    if (Platform.OS === 'android') {
      await ReactNativeBlobUtil.MediaCollection.copyToMediaStore({ name, parentFolder: '', mimeType: formats[format] }, 'Download', path);
      return { status: 'saved', missingContactDetails };
    }
    const result = await Share.share({ url: `file://${path}` });
    return { status: result.action === Share.sharedAction ? 'saved' : 'cancelled', missingContactDetails };
  } finally {
    await fs.unlink(dir).catch(() => {});
  }
}
