import * as Keychain from 'react-native-keychain';
import { keychainService } from '../config/env';
import type { LocalFile } from './attachments';
import { prepareUploadDirectory, removeStagedAttachment, stageAttachment, type StagedAttachment } from './attachmentOutbox';

type PendingFile = {
  local: LocalFile;
  staging: StagedAttachment;
  uploadKey: string;
  fileAssetId?: string;
  progress?: number;
};

export type PendingText = {
  message_id: string;
  idempotencyKey: string;
  body: string;
  client_sent_at: string;
  status: 'pending' | 'failed';
  attempts: number;
  retryable: boolean;
  errorText?: string;
  file?: PendingFile;
};

type Outbox = Record<string, PendingText[]>;
const MAX_PENDING = 50;
const locks = new Map<string, Promise<unknown>>();
const service = (memberId: string) => keychainService(`olga.outbox.${memberId}`);

function serial<T>(memberId: string, run: () => Promise<T>): Promise<T> {
  const next = (locks.get(memberId) ?? Promise.resolve()).catch(() => undefined).then(run);
  locks.set(memberId, next);
  const clear = () => {
    if (locks.get(memberId) === next) locks.delete(memberId);
  };
  void next.then(clear, clear);
  return next;
}

async function read(memberId: string): Promise<Outbox> {
  const stored = await Keychain.getGenericPassword({ service: service(memberId) });
  return stored ? JSON.parse(stored.password) as Outbox : {};
}

export function loadPendingText(memberId: string, conversationId: string) {
  void prepareUploadDirectory().catch(() => {});
  return serial(memberId, async () => (await read(memberId))[conversationId] ?? []);
}

function update(memberId: string, conversationId: string, change: (previous: PendingText[]) => PendingText[] | Promise<PendingText[]>) {
  return serial(memberId, async () => {
    const all = await read(memberId);
    const previous = all[conversationId] ?? [];
    const next = await change(previous);
    if (next === previous) return;
    if (next.length) all[conversationId] = next;
    else delete all[conversationId];
    if (!Object.keys(all).length) {
      const removed = await Keychain.resetGenericPassword({ service: service(memberId) });
      if (!removed) throw new Error('Could not clear chat outbox');
    } else {
      const saved = await Keychain.setGenericPassword('chat-outbox', JSON.stringify(all), {
        service: service(memberId),
        accessible: Keychain.ACCESSIBLE.WHEN_UNLOCKED_THIS_DEVICE_ONLY,
      });
      if (!saved) throw new Error('Could not save chat outbox');
    }
    await Promise.all(previous.filter((item) => item.file && !next.some((row) => row.message_id === item.message_id))
      .map((item) => removeStagedAttachment(item.message_id)));
  });
}

export function queuePendingText(memberId: string, conversationId: string, message: PendingText) {
  return update(memberId, conversationId, (items) => {
    if (items.some((item) => item.message_id === message.message_id)) return items;
    if (items.length >= MAX_PENDING) throw new Error('Chat outbox is full');
    return [...items, message];
  });
}

export async function queuePendingAttachment(
  memberId: string, conversationId: string, message: PendingText, local: LocalFile, uploadKey: string,
): Promise<PendingFile> {
  let staged: PendingFile | undefined;
  try {
    await update(memberId, conversationId, async (items) => {
      if (items.length >= MAX_PENDING) throw new Error('Chat outbox is full');
      if (items.some((item) => item.message_id === message.message_id)) throw new Error('Duplicate queued attachment');
      const staging = await stageAttachment(message.message_id, local);
      staged = { local, staging, uploadKey };
      return [...items, { ...message, file: { ...staged, local: { ...local, uri: '' } } }];
    });
  } catch (e) {
    if (staged) await removeStagedAttachment(message.message_id);
    throw e;
  }
  if (!staged) throw new Error('Attachment was not queued');
  return staged;
}

export function patchPendingText(memberId: string, conversationId: string, id: string, change: Partial<PendingText>) {
  const savedChange = change.file ? { ...change, file: { ...change.file, local: { ...change.file.local, uri: '' }, progress: undefined } } : change;
  return update(memberId, conversationId, (items) => items.some((item) => item.message_id === id)
    ? items.map((item) => item.message_id === id ? { ...item, ...savedChange } : item)
    : items);
}

export function removePendingText(memberId: string, conversationId: string, ids: ReadonlySet<string>) {
  return update(memberId, conversationId, (items) => items.some((item) => ids.has(item.message_id))
    ? items.filter((item) => !ids.has(item.message_id))
    : items);
}

export function clearPendingText(memberId: string) {
  return serial(memberId, async () => {
    const all = await read(memberId).catch(() => ({} as Outbox));
    const removed = await Keychain.resetGenericPassword({ service: service(memberId) });
    if (removed) await Promise.all(Object.values(all).flat().filter((item) => item.file).map((item) => removeStagedAttachment(item.message_id)));
    return removed;
  });
}
