export type NoriPose = 'idle' | 'home' | 'welcome' | 'listening' | 'thinking' | 'speaking' | 'happy' | 'worried';

// Keep separate cache entries so other avatars cannot pause the current pose's timeline.
export function NoriAvatar({ pose, size }: { pose: NoriPose; size: number }) {
  return (
    <picture className="nori-avatar" style={{ display: 'flex' }} data-pose={pose}>
      {pose !== 'idle' && (
        <source media="(prefers-reduced-motion: no-preference)" srcSet={`./nori.svg?pose=${pose}#${pose}`} />
      )}
      <img src="./nori.svg" alt="" width={size} height={size} />
    </picture>
  );
}
