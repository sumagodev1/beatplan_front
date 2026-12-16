/** Organization → Records of a studio entity (PHASE6_CONTRACT §2 / §11.3 / §11.5). */
import { useParams } from 'react-router';
import { RecordsWorkspace } from '@/features/studio/RecordsWorkspace';

export default function EntityRecordsPage() {
  const { entityKey = '' } = useParams();
  return <RecordsWorkspace key={entityKey} entityKey={entityKey} />;
}
