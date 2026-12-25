import type { TurboModule } from 'react-native';
import { TurboModuleRegistry } from 'react-native';

export interface Spec extends TurboModule {
  recover(browserUrl: string, callbackScheme: string): Promise<string>;
  complete(): Promise<void>;
}

export default TurboModuleRegistry.get<Spec>('OlgaDeferredCheckIn');
