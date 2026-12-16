import { Platform, Share } from 'react-native';
import ReactNativeBlobUtil from 'react-native-blob-util';
import { imageHeaders } from '../api/client';
import { CORE_API_URL } from '../config/env';

// "Download my data" (GET /v1/me/export). Only call it when the member asks:
// Core records an export request as completed when it builds the file. The
// file is personal, so it's deleted from the app as soon as it has been
// handed over, and never logged.
//
// 'saved': the member saved or shared it. 'cancelled': they closed the sheet.
// Throws if the file couldn't be fetched or saved.
export async function downloadMyData(now = new Date()): Promise<'saved' | 'cancelled'> {
  const { fs } = ReactNativeBlobUtil;
  const name = `olga-my-data-${now.toISOString().slice(0, 10)}.json`;
  const dir = `${fs.dirs.CacheDir}/my-data`;
  const path = `${dir}/${name}`;
  try {
    if (!(await fs.exists(dir))) await fs.mkdir(dir);
    const response = await ReactNativeBlobUtil.config({ path, timeout: 60000 }).fetch(
      'GET',
      `${CORE_API_URL}/v1/me/export`,
      imageHeaders(),
    );
    const { status } = response.info();
    if (status !== 200) throw new Error(`Export failed (${status})`);
    if (Platform.OS === 'android') {
      await ReactNativeBlobUtil.MediaCollection.copyToMediaStore({ name, parentFolder: '', mimeType: 'application/json' }, 'Download', path);
      return 'saved';
    }
    const result = await Share.share({ url: `file://${path}` });
    return result.action === Share.sharedAction ? 'saved' : 'cancelled';
  } finally {
    await fs.unlink(dir).catch(() => {});
  }
}
