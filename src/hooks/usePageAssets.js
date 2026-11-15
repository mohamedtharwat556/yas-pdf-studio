import { useEffect, useMemo, useRef, useState } from 'react';
import { SHEET_KINDS } from '../engines/pages';
import { readAsset } from '../services/db/assets';

// The bytes behind the pictures the reader lifted into the sequence, fetched only for the sheets that
// are on screen and only once each. The map is what a picture sheet is drawn from: the sheet already
// knows how big the page is, so nothing waits on this except the painting itself.
export default function usePageAssets(sheets) {
  const [urls, setUrls] = useState({});
  const urlsRef = useRef({});

  // One key for the whole set, so the effect runs when a picture enters or leaves the sequence rather
  // than on every render of an array that is rebuilt each time.
  const wanted = useMemo(() => {
    const ids = [];
    for (const sheet of Array.isArray(sheets) ? sheets : []) {
      if (sheet?.kind === SHEET_KINDS.image && sheet.assetId && !ids.includes(sheet.assetId)) ids.push(sheet.assetId);
    }
    return ids.sort().join('|');
  }, [sheets]);

  useEffect(() => {
    const ids = wanted ? wanted.split('|') : [];
    const missing = ids.filter((id) => !urlsRef.current[id]);
    if (!missing.length) return undefined;
    let disposed = false;
    (async () => {
      const fetched = {};
      for (const id of missing) {
        try {
          const row = await readAsset(id);
          if (row?.blob) fetched[id] = URL.createObjectURL(row.blob);
        } catch {
          // A picture that cannot be read leaves its page blank rather than taking the document down.
        }
      }
      if (disposed) {
        for (const url of Object.values(fetched)) URL.revokeObjectURL(url);
        return;
      }
      const next = { ...urlsRef.current, ...fetched };
      urlsRef.current = next;
      setUrls(next);
    })();
    return () => {
      disposed = true;
    };
  }, [wanted]);

  useEffect(
    () => () => {
      for (const url of Object.values(urlsRef.current)) URL.revokeObjectURL(url);
      urlsRef.current = {};
    },
    []
  );

  return urls;
}
