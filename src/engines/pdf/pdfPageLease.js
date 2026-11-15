// PDF.js hands out one shared proxy per page number, and proxy.cleanup() destroys that page's worker
// transport. The visible canvas, the thumbnails and the text search all touch the same pages, so a
// proxy may be released only after its last user is done: otherwise PDF.js rejects the job that is
// still running with "Worker was destroyed", and that job leaves a sized-but-blank canvas on screen.
// Exactly one lease lives per (document, page) so a scroll-driven acquire can never take over a proxy
// that an abandoned fetch is about to destroy.
const pageLeases = new WeakMap();

function discard(map, lease) {
  try {
    lease.page?.cleanup();
  } catch {
    // The document was already destroyed, so there is nothing left to hand back.
  }
  lease.page = null;
  lease.pending = null;
  map?.delete(lease.pageNumber);
}

export async function acquirePage(doc, pageNumber) {
  if (!doc) throw new Error('acquirePage needs a document.');
  let map = pageLeases.get(doc);
  if (!map) {
    map = new Map();
    pageLeases.set(doc, map);
  }
  let lease = map.get(pageNumber);
  if (!lease) {
    lease = { refs: 0, page: null, pending: null, pageNumber };
    map.set(pageNumber, lease);
  }
  lease.refs += 1;
  if (lease.page) return lease.page;
  if (!lease.pending) {
    lease.pending = doc.getPage(pageNumber).then(
      (page) => {
        lease.page = page;
        lease.pending = null;
        // The last user can leave before the fetch resolves, e.g. a page scrolled past mid-flight.
        if (lease.refs <= 0) discard(map, lease);
        return page;
      },
      (error) => {
        lease.pending = null;
        if (lease.refs <= 0) discard(map, lease);
        throw error;
      }
    );
  }
  return lease.pending;
}

export function releasePage(doc, pageNumber) {
  const map = pageLeases.get(doc);
  const lease = map?.get(pageNumber);
  if (!lease) return;
  lease.refs -= 1;
  if (lease.refs > 0) return;
  lease.refs = 0;
  // Still fetching: the resolve handler hands the proxy back as soon as it arrives.
  if (lease.page || !lease.pending) discard(map, lease);
}
