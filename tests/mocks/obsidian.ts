// Minimal Obsidian mock for vitest (jsdom). Only what unit tests need.
export class Notice {
  static messages: string[] = [];
  constructor(message?: string) {
    Notice.messages.push(message ?? "");
  }
  hide() {}
  setMessage(m: string) { Notice.messages.push(m); return this; }
}

export function normalizePath(p: string): string {
  return p.replace(/\\/g, "/").replace(/\/{2,}/g, "/").replace(/\/+$/g, "").replace(/^\.\//, "");
}

export class Component {
  private _children: any[] = [];
  register(cb: any) { return cb; }
  registerEvent(_e: any) {}
  registerDomEvent(..._args: any[]) {}
  addChild<T extends Component>(c: T): T { this._children.push(c); c.onload?.(); return c; }
  removeChild(_c: any) {}
  load() { this.onload?.(); }
  unload() { this.onunload?.(); }
  onload() {}
  onunload() {}
}

export class MarkdownRenderChild extends Component {
  containerEl: HTMLElement;
  constructor(containerEl?: HTMLElement) {
    super();
    this.containerEl = containerEl ?? document.createElement("div");
  }
}

export class Modal extends Component {
  app: any;
  contentEl: HTMLElement;
  titleEl: HTMLElement;
  modalEl: HTMLElement;
  containerEl: HTMLElement;
  constructor(app?: any) {
    super();
    this.app = app;
    this.contentEl = document.createElement("div");
    this.titleEl = document.createElement("div");
    this.modalEl = document.createElement("div");
    this.containerEl = document.createElement("div");
    this.modalEl.appendChild(this.containerEl);
    this.containerEl.appendChild(this.contentEl);
  }
  open() { this.onOpen(); }
  close() { this.onClose(); }
  onOpen() {}
  onClose() {}
  setTitle(_t: string) {}
}

export class FuzzySuggestModal<T = any> extends Modal {
  getItems(): T[] { return []; }
  getItemText(_item: T): string { return ""; }
  onChooseItem(_item: T, _evt: MouseEvent | KeyboardEvent) {}
  renderSuggestion(_match: any, _el: HTMLElement) {}
}

export class Menu extends Component {
  items: any[] = [];
  constructor(public app?: any) { super(); }
  addItem(cb: (item: any) => void): this {
    const item = {
      title: "", icon: "", disabled: false,
      setTitle(t: string) { this.title = t; return this; },
      setIcon(i: string) { this.icon = i; return this; },
      setDisabled(d: boolean) { this.disabled = d; return this; },
      onClick(fn: any) { (this as any)._fn = fn; return this; },
    };
    cb(item);
    this.items.push(item);
    return this;
  }
  showAtMouseEvent(_e: MouseEvent) {}
  showAtPosition(_p: any) {}
}

export class Plugin extends Component {
  app: any;
  manifest: any;
  constructor(app?: any, manifest?: any) { super(); this.app = app; this.manifest = manifest; }
  async loadData() { return null; }
  async saveData(_d: any) {}
  addSettingTab(_t: any) {}
  registerMarkdownCodeBlockProcessor(..._a: any[]) { return () => {}; }
  addCommand(_c: any) {}
}

export class PluginSettingTab extends Component {
  app: any;
  plugin: any;
  containerEl: HTMLElement;
  constructor(app?: any, plugin?: any) {
    super();
    this.app = app;
    this.plugin = plugin;
    this.containerEl = document.createElement("div");
  }
  display() {}
  hide() {}
}

export class Setting {
  settingEl: HTMLElement;
  controlEl: HTMLElement;
  constructor(_parent?: any) {
    this.settingEl = document.createElement("div");
    this.controlEl = document.createElement("div");
    this.settingEl.appendChild(this.controlEl);
  }
  setName(_n: string) { return this; }
  setDesc(_d: string) { return this; }
  setHeading() { return this; }
  addText(_cb: any) { return this; }
  addButton(_cb: any) { return this; }
  addToggle(_cb: any) { return this; }
  addDropdown(_cb: any) { return this; }
  addColorPicker(_cb: any) { return this; }
}

export interface FuzzyMatch<T> { item: T; match: any; }
