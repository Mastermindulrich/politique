/**
 * The first row the router needs: without it there is no screen yet, only a tap waiting. It does
 * not always start a line: a row of text (a script on the whole-app answers) ends without one.
 */
const ROOT = '0:{"b":';

/**
 * The answer's body, whose end is only told when it is the real end. A cut goes to
 * `onCut`, with the way to give up and tell the page after all.
 */
export function guardBody(body: ReadableStream<Uint8Array>, onCut: (fail: () => void) => void, onWhole: () => void = () => {}): ReadableStream<Uint8Array> {
  const reader = body.getReader();
  const text = new TextDecoder();
  let tail = "";
  let root = false;
  let lost = false;
  return new ReadableStream<Uint8Array>({
    async pull(out) {
      // The stream asks again after a pull that brought nothing: one cut counts once.
      if (lost) return;
      try {
        const { done, value } = await reader.read();
        if (done) {
          onWhole();
          return out.close();
        }
        if (!root) {
          tail = tail.slice(1 - ROOT.length) + text.decode(value, { stream: true });
          root = tail.includes(ROOT);
        }
        out.enqueue(value);
      } catch (e) {
        // Left on purpose (the page is closing), or cut before there is a screen to keep: the
        // router then opens the address the plain way.
        if (!root || (e as Error)?.name === "AbortError") return out.error(e);
        lost = true;
        onCut(() => {
          try {
            out.error(e);
          } catch {
            // The router let go of it meanwhile.
          }
        });
      }
    },
    cancel: (why) => reader.cancel(why),
  });
}
