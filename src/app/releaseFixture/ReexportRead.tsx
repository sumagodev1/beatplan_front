/** Fixture: a sample read through a re-export in another module. */
import { useWorkspace } from './sampleBridge';

export default function ReexportRead() {
  return <p>{useWorkspace().tenantId}</p>;
}
