import * as React from 'react';

import { VideoEngineViewProps } from './VideoEngine.types';

export default function VideoEngineView(props: VideoEngineViewProps) {
  return (
    <div>
      <iframe
        style={{ flex: 1 }}
        src={props.url}
        onLoad={() => props.onLoad({ nativeEvent: { url: props.url } })}
      />
    </div>
  );
}
