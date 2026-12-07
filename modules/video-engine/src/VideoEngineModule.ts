import { NativeModule, requireNativeModule } from 'expo';

import { VideoEngineModuleEvents } from './VideoEngine.types';

declare class VideoEngineModule extends NativeModule<VideoEngineModuleEvents> {
  PI: number;
  hello(): string;
  setValueAsync(value: string): Promise<void>;
}

// This call loads the native module object from the JSI.
export default requireNativeModule<VideoEngineModule>('VideoEngine');
