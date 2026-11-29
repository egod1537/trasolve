export type LayerDragPoint = { clientX: number; clientY: number };

export function isPointerInsideLayerList(
  list: HTMLElement | null,
  { clientX, clientY }: LayerDragPoint,
): list is HTMLElement {
  if (!list) {
    return false;
  }
  const { left, right, top, bottom } = list.getBoundingClientRect();
  return (
    clientX >= left && clientX < right && clientY >= top && clientY < bottom
  );
}
