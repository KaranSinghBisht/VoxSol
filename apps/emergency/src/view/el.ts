export function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  className: string,
  text?: string,
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (className.length > 0) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

export function button(
  action: string,
  label: string,
  extra: Readonly<Record<string, string>> = {},
): HTMLButtonElement {
  const node = el('button', 'action', label);
  node.type = 'button';
  node.dataset['action'] = action;
  for (const [key, value] of Object.entries(extra)) node.dataset[key] = value;
  return node;
}

export function para(className: string, text: string): HTMLParagraphElement {
  return el('p', className, text);
}
