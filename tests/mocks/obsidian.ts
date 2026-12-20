// Minimal Obsidian mock for vitest (jsdom). Only what unit tests need.
if (
  typeof document !== "undefined" &&
  typeof (globalThis as { activeDocument?: Document }).activeDocument === "undefined"
) {
  (globalThis as { activeDocument?: Document }).activeDocument = document;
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
