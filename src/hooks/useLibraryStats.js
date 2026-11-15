import { useCallback, useEffect, useState } from 'react';
import { countDocuments, totalDocumentBytes } from '../services/db/documents';

export default function useLibraryStats() {
  const [stats, setStats] = useState({ count: null, bytes: null, loading: true, error: null });

  const refresh = useCallback(async () => {
    try {
      const [count, bytes] = await Promise.all([countDocuments(), totalDocumentBytes()]);
      setStats({ count, bytes, loading: false, error: null });
    } catch (error) {
      setStats({ count: null, bytes: null, loading: false, error: error?.message || 'Database unavailable.' });
    }
  }, []);

  useEffect(() => {
    refresh();
  }, [refresh]);

  return { ...stats, refresh };
}
