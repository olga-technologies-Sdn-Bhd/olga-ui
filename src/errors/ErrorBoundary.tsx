import { Component, ErrorInfo, ReactElement, ReactNode } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { Button } from '../components/Button';
import { useTheme } from '../theme/ThemeContext';
import { fonts, semibold } from '../theme/typography';
import { showUnexpectedError } from './unexpectedError';

type Props = { children: ReactNode; where: string; onGoBack?: () => void };

// A screen that fails while drawing would otherwise take the whole app down.
// This keeps the failure to that screen: the dialog says something went wrong,
// and the screen offers another try (it is drawn again from scratch).
export class ErrorBoundary extends Component<Props, { failed: boolean }> {
  state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  componentDidCatch(error: Error, _info: ErrorInfo) {
    showUnexpectedError(`screen ${this.props.where}`, error);
  }

  retry = () => this.setState({ failed: false });

  render() {
    if (!this.state.failed) return this.props.children;
    return <FailedScreen onRetry={this.retry} onGoBack={this.props.onGoBack} />;
  }
}

function FailedScreen({ onRetry, onGoBack }: { onRetry: () => void; onGoBack?: () => void }) {
  const { colors } = useTheme();
  return (
    <View style={[styles.fill, { backgroundColor: colors.bg }]}>
      <Text style={[styles.title, { color: colors.text }]} accessibilityRole="header">
        This screen couldn't open
      </Text>
      <Text style={[styles.body, { color: colors.text }]}>Try again. If it keeps happening, close Ol-ga and open it again.</Text>
      <Button track="try_again" label="Try again" variant="charcoal" onPress={onRetry} />
      {onGoBack && <Button track="go_back" label="Go back" variant="ghost" onPress={onGoBack} />}
    </View>
  );
}

// screenLayout for every stack: each screen gets its own boundary.
export function screenErrorLayout({
  children,
  route,
  navigation,
}: {
  children: ReactElement;
  route: { name: string };
  navigation: { canGoBack: () => boolean; goBack: () => void };
}) {
  return (
    <ErrorBoundary where={route.name} onGoBack={navigation.canGoBack() ? navigation.goBack : undefined}>
      {children}
    </ErrorBoundary>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1, justifyContent: 'center', paddingHorizontal: 24, gap: 12 },
  title: { fontFamily: fonts.bodyRegular, fontWeight: semibold, fontSize: 20, textAlign: 'center' },
  body: { fontFamily: fonts.bodyRegular, fontSize: 16, lineHeight: 22, textAlign: 'center', marginBottom: 8 },
});
