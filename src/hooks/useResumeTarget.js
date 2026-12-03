import { useEffect, useState } from 'react';
import { getDocument } from '../services/db/documents';
import { loadLastOpenedDocument, loadReadingPosition } from '../services/db/positions';

// The viewer already restores the page of a document it opens; what it cannot know is which document
// that was. This hook answers exactly that question, so the home screen can offer one tap back into the
// lesson that was left open. Everything it reads is local, and a document that has since been deleted
// simply produces no target instead of a card that opens nothing.
export default function useResumeTarget() {
  const [state, setState] = useState({ target: null, loading: true });

  useEffect(() => {
    let active = true;

    (async () => {
      try {
        const last = await loadLastOpenedDocument();
        const record = last?.documentId ? await getDocument(last.documentId) : null;
        if (!record?.id) {
          if (active) setState({ target: null, loading: false });
          return;
        }
        const position = await loadReadingPosition(record.id);
        if (!active) return;
        const { blob, ...meta } = record;
        setState({
          target: {
            document: meta,
            page: Number.isFinite(position?.page) ? position.page : 1,
            withinPage: Number(position?.withinPage) || 0,
            openedAt: Number.isFinite(last?.at) ? last.at : null,
          },
          loading: false,
        });
      } catch {
        // A library that cannot be read is already reported by the screens that own it; the card is
        // simply not offered rather than raising a second failure for the same cause.
        if (active) setState({ target: null, loading: false });
      }
    })();

    return () => {
      active = false;
    };
  }, []);

  return state;
}
