import { requireNativeView } from 'expo';
import * as React from 'react';

import { VideoEngineViewProps } from './VideoEngine.types';

const NativeView: React.ComponentType<VideoEngineViewProps> =
  requireNativeView('VideoEngine');

export default function VideoEngineView(props: VideoEngineViewProps) {
  return <NativeView {...props} />;
}
