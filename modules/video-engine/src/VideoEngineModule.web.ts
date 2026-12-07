import { registerWebModule, NativeModule } from 'expo';

import { ChangeEventPayload } from './VideoEngine.types';

type VideoEngineModuleEvents = {
  onChange: (params: ChangeEventPayload) => void;
}

class VideoEngineModule extends NativeModule<VideoEngineModuleEvents> {
  PI = Math.PI;
  async setValueAsync(value: string): Promise<void> {
    this.emit('onChange', { value });
  }
  hello() {
    return 'Hello world! 👋';
  }
};

export default registerWebModule(VideoEngineModule, 'VideoEngineModule');
