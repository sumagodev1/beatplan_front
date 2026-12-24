/** Fixture: a sample read through a relative import. */
import { getWs } from '../../store/workspaces';

export default function RelativeRead() {
  return <p>{getWs().tenantId}</p>;
}
