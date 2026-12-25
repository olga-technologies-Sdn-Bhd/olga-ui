import type { TurboModule } from 'react-native';
import { TurboModuleRegistry } from 'react-native';

export interface Spec extends TurboModule {
  authenticate(provider: string, nonce: string, audience: string): Promise<string>;
  clear(): Promise<void>;
}

export default TurboModuleRegistry.get<Spec>('OlgaSignIn');
