import { Share } from 'react-native';
import { downloadMyData } from '../src/profile/exportMyData';

const mockFetch = jest.fn();
const mockUnlink = jest.fn();
jest.mock('react-native-blob-util', () => ({
  __esModule: true,
  default: {
    fs: {
      dirs: { CacheDir: '/cache' },
      exists: async () => false,
      mkdir: async () => undefined,
      unlink: (path: string) => mockUnlink(path),
    },
    config: () => ({ fetch: (...args: unknown[]) => mockFetch(...args) }),
  },
}));

describe('download my data', () => {
  const share = jest.spyOn(Share, 'share');
  const status = (code: number) => ({ info: () => ({ status: code }) });
  const day = new Date('2026-12-16T10:00:00Z');

  beforeEach(() => {
    mockFetch.mockReset();
    mockUnlink.mockReset().mockResolvedValue(undefined);
    share.mockReset();
  });

  it('hands the file to the share sheet, then deletes it', async () => {
    mockFetch.mockResolvedValue(status(200));
    share.mockResolvedValue({ action: Share.sharedAction, activityType: undefined });
    await expect(downloadMyData(day)).resolves.toBe('saved');
    expect(share).toHaveBeenCalledWith({ url: 'file:///cache/my-data/olga-my-data-2026-12-16.json' });
    expect(mockUnlink).toHaveBeenCalledWith('/cache/my-data');
  });

  it('is not a success if the member closes the sheet', async () => {
    mockFetch.mockResolvedValue(status(200));
    share.mockResolvedValue({ action: Share.dismissedAction, activityType: undefined });
    await expect(downloadMyData(day)).resolves.toBe('cancelled');
    expect(mockUnlink).toHaveBeenCalledWith('/cache/my-data');
  });

  it('shares nothing when the server refuses, and still cleans up', async () => {
    mockFetch.mockResolvedValue(status(401));
    await expect(downloadMyData(day)).rejects.toThrow('Export failed (401)');
    expect(share).not.toHaveBeenCalled();
    expect(mockUnlink).toHaveBeenCalledWith('/cache/my-data');
  });
});
