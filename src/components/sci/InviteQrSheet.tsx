import { StyleSheet, View } from 'react-native';
import { BottomSheet } from '../BottomSheet';
import { QrCode } from '../QrCode';

// One person's invitation link as a code they can scan from the member's screen.
export function InviteQrSheet({ link, onClose }: { link: { name: string; url: string } | null; onClose: () => void }) {
  return (
    <BottomSheet
      visible={!!link}
      onClose={onClose}
      title={link?.name ? `Invite ${link.name}` : 'Invitation'}
      subtitle="Ask them to scan this with their phone’s camera. The code is only for them."
    >
      {link && (
        <View style={styles.code}>
          <QrCode value={link.url} size={248} accessibilityLabel={`QR code invitation for ${link.name}`} />
        </View>
      )}
    </BottomSheet>
  );
}

const styles = StyleSheet.create({ code: { alignItems: 'center', paddingVertical: 12 } });
