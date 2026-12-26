import { useRef, useState } from 'react';
import { Platform } from 'react-native';
import { usePreventRemove } from '@react-navigation/native';
import { getMemberId } from '../api/client';
import { showDialog } from '../components/DialogHost';
import { downloadMyData } from './exportMyData';
import type { ExportFormat } from './exportMyData';

export type ExportNotice = { status: 'saved' | 'empty' | 'failed'; title: string; message: string };

export function useDataExport(memberId: string | null | undefined, onResult?: (notice: ExportNotice) => void) {
  const [exporting, setExporting] = useState(false);
  const busy = useRef(false);
  usePreventRemove(exporting && Boolean(memberId), () => {});

  function notify(status: ExportNotice['status'], title: string, message: string) {
    if (onResult) onResult({ status, title, message });
    else showDialog(title, message);
  }

  async function download(format: ExportFormat) {
    if (!memberId || busy.current || getMemberId() !== memberId) return;
    busy.current = true;
    setExporting(true);
    try {
      const result = await downloadMyData(memberId, format);
      if (getMemberId() !== memberId) return;
      if (result.status === 'saved') {
        const location = Platform.OS === 'android' ? 'Your file is in your Downloads folder.' : 'Your data file was saved or shared.';
        const details = result.missingContactDetails ? ` Phone numbers or email addresses were unavailable for ${result.missingContactDetails} imported contacts.` : '';
        notify('saved', 'Export ready', location + details);
      } else if (result.status === 'empty') {
        notify('empty', 'No contacts to download', 'Your account has no imported contacts or active connections available for export.');
      }
    } catch {
      if (getMemberId() === memberId) notify('failed', "Couldn't download your data", 'Check your connection and try again.');
    } finally {
      busy.current = false;
      setExporting(false);
    }
  }

  function chooseFormat() {
    if (!memberId || busy.current) return;
    showDialog('Download my data', 'Choose a file format. Contact phone numbers and email addresses are included when available from your connected address books.', [
      { text: 'All data (JSON)', onPress: () => void download('json') },
      { text: 'Contacts for Excel (CSV)', onPress: () => void download('csv') },
      { text: 'Contacts for address book (vCard)', onPress: () => void download('vcf') },
      { text: 'Cancel', style: 'cancel' },
    ]);
  }

  return { exporting, chooseFormat };
}
