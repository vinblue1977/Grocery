import { render } from 'preact';
import { act } from 'preact/test-utils';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { SwipeRow } from './SwipeRow';

function mount(onDelete = vi.fn(), onTap = vi.fn()) {
  const root = document.createElement('div');
  document.body.append(root);
  act(() => {
    render(
      <SwipeRow onDelete={onDelete}>
        <button type="button" class="nm" onClick={onTap}>
          Milk
        </button>
      </SwipeRow>,
      root,
    );
  });
  const box = root.querySelector('.swipe') as HTMLElement;
  Object.defineProperty(box, 'offsetWidth', { configurable: true, value: 300 });
  // The events below are plain MouseEvents with no active pointer, which a real capture (newer jsdom) rejects.
  const capture = vi.fn();
  box.setPointerCapture = capture;
  const pointer = (type: string, x: number, y = 0) =>
    act(() => {
      box.dispatchEvent(new MouseEvent(type, { bubbles: true, clientX: x, clientY: y }));
    });
  const offset = () => (root.querySelector('.swiper') as HTMLElement).style.transform;
  return { root, pointer, offset, onDelete, onTap, capture };
}

afterEach(() => document.body.replaceChildren());

describe('SwipeRow', () => {
  it('stays open on the Delete button after a short swipe, and Delete deletes', async () => {
    const { root, pointer, offset, onDelete, capture } = mount();
    await pointer('pointerdown', 200);
    await pointer('pointermove', 140);
    expect(capture).toHaveBeenCalledTimes(1);
    await pointer('pointerup', 140);
    expect(offset()).toBe('translateX(-84px)');
    await act(() => (root.querySelector('.del') as HTMLElement).click());
    expect(onDelete).toHaveBeenCalledTimes(1);
  });

  it('springs back after a tiny swipe', async () => {
    const { pointer, offset, onDelete } = mount();
    await pointer('pointerdown', 200);
    await pointer('pointermove', 180);
    await pointer('pointerup', 180);
    expect(offset()).toBe('translateX(0px)');
    expect(onDelete).not.toHaveBeenCalled();
  });

  it('deletes straight away on a long swipe', async () => {
    const { pointer, onDelete } = mount();
    await pointer('pointerdown', 280);
    await pointer('pointermove', 60);
    await pointer('pointerup', 60);
    expect(onDelete).toHaveBeenCalledTimes(1);
  });

  it('puts the row back without deleting when the system cancels a long swipe', async () => {
    const { pointer, offset, onDelete } = mount();
    await pointer('pointerdown', 280);
    await pointer('pointermove', 60);
    await pointer('pointercancel', 60);
    expect(offset()).toBe('translateX(0px)');
    expect(onDelete).not.toHaveBeenCalled();
  });

  it.each([
    ['before', []],
    ['after', [150]],
  ])('does not follow a mouse released out of sight %s the swipe starts', async (_, moves) => {
    const { root, pointer, offset } = mount();
    await pointer('pointerdown', 200);
    for (const x of moves) await pointer('pointermove', x);
    const hover = new MouseEvent('pointermove', { bubbles: true, clientX: 100 });
    Object.defineProperty(hover, 'pointerType', { value: 'mouse' });
    await act(() => {
      (root.querySelector('.swipe') as HTMLElement).dispatchEvent(hover);
    });
    expect(offset()).toBe('translateX(0px)');
    expect(root.querySelector('.drag')).toBeNull();
  });

  it.each([
    ['before', []],
    ['after', [140]],
  ])('ignores a second finger that lands %s the swipe starts', async (_, moves) => {
    const { root, pointer, offset } = mount();
    await pointer('pointerdown', 200);
    for (const x of moves) await pointer('pointermove', x);
    for (const type of ['pointerdown', 'pointerup']) {
      const other = new MouseEvent(type, { bubbles: true, clientX: 20 });
      Object.defineProperties(other, { pointerId: { value: 2 }, isPrimary: { value: false } });
      await act(() => {
        (root.querySelector('.swipe') as HTMLElement).dispatchEvent(other);
      });
    }
    await pointer('pointermove', 140);
    await pointer('pointerup', 140);
    expect(offset()).toBe('translateX(-84px)');
    expect(root.querySelector('.drag')).toBeNull();
  });

  it('takes a new swipe after a release that never arrived', async () => {
    const { root, pointer, offset } = mount();
    await pointer('pointerdown', 200);
    await pointer('pointermove', 150);
    await pointer('pointerdown', 200);
    expect(root.querySelector('.drag')).toBeNull();
    await pointer('pointermove', 140);
    await pointer('pointerup', 140);
    expect(offset()).toBe('translateX(-84px)');
  });

  it('does not swipe with the right mouse button', async () => {
    const { root, pointer, onDelete } = mount();
    const right = new MouseEvent('pointerdown', { bubbles: true, clientX: 280, button: 2 });
    Object.defineProperty(right, 'pointerType', { value: 'mouse' });
    await act(() => {
      (root.querySelector('.swipe') as HTMLElement).dispatchEvent(right);
    });
    await pointer('pointermove', 40);
    await pointer('pointerup', 40);
    expect(onDelete).not.toHaveBeenCalled();
  });

  it('ignores vertical movement and right swipes', async () => {
    const { pointer, offset, capture } = mount();
    await pointer('pointerdown', 200, 0);
    await pointer('pointermove', 190, 60);
    await pointer('pointerup', 190, 60);
    expect(offset()).toBe('translateX(0px)');
    expect(capture).not.toHaveBeenCalled();
    await pointer('pointerdown', 100);
    await pointer('pointermove', 200);
    await pointer('pointerup', 200);
    expect(offset()).toBe('translateX(0px)'); // never drifts right of its place
  });

  it('lets a tap through when closed, and a tap on an open row only closes it', async () => {
    const { root, pointer, offset, onTap } = mount();
    await act(() => (root.querySelector('.nm') as HTMLElement).click());
    expect(onTap).toHaveBeenCalledTimes(1);
    await pointer('pointerdown', 200);
    await pointer('pointermove', 120);
    await pointer('pointerup', 120);
    await act(() => (root.querySelector('.nm') as HTMLElement).click());
    expect(onTap).toHaveBeenCalledTimes(1);
    expect(offset()).toBe('translateX(0px)');
  });

  it('swallows the click that follows a small swipe, and reads the live position on a fast flick', async () => {
    const { root, pointer, onDelete, onTap } = mount();
    await pointer('pointerdown', 200);
    await pointer('pointermove', 175);
    await pointer('pointerup', 175);
    await act(() => (root.querySelector('.nm') as HTMLElement).click());
    expect(onTap).not.toHaveBeenCalled();
    // down, move and up all land before the next render
    await act(() => {
      const box = root.querySelector('.swipe') as HTMLElement;
      for (const [type, x] of [['pointerdown', 290], ['pointermove', 40], ['pointerup', 40]] as const) {
        box.dispatchEvent(new MouseEvent(type, { bubbles: true, clientX: x, clientY: 0 }));
      }
    });
    expect(onDelete).toHaveBeenCalledTimes(1);
  });
});
