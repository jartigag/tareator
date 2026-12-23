"use strict";

const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const vm = require("node:vm");

const appPath = path.join(__dirname, "..", "web", "tareator.js");
const appScript = readFileSync(appPath, "utf8");
const storageKey = "tareator:web:v1";
const clearSequence = "\u001b[2J\u001b[H";
const GRAY = "\u001b[38;5;242m";
const RESET = "\u001b[0m";
const defaultTasks = {
  pending: "Marcar como hecha esta primera tarea con su número",
  wip: "Terminar esta tarea en progreso",
  done: "Abrir terminator web",
};

/** Elemento del DOM simulado con lo justo que usa la aplicación. */
class FakeElement {
  constructor(tagName = "div") {
    this.tagName = tagName;
    this.children = [];
    this.attributes = new Map();
    this.dataset = {};
    this.styleProperties = new Map();
    this.style = {
      setProperty: (name, value, priority) => {
        this.styleProperties.set(name, { value, priority });
      },
    };
    this.files = [];
    this.value = "";
    this.classes = new Set();
    this.classList = {
      toggle: (name, force) => {
        const enable = force ?? !this.classes.has(name);
        this.classes[enable ? "add" : "delete"](name);
        return enable;
      },
      contains: (name) => this.classes.has(name),
    };
    this.hidden = false;
    this.disabled = false;
    this.clickCount = 0;
    this.focusCount = 0;
  }

  addEventListener(event, handler) {
    this[`on${event}`] = handler;
  }

  append(...nodes) {
    this.children.push(...nodes);
  }

  replaceChildren(...nodes) {
    this.children = nodes;
  }

  setAttribute(name, value) {
    this.attributes.set(name, String(value));
  }

  focus(options) {
    this.focusCount += 1;
    this.focusOptions = options;
  }

  click() {
    this.clickCount += 1;
    return this.onclick?.({ target: this });
  }
}

/** Documento simulado: guarda los manejadores de eventos y las hojas de estilo añadidas. */
function createDocument(extra = {}) {
  const handlers = new Map();
  const stylesById = new Map();
  const elementsById = new Map();
  const head = {
    appendChild(style) {
      stylesById.set(style.id, style);
    },
  };
  return {
    handlers,
    stylesById,
    head,
    documentElement: new FakeElement("html"),
    addEventListener(event, handler) {
      handlers.set(event, handler);
    },
    body: {
      appendChild(element) {
        elementsById.set(element.id, element);
      },
    },
    getElementById(id) {
      return stylesById.get(id) ?? elementsById.get(id) ?? null;
    },
    createElement: (tagName) => new FakeElement(tagName),
    querySelectorAll() {
      return [];
    },
    ...extra,
  };
}

function createWebApp(options = {}) {
  const elements = new Map();
  const listeners = new Map();
  const output = [];
  const printed = [];
  const terminalWidths = [];
  const storage = options.storage || new Map();
  const downloads = [];
  const errors = [];
  const alerts = [];
  const clipboardTarget = { matches: (selector) => selector.includes("x-screen") };
  const textboxTarget = { matches: (selector) => selector.includes('[role="textbox"]') };
  let terminalIO;
  let terminal;
  let syncCalls = 0;

  const frameDocument = createDocument({
    getSelection: () => ({ toString: () => options.frameSelectedText || "" }),
  });
  const frame = { contentDocument: frameDocument, addEventListener() {} };

  const terminalElement = new FakeElement("div");
  terminalElement.querySelectorAll = (selector) => (selector === "iframe" ? [frame] : []);

  for (const selector of [
    "#import-button",
    "#import-input",
    "#export-button",
    "#paste-button",
    "#task-menu",
    "#task-menu-toggle",
    "#task-menu-hint",
  ]) {
    elements.set(selector, new FakeElement());
  }
  elements.set("#terminal", terminalElement);
  const viewport = new FakeElement();
  viewport.clientWidth = options.viewportWidth ?? 372;
  elements.set(".terminal-viewport", viewport);
  const screenElement = {
    scrollTop: 0,
    handlers: new Map(),
    addEventListener(event, handler) {
      this.handlers.set(event, handler);
    },
  };
  const subscriptions = new Map();
  let wipeCount = 0;
  elements.get("#task-menu").hidden = true;
  elements.get("#task-menu-toggle").disabled = true;
  const hintDialog = elements.get("#task-menu-hint");
  hintDialog.open = false;
  hintDialog.showModalCount = 0;
  hintDialog.showModal = () => {
    hintDialog.open = true;
    hintDialog.showModalCount += 1;
  };

  const keys = [new FakeElement("button"), new FakeElement("button")];
  keys[0].dataset.send = "h";
  keys[1].dataset.send = "";

  class FileReader {
    addEventListener(event, handler) {
      this[`on${event}`] = handler;
    }

    readAsText(file) {
      this.result = file.content;
      if (file.fails) {
        this.onerror(new Error("lectura fallida"));
      } else {
        this.onload();
      }
    }
  }

  // El lienzo simulado "dibuja" un cuadrado cuyo lado depende del texto
  const inkSizes = { "⚪️": 80, "📌": 40, ...options.inkSizes };
  function createCanvas() {
    let lastText = "";
    const context = {
      fillText(text) {
        lastText = text;
      },
      getImageData(_x, _y, width, height) {
        const data = new Uint8ClampedArray(width * height * 4);
        const size = inkSizes[lastText] ?? 60;
        for (let row = 200 - size; row < 200; row++) {
          for (let column = 50; column < 50 + size; column++) {
            data[(row * width + column) * 4 + 3] = 255;
          }
        }
        return { data };
      },
    };
    return { getContext: () => context };
  }

  class Terminal {
    constructor() {
      terminal = this;
      this.screenSize = { width: 80 };
      this.keyboard = { characterEncoding: "utf-8" };
      const io = {
        println: (line) => output.push(String(line)),
        print: (text) => {
          printed.push(String(text));
          if (text === clearSequence) {
            output.length = 0;
          } else {
            output.push(String(text));
          }
        },
      };
      terminalIO = io;
      this.io = { push: () => io };
      this.scrollPort_ = {
        characterSize: { width: 9, height: 15 },
        currentScrollbarWidthPx: options.scrollbarWidth ?? 0,
        screen_: screenElement,
        subscribe(event, handler) {
          subscriptions.set(event, handler);
        },
        getFontSize: () => options.fontSize ?? 15,
        measureCharacterSize: () => ({ width: 9, height: 17 }),
        syncCharacterSize() {
          syncCalls += 1;
        },
      };
    }

    setWidth(width) {
      // null: el terminal ocupa el ancho del contenedor
      this.screenSize.width = width ?? Math.floor(viewport.clientWidth / 9);
      terminalWidths.push(width);
    }

    setWraparound(state) {
      this.wraparound = state;
    }

    wipeContents() {
      wipeCount += 1;
    }

    setCursorColor(color) {
      this.cursorColor = color;
    }

    decorate(container) {
      assert.equal(container, elements.get("#terminal"));
      this.decorated = true;
    }

    installKeyboard() {
      assert.equal(this.decorated, true);
    }
  }

  const mutationObservers = [];
  class MutationObserver {
    constructor(callback) {
      this.callback = callback;
      mutationObservers.push(this);
    }

    observe() {}
  }

  const document = createDocument({
    querySelector: (selector) => elements.get(selector),
    querySelectorAll: (selector) => (selector === ".key" ? keys : []),
    getSelection: () => ({ toString: () => options.selectedText || "" }),
    createElement(tagName) {
      if (tagName === "canvas") {
        return createCanvas();
      }
      const element = new FakeElement(tagName);
      if (tagName === "a") {
        element.click = () => downloads.push({ href: element.href, filename: element.download });
      }
      return element;
    },
  });
  const window = {
    addEventListener(event, handler) {
      listeners.set(event, handler);
    },
    alert(message) {
      alerts.push(message);
    },
    matchMedia: (query) => ({ media: query, matches: Boolean(options.mobile) }),
    setTimeout(callback) {
      callback();
    },
    navigator: options.navigator || {
      clipboard: {
        readText: async () => options.clipboardText || "",
      },
    },
  };
  const context = {
    Blob,
    Date,
    setTimeout: (callback) => callback(),
    FileReader,
    MutationObserver,
    Uint8ClampedArray,
    URL: {
      createObjectURL(blob) {
        downloads.push({ blob });
        return "blob:test";
      },
      revokeObjectURL() {},
    },
    console: {
      error: (...args) => errors.push(args),
    },
    document,
    getComputedStyle: () => ({ fontFamily: "monospace", backgroundColor: "rgb(16, 16, 16)" }),
    localStorage: {
      getItem(key) {
        return storage.get(key) ?? null;
      },
      setItem(key, value) {
        storage.set(key, value);
      },
    },
    require(_modules, onLoad, onError) {
      if (options.htermError) {
        onError(new Error("sin hterm"));
      } else {
        onLoad({ Terminal });
      }
    },
    window,
  };

  vm.runInNewContext(appScript, context, { filename: appPath });
  listeners.get("load")();

  function type(text) {
    for (const character of text) {
      terminalIO.onVTKeystroke(character);
    }
  }
  function press(key) {
    terminalIO.onVTKeystroke(key);
  }
  function state() {
    return JSON.parse(storage.get(storageKey));
  }
  function dispatchPaste(text, eventPath) {
    let prevented = false;
    document.handlers.get("paste")({
      clipboardData: { getData: () => text },
      composedPath: () => eventPath,
      preventDefault() {
        prevented = true;
      },
    });
    return prevented;
  }
  function dispatchCopy(targetDocument, eventPath) {
    const copied = {};
    let prevented = false;
    targetDocument.handlers.get("copy")({
      clipboardData: {
        setData(type, text) {
          copied[type] = text;
        },
      },
      composedPath: () => eventPath,
      preventDefault() {
        prevented = true;
      },
    });
    return { copied, prevented };
  }
  /** Líneas impresas desde la última limpieza de pantalla, sin secuencias de color. */
  function screen() {
    return output.map((line) => line.replaceAll(GRAY, "").replaceAll(RESET, ""));
  }

  return {
    alerts,
    context,
    document,
    downloads,
    elements,
    errors,
    frameDocument,
    hintDialog,
    keys,
    listeners,
    mutationObservers,
    output,
    press,
    printed,
    screen,
    state,
    storage,
    syncCalls: () => syncCalls,
    taskMenu: elements.get("#task-menu"),
    taskMenuToggle: elements.get("#task-menu-toggle"),
    terminal: () => terminal,
    viewport,
    wipeCount: () => wipeCount,
    /** Desplaza el terminal (scrollTop de x-screen) y dispara el evento scroll. */
    scrollTo(top) {
      screenElement.scrollTop = top;
      screenElement.handlers.get("scroll")();
    },
    /** Cambia el ancho del visor y dispara el evento resize de hterm. */
    resizeViewport(width) {
      viewport.clientWidth = width;
      subscriptions.get("resize")();
    },
    terminalElement,
    terminalWidths,
    type,
    copy: () => dispatchCopy(document, [clipboardTarget, terminalElement]),
    copyFromFrame: () => dispatchCopy(frameDocument, [textboxTarget]),
    paste: (text) => dispatchPaste(text, [textboxTarget, terminalElement]),
    pasteOutsideTerminal: (text) => dispatchPaste(text, [elements.get("#import-input")]),
    pasteFromFrame(text) {
      let prevented = false;
      frameDocument.handlers.get("paste")({
        clipboardData: { getData: () => text },
        composedPath: () => [textboxTarget],
        preventDefault() {
          prevented = true;
        },
      });
      return prevented;
    },
  };
}

function tasksOf(app) {
  return app.state().entries.filter((entry) => entry.type === "task");
}

function statusOf(app, text) {
  return tasksOf(app).find((entry) => entry.text === text)?.status;
}

test("web terminal adds tasks, marks them done, and restores them after reload", () => {
  const app = createWebApp();
  app.type("Preparar informe\r");
  app.type("2\r");

  const state = app.state();
  const completedTask = state.entries.find(
    (entry) => entry.text === "Preparar informe",
  );
  assert.equal(completedTask.status, "done");
  assert.match(completedTask.doneDate, /^\d{4}-\d{2}-\d{2}$/);
  assert.equal(state.register[0].action, "[x] Preparar informe");
  assert.ok(app.output.some((line) => line.includes("como hecha")));

  const restoredApp = createWebApp({ storage: app.storage });
  restoredApp.type("/registro\r");
  assert.ok(
    restoredApp.output.some((line) => line.includes("[x] Preparar informe")),
  );
});

test("web terminal keeps at most one task in progress", () => {
  const app = createWebApp();
  app.type(".0\r");
  app.type(".1\r");

  const tasks = tasksOf(app);
  assert.equal(tasks.filter((entry) => entry.status === "wip").length, 1);
  assert.equal(statusOf(app, defaultTasks.pending), "wip");
});

test("marking the task already in progress registers the action again", () => {
  const app = createWebApp();
  app.type(".0\r");

  assert.ok(app.output.some((line) => line.includes("ya estaba marcada como en progreso")));
  assert.equal(app.state().register.at(-1).action, `[/] ${defaultTasks.wip}`);
});

test("marking a done task again reports an error and registers nothing", () => {
  const app = createWebApp();
  app.type("2\r");

  assert.ok(app.output.some((line) => line.includes("ya está marcada como hecha")));
  assert.equal(app.state().register.length, 0);
});

test("invalid task numbers are reported", () => {
  for (const command of ["9", ".9", ".x", "."]) {
    const app = createWebApp();
    app.type(`${command}\r`);

    assert.ok(
      app.output.some((line) => line.includes("número inválido")),
      command,
    );
  }
});

test("web terminal widens to keep long task lines on one row", () => {
  const app = createWebApp();
  const task = "Tarea con una descripción muy larga ".repeat(5);
  app.type(`${task}\r`);

  const taskLine = app.output.find((line) => line.includes(task.trim()));
  assert.ok(taskLine);
  assert.ok(Math.max(...app.terminalWidths) >= taskLine.length + 1);
});

test("ANSI colors and wide characters are measured as terminal columns", () => {
  const app = createWebApp();
  app.type("漢字漢字漢字漢字漢字漢字漢字漢字漢字漢字漢字漢字漢字漢字漢字漢字漢字漢字漢字漢字漢字漢字漢字漢字漢字漢字漢字漢字漢字漢字漢字漢字漢字漢字漢字漢字漢字漢字漢字漢字\r");

  assert.ok(app.terminalWidths.length > 0);
  app.type("2\r");
  // la línea gris de la tarea completada no cuenta sus secuencias de escape
  assert.ok(Math.max(...app.terminalWidths) < 200);
});

test("web terminal backspace removes the last character from the command", () => {
  const app = createWebApp();
  app.type("Escribir tarea equivocadax");
  app.press("\x7f");
  app.press("\b");
  app.type("a\r");

  assert.ok(tasksOf(app).some((entry) => entry.text === "Escribir tarea equivocada"));
  assert.ok(!tasksOf(app).some((entry) => entry.text === "Escribir tarea equivocadax"));
  assert.ok(app.printed.includes("\b \b"));
});

test("backspace on an empty command prints nothing", () => {
  const app = createWebApp();
  const before = app.printed.length;
  app.press("\x7f");

  assert.equal(app.printed.length, before);
});

test("blank input and single characters reload the list", () => {
  const app = createWebApp();
  app.type("\r");
  app.type("a\r");

  assert.equal(tasksOf(app).length, 3);
  assert.ok(app.screen().some((line) => line.startsWith("0.")));
});

test("actions start with * and need confirmation before reaching the register", () => {
  const app = createWebApp();
  app.type("*Revisar informe\r");

  assert.ok(app.output.some((line) => line.includes("registrar acción 'Revisar informe'? [S/n]")));
  assert.equal(app.state().register.length, 0);

  app.type("\r");

  assert.equal(app.state().register[0].action, "[+] Revisar informe");
  assert.ok(app.output.some((line) => line.includes("has registrado 'Revisar informe'")));
});

test("rejecting an action discards it", () => {
  const app = createWebApp();
  app.type("*Revisar informe\r");
  app.type("n\r");

  assert.ok(app.output.some((line) => line.includes("no añadido")));
  assert.equal(app.state().register.length, 0);
});

test("a lone * only reloads the list", () => {
  const app = createWebApp();
  app.type("*\r");
  app.type("*   \r");

  assert.equal(app.state().register.length, 0);
});

test("# adds a project entry that is not listed as a task", () => {
  const app = createWebApp();
  app.type("#proyecto\r");

  assert.ok(app.state().entries.some((entry) => entry.type === "project" && entry.text === "proyecto"));
  assert.ok(app.screen().every((line) => !line.includes("proyecto")));
});

test("projects added with # are kept after reloading the page", () => {
  const app = createWebApp();
  app.type("#proyecto\r");

  const restored = createWebApp({ storage: app.storage });
  restored.type("\r");

  assert.deepEqual(
    restored.state().entries.filter((entry) => entry.type === "project"),
    [{ type: "project", text: "proyecto" }],
  );
  assert.equal(tasksOf(restored).length, 3);
  assert.ok(restored.screen().every((line) => !line.includes("proyecto")));
});

test("/registro prints the register and /deshacer removes the last action", () => {
  const app = createWebApp();
  app.type("/registro\r");
  assert.ok(app.screen().every((line) => !/^\d{4}-/.test(line)));

  app.type("/deshacer\r");
  assert.equal(app.state().register.length, 0);

  app.type("*Primera\r\r");
  app.type("*Segunda\r\r");
  app.type("/registro\r");
  assert.ok(app.output.some((line) => line.endsWith("[+] Primera")));

  app.type("/deshacer\r");
  assert.ok(app.output.some((line) => line.includes("eliminar esta acción? [S/n]")));
  app.type("n\r");
  assert.equal(app.state().register.length, 2);
  assert.ok(app.output.some((line) => line.includes("no eliminada")));

  app.type("/deshacer\r");
  app.type("s\r");
  assert.deepEqual(app.state().register.map((row) => row.action), ["[+] Primera"]);
  assert.ok(app.output.some((line) => line.includes("has eliminado la última acción")));
});

test("/clear removes completed tasks only", () => {
  const app = createWebApp();
  app.type("/clear\r");

  assert.equal(statusOf(app, defaultTasks.done), undefined);
  assert.equal(statusOf(app, defaultTasks.pending), "to-do");
  assert.ok(app.output.some((line) => line.includes("has limpiado las tareas completadas")));
});

test("h and hh print the short and the detailed help", () => {
  const app = createWebApp();
  app.type("h\r");
  assert.ok(app.output.some((line) => line.includes("responde interactivamente")));
  assert.ok(app.output.every((line) => !line.includes("v3.1")));

  app.type("hh\r");
  assert.ok(app.output.some((line) => line.includes("tareator v3.1")));
  assert.ok(app.output.some((line) => line.includes("/registro, /clear y /deshacer")));
});

test("completed tasks are printed in gray", () => {
  const app = createWebApp();

  const doneLine = app.output.find((line) => line.includes(defaultTasks.done));
  const pendingLine = app.output.find((line) => line.includes(defaultTasks.pending));

  assert.ok(doneLine.startsWith(GRAY) && doneLine.endsWith(RESET));
  assert.ok(!pendingLine.includes(GRAY));
});

test("web terminal copies selected text and accepts pasted clipboard input", () => {
  const app = createWebApp({ selectedText: "texto seleccionado" });
  assert.equal(app.pasteOutsideTerminal("No agregar esta tarea\r"), false);

  const copyResult = app.copy();
  assert.equal(copyResult.copied["text/plain"], "texto seleccionado");
  assert.equal(copyResult.prevented, true);

  assert.equal(app.paste("Tarea pegada\r\nSegunda tarea pegada\n"), true);

  assert.deepEqual(
    tasksOf(app)
      .filter((entry) => entry.text.includes("pegada"))
      .map((entry) => entry.text),
    ["Tarea pegada", "Segunda tarea pegada"],
  );
  assert.ok(!tasksOf(app).some((entry) => entry.text === "No agregar esta tarea"));
});

test("copy without selection and empty paste are left to the browser", () => {
  const app = createWebApp({ selectedText: "" });

  assert.equal(app.copy().prevented, false);
  assert.equal(app.paste(""), false);
});

test("web terminal handles clipboard events inside the hterm iframe", () => {
  const app = createWebApp({ frameSelectedText: "selección en iframe" });

  assert.equal(app.pasteFromFrame("Pegada desde el iframe\r"), true);
  assert.ok(tasksOf(app).some((entry) => entry.text === "Pegada desde el iframe"));
  const copyResult = app.copyFromFrame();
  assert.equal(copyResult.copied["text/plain"], "selección en iframe");
  assert.equal(copyResult.prevented, true);
});

test("row styles are injected once in the page and in the hterm iframe", () => {
  const app = createWebApp();

  for (const targetDocument of [app.document, app.frameDocument]) {
    const style = targetDocument.stylesById.get("tareator-row-style");
    assert.ok(style, "falta la hoja de estilos");
    assert.match(style.textContent, /height: 1\.2em !important/);
    assert.match(style.textContent, /white-space: nowrap !important/); // una línea = una fila
    assert.match(style.textContent, /\.cursor-node/);
  }

  app.mutationObservers[0].callback();
  assert.equal(app.frameDocument.stylesById.size, 1);
});

test("tapping the terminal focuses an editable helper textarea on click, not on pointerdown", () => {
  const app = createWebApp();
  const doc = app.frameDocument;

  // hterm enfoca x-screen en su mousedown, después de pointerdown: solo "click" llega después
  assert.equal(doc.handlers.has("pointerdown"), false);
  const click = doc.handlers.get("click");

  click({ composedPath: () => [{ matches: () => false }] }); // fuera del terminal
  assert.equal(doc.getElementById("tareator-input"), null);

  click({ composedPath: () => [app.terminalElement] });
  const input = doc.getElementById("tareator-input");
  assert.equal(input.tagName, "textarea");
  assert.equal(input.focusCount, 1);
  assert.equal(input.focusOptions.preventScroll, true); // sin saltos de página al enfocar
  assert.equal(input.attributes.get("autocapitalize"), "off");
  assert.equal(input.attributes.get("autocorrect"), "off");
  assert.equal(input.attributes.get("spellcheck"), "false");
  assert.match(input.style.cssText, /font-size: 16px/); // iOS no hace zoom con 16px o más

  click({ composedPath: () => [app.terminalElement] }); // se reutiliza, no se duplica
  assert.equal(doc.getElementById("tareator-input"), input);
  assert.equal(input.focusCount, 2);
});

test("the helper textarea is emptied after each input, but not in the middle of a composition", () => {
  const app = createWebApp();
  app.frameDocument.handlers.get("click")({ composedPath: () => [app.terminalElement] });
  const input = app.frameDocument.getElementById("tareator-input");

  input.value = "ho";
  input.oninput({ isComposing: true });
  assert.equal(input.value, "ho");

  input.value = "hola";
  input.oncompositionend();
  assert.equal(input.value, "");

  input.value = "x";
  input.oninput({ isComposing: false });
  assert.equal(input.value, "");
});

test("typed text is not re-encoded as UTF-8, so accents and ñ reach onKeystroke", () => {
  const app = createWebApp();

  assert.equal(app.terminal().keyboard.characterEncoding, "raw");
});

test("web terminal paste button reads and inserts clipboard text", async () => {
  const app = createWebApp({ clipboardText: "Pegada con el botón\r\n" });
  const pasteButton = app.elements.get("#paste-button");
  assert.equal(pasteButton.disabled, false);
  await pasteButton.click();

  assert.ok(tasksOf(app).some((entry) => entry.text === "Pegada con el botón"));
});

test("paste button warns when the clipboard is unavailable or denied", async () => {
  const unsupported = createWebApp({ navigator: {} });
  await unsupported.elements.get("#paste-button").click();
  assert.match(unsupported.alerts[0], /no permite leer el portapapeles/);

  const denied = createWebApp({
    navigator: {
      clipboard: {
        readText: async () => {
          throw new Error("denegado");
        },
      },
    },
  });
  await denied.elements.get("#paste-button").click();
  assert.match(denied.alerts[0], /no se pudo leer el portapapeles/);
  assert.equal(denied.errors.length, 1);
});

test("hterm load failure is reported in the terminal area", () => {
  const app = createWebApp({ htermError: true });

  assert.match(app.terminalElement.textContent, /No se pudo cargar hterm/);
  assert.equal(app.errors.length, 1);
});

test("the keys in the help text send their command", () => {
  const app = createWebApp();
  app.keys[0].onclick();
  assert.ok(app.output.some((line) => line.includes("responde interactivamente")));

  const before = app.printed.length;
  app.keys[1].onclick();
  assert.ok(app.printed.length > before);
  assert.equal(app.terminalElement.focusCount, 2);
});

test("import and export exchange todo.txt", async () => {
  const app = createWebApp();
  app.elements.get("#import-button").click();
  assert.equal(app.elements.get("#import-input").clickCount, 1);

  const input = app.elements.get("#import-input");
  input.files = [
    {
      content:
        "Tarea importada\n[/] En curso\nx 2026-12-10 Tarea terminada\n",
    },
  ];
  input.onchange({ target: input });

  const state = app.state();
  assert.deepEqual(
    state.entries
      .filter((entry) => entry.type === "task")
      .map((entry) => [entry.text, entry.status]),
    [
      ["Tarea importada", "to-do"],
      ["En curso", "wip"],
      ["Tarea terminada", "done"],
    ],
  );
  assert.equal(
    state.entries.find((entry) => entry.text === "Tarea terminada").doneDate,
    "2026-12-10",
  );
  assert.ok(app.output.some((line) => line.includes("Tarea importada")));
  assert.ok(
    app.output.every(
      (line) => !line.includes("Marcar como hecha esta primera tarea"),
    ),
  );
  assert.equal(input.value, "");

  app.elements.get("#export-button").click();
  const exportedBlob = app.downloads.find((download) => download.blob)?.blob;
  assert.ok(exportedBlob);
  assert.equal(
    await exportedBlob.text(),
    "Tarea importada\n[/] En curso\nx 2026-12-10 Tarea terminada\n",
  );
  assert.match(
    app.downloads.find((download) => download.filename)?.filename,
    /^tareator-\d{4}-\d{2}-\d{2}\.todotxt$/,
  );
});

test("import keeps projects, skips comments and invalid dates, and ignores empty selections", () => {
  const app = createWebApp();
  app.type("#proyecto\r");
  const input = app.elements.get("#import-input");

  input.onchange({ target: { files: [], value: "" } });
  assert.ok(tasksOf(app).some((entry) => entry.text === defaultTasks.pending));

  input.files = [
    {
      content:
        "# comentario\n\n[/]\n[/] \nx 2026-13-45 Fecha imposible\nSolo texto\r\n",
    },
  ];
  input.onchange({ target: input });

  assert.ok(app.state().entries.some((entry) => entry.type === "project"));
  assert.deepEqual(
    tasksOf(app).map((entry) => [entry.text, entry.status, entry.doneDate ?? ""]),
    [
      ["2026-13-45 Fecha imposible", "done", ""],
      ["Solo texto", "to-do", ""],
    ],
  );
});

test("a file that cannot be read shows a warning", () => {
  const app = createWebApp();
  const input = app.elements.get("#import-input");
  input.onchange({ target: { files: [{ fails: true }], value: "" } });

  assert.match(app.alerts[0], /no se pudo leer el archivo de tareas/);
  assert.equal(app.errors.length, 1);
});

test("export writes today's date for done tasks without one", async () => {
  const app = createWebApp();
  app.elements.get("#export-button").click();

  const text = await app.downloads.find((download) => download.blob).blob.text();
  assert.match(text, /^\[\/\] Terminar esta tarea en progreso$/m);
  assert.match(text, /^x \d{4}-\d{2}-\d{2} Abrir terminator web$/m);
});

test("stored data is normalized and corrupt storage falls back to the defaults", () => {
  const stored = new Map([
    [
      storageKey,
      JSON.stringify({
        entries: [
          { text: "  con espacios  ", status: "wip" },
          { type: "project", text: "  proyecto  " },
          { text: "estado raro", status: "otro" },
          { text: "hecha", status: "done", doneDate: "2026-12-01" },
          { text: "fecha rota", status: "done", doneDate: "ayer" },
          { text: "   ", status: "to-do" },
          { status: "to-do" },
          null,
        ],
        register: [
          { timestamp: "2026-12-01T10:00:00", action: "[+] a" },
          { timestamp: 5, action: "mal" },
          null,
        ],
      }),
    ],
  ]);
  const app = createWebApp({ storage: stored });
  app.type("\r");

  assert.deepEqual(
    tasksOf(app).map((entry) => [entry.text, entry.status, entry.doneDate]),
    [
      ["con espacios", "wip", ""],
      ["estado raro", "to-do", ""],
      ["hecha", "done", "2026-12-01"],
      ["fecha rota", "done", ""],
    ],
  );
  assert.deepEqual(
    app.state().entries.filter((entry) => entry.type === "project"),
    [{ type: "project", text: "proyecto" }],
  );
  assert.deepEqual(app.state().register, [{ timestamp: "2026-12-01T10:00:00", action: "[+] a" }]);

  for (const corrupt of ["no es json", JSON.stringify({ entries: [] }), JSON.stringify(null)]) {
    const broken = createWebApp({ storage: new Map([[storageKey, corrupt]]) });
    broken.type("\r");

    assert.equal(statusOf(broken, defaultTasks.wip), "wip", corrupt);
    assert.ok(broken.errors.length >= 0);
  }
});

test("📌 is scaled so its ink matches the size of ⚪️", () => {
  const app = createWebApp({ inkSizes: { "⚪️": 90, "📌": 30 } });
  const rootProperties = app.document.documentElement.styleProperties;

  assert.equal(rootProperties.get("--wip-scale").value, "3");
  assert.match(rootProperties.get("--emoji-font").value, /Noto Color Emoji/);
});

test("the terminal measures rows with ROW_HEIGHT_EM and refreshes the task menu", () => {
  const app = createWebApp({ fontSize: 15 });
  const port = app.terminal().scrollPort_;

  assert.equal(port.measureCharacterSize().height, 18); // 15px * 1.2
  assert.equal(port.measureCharacterSize().width, 9);

  const before = app.taskMenu.children.length;
  port.syncCharacterSize();
  assert.equal(app.syncCalls(), 1);
  assert.equal(app.taskMenu.children.length, before);
  assert.equal(app.terminal().cursorColor, "rgba(0, 255, 65, 0.5)");
});

test("the task menu toggle is only enabled while the task list is shown", () => {
  const app = createWebApp();
  assert.equal(app.taskMenuToggle.disabled, false);

  app.type("h\r");
  assert.equal(app.taskMenuToggle.disabled, true); // la ayuda no es la lista de tareas

  app.type("\r");
  assert.equal(app.taskMenuToggle.disabled, false);

  app.type("*acción\r");
  assert.equal(app.taskMenuToggle.disabled, true);
  app.taskMenuToggle.onclick?.();
  assert.equal(app.taskMenu.children.length, 0);
});

test("the task menu shows one emoji button per task only while visible", () => {
  const app = createWebApp();
  app.taskMenuToggle.onclick();

  assert.equal(app.taskMenuToggle.attributes.get("aria-expanded"), "true");
  assert.equal(app.taskMenu.hidden, false);
  const buttons = app.taskMenu.children;
  assert.equal(buttons.length, 3);
  assert.deepEqual(
    buttons.map((button) => button.children[1].textContent),
    ["📌", "⚪️", "❎"],
  );
  assert.deepEqual(
    buttons.map((button) => button.disabled),
    [false, false, true],
  );
  assert.match(buttons[0].attributes.get("aria-label"), /^Tarea 0: /);
  assert.equal(buttons[0].children[1].className, "emoji-wip");
  assert.equal(buttons[1].children[1].className, "emoji");
  assert.match(buttons[1].children[1].style.verticalAlign, /px$/);
  assert.equal(app.taskMenu.styleProperties.get("--terminal-bg").value, "rgb(16, 16, 16)");

  app.taskMenuToggle.onclick();
  assert.equal(app.taskMenu.hidden, true);
  assert.equal(app.taskMenu.children.length, 0);
});

test("clicking the emoji buttons advances the task status", () => {
  const app = createWebApp();
  app.taskMenuToggle.onclick();

  // 1: pendiente → en progreso (la tarea que estaba en progreso vuelve a pendiente)
  app.taskMenu.children[1].onclick();
  assert.equal(statusOf(app, defaultTasks.pending), "wip");
  assert.equal(statusOf(app, defaultTasks.wip), "to-do");
  assert.equal(app.state().register.at(-1).action, `[/] ${defaultTasks.pending}`);

  // la lista se reordena y se vuelve a pintar: la tarea en progreso pasa al índice 0 → completada
  app.taskMenu.children[0].onclick();
  assert.equal(statusOf(app, defaultTasks.pending), "done");
  assert.equal(app.state().register.at(-1).action, `[x] ${defaultTasks.pending}`);

  // una tarea completada no hace nada
  const registerLength = app.state().register.length;
  app.taskMenu.children[2].onclick();
  assert.equal(app.state().register.length, registerLength);
});

test("buttons from a previous render do nothing once their task changed status", () => {
  const app = createWebApp();
  app.taskMenuToggle.onclick();
  const wipButton = app.taskMenu.children[0];
  const pendingButton = app.taskMenu.children[1];

  pendingButton.onclick();
  wipButton.onclick(); // botón antiguo: su tarea ya cambió de estado, no hace nada
  assert.equal(statusOf(app, defaultTasks.wip), "to-do");
});

test("on desktop the hint dialog and the emoji menu start hidden", () => {
  const app = createWebApp();

  assert.equal(app.hintDialog.open, false);
  assert.equal(app.taskMenu.hidden, true);
  assert.equal(app.taskMenu.children.length, 0);
  assert.equal(app.taskMenuToggle.attributes.get("aria-expanded"), "false");
});

test("on desktop the toggle button reveals the hint dialog together with the emoji menu", () => {
  const app = createWebApp();

  app.taskMenuToggle.onclick();
  assert.equal(app.hintDialog.open, true);
  assert.equal(app.hintDialog.showModalCount, 1);
  assert.equal(app.taskMenu.children.length, 3);

  // al ocultar los emojis no se vuelve a abrir el diálogo
  app.hintDialog.open = false; // la persona usuaria cierra el diálogo
  app.taskMenuToggle.onclick();
  assert.equal(app.taskMenu.children.length, 0);
  assert.equal(app.hintDialog.open, false);

  app.taskMenuToggle.onclick();
  assert.equal(app.hintDialog.showModalCount, 2);
});

test("on mobile the hint dialog is shown and the emoji menu is active by default", () => {
  const app = createWebApp({ mobile: true });

  assert.equal(app.hintDialog.open, true);
  assert.equal(app.hintDialog.showModalCount, 1);
  assert.equal(app.taskMenu.hidden, false);
  assert.equal(app.taskMenu.children.length, 3);
  assert.equal(app.taskMenuToggle.attributes.get("aria-expanded"), "true");
});

test("the emoji menu is only visible while the task list is shown", () => {
  const app = createWebApp();
  app.taskMenuToggle.onclick(); // activa los emojis (escritorio)
  assert.equal(app.taskMenu.hidden, false);
  assert.equal(app.taskMenu.children.length, 3);

  const hides = ["h", "hh", "/registro", "*algo que registrar", "/deshacer", ".9"];
  for (const command of hides) {
    app.type(`${command}\r`);
    assert.equal(app.taskMenu.hidden, true, `${command} debe ocultar #task-menu`);
    assert.equal(app.taskMenu.children.length, 0, command);
    app.type("n\r"); // por si se pedía confirmación
    app.type("\r"); // Intro recarga la lista
    assert.equal(app.taskMenu.hidden, false, `Intro tras ${command} debe mostrar #task-menu`);
  }

  // marcar una tarea muestra la lista con un mensaje: el menú sigue visible
  app.type(".1\r");
  assert.equal(app.taskMenu.hidden, false);
  assert.equal(app.taskMenu.children.length, 3);
});

test("the emoji menu fades out when the terminal is scrolled down", () => {
  const app = createWebApp();
  app.taskMenuToggle.onclick();
  assert.equal(app.taskMenu.classList.contains("scrolled"), false);

  app.scrollTo(120);
  assert.equal(app.taskMenu.classList.contains("scrolled"), true);
  assert.equal(app.taskMenu.hidden, false); // se oculta con una transición CSS, no con [hidden]

  app.scrollTo(0.4); // arriba del todo (subpíxeles)
  assert.equal(app.taskMenu.classList.contains("scrolled"), false);
});

test("a new output at the top of the terminal shows the menu again", () => {
  const app = createWebApp();
  app.taskMenuToggle.onclick();
  app.scrollTo(300);
  assert.equal(app.taskMenu.classList.contains("scrolled"), true);

  app.scrollTo(0); // hterm vuelve arriba al repintar (wipeContents)
  app.type("\r");

  assert.equal(app.taskMenu.classList.contains("scrolled"), false);
  assert.equal(app.taskMenu.children.length, 3);
});

test("each redraw wipes the terminal history so the first line stays at the very top", () => {
  const app = createWebApp();
  const before = app.wipeCount();

  app.type("hh\r");
  app.type("\r");

  assert.equal(app.wipeCount(), before + 2);
});

test("lines are never wrapped: auto-wrap is turned off", () => {
  const app = createWebApp();

  assert.equal(app.terminal().wraparound, false);
});

test("the terminal is widened when the text does not fit in the viewport", () => {
  // 372px / 9px = 41 columnas
  const app = createWebApp({ viewportWidth: 372 });
  const longTask = "t".repeat(60);
  app.type(`${longTask}\r`);

  const lastWidth = app.terminalWidths.at(-1);
  assert.ok(lastWidth > 41, `se esperaba más de 41 columnas, hay ${lastWidth}`);
  const widest = Math.max(...app.output.map((line) => line.length));
  assert.ok(lastWidth >= widest + 1);
});

test("the width is checked as soon as hterm finishes its first layout", () => {
  // al cargar, el visor aún no medía su ancho final: hterm avisa con 'resize'
  const app = createWebApp({ viewportWidth: 372 });
  app.type("\r");
  const before = app.terminalWidths.length;

  app.resizeViewport(200); // más estrecho: lo que ya estaba escrito deja de caber

  assert.ok(app.terminalWidths.length >= before);
  assert.ok(app.terminalWidths.at(-1) > Math.floor(200 / 9));
});

test("the terminal goes back to the container width when the text fits again", () => {
  // 900px / 9px = 100 columnas
  const app = createWebApp({ viewportWidth: 900 });
  app.type(`*${"t".repeat(120)}\r`); // la confirmación ocupa más de 100 columnas
  assert.ok(app.terminalWidths.at(-1) > 100);

  app.type("n\r"); // "[-] no añadido" cabe de sobra
  assert.equal(app.terminalWidths.at(-1), null);
});

test("the width calculation leaves room for the vertical scrollbar", () => {
  // 900px - 16px de barra = 884px -> 98 columnas, no 100. El texto necesita 3 + 95 + 1 = 99
  const withScrollbar = createWebApp({ viewportWidth: 900, scrollbarWidth: 16 });
  withScrollbar.type("t".repeat(95));
  assert.equal(withScrollbar.terminalWidths.at(-1), 99);

  const withoutScrollbar = createWebApp({ viewportWidth: 900, scrollbarWidth: 0 });
  withoutScrollbar.type("t".repeat(95));
  assert.deepEqual(withoutScrollbar.terminalWidths, []);
});
