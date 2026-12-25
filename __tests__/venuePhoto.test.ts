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

  it('uses only the session bearer on the first request', async () => {
    fetchMock.mockResolvedValue(answer(200));
    expect(await fetchVenuePhoto('ven/1')).not.toBeNull();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toContain('/v1/venues/ven%2F1/image');
    expect(init.headers).toEqual({ Authorization: 'Bearer test-token' });
  });

  it('returns no photo on 401 without retrying with another identity', async () => {
    fetchMock.mockResolvedValue(answer(401));
    expect(await fetchVenuePhoto('ven_1')).toBeNull();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock.mock.calls[0][1].headers).toEqual({ Authorization: 'Bearer test-token' });
  });

  it('gives nothing for a venue without a photo, and does not retry', async () => {
    fetchMock.mockResolvedValue(answer(404));
    expect(await fetchVenuePhoto('ven_1')).toBeNull();
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});
