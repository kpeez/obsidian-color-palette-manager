// Minimal Obsidian mock for vitest (jsdom). Only what unit tests need.
interface DomElementInfoLike {
  cls?: string | string[];
  text?: string | DocumentFragment;
  attr?: Record<string, string | number | boolean | null>;
  title?: string;
  parent?: Node;
  value?: string;
  type?: string;
  prepend?: boolean;
  placeholder?: string;
  href?: string;
}

function applyDomInfo(el: HTMLElement, o?: DomElementInfoLike | string): void {
  if (!o) return;
  if (typeof o === "string") {
    for (const c of o.split(/\s+/)) {
      if (c) el.classList.add(c);
    }
    return;
  }
  if (o.cls) {
    const classes = Array.isArray(o.cls) ? o.cls : o.cls.split(/\s+/);
    for (const c of classes) {
      if (c) el.classList.add(c);
    }
  }
  if (o.text !== undefined) {
    if (typeof o.text === "string") {
      el.textContent = o.text;
    } else {
      el.appendChild(o.text);
    }
  }
  if (o.attr) {
    for (const [k, v] of Object.entries(o.attr)) {
      if (v === null || v === undefined || v === false) continue;
      el.setAttribute(k, v === true ? "" : String(v));
    }
  }
  if (o.title !== undefined) el.title = o.title;
  if (o.value !== undefined) (el as HTMLInputElement).value = o.value;
  if (o.type !== undefined) (el as HTMLInputElement).type = o.type;
  if (o.placeholder !== undefined) {
    (el as HTMLInputElement).placeholder = o.placeholder;
  }
  if (o.href !== undefined) (el as HTMLAnchorElement).href = o.href;
}

function createEl<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  o?: DomElementInfoLike | string,
  callback?: (el: HTMLElementTagNameMap[K]) => void,
): HTMLElementTagNameMap[K] {
  const parent = typeof o === "object" && o !== null ? o.parent : undefined;
  const doc =
    parent?.ownerDocument ??
    (globalThis as { activeDocument?: Document }).activeDocument ??
    document;
  const el = doc.createElement(tag);
  applyDomInfo(el, o);
  callback?.(el);
  if (parent) {
    if (typeof o === "object" && o !== null && o.prepend && parent.firstChild) {
      parent.insertBefore(el, parent.firstChild);
    } else {
      parent.appendChild(el);
    }
  }
  return el;
}

function createDiv(
  o?: DomElementInfoLike | string,
  callback?: (el: HTMLDivElement) => void,
): HTMLDivElement {
  return createEl("div", o, callback);
}

function createSpan(
  o?: DomElementInfoLike | string,
  callback?: (el: HTMLSpanElement) => void,
): HTMLSpanElement {
  return createEl("span", o, callback);
}

function createFragment(
  callback?: (el: DocumentFragment) => void,
): DocumentFragment {
  const doc =
    (globalThis as { activeDocument?: Document }).activeDocument ?? document;
  const frag = doc.createDocumentFragment();
  callback?.(frag);
  return frag;
}

if (typeof document !== "undefined") {
  const g = globalThis as Record<string, unknown>;
  if (typeof g.activeDocument === "undefined") {
    g.activeDocument = document;
  }
  if (typeof g.createEl === "undefined") g.createEl = createEl;
  if (typeof g.createDiv === "undefined") g.createDiv = createDiv;
  if (typeof g.createSpan === "undefined") g.createSpan = createSpan;
  if (typeof g.createFragment === "undefined") {
    g.createFragment = createFragment;
  }

  const nodeProto = Node.prototype as unknown as Record<string, unknown>;
  if (typeof nodeProto.createEl !== "function") {
    nodeProto.createEl = function <K extends keyof HTMLElementTagNameMap>(
      this: Node,
      tag: K,
      o?: DomElementInfoLike | string,
      callback?: (el: HTMLElementTagNameMap[K]) => void,
    ): HTMLElementTagNameMap[K] {
      const info: DomElementInfoLike =
        typeof o === "string" ? { cls: o, parent: this } : { ...o, parent: this };
      return createEl(tag, info, callback);
    };
  }
  if (typeof nodeProto.createDiv !== "function") {
    nodeProto.createDiv = function (
      this: Node,
      o?: DomElementInfoLike | string,
      callback?: (el: HTMLDivElement) => void,
    ): HTMLDivElement {
      const info: DomElementInfoLike =
        typeof o === "string" ? { cls: o, parent: this } : { ...o, parent: this };
      return createDiv(info, callback);
    };
  }
  if (typeof nodeProto.createSpan !== "function") {
    nodeProto.createSpan = function (
      this: Node,
      o?: DomElementInfoLike | string,
      callback?: (el: HTMLSpanElement) => void,
    ): HTMLSpanElement {
      const info: DomElementInfoLike =
        typeof o === "string" ? { cls: o, parent: this } : { ...o, parent: this };
      return createSpan(info, callback);
    };
  }
  if (typeof nodeProto.empty !== "function") {
    nodeProto.empty = function (this: Node): void {
      while (this.firstChild) this.removeChild(this.firstChild);
    };
  }

  const elProto = Element.prototype as unknown as Record<string, unknown>;
  if (typeof elProto.addClass !== "function") {
    elProto.addClass = function (this: Element, ...classes: string[]): void {
      for (const cls of classes) {
        for (const c of cls.split(/\s+/)) {
          if (c) this.classList.add(c);
        }
      }
    };
  }
  if (typeof elProto.removeClass !== "function") {
    elProto.removeClass = function (this: Element, ...classes: string[]): void {
      for (const cls of classes) {
        for (const c of cls.split(/\s+/)) {
          if (c) this.classList.remove(c);
        }
      }
    };
  }
  if (typeof elProto.toggleClass !== "function") {
    elProto.toggleClass = function (
      this: Element,
      classes: string | string[],
      value: boolean,
    ): void {
      const list = Array.isArray(classes) ? classes : classes.split(/\s+/);
      for (const c of list) {
        if (c) this.classList.toggle(c, value);
      }
    };
  }
}

export class Notice {
  static messages: string[] = [];
  constructor(message?: string) {
    Notice.messages.push(message ?? "");
  }
  hide(): void {}
  setMessage(m: string): this {
    Notice.messages.push(m);
    return this;
  }
}

export function normalizePath(p: string): string {
  return p
    .replace(/\\/g, "/")
    .replace(/\/{2,}/g, "/")
    .replace(/\/+$/g, "")
    .replace(/^\.\//, "");
}

export class Component {
  private _children: Component[] = [];
  register(cb: () => void): () => void {
    return cb;
  }
  registerEvent(_e: unknown): void {}
  registerDomEvent(..._args: unknown[]): void {}
  addChild<T extends Component>(c: T): T {
    this._children.push(c);
    c.onload();
    return c;
  }
  removeChild(_c: Component): void {}
  load(): void {
    this.onload();
  }
  unload(): void {
    this.onunload();
  }
  onload(): void {}
  onunload(): void {}
}

export class MarkdownRenderChild extends Component {
  containerEl: HTMLElement;
  constructor(containerEl?: HTMLElement) {
    super();
    this.containerEl = containerEl ?? document.createElement("div");
  }
}

export class Modal extends Component {
  app: unknown;
  contentEl: HTMLElement;
  titleEl: HTMLElement;
  modalEl: HTMLElement;
  containerEl: HTMLElement;
  constructor(app?: unknown) {
    super();
    this.app = app;
    this.contentEl = document.createElement("div");
    this.titleEl = document.createElement("div");
    this.modalEl = document.createElement("div");
    this.containerEl = document.createElement("div");
    this.modalEl.appendChild(this.containerEl);
    this.containerEl.appendChild(this.contentEl);
  }
  open(): void {
    this.onOpen();
  }
  close(): void {
    this.onClose();
  }
  onOpen(): void {}
  onClose(): void {}
  setTitle(_t: string): void {}
}

export class FuzzySuggestModal<T = unknown> extends Modal {
  getItems(): T[] {
    return [];
  }
  getItemText(_item: T): string {
    return "";
  }
  onChooseItem(_item: T, _evt: MouseEvent | KeyboardEvent): void {}
  renderSuggestion(_match: FuzzyMatch<T>, _el: HTMLElement): void {}
}

export interface MockMenuItem {
  title: string;
  icon: string;
  disabled: boolean;
  _fn?: () => unknown;
  setTitle(t: string): MockMenuItem;
  setIcon(i: string): MockMenuItem;
  setDisabled(d: boolean): MockMenuItem;
  onClick(fn: () => unknown): MockMenuItem;
}

export class Menu extends Component {
  static lastShown: Menu | null = null;
  items: MockMenuItem[] = [];
  constructor(public app?: unknown) {
    super();
  }
  addItem(cb: (item: MockMenuItem) => void): this {
    const item: MockMenuItem = {
      title: "",
      icon: "",
      disabled: false,
      setTitle(t: string) {
        this.title = t;
        return this;
      },
      setIcon(i: string) {
        this.icon = i;
        return this;
      },
      setDisabled(d: boolean) {
        this.disabled = d;
        return this;
      },
      onClick(fn: () => unknown) {
        this._fn = fn;
        return this;
      },
    };
    cb(item);
    this.items.push(item);
    return this;
  }
  showAtMouseEvent(_e: MouseEvent): this {
    Menu.lastShown = this;
    return this;
  }
  showAtPosition(_p: unknown): this {
    Menu.lastShown = this;
    return this;
  }
}

export class Plugin extends Component {
  app: unknown;
  manifest: unknown;
  constructor(app?: unknown, manifest?: unknown) {
    super();
    this.app = app;
    this.manifest = manifest;
  }
  loadData(): Promise<unknown> {
    return Promise.resolve(null);
  }
  saveData(_d: unknown): Promise<void> {
    return Promise.resolve();
  }
  addSettingTab(_t: unknown): void {}
  registerMarkdownCodeBlockProcessor(..._a: unknown[]): () => void {
    return () => {};
  }
  addCommand(_c: unknown): void {}
}

export class PluginSettingTab extends Component {
  app: unknown;
  plugin: unknown;
  containerEl: HTMLElement;
  constructor(app?: unknown, plugin?: unknown) {
    super();
    this.app = app;
    this.plugin = plugin;
    this.containerEl = document.createElement("div");
  }
  display(): void {}
  hide(): void {}
}

export class Setting {
  settingEl: HTMLElement;
  infoEl: HTMLElement;
  nameEl: HTMLElement;
  descEl: HTMLElement;
  controlEl: HTMLElement;
  constructor(parent?: HTMLElement) {
    const doc = parent?.ownerDocument ?? document;
    this.settingEl = doc.createElement("div");
    this.settingEl.className = "setting-item";
    this.infoEl = doc.createElement("div");
    this.infoEl.className = "setting-item-info";
    this.nameEl = doc.createElement("div");
    this.nameEl.className = "setting-item-name";
    this.descEl = doc.createElement("div");
    this.descEl.className = "setting-item-description";
    this.infoEl.appendChild(this.nameEl);
    this.infoEl.appendChild(this.descEl);
    this.controlEl = doc.createElement("div");
    this.controlEl.className = "setting-item-control";
    this.settingEl.appendChild(this.infoEl);
    this.settingEl.appendChild(this.controlEl);
    parent?.appendChild(this.settingEl);
  }
  setName(name: string): this {
    this.nameEl.textContent = name;
    return this;
  }
  setDesc(desc: string): this {
    this.descEl.textContent = desc;
    return this;
  }
  setHeading(): this {
    this.settingEl.classList.add("setting-item-heading");
    return this;
  }
  addText(_cb: unknown): this {
    return this;
  }
  addButton(_cb: unknown): this {
    return this;
  }
  addToggle(_cb: unknown): this {
    return this;
  }
  addDropdown(_cb: unknown): this {
    return this;
  }
  addColorPicker(_cb: unknown): this {
    return this;
  }
}

export interface FuzzyMatch<T> {
  item: T;
  match: unknown;
}
