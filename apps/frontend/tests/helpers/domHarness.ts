/**
 * Minimal W3C DOM harness for running React 19 `createRoot` + `act` behavior
 * tests inside Vitest's `node` environment without adding jsdom/happy-dom.
 */

class MockEvent {
  type: string;
  bubbles: boolean;
  cancelable: boolean;
  defaultPrevented = false;
  cancelBubble = false;
  target: MockNode | null = null;
  currentTarget: MockNode | null = null;
  detail = 0;

  constructor(type: string, init: { bubbles?: boolean; cancelable?: boolean } = {}) {
    this.type = type;
    this.bubbles = Boolean(init.bubbles);
    this.cancelable = Boolean(init.cancelable);
  }

  preventDefault() {
    if (this.cancelable) this.defaultPrevented = true;
  }

  stopPropagation() {
    this.cancelBubble = true;
  }

  stopImmediatePropagation() {
    this.cancelBubble = true;
  }
}

class MockNode {
  nodeType: number;
  nodeName: string;
  ownerDocument: MockDocument | null = null;
  parentNode: MockNode | null = null;
  childNodes: MockNode[] = [];
  protected _nodeValue: string | null = null;
  private listeners = new Map<string, Map<boolean, Set<(e: MockEvent) => void>>>();

  constructor(nodeType: number, nodeName: string, doc: MockDocument | null) {
    this.nodeType = nodeType;
    this.nodeName = nodeName;
    this.ownerDocument = doc;
  }

  get parentElement(): MockElement | null {
    return this.parentNode instanceof MockElement ? this.parentNode : null;
  }

  get firstChild(): MockNode | null {
    return this.childNodes[0] ?? null;
  }

  get lastChild(): MockNode | null {
    return this.childNodes[this.childNodes.length - 1] ?? null;
  }

  get nextSibling(): MockNode | null {
    if (!this.parentNode) return null;
    const idx = this.parentNode.childNodes.indexOf(this);
    return idx >= 0 ? this.parentNode.childNodes[idx + 1] ?? null : null;
  }

  get previousSibling(): MockNode | null {
    if (!this.parentNode) return null;
    const idx = this.parentNode.childNodes.indexOf(this);
    return idx > 0 ? this.parentNode.childNodes[idx - 1] ?? null : null;
  }

  get nodeValue(): string | null {
    return this._nodeValue;
  }

  set nodeValue(v: string | null) {
    this._nodeValue = v === null ? null : String(v);
  }

  get textContent(): string {
    if (this.nodeType === 3) return this._nodeValue ?? "";
    if (this.nodeType === 8) return "";
    return this.childNodes.map((c) => c.textContent).join("");
  }

  set textContent(v: string) {
    if (this.nodeType === 3 || this.nodeType === 8) {
      this._nodeValue = String(v ?? "");
      return;
    }
    this.childNodes.forEach((c) => {
      c.parentNode = null;
    });
    this.childNodes = [];
    const text = String(v ?? "");
    if (text.length > 0 && this.ownerDocument) {
      this.appendChild(this.ownerDocument.createTextNode(text));
    }
  }

  appendChild<T extends MockNode>(child: T): T {
    if (child.nodeType === 11) {
      const fragChildren = [...child.childNodes];
      for (const fc of fragChildren) this.appendChild(fc);
      return child;
    }
    if (child.parentNode) child.parentNode.removeChild(child);
    child.parentNode = this;
    child.ownerDocument = this.ownerDocument ?? (this as unknown as MockDocument);
    this.childNodes.push(child);
    return child;
  }

  insertBefore<T extends MockNode>(newNode: T, refNode: MockNode | null): T {
    if (!refNode) return this.appendChild(newNode);
    if (newNode.nodeType === 11) {
      const fragChildren = [...newNode.childNodes];
      for (const fc of fragChildren) this.insertBefore(fc, refNode);
      return newNode;
    }
    if (newNode.parentNode) newNode.parentNode.removeChild(newNode);
    const idx = this.childNodes.indexOf(refNode);
    if (idx === -1) return this.appendChild(newNode);
    newNode.parentNode = this;
    newNode.ownerDocument = this.ownerDocument ?? (this as unknown as MockDocument);
    this.childNodes.splice(idx, 0, newNode);
    return newNode;
  }

  removeChild<T extends MockNode>(child: T): T {
    const idx = this.childNodes.indexOf(child);
    if (idx >= 0) {
      this.childNodes.splice(idx, 1);
      child.parentNode = null;
    }
    return child;
  }

  contains(other: MockNode | null): boolean {
    let cur: MockNode | null = other;
    while (cur) {
      if (cur === this) return true;
      cur = cur.parentNode;
    }
    return false;
  }

  addEventListener(type: string, cb: ((e: MockEvent) => void) | null, opts?: boolean | { capture?: boolean }) {
    if (!cb) return;
    const capture = typeof opts === "boolean" ? opts : Boolean(opts?.capture);
    let byPhase = this.listeners.get(type);
    if (!byPhase) {
      byPhase = new Map();
      this.listeners.set(type, byPhase);
    }
    let set = byPhase.get(capture);
    if (!set) {
      set = new Set();
      byPhase.set(capture, set);
    }
    set.add(cb);
  }

  removeEventListener(type: string, cb: ((e: MockEvent) => void) | null, opts?: boolean | { capture?: boolean }) {
    if (!cb) return;
    const capture = typeof opts === "boolean" ? opts : Boolean(opts?.capture);
    this.listeners.get(type)?.get(capture)?.delete(cb);
  }

  dispatchEvent(event: MockEvent): boolean {
    event.target = this;
    const path: MockNode[] = [];
    let cur: MockNode | null = this;
    while (cur) {
      path.push(cur);
      cur = cur.parentNode;
    }
    if (this.ownerDocument && path[path.length - 1] !== this.ownerDocument) {
      path.push(this.ownerDocument);
    }

    // Capture phase (root -> target)
    for (let i = path.length - 1; i >= 0; i--) {
      if (event.cancelBubble) break;
      const node = path[i];
      event.currentTarget = node;
      const cbs = node.listeners.get(event.type)?.get(true);
      if (cbs) {
        for (const cb of [...cbs]) cb(event);
      }
    }

    // Target + Bubble phase
    for (let i = 0; i < path.length; i++) {
      if (event.cancelBubble) break;
      if (i > 0 && !event.bubbles) break;
      const node = path[i];
      event.currentTarget = node;
      const cbs = node.listeners.get(event.type)?.get(false);
      if (cbs) {
        for (const cb of [...cbs]) cb(event);
      }
    }

    return !event.defaultPrevented;
  }
}

export class MockElement extends MockNode {
  tagName: string;
  namespaceURI = "http://www.w3.org/1999/xhtml";
  private attrs = new Map<string, string>();
  dataset: Record<string, string> = {};
  style: Record<string, unknown> & {
    setProperty: (k: string, v: string) => void;
    removeProperty: (k: string) => void;
    getPropertyValue: (k: string) => string;
  };
  value = "";
  defaultValue = "";
  checked = false;
  disabled = false;
  open = false;
  returnValue = "";
  type = "";
  name = "";
  selected = false;

  constructor(tagName: string, doc: MockDocument, namespaceURI?: string) {
    super(1, tagName.toUpperCase(), doc);
    this.tagName = tagName.toUpperCase();
    if (namespaceURI) this.namespaceURI = namespaceURI;
    const styleProps = new Map<string, string>();
    this.style = {
      setProperty: (k: string, v: string) => {
        styleProps.set(k, String(v));
      },
      removeProperty: (k: string) => {
        styleProps.delete(k);
      },
      getPropertyValue: (k: string) => styleProps.get(k) ?? "",
    };
  }

  get options(): MockElement[] {
    return this.querySelectorAll("option");
  }

  get classList() {
    const tokens = () => new Set(this.className.split(/\s+/).filter(Boolean));
    const save = (set: Set<string>) => {
      this.className = [...set].join(" ");
    };
    return {
      add: (...cls: string[]) => {
        const s = tokens();
        for (const c of cls) s.add(c);
        save(s);
      },
      remove: (...cls: string[]) => {
        const s = tokens();
        for (const c of cls) s.delete(c);
        save(s);
      },
      contains: (c: string) => tokens().has(c),
      toggle: (c: string, force?: boolean) => {
        const s = tokens();
        const shouldAdd = force ?? !s.has(c);
        if (shouldAdd) s.add(c);
        else s.delete(c);
        save(s);
        return shouldAdd;
      },
    };
  }

  get children(): MockElement[] {
    return this.childNodes.filter((c): c is MockElement => c instanceof MockElement);
  }

  get className(): string {
    return this.attrs.get("class") ?? "";
  }

  set className(val: string) {
    this.attrs.set("class", val);
  }

  get id(): string {
    return this.attrs.get("id") ?? "";
  }

  set id(val: string) {
    this.attrs.set("id", val);
  }

  get innerHTML(): string {
    return this.textContent;
  }

  set innerHTML(val: string) {
    this.textContent = val;
  }

  setAttribute(name: string, value: string) {
    const str = String(value);
    this.attrs.set(name, str);
    if (name === "open") this.open = true;
    if (name === "disabled") this.disabled = true;
    if (name === "value") this.value = str;
    if (name === "type") this.type = str;
  }

  getAttribute(name: string): string | null {
    if (name === "disabled" && this.disabled) return "";
    if (name === "open" && this.open) return "";
    return this.attrs.get(name) ?? null;
  }

  removeAttribute(name: string) {
    this.attrs.delete(name);
    if (name === "open") this.open = false;
    if (name === "disabled") this.disabled = false;
  }

  hasAttribute(name: string): boolean {
    if (name === "disabled") return this.disabled || this.attrs.has("disabled");
    if (name === "open") return this.open || this.attrs.has("open");
    return this.attrs.has(name);
  }

  showModal() {
    this.open = true;
    this.attrs.set("open", "");
  }

  close() {
    this.open = false;
    this.attrs.delete("open");
  }

  focus() {
    if (this.ownerDocument) {
      this.ownerDocument.activeElement = this;
    }
  }

  blur() {
    if (this.ownerDocument?.activeElement === this) {
      this.ownerDocument.activeElement = null;
    }
  }

  scrollIntoView() {}

  getBoundingClientRect() {
    return { left: 0, top: 0, right: 100, bottom: 40, width: 100, height: 40, x: 0, y: 0 };
  }

  click() {
    if (this.disabled) return;
    this.dispatchEvent(new MockEvent("click", { bubbles: true, cancelable: true }));
  }

  querySelectorAll(selector: string): MockElement[] {
    const out: MockElement[] = [];
    const tagMatch = /^[a-z0-9-]+$/i.test(selector) ? selector.toUpperCase() : null;
    const visit = (node: MockNode) => {
      for (const child of node.childNodes) {
        if (child instanceof MockElement) {
          if (tagMatch && child.tagName === tagMatch) out.push(child);
          else if (!tagMatch && selector.startsWith(".") && child.className.split(/\s+/).includes(selector.slice(1))) {
            out.push(child);
          }
          visit(child);
        }
      }
    };
    visit(this);
    return out;
  }

  querySelector(selector: string): MockElement | null {
    return this.querySelectorAll(selector)[0] ?? null;
  }
}

export class MockHTMLDialogElement extends MockElement {}
export class MockHTMLIFrameElement extends MockElement {}
export class MockShadowRoot extends MockNode {}

export class MockDocument extends MockNode {
  documentElement: MockElement;
  head: MockElement;
  body: MockElement;
  activeElement: MockElement | null = null;
  defaultView: Record<string, unknown> | null = null;

  constructor() {
    super(9, "#document", null);
    this.ownerDocument = this;
    this.documentElement = new MockElement("html", this);
    this.head = new MockElement("head", this);
    this.body = new MockElement("body", this);
    this.documentElement.appendChild(this.head);
    this.documentElement.appendChild(this.body);
    this.appendChild(this.documentElement);
  }

  createElement(tagName: string): MockElement {
    if (tagName.toLowerCase() === "dialog") {
      return new MockHTMLDialogElement(tagName, this);
    }
    return new MockElement(tagName, this);
  }

  createElementNS(ns: string, tagName: string): MockElement {
    return new MockElement(tagName, this, ns);
  }

  createTextNode(text: string): MockNode {
    const n = new MockNode(3, "#text", this);
    n.nodeValue = text;
    return n;
  }

  createComment(text: string): MockNode {
    const n = new MockNode(8, "#comment", this);
    n.nodeValue = text;
    return n;
  }

  createDocumentFragment(): MockNode {
    return new MockNode(11, "#document-fragment", this);
  }

  querySelector(selector: string): MockElement | null {
    return this.body.querySelector(selector);
  }

  querySelectorAll(selector: string): MockElement[] {
    return this.body.querySelectorAll(selector);
  }
}

// Declare `closedBy` on our MockHTMLDialogElement prototype so ConfirmActionModal
// skips pointer-rect listeners cleanly.
Object.defineProperty(MockHTMLDialogElement.prototype, "closedBy", {
  value: "any",
  configurable: true,
});

export function installMockDom() {
  const doc = new MockDocument();
  const storage = new Map<string, string>();
  const localStore = new Map<string, string>();
  const listeners = new Map<string, Set<(...args: unknown[]) => void>>();

  const sessionStorageMock = {
    getItem: (k: string) => storage.get(k) ?? null,
    setItem: (k: string, v: string) => {
      storage.set(k, v);
    },
    removeItem: (k: string) => {
      storage.delete(k);
    },
  };
  const localStorageMock = {
    getItem: (k: string) => localStore.get(k) ?? null,
    setItem: (k: string, v: string) => {
      localStore.set(k, v);
    },
    removeItem: (k: string) => {
      localStore.delete(k);
    },
  };

  const mockWindow: Record<string, unknown> = {
    document: doc,
    sessionStorage: sessionStorageMock,
    localStorage: localStorageMock,
    matchMedia: (query: string) => ({
      matches: false,
      media: query,
      addEventListener: () => {},
      removeEventListener: () => {},
      addListener: () => {},
      removeListener: () => {},
      dispatchEvent: () => false,
    }),
    addEventListener: (type: string, cb: (...args: unknown[]) => void) => {
      if (!listeners.has(type)) listeners.set(type, new Set());
      listeners.get(type)!.add(cb);
    },
    removeEventListener: (type: string, cb: (...args: unknown[]) => void) => {
      listeners.get(type)?.delete(cb);
    },
    requestAnimationFrame: (cb: () => void) => setTimeout(cb, 0),
    cancelAnimationFrame: (id: number) => clearTimeout(id),
    setInterval: globalThis.setInterval.bind(globalThis),
    clearInterval: globalThis.clearInterval.bind(globalThis),
    open: () => null,
    print: () => {},
    navigator: { clipboard: { writeText: async () => {} } },
    HTMLElement: MockElement,
    HTMLDialogElement: MockHTMLDialogElement,
    HTMLIFrameElement: MockHTMLIFrameElement,
    HTMLInputElement: MockElement,
    HTMLButtonElement: MockElement,
    HTMLAnchorElement: MockElement,
    HTMLImageElement: MockElement,
    HTMLTextAreaElement: MockElement,
    HTMLSelectElement: MockElement,
    ShadowRoot: MockShadowRoot,
    Document: MockDocument,
    Element: MockElement,
    Node: MockNode,
    Event: MockEvent,
  };
  doc.defaultView = mockWindow;

  (globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  Object.assign(globalThis, {
    window: mockWindow,
    document: doc,
    sessionStorage: sessionStorageMock,
    localStorage: localStorageMock,
    HTMLElement: MockElement,
    HTMLDialogElement: MockHTMLDialogElement,
    HTMLIFrameElement: MockHTMLIFrameElement,
    HTMLInputElement: MockElement,
    HTMLButtonElement: MockElement,
    HTMLAnchorElement: MockElement,
    HTMLImageElement: MockElement,
    HTMLTextAreaElement: MockElement,
    HTMLSelectElement: MockElement,
    ShadowRoot: MockShadowRoot,
    Document: MockDocument,
    Element: MockElement,
    Node: MockNode,
    Event: MockEvent,
    CustomEvent: MockEvent,
    requestAnimationFrame: mockWindow.requestAnimationFrame,
    cancelAnimationFrame: mockWindow.cancelAnimationFrame,
  });

  return { doc, container: doc.createElement("div"), sessionStore: storage };
}

export function findByText(
  root: MockElement,
  tagName: string,
  textOrPattern: string | RegExp,
): MockElement | undefined {
  const matches = root.querySelectorAll(tagName).filter((el) => {
    const txt = el.textContent.trim();
    return typeof textOrPattern === "string"
      ? txt.includes(textOrPattern)
      : textOrPattern.test(txt);
  });
  return matches[0];
}
