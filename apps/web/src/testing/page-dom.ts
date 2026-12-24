/**
 * For tests: as much of a browser's page as React needs to draw this app's
 * screens and hear a person use them. It has no layout and no styles, and it
 * leaves out what the screens do not use. open-page.tsx is what tests open.
 */

const ELEMENT = 1;
const TEXT = 3;
const DOCUMENT = 9;
const HTML = 'http://www.w3.org/1999/xhtml';

export interface PageEvent {
  readonly type: string;
  readonly target: PageNode;
  readonly bubbles: boolean;
  readonly cancelable: true;
  readonly timeStamp: number;
  readonly button: 0;
  readonly key: string | undefined;
  defaultPrevented: boolean;
  /** Whether it goes no further, once this step is done. */
  cancelBubble: boolean;
  preventDefault(): void;
  stopPropagation(): void;
}

interface Heard {
  readonly type: string;
  readonly capture: boolean;
  readonly hear: (event: PageEvent) => void;
}

function captures(options: unknown): boolean {
  if (typeof options === 'boolean') return options;
  return (options as { capture?: boolean } | undefined)?.capture ?? false;
}

export class PageNode {
  parentNode: PageNode | null = null;
  readonly childNodes: PageNode[] = [];
  private readonly heard: Heard[] = [];

  constructor(
    readonly ownerDocument: PageDocument | null,
    readonly nodeType: number,
    readonly nodeName: string,
  ) {}

  get firstChild(): PageNode | null {
    return this.childNodes[0] ?? null;
  }

  get lastChild(): PageNode | null {
    return this.childNodes.at(-1) ?? null;
  }

  get nextSibling(): PageNode | null {
    const row = this.parentNode?.childNodes ?? [];
    return row[row.indexOf(this) + 1] ?? null;
  }

  appendChild(child: PageNode): void {
    this.insertBefore(child, null);
  }

  insertBefore(child: PageNode, before: PageNode | null): void {
    child.parentNode?.removeChild(child);
    const at = before === null ? this.childNodes.length : this.childNodes.indexOf(before);
    if (at < 0) throw new Error('There is no such place on the page.');
    this.childNodes.splice(at, 0, child);
    child.parentNode = this;
  }

  removeChild(child: PageNode): void {
    const at = this.childNodes.indexOf(child);
    if (at < 0) throw new Error('That is not here to remove.');
    this.childNodes.splice(at, 1);
    child.parentNode = null;
    this.ownerDocument?.forget(child);
  }

  /** Whether a node is this one or somewhere under it. */
  contains(node: PageNode | null): boolean {
    for (let at = node; at !== null; at = at.parentNode) if (at === this) return true;
    return false;
  }

  set textContent(text: string) {
    for (const child of [...this.childNodes]) this.removeChild(child);
    const page = this.ownerDocument;
    if (text !== '' && page !== null) this.appendChild(page.createTextNode(text));
  }

  addEventListener(type: string, hear: Heard['hear'], options?: unknown): void {
    this.heard.push({ type, hear, capture: captures(options) });
  }

  removeEventListener(type: string, hear: Heard['hear'], options?: unknown): void {
    const capture = captures(options);
    const at = this.heard.findIndex(
      (row) => row.type === type && row.hear === hear && row.capture === capture,
    );
    if (at >= 0) this.heard.splice(at, 1);
  }

  hears(event: PageEvent, capture: boolean): void {
    for (const row of [...this.heard]) {
      if (row.type === event.type && row.capture === capture) row.hear(event);
    }
  }
}

export class PageText extends PageNode {
  constructor(
    page: PageDocument,
    public nodeValue: string,
  ) {
    super(page, TEXT, '#text');
  }
}

/** An element's inline style: React sets names on it, or calls setProperty for its own. */
function styleSheet(): Record<string, unknown> {
  const style: Record<string, unknown> = {};
  Object.defineProperty(style, 'setProperty', {
    value: (name: string, value: string) => {
      style[name] = value;
    },
  });
  return style;
}

export class PageElement extends PageNode {
  readonly tagName: string;
  readonly namespaceURI = HTML;
  readonly style = styleSheet();
  readonly attributes = new Map<string, string>();
  readonly dataset: Record<string, string> = {};
  /** Nothing has a size or a place here, so nothing ever scrolls. */
  readonly offsetTop = 0;
  readonly offsetHeight = 0;
  readonly clientHeight = 0;
  readonly scrollTop = 0;
  private written = '';
  defaultValue = '';
  checked = false;
  selected = false;

  constructor(page: PageDocument, tag: string) {
    super(page, ELEMENT, tag.toUpperCase());
    this.tagName = tag.toUpperCase();
  }

  get type(): string {
    return this.getAttribute('type') ?? (this.tagName === 'INPUT' ? 'text' : '');
  }

  set type(value: string) {
    this.setAttribute('type', value);
  }

  get name(): string {
    return this.getAttribute('name') ?? '';
  }

  set name(value: string) {
    this.setAttribute('name', value);
  }

  /**
   * What a field holds. It is an accessor, as in a browser: React watches it
   * to tell a person's typing from its own writing.
   */
  get value(): string {
    if (this.tagName === 'OPTION') return this.getAttribute('value') ?? this.words();
    if (this.tagName === 'SELECT') return this.options.find((at) => at.selected)?.value ?? '';
    return this.written;
  }

  set value(text: string) {
    this.written = text;
  }

  /** What a person's typing leaves in a field, past React's own watch on it. */
  write(text: string): void {
    this.written = text;
  }

  /** A select's own options. */
  get options(): PageElement[] {
    return this.all((element) => element.tagName === 'OPTION');
  }

  getAttribute(name: string): string | null {
    return this.attributes.get(name) ?? null;
  }

  hasAttribute(name: string): boolean {
    return this.attributes.has(name);
  }

  /** Whatever it is given becomes text, as in a browser. */
  setAttribute(name: string, value: unknown): void {
    this.attributes.set(name, String(value));
  }

  removeAttribute(name: string): void {
    this.attributes.delete(name);
  }

  focus(): void {
    if (this.ownerDocument !== null) this.ownerDocument.activeElement = this;
  }

  /** Everything is always in reach here. A test may watch what is asked for. */
  scrollIntoView(): void {}

  /** Nothing to paint on, as in a browser that has turned canvases off. */
  getContext(): null {
    return null;
  }

  getBoundingClientRect() {
    return { top: 0, bottom: 0, left: 0, right: 0, width: 0, height: 0 };
  }

  get children(): PageElement[] {
    return this.childNodes.filter((child) => child instanceof PageElement);
  }

  /** Every element under this one that fits, in the order they are read. */
  all(fits: (element: PageElement) => boolean): PageElement[] {
    return this.childNodes.flatMap((child) =>
      child instanceof PageElement ? [...(fits(child) ? [child] : []), ...child.all(fits)] : [],
    );
  }

  /** The nearest element around this one that fits, itself first. */
  around(fits: (element: PageElement) => boolean): PageElement | null {
    if (fits(this)) return this;
    return this.parentNode instanceof PageElement ? this.parentNode.around(fits) : null;
  }

  /** What is written here, one space between pieces. */
  words(skip: (element: PageElement) => boolean = () => false): string {
    const read = (node: PageNode): string => {
      if (node instanceof PageText) return node.nodeValue;
      if (node instanceof PageElement && skip(node)) return '';
      return node.childNodes.map(read).join(node instanceof PageElement ? ' ' : '');
    };
    return read(this).replace(/\s+/g, ' ').trim();
  }
}

export class PageDocument extends PageNode {
  /** Only for what the app hangs on `<html>`: its colours, and whether errors are reported. */
  readonly documentElement: PageElement;
  /** Where React puts a screen's own `<title>`. */
  readonly head: PageElement;
  readonly body: PageElement;
  readonly defaultView: unknown;
  activeElement: PageElement;
  hidden = false;
  visibilityState = 'visible';
  /** React looks for this name to learn that typing is heard as 'input'. */
  readonly oninput = null;

  constructor() {
    super(null, DOCUMENT, '#document');
    this.documentElement = new PageElement(this, 'html');
    this.head = new PageElement(this, 'head');
    this.body = new PageElement(this, 'body');
    this.activeElement = this.body;
    this.defaultView = { HTMLIFrameElement: function Frame() {}, document: this };
    super.appendChild(this.body);
  }

  createElement(tag: string): PageElement {
    return new PageElement(this, tag);
  }

  createElementNS(_space: string, tag: string): PageElement {
    return new PageElement(this, tag);
  }

  createTextNode(text: string): PageText {
    return new PageText(this, text);
  }

  /** The page has none of what the app looks for this way: Next.js's own scripts. */
  querySelectorAll(): PageElement[] {
    return [];
  }

  querySelector(): null {
    return null;
  }

  /** Focus falls back to the page when what held it goes. */
  forget(gone: PageNode): void {
    for (let at: PageNode | null = this.activeElement; at !== null; at = at.parentNode) {
      if (at === gone) this.activeElement = this.body;
    }
  }
}

/** Sends an event down to an element and back up, as a browser does. False when it was prevented. */
export function dispatch(target: PageNode, type: string, key?: string): boolean {
  const event: PageEvent = {
    type,
    target,
    key,
    bubbles: true,
    cancelable: true,
    timeStamp: performance.now(),
    button: 0,
    defaultPrevented: false,
    cancelBubble: false,
    preventDefault: () => {
      event.defaultPrevented = true;
    },
    stopPropagation: () => {
      event.cancelBubble = true;
    },
  };
  const path: PageNode[] = [];
  for (let at: PageNode | null = target; at !== null; at = at.parentNode) path.push(at);
  const steps = [
    ...[...path].reverse().map((node) => [node, true] as const),
    ...path.map((node) => [node, false] as const),
  ];
  for (const [node, capture] of steps) {
    node.hears(event, capture);
    if (event.cancelBubble) break;
  }
  return !event.defaultPrevented;
}
