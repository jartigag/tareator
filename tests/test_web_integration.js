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
  const storage = options.storage || new Map();
  const downloads = [];
  const errors = [];
  let terminalIO;

  for (const selector of [
    "#terminal",
    "#import-button",
    "#import-input",
    "#export-button",
  ]) {
    elements.set(selector, {
      files: [],
      value: "",
      clickCount: 0,
      addEventListener(event, handler) {
        this[`on${event}`] = handler;
      },
      click() {
        this.clickCount += 1;
        this.onclick?.({ target: this });
      },
      replaceChildren() {},
    });
  }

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
      const io = {
        println: (line) => output.push(String(line)),
        print: (text) => {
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

    decorate(container) {
      assert.equal(container, elements.get("#terminal"));
      this.decorated = true;
    }

    installKeyboard() {
      assert.equal(this.decorated, true);
    }
  }

  const document = {
    querySelector(selector) {
      return elements.get(selector);
    },
    createElement(tagName) {
      assert.equal(tagName, "a");
      const link = {
        click() {
          downloads.push({ href: this.href, filename: this.download });
        },
      };
      return link;
    },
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
  };
  const context = {
    Blob,
    Date,
    FileReader,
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
  function state() {
    return JSON.parse(storage.get(storageKey));
  }

  return {
    elements,
    errors,
    output,
    storage,
    downloads,
    state,
    type,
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
