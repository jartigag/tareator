"use strict";

const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const vm = require("node:vm");

const appScript = readFileSync(
  path.join(__dirname, "..", "web", "tareator.js"),
  "utf8",
);
const storageKey = "tareator:web:v1";
const clearSequence = "\u001b[2J\u001b[H";

function createWebApp(options = {}) {
  const elements = new Map();
  const listeners = new Map();
  const output = [];
  const printed = [];
  const terminalWidths = [];
  const storage = options.storage || new Map();
  const downloads = [];
  const errors = [];
  const clipboardHandlers = new Map();
  const frameClipboardHandlers = new Map();
  const textboxStyles = new Map();
  const clipboardTarget = {
    matches(selector) {
      return selector.includes("x-screen");
    },
  };
  const textboxTarget = {
    matches(selector) {
      return selector.includes('[role="textbox"]');
    },
  };
  let terminalIO;

  const textbox = {
    style: {
      setProperty(name, value, priority) {
        textboxStyles.set(name, { value, priority });
      },
    },
  };
  const frameDocument = {
    documentElement: {},
    querySelector(selector) {
      return selector === '[role="textbox"] div' ? textbox : null;
    },
    addEventListener(event, handler) {
      frameClipboardHandlers.set(event, handler);
    },
    getSelection() {
      return { toString: () => options.frameSelectedText || "" };
    },
    querySelectorAll(selector) {
      return selector === 'div[role="textbox"]' ? [textbox] : [];
    },
  };
  const frame = {
    contentDocument: frameDocument,
    addEventListener() {},
  };
  const terminalElement = {
    files: [],
    value: "",
    clickCount: 0,
    focus() {
      this.focused = true;
    },
    addEventListener(event, handler) {
      this[`on${event}`] = handler;
    },
    click() {
      this.clickCount += 1;
      return this.onclick?.({ target: this });
    },
    querySelectorAll(selector) {
      return selector === "iframe" ? [frame] : [];
    },
    replaceChildren() {},
  };

  for (const selector of [
    "#terminal",
    "#import-button",
    "#import-input",
    "#export-button",
    "#paste-button",
    "#task-menu-toggle",
    "#task-menu",
  ]) {
    const element = {
      files: [],
      value: "",
      clickCount: 0,
      style: {},
      children: [],
      attributes: {},
      hidden: selector === "#task-menu",
      addEventListener(event, handler) {
        this[`on${event}`] = handler;
      },
      click() {
        this.clickCount += 1;
        return this.onclick?.({ target: this });
      },
      replaceChildren(...children) {
        this.children = children;
      },
      append(child) {
        this.children.push(child);
      },
      setAttribute(name, value) {
        this.attributes[name] = value;
      },
      dispatch(event) {
        this[`on${event}`]?.({ target: this });
      },
    };
    elements.set(selector, element);
  }
  elements.set("#terminal", terminalElement);
  class FileReader {
    addEventListener(event, handler) {
      this[`on${event}`] = handler;
    }

    readAsText(file) {
      this.result = file.content;
      this.onload();
    }
  }

  class Terminal {
    constructor() {
      this.screenSize = { width: 80 };
      this.characterSize = { width: 10, height: 20 };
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
    }

    setWidth(width) {
      this.screenSize.width = width;
      terminalWidths.push(width);
    }

    setCursorColor() {}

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

  const document = {
    querySelector(selector) {
      return elements.get(selector);
    },
    querySelectorAll() {
      return [];
    },
    getSelection() {
      return { toString: () => options.selectedText || "" };
    },
    addEventListener(event, handler) {
      clipboardHandlers.set(event, handler);
    },
    createElement(tagName) {
      if (tagName !== "a") {
        return {
          style: {},
          children: [],
          attributes: {},
          addEventListener(event, handler) {
            this[`on${event}`] = handler;
          },
          append(child) {
            this.children.push(child);
          },
          setAttribute(name, value) {
            this.attributes[name] = value;
          },
          dispatch(event) {
            this[`on${event}`]?.({ target: this });
          },
        };
      }
      const link = {
        click() {
          downloads.push({ href: this.href, filename: this.download });
        },
      };
      return link;
    },
    documentElement: {},
  };
  const window = {
    addEventListener(event, handler) {
      listeners.set(event, handler);
    },
    alert(message) {
      errors.push(message);
    },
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
    FileReader,
    MutationObserver,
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
    getComputedStyle() {
      return { fontSize: "15px" };
    },
    localStorage: {
      getItem(key) {
        return storage.get(key) ?? null;
      },
      setItem(key, value) {
        storage.set(key, value);
      },
    },
    require(_modules, onLoad) {
      onLoad({ Terminal });
    },
    window,
  };

  vm.runInNewContext(appScript, context, { filename: "tareator.js" });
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
  function dispatchPaste(text, path) {
    let prevented = false;
    clipboardHandlers.get("paste")({
      clipboardData: { getData: () => text },
      composedPath: () => path,
      preventDefault() {
        prevented = true;
      },
    });
    return prevented;
  }

  return {
    elements,
    errors,
    output,
    printed,
    terminalWidths,
    storage,
    downloads,
    state,
    type,
    press,
    paste(text) {
      return dispatchPaste(text, [textboxTarget, elements.get("#terminal")]);
    },
    pasteOutsideTerminal(text) {
      return dispatchPaste(text, [elements.get("#import-input")]);
    },
    pasteFromFrame(text) {
      let prevented = false;
      frameClipboardHandlers.get("paste")({
        clipboardData: { getData: () => text },
        composedPath: () => [textboxTarget],
        preventDefault() {
          prevented = true;
        },
      });
      return prevented;
    },
    copyFromFrame() {
      const copied = {};
      let prevented = false;
      frameClipboardHandlers.get("copy")({
        clipboardData: {
          setData(type, text) {
            copied[type] = text;
          },
        },
        composedPath: () => [textboxTarget],
        preventDefault() {
          prevented = true;
        },
      });
      return { copied, prevented };
    },
    textboxStyles,
    mutationObservers,
    copy() {
      const copied = {};
      let prevented = false;
      clipboardHandlers.get("copy")({
        clipboardData: {
          setData(type, text) {
            copied[type] = text;
          },
        },
        composedPath: () => [clipboardTarget, elements.get("#terminal")],
        preventDefault() {
          prevented = true;
        },
      });
      return { copied, prevented };
    },
  };
}

test("web terminal adds tasks, marks them done, and restores them after reload", () => {
  const app = createWebApp();
  app.type("*Preparar informe\r");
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

  const tasks = app.state().entries.filter((entry) => entry.type === "task");
  assert.equal(
    tasks.filter((entry) => entry.status === "wip").length,
    1,
  );
  assert.equal(
    tasks.find(
      (entry) => entry.text === "Marcar como hecha esta primera tarea con su número",
    ).status,
    "wip",
  );
});

test("mobile task menu aligns pending tasks and sends the selected task command", () => {
  const app = createWebApp();
  const menu = app.elements.get("#task-menu");
  const toggle = app.elements.get("#task-menu-toggle");

  assert.equal(toggle.disabled, false);
  assert.equal(menu.style.marginTop, "60px");
  assert.deepEqual(
    menu.children.map((label) => [label.style.top, label.style.height]),
    [["0px", "20px"], ["20px", "20px"]],
  );
  assert.deepEqual(
    menu.children.map((label) => label.children[0].checked),
    [true, false],
  );

  toggle.click();
  assert.equal(menu.hidden, false);
  assert.equal(toggle.attributes["aria-expanded"], "true");

  const selectedRadio = menu.children[1].children[0];
  selectedRadio.checked = true;
  selectedRadio.dispatch("change");

  assert.equal(
    app.state().entries.find(
      (entry) => entry.text === "Marcar como hecha esta primera tarea con su número",
    ).status,
    "wip",
  );
  assert.deepEqual(
    menu.children.map((label) => label.children[0].checked),
    [true, false],
  );
  assert.equal(app.elements.get("#terminal").focused, true);
});

test("clicking the in-progress task radio marks it done", () => {
  const app = createWebApp();
  app.type(".1\r");

  const taskText = "Marcar como hecha esta primera tarea con su número";
  assert.equal(app.state().entries.find(
    (entry) => entry.text === taskText,
  ).status, "wip");

  const selectedRadio = app.elements
    .get("#task-menu")
    .children.flatMap((label) => label.children)
    .find((radio) => radio.checked);
  selectedRadio.dispatch("click");

  assert.equal(
    app.state().entries.find((entry) => entry.text === taskText).status,
    "done",
  );
  assert.equal(
    app.state().register.at(-1).action,
    `[x] ${taskText}`,
  );
});

test("web terminal widens to keep long task lines on one row", () => {
  const app = createWebApp();
  const task = "Tarea con una descripción muy larga ".repeat(5);
  app.type(`*${task}\r`);

  const taskLine = app.output.find((line) => line.includes(task.trim()));
  assert.ok(taskLine);
  assert.ok(Math.max(...app.terminalWidths) >= taskLine.length + 1);
});

test("web terminal backspace removes the last character from the command", () => {
  const app = createWebApp();
  app.type("*Escribir tarea equivocadax");
  app.press("\x7f");
  app.type("\r");

  assert.ok(
    app.state().entries.some(
      (entry) => entry.type === "task" && entry.text === "Escribir tarea equivocada",
    ),
  );
  assert.ok(
    !app.state().entries.some(
      (entry) => entry.type === "task" && entry.text === "Escribir tarea equivocadax",
    ),
  );
  assert.ok(app.printed.includes("\b \b"));
});

test("web terminal copies selected text and accepts pasted clipboard input", () => {
  const app = createWebApp({ selectedText: "texto seleccionado" });
  assert.equal(app.pasteOutsideTerminal("*No agregar esta tarea\r"), false);

  const copyResult = app.copy();
  assert.equal(copyResult.copied["text/plain"], "texto seleccionado");
  assert.equal(copyResult.prevented, true);

  assert.equal(app.paste("*Tarea pegada\r\n*Segunda tarea pegada\n"), true);

  const tasks = app.state().entries.filter((entry) => entry.type === "task");
  assert.deepEqual(
    tasks
      .filter((entry) => entry.text.includes("pegada"))
      .map((entry) => entry.text),
    ["Tarea pegada", "Segunda tarea pegada"],
  );
});

test("web terminal handles clipboard events and textbox position inside hterm iframe", () => {
  const app = createWebApp({ frameSelectedText: "selección en iframe" });

  assert.deepEqual(app.textboxStyles.get("left"), {
    value: "5px",
    priority: "important",
  });
  assert.deepEqual(app.textboxStyles.get("top"), {
    value: "5px",
    priority: "important",
  });

  assert.equal(app.pasteFromFrame("*Pegada desde el iframe\r"), true);
  assert.ok(
    app.state().entries.some(
      (entry) => entry.text === "Pegada desde el iframe" && entry.type === "task",
    ),
  );
  const copyResult = app.copyFromFrame();
  assert.equal(copyResult.copied["text/plain"], "selección en iframe");
  assert.equal(copyResult.prevented, true);
});

test("web terminal paste button reads and inserts clipboard text", async () => {
  const app = createWebApp({ clipboardText: "*Pegada con el botón\r\n" });
  const pasteButton = app.elements.get("#paste-button");
  assert.equal(pasteButton.disabled, false);
  await pasteButton.click();

  assert.ok(
    app.state().entries.some(
      (entry) => entry.text === "Pegada con el botón" && entry.type === "task",
    ),
  );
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

  let state = app.state();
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
