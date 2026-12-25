import { Share } from 'react-native';
import { downloadMyData } from '../src/profile/exportMyData';
import { importedContactRecordId } from '../src/sci/contacts';

const mockFetch = jest.fn();
const mockUnlink = jest.fn();
const mockReadFile = jest.fn();
const mockWriteFile = jest.fn();
const mockReadContactSources = jest.fn();
jest.mock('../src/api/client', () => ({
  getMemberId: () => 'member-a',
  imageHeaders: () => ({ Authorization: 'Bearer test-token' }),
  newIdempotencyKey: () => 'test-export',
}));
jest.mock('../src/sci/contactSources', () => ({
  readContactSourcesForExport: (...args: unknown[]) => mockReadContactSources(...args),
}));
jest.mock('react-native-blob-util', () => ({
  __esModule: true,
  default: {
    fs: {
      dirs: { CacheDir: '/cache' },
      exists: async () => false,
      mkdir: async () => undefined,
      unlink: (path: string) => mockUnlink(path),
      readFile: (...args: unknown[]) => mockReadFile(...args),
      writeFile: (...args: unknown[]) => mockWriteFile(...args),
    },
    config: () => ({ fetch: (...args: unknown[]) => mockFetch(...args) }),
  },
}));

describe('download my data', () => {
  const share = jest.spyOn(Share, 'share');
  const status = (code: number) => ({ info: () => ({ status: code }) });
  const day = new Date('2026-12-16T10:00:00Z');
  const data = { member_id: 'member-a', contacts: [], connections: [], received_messages: [] };
  const directory = '/cache/my-data-test-export';

  beforeEach(() => {
    mockFetch.mockReset();
    mockUnlink.mockReset().mockResolvedValue(undefined);
    mockReadFile.mockReset().mockResolvedValue(JSON.stringify(data));
    mockWriteFile.mockReset().mockResolvedValue(undefined);
    mockReadContactSources.mockReset().mockResolvedValue([]);
    share.mockReset();
  });

  it('hands the file to the share sheet, then deletes it', async () => {
    mockFetch.mockResolvedValue(status(200));
    share.mockResolvedValue({ action: Share.sharedAction, activityType: undefined });
    await expect(downloadMyData('member-a', 'json', day)).resolves.toEqual({ status: 'saved', missingContactDetails: 0 });
    expect(share).toHaveBeenCalledWith({ url: `file://${directory}/olga-my-data-2026-12-16.json` });
    expect(mockUnlink).toHaveBeenCalledWith(directory);
  });

  it('is not a success if the member closes the sheet', async () => {
    mockFetch.mockResolvedValue(status(200));
    share.mockResolvedValue({ action: Share.dismissedAction, activityType: undefined });
    await expect(downloadMyData('member-a', 'json', day)).resolves.toEqual({ status: 'cancelled', missingContactDetails: 0 });
    expect(mockUnlink).toHaveBeenCalledWith(directory);
  });

  it('shares nothing when the server refuses, and still cleans up', async () => {
    mockFetch.mockResolvedValue(status(401));
    await expect(downloadMyData('member-a', 'json', day)).rejects.toThrow('Export failed (401)');
    expect(share).not.toHaveBeenCalled();
    expect(mockUnlink).toHaveBeenCalledWith(directory);
  });

  it('writes safe CSV and vCard records using only matched imported contacts', async () => {
    const recordId = importedContactRecordId('member-a', 'source-a');
    mockReadFile.mockResolvedValue(JSON.stringify({ ...data, contacts: [{
      contact_record_id: recordId, contact_member_id: 'member-b', display_name: '=Name, Jr.', company: 'A;B', has_email: true, has_phone: true,
    }], connections: [
      { member_id: 'member-b', display_name: 'Duplicate connection', status: 'ACTIVE' },
      { member_id: 'member-c', display_name: 'Professional connection', status: 'ACTIVE' },
      { member_id: 'member-d', display_name: 'Disconnected member', status: 'DISCONNECTED' },
    ] }));
    mockReadContactSources.mockResolvedValue([
      { recordID: 'source-a', emailAddresses: [{ email: 'a@example.com' }], phoneNumbers: [{ number: '+14155551234' }] },
      { recordID: 'source-b', emailAddresses: [{ email: 'unrelated@example.com' }] },
    ]);
    mockFetch.mockResolvedValue(status(200));
    share.mockResolvedValue({ action: Share.sharedAction, activityType: undefined });

    await downloadMyData('member-a', 'csv', day);
    const csv = mockWriteFile.mock.calls[0][1] as string;
    expect(csv).toContain('"\'=Name, Jr."');
    expect(csv).toContain('a@example.com');
    expect(csv).not.toContain('unrelated@example.com');
    expect(csv).not.toContain('Duplicate connection');
    expect(csv).toContain('Professional connection');
    expect(csv).not.toContain('Disconnected member');

    await downloadMyData('member-a', 'vcf', day);
    const vcf = mockWriteFile.mock.calls[1][1] as string;
    expect(vcf).toContain('FN:=Name\\, Jr.\r\n');
    expect(vcf).toContain('ORG:A\\;B\r\n');
    expect(vcf).toContain('TEL:+14155551234\r\n');
    expect(vcf).not.toContain('unrelated@example.com');
    expect(vcf).not.toContain('Duplicate connection');
    expect(vcf).toContain('FN:Professional connection\r\n');
  });

  it('reports identifiers unavailable from the connected address books', async () => {
    mockReadFile.mockResolvedValue(JSON.stringify({ ...data, contacts: [{
      contact_record_id: 'unavailable', display_name: 'Contact', has_email: true, has_phone: false,
    }] }));
    mockFetch.mockResolvedValue(status(200));
    share.mockResolvedValue({ action: Share.sharedAction, activityType: undefined });
    await expect(downloadMyData('member-a', 'vcf', day)).resolves.toEqual({ status: 'saved', missingContactDetails: 1 });
  });
});
