import type { ComponentChildren } from 'preact';
import { useRef, useState } from 'preact/hooks';

const REVEAL = 84; // width of the Delete button, in px
const SNAP = 40; // drag past this and the button stays open
const FAR = 0.6; // drag past this share of the row and it deletes straight away
const START = 8; // movement before it counts as a swipe rather than a tap or a scroll

interface Props {
  onDelete: () => void;
  children: ComponentChildren;
  class?: string;
}

/** A row that swipes left to show a Delete button; a long swipe deletes. Taps and vertical scrolling pass through. */
export function SwipeRow({ onDelete, children, class: className = '' }: Props) {
  const [x, setX] = useState(0);
  const [dragging, setDragging] = useState(false);
  const start = useRef<{ id: number; x: number; y: number; from: number; swiping: boolean; now: number } | null>(null);
  const swiped = useRef(false); // the click a browser sends right after a swipe must not open the editor
  const box = useRef<HTMLDivElement>(null);

  const down = (e: PointerEvent) => {
    // Ignore a second finger and the other buttons. A new first touch replaces a gesture whose release was lost.
    if (e.isPrimary === false || e.button > 0) return;
    if ((e.target as HTMLElement).closest('.del')) return;
    setDragging(false);
    const from = start.current?.swiping ? start.current.from : x; // never start from a half-dragged row
    setX(from);
    start.current = { id: e.pointerId, x: e.clientX, y: e.clientY, from, swiping: false, now: from };
  };
  const move = (e: PointerEvent) => {
    const s = start.current;
    if (!s || s.id !== e.pointerId) return;
    // The mouse or pen button was released where `up` could not see it.
    if ((e.pointerType === 'mouse' || e.pointerType === 'pen') && e.buttons === 0) return cancel(e);
    const dx = e.clientX - s.x;
    if (!s.swiping) {
      if (Math.abs(dx) < START || Math.abs(dx) < Math.abs(e.clientY - s.y)) return; // not horizontal (yet)
      s.swiping = true;
      setDragging(true);
      box.current?.setPointerCapture?.(e.pointerId);
    }
    const width = box.current?.offsetWidth || 300;
    s.now = Math.max(-width, Math.min(0, s.from + dx));
    setX(s.now);
  };
  const up = (e: PointerEvent) => {
    const s = start.current;
    if (!s || s.id !== e.pointerId) return;
    start.current = null;
    if (!s.swiping) return;
    setDragging(false);
    swiped.current = true;
    setTimeout(() => (swiped.current = false), 50);
    const width = box.current?.offsetWidth || 300;
    if (-s.now > width * FAR) {
      onDelete();
      setX(0); // the row is hidden by the parent; if it is not, it must not stay off-screen
    } else setX(-s.now > SNAP ? -REVEAL : 0);
  };
  // The system took the gesture over (a call, a scroll): put the row back, never delete.
  const cancel = (e: PointerEvent) => {
    const s = start.current;
    if (!s || s.id !== e.pointerId) return;
    start.current = null;
    if (!s.swiping) return;
    setDragging(false);
    setX(s.from);
  };
  // A tap on an open row closes it instead of opening the editor underneath.
  const tapClose = (e: MouseEvent) => {
    if (x === 0 && !swiped.current) return;
    e.stopPropagation();
    e.preventDefault();
    setX(0);
  };

  return (
    <div
      ref={box}
      class={`swipe ${dragging ? 'drag' : ''} ${className}`}
      onPointerDown={down}
      onPointerMove={move}
      onPointerUp={up}
      onPointerCancel={cancel}
    >
      <button type="button" class="del" tabIndex={-1} aria-hidden="true" onClick={onDelete}>
        Delete
      </button>
      <div class="swiper" style={{ transform: `translateX(${x}px)` }} onClickCapture={tapClose}>
        {children}
      </div>
    </div>
  );
}
