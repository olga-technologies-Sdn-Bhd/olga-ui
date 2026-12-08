import { xchacha20poly1305 } from '@noble/ciphers/chacha';
import { keepLocalCopy } from '@react-native-documents/picker';
import ReactNativeBlobUtil from 'react-native-blob-util';
import { newIdempotencyKey } from '../api/client';
import { secureRandomBase64 } from '../bluetooth/bleDiscovery';
import { MAX_FILE_BYTES, MAX_VOICE_BYTES, type LocalFile } from './attachments';
import { fromBase64, toBase64 } from './crypto';

export type StagedAttachment = { key: string; nonce: string };

const fs = ReactNativeBlobUtil.fs;
const durableDir = () => `${fs.dirs.DocumentDir}/chat-outbox`;
const temporaryDir = () => `${fs.dirs.CacheDir}/chat-outbox-upload`;
let temporaryReady: Promise<void> | undefined;

function filePath(dir: string, id: string) {
  if (!/^[\da-f-]{36}$/i.test(id)) throw new Error('Invalid queued attachment ID');
  return `${dir}/${id}`;
}

async function ensureDirectory(dir: string) {
  if (await fs.exists(dir)) return;
  try {
    await fs.mkdir(dir);
  } catch (e) {
    if (!(await fs.exists(dir))) throw e;
  }
}

export function prepareUploadDirectory() {
  // Once per JS session, remove temporary plaintext left by a stopped app.
  temporaryReady ??= (async () => {
    const dir = temporaryDir();
    await ensureDirectory(dir);
    const entries = await fs.ls(dir);
    await Promise.all(entries.filter((id) => /^[\da-f-]{36}$/i.test(id)).map((id) => fs.unlink(filePath(dir, id))));
  })().catch((e) => {
    temporaryReady = undefined;
    throw e;
  });
  return temporaryReady;
}

export async function stageAttachment(id: string, file: LocalFile): Promise<StagedAttachment> {
  const limit = file.type.startsWith('audio/') ? MAX_VOICE_BYTES : MAX_FILE_BYTES;
  let uri = file.uri;
  const needsCopy = uri.startsWith('content://');
  if (needsCopy) {
    const [copy] = await keepLocalCopy({ files: [{ uri, fileName: id }], destination: 'cachesDirectory' });
    if (copy?.status !== 'success') throw new Error('Could not read selected attachment');
    uri = copy.localUri;
  }
  const source = uri.startsWith('file://') ? decodeURIComponent(uri.slice(7)) : uri;
  let data: Uint8Array;
  try {
    const { size } = await fs.stat(source);
    if (!(Number(size) > 0 && Number(size) <= limit)) throw new Error('Invalid size for queued attachment');
    data = fromBase64(await fs.readFile(source, 'base64'));
    if (!data.length || data.length > limit) throw new Error('Invalid size for queued attachment');
  } finally {
    if (needsCopy) await fs.unlink(source).catch(() => {});
  }
  const key = secureRandomBase64(32);
  const nonce = secureRandomBase64(24);
  if (!key || !nonce) throw new Error('No secure random source');
  const ciphertext = xchacha20poly1305(fromBase64(key), fromBase64(nonce)).encrypt(data);
  await ensureDirectory(durableDir());
  const path = filePath(durableDir(), id);
  try {
    await fs.writeFile(path, toBase64(ciphertext), 'base64');
  } catch (e) {
    await fs.unlink(path).catch(() => {});
    throw e;
  }
  return { key, nonce };
}

export class StagedAttachmentUnavailable extends Error {}

export async function openStagedAttachment(id: string, file: LocalFile, staging: StagedAttachment) {
  const encryptedPath = filePath(durableDir(), id);
  if (!(await fs.exists(encryptedPath))) throw new StagedAttachmentUnavailable();
  const encoded = await fs.readFile(encryptedPath, 'base64');
  let data: Uint8Array;
  try {
    data = xchacha20poly1305(fromBase64(staging.key), fromBase64(staging.nonce)).decrypt(fromBase64(encoded));
  } catch {
    throw new StagedAttachmentUnavailable();
  }
  await prepareUploadDirectory();
  const path = filePath(temporaryDir(), newIdempotencyKey());
  try {
    await fs.writeFile(path, toBase64(data), 'base64');
  } catch (e) {
    await fs.unlink(path).catch(() => {});
    throw e;
  }
  return {
    local: { ...file, uri: `file://${path}` },
    release: () => fs.unlink(path).catch(() => {}),
  };
}

export async function removeStagedAttachment(id: string) {
  await fs.unlink(filePath(durableDir(), id)).catch(() => {});
}
