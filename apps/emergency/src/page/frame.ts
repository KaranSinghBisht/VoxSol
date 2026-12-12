/** True when this page is not the top window, including a cross-origin frame that hides `top`. */
export function pageIsFramed(readTop: () => object | null, self: object): boolean {
  try {
    return readTop() !== self;
  } catch {
    return true;
  }
}
