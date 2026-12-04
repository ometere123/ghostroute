// <DemoPage /> at /demo: the local-only Demo_Journey on its own page. No network writes. "Start a real route" opens /create.
import { useNavigate } from 'react-router';
import { DemoJourney } from '../../components/DemoJourney';

export function DemoPage() {
  const navigate = useNavigate();
  return (
    <div className="mx-auto w-full max-w-3xl px-4 py-6">
      <h1 className="mb-4 text-3xl font-extrabold text-inkCharcoal">Try a demo</h1>
      <DemoJourney onStartRealRoute={() => navigate('/create')} />
    </div>
  );
}
