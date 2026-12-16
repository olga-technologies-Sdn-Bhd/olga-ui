import { setAccessTokenProvider, setMemberIdProvider } from '../src/api/client';
import { fetchVenuePhoto } from '../src/api/venuePhoto';

describe('venue photo request', () => {
  const realFetch = globalThis.fetch;
  const fetchMock = jest.fn();
  const answer = (status: number) => ({ ok: status >= 200 && status < 300, status });

  beforeEach(() => {
    fetchMock.mockReset();
    globalThis.fetch = fetchMock as unknown as typeof fetch;
    setMemberIdProvider(() => 'mem_1');
    setAccessTokenProvider(() => 'test-token');
  });
  afterEach(() => {
    globalThis.fetch = realFetch;
    setMemberIdProvider(() => null);
    setAccessTokenProvider(() => null);
  });

  it('asks with the member ID and no token first', async () => {
    fetchMock.mockResolvedValue(answer(200));
    expect(await fetchVenuePhoto('ven/1')).not.toBeNull();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toContain('/v1/venues/ven%2F1/image');
    expect(init.headers).toEqual({ 'X-Member-Id': 'mem_1' });
  });

  it('tries again with the token on 401', async () => {
    fetchMock.mockResolvedValueOnce(answer(401)).mockResolvedValueOnce(answer(200));
    expect(await fetchVenuePhoto('ven_1')).not.toBeNull();
    expect(fetchMock.mock.calls[1][1].headers).toEqual({ 'X-Member-Id': 'mem_1', Authorization: 'Bearer test-token' });
  });

  it('gives nothing for a venue without a photo, and does not retry', async () => {
    fetchMock.mockResolvedValue(answer(404));
    expect(await fetchVenuePhoto('ven_1')).toBeNull();
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});
