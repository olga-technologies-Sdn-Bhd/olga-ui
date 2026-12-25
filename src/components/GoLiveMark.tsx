import { OlgaMark } from './OlgaMark';

type Props = {
  size?: number;
  color: string;
  // Off: the dot waits at the opening, outside the ring. Live: it has stepped
  // into the middle. State comes from the dot's position, never its colour.
  live?: boolean;
  // Dot colour; defaults to the ring colour (single-colour mark).
  dotColor?: string;
};

// Go Live uses the canonical O mark. `live` remains part of the public props
// because search state is expressed by the surrounding green treatment.
export function GoLiveMark({ size = 24, color, dotColor }: Props) {
  return <OlgaMark size={size} color={dotColor ?? color} />;
}
