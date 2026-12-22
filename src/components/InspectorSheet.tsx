import { useStore, type ToolId } from '../store';
import { Sheet } from './ui';
import { MediaPanel } from './panels/MediaPanel';
import { ClipPanel, SpeedPanel, TransitionPanel } from './panels/ClipPanels';
import { ColorPanel, TitlePanel } from './panels/TitleColorPanels';
import { EffectsPanel, KeyframePanel } from './panels/FxKeyPanels';
import { AudioPanel } from './panels/AudioPanel';

export const TOOL_TITLES: Record<ToolId, string> = {
  media: 'Media library',
  clip: 'Clip',
  transition: 'Transitions',
  title: 'Titles',
  color: 'Colour',
  effects: 'Effects',
  keyframe: 'Keyframes',
  audio: 'Audio',
  speed: 'Speed',
};

export function InspectorSheet() {
  const tool = useStore((s) => s.tool);
  const setSheetOpen = useStore((s) => s.setSheetOpen);
  return (
    <Sheet title={TOOL_TITLES[tool]} onClose={() => setSheetOpen(false)}>
      {tool === 'media' ? <MediaPanel /> : null}
      {tool === 'clip' ? <ClipPanel /> : null}
      {tool === 'transition' ? <TransitionPanel /> : null}
      {tool === 'title' ? <TitlePanel /> : null}
      {tool === 'color' ? <ColorPanel /> : null}
      {tool === 'effects' ? <EffectsPanel /> : null}
      {tool === 'keyframe' ? <KeyframePanel /> : null}
      {tool === 'audio' ? <AudioPanel /> : null}
      {tool === 'speed' ? <SpeedPanel /> : null}
    </Sheet>
  );
}
