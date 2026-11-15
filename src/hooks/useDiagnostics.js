import { useCallback, useEffect, useState } from 'react';
import { runDiagnostics } from '../services/diagnostics';

export default function useDiagnostics() {
  const [report, setReport] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);

  const run = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const result = await runDiagnostics();
      setReport(result);
    } catch (reason) {
      setError(reason?.message || 'Diagnostics failed.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    run();
  }, [run]);

  return { report, loading, error, rerun: run };
}
