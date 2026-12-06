/**
 * A page sent in pieces carries its late pieces at the end, with a line of script saying where
 * each goes ($RS, $RC). Nothing runs in a page that is only read, so they are put in place here.
 */
export function settle(doc: Document) {
  const code = Array.from(doc.querySelectorAll("script"), (s) => s.textContent ?? "").join("\n");
  for (const [, kind, a, b] of code.matchAll(/\$R([CS])\("([^"]+)","([^"]+)"/g)) {
    const piece = doc.getElementById(kind === "S" ? a : b);
    const slot = doc.getElementById(kind === "S" ? b : a);
    const parent = slot?.parentNode;
    if (!piece || !slot || !parent) continue;
    if (kind === "C") {
      // The slot is followed by what stood in for the piece, up to the comment that closes it.
      let depth = 0;
      for (let n = slot.nextSibling; n; ) {
        if (n.nodeType === Node.COMMENT_NODE) {
          const mark = (n as Comment).data;
          if (mark === "/$") {
            if (!depth) break;
            depth--;
          } else if (mark[0] === "$") depth++;
        }
        const next = n.nextSibling;
        n.remove();
        n = next;
      }
    }
    piece.remove();
    while (piece.firstChild) parent.insertBefore(piece.firstChild, slot);
    slot.remove();
  }
}
