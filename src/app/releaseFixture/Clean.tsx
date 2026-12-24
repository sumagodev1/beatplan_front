/** Fixture: a page without sample data. */
import { useTerm } from '@/hooks';

export default function Clean() {
  return <p>{useTerm().customer}</p>;
}
