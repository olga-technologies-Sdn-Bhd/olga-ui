import { useEffect, useState } from 'react';
import { Image, StyleSheet, View, ViewStyle } from 'react-native';
import { loadVenuePhoto } from '../api/venuePhoto';
import { PlacePicture } from './PlacePicture';

type Props = {
  // No ID (a custom venue or a sample place): the placeholder only.
  venueId?: string;
  tones: [string, string];
  style?: ViewStyle;
  glow?: number;
  // Darkens the photo a little, for a white back button on top of it.
  shade?: boolean;
};

// The venue's photo when it has an approved one, over the usual placeholder.
export function VenuePicture({ venueId, tones, style, glow, shade }: Props) {
  const [photo, setPhoto] = useState<{ id: string; uri: string } | null>(null);
  useEffect(() => {
    if (!venueId || venueId.startsWith('plc_')) return;
    const controller = new AbortController();
    loadVenuePhoto(venueId, controller.signal).then((uri) => {
      if (uri && !controller.signal.aborted) setPhoto({ id: venueId, uri });
    });
    return () => controller.abort();
  }, [venueId]);

  return (
    <View style={[styles.box, style]}>
      <PlacePicture tones={tones} glow={glow} style={styles.fill} />
      {photo && photo.id === venueId && (
        <>
          <Image source={{ uri: photo.uri }} style={styles.fill} resizeMode="cover" accessibilityIgnoresInvertColors />
          {shade && <View style={[styles.fill, styles.shade]} />}
        </>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  box: { overflow: 'hidden' },
  fill: { position: 'absolute', top: 0, left: 0, right: 0, bottom: 0 },
  shade: { backgroundColor: 'rgba(0,0,0,0.22)' },
});
