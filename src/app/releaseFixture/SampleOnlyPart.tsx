/** Fixture: a sample part loaded through sampleOnly() (mock mode only) is not a live sample read. */
import { sampleOnly } from '@/lib/sampleOnly';

const Part = sampleOnly(() => import('./RelativeRead'));

export default function SampleOnlyPart() {
  return <Part />;
}
